// 盘感：5 分钟分时库（寒武纪 688256 / 比亚迪 002594）
// 数据来源：
//   - 新浪 5 分钟 K 线（money.finance…getKLineData, datalen=5000 → 约 100+ 天，含 OHLCV）
//   - research/intraday 归档（只给寒武纪补新浪窗口之前的 9 天）
// 输出 intuition-m5.json / intuition-m5-byd.json：{ generatedAt, code, name, times[48], days:[{ d, prev, y[48], v[48], hi[48], lo[48] }] }
//   y = 每根 5 分钟收盘相对昨收的涨跌幅(%)；hi/lo 同口径；v = 成交量(股)。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const STOCKS = [
  { code: 'sh688256', name: '寒武纪', out: 'intuition-m5.json', archive: 'research/intraday/data/shape-5min-2026-0708-1208.json' },
  { code: 'sz002594', name: '比亚迪', out: 'intuition-m5-byd.json', archive: null },
];

// 48 个时点：09:35..11:30 + 13:05..15:00
const TIMES = [];
for (let m = 9 * 60 + 35; m <= 11 * 60 + 30; m += 5) TIMES.push(`${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`);
for (let m = 13 * 60 + 5; m <= 15 * 60; m += 5) TIMES.push(`${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`);

async function sina5m(sym) {
  const url = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=5&ma=no&datalen=5000`;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://finance.sina.com.cn/' } });
  if (!r.ok) throw new Error('sina http ' + r.status);
  const arr = JSON.parse(await r.text());
  if (!Array.isArray(arr) || arr.length < 100) throw new Error('sina bad payload ' + (arr && arr.length));
  const byDay = new Map();
  for (const b of arr) {
    const d = b.day.slice(0, 10);
    const t = b.day.slice(11, 16).replace(':', '');
    if (!byDay.has(d)) byDay.set(d, new Map());
    byDay.get(d).set(t, { t, o: +b.open, h: +b.high, l: +b.low, c: +b.close, v: +b.volume });
  }
  const out = [];
  for (const [d, m] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const bars = TIMES.map((t) => m.get(t) || null);
    if (bars.some((x) => !x)) continue; // 不完整的一天（集合竞价/停牌等）不用
    out.push({ d: d.replace(/-/g, ''), bars });
  }
  return out;
}

function fromArchive(path) {
  if (!path || !existsSync(path)) return [];
  const arr = JSON.parse(readFileSync(path, 'utf8'));
  const out = [];
  for (const x of arr) {
    if (!x || !Array.isArray(x.y) || x.y.length !== 50 || !Array.isArray(x.v) || x.v.length !== 48) continue;
    const y = [...x.y.slice(1, 25), ...x.y.slice(26, 50)]; // 去掉 09:30 与 13:00 两个格点，留 48 根
    out.push({ d: String(x.d).replace(/-/g, ''), prev: x.prev, y, v: x.v.map(Number), hi: x.hi48.map(Number), lo: x.lo48.map(Number), fromArchive: true });
  }
  return out;
}

async function runStock(st) {
  const sina = await sina5m(st.code);
  const arch = fromArchive(st.archive);
  console.log(st.name, 'sina days', sina.length, sina[0]?.d, '→', sina[sina.length - 1]?.d);
  if (arch.length) console.log(st.name, 'archive days', arch.length, arch[0]?.d, '→', arch[arch.length - 1]?.d);

  const byDate = new Map();
  for (const a of arch) byDate.set(a.d, a);
  for (const s of sina) byDate.set(s.d, s);

  // 按日期排序，算 prev（昨收）与 y/hi/lo（相对昨收 %）
  const dates = [...byDate.keys()].sort();
  const days = [];
  let prevClose = null;
  for (const d of dates) {
    const r = byDate.get(d);
    let day;
    if (r.fromArchive) {
      day = { d, prev: +r.prev, y: r.y.map(Number), v: r.v, hi: r.hi, lo: r.lo };
      prevClose = +(r.prev * (1 + r.y[r.y.length - 1] / 100)).toFixed(4);
    } else {
      const close = r.bars[47].c;
      if (prevClose == null) {
        // 第一天没有昨收：用新浪当日 open 作近似（仅影响首日）
        prevClose = r.bars[0].o;
      }
      const y = r.bars.map((b) => +(((b.c / prevClose) - 1) * 100).toFixed(3));
      const hi = r.bars.map((b) => +(((b.h / prevClose) - 1) * 100).toFixed(3));
      const lo = r.bars.map((b) => +(((b.l / prevClose) - 1) * 100).toFixed(3));
      day = { d, prev: prevClose, y, v: r.bars.map((b) => Math.round(b.v)), hi, lo };
      prevClose = close;
    }
    days.push(day);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    code: st.code,
    name: st.name,
    times: TIMES,
    days,
  };
  writeFileSync(st.out, JSON.stringify(out));
  console.log(`wrote ${st.out}: ${days.length} days（${days[0].d} → ${days[days.length - 1].d}）、48 根/日`);
}

for (const st of STOCKS) {
  try { await runStock(st); } catch (e) { console.error(st.code, 'FAILED', e.message); process.exitCode = 1; }
}
