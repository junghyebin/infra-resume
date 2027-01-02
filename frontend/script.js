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

  // #projects/lab 처럼 뒤에 붙은 부분(프로젝트 상세 팝업)은 화면 선택에 쓰지 않음 → 팝업은 아래 '프로젝트 상세 팝업'이 처리
  function currentId() {
    let id = "";
    try {
      id = decodeURIComponent(location.hash.slice(1)).split("/")[0];
    } catch (e) {
      id = "";
    }
    id = ALIASES[id] || id;
    return ids.indexOf(id) !== -1 ? id : DEFAULT_ID;
  }

  let shownId = null;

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
    // 같은 화면 안에서 팝업만 열고 닫힌 경우(#projects ↔ #projects/lab, 뒤로 가기)는 스크롤·포커스를 건드리지 않음
    if (id === shownId) return;
    shownId = id;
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


// ===== 라이트/다크 모드 버튼 =====
// - 글자·아이콘은 지금 모드(라이트 모드/다크 모드)를 보여줌
// - 누르면 낮/밤을 바로 바꾸고 localStorage("color-mode")에 기억 (상세 페이지·개발 기록도 같은 값을 읽음)
// - 시간대 자동 판정과 같은 쪽으로 되돌리면 기억을 지워 다시 자동으로 바뀜
(function () {
  const button = document.getElementById("night-toggle");
  if (!button || typeof window.applyTimeTheme !== "function") return;
  const root = document.documentElement;
  const KEY = "color-mode";

  function sync() {
    const night = root.getAttribute("data-theme") === "night";
    const now = night ? "다크 모드" : "라이트 모드";
    const other = night ? "라이트 모드" : "다크 모드";
    button.querySelector(".night-toggle-text").textContent = now;
    button.setAttribute("aria-label", "지금 " + now + ", 누르면 " + other);
    button.title = other + "로 바꾸기";
  }

  button.addEventListener("click", function () {
    const next = root.getAttribute("data-theme") === "night" ? "day" : "night";
    if (window.previewTime) {            // ?time= 미리보기 중에는 저장하지 않음
      window.previewPicked = next;
      window.applyTimeTheme();
      return;
    }
    try {
      if (next === window.autoTheme) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
      window.applyTimeTheme();
    } catch (e) {
      root.setAttribute("data-theme", next);   // 저장소를 못 쓰면 지금 화면만
    }
  });

  // 다른 탭에서 바꿨을 때도 맞춤
  window.addEventListener("storage", function (e) { if (e.key === KEY) window.applyTimeTheme(); });
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  sync();
})();


// ===== 시즌(크리스마스) 테마 켜기/끄기 =====
// - 버튼은 christmas.css가 연결돼 있을 때만 보임 (시즌이 끝나 link 줄을 지우면 자동으로 숨김)
// - 지금은 버튼을 숨겨 둠(index.html에서 주석) → 테마는 관리자 설정만 따르고, 예전에 저장된 "season-theme" 값은 쓰지 않음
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

  // 관리자 설정(사이트 기본값)으로 테마가 바뀔 때도 버튼 상태를 맞춤
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ["class"] });
  sync();
})();


