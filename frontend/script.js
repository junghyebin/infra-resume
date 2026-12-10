// ===== 방문자 수 카운터 =====
// S08~10에서 API를 만들면 아래 API_URL에 실제 주소를 넣으세요.
// 비어 있으면 임시(mock) 모드로 동작합니다.
const API_URL = "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com/count";

const countEl = document.getElementById("visitor-count");

// 임시 모드: 이 브라우저에서 새로고침할 때마다 숫자가 1씩 올라감
function getMockCount() {
  let count = 0;
  try {
    count = Number(localStorage.getItem("mock-visitor-count")) || 0;
    count += 1;
    localStorage.setItem("mock-visitor-count", String(count));
  } catch (e) {
    count = 1; // 저장소를 못 쓰는 환경이면 1로 표시
  }
  return count;
}

// 실제 모드: API를 호출해서 { "count": 숫자 } 형태의 응답을 받음
async function getApiCount() {
  const response = await fetch(API_URL, { method: "GET" });
  if (!response.ok) {
    throw new Error(`API 응답 오류: ${response.status}`);
  }
  const data = await response.json();
  return data.count;
}

async function updateVisitorCount() {
  if (!countEl) return; // 숫자 자리가 없으면 아무것도 안 함

  try {
    const count = API_URL ? await getApiCount() : getMockCount();
    countEl.textContent = Number(count).toLocaleString("ko-KR");
  } catch (error) {
    console.error("방문자 수를 불러오지 못했습니다:", error);
    countEl.textContent = "-";
  }
}

updateVisitorCount();

// About Me의 "이 사이트는 이렇게 동작해요" 카드: 푸터 숫자를 그대로 복사해서 표시 (API 추가 호출 없음)
(function () {
  const mirror = document.getElementById("site-visitor");
  if (!countEl || !mirror) return;
  const copy = function () { mirror.textContent = countEl.textContent; };
  copy();
  new MutationObserver(copy).observe(countEl, { childList: true, characterData: true, subtree: true });
})();


// ===== 화면 전환 (해시 라우팅) =====
// - 본문 섹션 중 하나만 보여줌. 주소는 #home, #skills ... 처럼 해시로 바뀜
// - 뒤로/앞으로 가기, 주소로 바로 들어오기(hyebinjung.com/#blog) 모두 hashchange 로 처리
// - 해시가 없거나 잘못된 값이면 첫 화면(소개)
// - 방문자 수 API는 위에서 페이지를 열 때 한 번만 호출되며, 여기서는 호출하지 않음
(function () {
  const main = document.getElementById("main");
  if (!main) return;

  const sections = Array.from(main.querySelectorAll(":scope > section.section[id]"));
  if (sections.length === 0) return;

  const ids = sections.map(function (s) { return s.id; });
  const DEFAULT_ID = "home";
  // 예전 주소로 들어와도 맞는 화면으로 (경력·교육·자격증은 Journey 하나로 합쳐짐)
  const ALIASES = { about: "home", experience: "journey", education: "journey", certification: "journey", skills: "projects" };
  const baseTitle = document.title;
  const navLinks = Array.from(document.querySelectorAll('.side-nav a[href^="#"]'));

  // JS가 동작할 때만 '한 화면씩' 모드 (JS가 꺼져 있으면 모든 섹션이 세로로 보임)
  document.documentElement.classList.add("js-routing");

  function currentId() {
    let id = "";
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch (e) {
      id = "";
    }
    id = ALIASES[id] || id;
    return ids.indexOf(id) !== -1 ? id : DEFAULT_ID;
  }

  function sectionHeading(section) {
    return section ? section.querySelector("h1, h2") : null;
  }

  function focusHeading(section) {
    const heading = sectionHeading(section);
    if (!heading) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }

  function render(moveFocus) {
    const id = currentId();
    let active = null;

    sections.forEach(function (section) {
      const isActive = section.id === id;
      section.hidden = !isActive;
      if (isActive) active = section;
    });

    let label = "";
    navLinks.forEach(function (link) {
      if (link.getAttribute("href") === "#" + id) {
        link.setAttribute("aria-current", "page");
        label = link.textContent.trim();
      } else {
        link.removeAttribute("aria-current");
      }
    });

    document.title = id === DEFAULT_ID || !label ? baseTitle : label + " | " + baseTitle;

    // 화면이 바뀌면 본문 맨 위로, 키보드 사용자를 위해 새 화면 제목으로 포커스
    window.scrollTo(0, 0);
    if (moveFocus) focusHeading(active);
  }

  window.addEventListener("hashchange", function () {
    render(true);
  });

  // '본문으로 건너뛰기' 링크는 해시를 바꾸지 않고 현재 화면 제목으로 포커스만 이동
  const skipLink = document.querySelector(".skip-link");
  if (skipLink) {
    skipLink.addEventListener("click", function (e) {
      e.preventDefault();
      focusHeading(main.querySelector(":scope > section.section:not([hidden])"));
    });
  }

  render(false);

  // 주소에 해시가 있으면 브라우저가 로드 직후(load 이벤트 뒤에도) 그 위치로 스크롤하므로,
  // 스크롤 복원을 끄고 로드가 끝난 다음 틱에 다시 맨 위로
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.addEventListener("load", function () {
    if (!location.hash) return;
    setTimeout(function () {
      window.scrollTo(0, 0);
    }, 0);
  });
})();


