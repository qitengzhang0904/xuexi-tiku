'use strict';
// 《学习题库》端到端自测：临时数据库 + 随机端口，不碰正式 data/app.db
// 用法：node test_api.js ["账号信息表.xlsx 路径"]
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SERVER_DIR = __dirname;
const XLSX = process.argv[2] || 'C:/Users/Administrator/Desktop/质控杂项/临时/账号信息表.xlsx';
const TMP_DB = path.join(os.tmpdir(), 'xxtk_test_' + process.pid + '.db');
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  passed++;
  console.log('  ok  ' + msg);
}
async function section(name, fn) {
  console.log('\n[' + name + ']');
  await fn();
}

function readXlsxRows(p) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(SERVER_DIR, 'read_xlsx.ps1'), '-Path', p], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('读取账号表失败');
  return JSON.parse(r.stdout.toString('utf8').replace(/^\uFEFF/, '').trim());
}

function makeClient() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(method, p, body, extra = {}) {
      const headers = { ...(extra.headers || {}) };
      if (extra.cookie !== undefined) { if (extra.cookie) headers.Cookie = extra.cookie; }
      else if (cookie) headers.Cookie = cookie;
      if (extra.origin) headers.Origin = extra.origin;
      let payload;
      if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
      const res = await fetch(BASE + p, { method, headers, body: payload });
      const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      if (extra.cookie === undefined) {
        const sc = setCookies.find((x) => x.startsWith('sid='));
        if (sc) { const m = /^sid=([^;]*)/.exec(sc); cookie = m && m[1] ? 'sid=' + m[1] : ''; }
      }
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch (_) { /* not json */ }
      return { status: res.status, json, text, headers: res.headers };
    },
    async login(username, password) {
      const r = await this.req('POST', '/api/auth/login', { username, password });
      if (r.status !== 200) throw new Error('登录失败：' + username + ' → ' + r.status + ' ' + (r.json && r.json.error));
      return r.json.user;
    },
  };
}

function summarize(st) {
  return JSON.stringify({
    stats: st.stats,
    last: Object.keys(st.last).sort().map((k) => [k, st.last[k]]),
    wrongBook: st.wrongBook.map((w) => [w.qid, w.wrongCount, w.reason, w.source, w.mastered]).sort(),
    favorites: st.favorites.map((f) => f.qid).sort(),
    notes: st.notes.map((n) => [n.qid, n.content]).sort(),
    corrections: st.corrections.map((c) => [c.qid, c.content]).sort(),
    collections: st.collections.map((c) => [c.name, c.chapters.map((x) => x.subject + ':' + x.chapter).sort()]).sort(),
    seqProgress: Object.keys(st.seqProgress).sort().map((k) => [k, st.seqProgress[k]]),
    exams: st.exams.map((e) => [e.title, e.total, e.answered, e.correct, e.score]).sort(),
    settings: st.settings,
  });
}

let child = null;
let db = null;
let srvOut = '';
async function waitReady() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(BASE + '/api/me'); if (r.status === 401) return; } catch (_) { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('服务没有启动：' + srvOut.slice(-500));
}

