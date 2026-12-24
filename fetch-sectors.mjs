// 板块强度 · 数据抓取（同花顺主源）
// 1) 概念列表 39 页 → cid/名称/成分股数   2) 每个概念详情页 → 指数代码 885xxx/886xxx
// 3) 每个指数代码 → 年线 2024/2025/2026 → 缓存到 sector-cache/
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const CACHE = 'sector-cache';
mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function curl(url, ref = 'https://q.10jqka.com.cn/gn/', maxTime = 15) {
  try {
    const buf = execFileSync('curl', ['-4', '-s', '--max-time', String(maxTime), '-A', UA, '-H', `Referer: ${ref}`, url], { maxBuffer: 64 * 1024 * 1024 });
    return buf;
  } catch (e) { return Buffer.alloc(0); }
}
const gbk = (buf) => new TextDecoder('gbk').decode(buf);
async function pool(items, n, fn, gap = 120) {
  let i = 0; const out = [];
  const workers = Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
      if (gap) await sleep(gap);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------- 1. 概念列表 ----------
const listFile = `${CACHE}/concept-list.json`;
let concepts = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : null;
if (!concepts) {
  concepts = [];
  for (let p = 1; p <= 39; p++) {
    const url = p === 1 ? 'http://q.10jqka.com.cn/gn/' : `http://q.10jqka.com.cn/gn/index/field/addtime/order/desc/page/${p}/`;
    let t = gbk(curl(url));
    let i = t.indexOf('<tbody>'), j = t.indexOf('</tbody>', i);
    let seg = i >= 0 ? t.slice(i, j) : '';
    let rows = [...seg.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => {
      const tr = m[1];
      const c = tr.match(/\/gn\/detail\/code\/(\d+)\/"[^>]*>([^<]+)</);
      if (!c) return null;
      const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => x[1].replace(/<[^>]+>/g, '').trim());
      return { cid: c[1], name: c[2].trim(), date: tds[0] || '', stocks: Number(tds[4]) || 0 };
    }).filter(Boolean);
    if (!rows.length) { console.log('page', p, 'empty'); break; }
    concepts.push(...rows);
    console.log('list page', p, rows.length, 'total', concepts.length);
    await sleep(200);
  }
  const seen = new Set(); concepts = concepts.filter((c) => (seen.has(c.cid) ? false : (seen.add(c.cid), true)));
  writeFileSync(listFile, JSON.stringify(concepts, null, 0));
}
console.log('概念数', concepts.length);

// ---------- 2. 详情页 → 指数代码 ----------
const codeFile = `${CACHE}/concept-codes.json`;
const codes = existsSync(codeFile) ? JSON.parse(readFileSync(codeFile, 'utf8')) : {};
const todo = concepts.filter((c) => !codes[c.cid]);
if (todo.length) {
  let done = 0;
  await pool(todo, 3, async (c) => {
    const t = gbk(curl(`https://q.10jqka.com.cn/gn/detail/code/${c.cid}/`));
    const m = t.match(/id="clid" value='(\d+)'/);
    if (m) codes[c.cid] = m[1];
    done++;
    if (done % 40 === 0) { writeFileSync(codeFile, JSON.stringify(codes)); console.log('detail', done, '/', todo.length, 'mapped', Object.keys(codes).length); }
  }, 100);
  writeFileSync(codeFile, JSON.stringify(codes));
}
console.log('映射', Object.keys(codes).length, '/', concepts.length);

// ---------- 3. 年线 ----------
const kFile = `${CACHE}/klines.json`;
const klines = existsSync(kFile) ? JSON.parse(readFileSync(kFile, 'utf8')) : {};
let extraCodes = [];
try { extraCodes = Object.keys(JSON.parse(readFileSync(`${CACHE}/universe.json`, 'utf8'))); } catch (e) {}
const idxCodes = [...new Set([...Object.values(codes), ...extraCodes])];
const todoK = process.argv.includes('--refresh') ? idxCodes.slice() : idxCodes.filter((c) => !klines[c]);
console.log('待抓年线', todoK.length);
if (todoK.length) {
  let done = 0;
  await pool(todoK, 6, async (code) => {
    const rows = [];
    for (const y of ['2024', '2025', '2026']) {
      const f = `${CACHE}/k-${code}-${y}.js`;
      let txt;
      const refresh = process.argv.includes('--refresh') && y === String(new Date().getFullYear());
      if (existsSync(f) && !refresh) txt = readFileSync(f, 'utf8');
      else {
        let got = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          const buf = curl(`https://d.10jqka.com.cn/v6/line/48_${code}/01/${y}.js`, 'https://q.10jqka.com.cn/', 20);
          txt = buf.toString('utf8');
          if (txt.includes('(') && txt.length > 500) { writeFileSync(f, txt); got = true; break; }
          await sleep(500 + attempt * 500);
        }
        // 刷新失败（限流/超时）→ 回落旧缓存，别把这一年的数据丢掉
        if (!got && existsSync(f)) txt = readFileSync(f, 'utf8');
      }
      const mm = txt.match(/\(([\s\S]*)\)\s*;?\s*$/);
      if (!mm) continue;
      try {
        const j = JSON.parse(mm[1]);
        const d = String(j.data || '');
        for (const seg of d.split(';')) {
          const p = seg.split(',');
          if (p.length < 7 || !/^\d{8}$/.test(p[0])) continue;
          rows.push([p[0], Number(p[1]), Number(p[2]), Number(p[3]), Number(p[4]), Number(p[5]), Number(p[6])]);
        }
      } catch (e) {}
    }
    rows.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const prevRows = klines[code];
    if (!prevRows || rows.length >= prevRows.length) klines[code] = rows;   // 只许变多不许变少
    done++;
    if (done % 30 === 0) { writeFileSync(kFile, JSON.stringify(klines)); console.log('kline', done, '/', todoK.length, 'rows', rows.length); }
  }, 0);
  writeFileSync(kFile, JSON.stringify(klines));
}
console.log('DONE 年线', Object.keys(klines).length, '个概念指数');
