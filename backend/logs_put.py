"""관리자 PUT /logs/{projectId}: 개발 기록 원본 저장 → 공개본 다시 만들기.

- projectId는 사이트 버킷 content/projects.json 의 id만 (그 외 400)
- If-Match 필수(없으면 400), 현재 ETag와 다르면 409 (+ S3 조건부 쓰기). 파일이 없을 때만 If-Match: * 로 새로 만듦
- 1MB 초과 413, 검증 실패 400
- status는 저장으로 바꿀 수 없음 (기존 글은 이전 값, 새 글은 draft) → 공개는 POST /logs/{projectId}/publish 로만
- 바뀐 글만 updatedAt = 지금
- 저장 후 공개본(content/logs/<id>.json, published 글만)을 원본에서 다시 만들고, 바뀌었으면 그 파일만 캐시 무효화
권한: 비공개 버킷 logs/* Get·Put, 사이트 버킷 content/logs/* Get·Put + content/projects.json Get, 이 배포 CreateInvalidation.
"""
import json
import os
import time

import boto3
from botocore.exceptions import ClientError

import content_common as cc
import logs_common as lc

LOGS_BUCKET = os.environ["LOGS_BUCKET"]
SITE_BUCKET = os.environ["SITE_BUCKET"]
DISTRIBUTION_ID = os.environ["DISTRIBUTION_ID"]

s3 = boto3.client("s3")
cloudfront = boto3.client("cloudfront")


def lambda_handler(event, context):
    if not lc.authorized(event):
        return cc.respond(401, {"message": "로그인이 필요합니다"})
    project_id = (event.get("pathParameters") or {}).get("projectId")
    if not lc.is_project_id(project_id):
        return cc.respond(400, {"message": "projectId 형식이 아닙니다"})

    projects, _ = lc.read(s3, SITE_BUCKET, "content/projects.json")
    if projects is None:
        return cc.respond(409, {"message": "content/projects.json 이 없어 프로젝트 id를 확인할 수 없어요"})
    if project_id not in lc.project_ids(projects):
        return cc.respond(400, {"message": f"'{project_id}' 는 projects.json 에 없는 프로젝트입니다"})

    if_match = (cc.header(event, "if-match") or "").strip()
    if not if_match:
        return cc.respond(400, {"message": "If-Match 헤더(편집을 시작할 때 받은 ETag)가 필요합니다"})

    raw = cc.raw_body(event)
    if len(raw.encode("utf-8")) > lc.MAX_BYTES:
        return cc.respond(413, {"message": "파일이 1MB를 넘습니다"})
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return cc.respond(400, {"message": "JSON 형식이 아닙니다"})

    key = lc.private_key(project_id)
    old, etag = lc.read(s3, LOGS_BUCKET, key)
    if etag is None and if_match != "*":
        return cc.respond(409, {"message": "기록 파일이 없어요. 새로 불러온 뒤 다시 저장해 주세요"})
    if etag is not None and (if_match == "*" or cc.normalize_etag(if_match) != cc.normalize_etag(etag)):
        return cc.respond(409, {"message": "그 사이 다른 곳에서 수정됐어요. 새로 불러온 뒤 다시 저장해 주세요", "etag": etag})

    try:
        lc.validate(data)
    except cc.ValidationError as error:
        return cc.respond(400, {"message": str(error)})

    lc.stamp(data, old)
    body = lc.dumps(data)
    if len(body) > lc.MAX_BYTES:
        return cc.respond(413, {"message": "파일이 1MB를 넘습니다"})

    try:
        result = lc.put_conditional(s3, LOGS_BUCKET, key, body, etag)
    except ClientError as error:
        if error.response["Error"]["Code"] in lc.CONFLICT_CODES:
            return cc.respond(409, {"message": "그 사이 다른 곳에서 수정됐어요. 새로 불러온 뒤 다시 저장해 주세요"})
        raise
    new_etag = result["ETag"]

    changed, invalidated = lc.publish_public(s3, cloudfront, SITE_BUCKET, DISTRIBUTION_ID, project_id, data, projects)

    print(json.dumps({
        "message": "log saved",
        "by": cc.username(event),
        "file": key,
        "etag": new_etag,
        "bytes": len(body),
        "publicUpdated": changed,
        "at": int(time.time()),
    }, ensure_ascii=False))

    return cc.respond(200, {
        "projectId": project_id,
        "etag": new_etag,
        "content": data,
        "publicUpdated": changed,
        "cacheInvalidated": invalidated,
    }, {"ETag": new_etag})
