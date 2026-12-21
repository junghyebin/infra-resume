"""개발 기록(devlog) 공통: 검증 + 공개본 만들기 + S3 도우미.

- 원본(초안 포함) = 비공개 버킷 logs/<projectId>.json  (관리자 API로만 읽고 씀)
- 공개본          = 사이트 버킷 content/logs/<projectId>.json  (published 글만, 내부 필드 제거)
  공개본은 항상 서버가 원본에서 다시 만듦 (build_public) → 초안이 공개본에 들어갈 길이 없음
- 표준 라이브러리만 사용 (응답·헤더 도우미는 content_common 재사용)
"""
import json
import re
import time

from botocore.exceptions import ClientError, ParamValidationError

import content_common as cc

# 태그 고정 목록 (여기 한 곳에서만 정의 → GET 응답·공개본의 "tags"로 화면에 전달, 순서 = 태그 색 순서)
TAGS = ("설계", "DB", "네트워크", "보안", "모니터링", "백업", "CI/CD", "K8s")

STATUS = ("draft", "published")
MAX_BYTES = 1024 * 1024   # 원본 파일 전체 1MB
BODY_MAX = 20000          # 글 본문(마크다운) 2만 자
SUMMARY_MAX = 300
ICON_MAX = 16             # 이모지 1개 (합자 포함)
POST_MAX = 300
INTRO_MAX = 30
INTRO_TEXT = 2000

PROJECT_ID_RE = re.compile(r"^[a-z0-9-]{1,40}$")
DAY_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")
STAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
COVER_RE = re.compile(r"^/uploads/logs/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(jpg|jpeg|png|webp)$")
# 본문 이미지: 관리자가 올린 사진(/uploads/logs/) 또는 사이트 안 이미지 경로
SITE_IMAGE_RE = re.compile(r"^/[A-Za-z0-9._~/%-]{1,300}\.(jpg|jpeg|png|webp|gif|svg)$")
SITE_PATH_RE = re.compile(r"^/[A-Za-z0-9._~/%#?=&-]{0,300}$")
CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

# 마크다운 안 링크·이미지: [글](주소), ![설명](경로) — 화면(log.js)도 같은 모양만 링크로 그림
MD_LINK_RE = re.compile(r"(!?)\[([^\]\n]*)\]\(([^)\n]*)\)")
FENCE_RE = re.compile(r"^```.*?^```[ \t]*$", re.S | re.M)
INLINE_CODE_RE = re.compile(r"`[^`\n]*`")

FILE_KEYS = {"title", "intro", "posts"}
POST_KEYS = {"id", "date", "title", "icon", "cover", "tags", "summary", "body", "status", "updatedAt"}
PUBLIC_POST_KEYS = ("id", "date", "title", "icon", "cover", "tags", "summary", "body")  # 공개본에 남기는 키 (순서 유지)
INTRO_TYPES = {
    "heading": ({"type", "text"}, ("text",)),
    "paragraph": ({"type", "text"}, ("text",)),
    "callout": ({"type", "icon", "text"}, ("text",)),
    "toggle": ({"type", "summary", "text"}, ("summary",)),
    "list": ({"type", "items"}, ("items",)),
}


def private_key(project_id):
    return f"logs/{project_id}.json"


def public_key(project_id):
    return f"content/logs/{project_id}.json"


def is_project_id(value):
    return isinstance(value, str) and bool(PROJECT_ID_RE.match(value))


def now_stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


# ---------- 검증 ----------
def _fail(path, message):
    raise cc.ValidationError(f"{path}: {message}")


def _text(value, path, max_len, multiline=False):
    if not isinstance(value, str):
        _fail(path, "문자열이어야 합니다")
    if len(value) > max_len:
        _fail(path, f"{max_len}자 이하여야 합니다")
    if CONTROL_RE.search(value):
        _fail(path, "허용되지 않는 문자가 있습니다")
    if not multiline and ("\n" in value or "\r" in value):
        _fail(path, "줄바꿈 없이 한 줄로 적어 주세요")


def _href_ok(href):
    href = href.strip()
    if href.startswith("/") and not href.startswith("//"):
        return ".." not in href and bool(SITE_PATH_RE.match(href))
    try:
        cc._https(href, "link")
    except cc.ValidationError:
        return False
    return True


def _image_ok(src):
    src = src.strip()
    if ".." in src or src.startswith("//"):
        return False
    return bool(COVER_RE.match(src) or SITE_IMAGE_RE.match(src))


