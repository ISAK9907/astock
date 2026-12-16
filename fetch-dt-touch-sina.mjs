// 补「盘中曾触及跌停」数据：新浪日线（low / close / day），只追加不覆盖旧窗口。
// 用法：node fetch-dt-touch-sina.mjs [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--dry]
// 判定：limitPct 按板块（创业板/科创板 20%、北交所 30%、ST 5%、其余 10%），
//       low <= 涨停价阈值 记 touch，close <= 阈值 记 close（与既有 dt-touch 同口径）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, 'dt-touch.json');
const UNI = join(ROOT, 'stock-universe.json');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const DRY = args.includes('--dry');
const CONC = Number(arg('--conc', 6));
const TO = arg('--to', new Date().toISOString().slice(0, 10));
const FROM = arg('--from', '2026-10-24');
const PAD = 12; // 往前多取一些，保证 FROM 前有基准

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';

function limitPct(sym, name) {
  if (sym.startsWith('bj')) return 30;
  if (/^sh688|^sh689/.test(sym)) return 20;
  if (/^sz300|^sz301|^sz302/.test(sym)) return 20;
  if (/ST|\*ST/i.test(name)) return 5;
  return 10;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(sym, datalen) {
  const url = `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${datalen}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://finance.sina.com.cn/' } });
      if (!r.ok) throw new Error('http ' + r.status);
      const t = await r.text();
      const j = JSON.parse(t);
      if (!Array.isArray(j) || !j.length) throw new Error('empty');
      return j;
    } catch (e) {
      if (attempt === 2) throw e;
      await sleep(400 * (attempt + 1));
    }
  }
}

(async () => {
  const uni = JSON.parse(readFileSync(UNI, 'utf8')).stocks;
  const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { days: {} };
  const oldDays = (old.days && typeof old.days === 'object') ? old.days : {};
  const days = {};

  // 需要多少根：以交易日密度估算（大约 1.45 根/自然日），上限 240
  const fromD = new Date(FROM + 'T00:00:00Z');
  const toD = new Date(TO + 'T00:00:00Z');
  const spanDays = Math.round((toD - fromD) / 864e5) + PAD;
  const datalen = Math.min(240, Math.max(20, Math.ceil(spanDays * 1.5)));
  console.log('区间', FROM, '→', TO, '· datalen', datalen, '· 股票', uni.length, '· 并发', CONC);

  let done = 0, failed = 0;
  const failList = [];
  const startedAt = Date.now();

  async function worker(queue) {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      const { sym, name } = item;
      try {
        const bars = await fetchOne(sym, datalen);
        const limPct = limitPct(sym, name);
        for (let i = 1; i < bars.length; i++) {
          const b = bars[i], pb = bars[i - 1];
          const d = String(b.day || '').slice(0, 10);
          if (d < FROM || d > TO) continue;
          const lim = Math.round(Number(pb.close) * (1 - limPct / 100) * 100) / 100;
          const low = Number(b.low), close = Number(b.close);
          if (!(low > 0) || !(close > 0)) continue;
          if (low <= lim + 0.0049) { (days[d] ||= { touch: 0, close: 0 }); days[d].touch++; }
          if (close <= lim + 0.0049) { (days[d] ||= { touch: 0, close: 0 }); days[d].close++; }
        }
      } catch (e) {
        failed++;
        if (failList.length < 20) failList.push(sym + ' ' + e.message);
      }
      done++;
      if (done % 500 === 0) {
        const el = ((Date.now() - startedAt) / 1000).toFixed(0);
        console.log(`  ${done}/${uni.length} 只 · 失败 ${failed} · 命中 ${Object.keys(days).length} 天 · ${el}s`);
        try { writeFileSync(OUT + '.partial.json', JSON.stringify({ at: new Date().toISOString(), from: FROM, to: TO, days })); } catch {}
      }
      await sleep(30);
    }
  }

  const queue = uni.slice();
  await Promise.all(Array.from({ length: CONC }, () => worker(queue)));

  const hit = Object.keys(days).length;
  console.log(`扫完 ${uni.length} 只，失败 ${failed}，用时 ${((Date.now() - startedAt) / 1000).toFixed(0)}s`);
  console.log('命中天数', hit, '| 范围', Object.keys(days).sort()[0], '→', Object.keys(days).sort().slice(-1)[0]);
  if (failList.length) console.log('失败样例:', failList.slice(0, 6).join(' | '));

  // 抽样对照：打印几天
  for (const d of Object.keys(days).sort().slice(-6)) console.log(' ', d, JSON.stringify(days[d]));

  if (DRY) { console.log('--dry：未写文件'); return; }
  // 防清空：至少要有 15 个交易日命中、且不低于区间交易日数的 60%
  const expectDays = Math.round(((toD - fromD) / 864e5) * 0.62);
  if (hit < 15 || hit < expectDays * 0.6) {
    console.log('命中天数过少（' + hit + '/' + expectDays + '），拒绝覆盖已有数据');
    writeFileSync(OUT + '.failed.json', JSON.stringify({ at: new Date().toISOString(), from: FROM, to: TO, failed, hit }, null, 1));
    process.exit(2);
  }

  // 合并：旧窗口保留，新窗口覆盖/追加
  const mergedDays = { ...oldDays, ...days };
  const out = {
    ...old,
    note: old.note || '盘中触及跌停（半透明大圈），2026-10-24 起由新浪日线补',
    window: { start: old.window?.start || '2023-11-20', end: TO },
    keys: old.keys || ['touch', 'close'],
    days: mergedDays,
    fetchedAt: new Date().toISOString(),
    source: 'sina-kline (2026-10-24 起) + baostock (更早)',
  };
  writeFileSync(OUT, JSON.stringify(out));
  console.log('已写入', OUT, '· 总天数', Object.keys(mergedDays).length);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
