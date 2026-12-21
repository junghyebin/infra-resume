"""개발 기록 API(logs_get, logs_put, logs_publish) 테스트 — pytest + moto.

핵심: 초안은 공개본(content/logs/<id>.json)에 절대 들어가지 않고, 공개 취소하면 바로 빠짐.
"""
import importlib
import json

import boto3
import pytest
from moto import mock_aws

import content_common as cc
import logs_common as lc

REGION = "ap-northeast-2"
SITE = "test-site-bucket"
LOGS = "test-logs-bucket"
PROJECTS = [{"id": "lab", "title": "사내 IT 인프라"}, {"id": "crc", "title": "CRC"}]


@pytest.fixture
def aws_env(monkeypatch):
    for key, value in {
        "AWS_ACCESS_KEY_ID": "testing", "AWS_SECRET_ACCESS_KEY": "testing", "AWS_SESSION_TOKEN": "testing",
        "AWS_DEFAULT_REGION": REGION, "AWS_REGION": REGION,
        "SITE_BUCKET": SITE, "LOGS_BUCKET": LOGS, "DISTRIBUTION_ID": "ETESTDIST",
    }.items():
        monkeypatch.setenv(key, value)
    monkeypatch.delenv("AWS_PROFILE", raising=False)


@pytest.fixture
def s3(aws_env):
    with mock_aws():
        client = boto3.client("s3", region_name=REGION)
        for bucket in (SITE, LOGS):
            client.create_bucket(Bucket=bucket, CreateBucketConfiguration={"LocationConstraint": REGION})
        client.put_object(Bucket=SITE, Key="content/projects.json", Body=cc.dumps(PROJECTS))
        yield client


class FakeCloudFront:
    def __init__(self):
        self.paths = []

    def create_invalidation(self, DistributionId, InvalidationBatch):
        self.paths.extend(InvalidationBatch["Paths"]["Items"])
        return {}


def _load(module_name):
    module = importlib.import_module(module_name)
    importlib.reload(module)
    if hasattr(module, "cloudfront"):
        module.cloudfront = FakeCloudFront()
    return module


@pytest.fixture
def get(s3):
    return _load("logs_get")


@pytest.fixture
def put(s3):
    return _load("logs_put")


@pytest.fixture
def pub(s3):
    return _load("logs_publish")


CLAIMS = {"authorizer": {"jwt": {"claims": {"username": "admin-user"}}}}


def event(project_id, body=None, if_match=None, auth=True):
    return {
        "pathParameters": {"projectId": project_id},
        "headers": {"if-match": if_match} if if_match else {},
        "body": body if isinstance(body, str) or body is None else json.dumps(body, ensure_ascii=False),
        "isBase64Encoded": False,
        "requestContext": CLAIMS if auth else {},
    }


def post(pid="first", status="draft", **extra):
    base = {"id": pid, "date": "2026-12-20", "title": "VPC 설계", "tags": ["설계", "네트워크"], "body": "## 목표\n본문", "status": status}
    base.update(extra)
    return base


def doc(*posts, **extra):
    base = {"title": "개발 기록", "intro": [{"type": "callout", "icon": "💡", "text": "**소개** 문구"}], "posts": list(posts)}
    base.update(extra)
    return base


def body_of(response):
    return json.loads(response["body"])


def private_etag(s3, pid="lab"):
    return s3.head_object(Bucket=LOGS, Key=f"logs/{pid}.json")["ETag"]


def public_of(s3, pid="lab"):
    try:
        return json.loads(s3.get_object(Bucket=SITE, Key=f"content/logs/{pid}.json")["Body"].read())
    except s3.exceptions.NoSuchKey:
        return None


def create(put, data, pid="lab"):
    response = put.lambda_handler(event(pid, data, "*"), None)
    assert response["statusCode"] == 200, response["body"]
    return body_of(response)


def publish(pub, s3, post_id, value=True, pid="lab"):
    return pub.lambda_handler(event(pid, {"postId": post_id, "publish": value}, private_etag(s3, pid)), None)


# ---------- 401: 로그인 정보 없이 Lambda까지 와도 막힘 ----------
def test_without_login_is_401(get, put, pub):
    assert get.lambda_handler(event("lab", auth=False), None)["statusCode"] == 401
    assert put.lambda_handler(event("lab", doc(), "*", auth=False), None)["statusCode"] == 401
    assert pub.lambda_handler(event("lab", {"postId": "a", "publish": True}, "x", auth=False), None)["statusCode"] == 401


# ---------- 읽기 ----------
def test_get_missing_is_404_with_tags(get):
    response = get.lambda_handler(event("lab"), None)
    assert response["statusCode"] == 404
    assert body_of(response)["tags"] == list(lc.TAGS)


