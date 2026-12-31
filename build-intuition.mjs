// 第 5 个页面「盘感」· 寒武纪 688256：相似分时检索 + MACD 状态诊断 + 经典案例库
// 输入 intuition-m5.json → 输出 intuition.html（自包含）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';
import { isTradingDay } from './holidays.mjs';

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

// ---------- 比亚迪：自动案例（按自身历史挑极端日，文案由当日数据生成） ----------
function autoCasesB(daysB, timesB) {
  const used = new Set();
  const list = [];
  const fmtD = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
  const add = (idx, kmode, name, lesson) => {
    if (idx == null || idx < 0 || used.has(idx)) return;
    used.add(idx);
    const d = daysB[idx], y = d.y, hi = Math.max(...y), lo = Math.min(...y), close = y[47];
    const peak = y.indexOf(hi), trough = y.indexOf(lo);
    let k = kmode === 'trough' ? trough : peak;
    if (kmode === 'vol') { let mv = -1; k = 0; for (let t = 0; t < 48; t++) if (d.v[t] > mv) { mv = d.v[t]; k = t; } }
    if (kmode === 'late') k = 40;
    if (kmode === 'close') k = 47;
    k = Math.max(0, Math.min(47, k));
    const desc = fmtD(d.d) + ' 收盘 ' + (close >= 0 ? '+' : '') + close.toFixed(2) + '%，盘中最高 ' + hi.toFixed(2) + '%（' + timesB[peak] + '）、最低 ' + lo.toFixed(2) + '%（' + timesB[trough] + '），日内振幅 ' + (hi - lo).toFixed(2) + ' 个百分点；' + timesB[k] + ' 时相对昨收 ' + (y[k] >= 0 ? '+' : '') + y[k].toFixed(2) + '%。';
    list.push({ d: d.d, k, name, desc, lesson, sum: desc, i: idx });
  };
  const byClose = daysB.map((d, i) => ({ i, v: d.y[47] })).sort((a, b) => b.v - a.v);
  const bySwing = daysB.map((d, i) => ({ i, v: Math.max(...d.y) - Math.min(...d.y) })).sort((a, b) => b.v - a.v);
  const byVol = daysB.map((d, i) => ({ i, v: d.v.reduce((s, v) => s + v, 0) })).sort((a, b) => b.v - a.v);
  const byLate = daysB.map((d, i) => ({ i, v: d.y[47] - d.y[40] })).sort((a, b) => b.v - a.v);
  add(byClose[0]?.i, 'peak', '强势收高', '收盘涨幅居前；盘中冲高后的回落幅度、以及午后能否守住均价线，是次日强弱的关键。');
  add(byClose.at(-1)?.i, 'trough', '弱势收低', '收盘跌幅居前；急跌后先看有没有放量止跌和站回均价线，再谈反弹。');
  add(bySwing[0]?.i, 'peak', '日内大振幅', '日内振幅最大：波动大时，追涨杀跌的代价也最大，等确认信号更稳。');
  add(byVol[0]?.i, 'vol', '成交最活跃', '全天成交量最大：放量说明分歧大，方向要结合价格位置和尾盘走势看。');
  add(byLate[0]?.i, 'late', '尾盘拉升', '尾盘明显走强：注意是否只是隔日情绪，次日开盘与量能能否延续更关键。');
  add(byLate.at(-1)?.i, 'late', '尾盘跳水', '尾盘明显走弱：次日容易出现惯性低开，先观察能否快速收复均价线。');
  add(byClose[1]?.i, 'peak', '强势收高（二）', '又一个收盘强势日：对照当天高点与收盘的位置，区分强势整理与冲高回落。');
  add(byClose.at(-2)?.i, 'trough', '弱势收低（二）', '又一个收盘弱势日：观察次日低开后的资金承接与量能变化。');
  return list;
}

