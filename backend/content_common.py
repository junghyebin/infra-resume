"""콘텐츠(content/*.json) 공통 도우미: 파일별 검증 + Lambda 응답.

외부 라이브러리 없이 표준 라이브러리만 사용 (Lambda 3개와 infra/scripts/seed_content.py가 같이 씀).
검증 실패는 ValidationError("경로: 이유")로 알려 줌 → 관리자 화면에 그대로 표시.
"""
import base64
import json
import re
from urllib.parse import urlparse

NAMES = ("projects", "journey", "skills", "posts", "profile", "books")
# 아직 S3에 없을 때 관리자가 If-Match: * 로 새로 만들 수 있는 파일 (나중에 추가된 파일이라 seed 전이어도 시작 가능)
CREATABLE = ("books",)
MAX_BYTES = 500 * 1024  # 파일 전체 500KB
SHORT = 200             # 제목·라벨 같은 짧은 문구
LONG = 2000             # 문단

ID_RE = re.compile(r"^[a-z0-9-]{1,40}$")
DATE_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$")
DETAIL_RE = re.compile(r"^[a-z0-9-]{1,40}/$")
IMAGE_RE = re.compile(
    r"^/(blog/img|lab/img|uploads/(blog|projects))/"
    r"[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(jpg|jpeg|png|webp)$"
)
# 프로젝트 링크에만 허용하는 사이트 안 파일 (예: /minwon/minwon-project-report.pdf, /lab/사내 IT 인프라 구축·운영.pdf)
# 파일 이름: 영문·숫자·한글로 시작, 공백·가운뎃점(·)·._- 허용
SITE_FILE_RE = re.compile(r"^/[a-z0-9-]{1,40}/[A-Za-z0-9가-힣][A-Za-z0-9가-힣 ._\u00b7-]{0,120}\.(pdf|jpg|jpeg|png|webp)$")
# 책 표지: 관리자 화면에서 올린 사진만 (/uploads/books/<서버가 정한 파일명>)
COVER_RE = re.compile(r"^/uploads/books/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(jpg|jpeg|png|webp)$")
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$")
CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
UNSAFE_URL_RE = re.compile(r"[\s\"'<>\\]")


class ValidationError(ValueError):
    pass


# ---------- 기본 검사 ----------
def _fail(path, message):
    raise ValidationError(f"{path}: {message}")


def _obj(value, path, allowed, required=()):
    if not isinstance(value, dict):
        _fail(path, "객체여야 합니다")
    extra = sorted(set(value) - set(allowed))
    if extra:
        _fail(path, "허용되지 않은 키 " + ", ".join(extra))
    for key in required:
        if value.get(key) in (None, "", []):
            _fail(f"{path}.{key}", "필수 항목입니다")
    return value


def _list(value, path, max_items):
    if not isinstance(value, list):
        _fail(path, "목록이어야 합니다")
    if len(value) > max_items:
        _fail(path, f"최대 {max_items}개까지입니다")
    return value


def _text(value, path, max_len=SHORT):
    if not isinstance(value, str):
        _fail(path, "문자열이어야 합니다")
    if len(value) > max_len:
        _fail(path, f"{max_len}자 이하여야 합니다")
    if CONTROL_RE.search(value):
        _fail(path, "허용되지 않는 문자가 있습니다")


def _text_list(value, path, max_items, max_len=SHORT):
    _list(value, path, max_items)
    for i, item in enumerate(value):
        _text(item, f"{path}[{i}]", max_len)


def _date(value, path):
    if not isinstance(value, str) or not DATE_RE.match(value):
        _fail(path, "날짜는 YYYY-MM 또는 YYYY-MM-DD 형식이어야 합니다")


def _https(value, path):
    if not isinstance(value, str) or len(value) > 500 or not value.startswith("https://"):
        _fail(path, "링크는 https:// 로 시작해야 합니다")
    if UNSAFE_URL_RE.search(value) or CONTROL_RE.search(value) or not urlparse(value).netloc:
        _fail(path, "올바른 링크가 아닙니다")


def _project_href(value, path):
    """프로젝트 링크: https:// 또는 사이트 안 폴더의 파일(pdf·이미지)."""
    if isinstance(value, str) and ".." not in value and SITE_FILE_RE.match(value):
        return
    _https(value, path)


