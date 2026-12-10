# Resume Project Design & Architecture Spec

## 1. Primary Target Files
- `frontend/index.html`
- `frontend/style.css` (기본 테마)
- `frontend/christmas.css` (크리스마스 시즌 테마, 분리)
- `frontend/script.js` (방문자 수 카운터 + 화면 전환 + 사이드바 + Blog)
- `frontend/posts.json` (Blog 글 목록)
- `frontend/lab/` (홈랩 포트폴리오 페이지, 자체 디자인)

## 2. Design Concept & Layout Strategy
- **대상:** 인프라·보안 엔지니어 지원자의 이력서 사이트. 내용이 잘 읽히는 것이 최우선, 채용 담당자가 봐도 단정하고 신뢰감 있게
- **팔레트 (낮 / 밤):** 바탕 `#ffffff` / `#121a2b`, 카드(웜화이트) `#fdfbf7` / `#18223a`, 테두리 `#ece7df` / `#26324d`,
  제목 `#15181d` / `#f4f6fb`, 본문 `#2b2f36` / `#dde3ee`, 보조 `#616a76` / `#a5afc4`,
  포인트 소나무 그린 `#1f5f46` / `#7cc4a0` (기본 테마의 유일한 포인트 색)
- **디테일:** 모서리 16px 통일, 그림자는 연하고 넓게(`0 12px 32px -12px`), 글자 계층 이름 2.6rem/800 > 직무 1.15rem/600 그린 > 본문 1rem > 보조 0.875rem
- **레이아웃:**
  - 본문은 사이드바 오른쪽 영역 안에서 가운데 정렬, 최대 폭 920px, 모든 화면 같은 웜화이트 카드 스타일
  - 소개 화면은 큰 히어로 카드 하나(이름·직무·소개·이메일·About)
  - 본문 영역은 `min-height: 100vh` 세로 flex, footer는 `margin-top: auto`로 항상 바닥 (`position: fixed` 금지)
  - 왼쪽 고정 사이드바(메뉴만, 이름·직함은 넣지 않음). 메뉴 호버·현재 메뉴는 둥근 연한 그린 배경
  - 햄버거 버튼(`aria-label`, `aria-expanded`): 데스크톱(861px 이상) 기본 펼침, 모바일 기본 닫힘·화면 위에 열림(링크·배경·Esc로 닫힘)
- **밤 자동 다크 모드:** 방문자 기기 시간 19시~7시면 `<html data-theme="night">`
  - 시간대는 `index.html`의 `<html data-night-start="19" data-night-end="7">` 한 곳에서만 수정
  - `<head>` 인라인 스크립트가 첫 화면 전에 판정, `script.js`가 5분마다·탭 복귀 시 다시 확인. 색은 전부 CSS 변수
- **크리스마스 시즌 테마 (`christmas.css`, `<body class="theme-christmas">`):** "잘 만든 연말 카드 한 장" — 장식은 적게, 한두 개를 크고 정성 있게
  - 추가 색: 베리 레드 `#c2465a` / `#f08a9b`, 골드 `#d9a441`(별에만)
  - 메인 일러스트(눈사람+작은 트리, `<symbol id="xmas-scene">`)를 히어로 카드 오른쪽 위 모서리에 190px로 걸쳐 앉힘. 모바일은 카드 위쪽 가운데 132px
  - 쌓인 눈은 히어로 카드 윗모서리 한 곳에만. 다른 화면은 제목 옆 작은 눈사람(`<symbol id="xmas-snowman">`) 하나, 사이드바에 작은 트리
  - 메뉴 호버·포커스·현재 메뉴에 작은 ❄ 하나. 눈송이 8개
  - 일러스트는 직접 그린 인라인 SVG(둥근 선·플랫한 면, 같은 팔레트 3~4색). 유명 캐릭터 따라 그리기 금지
  - 사이드바 토글 버튼(`aria-pressed`, `aria-label`)으로 켜고 끔, `localStorage("season-theme")`에 기억(기본 켜짐)
  - `prefers-reduced-motion`이면 눈 내림·반짝임·흔들림 정지
- **금지:** 화려한 그라데이션, 흩뿌린 소품, 과한 애니메이션, 외부 CSS·JS 프레임워크, 외부 이미지·폰트 링크 (시스템 글꼴, 그림은 인라인 SVG)
- **화면 전환:** 섹션 하나만 보이는 해시 라우팅(`#home`, `#skills` …), 뒤로/앞으로·직접 진입 지원, 잘못된 해시·예전 `#about`은 `#home`,
  현재 메뉴 `aria-current="page"`, 전환 시 맨 위로 + 제목 포커스. JS가 꺼져 있으면 모든 섹션이 세로로 보임

## 3. Menu (화면) 순서
1. 소개 (`#home`): 정혜빈 (Jung Hyebin) | IT Infrastructure & Security Engineer
2. Skills → Experience → Projects → Education → Certification → Contact
3. `Personal` 묶음 아래 Blog: `posts.json`의 `{title, date, summary, url}` 목록을 최신순 카드로, 링크는 새 탭. 못 불러오면 "아직 작성된 글이 없어요. 곧 첫 글로 찾아올게요!"
- Projects: 사내 IT 인프라 홈랩(`/lab/index.html` 링크), Cloud Resume Challenge (Beever DR은 주석 처리로 숨김)
- 푸터(모든 화면 공통): 방문자 수 `<span id="visitor-count">` (id 변경 금지)

## 4. Technical Requirements
- 순수 HTML/CSS/JS (외부 CSS·JS 프레임워크·외부 폰트 금지)
- 모바일 375px 폭에서 가로 스크롤 없이 표시
- `script.js`의 방문자 수 카운터(`API_URL`, fetch 로직)는 다른 코드와 독립적으로 유지하고, 페이지를 처음 열 때 **한 번만** 호출 (화면 전환 때 호출 금지)
- 배포: `main`에 push하면 GitHub Actions(`.github/workflows/frontend.yml`)가 `frontend/`를 S3에 sync하고 CloudFront 캐시를 무효화. 새 파일은 반드시 `frontend/` 안에