// ===== 사이드바 열기/닫기 =====
// 데스크톱(861px 이상): 기본 펼침, 버튼으로 접기(body.sidebar-collapsed)
// 모바일(860px 이하): 기본 닫힘, 버튼으로 화면 위에 열기(body.menu-open)
(function () {
  const toggle = document.getElementById("menu-toggle");
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("backdrop");
  if (!toggle || !sidebar) return;

  const mobileQuery = window.matchMedia("(max-width: 860px)");
  const body = document.body;

  function isOpen() {
    return mobileQuery.matches
      ? body.classList.contains("menu-open")
      : !body.classList.contains("sidebar-collapsed");
  }

  // 버튼의 aria 속성과 배경막을 현재 상태에 맞춤
  function syncUi() {
    const open = isOpen();
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "메뉴 닫기" : "메뉴 열기");
    if (backdrop) backdrop.hidden = !(mobileQuery.matches && open);
  }

  function setOpen(open) {
    if (mobileQuery.matches) {
      body.classList.toggle("menu-open", open);
    } else {
      body.classList.toggle("sidebar-collapsed", !open);
    }
    syncUi();
  }

  toggle.addEventListener("click", function () {
    const open = !isOpen();
    setOpen(open);
    // 모바일에서 열면 첫 메뉴 링크로 포커스 이동
    if (open && mobileQuery.matches) {
      const firstLink = sidebar.querySelector("a");
      if (firstLink) firstLink.focus();
    }
  });

  // 메뉴 링크를 누르면 해당 섹션으로 이동, 모바일이면 메뉴 닫기
  sidebar.addEventListener("click", function (e) {
    if (e.target.closest("a") && mobileQuery.matches) setOpen(false);
  });

  if (backdrop) {
    backdrop.addEventListener("click", function () {
      setOpen(false);
      toggle.focus();
    });
  }

  // Esc 키로 모바일 메뉴 닫기
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && mobileQuery.matches && isOpen()) {
      setOpen(false);
      toggle.focus();
    }
  });

  // 화면 폭이 바뀌어 모바일↔데스크톱이 전환되면 모바일 메뉴는 닫힌 상태로 정리
  mobileQuery.addEventListener("change", function () {
    body.classList.remove("menu-open");
    syncUi();
  });

  syncUi();
})();


