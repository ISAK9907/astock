/** 留一验证（walk-forward）：用「10:00 涨幅档」预测当日剩余走势，今天(12-08)仅作样本外 */
import { readFileSync } from 'node:fs';
const D = JSON.parse(readFileSync('.shot/shape-min2.json', 'utf8'));
const EDGES = [-99, -3, -2, -1, 0, 1, 2, 3, 5, 99];
const NAME = ['≤-3%', '-3~-2%', '-2~-1%', '-1~0%', '0~+1%', '+1~+2%', '+2~+3%', '+3~+5%', '>+5%'];
const bi = (v) => { for (let i = 0; i < EDGES.length - 1; i++) if (v > EDGES[i] && v <= EDGES[i + 1]) return i; return 0; };

const rec = D.map((d) => {
  const y = d.y, n = y.length;
  const after = y.slice(11); // 10:00 之后（index 11 = 10:00 收盘点）
  const hi = Math.max(...y), lo = Math.min(...y), close = y[n - 1];
  const pos = hi > lo ? (close - lo) / (hi - lo) : 0.5;
  const minAfter = Math.min(...after), maxAfter = Math.max(...after);
  return {
    d: d.d, am: d.am, close, hi, lo, pos, red: close > 0,
    afterRet: close - d.am,           // 10:00 之后的涨跌（百分点）
    afterDD: minAfter - d.am,         // 10:00 之后最大下探（百分点）
    afterRun: maxAfter - d.am,        // 10:00 之后最大上冲
    b: bi(d.am),
  };
});

// 留一：对每一天，用「同档但排除自己」的样本算预测
let sumAE = 0, sumAE0 = 0, dirHit = 0, redHit = 0, redPred = 0, posAE = 0, ddAE = 0, n = 0;
const rows = [];
for (const r of rec) {
  const pool = rec.filter((x) => x.b === r.b && x.d !== r.d);
  if (pool.length < 5) continue;
  const mean = (f) => pool.reduce((s, x) => s + f(x), 0) / pool.length;
  const pClose = mean((x) => x.close);
  const pAfter = mean((x) => x.afterRet);
  const pPos = mean((x) => x.pos);
  const pDD = mean((x) => x.afterDD);
  const pRed = pool.filter((x) => x.red).length / pool.length;
  const ae = Math.abs(r.close - pClose), ae0 = Math.abs(r.close - r.am);
  sumAE += ae; sumAE0 += ae0;
  if (Math.sign(pAfter) === Math.sign(r.afterRet) || Math.abs(r.afterRet) < 0.15) dirHit++;
  if (pRed > 0.5 === r.red) redHit++;
  if (pRed > 0.5) redPred++;
  posAE += Math.abs(r.pos - pPos);
  ddAE += Math.abs(r.afterDD - pDD);
  n++;
  rows.push({ d: r.d, am: r.am, act: r.close, pred: pClose, afterA: r.afterRet, afterP: pAfter, ddA: r.afterDD, ddP: pDD, posA: r.pos, posP: pPos, pRed });
}
const pct = (x) => (x * 100).toFixed(1) + '%';
console.log('=== 留一验证（n=' + n + '）===');
console.log('收盘价 MAE         :', (sumAE / n).toFixed(2), 'pp');
console.log('基线(收盘=10:00) MAE:', (sumAE0 / n).toFixed(2), 'pp', '→', sumAE < sumAE0 ? '模型优于基线' : '模型不如基线');
console.log('10:00后方向命中     :', dirHit + '/' + n, pct(dirHit / n));
console.log('红/绿盘命中         :', redHit + '/' + n, pct(redHit / n), '（预测红盘占比', pct(redPred / n) + '）');
console.log('收盘位置 MAE        :', (posAE / n * 100).toFixed(1), 'pp');
console.log('10:00后最大下探 MAE :', (ddAE / n).toFixed(2), 'pp');