def test_get_returns_draft_and_etag(get, put, s3):
    create(put, doc(post()))
    response = get.lambda_handler(event("lab"), None)
    body = body_of(response)
    assert response["statusCode"] == 200
    assert body["etag"] == private_etag(s3) == response["headers"]["ETag"]
    assert body["content"]["posts"][0]["status"] == "draft"


# ---------- 저장 ----------
def test_put_creates_private_file_only(put, s3):
    body = create(put, doc(post()))
    assert body["content"]["posts"][0]["status"] == "draft"
    assert lc.STAMP_RE.match(body["content"]["posts"][0]["updatedAt"])
    assert public_of(s3) is None  # 공개 글이 없으면 공개본도 안 만듦
    assert put.cloudfront.paths == []


def test_put_cannot_publish_new_post(put, s3):
    body = create(put, doc(post(status="published")))
    assert body["content"]["posts"][0]["status"] == "draft"
    assert public_of(s3) is None


def test_put_keeps_existing_status(put, pub, s3):
    create(put, doc(post()))
    assert publish(pub, s3, "first")["statusCode"] == 200
    data = doc(post(status="draft", title="고친 제목"))
    response = put.lambda_handler(event("lab", data, private_etag(s3)), None)
    assert body_of(response)["content"]["posts"][0]["status"] == "published"
    assert public_of(s3)["posts"][0]["title"] == "고친 제목"


def test_updated_at_changes_only_for_edited_post(put, s3):
    first = create(put, doc(post("a"), post("b")))["content"]["posts"]
    data = doc(dict(first[0]), dict(first[1], title="바뀜", updatedAt="2000-01-01T00:00:00Z"))
    stamped = lc.stamp(data, {"posts": first}, now="2030-01-01T00:00:00Z")["posts"]
    assert stamped[0]["updatedAt"] == first[0]["updatedAt"]
    assert stamped[1]["updatedAt"] == "2030-01-01T00:00:00Z"


def test_put_without_if_match_is_400(put):
    assert put.lambda_handler(event("lab", doc()), None)["statusCode"] == 400


def test_put_star_on_existing_file_is_409(put, s3):
    create(put, doc())
    assert put.lambda_handler(event("lab", doc(), "*"), None)["statusCode"] == 409


def test_put_stale_etag_is_409(put, s3):
    create(put, doc())
    old = private_etag(s3)
    assert put.lambda_handler(event("lab", doc(post()), old), None)["statusCode"] == 200
    response = put.lambda_handler(event("lab", doc(post(title="덮어쓰기")), old), None)
    assert response["statusCode"] == 409
    assert json.loads(s3.get_object(Bucket=LOGS, Key="logs/lab.json")["Body"].read())["posts"][0]["title"] == "VPC 설계"


def test_put_missing_file_with_etag_is_409(put):
    assert put.lambda_handler(event("lab", doc(), '"abc"'), None)["statusCode"] == 409


@pytest.mark.parametrize("pid", ["nope", "../x", "LAB", ""])
def test_unknown_project_is_400(put, pub, pid):
    assert put.lambda_handler(event(pid, doc(), "*"), None)["statusCode"] == 400
    assert pub.lambda_handler(event(pid, {"postId": "a", "publish": True}, "x"), None)["statusCode"] == 400


def test_too_large_is_413(put):
    assert put.lambda_handler(event("lab", "x" * (lc.MAX_BYTES + 1), "*"), None)["statusCode"] == 413


@pytest.mark.parametrize("bad, where", [
    (doc(post(tags=["없는태그"])), "tags[0]"),
    (doc(post(tags=["DB", "DB"])), "tags"),
    (doc(post(date="2026-12")), "date"),
    (doc(post(id="Bad Id")), "id"),
    (doc(post(), post()), "중복"),
    (doc(post(extra=1)), "허용되지 않은 키"),
    (doc(post(status="secret")), "status"),
    (doc(post(cover="/blog/img/a.jpg")), "cover"),
    (doc(post(cover="/uploads/logs/../x.jpg")), "cover"),
    (doc(post(body="x" * (lc.BODY_MAX + 1))), "body"),
    (doc(post(body="[클릭](javascript:alert(1))")), "링크"),
    (doc(post(body="[피싱](http://example.com)")), "링크"),
    (doc(post(body="[밖](//evil.example)")), "링크"),
    (doc(post(body="![사진](https://evil.example/a.jpg)")), "이미지"),
    (doc(post(body="![사진](/uploads/logs/../../content/x.jpg)")), "이미지"),
    (doc(post(body="![사진](/uploads/logs/a.exe)")), "이미지"),
    (doc(post(title="a\nb")), "title"),
    (doc(intro=[{"type": "script", "text": "x"}]), "intro[0].type"),
    (doc(intro=[{"type": "callout", "text": "[x](data:text/html,1)"}]), "링크"),
    ({"posts": [], "secret": 1}, "허용되지 않은 키"),
])
def test_bad_document_is_400(put, bad, where):
    response = put.lambda_handler(event("lab", bad, "*"), None)
    assert response["statusCode"] == 400
    assert where in body_of(response)["message"]