// ===== Blog: posts.json 을 읽어 카드로 표시 =====
// posts.json 형식: [{ "title": "...", "date": "YYYY-MM-DD", "summary": "...", "url": "https://...", "draft": true(선택) }]
// "draft": true 인 글은 Blog 화면과 About Me 모두에서 제외, "example": true 인 글은 Blog 화면에만 표시
// "content": ["문단", "## 소제목", ...] 이 있으면 카드를 눌렀을 때 팝업으로 내용 표시, 없으면 url을 새 탭으로
// 소개 화면의 "최근 글" 카드(#latest-post)에는 가장 최신 글 1개를 표시
(function () {
  const listEl = document.getElementById("blog-list");
  const latestEl = document.getElementById("latest-post");
  if (!listEl && !latestEl) return;

  const EMPTY_TEXT = "아직 작성된 글이 없어요. 곧 첫 글로 찾아올게요!";

  function showMessage(text) {
    [listEl, latestEl].forEach(function (el) {
      if (!el) return;
      el.replaceChildren();
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = text;
      el.appendChild(p);
    });
  }

  // 최근 글 미리보기 (카드 전체가 #blog 링크이므로 안에는 링크를 넣지 않음)
  function renderLatest(post) {
    if (!latestEl) return;
    latestEl.replaceChildren();
    if (post.date) {
      const time = document.createElement("time");
      time.dateTime = post.date;
      time.textContent = formatDate(post.date);
      latestEl.appendChild(time);
    }
    const h3 = document.createElement("h3");
    h3.textContent = post.title;
    latestEl.appendChild(h3);
    if (post.summary) {
      const p = document.createElement("p");
      p.textContent = post.summary;
      latestEl.appendChild(p);
    }
  }

  // 보여줄 글이 있을 때만 About Me의 최근 글 카드를 보이고, 3칸 배치를 2칸 배치로 되돌림
  function showLatestCard() {
    const card = latestEl && latestEl.closest(".bento-post");
    if (!card) return;
    card.hidden = false;
    const bento = card.closest(".bento");
    if (bento) bento.classList.remove("no-post");
  }

  // ----- 글 팝업 -----
  const postDlg = document.getElementById("post-popup");
  let postOpener = null;
  if (postDlg) {
    postDlg.querySelector(".popup-close").addEventListener("click", function () { postDlg.close(); });
    postDlg.addEventListener("click", function (e) { if (e.target === postDlg) postDlg.close(); });
    postDlg.addEventListener("close", function () {
      document.body.classList.remove("popup-lock");
      if (postOpener) postOpener.focus();
    });
  }

  function openPost(post, opener) {
    if (!postDlg || typeof postDlg.showModal !== "function") {
      if (post.url) window.open(post.url, "_blank", "noopener");
      return;
    }
    postOpener = opener;
    postDlg.querySelector(".popup-title").textContent = post.title;
    const time = postDlg.querySelector(".post-popup-date");
    time.textContent = post.date ? formatDate(post.date) : "";
    time.dateTime = post.date || "";
    const body = postDlg.querySelector(".post-popup-content");
    body.replaceChildren();
    post.content.forEach(function (line) {
      const text = String(line);
      const el = document.createElement(text.indexOf("## ") === 0 ? "h3" : "p");
      el.textContent = text.indexOf("## ") === 0 ? text.slice(3) : text;
      body.appendChild(el);
    });
    const more = postDlg.querySelector(".post-popup-more");
    const okUrl = typeof post.url === "string" && /^https?:\/\//.test(post.url);
    more.hidden = !okUrl;
    if (okUrl) more.querySelector("a").href = post.url;
    document.body.classList.add("popup-lock");
    postDlg.showModal();
    postDlg.querySelector(".popup-body").scrollTop = 0;
    postDlg.querySelector(".popup-close").focus();
  }

  // "2026-12-01" → "2026.12.01"
  function formatDate(value) {
    return String(value).replace(/-/g, ".");
  }

  function renderPosts(posts) {
    if (!listEl) return;
    const ul = document.createElement("ul");
    posts.forEach(function (post) {
      const li = document.createElement("li");
      const article = document.createElement("article");
      article.className = "post";

      if (post.date) {
        const time = document.createElement("time");
        time.dateTime = post.date;
        time.textContent = formatDate(post.date);
        article.appendChild(time);
      }

      if (post.example) {
        const tag = document.createElement("span");
        tag.className = "post-tag";
        tag.textContent = "예시";
        article.insertBefore(tag, article.firstChild);
      }

      const h3 = document.createElement("h3");
      if (Array.isArray(post.content) && post.content.length) {
        // 내용이 있는 글: 카드를 누르면 팝업
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "post-open";
        btn.textContent = post.title;
        btn.setAttribute("aria-haspopup", "dialog");
        btn.addEventListener("click", function () { openPost(post, btn); });
        h3.appendChild(btn);
      } else {
        const a = document.createElement("a");
        a.href = post.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = post.title;
        h3.appendChild(a);
      }
      article.appendChild(h3);

      if (post.summary) {
        const p = document.createElement("p");
        p.textContent = post.summary;
        article.appendChild(p);
      }

      li.appendChild(article);
      ul.appendChild(li);
    });
    listEl.replaceChildren(ul);
  }

  async function loadPosts() {
    try {
      const response = await fetch("posts.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`posts.json 응답 오류: ${response.status}`);
      const data = await response.json();

      // 제목과 http(s) 링크가 있고 draft가 아닌 글만 사용, 최신 날짜가 위로
      const posts = (Array.isArray(data) ? data : [])
        .filter(function (p) {
          const hasUrl = typeof p.url === "string" && /^https?:\/\//.test(p.url);
          const hasContent = Array.isArray(p.content) && p.content.length > 0;
          return p && !p.draft && p.title && (hasUrl || hasContent);
        })
        .sort(function (a, b) {
          return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0);
        });

      if (posts.length === 0) {
        showMessage(EMPTY_TEXT);
        return;
      }
      renderPosts(posts);
      // About Me의 Latest Post에는 예시 글을 쓰지 않음
      const real = posts.filter(function (p) { return !p.example; });
      if (real.length) {
        renderLatest(real[0]);
        showLatestCard();
      }
    } catch (error) {
      console.error("블로그 글 목록을 불러오지 못했습니다:", error);
      showMessage(EMPTY_TEXT);
    }
  }

  loadPosts();
})();


