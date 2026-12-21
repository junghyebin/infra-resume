"""콘텐츠 API(content_put, content_get_admin, uploads_presign) 테스트 — pytest + moto."""
import base64
import copy
import importlib
import json
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

import content_common as cc

REGION = "ap-northeast-2"
BUCKET = "test-site-bucket"
DATA_DIR = Path(__file__).resolve().parents[1] / "frontend" / "data"


def load(name):
    return json.loads((DATA_DIR / f"{name}.json").read_text(encoding="utf-8"))


@pytest.fixture
def aws_env(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("AWS_SESSION_TOKEN", "testing")
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)
    monkeypatch.setenv("AWS_REGION", REGION)
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("SITE_BUCKET", BUCKET)
    monkeypatch.setenv("DISTRIBUTION_ID", "ETESTDIST")


@pytest.fixture
def s3(aws_env):
    with mock_aws():
        client = boto3.client("s3", region_name=REGION)
        client.create_bucket(Bucket=BUCKET, CreateBucketConfiguration={"LocationConstraint": REGION})
        for name in cc.NAMES:
            client.put_object(Bucket=BUCKET, Key=f"content/{name}.json", Body=cc.dumps(load(name)))
        yield client


class FakeCloudFront:
    def __init__(self):
        self.paths = []

    def create_invalidation(self, DistributionId, InvalidationBatch):
        self.paths.extend(InvalidationBatch["Paths"]["Items"])
        return {}


@pytest.fixture
def put(s3):
    import content_put

    importlib.reload(content_put)
    content_put.cloudfront = FakeCloudFront()
    return content_put


@pytest.fixture
def get_admin(s3):
    import content_get_admin

    importlib.reload(content_get_admin)
    return content_get_admin


@pytest.fixture
def presign(s3):
    import uploads_presign

    importlib.reload(uploads_presign)
    return uploads_presign


def etag_of(s3, name):
    return s3.head_object(Bucket=BUCKET, Key=f"content/{name}.json")["ETag"]


def event(name, body=None, if_match=None):
    headers = {"if-match": if_match} if if_match else {}
    return {
        "pathParameters": {"name": name},
        "headers": headers,
        "body": body if isinstance(body, str) else json.dumps(body, ensure_ascii=False),
        "isBase64Encoded": False,
        "requestContext": {"authorizer": {"jwt": {"claims": {"username": "admin-user"}}}},
    }


def call_put(put, s3, name, data):
    return put.lambda_handler(event(name, data, etag_of(s3, name)), None)


def message(response):
    return json.loads(response["body"])["message"]


# ---------- 지금 데이터는 모두 통과 ----------
@pytest.mark.parametrize("name", cc.NAMES)
def test_current_data_is_valid(name):
    cc.validate(
        name,
        load(name),
        skill_keys=cc.skill_keys_of(load("skills")),
        used_tags=cc.tags_of(load("projects")),
    )


# ---------- 정상 저장 ----------
def test_put_saves_and_invalidates_only_that_file(put, s3, capsys):
    data = load("projects")
    data[0]["title"] = "새 제목"
    old = etag_of(s3, "projects")

    response = call_put(put, s3, "projects", data)

    assert response["statusCode"] == 200
    body = json.loads(response["body"])
    assert body["etag"] != old
    assert response["headers"]["ETag"] == body["etag"]
    obj = s3.get_object(Bucket=BUCKET, Key="content/projects.json")
    assert obj["ContentType"] == "application/json"
    assert obj["CacheControl"] == "no-cache"
    assert json.loads(obj["Body"].read())[0]["title"] == "새 제목"
    assert put.cloudfront.paths == ["/content/projects.json"]
    log = capsys.readouterr().out
    assert "admin-user" in log and "content/projects.json" in log


@pytest.mark.parametrize("name", ["journey", "skills", "posts", "profile"])
def test_put_other_files(put, s3, name):
    assert call_put(put, s3, name, load(name))["statusCode"] == 200


