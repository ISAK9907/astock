// 用东财跌停池补指定历史日（少数近期日仍可取到完整分层），只补缺失日
import { readFileSync, writeFileSync } from 'node:fs';
import { fetchJson } from './sources.mjs';

const UT = '7eea3edcaed734bea9cbfc24409ed989';
const BIG = 3e10, MID = 5e9;
const DAYS = process.argv.slice(2);
const caps = JSON.parse(readFileSync('caps.json', 'utf8')).caps;
const totalCap = caps.reduce((a, c) => a + (c.cap || 0), 0);
const cons = JSON.parse(readFileSync('constituents.json', 'utf8'));
const members = new Set();
for (const k of ['hs300', 'zz500']) for (const m of cons[k] ?? []) members.add(m.code.split('.').pop());

const data = JSON.parse(readFileSync('dt-counts.json', 'utf8'));
for (const iso of DAYS) {
  if (data.counts[iso]) { console.log(iso, '已有，跳过'); continue; }
  const compact = iso.replace(/-/g, '');
  let pool = null;
  for (const sort of ['fund%3Aasc', 'fbt%3Aasc']) {
    const url = `https://push2ex.eastmoney.com/getTopicDTPool?ut=${UT}&dpt=wz.ztzt&Pageindex=0&pagesize=800&sort=${sort}&date=${compact}`;
    try {
      const j = await fetchJson(url, { headers: { Referer: 'https://quote.eastmoney.com/' }, retries: 2, baseDelay: 1200 });
      const p = j?.data?.pool;
      if (p && p.length) { pool = p; break; }
    } catch (e) { console.log(iso, sort.slice(0, 3), 'ERR', e.message.slice(0, 50)); }
  }
  if (!pool) { console.log(iso, '取不到跌停池，仍缺'); continue; }
  const rec = { dt: 0, n: caps.length, dtCap: 0, allCap: totalCap, big: 0, mid: 0, small: 0, mBig: 0, mMid: 0, mSmall: 0, mem: 0, memN: members.size, noCap: 0, zt: 0 };
  for (const x of pool) {
    const cap = typeof x.ltsz === 'number' && x.ltsz > 0 ? x.ltsz : 0;
    rec.dt++;
    if (cap) {
      rec.dtCap += cap;
      if (cap >= BIG) rec.big++; else if (cap >= MID) rec.mid++; else rec.small++;
    }
    if (members.has(x.c)) rec.mem++;
  }
  rec._est = 'eastmoney';
  data.counts[iso] = rec;
  console.log(iso, '补入', rec.dt, '家，市值占比', (rec.dtCap / rec.allCap * 100).toFixed(2) + '%');
}
data.counts = Object.fromEntries(Object.entries(data.counts).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync('dt-counts.json', JSON.stringify(data, null, 1), 'utf8');
console.log('wrote dt-counts.json');
