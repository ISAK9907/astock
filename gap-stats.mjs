// 开盘缺口 → 当天走势 的「活回测」。每天盘后随 fetch-stocks 重跑，输出 gap-stats.json 供页面渲染。
//
// 用户需求（2026-11-05 定稿，方案三）：
//   - 只统计**个股**（gap-symbols.json 清单，含已清仓标的，清仓不删）；
//   - 每只个股用**自己的 σ** 分档（不统一用固定百分比）；
//   - 时间窗**近一年**（同时给全历史做对比，让用户看到规律随风格漂移）；
//   - 每档做二项显著性检验，标「强 / 中 / 弱 / 微」四档（见 grade.mjs）：
//       p<0.05 → 强、p<0.10 → 中、不显著 → 弱、n<20 样本不足 → 微；
//   - **活的**：每天盘后 stocks.json 更新后重跑，最新一个交易日的 (开盘缺口, 当天走势) 自动进历史。
//
// 输入：stocks.json（含 o/h/l/c，见 fetch-stocks.mjs 2026-11-05 改动）
// 输出：gap-stats.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const S = JSON.parse(readFileSync('stocks.json', 'utf8'));
const RECENT_DAYS = 365;

// 个股 vs ETF/基金：A 股代码首字母即分界 —— 5(沪基金) / 1(深基金) 是 ETF/LOF，
// 其余（6沪主板、0深主板、3创业板、4/8/9北交所）都是个股。
// 缺口回测只做**个股**（用户定的），ETF 波动跟流动性/汇率走，混进来会失真。
const isIndividualStock = (code) => !/^[51]/.test(String(code));

// 标的清单是「活的」：
//   1. gap-symbols.json 是持久清单（含已清仓个股，清仓不删）—— 回测主体；
//   2. 当前持仓 holdings.local.json 里新出现的个股，自动补进清单并写回持久化；
//   3. 于是「新标的加仓 → 回测自动纳入；清仓 → 仍留在清单里继续回测」。
const SYMS = [];
{
  const existing = existsSync('gap-symbols.json') ? JSON.parse(readFileSync('gap-symbols.json', 'utf8')) : [];
  for (const g of existing) if (g.sym) SYMS.push(g);
  if (existsSync('holdings.local.json')) {
    const hold = JSON.parse(readFileSync('holdings.local.json', 'utf8'));
    let changed = false;
    for (const h of hold.holdings || []) {
      if (!h.code || !isIndividualStock(h.code)) continue;       // 跳过 ETF/基金
      const sym = (h.market || '') + String(h.code);
      if (SYMS.some((g) => g.sym === sym)) continue;
      SYMS.push({ name: h.name || String(h.code), sym });
      changed = true;
      console.log(`  ＋ 新个股入回测清单：${h.name}（${sym}）`);
    }
    if (changed) writeFileSync('gap-symbols.json', JSON.stringify(SYMS, null, 1) + '\n', 'utf8');
  }
}

// 二项检验（双侧，正态近似）
function binomP(k, n) {
  const p = k / n;
  const se = Math.sqrt(0.25 / n);
  if (se === 0) return 1;
  return 2 * (1 - normCdf(Math.abs(p - 0.5) / se));
}
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * x);
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  return 1 - d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
}
function verdict(n, up) {
  if (n < 20) return '微'; // 样本不足，不给结论
  const p = binomP(up, n);
  if (p < 0.05) return '强';
  if (p < 0.10) return '中';
  return '弱';
}

// 分档边界（σ 倍数），中间值代表该档
const BUCKETS = [
  { key: '深低开 ≤−2σ', lo: -Infinity, hi: -2, dir: 'low' },
  { key: '中低开 −2σ~−1σ', lo: -2, hi: -1, dir: 'low' },
  { key: '浅低开 −1σ~−0.5σ', lo: -1, hi: -0.5, dir: 'low' },
  { key: '平开 ±0.5σ', lo: -0.5, hi: 0.5, dir: 'flat' },
  { key: '浅高开 +0.5σ~+1σ', lo: 0.5, hi: 1, dir: 'high' },
  { key: '中高开 +1σ~+2σ', lo: 1, hi: 2, dir: 'high' },
  { key: '深高开 ≥+2σ', lo: 2, hi: Infinity, dir: 'high' },
];

// 从 bars 提取 (gap, 收盘/最低/最高相对开盘, month)，只保留 sinceDate 之后
function collect(bars, sinceDate) {
  const rows = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1];
    if (sinceDate && b.d < sinceDate) continue;
    if (!b.o || !p.c || !b.c || !b.h || !b.l) continue;
    rows.push({
      gap: ((b.o - p.c) / p.c) * 100,
      closeChg: ((b.c - b.o) / b.o) * 100,
      lowChg: ((b.l - b.o) / b.o) * 100,
      highChg: ((b.h - b.o) / b.o) * 100,
      month: +b.d.slice(5, 7),
    });
  }
  return rows;
}