// 今天
const today = rec[rec.length - 1];
const pool = rec.filter((x) => x.b === today.b && x.d !== today.d);
const mean = (f) => pool.reduce((s, x) => s + f(x), 0) / pool.length;
const pRed = pool.filter((x) => x.red).length / pool.length;
console.log('\n=== 今天 ' + today.d + ' 明细 ===');
console.log('10:00 涨幅 =', today.am.toFixed(2) + '% → 档位', NAME[today.b], '（样本', pool.length, '天）');
console.log('实际   : 收盘', today.close.toFixed(2) + '%', '| 剩余时段', today.afterRet.toFixed(2) + 'pp', '| 最大下探', today.afterDD.toFixed(2) + 'pp', '| 收盘位置', (today.pos * 100).toFixed(0) + '%');
console.log('预测   : 收盘', mean((x) => x.close).toFixed(2) + '%', '| 剩余时段', mean((x) => x.afterRet).toFixed(2) + 'pp', '| 最大下探', mean((x) => x.afterDD).toFixed(2) + 'pp', '| 收盘位置', (mean((x) => x.pos) * 100).toFixed(0) + '%', '| 收红概率', pct(pRed));
console.log('判定   : 收盘误差', (today.close - mean((x) => x.close)).toFixed(2), 'pp | 方向', Math.sign(today.afterRet) === Math.sign(mean((x) => x.afterRet)) ? '✓' : '✗', '| 红绿', (pRed > 0.5) === today.red ? '✓' : '✗');

// 分档汇总
console.log('\n=== 分档（全样本，非留一）===');
for (let i = 0; i < 9; i++) {
  const g = rec.filter((x) => x.b === i); if (!g.length) continue;
  const m = (f) => g.reduce((s, x) => s + f(x), 0) / g.length;
  console.log(NAME[i].padEnd(7), 'n=' + String(g.length).padStart(3),
    '收', (m((x) => x.close) >= 0 ? '+' : '') + m((x) => x.close).toFixed(2) + '%',
    '| 剩余', (m((x) => x.afterRet) >= 0 ? '+' : '') + m((x) => x.afterRet).toFixed(2) + 'pp',
    '| 下探', m((x) => x.afterDD).toFixed(2) + 'pp',
    '| 收红', pct(g.filter((x) => x.red).length / g.length),
    '| 位置', (m((x) => x.pos) * 100).toFixed(0) + '%');
}

// === 补充：验证「10:00 后会不会再跌超 2%」（大跳水预警）===
let brierM = 0, brierB = 0, hits = 0, fp = 0, fn = 0, baseRed = 0;
const baseRate = rec.filter((x) => x.afterDD <= -2).length / rec.length;
for (const r of rec) {
  const pool = rec.filter((x) => x.b === r.b && x.d !== r.d);
  if (pool.length < 5) continue;
  const p = pool.filter((x) => x.afterDD <= -2).length / pool.length;
  const o = r.afterDD <= -2 ? 1 : 0;
  brierM += (p - o) ** 2; brierB += (baseRate - o) ** 2;
  if (p >= 0.5 && o) hits++; if (p >= 0.5 && !o) fp++; if (p < 0.5 && o) fn++;
  if (r.red) baseRed++;
}
const N = rec.filter((x) => rec.filter((y) => y.b === x.b).length >= 6).length;
console.log('\n=== 大跳水预警（n=' + N + '，基准率 ' + (baseRate * 100).toFixed(1) + '%）===');
console.log('Brier 模型', (brierM / N).toFixed(4), '| Brier 基准', (brierB / N).toFixed(4), '→', brierM < brierB ? '略优于基准' : '不如基准');
console.log('按档预测"会跌超2%"：命中', hits, '| 误报', fp, '| 漏报', fn, '| 精确率', hits + fp ? (hits / (hits + fp) * 100).toFixed(0) + '%' : '-', '| 召回', hits + fn ? (hits / (hits + fn) * 100).toFixed(0) + '%' : '-');
console.log('实际红盘率', (baseRed / N * 100).toFixed(1) + '%');
