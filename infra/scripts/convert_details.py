"""상세 페이지(frontend/<폴더>/index.html)의 <main> → frontend/data/details/<id>.json 블록 변환.

실행 (저장소 맨 위 폴더에서, 표준 라이브러리만 사용):
    python infra/scripts/convert_details.py            # JSON 생성 + 다이어그램 <template> 갱신 + 비교 보고
    python infra/scripts/convert_details.py --dry-run  # 파일은 안 쓰고 보고만

- 블록 종류: heading / paragraph / list / table / code / image / details / diagram (그 외 구조는 가장 가까운 블록으로 옮기고 보고)
- 글 안 꾸밈은 **굵게**, `코드`, [글](https:// 또는 /경로) 와 줄바꿈(\\n)만
- SVG·HTML 구성도는 diagram 블록 + 같은 페이지 index.html 의 <template id="diagram-<name>"> 로 (원본 <main>은 그대로 둠)
- 원본과 블록 수·글자 수를 비교하고, 빠지거나 바뀐 부분을 목록으로 출력
"""
import argparse
import html
import json
import re
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FRONT = ROOT / "frontend"
OUT_DIR = FRONT / "data" / "details"
sys.path.insert(0, str(ROOT / "backend"))
import content_common as cc  # noqa: E402

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
INLINE = {"b", "strong", "i", "em", "code", "a", "span", "small", "br", "sup", "sub", "mark", "u", "abbr", "kbd", "s"}
TPL_START = "<!-- detail-diagrams:start (convert_details.py가 만듦, 직접 고치지 말 것) -->"
TPL_END = "<!-- detail-diagrams:end -->"


# ---------- 아주 작은 DOM ----------
class Node:
    def __init__(self, tag, attrs=None, parent=None):
        self.tag = tag
        self.attrs = dict(attrs or [])
        self.children = []
        self.parent = parent
        self.start = self.end = None  # 원본 문자열 위치 (SVG 그대로 옮길 때)

    @property
    def classes(self):
        return (self.attrs.get("class") or "").split()

    def has(self, cls):
        return cls in self.classes

    def elements(self):
        return [c for c in self.children if isinstance(c, Node)]

    def find_all(self, pred):
        out = []
        for c in self.elements():
            if pred(c):
                out.append(c)
            out.extend(c.find_all(pred))
        return out

    def find(self, pred):
        found = self.find_all(pred)
        return found[0] if found else None

    def text(self):
        parts = []
        for c in self.children:
            if isinstance(c, Node):
                parts.append("\n" if c.tag == "br" else c.text())
            else:
                parts.append(c)
        return "".join(parts)


class Builder(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.source = source
        self.root = Node("#root")
        self.cur = self.root
        self.line_starts = [0]
        for m in re.finditer("\n", source):
            self.line_starts.append(m.end())

    def _pos(self):
        line, col = self.getpos()
        return self.line_starts[line - 1] + col

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.cur)
        node.start = self._pos()
        self.cur.children.append(node)
        if tag not in VOID:
            self.cur = node
        else:
            node.end = node.start + len(self.get_starttag_text() or "")

    def handle_startendtag(self, tag, attrs):
        node = Node(tag, attrs, self.cur)
        node.start = self._pos()
        node.end = node.start + len(self.get_starttag_text() or "")
        self.cur.children.append(node)

    def handle_endtag(self, tag):
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is self.root:
            return
        pos = self._pos()
        n.end = self.source.find(">", pos) + 1
        self.cur = n.parent

    def handle_data(self, data):
        self.cur.children.append(data)


# ---------- 변환 ----------
def squash(text):
    lines = [re.sub(r"[ \t\r\f\v]+", " ", line).strip() for line in text.split("\n")]
    return "\n".join(line for line in lines if line)