def _image(value, path):
    if not isinstance(value, str) or ".." in value or not IMAGE_RE.match(value):
        _fail(path, "이미지는 /blog/img/, /lab/img/, /uploads/ 아래의 안전한 파일명(jpg·png·webp)만 됩니다")


def _bool(value, path):
    if not isinstance(value, bool):
        _fail(path, "true/false 여야 합니다")


def _int(value, path, low, high):
    if not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high:
        _fail(path, f"{low}~{high} 사이 정수여야 합니다")


def _key(value, path):
    if not isinstance(value, str) or not ID_RE.match(value):
        _fail(path, "영문 소문자·숫자·하이픈(-) 1~40자여야 합니다")


def _choice(value, path, choices):
    if value not in choices:
        _fail(path, "다음 중 하나여야 합니다: " + ", ".join(choices))


def _opt(obj, key, path, check, *args, nullable=False):
    """키가 있을 때만 검사 (nullable이면 null 허용)."""
    if key not in obj:
        return
    value = obj[key]
    if value is None:
        if nullable:
            return
        _fail(f"{path}.{key}", "값이 비어 있습니다")
    check(value, f"{path}.{key}", *args)


def _unique_id(item, path, seen):
    _key(item["id"], f"{path}.id")
    if item["id"] in seen:
        _fail(f"{path}.id", f"'{item['id']}' 가 중복됩니다")
    seen.add(item["id"])


# ---------- projects.json ----------
PROJECT_KEYS = {
    "id", "title", "short", "type", "start", "end", "role", "context", "nowText", "summary",
    "tags", "badges", "flow", "details", "link", "detail", "featured", "color",
}


def _projects(data, skill_keys):
    _list(data, "projects", 100)
    seen = set()
    for i, p in enumerate(data):
        path = f"projects[{i}]"
        _obj(p, path, PROJECT_KEYS, ("id", "title", "type", "start"))
        _unique_id(p, path, seen)
        for key in ("title", "short", "role", "context", "nowText"):
            _opt(p, key, path, _text, SHORT)
        _opt(p, "summary", path, _text, LONG)
        _choice(p["type"], f"{path}.type", ("personal", "team"))
        _date(p["start"], f"{path}.start")
        _opt(p, "end", path, _date, nullable=True)
        _opt(p, "badges", path, _text_list, 30)
        _opt(p, "details", path, _text_list, 30, LONG)
        _opt(p, "featured", path, _bool)
        _opt(p, "color", path, _int, 1, 8)

        if "tags" in p:
            _list(p["tags"], f"{path}.tags", 40)
            for j, tag in enumerate(p["tags"]):
                _key(tag, f"{path}.tags[{j}]")
                if skill_keys is not None and tag not in skill_keys:
                    _fail(f"{path}.tags[{j}]", f"'{tag}' 는 skills.json 에 없는 기술입니다")

        if "detail" in p and p["detail"] is not None:
            if not isinstance(p["detail"], str) or not DETAIL_RE.match(p["detail"]):
                _fail(f"{path}.detail", "사이트 안 폴더 주소(예: lab/)만 됩니다")

        if "flow" in p:
            _list(p["flow"], f"{path}.flow", 12)
            for j, step in enumerate(p["flow"]):
                spath = f"{path}.flow[{j}]"
                _obj(step, spath, {"small", "text"}, ("text",))
                _text(step["text"], f"{spath}.text")
                _opt(step, "small", spath, _text)

        if "link" in p:
            _list(p["link"], f"{path}.link", 5)
            for j, link in enumerate(p["link"]):
                lpath = f"{path}.link[{j}]"
                _obj(link, lpath, {"label", "href", "icon"}, ("label", "href"))
                _text(link["label"], f"{lpath}.label", 60)
                _project_href(link["href"], f"{lpath}.href")
                _opt(link, "icon", lpath, _key)


# ---------- journey.json ----------
JOURNEY_KEYS = {
    "id", "kind", "title", "org", "area", "location", "start", "end", "status", "employment",
    "skills", "badge", "badges", "summary", "details",
}