# ---------- name / If-Match ----------
@pytest.mark.parametrize("name", ["settings", "../projects", "PROJECTS", "", None])
def test_unknown_name_is_400(put, get_admin, name):
    assert put.lambda_handler(event(name, [], '"x"'), None)["statusCode"] == 400
    assert get_admin.lambda_handler(event(name), None)["statusCode"] == 400


def test_missing_if_match_is_400(put):
    assert put.lambda_handler(event("projects", load("projects")), None)["statusCode"] == 400


def test_etag_mismatch_is_409(put, s3):
    response = put.lambda_handler(event("projects", load("projects"), '"0123456789abcdef"'), None)
    assert response["statusCode"] == 409
    assert json.loads(response["body"])["etag"] == etag_of(s3, "projects")


def test_stale_etag_after_other_save_is_409(put, s3):
    stale = etag_of(s3, "posts")
    data = load("posts")
    data[0]["title"] = "먼저 저장"
    assert call_put(put, s3, "posts", data)["statusCode"] == 200
    response = put.lambda_handler(event("posts", load("posts"), stale), None)
    assert response["statusCode"] == 409


# ---------- 파일별 검증 ----------
def test_unknown_key_is_400(put, s3):
    data = load("projects")
    data[0]["script"] = "<script>"
    response = call_put(put, s3, "projects", data)
    assert response["statusCode"] == 400
    assert "허용되지 않은 키" in message(response)


@pytest.mark.parametrize("href", ["http://example.com", "javascript:alert(1)", "//evil.com", "https://", "https://a b.com"])
def test_bad_link_is_400(put, s3, href):
    data = load("projects")
    data[0]["link"] = [{"label": "GitHub", "href": href}]
    assert call_put(put, s3, "projects", data)["statusCode"] == 400


@pytest.mark.parametrize("href", ["/minwon/report.pdf", "/lab/사내 IT 인프라 구축·운영.pdf"])
def test_site_file_link_is_allowed(put, s3, href):
    data = load("projects")
    data[0]["link"] = [{"label": "발표자료", "href": href, "icon": "pdf"}]
    assert call_put(put, s3, "projects", data)["statusCode"] == 200


def test_profile_link_must_be_https(put, s3):
    data = load("profile")
    data["github"] = "http://github.com/x"
    assert call_put(put, s3, "profile", data)["statusCode"] == 400


@pytest.mark.parametrize("date", ["2026/12", "2026-13", "26-12", "2026-12-32", "2026-1", 202612])
def test_bad_date_is_400(put, s3, date):
    data = load("journey")
    data[0]["start"] = date
    assert call_put(put, s3, "journey", data)["statusCode"] == 400


@pytest.mark.parametrize("photo", [
    "/etc/passwd.jpg",
    "/blog/img/../../x.jpg",
    "https://evil.com/a.jpg",
    "/uploads/other/a.jpg",
    "/blog/img/a.svg",
    "/blog/img/a b.jpg",
])
def test_bad_image_path_is_400(put, s3, photo):
    data = load("posts")
    entry_post = next(p for p in data if p.get("entries"))
    entry_post["entries"][0]["photos"] = [photo]
    assert call_put(put, s3, "posts", data)["statusCode"] == 400


def test_upload_image_path_is_allowed(put, s3):
    data = load("posts")
    entry_post = next(p for p in data if p.get("entries"))
    entry_post["entries"][0]["photos"] = ["/uploads/blog/0123abcd.webp"]
    assert call_put(put, s3, "posts", data)["statusCode"] == 200


