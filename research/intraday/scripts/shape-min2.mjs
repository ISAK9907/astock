/** 生成 50 点分时序列（含 9:30 与 13:00 格点）+ 真实成交额校准的均价线 */
import { writeFileSync } from 'node:fs';
const SEC = '1.688256';
const UA = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.eastmoney.com/' };

// 1) 东财日线：收盘 / 成交量(手) / 成交额(元)
const du = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${SEC}&klt=101&fqt=1&lmt=300&end=20500101&fields1=f1,f2,f3&fields2=f51,f53,f56,f57&beg=0`;
const dj = await (await fetch(du, { headers: UA })).json();
const daily = new Map();
for (const k of dj.data.klines) {
  const [d, c, v, a] = k.split(',');
  daily.set(d, { close: +c, vol: +v, amt: +a, vwap: +a / (+v * 100) });
}
const dkeys = [...daily.keys()].sort();

// 2) 新浪 5 分钟
const su = 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh688256&scale=5&ma=no&datalen=5000';
const st = await (await fetch(su, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.sina.com.cn/' } })).text();
const bars = JSON.parse(st.replace(/([{,])(\w+):/g, '$1"$2":'));
const byDay = new Map();
for (const b of bars) {
  const d = b.day.slice(0, 10);
  if (!byDay.has(d)) byDay.set(d, []);
  byDay.get(d).push({ t: b.day.slice(11, 16), o: +b.open, h: +b.high, l: +b.low, c: +b.close, v: +b.volume });
}

const out = [];
for (const d of dkeys) {
  const bs = byDay.get(d);
  if (!bs || bs.length !== 48) continue;
  const di = dkeys.indexOf(d);
  if (di === 0) continue;
  const prev = daily.get(dkeys[di - 1]).close;
  const dly = daily.get(d);
  const pc = (x) => +(((x / prev) - 1) * 100).toFixed(3);

  // 50 点：9:30(开盘) + 48 根收盘 + 13:00(下午首根开盘)
  const times = ['09:30', ...bs.map(b => b.t)];
  const ys = [pc(bs[0].o), ...bs.map(b => pc(b.c))];
  times.splice(25, 0, '13:00');
  ys.splice(25, 0, pc(bs[24].o));

  // 均价线：48 根累计 VWAP（典型价近似），再插 13:00 点，最后按日频真实 VWAP 校准
  let cv = 0, ca = 0;
  const vw48 = bs.map(b => { const v = b.v; cv += v; ca += ((b.h + b.l + b.c) / 3) * v; return ca / cv; });
  const vw = [pc(bs[0].o), ...vw48.map(pc)];
  vw.splice(25, 0, pc(vw48[23]));
  const dlt = pc(dly.vwap) - vw[vw.length - 1];
  const cumV = [0]; let cv2 = 0;
  for (const b of bs) { cv2 += b.v; cumV.push(cv2); }
  const corr = vw.map((p, i) => {
    const frac = i <= 24 ? (cumV[Math.min(i, 48)] / cumV[48]) : (cumV[48] / cumV[48]);
    return +(p + dlt * frac).toFixed(3);
  });

  const hi48 = bs.map(b => pc(b.h)), lo48 = bs.map(b => pc(b.l));
  out.push({ d, hi48, lo48, open: bs[0].o, prev, chg: +(((bs[47].c / prev) - 1) * 100).toFixed(2), am: pc(bs[5].c), times, y: ys, vw: corr, v: bs.map(b => b.v), dailyVwap: dly.vwap });
}
writeFileSync('.shot/shape-min2.json', JSON.stringify(out));
console.log('days', out.length, out[0].d, out[out.length - 1].d);
// 校准误差自查（校准前 vs 真实日 VWAP）
let m = 0, s = 0;
for (const d of out) { const tv = (d.dailyVwap / d.prev - 1) * 100; const e = Math.abs(d.vw[49] - tv); m = Math.max(m, e); s += e; }
console.log('校准后收盘 VWAP 与日频 VWAP 最大差(百分点)', m.toFixed(4), '均值', (s / out.length).toFixed(4));
const k = out.find(x => x.d === '2026-12-08');
console.log('12-08 抽检:', JSON.stringify({ chg: k.chg, am: k.am, y930: k.y[0], y1300: k.y[25], y1500: k.y[49], vw1500: k.vw[49], dlyVwap: +k.dailyVwap.toFixed(3) }));