def _journey(data):
    _list(data, "journey", 100)
    seen = set()
    for i, j in enumerate(data):
        path = f"journey[{i}]"
        _obj(j, path, JOURNEY_KEYS, ("id", "kind", "title", "start"))
        _unique_id(j, path, seen)
        _choice(j["kind"], f"{path}.kind", ("work", "education", "certification", "etc"))
        for key in ("title", "org", "area", "location", "status", "badge"):
            _opt(j, key, path, _text, SHORT)
        _opt(j, "summary", path, _text, LONG)
        _date(j["start"], f"{path}.start")
        _opt(j, "end", path, _date, nullable=True)
        if "employment" in j:
            _choice(j["employment"], f"{path}.employment", ("full-time", "intern"))
        _opt(j, "badges", path, _text_list, 30)
        if "skills" in j:
            _list(j["skills"], f"{path}.skills", 60)
            for k, key in enumerate(j["skills"]):
                _key(key, f"{path}.skills[{k}]")
        if "details" in j:
            _list(j["details"], f"{path}.details", 30)
            for k, item in enumerate(j["details"]):
                dpath = f"{path}.details[{k}]"
                if isinstance(item, str):
                    _text(item, dpath, LONG)
                else:
                    _obj(item, dpath, {"heading", "items"}, ("heading",))
                    _text(item["heading"], f"{dpath}.heading")
                    _opt(item, "items", dpath, _text_list, 30, LONG)


# ---------- skills.json ----------
def _skills(data, used_tags):
    _list(data, "skills", 30)
    keys = set()
    for i, group in enumerate(data):
        path = f"skills[{i}]"
        _obj(group, path, {"category", "highlight", "highlightLabel", "skills"}, ("category", "skills"))
        _text(group["category"], f"{path}.category", 60)
        _opt(group, "highlight", path, _int, 1, 99)
        _opt(group, "highlightLabel", path, _text, 60)
        _list(group["skills"], f"{path}.skills", 60)
        for k, skill in enumerate(group["skills"]):
            spath = f"{path}.skills[{k}]"
            _obj(skill, spath, {"key", "label", "highlight", "note"}, ("key", "label"))
            _key(skill["key"], f"{spath}.key")
            _text(skill["label"], f"{spath}.label", 60)
            _opt(skill, "highlight", spath, _int, 1, 99)
            if "note" in skill:
                _choice(skill["note"], f"{spath}.note", ("edu", "work", "pending"))
            # 같은 기술이 여러 분야에 나올 수 있음(예: DynamoDB) → 같은 분야 안에서만 중복 금지
            if (group["category"], skill["key"]) in keys:
                _fail(f"{spath}.key", f"'{skill['key']}' 가 같은 분야에 중복됩니다")
            keys.add((group["category"], skill["key"]))

    if used_tags:
        all_keys = {key for _, key in keys}
        missing = sorted(set(used_tags) - all_keys)
        if missing:
            _fail("skills", "프로젝트가 쓰는 기술을 지울 수 없습니다: " + ", ".join(missing))


# ---------- posts.json ----------
POST_KEYS = {"title", "date", "tag", "summary", "content", "entries", "url", "draft", "example", "cover"}
COVER_MAX = 3
ENTRY_KEYS = {"date", "name", "address", "photo", "photos", "memo", "example"}


def _posts(data):
    _list(data, "posts", 200)
    for i, post in enumerate(data):
        path = f"posts[{i}]"
        _obj(post, path, POST_KEYS, ("title", "date"))
        _text(post["title"], f"{path}.title")
        _date(post["date"], f"{path}.date")
        _opt(post, "tag", path, _text, 20)
        _opt(post, "summary", path, _text, LONG)
        _opt(post, "content", path, _text_list, 200, LONG)
        _opt(post, "url", path, _https)
        _opt(post, "draft", path, _bool)
        _opt(post, "example", path, _bool)
        if "entries" in post:
            _list(post["entries"], f"{path}.entries", 200)
            for k, entry in enumerate(post["entries"]):
                epath = f"{path}.entries[{k}]"
                _obj(entry, epath, ENTRY_KEYS, ("date", "name"))
                _date(entry["date"], f"{epath}.date")
                _text(entry["name"], f"{epath}.name")
                _opt(entry, "address", epath, _text)
                _opt(entry, "memo", epath, _text, LONG)
                _opt(entry, "example", epath, _bool)
                _opt(entry, "photo", epath, _image)
                if "photos" in entry:
                    _list(entry["photos"], f"{epath}.photos", 10)
                    for n, photo in enumerate(entry["photos"]):
                        _image(photo, f"{epath}.photos[{n}]")
        if "cover" in post:
            _post_cover(post, path)


