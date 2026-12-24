'use strict';
/* 《学习题库》v2.1 前端：手机优先单页应用（原生 JS，无第三方依赖） */

const S = {
  user: null,
  bank: null,
  qById: new Map(),
  subjects: [],
  usable: [],
  q4Usable: [],
  chapterMap: new Map(),
  data: null,
  route: { name: 'login' },
  stack: [],
  tab: 'home',
  practice: null,
  lastPractice: null,
  practiceDone: null,
  exam: null,
  result: null,
  ui: { subject: null, noteQuery: '', showReview: false },
  drawCfg: null,
  examCfg: null,
  adminData: null,
  cloud: { session: null, error: '', busy: false, authMsg: '', backups: [], backupsLoaded: false, backupsErr: '', label: '', justSignedIn: false },
  ai: { qid: null, status: 'idle', text: '', error: '', fromCache: false, model: '', ctrl: null },
};
const $app = document.getElementById('app');

// ================= 工具 =================
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function pad2(n) { return String(n).padStart(2, '0'); }
function fmtNum(n) { return Number(n || 0).toLocaleString('en-US'); }
function truncate(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; }
function fmtDate(iso, short) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const base = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return short ? base.slice(5) : base;
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function roleText(u) {
  if (!u) return '';
  return u.role === 'super_admin' ? '超级管理员' : u.role === 'admin' ? '管理员' : (u.title || '普通用户');
}
function chKey(subject, chapter) { return subject + '\u0001' + chapter; }
function downloadFile(name, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

// ================= API =================
async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, init);
  let json = null;
  try { json = await res.json(); } catch (_) { /* ignore */ }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) resetToLogin();
    const err = new Error((json && json.error) || ('请求失败（' + res.status + '）'));
    err.status = res.status;
    throw err;
  }
  return json;
}

function resetToLogin() {
  clearPracticeTimer();
  if (S.exam && S.exam.timer) { clearInterval(S.exam.timer); S.exam.timer = null; }
  S.user = null; S.data = null; S.practice = null; S.lastPractice = null; S.practiceDone = null;
  S.exam = null; S.result = null; S.adminData = null; S.stack = []; S.tab = 'home';
  closeModal();
  S.route = { name: 'login' };
  render();
}

function toast(msg, type) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.textContent = '';
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'err' ? ' err' : '');
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => { if (el.parentNode === root) el.remove(); }, 260); }, 2100);
}

// ================= 弹窗 =================
function closeModal() {
  const m = document.getElementById('modal-mask');
  if (m) m.remove();
}
function openModal({ title, body = '', actions = [], onMount }) {
  closeModal();
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.id = 'modal-mask';
  const box = document.createElement('div');
  box.className = 'modal';
  box.innerHTML = `<div class="modal-title">${esc(title)}</div><div class="modal-body">${body}</div><div class="modal-actions"></div>`;
  const actWrap = box.querySelector('.modal-actions');
  const close = () => mask.remove();
  for (const a of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ' + (a.cls || '');
    b.textContent = a.label;
    b.addEventListener('click', async () => {
      try {
        if (a.onClick) {
          const r = await a.onClick(close, box);
          if (r === false) return;
        }
        close();
      } catch (err) {
        toast(err.message || '操作失败', 'err');
      }
    });
    actWrap.appendChild(b);
  }
  mask.appendChild(box);
  document.body.appendChild(mask);
  if (onMount) onMount(box, close);
  return close;
}
function confirmDlg(title, msg, okLabel = '确定', danger = false) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    openModal({
      title,
      body: `<p class="mtext">${esc(msg)}</p>`,
      actions: [
        { label: '取消', onClick: () => done(false) },
        { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => { done(true); } },
      ],
    });
  });
}

// ================= 索引 / 数据 =================
function buildIndex() {
  S.qById = new Map(); S.usable = []; S.q4Usable = []; S.chapterMap = new Map();
  for (const q of S.bank.questions) {
    S.qById.set(q.id, q);
    if (q.usable) {
      S.usable.push(q);
      if (q.q4) S.q4Usable.push(q);
      const k = chKey(q.subject, q.chapter);
      if (!S.chapterMap.has(k)) S.chapterMap.set(k, []);
      S.chapterMap.get(k).push(q);
    }
  }
  S.subjects = S.bank.meta.subjects || [];
  if (!S.ui.subject) {
    const first = S.subjects.find((s) => s.usable > 0) || S.subjects[0];
    S.ui.subject = first ? first.name : null;
  }
}
async function refreshState() { S.data = await api('/api/state'); }
function isFav(qid) { return S.data.favorites.some((f) => f.qid === qid); }
function wrongItem(qid) { return S.data.wrongBook.find((w) => w.qid === qid) || null; }
function noteOf(qid) { return S.data.notes.find((n) => n.qid === qid) || null; }
function localAfterAnswer(qid, correct, wrongItemRes, stats) {
  S.data.last[qid] = correct ? 1 : 0;
  if (stats) S.data.stats = stats;
  if (wrongItemRes) {
    const i = S.data.wrongBook.findIndex((w) => w.qid === wrongItemRes.qid);
    if (i >= 0) S.data.wrongBook[i] = wrongItemRes; else S.data.wrongBook.unshift(wrongItemRes);
  }
}

// ================= 范围 =================
function resolveScope(scope) {
  if (!scope || scope.kind === 'all') return S.usable;
  if (scope.kind === 'q4') return S.q4Usable;
  if (scope.kind === 'chapters') {
    const set = new Set((scope.chapters || []).map((c) => chKey(c.subject, c.chapter)));
    return S.usable.filter((q) => set.has(chKey(q.subject, q.chapter)));
  }
  if (scope.kind === 'collection') {
    const col = S.data.collections.find((c) => c.id === scope.id);
    if (!col) return [];
    const set = new Set(col.chapters.map((c) => chKey(c.subject, c.chapter)));
    return S.usable.filter((q) => set.has(chKey(q.subject, q.chapter)));
  }
  return [];
}
function scopeSummary(scope) {
  if (!scope || scope.kind === 'all') return `全部题库（可作答 ${fmtNum(S.usable.length)} 题）`;
  if (scope.kind === 'q4') return `2026 第四季度考核题集（可作答 ${fmtNum(S.q4Usable.length)} 题）`;
  if (scope.kind === 'chapters') {
    const chs = scope.chapters || [];
    if (!chs.length) return '还没选章节';
    if (chs.length === 1) return `${chs[0].subject} · ${chs[0].chapter}`;
    return `自选 ${chs.length} 个章节（可作答 ${fmtNum(resolveScope(scope).length)} 题）`;
  }
  if (scope.kind === 'collection') {
    const col = S.data.collections.find((c) => c.id === scope.id);
    return col ? `题集：${col.name}（可作答 ${fmtNum(resolveScope(scope).length)} 题）` : '题集不存在';
  }
  return '';
}
function scopeFromKey(key) {
  if (key === 'q4') return { kind: 'q4' };
  if (String(key).startsWith('col:')) return { kind: 'collection', id: Number(String(key).slice(4)) };
  return { kind: 'all' };
}
function countChapters(keySet) {
  let n = 0;
  for (const k of keySet) n += (S.chapterMap.get(k) || []).length;
  return n;
}

// ================= 路由 =================
const TAB_OF = {
  home: 'home', chapters: 'home', draw: 'home', examSetup: 'home', collections: 'home', collection: 'home', collectionEdit: 'home',
  practice: 'home', exam: 'home', result: 'home', practiceDone: 'home',
  wrong: 'wrong', fav: 'fav',
  me: 'me', notes: 'me', corrections: 'me', records: 'me', settings: 'me', password: 'me', backup: 'me', admin: 'me', cloud: 'me',
};
const NO_TABBAR = new Set(['practice', 'exam', 'result', 'practiceDone', 'book', 'login', 'register']);
function go(name, params = {}) {
  if (S.route && S.route.name && S.route.name !== name) S.stack.push({ ...S.route });
  S.route = { name, ...params };
  const t = TAB_OF[name]; if (t) S.tab = t;
  render();
  window.scrollTo(0, 0);
}
function goTab(tab) {
  S.stack = [];
  S.tab = tab;
  S.route = { name: tab };
  render();
  window.scrollTo(0, 0);
}
function back() {
  const prev = S.stack.pop();
  if (prev) {
    S.route = prev;
    const t = TAB_OF[prev.name]; if (t) S.tab = t;
  } else {
    S.route = { name: S.tab || 'home' };
  }
  render();
  window.scrollTo(0, 0);
}