// ===== 크리스마스 About Me 배경 사진 위치 =====
// - 사진 아래 끝(숲·불빛 마을)이 히어로 카드 바로 아래에 오도록 --scene-bottom(px)을 .content에 넣음
// - 화면 폭·사이드바·글 줄바꿈으로 히어로 높이가 바뀌면 다시 계산 (CSS 기본값은 640px)
(function () {
  const content = document.querySelector(".content");
  const hero = document.querySelector("#home .hero-card");
  if (!content || !hero || typeof ResizeObserver !== "function") return;

  function fit() {
    if (!hero.offsetParent) return;   // About Me 화면이 숨겨져 있으면 그대로
    const y = hero.getBoundingClientRect().bottom - content.getBoundingClientRect().top;
    content.style.setProperty("--scene-bottom", Math.round(y + 48) + "px");
  }

  new ResizeObserver(fit).observe(hero);
  window.addEventListener("resize", fit);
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



// =========================================================
// 관리자 설정 (GET /settings, 로그인 없음) — 방문자 수 카운터와는 별개 코드
// - 페이지를 처음 열 때 한 번만 호출 (아래 window.siteData가 data/*.json과 함께 기다림)
// - 1.5초 안에 응답이 없거나 실패하면 기본값으로 화면을 그림
// - 받아 온 테마 기본값은 localStorage("season-default")에 기억 → 다음 방문 첫 화면에서 깜빡임 없이 반영
// - 설정을 못 받으면 테마는 지난번 기억한 값, 기억한 값도 없으면 꺼짐
// =========================================================
function loadSiteSettings() {
  const SETTINGS_URL = "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com/settings";
  const TIMEOUT_MS = 1500;
  // "none" | "christmas" | "newyear" (true·"on"은 크리스마스 켜짐만 있던 때의 값)
  const toSeason = function (v) {
    if (v === true || v === "on") return "christmas";
    return v === "christmas" || v === "newyear" ? v : "none";
  };
  const defaults = function () {
    let remembered = null;
    try { remembered = localStorage.getItem("season-default"); } catch (e) { /* 저장소 없음 */ }
    return { hiddenProjects: [], seasonTheme: toSeason(remembered) };
  };

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timer = 0;
  const timeout = new Promise(function (resolve) {
    timer = setTimeout(function () {
      if (controller) controller.abort();
      resolve(null);
    }, TIMEOUT_MS);
  });

  const request = fetch(SETTINGS_URL, { cache: "no-store", signal: controller ? controller.signal : undefined })
    .then(function (response) {
      if (!response.ok) throw new Error("설정 응답 오류: " + response.status);
      return response.json();
    })
    .then(function (json) {
      const settings = defaults();
      if (json && Array.isArray(json.hiddenProjects)) {
        settings.hiddenProjects = json.hiddenProjects.filter(function (id) { return typeof id === "string"; });
      }
      if (json) settings.seasonTheme = toSeason(json.seasonTheme !== undefined ? json.seasonTheme : json.christmasTheme);
      try {
        localStorage.setItem("season-default", settings.seasonTheme);
      } catch (e) { /* 저장소를 못 쓰면 다음 방문에도 기본 꺼짐에서 시작 */ }
      return settings;
    })
    .catch(function (error) {
      console.warn("사이트 설정을 불러오지 못해 기본값을 씁니다:", error);
      return null;
    });

  return Promise.race([request, timeout]).then(function (settings) {
    clearTimeout(timer);
    return settings || defaults();
  });
}


// =========================================================
// 데이터 (content/*.json → 실패하면 data/*.json + 관리자 설정)
// - 원본은 S3의 content/{name}.json (관리자 API로 수정). 못 읽으면 Git의 data/{name}.json 으로 대체
// - 페이지를 처음 열 때 한 번씩만 불러오고, 모든 화면이 같은 결과(window.siteData)를 같이 씀
// - 파일 하나를 못 불러와도 그 값만 null → 그 데이터를 쓰는 카드에만 안내 문구, 나머지는 정상 표시
// - profile은 객체(히어로·About 문구), 나머지는 배열
// - 설정은 data.settings ({hiddenProjects, seasonTheme})
// - 숨긴 프로젝트(hiddenProjects)는 여기서 data.projects에서 빼 둠
//   → 카드·로드맵·기술 칩 빈 원·At a glance·Now·Featured·팝업(#projects/<id>)에 한꺼번에 반영
// =========================================================
window.siteData = (function () {
  const NAMES = ["projects", "journey", "skills", "posts", "profile", "books"];
  const data = {};

  function fetchJson(url, isList) {
    return fetch(url, { cache: "no-cache" })
      .then(function (response) {
        if (!response.ok) throw new Error(url + " 응답 오류: " + response.status);
        return response.json();
      })
      .then(function (json) {
        const ok = isList ? Array.isArray(json) : (json && typeof json === "object" && !Array.isArray(json));
        if (!ok) throw new Error(url + " 형식 오류");
        return json;
      });
  }

  const files = Promise.all(NAMES.map(function (name) {
    const isList = name !== "profile";
    return fetchJson("content/" + name + ".json", isList)
      .catch(function (error) {
        console.warn("content/" + name + ".json 대신 data/" + name + ".json 을 씁니다:", error);
        return fetchJson("data/" + name + ".json", isList);
      })
      .then(function (json) { data[name] = json; })
      .catch(function (error) {
        console.error(name + ".json 을(를) 불러오지 못했습니다:", error);
        data[name] = null;
      });
  }));
  return Promise.all([files, loadSiteSettings()]).then(function (results) {
    const settings = results[1];
    data.settings = settings;
    if (data.projects && settings.hiddenProjects.length) {
      data.projects = data.projects.filter(function (p) {
        return !(p && settings.hiddenProjects.indexOf(p.id) !== -1);
      });
    }
    return data;
  });
})();


// ===== 시즌 테마 기본값 = 관리자 설정 (seasonTheme) =====
// - 항상 관리자 설정을 따름 (방문자 개인 선택 없음)
// - 바꿔야 하면 색이 0.5초 동안 부드럽게 바뀌도록 (움직임 줄이기 설정이면 바로)
window.siteData.then(function (data) {
  const season = window.previewSeason || data.settings.seasonTheme;   // ?season= 미리보기가 우선
  const body = document.body;
  const wanted = season === "none" ? "" : "theme-" + season;
  const current = ["theme-christmas", "theme-newyear"].filter(function (c) { return body.classList.contains(c); }).join(" ");
  if (current === wanted) return;

  const root = document.documentElement;
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    root.classList.add("season-switching");
    setTimeout(function () { root.classList.remove("season-switching"); }, 700);
  }
  body.classList.toggle("theme-christmas", season === "christmas");
  body.classList.toggle("theme-newyear", season === "newyear");
});

// 새해 테마 문구의 연도: 올해 (12월에 미리 켜면 다음 해)
(function () {
  const title = document.getElementById("ny-title");
  if (!title) return;
  const now = new Date();
  title.textContent = "Happy New Year " + (now.getFullYear() + (now.getMonth() === 11 ? 1 : 0));
})();



// 관리자가 프로젝트를 모두 숨겼을 때 보여줄 문구 (Projects 카드·At a glance·Featured)
const EMPTY_PROJECTS = "곧 새 프로젝트로 찾아올게요. 조금만 기다려 주세요!";

// ===== 공통 도우미 =====
const site = {
  // 요소 만들기: el("p", "muted", "글자")
  el: function (tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  },

  // 카드 안에 다정한 안내 문구 하나만 표시
  message: function (target, text) {
    if (!target) return;
    const tag = /^(UL|OL)$/.test(target.tagName) ? "li" : "p";
    target.replaceChildren(site.el(tag, "muted load-msg", text));
  },

  // "2026-10-30" / "2026-10" → { y, m, d }
  parse: function (value) {
    const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(value || ""));
    return m ? { y: Number(m[1]), m: Number(m[2]), d: m[3] ? Number(m[3]) : null } : null;
  },

  // 달 번호 (연*12 + 월-1): 두 날짜의 개월 차이 계산용
  monthNo: function (value) {
    const p = site.parse(value);
    return p ? p.y * 12 + p.m - 1 : NaN;
  },

  thisMonthNo: function () {
    const t = new Date();
    return t.getFullYear() * 12 + t.getMonth();
  },

  // "2026-10-30" → "2026.10.30"
  dot: function (value) {
    return String(value || "").replace(/-/g, ".");
  },

  // 정렬용 키 ("2026-10" → "2026-10-00")
  sortKey: function (value) {
    const p = site.parse(value);
    return p ? p.y + "-" + String(p.m).padStart(2, "0") + "-" + String(p.d || 0).padStart(2, "0") : "";
  },

  todayKey: function () {
    const t = new Date();
    return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
  },

  // 진행 중: 이미 시작했고, end가 없거나 아직 지나지 않음 (월만 적힌 end는 그 달 말까지)
  ongoing: function (item) {
    const today = site.todayKey();
    if (item.start && site.sortKey(item.start) > today) return false;
    if (!item.end) return true;
    const end = site.parse(item.end);
    if (!end) return false;
    return end.d ? site.sortKey(item.end) >= today : end.y * 12 + end.m - 1 >= site.thisMonthNo();
  },

  // 시작·종료월 포함 개월 수 (end가 없으면 이번 달까지)
  months: function (item) {
    const start = site.monthNo(item.start);
    const end = item.end ? site.monthNo(item.end) : site.thisMonthNo();
    return isNaN(start) || isNaN(end) ? 0 : Math.max(0, end - start + 1);
  },

  // 46 → "3년 10개월"
  duration: function (months) {
    const y = Math.floor(months / 12);
    const m = months % 12;
    return [y ? y + "년" : "", m ? m + "개월" : ""].filter(Boolean).join(" ") || "0개월";
  },

  // 프로젝트 기간: "2026.10.30 – 진행 중", "2026.11.02 – 11.04", "2026.09 – 10"
  projectPeriod: function (p) {
    const start = site.dot(p.start);
    if (!p.end) return start + " – 진행 중";
    if (p.end === p.start) return start;  // 같은 달(같은 날) 하나로
    let end = site.dot(p.end);
    if (String(p.end).slice(0, 4) === String(p.start).slice(0, 4)) end = end.slice(5);
    return start + " – " + end;
  },

  // 프로젝트 라벨: "Project · Personal" / "Project · KT Cloud 해커톤 (팀)"
  projectLabel: function (p) {
    if (p.type === "team") return "Project · " + (p.context ? p.context + " (팀)" : "Team");
    return "Project · Personal";
  },

  // ----- Books (books.js와 About Me Now가 같이 씀) -----
  // 책의 마지막 문장: 날짜가 가장 늦은 것, 같은 날이면 나중에 적은 것
  bookLastLine: function (book) {
    const lines = Array.isArray(book && book.lines) ? book.lines : [];
    let best = null;
    let bestKey = "";
    lines.forEach(function (line) {
      if (!line || typeof line.text !== "string") return;
      const key = site.sortKey(line.date);
      if (best === null || key >= bestKey) { best = line; bestKey = key; }
    });
    return best;
  },

  // 읽는 중인 책: 최근 문장을 남긴 책이 앞 (문장이 없으면 시작일 기준)
  readingBooks: function (books) {
    return (Array.isArray(books) ? books : [])
      .filter(function (b) { return b && b.id && b.title && b.status === "reading"; })
      .map(function (b, i) {
        const last = site.bookLastLine(b);
        return { book: b, key: site.sortKey(last ? last.date : b.start), i: i };
      })
      .sort(function (a, b) { return a.key === b.key ? b.i - a.i : (a.key < b.key ? 1 : -1); })
      .map(function (x) { return x.book; });
  },

  // http(s) 주소나 사이트 안 경로(/…)만 링크로 사용
  safeHref: function (href) {
    return typeof href === "string" && (/^https?:\/\//.test(href) || /^\/(?!\/)/.test(href)) ? href : "";
  },

  badges: function (list) {
    const ul = site.el("ul", "badges");
    (list || []).forEach(function (text) { ul.appendChild(site.el("li", "", text)); });
    return ul;
  },

  // "**굵게:** 나머지" → <strong>굵게:</strong> 나머지
  richLine: function (li, text) {
    const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(String(text));
    if (m) {
      li.appendChild(site.el("strong", "", m[1]));
      li.append(" " + m[2]);
    } else {
      li.textContent = String(text);
    }
    return li;
  },

  ICONS: {
    github: '<svg class="btn-ico" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>',
    pdf: '<svg class="btn-ico" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5 M5.5 13h3"/></svg>',
    video: '<svg class="btn-ico" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="1" y="3" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path fill="currentColor" d="M6.7 5.9v4.2L10.4 8z"/></svg>'
  },

  // 프로젝트 하단 버튼 (GitHub · 발표자료 · 시연 영상)
  actions: function (links) {
    const valid = (links || []).filter(function (l) { return l && l.label && site.safeHref(l.href); });
    if (!valid.length) return null;
    const box = site.el("div", "card-actions");
    valid.forEach(function (l) {
      const a = site.el("a", "btn-link");
      a.href = site.safeHref(l.href);
      a.target = "_blank";
      a.rel = "noopener";
      if (site.ICONS[l.icon]) a.insertAdjacentHTML("beforeend", site.ICONS[l.icon]);
      a.appendChild(site.el("span", "", l.label));
      box.appendChild(a);
    });
    return box;
  },

  // 프로젝트 카드·간단 팝업이 같이 쓰는 본문 (제목 제외)
  // card: true면 카드용 요약 — 구성도(flow) 없이 성과 앞 2줄 + "자세히 보기"·링크 버튼만 (나머지는 팝업에서)
  projectParts: function (p, card) {
    const parts = {};
    const head = site.el("div", "card-head");
    head.appendChild(site.el("p", "label", site.projectLabel(p)));
    head.appendChild(site.el("span", "meta", site.projectPeriod(p)));
    parts.head = head;
    parts.rest = [];
    // 팀 프로젝트에서 맡은 역할 ("role")
    if (p.role) {
      const role = site.el("p", "project-role");
      role.appendChild(site.el("span", "", "담당"));
      role.append(p.role);
      parts.rest.push(role);
    }
    if (p.summary) parts.rest.push(site.el("p", "muted", p.summary));
    if (p.badges && p.badges.length) parts.rest.push(site.badges(p.badges));
    if (!card && Array.isArray(p.flow) && p.flow.length) {
      const ol = site.el("ol", "flow");
      ol.setAttribute("aria-label", "아키텍처 개요");
      p.flow.forEach(function (step) {
        const li = site.el("li");
        li.appendChild(site.el("span", "", step.small || ""));
        li.append(" " + (step.text || ""));
        ol.appendChild(li);
      });
      parts.rest.push(ol);
    }
    if (Array.isArray(p.details) && p.details.length) {
      const box = site.el("div", "detail");
      const ul = site.el("ul");
      (card ? p.details.slice(0, 2) : p.details).forEach(function (line) { ul.appendChild(site.richLine(site.el("li"), line)); });
      box.appendChild(ul);
      parts.rest.push(box);
    }
    let actions = site.actions(p.link);
    if (card) {
      const more = site.el("a", "btn-link btn-more", "자세히 보기 →");
      more.href = "#projects/" + encodeURIComponent(p.id);
      more.setAttribute("aria-haspopup", "dialog");
      more.setAttribute("aria-label", p.title + " 자세히 보기");
      if (!actions) actions = site.el("div", "card-actions");
      actions.prepend(more);
    }
    if (actions) parts.rest.push(actions);
    return parts;
  }
};


// ===== 개발 기록 개수: 공개본 /content/logs/<id>.json 의 글 수 → 카드·팝업에 "기록 n" (/log/#<id>) =====
// - 공개 글이 있는 프로젝트만 (파일이 없거나 글이 0개면 링크 없음), 페이지당 한 번만 불러옴
// - 숨긴 프로젝트는 siteData 로더에서 이미 빠져 있음
window.devlogCounts = window.siteData.then(function (data) {
  const ids = (data.projects || []).map(function (p) { return p && p.id; }).filter(Boolean);
  return Promise.all(ids.map(function (id) {
    return fetch("/content/logs/" + encodeURIComponent(id) + ".json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { return [id, d && Array.isArray(d.posts) ? d.posts.length : 0]; })
      .catch(function () { return [id, 0]; });
  })).then(function (pairs) {
    const counts = {};
    pairs.forEach(function (pair) { if (pair[1] > 0) counts[pair[0]] = pair[1]; });
    return counts;
  });
}).catch(function () { return {}; });

site.logHref = function (id) { return "/log/#" + encodeURIComponent(id); };
site.logLabel = function (n) { return "기록 " + n; };

// 프로젝트 카드 버튼 줄 끝에 "기록 n"
window.devlogCounts.then(function (counts) {
  document.querySelectorAll(".project-card[data-project]").forEach(function (card) {
    const id = card.getAttribute("data-project");
    if (!counts[id] || card.querySelector(".btn-log")) return;
    let actions = card.querySelector(".card-actions");
    if (!actions) { actions = site.el("div", "card-actions"); card.appendChild(actions); }
    const a = site.el("a", "btn-link btn-log", site.logLabel(counts[id]));
    a.href = site.logHref(id);
    a.setAttribute("aria-label", (card.querySelector(".project-open") || card).textContent.trim() + " 개발 기록 " + counts[id] + "개");
    actions.appendChild(a);
  });
});


// ===== Blog: data/posts.json 을 읽어 카드로 표시 =====
// posts.json 형식: [{ "title": "...", "date": "YYYY-MM-DD", "summary": "...", "url": "https://...", "draft": true(선택) }]
// "draft": true 인 글은 Blog 화면과 About Me 모두에서 제외, "example": true 인 글은 Blog 화면에만 표시
// "content": ["문단", "## 소제목", ...] 이 있으면 카드를 눌렀을 때 팝업으로 내용 표시, 없으면 url을 새 탭으로
// "tag": "제빵" | "카페" → 카드 위 칩 (태그별 색) + 목록 위 태그 필터(전체 n / 제빵 n / 카페 n),
// "entries": [{ date, name, address?, photos?: ["/blog/img/a.jpg", ...] (첫 장이 대표), memo, example? }]
// "cover": ["사진 경로", ...] (최대 3, 큰 칸·작은 칸·작은 칸 순, 관리자가 고름) → 모자란 칸은 자동(최신순)
//   → 카드 위 사진 콜라주(기록 날짜 최신순 큰 1 + 작은 2, 나머지 "+n", 사진 없으면 태그 색 + 아이콘), "기록 n개/곳 · 사진 n장", "최근: 이름 · 날짜"
//   → 팝업: 사진 모아 보기 줄(누르면 그 기록 카드로 스크롤 + 강조) + 기록 4개 이상이면 날짜순/이름순 + 기록 카드
// 제목의 "(진행 중)"은 화면에서만 빼고 "기록 중" 배지로 (데이터는 그대로)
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

  // ----- 공통 도우미 -----
  // 기록 하나의 사진 경로들 (photos: 여러 장, 첫 장이 대표 / photo: 한 장, 예전 형식)
  function photoSrcs(item) {
    return (Array.isArray(item.photos) ? item.photos : [item.photo]).filter(function (v) {
      return typeof v === "string" && (/^https?:\/\//.test(v.trim()) || v.trim().charAt(0) === "/");
    }).map(function (v) { return v.trim(); });
  }

  // 기록: 이름 있는 것만, 날짜 최신순 (같은 날짜는 적은 순서 유지)
  function sortedEntries(post) {
    return (Array.isArray(post.entries) ? post.entries : [])
      .filter(function (item) { return item && item.name; })
      .map(function (item, i) { return { item: item, i: i }; })
      .sort(function (a, b) {
        const c = String(b.item.date || "").localeCompare(String(a.item.date || ""));
        return c || a.i - b.i;
      })
      .map(function (x) { return x.item; });
  }

  // 글의 모든 사진 (기록 날짜 최신순): [{ src, entry }]
  function postPhotos(post) {
    const out = [];
    sortedEntries(post).forEach(function (item) {
      photoSrcs(item).forEach(function (src) { out.push({ src: src, entry: item }); });
    });
    return out;
  }

  // 콜라주에 쓸 사진 (최대 3장): cover(관리자가 고른 순서)를 먼저, 모자라면 최신순 자동으로 채움(중복 없이)
  function featuredPhotos(post) {
    const photos = postPhotos(post);
    const picked = [];
    (Array.isArray(post.cover) ? post.cover : []).forEach(function (src) {
      const hit = photos.find(function (ph) { return ph.src === src; });
      if (hit && picked.indexOf(hit) === -1 && picked.length < 3) picked.push(hit);
    });
    photos.forEach(function (ph) {
      if (picked.length < 3 && !picked.some(function (x) { return x.src === ph.src; })) picked.push(ph);
    });
    return picked;
  }

  // 제목의 "(진행 중)"은 화면에서만 빼고 "기록 중" 배지로 (데이터는 그대로)
  function titleInfo(post) {
    const title = String(post.title || "");
    const ongoing = /진행\s*중/.test(title);
    const clean = title.replace(/\s*[(\[（]\s*진행\s*중\s*[)\]）]\s*/g, " ").trim();
    return { text: clean || title, ongoing: ongoing };
  }

  // "기록 7곳 · 사진 12장" (카페는 곳, 그 외는 개)
  function statsText(post, short) {
    const entries = sortedEntries(post);
    const photos = postPhotos(post).length;
    if (short) return "기록 " + entries.length + " · 사진 " + photos;
    return "기록 " + entries.length + (post.tag === "카페" ? "곳" : "개") + " · 사진 " + photos + "장";
  }

  function chip(className, text) {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = text;
    return span;
  }

  const reduceMotion = function () {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  };

  // 최근 글 미리보기 (카드 전체가 #blog 링크이므로 안에는 링크를 넣지 않음)
  // 사진이 있으면 사진 1장 + 제목 + "기록 n · 사진 n", 없으면 날짜 + 제목 + 요약
  function renderLatest(post) {
    if (!latestEl) return;
    latestEl.replaceChildren();
    const photos = featuredPhotos(post);   // cover 첫 장 우선
    const info = titleInfo(post);
    if (photos.length) {
      const box = document.createElement("div");
      box.className = "latest-photo";
      box.appendChild(entryImg(photos[0].src, String(photos[0].entry.name).trim() + " 사진"));
      latestEl.appendChild(box);
    } else if (post.date) {
      const time = document.createElement("time");
      time.dateTime = post.date;
      time.textContent = formatDate(post.date);
      latestEl.appendChild(time);
    }
    const h3 = document.createElement("h3");
    h3.textContent = info.text;
    if (info.ongoing) h3.append(" ", chip("post-badge", "기록 중"));
    latestEl.appendChild(h3);
    if (photos.length || sortedEntries(post).length) {
      latestEl.appendChild(chip("latest-stats", statsText(post, true)));
    } else if (post.summary) {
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
    const info = titleInfo(post);
    postDlg.querySelector(".popup-title").textContent = info.text;
    const time = postDlg.querySelector(".post-popup-date");
    time.textContent = post.date ? formatDate(post.date) : "";
    time.dateTime = post.date || "";
    const body = postDlg.querySelector(".post-popup-content");
    body.replaceChildren();
    if (info.ongoing || post.tag) {
      const chips = document.createElement("p");
      chips.className = "post-chips";
      if (post.tag) chips.appendChild(chip("post-tag" + (TAG_CLASS[post.tag] ? " " + TAG_CLASS[post.tag] : ""), post.tag));
      if (info.ongoing) chips.appendChild(chip("post-badge", "기록 중"));
      body.appendChild(chips);
    }
    (Array.isArray(post.content) ? post.content : []).forEach(function (line) {
      const text = String(line);
      const el = document.createElement(text.indexOf("## ") === 0 ? "h3" : "p");
      el.textContent = text.indexOf("## ") === 0 ? text.slice(3) : text;
      body.appendChild(el);
    });
    const entries = sortedEntries(post);
    if (entries.length) body.appendChild(renderEntryView(post, entries));
    const more = postDlg.querySelector(".post-popup-more");
    const okUrl = typeof post.url === "string" && /^https?:\/\//.test(post.url);
    more.hidden = !okUrl;
    if (okUrl) more.querySelector("a").href = post.url;
    document.body.classList.add("popup-lock");
    postDlg.showModal();
    postDlg.querySelector(".popup-body").scrollTop = 0;
    postDlg.querySelector(".popup-close").focus();
  }

  // 팝업 안: 사진 모아 보기 줄 + (기록 4개 이상) 정렬 버튼 + 기록 카드 목록
  function renderEntryView(post, entries) {
    const wrap = document.createElement("div");
    wrap.className = "entry-view";
    let rows = new Map();   // 기록 → 화면의 카드 (정렬하면 다시 만듦)

    // 사진 모아 보기: 누르면 그 기록 카드로 스크롤 + 잠깐 강조
    const photos = postPhotos(post);
    if (photos.length) {
      const strip = document.createElement("div");
      strip.className = "post-thumbs";
      strip.setAttribute("role", "group");
      strip.setAttribute("aria-label", "사진 모아 보기 " + photos.length + "장");
      const count = new Map();
      photos.forEach(function (ph) {
        const n = (count.get(ph.entry) || 0) + 1;
        count.set(ph.entry, n);
        const b = document.createElement("button");
        b.type = "button";
        b.className = "post-thumb";
        b.setAttribute("aria-label", String(ph.entry.name).trim() + " 사진" + (n > 1 ? " " + n : "") + " · 기록으로 이동");
        b.appendChild(entryImg(ph.src, ""));
        b.addEventListener("click", function () { focusEntry(rows.get(ph.entry)); });
        strip.appendChild(b);
      });
      wrap.appendChild(strip);
    }

    const listBox = document.createElement("div");
    function draw(mode) {
      const list = mode === "name"
        ? entries.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "ko"); })
        : entries;
      const built = renderEntries(list);
      rows = built.rows;
      listBox.replaceChildren(built.list);
    }

    // 정렬: 날짜순(기본, 최신순) / 이름순
    if (entries.length >= 4) {
      const group = document.createElement("div");
      group.className = "jr-filters entry-sort";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "기록 정렬");
      const buttons = [["date", "날짜순"], ["name", "이름순"]].map(function (s) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "jr-filter";
        b.textContent = s[1];
        b.setAttribute("aria-pressed", s[0] === "date" ? "true" : "false");
        b.addEventListener("click", function () {
          buttons.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
          draw(s[0]);
        });
        group.appendChild(b);
        return b;
      });
      wrap.appendChild(group);
    }
    draw("date");
    wrap.appendChild(listBox);
    return wrap;
  }

  // 기록 카드로 스크롤 + 잠깐 강조 (reduced-motion이면 바로 이동, 강조만)
  function focusEntry(li) {
    if (!li) return;
    li.scrollIntoView({ block: "start", behavior: reduceMotion() ? "auto" : "smooth" });
    li.classList.remove("is-flash");
    void li.offsetWidth;
    li.classList.add("is-flash");
    setTimeout(function () { li.classList.remove("is-flash"); }, 2000);
  }

  // ----- 글 안의 기록 카드 (날짜 / 이름 / 사진 / 한 줄 메모) -----
  function renderEntries(entries) {
    const list = document.createElement("ul");
    list.className = "entry-list";
    const rows = new Map();
    entries.forEach(function (item) {
      const li = document.createElement("li");
      li.className = "entry";
      rows.set(item, li);

      const srcs = photoSrcs(item);
      const photo = document.createElement(srcs.length ? "button" : "div");
      photo.className = "entry-photo";
      if (srcs.length) {
        photo.type = "button";
        photo.setAttribute("aria-label", item.name + " 사진 크게 보기");
        photo.appendChild(entryImg(srcs[0], item.name + " 사진"));
        photo.addEventListener("click", function () { zoom(srcs[0], item.name + " 사진"); });
      } else {
        photo.classList.add("is-empty");
        photo.textContent = "사진 준비 중";
      }
      li.appendChild(photo);

      const info = document.createElement("div");
      info.className = "entry-info";
      const top = document.createElement("p");
      top.className = "entry-top";
      if (item.date) {
        const time = document.createElement("time");
        time.dateTime = item.date;
        time.textContent = formatDate(item.date);
        top.appendChild(time);
      }
      if (item.example) top.appendChild(chip("entry-example", "예시"));
      info.appendChild(top);

      const name = document.createElement("h3");
      name.className = "entry-name";
      name.textContent = item.name;
      info.appendChild(name);

      if (item.address) {
        const addr = document.createElement("p");
        addr.className = "entry-address";
        addr.textContent = item.address;
        info.appendChild(addr);
      }

      if (item.memo) {
        const memo = document.createElement("p");
        memo.className = "entry-memo";
        memo.textContent = item.memo;
        info.appendChild(memo);
      }
      if (srcs.length > 1) {
        const more = document.createElement("div");
        more.className = "entry-thumbs";
        srcs.slice(1).forEach(function (src, i) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "entry-thumb";
          b.setAttribute("aria-label", item.name + " 사진 " + (i + 2) + " 크게 보기");
          b.appendChild(entryImg(src, ""));
          b.addEventListener("click", function () { zoom(src, item.name + " 사진"); });
          more.appendChild(b);
        });
        info.appendChild(more);
      }
      li.appendChild(info);
      list.appendChild(li);
    });
    return { list: list, rows: rows };
  }

  function entryImg(src, alt) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = alt;
    img.loading = "lazy";
    img.decoding = "async";
    return img;
  }

  // 사진 크게 보기: 프로젝트 팝업의 라이트박스(#img-lightbox)를 같이 씀
  function zoom(src, alt) {
    if (typeof window.openLightbox === "function") window.openLightbox(src, alt);
    else window.open(src, "_blank", "noopener");
  }

  // 글 태그 → 칩 색 구분용 클래스
  const TAG_CLASS = { "제빵": "post-tag-bake", "카페": "post-tag-cafe" };

  // "2026-12-01" → "2026.12.01"
  function formatDate(value) {
    return String(value).replace(/-/g, ".");
  }

  // 팝업으로 열 내용(문단 또는 항목 카드)이 있는 글
  function hasBody(post) {
    return (Array.isArray(post.content) && post.content.length > 0) ||
      (Array.isArray(post.entries) && post.entries.length > 0);
  }

  // ----- 글 카드: 사진 콜라주(큰 1 + 작은 2, 나머지는 "+n") + 태그·제목·기록 수·최근 기록 -----
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    "카페": "M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h2a2.5 2.5 0 0 1 0 5h-2M8 4v2M11 3v3M14 4v2",
    "제빵": "M4 12a8 5 0 0 1 16 0v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM9 10l1 3M12 9.5v3.5M15 10l-1 3",
    "": "M4 7h3l2-2h6l2 2h3v12H4zM12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7"
  };

  function icon(tag) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "collage-icon");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", ICONS[tag] || ICONS[""]);
    svg.appendChild(path);
    return svg;
  }

  function collage(post) {
    const photos = postPhotos(post);       // "+n"은 전체 사진 수 기준
    const box = document.createElement("div");
    const tagClass = post.tag === "카페" ? " is-cafe" : post.tag === "제빵" ? " is-bake" : "";
    if (!photos.length) {
      box.className = "post-collage is-empty" + tagClass;
      box.appendChild(icon(post.tag));
      return box;
    }
    const shown = featuredPhotos(post);
    box.className = "post-collage n-" + shown.length + tagClass;
    shown.forEach(function (ph, i) {
      const cell = document.createElement("div");
      cell.className = "collage-cell";
      cell.appendChild(entryImg(ph.src, String(ph.entry.name).trim() + " 사진"));
      if (i === shown.length - 1 && photos.length > shown.length) {
        const more = chip("collage-more", "+" + (photos.length - shown.length));
        more.setAttribute("aria-label", "사진 " + (photos.length - shown.length) + "장 더");
        cell.appendChild(more);
      }
      box.appendChild(cell);
    });
    return box;
  }

  function renderPosts(posts) {
    if (!listEl) return;
    const ul = document.createElement("ul");
    const items = [];
    posts.forEach(function (post) {
      const li = document.createElement("li");
      li.dataset.tag = post.tag || "";
      const article = document.createElement("article");
      article.className = "post post-card";
      const entries = sortedEntries(post);
      const info = titleInfo(post);

      article.appendChild(collage(post));
      const body = document.createElement("div");
      body.className = "post-body";

      // 태그 칩 · 기록 중 · 예시
      if (post.tag || info.ongoing || post.example) {
        const chips = document.createElement("p");
        chips.className = "post-chips";
        if (post.tag) chips.appendChild(chip("post-tag" + (TAG_CLASS[post.tag] ? " " + TAG_CLASS[post.tag] : ""), post.tag));
        if (info.ongoing) chips.appendChild(chip("post-badge", "기록 중"));
        if (post.example) chips.appendChild(chip("post-tag", "예시"));
        body.appendChild(chips);
      }

      const h3 = document.createElement("h3");
      if (hasBody(post)) {
        // 내용이 있는 글: 카드를 누르면 팝업
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "post-open";
        btn.textContent = info.text;
        btn.setAttribute("aria-haspopup", "dialog");
        btn.addEventListener("click", function () { openPost(post, btn); });
        h3.appendChild(btn);
      } else {
        const a = document.createElement("a");
        a.href = post.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.className = "post-open";
        a.textContent = info.text;
        h3.appendChild(a);
      }
      body.appendChild(h3);

      if (entries.length) {
        const stats = document.createElement("p");
        stats.className = "post-stats";
        stats.textContent = statsText(post);
        body.appendChild(stats);
        const last = entries[0];
        const recent = document.createElement("p");
        recent.className = "post-recent muted";
        recent.textContent = "최근: " + String(last.name).trim() + (last.date ? " · " + formatDate(last.date) : "");
        body.appendChild(recent);
      } else {
        if (post.date) {
          const time = document.createElement("time");
          time.dateTime = post.date;
          time.textContent = formatDate(post.date);
          body.appendChild(time);
        }
        if (post.summary) {
          const p = document.createElement("p");
          p.textContent = post.summary;
          body.appendChild(p);
        }
      }

      article.appendChild(body);
      li.appendChild(article);
      ul.appendChild(li);
      items.push(li);
    });

    // 태그 필터: 전체 n / 제빵 n / 카페 n (posts.json의 tag에서 자동)
    const tags = [];
    posts.forEach(function (p) { if (p.tag && tags.indexOf(p.tag) === -1) tags.push(p.tag); });
    const parts = [];
    if (tags.length) {
      const group = document.createElement("div");
      group.className = "jr-filters blog-filters";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "태그별로 보기");
      const options = [["", "전체", posts.length]].concat(tags.map(function (t) {
        return [t, t, posts.filter(function (p) { return p.tag === t; }).length];
      }));
      const buttons = options.map(function (o) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "jr-filter";
        b.textContent = o[1] + " " + o[2];
        b.setAttribute("aria-pressed", o[0] === "" ? "true" : "false");
        b.addEventListener("click", function () {
          buttons.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
          items.forEach(function (li) { li.hidden = o[0] !== "" && li.dataset.tag !== o[0]; });
        });
        group.appendChild(b);
        return b;
      });
      parts.push(group);
    }
    parts.push(ul);
    listEl.replaceChildren.apply(listEl, parts);
  }

  window.siteData.then(function (data) {
    if (!data.posts) {
      showMessage(EMPTY_TEXT);
      return;
    }
    // 제목과 http(s) 링크(또는 본문)가 있고 draft가 아닌 글만 사용, 최신 날짜가 위로
    const posts = data.posts
      .filter(function (p) {
        if (!p) return false;
        const hasUrl = typeof p.url === "string" && /^https?:\/\//.test(p.url);
        return !p.draft && p.title && (hasUrl || hasBody(p));
      })
      .sort(function (a, b) {
        return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0);
      });

    if (posts.length === 0) {
      showMessage(EMPTY_TEXT);
      return;
    }
    renderPosts(posts);
    // About Me의 Latest Post에는 예시 글을 쓰지 않음 (없으면 카드는 숨김 그대로)
    const real = posts.filter(function (p) { return !p.example; });
    if (real.length) {
      renderLatest(real[0]);
      showLatestCard();
    }
  }).catch(function (error) {
    console.error("블로그 글 목록을 그리지 못했습니다:", error);
    showMessage(EMPTY_TEXT);
  });
})();


