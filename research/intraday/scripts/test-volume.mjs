/** 加入分时量能：量比 / 量价配合 / 量峰位置 —— 10:30 时点因果检验 */
import { readFileSync } from 'node:fs';
const D = JSON.parse(readFileSync('.shot/shape-min2.json', 'utf8'));
const T = 13;
const R = D.map((d, i) => {
  const y = d.y, vw = d.vw, v = d.v;
  const now = y[T], hi = Math.max(...y.slice(0, T + 1)), lo = Math.min(...y.slice(0, T + 1));
  const v30 = v.slice(0, 6).reduce((a, b) => a + b, 0);       // 9:30–10:30
  const vRest = v.slice(6).reduce((a, b) => a + b, 0);
  const prev5 = i >= 5 ? [1, 2, 3, 4, 5].map((k) => D[i - k].v.slice(0, 6).reduce((a, b) => a + b, 0)) : null;
  const vr = prev5 ? v30 / (prev5.reduce((a, b) => a + b, 0) / 5) : null;  // 量比（前5日同时段）
  // 9:30–10:30 内的量价配合：涨bar量 / 跌bar量
  let up = 0, dn = 0;
  for (let k = 1; k <= 6; k++) { const dv = v[k], ch = y[k] - y[k - 1]; if (ch >= 0) up += dv; else dn += dv; }
  const vr2 = dn > 0 ? up / dn : null;                        // >1 买盘主导
  // 当日量峰时刻（仅用于描述，不作预测）
  const peak = v.indexOf(Math.max(...v));
  return { d: d.d, now, hi, lo, rest: y[49] - now, dd: now - hi, above: now > vw[T], vr, vr2, v30, vRest, peak };
});
const mean = (a, f = (x) => x.rest) => a.reduce((s, x) => s + f(x), 0) / a.length;
const line = (lab, g) => g.length < 4 ? console.log(lab.padEnd(30), 'n=' + String(g.length).padStart(3), '(样本不足)')
  : console.log(lab.padEnd(30), 'n=' + String(g.length).padStart(3), '剩余', (mean(g) >= 0 ? '+' : '') + mean(g).toFixed(2) + 'pp', '涨占比', (g.filter(x => x.rest > 0).length / g.length * 100).toFixed(0) + '%');

const V = R.filter(x => x.vr != null);
console.log('=== 基准（n=' + V.length + '）===');
line('全部', V);

console.log('\n=== A. 单独看量比（10:30 前成交量 / 前5日同时段均值）===');
for (const [a, b, lab] of [[0, 0.7, '缩量 <0.7'], [0.7, 1.2, '平量 0.7~1.2'], [1.2, 2, '放量 1.2~2'], [2, 99, '巨量 >2']])
  line(lab, V.filter(x => x.vr >= a && x.vr < b));

console.log('\n=== B. 形态 × 量能（核心：是否增量）===');
const strong = V.filter(x => x.above && x.dd > -0.3);   // 贴高点+站上均价
const weak = V.filter(x => !x.above && x.dd <= -1);
for (const [name, g] of [['强(贴高+站上)', strong], ['弱(跌破+回撤)', weak]]) {
  console.log(' —', name);
  line('   放量 >1.2', g.filter(x => x.vr >= 1.2));
  line('   缩量 <0.8', g.filter(x => x.vr < 0.8));
}

console.log('\n=== C. 量价配合（涨bar量/跌bar量，9:30–10:30）===');
for (const [a, b, lab] of [[0, 0.8, '卖压主导 <0.8'], [0.8, 1.2, '均衡 0.8~1.2'], [1.2, 99, '买盘主导 >1.2']])
  line(lab, V.filter(x => x.vr2 != null && x.vr2 >= a && x.vr2 < b));

console.log('\n=== D. 量峰时刻（描述性）===');
for (const [a, b, lab] of [[0, 3, '前3根（10:00前）'], [3, 9, '10:00–11:15'], [9, 24, '11:15–14:30'], [24, 48, '14:30后']])
  line(lab, V.filter(x => x.peak >= a && x.peak < b));

console.log('\n=== E. 今天 12-08 ===');
const t = R[R.length - 1];
console.log('10:30 涨幅', t.now.toFixed(2) + '%', '| 贴高', t.dd.toFixed(2) + 'pp', '| 站上均价', t.above);
console.log('量比', t.vr.toFixed(2), '| 量价配合', t.vr2.toFixed(2), '| 实际剩余', t.rest.toFixed(2) + 'pp');
console.log('量峰在第', t.peak + 1, '根 =', ['9:35','9:40','9:45','9:50','9:55','10:00','10:05','10:10','10:15','10:20','10:25','10:30','10:35','10:40','10:45','10:50','10:55','11:00','11:05','11:10','11:15','11:20','11:25','11:30','13:05','13:10','13:15','13:20','13:25','13:30','13:35','13:40','13:45','13:50','13:55','14:00','14:05','14:10','14:15','14:20','14:25','14:30','14:35','14:40','14:45','14:50','14:55','15:00'][t.peak]);