function tabbar(active) {
  const items = [
    { t: 'home', label: '练习', icon: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>' },
    { t: 'wrong', label: '错题', icon: '<path d="M6 4h9l4 4v12H6z"/><path d="M9 11l5 5M14 11l-5 5"/>' },
    { t: 'fav', label: '收藏', icon: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>' },
    { t: 'me', label: '我的', icon: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c1-4 4-5.5 7-5.5s6 1.5 7 5.5"/>' },
  ];
  return `<div class="tabbar">${items.map((it) => `<button class="tab ${active === it.t ? 'on' : ''}" data-act="tab" data-tab="${it.t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${it.icon}</svg>${it.label}<span class="dotmark"></span></button>`).join('')}</div>`;
}
function topbar(title, opts = {}) {
  const backBtn = opts.back === false ? '<span style="width:34px;flex:none"></span>' : '<button class="icon-btn" data-act="back">‹</button>';
  return `<div class="topbar">${backBtn}<div class="ttl">${esc(title)}</div>${opts.right || '<span style="width:34px;flex:none"></span>'}</div>`;
}
const VIEWS = {
  home: renderHome, chapters: renderChapters, draw: renderDraw, examSetup: renderExamSetup,
  practice: renderPractice, exam: renderExam, result: renderResult, practiceDone: renderPracticeDone,
  wrong: renderWrong, fav: renderFav, me: renderMe,
  collections: renderCollections, collection: renderCollectionDetail, collectionEdit: renderCollectionEdit,
  notes: renderNotes, corrections: renderCorrections, records: renderRecords, settings: renderSettings,
  password: renderPassword, backup: renderBackup, admin: renderAdmin, book: renderBook,
  cloud: renderCloud,
};
function render() {
  if (!S.user) {
    $app.innerHTML = S.route.name === 'register' ? renderRegister() : renderLogin();
    return;
  }
  const fn = VIEWS[S.route.name];
  if (!fn) { S.route = { name: 'home' }; S.tab = 'home'; $app.innerHTML = renderHome(); return; }
  $app.innerHTML = fn();
}

// ================= 登录 / 注册 =================
function renderLogin() {
  return `<div class="auth-scr">
    <div class="login-top"><div class="login-logo">学</div><h1>学习题库</h1><p>7 学科 · 5,587 道可作答题 · 随时随地刷题</p></div>
    <div class="login-card">
      <form data-form="login" novalidate>
        <div class="field"><label>用户名</label><input class="inp" name="username" autocomplete="username" placeholder="输入你的账号" required></div>
        <div class="field"><label>密码</label><input class="inp" type="password" name="password" autocomplete="current-password" placeholder="输入密码" required></div>
        <div class="form-err"></div>
        <button class="btn grad block" type="submit">登 录</button>
      </form>
      <div class="login-link-row"><button class="linklike" data-act="nav" data-to="register">没有账号？用邀请码注册 ›</button></div>
    </div>
    <div class="login-foot">数据存在服务器 · 换手机登录同一账户，进度还在<br>7 学科 · 5,671 题 · 第四季度考核 1,001 题</div>
  </div>`;
}
function renderRegister() {
  return `<div class="auth-scr">
    <div class="login-top" style="padding-bottom:46px"><div class="login-logo">学</div><h1>邀请码注册</h1><p>向管理员要邀请码，自己设用户名和密码</p></div>
    <div class="login-card">
      <form data-form="register" novalidate>
        <div class="field"><label>邀请码（必填）</label><input class="inp" name="invite" placeholder="邀请码，如 K8F2Q9" autocomplete="off" required></div>
        <div class="field"><label>用户名（登录用，3~20 位字母 / 数字 / 下划线）</label><input class="inp" name="username" placeholder="字母、数字或下划线" autocomplete="username" required></div>
        <div class="field"><label>昵称（显示用，如：小王）</label><input class="inp" name="nickname" placeholder="别人看到的名字" maxlength="20" required></div>
        <div class="field"><label>密码（至少 6 位）</label><input class="inp" type="password" name="password" placeholder="至少 6 位" autocomplete="new-password" required></div>
        <div class="field"><label>确认密码</label><input class="inp" type="password" name="password2" placeholder="再输一次密码" autocomplete="new-password" required></div>
        <div class="form-err"></div>
        <button class="btn grad block" type="submit">注册并登录</button>
      </form>
      <p class="form-hint" style="margin:10px 0 0">邀请码由管理员提供；每人一个账户，进度、错题、笔记只存自己账户里，别人看不到。</p>
      <div class="login-link-row"><button class="linklike" data-act="nav" data-to="login">‹ 已有账号，去登录</button></div>
    </div>
  </div>`;
}

// ================= 首页 =================
function renderHome() {
  const st = S.data.stats;
  const wrongN = S.data.wrongBook.length;
  const favN = S.data.favorites.length;
  const acc = (st.attemptsRight + st.attemptsWrong) ? (st.accuracy * 100).toFixed(1) : '0.0';
  return `<div class="screen">
    <div class="home-head">
      <div class="home-bar"><div class="brand">学习题库</div><div class="who">${esc(S.user.nickname)} · ${esc(roleText(S.user))}</div></div>
      <div class="stat-hero">
        <div class="stat-top"><span>练习进度</span><span>已练 ${fmtNum(st.answered)} / ${fmtNum(S.usable.length)}</span></div>
        <div class="stat-big"><b>${acc}%</b><span>累计正确率</span></div>
        <div class="stat-cells">
          <div class="stat-cell"><b>${fmtNum(wrongN)}</b>错题</div>
          <div class="stat-cell"><b>${fmtNum(favN)}</b>收藏</div>
          <div class="stat-cell"><b>${fmtNum(S.q4Usable.length)}</b>第四季度可练</div>
        </div>
      </div>
    </div>
    <div class="body">
      <div class="entry-grid">
        <button class="entry" data-act="start-seq"><div class="eico">顺</div><b>顺序练习</b><span>全库按顺序，接着上次练</span></button>
        <button class="entry" data-act="nav" data-to="chapters"><div class="eico">章</div><b>章节练习</b><span>7 学科 · 每章对错对比</span></button>
        <button class="entry" data-act="nav" data-to="draw"><div class="eico">抽</div><b>抽题练习</b><span>选范围随机抽，即时判</span></button>
        <button class="entry" data-act="nav" data-to="examSetup"><div class="eico">考</div><b>模拟考试</b><span>自选题型题数 + 计时</span></button>
      </div>
      <button class="entry feature" data-act="nav" data-to="collection" data-id="q4">
        <div class="eico">四</div><div class="etxt"><b>第四季度考核</b><span>2026 第四季度范围 · 1,001 题（可作答 ${fmtNum(S.q4Usable.length)} 题）· 快捷题集</span></div><span class="arrow">›</span>
      </button>
      <button class="entry feature" data-act="nav" data-to="collections">
        <div class="eico">集</div><div class="etxt"><b>我的题集</b><span>合并章节当本季度刷题内容，可解开</span></div><span class="arrow">›</span>
      </button>
      <div class="quick-row">
        <button class="btn ghost" data-act="start-wrong">错题重练（${wrongN}）</button>
        <button class="btn ghost" data-act="start-fav">收藏重练（${favN}）</button>
      </div>
    </div>
    ${tabbar('home')}
  </div>`;
}

// ================= 章节练习（每章一条对错对比进度条） =================
function chapterBar(subject, chapter) {
  const qs = S.chapterMap.get(chKey(subject, chapter)) || [];
  let r = 0, w = 0;
  for (const q of qs) {
    const v = S.data.last[q.id];
    if (v === 1) r++; else if (v === 0) w++;
  }
  const n = qs.length;
  return { r, w, n, ok: n ? (r / n) * 100 : 0, no: n ? (w / n) * 100 : 0 };
}
function renderChapters() {
  const subjName = S.ui.subject || (S.subjects[0] && S.subjects[0].name);
  const subj = S.subjects.find((s) => s.name === subjName) || { chapters: [] };
  const cards = subj.chapters.map((c) => {
    const b = chapterBar(subjName, c.name);
    return `<button class="ch-card" data-act="chapter" data-s="${esc(subjName)}" data-c="${esc(c.name)}" ${b.n ? '' : 'disabled'}>
      <div class="ch-top"><span>${esc(c.name)}</span><small>${b.n} 题</small></div>
      <div class="ch-bar"><span class="ok" style="width:${b.ok.toFixed(2)}%"></span><span class="no" style="width:${b.no.toFixed(2)}%"></span></div>
    </button>`;
  }).join('');
  return `<div class="screen">
    ${topbar('章节练习', { right: '<button class="pill-btn" data-act="scroll-note" style="visibility:hidden">占</button>' })}
    <div class="body">
      <div class="subj-chips">${S.subjects.map((s) => `<button class="chip ${s.name === subjName ? 'on' : ''}" data-act="subj" data-s="${esc(s.name)}">${esc(s.name)}</button>`).join('')}</div>
      <div class="ch-legend"><span><i class="l-ok"></i>答对</span><span><i class="l-no"></i>答错</span><span><i class="l-na"></i>还没练</span><span style="margin-left:auto">点章节开始顺序练习</span></div>
      ${cards || '<div class="empty"><b>这一科暂时没有题</b></div>'}
    </div>
    ${tabbar('home')}
  </div>`;
}

// ================= 抽题练习 =================
function defaultDrawCfg() {
  return { scope: { kind: 'all' }, count: 20, types: { '单选题': true, '多选题': true, '判断题': true } };
}
function renderDraw() {
  if (!S.drawCfg) S.drawCfg = defaultDrawCfg();
  const cfg = S.drawCfg;
  const pool = resolveScope(cfg.scope).filter((q) => cfg.types[q.type]);
  return `<div class="screen">
    ${topbar('抽题练习')}
    <div class="body">
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">抽题范围</div>
        <div class="range-card"><div class="rt"><b>${esc(scopeSummary(cfg.scope))}</b><span>可以选全部 / 章节 / 题集</span></div><button class="btn sm" data-act="scope-open" data-target="draw">更改</button></div>
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">题型（至少选一种）</div>
        <div class="chips">${['单选题', '多选题', '判断题'].map((t) => `<button class="chip ${cfg.types[t] ? 'on' : ''}" data-act="draw-type" data-t="${t}">${t}</button>`).join('')}</div>
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">抽几道题</div>
        <div class="input-row"><input class="inp" type="number" min="1" max="300" value="${cfg.count}" data-input="draw-count" style="width:100px"><span class="small muted">题</span><span class="small muted" style="margin-left:auto">符合条件的共 ${pool.length} 题</span></div>
      </div>
      <button class="btn grad block" data-act="draw-start">开始抽题</button>
    </div>
    ${tabbar('home')}
  </div>`;
}
function startDraw() {
  const cfg = S.drawCfg || defaultDrawCfg();
  const types = cfg.types;
  const pool = resolveScope(cfg.scope).filter((q) => types[q.type]);
  if (!pool.length) { toast('这个范围里没有符合条件的题', 'err'); return; }
  const n = Math.max(1, Math.min(pool.length, Math.min(300, parseInt(cfg.count, 10) || 20)));
  const qids = shuffle(pool).slice(0, n).map((q) => q.id);
  startPractice({ mode: 'draw', title: `抽题练习 · ${qids.length} 题`, scopeKey: null, qids });
}

// ================= 模拟考试设置 =================
function defaultExamCfg() {
  return { scope: { kind: 'all' }, counts: { '单选题': 20, '多选题': 10, '判断题': 10 }, minutes: 30 };
}
function renderExamSetup() {
  if (!S.examCfg) S.examCfg = defaultExamCfg();
  const cfg = S.examCfg;
  const pool = resolveScope(cfg.scope);
  const avail = (t) => pool.filter((q) => q.type === t).length;
  const total = ['单选题', '多选题', '判断题'].reduce((s, t) => s + Math.max(0, parseInt(cfg.counts[t], 10) || 0), 0);
  return `<div class="screen">
    ${topbar('模拟考试')}
    <div class="body">
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">考试范围</div>
        <div class="range-card"><div class="rt"><b>${esc(scopeSummary(cfg.scope))}</b><span>可以选全部 / 章节 / 题集</span></div><button class="btn sm" data-act="scope-open" data-target="exam">更改</button></div>
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">各题型题数</div>
        ${['单选题', '多选题', '判断题'].map((t) => `<div class="num-row"><label>${t}<br><span class="small muted" style="font-weight:600">范围里共 ${avail(t)} 题</span></label><input class="inp" type="number" min="0" max="200" value="${cfg.counts[t]}" data-input="exam-count" data-t="${t}"></div>`).join('')}
      </div>
      <div class="card">
        <div class="num-row" style="border-bottom:none"><label>考试时长</label><input class="inp" type="number" min="1" max="300" value="${cfg.minutes}" data-input="exam-minutes"><span class="small muted">分钟</span></div>
      </div>
      <div class="card" style="text-align:center"><div class="small muted">本场共</div><div style="font-size:26px;font-weight:900;color:var(--forest)" id="exam-total">${total} 题</div><div class="small muted">到时间自动交卷 · 考试中不显示对错</div></div>
      <button class="btn grad block" data-act="exam-start">开始考试</button>
    </div>
    ${tabbar('home')}
  </div>`;
}
function startExam() {
  const cfg = S.examCfg || defaultExamCfg();
  const pool = resolveScope(cfg.scope);
  const picked = [];
  for (const t of ['单选题', '多选题', '判断题']) {
    const n = Math.max(0, Math.floor(Number(cfg.counts[t]) || 0));
    if (!n) continue;
    const cand = shuffle(pool.filter((q) => q.type === t));
    if (cand.length < n) { toast(`范围内「${t}」只有 ${cand.length} 题，不够 ${n} 题`, 'err'); return; }
    picked.push(...cand.slice(0, n));
  }
  if (!picked.length) { toast('请至少给一种题型设置题数', 'err'); return; }
  const total = picked.length;
  const minutes = Math.max(1, Math.min(300, Math.floor(Number(cfg.minutes) || 30)));
  S.exam = {
    title: `模拟考试 · ${total} 题`, qids: shuffle(picked).map((q) => q.id), index: 0, answers: new Map(),
    durationSec: minutes * 60, startedAt: Date.now(), deadline: Date.now() + minutes * 60 * 1000,
    timer: null, sheetOpen: false, submitting: false,
  };
  S.route = { name: 'exam' }; S.tab = 'home';
  render(); window.scrollTo(0, 0);
  S.exam.timer = setInterval(tickExamTimer, 500);
}
function tickExamTimer() {
  const E = S.exam;
  if (!E || S.route.name !== 'exam') { if (E && E.timer) { clearInterval(E.timer); E.timer = null; } return; }
  const left = Math.max(0, Math.ceil((E.deadline - Date.now()) / 1000));
  const el = document.getElementById('exam-timer');
  if (el) { el.textContent = fmtDur(left); el.classList.toggle('warn', left <= 300); }
  if (left <= 0) {
    if (E.timer) { clearInterval(E.timer); E.timer = null; }
    toast('时间到，自动交卷');
    submitExam(true);
  }
}
function pickExamOption(k) {
  const E = S.exam;
  if (!E || E.submitting) return;
  const q = S.qById.get(E.qids[E.index]);
  if (!q) return;
  let set = E.answers.get(q.id);
  if (!set) { set = new Set(); E.answers.set(q.id, set); }
  if (q.type === '多选题') { if (set.has(k)) set.delete(k); else set.add(k); }
  else { set.clear(); set.add(k); }
  render();
}
function renderExam() {
  const E = S.exam; if (!E) return '';
  const q = S.qById.get(E.qids[E.index]); if (!q) return '';
  const set = E.answers.get(q.id) || new Set();
  const chosen = Array.from(set).sort().join('');
  const pct = Math.round(((E.index + 1) / E.qids.length) * 100);
  const left = Math.max(0, Math.ceil((E.deadline - Date.now()) / 1000));
  const isLast = E.index >= E.qids.length - 1;
  return `<div class="screen">
    <div class="topbar">
      <button class="icon-btn" data-act="exam-quit">‹</button>
      <div class="ttl">${esc(E.title)}</div>
      <span class="timer ${left <= 300 ? 'warn' : ''}" id="exam-timer">${fmtDur(left)}</span>
      <button class="pill-btn" data-act="sheet-toggle">题号 ▾</button>
    </div>
    <div class="body">
      <div class="progress-row"><span>第 ${E.index + 1} / ${E.qids.length} 题</span><div class="mini-bar"><i style="width:${pct}%"></i></div><span class="scope">考试中不显示对错</span></div>
      ${renderQuestionCard(q, { answered: false, chosen, answer: q.answer })}
      ${q.type === '多选题' && set.size ? `<div class="exp">已选 ${Array.from(set).sort().join(' ')}，交卷后统一判分（多选全对才得分）。</div>` : ''}
    </div>
    <div class="actionbar">
      <div class="act-row">
        <button class="act" data-act="exam-prev" ${E.index === 0 ? 'disabled' : ''}>上一题</button>
        <button class="act" data-act="exam-next" ${isLast ? 'disabled' : ''}>下一题</button>
        <button class="act primary" data-act="exam-submit">交卷</button>
      </div>
    </div>
    ${E.sheetOpen ? renderSheet('exam') : ''}
  </div>`;
}
async function submitExam(auto) {
  const E = S.exam; if (!E || E.submitting) return;
  if (E.timer) { clearInterval(E.timer); E.timer = null; }
  const items = E.qids.map((id) => {
    const s = E.answers.get(id);
    return { qid: id, chosen: s ? Array.from(s).sort().join('') : '' };
  });
  const unanswered = items.filter((x) => !x.chosen).length;
  if (!auto && unanswered > 0) {
    const ok = await confirmDlg('确认交卷', `还有 ${unanswered} 题没答，确定现在交卷吗？`, '确定交卷');
    if (!ok) {
      if (S.exam === E && S.route.name === 'exam') { E.timer = setInterval(tickExamTimer, 500); tickExamTimer(); }
      return;
    }
  }
  E.submitting = true;
  try {
    const usedSec = Math.min(E.durationSec, Math.round((Date.now() - E.startedAt) / 1000));
    const res = await api('/api/exams', { method: 'POST', body: { title: E.title, durationSec: E.durationSec, usedSec, items } });
    S.exam = null;
    await refreshState();
    S.result = { ...res, isRecord: false };
    S.ui.showReview = false;
    S.route = { name: 'result' }; S.tab = 'home';
    render(); window.scrollTo(0, 0);
    toast('已交卷，成绩出来了');
  } catch (err) {
    E.submitting = false;
    toast(err.message, 'err');
    if (S.exam === E && S.route.name === 'exam') { E.timer = setInterval(tickExamTimer, 500); tickExamTimer(); }
  }
}
function renderResult() {
  const R = S.result; if (!R) return '';
  const wrongN = R.total - R.correct;
  const review = S.ui.showReview ? `<div class="section-title">逐题回顾 <small>${R.total} 题</small></div>` + R.detail.map((it, i) => {
    const q = S.qById.get(it.qid); if (!q) return '';
    return `<div class="review-item">
      <div class="tags"><span class="tag solid">第 ${i + 1} 题</span><span class="tag">${esc(q.type)}</span><span class="tag">${esc(q.subject)} · ${esc(q.chapter)}</span>${it.correct ? '<span class="tag ok">答对</span>' : `<span class="tag bad">${it.chosen ? '答错' : '未答'}</span>`}</div>
      <div class="rq">${esc(q.stem)}</div>
      <div class="ans-line"><span class="${it.correct ? 'good' : 'bad'}">你的答案：${it.chosen ? esc(it.chosen.split('').join(' ')) : '未答'}</span><span class="good">正确答案：${esc(it.answer.split('').join(' '))}</span></div>
    </div>`;
  }).join('') : '';
  return `<div class="screen">
    <div class="topbar"><button class="icon-btn" data-act="result-home">‹</button><div class="ttl">${esc(R.title || '考试成绩')}</div><span style="width:34px;flex:none"></span></div>
    <div class="body">
      <div class="score-hero">
        <div class="lbl">${R.isRecord ? '学习记录 · ' + fmtDate(R.createdAt) : '本次成绩'}</div>
        <div class="big">${R.score}<small> 分</small></div>
        <div class="meta">答对 ${R.correct} / ${R.total} 题 · 正确率 ${R.total ? Math.round((R.correct / R.total) * 100) : 0}% · 用时 ${fmtDur(R.usedSec)}</div>
      </div>
      <div class="card" style="display:flex;gap:8px;text-align:center">
        <div style="flex:1"><div style="font-size:20px;font-weight:900;color:#17835A">${R.correct}</div><div class="small muted">答对</div></div>
        <div style="flex:1"><div style="font-size:20px;font-weight:900;color:#C0392B">${wrongN}</div><div class="small muted">答错 / 未答</div></div>
        <div style="flex:1"><div style="font-size:20px;font-weight:900;color:var(--forest)">${fmtDur(R.usedSec)}</div><div class="small muted">用时</div></div>
      </div>
      <p class="form-hint">答错的题已自动进错题集；本场考试已存入「我的 → 学习记录」。</p>
      <div class="btn-row">
        <button class="btn primary grow" data-act="toggle-review">${S.ui.showReview ? '收起逐题回顾' : '逐题回顾'}</button>
        <button class="btn grow" data-act="tab" data-tab="wrong">去看错题</button>
        <button class="btn grow" data-act="result-home">返回</button>
      </div>
      ${review}
    </div>
  </div>`;
}
function renderPracticeDone() {
  const D = S.practiceDone; if (!D) return '';
  const acc = D.answered ? Math.round((D.correct / D.answered) * 100) : 0;
  return `<div class="screen">
    <div class="topbar"><button class="icon-btn" data-act="pd-home">‹</button><div class="ttl">练习完成</div><span style="width:34px;flex:none"></span></div>
    <div class="body">
      <div class="done-hero"><div style="font-size:12px;opacity:.9;font-weight:700">${esc(D.title)}</div><div class="big">${D.correct} / ${D.answered}</div><div>答对 ${D.correct} 题 · 正确率 ${acc}% · 用时 ${fmtDur(D.durationSec)}</div></div>
      <p class="form-hint">${D.answered < D.total ? `本组共 ${D.total} 题，你做了 ${D.answered} 题。` : ''}答错的题已自动进错题集；答对的错题会标记为「已掌握」（可在错题集里手动移出）。</p>
      <div class="btn-row">
        <button class="btn primary grow" data-act="pd-again">再练一遍</button>
        <button class="btn grow" data-act="pd-home">返回</button>
      </div>
    </div>
  </div>`;
}

// ================= 做题页 =================
function renderQuestionCard(q, opts) {
  const chosenSet = new Set(String(opts.chosen || '').split(''));
  const optsHtml = q.options.map((o) => {
    let cls = '', mark = '';
    if (opts.answered) {
      if (opts.answer.includes(o.k)) { cls = 'correct'; mark = '✓ 正确答案'; }
      else if (chosenSet.has(o.k)) { cls = 'wrong'; mark = '✗ 你的选择'; }
    } else if (chosenSet.has(o.k)) {
      cls = 'picked';
    }
    return `<button class="opt ${cls}" data-act="opt" data-k="${esc(o.k)}" ${opts.answered ? 'disabled' : ''}><span class="key">${esc(o.k)}</span><span class="txt">${esc(o.v)}</span>${mark ? `<span class="mark">${mark}</span>` : ''}</button>`;
  }).join('');
  return `<div class="qcard">
    <div class="tags"><span class="tag solid">${esc(q.type)}</span><span class="tag">${esc(q.subject)} · ${esc(q.chapter)}</span>${q.subtype ? `<span class="tag warn">${esc(q.subtype)}</span>` : ''}</div>
    ${q.case_text ? `<div class="case-card"><div class="ct">病例 / 共用题干</div><p>${esc(q.case_text)}</p></div>` : ''}
    <div class="stem">${esc(q.stem)}</div>
    <div class="opts">${optsHtml}</div>
  </div>`;
}
function renderSheet(kind) {
  const isPractice = kind === 'practice';
  const src = isPractice ? S.practice : S.exam;
  if (!src) return '';
  const qids = src.qids;
  let answeredCount = 0;
  const nums = qids.map((id, i) => {
    let cls = '';
    if (isPractice) {
      const a = src.answers.get(id);
      if (a) { cls = a.correct ? 'ok' : 'bad'; answeredCount++; }
    } else {
      const s = src.answers.get(id);
      if (s && s.size) { cls = 'done'; answeredCount++; }
    }
    if (i === src.index) cls += ' cur';
    return `<button class="num ${cls}" data-act="jump" data-i="${i}">${i + 1}</button>`;
  }).join('');
  const legend = isPractice
    ? '<span><i class="dot"></i>未答</span><span><i class="dot ok"></i>答对</span><span><i class="dot bad"></i>答错</span><span><i class="dot cur"></i>当前</span>'
    : '<span><i class="dot"></i>未答</span><span><i class="dot" style="background:#E4F3F2;border-color:#9BC4C0"></i>已答</span><span><i class="dot cur"></i>当前</span>';
  return `<div class="sheet-wrap">
    <div class="sheet-mask" data-act="sheet-toggle"></div>
    <div class="sheet">
      <div class="sheet-head">题号面板<span>已答 ${answeredCount} / ${qids.length}</span></div>
      <div class="legend">${legend}</div>
      <div class="numgrid">${nums}</div>
    </div>
  </div>`;
}
function renderPractice() {
  const P = S.practice;
  if (!P) return `<div class="screen">${topbar('练习')}<div class="body"><div class="empty">练习已结束</div></div></div>`;
  const q = S.qById.get(P.qids[P.index]);
  if (!q) return '';
  const ans = P.answers.get(q.id);
  const answered = !!ans;
  const chosen = answered ? ans.chosen : Array.from(P.pending).sort().join('');
  const note = noteOf(q.id);
  const fav = isFav(q.id);
  const w = wrongItem(q.id);
  const pct = Math.round(((P.index + 1) / P.qids.length) * 100);
  const feedback = answered ? `<div class="feedback ${ans.correct ? 'good' : 'bad'}">${ans.correct ? '✓ 回答正确' : '✗ 回答错误'} · 正确答案：${esc(q.answer)}</div>
    ${renderAiBlock(q)}` : '';
  const noteHtml = note ? `<div class="note-mini">📝 我的备注：${esc(note.content)}</div>` : '';
  let bar = '';
  const isLast = P.index >= P.qids.length - 1;
  if (!answered) {
    if (q.type === '多选题') {
      bar = `<div class="auto-hint"><span>多选题：选齐后点「确认答案」（全对才得分）</span></div>
        <div class="act-row">
          ${P.index > 0 ? '<button class="act" data-act="prev">上一题</button>' : ''}
          <button class="act primary wide" data-act="confirm-multi" ${P.pending.size ? '' : 'disabled'}>确认答案${P.pending.size ? '（' + P.pending.size + '）' : ''}</button>
          <button class="act" data-act="next">${isLast ? '跳过并完成' : '跳过'}</button>
        </div>`;
    } else {
      bar = `<div class="act-row">
        ${P.index > 0 ? '<button class="act" data-act="prev">上一题</button>' : '<button class="act" disabled>上一题</button>'}
        <button class="act wide" data-act="next">${isLast ? '跳过并完成' : '跳过本题'}</button>
      </div>`;
    }
  } else {
    const autoOn = S.data.settings.autoNext && !P.stayOff;
    let hint;
    if (isLast) hint = `<div class="auto-hint"><span>已是本组最后一题</span><span class="sp"></span><button class="stay next" data-act="next">完成 ›</button></div>`;
    else if (autoOn) hint = `<div class="auto-hint"><span class="cd"></span><span><b>${S.data.settings.staySeconds}</b> 秒后自动下一题</span><span class="sp"></span><button class="stay" data-act="stay">留在本题</button><button class="stay next" data-act="next">下一题 ›</button></div>`;
    else hint = `<div class="auto-hint"><span>已作答</span><span class="sp"></span><button class="stay next" data-act="next">下一题 ›</button></div>`;
    bar = `${hint}
      <div class="act-row">
        ${P.index > 0 ? '<button class="act" data-act="prev">上一题</button>' : ''}
        <button class="act" data-act="act-correction" data-q="${q.id}">纠错</button>
        <button class="act" data-act="act-note" data-q="${q.id}">备注${note ? ' ●' : ''}</button>
        <button class="act" data-act="act-wrong" data-q="${q.id}">${w ? '移出错题' : '加入错题'}</button>
      </div>`;
  }
  return `<div class="screen">
    <div class="topbar">
      <button class="icon-btn" data-act="quit-practice">‹</button>
      <div class="ttl">${esc(P.title)}</div>
      <button class="icon-btn star ${fav ? 'on' : ''}" data-act="fav-toggle" data-q="${q.id}">${fav ? '★' : '☆'}</button>
      <button class="pill-btn" data-act="sheet-toggle">题号 ▾</button>
    </div>
    <div class="body">
      <div class="progress-row"><span>${P.index + 1} / ${P.qids.length}</span><div class="mini-bar"><i style="width:${pct}%"></i></div><span class="scope">${esc(P.title)}</span></div>
      ${renderQuestionCard(q, { answered, chosen, answer: q.answer })}
      ${feedback}
      ${noteHtml}
    </div>
    <div class="actionbar">${bar}</div>
    ${P.sheetOpen ? renderSheet('practice') : ''}
  </div>`;
}
function startPractice(opts) {
  clearPracticeTimer();
  if (!opts.qids || !opts.qids.length) { toast('这里还没有可练的题'); return; }
  let index = 0;
  if (opts.scopeKey) {
    const saved = S.data.seqProgress[opts.scopeKey];
    if (Number.isInteger(saved) && saved > 0 && saved < opts.qids.length) index = saved;
  }
  S.practice = {
    mode: opts.mode, title: opts.title, scopeKey: opts.scopeKey || null, qids: opts.qids.slice(), index,
    answers: new Map(), pending: new Set(), timer: null, stayOff: false, startedAt: Date.now(), sheetOpen: false,
  };
  S.lastPractice = { title: opts.title, mode: opts.mode, qids: opts.qids.slice(), scopeKey: opts.scopeKey || null };
  if (S.route && S.route.name && !['practice', 'practiceDone', 'result', 'exam'].includes(S.route.name)) S.stack.push({ ...S.route });
  S.route = { name: 'practice' }; S.tab = 'home';
  saveSeqPos();
  render(); window.scrollTo(0, 0);
}
function clearPracticeTimer() {
  if (S.practice && S.practice.timer) { clearTimeout(S.practice.timer); S.practice.timer = null; }
}
function saveSeqPos() {
  const P = S.practice;
  if (!P || !P.scopeKey) return;
  S.data.seqProgress[P.scopeKey] = P.index;
  api('/api/seq', { method: 'PUT', body: { key: P.scopeKey, position: P.index } }).catch(() => {});
}
function scheduleAutoNext() {
  const P = S.practice;
  if (!P) return;
  clearPracticeTimer();
  if (!S.data.settings.autoNext || P.stayOff) return;
  if (P.index >= P.qids.length - 1) return;
  P.timer = setTimeout(() => {
    P.timer = null;
    if (S.practice === P && S.route.name === 'practice') nextPractice();
  }, Math.round(S.data.settings.staySeconds * 1000));
}
function nextPractice() {
  const P = S.practice; if (!P) return;
  clearPracticeTimer();
  if (P.index >= P.qids.length - 1) { finishPractice(); return; }
  P.index++; P.pending = new Set(); P.stayOff = false; P.sheetOpen = false;
  saveSeqPos(); render(); window.scrollTo(0, 0);
}
function prevPractice() {
  const P = S.practice; if (!P || P.index <= 0) return;
  clearPracticeTimer();
  P.index--; P.pending = new Set(); P.stayOff = false; P.sheetOpen = false;
  saveSeqPos(); render(); window.scrollTo(0, 0);
}
function quitPractice() {
  clearPracticeTimer();
  S.practice = null;
  back();
}
function finishPractice() {
  const P = S.practice; if (!P) return;
  clearPracticeTimer();
  let correct = 0;
  for (const a of P.answers.values()) if (a.correct) correct++;
  S.practiceDone = {
    title: P.title, total: P.qids.length, answered: P.answers.size, correct,
    durationSec: Math.round((Date.now() - P.startedAt) / 1000),
  };
  if (P.scopeKey) {
    S.data.seqProgress[P.scopeKey] = 0;
    api('/api/seq', { method: 'PUT', body: { key: P.scopeKey, position: 0 } }).catch(() => {});
  }
  S.practice = null; S.route = { name: 'practiceDone' };
  render(); window.scrollTo(0, 0);
}
async function clickOption(k) {
  if (S.route.name === 'exam') { pickExamOption(k); return; }
  const P = S.practice; if (!P) return;
  const q = S.qById.get(P.qids[P.index]); if (!q || P.answers.has(q.id)) return;
  if (q.type === '多选题') {
    if (P.pending.has(k)) P.pending.delete(k); else P.pending.add(k);
    render();
    return;
  }
  P.pending = new Set([k]);
  await submitPracticeAnswer();
}
async function submitPracticeAnswer() {
  const P = S.practice; if (!P) return;
  const q = S.qById.get(P.qids[P.index]); if (!q || P.answers.has(q.id)) return;
  if (!P.pending.size) return;
  const chosen = Array.from(P.pending).sort().join('');
  try {
    const res = await api('/api/answer', { method: 'POST', body: { qid: q.id, chosen } });
    if (S.practice !== P) return;
    P.answers.set(q.id, { chosen: res.chosen, correct: res.correct });
    localAfterAnswer(q.id, res.correct, res.wrongItem, res.stats);
    P.pending = new Set();
    render();
    if (S.route.name === 'practice') scheduleAutoNext();
  } catch (err) { toast(err.message, 'err'); }
}

// ================= 错题 =================
function renderWrong() {
  const wb = S.data.wrongBook;
  const list = wb.map((w) => {
    const q = S.qById.get(w.qid); if (!q) return '';
    return `<div class="qitem">
      <div class="tags"><span class="tag solid">${esc(q.type)}</span><span class="tag">${esc(q.subject)} · ${esc(q.chapter)}</span>${w.wrongCount > 0 ? `<span class="tag bad">错 ${w.wrongCount} 次</span>` : ''}${w.mastered ? '<span class="tag ok">已掌握</span>' : ''}${w.source === 'manual' ? '<span class="tag warn">手动加入</span>' : ''}</div>
      <div class="stem-sm" data-act="view-q" data-q="${q.id}" style="cursor:pointer">${esc(q.stem)}</div>
      ${w.reason ? `<div class="note-text">错因：${esc(w.reason)}</div>` : ''}
      <div class="meta"><span>${w.lastWrongAt ? ('最近答错 ' + fmtDate(w.lastWrongAt, true)) : ('加入 ' + fmtDate(w.addedAt, true))}</span></div>
      <div class="op-row"><button class="btn xs" data-act="view-q" data-q="${q.id}">查看原题</button><button class="btn xs" data-act="wrong-reason" data-q="${q.id}">${w.reason ? '改错因' : '写错因'}</button><button class="btn xs danger" data-act="wrong-remove" data-q="${q.id}">移出</button></div>
    </div>`;
  }).join('');
  const usableCount = wb.filter((w) => { const q = S.qById.get(w.qid); return q && q.usable; }).length;
  return `<div class="screen">
    ${topbar('错题集', { back: false })}
    <div class="body">
      <div class="page-head"><div><h2>错题集</h2><div class="sub">共 ${wb.length} 题${usableCount !== wb.length ? `（可练 ${usableCount} 题）` : ''} · 答错自动收录</div></div></div>
      <div class="btn-row"><button class="btn primary grow" data-act="start-wrong" ${usableCount ? '' : 'disabled'}>只练错题（${usableCount}）</button><button class="btn grow" data-act="wrong-add-open">＋ 手动加题</button></div>
      ${list || '<div class="empty"><b>还没有错题</b>做题答错会自动收进来；也可以点「手动加题」自己加。</div>'}
    </div>
    ${tabbar('wrong')}
  </div>`;
}
function openWrongReason(qid) {
  const q = S.qById.get(qid); if (!q) return;
  const cur = wrongItem(qid);
  openModal({
    title: '错因 / 笔记',
    body: `<p class="mtext">${esc(truncate(q.stem, 70))}</p><textarea class="inp" id="m-reason" rows="3" maxlength="500" placeholder="比如：记混了数值 / 知识点没记牢（不要写患者信息）">${esc(cur ? cur.reason : '')}</textarea>`,
    actions: [
      { label: '取消' },
      { label: '保存', cls: 'primary', onClick: async () => {
        const value = document.getElementById('m-reason').value.trim();
        await api('/api/wrong', { method: 'POST', body: { qid, action: 'reason', value } });
        await refreshState(); toast('已保存'); render();
      } },
    ],
  });
}
function openAddWrongModal() {
  openModal({
    title: '手动加题到错题集',
    body: `<input class="inp" id="m-search" placeholder="输入题目关键词搜索（如：无菌）" autocomplete="off"><div class="mlist" id="m-results" style="max-height:40vh"><div class="pick-row"><span class="mtext" style="margin:0">输入关键词后显示匹配的题</span></div></div>`,
    actions: [{ label: '关闭' }],
    onMount: (box) => {
      const inp = box.querySelector('#m-search');
      const res = box.querySelector('#m-results');
      let list = [], t = null;
      const draw = () => {
        if (!list.length) { res.innerHTML = '<div class="pick-row"><span class="mtext" style="margin:0">没找到匹配的题</span></div>'; return; }
        res.innerHTML = list.map((q) => {
          const w = wrongItem(q.id);
          return `<div class="pick-row"><div class="pick-txt"><span class="tag">${esc(q.type)}</span> ${esc(truncate(q.stem, 40))}</div><button class="btn xs ${w ? '' : 'primary'}" data-add="${q.id}" ${w ? 'disabled' : ''}>${w ? '已在错题集' : '加入'}</button></div>`;
        }).join('');
      };
      inp.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const kw = inp.value.trim().toLowerCase();
          if (!kw) { list = []; res.innerHTML = '<div class="pick-row"><span class="mtext" style="margin:0">输入关键词后显示匹配的题</span></div>'; return; }
          list = [];
          for (const q of S.usable) {
            if (q.stem.toLowerCase().includes(kw)) { list.push(q); if (list.length >= 30) break; }
          }
          draw();
        }, 150);
      });
      res.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-add]'); if (!b) return;
        b.disabled = true;
        try {
          await api('/api/wrong', { method: 'POST', body: { qid: b.dataset.add, action: 'add' } });
          await refreshState(); toast('已加入错题集'); draw(); render();
        } catch (err) { toast(err.message, 'err'); b.disabled = false; }
      });
    },
  });
}