// ===== Journey: data/journey.json → 타임라인 + 필터(전체 / 경력 / 교육 / 자격증) =====
// kind: work(경력) · education(교육) · certification(자격증) · etc(맨 아래 '기타', 필터는 자격증에 포함)
(function () {
  const list = document.getElementById("journey-list");
  const buttons = Array.from(document.querySelectorAll(".jr-filter"));
  if (!list) return;

  const KINDS = {
    work: { filter: "work", cls: "jr-work jr-lg", label: "경력" },
    education: { filter: "edu", cls: "jr-edu jr-sm", label: "교육" },
    certification: { filter: "cert", cls: "jr-cert jr-line", label: "자격증" },
    etc: { filter: "cert", cls: "jr-cert jr-line jr-etc", label: "자격증 · 기타" }
  };
  const el = site.el;

  function period(item) {
    if (item.kind === "certification" || item.kind === "etc") return site.dot(item.start);
    return site.dot(item.start) + " – " + (item.end ? site.dot(item.end) : "현재");
  }

  function titleWithBadge(text, badge) {
    const h3 = el("h3", "card-title", text);
    if (badge) {
      h3.append(" ");
      h3.appendChild(el("span", "jr-badge", badge));
    }
    return h3;
  }

  function details(list) {
    if (!Array.isArray(list) || !list.length) return null;
    // [{ heading, items }] → 소제목이 있는 격자, ["…"] → 목록 하나
    if (typeof list[0] === "object") {
      const grid = el("div", list.length === 4 ? "detail-grid detail-grid-2" : "detail-grid");  // 4묶음은 2×2
      list.forEach(function (group) {
        const box = el("div", "detail");
        if (group.heading) box.appendChild(el("h4", "", group.heading));
        const ul = el("ul");
        (group.items || []).forEach(function (t) { ul.appendChild(el("li", "", t)); });
        box.appendChild(ul);
        grid.appendChild(box);
      });
      return grid;
    }
    const box = el("div", "detail");
    const ul = el("ul");
    list.forEach(function (t) { ul.appendChild(el("li", "", t)); });
    box.appendChild(ul);
    return box;
  }

  function item(entry) {
    const kind = KINDS[entry.kind] || KINDS.etc;
    const li = el("li", "tl-item jr-item " + kind.cls);
    li.setAttribute("data-kind", kind.filter);

    const date = el("div", "tl-date");
    date.appendChild(el("span", "", period(entry)));
    if (entry.kind === "work") {
      date.appendChild(el("span", "muted", [site.duration(site.months(entry)), entry.location].filter(Boolean).join(" · ")));
    }
    li.appendChild(date);

    let card;
    if (entry.kind === "work") {
      const intern = entry.employment === "intern";
      card = el("article", entry.employment === "full-time" ? "card jr-featured" : "card");
      card.appendChild(el("p", "label", intern ? "경력 · 인턴" : "경력"));
      card.appendChild(titleWithBadge([entry.org, entry.title].filter(Boolean).join(" · "), entry.badge));
      if (entry.summary) card.appendChild(el("p", "muted", entry.summary));
      const d = details(entry.details);
      if (d) card.appendChild(d);
      if (entry.badges && entry.badges.length) card.appendChild(site.badges(entry.badges));
    } else if (entry.kind === "education") {
      card = el("article", "card card-sm");
      card.appendChild(el("p", "label", kind.label));
      card.appendChild(titleWithBadge(entry.title, entry.badge || entry.status));
      if (entry.summary) card.appendChild(el("p", "muted", entry.summary));
    } else {
      card = el("article", "card card-line");
      card.appendChild(el("p", "label", kind.label));
      card.appendChild(titleWithBadge(entry.title, entry.badge || entry.status));
      card.appendChild(el("span", "muted", [entry.start ? site.dot(entry.start) : "", entry.org].filter(Boolean).join(" · ")));
    }
    li.appendChild(card);
    return li;
  }

  function apply(filter) {
    buttons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-filter") === filter));
    });
    list.querySelectorAll(":scope > li[data-kind]").forEach(function (li) {
      li.hidden = filter !== "all" && li.getAttribute("data-kind") !== filter;
    });
  }

  buttons.forEach(function (b) {
    b.addEventListener("click", function () { apply(b.getAttribute("data-filter")); });
  });

  window.siteData.then(function (data) {
    if (!data.journey) {
      site.message(list, "경력·교육 정보를 불러오지 못했어요. 잠시 후 다시 들러 주세요.");
      return;
    }
    const newest = function (a, b) { return site.sortKey(b.start) < site.sortKey(a.start) ? -1 : 1; };
    const main = data.journey.filter(function (j) { return j && j.kind !== "etc"; }).sort(newest);
    const etc = data.journey.filter(function (j) { return j && j.kind === "etc"; }).sort(newest);

    const frag = document.createDocumentFragment();
    main.forEach(function (j) { frag.appendChild(item(j)); });
    if (etc.length) {
      const divider = el("li", "jr-divider");
      divider.setAttribute("data-kind", "cert");
      divider.setAttribute("aria-hidden", "true");
      divider.appendChild(el("span", "", "기타"));
      frag.appendChild(divider);
      etc.forEach(function (j) { frag.appendChild(item(j)); });
    }
    list.replaceChildren(frag);
    apply("all");
  }).catch(function (error) {
    console.error("Journey를 그리지 못했습니다:", error);
    site.message(list, "경력·교육 정보를 불러오지 못했어요. 잠시 후 다시 들러 주세요.");
  });
})();


