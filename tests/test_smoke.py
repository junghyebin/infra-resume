import json
import os
import urllib.request

import pytest

API_URL = os.environ.get(
    "API_URL",
    "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com/count",
)
SITE_ORIGIN = "https://hyebinjung.com"

pytestmark = pytest.mark.smoke


def call_api():
    request = urllib.request.Request(API_URL, headers={"Origin": SITE_ORIGIN})
    with urllib.request.urlopen(request, timeout=10) as response:
        return response.status, response.headers, json.loads(response.read())


def test_api_returns_count():
    status, headers, body = call_api()

    assert status == 200
    assert "application/json" in headers.get("Content-Type", "")
    assert isinstance(body["count"], int)


def test_count_increases_on_each_call():
    _, _, first = call_api()
    _, _, second = call_api()

    assert second["count"] > first["count"]


def test_cors_allows_my_site():
    _, headers, _ = call_api()

    assert headers.get("Access-Control-Allow-Origin") == SITE_ORIGIN