// 板块涨幅榜 · 计算：当日成交额前 100 的概念 → 按当日跌幅涨幅排序（v2，不再用三因子打分）
import { readFileSync, writeFileSync } from 'node:fs';

const U = JSON.parse(readFileSync('sector-cache/universe.json', 'utf8'));
const K = JSON.parse(readFileSync('sector-cache/klines.json', 'utf8'));
const FROM = '2024-07-01';
const POOL_N = 100;          // 动态池：当日成交额前 100
const BLACK = /ST|摘帽|退市|次新|新股|昨日|涨停|连板|预增|预减|季报|中报|年报|同花顺|融资融券|沪股通|深股通|MSCI|标普|富时|机构|基金|社保|QFII|北向|转债|送转|高送转|分拆|回购|增持|减持|定增|配股|质押|商誉|破净|低价|高价|AH|B股|红筹|独角兽|专精特新|百元|龙头|妖股|热门|低价股/;

const codes = Object.keys(U).filter((c) => Array.isArray(K[c]) && K[c].length >= 60 && !BLACK.test(U[c].name || ''));
// 每个代码：date -> [date, open, high, low, close, volume, amount]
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

const days = {};
let nCalc = 0;
for (let di = 20; di < dates.length; di++) {
  const d = dates[di], prev = dates[di - 1], d5 = dates[di - 5];
  const rows = [];
  for (let si = 0; si < codes.length; si++) {
    const m = S[si];
    const cur = m.get(d), p = m.get(prev), p5 = m.get(d5);
    if (!cur || !p || !p5) continue;
    const c = cur[4], pc = p[4], amt = cur[6];
    if (!(c > 0 && pc > 0 && amt > 0)) continue;
    rows.push({ si, r1: (c / pc - 1) * 100, r5: (c / p5[4] - 1) * 100, amt });
  }
  if (rows.length < 20) continue;
  // 动态池：当日成交额前 POOL_N
  rows.sort((a, b) => b.amt - a.amt);
  const pool = rows.slice(0, POOL_N);
  // 排序：当日涨幅（%）降序，同涨幅按成交额
  pool.sort((a, b) => b.r1 - a.r1 || b.amt - a.amt);
  const top = pool.slice(0, 10).map((x) => [x.si, +x.r1.toFixed(2), +(x.amt / 1e8).toFixed(1), +x.r5.toFixed(2)]);
  days[d] = { n: pool.length, top };
  nCalc++;
}
console.log('计算天数', nCalc, '最后一天', Object.keys(days).slice(-1)[0]);

// 榜首走势：每天涨幅第 1 名的涨幅；登顶次数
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
  v: 2, generatedAt: new Date().toISOString(), from: dates[0], to: dates[dates.length - 1],
  rules: { source: '同花顺概念指数(885xxx/886xxx)', pool: `当日成交额前 ${POOL_N}`, sort: '当日涨跌幅（%）降序，同涨幅按成交额', fields: ['si', 'r1当日涨幅%', 'amt成交额亿', 'r5近5日涨幅%'], black: String(BLACK) },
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
console.log('最新', last, days[last].top.slice(0, 5).map((t) => codes[t[0]] + ' ' + U[codes[t[0]]].name + ' ' + t[1] + '% ' + t[2] + '亿').join(' | '));