// ===== Skills & Projects: 보유 기술 칩 + 로드맵 + 프로젝트 카드 + 기술 필터 =====
// - 칩: data/skills.json. 점 ● = journey.json 경력의 "skills", ○ = projects.json의 "tags"에 그 키가 있을 때 (지어내지 않고 데이터로만)
// - 칩을 누르면 그 기술 키를 tags에 가진 프로젝트 카드만, 로드맵은 해당 막대만 진하게
(function () {
  const rowsEl = document.getElementById("skill-rows");
  const roadmapEl = document.getElementById("roadmap");
  const listEl = document.getElementById("project-list");
  const allBtn = document.querySelector(".tf-all");
  const note = document.querySelector(".tf-note");
  const el = site.el;
  const FAIL = "프로젝트 정보를 불러오지 못했어요. 잠시 후 다시 들러 주세요.";

  // ----- 보유 기술 칩 -----
  function renderSkills(skills, workKeys, projKeys) {
    const frag = document.createDocumentFragment();
    skills.forEach(function (group) {
      if (!group || !Array.isArray(group.skills)) return;
      const row = el("div", "tf-row");
      row.appendChild(el("p", "label tf-label", group.category || ""));
      const chips = el("div", "tf-chips");
      group.skills.forEach(function (s) {
        const btn = el("button", "tf-chip");
        btn.type = "button";
        btn.setAttribute("data-tech", s.key);
        btn.setAttribute("aria-pressed", "false");
        const work = workKeys.has(s.key);
        const proj = projKeys.has(s.key);
        const noteKind = s.note || (work && !proj ? "work" : "");
        if (noteKind) btn.setAttribute("data-note", noteKind);
        if (work || proj) {
          const dots = el("span", "tf-dots");
          if (work) dots.appendChild(dot("work"));
          if (proj) dots.appendChild(dot("proj"));
          btn.appendChild(dots);
        }
        btn.append(s.label || s.key);
        if (work || proj) {
          const where = [work ? "실무 경력" : "", proj ? "개인 프로젝트" : ""].filter(Boolean).join(", ");
          btn.appendChild(el("span", "sr-only", " (" + where + ")"));
        }
        chips.appendChild(btn);
      });
      row.appendChild(chips);
      frag.appendChild(row);
    });
    rowsEl.replaceChildren(frag);
  }

  function dot(kind) {
    const d = el("span", "tf-dot tf-dot-" + kind);
    d.setAttribute("aria-hidden", "true");
    return d;
  }

  // ----- 로드맵 (월 단위) -----
  function renderRoadmap(projects) {
    const dated = projects.filter(function (p) { return !isNaN(site.monthNo(p.start)); });
    if (!roadmapEl || !dated.length) return;
    const now = site.thisMonthNo();
    const first = Math.min.apply(null, dated.map(function (p) { return site.monthNo(p.start); }));
    const lastEnd = Math.max.apply(null, dated.map(function (p) {
      return p.end ? site.monthNo(p.end) : site.monthNo(p.start);
    }));
    const last = Math.max(now, lastEnd) + 2;
    const count = last - first + 1;

    const axis = el("div", "rm-axis");
    axis.setAttribute("aria-hidden", "true");
    for (let n = first; n <= last; n++) {
      const y = Math.floor(n / 12);
      const m = (n % 12) + 1;
      const span = el("span", n === now ? "now-month" : "");
      span.setAttribute("data-month", y + "-" + String(m).padStart(2, "0"));
      span.appendChild(el("em", "", n === first || m === 1 ? String(y) : ""));
      span.append(m + "월");
      axis.appendChild(span);
    }

    // 날짜를 축 위치(달 단위 소수)로: 일(day)이 있으면 그 달 안의 비율까지 반영
    // 시작은 그날 0시, 끝은 그날 24시 / 일이 없으면 시작은 그 달 1일, 끝은 그 달 말일
    function pos(value, isEnd) {
      const d = site.parse(value);
      const base = d.y * 12 + d.m - 1 - first;
      if (!d.d) return base + (isEnd ? 1 : 0);
      const days = new Date(d.y, d.m, 0).getDate();
      return base + (d.d - (isEnd ? 0 : 1)) / days;
    }
    const today = new Date();
    const todayPos = (now - first) + today.getDate() / new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

    const rows = el("ol", "rm-rows");
    dated.forEach(function (p) {
      const ongoing = !p.end;
      const from = pos(p.start, false);
      const to = ongoing ? Math.max(todayPos, from) : Math.max(pos(p.end, true), from);
      const li = el("li", "rm-row rm-" + (p.color || 1) + (ongoing ? " ongoing" : ""));
      li.style.setProperty("--l", (from / count).toFixed(5));
      li.style.setProperty("--w", ((to - from) / count).toFixed(5));
      li.setAttribute("data-tech", (p.tags || []).join(" "));
      const label = el("p", "rm-label");
      label.appendChild(el("strong", "", p.short || p.title));
      label.appendChild(el("small", "", site.projectPeriod(p)));
      li.appendChild(label);
      const bar = el("span", "rm-bar");
      bar.setAttribute("aria-hidden", "true");
      li.appendChild(bar);
      rows.appendChild(li);
    });

    roadmapEl.style.setProperty("--months", String(count));
    roadmapEl.replaceChildren(axis, rows);
    roadmapEl.hidden = false;
  }

  // ----- 프로젝트 카드 (projects.json 순서대로) -----
  function renderCards(projects) {
    const frag = document.createDocumentFragment();
    projects.forEach(function (p) {
      // rm-N: 로드맵 막대와 같은 색 (카드의 "자세히 보기" 버튼 색)
      const card = el("article", "card project-card rm-" + (p.color || 1));
      card.setAttribute("data-tech", (p.tags || []).join(" "));
      card.setAttribute("data-project", p.id);
      const parts = site.projectParts(p, true);
      card.appendChild(parts.head);
      const h3 = el("h3", "card-title");
      const a = el("a", "project-open", p.title);
      a.href = "#projects/" + encodeURIComponent(p.id);
      a.setAttribute("aria-haspopup", "dialog");
      h3.appendChild(a);
      card.appendChild(h3);
      parts.rest.forEach(function (node) { card.appendChild(node); });
      frag.appendChild(card);
    });
    listEl.replaceChildren(frag);
  }

  // ----- 기술 필터 -----
  let current = null;

  function uses(node, tech) {
    return (node.getAttribute("data-tech") || "").split(" ").indexOf(tech) !== -1;
  }

  function showNote(kind) {
    if (!note) return;
    note.replaceChildren();
    if (kind === "work" || kind === "edu") {
      note.append(kind === "work" ? "실무 경력에서 사용 — " : "교육 과정에서 학습 — ");
      const a = el("a", "", "Journey에서 보기 →");
      a.href = "#journey";
      note.appendChild(a);
    } else if (kind === "pending") {
      note.textContent = "이 기술을 쓴 프로젝트 소개를 준비 중입니다.";
    }
    note.hidden = !kind;
  }

  function apply(tech) {
    const chips = Array.from(document.querySelectorAll(".tf-chip"));
    // 같은 기술 칩(예: Cloud·Data의 DynamoDB)은 함께 선택 표시
    chips.forEach(function (c) {
      c.setAttribute("aria-pressed", String(!!tech && c.getAttribute("data-tech") === tech));
    });
    if (allBtn) allBtn.setAttribute("aria-pressed", String(!tech));

    let matched = 0;
    document.querySelectorAll(".project-list > [data-tech]").forEach(function (card) {
      const show = !tech || uses(card, tech);
      card.hidden = !show;
      if (show) matched += 1;
    });
    document.querySelectorAll(".rm-row[data-tech]").forEach(function (row) {
      row.classList.toggle("is-dim", !!tech && !uses(row, tech));
    });

    if (!tech || matched > 0) {
      showNote(null);
    } else {
      const chip = chips.find(function (c) { return c.getAttribute("data-tech") === tech; });
      showNote(chip ? chip.getAttribute("data-note") || "pending" : null);
    }
  }

  if (rowsEl) {
    rowsEl.addEventListener("click", function (e) {
      const chip = e.target.closest(".tf-chip");
      if (!chip) return;
      const tech = chip.getAttribute("data-tech");
      current = current === tech ? null : tech;  // 다시 누르면 해제
      apply(current);
    });
  }
  if (allBtn) {
    allBtn.addEventListener("click", function () {
      current = null;
      apply(null);
    });
  }

  window.siteData.then(function (data) {
    const projects = (data.projects || []).filter(function (p) { return p && p.id && p.title; });
    const workKeys = new Set();
    (data.journey || []).forEach(function (j) {
      if (j && j.kind === "work") (j.skills || []).forEach(function (k) { workKeys.add(k); });
    });
    const projKeys = new Set();
    projects.forEach(function (p) { (p.tags || []).forEach(function (k) { projKeys.add(k); }); });

    if (rowsEl) {
      if (data.skills) renderSkills(data.skills, workKeys, projKeys);
      else site.message(rowsEl, "기술 목록을 불러오지 못했어요. 잠시 후 다시 들러 주세요.");
    }
    if (!data.projects) {
      if (listEl) site.message(listEl, FAIL);
    } else {
      renderRoadmap(projects);
      if (listEl) {
        if (projects.length) renderCards(projects);
        else site.message(listEl, EMPTY_PROJECTS);
      }
    }
    apply(null);
  }).catch(function (error) {
    console.error("Skills & Projects를 그리지 못했습니다:", error);
    if (listEl) site.message(listEl, FAIL);
  });
})();


