// 寒武纪日K（新浪 240 分钟 K 线）→ intuition-kline.json，供盘感页「经典案例」弹窗画日K
// 用法：node fetch-intuition-kline.mjs
import { writeFileSync } from 'node:fs';

const CODE = 'sh688256';
const OUT = 'intuition-kline.json';
const URL = `https://quotes.sina.cn/cn/api/jsonp_v2.php/cb1/CN_MarketDataService.getKLineData?symbol=${CODE}&scale=240&ma=no&datalen=300`;

async function main() {
  const r = await fetch(URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error('sina kline http ' + r.status);
  const txt = await r.text();
  const m = txt.match(/^[^(]*\(([\s\S]*)\)\s*;?\s*$/);
  if (!m) throw new Error('bad jsonp: ' + txt.slice(0, 80));
  const arr = JSON.parse(m[1]);
  const bars = arr
    .map((x) => ({
      d: String(x.day || '').replace(/-/g, ''),
      o: +x.open,
      h: +x.high,
      l: +x.low,
      c: +x.close,
      v: +x.volume || 0,
    }))
    .filter((x) => /^\d{8}$/.test(x.d) && x.o > 0 && x.h > 0 && x.l > 0 && x.c > 0);
  if (bars.length < 30) throw new Error('too few bars: ' + bars.length);
  const out = { code: CODE, updatedAt: new Date().toISOString(), source: 'sina 240', bars };
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${OUT}: ${bars.length} bars ${bars[0].d} ~ ${bars[bars.length - 1].d}`);
}

main().catch((e) => { console.error('fetch-intuition-kline failed:', e.message); process.exit(1); });