class Converter:
    def __init__(self, page, source):
        self.page = page
        self.source = source
        self.notes = Counter()     # 빠지거나 바뀐 구조 (이유 → 개수)
        self.examples = {}
        self.templates = []        # (name, html)

    def note(self, reason, example=""):
        self.notes[reason] += 1
        if example and reason not in self.examples:
            self.examples[reason] = example[:80]

    def href(self, value):
        value = (value or "").strip()
        if value.startswith("https://"):
            return value
        if value.startswith("#") or not value:
            return None
        if value.startswith("/") and not value.startswith("//"):
            return value
        if re.match(r"^[A-Za-z0-9._-]", value) and ":" not in value:
            return f"/{self.page}/{value}"  # 상대 경로 → 사이트 절대 경로
        return None

    def inline(self, node, in_bold=False):
        out = []
        for c in node.children:
            if not isinstance(c, Node):
                if re.search(r"\*\*|`|\[[^\]]*\]\(", c):
                    self.note("글 안에 *, `, [..]( 문자가 그대로 있음 (꾸밈으로 읽힐 수 있음)", c.strip())
                out.append(c)
                continue
            t = c.tag
            if t == "br":
                out.append("\n")
            elif t in ("b", "strong") and not in_bold:
                inner = self.inline(c, in_bold=True).strip()
                out.append(f"**{inner}**" if inner else "")
            elif t == "code":
                inner = squash(c.text()).replace("`", "'")
                out.append(f"`{inner}`" if inner else "")
            elif t == "a":
                label = squash(self.inline(c, in_bold)).replace("[", "(").replace("]", ")")
                url = self.href(c.attrs.get("href"))
                if url and label:
                    out.append(f"[{label}]({url})")
                else:
                    if c.attrs.get("href", "").startswith("#"):
                        self.note("페이지 안 링크(#…)는 글자만 남김", label)
                    out.append(label)
            elif c.has("k") and not in_bold:  # 이름·값 줄 (crc 한눈에 보기): **이름** 값 — 설명
                out.append(f"**{squash(c.text())}** ")
            elif c.has("d") and out:
                out.append(" — " + self.inline(c, in_bold))
            elif t in ("svg", "img"):
                self.note("글 안의 아이콘·이미지는 빠짐", t)
            else:
                if t in ("i", "em", "small", "mark", "u", "sup", "sub"):
                    self.note(f"<{t}> 꾸밈은 일반 글자로")
                if c.has("hl-ok") or c.has("hl-bad") or c.has("ok") or c.has("bad"):
                    self.note("강조 색(hl-ok·hl-bad·ok·bad)은 빠짐", squash(c.text()))
                out.append(self.inline(c, in_bold))
        return "".join(out)

    def para(self, node):
        text = re.sub(r"^(\*\*[^*]+\*\*)(?=[^\s:])", r"\1 ", squash(self.inline(node)))
        return {"type": "paragraph", "text": text} if text else None

    def is_inline_only(self, node):
        return all(not isinstance(c, Node) or (c.tag in INLINE and self.is_inline_only(c)) for c in node.children)

    def diagram(self, node, kind):
        name = f"{self.page}-{len(self.templates) + 1}"
        self.templates.append((name, self.source[node.start:node.end]))
        if kind == "html":
            self.note("HTML로 그린 구성도는 diagram 템플릿으로 (모양 유지, 편집은 이동·삭제만)")
        return {"type": "diagram", "name": name}

    def table(self, node):
        header, rows = [], []
        for tr in node.find_all(lambda n: n.tag == "tr"):
            cells = [c for c in tr.elements() if c.tag in ("th", "td")]
            if any(c.has("a") or c.has("hl-ok") or c.has("hl-bad") for c in cells):
                self.note("표 칸 강조(td.a 등)는 빠짐")
            values = [squash(self.inline(c)) for c in cells]
            if not header and not rows and all(c.tag == "th" for c in cells):
                header = values
            else:
                rows.append(values)
        width = max([len(header)] + [len(r) for r in rows] or [0])
        if header and len(header) < width:
            header += [""] * (width - len(header))
        rows = [r + [""] * (width - len(r)) for r in rows]
        if any(len(r) != len(header) for r in rows) and header:
            self.note("표 칸 수가 맞지 않아 빈 칸으로 채움")
        return {"type": "table", "header": header, "rows": rows}

    def code(self, pre):
        lang = next((x[9:] for x in pre.classes if x.startswith("language-")), None)
        block = {"type": "code", "text": pre.text().strip("\n")}
        if lang:
            block["lang"] = lang
        if pre.find(lambda n: n.tag in ("b", "span", "i", "strong")):
            self.note("코드 안 색 강조(span·b)는 빠짐")
        return block

    def list_items(self, node):
        items = []
        for li in node.elements():
            if li.tag != "li":
                continue
            if li.find(lambda n: n.tag in ("ul", "ol")):
                self.note("목록 안 목록은 한 줄로 합침", squash(li.text()))
            if li.find(lambda n: n.tag in ("pre", "table", "img", "figure")):
                self.note("목록 안의 코드·표·사진은 글자로만", squash(li.text()))
            text = squash(self.inline(li))
            if text:
                items.append(text)
        return items

    def blocks(self, node, depth=0, section_id=None):
        out = []
        pending_id = [section_id]

        def take_id():
            value, pending_id[0] = pending_id[0], None
            return value

        for c in node.children:
            if not isinstance(c, Node):
                if c.strip():
                    out.append({"type": "paragraph", "text": squash(c)})
                continue
            t, cls = c.tag, c.classes

            if t in ("script", "style", "button", "nav") or c.has("jump"):
                if t == "nav" or c.has("jump"):
                    self.note("목차 링크(nav·jump)는 빠짐 (제목은 남음)")
                continue
            if (t == "span" and c.has("tag")) or c.has("num") or c.has("eyebrow") and depth > 0:
                self.note("섹션 태그·사례 번호 표시는 빠짐", squash(c.text()))
                continue
            if t in ("h1", "h2", "h3", "h4", "h5", "h6"):
                level = 2 if t in ("h1", "h2") else 3
                if t in ("h4", "h5", "h6"):
                    self.note(f"<{t}>는 3단계 제목으로")
                block = {"type": "heading", "level": level, "text": squash(c.text()).replace("\n", " ")}
                anchor = c.attrs.get("id") or take_id()
                if anchor and cc.ID_RE.match(anchor):
                    block["id"] = anchor
                out.append(block)
                continue
            if c.has("case-head"):
                h2 = c.find(lambda n: n.tag in ("h2", "h3"))
                sub = c.find(lambda n: n.has("sub"))
                num = c.find(lambda n: n.has("num"))
                tag = c.find(lambda n: n.has("tag"))
                if num or tag:
                    self.note("섹션 태그·사례 번호 표시는 빠짐", squash((num or tag).text()))
                if h2:
                    block = {"type": "heading", "level": 2, "text": squash(h2.text()).replace("\n", " ")}
                    anchor = take_id()
                    if anchor:
                        block["id"] = anchor
                    out.append(block)
                if sub:
                    p = self.para(sub)
                    if p:
                        out.append(p)
                continue
            if t == "p" or (t == "div" and self.is_inline_only(c) and c.text().strip()):
                if c.has("note"):
                    self.note("안내 상자(note) → 문단")
                if c.has("footnote") or c.has("cap-note"):
                    self.note("각주·캡션(footnote·cap-note) → 문단")
                p = self.para(c)
                if p:
                    out.append(p)
                continue
            if t in ("ul", "ol"):
                items = self.list_items(c)
                if items:
                    out.append({"type": "list", "ordered": t == "ol", "items": items})
                continue
            if t == "dl":
                items = []
                for dt in c.elements():
                    if dt.tag == "dt":
                        items.append(f"**{squash(self.inline(dt))}**")
                    elif dt.tag == "dd" and items:
                        items[-1] += " " + squash(self.inline(dt))
                self.note("정의 목록(dl) → 목록 (**이름** 내용)")
                if items:
                    out.append({"type": "list", "ordered": False, "items": items})
                continue
            if t == "table":
                out.append(self.table(c))
                continue
            if t == "pre":
                out.append(self.code(c))
                continue
            if t in ("figure", "img") or (t == "a" and c.find(lambda n: n.tag == "img")):
                imgs = [c] if t == "img" else c.find_all(lambda n: n.tag == "img")
                cap = c.find(lambda n: n.tag == "figcaption") if t != "img" else None
                for i, img in enumerate(imgs):
                    block = {"type": "image", "src": self.href(img.attrs.get("src")) or "", "alt": (img.attrs.get("alt") or "").strip()}
                    if not block["alt"]:
                        self.note("사진 alt가 비어 있음 (필수라 채워야 함)", block["src"])
                    if cap and i == len(imgs) - 1:
                        caption = squash(self.inline(cap))
                        if caption:
                            block["caption"] = caption
                    out.append(block)
                continue
            if t == "details":
                summary = c.find(lambda n: n.tag == "summary")
                rest = Node("div")
                rest.children = [x for x in c.children if x is not summary]
                if depth >= 1:
                    self.note("접기 안의 접기는 펼쳐서 이어 붙임")
                    out.extend(self.blocks(rest, depth))
                    continue
                inner = self.blocks(rest, depth + 1)
                out.append({"type": "details", "summary": squash(summary.text()).replace("\n", " ") if summary else "자세히", "blocks": inner})
                continue
            if t == "svg":
                out.append(self.diagram(c, "svg"))
                continue
            if c.has("arch") or c.has("lane") or c.has("chain"):
                out.append(self.diagram(c, "html"))
                continue
            if c.has("tabgroup"):
                self.note("탭 → 탭마다 3단계 제목 + 내용")
                tabs = c.find_all(lambda n: n.has("tab"))
                for tab in tabs:
                    panel = c.find(lambda n, pid=tab.attrs.get("data-t"): n.has("panel") and n.attrs.get("id") == pid)
                    out.append({"type": "heading", "level": 3, "text": squash(tab.text()).replace("\n", " ")})
                    if panel is not None and panel.tag == "pre":
                        out.append(self.code(panel))
                    elif panel is not None:
                        out.extend(self.blocks(panel, depth))
                continue
            if c.has("bento"):
                items = []
                for stat in c.find_all(lambda n: n.has("stat")):
                    k = stat.find(lambda n: n.has("k"))
                    v = stat.find(lambda n: n.has("v"))
                    d = stat.find(lambda n: n.has("d"))
                    parts = [f"**{squash(k.text())}**" if k else "", squash(v.text()).replace("\n", " ") if v else ""]
                    line = " ".join(p for p in parts if p)
                    if d:
                        line += " — " + squash(self.inline(d))
                    items.append(line)
                self.note("통계 카드(bento) → 목록")
                if items:
                    out.append({"type": "list", "ordered": False, "items": items})
                continue
            if c.has("flow3"):
                items = [re.sub(r"^(\*\*[^*]+\*\*)(?=\S)", r"\1 ", squash(self.inline(step))) for step in c.elements()]
                self.note("3단 흐름(flow3) → 번호 목록")
                out.append({"type": "list", "ordered": True, "items": [i for i in items if i]})
                continue
            if c.has("badges"):
                badges = [squash(b.text()) for b in c.find_all(lambda n: n.has("badge"))]
                self.note("배지 줄 → 문단 (· 로 구분)")
                out.append({"type": "paragraph", "text": " · ".join(badges)})
                continue
            if any(x in cls for x in ("verdict", "pair", "slack")):
                self.note("판정·비교 상자(verdict·pair·slack) → 문단·목록")
            # 그 밖의 묶음(section, article, div, footer …): 안쪽을 차례로
            out.extend(self.blocks(c, depth, section_id=c.attrs.get("id") or take_id()))
        return out

    def convert(self, main):
        hero = main.find(lambda n: n.has("hero"))
        doc = {"title": "", "blocks": []}
        if hero:
            h1 = hero.find(lambda n: n.tag == "h1")
            eyebrow = hero.find(lambda n: n.has("eyebrow"))
            doc["title"] = squash(h1.text()).replace("\n", " ") if h1 else ""
            if eyebrow:
                doc["subtitle"] = squash(eyebrow.text()).replace("\n", " ")
            meta = []
            badges = hero.find(lambda n: n.has("badges"))
            if badges:
                meta.append({"label": "기술", "value": " · ".join(squash(b.text()) for b in badges.find_all(lambda n: n.has("badge")))})
            for stat in hero.find_all(lambda n: n.has("stat")):
                k = stat.find(lambda n: n.has("k"))
                v = stat.find(lambda n: n.has("v"))
                d = stat.find(lambda n: n.has("d"))
                value = squash(v.text()).replace("\n", " ") if v else ""
                if d:
                    value += " — " + squash(d.text()).replace("\n", " ")
                meta.append({"label": squash(k.text()) if k else "", "value": value})
            if meta:
                doc["meta"] = meta
                self.note("머리 배지·통계 카드 → meta (이름·값 목록)")
            rest = Node("div")
            rest.children = [c for c in hero.children if not (isinstance(c, Node) and (c is h1 or c is eyebrow or c.has("badges") or c.has("bento")))]
            doc["blocks"].extend(self.blocks(rest))
            others = Node("div")
            others.children = [c for c in main.children if c is not hero]
            doc["blocks"].extend(self.blocks(others))
        else:
            h1 = main.find(lambda n: n.tag == "h1")
            doc["title"] = squash(h1.text()).replace("\n", " ") if h1 else self.page
            doc["blocks"] = [b for b in self.blocks(main) if not (b["type"] == "heading" and b["text"] == doc["title"])]
        if not doc.get("subtitle"):
            doc.pop("subtitle", None)
        return doc


