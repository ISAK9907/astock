// 板块强度 · 当日缺口自愈
// 同花顺概念年线常常在 15:40 还没更新当天（12-24：388 只里 192 只停在昨天）。
// 在 fetch-sectors.mjs --refresh 之后跑：对「最后一根还不是今天」的概念，
// 用同花顺 realhead 快照（updateTime 必须 = 今天）补今天这一根 OHLC/量/额。
// 节流：串行；遇到 403/空响应不傻等 5 分钟 —— 有些 code 永久返回 Nginx forbidden（例 885412），
// 2026-12-29 原逻辑对每个这样的 code 等 5×60s，373 个缺口能把日更卡死。
// 现在每个 code 本 pass 只试 2 次（间隔 ~1s），失败的留到下一轮再试；整轮结束写一次缓存。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { expectedCloseDate } from './holidays.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const CACHE = 'sector-cache';
const kFile = `${CACHE}/klines.json`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function jget(url) {
  try {
    return execFileSync('curl', ['-4', '-s', '--max-time', '20', '-A', UA, '-H', 'Referer: https://q.10jqka.com.cn/', url],
      { maxBuffer: 32 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return ''; }
}

const kl = JSON.parse(readFileSync(kFile, 'utf8'));
const exp = expectedCloseDate(new Date());
const expC = exp.replace(/-/g, '');
const missing = () => Object.keys(kl).filter((c) => {
  const r = kl[c];
  return r && r.length && String(r[r.length - 1][0]) < expC;
});
const LIMIT = Number(process.env.LIMIT || 0);
const take = (arr) => (LIMIT > 0 ? arr.slice(0, LIMIT) : arr);
let pending = take(missing());
const total = pending.length;
console.log('sector-heal: 期望收盘日', exp, '· 缺口', total, '/', Object.keys(kl).length);
if (!total) process.exit(0);

let ok = 0, fail = 0, notReady = 0, blockedStreak = 0;
const MAX_ROUNDS = Math.max(1, Number(process.env.ROUNDS || 4));
for (let round = 0; round < MAX_ROUNDS && pending.length; round++) {
  let roundOk = 0;
  for (let i = 0; i < pending.length; i++) {
    const code = pending[i];
    let row = null, saw403 = false;
    for (let attempt = 0; attempt < 2 && !row; attempt++) {
      const txt = jget(`https://d.10jqka.com.cn/v6/realhead/48_${code}/last.js`);
      const mm = txt && txt.match(/\(([\s\S]*)\)\s*;?\s*$/);
      if (!mm) { saw403 = true; await sleep(700 + attempt * 1100); continue; }
      let it; try { it = JSON.parse(mm[1]).items; } catch (e) { await sleep(900); continue; }
      const up = String(it.updateTime || '');
      if (!up.startsWith(exp)) { notReady++; break; }   // 快照还停在昨天 → 今天先跳过
      const o = +it['7'], h = +it['8'], l = +it['9'], c = +it['10'], vol = +it['13'], amt = +it['19'], prev = +it['6'];
      if (!(o > 0 && h >= l && h >= c && l <= c && c > 0 && vol > 0 && amt > 0 && prev > 0)) { await sleep(800); continue; }
      const pct = (c / prev - 1) * 100, spct = Number(it['199112']);
      if (Number.isFinite(spct) && Math.abs(pct - spct) > 0.2) { console.log('pct mismatch', code, pct.toFixed(3), spct); await sleep(800); continue; }
      row = [expC, o, h, l, c, vol, amt];
    }
    if (!row) {
      fail++;
      if (saw403) {
        blockedStreak++;
        console.log('blocked/empty', code, 'round', round + 1);
        if (blockedStreak >= 6) { console.log('连续 6 个被限流，冷却 60s…'); blockedStreak = 0; await sleep(60000); }
      }
      await sleep(350); continue;
    }
    kl[code].push(row);
    blockedStreak = 0;
    const [, o, h, l, c, vol, amt] = row;
    // 同步写年线缓存（保持 quotebridge 包装），让第二天不用重抓
    try {
      const f = `${CACHE}/k-${code}-2026.js`;
      const t = readFileSync(f, 'utf8');
      const m2 = t.match(/^([^(]+)\(([\s\S]*)\)\s*;?\s*$/);
      if (m2) {
        const j = JSON.parse(m2[2]);
        if (!String(j.data).includes(expC)) j.data = j.data + ';' + expC + ',' + [o, h, l, c, vol, amt].join(',') + ',,,,0';
        writeFileSync(f, m2[1] + '(' + JSON.stringify(j) + ')');
      }
    } catch (e) { console.log('cache write fail', code, e.message); }
    ok++; roundOk++; fail = Math.max(0, fail - 0);
    if (ok % 20 === 0) { writeFileSync(kFile, JSON.stringify(kl)); console.log('heal', ok, '/', total, 'remaining', missing().length); }
    await sleep(2000);
  }
  writeFileSync(kFile, JSON.stringify(kl));
  pending = take(missing());
  console.log('round', round + 1, 'done +', roundOk, '· remaining', pending.length, '· notReady', notReady);
  if (pending.length) await sleep(8000);
}
console.log('sector-heal DONE ok', ok, 'remaining', pending.length, 'notReady', notReady);
