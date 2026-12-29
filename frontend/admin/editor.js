/*
 * 콘텐츠 편집 탭 (프로필 / 프로젝트 / Journey / 기술 / Blog / Books / 상세 페이지)
 * - Books 탭: 책 카드 안에서 문장 추가·수정·삭제, 맨 위 "오늘 문장 추가"(읽는 중인 책에 오늘 날짜로 넣고 바로 저장)
 * - 상세 페이지 탭: 프로젝트 하나를 골라 content/details/<id>.json(API 이름 details-<id>)을 블록 단위로 편집
 * - GET /content/{name} 으로 불러오고, 받은 ETag를 PUT 할 때 If-Match로 보냄
 * - 폼 구성은 backend/content_common.py 의 검증 규칙과 같은 키·형식만 사용 (규칙을 새로 만들지 않음)
 * - 저장 전 validate.js(같은 규칙)로 먼저 검사하고, 서버 오류(400)도 해당 칸 옆에 표시
 * - 사진: 브라우저에서 긴 변 1600px 이하 webp(0.82)로 다시 그려(EXIF·GPS 제거) presigned POST로 S3에 올림
 * - 화면에 넣는 값은 모두 textContent / value 로만 (innerHTML 사용 안 함)
 */
"use strict";

(() => {
  const App = window.AdminApp;
  const Rules = window.ContentRules;
  if (!App || !Rules) return;

  /* =========================================================
     DOM 도우미
     ========================================================= */
  let uid = 0;
  const nextId = () => `f${++uid}`;

  // 자식 목록에서 null·undefined·false 제거 (append/replaceChildren은 null을 "null" 글자로 넣음)
  const kids = (...xs) => xs.flat(Infinity).filter((x) => x != null && x !== false);

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "for") node.htmlFor = value;
      else if (key === "on") Object.entries(value).forEach(([ev, fn]) => node.addEventListener(ev, fn));
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key === "role" || key === "spellcheck") node.setAttribute(key, String(value));
      else if (key in node && !key.startsWith("aria-")) node[key] = value;
      else node.setAttribute(key, value === true ? "" : String(value));
    });
    kids(...children).forEach((child) => {
      node.append(child instanceof Node ? child : String(child));
    });
    return node;
  }

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  // 사진·목록이 바뀌었을 때 바깥 카드의 접힌 제목(사진 수 등)을 다시 그리게 알림
  const notifySummary = (node) => node.dispatchEvent(new Event("summary-refresh", { bubbles: true }));
  const clone = (value) => JSON.parse(JSON.stringify(value));

  /* =========================================================
     편집 폼 스키마 — content_common.py 와 같은 키·제한
     ========================================================= */
  const SHORT = 200;
  const LONG = 2000;
  const T = (key, label, o = {}) => ({ key, label, type: "text", ...o });
  const TA = (key, label, o = {}) => ({ key, label, type: "textarea", ...o });
  const DATE = (key, label, o = {}) => ({ key, label, type: "date", ...o });
  const SEL = (key, label, options, o = {}) => ({ key, label, type: "select", options, ...o });
  const BOOL = (key, label, o = {}) => ({ key, label, type: "bool", ...o });
  const INT = (key, label, min, max, o = {}) => ({ key, label, type: "int", min, max, ...o });
  const URL_ = (key, label, o = {}) => ({ key, label, type: "url", ...o });
  const LINES = (key, label, o = {}) => ({ key, label, type: "lines", ...o });
  const KEYS = (key, label, o = {}) => ({ key, label, type: "keys", ...o });
  const LIST = (key, label, item, o = {}) => ({ key, label, type: "list", item, ...o });
  const IMAGE = (key, label, o = {}) => ({ key, label, type: "image", ...o });
  const IMAGES = (key, label, o = {}) => ({ key, label, type: "images", ...o });
  const DETAILS = (key, label, o = {}) => ({ key, label, type: "details", ...o });

  const DATE_HINT = "YYYY-MM 또는 YYYY-MM-DD";

  const PROJECT_ITEM = {
    title: (p) => p.title || p.id,
    blank: () => ({ id: "", title: "", type: "personal", start: "" }),
    fields: [
      T("id", "id", { required: true, hint: "영문 소문자·숫자·하이픈(-) 1~40자. 주소 #projects/<id>에 쓰여요" }),
      T("title", "제목", { required: true }),
      T("short", "짧은 이름", { hint: "At a glance 프로젝트 목록에 쓰여요" }),
      SEL("type", "분류", [["personal", "개인"], ["team", "팀"]], { required: true }),
      T("context", "팀 프로젝트 맥락", { hint: "팀 프로젝트 카드 분류 줄에 \"Project · 맥락 (팀)\"으로 표시" }),
      T("role", "담당", { hint: "팀 프로젝트 카드 제목 아래 \"담당\" 줄" }),
      DATE("start", "시작", { required: true }),
      DATE("end", "종료", { nullable: true, hint: `${DATE_HINT}. 비우면 진행 중` }),
      T("nowText", "Now 문구", { hint: "진행 중일 때 About Me Now에 표시 (비우면 \"짧은 이름 진행 중\")" }),
      TA("summary", "한 줄 소개", { max: LONG }),
      KEYS("tags", "기술", { maxItems: 40, hint: "기술 탭(skills.json)에 있는 기술만 고를 수 있어요" }),
      LINES("badges", "배지", { maxItems: 30, max: SHORT, hint: "한 줄 = 배지 하나" }),
      LINES("details", "성과", { maxItems: 30, max: LONG, hint: "한 줄 = 한 항목. 카드에는 앞 2줄만, 나머지는 팝업에서. **굵게** 사용 가능" }),
      LIST("flow", "구성도 (팝업)", {
        title: (s) => s.text,
        blank: () => ({ text: "" }),
        fields: [T("small", "작은 글씨"), T("text", "이름", { required: true })],
      }, { maxItems: 12 }),
      LIST("link", "링크 버튼", {
        title: (l) => l.label,
        blank: () => ({ label: "", href: "" }),
        fields: [
          T("label", "이름", { required: true, max: 60 }),
          URL_("href", "주소", { required: true, hint: "https:// 주소 또는 사이트 안 파일 (예: /minwon/파일.pdf)" }),
          SEL("icon", "아이콘", [["github", "github"], ["pdf", "pdf"], ["video", "video"]]),
        ],
      }, { maxItems: 5 }),
      T("detail", "상세 페이지 폴더", { max: 41, hint: "사이트 안 폴더 주소 (예: lab/). 비우면 간단 팝업" }),
      { key: "detail-edit", type: "action", label: "상세 페이지 편집", run: (p) => openDetailFromProject(p),
        hint: "\"상세 페이지\" 탭에서 이 프로젝트의 제목·머리 정보·본문 블록을 고쳐요. 사이트에는 상세 페이지 폴더가 있는 프로젝트만 보여요." },
      BOOL("featured", "Featured 후보", { hint: "켜진 것 중 시작이 가장 최근인 프로젝트가 About Me에 표시" }),
      SEL("color", "로드맵 색 번호", [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, String(n)]), { int: true }),
    ],
  };

  const DETAIL_ITEM_HINT = "문장 하나, 또는 소제목 + 항목 묶음";

  const JOURNEY_ITEM = {
    title: (j) => [j.title, j.org].filter(Boolean).join(" · "),
    blank: () => ({ id: "", kind: "work", title: "", start: "" }),
    fields: [
      T("id", "id", { required: true, hint: "영문 소문자·숫자·하이픈(-) 1~40자" }),
      SEL("kind", "종류", [["work", "경력"], ["education", "교육"], ["certification", "자격증"], ["etc", "기타"]], { required: true }),
      T("title", "제목", { required: true }),
      T("org", "기관·회사"),
      T("area", "분야"),
      T("location", "장소"),
      SEL("employment", "고용 형태 (경력)", [["full-time", "정규직"], ["intern", "인턴"]], { hint: "정규직 경력 기간이 At a glance 실무 경력에 합산" }),
      DATE("start", "시작", { required: true }),
      DATE("end", "종료", { nullable: true, hint: `${DATE_HINT}. 비우면 진행 중` }),
      T("status", "상태", { hint: "자격증이 \"준비 중\"이면 Now·At a glance에 표시" }),
      T("badge", "배지 (제목 옆)"),
      TA("summary", "요약", { max: LONG }),
      LINES("badges", "배지 목록", { maxItems: 30, max: SHORT, hint: "한 줄 = 배지 하나" }),
      KEYS("skills", "실무 기술", { maxItems: 60, hint: "경력이면 보유 기술 칩에 ● (실무 경력) 표시" }),
      DETAILS("details", "상세 내용", { maxItems: 30, hint: DETAIL_ITEM_HINT }),
    ],
  };

  const SKILL_ITEM = {
    title: (s) => (s.label ? `${s.label} (${s.key || "키 없음"})` : s.key),
    blank: () => ({ key: "", label: "" }),
    fields: [
      T("key", "키", { required: true, hint: "영문 소문자·숫자·하이픈(-). 프로젝트 기술 태그로 쓰여요" }),
      T("label", "표시 이름", { required: true, max: 60 }),
      INT("highlight", "Tech Stack 순서", 1, 99, { hint: "숫자를 넣으면 About Me Tech Stack에 이 순서로 표시" }),
      SEL("note", "프로젝트에 없을 때 안내", [["work", "실무 경력에서 사용"], ["edu", "교육 과정에서 학습"], ["pending", "프로젝트 소개 준비 중"]]),
    ],
  };

  const SKILL_GROUP = {
    title: (g) => g.category,
    blank: () => ({ category: "", skills: [] }),
    fields: [
      T("category", "분야", { required: true, max: 60 }),
      INT("highlight", "Tech Stack 순서 (분야 전체)", 1, 99, { hint: "숫자를 넣으면 분야 이름이 Tech Stack에 이 순서로 표시" }),
      T("highlightLabel", "Tech Stack에 보일 분야 이름", { max: 60, hint: "비우면 분야 이름" }),
      LIST("skills", "기술 칩", SKILL_ITEM, { maxItems: 60, required: true }),
    ],
  };

  // 기록(entry)의 사진 경로 목록: photos + 예전 형식 photo (데이터 구조는 그대로, 표시용)
  const entryPhotos = (e) => (Array.isArray(e.photos) ? e.photos : []).concat(e.photo ? [e.photo] : []).filter((x) => typeof x === "string" && x);

  const ENTRY_ITEM = {
    title: (e) => [e.date, e.name].filter(Boolean).join(" · "),
    badge: (e) => `📷${entryPhotos(e).length}장`,
    thumb: (e) => entryPhotos(e)[0],
    focusOnAdd: ".file-input",  // 추가하면 바로 사진 올리기
    blank: () => ({ date: "", name: "" }),
    fields: [
      IMAGES("photos", "사진", { maxItems: 10, folder: "blog", coverPick: true }),
      IMAGE("photo", "사진 (예전 형식, 1장)", { onlyIfPresent: true, folder: "blog" }),
      DATE("date", "날짜", { required: true }),
      T("name", "이름", { required: true }),
      T("address", "주소"),
      TA("memo", "메모", { max: LONG }),
      BOOL("example", "예시 항목"),
    ],
  };

  const POST_ITEM = {
    title: (p) => [p.date, p.title].filter(Boolean).join(" "),
    badge: (p) => {
      const entries = Array.isArray(p.entries) ? p.entries : [];
      if (!entries.length) return "";
      const photos = entries.reduce((sum, e) => sum + (e ? entryPhotos(e).length : 0), 0);
      return `기록${entries.length}·사진${photos}`;
    },
    blank: () => ({ title: "", date: "" }),
    fields: [
      { key: "cover", label: "대표 사진", type: "cover",
        hint: "누른 순서대로 ① 큰 칸 ② ③ 작은 칸. 고르지 않은 칸은 최신 사진으로 자동으로 채워져요." },
      T("title", "제목", { required: true }),
      DATE("date", "날짜", { required: true }),
      SEL("tag", "태그", [["제빵", "제빵"], ["카페", "카페"]], { max: 20 }),
      TA("summary", "요약", { max: LONG }),
      LINES("content", "본문", { maxItems: 200, max: LONG, rows: 8, hint: "한 줄 = 한 문단. \"## \"로 시작하면 소제목" }),
      URL_("url", "바깥 글 주소", { hint: "본문·기록이 없을 때 카드를 누르면 새 탭으로 여는 https:// 주소" }),
      BOOL("draft", "임시 글 (사이트에 안 보임)"),
      BOOL("example", "예시 글 (\"예시\" 표시, Latest Post 제외)"),
      LIST("entries", "기록 (팝업 안 항목 카드)", ENTRY_ITEM, { maxItems: 200, hint: "사이트에서는 날짜 최신순으로 정렬돼요" }),
    ],
  };

  /* ----- Books (content_common.py BOOK_KEYS·LINE_KEYS와 같은 키) ----- */
  // 오늘 날짜 (방문자 기기 기준) "YYYY-MM-DD"
  const todayStr = () => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  };
  const bookLines = (b) => (b && Array.isArray(b.lines) ? b.lines : []);
  const COLOR_LABEL = { green: "초록", navy: "남색", burgundy: "버건디", mustard: "머스터드", plum: "자주", slate: "회청" };

  const LINE_ITEM = {
    title: (l) => [l.date, l.page ? `p.${l.page}` : "", short(l.text, 40)].filter(Boolean).join(" · "),
    blank: () => ({ date: todayStr(), text: "" }),
    focusOnAdd: "textarea",
    fields: [
      DATE("date", "날짜", { required: true }),
      TA("text", "문장", { required: true, max: 1000, rows: 3 }),
      INT("page", "쪽", 1, 99999),
    ],
  };

  // "다 읽음"으로 바꾸면 끝 날짜를 오늘로 채우고(고칠 수 있음) 감상 칸으로 이동
  function onBookStatus(book, select) {
    if (book.status !== "done") return;
    book.end = todayStr();
    const body = select.closest(".item-body");
    if (!body) return;
    const endInput = body.querySelector(':scope > [data-path$=".end"] input');
    if (endInput) endInput.value = book.end;
    const review = body.querySelector(':scope > [data-path$=".review"] textarea');
    if (review) review.focus();
  }

  const BOOK_ITEM = {
    title: (b) => [b.title, b.author].filter(Boolean).join(" · "),
    badge: (b) => `${b.status === "done" ? "다 읽음" : "읽는 중"} · 문장 ${bookLines(b).length}`,
    thumb: (b) => b.cover,
    blank: () => ({ id: `book-${Date.now().toString(36)}`, title: "", author: "", status: "reading", start: todayStr(), lines: [] }),
    fields: [
      T("title", "제목", { required: true }),
      T("author", "저자", { required: true, max: 100 }),
      T("memo", "메모", { max: 200, hint: "짧은 메모 (200자 이하). 사이트에서 제목·저자 바로 아래에 보여요" }),
      SEL("status", "상태", [["reading", "읽는 중"], ["done", "다 읽음"]], { required: true, onChange: onBookStatus,
        hint: "\"다 읽음\"으로 바꾸면 끝 날짜가 오늘로 채워져요 (고칠 수 있어요)" }),
      SEL("cadence", "읽는 주기", [["daily", "매일"], ["weekly", "매주"]], {
        hint: "비우면 매일. 매주 책은 \"n주째\"와 최근 8주 칸으로 보여요" }),
      DATE("start", "시작", { required: true }),
      DATE("end", "끝", { nullable: true, hint: `${DATE_HINT}. 읽는 중이면 비워 두세요` }),
      IMAGE("cover", "표지 사진", { folder: "books", hint: "직접 찍은 표지 사진을 올려요. 없으면 아래 색으로 글자 표지를 만들어요." }),
      SEL("color", "글자 표지 색", Rules.BOOK_COLORS.map((c) => [c, COLOR_LABEL[c] || c])),
      TA("review", "감상 (한 줄)", { max: 500, rows: 2, hint: "다 읽은 뒤 남기는 한 줄 감상" }),
      LIST("lines", "문장", LINE_ITEM, { maxItems: 500, hint: "사이트에서는 날짜 최신순으로 보여요" }),
      T("id", "id", { required: true, max: 40, hint: "자동으로 만들어져요. 주소 #books/<id>에 쓰여요 (영문 소문자·숫자·하이픈)" }),
    ],
  };

  /* ----- 상세 페이지 블록 (content_common.py BLOCK_KEYS와 같은 키) ----- */
  const INLINE_HINT = "**굵게**, `코드`, [글](https://… 또는 /경로) 를 쓸 수 있어요.";
  const BLOCK_LABEL = {
    heading: "제목", paragraph: "문단", list: "목록", table: "표", code: "코드", image: "사진", details: "접기", diagram: "구성도",
  };
  const short = (text, n = 60) => {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n)}…` : t;
  };
  const BLOCKS = (key, label, depth, o = {}) => ({ key, label, type: "blocks", depth, ...o });
  const BLOCK_SCHEMAS = {
    heading: {
      blank: () => ({ type: "heading", level: 2, text: "" }),
      preview: (b) => `${b.level === 2 ? "§ " : ""}${b.text || ""}`,
      fields: [
        SEL("level", "크기", [[2, "큰 제목 (새 섹션 카드 시작)"], [3, "작은 제목"]], { required: true, int: true }),
        T("text", "제목", { required: true }),
        T("id", "목차 id", { max: 40, hint: "페이지 위 목차 링크(#id)와 맞출 때만. 영문 소문자·숫자·하이픈(-)" }),
      ],
    },
    paragraph: {
      blank: () => ({ type: "paragraph", text: "" }),
      preview: (b) => b.text,
      fields: [TA("text", "문단", { required: true, rows: 4, max: LONG, hint: `${INLINE_HINT} 줄바꿈은 그대로 보여요.` })],
    },
    list: {
      blank: () => ({ type: "list", items: [] }),
      preview: (b) => (b.items || [])[0],
      fields: [
        BOOL("ordered", "번호 목록 (1. 2. 3.)"),
        LINES("items", "항목", { required: true, rows: 5, maxItems: 100, max: LONG, hint: `한 줄 = 한 항목. ${INLINE_HINT}` }),
      ],
    },
    table: {
      blank: () => ({ type: "table", header: ["", ""], rows: [["", ""]] }),
      preview: (b) => (b.header || []).join(" | "),
      fields: [{ key: "rows", label: "표", type: "table" }],
    },
    code: {
      blank: () => ({ type: "code", text: "" }),
      preview: (b) => (b.text || "").split("\n")[0],
      fields: [
        T("lang", "언어", { max: 20, hint: "선택. 예: bash, hcl, python (영문 소문자)" }),
        TA("text", "코드·터미널 화면", { required: true, rows: 8, mono: true, hint: "적은 그대로(공백·줄바꿈 포함) 어두운 상자에 보여요." }),
      ],
    },
    image: {
      blank: () => ({ type: "image", src: "", alt: "" }),
      preview: (b) => b.alt || b.src,
      thumb: (b) => b.src,
      fields: [
        IMAGE("src", "사진", { required: true, folder: "projects", hint: "사진을 올리거나 경로(/uploads/projects/…, /lab/img/…)를 적어요." }),
        T("alt", "대체 텍스트", { required: true, hint: "사진을 볼 수 없는 사람에게 읽어 주는 설명 (필수)" }),
        T("caption", "사진 아래 설명", { max: 400, hint: INLINE_HINT }),
      ],
    },
    details: {
      blank: () => ({ type: "details", summary: "", blocks: [] }),
      preview: (b) => `${b.summary || ""} (${(b.blocks || []).length}개)`,
      fields: [
        T("summary", "접힌 제목", { required: true, hint: "누르면 펼쳐지는 줄 (예: 구현 메모와 한계)" }),
        BLOCKS("blocks", "펼친 내용", 1, { hint: "접기 안에는 접기를 넣을 수 없어요." }),
      ],
    },
    diagram: {
      blank: null,  // 새로 만들 수 없음 (그림은 상세 페이지 HTML의 <template>에 있음)
      preview: (b) => b.name,
      fields: [{
        key: "name",
        type: "note",
        text: (b) => `구성도 "${b.name}" — 그림은 상세 페이지 HTML의 <template id="diagram-${b.name}">에 있어서 여기서는 위·아래 이동과 삭제만 할 수 있어요.`,
      }],
    },
  };
  const UNKNOWN_BLOCK = { preview: () => "", fields: [{ key: "type", type: "note", text: () => "알 수 없는 블록이에요. 삭제하거나 고급 JSON에서 고쳐 주세요." }] };
  const blockSchema = (b) => {
    const base = (b && BLOCK_SCHEMAS[b.type]) || UNKNOWN_BLOCK;
    return {
      ...base,
      title: (x) => `[${BLOCK_LABEL[x && x.type] || "?"}] ${short(base.preview(x || {}))}`,
    };
  };

  const DETAIL_DOC_FIELDS = [
    T("title", "제목", { required: true }),
    T("subtitle", "작은 머리글", { hint: "제목 위 초록 글씨 (예: PROJECT · PERSONAL · 2026.12)" }),
    LIST("meta", "머리 정보 (제목 아래 칸)", {
      title: (m) => [m.label, m.value].filter(Boolean).join(": "),
      blank: () => ({ label: "", value: "" }),
      fields: [T("label", "이름", { required: true, max: 60 }), T("value", "내용", { required: true, max: 400, hint: INLINE_HINT })],
    }, { maxItems: 20 }),
    BLOCKS("blocks", "본문 블록", 0, { hint: "목록 순서 = 화면 순서. 큰 제목(2단계)마다 섹션 카드가 새로 시작돼요. 블록은 모두 합쳐 300개까지." }),
  ];

  const SCHEMAS = {
    details: {
      note: "프로젝트를 고르면 그 상세 페이지 내용(content/details/<id>.json)을 블록 단위로 고칠 수 있어요. 저장하면 단독 페이지와 프로젝트 팝업에 함께 반영돼요.",
      fields: DETAIL_DOC_FIELDS,
    },
    profile: {
      note: "About Me 히어로와 About 카드에 쓰이는 문구예요.",
      fields: [
        T("name", "이름", { required: true, max: 100 }),
        T("nameEn", "영문 이름", { max: 100 }),
        T("role", "직무", { required: true, max: 100 }),
        TA("summary", "한 줄 소개", { max: LONG }),
        LINES("about", "About 문단", { maxItems: 6, max: LONG, rows: 6, hint: "한 줄 = 한 문단 (최대 6). 둘째 문단부터 회색 글씨" }),
        T("email", "이메일", { max: 320 }),
        URL_("linkedin", "LinkedIn 주소"),
        URL_("github", "GitHub 주소"),
      ],
    },
    projects: { list: PROJECT_ITEM, maxItems: 100, note: "목록 순서 = 사이트의 프로젝트 카드·로드맵 순서예요." },
    journey: { list: JOURNEY_ITEM, maxItems: 100, note: "사이트에서는 시작 시점 최신순으로 자동 정렬돼요 (\"기타\"는 맨 아래). 여기 순서는 편집용이에요." },
    skills: { list: SKILL_GROUP, maxItems: 30, note: "분야 순서·칩 순서 = 사이트 \"보유 기술\" 표시 순서예요. Tech Stack 순서는 숫자로 정해요." },
    posts: { list: POST_ITEM, maxItems: 200, note: "사이트에서는 날짜 최신순으로 자동 정렬돼요. 여기 순서는 편집용이에요." },
    books: { list: BOOK_ITEM, maxItems: 300, note: "읽는 중인 책은 최근 문장을 남긴 순, 읽은 책은 끝 날짜 최신순으로 사이트에 보여요. 여기 순서는 편집용이에요." },
  };

  /* =========================================================
     편집기 상태
     ========================================================= */
  const editors = {};

  function isDirty(ed) {
    return ed.loaded && JSON.stringify(ed.data) !== ed.original;
  }

  function savedData(name) {
    const ed = editors[name];
    return ed && ed.loaded ? JSON.parse(ed.original) : null;
  }

  function ensureLoaded(name) {
    const ed = editors[name];
    if (ed.loaded) return Promise.resolve(true);
    if (!ed.loadPromise) ed.loadPromise = load(ed).finally(() => { ed.loadPromise = null; });
    return ed.loadPromise.then(() => ed.loaded);
  }

  // 저장한(서버에 있는) skills 키·projects 태그 — 서버도 저장된 파일 기준으로 검사함
  async function ruleContext(name) {
    if (name === "projects") {
      const ok = await ensureLoaded("skills");
      return { skillKeys: ok ? Rules.skillKeysOf(savedData("skills")) : null };
    }
    if (name === "skills") {
      const ok = await ensureLoaded("projects");
      return { usedTags: ok ? Rules.tagsOf(savedData("projects")) : null };
    }
    if (name === "details") {
      const ok = await ensureLoaded("projects");
      return { projectIds: ok ? new Set(savedData("projects").map((p) => p && p.id)) : null };
    }
    return {};
  }

  function skillOptions() {
    const skills = savedData("skills");
    if (!skills) return null;
    const seen = new Map();
    skills.forEach((group) => {
      (group.skills || []).forEach((s) => {
        if (s && s.key && !seen.has(s.key)) seen.set(s.key, { key: s.key, label: s.label || s.key, category: group.category });
      });
    });
    return Array.from(seen.values());
  }

  function setStatus(ed, text, kind) {
    ed.ui.status.textContent = text;
    ed.ui.status.classList.toggle("is-ok", kind === "ok");
    ed.ui.status.classList.toggle("is-error", kind === "error");
    ed.ui.statusActions.replaceChildren();
  }

  function changed(ed) {
    const dirty = isDirty(ed);
    ed.ui.save.disabled = !dirty || ed.saving || !ed.loaded;
    ed.ui.dirty.hidden = !dirty;
    App.refreshDirty();
  }

  /* =========================================================
     불러오기 / 저장
     ========================================================= */
  async function readMessage(res) {
    try {
      const body = await res.json();
      return typeof body.message === "string" ? body.message : "";
    } catch {
      return "";
    }
  }

  // API 이름: 보통 탭 이름, 상세 페이지 탭은 details-<프로젝트 id>
  const fileOf = (ed) => ed.file || ed.name;

  async function load(ed) {
    const file = fileOf(ed);
    if (ed.name === "details" && !ed.file) return;
    ed.loading = true;
    setStatus(ed, "불러오는 중…");
    ed.ui.save.disabled = true;
    let note = "";
    try {
      const res = await App.authFetch(`${App.apiBase}/content/${file}`);
      if (fileOf(ed) !== file) return;  // 그 사이 다른 프로젝트를 골랐으면 버림
      if (res.status === 401) { App.sessionExpired(); return; }
      if (res.status === 404 && ed.name === "details") {
        // 아직 상세 내용이 없는 프로젝트: 빈 문서로 시작, 저장하면 If-Match: * 로 새로 만듦
        const project = (savedData("projects") || []).find((p) => p && `details-${p.id}` === file);
        ed.etag = "*";
        ed.original = JSON.stringify({ title: (project && project.title) || "", blocks: [] });
        ed.data = JSON.parse(ed.original);
        ed.loaded = true;
        ed.opened = new WeakSet();
        render(ed);
        note = "아직 상세 내용이 없어요. 작성한 뒤 저장하면 새로 만들어져요.";
        return;
      }
      if (res.status === 404 && Rules.CREATABLE.includes(ed.name)) {
        // 나중에 추가된 파일(books)이 아직 없음: 빈 목록으로 시작, 저장하면 If-Match: * 로 새로 만듦
        ed.etag = "*";
        ed.original = "[]";
        ed.data = [];
        ed.loaded = true;
        ed.opened = new WeakSet();
        render(ed);
        note = "아직 저장된 기록이 없어요. 추가한 뒤 저장하면 새로 만들어져요.";
        return;
      }
      if (!res.ok) {
        const reason = await readMessage(res);
        setStatus(ed, `불러오지 못했어요 (HTTP ${res.status}${reason ? `: ${reason}` : ""}).`, "error");
        addReloadButton(ed, "다시 시도");
        return;
      }
      const body = await res.json();
      if (fileOf(ed) !== file) return;
      ed.etag = body.etag;
      ed.original = JSON.stringify(body.content);
      ed.data = JSON.parse(ed.original);
      ed.loaded = true;
      ed.opened = new WeakSet();
      if (ed.name === "projects" || ed.name === "journey") await ensureLoaded("skills");
      render(ed);
      setStatus(ed, "");
    } catch {
      if (fileOf(ed) !== file) return;
      setStatus(ed, "불러오지 못했어요. 네트워크 연결을 확인해 주세요.", "error");
      addReloadButton(ed, "다시 시도");
    } finally {
      if (fileOf(ed) === file) {
        ed.loading = false;
        if (note) setStatus(ed, note);
        changed(ed);
      }
    }
  }

  function addReloadButton(ed, label) {
    ed.ui.statusActions.append(h("button", {
      type: "button",
      class: "btn btn-ghost",
      text: label,
      on: { click: () => reload(ed) },
    }));
  }

  function reload(ed) {
    if (isDirty(ed) && !window.confirm(
      "새로 불러오면 이 탭에서 저장하지 않은 수정이 사라져요. 계속할까요?\n(필요하면 먼저 \"고급: JSON 직접 편집\"에서 복사해 두세요)",
    )) return;
    load(ed);
  }

  async function save(ed) {
    if (!ed.loaded || ed.saving) return;
    clearErrors(ed);

    const file = fileOf(ed);
    const ctx = await ruleContext(ed.name);
    const problem = Rules.validate(file, ed.data, ctx);
    if (problem) {
      showError(ed, problem);
      setStatus(ed, `저장하지 못했어요. ${problem}`, "error");
      return;
    }

    ed.saving = true;
    changed(ed);
    setStatus(ed, "저장 중…");
    const sent = JSON.stringify(ed.data);
    try {
      const res = await App.authFetch(`${App.apiBase}/content/${file}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": ed.etag },
        body: sent,
      });
      if (res.status === 401) {
        setStatus(ed, "로그인이 만료됐어요. 다시 로그인해 주세요.", "error");
        App.sessionExpired();
        return;
      }
      if (res.status === 200) {
        const body = await res.json();
        ed.etag = body.etag || res.headers.get("ETag") || ed.etag;
        ed.original = sent;
        setStatus(
          ed,
          body.cacheInvalidated === false ? "저장했어요. 사이트에는 몇 분 뒤 반영될 수 있어요." : "저장했어요.",
          "ok",
        );
        return;
      }
      const reason = await readMessage(res);
      if (res.status === 400) {
        showError(ed, reason);
        setStatus(ed, `저장하지 못했어요. ${reason || "입력 내용을 확인해 주세요."}`, "error");
      } else if (res.status === 409) {
        setStatus(ed, "다른 곳에서 먼저 저장됐어요. 새로 불러올까요? (지금 화면의 수정은 서버에 덮어쓰지 않았어요)", "error");
        addReloadButton(ed, "새로 불러오기");
      } else if (res.status === 413) {
        setStatus(ed, "파일이 너무 커요. 500KB 이하가 되도록 줄여 주세요.", "error");
      } else {
        setStatus(ed, `저장하지 못했어요 (HTTP ${res.status}${reason ? `: ${reason}` : ""}).`, "error");
      }
    } catch {
      setStatus(ed, "저장하지 못했어요. 네트워크 연결을 확인해 주세요.", "error");
    } finally {
      ed.saving = false;
      changed(ed);
    }
  }

  /* =========================================================
     오류 표시: "projects[2].link[1].href: 이유" → 그 칸 옆
     ========================================================= */
  function clearErrors(ed) {
    ed.panel.querySelectorAll(".field-error").forEach((node) => { node.textContent = ""; node.hidden = true; });
    ed.panel.querySelectorAll("[aria-invalid]").forEach((node) => node.removeAttribute("aria-invalid"));
  }

  function showError(ed, message) {
    if (!message) return;
    const match = /^([A-Za-z0-9_.[\]-]+): (.+)$/.exec(message);
    if (!match) return;
    let path = match[1];
    let target = null;
    while (path) {
      target = ed.form.querySelector(`[data-path="${CSS.escape(path)}"]`);
      if (target) break;
      const shorter = path.replace(/(\[\d+\]|\.[^.[\]]+)$/, "");
      if (shorter === path) break;
      path = shorter;
    }
    if (!target) return;
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    const box = target.querySelector(":scope > .field-error, :scope > .item-body > .field-error");
    if (box) {
      box.textContent = match[2];
      box.hidden = false;
    }
    const input = target.querySelector("input, select, textarea, button");
    if (input) {
      input.setAttribute("aria-invalid", "true");
      input.focus({ preventScroll: true });
    }
    target.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /* =========================================================
     필드 그리기
     ========================================================= */
  // 값 넣기: 선택 항목이 비면 키를 지움 (nullable이면 null), 필수 항목은 "" 그대로 두어 검증에서 알려 줌
  function setValue(obj, f, value) {
    if (value === "" || value === undefined) {
      if (f.required) obj[f.key] = "";
      else if (f.nullable) obj[f.key] = null;
      else delete obj[f.key];
    } else {
      obj[f.key] = value;
    }
  }

  function fieldShell(f, path, control, extra, labelFor) {
    const id = labelFor || (control && control.id ? control.id : nextId());
    const hintId = f.hint ? nextId() : null;
    const errorId = nextId();
    if (control && (control.tagName === "INPUT" || control.tagName === "SELECT" || control.tagName === "TEXTAREA")) {
      control.setAttribute("aria-describedby", [hintId, errorId].filter(Boolean).join(" "));
      if (f.required) control.setAttribute("aria-required", "true");
    }
    const labelTag = f.type === "keys" || f.type === "images" ? "span" : "label";
    const label = f.type === "bool" ? null : h(labelTag, { class: "field-label", for: labelTag === "label" ? id : undefined },
      f.label, f.required ? h("span", { class: "req", text: " *", "aria-hidden": "true" }) : null,
      h("code", { class: "field-key", text: f.key }));
    return h("div", { class: `field field-${f.type}`, dataset: { path } },
      label,
      control,
      extra,
      f.hint ? h("p", { class: "field-hint", id: hintId, text: f.hint }) : null,
      h("p", { class: "field-error", id: errorId, hidden: true, role: "alert" }));
  }

  function renderField(ed, obj, f, parentPath) {
    const path = `${parentPath}.${f.key}`;
    const id = nextId();
    const onEdit = () => {
      const row = ed.form.querySelector(`[data-path="${CSS.escape(path)}"] > .field-error`);
      if (row && !row.hidden) { row.hidden = true; row.textContent = ""; }
      changed(ed);
    };

    switch (f.type) {
      case "text":
      case "url":
      case "date": {
        const input = h("input", {
          id,
          type: "text",
          value: obj[f.key] == null ? "" : String(obj[f.key]),
          placeholder: f.type === "date" ? DATE_HINT : (f.type === "url" ? "https://" : undefined),
          inputmode: f.type === "url" ? "url" : (f.type === "date" ? "numeric" : undefined),
          autocomplete: "off",
          spellcheck: f.type === "text" ? undefined : "false",
          on: { input: (e) => { setValue(obj, f, e.target.value.trim() === "" ? "" : e.target.value); onEdit(); } },
        });
        return fieldShell(f, path, input);
      }
      case "textarea": {
        const area = h("textarea", {
          id,
          class: f.mono ? "mono" : undefined,
          spellcheck: f.mono ? "false" : undefined,
          rows: f.rows || 3,
          value: obj[f.key] == null ? "" : String(obj[f.key]),
          on: { input: (e) => { setValue(obj, f, e.target.value.trim() === "" ? "" : e.target.value); onEdit(); } },
        });
        return fieldShell(f, path, area);
      }
      case "lines": {
        const area = h("textarea", {
          id,
          rows: f.rows || 4,
          value: Array.isArray(obj[f.key]) ? obj[f.key].join("\n") : "",
          on: {
            input: (e) => {
              const lines = e.target.value.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
              if (lines.length || has(obj, f.key)) obj[f.key] = lines;
              onEdit();
            },
          },
        });
        return fieldShell(f, path, area);
      }
      case "select": {
        const current = obj[f.key];
        const options = f.options.map(([value, label]) => [String(value), label]);
        if (current != null && current !== "" && !options.some(([v]) => v === String(current))) {
          options.push([String(current), `${current} (지금 값)`]);
        }
        const select = h("select", {
          id,
          on: {
            change: (e) => {
              const v = e.target.value;
              setValue(obj, f, v === "" ? "" : (f.int ? Number(v) : v));
              if (f.onChange) f.onChange(obj, e.target);
              onEdit();
            },
          },
        },
        f.required ? null : h("option", { value: "", text: "(선택 안 함)" }),
        options.map(([value, label]) => h("option", { value, text: label })));
        select.value = current == null ? "" : String(current);
        return fieldShell(f, path, select);
      }
      case "bool": {
        const input = h("input", {
          id,
          type: "checkbox",
          checked: obj[f.key] === true,
          on: {
            change: (e) => {
              if (e.target.checked) obj[f.key] = true;
              else if (has(obj, f.key)) obj[f.key] = false;
              onEdit();
            },
          },
        });
        const label = h("label", { class: "check-row", for: id }, input,
          h("span", {}, h("span", { class: "check-label", text: f.label }), h("code", { class: "field-key", text: f.key })));
        return fieldShell(f, path, label);
      }
      case "int": {
        const input = h("input", {
          id,
          type: "number",
          min: f.min,
          max: f.max,
          step: 1,
          inputmode: "numeric",
          value: obj[f.key] == null ? "" : String(obj[f.key]),
          on: {
            input: (e) => {
              const v = e.target.value.trim();
              setValue(obj, f, v === "" ? "" : Number(v));
              onEdit();
            },
          },
        });
        return fieldShell(f, path, input);
      }
      case "keys":
        return renderKeys(ed, obj, f, path, onEdit);
      case "list":
        return renderList(ed, obj, f, path);
      case "details":
        return renderDetails(ed, obj, f, path);
      case "image":
        if (f.onlyIfPresent && !has(obj, f.key)) return null;
        return renderImage(ed, obj, f, path, onEdit);
      case "images":
        return renderImages(ed, obj, f, path);
      case "cover":
        return renderCover(ed, obj, f, path);
      case "blocks":
        return renderBlocks(ed, obj, f, path);
      case "table":
        return renderTable(ed, obj, parentPath);
      case "note":
        return h("div", { class: "field", dataset: { path } }, h("p", { class: "notice", text: f.text(obj) }),
          h("p", { class: "field-error", hidden: true, role: "alert" }));
      case "action":
        return h("div", { class: "field field-action" },
          h("button", { type: "button", class: "btn btn-ghost", text: `${f.label} →`, on: { click: () => f.run(obj) } }),
          f.hint ? h("p", { class: "field-hint", text: f.hint }) : null);
      default:
        return null;
    }
  }

  function renderFields(ed, obj, fields, path) {
    return fields.map((f) => renderField(ed, obj, f, path)).filter(Boolean);
  }

  /* ----- 기술 키 고르기 (skills.json 키 중에서만) ----- */
  function renderKeys(ed, obj, f, path, onEdit) {
    const options = skillOptions();
    const group = h("fieldset", { class: "key-group" }, h("legend", { class: "sr-only", text: f.label }));
    if (!options) {
      group.append(h("p", { class: "notice", text: "기술 목록(skills)을 불러오지 못해 고를 수 없어요. 지금 값은 그대로 유지돼요." }));
      return fieldShell(f, path, group);
    }
    const current = Array.isArray(obj[f.key]) ? obj[f.key] : [];
    const known = new Set(options.map((o) => o.key));
    const all = options.concat(current.filter((k) => !known.has(k)).map((k) => ({ key: k, label: k, missing: true })));
    const byCategory = new Map();
    all.forEach((o) => {
      const cat = o.missing ? "skills.json에 없는 키 (해제해야 저장돼요)" : o.category;
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push(o);
    });
    byCategory.forEach((items, cat) => {
      group.append(h("p", { class: "key-cat", text: cat }), h("div", { class: "key-chips" }, items.map((o) => {
        const id = nextId();
        return h("label", { class: `key-chip${o.missing ? " is-missing" : ""}`, for: id },
          h("input", {
            id,
            type: "checkbox",
            checked: current.includes(o.key),
            on: {
              change: (e) => {
                const list = Array.isArray(obj[f.key]) ? obj[f.key] : [];
                if (e.target.checked) { if (!list.includes(o.key)) list.push(o.key); }
                else list.splice(list.indexOf(o.key), 1);
                if (list.length || has(obj, f.key)) obj[f.key] = list;
                onEdit();
              },
            },
          }),
          h("span", { text: o.label === o.key ? o.key : `${o.label} · ${o.key}` }));
      })));
    });
    return fieldShell(f, path, group);
  }

  /* ----- 카드 목록: 추가 / 삭제 / 위·아래 ----- */
  function renderList(ed, owner, f, path) {
    const box = h("div", { class: "field field-list", dataset: { path } });
    const draw = () => {
      const arr = Array.isArray(owner[f.key]) ? owner[f.key] : null;
      const items = arr || [];
      const header = h("div", { class: "list-head" },
        h("span", { class: "field-label" }, f.label, f.root ? null : h("code", { class: "field-key", text: f.key }),
          h("span", { class: "list-count", text: ` ${items.length}개` })));
      // 추가 버튼은 목록 아래 (여러 개 이어서 넣을 때 위로 올라가지 않게)
      const addBtn = h("button", {
          type: "button",
          class: "btn btn-ghost list-add",
          text: "+ 추가",
          disabled: items.length >= (f.maxItems || 1000),
          on: {
            click: () => {
              if (!Array.isArray(owner[f.key])) owner[f.key] = [];
              const fresh = f.item.blank();
              owner[f.key].push(fresh);
              ed.opened.add(fresh);
              draw();
              changed(ed);
              const card = box.querySelector(":scope > .list-items > .item-card:last-child");
              const target = card && ((f.item.focusOnAdd && card.querySelector(f.item.focusOnAdd)) || card.querySelector("input, select"));
              if (target) {
                target.focus();
                card.scrollIntoView({ block: "nearest" });
              }
            },
          },
        });
      const list = h("div", { class: "list-items" }, items.map((item, i) => itemCard(ed, items, i, f.item, `${path}[${i}]`, draw)));

      box.replaceChildren(...kids(header,
        f.hint ? h("p", { class: "field-hint", text: f.hint }) : null,
        list,
        addBtn,
        h("p", { class: "field-error", hidden: true, role: "alert" })));
      notifySummary(box);
    };
    draw();
    return box;
  }

  function itemCard(ed, arr, i, schema, path, redraw) {
    const item = arr[i];
    const titleText = () => `${i + 1}. ${schema.title(item) || "(새 항목)"}`;
    const summary = h("summary", { class: "item-summary" });
    let lastThumb;
    const drawSummary = () => {
      const src = schema.thumb ? schema.thumb(item) : null;
      const badge = schema.badge ? schema.badge(item) : "";
      // 썸네일은 경로가 바뀔 때만 새로 만듦 (입력할 때마다 이미지를 다시 받지 않게)
      if (src !== lastThumb || !summary.firstChild) {
        lastThumb = src;
        summary.replaceChildren(...kids(
          schema.thumb ? h("span", { class: "summary-thumb" }, src ? thumb(src) : null) : null,
          h("span", { class: "summary-text", text: titleText() }),
          badge ? h("span", { class: "summary-badge", text: badge }) : null));
      } else {
        summary.querySelector(".summary-text").textContent = titleText();
        const b = summary.querySelector(".summary-badge");
        if (b) b.textContent = badge;
        else if (badge) summary.append(h("span", { class: "summary-badge", text: badge }));
      }
    };
    drawSummary();
    const move = (to) => {
      if (to < 0 || to >= arr.length) return;
      [arr[i], arr[to]] = [arr[to], arr[i]];
      redraw();
      changed(ed);
    };
    const tools = h("div", { class: "item-tools" },
      h("button", { type: "button", class: "btn btn-ghost", text: "↑ 위로", disabled: i === 0, on: { click: () => move(i - 1) } }),
      h("button", { type: "button", class: "btn btn-ghost", text: "↓ 아래로", disabled: i === arr.length - 1, on: { click: () => move(i + 1) } }),
      h("button", {
        type: "button",
        class: "btn btn-ghost btn-danger",
        text: "삭제",
        on: {
          click: () => {
            if (!window.confirm(`"${schema.title(item) || "새 항목"}" 항목을 삭제할까요?\n(저장 버튼을 눌러야 사이트에 반영돼요)`)) return;
            arr.splice(i, 1);
            redraw();
            changed(ed);
          },
        },
      }));
    const card = h("details", {
      class: "item-card",
      dataset: { path },
      open: ed.opened.has(item),
      on: {
        toggle: (e) => { if (e.target === card) { if (card.open) ed.opened.add(item); else ed.opened.delete(item); } },
        input: drawSummary,
        change: drawSummary,
        "summary-refresh": drawSummary,
      },
    }, summary, h("div", { class: "item-body" }, tools, renderFields(ed, item, schema.fields, path),
      h("p", { class: "field-error", hidden: true, role: "alert" })));
    return card;
  }

  /* ----- 상세 페이지 블록 목록: 종류 골라 추가 / 위·아래 / 삭제 ----- */
  function renderBlocks(ed, owner, f, path) {
    const box = h("div", { class: "field field-list field-blocks", dataset: { path } });
    const draw = () => {
      const items = Array.isArray(owner[f.key]) ? owner[f.key] : [];
      const types = Object.keys(BLOCK_SCHEMAS).filter((t) => BLOCK_SCHEMAS[t].blank && !(t === "details" && f.depth > 0));
      const typeId = nextId();
      const posId = nextId();
      const pick = h("select", { id: typeId }, types.map((t) => h("option", { value: t, text: BLOCK_LABEL[t] })));
      const where = h("select", { id: posId },
        h("option", { value: String(items.length), text: "맨 끝에" }),
        h("option", { value: "0", text: "맨 앞에" }),
        items.map((b, i) => h("option", { value: String(i + 1), text: `${i + 1}번 뒤에 · ${short(blockSchema(b).title(b), 30)}` })));
      const add = h("button", {
        type: "button",
        class: "btn btn-ghost",
        text: "+ 블록 추가",
        disabled: items.length >= 300,
        on: {
          click: () => {
            if (!Array.isArray(owner[f.key])) owner[f.key] = [];
            const fresh = BLOCK_SCHEMAS[pick.value].blank();
            const at = Math.min(Math.max(Number(where.value) || 0, 0), owner[f.key].length);
            owner[f.key].splice(at, 0, fresh);
            ed.opened.add(fresh);
            draw();
            changed(ed);
            const card = box.querySelectorAll(":scope > .list-items > .item-card")[at];
            const target = card && card.querySelector(".item-body input, .item-body select, .item-body textarea");
            if (target) {
              target.focus();
              card.scrollIntoView({ block: "nearest" });
            }
          },
        },
      });
      const list = h("div", { class: "list-items" }, items.map((b, i) => itemCard(ed, items, i, blockSchema(b), `${path}[${i}]`, draw)));
      box.replaceChildren(...kids(
        h("div", { class: "list-head" },
          h("span", { class: "field-label" }, f.label, h("code", { class: "field-key", text: f.key }),
            h("span", { class: "list-count", text: ` ${items.length}개` }))),
        f.hint ? h("p", { class: "field-hint", text: f.hint }) : null,
        list,
        h("div", { class: "block-add" },
          h("label", { class: "sr-only", for: typeId, text: "추가할 블록 종류" }), pick,
          h("label", { class: "sr-only", for: posId, text: "추가할 위치" }), where,
          add),
        h("p", { class: "field-error", hidden: true, role: "alert" })));
      notifySummary(box);
    };
    draw();
    return box;
  }

  /* ----- 표: 머리글 + 행, 행·열 추가/삭제 ----- */
  function renderTable(ed, block, path) {
    const MAX_COLS = 12;
    const MAX_ROWS = 100;
    const box = h("div", { class: "field field-table", dataset: { path: `${path}.rows` } });
    const draw = () => {
      if (!Array.isArray(block.header)) block.header = [];
      if (!Array.isArray(block.rows)) block.rows = [];
      const header = block.header;
      const rows = block.rows;
      const cols = Math.max(header.length, ...rows.map((r) => (Array.isArray(r) ? r.length : 0)), 1);
      // 칸 수 맞추기 (모자란 칸은 빈 칸으로)
      while (header.length < cols) header.push("");
      rows.forEach((r, i) => { if (!Array.isArray(rows[i])) rows[i] = []; while (rows[i].length < cols) rows[i].push(""); });

      const cell = (arr, c, label, isHead) => h("td", {},
        h("textarea", {
          class: isHead ? "cell cell-head" : "cell",
          rows: 1,
          value: arr[c] == null ? "" : String(arr[c]),
          "aria-label": label,
          on: { input: (e) => { arr[c] = e.target.value; changed(ed); notifySummary(box); } },
        }));
      const removeCol = (c) => {
        const used = [header[c], ...rows.map((r) => r[c])].some((v) => String(v || "").trim());
        if (used && !window.confirm(`${c + 1}번째 열을 삭제할까요? (안의 글도 지워져요)`)) return;
        header.splice(c, 1);
        rows.forEach((r) => r.splice(c, 1));
        draw();
        changed(ed);
      };
      const removeRow = (r) => {
        if (rows[r].some((v) => String(v || "").trim()) && !window.confirm(`${r + 1}번째 행을 삭제할까요?`)) return;
        rows.splice(r, 1);
        draw();
        changed(ed);
      };
      const moveRow = (r, to) => {
        if (to < 0 || to >= rows.length) return;
        [rows[r], rows[to]] = [rows[to], rows[r]];
        draw();
        changed(ed);
      };
      const table = h("table", { class: "table-edit" },
        h("thead", {}, h("tr", {},
          header.map((_, c) => cell(header, c, `머리글 ${c + 1}열`, true)),
          h("td", { class: "cell-tools", text: "" }))),
        h("tbody", {}, rows.map((row, r) => h("tr", {},
          row.map((_, c) => cell(row, c, `${r + 1}행 ${c + 1}열`, false)),
          h("td", { class: "cell-tools" },
            h("button", { type: "button", class: "btn btn-ghost", text: "↑", "aria-label": `${r + 1}행 위로`, disabled: r === 0, on: { click: () => moveRow(r, r - 1) } }),
            h("button", { type: "button", class: "btn btn-ghost", text: "↓", "aria-label": `${r + 1}행 아래로`, disabled: r === rows.length - 1, on: { click: () => moveRow(r, r + 1) } }),
            h("button", { type: "button", class: "btn btn-ghost btn-danger", text: "행 삭제", "aria-label": `${r + 1}행 삭제`, on: { click: () => removeRow(r) } }))))),
        h("tfoot", {}, h("tr", {},
          header.map((_, c) => h("td", {}, h("button", {
            type: "button",
            class: "btn btn-ghost btn-danger",
            text: "열 삭제",
            "aria-label": `${c + 1}열 삭제`,
            disabled: header.length <= 1,
            on: { click: () => removeCol(c) },
          }))),
          h("td", {}))));
      box.replaceChildren(...kids(
        h("span", { class: "field-label" }, "표", h("code", { class: "field-key", text: "header · rows" }),
          h("span", { class: "list-count", text: ` ${rows.length}행 × ${header.length}열` })),
        h("div", { class: "table-scroll" }, table),
        h("div", { class: "list-actions" },
          h("button", {
            type: "button", class: "btn btn-ghost", text: "+ 행", disabled: rows.length >= MAX_ROWS,
            on: { click: () => { rows.push(header.map(() => "")); draw(); changed(ed); } },
          }),
          h("button", {
            type: "button", class: "btn btn-ghost", text: "+ 열", disabled: header.length >= MAX_COLS,
            on: { click: () => { header.push(""); rows.forEach((r) => r.push("")); draw(); changed(ed); } },
          })),
        h("p", { class: "field-hint", text: `첫 줄은 머리글이에요. 칸 안 줄바꿈은 그대로 보여요. ${INLINE_HINT}` }),
        h("p", { class: "field-error", hidden: true, role: "alert" })));
    };
    draw();
    return box;
  }

  /* ----- Journey 상세: 문장 또는 {heading, items} 묶음 ----- */
  function renderDetails(ed, owner, f, path) {
    const box = h("div", { class: "field field-list", dataset: { path } });
    const draw = () => {
      const items = Array.isArray(owner[f.key]) ? owner[f.key] : [];
      const add = (value) => {
        if (!Array.isArray(owner[f.key])) owner[f.key] = [];
        owner[f.key].push(value);
        draw();
        changed(ed);
      };
      const rows = items.map((item, i) => {
        const ipath = `${path}[${i}]`;
        const isGroup = typeof item !== "string";
        const move = (to) => {
          if (to < 0 || to >= items.length) return;
          [items[i], items[to]] = [items[to], items[i]];
          draw();
          changed(ed);
        };
        const tools = h("div", { class: "item-tools" },
          h("span", { class: "list-count", text: `${i + 1}. ${isGroup ? "묶음" : "문장"}` }),
          h("button", { type: "button", class: "btn btn-ghost", text: "↑", "aria-label": "위로", disabled: i === 0, on: { click: () => move(i - 1) } }),
          h("button", { type: "button", class: "btn btn-ghost", text: "↓", "aria-label": "아래로", disabled: i === items.length - 1, on: { click: () => move(i + 1) } }),
          h("button", {
            type: "button",
            class: "btn btn-ghost btn-danger",
            text: "삭제",
            on: {
              click: () => {
                if (!window.confirm("이 상세 내용을 삭제할까요?")) return;
                items.splice(i, 1);
                draw();
                changed(ed);
              },
            },
          }));
        let body;
        if (isGroup) {
          body = renderFields(ed, item, [
            T("heading", "소제목", { required: true }),
            LINES("items", "항목", { maxItems: 30, max: LONG, hint: "한 줄 = 한 항목" }),
          ], ipath);
        } else {
          const id = nextId();
          body = h("div", { class: "field", dataset: { path: ipath } },
            h("label", { class: "sr-only", for: id, text: `상세 문장 ${i + 1}` }),
            h("textarea", {
              id,
              rows: 2,
              value: item,
              on: { input: (e) => { items[i] = e.target.value; changed(ed); } },
            }),
            h("p", { class: "field-error", hidden: true, role: "alert" }));
        }
        // 문장은 안쪽 칸이 같은 경로를 가지므로 바깥 줄에는 경로를 두지 않음
        return h("div", { class: "detail-row", dataset: isGroup ? { path: ipath } : {} }, tools, body,
          isGroup ? h("p", { class: "field-error", hidden: true, role: "alert" }) : null);
      });
      const full = items.length >= (f.maxItems || 30);
      box.replaceChildren(...kids(
        h("div", { class: "list-head" },
          h("span", { class: "field-label" }, f.label, h("code", { class: "field-key", text: f.key })),
          h("span", { class: "list-actions" },
            h("button", { type: "button", class: "btn btn-ghost", text: "+ 문장", disabled: full, on: { click: () => add("") } }),
            h("button", { type: "button", class: "btn btn-ghost", text: "+ 묶음", disabled: full, on: { click: () => add({ heading: "", items: [] }) } }))),
        f.hint ? h("p", { class: "field-hint", text: f.hint }) : null,
        h("div", { class: "list-items" }, rows),
        h("p", { class: "field-error", hidden: true, role: "alert" })));
    };
    draw();
    return box;
  }

  /* =========================================================
     사진
     ========================================================= */
  const previews = new Map();  // 업로드한 경로 → 미리보기용 blob: 주소

  function thumb(src) {
    const url = previews.get(src) || (typeof src === "string" && /^\/[^/]/.test(src) ? src : "");
    const empty = () => h("span", { class: "thumb thumb-empty", text: "미리보기 없음" });
    if (!url) return empty();
    const img = h("img", { class: "thumb", alt: "", decoding: "async" });
    img.addEventListener("error", () => img.replaceWith(empty()), { once: true });
    img.src = url;
    return img;
  }

  class UserError extends Error {}

  function loadWithImg(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) }); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new UserError("이 사진 형식은 열 수 없어요. JPG/PNG로 바꿔서 올려주세요.")); };
      img.src = url;
    });
  }

  async function decode(file) {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        return { source: bitmap, width: bitmap.width, height: bitmap.height, done: () => bitmap.close() };
      } catch { /* 아래 <img>로 한 번 더 시도 */ }
    }
    return loadWithImg(file);
  }

  function canvasBlob(canvas, type, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  }

  // 긴 변 1600px 이하로 다시 그려 webp로 (다시 그리면서 EXIF·GPS 정보가 빠짐)
  async function prepareImage(file) {
    if (!file || !/^image\//.test(file.type || "")) {
      throw new UserError("이미지 파일이 아니에요. JPG/PNG로 바꿔서 올려주세요.");
    }
    const img = await decode(file);
    try {
      if (!img.width || !img.height) throw new UserError("이 사진 형식은 열 수 없어요. JPG/PNG로 바꿔서 올려주세요.");
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img.source, 0, 0, canvas.width, canvas.height);
      let blob = await canvasBlob(canvas, "image/webp", 0.82);
      if (!blob || blob.type !== "image/webp") blob = await canvasBlob(canvas, "image/jpeg", 0.85);  // webp를 못 만드는 브라우저
      if (!blob) throw new UserError("사진을 변환하지 못했어요. JPG/PNG로 바꿔서 올려주세요.");
      if (blob.size > 5 * 1024 * 1024) throw new UserError("줄인 뒤에도 5MB를 넘어요. 더 작은 사진으로 올려주세요.");
      return blob;
    } finally {
      img.done();
    }
  }

  function postToS3(url, fields, blob, onProgress) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      Object.entries(fields).forEach(([k, v]) => form.append(k, v));
      form.append("file", blob, blob.type === "image/webp" ? "photo.webp" : "photo.jpg");
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.upload.addEventListener("progress", (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
      xhr.addEventListener("load", () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`S3 ${xhr.status}`))));
      xhr.addEventListener("error", () => reject(new Error("network")));
      xhr.send(form);
    });
  }

  // 사진 올리기 위젯: 성공하면 onDone("/uploads/...")
  function uploader(folder, onDone) {
    const id = nextId();
    const progress = h("progress", { max: 1, value: 0, hidden: true, "aria-label": "업로드 진행" });
    const status = h("p", { class: "upload-status", role: "status", "aria-live": "polite" });
    const input = h("input", {
      id,
      type: "file",
      accept: "image/*",
      class: "file-input",
      on: {
        change: async () => {
          const file = input.files && input.files[0];
          input.value = "";
          if (!file) return;
          input.disabled = true;
          status.classList.remove("is-error", "is-ok");
          progress.hidden = false;
          progress.value = 0;
          try {
            status.textContent = "사진을 줄이는 중…";
            const blob = await prepareImage(file);
            status.textContent = "업로드 준비 중…";
            const res = await App.authFetch(`${App.apiBase}/uploads`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ folder, contentType: blob.type }),
            });
            if (res.status === 401) { App.sessionExpired(); throw new UserError("로그인이 만료됐어요. 다시 로그인해 주세요."); }
            if (!res.ok) {
              const reason = await readMessage(res);
              throw new UserError(`업로드를 시작하지 못했어요 (HTTP ${res.status}${reason ? `: ${reason}` : ""}).`);
            }
            const ticket = await res.json();
            status.textContent = "올리는 중…";
            await postToS3(ticket.url, ticket.fields, blob, (ratio) => { progress.value = ratio; });
            progress.value = 1;
            previews.set(ticket.path, URL.createObjectURL(blob));
            status.textContent = `올렸어요 (${Math.round(blob.size / 1024)}KB). 저장 버튼을 눌러야 사이트에 반영돼요.`;
            status.classList.add("is-ok");
            onDone(ticket.path);
          } catch (error) {
            status.textContent = error instanceof UserError ? error.message : "사진을 올리지 못했어요. 잠시 후 다시 시도해 주세요.";
            status.classList.add("is-error");
            progress.hidden = true;
          } finally {
            input.disabled = false;
          }
        },
      },
    });
    return h("div", { class: "uploader" },
      h("label", { class: "btn btn-ghost upload-btn", for: id, text: "사진 올리기" }),
      input,
      progress,
      status,
      h("p", { class: "field-hint", text: "긴 변 1600px 이하 WebP로 줄이고 위치 정보(EXIF·GPS)를 지운 뒤 올려요. 사진만 올리고 저장하지 않으면 사이트에 반영되지 않아요." }));
  }

  function renderImage(ed, obj, f, path, onEdit) {
    const id = nextId();
    const preview = h("span", { class: "thumb-wrap" }, thumb(obj[f.key]));
    const input = h("input", {
      id,
      type: "text",
      value: obj[f.key] || "",
      spellcheck: "false",
      autocomplete: "off",
      on: {
        input: (e) => { setValue(obj, f, e.target.value.trim()); preview.replaceChildren(...kids(thumb(obj[f.key]))); onEdit(); },
      },
    });
    const up = uploader(f.folder, (newPath) => {
      obj[f.key] = newPath;
      input.value = newPath;
      preview.replaceChildren(...kids(thumb(newPath)));
      notifySummary(preview);
      changed(ed);
    });
    return fieldShell(f, path, h("div", { class: "image-row" }, preview, input), up, id);
  }

  function renderImages(ed, owner, f, path) {
    const box = h("div", { class: "field field-images", dataset: { path } });
    const draw = () => {
      const photos = Array.isArray(owner[f.key]) ? owner[f.key] : [];
      const rows = photos.map((src, i) => {
        const id = nextId();
        const preview = h("span", { class: "thumb-wrap" }, thumb(src));
        const move = (to) => {
          if (to < 0 || to >= photos.length) return;
          [photos[i], photos[to]] = [photos[to], photos[i]];
          draw();
          changed(ed);
        };
        return h("div", { class: "image-row", dataset: { path: `${path}[${i}]` } },
          preview,
          h("label", { class: "sr-only", for: id, text: `사진 ${i + 1} 경로` }),
          h("input", {
            id,
            type: "text",
            value: src,
            spellcheck: "false",
            autocomplete: "off",
            on: { input: (e) => { photos[i] = e.target.value.trim(); preview.replaceChildren(...kids(thumb(photos[i]))); changed(ed); } },
          }),
          h("span", { class: "image-tools" },
            // Blog 기록 사진: 글의 "대표 사진"에 넣기/빼기 (글 카드의 대표 사진 칸이 받아 처리)
            f.coverPick && src ? h("button", {
              type: "button",
              class: "btn btn-ghost cover-pick",
              text: "대표로",
              dataset: { src },
              "aria-pressed": "false",
              "aria-label": `사진 ${i + 1} 대표 사진으로`,
              on: { click: (e) => e.currentTarget.dispatchEvent(new CustomEvent("cover-pick", { bubbles: true, detail: { src } })) },
            }) : null,
            h("button", { type: "button", class: "btn btn-ghost", text: "↑", "aria-label": `사진 ${i + 1} 위로`, disabled: i === 0, on: { click: () => move(i - 1) } }),
            h("button", { type: "button", class: "btn btn-ghost", text: "↓", "aria-label": `사진 ${i + 1} 아래로`, disabled: i === photos.length - 1, on: { click: () => move(i + 1) } }),
            h("button", {
              type: "button",
              class: "btn btn-ghost btn-danger",
              text: "빼기",
              "aria-label": `사진 ${i + 1} 빼기`,
              on: {
                click: () => {
                  if (!window.confirm("이 사진을 목록에서 뺄까요?")) return;
                  photos.splice(i, 1);
                  draw();
                  changed(ed);
                },
              },
            })),
          h("p", { class: "field-error", hidden: true, role: "alert" }));
      });
      const full = photos.length >= (f.maxItems || 10);
      box.replaceChildren(...kids(
        h("div", { class: "list-head" },
          h("span", { class: "field-label" }, f.label, h("code", { class: "field-key", text: f.key }),
            h("span", { class: "list-count", text: ` ${photos.length}/${f.maxItems || 10}` }))),
        h("div", { class: "image-list" }, rows),
        full ? h("p", { class: "field-hint", text: `사진은 최대 ${f.maxItems || 10}장이에요.` }) : uploader(f.folder, (newPath) => {
          if (!Array.isArray(owner[f.key])) owner[f.key] = [];
          owner[f.key].push(newPath);
          draw();
          changed(ed);
        }),
        h("p", { class: "field-error", hidden: true, role: "alert" })));
      notifySummary(box);
    };
    draw();
    return box;
  }

  /* ----- Blog 글 대표 사진(cover): 그 글 기록 사진 중 최대 3장, 누른 순서 = 큰 칸, 작은 칸, 작은 칸 ----- */
  const CIRCLED = ["①", "②", "③"];

  // 글의 모든 기록 사진 (사이트와 같은 순서: 기록 날짜 최신순, 같은 날은 적은 순서)
  function postPhotoList(post) {
    const entries = (Array.isArray(post.entries) ? post.entries : [])
      .map((e, i) => ({ e, i }))
      .filter((x) => x.e && typeof x.e === "object")
      .sort((a, b) => String(b.e.date || "").localeCompare(String(a.e.date || "")) || a.i - b.i);
    const out = [];
    entries.forEach(({ e }) => entryPhotos(e).forEach((src) => { if (!out.includes(src)) out.push(src); }));
    return out;
  }

  // 사이트 콜라주와 같은 규칙: cover 먼저, 모자라면 최신순으로 채움(중복 없이)
  function collagePick(post, photos) {
    const picked = (Array.isArray(post.cover) ? post.cover : []).filter((src) => photos.includes(src)).slice(0, Rules.COVER_MAX);
    photos.forEach((src) => { if (picked.length < Rules.COVER_MAX && !picked.includes(src)) picked.push(src); });
    return picked;
  }

  function renderCover(ed, post, f, path) {
    const box = h("div", { class: "field field-cover", dataset: { path } });
    const msg = h("p", { class: "cover-msg", role: "status" });
    let lastKey = null;

    // 기록에서 빠진 사진은 cover에서도 뺌 (서버 검증에서도 걸러짐)
    const prune = () => {
      if (!Array.isArray(post.cover)) return;
      const photos = postPhotoList(post);
      const kept = post.cover.filter((src) => photos.includes(src));
      if (kept.length === post.cover.length) return;
      if (kept.length) post.cover = kept;
      else delete post.cover;
      changed(ed);
    };

    const setCover = (list) => {
      if (list.length) post.cover = list;
      else delete post.cover;
      lastKey = null;
      draw();
      syncPicks();
      changed(ed);
    };

    const toggle = (src) => {
      const list = Array.isArray(post.cover) ? post.cover.slice() : [];
      const at = list.indexOf(src);
      if (at !== -1) {
        list.splice(at, 1);
        msg.textContent = "";
      } else if (list.length >= Rules.COVER_MAX) {
        msg.textContent = `대표 사진은 ${Rules.COVER_MAX}장까지예요`;
        return;
      } else {
        list.push(src);
        msg.textContent = "";
      }
      setCover(list);
    };

    function draw() {
      const photos = postPhotoList(post);
      const cover = Array.isArray(post.cover) ? post.cover : [];
      const key = JSON.stringify([photos, cover]);
      if (key === lastKey) return;   // 메모 입력 등 사진과 상관없는 변경이면 다시 그리지 않음
      lastKey = key;

      const label = h("span", { class: "field-label" }, f.label, h("code", { class: "field-key", text: f.key }),
        h("span", { class: "list-count", text: ` ${cover.length}/${Rules.COVER_MAX}` }));
      if (!photos.length) {
        box.replaceChildren(label, h("p", { class: "field-hint", text: "기록에 사진을 올리면 여기서 대표 사진을 고를 수 있어요. 지금은 태그 색 + 아이콘으로 보여요." }),
          h("p", { class: "field-error", hidden: true, role: "alert" }));
        return;
      }
      const row = h("div", { class: "cover-row", role: "group", "aria-label": "대표 사진 고르기" }, photos.map((src, i) => {
        const at = cover.indexOf(src);
        return h("button", {
          type: "button",
          class: `cover-opt${at !== -1 ? " is-picked" : ""}`,
          "aria-pressed": at !== -1 ? "true" : "false",
          "aria-label": at !== -1 ? `사진 ${i + 1}, 대표 사진 ${at + 1}번에서 빼기` : `사진 ${i + 1}을 대표 사진 ${Math.min(cover.length + 1, Rules.COVER_MAX)}번으로`,
          on: { click: () => toggle(src) },
        }, thumb(src), at !== -1 ? h("span", { class: "cover-num", "aria-hidden": "true", text: CIRCLED[at] }) : null);
      }));

      // 미리보기: 사이트 카드 콜라주 모양 그대로 (큰 1 + 작은 2, 남은 사진 수는 "+n")
      const shown = collagePick(post, photos);
      const preview = h("div", { class: `cover-preview n-${shown.length}`, "aria-hidden": "true" }, shown.map((src, i) =>
        h("span", { class: "cover-cell" }, thumb(src),
          i === shown.length - 1 && photos.length > shown.length ? h("span", { class: "cover-more", text: `+${photos.length - shown.length}` }) : null)));

      const reset = h("button", {
        type: "button",
        class: "btn btn-ghost",
        text: "자동으로 되돌리기",
        disabled: !cover.length,
        on: { click: () => { msg.textContent = "자동(최신 사진 순)으로 되돌렸어요"; setCover([]); } },
      });

      box.replaceChildren(...kids(label,
        f.hint ? h("p", { class: "field-hint", text: f.hint }) : null,
        row,
        msg,
        h("div", { class: "cover-bottom" },
          h("div", { class: "cover-preview-box" }, h("p", { class: "field-hint", text: cover.length ? "카드 미리보기" : "카드 미리보기 (자동)" }), preview),
          reset),
        h("p", { class: "field-error", hidden: true, role: "alert" })));

    }

    // 기록 카드 사진의 "대표로" 버튼 상태 맞추기 (기록 목록을 다시 그리면 버튼도 새로 생기므로 매번)
    function syncPicks() {
      const card = box.closest(".item-card");
      if (!card) return;
      const cover = Array.isArray(post.cover) ? post.cover : [];
      card.querySelectorAll(".cover-pick").forEach((b) => {
        const at = cover.indexOf(b.dataset.src);
        b.setAttribute("aria-pressed", at !== -1 ? "true" : "false");
        b.textContent = at !== -1 ? `대표 ${CIRCLED[at]}` : "대표로";
      });
    }

    draw();
    // 글 카드 안(기록 추가·삭제, 사진 올리기·빼기·경로 수정)이 바뀌면 다시 확인. 카드는 이 칸을 넣은 뒤 만들어지므로 다음 순간에 연결
    queueMicrotask(() => {
      const card = box.closest(".item-card");
      if (!card) return;
      const refresh = () => { prune(); draw(); syncPicks(); };
      ["summary-refresh", "input", "change"].forEach((type) => card.addEventListener(type, refresh));
      card.addEventListener("cover-pick", (e) => {
        e.stopPropagation();
        const btn = e.target;
        toggle(e.detail.src);
        if (btn && btn.isConnected) btn.focus();
      });
      lastKey = null;
      draw();
      syncPicks();
    });
    return box;
  }

  /* =========================================================
     탭 화면 (머리말 + 폼 + 고급 JSON + 저장 줄)
     ========================================================= */
  function render(ed) {
    const schema = SCHEMAS[ed.name];
    let content;
    if (schema.list) {
      content = renderList(ed, { items: ed.data }, {
        key: "items",
        label: LABEL[ed.name],
        item: schema.list,
        maxItems: schema.maxItems,
        root: true,
      }, ed.name);
      // 맨 위 목록은 data 자체: 래퍼 객체의 items가 ed.data를 가리키도록 유지
      content.dataset.path = ed.name;
    } else {
      content = h("div", { class: "field-stack", dataset: { path: ed.name } }, renderFields(ed, ed.data, schema.fields, ed.name),
        h("p", { class: "field-error", hidden: true, role: "alert" }));
    }
    ed.form.replaceChildren(...kids(ed.name === "books" ? quickLine(ed) : null, content));
    if (ed.ui.jsonBox.open) ed.ui.jsonText.value = JSON.stringify(ed.data, null, 2);
  }

  /* ----- Books 탭 맨 위: 오늘 문장 추가 (읽는 중인 책만, 마지막에 쓴 책이 기본) ----- */
  function quickLine(ed) {
    const reading = (Array.isArray(ed.data) ? ed.data : []).filter((b) => b && b.id && b.status === "reading");
    const box = h("section", { class: "quick-line" }, h("h3", { text: "오늘 문장 추가" }));
    if (!reading.length) {
      box.append(h("p", { class: "muted", text: "읽는 중인 책이 없어요. 아래에서 책을 추가하고 상태를 \"읽는 중\"으로 두면 여기서 바로 문장을 남길 수 있어요." }));
      return box;
    }
    // 마지막에 문장을 쓴 책 (날짜가 가장 늦은 문장, 같으면 목록 뒤쪽)
    let pick = reading[0];
    let best = "";
    reading.forEach((b) => bookLines(b).forEach((l) => {
      if (l && typeof l.date === "string" && l.date >= best) { best = l.date; pick = b; }
    }));
    const bookOf = () => reading.find((b) => b.id === select.value);
    const selectId = nextId();
    const select = h("select", { id: selectId },
      reading.map((b) => h("option", {
        value: b.id,
        text: [b.title || "(제목 없음)", b.author].filter(Boolean).join(" · ") + (b.cadence === "weekly" ? " (매주)" : ""),
      })));
    select.value = pick.id;

    // 책 메모: 고른 책의 memo를 바로 고침 (저장은 문장 추가 때 또는 아래 저장 버튼)
    const memoId = nextId();
    const memo = h("input", {
      id: memoId,
      type: "text",
      maxlength: 200,
      autocomplete: "off",
      on: {
        input: (e) => {
          const book = bookOf();
          if (!book) return;
          const v = e.target.value;
          if (v.trim()) book.memo = v; else delete book.memo;
          changed(ed);
        },
      },
    });
    const fillMemo = () => { const book = bookOf(); memo.value = (book && book.memo) || ""; };
    select.addEventListener("change", fillMemo);
    fillMemo();

    // 문장 칸: 여러 개 (각각 쪽 선택). 한 칸 안에서 빈 줄로 나눠도 문장 여러 개로 들어감
    const rows = h("div", { class: "quick-rows" });
    const addRow = (focus) => {
      const n = rows.children.length + 1;
      const textId = nextId();
      const pageId = nextId();
      const row = h("div", { class: "quick-row" },
        h("div", { class: "field" }, h("label", { class: "field-label", for: textId, text: `문장 ${n}` }),
          h("textarea", { id: textId, class: "quick-text", rows: 3, maxlength: 1000 })),
        h("div", { class: "field quick-page" }, h("label", { class: "field-label", for: pageId, text: "쪽 (선택)" }),
          h("input", { id: pageId, class: "quick-page-input", type: "number", min: 1, max: 99999, step: 1, inputmode: "numeric" })));
      rows.append(row);
      if (focus) row.querySelector("textarea").focus();
    };
    addRow(false);
    const more = h("button", { type: "button", class: "btn btn-ghost", text: "+ 문장 더", on: { click: () => addRow(true) } });

    const msg = h("p", { class: "field-error", role: "alert", hidden: true });
    const add = h("button", {
      type: "button",
      class: "btn btn-primary",
      text: "오늘 날짜로 추가하고 저장",
      disabled: ed.saving,
      on: {
        click: () => {
          const book = bookOf();
          msg.hidden = true;
          if (!book) return;
          const lines = [];
          for (const row of rows.children) {
            const area = row.querySelector(".quick-text");
            const pageInput = row.querySelector(".quick-page-input");
            const p = pageInput.value.trim();
            if (p && !(/^\d+$/.test(p) && Number(p) >= 1 && Number(p) <= 99999)) {
              msg.textContent = "쪽은 1~99999 사이 숫자로 적어 주세요."; msg.hidden = false; pageInput.focus(); return;
            }
            area.value.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).forEach((t) => {
              if (Array.from(t).length > 1000) return;
              const line = { date: todayStr(), text: t };
              if (p) line.page = Number(p);
              lines.push(line);
            });
            if (area.value.split(/\n\s*\n/).some((t) => Array.from(t.trim()).length > 1000)) {
              msg.textContent = "문장 하나는 1000자 이하여야 해요."; msg.hidden = false; area.focus(); return;
            }
          }
          if (!lines.length) { msg.textContent = "문장을 적어 주세요."; msg.hidden = false; rows.querySelector("textarea").focus(); return; }
          if (!Array.isArray(book.lines)) book.lines = [];
          book.lines.push(...lines);
          render(ed);
          changed(ed);
          save(ed);
        },
      },
    });
    box.append(
      h("div", { class: "field" }, h("label", { class: "field-label", for: selectId, text: "책 (읽는 중)" }), select),
      h("div", { class: "field" }, h("label", { class: "field-label", for: memoId, text: "이 책 메모" }), memo,
        h("p", { class: "field-hint", text: "200자 이하. 문장을 추가하거나 저장 버튼을 누를 때 함께 저장돼요." })),
      rows,
      h("div", { class: "save-bar" }, more, add),
      msg,
      h("p", { class: "field-hint", text: `오늘(${todayStr()}) 날짜로 그 책의 문장에 입력 순서대로 넣고 바로 저장해요. 한 칸 안에서 빈 줄로 나누면 문장 여러 개가 되고, 쪽은 그 칸의 문장 모두에 붙어요. 이 탭에서 저장하지 않은 다른 수정도 함께 저장돼요.` }));
    return box;
  }

  const LABEL = { profile: "프로필", projects: "프로젝트", journey: "Journey 항목", skills: "기술 분야", posts: "글", books: "책", details: "상세 페이지" };

  function build(name) {
    const panel = document.getElementById(`tab-${name}`);
    if (!panel) return;
    const schema = SCHEMAS[name];
    const ed = { name, panel, loaded: false, loading: false, saving: false, etag: null, original: null, data: null, opened: new WeakSet() };

    const status = h("p", { class: "status", role: "status", "aria-live": "polite" });
    const statusActions = h("div", { class: "status-actions" });
    const save = h("button", { type: "button", class: "btn btn-primary", text: "저장", disabled: true, on: { click: () => save_(ed) } });
    const dirty = h("span", { class: "dirty-note", text: "저장 안 됨", hidden: true });
    const form = h("div", { class: "editor-form" });

    const jsonText = h("textarea", { class: "json-text", rows: 18, spellcheck: "false", "aria-label": `${LABEL[name]} JSON` });
    const jsonStatus = h("p", { class: "status", role: "status", "aria-live": "polite" });
    const jsonBox = h("details", {
      class: "card json-edit",
      on: { toggle: () => { if (jsonBox.open && ed.loaded) { jsonText.value = JSON.stringify(ed.data, null, 2); jsonStatus.textContent = ""; } } },
    },
    h("summary", { text: "고급: JSON 직접 편집" }),
    h("p", { class: "muted", text: "적용하기 전에 저장 때와 같은 규칙으로 검사해요. 적용한 뒤에도 저장 버튼을 눌러야 사이트에 반영돼요." }),
    jsonText,
    h("div", { class: "save-bar" },
      h("button", {
        type: "button",
        class: "btn btn-ghost",
        text: "이 JSON 적용",
        on: {
          click: async () => {
            if (!ed.loaded) return;
            let parsed;
            try {
              parsed = JSON.parse(jsonText.value);
            } catch (error) {
              jsonStatus.textContent = `JSON 형식이 아니에요: ${error.message}`;
              jsonStatus.className = "status is-error";
              return;
            }
            const problem = Rules.validate(fileOf(ed), parsed, await ruleContext(name));
            if (problem) {
              jsonStatus.textContent = `적용하지 않았어요. ${problem}`;
              jsonStatus.className = "status is-error";
              return;
            }
            ed.data = parsed;
            ed.opened = new WeakSet();
            render(ed);
            changed(ed);
            jsonStatus.textContent = "적용했어요. 저장 버튼을 눌러야 사이트에 반영돼요.";
            jsonStatus.className = "status is-ok";
          },
        },
      }),
      h("button", {
        type: "button",
        class: "btn btn-ghost",
        text: "화면 내용으로 되돌리기",
        on: { click: () => { if (ed.loaded) jsonText.value = JSON.stringify(ed.data, null, 2); jsonStatus.textContent = ""; } },
      })),
    jsonStatus);

    const pickerId = nextId();
    const picker = name === "details" ? h("select", { id: pickerId, on: { change: () => openDetail(picker.value) } }) : null;
    const pageLink = name === "details" ? h("a", { class: "btn btn-ghost", target: "_blank", rel: "noopener", hidden: true, text: "사이트에서 보기 ↗" }) : null;

    panel.replaceChildren(...kids(
      h("section", { class: "card editor-head" },
        h("div", { class: "editor-title" },
          h("h2", { text: TAB_TITLE[name] }),
          h("button", { type: "button", class: "btn btn-ghost", text: "새로 불러오기", on: { click: () => reload(ed) } })),
        h("p", { class: "muted", text: schema.note }),
        picker ? h("div", { class: "detail-picker" },
          h("label", { class: "field-label", for: pickerId, text: "프로젝트" }), picker, pageLink) : null,
        h("p", { class: "muted small", text: "* 표시는 필수 항목이에요. 회색 글씨는 파일 안의 키 이름이에요." })),
      h("div", { class: "card" }, form),
      jsonBox,
      h("div", { class: "save-bar sticky-save" }, save, dirty, h("div", { class: "status-wrap" }, status, statusActions))));

    ed.form = form;
    ed.ui = { status, statusActions, save, dirty, jsonBox, jsonText, picker, pageLink };
    editors[name] = ed;

    App.registerTab(name, {
      isDirty: () => isDirty(ed),
      onShow: () => {
        if (name === "details") { fillPicker(); return; }
        if (!ed.loaded && !ed.loading) ensureLoaded(name);
      },
      exportUnsaved: () => (name === "details" ? { file: ed.file, content: clone(ed.data) } : clone(ed.data)),
    });
  }

  /* =========================================================
     상세 페이지 탭: 프로젝트 고르기
     ========================================================= */
  async function fillPicker() {
    const ed = editors.details;
    if (!ed) return;
    const ok = await ensureLoaded("projects");
    const projects = ok ? savedData("projects") : [];
    const picker = ed.ui.picker;
    picker.replaceChildren(...kids(
      h("option", { value: "", text: ok ? "(프로젝트를 고르세요)" : "(프로젝트 목록을 불러오지 못했어요)" }),
      projects.filter((p) => p && p.id).map((p) => h("option", {
        value: p.id,
        text: `${p.title || p.id} · ${p.id}${p.detail ? "" : " (상세 페이지 폴더 없음)"}`,
      }))));
    picker.value = ed.pid || "";
    if (!ed.pid) {
      ed.form.replaceChildren(h("p", { class: "muted", text: "위에서 프로젝트를 고르면 상세 페이지 내용을 불러와요. 프로젝트 탭의 \"상세 페이지 편집\" 버튼으로도 열 수 있어요." }));
      changed(ed);
    }
  }

  function openDetail(pid) {
    const ed = editors.details;
    if (!ed || (pid || "") === (ed.pid || "")) return true;
    if (isDirty(ed) && !window.confirm("지금 상세 페이지에 저장하지 않은 수정이 있어요. 다른 프로젝트를 열면 사라져요. 계속할까요?")) {
      ed.ui.picker.value = ed.pid || "";
      return false;
    }
    ed.pid = pid || null;
    ed.file = pid ? `details-${pid}` : null;
    ed.loaded = false;
    ed.data = null;
    ed.original = null;
    ed.etag = null;
    ed.ui.picker.value = ed.pid || "";
    const project = (savedData("projects") || []).find((p) => p && p.id === pid);
    ed.ui.pageLink.hidden = !(project && project.detail);
    if (project && project.detail) ed.ui.pageLink.href = `/${project.detail}`;
    ed.form.replaceChildren();
    setStatus(ed, "");
    changed(ed);
    if (pid) load(ed);
    else fillPicker();
    return true;
  }

  // 프로젝트 카드의 "상세 페이지 편집": 저장된 프로젝트만 (서버가 S3 projects.json의 id로 확인)
  function openDetailFromProject(p) {
    const saved = savedData("projects") || [];
    if (!p || !p.id || !saved.some((x) => x && x.id === p.id)) {
      window.alert("이 프로젝트를 먼저 저장해 주세요. (저장된 프로젝트 id로 상세 페이지를 찾아요)");
      return;
    }
    if (!App.selectTab("details")) return;
    openDetail(p.id);
  }

  const TAB_TITLE = { profile: "프로필", projects: "프로젝트", journey: "Journey", skills: "기술", posts: "Blog", books: "Books", details: "상세 페이지" };
  const save_ = (ed) => save(ed);

  ["profile", "projects", "journey", "skills", "posts", "books", "details"].forEach(build);
})();