# ---------- Blog 대표 사진(cover) ----------
def cover_posts(cover=None):
    """기록 사진이 있는 글 2개. 첫 글에 cover를 넣음."""
    first = {
        "title": "카페 기록", "date": "2026-12-01", "tag": "카페",
        "entries": [
            {"date": "2026-12-01", "name": "가", "photos": ["/uploads/blog/a1.webp", "/uploads/blog/a2.webp"]},
            {"date": "2026-12-02", "name": "나", "photos": ["/uploads/blog/b1.webp"]},
            {"date": "2026-12-03", "name": "다", "photo": "/uploads/blog/c1.jpg"},
        ],
    }
    second = {
        "title": "제빵 기록", "date": "2026-12-01", "tag": "제빵",
        "entries": [{"date": "2026-12-01", "name": "빵", "photos": ["/uploads/blog/z1.webp"]}],
    }
    if cover is not None:
        first["cover"] = cover
    return [first, second]


@pytest.mark.parametrize("cover", [
    [],
    ["/uploads/blog/b1.webp"],
    ["/uploads/blog/b1.webp", "/uploads/blog/a1.webp", "/uploads/blog/c1.jpg"],
])
def test_post_cover_is_allowed(put, s3, cover):
    assert call_put(put, s3, "posts", cover_posts(cover))["statusCode"] == 200


@pytest.mark.parametrize("cover, expected", [
    (["/uploads/blog/a1.webp", "/uploads/blog/a2.webp", "/uploads/blog/b1.webp", "/uploads/blog/c1.jpg"], "posts[0].cover: 최대 3개"),
    (["/uploads/blog/a1.webp", "/uploads/blog/a1.webp"], "posts[0].cover[1]: 대표 사진이 중복"),
    (["/uploads/blog/z1.webp"], "posts[0].cover[0]: 이 글의 기록에 있는 사진만"),     # 다른 글 사진
    (["/uploads/blog/none.webp"], "posts[0].cover[0]: 이 글의 기록에 있는 사진만"),   # 없는 경로
    (["/blog/img/../x.jpg"], "posts[0].cover[0]: 이미지는"),
    ("/uploads/blog/a1.webp", "posts[0].cover: 목록이어야"),
])
def test_bad_post_cover_is_400(put, s3, cover, expected):
    response = call_put(put, s3, "posts", cover_posts(cover))
    assert response["statusCode"] == 400
    assert message(response).startswith(expected)


def test_cover_photo_removed_from_entry_is_400(put, s3):
    data = cover_posts(["/uploads/blog/a2.webp"])
    data[0]["entries"][0]["photos"] = ["/uploads/blog/a1.webp"]  # 기록에서 사진을 지웠는데 cover에 남음
    assert call_put(put, s3, "posts", data)["statusCode"] == 400


@pytest.mark.parametrize("detail", ["https://evil.com/", "../lab/", "lab", "/lab/", "lab/index.html", "Lab/"])
def test_bad_detail_is_400(put, s3, detail):
    data = load("projects")
    data[0]["detail"] = detail
    assert call_put(put, s3, "projects", data)["statusCode"] == 400


def test_tag_not_in_skills_is_400(put, s3):
    data = load("projects")
    data[0]["tags"] = data[0]["tags"] + ["not-a-skill"]
    response = call_put(put, s3, "projects", data)
    assert response["statusCode"] == 400
    assert "not-a-skill" in message(response)


def test_removing_skill_used_by_project_is_400(put, s3):
    used = sorted(cc.tags_of(load("projects")))[0]
    data = load("skills")
    for group in data:
        group["skills"] = [s for s in group["skills"] if s["key"] != used]
    assert call_put(put, s3, "skills", data)["statusCode"] == 400


@pytest.mark.parametrize("bad_id", ["Lab", "lab_1", "", "a" * 41])
def test_bad_id_is_400(put, s3, bad_id):
    data = load("projects")
    data[0]["id"] = bad_id
    assert call_put(put, s3, "projects", data)["statusCode"] == 400


def test_duplicate_id_is_400(put, s3):
    data = load("projects")
    data.append(copy.deepcopy(data[0]))
    assert call_put(put, s3, "projects", data)["statusCode"] == 400


def test_too_long_text_is_400(put, s3):
    data = load("profile")
    data["role"] = "가" * 101
    assert call_put(put, s3, "profile", data)["statusCode"] == 400


