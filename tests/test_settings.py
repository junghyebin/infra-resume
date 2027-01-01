import importlib
import json

import boto3
import pytest
from moto import mock_aws

REGION = "ap-northeast-2"
TABLE = "test-settings"


@pytest.fixture
def env(monkeypatch):
    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"):
        monkeypatch.setenv(key, "testing")
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("SETTINGS_TABLE", TABLE)
    with mock_aws():
        table = boto3.resource("dynamodb", region_name=REGION).create_table(
            TableName=TABLE,
            KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
            BillingMode="PAY_PER_REQUEST",
        )
        import settings_get
        import settings_put

        yield table, importlib.reload(settings_get), importlib.reload(settings_put)


def read(get):
    return json.loads(get.lambda_handler({}, None)["body"])


def save(put, body):
    return put.lambda_handler({
        "body": json.dumps(body),
        "requestContext": {"authorizer": {"jwt": {"claims": {"username": "admin"}}}},
    }, None)["statusCode"]


def test_empty_table_is_plain(env):
    assert read(env[1]) == {"hiddenProjects": [], "seasonTheme": "none", "christmasTheme": False}


@pytest.mark.parametrize("old, season", [(True, "christmas"), (False, "none")])
def test_reads_old_format(env, old, season):
    env[0].put_item(Item={"id": "site", "hiddenProjects": ["lab"], "christmasTheme": old})
    body = read(env[1])
    assert body["seasonTheme"] == season
    assert body["hiddenProjects"] == ["lab"]


@pytest.mark.parametrize("season", ["none", "christmas", "newyear"])
def test_save_and_read(env, season):
    assert save(env[2], {"hiddenProjects": ["lab"], "seasonTheme": season}) == 200
    body = read(env[1])
    assert body == {"hiddenProjects": ["lab"], "seasonTheme": season, "christmasTheme": season == "christmas"}


@pytest.mark.parametrize("body", [
    {"hiddenProjects": []},
    {"hiddenProjects": [], "seasonTheme": "summer"},
    {"hiddenProjects": [], "seasonTheme": True},
    {"hiddenProjects": [], "seasonTheme": ["newyear"]},
    {"hiddenProjects": ["../x"], "seasonTheme": "none"},
    {"hiddenProjects": [], "seasonTheme": "none", "extra": 1},
])
def test_rejects_bad_input(env, body):
    assert save(env[2], body) == 400
    assert env[0].scan()["Count"] == 0
