# Resume Project Design & Architecture Spec

## 1. Primary Target Files
- `frontend/index.html`
- `frontend/style.css`
- `frontend/script.js` (방문자 수 카운터 + 사이드바 + Blog)
- `frontend/posts.json` (Blog 글 목록)
- `frontend/lab/` (홈랩 포트폴리오 페이지, 자체 디자인)

## 2. Design Concept & Layout Strategy
- **대상:** 인프라·보안 엔지니어 지원자의 이력서 사이트. 내용이 잘 읽히는 것이 최우선
- **Style:** 밝은 배경, 차분하고 단정한 톤
- **Color:** 배경 흰색(`#ffffff`)·사이드바 옅은 회색(`#f6f7f9`), 구분선 `#e4e7ec`, 본문 `#2b3340`, 포인트 색은 파랑(`#1d4ed8`) **하나만** 링크·강조에 사용
- **금지:** 다크 테마, 그라데이션, 글로우, 블러, 과한 애니메이션 (사이드바 열고 닫기 전환 정도만 허용, `prefers-reduced-motion` 존중)
- **Layout:**
  - 왼쪽 고정 사이드바(이름, 직함, 섹션 링크) + 오른쪽 본문에 섹션을 세로로 배치
  - 햄버거 버튼(`aria-label`, `aria-expanded`)으로 사이드바 접기/펴기
    - 데스크톱(861px 이상): 기본 펼침
    - 모바일(860px 이하): 기본 닫힘, 화면 위에 열림. 링크·배경 클릭·Esc로 닫힘
  - 모달·탭 필터는 쓰지 않고 세부 내용은 본문에 펼쳐서 표시

## 3. Sections (순서)
1. 소개 (Hero / About): 정혜빈 (Jung Hyebin) | IT Infrastructure & Security Engineer
2. Skills: Cloud/Infra, OS/Server, Dev/DB 뱃지
3. Experience: 포메이션랩스(3년 10개월 WMS/MES 운영)
4. Projects: 사내 IT 인프라 홈랩(`/lab/index.html` 링크), Cloud Resume Challenge (Beever DR은 주석 처리로 숨김)
5. Blog: `posts.json`의 `{title, date, summary, url}` 목록을 최신순 카드로 표시, 못 불러오면 "아직 작성된 글이 없습니다"
6. Education → Certification → Contact
- 푸터: 방문자 수 `<span id="visitor-count">` (id 변경 금지)

## 4. Technical Requirements
- 순수 HTML/CSS/JS (외부 CSS·JS 프레임워크 금지, Pretendard 웹폰트만 사용)
- 모바일 375px 폭에서 가로 스크롤 없이 표시
- `script.js`의 방문자 수 카운터(`API_URL`, fetch 로직)는 Blog·사이드바 코드와 독립적으로 유지
- 배포: `main`에 push하면 GitHub Actions(`.github/workflows/frontend.yml`)가 `frontend/`를 S3에 sync하고 CloudFront 캐시를 무효화. 새 파일은 반드시 `frontend/` 안에
