/**
 * corpus-calibrate.mjs —— 校准 gov.cn 要闻目录的 content_id 带（历史回填前置）
 *
 * 为什么要单独校准：content_id 随时间单调递增，但**增速会漂**
 *   （2026 年约 100 个/天，2025 年约 133/天，2024-09 约 140/天），
 * 直接按固定 rate 外推，一个月就会偏出几百个 id，实测多次全 0 命中。
 *
 * 做法（每约 4 秒一个月）：
 *   1. 用已知锚点 piecewise 线性插值，猜该月 15 号的 id
 *   2. 在 ±7500 范围内按 2500 步长开窗，每窗抽 40 个 id 探活，第一个有命中的窗即为候选带
 *   3. 在候选带内 step 2 细化，取最小存活 id 作为谱系起点，band = [min-300, min+3300]
 *
 * 用法：node corpus-calibrate.mjs 202401 202402 … 202602
 * 输出：corpus-bands.json  { "202401": [from, to], … }
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
  Referer: 'https://www.gov.cn/',
};
const ANCHORS = [
  // 老 CMS 段（/xinwen/YYYY-MM/DD/content_5xxxxxx.htm，2015–2023）——
  // 锚点取自中央经济工作会议通稿的真实 URL，每年一条，足够 piecewise 插值。
  // 老段 id 增速约 220–300/天，比新 CMS 段（140/天）快，固定 rate 外推必偏。
  { date: '2015-12-21', id: 5026332 },
  { date: '2016-12-16', id: 5149018 },
  { date: '2017-12-20', id: 5248899 },
  { date: '2018-12-21', id: 5350934 },
  { date: '2019-12-12', id: 5460670 },
  { date: '2020-12-18', id: 5571002 },
  { date: '2021-12-10', id: 5659796 },
  { date: '2022-12-16', id: 5732408 },
  // 2023 年段实测（2026-11-28 探针定位）：07 月最小存活 6889528、12 月 6919508，
  // 5 个月涨 29980 → 约 6000/月，比新 CMS 段（140/天 ≈ 4200/月）快。
  { date: '2023-07-01', id: 6889528 },
  { date: '2023-12-01', id: 6919508 },
  { date: '2024-09-15', id: 6975836 },
  { date: '2025-01-15', id: 6997496 },
  { date: '2026-03-15', id: 7061801 },
  { date: '2026-11-06', id: 7085401 },
];
const get = async (u) => {
  try {
    const r = await fetch(u, { headers: H });
    return r.status;
  } catch {
    return 0;
  }
};
const alive = async (ym, id) => (await get(`https://www.gov.cn/yaowen/liebiao/${ym}/content_${id}.htm`)) === 200;

function guessId(iso) {
  const t = new Date(iso + 'T00:00:00Z').getTime();
  const pts = ANCHORS.map((a) => ({ t: new Date(a.date + 'T00:00:00Z').getTime(), id: a.id }));
  if (t <= pts[0].t) return pts[0].id + Math.round(((t - pts[0].t) / 864e5) * 150);
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].t) {
      const a = pts[i - 1], b = pts[i];
      const f = (t - a.t) / (b.t - a.t);
      return Math.round(a.id + f * (b.id - a.id));
    }
  }
  const last = pts[pts.length - 1];
  return last.id + Math.round(((t - last.t) / 864e5) * 100);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probeWindow(ym, center) {
  const ids = [];
  for (let i = -240; i < 240; i += 12) ids.push(center + i);
  const res = await Promise.all(ids.map((id) => alive(ym, id).then((ok) => (ok ? id : null))));
  return res.filter((x) => x !== null);
}

async function calibrate(ym) {
  const mid = `${ym.slice(0, 4)}-${ym.slice(4, 6)}-15`;
  const est = guessId(mid);
  let center = null;
  for (const k of [0, -1, 1, -2, 2, -3, 3]) {
    const hits = await probeWindow(ym, est + k * 2500);
    if (hits.length) { center = Math.min(...hits) + 240; break; }
  }
  if (center === null) return null;
  // 细化：向两侧 step 2 找存活边界
  const near = [];
  for (let i = -300; i <= 300; i += 2) near.push(center + i);
  const res = await Promise.all(near.map((id) => alive(ym, id).then((ok) => (ok ? id : null))));
  const hit = res.filter((x) => x !== null);
  if (!hit.length) return null;
  const min = Math.min(...hit);
  return [min - 300, min + 3300];
}

const OUT = 'corpus-bands.json';
const bands = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const months = process.argv.slice(2);
for (const ym of months) {
  if (bands[ym]) { console.log(`${ym} 已有 ${bands[ym].join(':')}，跳过`); continue; }
  const b = await calibrate(ym);
  if (!b) { console.log(`${ym} ✗ 未找到 id 带`); continue; }
  bands[ym] = b;
  console.log(`${ym} ✓ ${b[0]}…${b[1]}`);
  writeFileSync(OUT, JSON.stringify(bands, null, 1));
  await sleep(300);
}
console.log(`\n共 ${Object.keys(bands).length} 个月已校准 → ${OUT}`);
