# Resume Project Design & Architecture Spec

## 1. Primary Target Files
- `frontend/index.html`
- `frontend/style.css` (기본 테마)
- `frontend/christmas.css` (크리스마스 시즌 테마, 분리), `frontend/newyear.css` (새해 시즌 테마, 분리)
- `frontend/script.js` (방문자 수 카운터 + 화면 전환 + 사이드바 + 데이터 렌더링 + 프로젝트 팝업 + Blog)
- **콘텐츠 원본 = S3 사이트 버킷 `content/{name}.json`** (`projects`·`journey`·`skills`·`posts`·`profile`·`books`). 관리자만 API로 수정, 방문자는 CloudFront `/content/*.json`을 직접 읽음(Lambda 안 거침)
  - `script.js`가 `content/{name}.json`을 먼저 읽고, 실패하면 `data/{name}.json`으로 대체. 페이지당 한 번만 불러와 `window.siteData`로 공유
  - **seed 후에는 `frontend/data/*.json`을 고쳐도 사이트에 반영되지 않음** (대체용·seed 원본일 뿐). 내용 수정은 관리자 API(편집 화면은 다음 단계)로
  - `profile.json`(새로 추가): `{name, nameEn, role, summary, about[], email, linkedin, github}` → 히어로·About 문구. `index.html`에 적힌 문구가 기본값(JS 꺼짐·못 불러오면 그대로), 히어로 링크는 `data-profile="email|linkedin|github"`
- `frontend/data/` (대체용 사본 + `infra/scripts/seed_content.py`의 원본, 형식은 content/와 같음)
  - `projects.json`: 프로젝트 카드·로드맵·At a glance·Now·Featured (`id, title, short, type, start, end, role?(팀 프로젝트 담당, 카드 제목 아래 "담당" 줄), summary, tags, badges, details, link, featured, detail?, color`). 배열 순서 = 카드·로드맵 순서, `end: null` = 진행 중
  - `journey.json`: Journey 타임라인·실무 경력·자격증 (`kind: work|education|certification|etc`, 경력은 `employment: full-time|intern`, `skills` = 실무 기술 키, `status: "준비 중"` 자격증은 Now·At a glance에 표시)
  - `skills.json`: 보유 기술 칩 (`highlight` 숫자 = Tech Stack 순서, `note: "edu"` 등)
  - `posts.json`: Blog 글 목록
  - `books.json`: Books 독서 기록 (처음엔 `[]`). 책 `{id, title, author, status: reading|done, cadence?: daily|weekly(없으면 daily), start, end?, cover?(/uploads/books/…만), color?(green|navy|burgundy|mustard|plum|slate), memo?(200자), review?(500자), lines: [{date, text(1000자), page?}]}`. 같은 날 문장 여러 개 허용(입력 순 유지)
  - 못 불러오면 해당 카드에만 안내 문구, 나머지 화면은 정상
- **개발 기록(devlog) `frontend/log/`** (`index.html`·`log.css`·`log.js`·`log-admin.js`·`log-theme.js`): 프로젝트별 노션 갤러리식 글 모음, 관리자는 같은 페이지에서 로그인 후 바로 작성
  - 주소 `/log/#<projectId>` = 목록, `/log/#<projectId>/<postId>` = 글, `…/<postId>/edit` = 편집, `#<projectId>/_intro` = 제목·소개 편집 (뒤로/앞으로·직접 진입)
  - 원본(초안 포함) = **비공개 버킷** `infra-resume-logs-junghyebin`의 `logs/<projectId>.json` `{title?, intro[], posts[{id, date(YYYY-MM-DD), title, icon?, cover?(/uploads/logs/…), tags[], summary?, body(마크다운), status: draft|published, updatedAt}]}`
  - 공개본 = 사이트 버킷 `content/logs/<projectId>.json` `{title, intro, tags, posts[{id,date,title,icon?,cover?,tags,summary?,body}]}`: **서버가 원본에서 다시 만듦**(published 글만, status·updatedAt 제거, 바뀌었을 때만 쓰고 그 파일만 무효화). 브라우저가 공개본을 직접 쓰는 길은 없음
  - 태그 고정 목록은 `backend/logs_common.py`의 `TAGS` 한 곳 (설계, DB, 네트워크, 보안, 모니터링, 백업, CI/CD, K8s) → GET 응답·공개본 `tags`로 화면에 전달, 순서 = 색(`.lg-t0~7`)
  - intro 블록 5종: heading{text} · paragraph{text} · callout{icon?, text} · toggle{summary, text?} · list{items}
  - 마크다운은 이것만(`log.js`의 `MD`, createElement로만): `# ## ###`(h2~h4로), 문단(줄바꿈 유지), `**굵게**`, `` `코드` ``, `[글](https:// 또는 /경로)`, `- 목록`, `1. 목록`, `- [ ]`/`- [x]`, `> 박스`(첫 이모지 = 아이콘), ```` ``` ```` 코드블록, `| |` 표, `![설명](경로)`, `:::toggle 제목 … :::`. 규칙에 안 맞는 링크·이미지는 글자 그대로
  - 방문자 수 API는 이 페이지에서 부르지 않음. 색·글꼴은 `/style.css` 변수 공유(`lg-` 클래스만 추가). CSP: connect-src = 'self' + API·Cognito·업로드 S3만
  - 편집 모드: `/admin/`과 같은 Cognito PKCE(같은 앱 클라이언트, 콜백·로그아웃 `https://hyebinjung.com/log/`), 토큰 메모리만·30분·prompt=login, sessionStorage엔 verifier·state·돌아올 해시만. 로그인하면 원본을 받아 초안도 "초안" 배지로 표시
  - 저장(위 막대·편집기, Ctrl+S) = PUT 원본(If-Match, 409면 덮어쓰지 않고 "새로 불러오기", 401이면 저장 못 한 수정 JSON 복사). 저장으로는 status를 못 바꿈(새 글 = draft) → 공개는 "공개하기/공개 취소"(저장 안 된 수정이 있으면 꺼짐, 공개 전 "팀원 개인정보·내부 IP·비밀값 없음" 체크 필수). 공개된 글·소개를 고쳐 저장할 때도 같은 체크
  - 사진: 본문에 끌어다 놓기·붙여넣기·"사진 넣기" → canvas webp 재인코딩(EXIF 제거) → `POST /uploads` folder `logs` → 커서 위치에 `![](경로)`
  - 메인 사이트: `script.js`의 `window.devlogCounts`가 프로젝트마다 공개본을 한 번 읽어 공개 글이 있으면 카드 버튼 줄(`.btn-log`)·팝업 머리(`.popup-log`)에 "기록 n" → `/log/#<id>`
