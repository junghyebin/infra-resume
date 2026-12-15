// ===== Books (독서 기록): content/books.json → 기록 잔디 · 읽는 중 · 읽은 책 + 책 팝업 =====
// books.json 형식: [{ id, title, author, status: "reading"|"done", cadence?: "daily"|"weekly", start, end?,
//                     cover?, color?, memo?, review?, lines: [{ date, text, page? }] }]
// - 순서: 기록 잔디 → 검색칸 → 읽는 중(제목 줄 오른쪽에 필터) → 읽은 책
// - 기록 잔디(연도별, 칸은 보기 전용): 고른 연도의 1월 1일 주 ~ 12월 31일 주, 세로 7칸(월~일), 위에 1월~12월,
//   왼쪽 월·수·금. 오른쪽 연도 버튼(기록 있는 연도 + 올해, 최신순, 기본 올해, aria-pressed, 모바일은 위 가로 줄).
//   칸 크기는 폭에 맞춰 10~16px, 모자라면 잔디 상자 안에서만 가로 스크롤(처음엔 이번 주가 보이게).
//   진하기 = 그날 문장 수(모든 책) 0 / 1 / 2~3 / 4~5 / 6+. 칸 title "2026년 12월 13일 · 문장 3개 · 책 이름",
//   스크린리더는 요약 한 줄만("2026년 · n일 기록 · 문장 n개")
// - 읽는 중: 1권이면 큰 카드, 2권 이상이면 2열(모바일 1열), 최근 문장을 남긴 책이 앞. 3권 이상은 앞 2권 + 펼치기
//   카드 어디를 눌러도 책 팝업(‹ ›·전체 보기는 각자 동작). 가장 최근 날짜의 문장들을 ‹ 1/3 › 로 넘겨 봄
//   (←/→ 키, 모바일 스와이프, 높이는 가장 긴 문장 기준). 상태 줄 오른쪽에 작은 잔디(보기 전용, 그 책 기준):
//   매주 책 = 최근 8주("매주 읽는 중 · n주째", 월요일 시작, 이번 주 기록이 없으면 "이번 주 기록 전"), 매일 책 = 최근 7일
// - 읽은 책: 2:3 표지 그리드(데스크톱 5열, 태블릿 4열, 모바일 2열)
// - 책 팝업 #books/<id> (직접 들어와도 열리고, 뒤로 가기로 닫힘): 이 책 달력(월 이동, 처음엔 가장 최근 기록 달)에서
//   기록 있는 날만 button → 그날(매주 책은 그 주) 문장만, "전체"로 날짜별 전체 목록. 문장마다 "날짜 · p.쪽". aria-live 알림
// - 검색(브라우저 안에서만, 주소에 남기지 않음): 책 6권 이상일 때만. 제목·저자·메모·문장을 대소문자·공백 무시,
//   입력 200ms 뒤 반영. 책이 맞으면 "읽은 책"을 그 책만, 문장이 맞으면 "문장 n개" 결과(찾은 부분 <mark>, 누르면 책 팝업의 그날)
// - 필터 전체 / 읽는 중 / 다 읽음 (aria-pressed, 검색과 함께 적용). "읽는 중" 제목 줄 오른쪽(없으면 "읽은 책" 줄)
// - 팝업을 닫으면 처음 누른 버튼으로 포커스 복귀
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

  // 잔디 진하기: 0 / 1 / 2~3 / 4~5 / 6+
  function level(n) {
    return n <= 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4;
  }

  // 카드 안 작은 잔디(보기 전용): 칸마다 title, 스크린리더는 요약 한 줄만
  function miniStrip(cells, summary) {
    const wrap = el("div", "book-weeks");
    const ol = el("ol", "week-strip");
    ol.setAttribute("aria-hidden", "true");
    cells.forEach(function (c) {
      const li = el("li", "week-cell lv-" + level(c.n) + (c.now ? " is-now" : ""));
      li.title = c.title;
      ol.appendChild(li);
    });
    wrap.appendChild(ol);
    wrap.appendChild(el("span", "sr-only", summary));
    return wrap;
  }

  // 최근 8주 (매주 책)
  function weekStrip(book) {
    const thisMonday = mondayOf(today());
    const cells = [];
    for (let i = 0; i < 8; i += 1) {
      const from = new Date(thisMonday);
      from.setDate(from.getDate() - (7 - i) * 7);
      const to = new Date(from);
      to.setDate(to.getDate() + 6);
      const n = linesBetween(book, ymd(from), ymd(to)).length;
      cells.push({ n: n, now: i === 7, title: md(from) + "~" + md(to) + " · " + n + "문장" });
    }
    const on = cells.filter(function (c) { return c.n; }).length;
    const wrap = miniStrip(cells, "최근 8주 중 " + on + "주 기록");
    if (!cells[7].n) wrap.appendChild(el("p", "week-pending muted", "이번 주 기록 전"));
    return wrap;
  }

  // 최근 7일 (매일 책)
  function dayStrip(book) {
    const now = today();
    const cells = [];
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(now);
      d.setDate(d.getDate() - (6 - i));
      const n = linesBetween(book, ymd(d), ymd(d)).length;
      cells.push({ n: n, now: i === 6, title: md(d) + " · " + n + "문장" });
    }
    const on = cells.filter(function (c) { return c.n; }).length;
    return miniStrip(cells, "최근 7일 중 " + on + "일 기록");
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
  // 카드 어디를 눌러도 책 팝업. 카드 안 버튼(‹ ›·전체 보기)은 각자 동작하고 카드로 전파하지 않음
  let swipedAt = 0;   // 스와이프 직후의 click은 무시
  function readingCard(book) {
    const card = el("article", "card book-now");
    card.appendChild(coverEl(book, "book-now-cover"));
    const body = el("div", "book-now-body");
    // 상태 줄 + 오른쪽에 주간(매주 책)·최근 7일(매일 책) 작은 잔디
    const stateRow = el("div", "book-state-row");
    stateRow.appendChild(el("p", "book-state", stateText(book)));
    stateRow.appendChild(weekly(book) ? weekStrip(book) : dayStrip(book));
    body.appendChild(stateRow);
    const h3 = el("h3", "book-title");
    const open = openButton(book, "book-open", book.title);
    h3.appendChild(open);
    body.appendChild(h3);
    body.appendChild(el("p", "book-author muted", book.author || ""));
    const memo = memoEl(book);
    if (memo) {
      memo.prepend(el("span", "book-memo-label", "메모"), " ");
      body.appendChild(memo);
    }

    const full = el("button", "date-link book-full", "전체 보기");
    full.type = "button";
    full.setAttribute("aria-haspopup", "dialog");
    full.setAttribute("aria-label", "『" + book.title + "』 전체 문장 보기");
    full.addEventListener("click", function (e) {
      e.stopPropagation();
      openBook(book.id, full);
    });
    body.appendChild(quoteSlider(book, latestDayLines(book), full));
    card.appendChild(body);

    card.addEventListener("click", function (e) {
      if (e.target.closest("button, a")) return;              // 버튼은 각자 동작
      if (Date.now() - swipedAt < 500) return;                 // 스와이프로 넘긴 직후
      const sel = window.getSelection && window.getSelection();
      if (sel && String(sel).trim() && card.contains(sel.anchorNode)) return;  // 문장을 드래그로 고르는 중
      openBook(book.id, open);
    });
    return card;
  }

  // 같은 날 문장 넘겨 보기: 모든 문장을 같은 칸에 겹쳐 두고 하나만 보이게 → 높이는 가장 긴 문장 기준
  // 아래 한 줄: 왼쪽 "2026.12.13 · p.269"(글자), 오른쪽 ‹ 1/3 › + 전체 보기
  function quoteSlider(book, lines, full) {
    const box = el("div", "book-quotes");
    const foot = el("div", "quote-foot");
    const meta = el("p", "quote-meta muted");
    const right = el("div", "quote-right");
    if (!lines.length) {
      box.appendChild(el("p", "book-quote-empty muted", "아직 남긴 문장이 없어요."));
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
      if (line.date) meta.append(site.dot(line.date));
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
    prev.addEventListener("click", function (e) { e.stopPropagation(); go(index - 1); });
    next.addEventListener("click", function (e) { e.stopPropagation(); go(index + 1); });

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
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        swipedAt = Date.now();
        go(index + (dx < 0 ? 1 : -1));
      }
    });
    return box;
  }

  function renderReading(list) {
    const wrap = el("section", "books-block books-reading");
    wrap.setAttribute("aria-labelledby", "books-reading-title");
    const head = el("h3", "books-block-title", "읽는 중");
    head.id = "books-reading-title";
    const headRow = el("div", "books-block-head");
    headRow.appendChild(head);
    wrap.appendChild(headRow);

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

  // ----- 기록 잔디 (연도별, 칸은 보기 전용) -----
  const WEEK_MS = 7 * DAY_MS;
  const DAY_LABELS = ["월", "", "수", "", "금", "", ""];

  function renderHeat(list) {
    const counts = {};
    const titles = {};
    list.forEach(function (book) {
      textLines(book).forEach(function (line) {
        counts[line.date] = (counts[line.date] || 0) + 1;
        titles[line.date] = titles[line.date] || [];
        if (titles[line.date].indexOf(book.title) === -1) titles[line.date].push(book.title);
      });
    });
    const now = today();
    const thisYear = now.getFullYear();
    // 연도 목록 = 기록 있는 연도 + 올해, 최신순
    const years = [thisYear];
    Object.keys(counts).forEach(function (d) {
      const y = Number(d.slice(0, 4));
      if (years.indexOf(y) === -1) years.push(y);
    });
    years.sort(function (a, b) { return b - a; });
    let year = thisYear;

    const wrap = el("section", "books-heat");
    wrap.setAttribute("aria-labelledby", "books-heat-title");
    const head = el("div", "books-heat-head");
    const h3 = el("h3", "books-heat-title");
    h3.id = "books-heat-title";
    head.appendChild(h3);
    const legend = el("p", "heat-legend muted");
    legend.setAttribute("aria-hidden", "true");
    legend.append("적음");
    [0, 1, 2, 3, 4].forEach(function (lv) { legend.appendChild(el("span", "heat-key lv-" + lv)); });
    legend.append("많음");
    head.appendChild(legend);
    wrap.appendChild(head);

    const body = el("div", "heat-body");
    const scroller = el("div", "heat-wrap");
    scroller.tabIndex = 0;   // 좁은 화면에서 키보드로도 가로로 넘겨 볼 수 있게
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", "연도별 기록 잔디");
    body.appendChild(scroller);

    const group = el("div", "heat-years");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "연도 고르기");
    const yearButtons = years.map(function (y) {
      const b = el("button", "heat-year", String(y));
      b.type = "button";
      b.addEventListener("click", function () {
        if (y === year) return;
        year = y;
        draw();
        live.textContent = h3.textContent;
      });
      group.appendChild(b);
      return b;
    });
    body.appendChild(group);
    wrap.appendChild(body);
    const live = el("p", "sr-only");
    live.setAttribute("aria-live", "polite");
    wrap.appendChild(live);

    let nowCell = null;

    // 처음(또는 연도를 바꾸면): 올해는 이번 주가 오른쪽 끝에 보이게, 다른 해는 맨 오른쪽
    function scrollStart() {
      if (!scroller.clientWidth || scroller.scrollWidth <= scroller.clientWidth) return;
      scroller.scrollLeft = nowCell
        ? nowCell.offsetLeft + nowCell.offsetWidth + 12 - scroller.clientWidth
        : scroller.scrollWidth;
    }

    function draw() {
      const prefix = year + "-";
      let dayCount = 0;
      let lineCount = 0;
      Object.keys(counts).forEach(function (d) {
        if (d.indexOf(prefix) !== 0) return;
        dayCount += 1;
        lineCount += counts[d];
      });
      h3.textContent = year + "년 · " + dayCount + "일 기록 · 문장 " + lineCount + "개";
      yearButtons.forEach(function (b) {
        b.setAttribute("aria-pressed", Number(b.textContent) === year ? "true" : "false");
      });

      const first = mondayOf(new Date(year, 0, 1));
      const weeks = Math.round((mondayOf(new Date(year, 11, 31)) - first) / WEEK_MS) + 1;
      // 한 개의 grid: 열 = [요일 이름] + 주, 행 = [월 이름] + 월~일 (column 방향으로 채움)
      const grid = el("div", "heat");
      grid.setAttribute("aria-hidden", "true");   // 칸마다 읽히지 않게 (요약은 위 제목)
      grid.style.setProperty("--weeks", weeks);
      grid.appendChild(el("span", "heat-label"));
      DAY_LABELS.forEach(function (t) { grid.appendChild(el("span", "heat-label heat-day", t)); });
      nowCell = null;
      const todayKey = ymd(now);
      for (let w = 0; w < weeks; w += 1) {
        const monday = new Date(first);
        monday.setDate(monday.getDate() + w * 7);
        const days = [];
        let month = "";
        for (let i = 0; i < 7; i += 1) {
          const d = new Date(monday);
          d.setDate(d.getDate() + i);
          days.push(d);
          // 그 달 1일이 들어 있는 주에 월 이름
          if (d.getDate() === 1 && d.getFullYear() === year) month = (d.getMonth() + 1) + "월";
        }
        grid.appendChild(el("span", "heat-month", month));
        days.forEach(function (d) {
          const key = ymd(d);
          if (d.getFullYear() !== year) {
            grid.appendChild(el("span", "heat-cell is-out"));
            return;
          }
          if (d > now) {
            grid.appendChild(el("span", "heat-cell lv-0 is-future"));
            return;
          }
          const n = counts[key] || 0;
          const cell = el("span", "heat-cell lv-" + level(n));
          cell.title = year + "년 " + korDate(d) +
            (n ? " · 문장 " + n + "개 · " + titles[key].join(", ") : " · 기록 없음");
          if (key === todayKey) nowCell = cell;
          grid.appendChild(cell);
        });
      }
      scroller.replaceChildren(grid);
      scrollStart();
    }

    draw();
    // Books 화면이 숨겨진 채 그려졌다면, 보이게 될 때 시작 위치로
    if (typeof ResizeObserver === "function") {
      let lastWidth = 0;
      new ResizeObserver(function () {
        const w = scroller.clientWidth;
        if (w && !lastWidth) scrollStart();
        lastWidth = w;
      }).observe(scroller);
    }
    return wrap;
  }

  // ----- 읽은 책 -----
  function renderDone(list) {
    const wrap = el("section", "books-block books-done");
    wrap.setAttribute("aria-labelledby", "books-done-title");
    const head = el("h3", "books-block-title", "읽은 책");
    head.id = "books-done-title";
    const headRow = el("div", "books-block-head");
    headRow.appendChild(head);
    wrap.appendChild(headRow);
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
    const reading = site.readingBooks(list);
    const done = list
      .filter(function (b) { return b.status === "done"; })
      .map(function (b, i) { return { b: b, k: site.sortKey(b.end || b.start), i: i }; })
      .sort(function (a, b) { return a.k === b.k ? a.i - b.i : (a.k < b.k ? 1 : -1); })
      .map(function (x) { return x.b; });
    // 위→아래: 기록 잔디 → 검색칸 → (검색 결과) → 읽는 중(제목 줄에 필터) → 읽은 책
    const readingEl = reading.length ? renderReading(reading) : null;
    const doneEl = done.length ? renderDone(done) : null;
    const tools = renderTools(list, readingEl, doneEl);
    const parts = [renderHeat(list)];
    if (tools.bar.childNodes.length) parts.push(tools.bar);
    parts.push(tools.results);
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
    // 필터 자리: "읽는 중" 제목 줄 오른쪽 (없으면 "읽은 책" 줄). 그 칸은 필터 줄을 남기고 내용만 숨김
    const home = readingEl || doneEl;
    if (home) home.querySelector(".books-block-head").appendChild(group);
    else bar.appendChild(group);

    function setBlock(block, on) {
      if (!block) return;
      if (block === home) block.classList.toggle("is-filtered", !on);
      else block.hidden = !on;
    }

    function blockOn(block) {
      return !!block && (block === home ? !block.classList.contains("is-filtered") : !block.hidden);
    }

    function inFilter(book) {
      return filter === "all" || book.status === filter;
    }

    function apply() {
      setBlock(readingEl, filter !== "done");
      setBlock(doneEl, filter !== "reading");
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
      if (blockOn(doneEl)) {
        doneEl.querySelectorAll("li[data-book]").forEach(function (li) {
          li.hidden = hitIds.indexOf(li.dataset.book) === -1;
          if (!li.hidden) doneShown += 1;
        });
        setBlock(doneEl, doneShown > 0);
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

  // 날짜별로 묶기 (lines는 날짜 최신순·같은 날 나중 것이 앞 → 묶으면서 입력 순으로)
  function dayGroups(lines) {
    const groups = [];
    lines.forEach(function (line) {
      const last = groups[groups.length - 1];
      if (last && last.date === line.date) last.lines.unshift(line);
      else groups.push({ date: line.date, lines: [line] });
    });
    const days = el("ol", "book-day-list");
    groups.forEach(function (g) {
      const day = el("li", "book-day");
      day.dataset.date = g.date;
      const ol = el("ol", "book-line-list");
      g.lines.forEach(function (line) {
        const li = el("li");
        const quote = document.createElement("blockquote");
        quote.appendChild(el("p", "", line.text));
        li.appendChild(quote);
        // 책 제목·저자는 위에 한 번만, 문장마다 "날짜 · p.쪽"
        li.appendChild(el("p", "book-line-meta muted",
          site.dot(line.date) + (Number.isInteger(line.page) ? " · p." + line.page : "")));
        ol.appendChild(li);
      });
      day.appendChild(ol);
      days.appendChild(day);
    });
    return days;
  }

  function fill(book, focusDate) {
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
    section.appendChild(el("h3", "books-block-title", "남긴 문장 " + lines.length + "개"));
    if (!lines.length) {
      section.appendChild(el("p", "muted", "아직 남긴 문장이 없어요."));
    } else {
      section.appendChild(dayPicker(book, lines, focusDate));
    }
    body.replaceChildren(top, section);
    body.scrollTop = 0;
  }

  // 책 달력: 기록 있는 날만 button → 그날(매주 책은 그 주) 문장만, "전체"로 복귀
  function dayPicker(book, lines, focusDate) {
    const isWeekly = weekly(book);
    const counts = {};
    textLines(book).forEach(function (line) { counts[line.date] = (counts[line.date] || 0) + 1; });
    const dates = Object.keys(counts).sort();
    const box = el("div", "book-picker");
    const live = el("p", "sr-only");
    live.setAttribute("aria-live", "polite");
    const listBox = el("div", "book-picker-list");

    if (!dates.length) {  // 하루 단위 날짜가 없는 기록만 있으면 달력 없이 목록만
      listBox.appendChild(dayGroups(lines));
      box.appendChild(listBox);
      return box;
    }

    const monthKey = function (d) { return d.slice(0, 7); };
    const minMonth = monthKey(dates[0]);
    const maxMonth = monthKey(dates[dates.length - 1]);
    let sel = null;   // [from, to]
    let cur = monthKey(focusDate && counts[focusDate] ? focusDate : dates[dates.length - 1]);

    // 달력 머리: ‹ 2026년 12월 ›
    const cal = el("div", "book-cal");
    const head = el("div", "book-cal-head");
    const prev = el("button", "quote-btn", "‹");
    prev.type = "button";
    prev.setAttribute("aria-label", "이전 달");
    const next = el("button", "quote-btn", "›");
    next.type = "button";
    next.setAttribute("aria-label", "다음 달");
    const title = el("p", "book-cal-title");
    head.append(prev, title, next);
    const table = el("table", "book-cal-grid");
    cal.append(head, table);

    // 전체 버튼 + 지금 보는 것
    const bar = el("div", "book-cal-bar");
    const allBtn = el("button", "jr-filter", "전체");
    allBtn.type = "button";
    const status = el("p", "book-cal-status muted");
    bar.append(allBtn, status);

    function shift(delta) {
      const y = Number(cur.slice(0, 4));
      const m = Number(cur.slice(5, 7)) - 1 + delta;
      const d = new Date(y, m, 1);
      cur = d.getFullYear() + "-" + pad2(d.getMonth() + 1);
      drawCal();
    }
    prev.addEventListener("click", function () { shift(-1); });
    next.addEventListener("click", function () { shift(1); });

    function rangeOf(date) { return isWeekly ? weekRange(date) : [date, date]; }
    function rangeText(r) { return r[0] === r[1] ? korDate(r[0]) : korDate(r[0]) + "~" + korDate(r[1]); }
    function picked(date) { return !!sel && date >= sel[0] && date <= sel[1]; }

    function drawCal() {
      const y = Number(cur.slice(0, 4));
      const m = Number(cur.slice(5, 7)) - 1;
      title.textContent = y + "년 " + (m + 1) + "월";
      table.setAttribute("aria-label", y + "년 " + (m + 1) + "월 기록");
      prev.disabled = cur <= minMonth;
      next.disabled = cur >= maxMonth;
      const thead = document.createElement("thead");
      const hr = document.createElement("tr");
      ["월", "화", "수", "목", "금", "토", "일"].forEach(function (t) {
        const th = el("th", "", t);
        th.scope = "col";
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      const tbody = document.createElement("tbody");
      const days = new Date(y, m + 1, 0).getDate();
      let row = null;
      const lead = (new Date(y, m, 1).getDay() + 6) % 7;   // 1일 앞 빈 칸 (월요일 시작)
      for (let i = 0; i < lead + days; i += 1) {
        if (i % 7 === 0) {
          row = document.createElement("tr");
          tbody.appendChild(row);
        }
        const td = document.createElement("td");
        row.appendChild(td);
        if (i < lead) continue;
        const d = i - lead + 1;
        const key = cur + "-" + pad2(d);
        const n = counts[key] || 0;
        if (!n) {
          td.appendChild(el("span", "cal-num", String(d)));
          continue;
        }
        const btn = el("button", "cal-day lv-" + level(n), String(d));
        btn.type = "button";
        btn.dataset.date = key;
        btn.setAttribute("aria-pressed", picked(key) ? "true" : "false");
        btn.setAttribute("aria-label", korDate(key) + " 문장 " + n + "개" + (isWeekly ? ", 그 주 보기" : ""));
        btn.addEventListener("click", function () {
          select(btn.getAttribute("aria-pressed") === "true" ? null : rangeOf(key));
          const again = table.querySelector('.cal-day[data-date="' + key + '"]');
          if (again) again.focus();
        });
        td.appendChild(btn);
        if (picked(key)) td.classList.add("is-picked");
      }
      // 매주 책: 고른 주의 행 전체 강조
      if (isWeekly && sel) {
        Array.prototype.forEach.call(tbody.rows, function (tr, r) {
          const mon = new Date(y, m, 1 - lead + r * 7);
          if (ymd(mon) === sel[0]) tr.classList.add("is-picked-week");
        });
      }
      table.replaceChildren(thead, tbody);
    }

    function drawList() {
      const shown = sel ? lines.filter(function (l) { return l.date >= sel[0] && l.date <= sel[1]; }) : lines;
      allBtn.setAttribute("aria-pressed", sel ? "false" : "true");
      status.textContent = sel ? rangeText(sel) + " · 문장 " + shown.length + "개" : "날짜별 전체 · 문장 " + shown.length + "개";
      listBox.replaceChildren(dayGroups(shown));
      return shown.length;
    }

    function select(range) {
      sel = range;
      drawCal();
      const n = drawList();
      live.textContent = sel ? rangeText(sel) + " 문장 " + n + "개" : "전체 문장 " + n + "개";
    }
    allBtn.addEventListener("click", function () { if (sel) select(null); });

    if (focusDate && counts[focusDate]) sel = rangeOf(focusDate);
    drawCal();
    drawList();
    box.append(cal, bar, live, listBox);
    return box;
  }

  function present() {
    if (!dlg.open) {
      document.body.classList.add("popup-lock");
      dlg.showModal();
    }
    dlg.querySelector(".popup-close").focus();
  }

  function show(book, focusDate) {
    fill(book, focusDate);
    present();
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
    const date = pendingDate;
    pendingDate = null;
    show(book, date);
  }

  // focusDate: 팝업 달력에서 그 날짜를 고른 채로 열기 (검색 결과에서 열 때)
  let pendingDate = null;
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
    pendingDate = focusDate || null;
    sync();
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