// ===== 밤 자동 다크 모드: 페이지를 켜 둔 채 시간이 지나도 바뀌도록 다시 확인 =====
// 판정 함수(window.applyTimeTheme)와 시간대(data-night-start/end)는 index.html 위쪽에 한 번만 정의
(function () {
  if (typeof window.applyTimeTheme !== "function") return;
  const CHECK_EVERY_MS = 5 * 60 * 1000;  // 5분마다

  setInterval(window.applyTimeTheme, CHECK_EVERY_MS);

  // 다른 탭에 있다가 돌아왔을 때도 바로 확인
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) window.applyTimeTheme();
  });
})();


// ===== 시즌(크리스마스) 테마 켜기/끄기 =====
// - 버튼은 christmas.css가 연결돼 있을 때만 보임 (시즌이 끝나 link 줄을 지우면 자동으로 숨김)
// - 방문자의 선택은 localStorage("season-theme")에 저장 → 다시 와도 유지
//   (첫 화면 깜빡임을 막기 위해 저장된 "off"는 index.html <body> 바로 아래 한 줄에서 먼저 반영)
(function () {
  const button = document.getElementById("theme-toggle");
  if (!button) return;

  const THEME_CLASS = "theme-christmas";
  const STORAGE_KEY = "season-theme";
  const body = document.body;
  const stateEl = button.querySelector(".theme-toggle-state");

  function sync() {
    const on = body.classList.contains(THEME_CLASS);
    button.setAttribute("aria-pressed", String(on));
    if (stateEl) stateEl.textContent = on ? "ON" : "OFF";
  }

  button.addEventListener("click", function () {
    const on = !body.classList.contains(THEME_CLASS);
    body.classList.toggle(THEME_CLASS, on);
    try {
      localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
    } catch (e) {
      // 저장소를 못 쓰는 환경이면 이번 방문 동안만 적용
    }
    sync();
  });

  sync();
})();


