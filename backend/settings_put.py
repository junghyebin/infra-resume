import base64
import json
import os
import re
import time

import boto3

table = boto3.resource("dynamodb").Table(os.environ["SETTINGS_TABLE"])

ALLOWED_KEYS = {"hiddenProjects", "seasonTheme"}
SEASONS = ("none", "christmas", "newyear")
PROJECT_ID = re.compile(r"^[a-z0-9-]{1,40}$")
HEADERS = {"Content-Type": "application/json"}


def respond(status, body):
    return {"statusCode": status, "headers": HEADERS, "body": json.dumps(body)}


def lambda_handler(event, context):
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8")

    try:
        body = json.loads(raw)
    except json.JSONDecodeError:
        return respond(400, {"message": "JSON 형식이 아닙니다"})

    if not isinstance(body, dict) or set(body) - ALLOWED_KEYS:
        return respond(400, {"message": "허용되지 않은 설정이 있습니다"})

    hidden = body.get("hiddenProjects", [])
    if (
        not isinstance(hidden, list)
        or len(hidden) > 50
        or not all(isinstance(p, str) and PROJECT_ID.match(p) for p in hidden)
    ):
        return respond(400, {"message": "hiddenProjects 형식이 올바르지 않습니다"})

    season = body.get("seasonTheme")
    if season not in SEASONS:
        return respond(400, {"message": "seasonTheme은 none/christmas/newyear 중 하나여야 합니다"})

    claims = event["requestContext"]["authorizer"]["jwt"]["claims"]
    item = {
        "id": "site",
        "hiddenProjects": sorted(set(hidden)),
        "seasonTheme": season,
        "updatedAt": int(time.time()),
        "updatedBy": claims.get("username", "unknown"),
    }
    table.put_item(Item=item)

    print(json.dumps({
        "message": "settings updated",
        "by": item["updatedBy"],
        "hiddenProjects": item["hiddenProjects"],
        "seasonTheme": season,
    }))

    return respond(200, {"hiddenProjects": item["hiddenProjects"], "seasonTheme": season})