def test_too_large_file_is_413(put, s3):
    data = load("posts")
    data.append({"title": "큰 글", "date": "2026-12-01", "content": ["가" * 2000] * 200})
    assert call_put(put, s3, "posts", data)["statusCode"] == 413


def test_not_json_is_400(put, s3):
    assert put.lambda_handler(event("posts", "{not json", etag_of(s3, "posts")), None)["statusCode"] == 400


def test_failed_put_keeps_old_file(put, s3):
    before = s3.get_object(Bucket=BUCKET, Key="content/projects.json")["Body"].read()
    data = load("projects")
    data[0]["detail"] = "https://evil.com/"
    call_put(put, s3, "projects", data)
    assert s3.get_object(Bucket=BUCKET, Key="content/projects.json")["Body"].read() == before
    assert put.cloudfront.paths == []


# ---------- 관리자 GET ----------
def test_get_admin_returns_content_and_etag(get_admin, s3):
    response = get_admin.lambda_handler(event("skills"), None)
    assert response["statusCode"] == 200
    body = json.loads(response["body"])
    assert body["etag"] == etag_of(s3, "skills")
    assert body["content"] == load("skills")


def test_get_admin_missing_file_is_404(get_admin, s3):
    s3.delete_object(Bucket=BUCKET, Key="content/posts.json")
    assert get_admin.lambda_handler(event("posts"), None)["statusCode"] == 404


# ---------- 상세 페이지 details-<id> ----------
DETAIL_IDS = sorted(p.stem for p in (DATA_DIR / "details").glob("*.json"))


def load_detail(pid):
    return json.loads((DATA_DIR / "details" / f"{pid}.json").read_text(encoding="utf-8"))


@pytest.fixture
def s3_details(s3):
    for pid in DETAIL_IDS:
        s3.put_object(Bucket=BUCKET, Key=f"content/details/{pid}.json", Body=cc.dumps(load_detail(pid)))
    return s3


def detail_etag(s3, pid):
    return s3.head_object(Bucket=BUCKET, Key=f"content/details/{pid}.json")["ETag"]


def put_detail(put, s3, pid, data, if_match=None):
    return put.lambda_handler(event(f"details-{pid}", data, if_match or detail_etag(s3, pid)), None)


def small_detail(**blocks_or_keys):
    doc = {"title": "제목", "blocks": [{"type": "paragraph", "text": "문단"}]}
    doc.update(blocks_or_keys)
    return doc


def test_detail_files_exist_for_every_detail_page():
    with_detail = {p["id"] for p in load("projects") if p.get("detail")}
    assert set(DETAIL_IDS) == with_detail


@pytest.mark.parametrize("pid", DETAIL_IDS)
def test_current_details_are_valid(pid):
    cc.validate(f"details-{pid}", load_detail(pid), project_ids={p["id"] for p in load("projects")})


def test_detail_name_mapping():
    assert cc.s3_key("details-lab") == "content/details/lab.json"
    assert cc.s3_key("projects") == "content/projects.json"
    for bad in ("details-", "details-Lab", "details-../x", "details-a/b", "detail-lab", "details-" + "a" * 41):
        assert not cc.is_name(bad)


def test_detail_put_saves_and_invalidates_only_that_file(put, s3_details):
    data = load_detail("lab")
    data["title"] = "새 제목"
    response = put_detail(put, s3_details, "lab", data)
    assert response["statusCode"] == 200
    obj = s3_details.get_object(Bucket=BUCKET, Key="content/details/lab.json")
    assert obj["CacheControl"] == "no-cache"
    assert json.loads(obj["Body"].read())["title"] == "새 제목"
    assert put.cloudfront.paths == ["/content/details/lab.json"]