// ===== 크리스마스 눈 (canvas 하나) =====
// - 눈송이 28개(좁은 화면 14개): 크기·투명도·속도 제각각, 큰 눈송이는 흐리게(원근감), 좌우로 미세하게 흔들림
// - 미리 그려 둔 눈송이 이미지 2장(선명/흐림)을 drawImage로만 그려서 가볍게
// - 테마 OFF·탭이 안 보일 때는 멈춤, 움직임 줄이기 설정이면 정지된 한 장면만 그림
(function () {
  const canvas = document.getElementById("xmas-snow");
  if (!canvas || !canvas.getContext) return;

  const ctx = canvas.getContext("2d");
  const body = document.body;
  const root = document.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const THEME_CLASS = "theme-christmas";

  let flakes = [];
  let width = 0;
  let height = 0;
  let rafId = 0;
  let lastTime = 0;
  let sprites = null;

  // 눈송이 이미지: 낮에는 은은한 회청색(아이보리 바탕에서도 보이게), 밤에는 따뜻한 흰색
  function makeSprite(size, blur, color) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    const r = size / 2;
    const grad = g.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, color + "1)");
    grad.addColorStop(blur ? 0.15 : 0.55, color + (blur ? "0.7)" : "0.95)"));
    grad.addColorStop(1, color + "0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(r, r, r, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  function buildSprites() {
    const night = root.getAttribute("data-theme") === "night";
    const color = night ? "rgba(255, 250, 240, " : "rgba(176, 190, 210, ";
    sprites = { sharp: makeSprite(32, false, color), soft: makeSprite(64, true, color) };
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function makeFlake(randomY) {
    const r = rand(0.8, 3.2);
    return {
      x: rand(0, width),
      y: randomY ? rand(0, height) : rand(-40, -10),
      r: r,
      soft: r > 2.4,                     // 큰 눈송이는 흐리게 = 가까이 있는 느낌
      speed: rand(10, 28) * (0.6 + r / 4), // px/초, 큰 눈송이가 조금 더 빠름
      alpha: rand(0.35, 0.85),
      sway: rand(6, 18),                 // 좌우 흔들림 폭
      swaySpeed: rand(0.25, 0.6),
      phase: rand(0, Math.PI * 2)
    };
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = width < 640 ? 14 : 28;
    flakes = [];
    for (let i = 0; i < count; i++) flakes.push(makeFlake(true));
  }

  function draw(time) {
    ctx.clearRect(0, 0, width, height);
    for (const f of flakes) {
      const x = f.x + Math.sin(time / 1000 * f.swaySpeed + f.phase) * f.sway;
      const img = f.soft ? sprites.soft : sprites.sharp;
      const size = f.soft ? f.r * 5 : f.r * 2.6;
      ctx.globalAlpha = f.alpha;
      ctx.drawImage(img, x - size / 2, f.y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
  }

  function step(time) {
    const dt = Math.min((time - lastTime) / 1000, 0.05);  // 탭 복귀 등으로 큰 간격이 생겨도 튀지 않게
    lastTime = time;
    for (const f of flakes) {
      f.y += f.speed * dt;
      if (f.y - f.r * 3 > height) Object.assign(f, makeFlake(false));
    }
    draw(time);
    rafId = requestAnimationFrame(step);
  }

  function active() {
    return body.classList.contains(THEME_CLASS) && !document.hidden;
  }

  function stop() {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function start() {
    stop();
    if (!active()) {
      ctx.clearRect(0, 0, width, height);
      return;
    }
    if (reduceMotion.matches) {
      draw(0);  // 움직임 없이 정지된 한 장면만
      return;
    }
    lastTime = performance.now();
    rafId = requestAnimationFrame(step);
  }

  buildSprites();
  resize();
  start();

  let resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { resize(); start(); }, 200);
  });
  document.addEventListener("visibilitychange", start);
  reduceMotion.addEventListener("change", start);

  // 테마 ON/OFF(body class), 낮/밤(html data-theme)이 바뀌면 다시 시작
  new MutationObserver(start).observe(body, { attributes: true, attributeFilter: ["class"] });
  new MutationObserver(function () { buildSprites(); start(); })
    .observe(root, { attributes: true, attributeFilter: ["data-theme"] });
})();


