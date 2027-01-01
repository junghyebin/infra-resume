/*
 * 관리자 페이지 — 로그인·탭·설정 탭 (콘텐츠 편집 폼은 editor.js, 검증 규칙은 validate.js)
 * - 로그인: OAuth 2.0 Authorization Code + PKCE (Cognito Hosted UI)
 * - 설정 조회: GET /settings (로그인 불필요), 저장: PUT /settings (access_token 필요)
 * - editor.js와는 window.AdminApp 으로만 연결 (토큰은 넘기지 않고 authFetch로 대신 요청)
 *
 * 아래 값은 모두 브라우저에 공개돼도 되는 값이에요.
 * 앱 클라이언트는 비밀키 없는 공개 클라이언트라 코드에 비밀번호·비밀키가 없고,
 * 실제 권한 검사는 API Gateway의 JWT 검사기가 서버에서 해요.
 *
 * 세션
 * - 토큰은 메모리(변수)에만 보관 → 새로고침·Ctrl+F5·탭 닫기·다른 페이지로 이동하면 로그인이 풀림
 * - sessionStorage에는 Cognito에 다녀오는 동안 필요한 PKCE verifier·state만 잠깐 저장 (돌아오면 바로 삭제)
 * - 로그인 후 CONFIG.sessionMinutes(30분)가 지나면 자동 로그아웃 (토큰 만료가 더 빠르면 그 시각)
 * - 로그인할 때마다 prompt=login 으로 Cognito에서 비밀번호·MFA를 다시 입력
 */
"use strict";