def test_good_markdown_passes():
    body = "\n".join([
        "# 제목", "## 소제목", "**굵게** `코드` [문서](https://docs.aws.amazon.com/) [안](/lab/)",
        "- 목록", "1. 번호", "- [ ] 할 일", "- [x] 끝", "> 💡 박스",
        "```bash", "echo '[x](javascript:no)'  # 코드 안은 검사 안 함", "```",
        "| a | b |", "|---|---|", "| 1 | 2 |",
        "![구성도](/uploads/logs/abc123.webp)", "![사이트 그림](/lab/img/net.png)",
        ":::toggle 접기", "안쪽 `[y](javascript:z)`", ":::",
    ])
    lc.validate(doc(post(body=body, cover="/uploads/logs/abc.webp", icon="🛠️", summary="요약")))


# ---------- 공개 / 공개 취소 ----------
def test_publish_puts_only_published_posts_in_public(put, pub, s3):
    create(put, doc(post("open", title="공개 글"), post("secret", title="초안 글", body="내부 IP 10.0.0.1")))
    response = publish(pub, s3, "open")
    assert response["statusCode"] == 200
    public = public_of(s3)
    assert [p["id"] for p in public["posts"]] == ["open"]
    raw = s3.get_object(Bucket=SITE, Key="content/logs/lab.json")["Body"].read().decode("utf-8")
    assert "초안 글" not in raw and "10.0.0.1" not in raw
    assert "status" not in raw and "updatedAt" not in raw
    assert set(public["posts"][0]) <= set(lc.PUBLIC_POST_KEYS)
    assert public["tags"] == list(lc.TAGS)
    assert pub.cloudfront.paths == ["/content/logs/lab.json"]


def test_unpublish_removes_post_from_public(put, pub, s3):
    create(put, doc(post("a"), post("b")))
    publish(pub, s3, "a")
    publish(pub, s3, "b")
    assert [p["id"] for p in public_of(s3)["posts"]] == ["a", "b"]
    response = publish(pub, s3, "a", False)
    assert response["statusCode"] == 200
    assert [p["id"] for p in public_of(s3)["posts"]] == ["b"]
    assert body_of(response)["content"]["posts"][0]["status"] == "draft"
    publish(pub, s3, "b", False)
    assert public_of(s3)["posts"] == []


def test_deleting_published_post_removes_it_from_public(put, pub, s3):
    create(put, doc(post("a"), post("b")))
    publish(pub, s3, "a")
    saved = body_of(put.lambda_handler(event("lab", doc(post("b")), private_etag(s3)), None))
    assert saved["publicUpdated"] is True
    assert public_of(s3)["posts"] == []


def test_publish_stale_etag_is_409(put, pub, s3):
    create(put, doc(post("a")))
    response = pub.lambda_handler(event("lab", {"postId": "a", "publish": True}, '"stale"'), None)
    assert response["statusCode"] == 409
    assert public_of(s3) is None


def test_publish_unknown_post_is_404(put, pub, s3):
    create(put, doc(post("a")))
    assert publish(pub, s3, "zzz")["statusCode"] == 404


@pytest.mark.parametrize("payload", [{"postId": "a"}, {"postId": "a", "publish": "yes"}, {"postId": "a", "publish": True, "status": "x"}, {}])
def test_publish_bad_body_is_400(put, pub, s3, payload):
    create(put, doc(post("a")))
    assert pub.lambda_handler(event("lab", payload, private_etag(s3)), None)["statusCode"] == 400


def test_public_is_not_rewritten_when_unchanged(put, pub, s3):
    create(put, doc(post("a")))
    publish(pub, s3, "a")
    pub.cloudfront.paths.clear()
    put.cloudfront.paths.clear()
    response = put.lambda_handler(event("lab", doc(post("a")), private_etag(s3)), None)
    assert body_of(response)["publicUpdated"] is False
    assert put.cloudfront.paths == []


def test_build_public_never_includes_drafts():
    data = doc(post("d1"), post("p1", status="published"), post("d2", status="draft"))
    out = lc.build_public(data, "x")
    assert [p["id"] for p in out["posts"]] == ["p1"]
