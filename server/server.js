'use strict';
// 《学习题库》v2.1 后端：静态页面 + JSON 接口 + SQLite（零第三方依赖，Node 22+）
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dbm = require('./db');
const auth = require('./auth');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const BANK_FILE = path.join(ROOT, 'data', 'bank.json');
const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || '0.0.0.0';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const forbidden = (msg = '没有权限') => new HttpError(403, msg);

// ---------- 题库加载（只读） ----------
const BANK_JSON = fs.readFileSync(BANK_FILE, 'utf8');
const bank = JSON.parse(BANK_JSON);
const qById = new Map(bank.questions.map((q) => [q.id, q]));
const chapterSet = new Set();
for (const s of bank.meta.subjects) for (const c of s.chapters) chapterSet.add(s.name + '\u0001' + c.name);

const d = dbm.open();
const nowIso = () => new Date().toISOString();
const isAdminRole = (role) => role === 'admin' || role === 'super_admin';

// ---------- settings / invite ----------
function ensureInvite() {
  const row = d.prepare("SELECT value FROM app_settings WHERE key='invite_code'").get();
  if (!row) {
    d.prepare("INSERT INTO app_settings (key, value) VALUES ('invite_code', ?)").run(auth.randomInviteCode());
    return true;
  }
  return false;
}
function getInvite() {
  const row = d.prepare("SELECT value FROM app_settings WHERE key='invite_code'").get();
  return row ? row.value : '';
}
function getSettings(userId) {
  let row = d.prepare('SELECT auto_next, stay_seconds FROM user_settings WHERE user_id=?').get(userId);
  if (!row) {
    d.prepare('INSERT OR IGNORE INTO user_settings (user_id, auto_next, stay_seconds, updated_at) VALUES (?,1,1,?)').run(userId, nowIso());
    row = { auto_next: 1, stay_seconds: 1 };
  }
  return { autoNext: !!row.auto_next, staySeconds: Number(row.stay_seconds) };
}

// ---------- 业务逻辑 ----------
function mapWrong(r) {
  return {
    qid: r.qid, wrongCount: r.wrong_count, reason: r.reason, source: r.source,
    mastered: !!r.mastered, addedAt: r.added_at, lastWrongAt: r.last_wrong_at,
  };
}
function getWrongItem(userId, qid) {
  const r = d.prepare('SELECT qid, wrong_count, reason, source, mastered, added_at, last_wrong_at FROM wrong_book WHERE user_id=? AND qid=?').get(userId, qid);
  return r ? mapWrong(r) : null;
}
function mapCollection(c) {
  const chapters = d.prepare('SELECT subject, chapter FROM collection_chapters WHERE collection_id=? ORDER BY subject, chapter').all(c.id)
    .map((r) => ({ subject: r.subject, chapter: r.chapter }));
  return { id: c.id, name: c.name, chapters, createdAt: c.created_at };
}
function getState(userId) {
  const st = d.prepare('SELECT qid, right_count, wrong_count, last_result FROM question_state WHERE user_id=?').all(userId);
  const last = {};
  let right = 0, wrong = 0, attemptsRight = 0, attemptsWrong = 0;
  for (const r of st) {
    last[r.qid] = r.last_result;
    if (r.last_result === 1) right++; else wrong++;
    attemptsRight += r.right_count;
    attemptsWrong += r.wrong_count;
  }
  const wrongBook = d.prepare('SELECT qid, wrong_count, reason, source, mastered, added_at, last_wrong_at FROM wrong_book WHERE user_id=? ORDER BY added_at DESC').all(userId).map(mapWrong);
  const favorites = d.prepare('SELECT qid, created_at FROM favorites WHERE user_id=? ORDER BY created_at DESC').all(userId).map((r) => ({ qid: r.qid, createdAt: r.created_at }));
  const notes = d.prepare('SELECT qid, content, updated_at FROM notes WHERE user_id=? ORDER BY updated_at DESC').all(userId).map((r) => ({ qid: r.qid, content: r.content, updatedAt: r.updated_at }));
  const corrections = d.prepare('SELECT id, qid, content, created_at FROM corrections WHERE user_id=? ORDER BY id DESC').all(userId).map((r) => ({ id: r.id, qid: r.qid, content: r.content, createdAt: r.created_at }));
  const collections = d.prepare('SELECT id, name, created_at FROM collections WHERE user_id=? ORDER BY id DESC').all(userId).map(mapCollection);
  const seqProgress = {};
  for (const r of d.prepare('SELECT scope_key, position FROM seq_progress WHERE user_id=?').all(userId)) seqProgress[r.scope_key] = r.position;
  const exams = d.prepare('SELECT id, title, total, answered, correct, score, duration_sec, used_sec, created_at FROM exam_records WHERE user_id=? ORDER BY id DESC').all(userId)
    .map((r) => ({ id: r.id, title: r.title, total: r.total, answered: r.answered, correct: r.correct, score: r.score, durationSec: r.duration_sec, usedSec: r.used_sec, createdAt: r.created_at }));
  const totalAttempts = attemptsRight + attemptsWrong;
  return {
    settings: getSettings(userId),
    last,
    stats: {
      answered: st.length, right, wrong,
      attemptsRight, attemptsWrong,
      accuracy: totalAttempts ? attemptsRight / totalAttempts : 0,
    },
    wrongBook, favorites, notes, corrections, collections, seqProgress, exams,
  };
}

