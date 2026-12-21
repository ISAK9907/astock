// 板块强度 · 计算：三因子（涨幅 + 量能 + 持续）→ robust z → 指数分
import { readFileSync, writeFileSync } from 'node:fs';

const U = JSON.parse(readFileSync('sector-cache/universe.json', 'utf8'));
const K = JSON.parse(readFileSync('sector-cache/klines.json', 'utf8'));
const FROM = '2024-07-01';
const POOL_N = 100;          // 动态池：当日成交额前 100
const BLACK = /ST|摘帽|退市|次新|新股|昨日|涨停|连板|预增|预减|季报|中报|年报|同花顺|融资融券|沪股通|深股通|MSCI|标普|富时|机构|基金|社保|QFII|北向|转债|送转|高送转|分拆|回购|增持|减持|定增|配股|质押|商誉|破净|低价|高价|AH|B股|红筹|独角兽|专精特新|百元|龙头|妖股|热门|低价股/;

const codes = Object.keys(U).filter((c) => Array.isArray(K[c]) && K[c].length >= 60 && !BLACK.test(U[c].name || ''));
const idx = new Map(codes.map((c, i) => [c, i]));
// 每个代码：date -> [close, amt]
const S = codes.map((c) => {
  const m = new Map();
  for (const r of K[c]) m.set(String(r[0]).slice(0, 4) + '-' + String(r[0]).slice(4, 6) + '-' + String(r[0]).slice(6, 8), r);
  return m;
});
// 交易日 = 所有日期并集
const dateSet = new Set();
for (const m of S) for (const d of m.keys()) dateSet.add(d);
const dates = [...dateSet].filter((d) => d >= FROM).sort();
console.log('codes', codes.length, 'dates', dates.length, dates[0], dates[dates.length - 1]);

const med = (a) => { const b = [...a].sort((x, y) => x - y); const n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
const robustZ = (vals) => {
  const m = med(vals);
  const mad = med(vals.map((v) => Math.abs(v - m))) || 1e-6;
  return vals.map((v) => Math.max(-3, Math.min(3, (v - m) / (1.4826 * mad))));
};
const W = { r1: 0.45, amt: 0.25, r5: 0.30 };

const days = {};
let nCalc = 0;
for (let di = 20; di < dates.length; di++) {
  const d = dates[di], prev = dates[di - 1], d5 = dates[di - 5];
  const rows = [];
  for (let si = 0; si < codes.length; si++) {
    const m = S[si];
    const cur = m.get(d), p = m.get(prev), p5 = m.get(d5);  // p5 是那一行 K 线
    if (!cur || !p || !p5) continue;
    const c = cur[4], pc = p[4], amt = cur[6];
    if (!(c > 0 && pc > 0 && amt > 0)) continue;
    // 过去 20 日均额
    let s = 0, n = 0;
    for (let k = di - 20; k < di; k++) { const mm = m.get(dates[k]); if (mm && mm[6] > 0) { s += mm[6]; n++; } }
    if (n < 15) continue;
    const ma = s / n;
    rows.push({ si, r1: (c / pc - 1) * 100, amtR: Math.log(amt / ma), r5: (c / p5[4] - 1) * 100, amt });
  }
  if (rows.length < 20) continue;
  // 动态池：当日成交额前 POOL_N
  rows.sort((a, b) => b.amt - a.amt);
  const pool = rows.slice(0, POOL_N);
  const z1 = robustZ(pool.map((x) => x.r1));
  const z2 = robustZ(pool.map((x) => x.amtR));
  const z3 = robustZ(pool.map((x) => x.r5));
  const scored = pool.map((x, i) => {
    const Z = W.r1 * z1[i] + W.amt * z2[i] + W.r5 * z3[i];
    return { si: x.si, S: 1000 * Math.exp(Z), r1: x.r1, r5: x.r5, amt: +(x.amt / 1e8).toFixed(1), Z };
  });
  scored.sort((a, b) => b.S - a.S);
  const top = scored.slice(0, 10).map((x) => [x.si, Math.round(x.S), +x.r1.toFixed(2), +x.r5.toFixed(2), x.amt]);
  days[d] = { n: pool.length, top };
  nCalc++;
}
console.log('计算天数', nCalc, '最后一天', Object.keys(days).slice(-1)[0]);

// 榜首走势：每天第 1 名分数；登顶次数
const champ = {};
const cnt = {};
for (const d of Object.keys(days).sort()) {
  const t = days[d].top[0]; if (!t) continue;
  champ[d] = [t[0], t[1]];
  cnt[t[0]] = (cnt[t[0]] || 0) + 1;
}
// 月度上榜（month -> sectorIdx -> count of top10 days）
const mom = {};
for (const d of Object.keys(days)) {
  const ym = d.slice(0, 7);
  for (const t of days[d].top) { mom[ym] = mom[ym] || {}; mom[ym][t[0]] = (mom[ym][t[0]] || 0) + 1; }
}
const out = {
  v: 1, generatedAt: new Date().toISOString(), from: dates[0], to: dates[dates.length - 1],
  rules: { source: '同花顺概念指数(885xxx/886xxx)', pool: `当日成交额前 ${POOL_N}`, weights: W, factors: { r1: '当日涨跌幅%', amtR: 'ln(当日成交额/过去20日均额)', r5: '近5日累计涨幅%' }, black: String(BLACK) },
  sectors: codes.map((c) => ({ c, n: U[c].name })),
  dates,
  days,
  champ,
  mom,
  cnt,
};
writeFileSync('sector-strength.json', JSON.stringify(out));
console.log('sector-strength.json', (JSON.stringify(out).length / 1024).toFixed(0), 'KB');
const last = Object.keys(days).sort().slice(-1)[0];
console.log('最新', last, days[last].top.slice(0, 5).map((t) => codes[t[0]] + ' ' + U[codes[t[0]]].name + ' ' + t[1] + ' (' + t[2] + '%)').join(' | '));
