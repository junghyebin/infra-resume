"""배포된 실제 API 확인 (pytest -m smoke). 방문자 수 API는 전체에서 1번만 호출."""
import json
import os
import urllib.error
import urllib.request

import pytest

API_BASE = os.environ.get("API_BASE", "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com")
API_URL = os.environ.get("API_URL", f"{API_BASE}/count")
SITE_ORIGIN = "https://hyebinjung.com"

pytestmark = pytest.mark.smoke


def request(url, method="GET", body=None):
    req = urllib.request.Request(url, method=method, data=body, headers={"Origin": SITE_ORIGIN})
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read()


# ---------- 방문자 수: 한 번만 호출해서 여러 검사에 같이 씀 ----------
@pytest.fixture(scope="module")
def count_response():
    status, headers, raw = request(API_URL)
    return status, headers, json.loads(raw)


def test_api_returns_count(count_response):
    status, headers, body = count_response

    assert status == 200
    assert "application/json" in headers.get("Content-Type", "")
    assert isinstance(body["count"], int)
    assert body["count"] > 0


def test_cors_allows_my_site(count_response):
    _, headers, _ = count_response

    assert headers.get("Access-Control-Allow-Origin") == SITE_ORIGIN


# ---------- 설정 API (로그인 없음) ----------
def test_settings_get():
    status, headers, raw = request(f"{API_BASE}/settings")
    body = json.loads(raw)

    assert status == 200
    assert isinstance(body["hiddenProjects"], list)
    assert body["seasonTheme"] in ("none", "christmas", "newyear")


# ---------- 관리자 API는 로그인 없이 막혀야 함 ----------
def test_content_put_without_login_is_401():
    status, _, _ = request(f"{API_BASE}/content/projects", method="PUT", body=b"[]")

    assert status == 401


# 개발 기록 API: 원본(초안 포함)은 로그인 없이 읽을 수도, 쓸 수도 없어야 함
@pytest.mark.parametrize("method, path", [
    ("GET", "/logs/lab"),
    ("PUT", "/logs/lab"),
    ("POST", "/logs/lab/publish"),
])
def test_logs_without_login_is_401(method, path):
    status, _, _ = request(f"{API_BASE}{path}", method=method, body=None if method == "GET" else b"{}")

    assert status == 401