def _post_cover(post, path):
    """대표 사진: 최대 3개(큰 칸, 작은 칸, 작은 칸 순), 중복 금지, 그 글 entries의 사진(photos·photo)만."""
    cover = post["cover"]
    _list(cover, f"{path}.cover", COVER_MAX)
    own = set()
    for entry in post.get("entries") or []:
        if isinstance(entry.get("photos"), list):
            own.update(entry["photos"])
        if isinstance(entry.get("photo"), str):
            own.add(entry["photo"])
    seen = set()
    for n, src in enumerate(cover):
        cpath = f"{path}.cover[{n}]"
        _image(src, cpath)
        if src in seen:
            _fail(cpath, "대표 사진이 중복됐습니다")
        if src not in own:
            _fail(cpath, "이 글의 기록에 있는 사진만 대표 사진으로 고를 수 있습니다")
        seen.add(src)


# ---------- books.json (독서 기록) ----------
BOOK_KEYS = {"id", "title", "author", "status", "cadence", "start", "end", "cover", "color", "memo", "review", "lines"}
LINE_KEYS = {"date", "text", "page"}
BOOK_STATUS = ("reading", "done")
BOOK_CADENCE = ("daily", "weekly")  # 읽는 주기 (없으면 daily)
# 표지 사진이 없을 때 쓰는 글자 표지 색 (사이트 CSS의 .book-color-<값>과 같은 이름)
BOOK_COLORS = ("green", "navy", "burgundy", "mustard", "plum", "slate")
BOOK_MAX = 300
LINE_MAX = 500          # 책 한 권의 문장 수
LINE_TEXT = 1000        # 문장 하나
REVIEW_MAX = 500        # 한 줄 감상
MEMO_MAX = 200          # 책 메모 (짧게)
# 같은 날짜의 문장 여러 개 허용 (하루에 여러 문장)


def _cover(value, path):
    if not isinstance(value, str) or ".." in value or not COVER_RE.match(value):
        _fail(path, "표지는 /uploads/books/ 아래의 안전한 파일명(jpg·png·webp)만 됩니다")


def _books(data):
    _list(data, "books", BOOK_MAX)
    seen = set()
    for i, book in enumerate(data):
        path = f"books[{i}]"
        _obj(book, path, BOOK_KEYS, ("id", "title", "author", "status", "start"))
        _unique_id(book, path, seen)
        _text(book["title"], f"{path}.title")
        _text(book["author"], f"{path}.author", 100)
        _choice(book["status"], f"{path}.status", BOOK_STATUS)
        _opt(book, "cadence", path, _choice, BOOK_CADENCE)
        _date(book["start"], f"{path}.start")
        _opt(book, "end", path, _date, nullable=True)
        _opt(book, "memo", path, _text, MEMO_MAX)
        _opt(book, "cover", path, _cover)
        _opt(book, "color", path, _choice, BOOK_COLORS)
        _opt(book, "review", path, _text, REVIEW_MAX)
        if "lines" in book:
            _list(book["lines"], f"{path}.lines", LINE_MAX)
            for k, line in enumerate(book["lines"]):
                lpath = f"{path}.lines[{k}]"
                _obj(line, lpath, LINE_KEYS, ("date", "text"))
                _date(line["date"], f"{lpath}.date")
                _text(line["text"], f"{lpath}.text", LINE_TEXT)
                _opt(line, "page", lpath, _int, 1, 99999)


# ---------- profile.json ----------
PROFILE_KEYS = {"name", "nameEn", "role", "summary", "about", "email", "linkedin", "github"}


def _profile(data):
    _obj(data, "profile", PROFILE_KEYS, ("name", "role"))
    for key in ("name", "nameEn", "role"):
        _opt(data, key, "profile", _text, 100)
    _opt(data, "summary", "profile", _text, LONG)
    _opt(data, "about", "profile", _text_list, 6, LONG)
    if "email" in data:
        if not isinstance(data["email"], str) or not EMAIL_RE.match(data["email"]):
            _fail("profile.email", "이메일 형식이 아닙니다")
    _opt(data, "linkedin", "profile", _https)
    _opt(data, "github", "profile", _https)