// ================= 收藏 =================
function renderFav() {
  const list = S.data.favorites.map((f) => {
    const q = S.qById.get(f.qid); if (!q) return '';
    return `<div class="qitem">
      <div class="tags"><span class="tag solid">${esc(q.type)}</span><span class="tag">${esc(q.subject)} · ${esc(q.chapter)}</span><span class="tag">${fmtDate(f.createdAt, true)}</span></div>
      <div class="stem-sm" data-act="view-q" data-q="${q.id}" style="cursor:pointer">${esc(q.stem)}</div>
      <div class="op-row"><button class="btn xs" data-act="view-q" data-q="${q.id}">查看原题</button><span style="flex:1"></span><button class="btn xs danger" data-act="fav-remove" data-q="${q.id}">取消收藏</button></div>
    </div>`;
  }).join('');
  const usableCount = S.data.favorites.filter((f) => { const q = S.qById.get(f.qid); return q && q.usable; }).length;
  return `<div class="screen">
    ${topbar('我的收藏', { back: false })}
    <div class="body">
      <div class="page-head"><div><h2>我的收藏</h2><div class="sub">共 ${S.data.favorites.length} 题 · 做题页点 ☆ 就能收藏</div></div></div>
      <div class="btn-row"><button class="btn primary block" data-act="start-fav" ${usableCount ? '' : 'disabled'}>只练收藏（${usableCount}）</button></div>
      ${list || '<div class="empty"><b>还没有收藏</b>做题时点右上角星标，或查看原题时点「收藏」。</div>'}
    </div>
    ${tabbar('fav')}
  </div>`;
}

