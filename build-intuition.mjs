// 第 5 个页面「盘感」· 寒武纪 688256：相似分时检索 + MACD 状态诊断 + 经典案例库
// 输入 intuition-m5.json → 输出 intuition.html（自包含）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';

const D = JSON.parse(readFileSync('intuition-m5.json', 'utf8'));
const days = D.days.map((x) => ({ d: x.d, prev: x.prev, y: x.y, v: x.v, hi: x.hi, lo: x.lo }));
// 均价线（VWAP）：用 5 分钟「(高+低+收)/3 × 量」累积近似「累计成交额 / 累计成交量」（同花顺分时均价线同口径）
function vwapSeries(y, hi, lo, v) { let sa = 0, sv = 0; const out = []; for (let i = 0; i < y.length; i++) { const hh = (hi && isFinite(hi[i])) ? hi[i] : y[i], ll = (lo && isFinite(lo[i])) ? lo[i] : y[i]; const tp = (hh + ll + y[i]) / 3; sa += tp * (v[i] || 0); sv += v[i] || 0; out.push(sv ? +(sa / sv).toFixed(3) : 0); } return out; }
for (const d of days) { d.vw = vwapSeries(d.y, d.hi || d.y, d.lo || d.y, d.v); }
const DATA = { code: D.code, name: D.name, times: D.times, generatedAt: D.generatedAt, days };

// ---------- 1 分钟口径 MACD（与同花顺分时 MACD 同口径：1 分钟收盘价、每日重置、EMA 以首值为种子） ----------
const M1 = existsSync('intuition-m1.json') ? JSON.parse(readFileSync('intuition-m1.json', 'utf8')) : { days: {} };
const emaArr = (xs, n) => { const k = 2 / (n + 1); let e = xs[0]; return xs.map((x, i) => { if (i) e = e + k * (x - e); return e; }); };
function macdFromMinute(cl) {
  const e12 = emaArr(cl, 12), e26 = emaArr(cl, 26);
  const dif = e12.map((v, i) => v - e26[i]);
  const dea = emaArr(dif, 9);
  return { dif, dea, h: dif.map((v, i) => 2 * (v - dea[i])) };
}
function interpMinute(y, prev) {
  const out = [];
  for (let i = 0; i < 48; i++) { const p0 = i === 0 ? 0 : y[i - 1]; for (let j = 1; j <= 5; j++) out.push(prev * (1 + (p0 + (y[i] - p0) * j / 5) / 100)); }
  return out;
}
for (const d of days) {
  const real = M1.days && M1.days[d.d];
  let m, idxs = [];
  if (real && real.c && real.c.length >= 200 && real.t) {
    m = macdFromMinute(real.c);
    for (const slot of D.times) { let j = 0; for (let q = 0; q < real.t.length; q++) { if (real.t[q] <= slot) j = q; else break; } idxs.push(j); }
  } else {
    const cl = interpMinute(d.y, d.prev);
    m = macdFromMinute(cl);
    for (let i = 0; i < 48; i++) idxs.push(5 * i + 4);
  }
  d.df = idxs.map((j) => +m.dif[j].toFixed(2));
  d.de = idxs.map((j) => +m.dea[j].toFixed(2));
  d.h = idxs.map((j) => +m.h[j].toFixed(2));
  d.m1 = real ? (real.src || 'real') : 'interp';
  let mmx = 1e-6, hmx = 1e-6;
  for (let j = 0; j < m.h.length; j++) { mmx = Math.max(mmx, Math.abs(m.dif[j]), Math.abs(m.dea[j]), Math.abs(m.h[j])); hmx = Math.max(hmx, Math.abs(m.h[j])); }
  d.msc = +mmx.toFixed(2);
  d.hmx = +hmx.toFixed(2);
}
console.log('MACD days real:', days.filter((d) => d.m1 !== 'interp').length, 'interp:', days.filter((d) => d.m1 === 'interp').length);

// ---------- 经典案例（从 113 天里挑出图最清楚的 8 个；k 为触发时点） ----------
const CASES = [
  {
    d: '20261127', k: 6, name: '底背离后反弹',
    desc: '10:05 回落到日内低点 +0.37%，此时 1 分钟绿柱连续缩短（−3.22 → −2.44 → −1.38），下一根 DIF 上穿 DEA、柱翻红；随后一路走高，收盘 +18.68%。',
    lesson: '动能先于价格见底：价格新低但 DIF 不新低时，等放量、站回均价线再确认。',
  },
  {
    d: '20260710', k: 11, name: '顶背离后回落',
    desc: '10:30 冲到 +1.96% 的全天最高，DIF 到 7.60 后见顶、红柱 4.76 随即转绿（−2.76），死叉；之后单边下跌，收盘 −8.79%。',
    lesson: '价格新高、DIF 不新高 = 顶背离；冲高不放量，要防回落。',
  },
  {
    d: '20261109', k: 31, name: '放量滞涨',
    desc: '13:35–13:40 两根巨量（68 万、55 万股）把价格推到 +8.61% 全天最高，随后一根就回落到 7.22，放量滞涨；收盘 +6.02%。',
    lesson: '量大而价不动，比「量大价涨」更值得警惕。',
  },
  {
    d: '20261104', k: 18, name: '缩量止跌',
    desc: '11:05 价格在 0% 附近不再新低（+0.05%），成交量从 9~10 万股缩到 6.3 万股；随后 DIF 上穿 DEA，午后放量拉升，收盘 +10.38%。',
    lesson: '跌不动 + 缩量 = 抛压出尽的第一信号；等放量上涨确认。',
  },
  {
    d: '20260713', k: 12, name: '倒 V · 冲高回落',
    desc: '早盘 10:35 冲到 +6.81% 的全天最高，DIF 9.94 见顶，下一根掉到 6.18、价格跌 1.1 个点；跌破均价后一路阴跌，收盘 −0.71%。',
    lesson: '早盘急拉后跌破均价线且量缩，容易走成单边阴跌。',
  },
  {
    d: '20261023', k: 21, name: 'V 型反包',
    desc: '11:20 跌到 −5.59% 的日内低点，随后连续反包站回均价线，收盘 +5.46%（从最低拉起 11 个点）。',
    lesson: '早盘跌得越快越深，若午后能放量站回均价线，反抽力度也越大。',
  },
  {
    d: '20260720', k: 42, name: '尾盘偷袭',
    desc: '14:35 之后最后 3 根 5 分钟线放量（46~56 万股）把价格从 −1.06% 拉到 +1.55% 收盘。',
    lesson: '尾盘突袭多为隔日情绪，次日开盘要看是否延续。',
  },
  {
    d: '20261210', k: 16, name: '脉冲量诱多',
    desc: '10:55 一根巨量 80.6 万股（前一根 52 万）把价格拉到 +3.66% 全天最高，随后缩量回落，收盘 −1.41%。',
    lesson: '单根脉冲量不持续，往往是拉高出货；要看后面 2-3 根量能不能跟上。',
  },
];
const KLINE = existsSync('intuition-kline.json') ? (JSON.parse(readFileSync('intuition-kline.json', 'utf8')).bars || []) : [];
const casesIdx = CASES.map((c) => ({ ...c, i: days.findIndex((x) => x.d === c.d) }));

const CASE_SUM = {
  '底背离后反弹': '早盘 10:05 探至当日低点 +0.37%，1 分钟绿柱持续缩短后翻红（DIF 上穿 DEA），随后一路走高，收盘 +18.68% 收在全天最高。',
  '顶背离后回落': '10:30 冲至 +1.96% 全天最高，DIF 7.60 见顶、红柱 4.74 转绿（−2.76）死叉，随后单边下跌，收盘 −8.79% 收在最低。',
  '放量滞涨': '13:35–13:40 两根巨量（68 万 / 55 万股）把价格推到 +8.61% 全天最高，随后回落到 7.22，收盘 +6.02%。',
  '缩量止跌': '11:05 价格在 0% 附近不再新低（+0.05%），成交缩到 6.3 万股，随后 DIF 金叉、午后放量拉升，收盘 +10.38%。',
  '倒 V · 冲高回落': '10:35 冲高 +6.81% 见全天最高，DIF 9.94 见顶后掉到 6.18，跌破均价线阴跌，收盘 −0.71%。',
  'V 型反包': '11:20 探至 −5.59% 的日内低点，随后连续反包站回均价线，收盘 +5.46%，从最低拉起 11 个百分点。',
  '尾盘偷袭': '14:35 后最后 3 根 5 分钟线放量（46~56 万股），把价格从 −1.06% 拉到 +1.55% 收盘。',
  '脉冲量诱多': '10:55 一根 80.6 万股巨量把价格拉到 +3.66% 全天最高，随后缩量回落，收盘 −1.41%。',
};
casesIdx.forEach((c) => { c.sum = CASE_SUM[c.name] || c.desc; });

for (const c of casesIdx) if (c.i < 0) throw new Error('case day not found: ' + c.d);


// ---------- 词典示意图（内联 SVG，build 时生成） ----------
function dLine(pts, col, w = 1.6, dash = '') {
  return `<polyline fill="none" stroke="${col}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''} points="${pts.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ')}"/>`;
}
function dText(x, y, s, fill = '#8b9bb5', size = 9, anchor = 'start') {
  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" text-anchor="${anchor}">${s}</text>`;
}
const DFIG = (() => {
  // 1) MACD 组成
  const n = 48, W = 340, H = 108, Y0 = 54, X0 = 14, X1 = 326;
  const dif = [];
  for (let i = 0; i < n; i++) { const t = i / (n - 1); dif.push(Math.sin(t * 6.28 - 0.6) * 12 + Math.sin(t * 13 + 0.8) * 3 - 1); }
  let e = dif[0]; const kd = 2 / 10; const dea = dif.map((v, i) => { if (i) e = e + kd * (v - e); return e; });
  const X = (i) => X0 + (i * (X1 - X0)) / (n - 1);
  const Y = (v) => Y0 - v * 1.35;
  const Yh = (v) => Y0 - v * 1.1;
  let macd = `<svg viewBox="0 0 ${W} ${H}">`;
  macd += `<line x1="${X0}" y1="${Y0}" x2="${X1}" y2="${Y0}" stroke="#3a4a66" stroke-width="1"/>` + dText(X0 - 5, Y0 + 3, '0', '#8b9bb5', 9, 'end');
  for (let i = 0; i < n; i++) {
    const hh = 2 * (dif[i] - dea[i]); const y = Yh(hh);
    macd += `<rect x="${(X(i) - 2.2).toFixed(1)}" y="${Math.min(y, Y0).toFixed(1)}" width="4.4" height="${Math.abs(y - Y0).toFixed(1)}" fill="${hh >= 0 ? '#ff5a5a' : '#22c55e'}" opacity=".7"/>`;
  }
  macd += dLine(dif.map((v, i) => [X(i), Y(v)]), '#ffb020', 1.8);
  macd += dLine(dea.map((v, i) => [X(i), Y(v)]), '#c084fc', 1.8);
  macd += dText(20, 16, 'DIF = EMA(12) − EMA(26)', '#ffb020', 10);
  macd += dText(196, 16, 'DEA = EMA(DIF, 9)', '#c084fc', 10);
  macd += dText(20, 32, '柱 = 2 × (DIF − DEA)   红 = DIF 在 DEA 上方', '#8b9bb5', 9.5);
  macd += '</svg>';

  // 2) 底背离 / 顶背离
  const bp = [[14, 30], [36, 40], [58, 62], [80, 46], [104, 76], [128, 54], [156, 44]];
  const bd = [[14, 34], [36, 42], [58, 64], [80, 48], [104, 56], [128, 40], [156, 28]];
  const tp = [[180, 70], [202, 58], [224, 36], [246, 52], [270, 24], [294, 44], [318, 58]];
  const td = [[180, 54], [202, 46], [224, 30], [246, 38], [270, 40], [294, 50], [318, 58]];
  let div = `<svg viewBox="0 0 340 96">`;
  div += dText(14, 12, '底背离：价创新低，DIF 不新低', '#ff8e84', 10) + dText(180, 12, '顶背离：价创新高，DIF 不新高', '#8fdc9a', 10);
  div += dLine(bp, '#5aaaff', 1.8) + dLine(bd, '#ffb020', 1.8) + dLine(tp, '#5aaaff', 1.8) + dLine(td, '#ffb020', 1.8);
  div += `<line x1="58" y1="62" x2="104" y2="62" stroke="#3a4a66" stroke-dasharray="3 3"/>` + `<line x1="58" y1="64" x2="104" y2="64" stroke="#3a4a66" stroke-dasharray="3 3"/>`;
  div += `<line x1="224" y1="36" x2="270" y2="36" stroke="#3a4a66" stroke-dasharray="3 3"/>` + `<line x1="224" y1="30" x2="270" y2="30" stroke="#3a4a66" stroke-dasharray="3 3"/>`;
  for (const [x, y] of [[58, 62], [104, 76], [224, 36], [270, 24]]) div += `<circle cx="${x}" cy="${y}" r="3" fill="#5aaaff"/>`;
  for (const [x, y] of [[58, 64], [104, 56], [224, 30], [270, 40]]) div += `<circle cx="${x}" cy="${y}" r="3" fill="#ffb020"/>`;
  div += dText(14, 88, '低点：价更低 · DIF 更高 → 跌速变慢', '#8b9bb5', 8.5) + dText(180, 88, '高点：价更高 · DIF 更低 → 涨速变慢', '#8b9bb5', 8.5);
  div += '</svg>';

  // 3) 金叉 / 死叉 / 零轴
  const cd = [[14, 64], [40, 62], [62, 55], [86, 40], [112, 24], [140, 18], [165, 28], [190, 40], [215, 42], [245, 22], [275, 20], [300, 28], [326, 38]];
  const ce = [[14, 62], [40, 60], [62, 56], [86, 46], [112, 36], [140, 30], [165, 32], [190, 38], [215, 38], [245, 30], [275, 26], [300, 28], [326, 32]];
  let cross = `<svg viewBox="0 0 340 100">`;
  cross += `<line x1="10" y1="44" x2="326" y2="44" stroke="#3a4a66" stroke-dasharray="4 3"/>` + dText(330, 47, '零轴', '#8b9bb5', 8.5, 'end');
  cross += dLine(cd, '#ffb020', 1.8) + dLine(ce, '#c084fc', 1.8);
  cross += `<circle cx="50" cy="58" r="3.2" fill="#ff5a5a"/><circle cx="178" cy="40" r="3.2" fill="#22c55e"/><circle cx="228" cy="28" r="3.2" fill="#ff5a5a"/>`;
  cross += dText(14, 92, '①零轴下金叉=弱反弹', '#ff8e84', 9) + dText(134, 92, '②零轴上死叉=走弱', '#8fdc9a', 9) + dText(238, 92, '③零轴上金叉=强', '#ff8e84', 9);
  cross += '</svg>';

  // 4) 四个小图
  function mini(p, vw, bars, cap, colr) {
    const W = 170, H = 92, PB = 54, VB = 88;
    let s = `<svg viewBox="0 0 ${W} ${H}">`;
    s += `<line x1="6" y1="${PB}" x2="164" y2="${PB}" stroke="#2a3750" stroke-width="1"/>`;
    if (bars) bars.forEach(([i, h]) => { const bh = Math.max(1.5, h * 1.15); s += `<rect x="${(8 + i * 8).toFixed(1)}" y="${(VB - bh).toFixed(1)}" width="5" height="${bh.toFixed(1)}" fill="#5b6b85" opacity=".8"/>`; });
    if (vw) s += dLine(vw, '#ffb020', 1.6);
    s += dLine(p, '#5aaaff', 1.9);
    s += dText(8, 12, cap, '#cfd8e6', 9.5);
    s += '</svg>';
    return s;
  }
  const vwap = mini([[8, 40], [22, 30], [36, 42], [50, 32], [64, 45], [78, 34], [92, 46], [106, 38], [120, 30], [134, 42], [148, 34], [162, 38]],
    [[8, 38], [44, 38], [80, 40], [118, 38], [162, 37]], null, '均价线 · 多空成本线');
  const surge = mini([[8, 46], [30, 38], [50, 24], [68, 19], [86, 21], [104, 19], [122, 21], [140, 20], [162, 21]], null,
    [[0, 6], [1, 8], [2, 10], [3, 13], [4, 20], [5, 24], [6, 25], [7, 22], [8, 20], [9, 14], [10, 10], [11, 8], [12, 9], [13, 8], [14, 7], [15, 8], [16, 7], [17, 8], [18, 7], [19, 8]], '放量滞涨 · 量大价不涨');
  const shrink = mini([[8, 20], [28, 32], [46, 44], [64, 53], [84, 55], [104, 54], [124, 55], [144, 54], [162, 55]], null,
    [[0, 24], [1, 22], [2, 20], [3, 18], [4, 15], [5, 12], [6, 10], [7, 8], [8, 6], [9, 5], [10, 4], [11, 4], [12, 3], [13, 3], [14, 3], [15, 3], [16, 3], [17, 3], [18, 3], [19, 3]], '缩量止跌 · 抛压衰竭');
  const pulse = mini([[8, 42], [26, 43], [44, 41], [60, 36], [68, 18], [76, 12], [84, 38], [100, 42], [120, 41], [140, 43], [162, 41]], null,
    [[0, 4], [1, 4], [2, 5], [3, 4], [4, 6], [5, 26], [6, 9], [7, 5], [8, 4], [9, 4], [10, 5], [11, 4], [12, 4], [13, 5], [14, 4], [15, 4], [16, 4], [17, 4], [18, 4], [19, 4]], '脉冲量 · 单根巨量诱多');
  return { macd, div, cross, vwap, surge, shrink, pulse };
})();

