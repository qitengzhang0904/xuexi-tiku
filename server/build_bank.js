'use strict';
// 从 01_题库成品\清洗后题库_结构化.json 只读派生 data\bank.json（不改原题、不改主库）
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, '..', '01_题库成品', '清洗后题库_结构化.json');
const OUT = path.join(ROOT, 'data', 'bank.json');

const OPT_MARK = /(?<![A-Za-z0-9])([A-H])\s*(?:[\.．、\)）]|(?=[\u4e00-\u9fff]))\s*/g;
const LINE_MARK = /^\s*([A-H])\s*(?:[\.．、\)）]|[^\sA-Za-z0-9])?\s*(.*)$/;

function letters(s) {
  return Array.from(new Set(String(s || '').match(/[A-H]/g) || [])).sort();
}

function parseOptions(lines, answer) {
  const text = (lines || []).map((x) => String(x).trim()).filter(Boolean).join('\n');
  if (!text) return { opts: [], ok: false };
  const ans = letters(answer);
  const picked = Array.from(text.matchAll(OPT_MARK));
  if (picked.length >= 2) {
    const opts = [];
    for (let i = 0; i < picked.length; i++) {
      const m = picked[i];
      const stop = i + 1 < picked.length ? picked[i + 1].index : text.length;
      const val = text.slice(m.index + m[0].length, stop).replace(/\s*\n\s*/g, ' ').trim();
      if (val) opts.push({ k: m[1], v: val });
    }
    const keys = new Set(opts.map((o) => o.k));
    if (opts.length >= 2 && (ans.length === 0 || ans.every((a) => keys.has(a)))) return { opts, ok: true };
  }
  const opts = [];
  let auto = 0;
  for (const raw of lines || []) {
    const s = String(raw).trim();
    if (!s) continue;
    const m = LINE_MARK.exec(s);
    if (m && m[2].trim()) {
      opts.push({ k: m[1], v: m[2].trim() });
    } else {
      const keys = new Set(opts.map((o) => o.k));
      while (keys.has(String.fromCharCode(65 + auto))) auto++;
      if (auto < 8) {
        opts.push({ k: String.fromCharCode(65 + auto), v: s });
        auto++;
      } else {
        opts.push({ k: '', v: s });
      }
    }
  }
  const keys = new Set(opts.map((o) => o.k));
  if (opts.length >= 2 && (ans.length === 0 || ans.every((a) => keys.has(a)))) return { opts, ok: true };
  return { opts, ok: false };
}

// 2026 年第四季度考核范围（与 05_脚本\_make_q4_exam.py 的 PLAN 一致）
const Q4_PED_CHAPTERS = new Set([
  '第一章 绪论', '第二章 儿童生长发育', '第三章 儿童保健', '第五章 儿童营养',
  '第六章 患病儿童护理及家庭支持', '第七章 儿科常用护理技术', '第八章 新生儿及新生儿疾病患儿的护理',
]);
const Q4_BASIC_CHAPTERS = new Set([
  '第一章 绪论 第二章 环境', '第三章 预防与控制医院感染', '第四章 病人入院和出院的护理',
]);
const Q4_INTERNAL_CHAPTERS = new Set(['内科护理学-第二章呼吸系统试题']);

function isQ4(q) {
  if (q.subject === '儿科护理学') return Q4_PED_CHAPTERS.has(q.chapter);
  if (q.subject === '基础护理学') return Q4_BASIC_CHAPTERS.has(q.chapter);
  if (q.subject === '内科护理学') return Q4_INTERNAL_CHAPTERS.has(q.chapter);
  if (q.subject === '外科护理学') return q.idx >= 16893 && q.idx < 17027;
  if (q.subject === '急危重症护理学') return q.idx >= 16893 && q.idx < 17027;
  return false;
}

