// ===== Books (독서 기록): content/books.json → 읽는 중 · 이번 달 기록한 날 · 읽은 책 + 책 팝업 =====
// books.json 형식: [{ id, title, author, status: "reading"|"done", cadence?: "daily"|"weekly", start, end?,
//                     cover?, color?, memo?, review?, lines: [{ date, text, page? }] }]
// - 하루에 여러 문장: 같은 date가 여러 개. 읽는 중 카드는 가장 최근 날짜의 문장들을 ‹ 1/3 › 로 넘겨 봄
//   (←/→ 키, 모바일 스와이프, 높이는 가장 긴 문장 기준으로 고정)
// - 매주 책(cadence "weekly"): "매주 읽는 중 · n주째"(월요일 시작) + 최근 8주 칸, 이번 주 기록이 없으면 "이번 주 기록 전"
// - 읽는 중: 1권이면 큰 카드, 2권 이상이면 2열(모바일 1열), 최근 문장을 남긴 책이 앞. 3권 이상은 앞 2권 + 펼치기
// - 순서: 한 줄 기록 띠(이번 달, 카드 테두리 없음) → 검색칸 + 필터(한 줄) → 읽는 중 → 읽은 책
// - 이번 달 칸: 하루에 한 권이라도 문장을 남기면 채운 칸, 아니면 빈 칸(테두리만)
// - 읽은 책: 2:3 표지 그리드(데스크톱 5열, 태블릿 4열, 모바일 2열)
// - 책을 누르면 팝업 #books/<id> (직접 들어와도 열리고, 뒤로 가기로 닫힘)
// - 검색(브라우저 안에서만, 주소에 남기지 않음): 기록 칸 아래, 책 6권 이상일 때만. 제목·저자·메모·문장을 대소문자·공백 무시,
//   입력 200ms 뒤 반영. 책이 맞으면 "읽은 책"을 그 책만, 문장이 맞으면 "문장 n개" 결과(찾은 부분 <mark>, 누르면 책 팝업)
// - 필터 전체 / 읽는 중 / 다 읽음 (aria-pressed, 검색과 함께 적용)
// - 그날 보기: 기록 띠의 날짜·카드 날짜·카드 기록 칸(매주 책 8주, 매일 책 7일)을 누르면 "읽는 중" 카드가 전부 그날로
//   (매일 책 = 그날 문장, 매주 책 = 그날이 속한 주, 기록 없는 책 = 흐리게 + "이 날은 기록 없음").
//   띠 아래 "12/13 보는 중 · 최신으로" + 다 읽은 책에 그날 기록이 있으면 "다 읽은 책에도 이 날 기록 n개"(→ 책 팝업).
//   같은 칸을 다시 누르거나 "최신으로"면 원래대로. 바뀔 때 aria-live로 "12월 13일 기록 보는 중"
// - "전체 보기" → 책 팝업(그날 보기 중이면 그 날짜 묶음으로 스크롤 + 잠깐 강조). 닫으면 처음 누른 버튼으로 포커스 복귀
// - 표지 사진이 없으면 글자 표지(color 배경 + 제목·저자). 값은 모두 textContent로만 넣음
(function () {
  const view = document.getElementById("books-view");
  const dlg = document.getElementById("book-popup");
  if (!view || typeof site === "undefined") return;

  const el = site.el;
  const EMPTY_TEXT = "아직 기록한 책이 없어요.";
  const FAIL_TEXT = "책 기록을 불러오지 못했어요. 잠시 후 다시 들러 주세요.";
  const COLORS = ["green", "navy", "burgundy", "mustard", "plum", "slate"];
  const COVER_RE = /^\/uploads\/books\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(jpg|jpeg|png|webp)$/;
  const DAY_MS = 24 * 60 * 60 * 1000;

  let books = [];

  // ----- 날짜 -----
  function toDate(value) {
    const p = site.parse(value);
    return p ? new Date(p.y, p.m - 1, p.d || 1) : null;
  }

  function today() {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), t.getDate());
  }

  // 시작한 날을 1일째로
  function readingDays(book) {
    const start = toDate(book.start);
    if (!start) return null;
    return Math.max(1, Math.round((today() - start) / DAY_MS) + 1);
  }

  const weekly = function (book) { return book.cadence === "weekly"; };

  // 그 주의 월요일
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  // 시작한 주를 1주째로 (주는 월요일 시작)
  function readingWeeks(book) {
    const start = toDate(book.start);
    if (!start) return null;
    return Math.max(1, Math.round((mondayOf(today()) - mondayOf(start)) / (7 * DAY_MS)) + 1);
  }

  // "읽는 중 · 12일째" / "매주 읽는 중 · 3주째"
  function stateText(book) {
    if (weekly(book)) {
      const w = readingWeeks(book);
      return "매주 읽는 중" + (w ? " · " + w + "주째" : "");
    }
    const d = readingDays(book);
    return "읽는 중" + (d ? " · " + d + "일째" : "");
  }

  const md = function (d) { return (d.getMonth() + 1) + "/" + d.getDate(); };
  const pad2 = function (n) { return String(n).padStart(2, "0"); };
  const ymd = function (d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); };

  // "2026-12-13" 또는 Date → "12월 13일"
  function korDate(value) {
    if (value instanceof Date) return (value.getMonth() + 1) + "월 " + value.getDate() + "일";
    const p = site.parse(value);
    return p && p.d ? p.m + "월 " + p.d + "일" : site.dot(value);
  }

  // "2026-12-13" → "12/13"
  function shortDate(value) {
    const p = site.parse(value);
    return p && p.d ? p.m + "/" + p.d : site.dot(value);
  }

  const fullDate = function (value) { const p = site.parse(value); return !!(p && p.d); };

  // 글이 있고 날짜가 하루 단위인 문장 (원래 순서 = 입력 순)
  function textLines(book) {
    return (Array.isArray(book.lines) ? book.lines : []).filter(function (line) {
      return line && typeof line.text === "string" && line.text && fullDate(line.date);
    });
  }

  // 날짜 버튼: 누르면 "읽는 중" 카드 전부 그날 보기 (하루 단위 날짜가 아니면 글자만)
  function dateButton(date, text) {
    if (!fullDate(date)) return document.createTextNode(text);
    const btn = el("button", "date-link", text);
    btn.type = "button";
    btn.setAttribute("aria-label", korDate(date) + " 문장 보기");
    btn.addEventListener("click", function () { setView(date, btn); });
    return btn;
  }

  // a~b 사이 문장: 날짜 최신순, 같은 날은 입력 순
  function linesBetween(book, a, b) {
    return textLines(book)
      .map(function (line, i) { return { line: line, i: i }; })
      .filter(function (x) { return x.line.date >= a && x.line.date <= b; })
      .sort(function (x, y) { return x.line.date === y.line.date ? x.i - y.i : (x.line.date < y.line.date ? 1 : -1); })
      .map(function (x) { return x.line; });
  }

  // 그 날짜가 속한 주(월~일)
  function weekRange(date) {
    const from = mondayOf(toDate(date));
    const to = new Date(from);
    to.setDate(to.getDate() + 6);
    return [ymd(from), ymd(to)];
  }

  // 카드 기록 칸 하나: 기록 있는 칸만 button(aria-pressed), 없는 칸은 누를 수 없음
  function stripCell(extra, title, sr, n, onPick, range, cells) {
    const li = el("li", "week-cell" + (n ? " is-on" : "") + extra);
    li.title = title;
    if (!n) {
      li.appendChild(el("span", "sr-only", sr));
      return li;
    }
    const btn = el("button", "cell-btn");
    btn.type = "button";
    btn.setAttribute("aria-pressed", "false");
    btn.setAttribute("aria-label", sr);
    btn.addEventListener("click", function () { onPick(btn); });
    li.appendChild(btn);
    cells.push({ btn: btn, from: range[0], to: range[1] });
    return li;
  }

  // 최근 8주 칸 (매주 책): 그 주에 한 번이라도 남기면 채움
  function weekStrip(book, cells) {
    const thisMonday = mondayOf(today());
    const wrap = el("div", "book-weeks");
    const ol = el("ol", "week-strip");
    ol.setAttribute("aria-label", "최근 8주 기록");
    let nowCount = 0;
    for (let i = 0; i < 8; i += 1) {
      const from = new Date(thisMonday);
      from.setDate(from.getDate() - (7 - i) * 7);
      const to = new Date(from);
      to.setDate(to.getDate() + 6);
      const a = ymd(from);
      const b = ymd(to);
      const inWeek = linesBetween(book, a, b);
      const n = inWeek.length;
      if (i === 7) nowCount = n;
      const range = korDate(from) + "~" + korDate(to);
      ol.appendChild(stripCell(i === 7 ? " is-now" : "", md(from) + "~" + md(to) + " · " + n + "문장",
        n ? range + " 문장 " + n + "개 보기" : range + " 기록 없음", n,
        function (btn) { setView(inWeek[0].date, btn); }, [a, b], cells));
    }
    wrap.appendChild(ol);
    if (!nowCount) wrap.appendChild(el("p", "week-pending muted", "이번 주 기록 전"));
    return wrap;
  }

  // 최근 7일 칸 (매일 책)
  function dayStrip(book, cells) {
    const lines = textLines(book);
    const wrap = el("div", "book-weeks");
    const ol = el("ol", "week-strip");
    ol.setAttribute("aria-label", "최근 7일 기록");
    const now = today();
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(now);
      d.setDate(d.getDate() - (6 - i));
      const key = ymd(d);
      const onDay = lines.filter(function (line) { return line.date === key; });
      const n = onDay.length;
      ol.appendChild(stripCell(i === 6 ? " is-now" : "", md(d) + " · " + n + "문장",
        n ? korDate(d) + " 문장 " + n + "개 보기" : korDate(d) + " 기록 없음", n,
        function (btn) { setView(key, btn); }, [key, key], cells));
    }
    wrap.appendChild(ol);
    return wrap;
  }

  // 가장 최근 날짜에 남긴 문장들 (입력 순)
  function latestDayLines(book) {
    const last = site.bookLastLine(book);
    if (!last) return [];
    return book.lines.filter(function (line) {
      return line && typeof line.text === "string" && line.text && line.date === last.date;
    });
  }

  function memoEl(book) {
    return typeof book.memo === "string" && book.memo.trim() ? el("p", "book-memo", book.memo) : null;
  }

  function period(book) {
    const start = site.dot(book.start);
    if (book.status === "reading") return start + " – 읽는 중";
    return book.end ? start + " – " + site.dot(book.end) : start;
  }

  // 문장 목록: 날짜 최신순 (같은 날이면 나중에 적은 것이 위)
  function sortedLines(book) {
    return (Array.isArray(book.lines) ? book.lines : [])
      .map(function (line, i) { return { line: line, i: i }; })
      .filter(function (x) { return x.line && typeof x.line.text === "string" && x.line.text; })
      .sort(function (a, b) {
        const ka = site.sortKey(a.line.date);
        const kb = site.sortKey(b.line.date);
        return ka === kb ? b.i - a.i : (ka < kb ? 1 : -1);
      })
      .map(function (x) { return x.line; });
  }

  // ----- 표지 (사진 또는 글자 표지) -----
  function coverEl(book, extra) {
    const box = el("div", "book-cover" + (extra ? " " + extra : ""));
    if (typeof book.cover === "string" && COVER_RE.test(book.cover)) {
      const img = document.createElement("img");
      img.src = book.cover;
      img.alt = "『" + book.title + "』 표지";
      img.loading = "lazy";
      img.decoding = "async";
      box.appendChild(img);
      return box;
    }
    box.classList.add("book-letter", "book-color-" + (COLORS.indexOf(book.color) !== -1 ? book.color : "green"));
    box.setAttribute("aria-hidden", "true");  // 제목·저자는 옆에 글자로 다시 나옴
    box.appendChild(el("span", "book-letter-title", book.title));
    if (book.author) box.appendChild(el("span", "book-letter-author", book.author));
    return box;
  }

  // 출처: 『제목』 · 저자
  function source(book) {
    return "『" + book.title + "』" + (book.author ? " · " + book.author : "");
  }

  function openButton(book, className, text) {
    const btn = el("button", className, text);
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.addEventListener("click", function () { openBook(book.id, btn); });
    return btn;
  }

  // ----- 읽는 중 카드 -----
  function readingCard(book) {
    const card = el("article", "card book-now");
    card.appendChild(coverEl(book, "book-now-cover"));
    const body = el("div", "book-now-body");
    // 상태 줄 + 오른쪽에 주간(매주 책)·최근 7일(매일 책) 칸
    const stateRow = el("div", "book-state-row");
    stateRow.appendChild(el("p", "book-state", stateText(book)));
    body.appendChild(stateRow);
    const h3 = el("h3", "book-title");
    h3.appendChild(openButton(book, "book-open", book.title));
    body.appendChild(h3);
    body.appendChild(el("p", "book-author muted", book.author || ""));
    const memo = memoEl(book);
    if (memo) {
      memo.prepend(el("span", "book-memo-label", "메모"), " ");
      body.appendChild(memo);
    }

    // 전체 보기: 그날 보기 중이면 팝업에서 그 날짜 묶음으로 (문장 아래 줄 오른쪽)
    let focus = null;
    const full = el("button", "date-link book-full", "전체 보기");
    full.type = "button";
    full.setAttribute("aria-haspopup", "dialog");
    full.setAttribute("aria-label", "『" + book.title + "』 전체 문장 보기");
    full.addEventListener("click", function () { openBook(book.id, full, focus); });

    const latest = latestDayLines(book);
    let slider = quoteSlider(book, latest, full);
    body.appendChild(slider);

    // 기록 칸 (고른 날짜가 들어 있는 칸 = aria-pressed)
    const cells = [];
    stateRow.appendChild(weekly(book) ? weekStrip(book, cells) : dayStrip(book, cells));
    card.appendChild(body);

    // 그날 보기 (date = null이면 최신)
    function update(date) {
      let lines = latest;
      if (date) lines = weekly(book) ? linesBetween(book, weekRange(date)[0], weekRange(date)[1]) : linesBetween(book, date, date);
      const off = !!date && !lines.length;
      card.classList.toggle("is-off", off);
      focus = date && lines.length ? lines[0].date : null;
      const next = quoteSlider(book, lines, full, off ? "이 날은 기록 없음" : null);
      slider.replaceWith(next);
      slider = next;
      cells.forEach(function (c) {
        const on = !!date && date >= c.from && date <= c.to;
        c.btn.setAttribute("aria-pressed", on ? "true" : "false");
        c.btn.parentNode.classList.toggle("is-picked", on);
      });
    }
    cards.push(update);
    return card;
  }

  // 같은 날 문장 넘겨 보기: 모든 문장을 같은 칸에 겹쳐 두고 하나만 보이게 → 높이는 가장 긴 문장 기준
  // 아래 한 줄: 왼쪽 "2026.12.13 · p.269"(날짜 버튼), 오른쪽 ‹ 1/3 › + 전체 보기
  function quoteSlider(book, lines, full, emptyText) {
    const box = el("div", "book-quotes");
    const foot = el("div", "quote-foot");
    const meta = el("p", "quote-meta muted");
    const right = el("div", "quote-right");
    if (!lines.length) {
      box.appendChild(el("p", "book-quote-empty muted", emptyText || "아직 남긴 문장이 없어요."));
      right.appendChild(full);
      foot.append(meta, right);
      box.appendChild(foot);
      return box;
    }
    const stack = el("div", "quote-stack");
    const slides = lines.map(function (line, i) {
      const fig = el("figure", "book-quote" + (i === 0 ? " is-active" : ""));
      const quote = document.createElement("blockquote");
      quote.appendChild(el("p", "", line.text));
      fig.appendChild(quote);
      if (i !== 0) fig.setAttribute("aria-hidden", "true");
      stack.appendChild(fig);
      return fig;
    });
    box.appendChild(stack);
    foot.append(meta, right);
    box.appendChild(foot);

    function showMeta(line) {
      meta.replaceChildren();
      if (line.date) meta.appendChild(dateButton(line.date, site.dot(line.date)));
      if (Number.isInteger(line.page)) meta.append((line.date ? " · " : "") + "p." + line.page);
    }
    showMeta(lines[0]);
    if (lines.length < 2) {
      right.appendChild(full);
      return box;
    }

    let index = 0;
    const nav = el("div", "quote-nav");
    const prev = el("button", "quote-btn", "‹");
    prev.type = "button";
    prev.setAttribute("aria-label", "이전 문장");
    const next = el("button", "quote-btn", "›");
    next.type = "button";
    next.setAttribute("aria-label", "다음 문장");
    const count = el("span", "quote-count");
    count.setAttribute("aria-live", "polite");
    nav.append(prev, count, next);
    right.append(nav, full);
    box.classList.add("has-nav");

    function go(to) {
      index = (to + lines.length) % lines.length;
      slides.forEach(function (fig, i) {
        fig.classList.toggle("is-active", i === index);
        if (i === index) fig.removeAttribute("aria-hidden");
        else fig.setAttribute("aria-hidden", "true");
      });
      count.textContent = (index + 1) + "/" + lines.length;
      showMeta(lines[index]);
    }
    go(0);
    prev.addEventListener("click", function () { go(index - 1); });
    next.addEventListener("click", function () { go(index + 1); });

    // 키보드 ←/→ (넘기기 버튼이나 문장 영역에 포커스가 있을 때)
    stack.tabIndex = 0;
    stack.setAttribute("role", "group");
    stack.setAttribute("aria-label", "같은 날 남긴 문장 " + lines.length + "개, 좌우 화살표로 넘기기");
    box.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { e.preventDefault(); go(index - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(index + 1); }
    });

    // 모바일 스와이프 (가로로 40px 넘게 밀면 넘김, 세로 스크롤은 그대로)
    let startX = null;
    let startY = 0;
    stack.addEventListener("touchstart", function (e) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }, { passive: true });
    stack.addEventListener("touchend", function (e) {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      startX = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(index + (dx < 0 ? 1 : -1));
    });
    return box;
  }

  function renderReading(list) {
    const wrap = el("section", "books-block books-reading");
    wrap.setAttribute("aria-labelledby", "books-reading-title");
    const head = el("h3", "books-block-title", "읽는 중");
    head.id = "books-reading-title";
    wrap.appendChild(head);

    const grid = el("div", "book-now-grid" + (list.length === 1 ? " is-single" : ""));
    list.slice(0, 2).forEach(function (b) { grid.appendChild(readingCard(b)); });
    wrap.appendChild(grid);

    if (list.length > 2) {
      const more = el("div", "book-now-grid book-now-more");
      more.id = "books-reading-more";
      more.hidden = true;
      list.slice(2).forEach(function (b) { more.appendChild(readingCard(b)); });
      const toggle = el("button", "btn book-more-toggle");
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", more.id);
      const label = "+" + (list.length - 2) + "권 더 읽는 중";
      toggle.textContent = label;
      toggle.addEventListener("click", function () {
        const open = more.hidden;
        more.hidden = !open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
        toggle.textContent = open ? "접기" : label;
      });
      wrap.appendChild(toggle);
      wrap.appendChild(more);
    }
    return wrap;
  }

  // ----- 이번 달 기록한 날 -----
  function renderMonth(list) {
    const now = today();
    const y = now.getFullYear();
    const m = now.getMonth();
    const prefix = y + "-" + String(m + 1).padStart(2, "0") + "-";
    const byDay = {};
    list.forEach(function (book) {
      (Array.isArray(book.lines) ? book.lines : []).forEach(function (line) {
        if (!line || typeof line.date !== "string" || line.date.indexOf(prefix) !== 0) return;
        const d = Number(line.date.slice(8, 10));
        if (!d) return;
        byDay[d] = byDay[d] || { titles: [], n: 0 };
        byDay[d].n += 1;
        if (byDay[d].titles.indexOf(book.title) === -1) byDay[d].titles.push(book.title);
      });
    });

    // 카드 테두리 없이 제목 바로 아래: "12월 · n일 기록" + 날짜 칸 한 줄(모바일 2줄) + 작은 범례
    const strip = el("section", "books-month");
    strip.setAttribute("aria-labelledby", "books-month-title");
    const head = el("div", "books-month-head");
    const h3 = el("h3", "books-month-title", (m + 1) + "월 · " + Object.keys(byDay).length + "일 기록");
    h3.id = "books-month-title";
    head.appendChild(h3);
    const legend = el("p", "month-legend muted");
    legend.setAttribute("aria-hidden", "true");
    legend.appendChild(el("span", "month-key is-on"));
    legend.append(" 문장 남긴 날 ");
    legend.appendChild(el("span", "month-key"));
    legend.append(" 기록 없음");
    head.appendChild(legend);
    strip.appendChild(head);

    const grid = el("ol", "month-grid");
    grid.setAttribute("aria-label", (m + 1) + "월 날짜별 기록");
    const days = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= days; d += 1) {
      const info = byDay[d];
      const cell = el("li", "month-day" + (info ? " is-on" : "") + (d === now.getDate() ? " is-today" : ""));
      cell.title = (m + 1) + "/" + d + (info ? " · " + info.titles.join(", ") : " · 기록 없음");
      if (info) {
        // 기록 있는 날만 버튼 → 읽는 중 카드 전부 그날 보기 (다시 누르면 최신으로)
        const key = prefix + pad2(d);
        const btn = el("button", "month-btn", String(d));
        btn.type = "button";
        btn.setAttribute("aria-pressed", "false");
        btn.setAttribute("aria-label", (m + 1) + "월 " + d + "일 문장 " + info.n + "개 보기");
        btn.addEventListener("click", function () { setView(key, btn); });
        monthBtns[key] = btn;
        cell.appendChild(btn);
      } else {
        cell.appendChild(el("span", "sr-only", (m + 1) + "월 " + d + "일 기록 없음"));
        cell.appendChild(el("span", "month-num", String(d))).setAttribute("aria-hidden", "true");
      }
      grid.appendChild(cell);
    }
    strip.appendChild(grid);

    // 그날 보기 줄: "12/13 보는 중 · 최신으로" + 다 읽은 책에 그날 기록이 있으면 링크
    viewBar = el("div", "books-viewing");
    viewBar.hidden = true;
    strip.appendChild(viewBar);
    live = el("p", "sr-only");
    live.setAttribute("aria-live", "polite");
    strip.appendChild(live);
    return strip;
  }

  // ----- 그날 보기 -----
  let viewDate = null;
  let viewFrom = null;     // 마지막으로 그날 보기를 고른 버튼 (최신으로 돌아갈 때 포커스)
  let cards = [];          // 읽는 중 카드마다 update(date)
  let monthBtns = {};      // "2026-12-13" → 기록 띠 버튼
  let viewBar = null;
  let live = null;

  function setView(date, from) {
    // 이미 눌린 칸을 다시 누르면 최신으로
    if (from && from.getAttribute("aria-pressed") === "true") date = null;
    if (date === viewDate && date) return;
    const card = from && from.closest ? from.closest(".book-now") : null;
    viewDate = date;
    if (date) viewFrom = from || null;
    cards.forEach(function (update) { update(date); });
    Object.keys(monthBtns).forEach(function (key) {
      const on = key === date;
      monthBtns[key].setAttribute("aria-pressed", on ? "true" : "false");
      monthBtns[key].parentNode.classList.toggle("is-picked", on);
    });
    drawViewBar();
    if (live) live.textContent = date ? korDate(date) + " 기록 보는 중" : "최신 기록 보는 중";
    // 누른 버튼이 다시 그려져 사라졌으면 같은 카드의 날짜 버튼 → 보기 줄 순으로 포커스
    if (from && !from.isConnected) {
      const next = (card && card.querySelector(".quote-meta .date-link")) || (viewBar && viewBar.querySelector("button"));
      if (next) next.focus();
    }
  }

  function drawViewBar() {
    if (!viewBar) return;
    viewBar.replaceChildren();
    viewBar.hidden = !viewDate;
    if (!viewDate) return;
    const date = viewDate;
    const now = el("p", "books-viewing-now");
    const reset = el("button", "date-link quote-reset", "최신으로");
    reset.type = "button";
    reset.addEventListener("click", function () {
      const back = viewFrom;
      viewFrom = null;
      setView(null);
      const target = back && back.isConnected ? back : document.getElementById("books-month-title");
      if (target) target.focus();
    });
    now.append(shortDate(date) + " 보는 중 · ", reset);
    viewBar.appendChild(now);

    // 다 읽은 책에 그날 기록
    const hits = books
      .filter(function (b) { return b.status === "done"; })
      .map(function (b) { return { book: b, n: linesBetween(b, date, date).length }; })
      .filter(function (x) { return x.n; });
    if (!hits.length) return;
    const total = hits.reduce(function (sum, x) { return sum + x.n; }, 0);
    const done = el("p", "books-viewing-done muted");
    const label = "다 읽은 책에도 이 날 기록 " + total + "개";
    function link(book, text) {
      const btn = el("button", "date-link", text);
      btn.type = "button";
      btn.setAttribute("aria-haspopup", "dialog");
      btn.setAttribute("aria-label", "『" + book.title + "』 " + korDate(date) + " 문장 보기");
      btn.addEventListener("click", function () { openBook(book.id, btn, date); });
      return btn;
    }
    if (hits.length === 1) {
      done.appendChild(link(hits[0].book, label));
    } else {
      done.append(label + ": ");
      hits.forEach(function (x, i) {
        if (i) done.append(", ");
        done.appendChild(link(x.book, "『" + x.book.title + "』"));
      });
    }
    viewBar.appendChild(done);
  }

  // ----- 읽은 책 -----
  function renderDone(list) {
    const wrap = el("section", "books-block books-done");
    wrap.setAttribute("aria-labelledby", "books-done-title");
    const head = el("h3", "books-block-title", "읽은 책");
    head.id = "books-done-title";
    wrap.appendChild(head);
    const ul = el("ul", "book-grid");
    list.forEach(function (book) {
      const li = el("li");
      li.dataset.book = book.id;
      const tile = openButton(book, "book-tile", null);
      tile.appendChild(coverEl(book));
      tile.appendChild(el("span", "book-tile-title", book.title));
      tile.appendChild(el("span", "book-tile-meta muted", "문장 " + sortedLines(book).length + "개"));
      li.appendChild(tile);
      ul.appendChild(li);
    });
    wrap.appendChild(ul);
    return wrap;
  }

  function render(list) {
    cards = [];
    monthBtns = {};
    viewDate = null;
    const reading = site.readingBooks(list);
    const done = list
      .filter(function (b) { return b.status === "done"; })
      .map(function (b, i) { return { b: b, k: site.sortKey(b.end || b.start), i: i }; })
      .sort(function (a, b) { return a.k === b.k ? a.i - b.i : (a.k < b.k ? 1 : -1); })
      .map(function (x) { return x.b; });
    // 위→아래: 한 줄 기록 띠 → 검색칸 + 필터(한 줄) → (검색 결과) → 읽는 중 → 읽은 책
    const readingEl = reading.length ? renderReading(reading) : null;
    const doneEl = done.length ? renderDone(done) : null;
    const tools = renderTools(list, readingEl, doneEl);
    const parts = [renderMonth(list), tools.bar, tools.results];
    if (readingEl) parts.push(readingEl);
    if (doneEl) parts.push(doneEl);
    view.replaceChildren.apply(view, parts);
  }

  // ----- 검색 + 필터 -----
  // 비교용: 소문자 + 공백 제거
  function norm(text) {
    return String(text || "").toLowerCase().replace(/\s+/g, "");
  }

  // 원문에서 찾은 부분을 <mark>로 (공백 무시 비교 → 원문 위치로 되돌림). textContent로만 만듦
  function highlight(target, text, q) {
    const chars = Array.from(String(text));
    const keep = [];     // 공백이 아닌 글자의 원문 위치
    let flat = "";
    chars.forEach(function (ch, i) {
      if (/\s/.test(ch)) return;
      keep.push(i);
      flat += ch.toLowerCase().charAt(0) || ch;
    });
    const qa = Array.from(q);
    const flatArr = Array.from(flat);
    const marks = [];    // [시작, 끝] 원문 위치
    for (let i = 0; i + qa.length <= flatArr.length; ) {
      if (flatArr.slice(i, i + qa.length).join("") === q) {
        marks.push([keep[i], keep[i + qa.length - 1] + 1]);
        i += qa.length;
      } else {
        i += 1;
      }
    }
    let pos = 0;
    marks.forEach(function (m) {
      if (m[0] > pos) target.append(chars.slice(pos, m[0]).join(""));
      target.appendChild(el("mark", "", chars.slice(m[0], m[1]).join("")));
      pos = m[1];
    });
    if (pos < chars.length) target.append(chars.slice(pos).join(""));
  }

  function renderTools(list, readingEl, doneEl) {
    const bar = el("div", "books-tools");
    const results = el("section", "books-results");
    results.setAttribute("aria-live", "polite");
    results.hidden = true;

    let filter = "all";
    let query = "";

    // 검색칸 (책 6권 이상일 때만)
    let input = null;
    if (list.length >= 6) {
      const field = el("div", "books-search");
      const label = el("label", "books-search-label", "책·문장 검색");
      label.htmlFor = "books-search-input";
      input = document.createElement("input");
      input.type = "search";
      input.id = "books-search-input";
      input.autocomplete = "off";
      input.placeholder = "제목, 저자, 메모, 문장";
      input.maxLength = 100;
      const clear = el("button", "books-search-clear", "✕");
      clear.type = "button";
      clear.setAttribute("aria-label", "검색어 지우기");
      clear.hidden = true;
      let timer = null;
      input.addEventListener("input", function () {
        clear.hidden = !input.value;
        clearTimeout(timer);
        timer = setTimeout(function () { query = norm(input.value); apply(); }, 200);
      });
      clear.addEventListener("click", function () {
        clearTimeout(timer);
        input.value = "";
        clear.hidden = true;
        query = "";
        apply();
        input.focus();
      });
      const row = el("div", "books-search-row");
      row.append(input, clear);
      field.append(label, row);
      bar.appendChild(field);
    }

    // 필터 (Journey 필터와 같은 모양)
    const group = el("div", "jr-filters books-filters");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "상태별로 보기");
    const buttons = [["all", "전체"], ["reading", "읽는 중"], ["done", "다 읽음"]].map(function (f) {
      const b = el("button", "jr-filter", f[1]);
      b.type = "button";
      b.dataset.filter = f[0];
      b.setAttribute("aria-pressed", f[0] === "all" ? "true" : "false");
      b.addEventListener("click", function () {
        filter = f[0];
        buttons.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        apply();
      });
      group.appendChild(b);
      return b;
    });
    bar.appendChild(group);

    function inFilter(book) {
      return filter === "all" || book.status === filter;
    }

    function apply() {
      if (readingEl) readingEl.hidden = filter === "done";
      if (doneEl) doneEl.hidden = filter === "reading";
      results.replaceChildren();
      results.hidden = !query;
      if (doneEl) doneEl.querySelectorAll("li[data-book]").forEach(function (li) { li.hidden = false; });
      if (!query) return;

      // 책: 제목·저자·메모
      const bookHits = list.filter(function (b) {
        return inFilter(b) && [b.title, b.author, b.memo].some(function (t) { return norm(t).indexOf(query) !== -1; });
      });
      const hitIds = bookHits.map(function (b) { return b.id; });
      let doneShown = 0;
      if (doneEl && !doneEl.hidden) {
        doneEl.querySelectorAll("li[data-book]").forEach(function (li) {
          li.hidden = hitIds.indexOf(li.dataset.book) === -1;
          if (!li.hidden) doneShown += 1;
        });
        doneEl.hidden = doneShown === 0;
      }

      // 문장
      const lineHits = [];
      list.forEach(function (b) {
        if (!inFilter(b)) return;
        sortedLines(b).forEach(function (line) {
          if (norm(line.text).indexOf(query) !== -1) lineHits.push({ book: b, line: line });
        });
      });
      lineHits.sort(function (a, b) {
        const ka = site.sortKey(a.line.date);
        const kb = site.sortKey(b.line.date);
        return ka === kb ? 0 : (ka < kb ? 1 : -1);
      });

      if (!bookHits.length && !lineHits.length) {
        results.appendChild(el("p", "muted books-noresult", "찾는 책이나 문장이 없어요."));
        return;
      }
      if (!lineHits.length) return;
      results.appendChild(el("h3", "books-block-title", "문장 " + lineHits.length + "개"));
      const ol = el("ol", "books-result-list");
      lineHits.forEach(function (hit) {
        const li = el("li", "books-result-item");
        const btn = el("button", "books-result");
        btn.type = "button";
        btn.setAttribute("aria-haspopup", "dialog");
        const text = el("span", "books-result-text");
        highlight(text, hit.line.text, query);
        btn.appendChild(text);
        btn.appendChild(el("span", "books-result-meta muted",
          source(hit.book) + (hit.line.date ? " · " + site.dot(hit.line.date) : "")));
        btn.addEventListener("click", function () { openBook(hit.book.id, btn, hit.line.date); });
        li.appendChild(btn);
        ol.appendChild(li);
      });
      results.appendChild(ol);
    }

    return { bar: bar, results: results };
  }

  // ----- 팝업 -----
  let opener = null;
  let pushed = false;

  function hashBookId() {
    let raw = "";
    try { raw = decodeURIComponent(location.hash.slice(1)); } catch (e) { raw = ""; }
    const m = /^books\/(.+)$/.exec(raw);
    return m ? m[1] : null;
  }

  function fill(book) {
    dlg.querySelector(".popup-title").textContent = book.title;
    const body = dlg.querySelector(".book-popup-body");
    const top = el("div", "book-detail");
    top.appendChild(coverEl(book, "book-detail-cover"));
    const info = el("div", "book-detail-info");
    info.appendChild(el("p", "book-detail-title", book.title));
    info.appendChild(el("p", "book-author", book.author || ""));
    const memo = memoEl(book);
    if (memo) info.appendChild(memo);
    let when = period(book);
    if (book.status === "reading") {
      const n = weekly(book) ? readingWeeks(book) : readingDays(book);
      if (n) when += " · " + (weekly(book) ? "매주 · " + n + "주째" : n + "일째");
    } else if (weekly(book)) {
      when += " · 매주";
    }
    info.appendChild(el("p", "muted", when));
    if (book.review) {
      const review = el("div", "book-review");
      review.appendChild(el("p", "book-review-label", "감상"));
      review.appendChild(el("p", "", book.review));
      info.appendChild(review);
    }
    top.appendChild(info);

    const lines = sortedLines(book);
    const section = el("section", "book-lines");
    const h3 = el("h3", "books-block-title", "남긴 문장 " + lines.length + "개");
    section.appendChild(h3);
    if (lines.length) {
      // 날짜별로 묶기: 날짜 최신순, 같은 날은 입력 순
      const groups = [];
      lines.forEach(function (line) {
        const last = groups[groups.length - 1];
        if (last && last.date === line.date) last.lines.unshift(line);  // sortedLines는 같은 날 나중 것이 앞 → 뒤집어 입력 순
        else groups.push({ date: line.date, lines: [line] });
      });
      const days = el("ol", "book-day-list");
      groups.forEach(function (g) {
        // 책 제목·저자는 위에 한 번만, 문장마다 "날짜 · p.쪽"
        const day = el("li", "book-day");
        day.dataset.date = g.date;
        const ol = el("ol", "book-line-list");
        g.lines.forEach(function (line) {
          const li = el("li");
          const quote = document.createElement("blockquote");
          quote.appendChild(el("p", "", line.text));
          li.appendChild(quote);
          li.appendChild(el("p", "book-line-meta muted",
            site.dot(line.date) + (Number.isInteger(line.page) ? " · p." + line.page : "")));
          ol.appendChild(li);
        });
        day.appendChild(ol);
        days.appendChild(day);
      });
      section.appendChild(days);
    } else {
      section.appendChild(el("p", "muted", "아직 남긴 문장이 없어요."));
    }
    body.replaceChildren(top, section);
    body.scrollTop = 0;
  }

  function present() {
    if (!dlg.open) {
      document.body.classList.add("popup-lock");
      dlg.showModal();
    }
    dlg.querySelector(".popup-close").focus();
  }

  function show(book) {
    fill(book);
    present();
  }

  // 책 팝업에서 그 날짜 묶음으로 스크롤 + 잠깐 강조 (reduced-motion이면 바로 이동, 강조만)
  function flashDay(date) {
    if (!date || !dlg.open) return;
    const target = Array.prototype.find.call(dlg.querySelectorAll(".book-day"), function (li) {
      return li.dataset.date === date;
    });
    if (!target) return;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    target.classList.remove("is-flash");
    void target.offsetWidth;  // 같은 칸을 다시 강조할 때도 처음부터
    target.classList.add("is-flash");
    setTimeout(function () { target.classList.remove("is-flash"); }, 2000);
  }

  // 주소 정리 + 포커스 복귀 (✕·Esc·바깥 클릭·뒤로 가기 모두 여기로)
  function finish() {
    document.body.classList.remove("popup-lock");
    if (hashBookId() !== null) {
      if (pushed && history.state && history.state.bookPopup) history.back();
      else history.replaceState(history.state, "", "#books");
    }
    pushed = false;
    const target = opener && opener.isConnected ? opener : null;
    opener = null;
    if (target) target.focus();
  }

  function sync() {
    const id = hashBookId();
    if (id === null) {
      if (dlg.open) dlg.close();
      return;
    }
    const book = books.find(function (b) { return b.id === id; });
    if (!book) {  // 없는 책 주소는 Books 화면으로
      history.replaceState(history.state, "", "#books");
      if (dlg.open) dlg.close();
      return;
    }
    show(book);
  }

  // focusDate: 그 날짜 묶음으로 스크롤 (그날 보기 중 전체 보기, 검색 결과, 다 읽은 책 링크에서 열 때)
  function openBook(id, from, focusDate) {
    if (!dlg || typeof dlg.showModal !== "function") return;
    if (!dlg.open) opener = from;  // 팝업 안에서 다른 내용으로 바꿀 때는 처음 누른 버튼을 그대로 기억
    const current = hashBookId();
    if (current !== id) {
      const url = "#books/" + encodeURIComponent(id);
      // 이미 책 팝업이 열린 채 다른 책으로 바꾸면 기록을 쌓지 않음 (닫을 때 뒤로 가기 한 번으로 끝나게)
      if (dlg.open && current !== null) history.replaceState(history.state, "", url);
      else {
        history.pushState({ bookPopup: true }, "", url);
        pushed = true;
      }
    }
    sync();
    flashDay(focusDate);
  }

  if (dlg && typeof dlg.showModal === "function") {
    dlg.querySelector(".popup-close").addEventListener("click", function () { dlg.close(); });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });  // 바깥 어두운 영역
    dlg.addEventListener("close", finish);
    window.addEventListener("hashchange", sync);
  }

  window.siteData.then(function (data) {
    if (!Array.isArray(data.books)) {
      site.message(view, FAIL_TEXT);
      return;
    }
    books = data.books.filter(function (b) { return b && b.id && b.title; });
    if (!books.length) {
      site.message(view, EMPTY_TEXT);
      return;
    }
    render(books);
    if (dlg && typeof dlg.showModal === "function") sync();  // 처음부터 #books/<id>로 들어온 경우
  }).catch(function (error) {
    console.error("책 기록을 그리지 못했습니다:", error);
    site.message(view, FAIL_TEXT);
  });
})();
