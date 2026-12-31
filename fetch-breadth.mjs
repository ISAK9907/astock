// 广度（温度 v2 的原料）：通达信盘后包 tdx-cache/YYYYMMDD.zip → compute-breadth.py → breadth.json
// 每日日更里跑：缺哪天的 zip 就下哪天（正常只有当天 1 个），再整批重算广度指标。
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';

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
  // 失败时下载到的是 404 网页/半截 zip；不能留在 tdx-cache 里，否则 compute-breadth.py
  // 遍历 *.zip 时会 BadZipFile 直接退出，连已有历史都不会重算。
  try { if (existsSync(f) && !(statSync(f).size > 100000 && okZip(f))) unlinkSync(f); } catch (e) {}
  return false;
}

let miss = 0;
for (const d of dates) {
  if (!ensure(ymdOf(d))) { miss++; console.log('下载失败', d); }
}
if (miss) console.log('缺包天数', miss);
console.log('广度 · 日期数', dates.length, '末日', dates[dates.length - 1]);
execFileSync('python', ['compute-breadth.py'], { stdio: 'inherit' });

// 通达信盘后包约 16:10 才发布；15:40 日更时今天往往还没包。
// 先用东财收盘快照补今天（provisional，源=eastmoney-close），保证温度/阶段卡当天可用；
// 之后通达信包到位再跑一次本脚本，compute-breadth.py 会用官方包覆盖整份 breadth.json。
function emBreadth(y) {
  const UT = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';
  const get = (url) => JSON.parse(execFileSync('curl.exe', ['-s', '--max-time', '25', '-H', 'User-Agent: Mozilla/5.0', '-H', 'Referer: https://quote.eastmoney.com/', url], { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 }));
  const fb = get('https://push2ex.eastmoney.com/getTopicZDFenBu?' + UT);
  if (!fb || !fb.data || String(fb.data.qdate) !== y || !fb.data.fenbu) return null;
  let up = 0, dn = 0, fl = 0;
  for (const b of fb.data.fenbu) for (const k in b) { const v = +k; if (v > 0) up += b[k]; else if (v < 0) dn += b[k]; else fl += b[k]; }
  if (up + dn + fl <= 100) return null;
  const ztJ = get('https://push2ex.eastmoney.com/getTopicZTPool?' + UT + '&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=' + y);
  const zbJ = get('https://push2ex.eastmoney.com/getTopicZBPool?' + UT + '&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=' + y);
  const dtJ = get('https://push2ex.eastmoney.com/getTopicDTPool?' + UT + '&Pageindex=0&pagesize=500&sort=fund%3Aasc&date=' + y);
  const ztPool = (ztJ.data && ztJ.data.pool) || [];
  const zt = ztJ.data && ztJ.data.tc != null ? +ztJ.data.tc : ztPool.length;
  const zb = zbJ.data && zbJ.data.tc != null ? +zbJ.data.tc : ((zbJ.data && zbJ.data.pool && zbJ.data.pool.length) || 0);
  if (!dtJ.data || (dtJ.data.tc == null && !dtJ.data.pool)) return null;
  const dt = dtJ.data.tc != null ? +dtJ.data.tc : dtJ.data.pool.length;
  let maxLb = 0; for (const p of ztPool) { const k = +p.lbc || 0; if (k > maxLb) maxLb = k; }
  const lb2 = ztPool.filter((p) => (+p.lbc || 0) >= 2).length;
  const tot = up + dn + fl;
  return { up, dn, fl, tot, rate: Math.round(1000 * up / tot) / 10, zt, dt, zb, maxLb, lb2, zbRate: zt + zb ? Math.round(1000 * zb / (zt + zb)) / 10 : null, yizi: 0, source: 'eastmoney-close' };
}
try {
  const B = JSON.parse(readFileSync('breadth.json', 'utf8'));
  let changed = false;
  for (const d of dates.slice(-10)) {
    const y = ymdOf(d);
    if (B[y]) continue;
    try {
      const r = emBreadth(y);
      if (r) { B[y] = r; changed = true; console.log('东财收盘快照补广度', d, JSON.stringify(r)); }
      else console.log('东财收盘快照不适用', d);
    } catch (e) { console.log('东财收盘快照失败', d, e && e.message); }
  }
  if (changed) writeFileSync('breadth.json', JSON.stringify(B), 'utf8');
} catch (e) { console.log('广度合并失败', e && e.message); }