- 관리자 설정 API `GET https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com/settings` (로그인 없음) → `{"hiddenProjects": [...], "seasonTheme": "none"|"christmas"|"newyear", "christmasTheme": bool(예전 화면 호환용)}`, PUT은 `{hiddenProjects, seasonTheme}`만
  - `script.js`의 `loadSiteSettings()`가 페이지를 처음 열 때 **한 번만** 호출 (화면 전환 때 호출 금지, 방문자 수 카운터 코드와 분리)
  - 콘텐츠 JSON과 함께 기다리고, 1.5초 안에 응답 없음·실패 → 기본값 `{"hiddenProjects": [], "seasonTheme": 지난번 기억한 값(season-default), 없으면 "none"}`
  - 결과는 `window.siteData`가 넘겨주는 `data.settings`. 숨긴 프로젝트는 로더에서 `data.projects`에서 빼 둠 → 카드·로드맵·칩 빈 원·At a glance·Now·Featured·팝업에 한꺼번에 반영 (각 화면 코드에서 따로 거르지 말 것)
  - `#projects/<숨긴 id>`로 들어오면 팝업 없이 `#projects`. 모두 숨기면 "곧 새 프로젝트로 찾아올게요" 문구 (`EMPTY_PROJECTS`)
- `frontend/admin/` (관리자 전용 설정 페이지): Cognito Authorization Code + PKCE 로그인, 토큰은 메모리에만(새로고침·Ctrl+F5·페이지 이동 시 로그아웃, sessionStorage엔 PKCE verifier·state만 잠깐, refresh_token 저장 안 함), 로그인 후 `sessionMinutes`(30분) 지나면 자동 로그아웃, 매번 `prompt=login`으로 재입력, `PUT /settings`로 저장. 리다이렉트 주소는 `https://hyebinjung.com/admin/` 하나 (`infra/auth.tf` callback·logout과 일치). 외부 데이터는 textContent로만, CSP·noindex 메타 유지. 푸터 방문자 수 앞의 작은 "Admin" 링크로 연결
- `frontend/lab/`, `crc/`, `minwon/`, `hackathon/`, `ha/` (프로젝트 상세 페이지: 단독으로도 열리고 팝업에도 표시. 삭제 금지)
  - 내용 원본 = `content/details/<프로젝트 id>.json` → 없으면 `data/details/<id>.json` → 둘 다 없으면 페이지에 적힌 원래 `<main>` (원본 `<main>`은 대체용으로 파일에 남김)
  - 형식 `{title, subtitle?, meta?[{label,value}], blocks[]}`, 블록 8종만: heading{level 2|3,text,id?} · paragraph{text} · list{ordered?,items} · table{header,rows} · code{lang?,text} · image{src,alt,caption?} · details{summary,blocks}(1단계) · diagram{name}. 글 꾸밈은 `**굵게**`·`` `코드` ``·`[글](https://… 또는 /경로)`·줄바꿈만
  - `frontend/detail-render.js`가 단독 페이지(`<script … data-detail="<id>" defer>`)와 팝업(`script.js`의 `buildDetail`) 모두 그림. textContent로만, h2마다 섹션 카드(`.case`, id = 목차 링크)
  - diagram의 SVG·HTML 구성도는 각 페이지 `index.html` 끝 `<template id="diagram-<name>">`에 (관리자는 이동·삭제만)
  - `infra/scripts/convert_details.py`: 원래 `<main>` → `data/details/*.json` + 템플릿 갱신, 원본과 블록·글자 수 비교·바뀐 부분 목록 출력 (`--dry-run`)

## 2. Design Concept & Layout Strategy
- **대상:** 인프라·보안 엔지니어 지원자의 이력서 사이트. 내용이 잘 읽히는 것이 최우선, 채용 담당자가 봐도 단정하고 신뢰감 있게
- **레이아웃:** 본문은 사이드바 오른쪽 영역 안에서 가운데 정렬, 최대 폭 1200px, 문단은 최대 70ch(프로젝트 카드는 카드 폭 전체), 모든 글은 `text-wrap: pretty`로 끝 단어 하나만 다음 줄로 내려가지 않게
  - 본문 영역 `min-height: 100vh` 세로 flex, footer `margin-top: auto` (항상 바닥, `position: fixed` 금지)
  - 카드 모서리 16px·간격 20px 통일, 같은 줄 카드는 높이 맞춤
  - 태블릿(1100px 이하) 2열, 모바일(640px 이하) 1열, 375px에서 가로 스크롤 없음
