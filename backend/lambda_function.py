import json
import os

import boto3

# 테이블 이름은 환경 변수에서 읽어옴 (코드에 직접 적지 않음)
table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])


def lambda_handler(event, context):
    # ADD: DB가 한 번에 1을 더함 → 동시에 접속해도 숫자가 꼬이지 않음
    response = table.update_item(
        Key={"id": "visitors"},
        UpdateExpression="ADD #c :inc",
        ExpressionAttributeNames={"#c": "count"},  # count는 예약어라 별명 사용
        ExpressionAttributeValues={":inc": 1},
        ReturnValues="UPDATED_NEW",  # 더한 뒤의 새 값을 돌려받음
    )

    count = int(response["Attributes"]["count"])
    print(json.dumps({"message": "visitor count updated", "count": count}))

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps({"count": count}),
    }