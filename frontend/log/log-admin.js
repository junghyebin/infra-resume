/*
 * 개발 기록 — 관리자 편집 모드 (같은 페이지에서 로그인 후 바로 작성)
 * - 로그인: /admin/ 과 같은 Cognito Authorization Code + PKCE (같은 앱 클라이언트, 콜백 https://hyebinjung.com/log/)
 *   토큰은 메모리에만, 로그인 후 30분 지나면 자동 로그아웃, 매번 prompt=login, refresh_token 버림
 *   sessionStorage에는 PKCE verifier·state·돌아올 해시만 잠깐 (돌아오면 바로 삭제)
 * - 로그인하면 원본(초안 포함)을 GET /logs/{projectId} 로 받아 같은 화면에 표시 (초안은 "초안" 배지)
 * - 저장 = PUT /logs/{projectId} (If-Match, 비공개 원본), 공개하기/공개 취소 = POST /logs/{projectId}/publish
 * - 외부 데이터는 textContent/value 로만 (innerHTML 금지)
 */
"use strict";

(() => {
  const Devlog = window.Devlog;
  if (!Devlog) return;
  const { el } = Devlog;

  const CONFIG = {
    cognitoDomain: "https://hyebinjung-admin.auth.ap-northeast-2.amazoncognito.com",
    clientId: "nnsd7viu2q752ceregmsqsa18",
    redirectUri: "https://hyebinjung.com/log/",
    scope: "openid email",
    apiBase: "https://7ahtg8jg9d.execute-api.ap-northeast-2.amazonaws.com",
    sessionMinutes: 30,
  };
  const KEYS = { verifier: "log.pkce_verifier", state: "log.oauth_state", back: "log.return_hash" };
  const PRIVACY = "팀원 개인정보·내부 IP·비밀값(키·비밀번호·토큰)이 없는 것을 확인했어요";

  let session = null;        // { access, idToken, expiresAt } — 메모리에만
  let sessionTimer = 0;
  let leaving = false;
  const previews = new Map(); // 방금 올린 사진: 경로 → blob: 미리보기 (CloudFront에 닿기 전에도 보이게)

  // 편집 중인 원본
  const file = {
    pid: null,
    etag: null,     // null = 아직 파일 없음 → If-Match: *
    saved: "",      // 마지막으로 불러오거나 저장한 내용 (바뀌었는지 비교)
    savedDoc: null,
    doc: null,
    loaded: false,
    saving: false,
    expiredCopy: "", // 로그인이 끝났을 때 저장 못 한 수정 (복사용)
  };

  /* ---------- sessionStorage ---------- */
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); return true; } catch { return false; } },
    remove(k) { try { sessionStorage.removeItem(k); } catch { /* 무시 */ } },
  };

  /* ---------- PKCE ---------- */
  function base64url(bytes) {
    let s = "";
    bytes.forEach((b) => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  const randomString = (n) => base64url(crypto.getRandomValues(new Uint8Array(n)));
  async function challengeOf(verifier) {
    return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  }

  async function startLogin() {
    const origin = new URL(CONFIG.redirectUri).origin;
    if (location.origin !== origin) { location.assign(CONFIG.redirectUri + location.hash); return; }
    try {
      const verifier = randomString(64);
      const state = randomString(32);
      const challenge = await challengeOf(verifier);
      if (!store.set(KEYS.verifier, verifier) || !store.set(KEYS.state, state)) throw new Error("storage");
      store.set(KEYS.back, location.hash);
      const params = new URLSearchParams({
        response_type: "code", client_id: CONFIG.clientId, redirect_uri: CONFIG.redirectUri, scope: CONFIG.scope,
        state, code_challenge: challenge, code_challenge_method: "S256", prompt: "login",
      });
      location.assign(`${CONFIG.cognitoDomain}/oauth2/authorize?${params}`);
    } catch {
      bar.message("로그인을 시작하지 못했어요. 브라우저 저장소가 막혀 있지 않은지 확인해 주세요.", "error");
    }
  }

  // 돌아온 뒤 주소창에서 ?code·state 를 지우고, 로그인 전에 보던 해시로
  function restoreUrl() {
    const back = store.get(KEYS.back);
    store.remove(KEYS.back);
    const hash = back && /^#[A-Za-z0-9/_-]*$/.test(back) ? back : location.hash;
    history.replaceState(null, "", location.pathname + hash);
  }

  async function handleRedirect(params) {
    const code = params.get("code");
    const returned = params.get("state");
    const saved = store.get(KEYS.state);
    const verifier = store.get(KEYS.verifier);
    store.remove(KEYS.state);
    store.remove(KEYS.verifier);
    restoreUrl();
    if (!saved || !verifier || returned !== saved) {
      bar.message("로그인 요청을 확인할 수 없어요. 다시 로그인해 주세요.", "error");
      return;
    }
    try {
      const res = await fetch(`${CONFIG.cognitoDomain}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: CONFIG.clientId, code, redirect_uri: CONFIG.redirectUri, code_verifier: verifier }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (!data.access_token) throw new Error("token");
      const tokenMs = (Number(data.expires_in) || 3600) * 1000;
      session = { access: data.access_token, idToken: data.id_token || "", expiresAt: Date.now() + Math.min(tokenMs, CONFIG.sessionMinutes * 60000) };
    } catch {
      bar.message("로그인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.", "error");
    }
  }

  function current() {
    if (!session || Date.now() >= session.expiresAt) { session = null; return null; }
    return session;
  }

  function emailOf(idToken) {
    try {
      const p = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const bytes = Uint8Array.from(atob(p + "=".repeat((4 - (p.length % 4)) % 4)), (c) => c.charCodeAt(0));
      const claims = JSON.parse(new TextDecoder().decode(bytes));
      return typeof claims.email === "string" ? claims.email : "";
    } catch { return ""; }
  }

  async function authFetch(url, options = {}) {
    const s = current();
    if (!s) return new Response(null, { status: 401 });
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${s.access}`);
    return fetch(url, { ...options, headers, cache: "no-store" });
  }

  async function readMessage(res) {
    try { const d = await res.json(); return typeof d.message === "string" ? d.message : ""; } catch { return ""; }
  }

  function isDirty() {
    return file.loaded && JSON.stringify(file.doc) !== file.saved;
  }

  // 로그인이 끝남 (시간 초과·401): 저장 못 한 수정은 복사할 수 있게 남겨 두고 방문자 화면으로
  function expired(message) {
    if (isDirty()) file.expiredCopy = JSON.stringify(file.doc, null, 2);
    session = null;
    clearInterval(sessionTimer);
    file.loaded = false;
    bar.update();
    bar.message(message || "로그인이 만료됐어요. 다시 로그인해 주세요.", "error");
    Devlog.reload();
  }

  function logout() {
    if (isDirty() && !window.confirm("저장하지 않은 수정이 있어요. 그래도 로그아웃할까요?")) return;
    leaving = true;
    session = null;
    store.set(KEYS.back, location.hash);
    const params = new URLSearchParams({ client_id: CONFIG.clientId, logout_uri: CONFIG.redirectUri });
    location.assign(`${CONFIG.cognitoDomain}/logout?${params}`);
  }

  /* ---------- 위쪽 관리자 막대 (저장 버튼 하나 + 남은 시간 + 로그아웃) ---------- */
  const bar = (() => {
    const root = document.getElementById("lg-adminbar");
    const loginBtn = document.getElementById("lg-login");
    const who = el("span", { class: "lg-bar-who" });
    const left = el("span", { class: "lg-bar-left" });
    const dirty = el("span", { class: "lg-dirty", hidden: true, text: "저장 안 됨" });
    const save = el("button", { type: "button", class: "lg-btn lg-btn-primary lg-btn-sm", text: "저장", disabled: true, on: { click: () => saveAll() } });
    const status = el("p", { class: "lg-bar-status", role: "status", "aria-live": "polite" });
    const out = el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "로그아웃", on: { click: logout } });
    const relogin = el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "다시 로그인", hidden: true, on: { click: startLogin } });
    const copy = el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "저장 못 한 수정 복사 (JSON)", hidden: true, on: { click: copyUnsaved } });
    const reloadBtn = el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "새로 불러오기", hidden: true, on: { click: reloadFresh } });
    const box = el("textarea", { class: "lg-copybox", rows: 6, readonly: true, hidden: true, "aria-label": "저장 못 한 수정 내용" });
    if (root) {
      root.append(el("div", { class: "lg-bar-in" },
        el("span", { class: "lg-bar-mode", text: "편집 모드" }), who, left,
        el("span", { class: "lg-bar-actions" }, dirty, save, reloadBtn, relogin, copy, out)), status, box);
    }
    if (loginBtn) loginBtn.addEventListener("click", startLogin);

    function update() {
      const s = current();
      const on = Boolean(s);
      if (root) root.hidden = !on && !file.expiredCopy && !status.textContent;
      if (loginBtn) loginBtn.hidden = on;
      [who, left, save, out].forEach((n) => { n.hidden = !on; });
      relogin.hidden = on || !file.expiredCopy;
      copy.hidden = on || !file.expiredCopy;
      const d = on && isDirty();
      dirty.hidden = !d;
      save.disabled = !d || file.saving || !file.loaded;
      if (on) {
        who.textContent = emailOf(s.idToken) || "로그인됨";
        left.textContent = `${Math.max(1, Math.ceil((s.expiresAt - Date.now()) / 60000))}분 후 자동 로그아웃`;
      }
      document.querySelectorAll("[data-save]").forEach((b) => { b.disabled = save.disabled; });
      document.querySelectorAll("[data-needs-saved]").forEach((b) => { b.disabled = d || file.saving; });
      document.querySelectorAll("[data-dirty-note]").forEach((n) => { n.hidden = !d; });
    }

    let last = { text: "", kind: "", at: 0 };

    function message(text, kind, withReload) {
      last = { text: text || "", kind, at: Date.now() };
      status.textContent = text || "";
      status.classList.toggle("is-error", kind === "error");
      status.classList.toggle("is-ok", kind === "ok");
      reloadBtn.hidden = !withReload;
      document.querySelectorAll("[data-editor-status]").forEach((n) => {
        n.textContent = text || "";
        n.classList.toggle("is-error", kind === "error");
        n.classList.toggle("is-ok", kind === "ok");
      });
      if (root && text) root.hidden = false;
    }

    async function copyUnsaved() {
      try {
        await navigator.clipboard.writeText(file.expiredCopy);
        message("저장 못 한 수정 내용을 복사했어요. 다시 로그인한 뒤 붙여 넣어 옮겨 주세요.", "ok");
      } catch {
        box.value = file.expiredCopy;
        box.hidden = false;
        box.select();
        message("자동 복사가 안 돼서 아래 칸에 표시했어요. 직접 복사해 주세요.", "error");
      }
    }

    // 편집기를 다시 그린 직후(저장·공개 뒤): 방금 보여 준 문구를 새 상태 칸에도
    function sync() {
      if (!last.text || Date.now() - last.at > 4000) return;
      document.querySelectorAll("[data-editor-status]").forEach((n) => {
        n.textContent = last.text;
        n.classList.toggle("is-error", last.kind === "error");
        n.classList.toggle("is-ok", last.kind === "ok");
      });
    }

    return { update, message, sync };
  })();

  function startTimer() {
    clearInterval(sessionTimer);
    sessionTimer = setInterval(() => {
      if (!current()) expired(`로그인 후 ${CONFIG.sessionMinutes}분이 지나 자동으로 로그아웃됐어요.`);
      else bar.update();
    }, 15000);
    bar.update();
  }

  /* ---------- 원본 불러오기 ---------- */
  async function loadDoc(pid) {
    file.pid = pid;
    file.loaded = false;
    file.doc = null;
    let res;
    try {
      res = await authFetch(`${CONFIG.apiBase}/logs/${encodeURIComponent(pid)}`);
    } catch {
      return { doc: null, error: "원본을 불러오지 못했어요. 네트워크 연결을 확인해 주세요." };
    }
    if (res.status === 401) { setTimeout(() => expired(), 0); return { doc: null, error: "로그인이 만료됐어요." }; }
    let body = {};
    try { body = await res.json(); } catch { /* 본문 없음 */ }
    if (res.status === 404) {
      file.etag = null;  // 처음 쓰는 프로젝트: 저장할 때 If-Match: *
      file.doc = { title: "", intro: [], posts: [] };
    } else if (res.ok && body.content && typeof body.content === "object") {
      file.etag = body.etag || res.headers.get("ETag");
      file.doc = body.content;
      if (!Array.isArray(file.doc.posts)) file.doc.posts = [];
      if (!Array.isArray(file.doc.intro)) file.doc.intro = [];
    } else {
      return { doc: null, error: `원본을 불러오지 못했어요 (HTTP ${res.status}${body.message ? `: ${body.message}` : ""}).` };
    }
    file.loaded = true;
    markSaved();
    return { doc: file.doc, tags: Array.isArray(body.tags) ? body.tags : null };
  }

  function markSaved() {
    file.saved = JSON.stringify(file.doc);
    file.savedDoc = JSON.parse(file.saved);
    bar.update();
  }

  function adopt(content, etag) {
    file.doc = content;
    if (!Array.isArray(file.doc.posts)) file.doc.posts = [];
    if (!Array.isArray(file.doc.intro)) file.doc.intro = [];
    file.etag = etag;
    Devlog.state.doc = file.doc;
    markSaved();
  }

  function reloadFresh() {
    if (isDirty() && !window.confirm("지금 화면의 수정 내용은 사라지고, 서버에 저장된 내용을 새로 불러와요. 계속할까요?")) return;
    file.saved = JSON.stringify(file.doc);  // 확인했으니 이동 확인 창은 띄우지 않음
    bar.message("");
    Devlog.reload();
  }

  /* ---------- 확인 창 (공개 전 개인정보 확인 체크) ---------- */
  function confirmDialog({ title, text, ok, needCheck }) {
    return new Promise((resolve) => {
      const check = el("input", { type: "checkbox", id: "lg-dlg-check" });
      const okBtn = el("button", { type: "button", class: "lg-btn lg-btn-primary", text: ok, disabled: Boolean(needCheck) });
      const cancel = el("button", { type: "button", class: "lg-btn lg-btn-ghost", text: "취소" });
      const dlg = el("dialog", { class: "lg-dialog", "aria-labelledby": "lg-dlg-title" },
        el("h2", { id: "lg-dlg-title", text: title }),
        el("p", { text }),
        needCheck ? el("label", { class: "lg-dlg-check", for: "lg-dlg-check" }, check, el("span", { text: PRIVACY })) : null,
        el("div", { class: "lg-dlg-actions" }, cancel, okBtn));
      const opener = document.activeElement;
      check.addEventListener("change", () => { okBtn.disabled = !check.checked; });
      const done = (value) => { dlg.close(); dlg.remove(); if (opener && opener.focus) opener.focus(); resolve(value); };
      okBtn.addEventListener("click", () => done(true));
      cancel.addEventListener("click", () => done(false));
      dlg.addEventListener("cancel", (e) => { e.preventDefault(); done(false); });
      document.body.append(dlg);
      dlg.showModal();
      (needCheck ? check : cancel).focus();
    });
  }

  /* ---------- 저장 ---------- */
  function postsChangedWhilePublished() {
    const before = new Map(((file.savedDoc || {}).posts || []).map((p) => [p.id, p]));
    const now = file.doc.posts || [];
    const changed = now.filter((p) => p.status === "published" && JSON.stringify(p) !== JSON.stringify(before.get(p.id)));
    const removed = [...before.values()].filter((p) => p.status === "published" && !now.some((n) => n.id === p.id));
    const anyPublished = now.some((p) => p.status === "published") || removed.length;
    const head = JSON.stringify([file.doc.title, file.doc.intro]) !== JSON.stringify([(file.savedDoc || {}).title, (file.savedDoc || {}).intro]);
    return { changed, removed, head: anyPublished && head };
  }

  function localProblem() {
    const list = file.doc.posts || [];
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      if (!String(p.title || "").trim()) return { index: i, field: "title", message: "제목을 적어 주세요." };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || "")) return { index: i, field: "date", message: "날짜를 골라 주세요." };
      if (/!\[[^\]]*\]\(\)/.test(p.body || "") || /업로드 중…/.test(p.body || "")) return { index: i, field: "body", message: "사진을 올리는 중이에요. 끝난 뒤 저장해 주세요." };
    }
    return null;
  }

  async function saveAll() {
    if (!file.loaded || file.saving || !isDirty()) return;
    if (!current()) { expired(); return; }
    const problem = localProblem();
    if (problem) {
      const p = file.doc.posts[problem.index];
      bar.message(`「${p.title || "제목 없는 글"}」: ${problem.message}`, "error");
      const r = location.hash;
      if (!r.endsWith(`/${p.id}/edit`)) Devlog.go(`#${file.pid}/${p.id}/edit`);
      setTimeout(() => { const f = document.querySelector(`[data-field="${problem.field}"]`); if (f) f.focus(); }, 0);
      return;
    }
    const { changed, removed, head } = postsChangedWhilePublished();
    if (changed.length || head) {
      const names = changed.map((p) => `「${p.title}」`).join(", ");
      const ok = await confirmDialog({
        title: "공개된 내용이 바뀌어요",
        text: `${names ? `공개된 글 ${names}` : "제목·소개"}의 수정이 저장하는 즉시 사이트에 반영돼요.${removed.length ? ` 삭제한 공개 글 ${removed.length}개도 사이트에서 빠져요.` : ""}`,
        ok: "저장하고 반영",
        needCheck: true,
      });
      if (!ok) return;
    }

    file.saving = true;
    bar.update();
    bar.message("저장 중…");
    try {
      const res = await authFetch(`${CONFIG.apiBase}/logs/${encodeURIComponent(file.pid)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": file.etag || "*" },
        body: JSON.stringify(file.doc),
      });
      if (res.status === 401) { file.saving = false; expired(); return; }
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        bar.message("다른 곳에서 먼저 저장됐어요. 덮어쓰지 않았어요. 새로 불러온 뒤 다시 고쳐 주세요.", "error", true);
        return;
      }
      if (res.status === 413) { bar.message("파일이 너무 커요 (최대 1MB). 긴 글을 나눠 주세요.", "error"); return; }
      if (!res.ok) { bar.message(`저장하지 못했어요 (HTTP ${res.status}): ${explain(body.message || "")}`, "error"); return; }
      adopt(body.content, body.etag || res.headers.get("ETag"));
      bar.message(body.publicUpdated && body.cacheInvalidated === false ? "저장했어요. 사이트에는 몇 분 뒤 반영돼요." : "저장했어요.", "ok");
      Devlog.render(false);
    } catch {
      bar.message("저장하지 못했어요. 네트워크 연결을 확인해 주세요.", "error");
    } finally {
      file.saving = false;
      bar.update();
    }
  }

  // 서버 오류 경로 posts[2].body → 「글 제목」 본문
  function explain(message) {
    const m = /^posts\[(\d+)\]\.?(\w*)/.exec(message);
    if (!m || !file.doc.posts[Number(m[1])]) return message;
    const names = { title: "제목", date: "날짜", body: "본문", tags: "태그", cover: "커버", icon: "아이콘", summary: "요약", id: "id" };
    const p = file.doc.posts[Number(m[1])];
    return `「${p.title || "제목 없는 글"}」 ${names[m[2]] || ""} — ${message.replace(/^[^:]*:\s*/, "")}`;
  }

  /* ---------- 공개하기 / 공개 취소 ---------- */
  async function setPublished(post, publish) {
    if (isDirty()) { bar.message("먼저 저장한 뒤 공개할 수 있어요.", "error"); return; }
    if (!file.etag) { bar.message("먼저 저장해 주세요.", "error"); return; }
    const ok = publish
      ? await confirmDialog({ title: "이 글을 공개할까요?", text: `「${post.title}」이(가) 누구나 볼 수 있는 사이트에 올라가요.`, ok: "공개하기", needCheck: true })
      : await confirmDialog({ title: "공개를 취소할까요?", text: `「${post.title}」을(를) 사이트에서 내리고 초안으로 돌려요.`, ok: "공개 취소" });
    if (!ok) return;
    file.saving = true;
    bar.update();
    bar.message(publish ? "공개하는 중…" : "공개 취소하는 중…");
    try {
      const res = await authFetch(`${CONFIG.apiBase}/logs/${encodeURIComponent(file.pid)}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "If-Match": file.etag },
        body: JSON.stringify({ postId: post.id, publish }),
      });
      if (res.status === 401) { file.saving = false; expired(); return; }
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) { bar.message("다른 곳에서 먼저 저장됐어요. 새로 불러온 뒤 다시 시도해 주세요.", "error", true); return; }
      if (!res.ok) { bar.message(`${publish ? "공개" : "공개 취소"}하지 못했어요 (HTTP ${res.status}): ${explain(body.message || "")}`, "error"); return; }
      adopt(body.content, body.etag || res.headers.get("ETag"));
      const later = body.cacheInvalidated === false ? " 사이트에는 몇 분 뒤 반영돼요." : "";
      bar.message(publish ? `공개했어요.${later}` : `공개를 취소했어요. 사이트에서 빠졌어요.${later}`, "ok");
      Devlog.render(false);
    } catch {
      bar.message("요청하지 못했어요. 네트워크 연결을 확인해 주세요.", "error");
    } finally {
      file.saving = false;
      bar.update();
    }
  }

  /* ---------- 사진: canvas로 다시 그려 EXIF·GPS 제거 → presigned POST (folder "logs") ---------- */
  class UserError extends Error {}

  async function decode(f) {
    if (typeof createImageBitmap === "function") {
      try {
        const b = await createImageBitmap(f, { imageOrientation: "from-image" });
        return { source: b, width: b.width, height: b.height, done: () => b.close() };
      } catch { /* 아래 <img>로 */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(f);
      const img = new Image();
      img.onload = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new UserError("이 사진 형식은 열 수 없어요. JPG/PNG로 바꿔서 올려 주세요.")); };
      img.src = url;
    });
  }

  const toBlob = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));

  async function prepare(f) {
    if (!f || !/^image\//.test(f.type || "")) throw new UserError("이미지 파일이 아니에요.");
    const img = await decode(f);
    try {
      if (!img.width || !img.height) throw new UserError("이 사진 형식은 열 수 없어요.");
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img.source, 0, 0, canvas.width, canvas.height);
      let blob = await toBlob(canvas, "image/webp", 0.82);
      if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", 0.85);
      if (!blob) throw new UserError("사진을 변환하지 못했어요.");
      if (blob.size > 5 * 1024 * 1024) throw new UserError("줄인 뒤에도 5MB를 넘어요. 더 작은 사진으로 올려 주세요.");
      return blob;
    } finally { img.done(); }
  }

  function postToS3(url, fields, blob, onProgress) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      Object.entries(fields).forEach(([k, v]) => form.append(k, v));
      form.append("file", blob, blob.type === "image/webp" ? "photo.webp" : "photo.jpg");
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.upload.addEventListener("progress", (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); });
      xhr.addEventListener("load", () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`S3 ${xhr.status}`))));
      xhr.addEventListener("error", () => reject(new Error("network")));
      xhr.send(form);
    });
  }

  async function upload(f, onProgress) {
    const blob = await prepare(f);
    const res = await authFetch(`${CONFIG.apiBase}/uploads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: "logs", contentType: blob.type }),
    });
    if (res.status === 401) { expired(); throw new UserError("로그인이 만료됐어요."); }
    if (!res.ok) {
      const reason = await readMessage(res);
      throw new UserError(`업로드를 시작하지 못했어요 (HTTP ${res.status}${reason ? `: ${reason}` : ""}).`);
    }
    const ticket = await res.json();
    await postToS3(ticket.url, ticket.fields, blob, onProgress);
    previews.set(ticket.path, URL.createObjectURL(blob));
    return ticket.path;
  }

  /* ---------- 편집 도우미 ---------- */
  function today() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function newId() {
    const base = today().replace(/-/g, "");
    let id;
    do { id = `${base}-${Math.random().toString(36).slice(2, 6)}`; } while ((file.doc.posts || []).some((p) => p.id === id));
    return id;
  }

  function changed() {
    bar.update();
  }

  // 빈 값은 키를 지움 (선택 항목: icon·cover·summary)
  function setOpt(obj, key, value) {
    if (value === "" || value == null) delete obj[key];
    else obj[key] = value;
  }

  function createPost() {
    if (!file.loaded) { bar.message("원본을 불러오지 못해 새 글을 만들 수 없어요. 새로고침해 주세요.", "error"); return; }
    const post = { id: newId(), date: today(), title: "", tags: [], body: "", status: "draft" };
    file.doc.posts.unshift(post);
    changed();
    Devlog.go(`#${file.pid}/${post.id}/edit`);
  }

  function deletePost(post) {
    const pub = post.status === "published" ? "\n공개된 글이라 저장하면 사이트에서도 빠져요." : "";
    if (!window.confirm(`「${post.title || "제목 없는 글"}」을(를) 삭제할까요?\n저장을 눌러야 반영돼요.${pub}`)) return;
    file.doc.posts = file.doc.posts.filter((p) => p !== post);
    Devlog.state.doc = file.doc;
    changed();
    bar.message("삭제했어요. 저장을 눌러야 반영돼요.");
    Devlog.go(`#${file.pid}`);
  }

  function saveButton() {
    return el("button", { type: "button", class: "lg-btn lg-btn-primary", text: "저장", "data-save": "", disabled: !isDirty(), on: { click: () => saveAll() } });
  }

  function publishButton(post) {
    const pub = post.status === "published";
    const saved = ((file.savedDoc || {}).posts || []).some((p) => p.id === post.id);
    return el("button", {
      type: "button", class: `lg-btn ${pub ? "lg-btn-ghost" : "lg-btn-accent"}`, text: pub ? "공개 취소" : "공개하기",
      "data-needs-saved": "", disabled: isDirty() || !saved,
      title: saved ? "" : "먼저 저장해 주세요",
      on: { click: () => setPublished(post, !pub) },
    });
  }

  /* ---------- 글 편집기 ---------- */
  function field(label, input, hint) {
    return el("div", { class: "lg-field" },
      el("label", { class: "lg-label", for: input.id, text: label }),
      input,
      hint ? el("p", { class: "lg-hint", text: hint }) : null);
  }

  let fieldSeq = 0;
  const nid = () => `lg-f${++fieldSeq}`;

  function insertAt(textarea, text, start, end) {
    const v = textarea.value;
    textarea.value = v.slice(0, start) + text + v.slice(end);
    const pos = start + text.length;
    textarea.setSelectionRange(pos, pos);
    textarea.dispatchEvent(new Event("input"));
  }

  function renderPostEditor(main, post) {
    const pid = file.pid;
    const preview = el("div", { class: "lg-preview", "aria-label": "미리보기" });
    const status = el("p", { class: "lg-editor-status", role: "status", "aria-live": "polite", "data-editor-status": "" });
    let previewTimer = 0;

    function refreshPreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => {
        preview.replaceChildren(
          el("h1", { class: "lg-preview-title", text: post.title || "(제목 없음)" }),
          Devlog.md.render(post.body || "", { resolveImage }));
      }, 120);
    }

    const title = el("input", { id: nid(), class: "lg-input lg-input-title", value: post.title || "", maxlength: 200, "data-field": "title", required: true,
      on: { input: (e) => { post.title = e.target.value; changed(); refreshPreview(); } } });
    const date = el("input", { id: nid(), type: "date", class: "lg-input", value: post.date || "", "data-field": "date",
      on: { input: (e) => { post.date = e.target.value; changed(); } } });
    const icon = el("input", { id: nid(), class: "lg-input lg-input-icon", value: post.icon || "", maxlength: 16, placeholder: "🛠️",
      on: { input: (e) => { setOpt(post, "icon", e.target.value.trim()); changed(); } } });
    const summary = el("textarea", { id: nid(), class: "lg-input", rows: 2, maxlength: 300, value: post.summary || "",
      on: { input: (e) => { setOpt(post, "summary", e.target.value); changed(); } } });
    summary.value = post.summary || "";

    // 태그: 고정 목록 체크
    const tagBox = el("fieldset", { class: "lg-tagpick" }, el("legend", { class: "lg-label", text: "태그" }),
      Devlog.state.tags.map((t) => {
        const id = nid();
        const input = el("input", { type: "checkbox", id, checked: (post.tags || []).includes(t),
          on: { change: (e) => {
            const set = new Set(post.tags || []);
            if (e.target.checked) set.add(t); else set.delete(t);
            post.tags = Devlog.state.tags.filter((x) => set.has(x));
            changed();
          } } });
        return el("label", { class: `lg-tagpick-item lg-t${Devlog.tagIndex(t)}`, for: id }, input, el("span", { text: t }));
      }));

    // 커버: 올리기 / 지우기
    const coverThumb = el("span", { class: "lg-cover-thumb" });
    const coverStatus = el("span", { class: "lg-hint", role: "status", "aria-live": "polite" });
    const coverRemove = el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "커버 지우기",
      on: { click: () => { delete post.cover; changed(); drawCover(); } } });
    function drawCover() {
      coverThumb.replaceChildren();
      coverRemove.hidden = !post.cover;
      if (post.cover) { const img = el("img", { alt: "커버 미리보기" }); img.src = resolveImage(post.cover); coverThumb.append(img); }
      else coverThumb.append(el("span", { class: "lg-hint", text: "커버 없음 (첫 태그 색으로 표시)" }));
    }
    const coverId = nid();
    const coverInput = el("input", { type: "file", id: coverId, accept: "image/*", class: "lg-file",
      on: { change: async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f) return;
        coverStatus.textContent = "사진을 줄여서 올리는 중…";
        try {
          post.cover = await upload(f, (r) => { coverStatus.textContent = `올리는 중… ${Math.round(r * 100)}%`; });
          coverStatus.textContent = "올렸어요. 저장해야 반영돼요.";
          changed();
          drawCover();
        } catch (err) {
          coverStatus.textContent = err instanceof UserError ? err.message : "사진을 올리지 못했어요.";
        }
      } } });
    drawCover();
    const coverField = el("div", { class: "lg-field" },
      el("span", { class: "lg-label", text: "커버" }),
      el("div", { class: "lg-cover-row" }, coverThumb,
        el("label", { class: "lg-btn lg-btn-ghost lg-btn-sm", for: coverId, text: "커버 올리기" }), coverInput, coverRemove),
      coverStatus);

    // 본문: 마크다운 + 사진 끌어다 놓기·붙여넣기
    const body = el("textarea", { id: nid(), class: "lg-input lg-md-input", "data-field": "body", spellcheck: "false",
      placeholder: "## 무엇을 했나\n\n내용을 적어요. 사진은 끌어다 놓거나 붙여 넣어요.",
      on: { input: (e) => { post.body = e.target.value; changed(); refreshPreview(); } } });
    body.value = post.body || "";
    let uploadSeq = 0;
    async function addImages(files) {
      const images = Array.from(files || []).filter((f) => /^image\//.test(f.type || ""));
      if (!images.length) return false;
      for (const f of images) {
        const mark = `![업로드 중… ${++uploadSeq}]()`;
        insertAt(body, `${mark}\n`, body.selectionStart, body.selectionEnd);
        status.textContent = "사진을 줄여서 올리는 중… (위치 정보는 지워져요)";
        try {
          const path = await upload(f);
          body.value = body.value.replace(mark, `![](${path})`);
          status.textContent = "사진을 넣었어요. 설명은 [ ] 안에 적어 주세요.";
        } catch (err) {
          body.value = body.value.replace(`${mark}\n`, "").replace(mark, "");
          status.textContent = err instanceof UserError ? err.message : "사진을 올리지 못했어요.";
        }
        post.body = body.value;
        changed();
        refreshPreview();
      }
      return true;
    }
    body.addEventListener("paste", (e) => {
      const files = e.clipboardData && e.clipboardData.files;
      if (files && Array.from(files).some((f) => /^image\//.test(f.type || ""))) { e.preventDefault(); addImages(files); }
    });
    body.addEventListener("dragover", (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) { e.preventDefault(); body.classList.add("is-drop"); } });
    body.addEventListener("dragleave", () => body.classList.remove("is-drop"));
    body.addEventListener("drop", (e) => {
      body.classList.remove("is-drop");
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      body.focus();
      addImages(e.dataTransfer.files);
    });
    const picId = nid();
    const picInput = el("input", { type: "file", id: picId, accept: "image/*", multiple: true, class: "lg-file",
      on: { change: (e) => { const fs = Array.from(e.target.files || []); e.target.value = ""; body.focus(); addImages(fs); } } });

    // 모바일: 작성 / 미리보기 탭
    const pane = el("div", { class: "lg-split" });
    const tabWrite = el("button", { type: "button", class: "lg-seg-btn", "aria-pressed": "true", text: "작성" });
    const tabPreview = el("button", { type: "button", class: "lg-seg-btn", "aria-pressed": "false", text: "미리보기" });
    function tab(previewOn) {
      pane.classList.toggle("is-preview", previewOn);
      tabWrite.setAttribute("aria-pressed", String(!previewOn));
      tabPreview.setAttribute("aria-pressed", String(previewOn));
    }
    tabWrite.addEventListener("click", () => tab(false));
    tabPreview.addEventListener("click", () => tab(true));

    pane.append(
      el("div", { class: "lg-split-write" },
        el("div", { class: "lg-md-tools" },
          el("label", { class: "lg-label", for: body.id, text: "본문 (마크다운)" }),
          el("label", { class: "lg-btn lg-btn-ghost lg-btn-sm", for: picId, text: "사진 넣기" }), picInput),
        body,
        el("details", { class: "lg-md-help" }, el("summary", { text: "쓸 수 있는 문법" }),
          el("ul", {}, [
            "# 제목  ## 소제목  ### 작은 제목", "**굵게**  `코드`  [글](https://… 또는 /경로)",
            "- 목록   1. 번호 목록   - [ ] 할 일   - [x] 끝낸 일", "> 💡 박스(첫 글자 이모지 = 아이콘)",
            "```bash … ``` 코드 블록", "| 머리 | 머리 |  다음 줄 |---|---|  표", "![설명](/uploads/logs/…) 사진",
            ":::toggle 제목  …  ::: 접기",
          ].map((t) => el("li", {}, el("code", { text: t })))))),
      el("div", { class: "lg-split-preview" }, preview));

    const saved = ((file.savedDoc || {}).posts || []).some((p) => p.id === post.id);
    main.replaceChildren(
      el("nav", { class: "lg-crumb", "aria-label": "위치" },
        el("a", { class: "lg-crumb-link", href: `#${pid}`, text: "← 목록으로" }),
        saved ? el("a", { class: "lg-crumb-link", href: `#${pid}/${post.id}`, text: "글 보기" }) : null),
      el("header", { class: "lg-edit-head" },
        el("h1", { class: "lg-title", text: saved ? "글 편집" : "새 글" }),
        el("p", { class: "lg-post-meta" },
          el("span", { class: post.status === "published" ? "lg-badge-pub" : "lg-badge-draft", text: post.status === "published" ? "공개됨" : "초안" }),
          post.updatedAt ? el("span", { class: "lg-hint", text: `마지막 저장 ${post.updatedAt.replace("T", " ").replace("Z", " UTC")}` }) : null)),
      el("div", { class: "lg-form" },
        field("제목", title),
        el("div", { class: "lg-form-row" }, field("날짜", date), field("아이콘", icon, "이모지 하나")),
        tagBox,
        field("요약", summary, "카드에는 안 보이고 글 맨 위와 검색에 써요. 300자까지."),
        coverField),
      el("div", { class: "lg-seg lg-split-tabs", role: "group", "aria-label": "작성·미리보기 전환" }, tabWrite, tabPreview),
      pane,
      el("div", { class: "lg-editor-actions" },
        saveButton(),
        el("span", { class: "lg-dirty", "data-dirty-note": "", hidden: !isDirty(), text: "저장 안 됨" }),
        publishButton(post),
        el("button", { type: "button", class: "lg-btn lg-btn-danger", text: "삭제", on: { click: () => deletePost(post) } }),
        status));
    refreshPreview();
    bar.update();
    bar.sync();
  }

  /* ---------- 제목·소개 블록 편집기 ---------- */
  const INTRO_TYPES = [["paragraph", "문단"], ["callout", "박스(callout)"], ["toggle", "접기(toggle)"], ["heading", "소제목"], ["list", "목록"]];

  function convertBlock(b, type) {
    const text = b.text || b.summary || (Array.isArray(b.items) ? b.items.join("\n") : "");
    if (type === "heading") return { type, text: text.split("\n")[0] };
    if (type === "paragraph") return { type, text };
    if (type === "callout") return { type, icon: b.icon || "💡", text };
    if (type === "toggle") return { type, summary: b.summary || text.split("\n")[0] || "펼치기", text: b.summary ? (b.text || "") : "" };
    return { type: "list", items: text.split("\n").map((s) => s.trim()).filter(Boolean) };
  }

  function renderIntroEditor(main) {
    const pid = file.pid;
    const doc = file.doc;
    const list = el("ol", { class: "lg-blocks" });
    const preview = el("div", { class: "lg-intro-preview" });
    const refresh = () => { preview.replaceChildren(Devlog.introBlocks(doc.intro)); changed(); };

    function draw() {
      list.replaceChildren(...doc.intro.map((b, i) => {
        const typeSel = el("select", { class: "lg-select", "aria-label": `${i + 1}번 블록 종류`,
          on: { change: (e) => { doc.intro[i] = convertBlock(b, e.target.value); draw(); refresh(); } } },
          INTRO_TYPES.map(([v, label]) => el("option", { value: v, text: label })));
        typeSel.value = b.type;
        const fields = [];
        const text = (key, label, multi, max) => {
          const input = el(multi ? "textarea" : "input", { id: nid(), class: "lg-input", rows: multi ? 3 : null, maxlength: max,
            on: { input: (e) => {
              if (key === "items") b.items = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean);
              else if (key === "icon") setOpt(b, "icon", e.target.value.trim());
              else b[key] = e.target.value;
              refresh();
            } } });
          input.value = key === "items" ? (b.items || []).join("\n") : (b[key] || "");
          fields.push(field(label, input));
        };
        if (b.type === "heading") text("text", "소제목", false, 200);
        if (b.type === "paragraph") text("text", "문단 (마크다운)", true, 2000);
        if (b.type === "callout") { text("icon", "아이콘", false, 16); text("text", "내용 (마크다운)", true, 2000); }
        if (b.type === "toggle") { text("summary", "접기 제목", false, 200); text("text", "펼친 내용 (마크다운)", true, 2000); }
        if (b.type === "list") text("items", "목록 (한 줄 = 한 항목)", true, 10000);
        const move = (d) => { const j = i + d; if (j < 0 || j >= doc.intro.length) return; [doc.intro[i], doc.intro[j]] = [doc.intro[j], doc.intro[i]]; draw(); refresh(); };
        return el("li", { class: "lg-block" },
          el("div", { class: "lg-block-head" }, typeSel,
            el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "↑", "aria-label": "위로", disabled: i === 0, on: { click: () => move(-1) } }),
            el("button", { type: "button", class: "lg-btn lg-btn-ghost lg-btn-sm", text: "↓", "aria-label": "아래로", disabled: i === doc.intro.length - 1, on: { click: () => move(1) } }),
            el("button", { type: "button", class: "lg-btn lg-btn-danger lg-btn-sm", text: "삭제",
              on: { click: () => { if (window.confirm("이 블록을 삭제할까요?")) { doc.intro.splice(i, 1); draw(); refresh(); } } } })),
          fields);
      }));
    }

    const addSel = el("select", { class: "lg-select", "aria-label": "추가할 블록 종류" }, INTRO_TYPES.map(([v, label]) => el("option", { value: v, text: label })));
    const addBtn = el("button", { type: "button", class: "lg-btn lg-btn-ghost", text: "+ 블록 추가",
      on: { click: () => {
        if (doc.intro.length >= 30) { bar.message("소개 블록은 30개까지예요.", "error"); return; }
        doc.intro.push(convertBlock({}, addSel.value));
        draw(); refresh();
        const last = list.lastElementChild && list.lastElementChild.querySelector(".lg-input");
        if (last) last.focus();
      } } });
    const titleInput = el("input", { id: nid(), class: "lg-input lg-input-title", maxlength: 200, placeholder: Devlog.projectTitle(pid),
      on: { input: (e) => { setOpt(doc, "title", e.target.value); refresh(); } } });
    titleInput.value = doc.title || "";

    draw();
    preview.replaceChildren(Devlog.introBlocks(doc.intro));
    main.replaceChildren(
      el("nav", { class: "lg-crumb", "aria-label": "위치" }, el("a", { class: "lg-crumb-link", href: `#${pid}`, text: "← 목록으로" })),
      el("h1", { class: "lg-title", text: "제목·소개 편집" }),
      el("p", { class: "lg-hint", text: "소개는 공개된 글이 있으면 저장하는 즉시 사이트에 보여요." }),
      el("div", { class: "lg-form" }, field("페이지 제목", titleInput, "비워 두면 프로젝트 이름을 써요.")),
      list,
      el("div", { class: "lg-block-add" }, addSel, addBtn),
      el("h2", { class: "lg-subhead", text: "미리보기" }),
      preview,
      el("div", { class: "lg-editor-actions" }, saveButton(),
        el("span", { class: "lg-dirty", "data-dirty-note": "", hidden: !isDirty(), text: "저장 안 됨" }),
        el("p", { class: "lg-editor-status", role: "status", "aria-live": "polite", "data-editor-status": "" })));
    bar.update();
    bar.sync();
  }

  function resolveImage(src) {
    return previews.get(src) || src;
  }

  /* ---------- log.js에 등록 ---------- */
  Devlog.admin = {
    active: () => Boolean(current()),
    isDirty,
    loadDoc,
    resolveImage,
    adminNotice() {
      const drafts = file.loaded ? (file.doc.posts || []).filter((p) => p.status !== "published").length : 0;
      return el("p", { class: "lg-admin-note", text: file.loaded
        ? `편집 모드 · 초안 ${drafts}개도 보여요. 방문자에게는 공개된 글만 보여요.`
        : "편집 모드 · 원본을 불러오지 못했어요." });
    },
    newButton() {
      return el("button", { type: "button", class: "lg-btn lg-btn-primary lg-btn-new", text: "+ 새로 만들기", disabled: !file.loaded, on: { click: createPost } });
    },
    cardExtra(p) {
      return el("a", { class: "lg-card-edit", href: `#${file.pid}/${p.id}/edit`, text: "편집", "aria-label": `${p.title || "제목 없는 글"} 편집` });
    },
    postActions(p) {
      return el("div", { class: "lg-post-actions" },
        el("a", { class: "lg-btn lg-btn-ghost lg-btn-sm", href: `#${file.pid}/${p.id}/edit`, text: "편집" }),
        publishButton(p),
        el("button", { type: "button", class: "lg-btn lg-btn-danger lg-btn-sm", text: "삭제", on: { click: () => deletePost(p) } }));
    },
    renderEditor(main, pid, postId) {
      if (!file.loaded || file.pid !== pid) {
        main.replaceChildren(el("h1", { class: "lg-title", text: "편집할 수 없어요" }), el("p", { class: "lg-muted", text: "원본을 불러오지 못했어요. 새로고침해 주세요." }));
        return;
      }
      if (postId === null) { renderIntroEditor(main); return; }
      const post = (file.doc.posts || []).find((p) => p.id === postId);
      if (!post) {
        main.replaceChildren(
          el("nav", { class: "lg-crumb" }, el("a", { class: "lg-crumb-link", href: `#${pid}`, text: "← 목록으로" })),
          el("h1", { class: "lg-title", text: "글을 찾을 수 없어요" }));
        return;
      }
      renderPostEditor(main, post);
    },
    ready: null,
  };

  // 저장 안 한 수정이 있으면 페이지를 떠날 때 확인, 떠나면 로그인 정보는 버림
  window.addEventListener("beforeunload", (e) => {
    if (leaving || !current() || !isDirty()) return;
    e.preventDefault();
    e.returnValue = "";
  });
  window.addEventListener("pagehide", () => { session = null; });
  window.addEventListener("pageshow", (e) => { if (e.persisted) { session = null; file.loaded = false; bar.update(); Devlog.reload(); } });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && session && !current()) expired(`로그인 후 ${CONFIG.sessionMinutes}분이 지나 자동으로 로그아웃됐어요.`);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && current()) { e.preventDefault(); saveAll(); }
  });

  // 시작: Cognito에서 돌아왔으면(?code) 토큰을 받은 뒤 log.js가 화면을 그림
  Devlog.admin.ready = (async () => {
    const params = new URLSearchParams(location.search);
    if (params.has("error")) {
      store.remove(KEYS.state);
      store.remove(KEYS.verifier);
      restoreUrl();
      bar.message("로그인이 취소되었거나 실패했어요.", "error");
    } else if (params.has("code") || params.has("state")) {
      await handleRedirect(params);
    } else if (store.get(KEYS.back) !== null) {
      restoreUrl();  // 로그아웃하고 돌아온 경우: 보던 해시로
    }
    if (current()) startTimer();
    else bar.update();
  })();
})();