def test_detail_get_admin(get_admin, s3_details):
    response = get_admin.lambda_handler(event("details-crc"), None)
    assert response["statusCode"] == 200
    body = json.loads(response["body"])
    assert body["name"] == "details-crc"
    assert body["content"] == load_detail("crc")
    assert body["etag"] == detail_etag(s3_details, "crc")


def test_detail_get_admin_missing_is_404(get_admin, s3):
    assert get_admin.lambda_handler(event("details-lab"), None)["statusCode"] == 404


def test_detail_etag_mismatch_is_409(put, s3_details):
    assert put_detail(put, s3_details, "lab", load_detail("lab"), '"stale"')["statusCode"] == 409


def test_detail_unknown_project_is_400(put, s3_details):
    response = put.lambda_handler(event("details-nope", small_detail(), "*"), None)
    assert response["statusCode"] == 400
    assert "projects.json" in message(response)


def test_detail_create_with_star(put, s3):
    pid = "lab"  # s3 fixture에는 details 파일이 없음
    response = put.lambda_handler(event(f"details-{pid}", small_detail(), "*"), None)
    assert response["statusCode"] == 200
    assert s3.head_object(Bucket=BUCKET, Key=f"content/details/{pid}.json")
    # 이미 있으면 * 로 덮어쓸 수 없음
    again = put.lambda_handler(event(f"details-{pid}", small_detail(), "*"), None)
    assert again["statusCode"] == 409


def test_star_cannot_create_main_files(put, s3):
    s3.delete_object(Bucket=BUCKET, Key="content/posts.json")
    assert put.lambda_handler(event("posts", [], "*"), None)["statusCode"] == 409


@pytest.mark.parametrize("block,where", [
    ({"type": "video", "src": "x"}, "type"),
    ({"type": "heading", "level": 1, "text": "x"}, "level"),
    ({"type": "heading", "level": 2, "text": "x", "id": "Bad Id"}, "id"),
    ({"type": "paragraph", "text": "[글](javascript:alert(1))"}, "text"),
    ({"type": "paragraph", "text": "[글](http://example.com)"}, "text"),
    ({"type": "paragraph", "text": "[글](//evil.com)"}, "text"),
    ({"type": "paragraph", "text": "[글](/../etc)"}, "text"),
    ({"type": "paragraph", "text": "x", "html": "<b>"}, "허용되지 않은 키"),
    ({"type": "list", "items": []}, "items"),
    ({"type": "table", "header": ["a", "b"], "rows": [["1"]]}, "rows[0]"),
    ({"type": "table", "header": [], "rows": []}, "비어"),
    ({"type": "code", "text": "x", "lang": "Bad Lang"}, "lang"),
    ({"type": "code", "text": "x" * 10001}, "text"),
    ({"type": "image", "src": "https://evil.com/a.jpg", "alt": "a"}, "src"),
    ({"type": "image", "src": "/uploads/projects/a.webp", "alt": ""}, "alt"),
    ({"type": "details", "summary": "s", "blocks": [{"type": "details", "summary": "t", "blocks": []}]}, "접기"),
    ({"type": "diagram", "name": "../x"}, "name"),
])
def test_bad_block_is_400(put, s3_details, block, where):
    response = put_detail(put, s3_details, "lab", small_detail(blocks=[block]))
    assert response["statusCode"] == 400
    assert where in message(response)


def test_good_blocks_pass():
    doc = small_detail(subtitle="부제", meta=[{"label": "기간", "value": "2026.12"}], blocks=[
        {"type": "heading", "level": 2, "text": "구성", "id": "arch"},
        {"type": "heading", "level": 3, "text": "작은 제목"},
        {"type": "paragraph", "text": "**굵게** `코드` [링크](https://example.com) [파일](/lab/report.pdf)\n둘째 줄"},
        {"type": "list", "ordered": True, "items": ["하나", "둘"]},
        {"type": "table", "header": ["a", "b"], "rows": [["1", "2"]]},
        {"type": "code", "lang": "bash", "text": "$ ls"},
        {"type": "image", "src": "/uploads/projects/0a1b.webp", "alt": "사진", "caption": "설명"},
        {"type": "details", "summary": "더 보기", "blocks": [{"type": "list", "items": ["메모"]}]},
        {"type": "diagram", "name": "lab-1"},
    ])
    cc.validate("details-lab", doc, project_ids={"lab"})


