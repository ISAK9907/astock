// 后台任务：刷新板块强度 → 部署。由 daily-update.mjs 在主流程发布之后拉起，
// 避免同花顺板块慢抓拖住整个日更（2026-12-31 事故）。
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
process.chdir(HERE);
const log = (s) => { try { appendFileSync('sector-post.log', `[${new Date().toLocaleString('zh-CN')}] ${s}\n`); } catch { /* ignore */ } };
const run = (args, timeout) => execFileSync(process.execPath, args, { stdio: 'ignore', timeout });
log('sector post start');
try {
  run(['refresh-sectors.mjs'], 20 * 60 * 1000);
  log('refresh-sectors OK');
  run(['deploy-pages.mjs'], 6 * 60 * 1000);
  log('deploy OK');
} catch (e) {
  log(`FAIL ${e.status ?? '?'} ${String(e.message).slice(0, 120)}`);
  process.exit(1);
}