# ---------- details/<id>.json (프로젝트 상세 페이지) ----------
DETAIL_NAME_RE = re.compile(r"^details-([a-z0-9-]{1,40})$")
DETAIL_KEYS = {"title", "subtitle", "meta", "blocks"}
BLOCK_KEYS = {
    "heading": ({"type", "level", "text", "id"}, ("text",)),
    "paragraph": ({"type", "text"}, ("text",)),
    "list": ({"type", "ordered", "items"}, ("items",)),
    "table": ({"type", "header", "rows"}, ()),
    "code": ({"type", "lang", "text"}, ("text",)),
    "image": ({"type", "src", "alt", "caption"}, ("src", "alt")),
    "details": ({"type", "summary", "blocks"}, ("summary",)),
    "diagram": ({"type", "name"}, ("name",)),
}
BLOCK_TYPES = tuple(BLOCK_KEYS)
MAX_BLOCKS = 300
CODE_MAX = 10000
LANG_RE = re.compile(r"^[a-z0-9+-]{1,20}$")
INLINE_LINK_RE = re.compile(r"\[([^\]]*)\]\(([^)]*)\)")
SITE_PATH_RE = re.compile(r"^/[A-Za-z0-9._~/%-]*$")


def detail_id(name):
    """'details-lab' → 'lab', 그 외 None."""
    m = DETAIL_NAME_RE.match(name or "")
    return m.group(1) if m else None


def is_name(name):
    return name in NAMES or detail_id(name) is not None


def s3_key(name):
    pid = detail_id(name)
    return f"content/details/{pid}.json" if pid else f"content/{name}.json"


def _inline(value, path, max_len=LONG):
    """문단 글: **굵게**, `코드`, [글](https://… 또는 /경로) 만 꾸밈으로 읽음 → 링크 주소만 검사."""
    _text(value, path, max_len)
    for m in INLINE_LINK_RE.finditer(value):
        href = m.group(2)
        if href.startswith("/") and not href.startswith("//"):
            if ".." in href or not SITE_PATH_RE.match(href) or len(href) > 300:
                _fail(path, f"링크 '{href}' 는 사이트 안 경로(/폴더/…)여야 합니다")
        else:
            try:
                _https(href, path)
            except ValidationError:
                _fail(path, f"링크 '{href}' 는 https:// 또는 /경로 만 됩니다")


def _blocks(blocks, path, depth, counter):
    _list(blocks, path, MAX_BLOCKS)
    for i, b in enumerate(blocks):
        bpath = f"{path}[{i}]"
        counter[0] += 1
        if counter[0] > MAX_BLOCKS:
            _fail(path, f"블록은 모두 합쳐 {MAX_BLOCKS}개까지입니다")
        if not isinstance(b, dict):
            _fail(bpath, "객체여야 합니다")
        _choice(b.get("type"), f"{bpath}.type", BLOCK_TYPES)
        allowed, required = BLOCK_KEYS[b["type"]]
        _obj(b, bpath, allowed, required)
        t = b["type"]
        if t == "heading":
            if b.get("level") not in (2, 3) or isinstance(b.get("level"), bool):
                _fail(f"{bpath}.level", "2 또는 3 이어야 합니다")
            _text(b["text"], f"{bpath}.text")
            _opt(b, "id", bpath, _key)
        elif t == "paragraph":
            _inline(b["text"], f"{bpath}.text")
        elif t == "list":
            _opt(b, "ordered", bpath, _bool)
            _list(b["items"], f"{bpath}.items", 100)
            for k, item in enumerate(b["items"]):
                _inline(item, f"{bpath}.items[{k}]")
        elif t == "table":
            header = b.get("header", [])
            _list(header, f"{bpath}.header", 12)
            for k, cell in enumerate(header):
                _inline(cell, f"{bpath}.header[{k}]", SHORT)
            _list(b.get("rows", []), f"{bpath}.rows", 100)
            width = len(header)
            for r, row in enumerate(b.get("rows", [])):
                _list(row, f"{bpath}.rows[{r}]", 12)
                if width and len(row) != width:
                    _fail(f"{bpath}.rows[{r}]", f"칸 수가 머리글({width}칸)과 같아야 합니다")
                for k, cell in enumerate(row):
                    _inline(cell, f"{bpath}.rows[{r}][{k}]")
            if not header and not b.get("rows"):
                _fail(bpath, "표가 비어 있습니다")
        elif t == "code":
            _text(b["text"], f"{bpath}.text", CODE_MAX)
            if "lang" in b and (not isinstance(b["lang"], str) or not LANG_RE.match(b["lang"])):
                _fail(f"{bpath}.lang", "영문 소문자·숫자 20자 이하여야 합니다")
        elif t == "image":
            _image(b["src"], f"{bpath}.src")
            _text(b["alt"], f"{bpath}.alt")
            _opt(b, "caption", bpath, _inline, SHORT * 2)
        elif t == "details":
            if depth > 0:
                _fail(bpath, "접기 안에 접기는 넣을 수 없습니다")
            _text(b["summary"], f"{bpath}.summary")
            _blocks(b.get("blocks", []), f"{bpath}.blocks", depth + 1, counter)
        elif t == "diagram":
            _key(b["name"], f"{bpath}.name")


