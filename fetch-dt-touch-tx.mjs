/**
 * 补「盘中曾触及跌停」的家数 —— 用腾讯日线逐只扫（baostock 那条路 2026-12-14 起网络超时，抓不到）
 *
 * 判定：当日最低价 <= 跌停价 + 0.0049（跌停价 = 前一日收盘 ×(1-限幅)）
 *   限幅：创业板/科创板 20%，北交所 30%，ST 5%，其余 10%
 * 价格用**前复权**（qfq）：除权日不复权会出现假跌停，复权口径下日收益连续。
 *
 * 用法：
 *   node fetch-dt-touch-tx.mjs --days 40              # 补最近 40 天（默认）
 *   node fetch-dt-touch-tx.mjs --from 2026-10-24 --to 2026-12-14
 *   node fetch-dt-touch-tx.mjs --days 40 --dry        # 只打印，不写文件
 *
 * 写盘策略：**只并入、不清空**（读已有 dt-touch.json → 覆盖重扫到的日期 → 写回）。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import https from 'node:https';

const ROOT = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const OUT = ROOT + 'dt-touch.json';
const TODAY = new Date();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const DRY = args.includes('--dry');
const CONC = Number(arg('conc', 8));
const TO = arg('to', iso(TODAY));
process.on('uncaughtException', (e) => { console.log('UNCAUGHT', e.code || e.message); });
process.on('unhandledRejection', (e) => { console.log('UNHANDLED', e && (e.code || e.message)); });
const DAYS = Number(arg('days', 40));
const FROM = arg('from', iso(addDays(new Date(TO + 'T00:00:00'), -DAYS)));
const FROMPAD = iso(addDays(new Date(FROM + 'T00:00:00'), -12)); // 多取几天，才能算出前一日收盘

function get(url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
    const req = https.get(url, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => done(resolve, b));
      res.on('error', (e) => done(reject, e));
    });
    req.setTimeout(timeout, () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => done(reject, e));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retry(fn, n = 2) {
  let err;
  for (let i = 0; i <= n; i++) {
    try { return await fn(); } catch (e) { err = e; await new Promise((r) => setTimeout(r, 300 + i * 400)); }
  }
  throw err;
}

// ---------- 1. 全市场代码表（东方财富 clist 一次拉全） ----------
async function universe() {
  // 优先读本地缓存的代码表（东财 clist 会限流，改用新浪 hs_a 分页抓一次存盘）
  const cache = ROOT + 'stock-universe.json';
  if (existsSync(cache)) {
    try {
      const j = JSON.parse(readFileSync(cache, 'utf8'));
      if (Array.isArray(j.stocks) && j.stocks.length > 1000) return j.stocks;
    } catch { /* 落到在线抓 */ }
  }
  return universeOnline();
}

async function universeOnline() {
  // 东财 clist 每页最多 100 条，必须翻页（total 约 5500）
  const mk = (pn) => 'https://push2.eastmoney.com/api/qt/clist/get?pn=' + pn + '&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3'
    + '&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f13,f14';
  const first = JSON.parse(await retry(() => get(mk(1))));
  const total = first?.data?.total || 0;
  const pages = Math.ceil(total / 100);
  const seen = new Map();
  const take = (j) => {
    for (const o of (j?.data?.diff || [])) {
      const sym = (o.f13 === 1 ? 'sh' : o.f13 === 0 ? 'sz' : 'bj') + o.f12;
      if (!seen.has(sym)) seen.set(sym, { sym, name: String(o.f14 || '') });
    }
  };
  take(first);
  const rest = [];
  for (let p = 2; p <= pages; p++) rest.push(p);
  for (const p of rest) {
    try { take(JSON.parse(await retry(() => get(mk(p)), 3))); } catch { /* 单页失败不阻塞 */ }
    await sleep(60);
  }
  return [...seen.values()];
}

const limitPct = (sym, name) => {
  const c = sym.slice(2);
  const st = /ST/i.test(name);
  if (c.startsWith('300') || c.startsWith('301') || c.startsWith('688')) return 20;
  if (c.startsWith('8') || c.startsWith('4') || c.startsWith('9')) return 30;
  return st ? 5 : 10;
};

