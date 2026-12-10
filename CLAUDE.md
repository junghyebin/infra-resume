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
- **기본 테마:** 깔끔한 흰색 배경(`#ffffff`), 진한 회색 글자(`#2b3340`), 포인트 색은 파랑(`#1d4ed8`) **하나만**. 경력·프로젝트·학력은 옅은 테두리 카드
- **밤 자동 다크 모드:** 방문자 기기 시간 19시~7시면 `<html data-theme="night">` (차분한 남색 밤하늘, 대비 4.5:1 이상)
  - 시간대는 `index.html`의 `<html data-night-start="19" data-night-end="7">` 한 곳에서만 수정
  - `<head>` 인라인 스크립트가 첫 화면 전에 판정, `script.js`가 5분마다·탭 복귀 시 다시 확인
  - 색은 전부 CSS 변수. 라이트/다크는 변수 값만 바꿔 전환
- **금지:** 화려한 그라데이션, 과한 애니메이션, 외부 CSS·JS 프레임워크, 외부 이미지·폰트 링크 (시스템 글꼴 사용, 그림은 인라인 SVG)
- **크리스마스 시즌 테마 (`christmas.css`, `<body class="theme-christmas">`):** 흰 화면에 눈이 소복이 쌓인 귀여운 겨울 느낌
  - 카드·사이드바 윗모서리 쌓인 눈, 제목 옆 장식볼, 사이드바 리스·트리, 산타(오른쪽 아래), 눈사람(넓은 화면 왼쪽 아래 여백), 눈송이 14개
  - 장식은 `.xmas-only` 인라인 SVG(직접 그린 단순한 그림, 유명 캐릭터 따라 그리기 금지)이며 본문 글자를 가리지 않게 배치
  - 메뉴 오버/포커스/현재 메뉴: 눈송이 아이콘 + 연한 레드 배경 + 레드·그린 사탕지팡이 밑줄
  - 사이드바 토글 버튼(`aria-pressed`, `aria-label`)으로 켜고 끔, `localStorage("season-theme")`에 기억(기본 켜짐)
  - `prefers-reduced-motion`이면 눈 내림·반짝임·흔들림 정지
- **Layout:**
  - 왼쪽 고정 사이드바(메뉴만, 이름·직함은 넣지 않음) + 오른쪽 본문
  - 햄버거 버튼(`aria-label`, `aria-expanded`)으로 사이드바 접기/펴기
    - 데스크톱(861px 이상): 기본 펼침
    - 모바일(860px 이하): 기본 닫힘, 화면 위에 열림. 링크·배경 클릭·Esc로 닫힘
- **화면 전환:** 스크롤 이동이 아니라 섹션 하나만 보이는 화면 방식(해시 라우팅)
  - 주소는 `#home`, `#skills` …, 뒤로/앞으로 가기와 주소 직접 진입 지원
  - 해시가 없거나 잘못되면 `#home`, 예전 `#about`도 `#home`으로
  - 현재 메뉴에 `aria-current="page"` + 강조, 전환 시 맨 위로 이동하고 제목으로 포커스
  - JS가 꺼져 있으면 모든 섹션이 세로로 보임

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