- **About Me(Home) 벤토 그리드 (6칸):** 왼쪽 묶음 `.bento-col-main`(4칸: 히어로 → About → Tech Stack) | 오른쪽 묶음 `.bento-col-side`(2칸: At a glance → Now) / "이 사이트는 이렇게 동작해요"(전체 폭) / Featured Project · Latest Post(각 3칸). 두 묶음은 따로 쌓아 빈칸 없이 높이를 맞추고, 태블릿·모바일에서는 `display: contents`로 풀어 `order` 순서대로
  - 기본 테마 히어로: 옅은 포인트 색 바탕, 이메일만 채운 버튼 (`body:not(.theme-christmas)`)
  - 히어로: MERRY CHRISTMAS·이름·직무·한 줄 소개·Email/LinkedIn/GitHub + 장식만 (수강 중 배지·About 문단 없음)
  - At a glance (데이터에서 자동 계산): 실무 경력 = 정규직 경력 개월 합(가장 크게), 프로젝트 수·이름(한 줄에 하나씩 "-" 목록), 자격증(취득 + "준비 중"). 근거 없는 숫자 금지
  - Now (자동): `end`가 null인 교육·프로젝트("2026.12부터"로 표시) + "준비 중" 자격증
  - 사이트 구성도: HTML/CSS 흐름(페이지·방문자 수는 Terraform 점선 틀 안, 배포 줄) + 방문자 수. 방문자 수는 푸터 `#visitor-count` 값을 MutationObserver로 복사(API 추가 호출 금지)
  - Tech Stack은 `skills.json`의 `highlight` 순서대로, Featured는 `featured: true` 중 시작이 가장 최근인 프로젝트(누르면 팝업)
  - Latest Post: `posts.json`(content/)에서 `draft`·`example`이 아닌 최신 글 1개. 보여줄 글이 없으면 카드 숨김(`hidden`, `.bento.no-post`) → Featured가 전체 폭
  - 태블릿·모바일 순서: 히어로 → At a glance → Now → About → 사이트 구성도 → 나머지
- **다른 화면:** Journey 통합 타임라인(왼쪽 기간·오른쪽 카드), Projects 기술 필터 + 로드맵 + 카드 목록, Blog 3열(태블릿 2열·모바일 1열)
- **기본 테마(크리스마스 OFF):** 흰 바탕 `#ffffff`, 흰 카드, 중립 회색 테두리 `#e6e8eb`, 포인트 맑은 블루 `#3b62c4`(밤 `#93b4ff`) 하나 (누런 웜톤 금지). 로드맵 막대·"자세히 보기"는 프로젝트별 밝은 파스텔(`.rm-1~5`)에 짙은 남색 글자. 포인트 색을 바꾸면 style.css·admin.css·상세 페이지 5개·favicon 3개를 함께
- **타이포:** 단정하고 각진 글꼴만 (귀여운·손글씨 글꼴 금지). 본문·이름 Noto Sans KR(400·500·700), 섹션 제목·숫자 IBM Plex Sans KR(600·700), "MERRY CHRISTMAS"는 자간 넓은 대문자. 모두 Google Fonts, 실패 시 시스템 글꼴
- **밤 자동 다크 모드:** 방문자 기기 시간 19시~7시면 `<html data-theme="night">`
  - 라이트/다크 모드 버튼 `#night-toggle`(글자·아이콘 = 지금 모드, 데스크톱은 사이드바 위 오른쪽, 모바일·접힘이면 햄버거 옆 아이콘): 고른 값은 `localStorage("color-mode")`에 기억하고 시간 판정보다 우선, 자동 판정과 같은 쪽으로 되돌리면 기억을 지워 다시 자동. 상세 페이지·`log-theme.js`도 같은 값을 읽음
  - 하루가 지는 배경(평소·새해 테마, 모든 화면): 낮 흰 바탕 → 밤 2시간 전부터 노을 → 어스름(연보라) → 밤이면 다크 모드, 아침 2시간은 새벽빛이 걷힘. `applyTimeTheme`가 `--sky-warm`·`--sky-violet`·`--sky-dawn`(0~1)을 계산, 그리기는 `style.css`의 `body::before`. 크리스마스 테마는 기존 사진 장면
  - 시각 미리보기: `/?time=1830` (저장 안 됨, `season`과 같이 쓸 수 있음)
  - 시간대는 `index.html`의 `<html data-night-start="19" data-night-end="7">` 한 곳에서만 수정
  - `<head>` 인라인 스크립트가 첫 화면 전에 판정(`data-theme` + 하늘빛 `data-sky`), `script.js`가 5분마다·탭 복귀 시 다시 확인. 색은 전부 CSS 변수
