// 日更守卫：dt-counts.json 是否漏了最近交易日的跌停三维？
// 背景（2026-11-23）：9-25~11-19 的 34 个交易日整段没写进 dt-counts，
// 导致 dt-stats 的 daily 出现两个月空洞、恐慌散点图右端空一段，而日更仍报 rc=0。
// 这里在日更末尾检查最近 LOOKBACK 个交易日，缺的先用东财跌停池补（可取到近一个月），
// 补不到的只报错不硬造数据，退出码 1 便于上层把这一步记成软失败。
import { readFileSync, writeFileSync } from 'node:fs';
import { fetchJson } from './sources.mjs';

const UT = '7eea3edcaed734bea9cbfc24409ed989';
const BIG = 3e10, MID = 5e9;
const LOOKBACK = 40;

const caps = JSON.parse(readFileSync('caps.json', 'utf8')).caps;
const totalCap = caps.reduce((a, c) => a + (c.cap || 0), 0);
const cons = JSON.parse(readFileSync('constituents.json', 'utf8'));
const members = new Set();
for (const k of ['hs300', 'zz500']) for (const m of cons[k] ?? []) members.add(m.code.split('.').pop());

const long = JSON.parse(readFileSync('daily-long.json', 'utf8'));
const tradingDays = long.series.sh.bars.slice(-LOOKBACK).map((b) => b.d);
const data = JSON.parse(readFileSync('dt-counts.json', 'utf8'));
const missing = tradingDays.filter((d) => !data.counts[d]);
if (!missing.length) {
  console.log(`  dt 覆盖完整（最近 ${LOOKBACK} 个交易日都在）`);
  process.exit(0);
}
console.log(`  ⚠️ dt-counts 缺 ${missing.length} 天：${missing.join(' ')}`);

const filled = [], failed = [];
for (const iso of missing) {
  const compact = iso.replace(/-/g, '');
  let pool = null;
  for (const sort of ['fund%3Aasc', 'fbt%3Aasc']) {
    const url = `https://push2ex.eastmoney.com/getTopicDTPool?ut=${UT}&dpt=wz.ztzt&Pageindex=0&pagesize=800&sort=${sort}&date=${compact}`;
    try {
      const j = await fetchJson(url, { headers: { Referer: 'https://quote.eastmoney.com/' }, retries: 2, baseDelay: 1200 });
      const p = j?.data?.pool;
      if (p && p.length) { pool = p; break; }
      // tc=0 表示当天确实没有跌停，也算有数据
      if (j?.data && j.data.tc === 0) { pool = []; break; }
    } catch { /* 换下一个排序重试 */ }
  }
  if (!pool) { failed.push(iso); continue; }
  const rec = { dt: 0, n: caps.length, dtCap: 0, allCap: totalCap, big: 0, mid: 0, small: 0, mBig: 0, mMid: 0, mSmall: 0, mem: 0, memN: members.size, noCap: 0, zt: 0, _est: 'eastmoney-gapfill' };
  for (const x of pool) {
    const cap = typeof x.ltsz === 'number' && x.ltsz > 0 ? x.ltsz : 0;
    rec.dt++;
    if (cap) {
      rec.dtCap += cap;
      if (cap >= BIG) rec.big++; else if (cap >= MID) rec.mid++; else rec.small++;
    }
    if (members.has(x.c)) rec.mem++;
  }
  data.counts[iso] = rec;
  filled.push(`${iso}(${rec.dt})`);
}
if (filled.length) {
  data.counts = Object.fromEntries(Object.entries(data.counts).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync('dt-counts.json', JSON.stringify(data, null, 1), 'utf8');
  console.log(`  已补 ${filled.length} 天：${filled.join(' ')}`);
}
console.log('  提示：补进来的日子缺市值分层，analyze-dt 会把它们的「恐慌类型」标为未知');
process.exit(failed.length ? 1 : 0);
