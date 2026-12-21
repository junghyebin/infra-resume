/*
 * 개발 기록(devlog) 페이지 — 보기 + 마크다운 렌더러
 * - 주소: /log/#<projectId> = 목록(갤러리), /log/#<projectId>/<postId> = 글 (뒤로/앞으로·직접 진입)
 * - 방문자: /content/logs/<projectId>.json (공개본: published 글만) 을 읽음. 방문자 수 API는 부르지 않음
 * - 관리자(log-admin.js가 window.Devlog.admin 등록): 로그인하면 원본(초안 포함)을 API로 받아 같은 화면에 표시
 * - 화면은 모두 createElement + textContent 로만 그림 (innerHTML 금지, 마크다운 변환 결과도 마찬가지)
 */
"use strict";

(() => {
  /* ---------- 작은 도우미 ---------- */
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "on") Object.entries(v).forEach(([type, fn]) => node.addEventListener(type, fn));
      else if (k in node && typeof v !== "string") node[k] = v;
      else node.setAttribute(k, v === true ? "" : v);
    });
    children.flat().forEach((c) => { if (c != null && c !== false) node.append(c); });
    return node;
  }

  function fmtDate(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    return m ? `${m[1]}.${m[2]}.${m[3]}` : (value || "");
  }

  /* =========================================================
     마크다운 → DOM (지원 범위만)
     # ## ###, 문단, **굵게**, `코드`, [링크](), - 목록, 1. 목록, - [ ] 체크, > 박스(callout),
     ```코드블록```, 표(| |), ![설명](경로), :::toggle 제목 … :::
     링크·이미지 주소 규칙은 서버(backend/logs_common.py)와 같음: 맞지 않으면 글자 그대로 보여 줌
     ========================================================= */
  const MD = (() => {
    const SITE_PATH = /^\/[A-Za-z0-9._~/%#?=&-]{0,300}$/;
    const LOG_IMAGE = /^\/uploads\/logs\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(jpg|jpeg|png|webp)$/;
    const SITE_IMAGE = /^\/[A-Za-z0-9._~/%-]{1,300}\.(jpg|jpeg|png|webp|gif|svg)$/;
    const INLINE = "`([^`\\n]+)`|\\*\\*(.+?)\\*\\*|(!?)\\[([^\\]\\n]*)\\]\\(([^)\\n]*)\\)";
    const ICON_RE = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\u200D(?:\p{Extended_Pictographic}))*\uFE0F?)\s+/u;

    function safeHref(raw) {
      const href = raw.trim();
      if (href.startsWith("/") && !href.startsWith("//")) return !href.includes("..") && SITE_PATH.test(href) ? href : null;
      if (!href.startsWith("https://") || href.length > 500 || /[\s"'<>\\]/.test(href)) return null;
      try {
        const u = new URL(href);
        return u.protocol === "https:" && u.hostname ? u.href : null;
      } catch { return null; }
    }

    function safeImage(raw) {
      const src = raw.trim();
      if (src.includes("..") || src.startsWith("//")) return null;
      return LOG_IMAGE.test(src) || SITE_IMAGE.test(src) ? src : null;
    }

    function addText(parent, text) {
      const parts = text.split("\n");
      parts.forEach((part, i) => {
        if (i) parent.append(el("br"));
        if (part) parent.append(part);
      });
    }

    function image(src, alt, opts) {
      const img = el("img", { alt: alt || "", loading: "lazy", decoding: "async" });
      img.src = opts && opts.resolveImage ? opts.resolveImage(src) : src;
      return img;
    }

    function inline(parent, text, opts) {
      let last = 0;
      for (const m of text.matchAll(new RegExp(INLINE, "g"))) {
        if (m.index > last) addText(parent, text.slice(last, m.index));
        last = m.index + m[0].length;
        if (m[1] !== undefined) {
          parent.append(el("code", { text: m[1] }));
        } else if (m[2] !== undefined) {
          const strong = el("strong");
          inline(strong, m[2], opts);
          parent.append(strong);
        } else if (m[3] === "!") {
          const src = safeImage(m[5]);
          if (src) parent.append(image(src, m[4], opts));
          else addText(parent, m[0]);
        } else {
          const href = safeHref(m[5]);
          if (!href) { addText(parent, m[0]); continue; }
          const a = el("a", { href, text: m[4] || href });
          if (!href.startsWith("/")) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
          parent.append(a);
        }
      }
      if (last < text.length) addText(parent, text.slice(last));
      return parent;
    }

    const RE = {
      fence: /^\s*```\s*([A-Za-z0-9+#._-]*)/,
      fenceEnd: /^\s*```\s*$/,
      toggle: /^\s*:::toggle(?:\s+(.*))?$/,
      toggleEnd: /^\s*:::\s*$/,
      heading: /^(#{1,3})\s+(.+)$/,
      table: /^\s*\|/,
      tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
      quote: /^\s*>/,
      ul: /^\s*[-*]\s+/,
      ol: /^\s*(\d+)[.)]\s+/,
      task: /^\[( |x|X)\]\s+/,
      imageOnly: /^\s*!\[([^\]\n]*)\]\(([^)\n]*)\)\s*$/,
    };

    function isStart(lines, i) {
      const line = lines[i];
      return RE.fence.test(line) || RE.toggle.test(line) || RE.heading.test(line) || RE.quote.test(line)
        || RE.ul.test(line) || RE.ol.test(line)
        || (RE.table.test(line) && i + 1 < lines.length && RE.tableSep.test(lines[i + 1]));
    }

    function cells(line) {
      let s = line.trim();
      if (s.startsWith("|")) s = s.slice(1);
      if (s.endsWith("|")) s = s.slice(0, -1);
      return s.split("|").map((c) => c.trim());
    }

    function blocks(lines, parent, opts, depth) {
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        let m;
        if (!line.trim()) { i += 1; continue; }

        // ```코드블록``` (닫는 ``` 가 없으면 끝까지 코드)
        if ((m = RE.fence.exec(line))) {
          const body = [];
          i += 1;
          while (i < lines.length && !RE.fenceEnd.test(lines[i])) { body.push(lines[i]); i += 1; }
          i += 1;
          const pre = el("pre", { class: "lg-code" });
          if (m[1]) pre.append(el("span", { class: "lg-code-lang", text: m[1], "aria-hidden": "true" }));
          pre.append(el("code", { text: body.join("\n") }));
          parent.append(pre);
          continue;
        }

        // :::toggle 제목 … ::: (안쪽도 마크다운, 접기 안 접기는 한 단계까지)
        if ((m = RE.toggle.exec(line))) {
          const inner = [];
          let open = 1;
          i += 1;
          while (i < lines.length) {
            if (RE.toggle.test(lines[i])) open += 1;
            else if (RE.toggleEnd.test(lines[i])) { open -= 1; if (!open) break; }
            inner.push(lines[i]);
            i += 1;
          }
          i += 1;
          const details = el("details", { class: "lg-toggle" });
          details.append(inline(el("summary"), (m[1] || "").trim() || "펼치기", opts));
          const body = el("div", { class: "lg-toggle-body" });
          if (depth < 2) blocks(inner, body, opts, depth + 1);
          else addText(body, inner.join("\n"));
          details.append(body);
          parent.append(details);
          continue;
        }

        // # ## ### (글 제목이 h1이라 한 단계씩 내려서 h2~h4)
        if ((m = RE.heading.exec(line))) {
          parent.append(inline(el(`h${m[1].length + 1}`, { class: "lg-h" }), m[2].trim(), opts));
          i += 1;
          continue;
        }

        // 표: | a | b | + |---|---|
        if (RE.table.test(line) && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
          const head = cells(line);
          i += 2;
          const table = el("table");
          const thead = el("thead", {}, el("tr", {}, head.map((c) => inline(el("th", { scope: "col" }), c, opts))));
          const tbody = el("tbody");
          while (i < lines.length && RE.table.test(lines[i])) {
            const row = cells(lines[i]);
            tbody.append(el("tr", {}, head.map((_, k) => inline(el("td"), row[k] || "", opts))));
            i += 1;
          }
          table.append(thead, tbody);
          parent.append(el("div", { class: "lg-table" }, table));
          continue;
        }

        // > 박스(callout): 첫 글자가 이모지면 아이콘으로
        if (RE.quote.test(line)) {
          const inner = [];
          while (i < lines.length && RE.quote.test(lines[i])) { inner.push(lines[i].replace(/^\s*>\s?/, "")); i += 1; }
          let icon = "";
          const first = ICON_RE.exec(inner[0] || "");
          if (first) { icon = first[1]; inner[0] = inner[0].slice(first[0].length); }
          const box = el("div", { class: "lg-callout" });
          if (icon) box.append(el("span", { class: "lg-callout-icon", text: icon, "aria-hidden": "true" }));
          const body = el("div", { class: "lg-callout-body" });
          if (depth < 2) blocks(inner, body, opts, depth + 1);
          else addText(body, inner.join("\n"));
          box.append(body);
          parent.append(box);
          continue;
        }

        // - 목록 / - [ ] 체크
        if (RE.ul.test(line)) {
          const ul = el("ul");
          let tasks = 0;
          let count = 0;
          while (i < lines.length && RE.ul.test(lines[i])) {
            const text = lines[i].replace(RE.ul, "");
            const t = RE.task.exec(text);
            const li = el("li");
            if (t) {
              tasks += 1;
              const done = t[1] !== " ";
              li.className = done ? "lg-task is-done" : "lg-task";
              li.append(el("input", { type: "checkbox", checked: done, disabled: true, "aria-label": done ? "완료" : "할 일" }));
              inline(li, text.slice(t[0].length), opts);
            } else {
              inline(li, text, opts);
            }
            ul.append(li);
            count += 1;
            i += 1;
          }
          if (tasks === count) ul.className = "lg-tasks";
          parent.append(ul);
          continue;
        }

        // 1. 목록
        if ((m = RE.ol.exec(line))) {
          const ol = el("ol");
          if (m[1] !== "1") ol.start = Number(m[1]);
          while (i < lines.length && RE.ol.test(lines[i])) {
            ol.append(inline(el("li"), lines[i].replace(RE.ol, ""), opts));
            i += 1;
          }
          parent.append(ol);
          continue;
        }

        // 그림 한 장만 있는 줄 → 큰 그림 + 설명
        if ((m = RE.imageOnly.exec(line)) && safeImage(m[2])) {
          const fig = el("figure", { class: "lg-figure" }, image(safeImage(m[2]), m[1], opts));
          if (m[1]) fig.append(el("figcaption", { text: m[1] }));
          parent.append(fig);
          i += 1;
          continue;
        }

        // 문단: 빈 줄이나 다른 블록이 나올 때까지 (줄바꿈은 그대로)
        const para = [line];
        i += 1;
        while (i < lines.length && lines[i].trim() && !isStart(lines, i)) { para.push(lines[i]); i += 1; }
        parent.append(inline(el("p"), para.join("\n"), opts));
      }
      return parent;
    }

    function render(src, opts) {
      const root = el("div", { class: "lg-md" });
      blocks(String(src || "").replace(/\r\n?/g, "\n").split("\n"), root, opts || {}, 0);
      return root;
    }

    return Object.freeze({ render, inline: (parent, text, opts) => inline(parent, text, opts || {}), safeHref, safeImage });
  })();

  /* =========================================================
     상태 + 데이터
     ========================================================= */
  const DEFAULT_TAGS = ["설계", "DB", "네트워크", "보안", "모니터링", "백업", "CI/CD", "K8s"];  // 서버가 tags를 안 주면 (오프라인 등)
  const ID_RE = /^[a-z0-9-]{1,40}$/;
  const main = document.getElementById("lg-main");
  const view = { group: "all", tag: null, sort: "new", query: "" };
  const state = {
    pid: null,          // 지금 보는 프로젝트
    doc: null,          // { title, intro, posts } — 방문자는 공개본, 관리자는 원본
    tags: DEFAULT_TAGS,
    source: "public",   // "public" | "edit"
    error: "",
    projects: null,     // [{id, title}] (projects.json)
    loading: null,
    loadedPid: null,
  };

  let projectsPromise = null;
  function loadProjects() {
    if (!projectsPromise) {
      projectsPromise = (async () => {
        for (const url of ["/content/projects.json", "/data/projects.json"]) {
          try {
            const res = await fetch(url, { cache: "no-cache" });
            if (!res.ok) continue;
            const data = await res.json();
            if (Array.isArray(data)) return data.filter((p) => p && typeof p.id === "string").map((p) => ({ id: p.id, title: typeof p.title === "string" ? p.title : p.id }));
          } catch { /* 다음 주소 */ }
        }
        return null;
      })();
    }
    return projectsPromise;
  }

  async function loadPublic(pid) {
    try {
      const res = await fetch(`/content/logs/${encodeURIComponent(pid)}.json`, { cache: "no-cache" });
      if (!res.ok) return { doc: null };
      const doc = await res.json();
      return { doc: doc && typeof doc === "object" ? doc : null };
    } catch {
      return { doc: null, error: "기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." };
    }
  }

  function projectTitle(pid) {
    const p = (state.projects || []).find((x) => x.id === pid);
    return p ? p.title : pid;
  }

  function posts() {
    return (state.doc && Array.isArray(state.doc.posts) ? state.doc.posts : []).filter((p) => p && p.id && p.title !== undefined);
  }

  function sorted(list, order) {
    const indexed = list.map((p, i) => ({ p, i }));
    indexed.sort((a, b) => {
      const d = String(a.p.date || "").localeCompare(String(b.p.date || ""));
      return (order === "old" ? 1 : -1) * (d || a.i - b.i);
    });
    return indexed.map((x) => x.p);
  }

  function tagIndex(tag) {
    const i = state.tags.indexOf(tag);
    return i < 0 ? 0 : i % 8;
  }

  /* =========================================================
     라우팅: #<projectId>[/<postId>[/edit]] , #<projectId>/_intro (소개 편집)
     ========================================================= */
  function parseHash() {
    let raw = "";
    try { raw = decodeURIComponent(location.hash.slice(1)); } catch { raw = ""; }
    const [pid = "", post = "", mode = ""] = raw.split("/");
    return { pid: ID_RE.test(pid) ? pid : (pid ? "!" : ""), post, mode };
  }

  function admin() {
    const a = window.Devlog && window.Devlog.admin;
    return a && a.active() ? a : null;
  }

  let lastHash = location.hash;
  let token = 0;

  async function route() {
    const r = parseHash();
    const my = ++token;

    // 저장 안 한 수정이 있는데 다른 프로젝트로 가려 하면 확인 (취소하면 주소를 되돌림)
    const a = admin();
    if (a && state.pid && r.pid !== state.pid && a.isDirty()
      && !window.confirm("저장하지 않은 수정이 있어요. 다른 프로젝트로 이동할까요?\n(이동하면 수정 내용이 사라져요)")) {
      history.replaceState(null, "", lastHash || location.pathname);
      return;
    }
    lastHash = location.hash;

    if (!state.projects) state.projects = await loadProjects();
    if (my !== token) return;

    if (!r.pid) { renderIndex(); return; }
    if (r.pid === "!" || (state.projects && !state.projects.some((p) => p.id === r.pid))) { renderMissing(); return; }

    if (state.pid !== r.pid || state.loadedPid !== r.pid) {
      // 같은 프로젝트를 이미 불러오는 중이면 그 결과를 같이 기다림
      if (!(state.loading && state.pid === r.pid)) {
        const pid = r.pid;
        const editing = Boolean(admin());
        state.pid = pid;
        state.doc = null;
        state.error = "";
        renderLoading();
        state.loading = (editing ? admin().loadDoc(pid) : loadPublic(pid)).then((result) => {
          if (state.pid !== pid) return;
          state.loading = null;
          state.loadedPid = pid;
          state.doc = result.doc;
          state.error = result.error || "";
          state.source = editing ? "edit" : "public";
          if (Array.isArray(result.tags) && result.tags.length) state.tags = result.tags;
          else if (result.doc && Array.isArray(result.doc.tags) && result.doc.tags.length) state.tags = result.doc.tags;
        });
      }
      await state.loading;
      if (my !== token || state.pid !== r.pid) return;
    }
    render(true);
  }

  // 지금 주소 그대로 다시 그림 (focus: 제목으로 포커스 + 맨 위로)
  function render(focus) {
    const r = parseHash();
    if (!r.pid || r.pid !== state.pid) { route(); return; }
    const a = admin();
    if (r.mode === "edit" || r.post === "_intro") {
      if (a) { a.renderEditor(main, r.pid, r.post === "_intro" ? null : r.post); after(focus); return; }
      // 로그인 안 했으면 편집 주소는 보기 주소로
      history.replaceState(null, "", r.post === "_intro" ? `#${r.pid}` : `#${r.pid}/${r.post}`);
      lastHash = location.hash;
    }
    if (r.post && r.post !== "_intro") renderPost(r.post);
    else renderList();
    after(focus);
  }

  function after(focus) {
    if (!focus) return;
    window.scrollTo(0, 0);
    const h = main.querySelector("h1");
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    document.title = `${(h && h.textContent) || "개발 기록"} · 개발 기록 · 정혜빈`;
  }

  /* =========================================================
     화면
     ========================================================= */
  function backToProject(pid) {
    return el("a", { class: "lg-crumb-link", href: `/#projects/${encodeURIComponent(pid)}`, text: "← 프로젝트로" });
  }

  function renderLoading() {
    main.replaceChildren(el("p", { class: "lg-status", role: "status", text: "불러오는 중…" }));
  }

  function renderIndex() {
    state.pid = null;
    state.doc = null;
    const list = el("ul", { class: "lg-index" });
    (state.projects || []).forEach((p) => {
      list.append(el("li", {}, el("a", { href: `#${p.id}`, text: p.title })));
    });
    main.replaceChildren(
      el("nav", { class: "lg-crumb", "aria-label": "위치" }, el("a", { class: "lg-crumb-link", href: "/#projects", text: "← 프로젝트로" })),
      el("h1", { class: "lg-title", text: "개발 기록" }),
      el("p", { class: "lg-muted", text: state.projects ? "프로젝트를 골라 주세요." : "프로젝트 목록을 불러오지 못했어요." }),
      list,
    );
    after(true);
  }

  function renderMissing() {
    state.pid = null;
    state.doc = null;
    main.replaceChildren(
      el("nav", { class: "lg-crumb", "aria-label": "위치" }, el("a", { class: "lg-crumb-link", href: "/#projects", text: "← 프로젝트로" })),
      el("h1", { class: "lg-title", text: "찾는 프로젝트가 없어요" }),
      el("p", { class: "lg-muted" }, el("a", { href: "#", text: "개발 기록 전체 보기" })),
    );
    after(true);
  }

  function introBlocks(intro) {
    const box = el("div", { class: "lg-intro" });
    (Array.isArray(intro) ? intro : []).forEach((b) => {
      if (!b || typeof b !== "object") return;
      if (b.type === "heading") box.append(el("h2", { class: "lg-intro-h", text: b.text || "" }));
      else if (b.type === "paragraph") box.append(MD.render(b.text || ""));
      else if (b.type === "callout") {
        const c = el("div", { class: "lg-callout" });
        if (b.icon) c.append(el("span", { class: "lg-callout-icon", text: b.icon, "aria-hidden": "true" }));
        c.append(el("div", { class: "lg-callout-body" }, MD.render(b.text || "")));
        box.append(c);
      } else if (b.type === "toggle") {
        box.append(el("details", { class: "lg-toggle" },
          el("summary", { text: b.summary || "펼치기" }),
          el("div", { class: "lg-toggle-body" }, MD.render(b.text || ""))));
      } else if (b.type === "list" && Array.isArray(b.items)) {
        box.append(el("ul", { class: "lg-md" }, b.items.map((item) => MD.inline(el("li"), String(item)))));
      }
    });
    return box;
  }

  function tagChips(tags, cls) {
    const list = el("ul", { class: cls ? `lg-tags ${cls}` : "lg-tags", "aria-label": "태그" });
    (tags || []).forEach((t) => list.append(el("li", { class: `lg-tag lg-t${tagIndex(t)}`, text: t })));
    return list;
  }

  function norm(s) {
    return String(s || "").toLowerCase().replace(/\s+/g, "");
  }

  function matches(p, q) {
    if (!q) return true;
    return [p.title, p.summary, p.body].some((field) => norm(field).includes(q));
  }

  function card(p) {
    const pid = state.pid;
    const href = `#${pid}/${p.id}`;
    const first = (p.tags || [])[0];
    const cover = el("div", { class: `lg-cover ${p.cover ? "has-img" : `${first ? `lg-t${tagIndex(first)} ` : ""}is-solid`}`, "aria-hidden": "true" });
    if (p.cover && MD.safeImage(p.cover)) {
      const a = admin();
      const img = el("img", { alt: "", loading: "lazy", decoding: "async" });
      img.src = a ? a.resolveImage(p.cover) : p.cover;
      cover.append(img);
    } else if (p.icon) {
      cover.append(el("span", { class: "lg-cover-icon", text: p.icon }));
    }
    const titleLink = el("a", { class: "lg-card-link", href },
      p.icon ? el("span", { class: "lg-card-icon", text: p.icon, "aria-hidden": "true" }) : null,
      el("span", { text: p.title || "(제목 없음)" }));
    const body = el("div", { class: "lg-card-body" },
      el("h3", { class: "lg-card-title" }, titleLink),
      p.tags && p.tags.length ? tagChips(p.tags) : null,
      el("p", { class: "lg-card-meta" },
        el("time", { datetime: p.date || "", text: fmtDate(p.date) }),
        p.status === "draft" ? el("span", { class: "lg-badge-draft", text: "초안" }) : null));
    const art = el("article", { class: "lg-card" }, cover, body);
    const a = admin();
    const extra = a && a.cardExtra(p);
    if (extra) art.append(extra);
    return art;
  }

  function grid(list) {
    return el("div", { class: "lg-gallery" }, list.map(card));
  }

  let searchTimer = 0;

  function renderList() {
    const pid = state.pid;
    const doc = state.doc || {};
    const a = admin();
    const all = posts();
    const q = norm(view.query);
    const tagged = view.tag ? all.filter((p) => (p.tags || []).includes(view.tag)) : all;
    const shown = sorted(tagged.filter((p) => matches(p, q)), view.sort);

    const head = el("header", { class: "lg-head" },
      el("nav", { class: "lg-crumb", "aria-label": "위치" }, backToProject(pid)),
      el("p", { class: "lg-eyebrow", text: "개발 기록" }),
      el("h1", { class: "lg-title", text: doc.title || projectTitle(pid) }));
    const parts = [head];

    if (a) parts.push(a.adminNotice());
    if (doc.intro && doc.intro.length) parts.push(introBlocks(doc.intro));
    if (a) parts.push(el("p", { class: "lg-intro-edit" }, el("a", { class: "lg-btn lg-btn-ghost lg-btn-sm", href: `#${pid}/_intro`, text: "제목·소개 편집" })));

    if (state.error) parts.push(el("p", { class: "lg-status is-error", role: "alert", text: state.error }));

    if (!all.length) {
      parts.push(el("div", { class: "lg-empty" },
        el("p", { text: a ? "아직 글이 없어요. 첫 기록을 남겨 보세요." : "아직 공개된 기록이 없어요." }),
        a ? a.newButton() : null));
      main.replaceChildren(...parts);
      return;
    }

    // ----- 상단 도구: 전체/태그별 묶기, 태그 필터, 날짜 정렬, 검색 -----
    const groupBtns = el("div", { class: "lg-seg", role: "group", "aria-label": "보기 방식" },
      [["all", "전체"], ["tag", "태그별"]].map(([k, label]) => el("button", {
        type: "button", class: "lg-seg-btn", "aria-pressed": String(view.group === k), text: label,
        on: { click: () => { view.group = k; render(false); focusTool(`[data-tool=group-${k}]`); } },
        "data-tool": `group-${k}`,
      })));

    const sortSel = el("select", {
      class: "lg-select", id: "lg-sort", "aria-label": "날짜 정렬",
      on: { change: (e) => { view.sort = e.target.value; render(false); focusTool("#lg-sort"); } },
    }, el("option", { value: "new", text: "최신순" }), el("option", { value: "old", text: "오래된순" }));
    sortSel.value = view.sort;

    const search = el("input", {
      type: "search", id: "lg-search", class: "lg-search-input", value: view.query, placeholder: "제목·요약·본문 검색", autocomplete: "off",
      on: {
        input: (e) => {
          clearTimeout(searchTimer);
          const value = e.target.value;
          searchTimer = setTimeout(() => {
            view.query = value;
            const pos = e.target.selectionStart;
            render(false);
            const s = document.getElementById("lg-search");
            if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch { /* 무시 */ } }
          }, 200);
        },
      },
    });
    const searchBox = el("div", { class: "lg-search" },
      el("label", { class: "sr-only", for: "lg-search", text: "글 검색" }),
      search,
      view.query ? el("button", {
        type: "button", class: "lg-search-clear", "aria-label": "검색어 지우기", text: "✕",
        on: { click: () => { view.query = ""; render(false); focusTool("#lg-search"); } },
      }) : null);

    const counts = new Map();
    all.forEach((p) => (p.tags || []).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1)));
    const tagBar = el("div", { class: "lg-tagbar", role: "group", "aria-label": "태그 필터" },
      el("button", {
        type: "button", class: "lg-filter", "aria-pressed": String(!view.tag), "data-tool": "tag-all",
        on: { click: () => { view.tag = null; render(false); focusTool("[data-tool=tag-all]"); } },
      }, "전체 ", el("span", { class: "lg-filter-n", text: String(all.length) })),
      state.tags.filter((t) => counts.has(t)).map((t, i) => el("button", {
        type: "button", class: `lg-filter lg-t${tagIndex(t)}`, "aria-pressed": String(view.tag === t), "data-tool": `tag-${i}`,
        on: { click: () => { view.tag = view.tag === t ? null : t; render(false); focusTool(`[data-tool=tag-${i}]`); } },
      }, `${t} `, el("span", { class: "lg-filter-n", text: String(counts.get(t)) }))));

    parts.push(el("div", { class: "lg-tools" },
      el("div", { class: "lg-tools-row" }, groupBtns, sortSel, searchBox, a ? a.newButton() : null),
      tagBar));

    const summary = q || view.tag
      ? `${view.tag ? `「${view.tag}」 ` : ""}${q ? `"${view.query.trim()}" ` : ""}글 ${shown.length}개`
      : `글 ${shown.length}개`;
    parts.push(el("p", { class: "lg-count", role: "status", "aria-live": "polite", text: summary }));

    if (!shown.length) {
      parts.push(el("p", { class: "lg-empty", text: "찾는 글이 없어요." }));
    } else if (view.group === "tag") {
      const groups = state.tags.map((t) => [t, shown.filter((p) => (p.tags || []).includes(t))]).filter(([, l]) => l.length);
      const none = shown.filter((p) => !(p.tags || []).length);
      if (none.length) groups.push(["태그 없음", none]);
      groups.forEach(([t, l]) => {
        parts.push(el("section", { class: "lg-group", "aria-label": t },
          el("h2", { class: "lg-group-title" },
            el("span", { class: `lg-dot lg-t${tagIndex(t)}`, "aria-hidden": "true" }), t,
            el("span", { class: "lg-group-n", text: ` ${l.length}` })),
          grid(l)));
      });
    } else {
      parts.push(grid(shown));
    }
    main.replaceChildren(...parts);
  }

  function focusTool(selector) {
    const node = main.querySelector(selector);
    if (node) node.focus();
  }

  function renderPost(postId) {
    const pid = state.pid;
    const a = admin();
    const list = sorted(posts(), "new");
    const index = list.findIndex((p) => p.id === postId);
    const crumb = el("nav", { class: "lg-crumb", "aria-label": "위치" },
      el("a", { class: "lg-crumb-link", href: `#${pid}`, text: "← 목록으로" }),
      backToProject(pid));
    if (index < 0) {
      main.replaceChildren(crumb,
        el("h1", { class: "lg-title", text: "글을 찾을 수 없어요" }),
        el("p", { class: "lg-muted", text: state.error || "공개가 취소됐거나 주소가 바뀌었을 수 있어요." }));
      return;
    }
    const p = list[index];
    const opts = a ? { resolveImage: a.resolveImage } : {};
    const header = el("header", { class: "lg-post-head" },
      p.icon ? el("p", { class: "lg-post-icon", text: p.icon, "aria-hidden": "true" }) : null,
      el("h1", { class: "lg-title", text: p.title || "(제목 없음)" }),
      el("p", { class: "lg-post-meta" },
        el("time", { datetime: p.date || "", text: fmtDate(p.date) }),
        p.status === "draft" ? el("span", { class: "lg-badge-draft", text: "초안" }) : null,
        p.status === "published" && a ? el("span", { class: "lg-badge-pub", text: "공개됨" }) : null),
      p.tags && p.tags.length ? tagChips(p.tags, "lg-tags-post") : null,
      a ? a.postActions(p) : null);
    const parts = [crumb];
    if (a) parts.push(a.adminNotice());
    parts.push(el("article", { class: "lg-post" },
      header,
      p.cover && MD.safeImage(p.cover) ? el("figure", { class: "lg-post-cover" }, (() => { const img = el("img", { alt: "" }); img.src = a ? a.resolveImage(p.cover) : p.cover; return img; })()) : null,
      p.summary ? el("p", { class: "lg-post-summary", text: p.summary }) : null,
      MD.render(p.body || "", opts)));

    // 이전 글(더 오래된) / 다음 글(더 최근)
    const older = list[index + 1];
    const newer = list[index - 1];
    const pager = el("nav", { class: "lg-pager", "aria-label": "이전 글, 다음 글" },
      older ? el("a", { class: "lg-pager-link is-prev", href: `#${pid}/${older.id}` },
        el("span", { class: "lg-pager-label", text: "← 이전 글" }), el("span", { class: "lg-pager-title", text: older.title || "(제목 없음)" })) : el("span"),
      newer ? el("a", { class: "lg-pager-link is-next", href: `#${pid}/${newer.id}` },
        el("span", { class: "lg-pager-label", text: "다음 글 →" }), el("span", { class: "lg-pager-title", text: newer.title || "(제목 없음)" })) : el("span"));
    parts.push(pager, el("p", { class: "lg-backlist" }, el("a", { class: "lg-btn lg-btn-ghost", href: `#${pid}`, text: "목록으로" })));
    main.replaceChildren(...parts);
  }

  /* ---------- log-admin.js 와 연결 ---------- */
  window.Devlog = {
    admin: null,     // log-admin.js가 등록
    el,
    md: MD,
    fmtDate,
    state,
    view,
    tagIndex,
    projectTitle,
    introBlocks,
    // 관리자 로그인·로그아웃 뒤: 지금 프로젝트를 새로 불러와 다시 그림
    reload() { state.doc = null; state.pid = null; state.loadedPid = null; state.loading = null; route(); },
    render: (focus) => render(Boolean(focus)),
    go(hash) { if (location.hash === hash) render(true); else location.hash = hash; },
    replace(hash) { history.replaceState(null, "", hash); lastHash = location.hash; render(true); },
  };

  window.addEventListener("hashchange", route);
  document.addEventListener("DOMContentLoaded", () => {
    // 관리자 스크립트가 로그인 처리(?code=…)를 먼저 끝내도록 기다림
    const ready = window.Devlog.admin && window.Devlog.admin.ready ? window.Devlog.admin.ready : Promise.resolve();
    ready.then(route, route);
  });
})();