def check_markdown(value, path, max_len):
    """링크는 https:// 또는 /경로, 이미지는 /uploads/logs/ 또는 사이트 안 이미지만 (코드 안의 글은 검사 안 함)."""
    _text(value, path, max_len, multiline=True)
    plain = INLINE_CODE_RE.sub("", FENCE_RE.sub("", value))
    for m in MD_LINK_RE.finditer(plain):
        is_image, target = m.group(1) == "!", m.group(3)
        if is_image and not _image_ok(target):
            _fail(path, f"이미지 '{target[:80]}' 는 /uploads/logs/ 또는 사이트 안 이미지 경로만 됩니다")
        if not is_image and not _href_ok(target):
            _fail(path, f"링크 '{target[:80]}' 는 https:// 또는 /경로 만 됩니다")


def _intro(blocks):
    if not isinstance(blocks, list):
        _fail("intro", "목록이어야 합니다")
    if len(blocks) > INTRO_MAX:
        _fail("intro", f"최대 {INTRO_MAX}개까지입니다")
    for i, b in enumerate(blocks):
        path = f"intro[{i}]"
        if not isinstance(b, dict) or b.get("type") not in INTRO_TYPES:
            _fail(f"{path}.type", "다음 중 하나여야 합니다: " + ", ".join(INTRO_TYPES))
        allowed, required = INTRO_TYPES[b["type"]]
        cc._obj(b, path, allowed, required)
        t = b["type"]
        if t == "heading":
            _text(b["text"], f"{path}.text", cc.SHORT)
        elif t in ("paragraph", "callout"):
            check_markdown(b["text"], f"{path}.text", INTRO_TEXT)
            if "icon" in b:
                _text(b["icon"], f"{path}.icon", ICON_MAX)
        elif t == "toggle":
            _text(b["summary"], f"{path}.summary", cc.SHORT)
            if "text" in b:
                check_markdown(b["text"], f"{path}.text", INTRO_TEXT)
        elif t == "list":
            items = b["items"]
            if not isinstance(items, list) or len(items) > 50:
                _fail(f"{path}.items", "최대 50개 목록이어야 합니다")
            for k, item in enumerate(items):
                check_markdown(item, f"{path}.items[{k}]", cc.SHORT * 2)


def _post(post, path, seen):
    cc._obj(post, path, POST_KEYS, ("id", "date", "title", "status"))
    if not is_project_id(post["id"]):
        _fail(f"{path}.id", "영문 소문자·숫자·하이픈(-) 1~40자여야 합니다")
    if post["id"] in seen:
        _fail(f"{path}.id", f"'{post['id']}' 가 중복됩니다")
    seen.add(post["id"])
    if not isinstance(post["date"], str) or not DAY_RE.match(post["date"]):
        _fail(f"{path}.date", "날짜는 YYYY-MM-DD 형식이어야 합니다")
    _text(post["title"], f"{path}.title", cc.SHORT)
    if post["status"] not in STATUS:
        _fail(f"{path}.status", "draft 또는 published 여야 합니다")
    if "icon" in post:
        _text(post["icon"], f"{path}.icon", ICON_MAX)
    if "cover" in post:
        if not isinstance(post["cover"], str) or ".." in post["cover"] or not COVER_RE.match(post["cover"]):
            _fail(f"{path}.cover", "커버는 /uploads/logs/ 에 올린 사진만 됩니다")
    tags = post.get("tags", [])
    if not isinstance(tags, list) or len(tags) > len(TAGS):
        _fail(f"{path}.tags", "목록이어야 합니다")
    for k, tag in enumerate(tags):
        if tag not in TAGS:
            _fail(f"{path}.tags[{k}]", "다음 중 하나여야 합니다: " + ", ".join(TAGS))
    if len(set(tags)) != len(tags):
        _fail(f"{path}.tags", "같은 태그가 두 번 있습니다")
    if "summary" in post:
        _text(post["summary"], f"{path}.summary", SUMMARY_MAX, multiline=True)
    if "body" in post:
        check_markdown(post["body"], f"{path}.body", BODY_MAX)
    if "updatedAt" in post and (not isinstance(post["updatedAt"], str) or not STAMP_RE.match(post["updatedAt"])):
        _fail(f"{path}.updatedAt", "YYYY-MM-DDTHH:MM:SSZ 형식이어야 합니다")


def validate(data):
    """원본 파일 검사. 문제가 있으면 ValidationError("경로: 이유")."""
    cc._obj(data, "log", FILE_KEYS)
    if "title" in data:
        _text(data["title"], "log.title", cc.SHORT)
    _intro(data.get("intro", []))
    posts = data.get("posts", [])
    if not isinstance(posts, list):
        _fail("posts", "목록이어야 합니다")
    if len(posts) > POST_MAX:
        _fail("posts", f"최대 {POST_MAX}개까지입니다")
    seen = set()
    for i, post in enumerate(posts):
        _post(post, f"posts[{i}]", seen)


# ---------- 저장 전 서버가 정하는 값 ----------
def _same(a, b):
    strip = lambda p: {k: v for k, v in p.items() if k not in ("updatedAt", "status")}
    return strip(a) == strip(b)


