"""관리자 POST /logs/{projectId}/publish: 글 하나를 공개하거나 공개 취소 → 공개본 다시 만들기.

- 본문 {"postId": "...", "publish": true|false}, If-Match 필수(지금 원본 ETag와 다르면 409)
- 원본의 그 글 status만 바꿔 저장(S3 조건부 쓰기) → 공개본(published 글만)을 원본에서 다시 만들고 그 파일만 캐시 무효화
- 같은 상태로 다시 보내도 공개본은 다시 만듦 (앞에서 공개본 저장이 실패했어도 재시도로 맞춰짐)
권한: logs_put 과 같음.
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

    try:
        body = json.loads(cc.raw_body(event) or "{}")
    except json.JSONDecodeError:
        return cc.respond(400, {"message": "JSON 형식이 아닙니다"})
    if not isinstance(body, dict) or set(body) - {"postId", "publish"}:
        return cc.respond(400, {"message": "postId, publish 만 보낼 수 있습니다"})
    post_id, publish = body.get("postId"), body.get("publish")
    if not lc.is_project_id(post_id) or not isinstance(publish, bool):
        return cc.respond(400, {"message": "postId(글 id)와 publish(true/false)가 필요합니다"})

    if_match = (cc.header(event, "if-match") or "").strip()
    if not if_match:
        return cc.respond(400, {"message": "If-Match 헤더(마지막으로 받은 ETag)가 필요합니다"})

    projects, _ = lc.read(s3, SITE_BUCKET, "content/projects.json")
    if projects is None:
        return cc.respond(409, {"message": "content/projects.json 이 없어 프로젝트 id를 확인할 수 없어요"})
    if project_id not in lc.project_ids(projects):
        return cc.respond(400, {"message": f"'{project_id}' 는 projects.json 에 없는 프로젝트입니다"})

    key = lc.private_key(project_id)
    data, etag = lc.read(s3, LOGS_BUCKET, key)
    if data is None:
        return cc.respond(404, {"message": "기록 파일이 없어요"})
    if cc.normalize_etag(if_match) != cc.normalize_etag(etag):
        return cc.respond(409, {"message": "그 사이 다른 곳에서 수정됐어요. 새로 불러온 뒤 다시 시도해 주세요", "etag": etag})

    post = next((p for p in data.get("posts", []) if isinstance(p, dict) and p.get("id") == post_id), None)
    if post is None:
        return cc.respond(404, {"message": f"'{post_id}' 글이 없어요 (먼저 저장해 주세요)"})

    post["status"] = "published" if publish else "draft"
    try:
        lc.validate(data)
    except cc.ValidationError as error:
        return cc.respond(400, {"message": str(error)})

    try:
        result = lc.put_conditional(s3, LOGS_BUCKET, key, lc.dumps(data), etag)
    except ClientError as error:
        if error.response["Error"]["Code"] in lc.CONFLICT_CODES:
            return cc.respond(409, {"message": "그 사이 다른 곳에서 수정됐어요. 새로 불러온 뒤 다시 시도해 주세요"})
        raise
    new_etag = result["ETag"]

    changed, invalidated = lc.publish_public(s3, cloudfront, SITE_BUCKET, DISTRIBUTION_ID, project_id, data, projects)

    print(json.dumps({
        "message": "log published" if publish else "log unpublished",
        "by": cc.username(event),
        "file": key,
        "post": post_id,
        "etag": new_etag,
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