function recordAnswer(userId, qid, correct, when) {
  d.prepare(`INSERT INTO question_state (user_id, qid, right_count, wrong_count, last_result, last_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(user_id, qid) DO UPDATE SET
      right_count = right_count + excluded.right_count,
      wrong_count = wrong_count + excluded.wrong_count,
      last_result = excluded.last_result,
      last_at = excluded.last_at`)
    .run(userId, qid, correct ? 1 : 0, correct ? 0 : 1, correct ? 1 : 0, when);
  if (!correct) {
    d.prepare(`INSERT INTO wrong_book (user_id, qid, wrong_count, reason, source, mastered, added_at, last_wrong_at) VALUES (?,?,1,'','auto',0,?,?)
      ON CONFLICT(user_id, qid) DO UPDATE SET wrong_count = wrong_count + 1, mastered = 0, last_wrong_at = excluded.last_wrong_at`)
      .run(userId, qid, when, when);
  } else {
    d.prepare('UPDATE wrong_book SET mastered=1 WHERE user_id=? AND qid=?').run(userId, qid);
  }
}

function normChosen(chosen) {
  let arr = [];
  if (Array.isArray(chosen)) arr = chosen.map((x) => String(x).toUpperCase());
  else arr = String(chosen || '').toUpperCase().split('');
  return Array.from(new Set(arr.filter((x) => /^[A-H]$/.test(x)))).sort().join('');
}

function getQuestionOrThrow(qid, needUsable = true) {
  const q = qById.get(String(qid || ''));
  if (!q) throw bad('题目不存在');
  if (needUsable && !q.usable) throw bad('这道题选项残缺，不能作答');
  return q;
}

function gradeAndRecord(userId, qid, chosen, when) {
  const q = getQuestionOrThrow(qid);
  const c = normChosen(chosen);
  const correct = c.length > 0 && c === q.answer;
  recordAnswer(userId, q.id, correct, when);
  return { qid: q.id, chosen: c, answer: q.answer, correct };
}

function validateChapters(chapters) {
  if (!Array.isArray(chapters) || chapters.length === 0) throw bad('至少选一个章节');
  const uniq = new Map();
  for (const ch of chapters) {
    const subject = String(ch && ch.subject || '').trim();
    const chapter = String(ch && ch.chapter || '').trim();
    if (!chapterSet.has(subject + '\u0001' + chapter)) throw bad('章节不存在：' + chapter);
    uniq.set(subject + '\u0001' + chapter, { subject, chapter });
  }
  if (uniq.size > 60) throw bad('章节太多');
  return Array.from(uniq.values());
}

function deleteUserBusinessData(userId) {
  for (const t of ['question_state', 'wrong_book', 'favorites', 'notes', 'corrections', 'collection_chapters', 'collections', 'seq_progress', 'exam_records']) {
    if (t === 'collection_chapters') {
      d.prepare('DELETE FROM collection_chapters WHERE collection_id IN (SELECT id FROM collections WHERE user_id=?)').run(userId);
    } else {
      d.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(userId);
    }
  }
}

