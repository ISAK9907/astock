/**
 * corpus-reparse.mjs —— 重抓 corpus.jsonl 里的每篇正文，用修正后的规则重算 date
 *
 * 为什么需要：首版日期取「全页第一个 20XX-XX-XX」，2024 年老模板页里有固定的
 * 2025-03-02 之类噪声，75 篇里 20 篇日期被带错（全挤在几个固定值上），
 * 演化链会整体错位。正文本身没错，只需重抓重算日期。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extractBody, meetingType, dateFromHtml } from './corpus-fetch.mjs';

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
  Referer: 'https://www.gov.cn/',
};
const rows = readFileSync('corpus.jsonl', 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
console.log(`重解析 ${rows.length} 篇…`);

const out = [];
let fixed = 0, failed = 0;
for (const r of rows) {
  const ym = (r.url.match(/\/(\d{6})\//) || [])[1];
  let html;
  try {
    const res = await fetch(r.url, { headers: H });
    if (res.status !== 200) { console.log(`  ✗ ${res.status} ${r.url}`); failed++; continue; }
    html = await res.text();
  } catch (e) {
    console.log(`  ✗ ${e.message} ${r.url}`); failed++; continue;
  }
  const { text, ok } = extractBody(html);
  if (!ok) { console.log(`  ! 正文过短 ${r.url}`); failed++; continue; }
  const date = dateFromHtml(html, ym);
  const type = meetingType(r.title) || r.type;
  if (date !== r.date) { console.log(`  ~ ${r.date} → ${date}  ${r.title.slice(0, 30)}`); fixed++; }
  out.push({ ...r, date, type, text, chars: text.length, reparsedAt: new Date().toISOString() });
  await new Promise((res) => setTimeout(res, 120));
}

out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
writeFileSync('corpus.jsonl', out.map((r) => JSON.stringify(r)).join('\n') + '\n');
console.log(`\n完成：保留 ${out.length} 篇、失败 ${failed}、日期修正 ${fixed}`);
const bad = out.filter((r) => r.date.startsWith('~'));
console.log(`其中 ${bad.length} 篇用兜底日期（前缀 ~，不可信）：`);
for (const b of bad) console.log(`  ~ ${b.date.slice(1)}  ${b.title.slice(0, 40)}`);