// ---------- 归因数据：大盘 5 分钟（trends-m5）/ 寒武纪所属概念日涨跌（sector-cache）/ 两市成交额 ----------
let MKT5 = null;
try {
  const tr = JSON.parse(readFileSync('trends-m5.json', 'utf8'));
  const keymap = { sh: 'sh', csi2000: 'csi2000', leader: 'all' };
  const mk = { d: tr.days.slice(), sh: [], all: [], csi2000: [] };
  for (const sr of tr.series) {
    const kk = keymap[sr.key]; if (!kk) continue;
    const arr = tr.days.map(() => new Array(48).fill(null));
    for (const pt of sr.points) { const t = pt[0], val = pt[1]; const d0 = Math.floor(t / 48), sl = t % 48; if (arr[d0]) arr[d0][sl] = Math.round(val * 1000) / 1000; }
    mk[kk] = arr;
  }
  MKT5 = mk;
} catch (e) { MKT5 = null; }

const HWJ_CONCEPTS = [['886009','先进封装'],['885945','汽车芯片'],['885756','芯片概念'],['885844','国产操作系统'],['885728','人工智能'],['885611','阿里巴巴概念'],['885957','东数西算(算力)'],['885887','数据中心(AIDC)'],['886096','同花顺新质50'],['886102','中国AI 50']];
let CONC = [];
try {
  for (const [code, nm] of HWJ_CONCEPTS) {
    const rows = {};
    for (const y of [2025, 2026]) {
      const fn = 'sector-cache/k-' + code + '-' + y + '.js';
      if (!existsSync(fn)) continue;
      const txt = readFileSync(fn, 'utf8');
      const a = txt.indexOf('('), b = txt.lastIndexOf(')');
      if (a < 0 || b < 0) continue;
      let obj; try { obj = JSON.parse(txt.slice(a + 1, b)); } catch (e) { continue; }
      const dat = obj.data || '';
      for (const line of dat.split(';')) { const pp = line.split(','); if (pp.length < 5) continue; rows[pp[0]] = +pp[4]; }
    }
    const ks = Object.keys(rows).sort();
    const idx = {}; ks.forEach((k0, i0) => { idx[k0] = i0; });
    const parr = days.map((x) => { const i0 = idx[x.d]; if (i0 == null || i0 <= 0) return null; const r = (rows[x.d] / rows[ks[i0 - 1]] - 1) * 100; return isFinite(r) ? Math.round(r * 100) / 100 : null; });
    CONC.push({ c: code, n: nm, p: parr });
  }
} catch (e) { CONC = []; }

let AMT = {};
try {
  for (const m of JSON.parse(readFileSync('market-data.json', 'utf8'))) AMT[m.date.replace(/-/g, '')] = m.amountYi;
} catch (e) { AMT = {}; }