// ===== 프로필 문구 (profile.json → 히어로·About) =====
// - HTML에 적힌 문구가 기본값: JS가 꺼져 있거나 profile을 못 불러오면 그대로 보임
// - 값이 있는 항목만 바꿈, 글자는 모두 textContent로
(function () {
  const hero = document.querySelector(".hero-card");
  const about = document.querySelector(".bento-about");

  function setText(selector, value) {
    const node = hero && hero.querySelector(selector);
    if (node && typeof value === "string" && value) node.textContent = value;
  }

  function setLink(kind, href, text) {
    const a = hero && hero.querySelector('[data-profile="' + kind + '"]');
    if (!a || !href) return;
    a.href = href;
    if (text) a.textContent = text;
  }

  window.siteData.then(function (data) {
    const p = data.profile;
    if (!p) return;
    try {
      const nameEl = document.getElementById("profile-name");
      if (nameEl && p.name) {
        const parts = [p.name];
        if (p.nameEn) parts.push(" ", site.el("span", "en-name", p.nameEn));
        nameEl.replaceChildren.apply(nameEl, parts);
      }
      setText(".role", p.role);
      setText(".summary", p.summary);
      if (typeof p.email === "string" && /^[^@\s]+@[^@\s]+$/.test(p.email)) setLink("email", "mailto:" + p.email, p.email);
      if (/^https:\/\//.test(p.linkedin || "")) setLink("linkedin", p.linkedin);
      if (/^https:\/\//.test(p.github || "")) setLink("github", p.github);

      if (about && Array.isArray(p.about) && p.about.length) {
        const title = about.querySelector(".card-title");
        const paras = p.about.filter(function (t) { return typeof t === "string" && t; })
          .map(function (t, i) { return site.el("p", i === 0 ? "" : "muted", t); });
        about.replaceChildren.apply(about, (title ? [title] : []).concat(paras));
      }
    } catch (error) {
      console.error("프로필 문구를 채우지 못했습니다:", error);
    }
  });
})();


// ===== About Me 요약: 다른 화면과 같은 데이터에서 자동 계산 =====
// - 실무 경력: journey.json kind "work" + employment "full-time" 기간 합 (시작·종료월 포함)
// - 프로젝트: projects.json 전체 개수와 short 이름
// - 자격증: kind "certification" (취득 + status "준비 중"), kind "etc"(태권도 등)는 제외
// - Now: 진행 중인 교육·프로젝트(end가 없거나 아직 안 끝남) + "준비 중" 자격증
// - Tech Stack: skills.json의 "highlight" 숫자 순서 / Featured: featured true 중 시작일이 가장 최근
(function () {
  const el = site.el;
  const workEl = document.getElementById("glance-work");
  const projEl = document.getElementById("glance-projects");
  const certEl = document.getElementById("glance-certs");
  const nowEl = document.getElementById("now-list");
  const stackEl = document.getElementById("stack-list");
  const featuredEl = document.getElementById("featured-project");
  const FAIL = "불러오지 못했어요";

  function glance(target, strong, sub) {
    if (!target) return;
    target.replaceChildren();
    if (strong != null) target.appendChild(el("strong", "", strong));
    if (sub) target.appendChild(el("span", "", sub));
  }

  function renderGlance(journey, projects) {
    if (journey) {
      const works = journey.filter(function (j) { return j && j.kind === "work" && j.employment === "full-time"; });
      const months = works.reduce(function (sum, j) { return sum + site.months(j); }, 0);
      glance(workEl, works.length ? site.duration(months) : "-",
        works.map(function (j) { return [j.org, j.area].filter(Boolean).join(" · "); }).join(", "));

      const certs = journey
        .filter(function (j) { return j && j.kind === "certification"; })
        .sort(function (a, b) { return site.sortKey(b.start) < site.sortKey(a.start) ? -1 : 1; });
      if (certEl) {
        const text = el("span", "glance-text");
        certs.forEach(function (j, i) {
          if (i) text.append(" · ");
          text.append(j.status ? j.title + " (" + j.status + ")" : j.title);
          if (j.badge) { text.append(" "); text.appendChild(el("span", "jr-badge", j.badge)); }
        });
        if (!certs.length) text.textContent = "-";
        certEl.replaceChildren(text);
      }
    } else {
      glance(workEl, "-", FAIL);
      if (certEl) certEl.replaceChildren(el("span", "glance-text", "-"), el("span", "", FAIL));
    }

    if (projects && !projects.length) {
      glance(projEl, "-", EMPTY_PROJECTS);  // 모두 숨겼을 때: 0 대신 안내 문구
    } else if (projects) {
      glance(projEl, String(projects.length));
      // 프로젝트 이름은 한 줄에 하나씩 "-" 목록으로
      const list = el("ul", "glance-list");
      projects.forEach(function (p) { list.appendChild(el("li", "", p.short || p.title)); });
      if (projEl && projects.length) projEl.appendChild(list);
    } else {
      glance(projEl, "-", FAIL);
    }
  }

  // 끝이 정해지지 않았으면 "2026.12부터"
  function since(item) {
    return item.end ? site.dot(item.start) + " – " + site.dot(item.end) : site.dot(item.start) + "부터";
  }

  function renderNow(journey, projects, books) {
    if (!nowEl) return;
    if (!journey && !projects) {
      site.message(nowEl, "지금 하고 있는 일을 불러오지 못했어요. 잠시 후 다시 들러 주세요.");
      return;
    }
    const items = [];
    (journey || []).forEach(function (j) {
      if (!j) return;
      if (j.kind === "education" && site.ongoing(j)) {
        items.push({ start: j.start, text: j.title + " " + (j.status || "수강 중"), when: since(j) });
      } else if ((j.kind === "work") && site.ongoing(j)) {
        items.push({ start: j.start, text: [j.org, j.title].filter(Boolean).join(" · "), when: since(j) });
      } else if (j.kind === "certification" && j.status === "준비 중") {
        items.push({ start: j.start || "", text: j.title + " 준비 중", when: j.org || "" });
      }
    });
    (projects || []).forEach(function (p) {
      if (!site.ongoing(p)) return;
      items.push({ start: p.start, text: p.nowText || (p.short || p.title) + " 진행 중", when: since(p) });
    });
    items.sort(function (a, b) { return site.sortKey(a.start) < site.sortKey(b.start) ? -1 : 1; });

    // 읽는 중인 책: "읽는 중: 『책』 외 n권" (없으면 표시 안 함)
    const reading = site.readingBooks(books);
    if (reading.length) {
      items.push({
        text: "읽는 중: 『" + reading[0].title + "』" + (reading.length > 1 ? " 외 " + (reading.length - 1) + "권" : ""),
        when: reading[0].author || "",
      });
    }

    if (!items.length) {
      site.message(nowEl, "지금 진행 중인 항목이 없어요.");
      return;
    }
    nowEl.replaceChildren.apply(nowEl, items.map(function (it) {
      const li = el("li");
      li.appendChild(el("strong", "", it.text));
      if (it.when) li.appendChild(el("span", "muted", it.when));
      return li;
    }));
  }

  function renderStack(skills) {
    if (!stackEl) return;
    if (!skills) {
      site.message(stackEl, "기술 목록을 불러오지 못했어요.");
      return;
    }
    const picked = [];
    const seen = new Set();
    skills.forEach(function (group) {
      if (!group) return;
      if (group.highlight) picked.push({ order: Number(group.highlight), label: group.highlightLabel || group.category });
      (group.skills || []).forEach(function (s) {
        if (s && s.highlight) picked.push({ order: Number(s.highlight), label: s.label });
      });
    });
    picked.sort(function (a, b) { return (a.order || 999) - (b.order || 999); });
    stackEl.replaceChildren.apply(stackEl, picked.filter(function (p) {
      if (seen.has(p.label)) return false;
      seen.add(p.label);
      return true;
    }).map(function (p) { return el("li", "", p.label); }));
  }

  function renderFeatured(projects) {
    if (!featuredEl) return;
    const titleEl = featuredEl.querySelector(".card-title");
    const labelEl = featuredEl.querySelector(".label");
    const old = featuredEl.querySelector(".muted");
    if (old) old.remove();
    if (!projects) {
      titleEl.textContent = "Featured Project";
      titleEl.after(el("p", "muted", "프로젝트 정보를 불러오지 못했어요. 잠시 후 다시 들러 주세요."));
      return;
    }
    const featured = projects
      .filter(function (p) { return p.featured; })
      .sort(function (a, b) { return site.sortKey(b.start) < site.sortKey(a.start) ? -1 : 1; })[0];
    const p = featured || projects[0];
    if (!p) {
      titleEl.textContent = "Featured Project";
      titleEl.after(el("p", "muted", EMPTY_PROJECTS));
      return;
    }
    labelEl.textContent = "Featured Project · " + (p.type === "team" ? "팀" : "개인");
    titleEl.textContent = p.title;
    if (p.summary) titleEl.after(el("p", "muted", p.summary));
    featuredEl.href = "#projects/" + encodeURIComponent(p.id);
    featuredEl.setAttribute("aria-haspopup", "dialog");
  }

  window.siteData.then(function (data) {
    const projects = data.projects ? data.projects.filter(function (p) { return p && p.id && p.title; }) : null;
    [
      function () { renderGlance(data.journey, projects); },
      function () { renderNow(data.journey, projects, data.books); },
      function () { renderStack(data.skills); },
      function () { renderFeatured(projects); }
    ].forEach(function (fn) {
      try { fn(); } catch (error) { console.error("About Me 요약을 그리지 못했습니다:", error); }
    });
  });
})();


// ===== 프로젝트 상세 팝업 =====
// - 주소 #projects/<id>: 그 주소로 바로 들어와도 열리고, 뒤로 가기를 누르면 닫힘
// - detail 페이지가 있으면 fetch해서 <main>만 꺼내 Shadow DOM에 넣음 (상세 페이지 CSS가 본 사이트와 섞이지 않게)
//   이미지·링크 상대 경로는 상세 페이지 위치 기준으로 보정, 탭·사진 확대는 여기서 다시 연결
// - detail이 없으면 projects.json의 요약·기술·기간·링크로 간단히 구성
// - 닫기: ✕ / 바깥 어두운 영역 / Esc, 열려 있는 동안 뒤 화면 스크롤 잠금, Tab은 팝업 안에서만, 닫으면 눌렀던 곳으로 포커스
(function () {
  const dlg = document.getElementById("project-popup");
  const lb = document.getElementById("img-lightbox");
  if (!dlg || typeof dlg.showModal !== "function") return;  // 미지원 브라우저: #projects/<id>는 그냥 Projects 화면

  const titleEl = dlg.querySelector(".popup-title");
  const body = dlg.querySelector(".project-popup-body");
  const newtab = dlg.querySelector(".popup-newtab");
  const logLink = dlg.querySelector(".popup-log");
  let logCounts = {};
  if (window.devlogCounts) window.devlogCounts.then(function (counts) {
    logCounts = counts || {};
    if (currentId && dlg.open) setLogLink(currentId);
  });

  // 팝업 머리의 "기록 n" (공개 글이 있을 때만)
  function setLogLink(id) {
    if (!logLink) return;
    const n = logCounts[id];
    logLink.hidden = !n;
    if (!n) return;
    logLink.href = site.logHref(id);
    logLink.textContent = site.logLabel(n) + " →";
    logLink.setAttribute("aria-label", "개발 기록 " + n + "개 보기");
  }
  const closeBtn = dlg.querySelector(".popup-close");
  const root = document.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const el = site.el;
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';

  let projects = null;
  let currentId = null;
  let opener = null;
  let token = 0;
  let host = null;
  const pages = {};  // 상세 페이지 HTML (한 번 불러오면 다시 받지 않음)

  function hashProjectId() {
    let raw = "";
    try { raw = decodeURIComponent(location.hash.slice(1)); } catch (e) { raw = ""; }
    const m = /^projects\/(.+)$/.exec(raw);
    return m ? m[1] : null;
  }

  // 지금 실제로 포커스가 있는 요소 (Shadow DOM 안까지)
  function deepActive() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  function visible(node) {
    return node.getClientRects().length > 0 && !node.closest("[hidden]");
  }

  function focusables() {
    const out = [];
    dlg.querySelectorAll(FOCUSABLE + ", .detail-host").forEach(function (node) {
      if (node.classList.contains("detail-host")) {
        if (node.shadowRoot) node.shadowRoot.querySelectorAll(FOCUSABLE).forEach(function (n) { if (visible(n)) out.push(n); });
      } else if (visible(node)) {
        out.push(node);
      }
    });
    return out;
  }

  // ----- 열기 / 닫기 -----
  function show(p) {
    currentId = p.id;
    titleEl.textContent = p.title;
    setLogLink(p.id);
    const detailUrl = p.detail ? new URL(p.detail, document.baseURI) : null;
    newtab.hidden = !detailUrl;
    if (detailUrl) newtab.href = detailUrl.pathname;
    dlg.classList.toggle("popup-simple", !detailUrl);

    if (!dlg.open) {
      document.body.classList.add("popup-lock");
      dlg.showModal();
    }
    isShown = true;
    closeBtn.focus();

    if (detailUrl) loadDetail(p, detailUrl);
    else renderSimple(p);
    body.scrollTop = 0;
  }

  function renderSimple(p) {
    token += 1;
    host = null;
    const wrap = el("div", "project-simple");
    const parts = site.projectParts(p);
    wrap.appendChild(parts.head);
    parts.rest.forEach(function (node) { wrap.appendChild(node); });
    body.replaceChildren(wrap);
  }

  function loadDetail(p, url) {
    const my = ++token;
    host = null;
    const loading = el("p", "popup-loading muted", "불러오는 중…");
    loading.setAttribute("role", "status");
    body.replaceChildren(loading);

    const key = url.pathname;
    if (!pages[key]) {
      pages[key] = fetch(url.pathname, { cache: "no-cache" }).then(function (response) {
        if (!response.ok) throw new Error(url.pathname + " 응답 오류: " + response.status);
        return response.text();
      });
      pages[key].catch(function () { delete pages[key]; });  // 실패하면 다음에 다시 시도
    }
    // 블록 JSON(content/details → data/details)이 있으면 그걸로 그리고, 없으면 페이지의 <main> 그대로
    const json = window.DetailRender ? window.DetailRender.load(p.id) : Promise.resolve(null);
    const page = pages[key].catch(function (error) {
      return json.then(function (doc) { if (!doc) throw error; return ""; });  // 페이지는 실패해도 JSON이 있으면 표시 (구성도만 빠짐)
    });
    Promise.all([page, json]).then(function (res) {
      if (my !== token) return;  // 그 사이 다른 프로젝트를 열었으면 버림
      body.replaceChildren(buildDetail(res[0], url, res[1]));
      body.scrollTop = 0;
    }).catch(function (error) {
      if (my !== token) return;
      console.error("상세 페이지를 불러오지 못했습니다:", error);
      const box = el("div", "popup-error");
      box.appendChild(el("p", "", "내용을 불러오지 못했어요"));
      const a = el("a", "", "상세 페이지로 가기 →");
      a.href = url.pathname;
      const more = el("p");
      more.appendChild(a);
      box.appendChild(more);
      body.replaceChildren(box);
    });
  }

  // 상세 페이지의 CSS를 Shadow DOM용으로: :root/html → :host, body → .detail-root
  function scopeCss(css) {
    return css
      .replace(/html\[data-theme=["']?night["']?\]/g, ":host([data-theme=night])")
      .replace(/:root\b/g, ":host")
      .replace(/(^|[{}\s,;])html(?=\s*[{,])/g, "$1:host")
      .replace(/(^|[{}\s,;])body(?=\s*[{,])/g, "$1.detail-root");
  }

  // 본 사이트의 현재 테마(크리스마스·밤) 색을 상세 내용에도 적용 + 팝업에 맞게 여백 조정
  const POPUP_CSS =
    ":host{display:block;--accent:var(--site-accent)!important;--heading:var(--site-heading)!important;" +
    "--text:var(--site-text)!important;--mute:var(--site-muted)!important;--line:var(--site-line)!important;" +
    "--line-strong:var(--site-line-strong)!important;--bg:var(--site-card)!important;--panel:var(--site-card)!important}" +
    ".detail-root{background:transparent}" +
    ".detail-root main{max-width:none;padding:0 28px 32px}" +
    ".detail-root .hero{padding-top:24px}" +
    ".detail-root img{cursor:zoom-in}" +
    "@media (max-width:640px){.detail-root main{padding:0 16px 24px}}";

  function fixUrls(scope, base) {
    scope.querySelectorAll("[src], [href], [poster]").forEach(function (node) {
      ["src", "href", "poster"].forEach(function (attr) {
        const v = node.getAttribute(attr);
        if (v == null || v === "" || v.charAt(0) === "#") return;          // 페이지 안 이동은 그대로 (클릭 시 팝업 안에서 스크롤)
        if (/^(data|mailto|tel|javascript):/i.test(v)) {
          if (/^javascript:/i.test(v)) node.removeAttribute(attr);
          return;
        }
        let u;
        try { u = new URL(v, base); } catch (e) { return; }
        node.setAttribute(attr, u.origin === location.origin ? u.pathname + u.search + u.hash : u.href);
      });
      // 팝업 밖으로 나가는 링크는 새 탭으로 (사진 링크는 아래에서 라이트박스로 처리)
      if (node.tagName === "A" && node.getAttribute("href") && node.getAttribute("href").charAt(0) !== "#") {
        node.target = "_blank";
        node.rel = "noopener";
      }
    });
    scope.querySelectorAll("[srcset]").forEach(function (node) {
      node.setAttribute("srcset", node.getAttribute("srcset").split(",").map(function (part) {
        const bits = part.trim().split(/\s+/);
        try { bits[0] = new URL(bits[0], base).pathname; } catch (e) { /* 그대로 */ }
        return bits.join(" ");
      }).join(", "));
    });
    scope.querySelectorAll("img").forEach(function (img) {
      img.setAttribute("loading", "lazy");
      if (!img.hasAttribute("alt")) img.setAttribute("alt", "");
    });
    scope.querySelectorAll("script").forEach(function (s) { s.remove(); });
  }

  function buildDetail(html, url, json) {
    const doc = new DOMParser().parseFromString(html || "", "text/html");
    const main = json ? window.DetailRender.render(json, { templates: doc }) : doc.querySelector("main");
    if (!main) throw new Error("상세 페이지에 <main>이 없습니다");
    let css = Array.from(doc.querySelectorAll("head style")).map(function (s) { return s.textContent; }).join("\n");
    if (json) css += "\n" + window.DetailRender.CSS;
    fixUrls(main, url.href);

    host = el("div", "detail-host");
    host.setAttribute("data-theme", root.getAttribute("data-theme") || "day");
    const shadow = host.attachShadow({ mode: "open" });
    const style = el("style");
    style.textContent = scopeCss(css) + "\n" + POPUP_CSS;
    const wrap = el("div", "detail-root");
    wrap.appendChild(document.importNode(main, true));
    shadow.append(style, wrap);
    bindDetail(shadow);
    return host;
  }

  function isImage(href) {
    return /\.(webp|png|jpe?g|gif|svg|avif)(\?|#|$)/i.test(href || "");
  }

  // 상세 페이지의 탭, 페이지 안 이동, 사진 크게 보기
  function bindDetail(shadow) {
    shadow.addEventListener("click", function (e) {
      const tab = e.target.closest(".tab");
      if (tab && tab.closest(".tabgroup")) {
        const group = tab.closest(".tabgroup");
        group.querySelectorAll(".tab").forEach(function (t) { t.setAttribute("aria-selected", t === tab ? "true" : "false"); });
        group.querySelectorAll(".panel").forEach(function (panel) { panel.hidden = panel.id !== tab.getAttribute("data-t"); });
        return;
      }
      const a = e.target.closest("a");
      if (a) {
        const href = a.getAttribute("href") || "";
        if (href.charAt(0) === "#") {
          e.preventDefault();
          const target = href.length > 1 ? shadow.getElementById(href.slice(1)) : null;
          if (target) target.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
          return;
        }
        if (isImage(href) && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
          e.preventDefault();
          const img = a.querySelector("img");
          openLightbox(href, img ? img.alt : "");
        }
        return;
      }
      const img = e.target.closest("img");
      if (img) openLightbox(img.currentSrc || img.src, img.alt);
    });
  }

  // 닫은 뒤 정리 (닫는 즉시 실행. close 이벤트는 늦게 올 수 있어 Esc로 닫힌 경우에만 이벤트에서 실행)
  let isShown = false;
  function finish() {
    if (!isShown || dlg.open) return;  // 이미 정리했거나, 그 사이 다시 열렸으면 무시
    isShown = false;
    token += 1;
    currentId = null;
    host = null;
    if (lb && lb.open) lb.close();
    document.body.classList.remove("popup-lock");
    // 주소가 아직 #projects/<id>면 정리: 우리가 추가한 기록이면 뒤로, 직접 들어온 주소면 #projects로 교체
    if (hashProjectId() !== null) {
      if (history.state && history.state.projectPopup) history.back();
      else history.replaceState(history.state, "", "#projects");
    }
    const target = opener && opener.isConnected && visible(opener) ? opener : null;
    opener = null;
    if (target) target.focus();
  }

  function close() {
    if (dlg.open) dlg.close();
    finish();
  }

  dlg.addEventListener("close", finish);  // Esc
  closeBtn.addEventListener("click", close);
  dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });  // 바깥 어두운 영역

  // Tab이 팝업 안에서만 돌게 (Shadow DOM 안 링크·버튼 포함)
  dlg.addEventListener("keydown", function (e) {
    if (e.key !== "Tab") return;
    const list = focusables();
    if (!list.length) return;
    const i = list.indexOf(deepActive());
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      list[list.length - 1].focus();
    } else if (!e.shiftKey && (i === -1 || i === list.length - 1)) {
      e.preventDefault();
      list[0].focus();
    }
  });

  // 밤/낮이 바뀌면 상세 내용 색도 따라감
  new MutationObserver(function () {
    if (host) host.setAttribute("data-theme", root.getAttribute("data-theme") || "day");
  }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

  // ----- 라이트박스 (사진 크게 보기) -----
  let lbReturn = null;
  function openLightbox(src, alt) {
    if (!lb || typeof lb.showModal !== "function") {
      window.open(src, "_blank", "noopener");
      return;
    }
    lbReturn = deepActive();
    const img = lb.querySelector("img");
    img.src = src;
    img.alt = alt || "";
    lb.showModal();
    lb.querySelector(".lightbox-close").focus();
  }
  window.openLightbox = openLightbox;  // Blog 사진도 같은 라이트박스로
  if (lb) {
    lb.addEventListener("click", function (e) {
      if (e.target.tagName !== "IMG") lb.close();  // 사진 바깥·✕ 클릭
    });
    lb.addEventListener("keydown", function (e) {
      if (e.key === "Tab") {  // 버튼 하나뿐이라 포커스를 그대로 유지
        e.preventDefault();
        lb.querySelector(".lightbox-close").focus();
      }
    });
    lb.addEventListener("close", function () {
      lb.querySelector("img").removeAttribute("src");
      if (lbReturn && lbReturn.isConnected) lbReturn.focus();
      lbReturn = null;
    });
  }

  // ----- 주소와 팝업 맞추기 -----
  function sync() {
    if (!projects) return;
    const id = hashProjectId();
    if (id === null) {
      close();
      return;
    }
    const p = projects.find(function (x) { return x.id === id; });
    if (!p) {  // 없는 프로젝트 주소는 Projects 화면으로
      history.replaceState(history.state, "", "#projects");
      close();
      return;
    }
    if (!opener) opener = document.querySelector('#project-list a[href="#projects/' + CSS.escape(encodeURIComponent(id)) + '"]');
    if (currentId !== id || !dlg.open) show(p);
  }

  function openFromClick(id, from) {
    opener = from;
    if (hashProjectId() === id) {
      sync();
      return;
    }
    history.pushState({ projectPopup: true }, "", "#projects/" + encodeURIComponent(id));
    sync();
  }

  // #projects/<id> 링크 (프로젝트 제목, About Me Featured Project): 새 페이지 대신 팝업
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href^="#projects/"]');
    if (a && projects) {
      e.preventDefault();
      let id = a.getAttribute("href").slice("#projects/".length);
      try { id = decodeURIComponent(id); } catch (err) { /* 그대로 */ }
      openFromClick(id, a);
      return;
    }
    // 프로젝트 카드의 빈 곳을 눌러도 열림 (안쪽 링크·버튼·글자 선택은 제외)
    const card = e.target.closest(".project-card");
    if (card && projects && !e.target.closest("a, button") && !String(window.getSelection() || "")) {
      openFromClick(card.getAttribute("data-project"), card.querySelector(".project-open"));
    }
  });

  window.addEventListener("hashchange", sync);

  window.siteData.then(function (data) {
    projects = (data.projects || []).filter(function (p) { return p && p.id && p.title; });
    sync();  // 처음부터 #projects/<id>로 들어온 경우
  });
})();
