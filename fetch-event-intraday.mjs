// 事件触发页「分时图」数据：近 ~105 个交易日的 5 分钟线 → event-intraday.json
//   node fetch-event-intraday.mjs
// 源：新浪 money 接口（quotes.sina.cn 的 getKLineData 上限 ~1950 根；money.finance.sina.com.cn 可到 5001 根 ≈ 105 个交易日）
// 标的：上证指数 sh000001 / 科创50 sh000688 / 中证2000 用 ETF 563300 代理（新浪没有 932000 的分钟线）
import { writeFileSync, existsSync, readFileSync } from 'node:fs';

const SLOTS = [];
const pad = (n) => String(n).padStart(2, '0');
for (let m = 575; m <= 690; m += 5) SLOTS.push(pad(Math.floor(m / 60)) + pad(m % 60)); // 09:35..11:30
for (let m = 785; m <= 900; m += 5) SLOTS.push(pad(Math.floor(m / 60)) + pad(m % 60)); // 13:05..15:00
const GRID = SLOTS.length; // 48

const SYMS = [
  { key: 'sh', code: 'sh000001', name: '上证指数', proxy: null },
  { key: 'kc50', code: 'sh000688', name: '科创50', proxy: null },
  { key: 'csi2000', code: 'sh563300', name: '中证2000', proxy: '中证2000ETF华泰柏瑞' },
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

async function fetchMin(code) {
  const url = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${code}&scale=5&ma=no&datalen=5000`;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://finance.sina.com.cn/' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      const j = JSON.parse(t);
      if (!Array.isArray(j)) throw new Error('非数组：' + String(t).slice(0, 60));
      return j;
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
}

const out = { generatedAt: new Date().toISOString(), slots: SLOTS, series: {} };
for (const s of SYMS) {
  const rows = await fetchMin(s.code);
  const days = {};
  for (const r of rows) {
    const d = String(r.day || '').slice(0, 10);
    const t = String(r.day || '').slice(11, 16).replace(':', '');
    const i = SLOTS.indexOf(t);
    if (!d || i < 0) continue;
    if (!days[d]) days[d] = new Array(GRID).fill(null);
    days[d][i] = Number(r.close);
  }
  // 只保留 48 档齐全的交易日
  const full = {};
  for (const d of Object.keys(days).sort()) {
    const arr = days[d];
    if (arr.filter((v) => v != null).length >= GRID - 2) full[d] = arr.map((v) => (v == null ? null : Math.round(v * 100) / 100));
  }
  out.series[s.key] = { name: s.name, proxy: s.proxy, days: full };
  const ds = Object.keys(full);
  console.log(`  ${s.key.padEnd(8)} ${s.name}${s.proxy ? '（' + s.proxy + ' 代理）' : ''} ${ds.length} 天 ${ds[0] || '-'} → ${ds.at(-1) || '-'}`);
}
if (!Object.values(out.series).some((s) => Object.keys(s.days).length)) {
  console.error('✗ 没有拿到任何分钟数据，保留旧文件');
  process.exit(1);
}
// 自愈：若旧文件里有更多历史天，保留旧天（只覆盖同一天）
if (existsSync('event-intraday.json')) {
  try {
    const old = JSON.parse(readFileSync('event-intraday.json', 'utf8'));
    for (const k of Object.keys(out.series)) {
      const o = old.series && old.series[k] && old.series[k].days;
      if (!o) continue;
      for (const d of Object.keys(o)) if (!out.series[k].days[d]) out.series[k].days[d] = o[d];
    }
  } catch {}
}
writeFileSync('event-intraday.json', JSON.stringify(out));
const total = Object.values(out.series).reduce((a, s) => a + Object.keys(s.days).length, 0);
console.log('wrote event-intraday.json', (JSON.stringify(out).length / 1024).toFixed(0) + ' KB', total + ' 天·标的');