// ---------- 复合赔率分：同方向全样本里，各因子对「反转赔率」的提升倍数 ----------
function _oddsSimple(arr) {
  let w = 0, l = 0, ws = 0, ls = 0, sum = 0;
  for (const r of arr) { sum += r; if (r > 0) { w++; ws += r; } else if (r < 0) { l++; ls -= r; } }
  const n = arr.length;
  return { n, w, l, pW: n ? w / n : 0, avgW: w ? ws / w : 0, avgL: l ? ls / l : 0, odds: (l && ls > 0) ? ((w / n) * (ws / w)) / ((l / n) * (ls / l)) : 0, mean: n ? sum / n : 0 };
}
const LIFT = (() => {
  try {
    const pool = { down: [], up: [] };
    for (let di0 = 1; di0 < days.length - 1; di0++) {
      const dd = days[di0], y = dd.y, df = dd.df, de = dd.de, hh = dd.h, vw = dd.vw || [], v = dd.v;
      for (let k0 = 1; k0 <= 46; k0++) {
        let lo = y[0], hi = y[0];
        for (let t = 0; t <= k0; t++) { if (y[t] < lo) lo = y[t]; if (y[t] > hi) hi = y[t]; }
        const newLow = Math.abs(y[k0] - lo) < 1e-9, newHigh = Math.abs(y[k0] - hi) < 1e-9;
        const falling = y[k0] < y[k0 - 1] - 1e-9, rising = y[k0] > y[k0 - 1] + 1e-9;
        const dfUp = df[k0] > df[k0 - 1] + 1e-9, dfDn = df[k0] < df[k0 - 1] - 1e-9;
        const hUp = hh[k0] > hh[k0 - 1] + 1e-9, hDn = hh[k0] < hh[k0 - 1] - 1e-9;
        let crossUp = false, crossDn = false;
        for (let t = Math.max(1, k0 - 1); t <= k0; t++) { const a0 = df[t - 1] - de[t - 1], a1 = df[t] - de[t]; if (a0 <= 0 && a1 > 0) crossUp = true; if (a0 >= 0 && a1 < 0) crossDn = true; }
        let mn = 1e9, mx = -1e9; for (let t = 0; t <= k0; t++) { if (df[t] < mn) mn = df[t]; if (df[t] > mx) mx = df[t]; }
        const divBot = newLow && df[k0] > mn + 0.01, divTop = newHigh && df[k0] < mx - 0.01;
        const macdBottom = ((newLow || falling) && (dfUp || hUp) && !(hh[k0] > 0 && dfUp && rising));
        const macdTop = ((newHigh || rising) && dfDn && hh[k0] > 0);
        let vs = 0, vn = 0; for (let t = Math.max(0, k0 - 2); t <= k0; t++) { vs += v[t] || 0; vn++; }
        let bs = 0, bn = 0;
        for (let j = Math.max(0, di0 - 5); j < di0; j++) for (let t = Math.max(0, k0 - 2); t <= k0; t++) { bs += days[j].v[t] || 0; bn++; }
        const vr = bn && bs > 0 ? (vs / vn) / (bs / bn) : 1;
        const dir = y[k0] < 0 ? -1 : 1;
        const r = y[47] - y[k0];
        pool[dir < 0 ? 'down' : 'up'].push({ rev: dir < 0 ? r : -r, macdBottom, divBot, crossUp, macdTop, divTop, crossDn, vr, aboveVw: (vw[k0] != null && y[k0] > vw[k0]), belowVw: (vw[k0] != null && y[k0] < vw[k0]) });
      }
    }
    const out = {};
    for (const nm of ['down', 'up']) {
      const arr = pool[nm];
      const base = _oddsSimple(arr.map((x) => x.rev));
      const keys = nm === 'down' ? ['macdBottom', 'divBot', 'crossUp'] : ['macdTop', 'divTop', 'crossDn'];
      const fac = {};
      for (const kk of keys) { const o = _oddsSimple(arr.filter((x) => x[kk]).map((x) => x.rev)); fac[kk] = { n: o.n, odds: +o.odds.toFixed(3), lift: base.odds > 0 ? +(o.odds / base.odds).toFixed(3) : 1 }; }
      const v12 = _oddsSimple(arr.filter((x) => x.vr >= 1.2 && x.vr < 1.5).map((x) => x.rev));
      const v15 = _oddsSimple(arr.filter((x) => x.vr >= 1.5).map((x) => x.rev));
      fac.vr12 = { n: v12.n, odds: +v12.odds.toFixed(3), lift: base.odds > 0 ? +(v12.odds / base.odds).toFixed(3) : 1 };
      fac.vr15 = { n: v15.n, odds: +v15.odds.toFixed(3), lift: base.odds > 0 ? +(v15.odds / base.odds).toFixed(3) : 1 };
      out[nm] = { base: { n: base.n, odds: +base.odds.toFixed(3) }, fac };
    }
    return out;
  } catch (e) { console.error('LIFT error', e.message); return null; }
})();
console.log('LIFT:', JSON.stringify(LIFT));

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>盘感 · 寒武纪</title>
<style>
:root{--bg:#0b1018;--card:#151d2c;--line:#26324a;--fg:#e6ecf6;--fg2:#9fb0c8;--fg3:#6b7c96;--red:#ff5a5a;--green:#22c55e;--blue:#5aaaff;--amber:#ffb020;--purple:#c084fc}
html[data-theme=light]{--bg:#f4f6fb;--card:#ffffff;--line:#dfe6f2;--fg:#0f1a2b;--fg2:#5a6b82;--fg3:#8a9ab0;--red:#d64545;--green:#1f9d55;--blue:#2463c9;--amber:#b97000;--purple:#7c3aed}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;-webkit-text-size-adjust:100%}
.wrap{max-width:980px;margin:0 auto;padding:10px 12px 40px}
h1{font-size:20px;margin:2px 0 2px;letter-spacing:.3px}
.sub{color:var(--fg3);font-size:12px;margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 10px;margin-bottom:10px}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
select,input[type=range]{accent-color:var(--blue)}
select{background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:5px 8px;font-size:13px}
.badge{display:inline-block;white-space:nowrap;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;line-height:1.5}
.b-opp{background:rgba(34,197,94,.15);color:var(--green);border:1px solid rgba(34,197,94,.4)}
.b-risk{background:rgba(255,90,90,.15);color:var(--red);border:1px solid rgba(255,90,90,.4)}
.b-neu{background:rgba(159,176,200,.12);color:var(--fg2);border:1px solid var(--line)}
.state-title{font-size:16px;font-weight:700;margin:8px 0 4px}
.up{color:#ff5a5a}.dn{color:#22c55e}
#stateCard{height:252px;overflow-y:auto;overflow-x:hidden}
#stateTop{flex-wrap:nowrap;justify-content:space-between}
#stateTop>div{flex-wrap:nowrap;min-width:0}
#stateHead{flex:0 0 auto}
#timeLabel{flex:1 1 auto;min-width:0;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11.5px}
.rv-h{font-size:13px;font-weight:700;margin:9px 0 2px}
.rv-line{font-size:12.8px;line-height:1.68}
.rv-score{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;font-size:12.5px;margin:2px 0 3px}
.rv-score>*{white-space:nowrap}
.rv-score b{font-size:16px}
.rv-li{font-size:12px;line-height:1.62;color:var(--fg2)}
.rv-foot{font-size:11px;color:var(--fg3);line-height:1.6;margin-top:8px;border-top:1px solid var(--line);padding-top:5px}
.simtag{font-size:10.5px;font-weight:400;color:var(--fg3);margin-left:6px}
.swbar{display:flex;gap:6px;align-items:center;margin-bottom:6px;flex-wrap:wrap}
.swb{background:var(--bg);border:1px solid var(--line);color:var(--fg2);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
.swb.on{background:#2a3a55;color:var(--fg);border-color:#3b527a}
.swbar .swhint{margin-left:auto;font-size:11px}
.swbody{overflow:hidden;transition:height .22s ease}
.krow{flex-wrap:nowrap;width:100%;gap:8px;margin:4px 0 2px}
#kSlider.kslider{flex:1 1 auto;width:auto;min-width:0;margin:0;height:28px}
.kref{flex:0 0 auto;width:34px;height:30px;border-radius:9px;background:var(--bg);border:1px solid var(--line);color:var(--fg);font-size:17px;line-height:1;cursor:pointer;padding:0}
.kref:active{background:var(--line)}
.kref.busy{opacity:.45}
.kref.ok{border-color:var(--blue);color:var(--blue)}
.swtrack{display:flex;align-items:flex-start;transition:transform .26s ease;will-change:transform}
.swpane{flex:0 0 100%;min-width:0;box-sizing:border-box}
.swdots{display:flex;gap:6px;justify-content:center;margin-top:8px}
.swdots i{width:6px;height:6px;border-radius:50%;background:#35435e;display:block;cursor:pointer}
.swdots i.on{background:var(--blue)}
.dfig{margin:8px 0 2px}
.dfig svg{width:100%;height:auto;display:block}
.dfig .cap{font-size:11px;color:var(--fg3);margin-top:2px}
.dgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0 2px}
#simhint{display:block;height:36px;overflow:hidden;line-height:18px;font-size:12px;color:var(--fg3);margin:0 0 2px}

#nowMark{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.state-what{font-size:14px;line-height:1.7;color:var(--fg)}
.state-why{font-size:13px;line-height:1.75;color:var(--fg2);margin-top:6px;padding-left:9px;border-left:2px solid var(--line)}
.state-more{font-size:12.5px;line-height:1.7;color:var(--fg3);margin-top:6px}
.muted{color:var(--fg3);font-size:12px}
.chart-box{position:relative;margin-top:8px}
svg{display:block;width:100%;height:auto}
.legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--fg2);margin:4px 0 0}
.legend i{display:inline-block;width:14px;height:0;border-top:2px solid;vertical-align:middle;margin-right:4px}
.legend i.dash{border-top-style:dashed}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:7px 4px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}
th{color:var(--fg3);font-weight:500;font-size:12px}
td:first-child,th:first-child{text-align:left}
.pos{color:var(--red)} .neg{color:var(--green)}
.summary{font-size:13.5px;line-height:1.7;margin:8px 0 2px}
.summary b{font-size:15px}
.cases{display:grid;grid-template-columns:1fr;gap:10px;margin-top:8px}
.case-sum{margin:8px 0 2px;padding:8px 10px;background:var(--bg);border-left:3px solid var(--amber);border-radius:5px;font-size:13px;line-height:1.7}
.sheet .clb2{font-size:11px;color:var(--fg3);margin:10px 0 2px}
.sheet svg{width:100%;height:auto;display:block}
.case{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px;cursor:pointer}
.case:active{opacity:.75}
.case .nm{font-size:13px;font-weight:700}
.case .dt{font-size:11.5px;color:var(--fg3);margin-top:2px}
.case svg{margin:6px 0 2px}
.case .res{font-size:12px;color:var(--fg2)}
.case .clb{font-size:10px;color:var(--fg3);margin:-2px 0 2px}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;z-index:50;align-items:flex-end;justify-content:center}
.modal.on{display:flex}
.sheet{background:var(--card);border-top-left-radius:16px;border-top-right-radius:16px;width:100%;max-width:640px;max-height:88vh;overflow:auto;padding:14px 14px 22px}
.sheet h3{margin:0 0 4px;font-size:17px}
.sheet .close{float:right;background:var(--bg);border:1px solid var(--line);color:var(--fg2);border-radius:8px;padding:3px 10px;font-size:13px}
.dict details{margin:6px 0;font-size:13.5px;line-height:1.7}
.dict summary{font-weight:600;color:var(--fg)}
.term{border-bottom:1px dotted var(--fg3);cursor:pointer;color:var(--fg)}
.hr{height:1px;background:var(--line);margin:8px 0}
.note{font-size:12px;color:var(--fg3);line-height:1.6}
</style>
</head>
<body>
<div class="wrap">
  <div class="row" style="justify-content:space-between">
    <div>
      <h1>盘感 · 寒武纪 <span style="font-size:13px;color:var(--fg3);font-weight:400">688256</span></h1>
      <div class="sub mhelp" id="subline">5 分钟 · 相似分时回看 · 1 分钟 MACD · 经典案例<span id="liveTag"></span></div>
    </div>
    <div class="row">
      <select id="daySel" title="选择日期"></select>
    </div>
  </div>

  <div class="card" id="stateCard">
    <div class="row" id="stateTop">
      <div class="row" id="stateHead"></div>
      <div class="muted" id="timeLabel"></div>
    </div>
    <div class="state-title" id="stateTitle"></div>
    <div class="state-what" id="stateWhat"></div>
    <div class="state-why" id="stateWhy"></div>
    <div class="state-more" id="stateMore"></div>
  </div>

  <div class="card" id="swCard">
    <div class="swbar">
      <button class="swb" data-i="0">复盘反思</button>
      <button class="swb on" data-i="1">相似分时 · 之后</button>
      <button class="swb" data-i="2">次日与之后</button>
      <span class="swhint muted mhelp">左右滑动切换</span>
    </div>
    <div class="swbody" id="swBody">
      <div class="swtrack" id="swTrack">
        <div class="swpane" id="pane0">
          <div id="todaySum" style="font-size:13px;line-height:1.75"></div>
        </div>
        <div class="swpane" id="pane1">
          <div style="font-size:14px;font-weight:700">相似分时 · 相似历史日的「之后」</div>
          <div class="row krow">
            <span class="muted">时点</span><input id="kSlider" class="kslider" type="range" min="1" max="47" value="47" step="1"><span id="kText" class="muted" style="min-width:42px;text-align:right"></span><button id="kRef" class="kref" title="刷新行情，开盘时定位到最新一根">&#8635;</button>
          </div>
          <div id="simhint"></div>
          <div class="chart-box" id="mainChart"></div>
          <div class="legend"><span><i style="border-color:#eef2f8"></i>当日分时</span><span><i style="border-color:#f5b301"></i>均价线</span><span><i style="border-color:#ff7ab8;border-top-style:dashed"></i><span id="legendDash">相似日的之后（5 条 · 虚线）</span></span><span class="muted" id="nowMark"></span></div>
          <div class="hr"></div>
          <div style="font-size:13px;font-weight:600;margin-bottom:2px">MACD(12,26,9) · 1 分钟（每日重置 · 同花顺口径）</div>
          <div class="chart-box" id="macdChart"></div>
          <div class="legend"><span><i style="border-color:var(--amber)"></i>DIF</span><span><i style="border-color:var(--purple)"></i>DEA</span><span class="muted mhelp">柱：红=多/绿=空</span></div>
          <div class="hr"></div>
          <div style="font-size:13px;font-weight:600;margin-bottom:2px">成交量</div>
          <div class="chart-box" id="volChart"></div>
        </div>
        <div class="swpane" id="pane2">
          <div style="font-size:14px;font-weight:700">相似日的次日与之后 <span class="muted mhelp" style="font-weight:400;font-size:12px">（取时点之前最像的 5 天）</span></div>
          <div class="summary" id="simSummary"></div>
          <table>
            <thead><tr><th>日期</th><th>次日</th><th>后 5 日</th><th>5 日最高</th><th>5 日最低</th></tr></thead>
            <tbody id="simRows"></tbody>
          </table>
          <div class="muted mhelp" style="font-size:11px;margin-top:4px">次日 = 下一个交易日的涨跌；后 5 日 = 次日起 5 个交易日的累计涨跌；最高/最低 = 这 5 天相对相似日收盘的最大/最小幅度。</div>
        </div>
      </div>
    </div>
    <div class="swdots" id="swDots"><i data-i="0"></i><i class="on" data-i="1"></i><i data-i="2"></i></div>
  </div>

  <div class="card">
    <div style="font-size:15px;font-weight:700">经典案例 <span class="muted mhelp" style="font-weight:400;font-size:12px">（按与当前分时结构的相似度排序 · 越像越靠前 · 点开看案例总结与日K）</span></div>
    <div class="cases" id="caseGrid"></div>
  </div>

  <div class="card dict">
    <div style="font-size:15px;font-weight:700;margin-bottom:4px">词典</div>
    <details><summary>MACD 到底在算什么？</summary>MACD 用两条均线的差看动能：<b>DIF = EMA(12) − EMA(26)</b>（短均线减小均线），<b>DEA = EMA(DIF, 9)</b> 是 DIF 的平滑，<b>柱 = 2×(DIF−DEA)</b>。在 1 分钟图上（与同花顺分时 MACD 同口径，每日重置），它衡量的是「这一小时里涨/跌的速度」。<br>价格由最新成交价决定，所以常常<b>先动</b>；均线滞后，所以 DIF 后动——但一旦价格「跌速变慢」，短均线就跟着变平，DIF 会先于价格拐头。<div class="dfig">${DFIG.macd}</div></details>
    <details><summary>底背离 / 顶背离</summary><b>底背离</b>：价格创新低，但 DIF 不创新低（绿柱缩短）。意思：下跌动能在变弱，但买盘还没进来，所以价格还在被少量卖单压低。确认信号是放量 + 站回均价线 + DIF 上穿 DEA。<br><b>顶背离</b>：价格创新高、DIF 不新高（红柱缩短），上涨在变慢，警惕回落。<div class="dfig">${DFIG.div}</div></details>
    <details><summary>金叉 / 死叉 / 零轴</summary>DIF 上穿 DEA = 金叉（柱翻红），下穿 = 死叉（柱翻绿）。零轴以上金叉通常是强势中的二次进攻；零轴以下的金叉多是弱反弹，「反弹不是反转」。<div class="dfig">${DFIG.cross}</div></details>
    <details><summary>均价线 / 放量滞涨 / 缩量止跌 / 脉冲量</summary><b>均价线</b>（VWAP）：当天累计成交额 ÷ 累计成交量，分时上的「多空成本线」。<br><b>放量滞涨</b>：量大但价格不涨，有人在卖。<br><b>缩量止跌</b>：量缩、价不再创新低，抛压衰竭。<br><b>脉冲量</b>：单根巨量拉一下、后面量跟不上，多为诱多。<div class="dgrid"><div>${DFIG.vwap}</div><div>${DFIG.surge}</div><div>${DFIG.shrink}</div><div>${DFIG.pulse}</div></div></details>
  </div>
  <div class="note">口径：5 分钟 K 线（09:35–11:30、13:05–15:00 共 48 根），涨跌幅相对昨收；MACD 按 1 分钟收盘价、每日重置（同花顺分时 MACD 口径），最近几天用真实 1 分钟数据、更早的日子由 5 分钟收盘插值近似；相似日是「时点之前走势最接近的 5 个历史交易日」，用它们的「之后」做参考。历史相似不代表未来会重演；样本 113 天，仅供参考，不构成投资建议。</div>
</div>

<div class="modal" id="modal"><div class="sheet" id="sheet"></div></div>

<script>
const DATA = ${JSON.stringify(DATA)};
const CASES = ${JSON.stringify(casesIdx)};
const KL = ${JSON.stringify(KLINE)};
const TIMES = DATA.times, DAYS = DATA.days, G = 48;
const MKT5 = ${JSON.stringify(MKT5)};
const CONC = ${JSON.stringify(CONC)};
const AMT = ${JSON.stringify(AMT)};
const LIFT = ${JSON.stringify(LIFT)};
let N = DAYS.length;

// ---------- MACD(12,26,9)：1 分钟收盘价、按日重置（同花顺分时 MACD 口径）；历史日缺 1 分钟数据时由 5 分钟插值近似 ----------
let DIF = [], DEA = [], HIST = [];
function ema(xs, n) { const k = 2 / (n + 1); let e = xs[0]; return xs.map((x, i) => { if (i) e = e + k * (x - e); return e; }); }
function macdFromMinute(cl) {
  const e12 = ema(cl, 12), e26 = ema(cl, 26);
  const dif = e12.map((v, i) => v - e26[i]);
  const dea = ema(dif, 9);
  return { dif, dea, h: dif.map((v, i) => 2 * (v - dea[i])) };
}
function interpMinute(y, prev) {
  const out = [];
  for (let i = 0; i < 48; i++) { const p0 = i === 0 ? 0 : y[i - 1]; for (let j = 1; j <= 5; j++) out.push(prev * (1 + (p0 + (y[i] - p0) * j / 5) / 100)); }
  return out;
}
function vwapSeries(y, hi, lo, v) { let sa = 0, sv = 0; const out = []; for (let i = 0; i < y.length; i++) { const hh = (hi && isFinite(hi[i])) ? hi[i] : y[i], ll = (lo && isFinite(lo[i])) ? lo[i] : y[i]; const tp = (hh + ll + y[i]) / 3; sa += tp * (v[i] || 0); sv += v[i] || 0; out.push(sv ? +(sa / sv).toFixed(3) : 0); } return out; }
function calcMacd() {
  N = DAYS.length;
  DIF = []; DEA = []; HIST = [];
  for (const d of DAYS) {
    if (!d.df) {
      const cl = interpMinute(d.y, d.prev);
      const m = macdFromMinute(cl);
      d.df = []; d.de = []; d.h = [];
      for (let i = 0; i < G; i++) { const j = 5 * i + 4; d.df.push(m.dif[j]); d.de.push(m.dea[j]); d.h.push(m.h[j]); }
      let hh = 1e-6, mmx = 1e-6;
      for (let j = 0; j < m.h.length; j++) { hh = Math.max(hh, Math.abs(m.h[j])); mmx = Math.max(mmx, Math.abs(m.dif[j]), Math.abs(m.dea[j])); }
      d.hmx = +hh.toFixed(2); d.msc = +mmx.toFixed(2);
    }
    DIF.push(d.df); DEA.push(d.de); HIST.push(d.h);
  }
}
calcMacd();

// ---------- 相似日 ----------
function zs(a) { const m = a.reduce((s, v) => s + v, 0) / a.length; const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length) || 1; return a.map((v) => (v - m) / sd); }
function similar(di, k) {
  const cur = DAYS[di].y.slice(0, k + 1);
  const zc = zs(cur);
  const res = [];
  for (let j = 0; j < di; j++) {
    const h = DAYS[j].y.slice(0, k + 1);
    const zh = zs(h);
    let sz = 0, sy = 0;
    for (let t = 0; t <= k; t++) { const dz = zc[t] - zh[t]; const dy = cur[t] - h[t]; sz += dz * dz; sy += dy * dy; }
    const rmseZ = Math.sqrt(sz / (k + 1)), rmseY = Math.sqrt(sy / (k + 1));
    res.push({ j, d: 0.6 * rmseZ + 0.2 * rmseY });
  }
  res.sort((a, b) => a.d - b.d);
  return res.slice(0, 5).map((r) => ({ j: r.j }));
}

