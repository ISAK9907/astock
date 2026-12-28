// 东财涨停池 / 炸板池 / 跌停池 逐日历史 → limit-pools.json
// 用途：温度 v2 的「广度」原始数据：涨停家数、炸板率、连板高度
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const UT = '7eea3edcaed734bea9cbfc24409ed989';
const OUT = 'limit-pools.json';
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function curl(url) {
  try {
    const buf = execFileSync('curl', ['-s', '--max-time', '25', '-A', 'Mozilla/5.0', url], { maxBuffer: 1 << 26 });
    return buf.toString('utf8');
  } catch (e) { return ''; }
}

function getJSON(url) {
  for (let a = 0; a < 4; a++) {
    const t = curl(url);
    if (t) { try { const j = JSON.parse(t); if (j && j.data) return j; } catch (e) {} }
    sleep(500 + a * 400);
  }
  return null;
}

function pool(kind, date) {
  const path = kind === 'zt' ? 'getTopicZTPool' : kind === 'zb' ? 'getTopicZBPool' : 'getTopicDTPool';
  const sort = kind === 'dt' ? 'fund:asc' : 'fbt:asc';
  let page = 0, items = [], tc = 0;
  for (;;) {
    const u = `https://push2ex.eastmoney.com/${path}?ut=${UT}&dpt=wz.ztzt&Pageindex=${page}&pagesize=200&sort=${sort}&date=${date}`;
    const j = getJSON(u);
    if (!j || !j.data) break;
    tc = j.data.tc || 0;
    const p = j.data.pool || [];
    items.push(...p);
    if (items.length >= tc || p.length === 0) break;
    page++; if (page > 8) break;
    sleep(120);
  }
  return { tc, items };
}

const temps = JSON.parse(fs.readFileSync('temperature.json', 'utf8'));
const dates = temps.daily.slice(-250).map((x) => x.d);
let out = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
let n = 0;
for (const d of dates) {
  if (out[d]) continue;
  const ymd = d.replace(/-/g, '');
  const zt = pool('zt', ymd); sleep(100);
  const zb = pool('zb', ymd); sleep(100);
  const dt = pool('dt', ymd); sleep(100);
  if (!zt.tc && !dt.tc) { console.log(d, 'EMPTY (skip)'); continue; }
  const lbc = zt.items.map((x) => x.lbc || 0);
  out[d] = {
    zt: zt.tc, zb: zb.tc, dt: dt.tc,
    maxLb: Math.max(0, ...lbc),
    lb2: lbc.filter((x) => x >= 2).length,
    yizi: zt.items.filter((x) => x.fbt === 92500 && x.zbc === 0).length,
  };
  n++;
  if (n % 10 === 0) { fs.writeFileSync(OUT, JSON.stringify(out)); console.log('done', n, d, JSON.stringify(out[d])); }
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log('TOTAL', Object.keys(out).length, 'new', n);
