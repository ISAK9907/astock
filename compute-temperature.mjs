// 温度 v2：广度分位。
// 数据：
//   breadth.json  —— 通达信盘后包算出来的全市场广度（250 个交易日）：
//                    rate 红盘率、zt 涨停家数、dt 跌停家数、zb 炸板家数、zbRate 炸板率、maxLb 连板高度、lb2 连板≥2
//   dt-stats.json —— sent 恐慌分位（743 天）→ T1 老温度 = 100 − sent（作对照）
//   daily-long.json —— 上证 / 中证2000 / 沪深300 / 创业板指
// 口径：
//   广度温度 T = 0.40×红盘率分位 + 0.25×涨停家数分位 + 0.15×连板高度分位 + 0.20×(100 − 炸板率分位)
//   分位 = 该指标在「之前 120 个交易日」里的百分位（0–100，越大越热；exclude today）
//   分化 D = 中证2000 涨跌% − 沪深300 涨跌%
//   背离：上证创 20 日新低但 T 没新低（底背离）/ 创新高但 T 没新高（顶背离）
import { readFileSync, writeFileSync } from 'node:fs';

const S = JSON.parse(readFileSync('dt-stats.json', 'utf8'));
const DL = JSON.parse(readFileSync('daily-long.json', 'utf8'));
const BR = JSON.parse(readFileSync('breadth.json', 'utf8'));
// 中证2000 官方日线（csindex）收盘后常滞后到晚上才更新；当天盘中/收盘先用五日分时里
// 中证2000ETF 代理的最终 D 补上（只在官方日线缺失该日时兜底，官方到位后自动覆盖）。
let I5 = {};
try { I5 = JSON.parse(readFileSync('intraday-5d.json', 'utf8')).days || {}; } catch (e) {}
const daily = S.daily;
const dates = Object.keys(daily).sort();

const barOf = (k) => { const m = new Map(); for (const b of (DL.series[k].bars || [])) m.set(b.d, b); return m; };
const SH = barOf('sh'), CSI = barOf('csi2000'), HS = barOf('hs300'), CYB = barOf('cyb');
const ret = (m, d, p) => { const a = m.get(d), b = m.get(p); if (!a || !b) return null; return (a.c / b.c - 1) * 100; };
const isoOf = (y) => y.slice(0, 4) + '-' + y.slice(4, 6) + '-' + y.slice(6);

const bkeys = Object.keys(BR).sort();
const rows = [];
for (let i = 0; i < bkeys.length; i++) {
  const d = isoOf(bkeys[i]);
  const b = BR[bkeys[i]];
  const v = daily[d] || {};
  const p = i ? isoOf(bkeys[i - 1]) : null;
  const csiChg = p ? ret(CSI, d, p) : null, hsChg = p ? ret(HS, d, p) : null;
  const shChg = p ? ret(SH, d, p) : null, cybChg = p ? ret(CYB, d, p) : null;
  let D = (csiChg != null && hsChg != null) ? Math.round((csiChg - hsChg) * 100) / 100 : null;
  if (D == null && I5[d] && Array.isArray(I5[d].D) && I5[d].D.length) {
    const dv = +I5[d].D[I5[d].D.length - 1];
    if (Number.isFinite(dv)) D = Math.round(dv * 100) / 100;
  }
  rows.push({ d, rate: b.rate, zt: b.zt, dt: b.dt, zb: b.zb, zbRate: b.zbRate, maxLb: b.maxLb, lb2: b.lb2, yizi: b.yizi || 0,
    sent: v.sent == null ? null : v.sent, T1: v.sent == null ? null : Math.round((100 - v.sent) * 10) / 10,
    D, shChg, csiChg, hsChg, cybChg, up: b.up, dn: b.dn, fl: b.fl, tot: b.tot });
}
const n = rows.length;

// 分位：之前 120 个交易日里 ≤ 今天值的占比（排除今天；至少 20 个样本）
function pctRank(key, i, win = 120) {
  const v = rows[i][key];
  if (v == null) return null;
  let c = 0, m = 0;
  for (let j = Math.max(0, i - win); j < i; j++) {
    const x = rows[j][key];
    if (x == null) continue;
    m++; if (x <= v) c++;
  }
  if (m < 20) return null;
  return Math.round(1000 * c / m) / 10;
}
for (let i = 0; i < n; i++) {
  const r = rows[i];
  r.P_rate = pctRank('rate', i);
  r.P_zt = pctRank('zt', i);
  r.P_lb = pctRank('maxLb', i);
  r.P_zb = pctRank('zbRate', i);
  r.T = (r.P_rate != null && r.P_zt != null && r.P_lb != null && r.P_zb != null)
    ? Math.round(10 * (0.40 * r.P_rate + 0.25 * r.P_zt + 0.15 * r.P_lb + 0.20 * (100 - r.P_zb))) / 10 : null;
}

