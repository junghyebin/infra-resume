"""관리자 PUT /content/{name}: 검증 후 content/{name}.json 저장 + 그 파일만 CloudFront 캐시 무효화.

- name: projects|journey|skills|posts|profile|books 또는 details-<프로젝트 id> (→ content/details/<id>.json), 그 외 400
- details-<id>·books 는 아직 파일이 없으면 If-Match: * 로 새로 만들 수 있음 (S3 IfNoneMatch=* 로 동시 생성 방지)
- If-Match 헤더 필수(없으면 400), S3 현재 ETag와 다르면 409 (동시 편집 덮어쓰기 방지)
  비교 후 S3 조건부 쓰기(IfMatch)로 한 번 더 막음 → 그 사이 다른 저장이 끼어들어도 409
- 파일 500KB 초과 413, 검증 실패 400
- 감사 로그: 누가·어떤 파일을·언제 (CloudWatch, 30일 보존)
권한: 사이트 버킷 content/* 의 GetObject·PutObject, 이 배포의 CreateInvalidation 만.
"""
import json
import os
import time
import uuid

import boto3
from botocore.exceptions import ClientError, ParamValidationError

import content_common as cc

BUCKET = os.environ["SITE_BUCKET"]
DISTRIBUTION_ID = os.environ["DISTRIBUTION_ID"]

s3 = boto3.client("s3")
cloudfront = boto3.client("cloudfront")

MISSING_CODES = ("NoSuchKey", "404", "NotFound", "AccessDenied", "403")


def current_etag(key):
    try:
        return s3.head_object(Bucket=BUCKET, Key=key)["ETag"]
    except ClientError as error:
        if error.response["Error"]["Code"] in MISSING_CODES:
            return None
        raise


def read_json(key):
    try:
        obj = s3.get_object(Bucket=BUCKET, Key=key)
    except ClientError as error:
        if error.response["Error"]["Code"] in MISSING_CODES:
            return None
        raise
    return json.loads(obj["Body"].read().decode("utf-8"))


def put_if_match(key, body, etag):
    """etag가 None이면 새 파일 (이미 있으면 실패)."""
    args = {
        "Bucket": BUCKET,
        "Key": key,
        "Body": body,
        "ContentType": "application/json",
        "CacheControl": "no-cache",
    }
    try:
        if etag is None:
            return s3.put_object(IfNoneMatch="*", **args)
        return s3.put_object(IfMatch=etag, **args)
    except ParamValidationError:
        # IfMatch를 모르는 예전 boto3 (로컬 테스트 등): 앞의 ETag 비교만으로 보호
        return s3.put_object(**args)


def invalidate(name):
    path = "/" + cc.s3_key(name)
    try:
        cloudfront.create_invalidation(
            DistributionId=DISTRIBUTION_ID,
            InvalidationBatch={
                "Paths": {"Quantity": 1, "Items": [path]},
                "CallerReference": f"content-{name}-{uuid.uuid4()}",
            },
        )
        return True
    except ClientError as error:
        # 저장은 이미 끝났으므로 실패만 알림 (Cache-Control: no-cache라 곧 새 내용이 보임)
        print(json.dumps({"message": "invalidation failed", "file": name, "error": str(error)}))
        return False


def lambda_handler(event, context):
    name = (event.get("pathParameters") or {}).get("name")
    if not cc.is_name(name):
        return cc.respond(400, {"message": "허용되지 않은 파일입니다"})

    if_match = cc.header(event, "if-match")
    if not if_match:
        return cc.respond(400, {"message": "If-Match 헤더(편집을 시작할 때 받은 ETag)가 필요합니다"})

    raw = cc.raw_body(event)
    if len(raw.encode("utf-8")) > cc.MAX_BYTES:
        return cc.respond(413, {"message": "파일이 500KB를 넘습니다"})
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return cc.respond(400, {"message": "JSON 형식이 아닙니다"})

    key = cc.s3_key(name)
    is_detail = cc.detail_id(name) is not None
    etag = current_etag(key)
    if etag is None:
        if not ((is_detail or name in cc.CREATABLE) and if_match.strip() == "*"):
            return cc.respond(409, {"message": f"{key} 이 없어요 (seed 스크립트를 먼저 실행하세요)"})
    elif if_match.strip() == "*" or cc.normalize_etag(if_match) != cc.normalize_etag(etag):
        return cc.respond(409, {"message": "그 사이 다른 곳에서 수정됐어요. 새로 불러온 뒤 다시 저장해 주세요", "etag": etag})

    # 다른 파일과 맞춰 보는 검사: projects의 tags ↔ skills의 기술 키
    skill_keys = used_tags = project_ids = None
    if is_detail:
        projects = read_json("content/projects.json")
        if projects is None:
            return cc.respond(409, {"message": "content/projects.json 이 없어 프로젝트 id를 확인할 수 없어요"})
        project_ids = {p.get("id") for p in projects if isinstance(p, dict)}
    elif name == "projects":
        skills = read_json("content/skills.json")
        if skills is None:
            return cc.respond(409, {"message": "content/skills.json 이 없어 기술 키를 확인할 수 없어요"})
        skill_keys = cc.skill_keys_of(skills)
    elif name == "skills":
        used_tags = cc.tags_of(read_json("content/projects.json"))

    try:
        cc.validate(name, data, skill_keys=skill_keys, used_tags=used_tags, project_ids=project_ids)
    except cc.ValidationError as error:
        return cc.respond(400, {"message": str(error)})

    body = cc.dumps(data)
    if len(body) > cc.MAX_BYTES:
        return cc.respond(413, {"message": "파일이 500KB를 넘습니다"})

    try:
        result = put_if_match(key, body, etag)
    except ClientError as error:
        if error.response["Error"]["Code"] in ("PreconditionFailed", "412", "ConditionalRequestConflict", "409"):
            return cc.respond(409, {"message": "그 사이 다른 곳에서 수정됐어요. 새로 불러온 뒤 다시 저장해 주세요"})
        raise

    new_etag = result["ETag"]
    invalidated = invalidate(name)

    print(json.dumps({
        "message": "content updated",
        "by": cc.username(event),
        "file": key,
        "etag": new_etag,
        "bytes": len(body),
        "at": int(time.time()),
    }, ensure_ascii=False))

    return cc.respond(200, {"name": name, "etag": new_etag, "cacheInvalidated": invalidated}, {"ETag": new_etag})
