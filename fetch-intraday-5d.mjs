// 回填近 5 个交易日的 5 分钟分时（顶部五个模块的“五日分时”用）：
//   上证指数：sh000001 的 1 分钟价，按 5 分钟档抽样
//   两市成交额：sh000001 累计成交额 + sz399001 累计成交额（亿元）
//   分化 D：中证2000ETF(563300) 涨幅 − 沪深300(sh000300) 涨幅（pp）的 5 分钟代理
// 温度 T / 涨停 / 跌停 没有历史盘中宽度数据，从明早起由 collect-intraday.mjs 记录
// 输出 intraday-5d.json：{ generatedAt, source, note, slots[50], days{YYYY-MM-DD:{sh[50],amtYi[50],D[50]}} }
// 五个时间档：09:30..11:30（25 档）+ 13:00..15:00（25 档），每 5 分钟一档
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
const HERE = dirname(fileURLToPath(import.meta.url));
process.chdir(HERE);

const OUT = 'intraday-5d.json';
const SLOTS = [];
const p2 = (n) => String(n).padStart(2, '0');
for (let m = 9 * 60 + 30; m <= 11 * 60 + 30; m += 5) SLOTS.push(p2(Math.floor(m / 60)) + ':' + p2(m % 60));
for (let m = 13 * 60; m <= 15 * 60; m += 5) SLOTS.push(p2(Math.floor(m / 60)) + ':' + p2(m % 60));

const CODES = { sh: 'sh000001', sz: 'sz399001', hs: 'sh000300', csi: 'sh563300' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchTx(code) {
  let err = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url = 'https://web.ifzq.gtimg.cn/appstock/app/day/query?code=' + encodeURIComponent(code);
      const r = await fetch(url, { headers: { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const node = j && j.data && j.data[code];
      if (!node || !Array.isArray(node.data) || !node.data.length) throw new Error('empty node');
      return node;
    } catch (e) {
      err = e;
      if (attempt < 2) await sleep(1200);
    }
  }
  throw err || new Error('fetch failed');
}

// 取某天节点：map HHMM -> { px, amt }，prec=前收盘
function dayOf(node, date) {
  const ds = date.replace(/-/g, '');
  const day = (node.data || []).find((d) => d && d.date === ds);
  if (!day) return null;
  const m = new Map();
  (day.data || []).forEach((row) => {
    const p = String(row).split(/\s+/);
    let t = p[0], px = +p[1], amt = +p[3];
    if (/^\d{4}$/.test(t)) t = t.slice(0, 2) + ':' + t.slice(2);
    if (t && isFinite(px)) m.set(t, { px, amt: isFinite(amt) ? amt : 0 });
  });
  return { prec: +day.prec || 0, map: m };
}

// 取某档（精确）或该档之前最近的一分钟
function at(day, slot) {
  if (!day || !day.map) return null;
  if (day.map.has(slot)) return day.map.get(slot);
  let best = null, bestT = '';
  day.map.forEach((v, t) => { if (t <= slot && t > bestT) { bestT = t; best = v; } });
  return best;
}

const rnd = (v, n = 3) => Math.round(v * Math.pow(10, n)) / Math.pow(10, n);

async function main() {
  const dl = JSON.parse(readFileSync('daily-long.json', 'utf8'));
  const bars = (dl.series && dl.series.sh && dl.series.sh.bars) || [];
  const nodes = {};
  for (const [k, code] of Object.entries(CODES)) {
    nodes[k] = await fetchTx(code);
    await sleep(250);
  }
  // 交易日窗以腾讯实际返回的 5 个交易日为准（盘后还没跑 daily-long 时也能含今天）
  const dates = ((nodes.sh && nodes.sh.data) || []).map((d) => d && d.date).filter(Boolean)
    .map((s) => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6)).sort().slice(-5);
  if (dates.length < 5) throw new Error('腾讯节点不足 5 个交易日');
  const out = {
    generatedAt: new Date().toISOString(),
    source: '腾讯 day/query 5日1分钟分时（抽样5分钟档）',
    note: 'D 为中证2000ETF(563300)相对沪深300指数涨跌幅差(pp)的5分钟代理；成交额=沪深两市累计成交额(亿元)',
    slots: SLOTS,
    days: {},
  };
  for (const date of dates) {
    const dayMap = {};
    for (const k of Object.keys(CODES)) {
      const dd = dayOf(nodes[k], date);
      if (!dd || !dd.prec) throw new Error(k + ' 缺少 ' + date + ' 或前收盘');
      dayMap[k] = dd;
    }
    const sh = [], amtYi = [], D = [];
    for (const slot of SLOTS) {
      const s = at(dayMap.sh, slot), z = at(dayMap.sz, slot), h = at(dayMap.hs, slot), c = at(dayMap.csi, slot);
      if (!s || !z || !h || !c) { sh.push(null); amtYi.push(null); D.push(null); continue; }
      sh.push(rnd(s.px, 2));
      amtYi.push(rnd((s.amt + z.amt) / 1e8, 2));
      const hp = (h.px / dayMap.hs.prec - 1) * 100;
      const cp = (c.px / dayMap.csi.prec - 1) * 100;
      D.push(rnd(cp - hp, 2));
    }
    out.days[date] = { sh, amtYi, D };
  }
  // 与收盘口径核对（只打印，不阻止写入）
  const last = dates[dates.length - 1];
  const lf = out.days[last];
  const lb = bars.find((b) => b.d === last) || bars[bars.length - 1];
  console.log('回填 ' + dates[0] + ' ~ ' + last + '，每日 ' + SLOTS.length + ' 档');
  const szb = (dl.series.szcz?.bars || []).find((b) => b.d === last) || (dl.series.szcz?.bars || []).at(-1) || {};
  console.log('  ' + last + ' 15:00 上证 ' + lf.sh[SLOTS.length - 1] + ' / 日线收盘 ' + lb.c + '；成交额 ' + lf.amtYi[SLOTS.length - 1] + ' 亿 / 日线合计 ' + rnd(((lb.amt || 0) + (szb.amt || 0)) / 1e8, 2) + ' 亿');
  try {
    const t = JSON.parse(readFileSync('temperature.json', 'utf8'));
    const row = (t.daily || []).find((r) => r.d === last);
    if (row) console.log('  ' + last + ' 收盘 D(ETF代理) ' + lf.D[SLOTS.length - 1] + ' / temperature.json D(官方指数) ' + row.D);
  } catch (e) {}
  writeFileSync(OUT + '.tmp', JSON.stringify(out), 'utf8');
  renameSync(OUT + '.tmp', OUT);
  console.log('wrote ' + OUT + ' (' + (existsSync(OUT) ? 'ok' : 'missing') + ')');
}
try {
  await main();
} catch (e) {
  console.error('✗ fetch-intraday-5d: ' + (e && e.message ? e.message : e) + '（保留旧 ' + OUT + '）');
  process.exit(1);
}
