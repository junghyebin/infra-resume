"""관리자 POST /uploads: 사진을 S3에 직접 올릴 presigned POST 발급.

- 본문 {"folder": "blog"|"projects"|"books"|"logs", "contentType": "image/jpeg"|"image/webp"}
- 저장 위치 uploads/{folder}/{UUID}.{jpg|webp} (파일명은 서버가 정함)
- 1바이트~5MB, 5분 만료, Content-Type 고정
권한: 사이트 버킷 uploads/* 의 PutObject 만.
"""
import json
import os
import time
import uuid

import boto3
from botocore.config import Config

import content_common as cc

BUCKET = os.environ["SITE_BUCKET"]
REGION = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-northeast-2"

# 지역 엔드포인트로 서명 (브라우저가 리다이렉트 없이 바로 올리도록)
s3 = boto3.client(
    "s3",
    region_name=REGION,
    endpoint_url=f"https://s3.{REGION}.amazonaws.com",
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
)

FOLDERS = ("blog", "projects", "books", "logs")
TYPES = {"image/jpeg": "jpg", "image/webp": "webp"}
MAX_BYTES = 5 * 1024 * 1024
EXPIRES = 300


def lambda_handler(event, context):
    try:
        body = json.loads(cc.raw_body(event) or "{}")
    except json.JSONDecodeError:
        return cc.respond(400, {"message": "JSON 형식이 아닙니다"})

    if not isinstance(body, dict) or set(body) - {"folder", "contentType"}:
        return cc.respond(400, {"message": "folder, contentType 만 보낼 수 있습니다"})

    folder = body.get("folder")
    content_type = body.get("contentType")
    if folder not in FOLDERS:
        return cc.respond(400, {"message": "folder는 blog, projects, books, logs 중 하나여야 합니다"})
    if content_type not in TYPES:
        return cc.respond(400, {"message": "JPEG 또는 WebP 이미지만 올릴 수 있습니다"})

    key = f"uploads/{folder}/{uuid.uuid4().hex}.{TYPES[content_type]}"
    post = s3.generate_presigned_post(
        Bucket=BUCKET,
        Key=key,
        Fields={"Content-Type": content_type},
        Conditions=[
            {"Content-Type": content_type},
            ["content-length-range", 1, MAX_BYTES],
        ],
        ExpiresIn=EXPIRES,
    )

    print(json.dumps({
        "message": "upload presigned",
        "by": cc.username(event),
        "key": key,
        "contentType": content_type,
        "at": int(time.time()),
    }))

    return cc.respond(200, {
        "url": post["url"],
        "fields": post["fields"],
        "path": "/" + key,
        "maxBytes": MAX_BYTES,
        "expiresIn": EXPIRES,
    })