const ZONES = [
  { key: '冰点', lo: 0, hi: 20 }, { key: '冷', lo: 20, hi: 40 }, { key: '常温', lo: 40, hi: 60 },
  { key: '热', lo: 60, hi: 80 }, { key: '沸点', lo: 80, hi: 100 },
];
const zoneOf = (T) => (ZONES.find((z) => T >= z.lo && T < z.hi) || ZONES[ZONES.length - 1]).key;

const withT = rows.filter((r) => r.T != null);
const idxOf = new Map(withT.map((r, i) => [r.d, i]));
const fwd = (d, nn) => {
  const i = idxOf.get(d); const j = i + nn;
  if (i == null || j >= withT.length) return null;
  const a = SH.get(d), b = SH.get(withT[j].d);
  if (!a || !b) return null;
  return (b.c / a.c - 1) * 100;
};
const csiFwd = (d, nn) => {
  const i = idxOf.get(d); const j = i + nn;
  if (i == null || j >= withT.length) return null;
  const a = CSI.get(d), b = CSI.get(withT[j].d);
  if (!a || !b) return null;
  return (b.c / a.c - 1) * 100;
};

const stats = ZONES.map((z) => {
  const arr = withT.filter((r) => r.T >= z.lo && r.T < z.hi);
  const perf = (f) => {
    const xs = arr.map((r) => f(r.d)).filter((x) => x != null);
    if (!xs.length) return null;
    const avg = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { avg: Math.round(avg * 100) / 100, win: Math.round((xs.filter((x) => x > 0).length / xs.length) * 100) };
  };
  return { key: z.key, n: arr.length, n1: perf((d) => csiFwd(d, 1)), n5: perf((d) => csiFwd(d, 5)), n20: perf((d) => csiFwd(d, 20)) };
});

// ---- 背离（基于温度 T） ----
const W = 20;
const signals = [];
for (let i = W - 1; i < withT.length; i++) {
  const win = withT.slice(i - W + 1, i + 1);
  if (!CSI.has(withT[i].d)) continue;
  const p = CSI.get(withT[i].d).c;
  const pmax = Math.max(...win.map((x) => CSI.get(x.d) ? CSI.get(x.d).c : -Infinity));
  const pmin = Math.min(...win.map((x) => CSI.get(x.d) ? CSI.get(x.d).c : Infinity));
  const tmax = Math.max(...win.map((x) => x.T));
  const tmin = Math.min(...win.map((x) => x.T));
  let type = null;
  if (p >= pmax - 1e-9 && withT[i].T < tmax - 8) type = '顶背离';
  if (p <= pmin + 1e-9 && withT[i].T > tmin + 8) type = '底背离';
  if (type) signals.push({ d: withT[i].d, type, T: withT[i].T, tmax, tmin });
}
const sigStats = (type) => {
  const arr = signals.filter((s) => s.type === type);
  const f = (nn) => {
    const xs = arr.map((s) => csiFwd(s.d, nn)).filter((x) => x != null);
    if (!xs.length) return null;
    const avg = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { avg: Math.round(avg * 100) / 100, win: Math.round((xs.filter((x) => x > 0).length / xs.length) * 100) };
  };
  return { n: arr.length, d1: f(1), d5: f(5), d20: f(20) };
};