// ---------- HTTP helpers ----------
function sendJson(res, status, obj, extraHeaders = {}) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}
function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}
function readJson(req, limit = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, '提交的内容太大'));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const obj = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(obj && typeof obj === 'object' ? obj : {});
      } catch (_) {
        reject(bad('数据格式不对'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) return sendText(res, 403, '禁止访问');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendText(res, 404, '页面不存在');
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'same-origin',
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- 路由 ----------
async function handleApi(req, res, url) {
  const method = req.method;
  const p = url.pathname;
  const cookies = auth.parseCookies(req);
  const token = cookies.sid || '';
  const userRow = auth.getUserByToken(d, token);

  // 同源校验（有 Origin 头时）；兼容反向代理：云端访问时 Host 可能被改写为内部地址
  if (method !== 'GET' && method !== 'HEAD' && req.headers.origin) {
    try {
      const o = new URL(req.headers.origin);
      const norm = (h) => String(h || '').split(',')[0].trim().toLowerCase();
      const allowed = [req.headers.host, req.headers['x-forwarded-host'], req.headers['x-original-host']]
        .map(norm).filter(Boolean);
      const oh = o.host.toLowerCase();
      const on = o.hostname.toLowerCase();
      const sameHost = allowed.some((h) => h === oh || h.split(':')[0] === on);
      // 经过反向代理时（存在 x-forwarded-* 头）放宽同源比对；本地直连仍严格校验
      const viaProxy = !!(req.headers['x-forwarded-host'] || req.headers['x-forwarded-proto'] || req.headers['x-forwarded-for']);
      if (!sameHost && !viaProxy) throw forbidden('来源不对');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw forbidden('来源不对');
    }
  }

  const needUser = () => {
    if (!userRow) throw new HttpError(401, '请先登录');
    return userRow;
  };
  const needAdmin = () => {
    const u = needUser();
    if (!isAdminRole(u.role)) throw forbidden('需要管理员权限');
    return u;
  };
  const setSessionCookie = (sess) => {
    res.setHeader('Set-Cookie', `sid=${sess.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sess.maxAge}`);
  };

  // ---- 认证 ----
  if (method === 'POST' && p === '/api/auth/login') {
    const body = await readJson(req, 10000);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) throw bad('请输入用户名和密码');
    const row = d.prepare('SELECT id, username, nickname, role, title, created_at, password_hash FROM users WHERE username=?').get(username);
    if (!row || !auth.verifyPassword(password, row.password_hash)) throw new HttpError(401, '用户名或密码不对');
    const sess = auth.createSession(d, row.id);
    setSessionCookie(sess);
    return sendJson(res, 200, { user: auth.publicUser(row) });
  }

  if (method === 'POST' && p === '/api/auth/register') {
    const body = await readJson(req, 10000);
    const invite = String(body.invite || '').trim().toUpperCase();
    const username = String(body.username || '').trim();
    const nickname = String(body.nickname || '').trim();
    const password = String(body.password || '');
    if (!invite || invite !== getInvite().toUpperCase()) throw bad('邀请码不对，请向管理员要邀请码');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) throw bad('用户名要 3~20 位，只能用字母、数字、下划线');
    if (nickname.length < 1 || nickname.length > 20) throw bad('昵称要 1~20 个字');
    if (password.length < 6 || password.length > 32) throw bad('密码要 6~32 位');
    if (d.prepare('SELECT id FROM users WHERE username=?').get(username)) throw new HttpError(409, '这个用户名已有人用，换一个或直接登录');
    const when = nowIso();
    const info = d.prepare("INSERT INTO users (username, nickname, password_hash, role, title, created_at) VALUES (?,?,?,'user','',?)").run(username, nickname, auth.hashPassword(password), when);
    const uid = Number(info.lastInsertRowid);
    d.prepare('INSERT OR IGNORE INTO user_settings (user_id, auto_next, stay_seconds, updated_at) VALUES (?,1,1,?)').run(uid, when);
    const row = d.prepare('SELECT id, username, nickname, role, title, created_at FROM users WHERE id=?').get(uid);
    const sess = auth.createSession(d, uid);
    setSessionCookie(sess);
    return sendJson(res, 200, { user: auth.publicUser(row) });
  }

  if (method === 'POST' && p === '/api/auth/logout') {
    if (token) d.prepare('DELETE FROM sessions WHERE token=?').run(token);
    res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }

  // ---- 我 ----
  if (method === 'GET' && p === '/api/me') {
    const u = needUser();
    return sendJson(res, 200, { user: auth.publicUser(u), settings: getSettings(u.id), app: { name: '学习题库', version: '2.1.0' } });
  }

  if (method === 'POST' && p === '/api/me/password') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const oldPassword = String(body.oldPassword || '');
    const newPassword = String(body.newPassword || '');
    const row = d.prepare('SELECT password_hash FROM users WHERE id=?').get(u.id);
    if (!auth.verifyPassword(oldPassword, row.password_hash)) throw bad('原密码不对');
    if (newPassword.length < 6 || newPassword.length > 32) throw bad('新密码要 6~32 位');
    d.prepare('UPDATE users SET password_hash=? WHERE id=?').run(auth.hashPassword(newPassword), u.id);
    d.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(u.id, token);
    return sendJson(res, 200, { ok: true });
  }

  // ---- 题库 / 状态 ----
  if (method === 'GET' && p === '/api/bank') {
    needUser();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
    return res.end(BANK_JSON);
  }
  if (method === 'GET' && p === '/api/state') {
    const u = needUser();
    return sendJson(res, 200, getState(u.id));
  }

  // ---- 设置 ----
  if (method === 'PUT' && p === '/api/settings') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const cur = getSettings(u.id);
    let autoNext = cur.autoNext;
    let staySeconds = cur.staySeconds;
    if (body.autoNext !== undefined) autoNext = !!body.autoNext;
    if (body.staySeconds !== undefined) {
      const v = Number(body.staySeconds);
      if (!Number.isFinite(v) || v < 0.5 || v > 5) throw bad('停留秒数只能 0.5~5 秒');
      staySeconds = v;
    }
    d.prepare(`INSERT INTO user_settings (user_id, auto_next, stay_seconds, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET auto_next=excluded.auto_next, stay_seconds=excluded.stay_seconds, updated_at=excluded.updated_at`)
      .run(u.id, autoNext ? 1 : 0, staySeconds, nowIso());
    return sendJson(res, 200, { settings: getSettings(u.id) });
  }

  // ---- 作答（练习） ----
  if (method === 'POST' && p === '/api/answer') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const when = nowIso();
    let result;
    dbm.tx(() => { result = gradeAndRecord(u.id, body.qid, body.chosen, when); });
    const wrongItem = getWrongItem(u.id, result.qid);
    return sendJson(res, 200, { ...result, wrongItem, stats: getState(u.id).stats });
  }

  // ---- 模拟考试 ----
  if (method === 'POST' && p === '/api/exams') {
    const u = needUser();
    const body = await readJson(req, 2 * 1024 * 1024);
    const items = body.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 500) throw bad('试卷内容不对');
    const seen = new Set();
    for (const it of items) {
      const q = getQuestionOrThrow(it && it.qid);
      if (seen.has(q.id)) throw bad('试卷里有重复题目');
      seen.add(q.id);
    }
    const title = String(body.title || '').trim().slice(0, 80) || '模拟考试';
    const durationSec = Math.max(0, Math.min(86400, Math.round(Number(body.durationSec) || 0)));
    const usedSec = Math.max(0, Math.min(86400, Math.round(Number(body.usedSec) || 0)));
    const when = nowIso();
    let detail;
    let recordId;
    dbm.tx(() => {
      detail = items.map((it) => gradeAndRecord(u.id, it.qid, it.chosen, when));
      const total = detail.length;
      const answered = detail.filter((x) => x.chosen.length > 0).length;
      const correct = detail.filter((x) => x.correct).length;
      const score = Math.round((correct / total) * 100);
      const info = d.prepare('INSERT INTO exam_records (user_id, title, total, answered, correct, score, duration_sec, used_sec, detail, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(u.id, title, total, answered, correct, score, durationSec, usedSec, JSON.stringify(detail), when);
      recordId = Number(info.lastInsertRowid);
    });
    const total = detail.length;
    const answered = detail.filter((x) => x.chosen.length > 0).length;
    const correct = detail.filter((x) => x.correct).length;
    return sendJson(res, 200, {
      id: recordId, title, total, answered, correct, score: Math.round((correct / total) * 100),
      durationSec, usedSec, createdAt: when, detail, stats: getState(u.id).stats,
    });
  }

  let m = p.match(/^\/api\/exams\/(\d+)$/);
  if (method === 'GET' && m) {
    const u = needUser();
    const r = d.prepare('SELECT id, title, total, answered, correct, score, duration_sec, used_sec, detail, created_at FROM exam_records WHERE id=? AND user_id=?').get(Number(m[1]), u.id);
    if (!r) throw new HttpError(404, '记录不存在');
    return sendJson(res, 200, {
      id: r.id, title: r.title, total: r.total, answered: r.answered, correct: r.correct, score: r.score,
      durationSec: r.duration_sec, usedSec: r.used_sec, createdAt: r.created_at, detail: JSON.parse(r.detail),
    });
  }

  // ---- 错题集 ----
  if (method === 'POST' && p === '/api/wrong') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const action = String(body.action || '');
    const qid = String(body.qid || '');
    if (action === 'add') {
      const q = getQuestionOrThrow(qid);
      const when = nowIso();
      if (!getWrongItem(u.id, q.id)) {
        d.prepare("INSERT INTO wrong_book (user_id, qid, wrong_count, reason, source, mastered, added_at) VALUES (?,?,0,'','manual',0,?)").run(u.id, q.id, when);
      }
      return sendJson(res, 200, { item: getWrongItem(u.id, q.id) });
    }
    if (action === 'remove') {
      d.prepare('DELETE FROM wrong_book WHERE user_id=? AND qid=?').run(u.id, qid);
      return sendJson(res, 200, { removed: true });
    }
    if (action === 'reason') {
      const reason = String(body.value || '').trim().slice(0, 500);
      const info = d.prepare('UPDATE wrong_book SET reason=? WHERE user_id=? AND qid=?').run(reason, u.id, qid);
      if (!info.changes) throw new HttpError(404, '这道题不在错题集里');
      return sendJson(res, 200, { item: getWrongItem(u.id, qid) });
    }
    throw bad('不支持的操作');
  }

  // ---- 收藏 ----
  if (method === 'POST' && p === '/api/favorites') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const q = getQuestionOrThrow(body.qid, false);
    const on = body.on === undefined ? true : !!body.on;
    if (on) {
      d.prepare('INSERT OR IGNORE INTO favorites (user_id, qid, created_at) VALUES (?,?,?)').run(u.id, q.id, nowIso());
    } else {
      d.prepare('DELETE FROM favorites WHERE user_id=? AND qid=?').run(u.id, q.id);
    }
    return sendJson(res, 200, { on });
  }

  // ---- 备注 ----
  if (method === 'PUT' && p === '/api/notes') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const q = getQuestionOrThrow(body.qid, false);
    const content = String(body.content || '').trim().slice(0, 2000);
    if (!content) {
      d.prepare('DELETE FROM notes WHERE user_id=? AND qid=?').run(u.id, q.id);
      return sendJson(res, 200, { note: null });
    }
    const when = nowIso();
    d.prepare(`INSERT INTO notes (user_id, qid, content, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id, qid) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at`).run(u.id, q.id, content, when);
    return sendJson(res, 200, { note: { qid: q.id, content, updatedAt: when } });
  }

  // ---- 纠错 ----
  if (method === 'POST' && p === '/api/corrections') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const q = getQuestionOrThrow(body.qid, false);
    const content = String(body.content || '').trim().slice(0, 1000);
    if (!content) throw bad('请写明哪里有问题');
    const when = nowIso();
    const info = d.prepare('INSERT INTO corrections (user_id, qid, content, created_at) VALUES (?,?,?,?)').run(u.id, q.id, content, when);
    return sendJson(res, 200, { item: { id: Number(info.lastInsertRowid), qid: q.id, content, createdAt: when } });
  }
  m = p.match(/^\/api\/corrections\/(\d+)$/);
  if (method === 'DELETE' && m) {
    const u = needUser();
    d.prepare('DELETE FROM corrections WHERE id=? AND user_id=?').run(Number(m[1]), u.id);
    return sendJson(res, 200, { removed: true });
  }

  // ---- 我的题集 ----
  if (method === 'POST' && p === '/api/collections') {
    const u = needUser();
    const body = await readJson(req, 200000);
    const name = String(body.name || '').trim().slice(0, 30);
    if (!name) throw bad('请给题集起个名字');
    const chapters = validateChapters(body.chapters);
    let id;
    dbm.tx(() => {
      const info = d.prepare('INSERT INTO collections (user_id, name, created_at) VALUES (?,?,?)').run(u.id, name, nowIso());
      id = Number(info.lastInsertRowid);
      const ins = d.prepare('INSERT INTO collection_chapters (collection_id, subject, chapter) VALUES (?,?,?)');
      for (const c of chapters) ins.run(id, c.subject, c.chapter);
    });
    return sendJson(res, 200, { collection: mapCollection(d.prepare('SELECT id, name, created_at FROM collections WHERE id=?').get(id)) });
  }
  m = p.match(/^\/api\/collections\/(\d+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    const u = needUser();
    const id = Number(m[1]);
    const row = d.prepare('SELECT id, name, created_at FROM collections WHERE id=? AND user_id=?').get(id, u.id);
    if (!row) throw new HttpError(404, '题集不存在');
    if (method === 'DELETE') {
      d.prepare('DELETE FROM collections WHERE id=? AND user_id=?').run(id, u.id);
      return sendJson(res, 200, { removed: true });
    }
    const body = await readJson(req, 200000);
    const name = body.name === undefined ? row.name : String(body.name || '').trim().slice(0, 30);
    if (!name) throw bad('请给题集起个名字');
    const chapters = body.chapters === undefined ? null : validateChapters(body.chapters);
    dbm.tx(() => {
      d.prepare('UPDATE collections SET name=? WHERE id=?').run(name, id);
      if (chapters) {
        d.prepare('DELETE FROM collection_chapters WHERE collection_id=?').run(id);
        const ins = d.prepare('INSERT INTO collection_chapters (collection_id, subject, chapter) VALUES (?,?,?)');
        for (const c of chapters) ins.run(id, c.subject, c.chapter);
      }
    });
    return sendJson(res, 200, { collection: mapCollection(d.prepare('SELECT id, name, created_at FROM collections WHERE id=?').get(id)) });
  }

  // ---- 顺序练习进度 ----
  if (method === 'PUT' && p === '/api/seq') {
    const u = needUser();
    const body = await readJson(req, 10000);
    const key = String(body.key || '').trim().slice(0, 120);
    const position = Math.max(0, Math.min(100000, Math.round(Number(body.position) || 0)));
    if (!key) throw bad('缺少范围标识');
    d.prepare(`INSERT INTO seq_progress (user_id, scope_key, position, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id, scope_key) DO UPDATE SET position=excluded.position, updated_at=excluded.updated_at`).run(u.id, key, position, nowIso());
    return sendJson(res, 200, { ok: true });
  }

  // ---- 备份 / 恢复 / 清空 ----
  if (method === 'GET' && p === '/api/backup') {
    const u = needUser();
    const qs = d.prepare('SELECT qid, right_count, wrong_count, last_result, last_at FROM question_state WHERE user_id=?').all(u.id)
      .map((r) => ({ qid: r.qid, rightCount: r.right_count, wrongCount: r.wrong_count, lastResult: r.last_result, lastAt: r.last_at }));
    const exams = d.prepare('SELECT id, title, total, answered, correct, score, duration_sec, used_sec, detail, created_at FROM exam_records WHERE user_id=? ORDER BY id').all(u.id)
      .map((r) => ({ title: r.title, total: r.total, answered: r.answered, correct: r.correct, score: r.score, durationSec: r.duration_sec, usedSec: r.used_sec, createdAt: r.created_at, detail: JSON.parse(r.detail) }));
    const collections = d.prepare('SELECT id, name, created_at FROM collections WHERE user_id=? ORDER BY id').all(u.id)
      .map((c) => ({ name: c.name, createdAt: c.created_at, chapters: d.prepare('SELECT subject, chapter FROM collection_chapters WHERE collection_id=?').all(c.id).map((r) => ({ subject: r.subject, chapter: r.chapter })) }));
    const seqProgress = {};
    for (const r of d.prepare('SELECT scope_key, position FROM seq_progress WHERE user_id=?').all(u.id)) seqProgress[r.scope_key] = r.position;
    return sendJson(res, 200, {
      meta: { app: '学习题库', version: '2.1.0', exportedAt: nowIso(), username: u.username, nickname: u.nickname },
      data: {
        settings: getSettings(u.id),
        questionState: qs,
        wrongBook: d.prepare('SELECT qid, wrong_count, reason, source, mastered, added_at, last_wrong_at FROM wrong_book WHERE user_id=?').all(u.id)
          .map((r) => ({ qid: r.qid, wrongCount: r.wrong_count, reason: r.reason, source: r.source, mastered: !!r.mastered, addedAt: r.added_at, lastWrongAt: r.last_wrong_at })),
        favorites: d.prepare('SELECT qid, created_at FROM favorites WHERE user_id=?').all(u.id).map((r) => ({ qid: r.qid, createdAt: r.created_at })),
        notes: d.prepare('SELECT qid, content, updated_at FROM notes WHERE user_id=?').all(u.id).map((r) => ({ qid: r.qid, content: r.content, updatedAt: r.updated_at })),
        corrections: d.prepare('SELECT qid, content, created_at FROM corrections WHERE user_id=?').all(u.id).map((r) => ({ qid: r.qid, content: r.content, createdAt: r.created_at })),
        collections,
        seqProgress,
        exams,
      },
    });
  }

  if (method === 'POST' && p === '/api/backup/import') {
    const u = needUser();
    const body = await readJson(req, 30 * 1024 * 1024);
    const data = body && body.data;
    if (!data || typeof data !== 'object') throw bad('备份文件格式不对');
    const arr = (x) => (Array.isArray(x) ? x : []);
    const when = nowIso();
    const counts = {};
    dbm.tx(() => {
      deleteUserBusinessData(u.id);
      const qs = arr(data.questionState);
      for (const r of qs) {
        if (!r || !qById.has(String(r.qid))) continue;
        d.prepare('INSERT OR REPLACE INTO question_state (user_id, qid, right_count, wrong_count, last_result, last_at) VALUES (?,?,?,?,?,?)')
          .run(u.id, String(r.qid), Math.max(0, Math.floor(Number(r.rightCount) || 0)), Math.max(0, Math.floor(Number(r.wrongCount) || 0)), r.lastResult ? 1 : 0, r.lastAt || when);
      }
      counts.questionState = qs.length;
      const wb = arr(data.wrongBook);
      for (const r of wb) {
        if (!r || !qById.has(String(r.qid))) continue;
        d.prepare("INSERT OR REPLACE INTO wrong_book (user_id, qid, wrong_count, reason, source, mastered, added_at, last_wrong_at) VALUES (?,?,?,?,?,?,?,?)")
          .run(u.id, String(r.qid), Math.max(0, Math.floor(Number(r.wrongCount) || 0)), String(r.reason || '').slice(0, 500), r.source === 'manual' ? 'manual' : 'auto', r.mastered ? 1 : 0, r.addedAt || when, r.lastWrongAt || null);
      }
      counts.wrongBook = wb.length;
      for (const r of arr(data.favorites)) {
        if (!r || !qById.has(String(r.qid))) continue;
        d.prepare('INSERT OR IGNORE INTO favorites (user_id, qid, created_at) VALUES (?,?,?)').run(u.id, String(r.qid), r.createdAt || when);
      }
      counts.favorites = arr(data.favorites).length;
      for (const r of arr(data.notes)) {
        if (!r || !qById.has(String(r.qid))) continue;
        const content = String(r.content || '').trim().slice(0, 2000);
        if (!content) continue;
        d.prepare('INSERT OR REPLACE INTO notes (user_id, qid, content, updated_at) VALUES (?,?,?,?)').run(u.id, String(r.qid), content, r.updatedAt || when);
      }
      counts.notes = arr(data.notes).length;
      for (const r of arr(data.corrections)) {
        if (!r || !qById.has(String(r.qid))) continue;
        const content = String(r.content || '').trim().slice(0, 1000);
        if (!content) continue;
        d.prepare('INSERT INTO corrections (user_id, qid, content, created_at) VALUES (?,?,?,?)').run(u.id, String(r.qid), content, r.createdAt || when);
      }
      counts.corrections = arr(data.corrections).length;
      for (const c of arr(data.collections)) {
        if (!c || !String(c.name || '').trim()) continue;
        const chapters = [];
        for (const ch of arr(c.chapters)) {
          if (ch && chapterSet.has(String(ch.subject || '') + '\u0001' + String(ch.chapter || ''))) chapters.push({ subject: String(ch.subject), chapter: String(ch.chapter) });
        }
        if (!chapters.length) continue;
        const info = d.prepare('INSERT INTO collections (user_id, name, created_at) VALUES (?,?,?)').run(u.id, String(c.name).trim().slice(0, 30), c.createdAt || when);
        const cid = Number(info.lastInsertRowid);
        const ins = d.prepare('INSERT OR IGNORE INTO collection_chapters (collection_id, subject, chapter) VALUES (?,?,?)');
        for (const ch of chapters) ins.run(cid, ch.subject, ch.chapter);
      }
      counts.collections = arr(data.collections).length;
      const seq = data.seqProgress && typeof data.seqProgress === 'object' ? data.seqProgress : {};
      for (const k of Object.keys(seq).slice(0, 500)) {
        d.prepare('INSERT OR REPLACE INTO seq_progress (user_id, scope_key, position, updated_at) VALUES (?,?,?,?)')
          .run(u.id, String(k).slice(0, 120), Math.max(0, Math.floor(Number(seq[k]) || 0)), when);
      }
      counts.seqProgress = Object.keys(seq).length;
      for (const e of arr(data.exams)) {
        if (!e || !Array.isArray(e.detail)) continue;
        d.prepare('INSERT INTO exam_records (user_id, title, total, answered, correct, score, duration_sec, used_sec, detail, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(u.id, String(e.title || '模拟考试').slice(0, 80), Math.max(0, Math.floor(Number(e.total) || 0)), Math.max(0, Math.floor(Number(e.answered) || 0)), Math.max(0, Math.floor(Number(e.correct) || 0)), Math.max(0, Math.min(100, Math.floor(Number(e.score) || 0))), Math.max(0, Math.floor(Number(e.durationSec) || 0)), Math.max(0, Math.floor(Number(e.usedSec) || 0)), JSON.stringify(e.detail).slice(0, 5 * 1024 * 1024), e.createdAt || when);
      }
      counts.exams = arr(data.exams).length;
      if (data.settings && typeof data.settings === 'object') {
        const an = data.settings.autoNext === undefined ? 1 : (data.settings.autoNext ? 1 : 0);
        const ss = Math.max(0.5, Math.min(5, Number(data.settings.staySeconds) || 1));
        d.prepare(`INSERT INTO user_settings (user_id, auto_next, stay_seconds, updated_at) VALUES (?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET auto_next=excluded.auto_next, stay_seconds=excluded.stay_seconds, updated_at=excluded.updated_at`).run(u.id, an, ss, when);
      }
    });
    return sendJson(res, 200, { ok: true, counts, stats: getState(u.id).stats });
  }

  if (method === 'POST' && p === '/api/reset') {
    const u = needUser();
    const body = await readJson(req, 10000);
    if (body.confirm !== 'CLEAR') throw bad('需要二次确认');
    dbm.tx(() => deleteUserBusinessData(u.id));
    return sendJson(res, 200, { ok: true });
  }

  // ---- 管理员：账号管理（不接触他人做题数据） ----
  if (method === 'GET' && p === '/api/admin/users') {
    needAdmin();
    const rows = d.prepare("SELECT id, username, nickname, role, title, created_at FROM users ORDER BY CASE role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, id").all();
    return sendJson(res, 200, { users: rows.map((r) => ({ id: r.id, username: r.username, nickname: r.nickname, role: r.role, title: r.title || '', createdAt: r.created_at })) });
  }
  if (method === 'GET' && p === '/api/admin/invite') {
    needAdmin();
    return sendJson(res, 200, { invite: getInvite() });
  }
  if (method === 'PUT' && p === '/api/admin/invite') {
    needAdmin();
    const body = await readJson(req, 10000);
    const code = String(body.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,16}$/.test(code)) throw bad('邀请码要 4~16 位字母或数字');
    d.prepare("INSERT INTO app_settings (key, value) VALUES ('invite_code', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(code);
    return sendJson(res, 200, { invite: code });
  }
  m = p.match(/^\/api\/admin\/users\/(\d+)\/reset-password$/);
  if (method === 'POST' && m) {
    const actor = needAdmin();
    const target = d.prepare('SELECT id, role FROM users WHERE id=?').get(Number(m[1]));
    if (!target) throw new HttpError(404, '用户不存在');
    if (target.id === actor.id) throw bad('改自己的密码请用「修改密码」');
    if (target.role === 'super_admin') throw forbidden('不能重置超级管理员的密码');
    if (actor.role === 'admin' && target.role !== 'user') throw forbidden('管理员只能重置普通用户的密码');
    const body = await readJson(req, 10000);
    const password = String(body.password || '');
    if (password.length < 6 || password.length > 32) throw bad('新密码要 6~32 位');
    d.prepare('UPDATE users SET password_hash=? WHERE id=?').run(auth.hashPassword(password), target.id);
    d.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
    return sendJson(res, 200, { ok: true });
  }
  m = p.match(/^\/api\/admin\/users\/(\d+)\/role$/);
  if (method === 'POST' && m) {
    const actor = needAdmin();
    if (actor.role !== 'super_admin') throw forbidden('只有超级管理员能调整角色');
    const target = d.prepare('SELECT id, role FROM users WHERE id=?').get(Number(m[1]));
    if (!target) throw new HttpError(404, '用户不存在');
    if (target.role === 'super_admin') throw bad('不能修改超级管理员');
    const body = await readJson(req, 10000);
    const role = String(body.role || '');
    if (role !== 'admin' && role !== 'user') throw bad('角色不对');
    d.prepare('UPDATE users SET role=? WHERE id=?').run(role, target.id);
    return sendJson(res, 200, { ok: true, role });
  }

  throw new HttpError(404, '接口不存在');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (_) { return sendText(res, 400, '地址不对'); }
  if (p.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      if (res.headersSent) { try { res.end(); } catch (_) { /* ignore */ } return; }
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
      } else {
        console.error('[server error]', err);
        sendJson(res, 500, { error: '服务器出错了，请稍后重试' });
      }
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, '不支持的方法');
  serveStatic(req, res, url.pathname);
});

function start() {
  const created = ensureInvite();
  server.listen(PORT, HOST, () => {
    console.log('《学习题库》已启动：http://localhost:' + PORT);
    console.log('题库：' + bank.meta.total + ' 题，可作答 ' + bank.meta.usable + ' 题；第四季度范围 ' + bank.meta.q4Count + ' 题');
    console.log('数据库：' + dbm.DB_FILE);
    if (created) console.log('已初始化注册邀请码（管理员登录后可在「我的 → 账号管理」查看）');
  });
  return server;
}

if (require.main === module) start();

module.exports = { server, start, getInvite };
