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
- **레이아웃:** 본문은 사이드바 오른쪽 영역 안에서 가운데 정렬, 최대 폭 1200px, 문단은 최대 70ch
  - 본문 영역 `min-height: 100vh` 세로 flex, footer `margin-top: auto` (항상 바닥, `position: fixed` 금지)
  - 카드 모서리 16px·간격 20px 통일, 같은 줄 카드는 높이 맞춤
  - 태블릿(1100px 이하) 2열, 모바일(640px 이하) 1열, 375px에서 가로 스크롤 없음
- **소개(Home) 벤토 그리드 (6칸):** 히어로(4칸·2줄) | At a glance · Now (각 2칸) / Tech Stack · 대표 프로젝트 · 최근 블로그 글 (각 2칸)
  - 모든 카드 내용은 페이지에 이미 있는 사실만 (경력 3년 10개월, 공개 프로젝트 2, 자격증 1). 근거 없는 숫자 금지
  - 미리보기 카드는 눌렀을 때 `#skills`·`#projects`·`#blog`로 이동, 최근 글은 `posts.json`의 최신 1개
  - 모바일 순서: 히어로 → Now → 나머지
- **다른 화면:** Skills 3열 카드, Experience 타임라인(왼쪽 기간·오른쪽 카드), Projects·Education 2열, Blog 2~3열
- **기본 테마(크리스마스 OFF):** 흰 바탕 `#ffffff`, 흰 카드, 중립 회색 테두리 `#e6e8eb`, 포인트 소나무 그린 `#1f5f46` 하나 (누런 웜톤 금지)
- **타이포:** 본문 Noto Sans KR(400·500·700), 이름·섹션 제목·숫자 Gowun Batang 700, "Merry Christmas" 손글씨만 Dancing Script 600(`text=` 옵션으로 해당 글자만). 모두 Google Fonts, 실패 시 시스템 글꼴
- **밤 자동 다크 모드:** 방문자 기기 시간 19시~7시면 `<html data-theme="night">`
  - 시간대는 `index.html`의 `<html data-night-start="19" data-night-end="7">` 한 곳에서만 수정
  - `<head>` 인라인 스크립트가 첫 화면 전에 판정, `script.js`가 5분마다·탭 복귀 시 다시 확인. 색은 전부 CSS 변수
- **크리스마스 시즌 테마 (`christmas.css`, `<body class="theme-christmas">`):** "한 장의 연말 카드" — 장식은 소개 화면 히어로 카드 한 곳에만 크게
  - 히어로 카드: 딥 그린 `#1F4D3A`(밤 `#163A2C`) 배경에 흰/크림 글자, 직무는 골드 `#E2B861`
  - 카드 윗변 얇은 솔잎 가랜드 + 작은 꼬마전구(부드러운 웜 화이트, 2~4초 불규칙 반짝, 모바일 개수 감소)
  - 오른쪽 위 손그림 오너먼트 3개(크림색 둥근 선, 줄무늬·물방울 무늬), 손글씨 "Merry Christmas" + 작은 골드 반짝이
  - 카드 아래쪽 전체 폭에 눈 덮인 겨울 마을(흐린 솔숲 → 톤온톤 세이지·화이트 집, 창문만 따뜻한 불빛 → 눈 덮인 땅). 낮에는 땅이 페이지와 같은 흰색이라 페이지로 이어짐. 모바일은 집 2채
  - 나머지 화면은 흰 바탕 + 포인트(웜 레드 `#C2473F`, 딥 그린, 골드): 카드 윗변 딥 그린 선(통일), 히어로 옆 카드는 옅은 그린 배경, 섹션 제목 아래 레드 포인트, 그린 뱃지, 메뉴 연한 레드 배경 + 레드 선 + 골드 눈송이
  - 밤에는 창문 불빛·전구 glow가 더 강하게. canvas 눈 28개(모바일 14개)
  - 금지: 만화풍 캐릭터, 서로 다른 그림체 섞기, 흩어진 작은 장식, 누런 웜톤 배경
  - 사이드바 토글 버튼(`aria-pressed`, `aria-label`)으로 켜고 끔, `localStorage("season-theme")`에 기억(기본 켜짐)
  - `prefers-reduced-motion`이면 깜빡임·눈 내림 정지(전구는 켜진 상태, 눈은 정지 화면)
- **금지:** 외부 CSS·JS 프레임워크, 이미지 파일·외부 이미지 링크(그림은 인라인 SVG/CSS), Google Fonts(Noto Sans KR, Gowun Batang, Dancing Script) 외 외부 폰트
- **사이드바:** 메뉴만(이름·직함 없음). 햄버거 버튼(`aria-label`, `aria-expanded`): 데스크톱 기본 펼침, 모바일 기본 닫힘·화면 위에 열림
- **화면 전환:** 섹션 하나만 보이는 해시 라우팅(`#home`, `#skills` …), 뒤로/앞으로·직접 진입 지원, 잘못된 해시·예전 `#about`·`#contact`는 `#home`,
  현재 메뉴 `aria-current="page"`, 전환 시 맨 위로 + 제목 포커스. JS가 꺼져 있으면 모든 섹션이 세로로 보임

## 3. Menu (화면) 순서
1. 소개 (`#home`): 정혜빈 (Jung Hyebin) | IT Infrastructure & Security Engineer (이메일은 히어로 카드에)
2. Skills → Experience → Projects → Education → Certification (Contact 메뉴·화면 없음)
3. `Personal` 묶음 아래 Blog: `posts.json`의 `{title, date, summary, url}` 목록을 최신순 카드로, 링크는 새 탭. 못 불러오면 "아직 작성된 글이 없어요. 곧 첫 글로 찾아올게요!"
- Projects: 사내 IT 인프라 홈랩(`/lab/index.html` 링크), Cloud Resume Challenge (Beever DR은 주석 처리로 숨김)
- 푸터(모든 화면 공통): 방문자 수 `<span id="visitor-count">` (id 변경 금지)

## 4. Technical Requirements
- 순수 HTML/CSS/JS (외부 CSS·JS 프레임워크 금지, 외부 폰트는 Google Fonts의 Noto Sans KR·Gowun Batang·Dancing Script만)
- 모바일 375px 폭에서 가로 스크롤 없이 표시
- `script.js`의 방문자 수 카운터(`API_URL`, fetch 로직)는 다른 코드와 독립적으로 유지하고, 페이지를 처음 열 때 **한 번만** 호출 (화면 전환 때 호출 금지)
- 배포: `main`에 push하면 GitHub Actions(`.github/workflows/frontend.yml`)가 `frontend/`를 S3에 sync하고 CloudFront 캐시를 무효화. 새 파일은 반드시 `frontend/` 안에