async function oneStock(s) {
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${s.sym},day,${FROMPAD},${TO},80,qfq`;
  const txt = await retry(() => get(url));
  const j = JSON.parse(txt);
  const node = j?.data?.[s.sym] || {};
  const rows = node.qfqday || node.day || [];
  const pct = limitPct(s.sym, s.name);
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const d = rows[i][0];
    if (d < FROM || d > TO) continue;
    const close = Number(rows[i][2]), low = Number(rows[i][4]);
    const pre = Number(rows[i - 1][2]);
    if (!close || !low || !pre) continue;
    const lim = Math.round(pre * (1 - pct / 100) * 100) / 100;
    if (low > lim + 0.0049) continue;
    out.push([d, close <= lim + 0.0049 ? 1 : 0]);
  }
  return out;
}

// ---------- 2. 并发扫 ----------
const days = {};
let done = 0, failed = 0;
async function worker(queue) {
  while (queue.length) {
    const s = queue.shift();
    try {
      const hits = await oneStock(s);
      for (const [d, isClose] of hits) {
        const e = (days[d] ||= { touch: 0, close: 0 });
        e.touch += 1;
        if (isClose) e.close += 1;
      }
    } catch {
      failed++;
    }
    done++;
    if (done % 300 === 0) console.log(`  ${done} 只 · 失败 ${failed} · 已命中 ${Object.keys(days).length} 天`, flush());
    if (done % 800 === 0) {
      try { writeFileSync(OUT + '.partial.json', JSON.stringify({ at: new Date().toISOString(), from: FROM, to: TO, days })); } catch {}
    }
  }
}
const flush = () => true;

(async () => {
  console.log(`窗口 ${FROM} ~ ${TO}（补前 ${FROMPAD}）· 腾讯日线前复权`);
  let uni = await universe();
  const BJ = uni.filter((x) => x.sym.startsWith('bj')).length;
  uni = uni.filter((x) => !x.sym.startsWith('bj'));  // 腾讯日线没有 bj 前缀，跳过（北交所）
  console.log('全市场', uni.length + BJ, '只（跳过北交所', BJ, '只）');
  const queue = uni.slice();
  const t0 = Date.now();
  await Promise.all(Array.from({ length: CONC }, () => worker(queue)));
  console.log(`扫完 ${done} 只，失败 ${failed}，用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);

  const scanned = Object.keys(days).sort();
  console.log('命中天数', scanned.length);
  const top = scanned.map((d) => [d, days[d]]).sort((a, b) => (b[1].touch - b[1].close) - (a[1].touch - a[1].close)).slice(0, 12);
  console.log('盘中触及 - 收盘封死 差值最大：');
  for (const [d, v] of top) console.log(`  ${d}  盘中 ${String(v.touch).padStart(4)}  收盘 ${String(v.close).padStart(4)}  差 ${String(v.touch - v.close).padStart(4)}`);

  if (DRY) { console.log('--dry：未写文件'); return; }

  let old = null;
  if (existsSync(OUT)) {
    try { old = JSON.parse(readFileSync(OUT, 'utf8')); } catch { old = null; }
  }
  const mergedDays = { ...(old?.days || {}) };
  let added = 0;
  for (const [d, v] of Object.entries(days)) {
    if (!mergedDays[d]) added++;
    mergedDays[d] = v; // 重扫到的日子以新值为准
  }
  const win = { start: old?.window?.start || FROM, end: TO };
  const payload = {
    generatedAt: new Date().toISOString().slice(0, 19),
    source: '腾讯日线（前复权）逐只扫：touch=盘中最低价触及跌停价的家数；close=收盘封死跌停家数',
    window: win,
    stocks: uni.length,
    days: mergedDays,
  };
  writeFileSync(OUT, JSON.stringify(payload), 'utf8');
  console.log(`写入 ${OUT}：${Object.keys(mergedDays).length} 天（本次新增 ${added} 天）`);
})();
