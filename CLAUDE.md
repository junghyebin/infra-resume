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
- **Style:** 따뜻하고 다정한 톤. 밝은 배경, 부드러운 색, 살짝 둥근 모서리
- **Color (기본):** 배경 아이보리 `#fffcf7`, 사이드바 베이지 `#f7f1e8`, 구분선 `#ebe2d6`, 본문 `#3d3530`, 포인트 색은 테라코타 `#b4532a` **하나만**
- **금지:** 다크 테마, 화려한 그라데이션, 글로우, 블러, 과한 애니메이션 (`prefers-reduced-motion` 존중)
- **시즌 테마:** `christmas.css` + `<body class="theme-christmas">`로만 켜고 끔. 크림 배경, 차분한 레드 `#a8322d`·그린 `#3f6b4f`, 작은 장식, 아주 옅은 눈 효과(움직임 줄이기 설정 시 숨김). 본문 가독성을 해치지 않을 것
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
- 순수 HTML/CSS/JS (외부 CSS·JS 프레임워크 금지, Pretendard 웹폰트만 사용)
- 모바일 375px 폭에서 가로 스크롤 없이 표시
- `script.js`의 방문자 수 카운터(`API_URL`, fetch 로직)는 다른 코드와 독립적으로 유지하고, 페이지를 처음 열 때 **한 번만** 호출 (화면 전환 때 호출 금지)
- 배포: `main`에 push하면 GitHub Actions(`.github/workflows/frontend.yml`)가 `frontend/`를 S3에 sync하고 CloudFront 캐시를 무효화. 새 파일은 반드시 `frontend/` 안에
