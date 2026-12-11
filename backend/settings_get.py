import json
import os

import boto3

table = boto3.resource("dynamodb").Table(os.environ["SETTINGS_TABLE"])

DEFAULTS = {"hiddenProjects": [], "christmasTheme": True}


def lambda_handler(event, context):
    item = table.get_item(Key={"id": "site"}).get("Item", {})
    settings = {key: item.get(key, default) for key, default in DEFAULTS.items()}

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps(settings),
    }