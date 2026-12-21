"""관리자 GET /logs/{projectId}: 개발 기록 원본(초안 포함) + ETag.

- 원본은 비공개 버킷 logs/<projectId>.json, 아직 없으면 404 (편집 화면은 빈 문서로 시작해 If-Match: * 로 만듦)
- 응답에 태그 고정 목록(logs_common.TAGS)도 같이 보냄
권한: 비공개 버킷 logs/* 의 GetObject 만.
"""
import os

import boto3

import content_common as cc
import logs_common as lc

LOGS_BUCKET = os.environ["LOGS_BUCKET"]
s3 = boto3.client("s3")


def lambda_handler(event, context):
    if not lc.authorized(event):
        return cc.respond(401, {"message": "로그인이 필요합니다"})
    project_id = (event.get("pathParameters") or {}).get("projectId")
    if not lc.is_project_id(project_id):
        return cc.respond(400, {"message": "projectId 형식이 아닙니다"})

    try:
        content, etag = lc.read(s3, LOGS_BUCKET, lc.private_key(project_id))
    except ValueError:
        return cc.respond(500, {"message": "기록 파일이 JSON 형식이 아니에요"})
    if content is None:
        return cc.respond(404, {"message": "아직 기록이 없어요", "projectId": project_id, "tags": list(lc.TAGS)})
    return cc.respond(200, {"projectId": project_id, "etag": etag, "content": content, "tags": list(lc.TAGS)}, {"ETag": etag})
