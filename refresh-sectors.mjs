// 板块强度 · 日更入口：抓当年年线（含当日）→ 重算 → 重出 sector-strength.html → 同步 App 内置资源
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';

import { existsSync as _ex } from 'node:fs';
// 云端（GitHub Actions）没有 sector-cache（7MB+ 年线缓存不入库）→ 跳过，保留仓库里已有的 sector-strength.html
if (!_ex('sector-cache/klines.json')) {
  console.log('无 sector-cache/klines.json：跳过板块强度重算（云端/新环境），保留仓库里已有页面');
  process.exit(0);
}
const run = (args) => execFileSync(process.execPath, args, { stdio: 'inherit' });
run(['fetch-sectors.mjs', '--refresh']);
run(['sector-heal.mjs']);
run(['compute-sectors.mjs']);
run(['build-sector-page.mjs']);
const dst = '../astock-app/assets/sector-strength.html';
try { if (existsSync('sector-strength.html')) { copyFileSync('sector-strength.html', dst); console.log('已同步 App 资源', dst); } } catch (e) { console.log('同步 App 资源失败（忽略）', e.message); }