- **크리스마스 시즌 테마 (`christmas.css`, `<body class="theme-christmas">`):** "한 장의 연말 카드" — 장식은 About Me 화면에만 크게
  - About Me 화면 배경: 사진 장면 — 낮 `img/xmas-day.webp`(안개 낀 눈 들판과 숲), 밤 `img/xmas-night.webp`(남색 밤하늘 + 눈 덮인 솔숲과 불빛 마을), 1920×1080 webp(CSS url에 `?v=`). 사진 아래 끝(숲·불빛 마을)을 히어로 카드 바로 아래에 맞춤(`script.js`가 히어로 높이로 `--scene-bottom` 계산, ResizeObserver, 기본 640px) → 위쪽 하늘은 잘려 나감. 폭은 화면 폭(최소 860px, 사진 높이가 --scene-bottom보다 작지 않게), 사진 위에 차분하게 누르는 반투명 막(낮 흰색·밤 남색) + 아래 220px를 페이지 색으로 풀어 줌, 히어로는 카드 틀 없이. 이 화면에선 canvas 눈 숨김(사진 속 눈과 겹쳐 카드 위 점처럼 보여서). 시간대 `html[data-sky]`(dawn = 밤 끝난 뒤 2시간 옅은 분홍빛, day, dusk = 밤 되기 전 2시간 노을빛, night = 밤 사진)를 `::before`(밤 사진)·`::after`(하늘빛, multiply) opacity로 천천히 전환. 낮·새벽·노을은 히어로 글자를 짙은 색으로. SVG 가랜드·마을·오너먼트는 이 화면에서 숨김. 다른 화면은 흰 바탕 그대로 (`.content:has(> #home:not([hidden]))`, JS 꺼지면 히어로 카드 안 그린 배경만)
  - 로드맵 막대 시작점은 기본 테마와 같은 원(색만 테마 막대 색, 제목 위치도 그대로), Journey 점은 네 갈래 별
  - 히어로 카드: 딥 그린 `#1F4D3A`(밤 `#163A2C`) 배경에 흰/크림 글자, 직무는 골드 `#E2B861`
  - 카드 윗변 얇은 솔잎 가랜드 + 작은 꼬마전구(부드러운 웜 화이트, 2~4초 불규칙 반짝, 모바일 개수 감소)
  - 오른쪽 위 손그림 오너먼트 3개(크림색 둥근 선, 줄무늬·물방울 무늬), "MERRY CHRISTMAS" 대문자 문구 + 작은 골드 반짝이
  - 카드 아래쪽 전체 폭에 눈 덮인 겨울 마을(흐린 솔숲 → 톤온톤 세이지·화이트 집, 창문만 따뜻한 불빛 → 눈 덮인 땅). 낮에는 땅이 페이지와 같은 흰색이라 페이지로 이어짐. 모바일은 집 2채
  - 나머지 화면은 흰 바탕 + 포인트(웜 레드 `#C2473F`, 딥 그린, 골드): 카드 윗변 딥 그린 선(통일), 히어로 옆 카드는 옅은 그린 배경, 섹션 제목 아래 레드 포인트, 그린 뱃지, 메뉴 연한 레드 배경 + 레드 선 + 골드 눈송이
  - 집 창문은 낮에는 불 꺼진 유리창, 밤 테마(19~7시)에만 따뜻한 불빛이 켜짐(천천히 전환). 밤에는 전구 glow도 더 강하게. canvas 눈 28개(모바일 14개)
  - 금지: 만화풍 캐릭터, 서로 다른 그림체 섞기, 흩어진 작은 장식, 누런 웜톤 배경
  - 켜고 끄기는 관리자 설정 `seasonTheme`(평소/새해/크리스마스 중 하나)으로만(방문자 개인 선택 없음, 사이드바 토글은 주석 처리). 예전 `localStorage("season-theme")` 값은 무시
  - `<body>`에는 기본으로 `theme-christmas` 클래스가 없음 (JS 꺼짐·설정을 모를 때 = 기본 테마)
  - 받아 온 관리자 설정은 `localStorage("season-default")`에 기억 → `<body>` 바로 아래 인라인 스크립트가 첫 화면 전에 반영(깜빡임 방지). 설정을 받은 뒤 바꿔야 하면 `html.season-switching`으로 0.5초 색 전환(reduced-motion이면 바로)
  - `prefers-reduced-motion`이면 깜빡임·눈 내림 정지(전구는 켜진 상태, 눈은 정지 화면)
- **새해 시즌 테마 (`newyear.css`, `<body class="theme-newyear">`):** "첫 해돋이" — About Me 첫 카드에만 산 너머로 떠오르는 해(`.ny-scene` 인라인 SVG, 처음 한 번 떠오름, reduced-motion이면 정지) + "Happy New Year 연도"(12월엔 다음 해). 포인트 해돋이 코랄 `#c4463a`(다크 `#ffa08a`), 글자 짙은 남색, 나머지 화면은 흰 바탕. 장식은 `.ny-only`
  - 시즌 테마 미리보기: `/?season=newyear|christmas|none` (그 화면에서만, 저장 안 됨, 관리자 설정 탭에 링크)
- **금지:** 외부 CSS·JS 프레임워크, 이미지 파일·외부 이미지 링크(그림은 인라인 SVG/CSS, 예외: 크리스마스 About Me 배경 사진 `frontend/img/xmas-*.webp`), Google Fonts(Noto Sans KR, IBM Plex Sans KR) 외 외부 폰트
- **사이드바:** 메뉴만(이름·직함 없음). 햄버거 버튼(`aria-label`, `aria-expanded`): 데스크톱 기본 펼침, 모바일 기본 닫힘·화면 위에 열림
- **화면 전환:** 섹션 하나만 보이는 해시 라우팅(`#home`, `#skills` …), 뒤로/앞으로·직접 진입 지원, 잘못된 해시·예전 `#about`·`#contact`는 `#home`, `#experience`·`#education`·`#certification`은 `#journey`,
  현재 메뉴 `aria-current="page"`, 전환 시 맨 위로 + 제목 포커스. JS가 꺼져 있으면 모든 섹션이 세로로 보임

## 3. Menu (화면) 순서
1. About Me (`#home`, 메뉴 이름은 영어로 통일): 정혜빈 (Jung Hyebin) | IT Infrastructure & Security Engineer (이메일·LinkedIn·GitHub는 히어로 카드에)
2. **Journey** → Skills & Projects (`#projects`, 별도 Skills·Contact 메뉴·화면 없음, 예전 `#skills`는 `#projects`로)
3. `Personal` 묶음 아래 Blog: `content/posts.json`의 `{title, date, tag?, summary?, content?, entries?, url?, draft?, example?, cover?}` 목록(draft 제외)을 최신순 카드로. `tag`("제빵"·"카페")는 색이 다른 칩(`post-tag-bake`·`post-tag-cafe`), `entries`는 `{date, name, address?, photo, memo, example?}`(별점 없음, 날짜 최신순) 항목 카드(사진 없으면 "사진 준비 중")로 팝업에 표시, 추가는 content/posts.json만 수정(관리자 API). `content`(문단 배열, "## "는 소제목)나 `entries`가 있으면 카드를 눌러 `#post-popup` 팝업으로 읽고, 없으면 `url`을 새 탭으로. `example` 글은 "예시" 표시, About Me Latest Post에서 제외. 못 불러오면 "아직 작성된 글이 없어요. 곧 첫 글로 찾아올게요!"
  - 목록 위 태그 필터 "전체 n / 제빵 n / 카페 n"(`aria-pressed`, Journey 필터 모양, tag에서 자동)
  - 글 카드: 위 사진 콜라주(기록 날짜 최신순 사진 큰 1 + 작은 2, 나머지 마지막 칸 "+n", 2장 1+1, 1장 꽉 채움, 없으면 태그 색 + 작은 아이콘, alt "기록 이름 사진") + 태그 칩·제목·"기록 n개/곳 · 사진 n장"(카페는 곳)·"최근: 이름 · 날짜"
  - 제목에 "(진행 중)"이 있으면 화면에서만 빼고 "기록 중" 배지 (데이터는 그대로)
  - `cover?: [사진 경로]`(최대 3, 순서 = 큰 칸·작은 칸·작은 칸, 그 글 entries 사진만, 중복 금지): 있으면 그 순서로 콜라주, 3장 미만이면 나머지는 자동(최신순, 중복 없이), "+n"은 전체 사진 수 기준. Latest Post 사진도 cover 첫 장 우선
  - 글 팝업: 위에 사진 모아 보기 줄(누르면 그 기록 카드로 스크롤 + 잠깐 강조, reduced-motion이면 강조만), 기록 4개 이상이면 날짜순(기본)/이름순 버튼
  - About Me Latest Post: 사진이 있으면 사진 1장 + 제목 + "기록 n · 사진 n", 없으면 날짜·제목·요약