(() => {
  const CONFIG = {
    cognitoDomain: "https://hyebinjung-admin.auth.ap-northeast-2.amazoncognito.com",
    clientId: "nnsd7viu2q752ceregmsqsa18",
    redirectUri: "https://hyebinjung.com/admin/",
    scope: "openid email",
    apiBase: "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com",
    settingsUrl: "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com/settings",
    projectsUrls: ["/content/projects.json", "/data/projects.json"],  // 앞에서부터 시도
    sessionMinutes: 30,  // 다시 로그인해야 하는 시간 (분)
  };

  const KEYS = {
    verifier: "admin.pkce_verifier",
    state: "admin.oauth_state",
  };
  // 예전 버전이 sessionStorage에 남겼을 수 있는 토큰 키 (보이면 지움)
  const LEGACY_KEYS = ["admin.access_token", "admin.id_token", "admin.expires_at"];

  // 로그인 세션: 메모리에만 { access, idToken, expiresAt }
  let session = null;
  let leaving = false;
  let sessionTimer = 0;

  /* ---------- sessionStorage (탭을 닫으면 사라짐, 접근 실패해도 페이지는 동작) ---------- */
  const store = {
    get(key) {
      try { return sessionStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { sessionStorage.setItem(key, value); return true; } catch { return false; }
    },
    remove(key) {
      try { sessionStorage.removeItem(key); } catch { /* 무시 */ }
    },
  };

  function clearAll() {
    session = null;
    clearInterval(sessionTimer);
    Object.values(KEYS).concat(LEGACY_KEYS).forEach((key) => store.remove(key));
  }

  /* ---------- 화면 요소 ---------- */
  const $ = (id) => document.getElementById(id);
  const el = {
    title: $("page-title"),
    account: $("account"),
    email: $("account-email"),
    sessionLeft: $("session-left"),
    logoutBtn: $("logout-btn"),
    loginView: $("login-view"),
    loginBtn: $("login-btn"),
    loginStatus: $("login-status"),
    copyUnsaved: $("copy-unsaved"),
    unsavedBox: $("unsaved-box"),
    appView: $("app-view"),
    tabButtons: Array.from(document.querySelectorAll("[role=tab][data-tab]")),
    tabPanels: Array.from(document.querySelectorAll("[role=tabpanel]")),
    settingsDirty: $("settings-dirty"),
    seasonInputs: Array.from(document.querySelectorAll("input[name=season]")),
    projectsMessage: $("projects-message"),
    projectList: $("project-list"),
    saveBtn: $("save-btn"),
    saveStatus: $("save-status"),
  };

  function setStatus(node, text, kind) {
    node.textContent = text;
    node.classList.toggle("is-ok", kind === "ok");
    node.classList.toggle("is-error", kind === "error");
  }

  /* ---------- PKCE 도우미 ---------- */
  function base64url(bytes) {
    let binary = "";
    bytes.forEach((b) => { binary += String.fromCharCode(b); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function randomString(byteLength) {
    return base64url(crypto.getRandomValues(new Uint8Array(byteLength)));
  }

  async function sha256Challenge(verifier) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return base64url(new Uint8Array(digest));
  }

  /* ---------- 로그인 ---------- */
  async function startLogin() {
    // sessionStorage는 주소(origin)마다 따로라서, 돌아올 주소와 같은 곳에서 시작해야 함 (예: www → 기본 주소)
    const redirectOrigin = new URL(CONFIG.redirectUri).origin;
    if (location.origin !== redirectOrigin) {
      location.assign(CONFIG.redirectUri);
      return;
    }

    el.loginBtn.disabled = true;
    try {
      const verifier = randomString(64);
      const state = randomString(32);
      const challenge = await sha256Challenge(verifier);

      if (!store.set(KEYS.verifier, verifier) || !store.set(KEYS.state, state)) {
        throw new Error("storage");
      }

      const params = new URLSearchParams({
        response_type: "code",
        client_id: CONFIG.clientId,
        redirect_uri: CONFIG.redirectUri,
        scope: CONFIG.scope,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        prompt: "login",  // Cognito 로그인 쿠키가 남아 있어도 다시 입력
      });
      location.assign(`${CONFIG.cognitoDomain}/oauth2/authorize?${params}`);
    } catch {
      el.loginBtn.disabled = false;
      setStatus(el.loginStatus, "로그인을 시작하지 못했어요. 브라우저 저장소가 막혀 있지 않은지 확인해 주세요.", "error");
    }
  }

  function cleanUrl() {
    history.replaceState(null, "", location.pathname + location.hash);
  }

  // Cognito에서 돌아왔을 때 (?code&state 또는 ?error)
  async function handleRedirect(params) {
    const code = params.get("code");
    const returnedState = params.get("state");
    const savedState = store.get(KEYS.state);
    const verifier = store.get(KEYS.verifier);

    // 한 번 쓴 값은 바로 지우고, 주소창에서도 code/state 제거
    store.remove(KEYS.state);
    store.remove(KEYS.verifier);
    cleanUrl();

    if (!savedState || !verifier || returnedState !== savedState) {
      setStatus(el.loginStatus, "로그인 요청을 확인할 수 없어요. 다시 로그인해 주세요.", "error");
      return false;
    }

    try {
      const res = await fetch(`${CONFIG.cognitoDomain}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: CONFIG.clientId,
          code,
          redirect_uri: CONFIG.redirectUri,
          code_verifier: verifier,
        }),
      });
      if (!res.ok) throw new Error(`token ${res.status}`);

      const data = await res.json();
      if (!data.access_token || !data.id_token) throw new Error("token missing");

      // 토큰은 메모리에만, refresh_token은 받아도 버림
      const tokenMs = (Number(data.expires_in) || 3600) * 1000;
      const sessionMs = CONFIG.sessionMinutes * 60 * 1000;
      session = {
        access: data.access_token,
        idToken: data.id_token,
        expiresAt: Date.now() + Math.min(tokenMs, sessionMs),
      };
      return true;
    } catch {
      setStatus(el.loginStatus, "로그인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.", "error");
      return false;
    }
  }

  function getSession() {
    if (!session || Date.now() >= session.expiresAt) {
      session = null;
      return null;
    }
    return session;
  }

  // 남은 시간 표시 + 시간이 다 되면 자동 로그아웃 (15초마다 확인)
  function updateSessionLeft() {
    if (!getSession()) {
      clearAll();
      showLogin(`로그인 후 ${CONFIG.sessionMinutes}분이 지나 자동으로 로그아웃됐어요. 다시 로그인해 주세요.`);
      return;
    }
    const minutes = Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 60000));
    el.sessionLeft.textContent = `${minutes}분 후 자동 로그아웃`;
  }

  function startSessionTimer() {
    clearInterval(sessionTimer);
    updateSessionLeft();
    sessionTimer = setInterval(updateSessionLeft, 15000);
  }

  // id_token에서 이메일만 꺼냄. 화면 표시용일 뿐이며 서명 검증은 하지 않음 (검증은 API Gateway가 함)
  function emailFromIdToken(idToken) {
    try {
      const payload = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
      const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
      const claims = JSON.parse(new TextDecoder().decode(bytes));
      return typeof claims.email === "string" ? claims.email : "";
    } catch {
      return "";
    }
  }

  function logout() {
    if (anyDirty() && !window.confirm("저장하지 않은 수정이 있어요. 그래도 로그아웃할까요?")) return;
    leaving = true;  // 이미 물어봤으니 페이지 떠날 때 다시 묻지 않음
    clearAll();
    const params = new URLSearchParams({
      client_id: CONFIG.clientId,
      logout_uri: CONFIG.redirectUri,
    });
    location.assign(`${CONFIG.cognitoDomain}/logout?${params}`);
  }

  /* ---------- 탭 ---------- */
  // 탭마다 { isDirty(), onShow(), exportUnsaved() } — 설정 탭은 여기서, 콘텐츠 탭은 editor.js가 등록
  const tabs = new Map();
  let currentTab = "settings";

  function anyDirty() {
    return Array.from(tabs.values()).some((t) => t.isDirty && t.isDirty());
  }

  function refreshDirty() {
    el.tabButtons.forEach((button) => {
      const t = tabs.get(button.dataset.tab);
      const mark = button.querySelector(".tab-dirty");
      if (mark) mark.hidden = !(t && t.isDirty && t.isDirty());
    });
  }

  // 이동했으면 true (같은 탭이면 그대로 true, 확인 창에서 취소하면 false)
  function selectTab(name, focus) {
    if (name === currentTab) return true;
    const cur = tabs.get(currentTab);
    if (cur && cur.isDirty && cur.isDirty()
      && !window.confirm("이 탭에 저장하지 않은 수정이 있어요. 다른 탭으로 이동할까요?\n(수정 내용은 이 탭에 그대로 남아 있어요)")) {
      return false;
    }
    currentTab = name;
    el.tabButtons.forEach((button) => {
      const on = button.dataset.tab === name;
      button.setAttribute("aria-selected", String(on));
      button.tabIndex = on ? 0 : -1;
      if (on && focus) button.focus();
    });
    el.tabPanels.forEach((panel) => { panel.hidden = panel.id !== `tab-${name}`; });
    const next = tabs.get(name);
    if (next && next.onShow) next.onShow();
    return true;
  }

  function bindTabs() {
    el.tabButtons.forEach((button, index) => {
      button.addEventListener("click", () => selectTab(button.dataset.tab, false));
      button.addEventListener("keydown", (e) => {
        let to = null;
        if (e.key === "ArrowRight") to = (index + 1) % el.tabButtons.length;
        else if (e.key === "ArrowLeft") to = (index - 1 + el.tabButtons.length) % el.tabButtons.length;
        else if (e.key === "Home") to = 0;
        else if (e.key === "End") to = el.tabButtons.length - 1;
        if (to === null) return;
        e.preventDefault();
        selectTab(el.tabButtons[to].dataset.tab, true);
      });
    });
  }

  /* ---------- 로그인 화면: 저장 못 한 수정 복사 ---------- */
  function unsavedJson() {
    const out = {};
    tabs.forEach((t, name) => {
      if (t.isDirty && t.isDirty() && t.exportUnsaved) out[name] = t.exportUnsaved();
    });
    return JSON.stringify(out, null, 2);
  }

  async function copyUnsaved() {
    const text = unsavedJson();
    try {
      await navigator.clipboard.writeText(text);
      setStatus(el.loginStatus, "저장하지 못한 수정 내용을 복사했어요. 다시 로그인한 뒤 '고급: JSON 직접 편집'에 붙여 넣을 수 있어요.", "ok");
    } catch {
      el.unsavedBox.value = text;
      el.unsavedBox.hidden = false;
      el.unsavedBox.select();
      setStatus(el.loginStatus, "자동 복사가 안 돼서 아래 칸에 표시했어요. 직접 복사해 주세요.", "error");
    }
  }

  /* ---------- 화면 전환 ---------- */
  function showLogin(message) {
    clearInterval(sessionTimer);
    el.appView.hidden = true;
    el.account.hidden = true;
    el.loginView.hidden = false;
    el.loginBtn.disabled = false;
    el.copyUnsaved.hidden = !anyDirty();
    el.title.textContent = "사이트 관리";
    if (message) setStatus(el.loginStatus, message, "error");
  }

  function showSettings(session) {
    el.loginView.hidden = true;
    el.copyUnsaved.hidden = true;
    el.unsavedBox.hidden = true;
    el.appView.hidden = false;
    const email = emailFromIdToken(session.idToken || "");
    el.email.textContent = email ? `${email}` : "로그인됨";
    el.account.hidden = false;
    startSessionTimer();
    el.title.focus();
    loadData();
  }

  /* ---------- 설정 불러오기 ---------- */
  let serverHidden = [];     // 서버에 저장된 hiddenProjects
  let knownProjectIds = null; // projects.json을 불러왔으면 id 목록, 실패하면 null
  let settingsOk = false;     // 현재 설정을 불러왔는지
  let savedSnapshot = "";     // 마지막으로 불러오거나 저장한 설정 (바뀌었는지 비교용)
  let settingsSaving = false;

  function getSeason() {
    const picked = el.seasonInputs.find((input) => input.checked);
    return picked ? picked.value : "none";
  }

  function settingsSnapshot() {
    return JSON.stringify({ hidden: collectHidden().sort(), theme: getSeason() });
  }

  function settingsIsDirty() {
    return settingsOk && settingsSnapshot() !== savedSnapshot;
  }

  function onSettingsChange() {
    const dirty = settingsIsDirty();
    el.saveBtn.disabled = !dirty || settingsSaving;
    el.settingsDirty.hidden = !dirty;
    if (dirty) setStatus(el.saveStatus, "");
    refreshDirty();
  }

  function parseProjects(data) {
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.projects) ? data.projects : null);
    if (!list) return null;
    return list
      .filter((p) => p && typeof p.id === "string" && p.id)
      .map((p) => ({ id: p.id, title: typeof p.title === "string" && p.title ? p.title : p.id }));
  }

  function renderProjects(projects, hidden) {
    el.projectList.replaceChildren();
    projects.forEach((project, index) => {
      const li = document.createElement("li");
      const label = document.createElement("label");
      label.className = "check-row";

      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = `project-${index}`;
      input.dataset.projectId = project.id;
      input.checked = !hidden.includes(project.id);

      const text = document.createElement("span");
      const title = document.createElement("span");
      title.className = "check-label";
      title.textContent = project.title;       // 외부 데이터는 textContent로만
      const hint = document.createElement("span");
      hint.className = "check-hint";
      hint.textContent = `표시 · ${project.id}`;
      text.append(title, hint);

      label.append(input, text);
      li.append(label);
      el.projectList.append(li);
    });
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function fetchFirst(urls) {
    let lastError = null;
    for (const url of urls) {
      try { return await fetchJson(url); } catch (error) { lastError = error; }
    }
    throw lastError;
  }

  async function loadData() {
    el.saveBtn.disabled = true;
    settingsOk = false;
    setStatus(el.saveStatus, "현재 설정을 불러오는 중…");

    const [settingsResult, projectsResult] = await Promise.allSettled([
      fetchJson(CONFIG.settingsUrl),
      fetchFirst(CONFIG.projectsUrls),
    ]);

    // 1) 현재 설정
    if (settingsResult.status === "fulfilled" && settingsResult.value && typeof settingsResult.value === "object") {
      const s = settingsResult.value;
      serverHidden = Array.isArray(s.hiddenProjects) ? s.hiddenProjects.filter((id) => typeof id === "string") : [];
      const season = typeof s.seasonTheme === "string" ? s.seasonTheme : (s.christmasTheme ? "christmas" : "none");
      el.seasonInputs.forEach((input) => { input.checked = input.value === season; });
      settingsOk = true;
    }

    // 2) 프로젝트 목록 (실패해도 테마 토글은 계속 동작)
    const projects = projectsResult.status === "fulfilled" ? parseProjects(projectsResult.value) : null;
    if (projects && projects.length) {
      knownProjectIds = projects.map((p) => p.id);
      el.projectsMessage.hidden = true;
      renderProjects(projects, serverHidden);
    } else {
      knownProjectIds = null;
      el.projectList.replaceChildren();
      el.projectsMessage.textContent = "프로젝트 목록을 불러오지 못했어요. 테마 설정은 그대로 저장할 수 있어요.";
      el.projectsMessage.hidden = false;
    }

    if (settingsOk) {
      savedSnapshot = settingsSnapshot();
      setStatus(el.saveStatus, "");
      onSettingsChange();
    } else {
      // 현재 값을 모르는 채로 저장하면 기존 설정을 덮어쓸 수 있어 저장을 막음
      setStatus(el.saveStatus, "현재 설정을 불러오지 못했어요. 새로고침해서 다시 시도해 주세요.", "error");
    }
  }

  /* ---------- 저장 ---------- */
  function collectHidden() {
    if (!knownProjectIds) return serverHidden.slice(); // 목록을 못 불러왔으면 기존 값 유지
    const unchecked = Array.from(el.projectList.querySelectorAll("input[data-project-id]"))
      .filter((input) => !input.checked)
      .map((input) => input.dataset.projectId);
    // projects.json에 없는 id(삭제된 프로젝트 등)는 기존 값 그대로 보존
    const orphans = serverHidden.filter((id) => !knownProjectIds.includes(id));
    return Array.from(new Set([...orphans, ...unchecked]));
  }

  function expired() {
    clearAll();
    showLogin("로그인이 만료됐어요. 다시 로그인해 주세요.");
  }

  async function save() {
    const session = getSession();
    if (!session) { expired(); return; }

    const body = {
      hiddenProjects: collectHidden(),
      seasonTheme: getSeason(),
    };

    settingsSaving = true;
    el.saveBtn.disabled = true;
    setStatus(el.saveStatus, "저장 중…");

    try {
      const res = await fetch(CONFIG.settingsUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${session.access}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      if (res.status === 401) { expired(); return; }

      if (!res.ok) {
        let reason = "";
        try {
          const data = await res.json();
          reason = typeof data.message === "string" ? data.message : (typeof data.error === "string" ? data.error : "");
        } catch { /* 본문 없음 */ }
        setStatus(el.saveStatus, `저장하지 못했어요 (HTTP ${res.status}${reason ? `: ${reason}` : ""}).`, "error");
        return;
      }

      serverHidden = body.hiddenProjects;
      savedSnapshot = JSON.stringify({ hidden: body.hiddenProjects.slice().sort(), theme: body.seasonTheme });
      setStatus(el.saveStatus, "저장했어요.", "ok");
    } catch {
      setStatus(el.saveStatus, "저장하지 못했어요. 네트워크 연결을 확인해 주세요.", "error");
    } finally {
      settingsSaving = false;
      const dirty = settingsIsDirty();
      el.saveBtn.disabled = !dirty;
      el.settingsDirty.hidden = !dirty;
      refreshDirty();
    }
  }

  /* ---------- editor.js 연결 ---------- */
  // 로그인 토큰을 붙여 관리자 API 호출. 세션이 끝났으면 401 응답처럼 돌려줌 (토큰 자체는 밖으로 안 넘김)
  async function authFetch(url, options = {}) {
    const current = getSession();
    if (!current) return new Response(null, { status: 401 });
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${current.access}`);
    return fetch(url, { ...options, headers, cache: "no-store" });
  }

  window.AdminApp = Object.freeze({
    apiBase: CONFIG.apiBase,
    authFetch,
    sessionExpired: () => expired(),
    registerTab: (name, handlers) => { tabs.set(name, handlers); refreshDirty(); },
    selectTab: (name) => selectTab(name, false),  // 프로젝트 카드의 "상세 페이지 편집"에서 사용
    refreshDirty,
  });

  /* ---------- 시작 ---------- */
  async function init() {
    el.loginBtn.addEventListener("click", startLogin);
    el.logoutBtn.addEventListener("click", logout);
    el.saveBtn.addEventListener("click", save);
    el.seasonInputs.forEach((input) => input.addEventListener("change", onSettingsChange));
    el.projectList.addEventListener("change", onSettingsChange);
    el.copyUnsaved.addEventListener("click", copyUnsaved);
    tabs.set("settings", { isDirty: settingsIsDirty });
    bindTabs();

    // 저장 안 한 수정이 있으면 페이지를 떠날 때 확인
    window.addEventListener("beforeunload", (e) => {
      if (leaving || !anyDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    });

    // 다른 페이지로 나가면 로그인 정보도 버림 → 뒤로 가기로 돌아와도(bfcache) 로그인 화면
    window.addEventListener("pagehide", () => { session = null; });
    window.addEventListener("pageshow", (e) => { if (e.persisted) { clearAll(); showLogin(); } });
    // 탭을 다시 볼 때 바로 시간 확인 (백그라운드 탭에서는 타이머가 늦게 돌 수 있음)
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !el.appView.hidden) updateSessionLeft();
    });

    LEGACY_KEYS.forEach((key) => store.remove(key));

    const params = new URLSearchParams(location.search);

    if (params.has("error")) {
      store.remove(KEYS.state);
      store.remove(KEYS.verifier);
      cleanUrl();
      showLogin("로그인이 취소되었거나 실패했어요.");
      return;
    }

    if (params.has("code") || params.has("state")) {
      el.loginBtn.disabled = true;
      setStatus(el.loginStatus, "로그인 처리 중…");
      const ok = await handleRedirect(params);
      if (!ok) { showLogin(); return; }
      setStatus(el.loginStatus, "");
    }

    const current = getSession();
    if (current) showSettings(current);
    else showLogin();
  }

  init();
})();
