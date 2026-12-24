'use strict';
// 从账号信息表.xlsx 导入账号到数据库（只读表格；密码只写加盐哈希，不打印、不落日志）
// 用法：node seed_accounts.js "账号信息表.xlsx的路径" [--reset-passwords]
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dbm = require('./db');
const auth = require('./auth');

function readXlsxRows(xlsxPath) {
  const ps1 = path.join(__dirname, 'read_xlsx.ps1');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Path', xlsxPath], {
    encoding: 'buffer',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (r.status !== 0) {
    const msg = (r.stderr || r.stdout || Buffer.from('')).toString('utf8').slice(0, 800);
    throw new Error('读取表格失败：' + msg);
  }
  const text = r.stdout.toString('utf8').replace(/^\uFEFF/, '').trim();
  const rows = JSON.parse(text);
  return Array.isArray(rows) ? rows : [rows];
}

function main() {
  const args = process.argv.slice(2);
  const resetPasswords = args.includes('--reset-passwords');
  const xlsxPath = args.find((a) => !a.startsWith('--'));
  if (!xlsxPath) {
    console.error('用法：node seed_accounts.js "账号信息表.xlsx的完整路径" [--reset-passwords]');
    process.exit(1);
  }
  const rows = readXlsxRows(xlsxPath);
  const header = (rows[0] || []).map((x) => String(x).trim());
  const col = (name) => header.indexOf(name);
  const iName = col('姓名'), iUser = col('账号'), iPass = col('密码'), iTitle = col('身份');
  if (iName < 0 || iUser < 0 || iPass < 0) throw new Error('表头不符合预期（需要：姓名、账号、密码、身份）：' + header.join('/'));

  const d = dbm.open();
  const now = new Date().toISOString();
  let created = 0, updated = 0, skipped = 0;
  const counts = { super_admin: 0, admin: 0, user: 0 };
  const titles = {};
  const existsStmt = d.prepare('SELECT id FROM users WHERE username=?');
  const insertStmt = d.prepare('INSERT INTO users (username, nickname, password_hash, role, title, created_at) VALUES (?,?,?,?,?,?)');
  const updateStmt = d.prepare('UPDATE users SET nickname=?, role=?, title=? WHERE id=?');
  const resetStmt = d.prepare('UPDATE users SET password_hash=? WHERE id=?');
  const setStmt = d.prepare('INSERT OR IGNORE INTO user_settings (user_id, auto_next, stay_seconds, updated_at) VALUES (?,1,1,?)');

  dbm.tx(() => {
    for (const r of rows.slice(1)) {
      const name = String(r[iName] || '').trim();
      const username = String(r[iUser] || '').trim();
      const password = String(r[iPass] || '').trim();
      const title = iTitle >= 0 ? String(r[iTitle] || '').trim() : '';
      if (!username) { skipped++; continue; }
      if (!password && !existsStmt.get(username)) { skipped++; continue; }
      const role = title === '超级管理员' ? 'super_admin' : (title === '管理员' ? 'admin' : 'user');
      if (title) titles[title] = (titles[title] || 0) + 1;
      counts[role]++;
      const ex = existsStmt.get(username);
      if (ex) {
        updateStmt.run(name || username, role, title, ex.id);
        if (resetPasswords && password) resetStmt.run(auth.hashPassword(password), ex.id);
        updated++;
      } else {
        const info = insertStmt.run(username, name || username, auth.hashPassword(password), role, title, now);
        setStmt.run(Number(info.lastInsertRowid), now);
        created++;
      }
    }
    d.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('invite_code', ?)").run(auth.randomInviteCode());
  });

  const invite = d.prepare("SELECT value FROM app_settings WHERE key='invite_code'").get().value;
  console.log('账号导入完成（来源：' + xlsxPath + '）');
  console.log('  新增 ' + created + '，更新 ' + updated + '，跳过 ' + skipped + '；共 ' + (created + updated) + ' 个账号');
  console.log('  角色：超级管理员 ' + counts.super_admin + '、管理员 ' + counts.admin + '、普通用户 ' + counts.user + '（其中护士长 ' + (titles['护士长'] || 0) + ' 人，仅作头衔展示）');
  console.log('  手机号未导入、密码只存加盐哈希；重复运行不会覆盖已修改过的密码' + (resetPasswords ? '（本次加了 --reset-passwords，已重置为表中密码）' : ''));
  console.log('  注册邀请码：' + invite);
}

try { main(); } catch (e) { console.error('导入失败：' + e.message); process.exit(1); } finally { dbm.close(); }