// 相似日的「次日 / 之后」：用日 K 线（KL = 新浪日K 300 根）算 次日涨跌、次日高/低、后 5 日累计与区间
const KLIDX = {};
for (let i = 0; i < KL.length; i++) KLIDX[KL[i].d] = i;
function afterSim(j) {
  const d = DAYS[j].d, i = KLIDX[d];
  if (i == null) return null;
  const c0 = KL[i].c, n1 = KL[i + 1];
  if (!n1) return null;
  const end = Math.min(KL.length - 1, i + 5);
  let hi = -1e9, lo = 1e9;
  for (let q = i + 1; q <= end; q++) { if (KL[q].h > hi) hi = KL[q].h; if (KL[q].l < lo) lo = KL[q].l; }
  return { j, d, days: end - i, t1: (n1.c / c0 - 1) * 100, h1: (n1.h / c0 - 1) * 100, l1: (n1.l / c0 - 1) * 100,
    t5: (KL[end].c / c0 - 1) * 100, h5: (hi / c0 - 1) * 100, l5: (lo / c0 - 1) * 100 };
}

// ---------- MACD 状态 ----------
const STATES = {
  syncDown: {
    tone: 'risk', tag: '偏风险', title: '股价下行 + MACD 同步下行',
    what: '股价在往下走，DIF 也跟着往下、绿柱在拉长——下跌还在加速，卖盘还没有出完。',
    why: 'DIF = 12 期均线 − 26 期均线。下跌时短期均线跌得比长期均线快，差值为负并越拉越大；绿柱（2×(DIF−DEA)）放大说明下跌的「速度」在加快，而不是快到止跌了。',
    more: '要等绿柱开始缩短、DIF 拐头，或者价格站回均价线，才算跌势放缓。',
  },
  macdBottom: {
    tone: 'opp', tag: '偏机会', title: 'MACD 先见底，股价还在跌',
    what: '价格还在创新低，但 DIF 已经不跟跌、绿柱在缩短——下跌动能先于价格见底（底背离雏形 / 成立）。',
    why: '价格还在新低，是因为最新成交价仍被卖盘压着；但「跌速」已经变慢，短期均线跟着走平，DIF 就先止跌。买盘还没进场，所以价格还不动。',
    more: '背离可以一背再背。确认要看：放量、站回均价线、DIF 上穿 DEA（金叉）。没有确认前，可能继续阴跌。',
  },
  syncUp: {
    tone: 'opp', tag: '偏机会', title: '股价上行 + MACD 同步上行',
    what: '价格在涨、DIF 也跟着走、红柱在放大——上涨动能在增强。',
    why: '短期均线上穿长期均线并越拉越开，红柱放大说明涨的「速度」在加快；这通常是趋势延续。',
    more: '追在红柱最高点往往买在短线高点；等回踩不破均价线 / DIF 回抽不破零轴再考虑。',
  },
  topDiv: {
    tone: 'risk', tag: '偏风险', title: 'MACD 走弱，股价还在新高',
    what: '价格还在创新高，但 DIF 不再新高、红柱在缩短——上涨动能先于价格见顶（顶背离雏形 / 成立）。',
    why: '价格新高，但涨速变慢 → 短期均线走平 → DIF 涨不动；高位接盘的人开始变少。',
    more: '顶背离不等于马上跌；要看是否放量回落、跌破均价线、DIF 下穿 DEA。',
  },
  neutral: {
    tone: 'neu', tag: '观望', title: '方向不明（震荡 / 整理）',
    what: '当前没有明确的方向信号：价格与 MACD 不同步，或者都在小幅波动。',
    why: '震荡里均线缠绕、DIF 在零轴附近来回穿——这时候的指标信号最不可靠，多数是噪音。',
    more: '等价格突破区间（创日内新高/新低）或放量打破平衡，再看方向。',
  },
};
function diagnose(di, k) {
  const y = DAYS[di].y, df = DIF[di], h = HIST[di];
  const yk = y[k], prev = k > 0 ? y[k - 1] : yk;
  let lo = yk, hi = yk;
  for (let t = 0; t <= k; t++) { if (y[t] < lo) lo = y[t]; if (y[t] > hi) hi = y[t]; }
  const newLow = yk <= lo + 1e-9, newHigh = yk >= hi - 1e-9;
  const falling = yk < prev - 1e-9, rising = yk > prev + 1e-9;
  const dfUp = k > 0 && df[k] > df[k - 1] + 1e-9, dfDn = k > 0 && df[k] < df[k - 1] - 1e-9;
  const hUp = k > 0 && h[k] > h[k - 1] + 1e-9, hDn = k > 0 && h[k] < h[k - 1] - 1e-9;
  let key = 'neutral';
  if ((newLow || falling) && (dfUp || hUp) && !(h[k] > 0 && dfUp && rising)) key = 'macdBottom';
  else if ((newLow || falling) && (dfDn || hDn) && h[k] < 0) key = 'syncDown';
  else if ((newHigh || rising) && dfDn && h[k] > 0) key = 'topDiv';
  else if ((newHigh || rising) && dfUp && h[k] > 0) key = 'syncUp';
  else if (h[k] < 0 && dfDn) key = 'syncDown';
  else if (h[k] > 0 && dfUp) key = 'syncUp';
  // 金叉/死叉
  let cross = '';
  if (k > 0) {
    const a0 = df[k - 1] - DEA[di][k - 1], a1 = df[k] - DEA[di][k];
    if (a0 <= 0 && a1 > 0) cross = (df[k] > 0 ? '零轴上方金叉' : '零轴下方金叉');
    if (a0 >= 0 && a1 < 0) cross = (df[k] > 0 ? '零轴上方死叉' : '零轴下方死叉');
  }
  return { key, ...STATES[key], cross, newLow, newHigh, falling, rising, yk };
}