- **Books (`#books`, `frontend/books.js`, Personal 아래 Blog 다음):** `content/books.json` → 실패 시 `data/books.json`
  - 순서(위→아래): 제목 → 기록 잔디 → 검색칸 → 읽는 중(제목 줄 오른쪽에 필터 전체/읽는 중/다 읽음, 모바일은 제목 아래, 읽는 중이 없으면 "읽은 책" 줄) → 읽은 책
  - "읽는 중": 1권 큰 카드, 2권 이상 2열(모든 카드 높이 같게 `grid-auto-rows: 1fr`, 읽는 중 칸 폭 880px 미만이면 container query로 1열), 최근 문장 남긴 책 순, 접기 없이 모두 표시. 카드 = 표지(2:3, 데스크톱 120px·모바일 88px)·상태 줄 "읽는 중 · n일째"(매주 책은 "매주 읽는 중 · n주째", 월요일 시작, 같은 줄 오른쪽에 주간/최근 칸)·제목·저자·"메모" 라벨 + 작은 회색 메모 + 가장 최근 날짜의 문장들(‹ 1/3 › 넘기기, aria-label, ←/→, 스와이프, 가장 긴 문장 높이로 고정하되 최대 5줄, 더 길면 칸 안 스크롤(↑/↓, 넘기면 맨 위로), reduced-motion이면 애니메이션 없음). 문장 아래 한 줄: 왼쪽 날짜 · p.쪽(글자, 버튼 아님), 오른쪽 ‹ n/m › + "전체 보기"(작은 텍스트 버튼). 카드 안에는 출처 줄 없음. 카드 어디를 눌러도 `#books/<id>` 팝업(제목 button이 키보드용, hover·focus 표시), ‹ ›·"전체 보기"는 각자 동작(stopPropagation), 스와이프 직후·문장 드래그 중엔 열지 않음
  - 카드 상태 줄 오른쪽 작은 잔디(보기 전용, 클릭 없음, 그 책 기준 기록 잔디와 같은 5단계): 매주 책 최근 8주(title "12/8~12/14 · n문장", 이번 주 기록이 없으면 "이번 주 기록 전", 경고 색 없이), 매일 책 최근 7일. 스크린리더는 "최근 8주 중 n주 기록" 한 줄만
  - 기록 잔디(연도별, GitHub contributions 형태, 칸은 보기 전용): 고른 연도의 1월 1일 주~12월 31일 주 전체, 세로 7칸(월~일), 위에 1월~12월, 왼쪽 월·수·금. 오른쪽 연도 버튼 세로 목록(기록 있는 연도 + 올해는 항상, 최신순, 기본 올해, `aria-pressed`, 모바일은 잔디 위 가로 한 줄). 칸 크기는 폭에 맞춰 10~16px·간격 3px(container query), 모자라면 `.heat-wrap` 안에서만 가로 스크롤(처음엔 이번 주가 오른쪽 끝에 보이게). 올해 미래 날짜는 아주 흐리게, 그 해가 아닌 칸은 안 보임. 진하기 = 그날 문장 수(모든 책) 0 / 1 / 2~3 / 4~5 / 6+ (`.lv-0~4`, 색은 테마별 `--heat-0~4`·진한 칸 글자 `--heat-on`: 기본·밤은 style.css, 크리스마스 낮·밤은 christmas.css). 칸 title "2026년 12월 13일 · 문장 3개 · 책 이름". 위 요약 "2026년 · n일 기록 · 문장 n개"(고른 연도 기준, 바꾸면 aria-live) + 오른쪽 범례 "적음 ▢▢▢▢▢ 많음". 칸 grid는 aria-hidden(스크린리더는 요약만)
  - 검색칸은 기록 잔디 아래(6권 미만이면 없음). 필터로 "읽는 중"을 빼면 그 칸은 제목 줄의 필터만 남김(`.is-filtered`)
  - "읽은 책": 2:3 표지 그리드(데스크톱 5열·태블릿 4열·모바일 2열), 제목·문장 수. 표지 사진 없으면 CSS 글자 표지(color 배경 + 제목·저자, 여백은 cqw)
  - 책 팝업 `#book-popup`, 주소 `#books/<id>`(직접 진입·뒤로 가기로 닫힘): 큰 표지·제목·저자·메모·기간·감상(제목·저자는 위에 한 번만) + 이 책 달력(‹ › 월 이동, 처음엔 가장 최근 기록 달, 첫·마지막 기록 달에서 멈춤). 기록 있는 날만 button(aria-pressed, aria-label "12월 13일 문장 3개", 진하기 5단계), 없는 날은 흐린 글자. 매일 책 = 그날, 매주 책 = 그 주(행 전체 강조) 문장만, "전체"(기본)로 날짜별 전체 목록. 문장마다 "날짜 · p.쪽"만. 선택이 바뀌면 aria-live "12월 13일 문장 3개". 팝업 안에서 책을 바꾸면 기록을 쌓지 않음(replaceState), 닫으면 처음 누른 버튼으로 포커스
  - 검색(브라우저 안에서만, API·주소 변화 없음): 기록 칸 아래 검색칸(label·지우기 버튼, 책 6권 미만이면 숨김). 제목·저자·메모·문장을 대소문자·공백 무시, 입력 200ms 뒤 반영. 책이 맞으면 "읽은 책"을 그 책만, 문장이 맞으면 "문장 n개" 결과(문장 + 『제목』·저자 · 날짜(글자), 찾은 부분 `<mark>`를 textContent로, 누르면 그 날짜를 고른 책 팝업), 없으면 "찾는 책이나 문장이 없어요." 필터 전체/읽는 중/다 읽음(`aria-pressed`, Journey 필터 모양)과 함께 적용
  - About Me Now에 "읽는 중: 『책』 외 n권" 자동(없으면 없음). 책이 없으면 "아직 기록한 책이 없어요."
