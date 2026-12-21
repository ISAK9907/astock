// 汇总同花顺概念指数池：gnSection(294) + 列表(50) + 扫描补充
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const U = {};
// 1) 列表（有 cid / stocks）
const list = JSON.parse(readFileSync('sector-cache/concept-list.json', 'utf8'));
const c2c = JSON.parse(readFileSync('sector-cache/concept-codes.json', 'utf8'));
for (const c of list) {
  const code = c2c[c.cid];
  if (code) U[code] = { name: c.name, cid: c.cid, stocks: c.stocks, from: 'list' };
}
// 2) gnSection（页面内嵌 JSON）
if (!existsSync('.shot/sec/gnsection.json')) {
  const html = new TextDecoder('gbk').decode(execFileSync('curl', ['-4', '-s', '--max-time', '20', '-A', 'Mozilla/5.0', 'https://q.10jqka.com.cn/gn/'], { maxBuffer: 64 * 1024 * 1024 }));
  const m = html.match(/id="gnSection" value='([^']+)'/);
  const sec = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
  writeFileSync('.shot/sec/gnsection.json', JSON.stringify(sec));
}
const sec = JSON.parse(readFileSync('.shot/sec/gnsection.json', 'utf8'));
for (const v of Object.values(sec)) {
  if (!U[v.platecode]) U[v.platecode] = { name: v.platename, cid: v.cid, from: 'gn' };
}
// 3) 扫描补充
if (existsSync('.shot/sec/scan-extra.json')) {
  const ex = JSON.parse(readFileSync('.shot/sec/scan-extra.json', 'utf8'));
  for (const [code, name] of Object.entries(ex)) if (!U[code]) U[code] = { name, from: 'scan' };
}
writeFileSync('sector-cache/universe.json', JSON.stringify(U, null, 0));
console.log('universe', Object.keys(U).length);