async function main() {
  // 1) 导入账号到临时库
  const seed = spawnSync(process.execPath, [path.join(SERVER_DIR, 'seed_accounts.js'), XLSX], { env: { ...process.env, XXTK_DB: TMP_DB }, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error('账号导入失败：' + (seed.stderr || seed.stdout));
  ok(/新增 41/.test(seed.stdout), '账号表导入 41 人');
  ok(!/密码.*[0-9]{4}/.test(seed.stdout.replace(/已重置.*表中密码/, '')) || !seed.stdout.includes('pwd'), '导入输出不含明文密码');

  // 2) 启动服务
  child = spawn(process.execPath, [path.join(SERVER_DIR, 'server.js')], {
    env: { ...process.env, XXTK_DB: TMP_DB, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => { srvOut += c.toString(); });
  child.stderr.on('data', (c) => { srvOut += c.toString(); });
  await waitReady();
  ok(true, `服务已启动（端口 ${PORT}，临时库）`);

  db = new DatabaseSync(TMP_DB);
  const invite = db.prepare("SELECT value FROM app_settings WHERE key='invite_code'").get().value;
  ok(/^[A-Z0-9]{6}$/.test(invite), '数据库里有 6 位注册邀请码');

  const rows = readXlsxRows(XLSX);
  const header = rows[0].map((x) => String(x).trim());
  const ci = (n) => header.indexOf(n);
  const accounts = rows.slice(1).map((r) => ({
    name: String(r[ci('姓名')] || '').trim(), username: String(r[ci('账号')] || '').trim(),
    password: String(r[ci('密码')] || '').trim(), title: String(r[ci('身份')] || '').trim(),
  }));
  const superAcc = accounts.find((a) => a.title === '超级管理员');
  const adminAcc = accounts.find((a) => a.title === '管理员');
  const nurseAcc = accounts.find((a) => a.title === '护士长');
  const normalAcc = accounts.find((a) => !a.title);

  const anon = makeClient();
  const sa = makeClient(); // test_a
  const tb = makeClient(); // test_b
  let testAId = 0, testBId = 0;

  await section('静态页面与未登录拦截', async () => {
    const home = await anon.req('GET', '/');
    ok(home.status === 200 && home.text.includes('学习题库') && home.text.includes('/js/app.js'), '首页 HTML 正常');
    const js = await anon.req('GET', '/js/app.js');
    ok(js.status === 200 && js.text.includes('data-act'), '前端 app.js 可访问');
    const css = await anon.req('GET', '/css/app.css');
    ok(css.status === 200 && css.text.includes('--forest'), '样式 app.css 可访问');
    const bank = await anon.req('GET', '/bank.json');
    ok(bank.status === 404, '题库原始 JSON 不对外暴露');
    const trav = await anon.req('GET', '/%2e%2e/%2e%2e/server/db.js');
    ok(trav.status === 403 || trav.status === 404, '静态目录不能越权访问');
    const me = await anon.req('GET', '/api/me');
    ok(me.status === 401, '未登录访问 /api/me 返回 401');
    const st = await anon.req('GET', '/api/state');
    ok(st.status === 401, '未登录访问 /api/state 返回 401');
    const bad = await anon.req('POST', '/api/auth/login', { username: superAcc.username, password: 'definitely-wrong-pw' });
    ok(bad.status === 401 && bad.json && bad.json.error, '密码错误无法登录且给出中文提示');
  });

  await section('账号表导入校验（角色 / 手机号不入库）', async () => {
    const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    ok(!cols.some((c) => /phone|mobile|tel/i.test(c)), 'users 表没有手机号字段');
    const total = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    ok(total === 41, '数据库共 41 个账号');
    const r1 = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='super_admin'").get().n;
    const r2 = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n;
    const r3 = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='user'").get().n;
    const r4 = db.prepare("SELECT COUNT(*) AS n FROM users WHERE title='护士长' AND role='user'").get().n;
    ok(r1 === 1 && r2 === 3 && r3 === 37 && r4 === 2, '角色：超管 1、管理员 3、普通用户 37（含护士长 2 仅头衔）');
    const hashRow = db.prepare('SELECT password_hash FROM users WHERE username=?').get(normalAcc.username);
    ok(/^scrypt\$[0-9a-f]+\$[0-9a-f]+$/.test(hashRow.password_hash) && !hashRow.password_hash.includes(normalAcc.password), '密码只存加盐哈希');
    const sample = db.prepare('SELECT nickname, title FROM users WHERE username=?').get(nurseAcc.username);
    ok(sample.nickname === nurseAcc.name && sample.title === '护士长', '姓名→昵称、身份→头衔 映射正确');
  });

  await section('题库接口与初始状态', async () => {
    const me = await sa.login(normalAcc.username, normalAcc.password);
    ok(me.role === 'user' && me.nickname === normalAcc.name && me.isAdmin === false, '普通用户可登录，返回角色信息');
    const bank = (await sa.req('GET', '/api/bank')).json;
    ok(bank.meta.total === 5671 && bank.meta.usable === 5587 && bank.meta.unusable === 84, '题库 5,671 题 / 可作答 5,587 / 不可用 84');
    ok(bank.questions.length === 5671 && bank.meta.q4Count === 1001 && bank.meta.subjects.length === 7, '题目明细与 7 学科、第四季度 1,001 题');
    const q4Usable = bank.questions.filter((q) => q.usable && q.q4).length;
    ok(q4Usable === 970, '第四季度可作答 970 题');
    const st = (await sa.req('GET', '/api/state')).json;
    ok(st.stats.answered === 0 && st.wrongBook.length === 0 && st.favorites.length === 0 && st.notes.length === 0 && st.exams.length === 0, '新用户学习数据为空');
    ok(st.settings.autoNext === true && st.settings.staySeconds === 1, '默认设置：自动跳题开、停留 1 秒');
    sa.bank = bank;
  });

  const usable = sa.bank.questions.filter((q) => q.usable);
  const q1 = usable.find((q) => q.type === '单选题' && q.answer.length === 1);
  const wrongLetter = (q) => ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].find((L) => !q.answer.includes(L) && q.options.some((o) => o.k === L));
  const q2 = usable.find((q) => q.type === '单选题' && q.id !== q1.id && q.answer.length === 1 && wrongLetter(q));
  const qm = usable.find((q) => q.type === '多选题' && q.answer.length >= 2);
  const qt = usable.find((q) => q.type === '判断题');
  const qUnusable = sa.bank.questions.find((q) => !q.usable);

  await section('邀请码注册与资料校验', async () => {
    const noInvite = await anon.req('POST', '/api/auth/register', { invite: 'XXXXXX', username: 'test_a', nickname: '测试甲', password: 'testpass123' });
    ok(noInvite.status === 400, '邀请码不对不能注册');
    const badName = await anon.req('POST', '/api/auth/register', { invite, username: 'ab', nickname: '测试甲', password: 'testpass123' });
    ok(badName.status === 400, '用户名太短被拒绝');
    const badPwd = await anon.req('POST', '/api/auth/register', { invite, username: 'test_a', nickname: '测试甲', password: '123' });
    ok(badPwd.status === 400, '密码太短被拒绝');
    const r = await sa.req('POST', '/api/auth/register', { invite, username: 'test_a', nickname: '测试甲', password: 'testpass123' });
    ok(r.status === 200 && r.json.user.role === 'user' && r.json.user.username === 'test_a', '正确邀请码注册成功并自动登录');
    testAId = r.json.user.id;
    const dup = await anon.req('POST', '/api/auth/register', { invite, username: 'test_a', nickname: '重复', password: 'testpass123' });
    ok(dup.status === 409, '重复用户名返回 409');
    const r2 = await tb.req('POST', '/api/auth/register', { invite, username: 'test_b', nickname: '测试乙', password: 'testpass123' });
    ok(r2.status === 200, '第二个测试账号注册成功');
    testBId = r2.json.user.id;
  });

  await section('作答判分 / 错题自动收录 / 已掌握', async () => {
    const a1 = (await sa.req('POST', '/api/answer', { qid: q1.id, chosen: q1.answer.toLowerCase() })).json;
    ok(a1.correct === true && a1.answer === q1.answer && a1.wrongItem === null, '单选答对（小写也算）');
    ok(a1.stats.answered === 1 && a1.stats.right === 1 && a1.stats.attemptsRight === 1, '统计：已练 1、答对 1');
    const a2 = (await sa.req('POST', '/api/answer', { qid: q2.id, chosen: wrongLetter(q2) })).json;
    ok(a2.correct === false && a2.wrongItem && a2.wrongItem.source === 'auto' && a2.wrongItem.wrongCount === 1 && a2.wrongItem.mastered === false, '单选答错自动进错题集');
    ok(a2.stats.answered === 2 && a2.stats.wrong === 1 && Math.abs(a2.stats.accuracy - 0.5) < 1e-9, '统计：已练 2、答错 1、正确率 50%');
    let st = (await sa.req('GET', '/api/state')).json;
    ok(st.wrongBook.length === 1 && st.wrongBook[0].qid === q2.id, '状态里错题集 1 条');
    ok(st.last[q1.id] === 1 && st.last[q2.id] === 0, '章节进度依据：最近一次结果 1 / 0');
    const a3 = (await sa.req('POST', '/api/answer', { qid: q2.id, chosen: q2.answer })).json;
    ok(a3.correct === true && a3.wrongItem && a3.wrongItem.mastered === true && a3.wrongItem.wrongCount === 1, '重做答对后标记已掌握（错题不自动移出）');
    st = (await sa.req('GET', '/api/state')).json;
    ok(st.last[q2.id] === 1 && st.stats.right === 2 && st.stats.attemptsRight === 2 && st.stats.attemptsWrong === 1, '最近结果更新为答对，累计正确率 2/3');
    const multiWrong = (await sa.req('POST', '/api/answer', { qid: qm.id, chosen: qm.answer[0] })).json;
    ok(multiWrong.correct === false && multiWrong.wrongItem && multiWrong.wrongItem.wrongCount === 1, '多选少选不得分并进错题');
    const multiOk = (await sa.req('POST', '/api/answer', { qid: qm.id, chosen: qm.answer.split('').reverse().join('') })).json;
    ok(multiOk.correct === true && multiOk.chosen === qm.answer, '多选全对（乱序）得分并标记已掌握');
    const jt = (await sa.req('POST', '/api/answer', { qid: qt.id, chosen: qt.answer })).json;
    ok(jt.correct === true, '判断题可正常判分');
    const badq = await sa.req('POST', '/api/answer', { qid: qUnusable.id, chosen: 'A' });
    ok(badq.status === 400, '不可用题目不能作答');
    const nonexist = await sa.req('POST', '/api/answer', { qid: 'nope', chosen: 'A' });
    ok(nonexist.status === 400 && nonexist.json.error, '不存在的题目返回 400');
  });

  await section('错题集操作（手动加 / 错因 / 移出）', async () => {
    const add = await sa.req('POST', '/api/wrong', { qid: q1.id, action: 'add' });
    ok(add.status === 200 && add.json.item.source === 'manual' && add.json.item.wrongCount === 0, '手动加题进错题集');
    const reason = await sa.req('POST', '/api/wrong', { qid: q1.id, action: 'reason', value: '记混了数值' });
    ok(reason.json.item.reason === '记混了数值', '写错因笔记');
    const reason404 = await sa.req('POST', '/api/wrong', { qid: qt.id, action: 'reason', value: 'x' });
    ok(reason404.status === 404, '不在错题集的题写错因返回 404');
    const rm = await sa.req('POST', '/api/wrong', { qid: q2.id, action: 'remove' });
    ok(rm.status === 200 && rm.json.removed === true, '手动移出错题');
    const st1 = (await sa.req('GET', '/api/state')).json;
    ok(st1.wrongBook.length === 2 && !st1.wrongBook.some((w) => w.qid === q2.id), '错题集剩余 2 条（q1 手动、qm 自动）');
    // 再把 q2 加回并写错因，后面备份校验用
    await sa.req('POST', '/api/answer', { qid: q2.id, chosen: wrongLetter(q2) });
    await sa.req('POST', '/api/wrong', { qid: q2.id, action: 'reason', value: '知识点没记牢' });
    const st2 = (await sa.req('GET', '/api/state')).json;
    ok(st2.wrongBook.length === 3, '错题集 3 条');
  });

  await section('收藏 / 备注 / 纠错', async () => {
    const f1 = await sa.req('POST', '/api/favorites', { qid: q1.id, on: true });
    ok(f1.json.on === true, '收藏题目');
    await sa.req('POST', '/api/favorites', { qid: qt.id, on: true });
    await sa.req('POST', '/api/favorites', { qid: qt.id, on: false });
    let st = (await sa.req('GET', '/api/state')).json;
    ok(st.favorites.length === 1 && st.favorites[0].qid === q1.id, '取消收藏生效');
    const n1 = await sa.req('PUT', '/api/notes', { qid: q1.id, content: '先看题干关键词' });
    ok(n1.json.note && n1.json.note.content === '先看题干关键词', '保存备注');
    await sa.req('PUT', '/api/notes', { qid: q2.id, content: '数值题要背牢' });
    await sa.req('PUT', '/api/notes', { qid: q2.id, content: '' });
    st = (await sa.req('GET', '/api/state')).json;
    ok(st.notes.length === 1 && st.notes[0].qid === q1.id, '清空备注即删除');
    const c1 = await sa.req('POST', '/api/corrections', { qid: qm.id, content: 'C 选项表述不完整' });
    ok(c1.status === 200 && c1.json.item.id > 0, '记录纠错');
    const cEmpty = await sa.req('POST', '/api/corrections', { qid: qm.id, content: '   ' });
    ok(cEmpty.status === 400, '空纠错被拒绝');
    const c2 = await sa.req('POST', '/api/corrections', { qid: q2.id, content: '题干有错别字' });
    ok(c2.status === 200, '第二条纠错');
    const delOther = await tb.req('DELETE', '/api/corrections/' + c2.json.item.id);
    ok(delOther.status === 200, '别人删我的纠错不生效（接口静默）');
    st = (await sa.req('GET', '/api/state')).json;
    ok(st.corrections.length === 2, '纠错记录仍是 2 条');
    const delOwn = await sa.req('DELETE', '/api/corrections/' + c1.json.item.id);
    ok(delOwn.json.removed === true, '删除自己的纠错');
    st = (await sa.req('GET', '/api/state')).json;
    ok(st.corrections.length === 1 && st.corrections[0].qid === q2.id, '纠错剩 1 条');
  });

  await section('我的题集（合并章节 / 编辑 / 解开）', async () => {
    const chs = [];
    for (const s of sa.bank.meta.subjects) {
      for (const c of s.chapters) { if (c.usable > 0) chs.push({ subject: s.name, chapter: c.name }); if (chs.length >= 2) break; }
      if (chs.length >= 2) break;
    }
    const bad = await sa.req('POST', '/api/collections', { name: '假的', chapters: [{ subject: '不存在', chapter: '无' }] });
    ok(bad.status === 400, '不存在的章节被拒绝');
    const noChap = await sa.req('POST', '/api/collections', { name: '空的', chapters: [] });
    ok(noChap.status === 400, '空章节被拒绝');
    const noName = await sa.req('POST', '/api/collections', { name: '  ', chapters: [chs[0]] });
    ok(noName.status === 400, '空名称被拒绝');
    const c = await sa.req('POST', '/api/collections', { name: '本季度刷题内容', chapters: chs });
    ok(c.status === 200 && c.json.collection.chapters.length === 2 && c.json.collection.name === '本季度刷题内容', '新建题集（合并 2 章）');
    const cid = c.json.collection.id;
    const otherPut = await tb.req('PUT', '/api/collections/' + cid, { name: '偷改', chapters: chs });
    ok(otherPut.status === 404, '别人不能编辑我的题集');
    const otherDel = await tb.req('DELETE', '/api/collections/' + cid);
    ok(otherDel.status === 404, '别人不能解开我的题集');
    const up = await sa.req('PUT', '/api/collections/' + cid, { name: '第四季度刷题', chapters: [chs[0]] });
    ok(up.status === 200 && up.json.collection.name === '第四季度刷题' && up.json.collection.chapters.length === 1, '编辑题集名称与章节');
  });

  await section('顺序进度 / 做题设置', async () => {
    await sa.req('PUT', '/api/seq', { key: 'all', position: 12 });
    await sa.req('PUT', '/api/seq', { key: 'ch:' + chsFirst(sa.bank), position: 3 });
    const st = (await sa.req('GET', '/api/state')).json;
    ok(st.seqProgress.all === 12 && Object.keys(st.seqProgress).length === 2, '顺序练习进度保存');
    const s1 = await sa.req('PUT', '/api/settings', { autoNext: false, staySeconds: 2 });
    ok(s1.json.settings.autoNext === false && s1.json.settings.staySeconds === 2, '设置可修改');
    const sBad = await sa.req('PUT', '/api/settings', { staySeconds: 10 });
    ok(sBad.status === 400, '停留秒数越界被拒绝');
  });

  await section('模拟考试判分与记录', async () => {
    const items = [
      { qid: q1.id, chosen: q1.answer },
      { qid: q2.id, chosen: wrongLetter(q2) },
      { qid: qm.id, chosen: qm.answer },
      { qid: qt.id, chosen: '' },
    ];
    const r = await sa.req('POST', '/api/exams', { title: '模拟考试 · 4 题', durationSec: 1800, usedSec: 95, items });
    ok(r.status === 200 && r.json.total === 4 && r.json.answered === 3 && r.json.correct === 2 && r.json.score === 50, '考试判分：4 题答 3 对 2 得 50 分');
    ok(Array.isArray(r.json.detail) && r.json.detail.length === 4 && r.json.detail[3].chosen === '' && r.json.detail[3].correct === false, '逐题明细完整（含未答）');
    ok(r.json.usedSec === 95, '用时保存');
    const eid = r.json.id;
    const one = await sa.req('GET', '/api/exams/' + eid);
    ok(one.status === 200 && one.json.detail.length === 4 && one.json.score === 50, '可查看考试记录详情');
    const otherGet = await tb.req('GET', '/api/exams/' + eid);
    ok(otherGet.status === 404, '别人看不到我的考试记录');
    const badExam = await sa.req('POST', '/api/exams', { title: 'x', items: [{ qid: q1.id, chosen: q1.answer }, { qid: q1.id, chosen: q1.answer }] });
    ok(badExam.status === 400, '试卷重复题被拒绝');
    const emptyExam = await sa.req('POST', '/api/exams', { title: 'x', items: [] });
    ok(emptyExam.status === 400, '空试卷被拒绝');
    const st = (await sa.req('GET', '/api/state')).json;
    ok(st.exams.length === 1 && st.exams[0].score === 50 && !('detail' in st.exams[0]), '学习记录列表 1 条且不带明细');
  });

  await section('多账户数据隔离', async () => {
    const stB = (await tb.req('GET', '/api/state')).json;
    ok(stB.stats.answered === 0 && stB.wrongBook.length === 0 && stB.favorites.length === 0 && stB.notes.length === 0 && stB.corrections.length === 0 && stB.collections.length === 0 && stB.exams.length === 0 && Object.keys(stB.seqProgress).length === 0, 'test_b 的学习数据完全为空（看不到 test_a 的任何数据）');
    await tb.req('POST', '/api/answer', { qid: q1.id, chosen: wrongLetter(q1) });
    const stB2 = (await tb.req('GET', '/api/state')).json;
    ok(stB2.stats.answered === 1 && stB2.wrongBook.length === 1 && stB2.wrongBook[0].qid === q1.id, 'test_b 自己的作答独立记录');
    const stA = (await sa.req('GET', '/api/state')).json;
    ok(stA.stats.answered === 4 && stA.wrongBook.length === 4 && stA.wrongBook.length !== stB2.wrongBook.length, 'test_a 的数据不受 test_b 影响（未答考题也计错入错题集）');
  });

  await section('管理员权限（账号管理只看人、不碰学习数据）', async () => {
    const aUsers = await sa.req('GET', '/api/admin/users');
    ok(aUsers.status === 403, '普通用户访问账号管理 403');
    const aInv = await sa.req('GET', '/api/admin/invite');
    ok(aInv.status === 403, '普通用户看不到邀请码');

    const superC = makeClient(); const adminC = makeClient();
    const su = await superC.login(superAcc.username, superAcc.password);
    ok(su.role === 'super_admin' && su.isSuper === true && su.isAdmin === true, '超级管理员可登录');
    const ad = await adminC.login(adminAcc.username, adminAcc.password);
    ok(ad.role === 'admin' && ad.isAdmin === true && ad.isSuper === false, '管理员可登录');

    const list1 = await superC.req('GET', '/api/admin/users');
    ok(list1.status === 200 && list1.json.users.length === 43, '超管看到 43 个用户（41 原账号 + 2 测试）');
    const keys = Object.keys(list1.json.users[0]).sort().join(',');
    ok(keys === 'createdAt,id,nickname,role,title,username', '账号列表只含管理字段，不含任何学习数据');
    ok(!JSON.stringify(list1.json).includes('先看题干关键词'), '管理员列表里搜不到用户备注内容');
    const roles = list1.json.users.reduce((acc, u) => { acc[u.role] = (acc[u.role] || 0) + 1; return acc; }, {});
    ok(roles.super_admin === 1 && roles.admin === 3 && roles.user === 39, '角色数量正确（1 / 3 / 39）');
    const list2 = await adminC.req('GET', '/api/admin/users');
    ok(list2.status === 200 && list2.json.users.length === 43, '管理员也能查看账号列表');
    const invAd = await adminC.req('GET', '/api/admin/invite');
    ok(invAd.status === 200 && invAd.json.invite === invite, '管理员可查看邀请码');

    const superId = list1.json.users.find((u) => u.role === 'super_admin').id;
    const adminId2 = list1.json.users.find((u) => u.role === 'admin' && u.id !== ad.id).id;
    const adminSelfId = ad.id;

    const adResetSuper = await adminC.req('POST', `/api/admin/users/${superId}/reset-password`, { password: 'hacked123' });
    ok(adResetSuper.status === 403, '管理员不能重置超管密码');
    const adResetAdmin = await adminC.req('POST', `/api/admin/users/${adminId2}/reset-password`, { password: 'hacked123' });
    ok(adResetAdmin.status === 403, '管理员不能重置其他管理员密码');
    const adResetSelf = await adminC.req('POST', `/api/admin/users/${adminSelfId}/reset-password`, { password: 'hacked123' });
    ok(adResetSelf.status === 400, '管理员不能在这里重置自己的密码');
    const suResetSelf = await superC.req('POST', `/api/admin/users/${superId}/reset-password`, { password: 'hacked123' });
    ok(suResetSelf.status === 400, '超管不能在这里重置自己的密码（应走修改密码）');
    const suResetSuper = await superC.req('POST', `/api/admin/users/${superId}/reset-password`, { password: 'hacked123' });
    ok(suResetSuper.status === 400, '超管密码不能被重置');

    // 管理员重置普通用户 test_a 的密码
    const shortPw = await adminC.req('POST', `/api/admin/users/${testAId}/reset-password`, { password: '123' });
    ok(shortPw.status === 400, '重置的新密码太短被拒绝');
    const adResetUser = await adminC.req('POST', `/api/admin/users/${testAId}/reset-password`, { password: 'newpass123' });
    ok(adResetUser.status === 200, '管理员可重置普通用户密码');
    const oldSession = await sa.req('GET', '/api/state');
    ok(oldSession.status === 401, '重置后该用户旧登录全部失效');
    const oldPw = await makeClient().req('POST', '/api/auth/login', { username: 'test_a', password: 'testpass123' });
    ok(oldPw.status === 401, '旧密码不能再登录');
    await sa.login('test_a', 'newpass123');
    ok(true, '被重置用户用新密码登录成功');

    // 调整角色（仅超管）
    const adRole = await adminC.req('POST', `/api/admin/users/${testBId}/role`, { role: 'admin' });
    ok(adRole.status === 403, '管理员不能调整角色');
    const suRoleSuper = await superC.req('POST', `/api/admin/users/${superId}/role`, { role: 'user' });
    ok(suRoleSuper.status === 400, '不能修改超管角色');
    const suRoleBad = await superC.req('POST', `/api/admin/users/${testBId}/role`, { role: 'owner' });
    ok(suRoleBad.status === 400, '非法角色被拒绝');
    const suRole = await superC.req('POST', `/api/admin/users/${testBId}/role`, { role: 'admin' });
    ok(suRole.status === 200, '超管可把普通用户设为管理员');
    await tb.login('test_b', 'testpass123');
    const tbAdmin = await tb.req('GET', '/api/admin/users');
    ok(tbAdmin.status === 200, '新管理员立即拥有账号管理权限');
    const tbBack = await superC.req('POST', `/api/admin/users/${testBId}/role`, { role: 'user' });
    ok(tbBack.status === 200, '超管可把管理员改回普通用户');
    const tbNoAdmin = await tb.req('GET', '/api/admin/users');
    ok(tbNoAdmin.status === 403, '改回普通用户后立即失去权限');
    // 管理员可重置普通用户 test_b
    const adResetB = await adminC.req('POST', `/api/admin/users/${testBId}/reset-password`, { password: 'tbnewpass1' });
    ok(adResetB.status === 200, '管理员可重置 test_b 密码');
    await tb.login('test_b', 'tbnewpass1');

    // 超管可重置管理员密码（另一个管理员，不动当前 adminAcc）
    const suResetAdmin = await superC.req('POST', `/api/admin/users/${adminId2}/reset-password`, { password: 'adminnew123' });
    ok(suResetAdmin.status === 200, '超管可重置管理员密码');

    // 邀请码管理
    const invPut = await superC.req('PUT', '/api/admin/invite', { code: 'test88' });
    ok(invPut.status === 200 && invPut.json.invite === 'TEST88', '更换邀请码（自动转大写）');
    const oldInvReg = await makeClient().req('POST', '/api/auth/register', { invite, username: 'test_c', nickname: '测试丙', password: 'testpass123' });
    ok(oldInvReg.status === 400, '旧邀请码立即失效');
    const newInvReg = await makeClient().req('POST', '/api/auth/register', { invite: 'test88', username: 'test_c', nickname: '测试丙', password: 'testpass123' });
    ok(newInvReg.status === 200 && newInvReg.json.user.role === 'user', '新邀请码（小写输入）可注册');
    const invBad = await superC.req('PUT', '/api/admin/invite', { code: 'ab' });
    ok(invBad.status === 400, '邀请码格式校验');
    const adminInvPut = await adminC.req('PUT', '/api/admin/invite', { code: invite });
    ok(adminInvPut.status === 200 && adminInvPut.json.invite === invite, '管理员也可改回邀请码');
  });

  await section('修改密码（其它设备下线）', async () => {
    const other = makeClient();
    await other.login('test_a', 'newpass123');
    const meOther = await other.req('GET', '/api/me');
    ok(meOther.status === 200, '同一账号第二台设备在线');
    const wrongOld = await sa.req('POST', '/api/me/password', { oldPassword: 'wrong-old', newPassword: 'newpass456' });
    ok(wrongOld.status === 400, '原密码不对不能改');
    const shortNew = await sa.req('POST', '/api/me/password', { oldPassword: 'newpass123', newPassword: '123' });
    ok(shortNew.status === 400, '新密码太短被拒绝');
    const chg = await sa.req('POST', '/api/me/password', { oldPassword: 'newpass123', newPassword: 'newpass456' });
    ok(chg.status === 200, '修改密码成功');
    const otherAfter = await other.req('GET', '/api/me');
    ok(otherAfter.status === 401, '其它设备被强制下线');
    const selfAfter = await sa.req('GET', '/api/me');
    ok(selfAfter.status === 200, '当前设备保持登录');
    const oldLogin = await makeClient().req('POST', '/api/auth/login', { username: 'test_a', password: 'newpass123' });
    ok(oldLogin.status === 401, '旧密码失效');
    await sa.login('test_a', 'newpass456');
    ok(true, '新密码可登录');
  });

  await section('备份导出 / 清空 / 导入还原', async () => {
    const before = (await sa.req('GET', '/api/state')).json;
    const summaryBefore = summarize(before);
    ok(before.stats.answered > 0 && before.wrongBook.length === 4 && before.notes.length === 1 && before.corrections.length === 1 && before.collections.length === 1 && before.exams.length === 1 && before.seqProgress.all === 12, '备份前数据齐全');
    ok(before.settings.autoNext === false && before.settings.staySeconds === 2, '备份前设置：关闭自动跳题、停留 2 秒');
    const bk = await sa.req('GET', '/api/backup');
    ok(bk.status === 200 && bk.json.meta.username === 'test_a' && bk.json.meta.app === '学习题库', '导出备份带账户信息');
    const d = bk.json.data;
    ok(d.questionState.length === before.stats.answered && d.wrongBook.length === 4 && d.favorites.length === 1 && d.notes.length === 1 && d.corrections.length === 1 && d.collections.length === 1 && d.exams.length === 1 && Object.keys(d.seqProgress).length === 2, '备份内容数量正确');
    ok(Array.isArray(d.exams[0].detail) && d.exams[0].detail.length === 4, '备份包含考试逐题明细');

    const resetBad = await sa.req('POST', '/api/reset', { confirm: 'yes' });
    ok(resetBad.status === 400, '清空需要二次确认口令');
    const resetOk = await sa.req('POST', '/api/reset', { confirm: 'CLEAR' });
    ok(resetOk.status === 200, '清空学习数据成功');
    const cleared = (await sa.req('GET', '/api/state')).json;
    ok(cleared.stats.answered === 0 && cleared.wrongBook.length === 0 && cleared.collections.length === 0 && cleared.exams.length === 0 && Object.keys(cleared.seqProgress).length === 0, '清空后学习数据为空');
    ok(cleared.settings.autoNext === false && cleared.settings.staySeconds === 2, '清空学习数据保留做题设置（账号仍保留）');
    const stillLogin = await makeClient().req('POST', '/api/auth/login', { username: 'test_a', password: 'newpass456' });
    ok(stillLogin.status === 200, '清空不影响账号密码');

    const impBad = await sa.req('POST', '/api/backup/import', { data: 'nope' });
    ok(impBad.status === 400, '格式不对的备份被拒绝');
    const imp = await sa.req('POST', '/api/backup/import', { data: d });
    ok(imp.status === 200 && imp.json.counts.wrongBook === 4 && imp.json.counts.exams === 1, '导入备份成功并返回条数');
    const after = (await sa.req('GET', '/api/state')).json;
    ok(summarize(after) === summaryBefore, '导入后数据与备份前完全一致（进度/错题/收藏/备注/纠错/题集/进度/考试/设置）');
    const examList = after.exams;
    const rec = await sa.req('GET', '/api/exams/' + examList[0].id);
    ok(rec.status === 200 && rec.json.detail.length === 4 && rec.json.score === 50, '导入后的考试记录可查看逐题明细');
  });

  await section('退出登录与来源校验', async () => {
    const evil = await sa.req('POST', '/api/answer', { qid: q1.id, chosen: q1.answer }, { origin: 'http://evil.example' });
    ok(evil.status === 403, '跨站 Origin 的写请求被拒绝');
    const out = await sa.req('POST', '/api/auth/logout');
    ok(out.status === 200 && out.json.ok === true, '退出登录');
    const meAfter = await sa.req('GET', '/api/me');
    ok(meAfter.status === 401, '退出后需要重新登录');
    const badJson = await anon.req('POST', '/api/auth/login', undefined, { headers: { 'Content-Type': 'application/json' } });
    ok(badJson.status === 400, '空登录请求被拒绝');
  });

  console.log(`\n全部通过：${passed} 项检查`);
}

function chsFirst(bank) {
  for (const s of bank.meta.subjects) for (const c of s.chapters) if (c.usable > 0) return s.name + ':' + c.name;
  return '';
}

main().catch((err) => {
  console.error('\n测试失败：' + (err && err.stack || err));
  if (srvOut) console.error('--- 服务输出 ---\n' + srvOut.slice(-2000));
  process.exitCode = 1;
}).finally(async () => {
  try { if (db) db.close(); } catch (_) { /* ignore */ }
  if (child) { try { child.kill(); } catch (_) { /* ignore */ } }
  await new Promise((r) => setTimeout(r, 300));
  for (const suffix of ['', '-wal', '-shm']) { try { fs.rmSync(TMP_DB + suffix, { force: true }); } catch (_) { /* ignore */ } }
});