def test_too_many_blocks_is_rejected():
    doc = small_detail(blocks=[{"type": "paragraph", "text": "x"}] * (cc.MAX_BLOCKS + 1))
    with pytest.raises(cc.ValidationError):
        cc.validate("details-lab", doc)


# ---------- 사진 업로드 presigned POST ----------
def presign_event(body):
    return {
        "body": json.dumps(body),
        "isBase64Encoded": False,
        "requestContext": {"authorizer": {"jwt": {"claims": {"username": "admin-user"}}}},
    }


def policy_of(fields):
    return json.loads(base64.b64decode(fields["policy"]))


@pytest.mark.parametrize("folder,ctype,ext", [("blog", "image/jpeg", "jpg"), ("projects", "image/webp", "webp"), ("books", "image/webp", "webp"), ("logs", "image/webp", "webp")])
def test_presign_ok(presign, folder, ctype, ext):
    response = presign.lambda_handler(presign_event({"folder": folder, "contentType": ctype}), None)
    assert response["statusCode"] == 200
    body = json.loads(response["body"])
    key = body["fields"]["key"]
    assert key.startswith(f"uploads/{folder}/") and key.endswith("." + ext)
    assert len(key.split("/")[-1]) == 32 + 1 + len(ext)  # 서버가 만든 UUID 파일명
    assert body["path"] == "/" + key
    assert body["fields"]["Content-Type"] == ctype

    conditions = policy_of(body["fields"])["conditions"]
    assert ["content-length-range", 1, 5 * 1024 * 1024] in conditions
    assert {"Content-Type": ctype} in conditions
    assert {"key": key} in conditions