- **Journey (`#journey`):** 경력·교육·자격증을 하나의 세로 타임라인(시작 시점 최신순)으로. 예전 주소 `#experience`·`#education`·`#certification`은 `#journey`로 연결
  - 필터 버튼 전체 / 경력 / 교육 / 자격증 (`aria-pressed`, 기본 "전체")
  - 경력 = 큰 카드(포메이션랩스 가장 강조), 교육 = 작은 카드(KT Cloud는 "수강 중"), 자격증 = 한 줄 카드. 종류별 점 색·라벨로 구분
  - 어학연수(Kaplan 영국·CG 필리핀)는 한 항목으로 묶음, 태권도 4단은 맨 아래 "기타"
- **Skills & Projects (`#projects`):** ① "보유 기술" 카드(분야 라벨 + 기술 칩, 범례 ● 실무 경력 ○ 개인 프로젝트) → ② 월 단위 로드맵(틀 없음) → ③ 프로젝트 카드(한 줄에 하나씩)
  - 칩을 누르면 `data-tech`가 맞는 프로젝트 카드만 표시, 로드맵은 해당 막대만 진하게. 다시 누르거나 "전체"로 해제 (`aria-pressed`)
  - 칩 목록은 실제로 쓴 기술만 (새로 추가 금지). 숙련도 %·별점 금지
  - 칩 앞 점: 채운 원 = 실무 경력(Journey 경력 Tech 목록), 빈 원 = 프로젝트 카드 `data-tech`에 있음, 둘 다면 점 두 개. 근거 없는 기술은 점 없음(분류 지어내지 않기). 색만이 아니라 채움/빈 모양으로 구분
  - 프로젝트에 없는 기술: `data-note="work"` → "실무 경력에서 사용 — Journey에서 보기", `data-note="pending"` → "프로젝트 소개 준비 중", `data-note="edu"` → "교육 과정에서 학습"(Java · Spring)
  - 새 프로젝트는 `content/projects.json`에 추가(관리자 API, `tags`는 `skills.json`의 기술 키만) → 카드·로드맵·칩·About Me에 자동 반영
  - 프로젝트 카드는 모두 같은 구성: 분류·기간, 제목, 한 줄 소개(2줄 이내), 배지, `details` 앞 2줄, "자세히 보기"·링크 버튼. 구성도(`flow`)와 나머지 성과는 팝업에서만
  - 프로젝트 팝업 `<dialog id="project-popup">`: 카드·"자세히 보기"·Featured에서 열림, 주소 `#projects/<id>`(직접 진입·뒤로 가기로 닫힘)
    - `detail`이 있으면 상세 페이지를 fetch해 `main`만 Shadow DOM에 넣음(상대 경로 보정, 사이트 테마 색 적용), 없으면 summary·태그·기간·링크로 간단 팝업
    - ✕·Esc·바깥 클릭으로 닫기, 스크롤 잠금, 포커스 가둠·복귀, 실패 시 "내용을 불러오지 못했어요" + 상세 페이지 링크
    - 이미지는 `#img-lightbox`로 크게 보기. 데스크톱 최대 1240px·높이 94vh(상세 페이지 없는 간단 팝업·Blog 글 팝업은 960px), 모바일 전체 화면, reduced-motion이면 애니메이션 없음
- 푸터(모든 화면 공통): 방문자 수 `<span id="visitor-count">` (id 변경 금지)

## 4. Technical Requirements
- 순수 HTML/CSS/JS (외부 CSS·JS 프레임워크 금지, 외부 폰트는 Google Fonts의 Noto Sans KR·IBM Plex Sans KR만)
- 모바일 375px 폭에서 가로 스크롤 없이 표시
- `script.js`의 방문자 수 카운터(`API_URL`, fetch 로직)는 다른 코드와 독립적으로 유지하고, 페이지를 처음 열 때 **한 번만** 호출 (화면 전환 때 호출 금지)
- CSS·JS를 고치면 `index.html`의 `?v=날짜` 버전을 올릴 것 (브라우저가 예전 파일을 캐시해 새 기능이 안 보이는 문제 방지)
- **폴더 주소:** 주소창에 `index.html`이 보이지 않게 폴더 주소(`/lab/`, `/admin/`)만 사용. 사이트 안 링크·`projects.json`의 `detail`도 `"lab/"`처럼 폴더 주소로 (`index.html` 직접 링크 금지)
  - CloudFront Function `infra/functions/rewrite.js`(viewer-request, `infra/frontend.tf`): `/`로 끝나면 S3에 `index.html` 붙여 요청, `/x`(마지막 부분에 점 없음)와 `/x/index.html`은 `/x/`로 301(쿼리스트링 유지), 확장자 있는 파일·루트 `/`·`/content/`·`/data/`·`/uploads/`는 그대로
  - 새 하위 페이지는 `frontend/<폴더>/index.html`로 만들면 자동으로 `/<폴더>/` 주소가 됨
