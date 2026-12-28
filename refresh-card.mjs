// 速查卡（A 股事件速查卡）日更：
//   1) risk-ledger 里刷指数 → 重算超额
//   2) 抓外部事件（海外/地缘、公司业绩、行业热点；失败沿用旧数据，不阻塞）
//   3) build-shock-card.mjs 合并 政策会议 124 + 风险台账 33（其中 2 起与政策合并）+ 外部事件 → shock-card.html
//      （build-shock-card.mjs 自己会 injectHide，并复制到 astock-app/assets/card.html）
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RISK = resolve(HERE, '..', 'risk-ledger');

function run(script, cwd, timeout) {
  return execFileSync(process.execPath, [script], { cwd, encoding: 'utf8', timeout: timeout || 180000 });
}

try {
  const f = run('scripts/fetch-tencent.mjs', RISK);
  console.log(f.trim().split('\n').slice(-3).join('\n'));
  const c = run('scripts/compute.mjs', RISK);
  console.log(c.trim().split('\n')[0]);

  // 外部事件：公开快讯抓取（软失败：沿用旧 world-events.json，不挡速查卡更新）
  try {
    const w = run('fetch-world-events.mjs', HERE, 120000);
    console.log(w.trim().split('\n').filter(Boolean).slice(0, 4).join('\n'));
  } catch (we) {
    console.warn('外部事件抓取失败（沿用旧数据继续）:', String((we.stderr || we.message || we)).slice(0, 200));
  }

  const b = run('build-shock-card.mjs', HERE, 120000);
  console.log(b.trim().split('\n').slice(-3).join('\n'));
  const OUT = resolve(HERE, 'shock-card.html');
  if (!existsSync(OUT)) throw new Error('没有生成 shock-card.html');
  console.log('速查卡已更新', (statSync(OUT).size / 1024).toFixed(1) + ' KB');
} catch (e) {
  console.error('速查卡更新失败:', String(e.message || e).slice(0, 300));
  process.exit(1);
}