// ================= 我的题集 =================
function collectionData(id) {
  if (id === 'q4') {
    const chapters = (S.bank.meta.q4Chapters || []).map((c) => ({ subject: c.subject, chapter: c.chapter, usable: c.usable }));
    return { kind: 'q4', title: '2026 第四季度考核', builtin: true, chapters, usableTotal: S.q4Usable.length, total: S.bank.meta.q4Count };
  }
  const col = S.data.collections.find((c) => c.id === Number(id));
  if (!col) return null;
  const chapters = col.chapters.map((c) => ({ subject: c.subject, chapter: c.chapter, usable: (S.chapterMap.get(chKey(c.subject, c.chapter)) || []).length }));
  return { kind: 'collection', id: col.id, title: col.name, builtin: false, chapters, usableTotal: resolveScope({ kind: 'collection', id: col.id }).length };
}
function renderCollections() {
  const cols = S.data.collections;
  return `<div class="screen">
    ${topbar('我的题集', { right: '<button class="pill-btn primary" data-act="col-new">＋ 新建</button>' })}
    <div class="body">
      <button class="ch-card" data-act="nav" data-to="collection" data-id="q4">
        <div class="ch-top"><span>2026 第四季度考核</span><small>内置 · 1,001 题</small></div>
        <div class="small muted">第四季度考核范围快捷题集 · 可作答 ${fmtNum(S.q4Usable.length)} 题</div>
      </button>
      ${cols.map((c) => {
        const n = resolveScope({ kind: 'collection', id: c.id }).length;
        return `<div class="ch-card">
          <button style="all:unset;cursor:pointer;display:flex;flex-direction:column;gap:6px" data-act="nav" data-to="collection" data-id="${c.id}">
            <div class="ch-top"><span>${esc(c.name)}</span><small>${c.chapters.length} 章 · ${n} 题</small></div>
            <div class="small muted">含：${esc(c.chapters.map((x) => truncate(x.chapter, 12)).slice(0, 3).join('、'))}${c.chapters.length > 3 ? ' 等' : ''}</div>
          </button>
          <div class="btn-row"><button class="btn xs grow" data-act="col-edit" data-id="${c.id}">编辑</button><button class="btn xs danger grow" data-act="col-del" data-id="${c.id}">解开题集</button></div>
        </div>`;
      }).join('')}
      ${cols.length ? '' : '<div class="empty"><b>还没有自定义题集</b>点右上角「＋ 新建」，勾选几个章节合并成题集（比如「本季度刷题内容」）</div>'}
      <p class="form-hint">题集可以作为顺序练习、抽题练习、模拟考试的范围；解开题集只是删掉这个合集，做题记录不受影响。</p>
    </div>
    ${tabbar('home')}
  </div>`;
}
function renderCollectionDetail() {
  const id = S.route.id;
  const cd = collectionData(id);
  if (!cd) return `<div class="screen">${topbar('题集详情')}<div class="body"><div class="empty">题集不存在或已解开</div></div>${tabbar('home')}</div>`;
  const key = cd.kind === 'q4' ? 'q4' : 'col:' + cd.id;
  const meta = cd.kind === 'q4' ? `${fmtNum(cd.total)} 题 · 可作答 ${fmtNum(cd.usableTotal)} 题 · 内置题集` : `${cd.chapters.length} 个章节 · 可作答 ${fmtNum(cd.usableTotal)} 题`;
  const seqPos = S.data.seqProgress[key];
  return `<div class="screen">
    ${topbar('题集详情')}
    <div class="body">
      <div class="card">
        <div style="font-size:17px;font-weight:900;color:var(--ink)">${esc(cd.title)}</div>
        <div class="small muted" style="margin-top:2px">${meta}</div>
        ${seqPos !== undefined && seqPos > 0 ? `<div class="small" style="color:var(--forest);font-weight:700;margin-top:4px">上次顺序练习到第 ${seqPos + 1} 题，点「顺序练习」接着练</div>` : ''}
        <div class="btn-row" style="margin-top:10px">
          <button class="btn primary grow" data-act="col-seq" data-key="${key}" data-title="${esc(cd.title)}">顺序练习</button>
          <button class="btn grow" data-act="col-draw" data-key="${key}">抽题练习</button>
          <button class="btn grow" data-act="col-exam" data-key="${key}">模拟考试</button>
        </div>
      </div>
      <div class="section-title">包含的章节 <small>共 ${cd.chapters.length} 章</small></div>
      <div class="menu-card">
        ${cd.chapters.map((c) => `<div class="mi" style="cursor:default"><span style="flex:1"><span style="color:var(--muted);font-weight:600">${esc(c.subject)}</span> · ${esc(c.chapter)}</span><span class="r">${c.usable} 题</span></div>`).join('')}
      </div>
      ${cd.builtin ? '<p class="form-hint">这是内置快捷题集，不能解开；想自己合并章节，可以到「我的题集」新建。</p>' : `<div class="btn-row"><button class="btn sm grow" data-act="col-edit" data-id="${cd.id}">编辑题集</button><button class="btn sm danger grow" data-act="col-del" data-id="${cd.id}">解开题集</button></div>`}
    </div>
    ${tabbar('home')}
  </div>`;
}
function renderCollectionEdit() {
  const id = S.route.id;
  const col = id ? S.data.collections.find((c) => c.id === Number(id)) : null;
  const selected = new Set(col ? col.chapters.map((c) => chKey(c.subject, c.chapter)) : []);
  const groups = S.subjects.map((s) => {
    const chs = s.chapters.filter((c) => (S.chapterMap.get(chKey(s.name, c.name)) || []).length > 0);
    if (!chs.length) return '';
    return `<div class="subj-head">${esc(s.name)}</div>` + chs.map((c) => {
      const k = chKey(s.name, c.name);
      const n = (S.chapterMap.get(k) || []).length;
      return `<label class="check-item"><input type="checkbox" data-change="col-ch" value="${esc(k)}" ${selected.has(k) ? 'checked' : ''}><span>${esc(c.name)}</span><small>${n} 题</small></label>`;
    }).join('');
  }).join('');
  return `<div class="screen">
    ${topbar(col ? '编辑题集' : '新建题集')}
    <div class="body">
      <div class="card"><div class="field" style="margin:0"><label>题集名称</label><input class="inp" id="col-name" maxlength="30" placeholder="比如：本季度刷题内容" value="${esc(col ? col.name : '')}"></div></div>
      <div class="section-title">勾选要合并的章节 <small>可多选</small></div>
      <div class="card" style="padding-top:4px;padding-bottom:4px">${groups}</div>
      <button class="btn primary block" data-act="col-save" data-id="${col ? col.id : ''}">保存题集</button>
    </div>
    ${tabbar('home')}
  </div>`;
}
async function saveCollection(id) {
  const nameEl = document.getElementById('col-name');
  const name = (nameEl ? nameEl.value : '').trim();
  if (!name) { toast('请给题集起个名字', 'err'); return; }
  const chapters = Array.from(document.querySelectorAll('input[data-change="col-ch"]:checked')).map((el) => {
    const [subject, chapter] = el.value.split('\u0001');
    return { subject, chapter };
  });
  if (!chapters.length) { toast('至少勾选一个章节', 'err'); return; }
  try {
    let res;
    if (id) res = await api('/api/collections/' + id, { method: 'PUT', body: { name, chapters } });
    else res = await api('/api/collections', { method: 'POST', body: { name, chapters } });
    await refreshState();
    toast('题集已保存');
    S.stack = [{ name: 'collections' }];
    S.route = { name: 'collection', id: res.collection.id }; S.tab = 'home';
    render(); window.scrollTo(0, 0);
  } catch (err) { toast(err.message, 'err'); }
}