- 배포: `main`에 push하면 GitHub Actions(`.github/workflows/frontend.yml`)가 `frontend/`를 S3에 sync하고 CloudFront 캐시를 무효화. 새 파일은 반드시 `frontend/` 안에
  - sync 다음 단계에서 `*.html`만 `Cache-Control: no-cache`로 다시 올림 → 브라우저가 HTML을 매번 확인하므로 `?v=`만 올리면 새 CSS·JS 적용 (배포 역할은 PutObject만 있어 S3 안 복사 방식은 안 됨)
  - sync는 `--delete`라서 `--exclude "content/*" --exclude "uploads/*"`를 꼭 유지 (관리자가 고친 내용·올린 사진이 지워지지 않게). GitHub 배포 역할은 content/에 쓰지 않음

## 4-1. 배포 역할 분담
- Terraform = 인프라 설정·권한(직접 plan/apply), GitHub Actions `backend.yml` = Lambda 코드 9개(test → deploy → smoke), `frontend.yml` = `frontend/`, 관리자 페이지 = `content/`·`uploads/`
- `aws_lambda_function`은 모두 `lifecycle { ignore_changes = [filename, source_code_hash] }` → apply로는 코드가 안 바뀜, 코드는 push로. 새 Lambda를 추가하면 backend.yml의 deploy 목록·zip 구성과 `infra/github.tf` 백엔드 역할 Resource에도 추가
- 백엔드 배포 역할은 9개 함수 ARN에 `lambda:UpdateFunctionCode`·`lambda:GetFunction`만 (그래서 `aws lambda wait function-updated-v2` 사용)
- smoke(`pytest -m smoke`)는 방문자 수 API를 1번만 호출 (fixture 공유), 설정 GET·로그인 없는 `PUT /content/projects`·`GET/PUT /logs/lab`·`POST /logs/lab/publish` → 401 확인
- 자세한 내용: `infra/README.md`