// ===== 프로젝트 일정표(로드맵) 보조 =====
// - 막대는 CSS(--start / --end)만으로 그려짐. 여기서는
//   ① 진행 중(data-ongoing) 막대를 이번 달까지 늘리고 ② '오늘' 점선 위치를 표시
(function () {
  const roadmap = document.querySelector(".roadmap");
  if (!roadmap) return;

  const monthEls = Array.from(roadmap.querySelectorAll(".rm-axis [data-month]"));
  if (monthEls.length === 0) return;

  const today = new Date();
  const thisMonth = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0");
  const index = monthEls.findIndex(function (el) {
    return el.getAttribute("data-month") === thisMonth;
  });
  if (index === -1) return;  // 오늘이 일정표 범위 밖이면 기본 값 그대로

  monthEls[index].classList.add("now-month");

  roadmap.querySelectorAll('.rm-row[data-ongoing="true"]').forEach(function (row) {
    row.style.setProperty("--end", String(index + 1));
  });

  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const pos = (index + (today.getDate() - 0.5) / daysInMonth) / monthEls.length;
  const marker = roadmap.querySelector(".rm-today");
  if (marker) {
    marker.style.setProperty("--pos", pos.toFixed(4));
    marker.hidden = false;
  }
})();


// ===== Journey 필터: 전체 / 경력 / 교육 / 자격증 =====
(function () {
  const buttons = Array.from(document.querySelectorAll(".jr-filter"));
  const items = Array.from(document.querySelectorAll(".journey > li[data-kind]"));
  if (buttons.length === 0 || items.length === 0) return;

  function apply(filter) {
    buttons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-filter") === filter));
    });
    items.forEach(function (li) {
      li.hidden = filter !== "all" && li.getAttribute("data-kind") !== filter;
    });
  }

  buttons.forEach(function (b) {
    b.addEventListener("click", function () { apply(b.getAttribute("data-filter")); });
  });
  apply("all");
})();


// ===== Projects 기술 필터: 칩 → 그 기술을 쓴 프로젝트 카드만, 로드맵은 해당 막대만 진하게 =====
(function () {
  const chips = Array.from(document.querySelectorAll(".tf-chip"));
  const allBtn = document.querySelector(".tf-all");
  const note = document.querySelector(".tf-note");
  const cards = Array.from(document.querySelectorAll(".project-list > [data-tech]"));
  const bars = Array.from(document.querySelectorAll(".rm-row[data-tech]"));
  if (chips.length === 0) return;

  function uses(el, tech) {
    return (el.getAttribute("data-tech") || "").split(" ").indexOf(tech) !== -1;
  }

  function showNote(kind) {
    if (!note) return;
    note.replaceChildren();
    if (kind === "work") {
      note.append("실무 경력에서 사용 — ");
      const a = document.createElement("a");
      a.href = "#journey";
      a.textContent = "Journey에서 보기 →";
      note.appendChild(a);
    } else if (kind === "edu") {
      note.append("교육 과정에서 학습 — ");
      const a = document.createElement("a");
      a.href = "#journey";
      a.textContent = "Journey에서 보기 →";
      note.appendChild(a);
    } else if (kind === "pending") {
      note.textContent = "이 기술을 쓴 프로젝트 소개를 준비 중입니다.";
    }
    note.hidden = !kind;
  }

  function apply(tech) {
    // 같은 기술 칩(예: Cloud·Data의 DynamoDB)은 함께 선택 표시
    chips.forEach(function (c) {
      c.setAttribute("aria-pressed", String(!!tech && c.getAttribute("data-tech") === tech));
    });
    if (allBtn) allBtn.setAttribute("aria-pressed", String(!tech));

    let matched = 0;
    cards.forEach(function (card) {
      const show = !tech || uses(card, tech);
      card.hidden = !show;
      if (show) matched += 1;
    });
    bars.forEach(function (row) {
      row.classList.toggle("is-dim", !!tech && !uses(row, tech));
    });

    if (!tech || matched > 0) {
      showNote(null);
    } else {
      const chip = chips.find(function (c) { return c.getAttribute("data-tech") === tech; });
      showNote(chip ? chip.getAttribute("data-note") || "pending" : null);
    }
  }

  let current = null;
  chips.forEach(function (c) {
    c.addEventListener("click", function () {
      const tech = c.getAttribute("data-tech");
      current = current === tech ? null : tech;  // 다시 누르면 해제
      apply(current);
    });
  });
  if (allBtn) {
    allBtn.addEventListener("click", function () {
      current = null;
      apply(null);
    });
  }
  apply(null);
})();