// 对给定窗口的 rows 做 σ 分档 + 显著性
function bucketStats(rows, mean, std) {
  const out = [];
  for (const bk of BUCKETS) {
    const rs = rows.filter((r) => {
      const z = (r.gap - mean) / std;
      return z > bk.lo && z <= bk.hi;
    });
    if (!rs.length) continue;
    const n = rs.length;
    const up = rs.filter((r) => r.closeChg > 0).length;
    const avg = (fn) => rs.reduce((s, r) => s + fn(r), 0) / n;
    out.push({
      label: bk.key,
      dir: bk.dir,
      loAbs: bk.lo === -Infinity ? null : round2(mean + bk.lo * std),
      hiAbs: bk.hi === Infinity ? null : round2(mean + bk.hi * std),
      n,
      upPct: round1((up / n) * 100),
      closeAvg: round2(avg((r) => r.closeChg)),
      lowAvg: round2(avg((r) => r.lowChg)),
      highAvg: round2(avg((r) => r.highChg)),
      verdict: verdict(n, up),
    });
  }
  return out;
}

// 月度视图（粗分：高开≥+0.5σ / 低开≤−0.5σ）
function monthlyStats(rows, mean, std) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const r = rows.filter((x) => x.month === m);
    if (!r.length) continue;
    const hi = r.filter((x) => (x.gap - mean) / std >= 0.5);
    const lo = r.filter((x) => (x.gap - mean) / std <= -0.5);
    out.push({
      m,
      hiN: hi.length,
      hiLowPct: hi.length ? round1(((hi.filter((x) => x.closeChg < 0).length / hi.length) * 100)) : null,
      loN: lo.length,
      loHighPct: lo.length ? round1(((lo.filter((x) => x.closeChg > 0).length / lo.length) * 100)) : null,
    });
  }
  return out;
}

const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;

const out = {
  generatedAt: new Date().toISOString(),
  windowDays: RECENT_DAYS,
  note: '开盘缺口→当天走势。每只个股用自身σ分档（阈值随股票自适应）。verdict 四档：n<20=微（样本不足）；二项检验 p<0.05=强、p<0.10=中、否则弱。',
  stocks: [],
};

for (const g of SYMS) {
  const series = S.series?.[g.sym];
  if (!series?.bars?.length) continue;
  const bars = series.bars;
  const full = collect(bars, null);
  const lastD = bars[bars.length - 1].d;
  // 近一年起点：用日期字符串往前推（粗略按 365 天，不必精确到闰秒）
  const recentSince = new Date(new Date(lastD).getTime() - RECENT_DAYS * 86400000).toISOString().slice(0, 10);

  // 近一年窗口
  const recent = collect(bars, recentSince);
  const rn = recent.length;
  const rMean = rn ? recent.reduce((s, r) => s + r.gap, 0) / rn : 0;
  const rStd = rn ? Math.sqrt(recent.reduce((s, r) => s + (r.gap - rMean) ** 2, 0) / rn) : 0;

  // 全历史窗口
  const fn = full.length;
  const fMean = fn ? full.reduce((s, r) => s + r.gap, 0) / fn : 0;
  const fStd = fn ? Math.sqrt(full.reduce((s, r) => s + (r.gap - fMean) ** 2, 0) / fn) : 0;

  out.stocks.push({
    name: g.name,
    sym: g.sym,
    recent: {
      n: rn,
      mean: round2(rMean),
      sigma: round2(rStd),
      buckets: bucketStats(recent, rMean, rStd),
      monthly: monthlyStats(recent, rMean, rStd),
    },
    full: {
      n: fn,
      mean: round2(fMean),
      sigma: round2(fStd),
      buckets: bucketStats(full, fMean, fStd),
    },
  });
}

writeFileSync('gap-stats.json', JSON.stringify(out, null, 1), 'utf8');
console.log(`wrote gap-stats.json（${out.stocks.length} 只个股）`);
for (const s of out.stocks) {
  const sig = s.recent.buckets.filter((b) => b.verdict === '强' || b.verdict === '中');
  console.log(`  ${s.name}: 近一年 ${s.recent.n} 天 σ=${s.recent.sigma}%，显著档 ${sig.length} 个${sig.length ? '：' + sig.map((b) => b.label + ' 走高率' + b.upPct + '%').join('、') : ''}`);
}