// ---------- 比亚迪数据（5 分钟 + 1 分钟 MACD + 日 K） ----------
const BYD_RAW = existsSync('intuition-m5-byd.json') ? JSON.parse(readFileSync('intuition-m5-byd.json', 'utf8')) : null;
let BYD_STOCK = null;
if (BYD_RAW && Array.isArray(BYD_RAW.days)) {
  const daysB = BYD_RAW.days.map((x) => ({ d: x.d, prev: x.prev, y: x.y, v: x.v, hi: x.hi, lo: x.lo }));
  for (const d of daysB) d.vw = vwapSeries(d.y, d.hi || d.y, d.lo || d.y, d.v);
  const M1B = existsSync('intuition-m1-byd.json') ? JSON.parse(readFileSync('intuition-m1-byd.json', 'utf8')) : { days: {} };
  for (const d of daysB) {
    const real = M1B.days && M1B.days[d.d];
    let m, idxs = [];
    if (real && real.c && real.c.length >= 200 && real.t) {
      m = macdFromMinute(real.c);
      for (const slot of BYD_RAW.times) { let j = 0; for (let q = 0; q < real.t.length; q++) { if (real.t[q] <= slot) j = q; else break; } idxs.push(j); }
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
  const KLB = existsSync('intuition-kline-byd.json') ? (JSON.parse(readFileSync('intuition-kline-byd.json', 'utf8')).bars || []) : [];
  const casesB = autoCasesB(daysB, BYD_RAW.times);
  BYD_STOCK = { data: { code: BYD_RAW.code || 'sz002594', name: BYD_RAW.name || '比亚迪', times: BYD_RAW.times, generatedAt: BYD_RAW.generatedAt, days: daysB }, cases: casesB, kl: KLB };
  console.log('比亚迪 MACD days real:', daysB.filter((d) => d.m1 !== 'interp').length, 'interp:', daysB.filter((d) => d.m1 === 'interp').length);
}

const STOCKS = {};
STOCKS['688256'] = { key: '688256', symbol: DATA.code || 'sh688256', code: (DATA.code || 'sh688256').slice(2), name: DATA.name || '寒武纪', data: DATA, cases: casesIdx, kl: KLINE };
if (BYD_STOCK) STOCKS['002594'] = { key: '002594', symbol: BYD_STOCK.data.code || 'sz002594', code: (BYD_STOCK.data.code || 'sz002594').slice(2), name: BYD_STOCK.data.name || '比亚迪', data: BYD_STOCK.data, cases: BYD_STOCK.cases, kl: BYD_STOCK.kl };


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
    macd += `<rect x="${(X(i) - 2.2).toFixed(1)}" y="${Math.min(y, Y0).toFixed(1)}" width="4.4" height="${Math.abs(y - Y0).toFixed(1)}" fill="${hh >= 0 ? '#f23645' : '#00b578'}" opacity=".7"/>`;
  }
  macd += dLine(dif.map((v, i) => [X(i), Y(v)]), '#ffb020', 1.8);
  macd += dLine(dea.map((v, i) => [X(i), Y(v)]), '#5aaaff', 1.8);
  macd += dText(20, 16, 'DIF = EMA(12) − EMA(26)', '#ffb020', 10);
  macd += dText(196, 16, 'DEA = EMA(DIF, 9)', '#5aaaff', 10);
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
  cross += dLine(cd, '#ffb020', 1.8) + dLine(ce, '#5aaaff', 1.8);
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

// ---------- 直觉训练数据（与 build-guess.mjs 同口径：temperature.json → 最近 120 条 + 下一交易日） ----------
let GUESS = { rows: [], next: null, last: null };
try {
  const T = JSON.parse(readFileSync('temperature.json', 'utf8'));
  const zoneOf = (v) => (v < 20 ? '冰点' : v < 40 ? '冷' : v < 60 ? '常温' : v < 80 ? '热' : '沸点');
  const tRows = T.daily.filter((r) => r.T != null).map((r) => ({ d: r.d, T: r.T, z: zoneOf(r.T), s: r.shChg == null ? null : Math.round(r.shChg * 100) / 100, D: r.D }));
  const tLast = tRows[tRows.length - 1];
  const nextTD = (d) => { const x = new Date(d + 'T00:00:00Z'); for (let i = 0; i < 15; i++) { x.setUTCDate(x.getUTCDate() + 1); const iso = x.toISOString().slice(0, 10); if (isTradingDay(iso)) return iso; } return null; };
  if (tLast) GUESS = { g: T.generatedAt, rows: tRows.slice(-120), next: nextTD(tLast.d), last: tLast };
} catch (e) { console.warn('temperature.json 读取失败，直觉训练块显示暂无数据:', e.message); }

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>盘感 · ${DATA.name}</title>
<style>
:root{--bg:#0b1018;--card:#151d2c;--line:#26324a;--fg:#e6ecf6;--fg2:#9fb0c8;--fg3:#6b7c96;--red:#f23645;--green:#00b578;--blue:#5aaaff;--amber:#ffb020;--purple:#5aaaff}
html[data-theme=light]{--bg:#f4f6fb;--card:#ffffff;--line:#dfe6f2;--fg:#0f1a2b;--fg2:#5a6b82;--fg3:#8a9ab0;--red:#f23645;--green:#00b578;--blue:#2463c9;--amber:#b97000;--purple:#5aaaff}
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
.up{color:#f23645}.dn{color:#00b578}
#stateCard{height:252px;overflow-y:auto;overflow-x:hidden}
#stateTop{flex-wrap:nowrap;justify-content:space-between}
#stateTop>div{flex-wrap:nowrap;min-width:0}
#stateHead{flex:0 0 auto}
#timeLabel{flex:1 1 auto;min-width:0;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11.5px}
.simtag{font-size:10.5px;font-weight:400;color:var(--fg3);margin-left:6px}
.swbar{display:flex;gap:6px;align-items:center;margin-bottom:6px;flex-wrap:wrap}
.swb{background:var(--bg);border:1px solid var(--line);color:var(--fg2);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
.swb.on{background:#2a3a55;color:var(--fg);border-color:#3b527a}
.swbar .swhint{margin-left:auto;font-size:11px}
.stocksel{margin-left:auto;max-width:112px;padding:4px 6px;font-size:12px;background:var(--bg);border:1px solid var(--line);color:var(--fg);border-radius:8px}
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
.gtr-head{font-size:15px;font-weight:700;margin:18px 0 8px}
.gtr-head .muted{font-weight:400;font-size:12px}
.gtr .card{padding:12px 12px 10px}
.gtr h2{font-size:14px;margin:0 0 8px}
.gtr .q{margin:9px 0 2px;font-size:12px;color:var(--fg2)}
.gtr .choices{display:flex;flex-wrap:wrap;gap:6px;margin:5px 0 2px}
.gtr .choices button{border:1px solid var(--line);background:rgba(127,127,127,.06);color:var(--fg);border-radius:8px;padding:5px 10px;font-size:12.5px;cursor:pointer;font-family:inherit}
.gtr .choices button.on{border-color:var(--blue);background:rgba(90,170,255,.18);color:#bfe0ff;font-weight:700}
html[data-theme=light] .gtr .choices button.on{color:#1a4f9c}
.gtr textarea{width:100%;min-height:52px;background:rgba(127,127,127,.06);border:1px solid var(--line);border-radius:8px;color:var(--fg);font-size:13px;padding:6px;margin-top:4px;font-family:inherit}
.gtr .save{margin-top:10px;width:100%;padding:10px;border-radius:10px;border:1px solid var(--blue);background:rgba(90,170,255,.18);color:#cfe6ff;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit}
html[data-theme=light] .gtr .save{color:#1a4f9c}
.gtr table{font-size:12px}
.gtr th,.gtr td{padding:5px 3px;text-align:left;vertical-align:top;white-space:normal}
.gtr th{font-size:12px}
.gtr td:first-child,.gtr th:first-child{text-align:left;white-space:nowrap}
.gtr .empty{font-size:12.5px;color:var(--fg2);line-height:1.6}
.gtr .ok{color:var(--green);white-space:nowrap}.gtr .bad{color:var(--red);white-space:nowrap}.gtr .wait{color:var(--fg3)}
.gtr .stat{display:flex;flex-wrap:wrap;gap:8px}
.gtr .sbox{flex:1 1 120px;background:rgba(127,127,127,.06);border:1px solid var(--line);border-radius:8px;padding:6px 8px}
.gtr .sbox .k{font-size:11px;color:var(--fg3)}
.gtr .sbox .v{font-size:20px;font-weight:700}
</style>
</head>
<body>
<div class="wrap">
  <div class="row" style="justify-content:space-between">
    <div>
      <h1>盘感 · <span id="stockName">${DATA.name}</span> <span style="font-size:13px;color:var(--fg3);font-weight:400" id="stockCode">${DATA.code.slice(2)}</span></h1>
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
      <button class="swb on" data-i="0">相似分时 · 之后</button>
      <button class="swb" data-i="1">次日与之后</button>
      <select id="stockSel" class="stocksel" title="切换个股" aria-label="切换个股"></select>
    </div>
    <div class="swbody" id="swBody">
      <div class="swtrack" id="swTrack">
        <div class="swpane" id="pane0">
          <div style="font-size:14px;font-weight:700">相似分时 · 相似历史日的「之后」</div>
          <div class="row krow">
            <span class="muted">时点</span><input id="kSlider" class="kslider" type="range" min="1" max="47" value="47" step="1"><span id="kText" class="muted" style="min-width:42px;text-align:right"></span><button id="kRef" class="kref" title="刷新行情，开盘时定位到最新一根">&#8635;</button>
          </div>
          <div id="simhint"></div>
          <div class="chart-box" id="mainChart"></div>
          <div class="legend"><span><i style="border-color:#eef2f8"></i>当日分时</span><span><i style="border-color:#f5c542"></i>均价线</span><span><i style="border-color:#4c9aff;border-top-style:dashed"></i><span id="legendDash">相似日的之后（5 条 · 虚线）</span></span><span class="muted" id="nowMark"></span></div>
          <div class="hr"></div>
          <div style="font-size:13px;font-weight:600;margin-bottom:2px">MACD(12,26,9) · 1 分钟（每日重置 · 同花顺口径）</div>
          <div class="chart-box" id="macdChart"></div>
          <div class="legend"><span><i style="border-color:var(--amber)"></i>DIF</span><span><i style="border-color:var(--purple)"></i>DEA</span><span class="muted mhelp">柱：红=多/绿=空</span></div>
          <div class="hr"></div>
          <div style="font-size:13px;font-weight:600;margin-bottom:2px">成交量</div>
          <div class="chart-box" id="volChart"></div>
        </div>
        <div class="swpane" id="pane1">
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
    <div class="swdots" id="swDots"><i class="on" data-i="0"></i><i data-i="1"></i></div>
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
  <div class="note">口径：5 分钟 K 线（09:35–11:30、13:05–15:00 共 48 根），涨跌幅相对昨收；MACD 按 1 分钟收盘价、每日重置（同花顺分时 MACD 口径），最近几天用真实 1 分钟数据、更早的日子由 5 分钟收盘插值近似；相似日是「时点之前走势最接近的 5 个历史交易日」，用它们的「之后」做参考。历史相似不代表未来会重演；样本 <span id="sampleDays">${days.length}</span> 天，仅供参考，不构成投资建议。</div>
  <div class="gtr" id="trainBlock">
    <div class="gtr-head">直觉训练 <span class="muted mhelp">盘前写下判断 → 收盘自动对答案 · 只存在这台手机（localStorage），不上传</span></div>

    <div class="card" id="formCard">
      <h2 id="formTitle">写下判断</h2>
      <div class="muted" id="formTip"></div>
      <div class="q">① 下一个交易日，温度档位会是？</div>
      <div class="choices" id="qZone"></div>
      <div class="q">② 上证指数会？</div>
      <div class="choices" id="qDir"></div>
      <div class="q">③ 分化（中证2000 − 沪深300）会？</div>
      <div class="choices" id="qDiv"></div>
      <div class="q">④ 一句话理由（可不填）</div>
      <textarea id="qNote" placeholder="例：冰点 + 缩量 + 跌停 66 → 明天看反抽"></textarea>
      <button class="save" id="saveBtn">保存判断</button>
      <div class="muted" id="saveMsg" style="margin-top:6px"></div>
    </div>

    <div class="card">
      <h2>对答案（最近 20 条）</h2>
      <div id="answers"></div>
    </div>

    <div class="card">
      <h2>校准</h2>
      <div class="stat" id="stats"></div>
      <div class="muted" style="margin-top:6px">命中率会随样本增加而变得可信；命中率低不要紧，重要的是<b>写下来 → 对答案 → 改口径</b>。</div>
    </div>
  </div>
</div>

<div class="modal" id="modal"><div class="sheet" id="sheet"></div></div>

<script>
const STOCKS = ${JSON.stringify(STOCKS)};
const STOCK_KEYS = Object.keys(STOCKS);
let STOCK_KEY = (location.hash || '').replace(/^#/, '');
if (!STOCKS[STOCK_KEY]) { try { STOCK_KEY = localStorage.getItem('astock.intuition.stock') || ''; } catch (e) {} }
if (!STOCKS[STOCK_KEY]) STOCK_KEY = '688256';
let STOCK = STOCKS[STOCK_KEY] || STOCKS[STOCK_KEYS[0]];
let DATA = STOCK.data;
let CASES = STOCK.cases;
let KL = STOCK.kl;
let SYM = STOCK.symbol;
let TIMES = DATA.times, DAYS = DATA.days, G = 48;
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
let KLIDX = {};
function rebuildKL() {
  for (const k in KLIDX) delete KLIDX[k];
  for (let i = 0; i < KL.length; i++) KLIDX[KL[i].d] = i;
}
rebuildKL();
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
  const pal = ['#f5c542', '#4c9aff', '#8ab4ff', '#00b578', '#f23645'];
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
    s2 += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + Math.min(yy, zero).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.abs(yy - zero).toFixed(1) + '" fill="' + (h[t] >= 0 ? '#f23645' : '#00b578') + '" opacity=".75"/>';
  }
  for (const [arr, col] of [[df, '#ffb020'], [de, '#5aaaff']]) {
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
    s3 += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + yy.toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + (H3 - B3 - yy).toFixed(1) + '" fill="' + (up ? '#f23645' : '#00b578') + '" opacity=".7"/>';
  }
  s3 += '<text x="' + (ML - 5) + '" y="' + (T3 + 8) + '" fill="#8b9bb5" font-size="9" text-anchor="end">' + (mv / 1e4).toFixed(0) + '万</text>';
  s3 += '</svg>';
  volEl.innerHTML = s3;
}

// ---------- 页面状态 ----------
const el = (id) => document.getElementById(id);
let curDi = N - 1, curK = 47;
let mini = false; // 缩略图模式（案例卡）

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

// ---------- 两块滑卡（相似分时 / 次日与之后） ----------
let swIdx = 0;
function syncSwHeight() {
  const b = el('swBody'), p = el('pane' + swIdx);
  if (b && p) b.style.height = p.offsetHeight + 'px';
}
function setSw(i) {
  swIdx = Math.max(0, Math.min(1, i));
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
// http://quotes.sina.cn/cn/api/jsonp_v2.php/<cb>/CN_MarketDataService.getKLineData?symbol=<当前个股>&scale=5&datalen=60
let liveSeq = 0, liveBusy = false, lastLive = null;
function sinaJsonp(cb, scale, datalen) {
  const name = 'sinaK' + (++liveSeq);
  let done = false;
  const finish = () => { if (done) return; done = true; try { delete window[name]; } catch (e) {} if (s && s.parentNode) s.parentNode.removeChild(s); };
  const s = document.createElement('script');
  window[name] = function (arr) { finish(); cb(arr); };
  s.src = 'https://quotes.sina.cn/cn/api/jsonp_v2.php/' + name + '/CN_MarketDataService.getKLineData?symbol=' + SYM + '&scale=' + (scale || 5) + '&ma=no&datalen=' + (datalen || 60) + '&_=' + Date.now();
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
  if (isNew) {
    fillDaySel();
    const sd = el('sampleDays'); if (sd) sd.textContent = N;
    const sc = el('stockSel'); if (sc) sc.value = STOCK_KEY;
  }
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
let liveGen = 0;
function liveTick() {
  if (liveBusy) return;
  liveBusy = true;
  const g = liveGen;
  sinaJsonp(function (arr) {
    if (g !== liveGen) return;
    liveBusy = false;
    if (arr) { try { mergeLive(arr); } catch (e) {} }
    sinaJsonp(function (a1) { if (g !== liveGen) return; if (a1) { try { mergeLiveM1(a1); } catch (e) {} } }, 1, 300);
  });
  setTimeout(function () { if (g === liveGen) liveBusy = false; }, 10000);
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
  const g = liveGen;
  let done = false;
  const finish = function () { if (done) return; done = true; if (g === liveGen) { liveBusy = false; btn.classList.remove('busy'); } };
  setTimeout(function () { finish(); }, 12000);
  sinaJsonp(function (arr) {
    finish();
    if (g !== liveGen) return;
    if (!arr) { btn.classList.add('ok'); btn.title = '刷新失败，稍后再试'; setTimeout(function () { btn.classList.remove('ok'); }, 1500); return; }
    try { mergeLive(arr); } catch (e) {}
    sinaJsonp(function (a1) { if (g !== liveGen) return; if (a1) { try { mergeLiveM1(a1); } catch (e) {} } }, 1, 300);
    if (isTradingNow() && lastLive && lastLive.d === bjDayStr()) {
      curDi = N - 1;
      curK = Math.max(0, Math.min(G - 1, lastLive.slot));
      el('kSlider').value = curK;
      if (typeof swIdx !== 'undefined' && swIdx !== 0 && typeof setSw === 'function') setSw(0);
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
  for (let t = 0; t < 48; t++) { const yy = Y(h[t]); o += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + Math.min(yy, zero).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.abs(yy - zero).toFixed(1) + '" fill="' + (h[t] >= 0 ? '#f23645' : '#00b578') + '" opacity=".75"/>'; }
  for (const [arr, col] of [[df, '#ffb020'], [de, '#5aaaff']]) { const p = []; for (let t = 0; t < 48; t++) p.push(X(t).toFixed(1) + ',' + Y(arr[t]).toFixed(1)); o += '<polyline fill="none" stroke="' + col + '" stroke-width="' + (big ? 1.6 : 1.4) + '" points="' + p.join(' ') + '"/>'; }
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
window.__astockBackPage = function () {
  var m = null; try { m = el('modal'); } catch (e) {}
  if (m && m.classList.contains('on')) { closeModal(); return true; }
  return false;
};

el('modal').addEventListener('click', (e) => { if (e.target === el('modal')) closeModal(); });

// ---------- 个股切换（右上角下拉）----------
// 当天盘中数据只到最新一根：切股时不要把时点停在全天 15:00（否则状态判成中性、相似日也按收盘画）
function latestSlot() {
  const d = DAYS[N - 1];
  if (!d || d.d !== bjDayStr()) return G - 1;
  for (let t = G - 1; t >= 0; t--) if ((d.v[t] || 0) > 0) return t;
  return G - 1;
}
function applyStock(key, save) {
  if (!STOCKS[key]) return;
  STOCK_KEY = key;
  STOCK = STOCKS[key];
  DATA = STOCK.data; CASES = STOCK.cases; KL = STOCK.kl; SYM = STOCK.symbol;
  TIMES = DATA.times; DAYS = DATA.days; G = 48; N = DAYS.length;
  curDi = N - 1; curK = latestSlot();
  const ks = el('kSlider'); if (ks) ks.value = curK;
  DIF = []; DEA = []; HIST = [];
  calcMacd();
  rebuildKL();
  _caseSig = '';
  if (save) { try { localStorage.setItem('astock.intuition.stock', key); } catch (e) {} try { history.replaceState(null, '', '#' + key); } catch (e) {} }
  const sn = el('stockName'); if (sn) sn.textContent = STOCK.name;
  const sc = el('stockCode'); if (sc) sc.textContent = STOCK.code;
  document.title = '盘感 · ' + STOCK.name;
  const sd = el('sampleDays'); if (sd) sd.textContent = N;
  const ss = el('stockSel'); if (ss) ss.value = key;
  fillDaySel();
  liveGen++; liveBusy = false; lastLive = null;
  const lt = el('liveTag'); if (lt) lt.textContent = '';
  render();
  renderCases();
  liveTick();
  syncSwHeight();
}
const stockSelEl = el('stockSel');
if (stockSelEl) {
  stockSelEl.innerHTML = STOCK_KEYS.map((k) => '<option value="' + k + '">' + STOCKS[k].name + '</option>').join('');
  stockSelEl.value = STOCK_KEY;
  stockSelEl.addEventListener('change', function () { applyStock(stockSelEl.value, true); });
}
applyStock(STOCK_KEY, false);
setSw(0);
</script>
<script>
(function () {
  const D = ${JSON.stringify(GUESS)};
  const KEY = 'astock.guess.v1';
  const $ = (s) => document.querySelector('#trainBlock ' + s);
  if (!D || !D.rows || !D.rows.length) { $('#formCard').innerHTML = '<h2>写下判断</h2><div class="empty">暂无温度数据</div>'; return; }
  const rows = D.rows;
  const byDate = {}; rows.forEach((r) => byDate[r.d] = r);
  let store = {};
  try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { store = {}; }
  const dateShown = D.next || D.last.d; // 写判断的对象：下一个交易日
  const draft = { zone: '', dir: '', div: '' };
  function buildChoices(id, opts, key) {
    const el = $(id);
    el.innerHTML = opts.map((o) => '<button type="button" data-v="' + o + '">' + o + '</button>').join('');
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      draft[key] = b.getAttribute('data-v');
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    }));
    const saved = store[dateShown] && store[dateShown][key];
    if (saved) { draft[key] = saved; el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.getAttribute('data-v') === saved)); }
  }
  buildChoices('#qZone', ['冰点', '冷', '常温', '热', '沸点'], 'zone');
  buildChoices('#qDir', ['涨', '跌', '平'], 'dir');
  buildChoices('#qDiv', ['小盘强', '小盘弱', '差不多'], 'div');
  if (store[dateShown] && store[dateShown].note) $('#qNote').value = store[dateShown].note;
  $('#formTitle').textContent = '写下对 ' + dateShown + ' 的判断';
  $('#formTip').textContent = D.next ? ('下一个交易日 · 上一个交易日是 ' + D.last.d + '（温度 ' + D.last.T + ' ' + D.last.z + '，上证 ' + (D.last.s > 0 ? '+' : '') + D.last.s + '%）') : '已没有下一交易日（数据走到最后一天）';
  $('#saveBtn').addEventListener('click', () => {
    if (!draft.zone || !draft.dir || !draft.div) { $('#saveMsg').textContent = '三项都要选。'; return; }
    store[dateShown] = { zone: draft.zone, dir: draft.dir, div: draft.div, note: $('#qNote').value.trim(), at: new Date().toISOString() };
    try { localStorage.setItem(KEY, JSON.stringify(store)); $('#saveMsg').textContent = '已保存 ' + dateShown + ' 的判断（' + new Date().toLocaleString() + '）'; } catch (e) { $('#saveMsg').textContent = '保存失败：' + e.message; }
    renderAnswers();
  });

  function actualDir(r) { return r.s > 0.2 ? '涨' : r.s < -0.2 ? '跌' : '平'; }
  function actualDiv(r) { return r.D > 0.5 ? '小盘强' : r.D < -0.5 ? '小盘弱' : '差不多'; }

  function renderAnswers() {
    const ds = Object.keys(store).sort().reverse().slice(0, 20);
    if (!ds.length) { $('#answers').innerHTML = '<div class="empty">还没有记录。上面写完一条，收盘后会出现在这里。</div>'; return; }
    let h = '<table><thead><tr><th>日期</th><th>你的判断</th><th>实际</th><th>结果</th></tr></thead><tbody>';
    for (const d of ds) {
      const g = store[d]; const r = byDate[d];
      if (!r) { h += '<tr><td>' + d + '</td><td>' + g.zone + ' / ' + g.dir + ' / ' + g.div + '</td><td class="wait">待开盘</td><td class="wait">—</td></tr>'; continue; }
      const az = r.z, ad = actualDir(r), av = actualDiv(r);
      const zOk = g.zone === az, dOk = g.dir === ad, vOk = g.div === av;
      h += '<tr><td>' + d + '</td><td>' + g.zone + ' / ' + g.dir + ' / ' + g.div + (g.note ? '<div class="muted">' + g.note.replace(/</g, '&lt;') + '</div>' : '') + '</td>'
        + '<td>' + r.T + ' ' + az + ' / ' + (r.s > 0 ? '+' : '') + r.s.toFixed(2) + '% ' + ad + ' / ' + (r.D > 0 ? '+' : '') + (r.D == null ? '—' : r.D.toFixed(2)) + 'pp ' + av + '</td>'
        + '<td>' + (zOk ? '<span class="ok">档位✓</span>' : '<span class="bad">档位✗</span>') + ' ' + (dOk ? '<span class="ok">方向✓</span>' : '<span class="bad">方向✗</span>') + ' ' + (vOk ? '<span class="ok">分化✓</span>' : '<span class="bad">分化✗</span>') + '</td></tr>';
    }
    h += '</tbody></table>';
    $('#answers').innerHTML = h;

    const done = ds.map((d) => ({ d, g: store[d], r: byDate[d] })).filter((x) => x.r);
    let hz = done.filter((x) => x.g.zone === x.r.z).length;
    let hd = done.filter((x) => x.g.dir === actualDir(x.r)).length;
    let hv = done.filter((x) => x.g.div === actualDiv(x.r)).length;
    const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '—';
    $('#stats').innerHTML = [['已对答案', done.length + ' 次'], ['档位命中', pct(hz, done.length)], ['方向命中', pct(hd, done.length)], ['分化命中', pct(hv, done.length)]]
      .map(([k, v]) => '<div class="sbox"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('');
  }
  renderAnswers();
})();
</script>
</body>
</html>`;

writeFileSync('intuition.html', html);
injectHide('intuition.html');
console.log(`wrote intuition.html ${(html.length / 1024).toFixed(0)} KB, days ${days.length}, cases ${casesIdx.length}`);