// ================= 笔记 / 纠错 / 记录 =================
function notesListHtml() {
  const kw = S.ui.noteQuery.trim().toLowerCase();
  let items = S.data.notes.map((n) => ({ n, q: S.qById.get(n.qid) })).filter((x) => x.q);
  if (kw) items = items.filter((x) => x.n.content.toLowerCase().includes(kw) || x.q.stem.toLowerCase().includes(kw));
  if (!items.length) return `<div class="empty"><b>${kw ? '没搜到相关笔记' : '还没有笔记'}</b>做题时或查看原题时点「备注」就能记下来，全部汇总在这里，可以搜索。</div>`;
  return items.map(({ n, q }) => `<div class="qitem">
    <div class="tags"><span class="tag solid">${esc(q.type)}</span><span class="tag">${esc(q.subject)} · ${esc(q.chapter)}</span></div>
    <div class="note-text">${esc(n.content)}</div>
    <div class="stem-sm" data-act="view-q" data-q="${q.id}" style="cursor:pointer;color:var(--sub);font-weight:600">${esc(truncate(q.stem, 80))}</div>
    <div class="meta"><span>更新于 ${fmtDate(n.updatedAt, true)}</span><span style="flex:1"></span><button class="btn xs" data-act="view-q" data-q="${q.id}">查看原题</button></div>
  </div>`).join('');
}
function renderNotes() {
  return `<div class="screen">
    ${topbar('我的笔记')}
    <div class="body">
      <input class="inp note-search" id="note-search" placeholder="搜索备注内容或题目关键词" value="${esc(S.ui.noteQuery)}" data-input="note-search">
      <div id="notes-list" style="display:flex;flex-direction:column;gap:10px">${notesListHtml()}</div>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderCorrections() {
  const list = S.data.corrections.map((c) => {
    const q = S.qById.get(c.qid);
    return `<div class="qitem">
      <div class="tags">${q ? `<span class="tag solid">${esc(q.type)}</span><span class="tag">${esc(q.subject)} · ${esc(q.chapter)}</span>` : ''}<span class="tag warn">${fmtDate(c.createdAt, true)}</span></div>
      ${q ? `<div class="stem-sm" data-act="view-q" data-q="${q.id}" style="cursor:pointer">${esc(q.stem)}</div>` : ''}
      <div class="note-text">纠错说明：${esc(c.content)}</div>
      <div class="op-row"><span style="flex:1"></span><button class="btn xs danger" data-act="corr-del" data-id="${c.id}">删除</button></div>
    </div>`;
  }).join('');
  return `<div class="screen">
    ${topbar('纠错清单')}
    <div class="body">
      <div class="card" style="display:flex;flex-direction:column;gap:8px">
        <div class="small muted">做题时点「纠错」记下问题，攒一批后导出成 .md / .csv，交给 AI 或管理员统一修订题库。备注里不要写患者信息。</div>
        <div class="btn-row"><button class="btn sm grow" data-act="corr-export" data-fmt="md">导出 .md</button><button class="btn sm grow" data-act="corr-export" data-fmt="csv">导出 .csv</button></div>
      </div>
      ${list || '<div class="empty"><b>还没有纠错记录</b>做题时点底部「纠错」，写下哪里有问题就会出现在这里。</div>'}
    </div>
    ${tabbar('me')}
  </div>`;
}
function exportCorrections(fmt) {
  const rows = S.data.corrections.slice().reverse();
  if (!rows.length) { toast('还没有纠错记录', 'err'); return; }
  const q2 = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
  if (fmt === 'md') {
    let md = `# 《学习题库》纠错清单\n\n导出时间：${fmtDate(new Date().toISOString())}　共 ${rows.length} 条\n\n`;
    rows.forEach((c, i) => {
      const q = S.qById.get(c.qid);
      md += `## ${i + 1}. ${q ? `[${q.subject} · ${q.chapter}] ${q.type}` : '题目已不存在'}\n\n`;
      if (q) {
        md += `- 题目ID：${q.id}\n- 题干：${q.stem.replace(/\n/g, ' ')}\n- 选项：${q.options.map((o) => o.k + '. ' + o.v).join('；')}\n- 正确答案：${q.answer}\n`;
      }
      md += `- 纠错说明：${c.content.replace(/\n/g, ' ')}\n- 记录时间：${fmtDate(c.createdAt)}\n\n`;
    });
    downloadFile(`纠错清单_${stamp()}.md`, md, 'text/markdown;charset=utf-8');
  } else {
    const lines = [['序号', '题目ID', '学科', '章节', '题型', '题干', '选项', '正确答案', '纠错说明', '记录时间'].map(q2).join(',')];
    rows.forEach((c, i) => {
      const q = S.qById.get(c.qid);
      lines.push([i + 1, c.qid, q ? q.subject : '', q ? q.chapter : '', q ? q.type : '', q ? q.stem : '', q ? q.options.map((o) => o.k + '. ' + o.v).join('；') : '', q ? q.answer : '', c.content, fmtDate(c.createdAt)].map(q2).join(','));
    });
    downloadFile(`纠错清单_${stamp()}.csv`, '\uFEFF' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
  }
  toast('已导出 ' + rows.length + ' 条纠错记录');
}
function renderRecords() {
  const list = S.data.exams.map((e) => `<button class="qitem" style="text-align:left" data-act="open-record" data-id="${e.id}">
    <div class="tags"><span class="tag solid">${e.score} 分</span><span class="tag">答对 ${e.correct}/${e.total}</span><span class="tag">用时 ${fmtDur(e.usedSec)}</span></div>
    <div class="stem-sm" style="font-weight:800;color:var(--ink);font-size:14px">${esc(e.title)}</div>
    <div class="meta"><span>${fmtDate(e.createdAt)}</span><span style="flex:1"></span><span style="color:var(--marine);font-weight:800">查看 ›</span></div>
  </button>`).join('');
  return `<div class="screen">
    ${topbar('学习记录')}
    <div class="body">
      ${list || '<div class="empty"><b>还没有考试记录</b>做完一场模拟考试，成绩会自动保存在这里。</div>'}
    </div>
    ${tabbar('me')}
  </div>`;
}

