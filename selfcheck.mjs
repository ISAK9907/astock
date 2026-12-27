// 六块体检：看板 / 速查卡 / 事件触发 / 板块强度 / 盘感 / 温度（本地文件 + 线上副本）
// 用法: node selfcheck.mjs [--json] [--no-online]
import { readFileSync, writeFileSync, existsSync, statSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expectedCloseDate } from './holidays.mjs';

const BASE = 'https://ISAK9907.github.io/astock/';
const now = new Date();
const expected = expectedCloseDate(now);
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const ageH = (iso) => iso ? (now - new Date(iso)) / 3600e3 : 999;
// 新鲜度：26h 内；或生成日期已覆盖到「应有交易日」（周一早上/节假日回来时上一交易日深夜重出的也算新）
const bjDate = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const freshSinceExpected = (iso) => !!iso && (ageH(iso) < 26 || bjDate(iso) >= expected);
const checks = [];
function add(group, name, ok, detail) { checks.push({ group, name, ok: !!ok, detail: String(detail ?? '') }); }

async function online(path) {
  let last = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + path + '?cb=' + Date.now(), { headers: { 'User-Agent': 'dsh-selfcheck' } });
      if (r.ok) return { ok: true, text: await r.text() };
      last = { ok: false, status: r.status };
    } catch (e) { last = { ok: false, err: String(e.message || e) }; }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}