## 5. Content API (관리자 전용, `infra/content.tf` + `backend/`)
- 모든 경로에 기존 JWT 검사기(`aws_apigatewayv2_authorizer.admin`). Lambda는 기능별 분리·최소 권한, python3.13·arm64, 로그 보존(쓰기 30일·읽기 7일)
  - `GET /content/{name}` (`content_get_admin.py`): `{name, etag, content}` + `ETag` 헤더. 권한 content/* GetObject
  - `PUT /content/{name}` (`content_put.py`): `If-Match` 필수(없으면 400), 현재 ETag와 다르면 409(+ S3 조건부 쓰기 IfMatch), 500KB 초과 413, 검증 실패 400. 저장 `application/json`·`Cache-Control: no-cache`, `/content/{name}.json`만 무효화. 권한 content/* Get·Put + 이 배포 CreateInvalidation
  - `POST /uploads` (`uploads_presign.py`): `{folder: blog|projects|books, contentType: image/jpeg|image/webp}` → presigned POST, `uploads/{folder}/{UUID}.{jpg|webp}`, 1B~5MB, 5분. 권한 uploads/* PutObject. 사이트 버킷 CORS는 사이트 주소의 POST만
  - name은 `projects|journey|skills|posts|profile|books` 또는 `details-<프로젝트 id>`(→ `content/details/<id>.json`, id는 S3 projects.json에 있어야 함)만(그 외 400). details·books(`CREATABLE`)는 파일이 없을 때 `If-Match: *`로 새로 만들 수 있음(S3 IfNoneMatch). 라우트·IAM은 그대로(`content/*`가 포함) PUT·POST는 라우트별 스로틀링 초당 1건(`backend.tf` stage `route_settings`)
  - 감사 로그: `{by: username, file, etag, at}`를 CloudWatch에 출력
- 검증(`backend/content_common.py`, 표준 라이브러리만, seed 스크립트도 같이 씀): 허용된 키만, posts `cover`는 최대 3개·중복 금지·그 글 기록 사진만, 짧은 문구 200자·문단 2000자, 날짜 `YYYY-MM`/`YYYY-MM-DD`, 링크 `https://`만(프로젝트 링크는 사이트 안 파일 `/폴더/파일.pdf` 등도 허용), 이미지 `/blog/img/`·`/lab/img/`·`/uploads/(blog|projects)/` + 안전한 파일명, `id`는 `[a-z0-9-]` 1~40자·중복 금지, `detail`은 `lab/` 형태만, projects `tags`는 현재 S3 `content/skills.json` 키만, skills에서 프로젝트가 쓰는 키 삭제 금지, 파일 500KB
  - details 블록: 종류별 허용 키만, 블록 합계 300개, 접기 안 접기 금지, 문단 안 링크는 https:// 또는 `/경로`(`..` 금지), table 행 칸 수 = 머리글 칸 수, code 10000자, image는 위 이미지 규칙 + alt 필수, diagram name은 id 형식
  - 데이터 형식에 키를 새로 추가하면 `content_common.py`의 허용 키와 `tests/test_content.py`도 함께 고칠 것
- 사이트 버킷: 버전 관리 켜짐, 이전 버전 90일 뒤 삭제
- 관리자 편집 화면 (`frontend/admin/`): 탭 = 설정 / 프로필 / 프로젝트 / Journey / 기술 / Blog / Books / 상세 페이지
  - Books 탭: 책 카드(제목·저자 필수, 메모, 상태, 주기 매일/매주, 시작·끝, 표지 업로드 folder `books`, 글자 표지 색, 감상, 문장 목록). 상태를 "다 읽음"으로 바꾸면 끝 날짜 = 오늘 + 감상 칸 포커스. 맨 위 "오늘 문장 추가": 읽는 중인 책만(마지막에 쓴 책 기본, 매주 책은 "(매주)"), 문장 칸 여러 개("+ 문장 더", 칸 안 빈 줄로도 나눔, 칸마다 쪽), 고른 책 메모 바로 수정 → 오늘 날짜로 추가하고 바로 저장. books.json이 없으면(404) 빈 목록으로 시작해 `If-Match: *`로 만듦
  - 상세 페이지 탭: 프로젝트를 고르거나 프로젝트 카드의 "상세 페이지 편집"(저장된 프로젝트만, `AdminApp.selectTab`) → `details-<id>` 불러오기. 없으면(404) 빈 문서로 시작해 `If-Match: *`로 새로 만듦
  - 제목·작은 머리글·머리 정보(meta) + 본문 블록: 종류 골라 위치(맨 끝/맨 앞/n번 뒤)에 추가, 위·아래, 삭제. 표는 행·열 추가/삭제·행 이동, 사진은 업로드(folder `projects`, alt 필수), 구성도(diagram)는 이동·삭제만(새로 추가 불가), 접기 안에는 접기 추가 불가
  - 파일: `admin.js`(로그인·세션·탭·설정 탭, `window.AdminApp`으로만 연결 — 토큰은 넘기지 않고 `authFetch`가 대신 붙임), `editor.js`(편집 폼), `validate.js`(검증 규칙), `admin.css`. 스크립트 순서 validate → admin → editor
  - **`validate.js`는 `backend/content_common.py`를 그대로 옮긴 것** (규칙·메시지 동일). 한쪽을 고치면 다른 쪽도 함께. 폼 스키마(`editor.js`의 `SCHEMAS`)도 같은 키만 사용, 규칙을 새로 만들지 말 것
  - 각 탭은 `GET /content/{name}` → ETag 기억 → 저장 시 `If-Match`. 저장 버튼은 탭마다 하나(바뀐 게 없으면 비활성, "저장 안 됨" 표시), 저장 안 한 채 탭 이동·페이지 이탈·로그아웃 시 확인
  - 응답: 200 "저장했어요"(+`cacheInvalidated: false`면 "몇 분 뒤 반영"), 400 오류 경로(`projects[2].link[1].href: …`)를 해당 칸 옆에, 409 "다른 곳에서 먼저 저장됐어요" + 새로 불러오기(덮어쓰지 않음), 401 로그인 화면(저장 못 한 수정 JSON 복사 버튼), 413 파일이 너무 큼
  - 목록은 카드(추가·삭제 확인·위/아래), 선택값은 select, tags·Journey skills는 저장된 skills.json 키 중에서만, 문단 배열은 textarea 한 줄 = 한 항목, 탭마다 "고급: JSON 직접 편집"(적용 전 같은 규칙으로 검사)
  - Blog 글 카드 맨 위 "대표 사진"(`renderCover`): 그 글 사진 썸네일을 누른 순서대로 ①②③(aria-pressed, 4번째는 "대표 사진은 3장까지예요"), 콜라주 모양 미리보기, "자동으로 되돌리기"(cover 삭제), 기록 사진마다 "대표로" 버튼. 기록에서 사진을 빼면 cover에서도 자동으로 빠짐
  - 사진(Blog entries의 photos/photo): canvas로 긴 변 1600px 이하 webp(0.82, 안 되면 jpeg)로 다시 그려 EXIF·GPS 제거 → `POST /uploads` → S3 presigned POST(XHR 진행 표시) → `/uploads/...` 경로를 칸에 넣음. 저장해야 반영
  - CSP: connect-src·form-action에 업로드용 `https://infra-resume-junghyebin.s3.ap-northeast-2.amazonaws.com`만, img-src에 미리보기용 `blob:`만 추가. 그 외 넓히지 말 것
  - 입력값은 textContent/value로만(innerHTML 금지), 375px에서 가로 스크롤 없음
- 처음 옮기기: `python infra/scripts/seed_content.py` (data/details/*.json 포함, 없는 파일만, `--force`일 때만 덮어씀, `--dry-run` 확인)
- 테스트: `pytest -m "not smoke"` (moto로 content_put 검증·409·400, uploads_presign 조건, `tests/test_logs.py` = devlog 검증·401·409·초안이 공개본에 안 들어감·공개 취소 시 빠짐)

## 6. Devlog API (`infra/logs.tf` + `backend/logs_*.py`)
- 모두 JWT 검사기 + Lambda 안에서도 claims 없으면 401. python3.13·arm64, 로그 보존 쓰기 30일·읽기 7일
  - `GET /logs/{projectId}` (`logs_get.py`): `{projectId, etag, content, tags}`, 없으면 404(+tags) → 화면은 빈 문서로 시작해 `If-Match: *`. 권한 비공개 logs/* GetObject만
  - `PUT /logs/{projectId}` (`logs_put.py`): If-Match 필수, 다르면 409(+S3 조건부 쓰기), 1MB 초과 413, 검증 실패 400. status는 이전 값 유지(새 글 draft), 바뀐 글만 updatedAt. 저장 후 공개본 다시 만들기
  - `POST /logs/{projectId}/publish` (`logs_publish.py`): `{postId, publish: bool}` + If-Match → 그 글 status만 바꿔 저장 → 공개본 다시 만들기
  - put·publish 권한: 비공개 logs/* Get·Put, 사이트 content/logs/* Get·Put, content/projects.json Get(projectId 확인), 이 배포 CreateInvalidation. PUT·POST 라우트 스로틀 초당 1
- 검증(`logs_common.py`): projectId는 S3 projects.json의 id만, 허용 키만, 본문 2만 자·요약 300자, 링크 https:// 또는 `/경로`(`..`·`//` 금지), 이미지 `/uploads/logs/` 또는 사이트 안 이미지 경로, 커버 `/uploads/logs/`만, 태그는 TAGS만(중복 금지), 코드 안 글은 검사 안 함