function main() {
  const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const rawQs = src.questions || [];
  const cases = new Map((src.cases || []).map((c) => [String(c.case_id), c.case_text || '']));

  const questions = [];
  let unusable = 0;
  let q4Count = 0;
  for (let pos = 0; pos < rawQs.length; pos++) {
    const q = rawQs[pos];
    const { opts, ok } = parseOptions(q.options, q.answer);
    const cid = String(q.case_id || '');
    const caseText = String(q.case_text || cases.get(cid) || '').trim();
    const ans = letters(q.answer).join('');
    const keys = new Set(opts.map((o) => o.k).filter(Boolean));
    const usable = !!ans && opts.length >= 2 && ans.split('').every((a) => keys.has(a));
    if (!usable) unusable++;
    const q4 = isQ4(q);
    if (q4) q4Count++;
    questions.push({
      id: q.full_hash,
      idx: q.idx,
      order: pos,
      type: q.type,
      subtype: q.subtype || '',
      subject: q.subject,
      chapter: q.chapter || '未分章',
      stem: q.stem,
      case_text: caseText,
      case_id: cid,
      options: opts,
      answer: ans,
      usable,
      q4,
    });
  }

  const usableQs = questions.filter((q) => q.usable);
  const subjects = [];
  const bySubject = new Map();
  for (const q of questions) {
    if (!bySubject.has(q.subject)) {
      bySubject.set(q.subject, { name: q.subject, total: 0, usable: 0, chapters: [] });
      subjects.push(bySubject.get(q.subject));
    }
    const s = bySubject.get(q.subject);
    s.total++;
    if (q.usable) s.usable++;
    let ch = s.chapters.find((c) => c.name === q.chapter);
    if (!ch) {
      ch = { name: q.chapter, total: 0, usable: 0 };
      s.chapters.push(ch);
    }
    ch.total++;
    if (q.usable) ch.usable++;
  }

  // 第四季度章节明细（按考核计划顺序）
  const q4Chapters = [];
  const addQ4Ch = (subject, chapter, filter) => {
    const qs = questions.filter((q) => q.q4 && filter(q));
    if (qs.length === 0) return;
    q4Chapters.push({ subject, chapter, total: qs.length, usable: qs.filter((q) => q.usable).length });
  };
  addQ4Ch('儿科护理学', '第一章 绪论', (q) => q.subject === '儿科护理学' && q.chapter === '第一章 绪论');
  addQ4Ch('儿科护理学', '第二章 儿童生长发育', (q) => q.subject === '儿科护理学' && q.chapter === '第二章 儿童生长发育');
  addQ4Ch('儿科护理学', '第三章 儿童保健', (q) => q.subject === '儿科护理学' && q.chapter === '第三章 儿童保健');
  addQ4Ch('儿科护理学', '第五章 儿童营养', (q) => q.subject === '儿科护理学' && q.chapter === '第五章 儿童营养');
  addQ4Ch('儿科护理学', '第六章 患病儿童护理及家庭支持', (q) => q.subject === '儿科护理学' && q.chapter === '第六章 患病儿童护理及家庭支持');
  addQ4Ch('儿科护理学', '第七章 儿科常用护理技术', (q) => q.subject === '儿科护理学' && q.chapter === '第七章 儿科常用护理技术');
  addQ4Ch('儿科护理学', '第八章 新生儿及新生儿疾病患儿的护理', (q) => q.subject === '儿科护理学' && q.chapter === '第八章 新生儿及新生儿疾病患儿的护理');
  addQ4Ch('基础护理学', '第一章 绪论 第二章 环境', (q) => q.subject === '基础护理学' && q.chapter === '第一章 绪论 第二章 环境');
  addQ4Ch('基础护理学', '第三章 预防与控制医院感染', (q) => q.subject === '基础护理学' && q.chapter === '第三章 预防与控制医院感染');
  addQ4Ch('基础护理学', '第四章 病人入院和出院的护理', (q) => q.subject === '基础护理学' && q.chapter === '第四章 病人入院和出院的护理');
  addQ4Ch('内科护理学', '内科护理学-第二章呼吸系统试题', (q) => q.subject === '内科护理学' && q.chapter === '内科护理学-第二章呼吸系统试题');
  addQ4Ch('急危重症护理学', '第五章 急诊分诊（外科休克 32 题按原卷归位）', (q) => q.subject === '急危重症护理学' && q.idx >= 16893 && q.idx < 17027);

  const payload = {
    meta: {
      source: '01_题库成品/清洗后题库_结构化.json（只读派生，原题内容未改写）',
      generated_at: new Date().toISOString(),
      total: questions.length,
      usable: usableQs.length,
      unusable,
      q4Count,
      q4Chapters,
      types: ['单选题', '多选题', '判断题'],
      subjects,
    },
    questions,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload), 'utf8');

  const stat = fs.statSync(OUT);
  console.log('题库派生完成：');
  console.log('  总题数 ' + questions.length + '，可作答 ' + usableQs.length + '，选项残缺不可用 ' + unusable);
  console.log('  第四季度范围(含不可用) ' + q4Count + '，可用 ' + questions.filter((q) => q.q4 && q.usable).length);
  console.log('  科目 ' + subjects.map((s) => s.name + '(' + s.usable + '/' + s.total + ')').join('、'));
  console.log('  输出 ' + OUT + '（' + (stat.size / 1024 / 1024).toFixed(2) + ' MB）');
  if (questions.length !== rawQs.length) throw new Error('题目数量不一致');
  if (usableQs.length < 5000) throw new Error('可作答题数异常：' + usableQs.length);
  if (q4Count !== 1001) throw new Error('第四季度范围题数应为 1001，实际 ' + q4Count);
}

main();