def test_presign_expires_in_5_minutes(presign):
    from datetime import datetime, timezone

    body = json.loads(presign.lambda_handler(presign_event({"folder": "blog", "contentType": "image/jpeg"}), None)["body"])
    expiration = datetime.strptime(policy_of(body["fields"])["expiration"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    seconds = (expiration - datetime.now(timezone.utc)).total_seconds()
    assert 240 < seconds <= 300


def test_presign_keys_are_unique(presign):
    keys = {
        json.loads(presign.lambda_handler(presign_event({"folder": "blog", "contentType": "image/jpeg"}), None)["body"])["fields"]["key"]
        for _ in range(5)
    }
    assert len(keys) == 5


@pytest.mark.parametrize("body", [
    {"folder": "other", "contentType": "image/jpeg"},
    {"folder": "../content", "contentType": "image/jpeg"},
    {"folder": "blog", "contentType": "image/png"},
    {"folder": "blog", "contentType": "image/svg+xml"},
    {"folder": "blog", "contentType": "image/jpeg", "key": "content/projects.json"},
    {"folder": "blog"},
    [],
])
def test_presign_rejects_bad_request(presign, body):
    assert presign.lambda_handler(presign_event(body), None)["statusCode"] == 400


# ---------- books.json (독서 기록) ----------
def book(**changes):
    data = {
        "id": "test-book",
        "title": "테스트 책",
        "author": "테스트 저자",
        "status": "reading",
        "start": "2026-12-01",
        "lines": [{"date": "2026-12-14", "text": "테스트 문장", "page": 12}],
    }
    data.update(changes)
    return data


def test_books_save_and_invalidate(put, s3):
    data = [book(), book(id="done-book", status="done", end="2026-12-10", review="감상", color="navy",
                     cover="/uploads/books/0123456789abcdef0123456789abcdef.webp")]
    response = call_put(put, s3, "books", data)
    assert response["statusCode"] == 200
    saved = json.loads(s3.get_object(Bucket=BUCKET, Key="content/books.json")["Body"].read())
    assert saved == data
    assert put.cloudfront.paths == ["/content/books.json"]


def test_books_etag_mismatch_is_409(put, s3):
    response = put.lambda_handler(event("books", [book()], '"not-the-etag"'), None)
    assert response["statusCode"] == 409


def test_books_create_with_star_when_missing(put, s3):
    s3.delete_object(Bucket=BUCKET, Key="content/books.json")
    assert put.lambda_handler(event("books", [book()], "*"), None)["statusCode"] == 200
    # 이미 있으면 * 로 덮어쓸 수 없음
    assert put.lambda_handler(event("books", [book()], "*"), None)["statusCode"] == 409


def test_books_get_admin(get_admin, s3):
    response = get_admin.lambda_handler({"pathParameters": {"name": "books"}}, None)
    assert response["statusCode"] == 200
    assert json.loads(response["body"])["content"] == []


@pytest.mark.parametrize("changes,where", [
    ({"status": "paused"}, "status"),
    ({"author": ""}, "author"),
    ({"start": "2026/12/01"}, "start"),
    ({"end": "어제"}, "end"),
    ({"cover": "/uploads/blog/0123.webp"}, "cover"),
    ({"cover": "https://example.com/a.jpg"}, "cover"),
    ({"cover": "/uploads/books/../content/x.webp"}, "cover"),
    ({"color": "#ff0000"}, "color"),
    ({"review": "가" * 501}, "review"),
    ({"memo": "가" * 201}, "memo"),
    ({"memo": 3}, "memo"),
    ({"cadence": "monthly"}, "cadence"),
    ({"cadence": None}, "cadence"),
    ({"rating": 5}, ": 허용되지 않은 키 rating"),
    ({"lines": [{"date": "2026-12-14", "text": "가" * 1001}]}, "lines[0].text"),
    ({"lines": [{"date": "2026-12-14", "text": "문장", "page": 0}]}, "lines[0].page"),
    ({"lines": [{"date": "12/14", "text": "문장"}]}, "lines[0].date"),
    ({"lines": [{"date": "2026-12-14"}]}, "lines[0].text"),
    ({"lines": [{"date": "2026-12-14", "text": "문장", "note": "x"}]}, "lines[0]"),
])
def test_bad_book_is_400(put, s3, changes, where):
    response = call_put(put, s3, "books", [book(**changes)])
    assert response["statusCode"] == 400
    assert message(response).startswith(f"books[0]{where}" if where.startswith(":") else f"books[0].{where}")


def test_duplicate_book_id_is_400(put, s3):
    response = call_put(put, s3, "books", [book(), book()])
    assert response["statusCode"] == 400
    assert "중복" in message(response)


def test_book_end_can_be_null(put, s3):
    assert call_put(put, s3, "books", [book(end=None)])["statusCode"] == 200


def test_book_memo_and_cadence_are_saved(put, s3):
    data = [book(memo="짧은 메모", cadence="weekly"), book(id="daily-book", cadence="daily")]
    assert call_put(put, s3, "books", data)["statusCode"] == 200
    saved = json.loads(s3.get_object(Bucket=BUCKET, Key="content/books.json")["Body"].read())
    assert saved[0]["memo"] == "짧은 메모" and saved[0]["cadence"] == "weekly"


def test_several_lines_on_the_same_day_are_allowed(put, s3):
    lines = [
        {"date": "2026-12-14", "text": "첫 문장", "page": 3},
        {"date": "2026-12-14", "text": "둘째 문장"},
        {"date": "2026-12-14", "text": "첫 문장", "page": 3},  # 같은 날 같은 문장도 막지 않음
    ]
    assert call_put(put, s3, "books", [book(lines=lines)])["statusCode"] == 200
    saved = json.loads(s3.get_object(Bucket=BUCKET, Key="content/books.json")["Body"].read())
    assert saved[0]["lines"] == lines  # 순서(입력 순) 그대로