// ---------- 1. 看板 ----------
let v = null;
try { v = JSON.parse(readFileSync('version.json', 'utf8')); } catch {}
add('看板', 'version.json 可读', !!v, v ? `date=${v.date} kind=${v.kind}` : '缺失');
if (v) {
  add('看板', '数据日期=应有交易日', v.date >= expected, `date=${v.date} 期望≥${expected}`);
  add('看板', '24h 内生成', freshSinceExpected(v.generatedAt), `生成于 ${v.generatedAt}（${ageH(v.generatedAt).toFixed(1)}h 前）`);
}
try {
  // automation.json 是流水线里写的（那时本次记录还没落盘），所以以 runs.jsonl 里最新一条 daily 记录为准
  const recs = readFileSync('runs.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.kind === 'daily');
  const last = recs[recs.length - 1];
  const okDate = last && last.at.slice(0, 10) === expected && last.ok === true;
  add('看板', '日更任务已跑且成功', okDate, last ? `at=${last.at} rc=${last.rc} source=${last.source}` : '无 daily 记录');
  const a = JSON.parse(readFileSync('automation.json', 'utf8'));
  add('看板', 'automation.json 可读', !!a.daily, `lastOk=${a.daily?.lastOk}`);
} catch (e) { add('看板', '日更记录可读', false, e.message); }

// ---------- 2. 速查卡 ----------
let card = null;
try { card = readFileSync('shock-card.html', 'utf8'); } catch {}
const dmax = (arr) => [...new Set(arr)].sort().pop() || '（无）';
const cardMax = card ? dmax([...card.matchAll(/"date":"(20\d\d-\d\d-\d\d)"/g)].map((m) => m[1])) : '';
const cardLast = card ? dmax([...card.matchAll(/\["(20\d\d-\d\d-\d\d)",\d/g)].map((m) => m[1])) : '';
const cardN = card ? (card.match(/"side":"(?:risk|counter|hedge|ease)"/g) || []).length : 0;
if (!card) {
  add('速查卡', 'shock-card.html 存在', false, '缺失，先跑 node refresh-card.mjs');
} else {
  add('速查卡', '事件数', cardN >= 30 && /A股事件速查卡/.test(card), `${cardN} 起 · 最近事件 ${cardMax} · 指数末日 ${cardLast}`);
  add('速查卡', '指数序列=应有交易日', cardLast >= expected, `末日 ${cardLast} 期望≥${expected}`);
  add('速查卡', '今日已重出', freshSinceExpected(new Date(statSync('shock-card.html').mtime).toISOString()), `mtime ${statSync('shock-card.html').mtime.toLocaleString('zh-CN')}`);
}

// ---------- 3. 事件触发 ----------
let et = null;
try { et = JSON.parse(readFileSync('event-triggers.json', 'utf8')); } catch {}
if (et) {
  const evs = et.events || [];
  const latest = evs.reduce((m, e) => (e.date > m ? e.date : m), '');
  add('事件触发', '今日已重算', freshSinceExpected(et.generatedAt), `generatedAt=${et.generatedAt}`);
  add('事件触发', '事件与台账', evs.length >= 100 && !!latest, `${evs.length} 起 · 最新事件 ${latest}`);
} else add('事件触发', 'event-triggers.json 可读', false, '缺失');
add('事件触发', 'event-triggers.html 存在', existsSync('event-triggers.html'), existsSync('event-triggers.html') ? `${(statSync('event-triggers.html').size / 1024).toFixed(0)} KB` : '缺失');

// ---------- 3b. 板块强度 ----------
let ss = null;
try { ss = JSON.parse(readFileSync('sector-strength.json', 'utf8')); } catch {}
if (ss) {
  // 末日要看「真正算出来的天」(days 的键)，不能看 dates（那是日历，多空几天它都有）
  const dmax = Object.keys(ss.days || {}).sort().pop() || '（无）';
  const ndays = Object.keys(ss.days || {}).length;
  add('板块强度', '今日已重算', freshSinceExpected(ss.generatedAt), `generatedAt=${ss.generatedAt}`);
  add('板块强度', '板块数与日期', (ss.sectors || []).length >= 250 && ndays >= 400 && dmax >= expected, `${(ss.sectors || []).length} 个板块 · 算出 ${ndays} 天 · 末日 ${dmax} 期望≥${expected}`);
} else add('板块强度', 'sector-strength.json 可读', false, '缺失，先跑 node refresh-sectors.mjs');
add('板块强度', 'sector-strength.html 存在', existsSync('sector-strength.html'), existsSync('sector-strength.html') ? `${(statSync('sector-strength.html').size / 1024).toFixed(0)} KB` : '缺失');

// ---------- 3c. 盘感 ----------
let ins5 = null;
try { ins5 = JSON.parse(readFileSync('intuition-m5.json', 'utf8')); } catch {}
if (ins5) {
  const ds = Object.values(ins5.days || {}).map((x) => String(x.d || '')).filter(Boolean).sort();
  const lastDay = ds.length ? ds[ds.length - 1].slice(0, 4) + '-' + ds[ds.length - 1].slice(4, 6) + '-' + ds[ds.length - 1].slice(6, 8) : '（无）';
  add('盘感', '今日已重算', freshSinceExpected(ins5.generatedAt), `generatedAt=${ins5.generatedAt}`);
  add('盘感', '数据天数与末日', ds.length >= 60 && lastDay >= expected, `${ds.length} 天 · 末日 ${lastDay} 期望≥${expected}`);
} else add('盘感', 'intuition-m5.json 可读', false, '缺失，先跑 node fetch-intuition-m5.mjs');
add('盘感', 'intuition.html 存在', existsSync('intuition.html'), existsSync('intuition.html') ? `${(statSync('intuition.html').size / 1024).toFixed(0)} KB` : '缺失');

// ---------- 3d. 温度 ----------
let tjson = null;
try { tjson = JSON.parse(readFileSync('temperature.json', 'utf8')); } catch {}
if (tjson && tjson.today) {
  add('温度', '今日已重算', freshSinceExpected(tjson.generatedAt), `generatedAt=${tjson.generatedAt}`);
  add('温度', '天数与末日', (tjson.daily || []).length >= 200 && tjson.today.d === expected, `${(tjson.daily || []).length} 天 · 末日 ${tjson.today.d} 期望 ${expected}`);
} else add('温度', 'temperature.json 可读', false, '缺失，先跑 node compute-temperature.mjs');
add('温度', 'temperature.html 存在', existsSync('temperature.html'), existsSync('temperature.html') ? `${(statSync('temperature.html').size / 1024).toFixed(0)} KB` : '缺失');
add('温度', 'guess.html 存在', existsSync('guess.html'), existsSync('guess.html') ? `${(statSync('guess.html').size / 1024).toFixed(0)} KB` : '缺失');

// ---------- 4. 线上副本与本地一致（部署是否真的生效） ----------
if (!process.argv.includes('--no-online')) {
  for (const [name, local, path] of [
    ['看板', 'astock-dashboard.html', 'index.html'],
    ['速查卡', 'shock-card.html', 'shock-card.html'],
    ['事件触发', 'event-triggers.html', 'event-triggers.html'],
    ['板块强度', 'sector-strength.html', 'sector-strength.html'],
    ['盘感', 'intuition.html', 'intuition.html'],
    ['温度', 'temperature.html', 'temperature.html'],
    ['直觉训练', 'guess.html', 'guess.html'],
  ]) {
    if (!existsSync(local)) { add('线上', `${name} 已有线上副本`, false, `本地缺 ${local}`); continue; }
    const o = await online(path);
    if (!o.ok) { add('线上', `${name} 已有线上副本`, false, `HTTP ${o.status || o.err || '?'}`); continue; }
    add('线上', `${name} 线上=本地`, sha(o.text) === sha(readFileSync(local, 'utf8')), `${path} ${o.text.length} B ${sha(o.text)}`);
  }
}

const bad = checks.filter((c) => !c.ok);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ at: now.toISOString(), expected, ok: !bad.length, checks }, null, 1));
} else {
  const icon = { 看板: '🟦', 速查卡: '🟩', 事件触发: '🟨', 板块强度: '🟪', 盘感: '⬜', 温度: '🌡️', 线上: '🌐' };
  console.log(`===== astock 六块自查 ${now.toLocaleString('zh-CN')}（应有时点 ${expected}）=====`);
  for (const c of checks) console.log(`${c.ok ? '✓' : '✗'} ${icon[c.group] || '·'} ${c.group}｜${c.name}：${c.detail}`);
  console.log(bad.length ? `\n⚠️ ${bad.length} 项不通过` : '\n✅ 六块都正常（看板 / 速查卡 / 事件触发 / 板块强度 / 盘感 / 温度，本地与线上一致）');
}
try {
  appendFileSync('selfcheck.log', `${now.toISOString()} ${bad.length ? 'FAIL:' + bad.map((b) => b.group + '/' + b.name).join(';') : 'OK'}\n`);
  writeFileSync('selfcheck.json', JSON.stringify({ at: now.toISOString(), expected, ok: !bad.length, checks }, null, 1));
} catch {}
process.exit(bad.length ? 1 : 0);
