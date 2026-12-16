/**
 * corpus-add-urls.mjs —— 按已知 URL 直接补语料（绕开 id 枚举）
 *
 * 为什么需要它：id 枚举一个月要几千个请求，gov.cn 一旦限速就退化成 6.7 个/秒，
 * 补 9 年历史要 20 小时。而关键会议（中央经济工作会议每年 1 次、政治局会议经济主题
 * 每季 1 次）的 URL 是固定的，直接抓一条就是一条，几百个请求就能补齐十年。
 *
 * 用法：node corpus-add-urls.mjs urls.txt [--dry]
 * urls.txt 每行一个 URL，# 开头是注释。
 * 去重按 URL，已在 corpus.jsonl 里的跳过。
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { extractBody, meetingType, dateFromHtml } from './corpus-fetch.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const P = (f) => path.join(HERE, f);
const args = process.argv.slice(2);
const FILE = args.find((a) => !a.startsWith('--'));
const DRY = args.includes('--dry');
if (!FILE) {
  console.error('用法：node corpus-add-urls.mjs urls.txt [--dry]');
  process.exit(2);
}

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36',
  Referer: 'https://www.gov.cn/',
};

const urls = readFileSync(P(FILE), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));
const existing = existsSync(P('corpus.jsonl'))
  ? readFileSync(P('corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : [];
const seen = new Set(existing.map((r) => r.url));

let ok = 0;
let skip = 0;
let fail = 0;
const added = [];

for (const url of urls) {
  if (seen.has(url)) {
    skip++;
    continue;
  }
  const ym = (url.match(/\/(20\d{2})-?(\d{2})\//) || [])[1] + (url.match(/\/(20\d{2})-?(\d{2})\//) || [])[2];
  let html = '';
  try {
    const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(20000) });
    if (!r.ok) {
      console.log(`  ✗ ${r.status} ${url}`);
      fail++;
      continue;
    }
    html = await r.text();
  } catch (e) {
    console.log(`  ✗ ${e.message.slice(0, 40)} ${url}`);
    fail++;
    continue;
  }
  const titleM = html.match(/<title>([\s\S]*?)<\/title>/i);
  const title = (titleM ? titleM[1] : '').replace(/__中国政府网|中国政府网/g, '').trim();
  const type = meetingType(title);
  if (!type) {
    console.log(`  · 不是会议通稿，跳过：${title.slice(0, 40)}`);
    fail++;
    continue;
  }
  const body = extractBody(html);
  const text = body && typeof body === 'object' ? body.text : String(body || '');
  if (text.length < 200) {
    console.log(`  ✗ 正文太短(${text.length})：${title.slice(0, 40)}`);
    fail++;
    continue;
  }
  const date = dateFromHtml(html, ym);
  const row = { url, date, type, title, text, chars: text.length, fetchedAt: new Date().toISOString() };
  added.push(row);
  console.log(`  ✓ ${type.padEnd(10)} ${date}  ${title.slice(0, 46)}`);
  ok++;
}

if (!DRY && added.length) {
  appendFileSync(P('corpus.jsonl'), added.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const all = [...existing, ...added];
  const byType = {};
  for (const r of all) byType[r.type] = (byType[r.type] || 0) + 1;
  const dates = all.map((r) => r.date).sort();
  writeFileSync(
    P('corpus-meta.json'),
    JSON.stringify(
      {
        lastRunAt: new Date().toISOString(),
        total: all.length,
        byType,
        earliest: dates[0],
        latest: dates[dates.length - 1],
        lastRunAdded: added.length,
      },
      null,
      2,
    ) + '\n',
  );
}

console.log(`\n新增 ${ok} 篇、已存在 ${skip} 篇、失败 ${fail} 篇${DRY ? '（dry，未写盘）' : ''}`);
