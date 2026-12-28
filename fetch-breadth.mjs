// 广度（温度 v2 的原料）：通达信盘后包 tdx-cache/YYYYMMDD.zip → compute-breadth.py → breadth.json
// 每日日更里跑：缺哪天的 zip 就下哪天（正常只有当天 1 个），再整批重算广度指标。
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, readFileSync } from 'node:fs';

const DL = JSON.parse(readFileSync('daily-long.json', 'utf8'));
const dates = ([...new Set((DL.series.sh.bars || []).map((b) => b.d).filter(Boolean))].sort()).slice(-250);
const ymdOf = (d) => d.replace(/-/g, '');

function okZip(f) {
  try { const b = readFileSync(f).subarray(0, 4); return b.length === 4 && b[0] === 0x50 && b[1] === 0x4b; } catch (e) { return false; }
}
function ensure(y) {
  const f = 'tdx-cache/' + y + '.zip';
  // 2026-12-28 16:01：通达信 16:10 才发布当天包，早了几分钟的请求拿到 404 网页（1480 B）；判断不能只看大小
  if (existsSync(f) && statSync(f).size > 100000 && okZip(f)) return true;
  for (let a = 0; a < 3; a++) {
    try {
      execFileSync('curl', ['-s', '-o', f, '--max-time', '120', 'https://www.tdx.com.cn/products/data/data/g4day/' + y + '.zip'], { stdio: 'ignore' });
    } catch (e) {}
    if (existsSync(f) && statSync(f).size > 100000 && okZip(f)) return true;
    if (a < 2) execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},15000)']);
  }
  return false;
}

let miss = 0;
for (const d of dates) {
  if (!ensure(ymdOf(d))) { miss++; console.log('下载失败', d); }
}
if (miss) console.log('缺包天数', miss);
console.log('广度 · 日期数', dates.length, '末日', dates[dates.length - 1]);
execFileSync('python', ['compute-breadth.py'], { stdio: 'inherit' });
