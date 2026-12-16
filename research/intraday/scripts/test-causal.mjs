/** 因果检验：10:30 时点可得信息 → 10:30 到收盘的剩余收益 */
import { readFileSync } from 'node:fs';
const D = JSON.parse(readFileSync('.shot/shape-min2.json', 'utf8'));
const T = 13; // 10:30 对应的点索引
const R = D.map((d) => {
  const y = d.y, vw = d.vw, now = y[T];
  const hi = Math.max(...y.slice(0, T + 1)), lo = Math.min(...y.slice(0, T + 1));
  return {
    d: d.d, now, hi, lo,
    rest: y[49] - now,                        // 剩余收益（目标）
    dd: now - hi,                             // 距早盘高点回撤（≤0）
    run: now - lo,                            // 距早盘低点反弹（≥0）
    above: now > vw[T],                       // 站上均价
  };
});
const mean = (a) => a.reduce((s, x) => s + x.rest, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x.rest - m) ** 2, 0) / a.length); };
const fmt = (a, n) => `${String(n).padStart(3)}  剩余 ${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(2)}pp  σ${sd(a).toFixed(2)}  涨占比 ${(a.filter(x => x.rest > 0).length / a.length * 100).toFixed(0)}%`;

console.log('=== 基准（全部）===');
console.log(fmt(R, R.length));

console.log('\n=== A. 10:00 是否站上均价线 ===');
const A1 = R.filter(x => x.above), A2 = R.filter(x => !x.above);
console.log('站上', fmt(A1, A1.length));
console.log('跌破', fmt(A2, A2.length));
console.log('差', (mean(A1) - mean(A2)).toFixed(2), 'pp');

console.log('\n=== B. 10:00 距早盘高点回撤幅度 ===');
for (const [lo, hi, lab] of [[-99, -2, '<-2%'], [-2, -1, '-2~-1%'], [-1, -0.3, '-1~-0.3%'], [-0.3, 0.01, '≥-0.3%（在高点附近）']]) {
  const g = R.filter(x => x.dd <= hi && x.dd > lo);
  if (g.length) console.log(lab.padEnd(20), fmt(g, g.length));
}

console.log('\n=== C. 10:00 距早盘低点反弹幅度 ===');
for (const [lo, hi, lab] of [[-0.01, 0.5, '<0.5%'], [0.5, 1.5, '0.5~1.5%'], [1.5, 3, '1.5~3%'], [3, 99, '>3%']]) {
  const g = R.filter(x => x.run >= lo && x.run < hi);
  if (g.length) console.log(lab.padEnd(20), fmt(g, g.length));
}

console.log('\n=== D. 双重条件：跌破均价 + 距高点回撤≥1% ===');
const Dg = R.filter(x => !x.above && x.dd <= -1), Dn = R.filter(x => x.above && x.dd > -0.3);
console.log('弱(跌破+回撤)', fmt(Dg, Dg.length));
console.log('强(站上+贴高)', fmt(Dn, Dn.length));
console.log('差', (mean(Dn) - mean(Dg)).toFixed(2), 'pp');

console.log('\n=== E. 只看今天 12-08 在 D 组的位置 ===');
const t = R[R.length - 1];
console.log('12-08 10:30 =', t.now.toFixed(2) + '%', '| 距高回撤', t.dd.toFixed(2) + 'pp', '| 距低反弹', t.run.toFixed(2) + 'pp', '| 站上均价', t.above, '| 实际剩余', t.rest.toFixed(2) + 'pp');