def stamp(new, old, now=None):
    """PUT 저장용: status는 저장으로 바꿀 수 없음(기존 글은 이전 값, 새 글은 draft) + 바뀐 글만 updatedAt 갱신.

    공개·공개 취소는 publish API로만 → 저장 요청에 status: published 를 넣어도 초안은 공개되지 않음.
    """
    now = now or now_stamp()
    before = {p["id"]: p for p in (old or {}).get("posts", []) if isinstance(p, dict) and "id" in p}
    for post in new.get("posts", []):
        prev = before.get(post["id"])
        post["status"] = prev.get("status", "draft") if prev else "draft"
        if prev and _same(post, prev) and prev.get("updatedAt"):
            post["updatedAt"] = prev["updatedAt"]
        else:
            post["updatedAt"] = now
    return new


def build_public(data, fallback_title=""):
    """원본 → 공개본: published 글만, 허용 키만 (status·updatedAt 등 내부 필드 제거)."""
    posts = []
    for post in data.get("posts", []):
        if not isinstance(post, dict) or post.get("status") != "published":
            continue
        out = {key: post[key] for key in PUBLIC_POST_KEYS if key in post}
        out.setdefault("tags", [])
        out.setdefault("body", "")
        posts.append(out)
    return {
        "title": data.get("title") or fallback_title,
        "intro": data.get("intro", []),
        "tags": list(TAGS),
        "posts": posts,
    }


def dumps(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


# ---------- S3 도우미 ----------
# ListBucket 권한이 없어 없는 파일은 403(AccessDenied)으로 올 수 있음
MISSING_CODES = ("NoSuchKey", "404", "NotFound", "AccessDenied", "403")
CONFLICT_CODES = ("PreconditionFailed", "412", "ConditionalRequestConflict", "409")


def read(s3, bucket, key):
    """(내용, ETag) — 없으면 (None, None)."""
    try:
        obj = s3.get_object(Bucket=bucket, Key=key)
    except ClientError as error:
        if error.response["Error"]["Code"] in MISSING_CODES:
            return None, None
        raise
    return json.loads(obj["Body"].read().decode("utf-8")), obj["ETag"]


def read_bytes(s3, bucket, key):
    try:
        return s3.get_object(Bucket=bucket, Key=key)["Body"].read()
    except ClientError as error:
        if error.response["Error"]["Code"] in MISSING_CODES:
            return None
        raise


def put_conditional(s3, bucket, key, body, etag):
    """etag가 None이면 새 파일(이미 있으면 실패), 아니면 그 ETag일 때만 덮어씀."""
    args = {"Bucket": bucket, "Key": key, "Body": body, "ContentType": "application/json", "CacheControl": "no-cache"}
    try:
        if etag is None:
            return s3.put_object(IfNoneMatch="*", **args)
        return s3.put_object(IfMatch=etag, **args)
    except ParamValidationError:
        # IfMatch를 모르는 예전 boto3 (로컬 테스트 등): 앞의 ETag 비교만으로 보호
        return s3.put_object(**args)


def project_title(projects, project_id):
    for p in projects or []:
        if isinstance(p, dict) and p.get("id") == project_id:
            return p.get("title") or project_id
    return project_id


def project_ids(projects):
    return {p.get("id") for p in (projects or []) if isinstance(p, dict)}


def publish_public(s3, cloudfront, site_bucket, distribution_id, project_id, data, projects):
    """공개본을 원본에서 다시 만들어 저장. 내용이 같으면 쓰지 않음. 반환: (바뀌었는지, 무효화 성공 여부)."""
    key = public_key(project_id)
    public = build_public(data, project_title(projects, project_id))
    body = dumps(public)
    current = read_bytes(s3, site_bucket, key)
    if current == body:
        return False, True
    if current is None and not public["posts"]:
        return False, True  # 공개 글이 하나도 없고 공개본도 아직 없으면 만들지 않음
    s3.put_object(Bucket=site_bucket, Key=key, Body=body, ContentType="application/json", CacheControl="no-cache")
    try:
        cloudfront.create_invalidation(
            DistributionId=distribution_id,
            InvalidationBatch={
                "Paths": {"Quantity": 1, "Items": ["/" + key]},
                "CallerReference": f"log-{project_id}-{time.time_ns()}",
            },
        )
        return True, True
    except ClientError as error:
        print(json.dumps({"message": "invalidation failed", "file": key, "error": str(error)}))
        return True, False


def authorized(event):
    """API Gateway JWT 검사기를 통과한 요청인지 (검사기가 막지만 한 번 더 확인)."""
    try:
        claims = event["requestContext"]["authorizer"]["jwt"]["claims"]
    except (KeyError, TypeError):
        return False
    return bool(claims)