// ================= 云服务（云账号 / 云端备份 / AI 解析） =================
function cloudOn() { return !!(window.WBC && window.WBC.available()); }
function cloudName() {
  const s = S.cloud.session;
  return (s && s.user && s.user.name) ? String(s.user.name) : '';
}
function cloudUnavailable() {
  return (window.WBC && window.WBC.unavailableReason && window.WBC.unavailableReason()) || '云服务组件没加载出来，请检查网络后刷新页面';
}
function cloudStatusText() {
  if (S.cloud.session) return '已连接' + (cloudName() ? ' · ' + cloudName() : '');
  if (S.cloud.error) return '云服务暂不可用';
  return '未连接';
}
async function refreshCloud() {
  if (!cloudOn()) { S.cloud.session = null; S.cloud.error = cloudUnavailable(); return; }
  const r = await window.WBC.getSession();
  if (r.error) { S.cloud.session = null; S.cloud.error = r.error.message; return; }
  S.cloud.error = '';
  S.cloud.session = r.data || null;
  if (S.cloud.session) await loadCloudBackups();
  else { S.cloud.backups = []; S.cloud.backupsLoaded = false; S.cloud.backupsErr = ''; }
}
async function loadCloudBackups() {
  if (!S.cloud.session || !cloudOn()) { S.cloud.backups = []; return; }
  const r = await window.WBC.listBackups(20);
  if (r.error) { S.cloud.backupsErr = r.error.message; S.cloud.backups = []; }
  else { S.cloud.backupsErr = ''; S.cloud.backups = Array.isArray(r.data) ? r.data : []; }
  S.cloud.backupsLoaded = true;
}
function stripCloudCallbackParams() {
  try {
    const url = new URL(location.href);
    for (const k of ['code', 'state', 'provider']) url.searchParams.delete(k);
    const qs = url.searchParams.toString();
    history.replaceState(null, '', url.pathname + (qs ? '?' + qs : '') + url.hash);
  } catch (_) { /* ignore */ }
}
async function restoreCloudAuth() {
  if (!cloudOn()) { S.cloud.error = cloudUnavailable(); return; }
  const url = new URL(location.href);
  if (!url.searchParams.has('code') && !url.searchParams.has('error')) { await refreshCloud(); return; }
  const provider = url.searchParams.get('provider');
  if (provider && provider !== 'workbuddy') {
    S.cloud.authMsg = '云账号登录回调无效，请回到「我的 → 云服务」重新登录。';
    stripCloudCallbackParams();
    await refreshCloud();
    return;
  }
  const r = await window.WBC.handleWorkBuddyCallback();
  stripCloudCallbackParams();
  if (r.error) {
    S.cloud.authMsg = r.error.message || '云账号登录失败，请重新登录';
    await refreshCloud();
    return;
  }
  if (r.data) S.cloud.justSignedIn = true;
  await refreshCloud();
}
function backupRowHtml(b) {
  const sm = b.summary || {};
  const parts = [];
  if (sm.answered != null) parts.push('做题 ' + fmtNum(sm.answered));
  if (sm.wrong != null) parts.push('错题 ' + fmtNum(sm.wrong));
  if (sm.favorites != null) parts.push('收藏 ' + fmtNum(sm.favorites));
  if (sm.notes != null) parts.push('笔记 ' + fmtNum(sm.notes));
  if (sm.exams != null) parts.push('考试 ' + fmtNum(sm.exams));
  return `<div class="cloud-row">
    <div class="cr-main">
      <div class="cr-title">${esc(b.label || '（没写备注）')}</div>
      <div class="cr-meta">${esc(fmtDate(b.created_at))} 备份 · 账户：${esc(b.local_nickname || b.local_username || '—')}</div>
      <div class="cr-meta">${esc(parts.join(' · ') || '空备份')}</div>
    </div>
    <div class="cr-btns">
      <button class="btn xs primary" data-act="cloud-restore" data-id="${esc(b.id)}">恢复到本机</button>
      <button class="btn xs danger" data-act="cloud-delete-backup" data-id="${esc(b.id)}">删除</button>
    </div>
  </div>`;
}
function renderCloud() {
  const c = S.cloud;
  const on = !!c.session;
  const who = cloudName() || '云账号已登录';
  const accCard = `<div class="card">
    <div style="font-weight:900;color:var(--ink);margin-bottom:4px">☁ 云账号（WorkBuddy 账号）</div>
    ${on
      ? `<div class="small muted" style="margin-bottom:8px">已连接：<b style="color:var(--ink)">${esc(who)}</b>。AI 解析和云端备份都记在这个云账号名下，只有你自己能看到；退出云账号不影响本机的做题数据。</div>
         <button class="btn block" data-act="cloud-signout" ${c.busy ? 'disabled' : ''}>退出云账号</button>`
      : `<div class="small muted" style="margin-bottom:8px">登录云账号后可以用：<b>AI 解析</b>（做错题时看讲解）和<b>云端备份</b>（把学习数据存到云端）。云账号只用于这两项，和现在「学习题库」的用户名密码登录互不影响。</div>
         <button class="btn primary block" data-act="cloud-signin" ${c.busy ? 'disabled' : ''}>${c.busy ? '正在跳转…' : '使用 WorkBuddy 登录'}</button>`}
    ${c.authMsg ? `<div class="form-err" style="display:block;margin-top:8px">${esc(c.authMsg)}</div>` : ''}
    ${c.error ? `<div class="small" style="color:#B45309;margin-top:8px">${esc(c.error)}</div>` : ''}
  </div>`;
  const backupCard = on ? `<div class="card">
    <div style="font-weight:900;color:var(--ink);margin-bottom:4px">云端备份</div>
    <div class="small muted">把当前账户「${esc(S.user.nickname)}」的进度、错题、收藏、备注、纠错、题集、考试记录打包存到云端（换手机登录后可以恢复到本机）。</div>
    <div class="field" style="margin-top:8px"><label>备注（可不填，例如：刷完内科第一遍）</label><input class="inp" data-input="cloud-label" maxlength="60" placeholder="可不填" value="${esc(c.label || '')}"></div>
    <button class="btn primary block" data-act="cloud-backup" ${c.busy ? 'disabled' : ''}>${c.busy ? '处理中…' : '立即备份当前学习数据到云端'}</button>
    <div class="section-title" style="margin-top:12px">我的云端备份 <small>${c.backups.length} 份</small></div>
    ${c.backupsErr ? `<div class="form-err" style="display:block">${esc(c.backupsErr)}</div>` : ''}
    ${c.backups.length ? c.backups.map(backupRowHtml).join('') : '<div class="small muted" style="padding:8px 0">还没有云端备份。点上面的按钮，把现在的学习数据存一份到云端。</div>'}
  </div>` : '';
  return `<div class="screen">
    ${topbar('云服务')}
    <div class="body">
      ${accCard}
      ${backupCard}
      <p class="form-hint">云服务由 WorkBuddy 提供。AI 解析内容由 AI 生成，仅供参考，请以题库答案和教材为准。本机 http://localhost 打开时云功能不可用，请在已发布的正式网址使用。</p>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderAiBlock(q) {
  const A = S.ai;
  const mine = A && A.qid === q.id;
  if (!mine || A.status === 'idle') {
    return `<div class="exp" id="ai-exp">原题库暂无文字解析，先显示正确答案（${esc(q.answer)}）。<br><button class="ai-btn" data-act="ai-explain" data-q="${esc(q.id)}">✦ AI 解析</button><span class="ai-tip">需先登录云账号</span></div>`;
  }
  if (A.status === 'loading') {
    return `<div class="exp" id="ai-exp"><div class="ai-head">✦ AI 正在思考，请稍等…</div><div class="ai-text" id="ai-text">${esc(A.text || '')}</div><button class="ai-btn" data-act="ai-stop">停止</button></div>`;
  }
  if (A.status === 'error') {
    return `<div class="exp" id="ai-exp"><div class="ai-head">✦ AI 解析</div><div class="ai-text" style="color:#B45309">${esc(A.error || 'AI 解析失败，请稍后再试')}</div><button class="ai-btn" data-act="ai-explain" data-q="${esc(q.id)}">重新解析</button></div>`;
  }
  return `<div class="exp" id="ai-exp"><div class="ai-head">✦ AI 解析${A.fromCache ? ' · 已缓存' : ''}</div><div class="ai-text" id="ai-text">${esc(A.text)}</div><div class="ai-note"><span>以上内容由 AI 生成，仅供参考，答案以题库为准。</span><button class="ai-btn" data-act="ai-explain" data-q="${esc(q.id)}" data-force="1">重新生成</button></div></div>`;
}
function updateAiDom(qid) {
  if (!S.practice || S.route.name !== 'practice') return;
  if (S.practice.qids[S.practice.index] !== qid) return;
  const q = S.qById.get(qid);
  const el = document.getElementById('ai-exp');
  if (!q || !el) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = renderAiBlock(q);
  const fresh = tmp.firstElementChild;
  if (fresh) el.replaceWith(fresh);
}
async function startAiExplain(qid, force) {
  const q = S.qById.get(qid);
  if (!q) return;
  if (S.ai && S.ai.ctrl) { try { S.ai.ctrl.abort(); } catch (_) { /* ignore */ } }
  const setAi = (patch) => {
    S.ai = Object.assign({ qid, status: 'idle', text: '', error: '', fromCache: false, model: '', ctrl: null }, patch);
    updateAiDom(qid);
  };
  if (!cloudOn()) { setAi({ status: 'error', error: cloudUnavailable() }); return; }
  setAi({ status: 'loading', text: '' });
  if (!S.cloud.session) {
    const sr = await window.WBC.getSession();
    if (sr.error || !sr.data) {
      S.cloud.session = null;
      setAi({ status: 'error', error: 'AI 解析需要先登录云账号：请到「我的 → 云服务」点「使用 WorkBuddy 登录」，登录后再回来点「重新解析」。' });
      return;
    }
    S.cloud.session = sr.data;
  }
  // 云端缓存里已有解析：直接显示，不重复消耗 AI 额度（点「重新生成」时跳过缓存）
  if (!force) {
    const cached = await window.WBC.getAiExplain(qid);
    if (cached.data && cached.data.content) {
      setAi({ status: 'done', text: cached.data.content, fromCache: true, model: cached.data.model || '' });
      return;
    }
  }
  const ctrl = new AbortController();
  if (S.ai && S.ai.qid === qid) S.ai.ctrl = ctrl;
  const r = await window.WBC.explainQuestion(q, {
    signal: ctrl.signal,
    onDelta: (_delta, full) => {
      if (S.ai && S.ai.qid === qid) S.ai.text = full;
      const t = document.getElementById('ai-text');
      if (t) t.textContent = full;
    },
  });
  if (r.error) {
    if (r.error.kind === 'aborted') {
      const part = S.ai && S.ai.qid === qid ? String(S.ai.text || '').trim() : '';
      if (part) setAi({ status: 'done', text: part });
      else setAi({ status: 'idle' });
    } else {
      setAi({ status: 'error', error: r.error.message });
    }
    return;
  }
  setAi({ status: 'done', text: r.data.text, model: r.data.model || '' });
  // 存到云端缓存，下次直接看（失败了也不影响这次显示）
  try { await window.WBC.saveAiExplain(qid, r.data.text, r.data.model || '', cloudName()); } catch (_) { /* ignore */ }
}

// ================= 我的 =================
function renderMe() {
  const u = S.user, st = S.data.stats;
  const acc = (st.attemptsRight + st.attemptsWrong) ? (st.accuracy * 100).toFixed(1) + '%' : '—';
  return `<div class="screen">
    ${topbar('我的', { back: false })}
    <div class="body">
      <div class="account-strip">
        <div class="ava">${esc((u.nickname || '学').slice(0, 1))}</div>
        <div class="acc-info"><b>${esc(u.nickname)}</b><span>${esc(roleText(u))} · 已登录 · ${esc(u.username)}</span></div>
        <button class="btn sm ghost" data-act="logout">退出登录</button>
      </div>
      <div class="card" style="display:flex;gap:10px">
        <div style="flex:1"><div class="small muted">学习总览</div><div style="font-weight:900;font-size:15px;margin-top:2px">已练 ${fmtNum(st.answered)} / ${fmtNum(S.usable.length)}</div></div>
        <div style="text-align:right"><div class="small muted">累计正确率</div><div style="font-weight:900;font-size:19px;color:var(--forest)">${acc}</div></div>
      </div>
      <div class="menu-card">
        <button class="mi" data-act="nav" data-to="collections"><span class="ico">集</span>我的题集<span class="r">${S.data.collections.length} 个</span><span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="notes"><span class="ico">记</span>我的笔记<span class="r">${S.data.notes.length} 条</span><span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="corrections"><span class="ico">纠</span>纠错清单<span class="r">${S.data.corrections.length} 条</span><span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="records"><span class="ico">录</span>学习记录<span class="r">${S.data.exams.length} 条</span><span class="chev">›</span></button>
      </div>
      <div class="menu-card">
        <button class="mi" data-act="nav" data-to="chapters"><span class="ico">章</span>章节统计<span class="r">每章对错对比</span><span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="settings"><span class="ico">设</span>做题设置<span class="r">自动跳题 · ${S.data.settings.staySeconds} 秒</span><span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="password"><span class="ico">密</span>修改密码<span class="r">建议首次登录后改掉初始密码</span><span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="backup"><span class="ico">备</span>备份与恢复<span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="cloud"><span class="ico">云</span>云服务<span class="r">${esc(cloudStatusText())}</span><span class="chev">›</span></button>
      </div>
      ${u.isAdmin ? `<div class="menu-card"><button class="mi" data-act="open-admin"><span class="ico">权</span>账号管理<span class="r">${u.role === 'super_admin' ? '超级管理员' : '管理员'}</span><span class="chev">›</span></button></div>` : ''}
      <div class="ver">《学习题库》v2.1 · 云账号版 · 数据存服务端（按账户隔离）<br>题库 5,671 题 · 可作答 5,587 题</div>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderSettings() {
  const s = S.data.settings;
  return `<div class="screen">
    ${topbar('做题设置')}
    <div class="body">
      <div class="card">
        <div class="switch-row"><div class="st"><b>答完自动跳下一题</b><span>顺序 / 章节 / 抽题练习答完，停留一会自动切到下一题</span></div><label class="switch"><input type="checkbox" data-change="set-autonext" ${s.autoNext ? 'checked' : ''}><i></i></label></div>
        <div style="border-top:1px solid #EEF6F5;margin:6px 0"></div>
        <div class="num-row" style="border-bottom:none"><label>答完停留秒数</label><select class="inp" style="width:110px" data-change="set-stay" ${s.autoNext ? '' : 'disabled'}>${[1, 2, 3].map((v) => `<option value="${v}" ${Number(s.staySeconds) === v ? 'selected' : ''}>${v} 秒</option>`).join('')}</select></div>
        <div class="small muted" style="margin-top:4px">默认 1 秒。关掉自动跳题后，答完停在本题，自己点「下一题」。</div>
      </div>
      <div class="menu-card">
        <button class="mi" data-act="nav" data-to="password"><span class="ico">密</span>修改密码<span class="chev">›</span></button>
        <button class="mi" data-act="nav" data-to="backup"><span class="ico">备</span>备份与恢复<span class="chev">›</span></button>
      </div>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderPassword() {
  return `<div class="screen">
    ${topbar('修改密码')}
    <div class="body">
      <div class="card">
        <form data-form="password" novalidate>
          <div class="field"><label>原密码</label><input class="inp" type="password" name="oldPassword" autocomplete="current-password" required></div>
          <div class="field"><label>新密码（6~32 位）</label><input class="inp" type="password" name="newPassword" autocomplete="new-password" required></div>
          <div class="field"><label>确认新密码</label><input class="inp" type="password" name="newPassword2" autocomplete="new-password" required></div>
          <div class="form-err"></div>
          <button class="btn primary block" type="submit">保存新密码</button>
        </form>
      </div>
      <p class="form-hint">改完密码后，其它手机 / 浏览器上的登录会自动退出，需要用新密码重新登录。</p>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderBackup() {
  return `<div class="screen">
    ${topbar('备份与恢复')}
    <div class="body">
      <div class="card">
        <div style="font-weight:900;color:var(--ink);margin-bottom:4px">云端备份</div>
        <div class="small muted" style="margin-bottom:8px">登录云账号后，可以把学习数据备份到云端，换手机也能找回来。</div>
        <button class="btn block" data-act="nav" data-to="cloud">去云服务 ›</button>
      </div>
      <div class="card">
        <div style="font-weight:900;color:var(--ink);margin-bottom:4px">导出备份</div>
        <div class="small muted" style="margin-bottom:8px">把当前账户的进度、错题、收藏、备注、纠错、题集、考试记录导出成一个 JSON 文件，自己存好。</div>
        <button class="btn primary block" data-act="backup-export">导出我的备份（.json）</button>
      </div>
      <div class="card">
        <div style="font-weight:900;color:var(--ink);margin-bottom:4px">导入备份</div>
        <div class="small muted" style="margin-bottom:8px">选择之前导出的备份文件。导入会<b style="color:#C0392B">覆盖</b>当前账户里全部学习数据（账号和密码不变）。</div>
        <label class="btn block" style="display:block">选择备份文件导入<input type="file" accept=".json,application/json" data-change="backup-file" style="display:none"></label>
      </div>
      <div class="card" style="border-color:#F5C9C5;background:#FFFAFA">
        <div style="font-weight:900;color:#C0392B;margin-bottom:4px">清空学习数据</div>
        <div class="small muted" style="margin-bottom:8px">清空当前账户的进度、错题、收藏、备注、纠错、题集和考试记录；账号密码保留。建议先导出备份，清空后无法恢复。</div>
        <button class="btn danger block" data-act="reset-data">清空我的学习数据</button>
      </div>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderAdmin() {
  const A = S.adminData;
  if (!A) return `<div class="screen">${topbar('账号管理')}<div class="body"><div class="empty">加载中…</div></div>${tabbar('me')}</div>`;
  const roleLabel = (r) => (r === 'super_admin' ? '超级管理员' : r === 'admin' ? '管理员' : '普通用户');
  const me = S.user;
  const users = A.users.map((u) => {
    const canReset = u.id !== me.id && u.role !== 'super_admin' && (me.role === 'super_admin' || u.role === 'user');
    const canRole = me.role === 'super_admin' && u.role !== 'super_admin' && u.id !== me.id;
    return `<div class="user-row">
      <div class="ua">${esc((u.nickname || '?').slice(0, 1))}</div>
      <div class="ui"><b>${esc(u.nickname)}${u.title && u.role === 'user' ? ` <span class="tag">${esc(u.title)}</span>` : ''} <span class="tag ${u.role === 'super_admin' ? 'solid' : u.role === 'admin' ? 'warn' : ''}">${roleLabel(u.role)}</span></b><span>账号 ${esc(u.username)} · 注册 ${fmtDate(u.createdAt).slice(0, 10)}</span></div>
      <div class="user-ops">
        ${canRole ? `<button class="btn xs" data-act="user-role" data-id="${u.id}" data-role="${u.role === 'admin' ? 'user' : 'admin'}" data-name="${esc(u.nickname)}">${u.role === 'admin' ? '设为普通' : '设为管理员'}</button>` : ''}
        ${canReset ? `<button class="btn xs" data-act="user-reset" data-id="${u.id}" data-name="${esc(u.nickname)}">重置密码</button>` : ''}
      </div>
    </div>`;
  }).join('');
  return `<div class="screen">
    ${topbar('账号管理')}
    <div class="body">
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">注册邀请码 <small>没有它注册不了</small></div>
        <div class="invite-row"><div class="invite-code">${esc(A.invite)}</div><div style="flex:1"></div><button class="btn sm" data-act="invite-copy">复制</button><button class="btn sm" data-act="invite-change">更换</button></div>
        <div class="form-hint" style="margin-top:6px">把邀请码发给要注册的同事，对方填它就能自己建账号。更换后旧邀请码立即失效。</div>
      </div>
      <div class="section-title">已注册用户 <small>共 ${A.users.length} 人</small></div>
      <div class="card" style="padding-top:2px;padding-bottom:2px">${users}</div>
      <div class="form-hint">管理员只能看用户列表、重置密码、管理邀请码；<b>不能查看</b>别人的做题进度、错题和笔记。</div>
    </div>
    ${tabbar('me')}
  </div>`;
}
function renderBook() {
  const q = S.qById.get(S.route.qid);
  if (!q) return `<div class="screen">${topbar('查看原题')}<div class="body"><div class="empty">题目不存在</div></div></div>`;
  const fav = isFav(q.id), w = wrongItem(q.id), note = noteOf(q.id);
  return `<div class="screen">
    ${topbar('查看原题')}
    <div class="body">
      ${renderQuestionCard(q, { answered: true, chosen: '', answer: q.answer })}
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">我的备注 <small>只存在自己账户里</small></div>
        <textarea class="inp" id="book-note" rows="3" maxlength="2000" placeholder="写下记忆要点、易错点（不要写患者信息）">${esc(note ? note.content : '')}</textarea>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn sm primary" data-act="book-note-save" data-q="${q.id}">保存备注</button>
          <button class="btn sm" data-act="fav-toggle" data-q="${q.id}">${fav ? '★ 已收藏' : '☆ 收藏'}</button>
          <button class="btn sm" data-act="book-wrong-toggle" data-q="${q.id}">${w ? '移出错题' : '加入错题'}</button>
        </div>
      </div>
      ${q.usable ? `<button class="btn grad block" data-act="book-practice" data-q="${q.id}">练习这道题</button>` : '<p class="form-hint">这道题原题库选项残缺，暂不能作答（已保留原文供查阅）。</p>'}
    </div>
  </div>`;
}

// ================= 范围选择弹窗 =================
function openScopeModal(current, onPick) {
  const tmp = {
    kind: (current && current.kind) || 'all',
    chapters: new Set(current && current.kind === 'chapters' ? current.chapters.map((c) => chKey(c.subject, c.chapter)) : []),
    colKey: current && current.kind === 'q4' ? 'q4' : current && current.kind === 'collection' ? 'c:' + current.id : null,
  };
  openModal({
    title: '选择练习范围',
    body: '<div id="scope-body"></div>',
    actions: [
      { label: '取消' },
      { label: '确定', cls: 'primary', onClick: () => {
        if (tmp.kind === 'all') { onPick({ kind: 'all' }); return; }
        if (tmp.kind === 'chapters') {
          const chapters = [];
          for (const k of tmp.chapters) { const [subject, chapter] = k.split('\u0001'); chapters.push({ subject, chapter }); }
          if (!chapters.length) { toast('至少选一个章节', 'err'); return false; }
          onPick({ kind: 'chapters', chapters });
          return;
        }
        if (!tmp.colKey) { toast('请选择题集', 'err'); return false; }
        onPick(tmp.colKey === 'q4' ? { kind: 'q4' } : { kind: 'collection', id: Number(tmp.colKey.slice(2)) });
      } },
    ],
    onMount: (box) => {
      const body = box.querySelector('#scope-body');
      const renderBody = () => {
        let html = `<div class="chips" style="margin-bottom:8px">
          <button type="button" class="chip sm ${tmp.kind === 'all' ? 'on' : ''}" data-sk="all">全部题库</button>
          <button type="button" class="chip sm ${tmp.kind === 'chapters' ? 'on' : ''}" data-sk="chapters">按章节选</button>
          <button type="button" class="chip sm ${tmp.kind === 'collection' ? 'on' : ''}" data-sk="collection">我的题集</button>
        </div>`;
        if (tmp.kind === 'all') html += `<p class="mtext">全部题库：可作答 ${fmtNum(S.usable.length)} 题（7 个学科所有章节）。</p>`;
        if (tmp.kind === 'chapters') {
          html += '<div class="mlist">';
          for (const s of S.subjects) {
            const chs = s.chapters.filter((c) => (S.chapterMap.get(chKey(s.name, c.name)) || []).length > 0);
            if (!chs.length) continue;
            html += `<div class="subj-head">${esc(s.name)}</div>`;
            for (const c of chs) {
              const k = chKey(s.name, c.name);
              const n = (S.chapterMap.get(k) || []).length;
              html += `<label class="check-item"><input type="checkbox" data-sk-ch="${esc(k)}" ${tmp.chapters.has(k) ? 'checked' : ''}><span>${esc(c.name)}</span><small>${n} 题</small></label>`;
            }
          }
          html += `</div><p class="mtext" style="margin-top:6px" id="scope-count">已选 ${tmp.chapters.size} 个章节，共 ${countChapters(tmp.chapters)} 题</p>`;
        }
        if (tmp.kind === 'collection') {
          const opts = [{ key: 'q4', label: '2026 第四季度考核（内置）', n: S.q4Usable.length }].concat(S.data.collections.map((c) => ({ key: 'c:' + c.id, label: c.name, n: resolveScope({ kind: 'collection', id: c.id }).length })));
          html += `<div class="mlist">${opts.map((o) => `<label class="check-item"><input type="radio" name="sk-col" data-sk-col="${o.key}" ${tmp.colKey === o.key ? 'checked' : ''}><span>${esc(o.label)}</span><small>${o.n} 题</small></label>`).join('')}</div>`;
          if (!S.data.collections.length) html += '<p class="mtext" style="margin-top:6px">还没有自定义题集，可以到「我的 → 我的题集」新建。</p>';
        }
        body.innerHTML = html;
      };
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sk]'); if (!b) return;
        tmp.kind = b.dataset.sk; renderBody();
      });
      body.addEventListener('change', (e) => {
        const ch = e.target.closest('[data-sk-ch]');
        if (ch) {
          if (ch.checked) tmp.chapters.add(ch.dataset.skCh); else tmp.chapters.delete(ch.dataset.skCh);
          const c = body.querySelector('#scope-count');
          if (c) c.textContent = `已选 ${tmp.chapters.size} 个章节，共 ${countChapters(tmp.chapters)} 题`;
          return;
        }
        const col = e.target.closest('[data-sk-col]');
        if (col) tmp.colKey = col.dataset.skCol;
      });
      renderBody();
    },
  });
}

// ================= 弹窗：备注 / 纠错 / 管理 =================
function openNoteModal(qid) {
  const q = S.qById.get(qid); if (!q) return;
  const cur = noteOf(qid);
  openModal({
    title: '我的备注',
    body: `<p class="mtext">${esc(truncate(q.stem, 70))}</p><textarea class="inp" id="m-note" rows="4" maxlength="2000" placeholder="写下记忆要点、易错点（不要写患者信息）">${esc(cur ? cur.content : '')}</textarea>`,
    actions: [
      { label: '取消' },
      { label: '保存', cls: 'primary', onClick: async () => {
        const content = document.getElementById('m-note').value.trim();
        await api('/api/notes', { method: 'PUT', body: { qid, content } });
        await refreshState(); toast(content ? '备注已保存' : '备注已清空'); render();
      } },
    ],
  });
}
function openCorrectionModal(qid) {
  const q = S.qById.get(qid); if (!q) return;
  openModal({
    title: '纠错',
    body: `<p class="mtext">${esc(truncate(q.stem, 70))}</p><textarea class="inp" id="m-corr" rows="4" maxlength="1000" placeholder="哪里有问题？比如：答案不对 / 选项缺失 / 题干错字（不要写患者信息）"></textarea>`,
    actions: [
      { label: '取消' },
      { label: '记录纠错', cls: 'primary', onClick: async () => {
        const content = document.getElementById('m-corr').value.trim();
        if (!content) { toast('请写明哪里有问题', 'err'); return false; }
        await api('/api/corrections', { method: 'POST', body: { qid, content } });
        await refreshState(); toast('已记录到纠错清单'); render();
      } },
    ],
  });
}
async function openAdmin() {
  try {
    const [u, inv] = await Promise.all([api('/api/admin/users'), api('/api/admin/invite')]);
    S.adminData = { users: u.users, invite: inv.invite };
    go('admin');
  } catch (err) { toast(err.message, 'err'); }
}
async function refreshAdmin() {
  const [u, inv] = await Promise.all([api('/api/admin/users'), api('/api/admin/invite')]);
  S.adminData = { users: u.users, invite: inv.invite };
  render();
}
function openInviteModal() {
  const random = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = '';
    for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  };
  openModal({
    title: '更换注册邀请码',
    body: `<p class="mtext">新邀请码要 4~16 位字母或数字。保存后旧邀请码马上作废。</p><div class="input-row"><input class="inp" id="m-invite" maxlength="16" value="${random()}" style="text-transform:uppercase"><button class="btn sm" type="button" id="m-invite-regen">随机换一个</button></div>`,
    actions: [
      { label: '取消' },
      { label: '保存', cls: 'primary', onClick: async () => {
        const code = document.getElementById('m-invite').value.trim().toUpperCase();
        const res = await api('/api/admin/invite', { method: 'PUT', body: { code } });
        await refreshAdmin(); toast('邀请码已更换为 ' + res.invite);
      } },
    ],
    onMount: (box) => {
      box.querySelector('#m-invite-regen').addEventListener('click', () => { box.querySelector('#m-invite').value = random(); });
    },
  });
}
function openResetPwdModal(id, name) {
  openModal({
    title: '重置密码',
    body: `<p class="mtext">给「${esc(name)}」设一个新密码（6~32 位）。重置后对方要用新密码重新登录；请把新密码直接告诉本人。</p><div class="field"><label>新密码</label><input class="inp" id="m-newpwd" maxlength="32" placeholder="至少 6 位"></div>`,
    actions: [
      { label: '取消' },
      { label: '确定重置', cls: 'primary', onClick: async () => {
        const password = document.getElementById('m-newpwd').value;
        if (password.length < 6 || password.length > 32) { toast('新密码要 6~32 位', 'err'); return false; }
        await api('/api/admin/users/' + id + '/reset-password', { method: 'POST', body: { password } });
        toast('已重置「' + name + '」的密码');
      } },
    ],
  });
}

// ================= 备份 =================
async function exportBackup() {
  try {
    const data = await api('/api/backup');
    downloadFile(`学习题库备份_${S.user.username}_${stamp()}.json`, JSON.stringify(data, null, 1), 'application/json');
    toast('备份已导出');
  } catch (err) { toast(err.message, 'err'); }
}
async function importBackup(file) {
  if (!file) return;
  try {
    const text = await file.text();
    let obj;
    try { obj = JSON.parse(text); } catch (_) { toast('这个文件不是有效的备份 JSON', 'err'); return; }
    if (!obj || !obj.data || typeof obj.data !== 'object') { toast('备份文件格式不对', 'err'); return; }
    const d = obj.data;
    const cnt = (d.wrongBook || []).length, nt = (d.notes || []).length, ex = (d.exams || []).length;
    const ok = await confirmDlg('导入备份', `将用这个备份覆盖当前账户的全部学习数据（错题约 ${cnt} 条、笔记约 ${nt} 条、考试记录约 ${ex} 条等）。账号和密码不变。确定导入吗？`, '覆盖导入', true);
    if (!ok) return;
    await api('/api/backup/import', { method: 'POST', body: { data: d } });
    await refreshState(); toast('导入完成'); goTab('home');
  } catch (err) { toast(err.message, 'err'); }
}
async function resetData() {
  const ok1 = await confirmDlg('清空学习数据', '将清空当前账户的进度、错题、收藏、备注、纠错、题集和考试记录（账号和密码保留）。建议先导出备份。继续吗？', '继续', true);
  if (!ok1) return;
  const ok2 = await confirmDlg('再次确认', '真的确定清空吗？清空后无法恢复。', '确定清空', true);
  if (!ok2) return;
  try {
    await api('/api/reset', { method: 'POST', body: { confirm: 'CLEAR' } });
    await refreshState(); toast('已清空学习数据'); goTab('home');
  } catch (err) { toast(err.message, 'err'); }
}

// ================= 事件 =================
async function handleClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  try {
    switch (act) {
      case 'nav': {
        const to = el.dataset.to;
        if (to === 'collection') go('collection', { id: el.dataset.id === 'q4' ? 'q4' : Number(el.dataset.id) });
        else if (to === 'cloud') {
          go('cloud');
          refreshCloud().then(() => { if (S.route.name === 'cloud') render(); });
        } else go(to);
        break;
      }
      case 'tab': goTab(el.dataset.tab); break;
      case 'back': back(); break;
      case 'scroll-note': break;
      case 'subj': S.ui.subject = el.dataset.s; render(); break;
      case 'chapter': {
        const s = el.dataset.s, c = el.dataset.c;
        const qs = S.chapterMap.get(chKey(s, c)) || [];
        startPractice({ mode: 'chapter', title: c, scopeKey: 'ch:' + s + ':' + c, qids: qs.map((q) => q.id) });
        break;
      }
      case 'start-seq': startPractice({ mode: 'seq', title: '顺序练习', scopeKey: 'all', qids: S.usable.map((q) => q.id) }); break;
      case 'start-wrong': {
        const qids = S.data.wrongBook.map((w) => w.qid).filter((id) => { const q = S.qById.get(id); return q && q.usable; });
        startPractice({ mode: 'wrong', title: '错题重练', scopeKey: null, qids });
        break;
      }
      case 'start-fav': {
        const qids = S.data.favorites.map((f) => f.qid).filter((id) => { const q = S.qById.get(id); return q && q.usable; });
        startPractice({ mode: 'fav', title: '收藏重练', scopeKey: null, qids });
        break;
      }
      case 'scope-open': {
        const target = el.dataset.target;
        const cfg = target === 'draw' ? (S.drawCfg || (S.drawCfg = defaultDrawCfg())) : (S.examCfg || (S.examCfg = defaultExamCfg()));
        openScopeModal(cfg.scope, (scope) => { cfg.scope = scope; render(); });
        break;
      }
      case 'draw-type': {
        const cfg = S.drawCfg; if (!cfg) break;
        const t = el.dataset.t; cfg.types[t] = !cfg.types[t];
        if (!cfg.types['单选题'] && !cfg.types['多选题'] && !cfg.types['判断题']) { cfg.types[t] = true; toast('至少保留一种题型', 'err'); }
        render();
        break;
      }
      case 'draw-start': startDraw(); break;
      case 'exam-start': startExam(); break;
      case 'opt': await clickOption(el.dataset.k); break;
      case 'confirm-multi': await submitPracticeAnswer(); break;
      case 'prev': prevPractice(); break;
      case 'next': nextPractice(); break;
      case 'stay': {
        const P = S.practice; if (!P) break;
        clearPracticeTimer(); P.stayOff = true; render();
        break;
      }
      case 'sheet-toggle': {
        if (S.route.name === 'practice' && S.practice) { S.practice.sheetOpen = !S.practice.sheetOpen; render(); }
        else if (S.route.name === 'exam' && S.exam) { S.exam.sheetOpen = !S.exam.sheetOpen; render(); }
        break;
      }
      case 'jump': {
        const i = Number(el.dataset.i);
        if (S.route.name === 'practice' && S.practice) {
          const P = S.practice; clearPracticeTimer();
          P.index = Math.max(0, Math.min(P.qids.length - 1, i)); P.pending = new Set(); P.stayOff = false; P.sheetOpen = false;
          saveSeqPos(); render(); window.scrollTo(0, 0);
        } else if (S.route.name === 'exam' && S.exam) {
          S.exam.index = Math.max(0, Math.min(S.exam.qids.length - 1, i)); S.exam.sheetOpen = false;
          render(); window.scrollTo(0, 0);
        }
        break;
      }
      case 'quit-practice': quitPractice(); break;
      case 'fav-toggle': {
        const qid = el.dataset.q; const on = !isFav(qid);
        await api('/api/favorites', { method: 'POST', body: { qid, on } });
        await refreshState(); toast(on ? '已收藏' : '已取消收藏'); render();
        break;
      }
      case 'act-correction': {
        if (S.practice) { clearPracticeTimer(); S.practice.stayOff = true; }
        openCorrectionModal(el.dataset.q);
        break;
      }
      case 'act-note': {
        if (S.practice) { clearPracticeTimer(); S.practice.stayOff = true; }
        openNoteModal(el.dataset.q);
        break;
      }
      case 'act-wrong': {
        const qid = el.dataset.q; const w = wrongItem(qid);
        if (S.practice) { clearPracticeTimer(); S.practice.stayOff = true; }
        await api('/api/wrong', { method: 'POST', body: { qid, action: w ? 'remove' : 'add' } });
        await refreshState(); toast(w ? '已移出错题' : '已加入错题'); render();
        break;
      }
      case 'ai-explain': await startAiExplain(el.dataset.q, el.dataset.force === '1'); break;
      case 'ai-stop': if (S.ai && S.ai.ctrl) { try { S.ai.ctrl.abort(); } catch (_) { /* ignore */ } } break;
      case 'cloud-signin': {
        if (!cloudOn()) { toast(cloudUnavailable(), 'err'); break; }
        S.cloud.busy = true; S.cloud.authMsg = ''; render();
        const back = new URL(location.href);
        back.pathname = '/';
        for (const k of ['code', 'state', 'provider']) back.searchParams.delete(k);
        const r = await window.WBC.signInWithWorkBuddy(back.toString());
        if (r.error) { S.cloud.busy = false; S.cloud.authMsg = r.error.message || '发起登录失败'; render(); break; }
        location.assign(r.data.url); // 同一页面跳转，PKCE 校验靠本页 sessionStorage
        return;
      }
      case 'cloud-signout': {
        const ok = await confirmDlg('退出云账号', '退出云账号后，本机学习数据不受影响；下次用 AI 解析或云备份要重新登录。', '退出云账号');
        if (!ok) break;
        S.cloud.busy = true; render();
        const r = await window.WBC.signOut();
        S.cloud.busy = false;
        if (r.error) { toast(r.error.message || '退出失败', 'err'); render(); break; }
        S.cloud.session = null; S.cloud.backups = []; S.cloud.backupsLoaded = false; S.cloud.backupsErr = ''; S.cloud.authMsg = '';
        if (S.ai && S.ai.ctrl) { try { S.ai.ctrl.abort(); } catch (_) { /* ignore */ } }
        S.ai = { qid: null, status: 'idle', text: '', error: '', fromCache: false, model: '', ctrl: null };
        toast('已退出云账号'); render();
        break;
      }
      case 'cloud-backup': {
        if (!S.cloud.session) { toast('请先登录云账号', 'err'); break; }
        if (S.cloud.busy) break;
        S.cloud.busy = true; render();
        try {
          const bk = await api('/api/backup');
          const data = bk.data || {};
          const summary = {
            answered: (data.questionState || []).length,
            wrong: (data.wrongBook || []).length,
            favorites: (data.favorites || []).length,
            notes: (data.notes || []).length,
            corrections: (data.corrections || []).length,
            collections: (data.collections || []).length,
            exams: (data.exams || []).length,
          };
          const r = await window.WBC.uploadBackup({
            label: String(S.cloud.label || '').trim().slice(0, 60),
            summary,
            payload: { meta: bk.meta || {}, data },
            localUsername: S.user.username,
            localNickname: S.user.nickname,
            ownerName: cloudName(),
          });
          if (r.error) toast(r.error.message || '备份失败', 'err');
          else { S.cloud.label = ''; toast('已备份到云端'); await loadCloudBackups(); }
        } catch (err) { toast(err.message || '备份失败', 'err'); }
        S.cloud.busy = false;
        if (S.route.name === 'cloud') render();
        break;
      }
      case 'cloud-restore': {
        const id = Number(el.dataset.id);
        if (!id) break;
        const ok = await confirmDlg('恢复到本机', '恢复会用这份云端备份覆盖当前账户「' + S.user.nickname + '」的全部学习数据（进度、错题、收藏、备注、纠错、题集、考试记录）。账号和密码不变，恢复后不能撤销。', '确认恢复', true);
        if (!ok) break;
        S.cloud.busy = true; render();
        try {
          const r = await window.WBC.getBackupPayload(id);
          if (r.error) toast(r.error.message || '读取云端备份失败', 'err');
          else if (!r.data || !r.data.payload) toast('这份云端备份已经不在了（可能被删除了）', 'err');
          else {
            const pl = r.data.payload;
            const data = pl && pl.data ? pl.data : pl;
            const res = await api('/api/backup/import', { method: 'POST', body: { data } });
            await refreshState();
            const c = res.counts || {};
            toast('已恢复：做题 ' + (c.questionState || 0) + ' 题、考试记录 ' + (c.exams || 0) + ' 条');
            S.ai = { qid: null, status: 'idle', text: '', error: '', fromCache: false, model: '', ctrl: null };
          }
        } catch (err) { toast(err.message || '恢复失败', 'err'); }
        S.cloud.busy = false;
        render();
        break;
      }
      case 'cloud-delete-backup': {
        const id = Number(el.dataset.id);
        if (!id) break;
        const ok = await confirmDlg('删除云端备份', '只会删掉云端这一份备份，本机学习数据不受影响。删了就找不回来了。', '删除', true);
        if (!ok) break;
        S.cloud.busy = true; render();
        const r = await window.WBC.deleteBackup(id);
        S.cloud.busy = false;
        if (r.error) toast(r.error.message || '删除失败', 'err');
        else if (Array.isArray(r.data) && r.data.length === 0) toast('没删掉：这条备份可能已经不存在了', 'err');
        else { toast('已删除'); await loadCloudBackups(); }
        if (S.route.name === 'cloud') render();
        break;
      }
      case 'exam-quit': {
        const E = S.exam; if (!E) break;
        const ok = await confirmDlg('退出考试', '退出后本次作答不保存，确定退出吗？', '退出', true);
        if (ok && S.exam === E) {
          if (E.timer) { clearInterval(E.timer); E.timer = null; }
          S.exam = null; back();
        }
        break;
      }
      case 'exam-prev': { const E = S.exam; if (E && E.index > 0) { E.index--; E.sheetOpen = false; render(); window.scrollTo(0, 0); } break; }
      case 'exam-next': { const E = S.exam; if (E && E.index < E.qids.length - 1) { E.index++; E.sheetOpen = false; render(); window.scrollTo(0, 0); } break; }
      case 'exam-submit': await submitExam(false); break;
      case 'result-home': {
        if (S.result && S.result.isRecord) { S.result = null; S.ui.showReview = false; back(); }
        else { S.result = null; S.ui.showReview = false; goTab('home'); }
        break;
      }
      case 'toggle-review': S.ui.showReview = !S.ui.showReview; render(); break;
      case 'pd-home': S.practiceDone = null; goTab(S.tab || 'home'); break;
      case 'pd-again': {
        const lp = S.lastPractice; S.practiceDone = null;
        if (lp) startPractice({ mode: lp.mode, title: lp.title, scopeKey: lp.scopeKey, qids: lp.qids });
        else goTab('home');
        break;
      }
      case 'view-q': go('book', { qid: el.dataset.q }); break;
      case 'wrong-reason': openWrongReason(el.dataset.q); break;
      case 'wrong-add-open': openAddWrongModal(); break;
      case 'wrong-remove': {
        const qid = el.dataset.q;
        const ok = await confirmDlg('移出错题', '确定把这道题移出错题集吗？', '移出', true);
        if (!ok) break;
        await api('/api/wrong', { method: 'POST', body: { qid, action: 'remove' } });
        await refreshState(); toast('已移出错题'); render();
        break;
      }
      case 'fav-remove': {
        const qid = el.dataset.q;
        await api('/api/favorites', { method: 'POST', body: { qid, on: false } });
        await refreshState(); toast('已取消收藏'); render();
        break;
      }
      case 'corr-del': {
        const id = Number(el.dataset.id);
        const ok = await confirmDlg('删除纠错记录', '确定删除这条纠错记录吗？', '删除', true);
        if (!ok) break;
        await api('/api/corrections/' + id, { method: 'DELETE' });
        await refreshState(); toast('已删除'); render();
        break;
      }
      case 'corr-export': exportCorrections(el.dataset.fmt); break;
      case 'open-record': {
        const r = await api('/api/exams/' + Number(el.dataset.id));
        S.result = { ...r, isRecord: true };
        S.ui.showReview = true;
        go('result');
        break;
      }
      case 'col-new': go('collectionEdit'); break;
      case 'col-edit': go('collectionEdit', { id: Number(el.dataset.id) }); break;
      case 'col-del': {
        const id = Number(el.dataset.id);
        const col = S.data.collections.find((c) => c.id === id);
        const ok = await confirmDlg('解开题集', `确定解开「${col ? col.name : ''}」吗？只是删掉这个题集，做题记录不受影响。`, '解开', true);
        if (!ok) break;
        await api('/api/collections/' + id, { method: 'DELETE' });
        await refreshState(); toast('题集已解开');
        if (S.route.name === 'collection' && Number(S.route.id) === id) { S.route = { name: 'collections' }; S.tab = 'home'; render(); }
        else render();
        break;
      }
      case 'col-save': await saveCollection(el.dataset.id ? Number(el.dataset.id) : null); break;
      case 'col-seq': {
        const key = el.dataset.key; const qids = resolveScope(scopeFromKey(key)).map((q) => q.id);
        startPractice({ mode: 'collection', title: el.dataset.title || '题集练习', scopeKey: key, qids });
        break;
      }
      case 'col-draw': S.drawCfg = { ...defaultDrawCfg(), scope: scopeFromKey(el.dataset.key) }; go('draw'); break;
      case 'col-exam': S.examCfg = { ...defaultExamCfg(), scope: scopeFromKey(el.dataset.key) }; go('examSetup'); break;
      case 'open-admin': await openAdmin(); break;
      case 'invite-copy': {
        const code = S.adminData ? S.adminData.invite : '';
        try { await navigator.clipboard.writeText(code); toast('邀请码已复制：' + code); }
        catch (_) { toast('邀请码：' + code); }
        break;
      }
      case 'invite-change': openInviteModal(); break;
      case 'user-reset': openResetPwdModal(Number(el.dataset.id), el.dataset.name || ''); break;
      case 'user-role': {
        const id = Number(el.dataset.id), role = el.dataset.role, name = el.dataset.name || '';
        const ok = await confirmDlg('调整角色', `确定把「${name}」设为${role === 'admin' ? '管理员' : '普通用户'}吗？`, '确定');
        if (!ok) break;
        await api('/api/admin/users/' + id + '/role', { method: 'POST', body: { role } });
        await refreshAdmin(); toast('角色已调整');
        break;
      }
      case 'logout': {
        const ok = await confirmDlg('退出登录', '确定退出当前账号吗？', '退出');
        if (!ok) break;
        try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) { /* ignore */ }
        resetToLogin();
        break;
      }
      case 'backup-export': await exportBackup(); break;
      case 'reset-data': await resetData(); break;
      case 'book-wrong-toggle': {
        const qid = el.dataset.q; const w = wrongItem(qid);
        await api('/api/wrong', { method: 'POST', body: { qid, action: w ? 'remove' : 'add' } });
        await refreshState(); toast(w ? '已移出错题' : '已加入错题'); render();
        break;
      }
      case 'book-note-save': {
        const qid = el.dataset.q;
        const ta = document.getElementById('book-note');
        const content = ta ? ta.value.trim() : '';
        await api('/api/notes', { method: 'PUT', body: { qid, content } });
        await refreshState(); toast(content ? '备注已保存' : '备注已清空'); render();
        break;
      }
      case 'book-practice': {
        const qid = el.dataset.q;
        startPractice({ mode: 'single', title: '单题练习', scopeKey: null, qids: [qid] });
        break;
      }
      default: break;
    }
  } catch (err) {
    if (err && err.status === 401) return;
    toast((err && err.message) || '操作失败', 'err');
  }
}

async function handleSubmit(e) {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const kind = f.dataset.form;
  const errEl = f.querySelector('.form-err');
  if (errEl) errEl.textContent = '';
  const btn = f.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    if (kind === 'login') {
      const fd = new FormData(f);
      const username = String(fd.get('username') || '').trim();
      const password = String(fd.get('password') || '');
      if (!username || !password) throw new Error('请输入用户名和密码');
      const res = await api('/api/auth/login', { method: 'POST', body: { username, password } });
      S.user = res.user;
      await enterApp();
      toast('欢迎回来，' + S.user.nickname);
    } else if (kind === 'register') {
      const fd = new FormData(f);
      const body = {
        invite: String(fd.get('invite') || '').trim(), username: String(fd.get('username') || '').trim(),
        nickname: String(fd.get('nickname') || '').trim(), password: String(fd.get('password') || ''),
      };
      if (body.password !== String(fd.get('password2') || '')) throw new Error('两次输入的密码不一样');
      if (!body.invite) throw new Error('请填邀请码');
      const res = await api('/api/auth/register', { method: 'POST', body });
      S.user = res.user;
      await enterApp();
      toast('注册成功，欢迎 ' + S.user.nickname);
    } else if (kind === 'password') {
      const fd = new FormData(f);
      const oldPassword = String(fd.get('oldPassword') || '');
      const newPassword = String(fd.get('newPassword') || '');
      const newPassword2 = String(fd.get('newPassword2') || '');
      if (newPassword !== newPassword2) throw new Error('两次输入的新密码不一样');
      await api('/api/me/password', { method: 'POST', body: { oldPassword, newPassword } });
      f.reset(); toast('密码已修改，其它设备已退出登录');
    }
  } catch (err) {
    if (errEl) errEl.textContent = err.message || '操作失败'; else toast(err.message || '操作失败', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleChange(e) {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  const kind = el.dataset.change;
  try {
    if (kind === 'set-autonext') {
      const res = await api('/api/settings', { method: 'PUT', body: { autoNext: el.checked } });
      S.data.settings = res.settings; toast('已保存'); render();
    } else if (kind === 'set-stay') {
      const res = await api('/api/settings', { method: 'PUT', body: { staySeconds: Number(el.value) } });
      S.data.settings = res.settings; toast('已保存');
    } else if (kind === 'backup-file') {
      const file = el.files && el.files[0];
      el.value = '';
      await importBackup(file);
    }
  } catch (err) { toast(err.message || '操作失败', 'err'); }
}

function handleInput(e) {
  const el = e.target.closest('[data-input]');
  if (!el) return;
  const kind = el.dataset.input;
  if (kind === 'draw-count') {
    if (S.drawCfg) S.drawCfg.count = Math.max(1, Math.min(300, parseInt(el.value, 10) || 1));
  } else if (kind === 'exam-count') {
    if (S.examCfg) {
      S.examCfg.counts[el.dataset.t] = Math.max(0, Math.min(200, parseInt(el.value, 10) || 0));
      updateExamTotalText();
    }
  } else if (kind === 'exam-minutes') {
    if (S.examCfg) S.examCfg.minutes = Math.max(1, Math.min(300, parseInt(el.value, 10) || 30));
  } else if (kind === 'note-search') {
    S.ui.noteQuery = el.value;
    const list = document.getElementById('notes-list');
    if (list) list.innerHTML = notesListHtml();
  } else if (kind === 'cloud-label') {
    S.cloud.label = el.value;
  }
}
function updateExamTotalText() {
  const cfg = S.examCfg; if (!cfg) return;
  const total = ['单选题', '多选题', '判断题'].reduce((s, t) => s + Math.max(0, parseInt(cfg.counts[t], 10) || 0), 0);
  const el = document.getElementById('exam-total');
  if (el) el.textContent = total + ' 题';
}

// ================= 启动 =================
async function enterApp() {
  if (!S.bank) { S.bank = await api('/api/bank'); buildIndex(); }
  await refreshState();
  S.ui.noteQuery = ''; S.drawCfg = null; S.examCfg = null; S.adminData = null;
  S.stack = []; S.practice = null; S.lastPractice = null; S.practiceDone = null; S.exam = null; S.result = null;
  goTab('home');
}
async function boot() {
  // 云账号：先处理登录回调（必须在其它初始化之前），普通打开则恢复已有会话
  try {
    await restoreCloudAuth();
    if (S.cloud.justSignedIn) { S.cloud.justSignedIn = false; toast('云账号已连接' + (cloudName() ? '：' + cloudName() : '')); }
  } catch (e) { S.cloud.error = '云服务初始化失败'; }
  try {
    const me = await api('/api/me');
    S.user = me.user;
    S.bank = await api('/api/bank');
    buildIndex();
    await refreshState();
    goTab('home');
  } catch (err) {
    if (err && err.status !== 401) console.error(err);
    S.user = null;
    S.route = { name: 'login' };
    render();
  }
}
document.addEventListener('click', handleClick);
document.addEventListener('submit', handleSubmit);
document.addEventListener('change', handleChange);
document.addEventListener('input', handleInput);
boot();
