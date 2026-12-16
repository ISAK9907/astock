// 日更步骤：把「盘中曾触及跌停」数据补到最新交易日（只补缺口，不重扫全窗口）
// 数据源：新浪日线（fetch-dt-touch-sina.mjs）。已有窗口在 dt-touch.json 里保持不动。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const F = join(ROOT, 'dt-touch.json');
const today = new Date().toISOString().slice(0, 10);

let last = null;
if (existsSync(F)) {
  try {
    const j = JSON.parse(readFileSync(F, 'utf8'));
    const ks = Object.keys(j.days || {}).sort();
    last = ks[ks.length - 1] || null;
  } catch { /* 损坏当作没有 */ }
}

if (last && last >= today) {
  console.log(`盘中跌停数据已是 ${last}，跳过`);
  process.exit(0);
}

const from = last ? new Date(new Date(last + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10) : '2026-10-24';
console.log(`补盘中跌停：${from} → ${today}`);
try {
  execFileSync(process.execPath, [join(ROOT, 'fetch-dt-touch-sina.mjs'), '--from', from, '--to', today, '--conc', '6'], {
    cwd: ROOT, stdio: 'inherit',
  });
} catch (e) {
  console.error('补盘中跌停失败（不阻断）：', e.message);
  process.exit(0); // 软失败：日更继续
}
