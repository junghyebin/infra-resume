"""관리자 GET /content/{name}: 편집 시작용으로 현재 내용 + ETag 반환.

권한: 사이트 버킷 content/* 의 GetObject 만.
"""
import json
import os

import boto3
from botocore.exceptions import ClientError

import content_common as cc

BUCKET = os.environ["SITE_BUCKET"]
s3 = boto3.client("s3")


def lambda_handler(event, context):
    name = (event.get("pathParameters") or {}).get("name")
    if name not in cc.NAMES:
        return cc.respond(400, {"message": "허용되지 않은 파일입니다"})

    try:
        obj = s3.get_object(Bucket=BUCKET, Key=f"content/{name}.json")
    except ClientError as error:
        # ListBucket 권한이 없어 없는 파일은 403(AccessDenied)으로 올 수 있음
        if error.response["Error"]["Code"] in ("NoSuchKey", "404", "AccessDenied", "403"):
            return cc.respond(404, {"message": f"content/{name}.json 이 없어요 (seed 스크립트를 먼저 실행하세요)"})
        raise

    try:
        content = json.loads(obj["Body"].read().decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return cc.respond(500, {"message": f"content/{name}.json 이 JSON 형식이 아니에요"})

    etag = obj["ETag"]
    return cc.respond(200, {"name": name, "etag": etag, "content": content}, {"ETag": etag})