# ---------- 비교 ----------
def plain_len(text):
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = text.replace("**", "").replace("`", "")
    return len(re.sub(r"\s+", "", text))


def json_chars(doc):
    total = plain_len(doc.get("title", "")) + plain_len(doc.get("subtitle", ""))
    total += sum(plain_len(m["label"]) + plain_len(m["value"]) for m in doc.get("meta", []))

    def walk(blocks):
        n = 0
        for b in blocks:
            for key in ("text", "summary", "caption", "alt"):
                if key in b and b["type"] != "image" or key in ("caption",) and key in b:
                    n += plain_len(b.get(key, ""))
            n += sum(plain_len(i) for i in b.get("items", []))
            n += sum(plain_len(h) for h in b.get("header", []))
            n += sum(plain_len(c) for r in b.get("rows", []) for c in r)
            n += walk(b.get("blocks", []))
        return n

    return total + walk(doc["blocks"])


def count_blocks(blocks):
    c = Counter()
    for b in blocks:
        c[b["type"]] += 1
        c += count_blocks(b.get("blocks", []))
    return c


def source_text_len(main, skip_tags=("script", "style", "svg", "button", "nav")):
    def walk(n):
        if isinstance(n, str):
            return len(re.sub(r"\s+", "", n))
        if n.tag in skip_tags or n.has("jump") or n.has("arch") or n.has("lane"):
            return 0
        return sum(walk(c) for c in n.children)
    return walk(main)


