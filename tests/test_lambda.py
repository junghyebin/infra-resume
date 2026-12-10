import importlib
import json

import boto3
import pytest
from moto import mock_aws

TABLE_NAME = "test-visitors"
REGION = "ap-northeast-2"


@pytest.fixture
def aws_env(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("AWS_SESSION_TOKEN", "testing")
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("TABLE_NAME", TABLE_NAME)


@pytest.fixture
def table(aws_env):
    with mock_aws():
        dynamodb = boto3.resource("dynamodb", region_name=REGION)
        table = dynamodb.create_table(
            TableName=TABLE_NAME,
            KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
            BillingMode="PAY_PER_REQUEST",
        )
        yield table


# ↓↓↓ 여기부터 새로 추가 (덩어리 4) ↓↓↓
@pytest.fixture
def handler(table):
    import lambda_function

    importlib.reload(lambda_function)
    return lambda_function.lambda_handler


# (덩어리 5)
def get_count(response):
    assert response["statusCode"] == 200
    assert response["headers"]["Content-Type"] == "application/json"
    return json.loads(response["body"])["count"]


# (덩어리 6)
def test_count_goes_up_by_one(table, handler):
    table.put_item(Item={"id": "visitors", "count": 0})

    assert get_count(handler({}, None)) == 1
    assert get_count(handler({}, None)) == 2
    assert get_count(handler({}, None)) == 3

    item = table.get_item(Key={"id": "visitors"})["Item"]
    assert item["count"] == 3


def test_starts_at_one_when_item_is_missing(table, handler):
    assert get_count(handler({}, None)) == 1


def test_body_is_json_with_integer_count(table, handler):
    table.put_item(Item={"id": "visitors", "count": 41})

    body = json.loads(handler({}, None)["body"])

    assert body == {"count": 42}
    assert isinstance(body["count"], int)