// ===== 홈랩 "자세히 보기" 팝업 =====
// data-popup 링크를 누르면 다른 화면으로 가지 않고 dialog 안 iframe에 lab 페이지를 띄움.
// Ctrl/⌘·가운데 클릭은 원래대로 새 탭, dialog 미지원 브라우저는 링크로 이동.
(function () {
  const dlg = document.getElementById("lab-popup");
  if (!dlg || typeof dlg.showModal !== "function") return;
  const frame = dlg.querySelector(".popup-frame");
  const titleEl = dlg.querySelector(".popup-title");
  const newtab = dlg.querySelector(".popup-newtab");
  // 링크에 data-popup-title이 없으면 홈랩 기본값을 씀 (프로젝트마다 같은 팝업을 재사용)
  const defaults = {
    title: titleEl.textContent,
    frameTitle: frame.getAttribute("title"),
    newtab: newtab.getAttribute("href")
  };
  let opener = null;

  function close() {
    if (dlg.open) dlg.close();
  }

  dlg.addEventListener("close", function () {
    document.body.classList.remove("popup-lock");
    if (opener) opener.focus();
  });

  // 바깥(어두운 배경) 클릭 시 닫기
  dlg.addEventListener("click", function (e) {
    if (e.target === dlg) close();
  });
  dlg.querySelector(".popup-close").addEventListener("click", close);

  // lab 페이지의 "← 포트폴리오" 링크는 팝업 안에서 홈을 여는 대신 팝업을 닫음
  frame.addEventListener("load", function () {
    try {
      const doc = frame.contentDocument;
      doc.querySelectorAll('a[href="/"]').forEach(function (a) {
        a.addEventListener("click", function (e) {
          e.preventDefault();
          close();
        });
      });
      // lab 안 사진 확대(.lb)가 열려 있으면 Esc는 그것만 닫고, 아니면 팝업을 닫음 (lab 스크립트보다 먼저 확인)
      frame.contentWindow.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !doc.querySelector(".lb.open")) close();
      }, true);
      // 팝업 안에서는 ✕ 버튼이 있으니 lab 상단의 "← 포트폴리오" 링크는 숨김
      doc.querySelectorAll(".top .back").forEach(function (a) { a.hidden = true; });
    } catch (err) { /* 다른 출처면 무시 */ }
  });

  document.querySelectorAll("a[data-popup]").forEach(function (a) {
    a.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      opener = a;
      const custom = a.getAttribute("data-popup-title");
      titleEl.textContent = custom || defaults.title;
      frame.setAttribute("title", custom ? custom + " 상세" : defaults.frameTitle);
      newtab.setAttribute("href", a.getAttribute("href") || defaults.newtab);
      if (frame.getAttribute("src") !== a.getAttribute("href")) frame.src = a.getAttribute("href");
      document.body.classList.add("popup-lock");
      dlg.showModal();
      dlg.querySelector(".popup-close").focus();
    });
  });
})();