def write_templates(path, source, templates, dry):
    block = "\n".join(
        [TPL_START]
        + [f'<template id="diagram-{name}">\n{markup}\n</template>' for name, markup in templates]
        + [TPL_END]
    )
    if TPL_START in source:
        new = re.sub(re.escape(TPL_START) + r".*?" + re.escape(TPL_END), lambda m: block, source, flags=re.S)
    else:
        new = source.replace("</body>", block + "\n</body>", 1)
    if not dry and new != source:
        path.write_text(new, encoding="utf-8", newline="")
    return new != source


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    projects = json.loads((FRONT / "data" / "projects.json").read_text(encoding="utf-8"))
    pages = [(p["id"], p["detail"].rstrip("/")) for p in projects if p.get("detail")]
    project_ids = {p["id"] for p in projects}
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    failed = False

    for pid, folder in pages:
        path = FRONT / folder / "index.html"
        source = path.read_text(encoding="utf-8")
        # 이전에 넣은 템플릿은 빼고 읽음 (원본 <main>만 대상)
        clean = re.sub(re.escape(TPL_START) + r".*?" + re.escape(TPL_END) + r"\n?", "", source, flags=re.S)
        builder = Builder(clean)
        builder.feed(clean)
        main = builder.root.find(lambda n: n.tag == "main")
        conv = Converter(folder, clean)
        doc = conv.convert(main)

        problem = None
        try:
            cc.validate(f"details-{pid}", doc, project_ids=project_ids)
        except cc.ValidationError as error:
            problem = str(error)
            failed = True

        src_len = source_text_len(main)
        out_len = json_chars(doc)
        blocks = count_blocks(doc["blocks"])
        body = cc.dumps(doc)
        print(f"\n=== {pid} ({folder}/index.html) → data/details/{pid}.json  {len(body) // 1024}KB")
        print(f"  블록: {dict(blocks)}  meta {len(doc.get('meta', []))}개, 다이어그램 템플릿 {len(conv.templates)}개")
        print(f"  글자 수(공백 제외): 원본 {src_len} → JSON {out_len} ({(out_len - src_len) / max(src_len, 1):+.1%})")
        if problem:
            print(f"  [검증 실패] {problem}")
        if conv.notes:
            print("  바뀌거나 빠진 부분:")
            for reason, n in conv.notes.most_common():
                ex = conv.examples.get(reason)
                print(f"    - {reason}: {n}곳" + (f"  (예: {ex})" if ex else ""))

        if not args.dry_run:
            (OUT_DIR / f"{pid}.json").write_bytes(body)
        changed = write_templates(path, source, conv.templates, args.dry_run)
        if changed:
            print(f"  {folder}/index.html 의 다이어그램 템플릿 {'(갱신 예정)' if args.dry_run else '갱신'}")

    if failed:
        sys.exit("\n검증 실패가 있어요. 위 [검증 실패]를 확인하세요.")


if __name__ == "__main__":
    main()