// ---- 连续冰点（T<20 的连续天数）→ 之后表现 ----
let stk = 0;
for (const r of withT) { stk = r.T < 20 ? stk + 1 : 0; r.stk = stk; }
// 未来 nn 个交易日内，中证2000 收盘相对起点收盘的最大涨幅（%）
const maxCsiFwd = (d, nn) => {
  const i = idxOf.get(d); if (i == null) return null;
  const a = CSI.get(d); if (!a) return null;
  let best = null;
  for (let j = i + 1; j <= Math.min(i + nn, withT.length - 1); j++) {
    const b = CSI.get(withT[j].d); if (!b) continue;
    const g = (b.c / a.c - 1) * 100;
    if (best == null || g > best) best = g;
  }
  return best;
};
const grpStats = (arr) => {
  const f = (fn) => { const xs = arr.map(fn).filter((x) => x != null); if (!xs.length) return null;
    const avg = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { avg: Math.round(avg * 100) / 100, win: Math.round((xs.filter((x) => x > 0).length / xs.length) * 100), n: xs.length }; };
  const hit = (xs, th) => { const ys = xs.filter((x) => x != null); return ys.length ? Math.round(ys.filter((x) => x >= th).length / ys.length * 100) : null; };
  const mx = arr.map((r) => maxCsiFwd(r.d, 20));
  const mxv = mx.filter((x) => x != null);
  return { n: arr.length, d1: f((r) => csiFwd(r.d, 1)), d5: f((r) => csiFwd(r.d, 5)), d20: f((r) => csiFwd(r.d, 20)), c20: f((r) => csiFwd(r.d, 20)),
    mx20: mxv.length ? Math.round(mxv.reduce((a, b) => a + b, 0) / mxv.length * 100) / 100 : null,
    hit10: hit(mx, 10), hit15: hit(mx, 15), hit20: hit(mx, 20) };
};
const streakGroups = [
  ['冰点第1天', withT.filter((r) => r.stk === 1)],
  ['冰点第2天', withT.filter((r) => r.stk === 2)],
  ['冰点第3天', withT.filter((r) => r.stk === 3)],
  ['冰点第4天+', withT.filter((r) => r.stk >= 4)],
].map(([key, arr]) => ({ key, ...grpStats(arr) }));
const episodes = [];
{
  let i = 0;
  while (i < withT.length) {
    if (withT[i].T < 20) {
      let j = i; while (j + 1 < withT.length && withT[j + 1].T < 20) j++;
      if (j - i + 1 >= 2) episodes.push({ start: withT[i].d, end: withT[j].d, len: j - i + 1, after20: csiFwd(withT[j].d, 20), csi20: csiFwd(withT[j].d, 20), max20: maxCsiFwd(withT[j].d, 20) });
      i = j + 1;
    } else i++;
  }
}
const streak = { today: withT[withT.length - 1].stk, groups: streakGroups, all: grpStats(withT.filter((r) => r.stk >= 1)), episodes: episodes.slice(-30), nEp: episodes.length, pool: grpStats(withT.filter((r) => r.stk >= 2)) };

const last = withT[withT.length - 1];
const out = {
  generatedAt: new Date().toISOString(),
  v: 2,
  def: {
    T: '广度温度 = 0.40×红盘率分位 + 0.25×涨停家数分位 + 0.15×连板高度分位 + 0.20×(100−炸板率分位)；分位 = 之前 120 个交易日的百分位',
    D: '中证2000 涨跌% − 沪深300 涨跌%（百分点）；反弹/回测统计全部按中证2000',
    diverge: '中证2000 创 20 日新低但 T 没新低（底背离）/ 创 20 日新高但 T 没新高（顶背离），阈值 8 分；之后表现全部按中证2000 计',
  },
  today: { ...last, zone: zoneOf(last.T) },
  zones: ZONES,
  stats,
  signals: signals.slice(-30),
  sigStats: { top: sigStats('顶背离'), bottom: sigStats('底背离') },
  daily: rows,
  streak,
  backtestDays: withT.length,
};
writeFileSync('temperature.json', JSON.stringify(out));

console.log('温度 v2 · 今天', last.d, 'T=' + last.T, zoneOf(last.T),
  '| 红盘率', last.rate + '%(P' + last.P_rate + ')', '涨停', last.zt + '(P' + last.P_zt + ')', '连板', last.maxLb + '(P' + last.P_lb + ')',
  '炸板率', last.zbRate + '%(P' + last.P_zb + ')', '| D=' + last.D, 'T1=' + last.T1);
for (const s of stats) console.log(' ', s.key, 'n=' + s.n, JSON.stringify({ d1: s.n1, d5: s.n5, d20: s.n20, c20: s.c20 }));
console.log('背离', JSON.stringify(out.sigStats), 'backtestDays', withT.length);
console.log('连续冰点', JSON.stringify(streakGroups), 'todayStreak', streak.today, 'episodes', episodes.length);
console.log(signals.slice(-6).map((s) => s.d + ' ' + s.type + ' T=' + s.T).join(' | '));
