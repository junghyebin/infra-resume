import json
import os

import boto3

table = boto3.resource("dynamodb").Table(os.environ["SETTINGS_TABLE"])

SEASONS = ("none", "christmas", "newyear")


def lambda_handler(event, context):
    item = table.get_item(Key={"id": "site"}).get("Item", {})

    season = item.get("seasonTheme")
    if season not in SEASONS:  # seasonTheme이 생기기 전에 저장된 설정
        season = "christmas" if item.get("christmasTheme") else "none"

    settings = {
        "hiddenProjects": item.get("hiddenProjects", []),
        "seasonTheme": season,
        "christmasTheme": season == "christmas",  # 예전 화면(캐시된 script.js) 호환용
    }

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps(settings),
    }