def _details(data, name, project_ids):
    pid = detail_id(name)
    if project_ids is not None and pid not in project_ids:
        _fail("name", f"'{pid}' 는 projects.json 에 없는 프로젝트입니다")
    _obj(data, "details", DETAIL_KEYS, ("title",))
    _text(data["title"], "details.title")
    _opt(data, "subtitle", "details", _text)
    if "meta" in data:
        _list(data["meta"], "details.meta", 20)
        for i, m in enumerate(data["meta"]):
            mpath = f"details.meta[{i}]"
            _obj(m, mpath, {"label", "value"}, ("label", "value"))
            _text(m["label"], f"{mpath}.label", 60)
            _text(m["value"], f"{mpath}.value", 400)
    _blocks(data.get("blocks", []), "details.blocks", 0, [0])


def validate(name, data, skill_keys=None, used_tags=None, project_ids=None):
    """name 파일 내용 data를 검사. 문제가 있으면 ValidationError.

    skill_keys: projects 검사용, 현재 skills.json의 기술 키 집합 (None이면 확인 생략)
    used_tags: skills 검사용, 현재 projects.json이 쓰는 기술 키 집합
    project_ids: details-<id> 검사용, 현재 projects.json의 id 집합 (None이면 확인 생략)
    """
    if detail_id(name):
        _details(data, name, project_ids)
    elif name == "projects":
        _projects(data, skill_keys)
    elif name == "journey":
        _journey(data)
    elif name == "skills":
        _skills(data, used_tags)
    elif name == "posts":
        _posts(data)
    elif name == "profile":
        _profile(data)
    elif name == "books":
        _books(data)
    else:
        _fail("name", "허용되지 않은 파일입니다")


def skill_keys_of(skills):
    return {s.get("key") for g in (skills or []) for s in (g.get("skills") or []) if isinstance(s, dict)}


def tags_of(projects):
    return {t for p in (projects or []) if isinstance(p, dict) for t in (p.get("tags") or [])}


def dumps(data):
    """S3에 저장하는 형태 (사람이 읽기 쉽게 들여쓰기, 한글 그대로)."""
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


# ---------- Lambda 응답 도우미 ----------
JSON_HEADERS = {"Content-Type": "application/json", "Cache-Control": "no-store"}


def respond(status, body, headers=None):
    return {
        "statusCode": status,
        "headers": {**JSON_HEADERS, **(headers or {})},
        "body": json.dumps(body, ensure_ascii=False),
    }


def raw_body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8")
    return raw


def header(event, name):
    for key, value in (event.get("headers") or {}).items():
        if key.lower() == name:
            return value
    return None


def username(event):
    try:
        claims = event["requestContext"]["authorizer"]["jwt"]["claims"]
    except (KeyError, TypeError):
        return "unknown"
    return claims.get("username") or claims.get("cognito:username") or claims.get("sub") or "unknown"


def normalize_etag(value):
    value = (value or "").strip()
    if value.startswith("W/"):
        value = value[2:]
    return value.strip('"')