// ---------- 绘图 ----------
const svgPct = (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const fmtT = (t) => TIMES[t].slice(0, 2) + ':' + TIMES[t].slice(2);
function niceTicks(a, b, n) { const out = []; const step = (b - a) / n; for (let i = 0; i <= n; i++) out.push(a + step * i); return out; }

function drawDay(mainEl, macdEl, volEl, di, k, sims, opts) {
  const y = DAYS[di].y, h = HIST[di], df = DIF[di], de = DEA[di], v = DAYS[di].v;
  const W = 460, ML = 40, MR = 8;

  // ---- 主图：当日 + 5 条相似日「之后」 ----
  const HM = 190, MT = 8, MB = 18;
  const X = (t) => ML + (t * (W - ML - MR)) / (G - 1);
  const atClose = k >= G - 1;
  const cont = (sims || []).map((s) => {
    const yd = DAYS[s.j].y, out = [];
    if (atClose) { for (let t = 0; t < G; t++) out.push({ t, v: yd[t] }); return out; }
    const base = yd[k];
    for (let t = k; t < G; t++) out.push({ t, v: y[k] + (yd[t] - base) });
    return out;
  });
  let M = 0;
  for (let t = 0; t <= k; t++) M = Math.max(M, Math.abs(y[t]));
  for (const c of cont) for (const p of c) M = Math.max(M, Math.abs(p.v));
  M = Math.max(0.3, M) * 1.12;
  const lo = -M, hi = M;
  const Y = (val) => MT + ((hi - val) / (hi - lo)) * (HM - MT - MB);
  const pal = ['#ff7ab8', '#c084fc', '#5ad1a8', '#ff8a8a', '#8ab4ff'];
  let s = '<svg viewBox="0 0 ' + W + ' ' + HM + '" preserveAspectRatio="xMidYMid meet">';
  // 网格
  for (const tv of niceTicks(lo, hi, 4)) {
    s += '<line x1="' + ML + '" y1="' + Y(tv).toFixed(1) + '" x2="' + (W - MR) + '" y2="' + Y(tv).toFixed(1) + '" stroke="' + (Math.abs(tv) < 1e-9 ? '#3a4a66' : '#222d42') + '" stroke-width="1" ' + (Math.abs(tv) < 1e-9 ? 'stroke-dasharray="3 3"' : '') + '/>';
    s += '<text x="' + (ML - 5) + '" y="' + (Y(tv) + 3.5).toFixed(1) + '" fill="#8b9bb5" font-size="10" text-anchor="end">' + tv.toFixed(1) + '%</text>';
  }
  // x 轴时间
  for (const t of [0, 12, 24, 36, 47]) {
    s += '<text x="' + X(t).toFixed(1) + '" y="' + (HM - 3) + '" fill="#8b9bb5" font-size="10" text-anchor="' + (t === 0 ? 'start' : t === 47 ? 'end' : 'middle') + '">' + fmtT(t) + '</text>';
  }
  // 均价线（同花顺黄色均价线：累计成交额 / 累计成交量）
  const vw = DAYS[di].vw || [];
  if (vw.length) {
    const vp = [];
    for (let t = 0; t <= k; t++) vp.push(X(t).toFixed(1) + ',' + Y(vw[t]).toFixed(1));
    s += '<polyline fill="none" stroke="#f5b301" stroke-width="1.6" points="' + vp.join(' ') + '"/>';
  }
  // 相似日之后（虚线）
  cont.forEach((c, idx) => {
    if (!c.length) return;
    s += '<polyline fill="none" stroke="' + pal[idx] + '" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.9" points="' + c.map((p) => X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ') + '"/>';
  });
  // 当日
  const pts = [];
  for (let t = 0; t <= k; t++) pts.push(X(t).toFixed(1) + ',' + Y(y[t]).toFixed(1));
  s += '<polyline fill="none" stroke="#eef2f8" stroke-width="1.9" points="' + pts.join(' ') + '"/>';
  // 当前点
  s += '<line x1="' + X(k) + '" y1="' + MT + '" x2="' + X(k) + '" y2="' + (HM - MB) + '" stroke="#5aaaff" stroke-width="1" stroke-dasharray="3 3" opacity=".7"/>';
  s += '<circle cx="' + X(k).toFixed(1) + '" cy="' + Y(y[k]).toFixed(1) + '" r="3.2" fill="#eef2f8"/>';
  s += '<text x="' + Math.min(W - MR - 2, X(k) + 4).toFixed(1) + '" y="' + (MT + 10) + '" fill="#5aaaff" font-size="10" text-anchor="end" opacity="0.9">' + (opts && opts.nowLabel || '现在') + '</text>';
  s += '</svg>';
  mainEl.innerHTML = s;

  // ---- MACD ----
  const H2 = 76, T2 = 6, B2 = 10;
  // 量程与同花顺分时 MACD 一致：按全天「柱」的最大绝对值对称（同花顺 12-21 轴标 1.88 = max|HIST|）
  let m2 = Math.max(1e-6, DAYS[di].hmx || 0);
  m2 *= 1.05;
  const Y2 = (val) => T2 + ((m2 - val) / (2 * m2)) * (H2 - T2 - B2);
  const zero = Y2(0);
  let s2 = '<svg viewBox="0 0 ' + W + ' ' + H2 + '">';
  s2 += '<line x1="' + ML + '" y1="' + zero.toFixed(1) + '" x2="' + (W - MR) + '" y2="' + zero.toFixed(1) + '" stroke="#3a4a66" stroke-width="1"/>';
  const cw = Math.max(1, ((W - ML - MR) / (G - 1)) * 0.55);
  for (let t = 0; t <= k; t++) {
    const yy = Y2(h[t]);
    s2 += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + Math.min(yy, zero).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.abs(yy - zero).toFixed(1) + '" fill="' + (h[t] >= 0 ? '#ff5a5a' : '#22c55e') + '" opacity=".75"/>';
  }
  for (const [arr, col] of [[df, '#ffb020'], [de, '#c084fc']]) {
    const p = []; for (let t = 0; t <= k; t++) p.push(X(t).toFixed(1) + ',' + Y2(arr[t]).toFixed(1));
    s2 += '<polyline fill="none" stroke="' + col + '" stroke-width="1.5" points="' + p.join(' ') + '"/>';
  }
  s2 += '<text x="' + (ML - 5) + '" y="' + (zero + 3.5) + '" fill="#8b9bb5" font-size="9" text-anchor="end">0</text>';
  s2 += '</svg>';
  macdEl.innerHTML = s2;

  // ---- 量 ----
  const H3 = 58, T3 = 4, B3 = 6;
  let mv = 1e-6; for (let t = 0; t <= k; t++) mv = Math.max(mv, v[t]);
  const Y3 = (val) => T3 + ((mv - val) / mv) * (H3 - T3 - B3);
  let s3 = '<svg viewBox="0 0 ' + W + ' ' + H3 + '">';
  for (let t = 0; t <= k; t++) {
    const up = t === 0 ? y[t] >= 0 : y[t] >= y[t - 1];
    const yy = Y3(v[t]);
    s3 += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + yy.toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + (H3 - B3 - yy).toFixed(1) + '" fill="' + (up ? '#ff5a5a' : '#22c55e') + '" opacity=".7"/>';
  }
  s3 += '<text x="' + (ML - 5) + '" y="' + (T3 + 8) + '" fill="#8b9bb5" font-size="9" text-anchor="end">' + (mv / 1e4).toFixed(0) + '万</text>';
  s3 += '</svg>';
  volEl.innerHTML = s3;
}

// ---------- 页面状态 ----------
const el = (id) => document.getElementById(id);
let curDi = N - 1, curK = 47;
let mini = false; // 缩略图模式（案例卡）

function todaySumHtml(di) {
  const dd = DAYS[di], y = dd.y, v = dd.v, n = y.length;
  const prev = dd.prev;
  const hi = Math.max(...y), lo = Math.min(...y);
  const hiI = y.indexOf(hi), loI = y.indexOf(lo);
  const chg = y[n - 1];
  const amp = hi - lo;
  const pos = amp > 0 ? (chg - lo) / amp * 100 : 50;
  const segs = [[0, 11, '09:35–10:30'], [12, 23, '10:35–11:30'], [24, 35, '13:05–14:00'], [36, 47, '14:05–15:00']];
  const segTxt = segs.map(([a, b, nm]) => { const p0 = a === 0 ? 0 : y[a - 1]; return nm + ' ' + snapPct(y[b] - p0); }).join('；');
  const vol = v.reduce((a, b) => a + b, 0);
  const pv = []; for (let j = Math.max(0, di - 5); j < di; j++) pv.push(DAYS[j].v.reduce((a, b) => a + b, 0));
  const avgPv = pv.length ? pv.reduce((a, b) => a + b, 0) / pv.length : vol;
  const vr = avgPv ? (vol / avgPv) : 1;
  let mv = 0, mi = 0; for (let i = 0; i < n; i++) if (v[i] > mv) { mv = v[i]; mi = i; }
  const w5 = []; for (let j = Math.max(0, di - 4); j <= di; j++) w5.push(fmtDate(DAYS[j].d).slice(5) + ' ' + snapPct(DAYS[j].y[47]));
  const dif = dd.df ? dd.df[n - 1] : 0, de = dd.de ? dd.de[n - 1] : 0, hh = dd.h ? dd.h[n - 1] : 0;
  const up = chg >= 0;
  const L = [];
  L.push('<b>一句话</b>：昨收 ' + prev.toFixed(2) + ' → 收 ' + (prev * (1 + chg / 100)).toFixed(2) + '（<b class="' + (up ? 'up' : 'dn') + '">' + snapPct(chg) + '</b>）；最高 ' + (prev * (1 + hi / 100)).toFixed(2) + '（' + snapPct(hi) + '，' + fmtT(hiI) + '）、最低 ' + (prev * (1 + lo / 100)).toFixed(2) + '（' + snapPct(lo) + '，' + fmtT(loI) + '）；振幅 ' + amp.toFixed(2) + '%。');
  L.push('<b>节奏</b>：' + segTxt + '。');
  L.push('<b>量能</b>：共 ' + (vol / 1e4).toFixed(1) + ' 万股，为前 ' + pv.length + ' 日均量的 <b>' + vr.toFixed(2) + ' 倍</b>；最大量在 ' + fmtT(mi) + '（' + (mv / 1e4).toFixed(0) + ' 万股）。');
  L.push('<b>收盘位置</b>：处于全天振幅的 <b>' + pos.toFixed(0) + '%</b>（0%=最低，100%=最高）；1 分钟 DIF ' + dif.toFixed(2) + ' / DEA ' + de.toFixed(2) + '，柱 ' + (hh >= 0 ? '+' : '') + hh.toFixed(2) + '（' + (hh >= 0 ? '红' : '绿') + '）' + (dif >= 0 ? '，在零轴上方' : '，在零轴下方') + '。');
  L.push('<b>近 5 日</b>：' + w5.join(' / ') + '。');
  return L.map((x) => '<div>' + x + '</div>').join('');
}

// ---------- 反思：这个时点是不是好买点 / 卖点 ----------
function lastRealK(di) {
  if (di === N - 1 && lastLive && lastLive.d === DAYS[di].d && lastLive.slot < G - 1) return lastLive.slot;
  return G - 1;
}
function mktChange(dstr, k) {
  if (typeof MKT5 === 'undefined' || !MKT5) return null;
  const i = MKT5.d.indexOf(dstr);
  if (i < 0) return null;
  const out = {};
  const keys = ['sh', 'all', 'csi2000'];
  for (let q = 0; q < keys.length; q++) {
    const kk = keys[q], a = MKT5[kk] && MKT5[kk][i];
    if (!a) continue;
    const v0 = a[k], v1 = a[47];
    if (v0 && v1) out[kk] = (v1 / v0 - 1) * 100;
  }
  return out;
}
function concDay(di) {
  if (typeof CONC === 'undefined' || !CONC || !CONC.length) return null;
  let s = 0, n = 0, best = null, worst = null;
  for (let q = 0; q < CONC.length; q++) {
    const p = CONC[q].p[di];
    if (p == null || !isFinite(p)) continue;
    s += p; n++;
    if (!best || p > best.p) best = { n: CONC[q].n, p: p };
    if (!worst || p < worst.p) worst = { n: CONC[q].n, p: p };
  }
  if (!n) return null;
  return { n: n, avg: s / n, best: best, worst: worst };
}
function oddsFactors(di, k) {
  const dd = DAYS[di], y = dd.y, df = DIF[di], de = DEA[di], hh = HIST[di], vw = dd.vw || [], v = dd.v;
  const dir = y[k] < 0 ? -1 : 1;
  const F = (typeof LIFT !== 'undefined' && LIFT) ? LIFT[dir < 0 ? 'down' : 'up'] : null;
  if (!F) return [];
  let lo = y[0], hi = y[0];
  for (let t = 0; t <= k; t++) { if (y[t] < lo) lo = y[t]; if (y[t] > hi) hi = y[t]; }
  const newLow = Math.abs(y[k] - lo) < 1e-9, newHigh = Math.abs(y[k] - hi) < 1e-9;
  const falling = k > 0 && y[k] < y[k - 1] - 1e-9, rising = k > 0 && y[k] > y[k - 1] + 1e-9;
  const dfUp = k > 0 && df[k] > df[k - 1] + 1e-9, dfDn = k > 0 && df[k] < df[k - 1] - 1e-9;
  const hUp = k > 0 && hh[k] > hh[k - 1] + 1e-9, hDn = k > 0 && hh[k] < hh[k - 1] - 1e-9;
  let crossUp = false, crossDn = false;
  for (let t = Math.max(1, k - 1); t <= k; t++) { const a0 = df[t - 1] - de[t - 1], a1 = df[t] - de[t]; if (a0 <= 0 && a1 > 0) crossUp = true; if (a0 >= 0 && a1 < 0) crossDn = true; }
  let mn = 1e9, mx = -1e9; for (let t = 0; t <= k; t++) { if (df[t] < mn) mn = df[t]; if (df[t] > mx) mx = df[t]; }
  const divBot = newLow && df[k] > mn + 0.01, divTop = newHigh && df[k] < mx - 0.01;
  const macdBottom = ((newLow || falling) && (dfUp || hUp) && !(hh[k] > 0 && dfUp && rising));
  const macdTop = ((newHigh || rising) && dfDn && hh[k] > 0);
  let vs = 0, vn = 0; for (let t = Math.max(0, k - 2); t <= k; t++) { vs += v[t] || 0; vn++; }
  let bs = 0, bn = 0;
  for (let j = Math.max(0, di - 5); j < di; j++) for (let t = Math.max(0, k - 2); t <= k; t++) { bs += DAYS[j].v[t] || 0; bn++; }
  const vr = bn && bs > 0 ? (vs / vn) / (bs / bn) : 1;
  const out = [];
  const vrName = '放量（量比 ' + vr.toFixed(2) + '）';
  if (dir < 0) {
    out.push({ key: 'macdBottom', name: 'MACD 底背离', hit: macdBottom, lift: F.fac.macdBottom.lift, n: F.fac.macdBottom.n });
    out.push({ key: 'divBot', name: '股价底背离', hit: divBot, lift: F.fac.divBot.lift, n: F.fac.divBot.n });
    out.push({ key: 'crossUp', name: '金叉', hit: crossUp, lift: F.fac.crossUp.lift, n: F.fac.crossUp.n });
  } else {
    out.push({ key: 'macdTop', name: 'MACD 顶背离', hit: macdTop, lift: F.fac.macdTop.lift, n: F.fac.macdTop.n });
    out.push({ key: 'divTop', name: '股价顶背离', hit: divTop, lift: F.fac.divTop.lift, n: F.fac.divTop.n });
    out.push({ key: 'crossDn', name: '死叉', hit: crossDn, lift: F.fac.crossDn.lift, n: F.fac.crossDn.n });
  }
  if (vr >= 1.5) out.push({ key: 'vr15', name: vrName, hit: true, lift: F.fac.vr15.lift, n: F.fac.vr15.n });
  else if (vr >= 1.2) out.push({ key: 'vr12', name: vrName, hit: true, lift: F.fac.vr12.lift, n: F.fac.vr12.n });
  else out.push({ key: 'vr', name: vrName, hit: false, lift: F.fac.vr12.lift, n: F.fac.vr12.n });
  return out;
}
function reviewHtml(di, k) {
  const dd = DAYS[di], y = dd.y, v = dd.v, vw = dd.vw || [];
  const df = DIF[di], de = DEA[di], hh = HIST[di];
  const yk = y[k], prev = dd.prev, price = prev * (1 + yk / 100);
  let hi = yk, lo = yk, hiI = k, loI = k;
  for (let t = 0; t <= k; t++) { if (y[t] > hi) { hi = y[t]; hiI = t; } if (y[t] < lo) { lo = y[t]; loI = t; } }
  const pos = hi > lo ? (yk - lo) / (hi - lo) * 100 : 50;
  const vwap = vw[k] || 0, dvw = yk - vwap;
  let vs = 0, vn = 0; for (let t = Math.max(0, k - 2); t <= k; t++) { vs += v[t] || 0; vn++; }
  const vm = vs / (vn || 1);
  let bs = 0, bn = 0;
  for (let j = Math.max(0, di - 5); j < di; j++) for (let t = Math.max(0, k - 2); t <= k; t++) { bs += DAYS[j].v[t] || 0; bn++; }
  const vr = bn && bs > 0 ? vm / (bs / bn) : 1;
  let cross = null;
  for (let t = k; t >= 1; t--) { const a = df[t - 1] - de[t - 1], c = df[t] - de[t]; if (a <= 0 && c > 0) { cross = { t: t, kind: '金叉' }; break; } if (a >= 0 && c < 0) { cross = { t: t, kind: '死叉' }; break; } }
  const newLow = yk <= lo + 1e-9, newHigh = yk >= hi - 1e-9;
  let divBot = false, divTop = false;
  if (k > 2) { let mn = 1e9, mx = -1e9; for (let t = 0; t <= k; t++) { if (df[t] < mn) mn = df[t]; if (df[t] > mx) mx = df[t]; } if (newLow && df[k] > mn + 0.01) divBot = true; if (newHigh && df[k] < mx - 0.01) divTop = true; }
  const dH = k > 0 ? hh[k] - hh[k - 1] : 0;
  const dir = yk < 0 ? -1 : 1;

  // ---- 反转赔率：历史上「同时间点 + 同方向 + 位置相近」的日子，之后到收盘的分布 ----
  let samp = [], note = '同时间点 · 同方向 · 位置±25pp';
  for (let j = 0; j < di; j++) {
    const yj = DAYS[j].y;
    if ((yj[k] < 0 ? -1 : 1) !== dir) continue;
    let hj = -1e9, lj = 1e9;
    for (let t = 0; t <= k; t++) { if (yj[t] > hj) hj = yj[t]; if (yj[t] < lj) lj = yj[t]; }
    const pj = hj > lj ? (yj[k] - lj) / (hj - lj) * 100 : 50;
    if (Math.abs(pj - pos) > 25) continue;
    samp.push(yj[47] - yj[k]);
  }
  if (samp.length < 8) {
    samp = []; note = '同时间点 · 同方向（样本少，放宽位置）';
    for (let j = 0; j < di; j++) { const yj = DAYS[j].y; if ((yj[k] < 0 ? -1 : 1) !== dir) continue; samp.push(yj[47] - yj[k]); }
  }
  if (samp.length < 8) {
    samp = []; note = '同时间点（样本少，不分方向）';
    for (let j = 0; j < di; j++) samp.push(DAYS[j].y[47] - DAYS[j].y[k]);
  }
  const n = samp.length;
  let upN = 0, dnN = 0, upS = 0, dnS = 0, sum = 0;
  for (let i = 0; i < n; i++) { const r = samp[i]; sum += r; if (r > 0) { upN++; upS += r; } else if (r < 0) { dnN++; dnS += -r; } }
  const pUp = n ? upN / n : 0, pDn = n ? dnN / n : 0;
  const avgUp = upN ? upS / upN : 0, avgDn = dnN ? dnS / dnN : 0;
  const mean = n ? sum / n : 0;
  let sd = 0; for (let i = 0; i < n; i++) sd += (samp[i] - mean) * (samp[i] - mean); sd = n ? Math.sqrt(sd / n) : 0;
  const oddsUp = (pDn * avgDn) > 0 ? (pUp * avgUp) / (pDn * avgDn) : 0;
  const oddsRev = dir < 0 ? oddsUp : (pUp * avgUp > 0 ? (pDn * avgDn) / (pUp * avgUp) : 0);
  const revName = dir < 0 ? '向上反转' : '向下反转';
  const revWinN = dir < 0 ? upN : dnN, revLoseN = dir < 0 ? dnN : upN;
  const revWinAvg = dir < 0 ? avgUp : avgDn, revLoseAvg = dir < 0 ? avgDn : avgUp;
  let revVerdict, revTone;
  if (oddsRev >= 1.5) { revVerdict = '赔率划算 · 可以博' + revName; revTone = 'b-opp'; }
  else if (oddsRev <= 0.7) { revVerdict = '赔率不划算 · 不建议博' + revName; revTone = 'b-risk'; }
  else { revVerdict = '赔率一般 · 两边都没便宜可占'; revTone = 'b-neu'; }

  let h = '<div style="font-size:14px;font-weight:700">复盘反思 · 只看「反转赔率」</div>' +
    '<div class="muted" style="font-size:12px;margin:2px 0 0">' + fmtDate(dd.d) + ' ' + fmtT(k) + ' · 现价 ' + price.toFixed(2) + '（' + snapPct(yk) + '）· 只看到这一刻为止</div>';
  h += '<div class="rv-h">当时处境</div>';
  h += '<div class="rv-line">日内 <b>' + pos.toFixed(0) + '%</b> 位置（0=最低，100=最高）· ' + (dvw >= 0 ? '高于' : '低于') + '均价线 ' + Math.abs(dvw).toFixed(2) + ' 个点（' + (prev * (1 + vwap / 100)).toFixed(2) + '）· 量 ' + vr.toFixed(2) + '×（前 5 日同时段）</div>';
  h += '<div class="rv-line">MACD：DIF ' + df[k].toFixed(2) + ' / DEA ' + de[k].toFixed(2) + ' / 柱 ' + (hh[k] >= 0 ? '+' : '') + hh[k].toFixed(2) + '（' + (hh[k] >= 0 ? '红' : '绿') + '柱' + (dH > 0 ? '放大' : '缩短') + '）· ' + (df[k] >= 0 ? '零轴上方' : '零轴下方') + (cross ? ' · 最近 ' + cross.kind + ' ' + fmtT(cross.t) : '') + (divBot ? ' · 底背离' : '') + (divTop ? ' · 顶背离' : '') + '</div>';

  h += '<div class="rv-h">反转赔率（基础）</div>';
  if (k >= G - 1) {
    h += '<div class="rv-line muted">已收盘：这一刻之后没有盘中走势，反转赔率不适用（看下面的「马后炮」）。</div>';
  } else if (n) {
    h += '<div class="rv-line">历史同类样本 <b>n=' + n + '</b> 天（' + note + '）；今日至今' + (dirname2(dir) ) + ' ' + snapPct(yk) + '</div>';
    h += '<div class="rv-line">之后到收盘：<b>' + revName + ' ' + revWinN + ' 天（' + (revWinN / n * 100).toFixed(0) + '%）平均幅度 ' + revWinAvg.toFixed(2) + '%</b>　｜　<b>' + (dir < 0 ? '继续跌' : '继续涨') + ' ' + revLoseN + ' 天（' + (revLoseN / n * 100).toFixed(0) + '%）平均幅度 ' + revLoseAvg.toFixed(2) + '%</b></div>';
    h += '<div class="rv-score"><span>基础赔率 <b>' + oddsRev.toFixed(2) + ' : 1</b></span><span>期望 <b>' + (mean >= 0 ? '+' : '') + mean.toFixed(2) + ' 个点</b></span><span>基础分 <b>' + Math.min(100, Math.round(50 * oddsRev)) + '</b></span></div>';
    h += '<div class="rv-li muted">赔率 = 胜率 × 平均盈利幅度 ÷ 败率 × 平均亏损幅度；>1.5 才算划算，1 附近是白忙。只算「反转」这一件事，不猜方向。</div>';
    if (typeof LIFT !== 'undefined' && LIFT) {
      const fl = oddsFactors(di, k);
      let odC = oddsRev, scC = Math.min(100, Math.round(50 * odC));
      h += '<div class="rv-h">复合赔率分（递进）</div>';
      h += '<div class="rv-line">基础 <b>' + scC + ' 分</b>（' + odC.toFixed(2) + ' : 1）· 下面命中一个因子就乘一次它在同方向历史里的提升倍数</div>';
      for (let iF = 0; iF < fl.length; iF++) {
        const f = fl[iF];
        if (f.hit) { odC *= f.lift; scC = Math.min(100, Math.round(50 * odC)); h += '<div class="rv-line">✓ ' + f.name + ' <b>×' + f.lift.toFixed(2) + '</b> → <b>' + scC + ' 分</b> <span class="muted">（命中过 ' + f.n + ' 天）</span></div>'; }
        else h += '<div class="rv-line muted">· ' + f.name + ' 未出现（若出现 ×' + f.lift.toFixed(2) + '）</div>';
      }
      const finTxt = odC >= 1.5 ? '赔率划算 · 可以博' + revName : (odC <= 0.7 ? '赔率不划算 · 别博' + revName : '赔率一般 · 两边都没便宜可占');
      h += '<div class="rv-score"><span>复合赔率 <b>' + odC.toFixed(2) + ' : 1</b></span><span>复合分 <b>' + scC + ' 分</b></span><span class="badge ' + (odC >= 1.5 ? 'b-opp' : odC <= 0.7 ? 'b-risk' : 'b-neu') + '">' + finTxt + '</span></div>';
      h += '<div class="rv-li muted">提升倍数取同方向全部历史时点（买点 ' + LIFT.down.base.n + ' / 卖点 ' + LIFT.up.base.n + ' 个）：MACD 底背离 ×' + LIFT.down.fac.macdBottom.lift.toFixed(2) + '、股价底背离 ×' + LIFT.down.fac.divBot.lift.toFixed(2) + '、金叉 ×' + LIFT.down.fac.crossUp.lift.toFixed(2) + '、放量 ×' + LIFT.down.fac.vr12.lift.toFixed(2) + '/' + LIFT.down.fac.vr15.lift.toFixed(2) + '。因子不独立，连乘只是近似。</div>';
    }
  } else {
    h += '<div class="rv-line muted">这一天之前没有同时间点的历史样本。</div>';
  }

  h += '<div class="rv-h">马后炮 · 之后怎么走 + 为什么</div>';
  const lim = lastRealK(di);
  if (lim > k) {
    const r = y[lim] - yk;
    let fhi = yk, flo = yk;
    for (let t = k; t <= lim; t++) { if (y[t] > fhi) fhi = y[t]; if (y[t] < flo) flo = y[t]; }
    const afterTxt = lim === G - 1 ? '到收盘' : '到最新 ' + fmtT(lim);
    h += '<div class="rv-line"><b>' + afterTxt + '：' + snapPct(r) + '</b>（期间最高 ' + snapPct(fhi - yk) + '、最低 ' + snapPct(flo - yk) + '）</div>';
    if (n) {
      let le = 0; for (let i = 0; i < n; i++) if (samp[i] <= r) le++;
      const pctile = Math.round(le / n * 100);
      const z = sd > 0 ? (r - mean) / sd : 0;
      let ej;
      if (Math.abs(z) < 0.8) ej = '在同类样本的常态范围里（预期之内）';
      else if (z <= -0.8) ej = '比 ' + pctile + '% 的同类样本更差 → 偏弱超预期';
      else ej = '比 ' + pctile + '% 的同类样本更强 → 偏强超预期';
      h += '<div class="rv-line muted">同类样本均值 ' + snapPct(mean) + '、标准差 ' + sd.toFixed(2) + '；实际落在第 ' + pctile + ' 百分位（z=' + z.toFixed(1) + '）→ ' + ej + '</div>';
    }
    // ---- 归因：大盘 / 板块 / 量能 ----
    const mc = mktChange(dd.d, k);
    const cw = concDay(di);
    if (mc) {
      const mk = [];
      if (mc.sh != null) mk.push('上证 ' + snapPct(mc.sh));
      if (mc.all != null) mk.push('全A ' + snapPct(mc.all));
      if (mc.csi2000 != null) mk.push('中证2000 ' + snapPct(mc.csi2000));
      h += '<div class="rv-line">大盘同期（' + fmtT(k) + '→' + (lim === G - 1 ? '收盘' : '最新') + '）：' + mk.join('、') + '</div>';
    } else {
      h += '<div class="rv-line muted">大盘：该日无分时指数数据（trends-m5 只覆盖近 45 个交易日）。</div>';
    }
    if (cw) {
      h += '<div class="rv-line">板块：寒武纪所属 ' + cw.n + ' 个概念当日平均 <b>' + snapPct(cw.avg) + '</b>（最强 ' + cw.best.n + ' ' + snapPct(cw.best.p) + ' · 最弱 ' + cw.worst.n + ' ' + snapPct(cw.worst.p) + '）</div>';
    } else {
      h += '<div class="rv-line muted">板块：该日无概念涨跌数据。</div>';
    }
    let dvol = 0; for (let t = 0; t <= lim; t++) dvol += v[t] || 0;
    let pvv = 0, pvn = 0;
    for (let j = Math.max(0, di - 5); j < di; j++) for (let t = 0; t <= lim; t++) { pvv += DAYS[j].v[t] || 0; pvn++; }
    const pdays = Math.max(1, di - Math.max(0, di - 5));
    const dayVr = pvv > 0 ? dvol / (pvv / pdays) : 1;
    let amtNote = '';
    const amt = AMT[dd.d];
    if (amt != null) {
      const prevAmt = di > 0 ? AMT[DAYS[di - 1].d] : null;
      amtNote = '；两市成交额 ' + (amt / 10000).toFixed(2) + ' 万亿' + (prevAmt ? '（较前日 ' + (amt - prevAmt >= 0 ? '+' : '') + (amt - prevAmt).toFixed(0) + ' 亿，' + (amt < prevAmt - 500 ? '缩量' : amt > prevAmt + 500 ? '放量' : '量能持平') + '）' : '');
    }
    h += '<div class="rv-line">量能：个股 ' + dayVr.toFixed(2) + '×（今日量 ÷ 前 5 日均量）' + amtNote + '</div>';
    const mktRef = mc ? (mc.all != null ? mc.all : (mc.sh != null ? mc.sh : null)) : null;
    let main = '个股自身走弱（大盘、板块都没怎么跌 → 分歧）';
    if (r > 0) main = '个股自身走强（大盘、板块没怎么涨 → 独立行情）';
    if (mktRef != null && mktRef <= -0.45 && Math.abs(mktRef) >= Math.abs(r) * 0.4) main = '大盘拖累为主';
    else if (cw && cw.avg <= -0.45 && r < 0) main = '板块拖累为主';
    const flags = [];
    if (mktRef != null && mktRef <= -0.45) flags.push('大盘弱（全A ' + snapPct(mktRef) + '）');
    if (cw && cw.avg <= -0.45) flags.push('板块弱（均 ' + snapPct(cw.avg) + '）');
    if (dayVr < 0.8) flags.push('缩量（' + dayVr.toFixed(2) + '×）');
    if (flags.length) main += '　·　' + flags.join('、');
    h += '<div class="rv-line"><b>归因：</b>' + main + '</div>';
  } else if (k >= G - 1) {
    h += '<div class="rv-line muted">这是收盘那一刻：之后没有盘中数据了。</div>';
  } else {
    h += '<div class="rv-line muted">还在盘中：之后的走势还没出来，归因要等收盘（或后面的时间）。</div>';
  }

  const lim2 = Math.max(0, lim);
  let dhi = y[0], dlo = y[0], dhiI = 0, dloI = 0;
  for (let t = 0; t <= lim2; t++) { if (y[t] > dhi) { dhi = y[t]; dhiI = t; } if (y[t] < dlo) { dlo = y[t]; dloI = t; } }
  let dv = 0; for (let t = 0; t <= lim2; t++) dv += v[t] || 0;
  let pvv2 = 0;
  for (let j = Math.max(0, di - 5); j < di; j++) for (let t = 0; t <= lim2; t++) pvv2 += DAYS[j].v[t] || 0;
  const pdays2 = Math.max(1, di - Math.max(0, di - 5));
  const dayVr2 = pvv2 > 0 ? dv / (pvv2 / pdays2) : 1;
  const amp = dhi - dlo;
  const posEnd = amp > 0 ? (y[lim2] - dlo) / amp * 100 : 50;
  h += '<div class="rv-foot">' + (lim === G - 1 ? '全天' : '至今') + '：昨收 ' + prev.toFixed(2) + ' → ' + (prev * (1 + y[lim2] / 100)).toFixed(2) + '（' + snapPct(y[lim2]) + '）；最高 ' + (prev * (1 + dhi / 100)).toFixed(2) + '（' + fmtT(dhiI) + '）、最低 ' + (prev * (1 + dlo / 100)).toFixed(2) + '（' + fmtT(dloI) + '）；振幅 ' + amp.toFixed(2) + '%；量能 ' + (dv / 1e4).toFixed(1) + ' 万股（前 5 日 ' + dayVr2.toFixed(2) + '×）；' + (lim === G - 1 ? '收盘' : '当前') + '位置 ' + posEnd.toFixed(0) + '%。</div>';
  return h;
}
function dirname2(dir) { return dir < 0 ? '下跌' : '上涨'; }
function render() {
  const di = curDi, k = curK;
  const sims = similar(di, k);
  const st = diagnose(di, k);
  // 状态卡
  el('stateHead').innerHTML = '<span class="badge ' + (st.tone === 'risk' ? 'b-risk' : st.tone === 'opp' ? 'b-opp' : 'b-neu') + '">' + st.tag + '</span>' +
    (st.cross ? '<span class="badge b-neu">' + st.cross + '</span>' : '');
  el('timeLabel').textContent = fmtT(k) + ' · ' + (DAYS[di].prev * (1 + DAYS[di].y[k] / 100)).toFixed(2) + '（' + snapPct(DAYS[di].y[k]) + '）';
  el('stateTitle').textContent = '【' + st.title + '】';
  el('stateWhat').textContent = st.what;
  el('stateWhy').innerHTML = '<b>为什么会这样：</b>' + st.why;
  el('stateMore').innerHTML = '<b>接下来看什么：</b>' + st.more;
  if (el('todaySum')) el('todaySum').innerHTML = reviewHtml(di, k);
  if (!window.__kDrag && typeof renderCases === 'function') renderCases();
  // 图
  drawDay(el('mainChart'), el('macdChart'), el('volChart'), di, k, sims, { nowLabel: k < 47 ? fmtT(k) : '收盘' });
  el('kText').textContent = fmtT(k);
  el('nowMark').textContent = k < 47 ? '（时点 ' + fmtT(k) + ' 之前 48 根中只用前 ' + (k + 1) + ' 根）' : (DAYS[di].d === DAYS[N - 1].d ? '（今日收盘）' : '（历史日回放）');
  const atClose0 = k >= G - 1;
  el('legendDash').textContent = atClose0 ? '最像今天的 5 天全天走势（虚线 · 对照）' : '相似日的之后（5 条 · 虚线）';
  el('simhint').textContent = sims.length ? (atClose0 ? '（已收盘：虚线为最像今天的 5 天全天走势，供对照；拖时点可回看当时之后的走势）' : '（往前找最像的 5 天，虚线是它们在这之后的走势）') : '';
  // 汇总 + 表（次日 / 后 5 日，来自日 K）
  const after = sims.map((s) => afterSim(s.j)).filter(Boolean);
  const n = after.length;
  if (n) {
    const ups = after.filter((x) => x.t1 > 0).length;
    const avg = after.reduce((a, x) => a + x.t1, 0) / n;
    const worst = Math.min(...after.map((x) => x.t1)), best = Math.max(...after.map((x) => x.t1));
    const avg5 = after.reduce((a, x) => a + x.t5, 0) / n;
    let tone = 'b-neu', verdict = '分歧较大';
    if (ups >= 4) { tone = 'b-opp'; verdict = '偏机会'; }
    else if (ups <= 1) { tone = 'b-risk'; verdict = '偏风险'; }
    el('simSummary').innerHTML = '5 个相似日的<b>次日</b>：<b>' + ups + ' 个</b>涨、<b>' + (n - ups) + ' 个</b>跌；平均 ' + snapPct(avg) + '（最好 ' + snapPct(best) + '，最差 ' + snapPct(worst) + '）；<b>后 5 日</b>平均 ' + snapPct(avg5) + ' → <span class="badge ' + tone + '">' + verdict + '</span>';
    el('simRows').innerHTML = after.map((x) => '<tr><td>' + fmtDate(x.d) + '</td><td class="' + (x.t1 >= 0 ? 'pos' : 'neg') + '">' + snapPct(x.t1) + '</td><td class="' + (x.t5 >= 0 ? 'pos' : 'neg') + '">' + snapPct(x.t5) + '</td><td class="' + (x.h5 >= 0 ? 'pos' : 'neg') + '">' + snapPct(x.h5) + '</td><td class="' + (x.l5 >= 0 ? 'pos' : 'neg') + '">' + snapPct(x.l5) + '</td></tr>').join('');
  } else {
    el('simSummary').textContent = '这一天之前没有历史样本可比较。';
    el('simRows').innerHTML = '';
  }
  if (typeof syncSwHeight === 'function') syncSwHeight();
  // 状态卡标题时点
}
function snapPct(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
function fmtDate(d) { return d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8); }

// ---------- 三块滑卡（今日走势总结 / 相似分时 / 次日与之后） ----------
let swIdx = 1;
function syncSwHeight() {
  const b = el('swBody'), p = el('pane' + swIdx);
  if (b && p) b.style.height = p.offsetHeight + 'px';
}
function setSw(i) {
  swIdx = Math.max(0, Math.min(2, i));
  el('swTrack').style.transform = 'translateX(' + (-swIdx * 100) + '%)';
  document.querySelectorAll('.swb').forEach((b) => b.classList.toggle('on', +b.dataset.i === swIdx));
  document.querySelectorAll('#swDots i').forEach((d) => d.classList.toggle('on', +d.dataset.i === swIdx));
  syncSwHeight();
}
document.querySelectorAll('.swb').forEach((b) => b.addEventListener('click', () => setSw(+b.dataset.i)));
document.querySelectorAll('#swDots i').forEach((d) => d.addEventListener('click', () => setSw(+d.dataset.i)));
(function () {
  const body = el('swBody');
  let sx = 0, sy = 0, live = false, mx = 0, mdown = false;
  body.addEventListener('touchstart', (e) => { if (e.target.closest('input,select,button')) { live = false; return; } live = true; sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  body.addEventListener('touchend', (e) => {
    if (!live) return; live = false;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) setSw(swIdx + (dx < 0 ? 1 : -1));
  }, { passive: true });
  body.addEventListener('mousedown', (e) => { if (e.target.closest('input,select,button')) return; mdown = true; mx = e.clientX; });
  window.addEventListener('mouseup', (e) => { if (!mdown) return; mdown = false; const dx = e.clientX - mx; if (Math.abs(dx) > 45) setSw(swIdx + (dx < 0 ? 1 : -1)); });
  window.addEventListener('resize', syncSwHeight);
  window.addEventListener('load', syncSwHeight);
  try { new MutationObserver(syncSwHeight).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}
})();

// 日期下拉
const sel = el('daySel');
function fillDaySel(keep) {
  sel.innerHTML = '';
  for (let i = N - 1; i >= 0; i--) { const o = document.createElement('option'); o.value = i; o.textContent = fmtDate(DAYS[i].d) + (i === N - 1 ? '（今日）' : ''); sel.appendChild(o); }
  sel.value = keep != null ? keep : N - 1;
}
fillDaySel();
sel.addEventListener('change', () => { curDi = +sel.value; curK = 47; el('kSlider').value = 47; render(); });
el('kSlider').addEventListener('input', () => { window.__kDrag = true; curK = +el('kSlider').value; render(); });
el('kSlider').addEventListener('change', () => { window.__kDrag = false; if (typeof renderCases === 'function') renderCases(); if (typeof syncSwHeight === 'function') syncSwHeight(); });

// ---------- 盘中实时：新浪 5 分钟 JSONP（与归档同源，数据口径一致） ----------
// http://quotes.sina.cn/cn/api/jsonp_v2.php/<cb>/CN_MarketDataService.getKLineData?symbol=sh688256&scale=5&datalen=60
let liveSeq = 0, liveBusy = false, lastLive = null;
function sinaJsonp(cb, scale, datalen) {
  const name = 'sinaK' + (++liveSeq);
  let done = false;
  const finish = () => { if (done) return; done = true; try { delete window[name]; } catch (e) {} if (s && s.parentNode) s.parentNode.removeChild(s); };
  const s = document.createElement('script');
  window[name] = function (arr) { finish(); cb(arr); };
  s.src = 'https://quotes.sina.cn/cn/api/jsonp_v2.php/' + name + '/CN_MarketDataService.getKLineData?symbol=sh688256&scale=' + (scale || 5) + '&ma=no&datalen=' + (datalen || 60) + '&_=' + Date.now();
  s.onerror = function () { finish(); cb(null); };
  document.head.appendChild(s);
  setTimeout(function () { if (!done) { finish(); cb(null); } }, 9000);
}
function mergeLive(arr) {
  if (!Array.isArray(arr) || !arr.length) return;
  // 按日分组 → 48 槽
  const byDay = {};
  for (const b of arr) {
    const d = String(b.day || '').slice(0, 10).replace(/-/g, '');
    const hhmm = String(b.day || '').slice(11, 16).replace(':', '');
    const ti = TIMES.indexOf(hhmm);
    if (ti < 0 || !isFinite(+b.close)) continue;
    (byDay[d] = byDay[d] || {})[ti] = { c: +b.close, v: +b.volume || 0, h: +b.high || +b.close, l: +b.low || +b.close };
  }
  const dates = Object.keys(byDay).sort();
  if (!dates.length) return;
  const lastD = dates[dates.length - 1];
  const dayObj = byDay[lastD];
  const slots = Object.keys(dayObj).map(Number).sort((a, b) => a - b);
  if (!slots.length) return;
  const lastSlot = slots[slots.length - 1];
  lastLive = { slot: lastSlot, d: lastD };
  const idx = DAYS.findIndex((x) => x.d === lastD);
  let prev;
  if (idx >= 0) prev = DAYS[idx].prev;
  else { const p = DAYS[DAYS.length - 1]; prev = +(p.prev * (1 + p.y[G - 1] / 100)).toFixed(4); }
  if (!(prev > 0)) return;
  const y = new Array(G).fill(0), v = new Array(G).fill(0), hiA = new Array(G).fill(0), loA = new Array(G).fill(0);
  let any = false;
  for (let i = 0; i < G; i++) {
    if (dayObj[i]) { y[i] = +(((dayObj[i].c / prev) - 1) * 100).toFixed(3); hiA[i] = +(((dayObj[i].h / prev) - 1) * 100).toFixed(3); loA[i] = +(((dayObj[i].l / prev) - 1) * 100).toFixed(3); v[i] = Math.round(dayObj[i].v); any = true; }
    else if (i > 0) { y[i] = y[i - 1]; hiA[i] = loA[i] = y[i]; v[i] = 0; }
  }
  if (!any) return;
  const isNew = idx < 0;
  const todayStr = bjDayStr();
  if (isNew) {
    if (lastD < DAYS[DAYS.length - 1].d) return;
    DAYS.push({ d: lastD, prev, y, v, hi: hiA, lo: loA, vw: vwapSeries(y, hiA, loA, v) });
  } else {
    const cur = DAYS[idx];
    // 不改历史：只更新最新一天，且只在数据变多/变新时重画
    if (idx !== N - 1) return;
    if (cur.y.join() === y.join() && cur.v.join() === v.join() && (cur.hi || []).join() === hiA.join() && (cur.lo || []).join() === loA.join()) {
      if (idx === N - 1 && curDi === N - 1) { liveTagText(lastSlot, lastD); }
      return;
    }
    cur.y = y; cur.v = v; cur.hi = hiA; cur.lo = loA; cur.vw = vwapSeries(y, hiA, loA, v);
    delete cur.df; delete cur.de; delete cur.h; // 实时变动 → 按 5 分钟插值重算
  }
  calcMacd();
  if (isNew) fillDaySel();
  const wasLatest = curDi === N - 1;
  curDi = N - 1;
  if (wasLatest || isNew) { curK = Math.min(G - 1, lastSlot); el('kSlider').value = curK; }
  liveTagText(lastSlot, lastD);
  render();
}
function mergeLiveM1(arr) {
  if (!Array.isArray(arr) || arr.length < 20) return;
  const today = bjDayStr();
  const rows = arr.filter(function (b) { return String(b.day || '').slice(0, 10).replace(/-/g, '') === today && isFinite(+b.close); });
  if (rows.length < 30) return;
  const c = rows.map(function (b) { return +b.close; });
  const tt = rows.map(function (b) { return String(b.day || '').slice(11, 16).replace(':', ''); });
  const m = macdFromMinute(c);
  const idxs = TIMES.map(function (slot) { let j = 0; for (let q = 0; q < tt.length; q++) { if (tt[q] <= slot) j = q; else break; } return j; });
  const last = DAYS[N - 1];
  if (!last || last.d !== today) return;
  last.df = idxs.map(function (j) { return +m.dif[j].toFixed(2); });
  last.de = idxs.map(function (j) { return +m.dea[j].toFixed(2); });
  last.h = idxs.map(function (j) { return +m.h[j].toFixed(2); });
  let hm = 1e-6, mm = 1e-6;
  for (let j = 0; j < m.h.length; j++) { hm = Math.max(hm, Math.abs(m.h[j])); mm = Math.max(mm, Math.abs(m.dif[j]), Math.abs(m.dea[j])); }
  last.hmx = +hm.toFixed(2); last.msc = +mm.toFixed(2); last.m1 = 'real';
  DIF[N - 1] = last.df; DEA[N - 1] = last.de; HIST[N - 1] = last.h;
  render();
}
function bjParts() {
  const t = new Date(Date.now() + 8 * 3600 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes() };
}
function bjDayStr() { const p = bjParts(); return '' + p.y + (p.m < 10 ? '0' : '') + p.m + (p.d < 10 ? '0' : '') + p.d; }
function liveTagText(lastSlot, lastD) {
  const p = bjParts();
  const hm = p.hh * 60 + p.mm;
  const inSession = (hm >= 9 * 60 + 30 && hm <= 11 * 60 + 30) || (hm >= 13 * 60 && hm <= 15 * 60 + 5);
  const elT = el('liveTag'); if (!elT) return;
  if (lastD === bjDayStr() && inSession && lastSlot < G - 1) elT.textContent = ' · 实时 ' + fmtT(lastSlot);
  else elT.textContent = ' · 已收盘';
}
function liveTick() {
  if (liveBusy) return;
  liveBusy = true;
  sinaJsonp(function (arr) { liveBusy = false; if (arr) { try { mergeLive(arr); } catch (e) {} } sinaJsonp(function (a1) { if (a1) { try { mergeLiveM1(a1); } catch (e) {} } }, 1, 300); });
  setTimeout(function () { liveBusy = false; }, 10000);
}
liveTick();
setInterval(function () {
  const p = bjParts(); const hm = p.hh * 60 + p.mm;
  const inSession = (hm >= 9 * 60 + 30 && hm <= 11 * 60 + 35) || (hm >= 12 * 60 + 55 && hm <= 15 * 60 + 10);
  if (inSession) liveTick();
}, 5 * 60 * 1000);
document.addEventListener('visibilitychange', function () { if (!document.hidden) liveTick(); });

// 时点行的刷新键：立刻拉一次新浪 5 分钟；开盘时间（9:30–11:30 / 13:00–15:00）自动把时点跳到最新一根
function isTradingNow() {
  const p = bjParts(), hm = p.hh * 60 + p.mm, wd = new Date(Date.now() + 8 * 3600 * 1000).getUTCDay();
  if (wd === 0 || wd === 6) return false;
  return (hm >= 9 * 60 + 30 && hm <= 11 * 60 + 32) || (hm >= 13 * 60 && hm <= 15 * 60 + 1);
}
function kRefresh() {
  const btn = el('kRef'); if (!btn || liveBusy) return;
  liveBusy = true; btn.classList.add('busy');
  let done = false;
  const finish = function () { if (done) return; done = true; liveBusy = false; btn.classList.remove('busy'); };
  setTimeout(function () { finish(); }, 12000);
  sinaJsonp(function (arr) {
    finish();
    if (!arr) { btn.classList.add('ok'); btn.title = '刷新失败，稍后再试'; setTimeout(function () { btn.classList.remove('ok'); }, 1500); return; }
    try { mergeLive(arr); } catch (e) {}
    sinaJsonp(function (a1) { if (a1) { try { mergeLiveM1(a1); } catch (e) {} } }, 1, 300);
    if (isTradingNow() && lastLive && lastLive.d === bjDayStr()) {
      curDi = N - 1;
      curK = Math.max(0, Math.min(G - 1, lastLive.slot));
      el('kSlider').value = curK;
      if (typeof swIdx !== 'undefined' && swIdx !== 1 && typeof setSw === 'function') setSw(1);
      render();
    } else {
      render();
    }
    btn.classList.add('ok'); btn.title = '已刷新 ' + fmt2(new Date(Date.now() + 8 * 3600 * 1000).getUTCHours()) + ':' + fmt2(new Date(Date.now() + 8 * 3600 * 1000).getUTCMinutes());
    setTimeout(function () { btn.classList.remove('ok'); }, 1200);
  });
}
function fmt2(n) { return (n < 10 ? '0' : '') + n; }
el('kRef').addEventListener('click', kRefresh);


// 经典案例：一排一张（分时 + 1 分钟 MACD 大图）；点开看该案例的「一句话总结 + 分时 + 日K + MACD」
function caseChartSvg(di, k, big) {
  const y = DAYS[di].y;
  const W = big ? 420 : 320, H = big ? 165 : 104, ML = 6, MR = 6, MT = 10, MB = 20;
  const smin = Math.min(0, ...y), smax = Math.max(0, ...y);
  const X = (t) => ML + t * (W - ML - MR) / 47;
  const Y = (v) => MT + (smax - v) / (smax - smin || 1) * (H - MT - MB);
  let o = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet">';
  o += '<line x1="' + ML + '" y1="' + Y(0).toFixed(1) + '" x2="' + (W - MR) + '" y2="' + Y(0).toFixed(1) + '" stroke="#3a4a66" stroke-width="1"/>';
  const pts = []; for (let t = 0; t < 48; t++) pts.push(X(t).toFixed(1) + ',' + Y(y[t]).toFixed(1));
  o += '<polyline fill="none" stroke="#5aaaff" stroke-width="' + (big ? 2 : 1.8) + '" points="' + pts.join(' ') + '"/>';
  o += '<line x1="' + X(k).toFixed(1) + '" y1="' + MT + '" x2="' + X(k).toFixed(1) + '" y2="' + (H - MB) + '" stroke="#ffb020" stroke-width="1.2" stroke-dasharray="4 3"/>';
  o += '<text x="' + Math.min(X(k) + 4, W - 34).toFixed(1) + '" y="' + (MT + 10) + '" fill="#ffb020" font-size="10">' + fmtT(k) + '</text>';
  for (const t of [0, 12, 24, 36, 47]) o += '<text x="' + X(t).toFixed(1) + '" y="' + (H - 4) + '" fill="#8b9bb5" font-size="10" text-anchor="' + (t === 0 ? 'start' : t === 47 ? 'end' : 'middle') + '">' + fmtT(t) + '</text>';
  o += '<text x="' + (ML + 2) + '" y="' + (Y(0) - 3).toFixed(1) + '" fill="#8b9bb5" font-size="9">0%</text>';
  return o + '</svg>';
}
function caseMacdSvg(di, k, big) {
  const df = DIF[di], de = DEA[di], h = HIST[di];
  const W = big ? 420 : 320, H = big ? 92 : 64, MT = 8, MB = 12;
  const m = Math.max(1e-6, DAYS[di].hmx || 0) * 1.05;
  const X = (t) => 6 + t * (W - 12) / 47;
  const Y = (v) => MT + ((m - v) / (2 * m)) * (H - MT - MB);
  const zero = Y(0);
  let o = '<svg viewBox="0 0 ' + W + ' ' + H + '">';
  o += '<line x1="6" y1="' + zero.toFixed(1) + '" x2="' + (W - 6) + '" y2="' + zero.toFixed(1) + '" stroke="#3a4a66" stroke-width="1"/>';
  const cw = Math.max(1.2, (W - 12) / 47 * 0.52);
  for (let t = 0; t < 48; t++) { const yy = Y(h[t]); o += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + Math.min(yy, zero).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.abs(yy - zero).toFixed(1) + '" fill="' + (h[t] >= 0 ? '#ff5a5a' : '#22c55e') + '" opacity=".75"/>'; }
  for (const [arr, col] of [[df, '#ffb020'], [de, '#c084fc']]) { const p = []; for (let t = 0; t < 48; t++) p.push(X(t).toFixed(1) + ',' + Y(arr[t]).toFixed(1)); o += '<polyline fill="none" stroke="' + col + '" stroke-width="' + (big ? 1.6 : 1.4) + '" points="' + p.join(' ') + '"/>'; }
  o += '<line x1="' + X(k).toFixed(1) + '" y1="2" x2="' + X(k).toFixed(1) + '" y2="' + (H - 2) + '" stroke="#ffb020" stroke-width="1" stroke-dasharray="4 3"/>';
  o += '<text x="' + (W - 4) + '" y="' + (MT + 8) + '" fill="#8b9bb5" font-size="9" text-anchor="end">±' + m.toFixed(1) + '</text>';
  return o + '</svg>';
}
function klineSvg(di) {
  const d = DAYS[di].d;
  if (!KL.length) return '';
  let idx = -1; for (let j = 0; j < KL.length; j++) if (KL[j].d === d) idx = j;
  if (idx < 0) return '';
  const a = Math.max(0, idx - 24), b = Math.min(KL.length - 1, idx + 4);
  const seg = KL.slice(a, b + 1);
  const W = 420, H = 128, MT = 8, MB = 18, ML = 6, MR = 46;
  const hi = Math.max(...seg.map((x) => x.h)), lo = Math.min(...seg.map((x) => x.l));
  const Y = (v) => MT + (hi - v) / (hi - lo || 1) * (H - MT - MB);
  const step = (W - ML - MR) / seg.length;
  const bw = Math.max(1.5, step * 0.55);
  let o = '<svg viewBox="0 0 ' + W + ' ' + H + '">';
  seg.forEach((x, i) => {
    const cx = ML + step * i + step / 2;
    const col = x.c >= x.o ? '#ff5a5a' : '#22c55e';
    if (a + i === idx) o += '<rect x="' + (ML + step * i).toFixed(1) + '" y="0" width="' + step.toFixed(1) + '" height="' + H + '" fill="#5aaaff" opacity=".12"/>';
    o += '<line x1="' + cx.toFixed(1) + '" y1="' + Y(x.h).toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + Y(x.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>';
    const y1 = Y(Math.max(x.o, x.c)), y2 = Y(Math.min(x.o, x.c));
    o += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + col + '"/>';
  });
  const last = seg[seg.length - 1];
  o += '<line x1="' + ML + '" y1="' + Y(last.c).toFixed(1) + '" x2="' + (W - MR) + '" y2="' + Y(last.c).toFixed(1) + '" stroke="#3a4a66" stroke-width=".8" stroke-dasharray="3 3"/>';
  o += '<text x="' + (W - 4) + '" y="' + (Y(last.c) + 3).toFixed(1) + '" fill="#8b9bb5" font-size="9" text-anchor="end">' + last.c.toFixed(2) + '</text>';
  seg.forEach((x, i) => { if (i % 6 === 0 || i === seg.length - 1) o += '<text x="' + (ML + step * i + step / 2).toFixed(1) + '" y="' + (H - 4) + '" fill="#8b9bb5" font-size="9" text-anchor="middle">' + x.d.slice(4, 6) + '/' + x.d.slice(6) + '</text>'; });
  return o + '</svg>';
}
let _caseSig = '';
function caseShapeDist(di, j, k) {
  const a = DAYS[di].y.slice(0, k + 1), b = DAYS[j].y.slice(0, k + 1);
  const za = zs(a), zb = zs(b);
  let sz = 0, sy = 0;
  for (let t = 0; t <= k; t++) { const dz = za[t] - zb[t], dy = a[t] - b[t]; sz += dz * dz; sy += dy * dy; }
  return 0.6 * Math.sqrt(sz / (k + 1)) + 0.2 * Math.sqrt(sy / (k + 1));
}
function renderCases() {
  const arr = CASES.map((c, idx) => ({ idx: idx, d: caseShapeDist(curDi, c.i, curK) })).sort((p, q) => p.d - q.d);
  arr.forEach((x, i) => { x.rank = i; });
  const sig = arr.map((x) => x.idx).join(',');
  if (sig === _caseSig) return;
  _caseSig = sig;
  el('caseGrid').innerHTML = arr.map((o) => {
    const c = CASES[o.idx], idx = o.idx;
    const yd = DAYS[c.i].y;
    const res = snapPct(yd[47]);
    const tag = o.rank === 0 ? '<span class="simtag">最像当前分时</span>' : '';
    return '<div class="case" data-i="' + idx + '"><div class="nm">' + c.name + tag + '</div><div class="dt">' + fmtDate(DAYS[c.i].d) + ' · 当天 ' + res + '</div>' +
      caseChartSvg(c.i, c.k, false) + '<div class="clb">分时</div>' + caseMacdSvg(c.i, c.k, false) + '<div class="clb">MACD(1分钟)</div>' +
      '<div class="res">' + fmtT(c.k) + ' 触发 → 收盘 ' + res + '</div></div>';
  }).join('');
}
renderCases();
function macdBrief(di, k) {
  const df = DIF[di], de = DEA[di], h = HIST[di];
  const kk = Math.max(0, k - 3), k2 = Math.min(47, k + 1);
  const hs = h.slice(kk, k2 + 1).map((x) => (x >= 0 ? '+' : '') + x.toFixed(2)).join(' → ');
  const prev = k > 0 ? h[k - 1] : h[k];
  const grow = Math.abs(h[k]) > Math.abs(prev);
  const rising = grow ? '拉长' : '缩短';
  return '柱：' + hs + '；触发时 DIF ' + df[k].toFixed(2) + '、DEA ' + de[k].toFixed(2) + '（' + (df[k] >= de[k] ? 'DIF 在 DEA 上方' : 'DIF 在 DEA 下方') + '，' + (h[k] >= 0 ? '红柱' : '绿柱') + rising + '）。';
}
function openCase(idx) {
  const c = CASES[idx], dd = DAYS[c.i];
  const difk = dd.df[c.k], dek = dd.de[c.k], hk = dd.h[c.k];
  const kl = klineSvg(c.i);
  let h = '<button class="close" onclick="closeModal()">关闭</button><h3>' + c.name + '</h3>' +
    '<div class="muted">' + fmtDate(dd.d) + ' · 触发时点 ' + fmtT(c.k) + ' · 当天 ' + snapPct(dd.y[47]) + '</div>' +
    '<div class="case-sum"><b>一句话总结：</b>' + c.sum + '</div>' +
    '<div class="clb2">分时 · 当日 48 根 5 分钟（竖线 = 触发时点 ' + fmtT(c.k) + '）</div>' + caseChartSvg(c.i, c.k, true) +
    '<div class="clb2">MACD(12,26,9) · 1 分钟（每日重置）　触发时 DIF ' + difk.toFixed(2) + ' / DEA ' + dek.toFixed(2) + ' / 柱 ' + (hk >= 0 ? '+' : '') + hk.toFixed(2) + '</div>' + caseMacdSvg(c.i, c.k, true);
  if (kl) h += '<div class="clb2">日 K 线 · 近 30 个交易日（高亮 = 案例当天）</div>' + kl;
  h += '<div class="clb2">MACD 总结（1 分钟，12,26,9）</div><div class="state-more">' + macdBrief(c.i, c.k) + '</div>' +
    '<div class="state-what" style="margin:10px 0 4px"><b>过程：</b>' + c.desc + '</div><div class="state-more"><b>教训：</b>' + c.lesson + '</div>';
  el('sheet').innerHTML = h;
  el('modal').classList.add('on');
}
el('caseGrid').addEventListener('click', (e) => {
  const card = e.target.closest('.case'); if (!card) return;
  openCase(+card.dataset.i);
});
function closeModal() { el('modal').classList.remove('on'); }

el('modal').addEventListener('click', (e) => { if (e.target === el('modal')) closeModal(); });

render();
setSw(1);
(function () {
  try {
    var p0 = el('pane0'), oldK = curK, mh = 0;
    for (var i0 = 0; i0 < G; i0++) { el('todaySum').innerHTML = reviewHtml(curDi, i0); var h0 = p0.offsetHeight; if (h0 > mh) mh = h0; }
    el('todaySum').innerHTML = reviewHtml(curDi, oldK);
    p0.style.height = mh + 'px'; p0.style.overflowY = 'auto'; p0.style.overflowX = 'hidden';
    syncSwHeight();
  } catch (e) {}
})();
</script>
</body>
</html>`;

writeFileSync('intuition.html', html);
injectHide('intuition.html');
console.log(`wrote intuition.html ${(html.length / 1024).toFixed(0)} KB, days ${days.length}, cases ${casesIdx.length}`);
