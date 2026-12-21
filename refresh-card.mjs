// 速查卡（A 股事件速查卡）日更：在 risk-ledger 里刷指数 → 重算超额 → 重出 HTML → 拷到本目录和 App assets
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RISK = resolve(HERE, '..', 'risk-ledger');
const SRC = resolve(RISK, 'out', 'shock-card.html');

function run(script) {
  const out = execFileSync(process.execPath, [script], { cwd: RISK, encoding: 'utf8', timeout: 180000 });
  return out;
}

try {
  const f = run('scripts/fetch-tencent.mjs');
  console.log(f.trim().split('\n').slice(-3).join('\n'));
  const c = run('scripts/compute.mjs');
  console.log(c.trim().split('\n')[0]);
  const b = run('scripts/build-card.mjs');
  console.log(b.trim().split('\n').slice(-1)[0]);
  if (!existsSync(SRC)) throw new Error('没有生成 out/shock-card.html');
  copyFileSync(SRC, resolve(HERE, 'shock-card.html'));
  const appCard = resolve(HERE, '..', 'astock-app', 'assets', 'card.html');
  if (existsSync(dirname(appCard))) copyFileSync(SRC, appCard);
  console.log('速查卡已更新', (statSync(SRC).size / 1024).toFixed(1) + ' KB');
} catch (e) {
  console.error('速查卡更新失败:', String(e.message || e).slice(0, 300));
  process.exit(1);
}
