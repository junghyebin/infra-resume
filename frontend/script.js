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
// posts.json 형식: [{ "title": "...", "date": "YYYY-MM-DD", "summary": "...", "url": "https://..." }]
(function () {
  const listEl = document.getElementById("blog-list");
  if (!listEl) return;

  function showMessage(text) {
    listEl.replaceChildren();
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = text;
    listEl.appendChild(p);
  }

  // "2026-12-01" → "2026.12.01"
  function formatDate(value) {
    return String(value).replace(/-/g, ".");
  }

  function renderPosts(posts) {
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

      const h3 = document.createElement("h3");
      const a = document.createElement("a");
      a.href = post.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = post.title;
      h3.appendChild(a);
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

      // 제목과 http(s) 링크가 있는 글만 사용, 최신 날짜가 위로
      const posts = (Array.isArray(data) ? data : [])
        .filter(function (p) {
          return p && p.title && typeof p.url === "string" && /^https?:\/\//.test(p.url);
        })
        .sort(function (a, b) {
          return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0);
        });

      if (posts.length === 0) {
        showMessage("아직 작성된 글이 없습니다.");
        return;
      }
      renderPosts(posts);
    } catch (error) {
      console.error("블로그 글 목록을 불러오지 못했습니다:", error);
      showMessage("아직 작성된 글이 없습니다.");
    }
  }

  loadPosts();
})();