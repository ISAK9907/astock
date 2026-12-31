// 盘感页用：1 分钟收盘价归档（按日）→ intuition-m1.json / intuition-m1-byd.json
// 数据源：同花顺分时（今日，09:30–15:00，含 09:30）= 主；新浪 1 分钟（近 1500 根，约 6 个交易日）= 历史补充。
// 用途：按「1 分钟收盘价、每日重置」算 MACD(12,26,9)，与同花顺分时 MACD 口径一致。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STOCKS = [
  { code: '688256', sym: 'sh688256', name: '寒武纪', out: 'intuition-m1.json' },
  { code: '002594', sym: 'sz002594', name: '比亚迪', out: 'intuition-m1-byd.json' },
];

async function getText(url, headers = {}, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
      if (r.ok) { const t = await r.text(); if (t && t.length > 60) return t; }
    } catch (e) { /* retry */ }
    await sleep(1500 + Math.random() * 1500);
  }
  return null;
}

// 同花顺分时（今日）：rows = HHMM,price,amount,avg,vol
async function fetchThs(code) {
  const t = await getText(`http://d.10jqka.com.cn/v6/time/hs_${code}/last.js`, { Referer: 'http://stockpage.10jqka.com.cn/' });
  if (!t) return null;
  try {
    const a = t.indexOf('('), b = t.lastIndexOf(')');
    const o = JSON.parse(t.slice(a + 1, b));
    const v = o['hs_' + code] || o[Object.keys(o)[0]];
    const date = String(v.date || '').replace(/-/g, '');
    if (date.length !== 8) return null;
    const rows = String(v.data || '').split(';').map((s) => s.split(',')).filter((r) => r.length >= 2 && r[0] <= '1500' && r[0] >= '0930');
    if (rows.length < 200) return null;
    return { d: date, t: rows.map((r) => r[0]), c: rows.map((r) => +r[1]), src: 'ths' };
  } catch (e) { return null; }
}

// 新浪 1 分钟（近 1500 根）
async function fetchSina(sym) {
  const t = await getText(`https://quotes.sina.cn/cn/api/jsonp_v2.php/cb1/CN_MarketDataService.getKLineData?symbol=${sym}&scale=1&ma=no&datalen=1500`);
  if (!t) return [];
  try {
    const m = t.match(/\[.*\]/s); if (!m) return [];
    const arr = JSON.parse(m[0]);
    const by = {};
    for (const b of arr) {
      const day = String(b.day || '').slice(0, 10).replace(/-/g, '');
      const hhmm = String(b.day || '').slice(11, 16).replace(':', '');
      if (day.length !== 8 || !isFinite(+b.close)) continue;
      if (hhmm < '0930' || hhmm > '1500') continue;
      (by[day] = by[day] || []).push({ hhmm, c: +b.close });
    }
    return Object.keys(by).map((d) => {
      const rows = by[d].sort((a, b) => (a.hhmm < b.hhmm ? -1 : 1));
      return { d, t: rows.map((r) => r.hhmm), c: rows.map((r) => r.c), src: 'sina' };
    }).filter((x) => x.c.length >= 200);
  } catch (e) { return []; }
}

async function runStock(st) {
  const out = existsSync(st.out) ? JSON.parse(readFileSync(st.out, 'utf8')) : { code: st.code, days: {} };
  if (!out.days) out.days = {};

  const ths = await fetchThs(st.code);
  const sinaDays = await fetchSina(st.sym);
  let added = 0, updated = 0;
  for (const d of sinaDays) {
    if (!out.days[d.d]) { out.days[d.d] = { t: d.t, c: d.c, src: 'sina' }; added++; }
    else if (out.days[d.d].src === 'sina' && out.days[d.d].c.length !== d.c.length) { out.days[d.d] = { t: d.t, c: d.c, src: 'sina' }; updated++; }
  }
  if (ths) {
    const prev = out.days[ths.d];
    if (!prev || prev.src !== 'ths' || prev.c.length !== ths.c.length) { out.days[ths.d] = { t: ths.t, c: ths.c, src: 'ths' }; updated++; }
  }
  const keys = Object.keys(out.days).sort();
  if (keys.length > 130) for (const k of keys.slice(0, keys.length - 130)) delete out.days[k];
  out.updatedAt = new Date().toISOString();
  out.code = st.code;
  writeFileSync(st.out, JSON.stringify(out));
  const ds = Object.keys(out.days).sort();
  console.log(`${st.name} ${st.out} days=${ds.length} (${ds[0]}~${ds[ds.length - 1]}) src=ths:${ths ? ths.d : '-'} sina:${sinaDays.length} added:${added} updated:${updated}`);
}

for (const st of STOCKS) {
  try { await runStock(st); } catch (e) { console.error(st.code, 'FAILED', e.message); process.exitCode = 1; }
}
