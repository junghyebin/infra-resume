/* 프로젝트 상세 페이지 블록 렌더러 (단독 페이지·본 사이트 팝업 공용)
 *
 * 내용: content/details/<id>.json → 없으면 data/details/<id>.json → 둘 다 없으면 페이지에 적힌 원래 <main> 그대로
 * 형식: {title, subtitle?, meta?[{label,value}], blocks[]}
 *   heading{level 2|3,text,id?} paragraph{text} list{ordered?,items} table{header,rows} code{lang?,text}
 *   image{src,alt,caption?} details{summary,blocks} diagram{name → 페이지의 <template id="diagram-<name>">}
 * 글 안 꾸밈은 **굵게**, `코드`, [글](https://… 또는 /경로), 줄바꿈만. 모든 글은 textContent로만 넣음 (innerHTML 금지)
 *
 * 단독 페이지: <script src="/detail-render.js?v=…" data-detail="<프로젝트 id>" defer></script>
 * 팝업(script.js): window.DetailRender.load(id) → render(json, {templates: 상세 페이지 문서}) + DetailRender.CSS
 */
(function () {
  "use strict";

  var CSS = [
    ".dr .hero{padding-bottom:4px}",
    ".dr .hero>p:not(.eyebrow){font-size:clamp(16px,2vw,18px);max-width:760px;margin:0 0 14px}",
    ".dr-meta{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(230px,100%),1fr));gap:12px;margin:22px 0 10px;padding:0}",
    ".dr-meta>div{background:var(--panel,#fff);border:1px solid var(--line,#e6e8eb);border-radius:16px;padding:14px 16px;box-shadow:var(--shadow,none)}",
    ".dr-meta dt{font:700 11.5px var(--font,sans-serif);letter-spacing:.08em;color:var(--mute,#616a76)}",
    ".dr-meta dd{margin:4px 0 0;color:var(--heading,#15181d);font-weight:500;font-size:15px;line-height:1.55}",
    ".dr .case>h2:first-child{margin-top:0}",
    ".dr h3{font:700 17px/1.45 var(--display,sans-serif);color:var(--heading,#15181d);margin:24px 0 8px}",
    ".dr p{margin:10px 0}",
    ".dr ul,.dr ol{margin:10px 0;padding-left:22px}",
    ".dr li{margin:5px 0}",
    ".dr-table{overflow-x:auto;margin:12px 0;-webkit-overflow-scrolling:touch}",
    ".dr-table table{margin:0;min-width:420px}",
    ".dr-table td{white-space:pre-line;vertical-align:top}",
    ".dr-code{margin:12px 0;background:var(--term,#15181d);color:var(--term-text,#dde3ee);border:1px solid var(--term-line,#2a303a);border-radius:12px;padding:16px 18px;font:13px/1.6 var(--mono,monospace);overflow-x:auto;white-space:pre}",
    ".dr-figure{margin:14px 0;background:var(--panel,#fff);border:1px solid var(--line,#e6e8eb);border-radius:12px;overflow:hidden;box-shadow:var(--shadow,none)}",
    ".dr-figure a{display:block;cursor:zoom-in}",
    ".dr-figure img{display:block;width:auto;max-width:100%;height:auto;margin:0 auto;background:#fff}",  // 원본보다 크게 늘리지 않음
    ".dr-figure figcaption{background:var(--panel,#fff);color:var(--mute,#616a76);font-size:13.5px;padding:9px 14px;border-top:1px solid var(--line,#e6e8eb)}",
    ".dr details{margin:14px 0 4px}",
    ".dr details>:not(summary){color:var(--mute,#616a76);font-size:14px}",
    ".dr-diagram{overflow-x:auto}",
    ".dr .tabgroup{margin:16px 0 8px}",
    ".dr div.panel>:first-child{margin-top:0}.dr div.panel>:last-child{margin-bottom:0}",
    ".dr div.panel .pair .dr-figure{margin:0}",
    ".dr-diagram svg{display:block;width:100%;height:auto;min-width:560px}",
    "@media (max-width:640px){.dr-meta{grid-template-columns:1fr}}"
  ].join("\n");

  // ----- 불러오기 -----
  var cache = {};
  function getJson(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + " " + r.status);
      return r.json();
    }).then(function (doc) {
      if (!doc || typeof doc !== "object" || typeof doc.title !== "string" || !Array.isArray(doc.blocks)) throw new Error(url + " 형식 오류");
      return doc;
    });
  }
  function load(id) {
    if (!/^[a-z0-9-]{1,40}$/.test(id || "")) return Promise.resolve(null);
    if (cache[id]) return cache[id];
    var p = getJson("/content/details/" + id + ".json").catch(function () {
      return getJson("/data/details/" + id + ".json");
    }).catch(function (error) {
      console.warn("상세 내용 JSON을 불러오지 못해 원래 페이지 내용을 보여줍니다:", error);
      delete cache[id];
      return null;
    });
    cache[id] = p;
    return p;
  }

  // ----- 그리기 -----
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function safeHref(href) {
    if (/^https:\/\/[^\s"'<>\\]+$/.test(href)) return href;
    if (/^\/(?!\/)[A-Za-z0-9._~\/%-]*$/.test(href) && href.indexOf("..") === -1) return href;
    return null;
  }

  function addText(parent, text) {
    String(text).split("\n").forEach(function (line, i) {
      if (i) parent.appendChild(document.createElement("br"));
      if (line) parent.appendChild(document.createTextNode(line));
    });
  }

  // **굵게**, `코드`, [글](주소) → 요소 (그 외는 글자 그대로)
  var TOKEN = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  function inline(parent, text, depth) {
    text = String(text == null ? "" : text);
    var last = 0, m;
    TOKEN.lastIndex = 0;
    var matches = [];
    while ((m = TOKEN.exec(text))) matches.push({ m: m, index: m.index, end: TOKEN.lastIndex });
    matches.forEach(function (x) {
      var m = x.m;
      if (x.index > last) addText(parent, text.slice(last, x.index));
      if (m[1] != null) {
        var b = el("strong");
        if ((depth || 0) < 2) inline(b, m[1], (depth || 0) + 1); else addText(b, m[1]);
        parent.appendChild(b);
      } else if (m[2] != null) {
        parent.appendChild(el("code", "", m[2]));
      } else {
        var href = safeHref(m[4]);
        if (href) {
          var a = el("a");
          a.href = href;
          if (/^https:/.test(href)) { a.target = "_blank"; a.rel = "noopener"; }
          addText(a, m[3]);
          parent.appendChild(a);
        } else {
          addText(parent, m[3]);
        }
      }
      last = x.end;
    });
    if (last < text.length) addText(parent, text.slice(last));
    return parent;
  }

  function block(b, templates) {
    if (!b || typeof b !== "object") return null;
    switch (b.type) {
      case "heading": {
        var h = el(b.level === 2 ? "h2" : "h3", "", b.text);
        if (b.id && /^[a-z0-9-]{1,40}$/.test(b.id)) h.id = b.id;
        return h;
      }
      case "paragraph":
        return inline(el("p"), b.text);
      case "list": {
        var list = el(b.ordered ? "ol" : "ul");
        (b.items || []).forEach(function (item) { list.appendChild(inline(el("li"), item)); });
        return list;
      }
      case "table": {
        var wrap = el("div", "dr-table");
        var table = el("table");
        if (b.header && b.header.length) {
          var thead = el("thead"), tr = el("tr");
          b.header.forEach(function (c) { var th = inline(el("th"), c); th.scope = "col"; tr.appendChild(th); });
          thead.appendChild(tr);
          table.appendChild(thead);
        }
        var tbody = el("tbody");
        (b.rows || []).forEach(function (row) {
          var tr = el("tr");
          (row || []).forEach(function (c) { tr.appendChild(inline(el("td"), c)); });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        wrap.appendChild(table);
        return wrap;
      }
      case "code": {
        var pre = el("pre", "dr-code", b.text);
        if (b.lang) pre.setAttribute("data-lang", b.lang);
        pre.tabIndex = 0;  // 가로 스크롤을 키보드로도
        return pre;
      }
      case "image": {
        var src = safeHref(b.src || "");
        if (!src) return null;
        var fig = el("figure", "dr-figure");
        var link = el("a", "dr-zoom");
        link.href = src;
        var img = el("img");
        img.src = src;
        img.alt = b.alt || "";
        img.loading = "lazy";
        img.decoding = "async";
        link.appendChild(img);
        fig.appendChild(link);
        if (b.caption) fig.appendChild(inline(el("figcaption"), b.caption));
        return fig;
      }
      case "details": {
        var d = el("details");
        d.appendChild(el("summary", "", b.summary));
        (b.blocks || []).forEach(function (inner) {
          if (inner && inner.type === "details") return;  // 접기 안 접기는 그리지 않음
          var node = block(inner, templates);
          if (node) d.appendChild(node);
        });
        return d;
      }
      case "diagram": {
        var tpl = templates && /^[a-z0-9-]{1,40}$/.test(b.name || "") ? templates.getElementById("diagram-" + b.name) : null;
        if (!tpl || !tpl.content) return null;
        var box = el("div", "dr-diagram");
        box.appendChild(document.importNode(tpl.content, true));
        if (!box.querySelector(":scope > .card")) box.classList.add("card");  // 템플릿에 카드 틀이 없을 때만
        return box;
      }
      default:
        return null;
    }
  }

  // json → <main class="dr"> (h2마다 섹션 카드로 묶음, h2 id는 섹션 id로 → 페이지 위 목차 링크가 그대로 동작)
  function render(doc, opts) {
    var templates = (opts && opts.templates) || document;
    var main = el("main", "dr");
    var hero = el("section", "hero");
    if (doc.subtitle) hero.appendChild(el("p", "eyebrow", doc.subtitle));
    hero.appendChild(el("h1", "", doc.title));
    if (Array.isArray(doc.meta) && doc.meta.length) {
      var dl = el("dl", "dr-meta");
      doc.meta.forEach(function (m) {
        if (!m) return;
        var row = el("div");
        row.appendChild(el("dt", "", m.label));
        row.appendChild(inline(el("dd"), m.value));
        dl.appendChild(row);
      });
      hero.appendChild(dl);
    }
    main.appendChild(hero);

    var section = hero;
    var blocks = doc.blocks;
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b && b.type === "heading" && b.level === 2) {
        section = el("section", "case");
        if (b.id && /^[a-z0-9-]{1,40}$/.test(b.id)) section.id = b.id;
        section.appendChild(el("h2", "", b.text));
        main.appendChild(section);
        continue;
      }
      var run = tabRun(blocks, i);
      if (run) {
        section.appendChild(tabGroup(run.groups, templates));
        i = run.end - 1;
        continue;
      }
      var node = block(b, templates);
      if (node) section.appendChild(node);
    }
    return main;
  }

  // ----- 탭 (적용 전/후 터미널, 화면 캡처 묶음) -----
  // "작은 제목(3단계) + 코드·사진"이 2개 이상 이어지면 원래 페이지처럼 탭으로 묶어 보여 줌 (데이터 형식은 그대로)
  // 문단은 다음 탭 제목이나 코드·사진으로 이어질 때만 탭 안에 넣음 (탭 뒤의 결과 문단은 탭 밖에 그대로)
  var isH3 = function (b) { return b && b.type === "heading" && b.level === 3; };
  var isMedia = function (b) { return b && (b.type === "code" || b.type === "image"); };

  function tabRun(blocks, start) {
    var groups = [];
    var j = start;
    while (j < blocks.length && isH3(blocks[j])) {
      var k = j + 1;
      var body = [];
      while (k < blocks.length) {
        if (isMedia(blocks[k])) { body.push(blocks[k]); k++; continue; }
        if (blocks[k] && blocks[k].type === "paragraph") {
          var m = k;
          while (m < blocks.length && blocks[m] && blocks[m].type === "paragraph") m++;
          if (isH3(blocks[m]) || isMedia(blocks[m])) { body = body.concat(blocks.slice(k, m)); k = m; continue; }
        }
        break;
      }
      if (!body.length) break;
      groups.push({ label: blocks[j].text, body: body });
      j = k;
    }
    var media = groups.some(function (g) { return g.body.some(isMedia); });
    return groups.length >= 2 && media ? { groups: groups, end: j } : null;
  }

  var tabSeq = 0;
  function tabGroup(groups, templates) {
    var hasCode = groups.some(function (g) { return g.body.some(function (b) { return b.type === "code"; }); });
    var wrap = el("div", "tabgroup");
    var tabs = el("div", "tabs");
    tabs.setAttribute("role", "tablist");
    wrap.appendChild(tabs);
    groups.forEach(function (g, n) {
      var pid = "dr-tab-" + (++tabSeq);
      var btn = el("button", "tab" + (hasCode ? (n === 0 ? " b" : " a") : ""), g.label);
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", n === 0 ? "true" : "false");
      btn.setAttribute("aria-controls", pid);
      btn.setAttribute("data-t", pid);
      tabs.appendChild(btn);

      var panel;
      if (g.body.length === 1 && g.body[0].type === "code") {
        panel = el("pre", "panel", g.body[0].text);  // 터미널 탭: 원래처럼 탭에 붙은 어두운 상자
        panel.tabIndex = 0;
      } else {
        panel = el("div", "panel");
        var pair = null;
        g.body.forEach(function (b, idx) {
          var node = block(b, templates);
          if (!node) return;
          var nextImg = g.body[idx + 1] && g.body[idx + 1].type === "image";
          if (b.type === "image" && (pair || nextImg)) {  // 사진 여러 장은 나란히
            if (!pair) { pair = el("div", "pair"); panel.appendChild(pair); }
            pair.appendChild(node);
            if (!nextImg) pair = null;
            return;
          }
          panel.appendChild(node);
        });
      }
      panel.id = pid;
      panel.setAttribute("role", "tabpanel");
      if (n > 0) panel.hidden = true;
      wrap.appendChild(panel);
    });
    return wrap;
  }

  function bindTabs(root) {
    root.addEventListener("click", function (e) {
      var tab = e.target.closest && e.target.closest(".tabgroup .tab");
      if (!tab) return;
      var group = tab.closest(".tabgroup");
      group.querySelectorAll(".tab").forEach(function (t) { t.setAttribute("aria-selected", t === tab ? "true" : "false"); });
      group.querySelectorAll(".panel").forEach(function (p) { p.hidden = p.id !== tab.getAttribute("data-t"); });
    });
  }

  window.DetailRender = { load: load, render: render, CSS: CSS };

  // ----- 단독 페이지 -----
  var me = document.currentScript;
  var id = me && me.getAttribute("data-detail");
  if (!id) return;

  load(id).then(function (doc) {
    var old = document.querySelector("main");
    if (!doc || !old) return;  // JSON이 없으면 원래 내용 그대로
    var main;
    try {
      main = render(doc, { templates: document });
    } catch (error) {
      console.error("상세 내용을 그리지 못해 원래 내용을 보여줍니다:", error);
      return;
    }
    var style = el("style", "", CSS);
    document.head.appendChild(style);
    old.replaceWith(main);  // 원본 <main>은 파일에 남아 있고(JSON 없을 때 대체용), 화면에서만 바꿈
    bindTabs(main);  // 팝업에서는 script.js의 bindDetail이 같은 방식으로 탭을 연결

    // 주소에 #섹션이 있으면 그 위치로
    if (location.hash.length > 1) {
      var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) target.scrollIntoView();
    }

    // 사진 크게 보기: 페이지의 라이트박스(#lb) 재사용
    var lb = document.getElementById("lb");
    var lbImg = lb && lb.querySelector("img");
    if (lb && lbImg) {
      document.addEventListener("click", function (e) {
        var a = e.target.closest && e.target.closest("a.dr-zoom");
        if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        lbImg.src = a.getAttribute("href");
        lbImg.alt = (a.querySelector("img") || {}).alt || "";
        lb.classList.add("open");
        document.body.style.overflow = "hidden";
      });
    }

    // 위쪽 목차(#nav)에 지금 읽는 섹션 표시
    var links = {};
    document.querySelectorAll("#nav a[href^='#']").forEach(function (a) { links[a.getAttribute("href").slice(1)] = a; });
    if (Object.keys(links).length && "IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting || !links[en.target.id]) return;
          Object.keys(links).forEach(function (k) { links[k].classList.remove("on"); });
          links[en.target.id].classList.add("on");
        });
      }, { rootMargin: "-35% 0px -55% 0px" });
      main.querySelectorAll("section[id]").forEach(function (s) { io.observe(s); });
    }
  });
})();
