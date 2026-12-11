/*
 * 콘텐츠 검증 규칙 — backend/content_common.py 를 그대로 옮긴 것 (규칙·메시지 동일)
 * - 저장 전에 브라우저에서 먼저 검사해 오류 칸을 바로 보여주려는 용도. 최종 판단은 서버(PUT /content/{name})
 * - content_common.py 의 규칙을 바꾸면 이 파일도 같이 고칠 것
 * - 결과 오류는 "경로: 이유" (예: "projects[2].link[1].href: 링크는 https:// 로 시작해야 합니다")
 */
"use strict";

window.ContentRules = (() => {
  const NAMES = ["projects", "journey", "skills", "posts", "profile"];
  const MAX_BYTES = 500 * 1024;
  const SHORT = 200;
  const LONG = 2000;

  const ID_RE = /^[a-z0-9-]{1,40}$/;
  const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;
  const DETAIL_RE = /^[a-z0-9-]{1,40}\/$/;
  const IMAGE_RE = /^\/(blog\/img|lab\/img|uploads\/(blog|projects))\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(jpg|jpeg|png|webp)$/;
  const SITE_FILE_RE = /^\/[a-z0-9-]{1,40}\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(pdf|jpg|jpeg|png|webp)$/;
  const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;
  const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
  const UNSAFE_URL_RE = /[\s"'<>\\]/;

  class ValidationError extends Error {}

  // ---------- 기본 검사 ----------
  const fail = (path, message) => { throw new ValidationError(`${path}: ${message}`); };
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const chars = (s) => Array.from(s).length;  // 파이썬 len()과 같게 (코드 포인트 수)
  const empty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

  function obj(value, path, allowed, required = []) {
    if (!isObj(value)) fail(path, "객체여야 합니다");
    const extra = Object.keys(value).filter((k) => !allowed.includes(k)).sort();
    if (extra.length) fail(path, "허용되지 않은 키 " + extra.join(", "));
    required.forEach((key) => { if (empty(value[key])) fail(`${path}.${key}`, "필수 항목입니다"); });
  }

  function list(value, path, maxItems) {
    if (!Array.isArray(value)) fail(path, "목록이어야 합니다");
    if (value.length > maxItems) fail(path, `최대 ${maxItems}개까지입니다`);
  }

  function text(value, path, maxLen = SHORT) {
    if (typeof value !== "string") fail(path, "문자열이어야 합니다");
    if (chars(value) > maxLen) fail(path, `${maxLen}자 이하여야 합니다`);
    if (CONTROL_RE.test(value)) fail(path, "허용되지 않는 문자가 있습니다");
  }

  function textList(value, path, maxItems, maxLen = SHORT) {
    list(value, path, maxItems);
    value.forEach((item, i) => text(item, `${path}[${i}]`, maxLen));
  }

  function date(value, path) {
    if (typeof value !== "string" || !DATE_RE.test(value)) fail(path, "날짜는 YYYY-MM 또는 YYYY-MM-DD 형식이어야 합니다");
  }

  function https(value, path) {
    if (typeof value !== "string" || chars(value) > 500 || !value.startsWith("https://")) fail(path, "링크는 https:// 로 시작해야 합니다");
    let host = "";
    try { host = new URL(value).host; } catch { host = ""; }
    if (UNSAFE_URL_RE.test(value) || CONTROL_RE.test(value) || !host) fail(path, "올바른 링크가 아닙니다");
  }

  function projectHref(value, path) {
    if (typeof value === "string" && !value.includes("..") && SITE_FILE_RE.test(value)) return;
    https(value, path);
  }

  function image(value, path) {
    if (typeof value !== "string" || value.includes("..") || !IMAGE_RE.test(value)) {
      fail(path, "이미지는 /blog/img/, /lab/img/, /uploads/ 아래의 안전한 파일명(jpg·png·webp)만 됩니다");
    }
  }

  function bool(value, path) {
    if (typeof value !== "boolean") fail(path, "true/false 여야 합니다");
  }

  function int(value, path, low, high) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) fail(path, `${low}~${high} 사이 정수여야 합니다`);
  }

  function key(value, path) {
    if (typeof value !== "string" || !ID_RE.test(value)) fail(path, "영문 소문자·숫자·하이픈(-) 1~40자여야 합니다");
  }

  function choice(value, path, choices) {
    if (!choices.includes(value)) fail(path, "다음 중 하나여야 합니다: " + choices.join(", "));
  }

  // 키가 있을 때만 검사 (nullable이면 null 허용)
  function opt(o, k, path, check, ...args) {
    if (!has(o, k)) return;
    const value = o[k];
    if (value === null) fail(`${path}.${k}`, "값이 비어 있습니다");
    check(value, `${path}.${k}`, ...args);
  }

  function optNullable(o, k, path, check, ...args) {
    if (!has(o, k) || o[k] === null) return;
    check(o[k], `${path}.${k}`, ...args);
  }

  function uniqueId(item, path, seen) {
    key(item.id, `${path}.id`);
    if (seen.has(item.id)) fail(`${path}.id`, `'${item.id}' 가 중복됩니다`);
    seen.add(item.id);
  }

  // ---------- projects ----------
  const PROJECT_KEYS = ["id", "title", "short", "type", "start", "end", "role", "context", "nowText", "summary",
    "tags", "badges", "flow", "details", "link", "detail", "featured", "color"];

  function projects(data, skillKeys) {
    list(data, "projects", 100);
    const seen = new Set();
    data.forEach((p, i) => {
      const path = `projects[${i}]`;
      obj(p, path, PROJECT_KEYS, ["id", "title", "type", "start"]);
      uniqueId(p, path, seen);
      ["title", "short", "role", "context", "nowText"].forEach((k) => opt(p, k, path, text, SHORT));
      opt(p, "summary", path, text, LONG);
      choice(p.type, `${path}.type`, ["personal", "team"]);
      date(p.start, `${path}.start`);
      optNullable(p, "end", path, date);
      opt(p, "badges", path, textList, 30);
      opt(p, "details", path, textList, 30, LONG);
      opt(p, "featured", path, bool);
      opt(p, "color", path, int, 1, 8);

      if (has(p, "tags")) {
        list(p.tags, `${path}.tags`, 40);
        p.tags.forEach((tag, j) => {
          key(tag, `${path}.tags[${j}]`);
          if (skillKeys && !skillKeys.has(tag)) fail(`${path}.tags[${j}]`, `'${tag}' 는 skills.json 에 없는 기술입니다`);
        });
      }

      if (has(p, "detail") && p.detail !== null) {
        if (typeof p.detail !== "string" || !DETAIL_RE.test(p.detail)) fail(`${path}.detail`, "사이트 안 폴더 주소(예: lab/)만 됩니다");
      }

      if (has(p, "flow")) {
        list(p.flow, `${path}.flow`, 12);
        p.flow.forEach((step, j) => {
          const spath = `${path}.flow[${j}]`;
          obj(step, spath, ["small", "text"], ["text"]);
          text(step.text, `${spath}.text`);
          opt(step, "small", spath, text);
        });
      }

      if (has(p, "link")) {
        list(p.link, `${path}.link`, 5);
        p.link.forEach((link, j) => {
          const lpath = `${path}.link[${j}]`;
          obj(link, lpath, ["label", "href", "icon"], ["label", "href"]);
          text(link.label, `${lpath}.label`, 60);
          projectHref(link.href, `${lpath}.href`);
          opt(link, "icon", lpath, key);
        });
      }
    });
  }

  // ---------- journey ----------
  const JOURNEY_KEYS = ["id", "kind", "title", "org", "area", "location", "start", "end", "status", "employment",
    "skills", "badge", "badges", "summary", "details"];

  function journey(data) {
    list(data, "journey", 100);
    const seen = new Set();
    data.forEach((j, i) => {
      const path = `journey[${i}]`;
      obj(j, path, JOURNEY_KEYS, ["id", "kind", "title", "start"]);
      uniqueId(j, path, seen);
      choice(j.kind, `${path}.kind`, ["work", "education", "certification", "etc"]);
      ["title", "org", "area", "location", "status", "badge"].forEach((k) => opt(j, k, path, text, SHORT));
      opt(j, "summary", path, text, LONG);
      date(j.start, `${path}.start`);
      optNullable(j, "end", path, date);
      if (has(j, "employment")) choice(j.employment, `${path}.employment`, ["full-time", "intern"]);
      opt(j, "badges", path, textList, 30);
      if (has(j, "skills")) {
        list(j.skills, `${path}.skills`, 60);
        j.skills.forEach((k, n) => key(k, `${path}.skills[${n}]`));
      }
      if (has(j, "details")) {
        list(j.details, `${path}.details`, 30);
        j.details.forEach((item, k) => {
          const dpath = `${path}.details[${k}]`;
          if (typeof item === "string") {
            text(item, dpath, LONG);
          } else {
            obj(item, dpath, ["heading", "items"], ["heading"]);
            text(item.heading, `${dpath}.heading`);
            opt(item, "items", dpath, textList, 30, LONG);
          }
        });
      }
    });
  }

  // ---------- skills ----------
  function skills(data, usedTags) {
    list(data, "skills", 30);
    const keys = new Set();
    const allKeys = new Set();
    data.forEach((group, i) => {
      const path = `skills[${i}]`;
      obj(group, path, ["category", "highlight", "highlightLabel", "skills"], ["category", "skills"]);
      text(group.category, `${path}.category`, 60);
      opt(group, "highlight", path, int, 1, 99);
      opt(group, "highlightLabel", path, text, 60);
      list(group.skills, `${path}.skills`, 60);
      group.skills.forEach((skill, k) => {
        const spath = `${path}.skills[${k}]`;
        obj(skill, spath, ["key", "label", "highlight", "note"], ["key", "label"]);
        key(skill.key, `${spath}.key`);
        text(skill.label, `${spath}.label`, 60);
        opt(skill, "highlight", spath, int, 1, 99);
        if (has(skill, "note")) choice(skill.note, `${spath}.note`, ["edu", "work", "pending"]);
        const pair = group.category + "\u0000" + skill.key;
        if (keys.has(pair)) fail(`${spath}.key`, `'${skill.key}' 가 같은 분야에 중복됩니다`);
        keys.add(pair);
        allKeys.add(skill.key);
      });
    });
    if (usedTags && usedTags.size) {
      const missing = Array.from(usedTags).filter((t) => !allKeys.has(t)).sort();
      if (missing.length) fail("skills", "프로젝트가 쓰는 기술을 지울 수 없습니다: " + missing.join(", "));
    }
  }

  // ---------- posts ----------
  const POST_KEYS = ["title", "date", "tag", "summary", "content", "entries", "url", "draft", "example"];
  const ENTRY_KEYS = ["date", "name", "address", "photo", "photos", "memo", "example"];

  function posts(data) {
    list(data, "posts", 200);
    data.forEach((post, i) => {
      const path = `posts[${i}]`;
      obj(post, path, POST_KEYS, ["title", "date"]);
      text(post.title, `${path}.title`);
      date(post.date, `${path}.date`);
      opt(post, "tag", path, text, 20);
      opt(post, "summary", path, text, LONG);
      opt(post, "content", path, textList, 200, LONG);
      opt(post, "url", path, https);
      opt(post, "draft", path, bool);
      opt(post, "example", path, bool);
      if (has(post, "entries")) {
        list(post.entries, `${path}.entries`, 200);
        post.entries.forEach((entry, k) => {
          const epath = `${path}.entries[${k}]`;
          obj(entry, epath, ENTRY_KEYS, ["date", "name"]);
          date(entry.date, `${epath}.date`);
          text(entry.name, `${epath}.name`);
          opt(entry, "address", epath, text);
          opt(entry, "memo", epath, text, LONG);
          opt(entry, "example", epath, bool);
          opt(entry, "photo", epath, image);
          if (has(entry, "photos")) {
            list(entry.photos, `${epath}.photos`, 10);
            entry.photos.forEach((photo, n) => image(photo, `${epath}.photos[${n}]`));
          }
        });
      }
    });
  }

  // ---------- profile ----------
  const PROFILE_KEYS = ["name", "nameEn", "role", "summary", "about", "email", "linkedin", "github"];

  function profile(data) {
    obj(data, "profile", PROFILE_KEYS, ["name", "role"]);
    ["name", "nameEn", "role"].forEach((k) => opt(data, k, "profile", text, 100));
    opt(data, "summary", "profile", text, LONG);
    opt(data, "about", "profile", textList, 6, LONG);
    if (has(data, "email") && (typeof data.email !== "string" || !EMAIL_RE.test(data.email))) fail("profile.email", "이메일 형식이 아닙니다");
    opt(data, "linkedin", "profile", https);
    opt(data, "github", "profile", https);
  }

  // ---------- 공개 함수 ----------
  function skillKeysOf(skillsData) {
    const out = new Set();
    (Array.isArray(skillsData) ? skillsData : []).forEach((g) => {
      ((g && g.skills) || []).forEach((s) => { if (isObj(s)) out.add(s.key); });
    });
    return out;
  }

  function tagsOf(projectsData) {
    const out = new Set();
    (Array.isArray(projectsData) ? projectsData : []).forEach((p) => {
      if (isObj(p)) (p.tags || []).forEach((t) => out.add(t));
    });
    return out;
  }

  // 서버가 저장하는 형태(들여쓰기 2칸)의 크기
  function byteLength(data) {
    return new TextEncoder().encode(JSON.stringify(data, null, 2) + "\n").length;
  }

  /** 오류가 없으면 null, 있으면 "경로: 이유" 문자열 */
  function validate(name, data, { skillKeys = null, usedTags = null } = {}) {
    try {
      if (name === "projects") projects(data, skillKeys);
      else if (name === "journey") journey(data);
      else if (name === "skills") skills(data, usedTags);
      else if (name === "posts") posts(data);
      else if (name === "profile") profile(data);
      else fail("name", "허용되지 않은 파일입니다");
      if (byteLength(data) > MAX_BYTES) return "파일이 500KB를 넘습니다";
      return null;
    } catch (error) {
      if (error instanceof ValidationError) return error.message;
      throw error;
    }
  }

  return Object.freeze({ NAMES, MAX_BYTES, validate, skillKeysOf, tagsOf, byteLength });
})();
