/** 形态是否在「幅度」之外还有增量？—— 同档位内按 10:00 强弱/路径分组 */
import { readFileSync } from 'node:fs';
const D = JSON.parse(readFileSync('.shot/shape-min2.json', 'utf8'));
const EDGES = [-99, -3, -2, -1, 0, 1, 2, 3, 5, 99];
const NAME = ['≤-3%', '-3~-2%', '-2~-1%', '-1~0%', '0~+1%', '+1~+2%', '+2~+3%', '+3~+5%', '>+5%'];
const bi = (v) => { for (let i = 0; i < 8; i++) if (v > EDGES[i] && v <= EDGES[i + 1]) return i; return 0; };
const R = D.map((d) => {
  const y = d.y, vw = d.vw, close = y[49];
  const hiIdx = y.indexOf(Math.max(...y)), loIdx = y.indexOf(Math.min(...y));
  return {
    d: d.d, b: bi(d.am), close,
    above: y[11] > vw[11],              // 10:00 站上均价线
    hiEarly: hiIdx <= 12,               // 全天高点在 10:30 前
    path: y[3] > y[11] ? '先高后低' : '先低后高', // 9:45 vs 10:00
  };
});
const mean = (a) => a.reduce((s, x) => s + x.close, 0) / a.length;
console.log('档位      n  站上均价→收   跌破均价→收   差     | 高点在10:30前→收  之后→收   差');
for (let i = 0; i < 9; i++) {
  const g = R.filter((x) => x.b === i); if (g.length < 6) continue;
  const a1 = g.filter((x) => x.above), a2 = g.filter((x) => !x.above);
  const b1 = g.filter((x) => x.hiEarly), b2 = g.filter((x) => !x.hiEarly);
  const f = (a) => a.length ? mean(a).toFixed(2) : '  - ';
  const dd = a1.length && a2.length ? (mean(a1) - mean(a2)).toFixed(2) : '  - ';
  const dd2 = b1.length && b2.length ? (mean(b1) - mean(b2)).toFixed(2) : '  - ';
  console.log(NAME[i].padEnd(7), String(g.length).padStart(3), String(a1.length).padStart(3), f(a1).padStart(7), String(a2.length).padStart(3), f(a2).padStart(7), String(dd).padStart(6), '|', String(b1.length).padStart(3), f(b1).padStart(7), String(b2.length).padStart(3), f(b2).padStart(7), String(dd2).padStart(6));
}
// 全样本
const a1 = R.filter((x) => x.above), a2 = R.filter((x) => !x.above);
const b1 = R.filter((x) => x.hiEarly), b2 = R.filter((x) => !x.hiEarly);
console.log('\n全样本: 站上均价', a1.length, mean(a1).toFixed(2), '| 跌破', a2.length, mean(a2).toFixed(2), '| 差', (mean(a1) - mean(a2)).toFixed(2));
console.log('全样本: 高点在前', b1.length, mean(b1).toFixed(2), '| 高点在后', b2.length, mean(b2).toFixed(2), '| 差', (mean(b1) - mean(b2)).toFixed(2));
