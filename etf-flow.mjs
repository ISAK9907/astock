/**
 * etf-flow.mjs —— 宽基/科技 ETF 份额变化 → 净申购额（「疑似国家队痕迹」的代理指标）
 *
 * 为什么要有它：
 *   中央汇金增持 ETF 从不发正式公告（2024 年以来一次都没有），所以只能从份额反推。
 *   份额增加 × 当日价格 ≈ 当日净申购金额。这是唯一能把「表态」和「钱」分开的客观量。
 *
 * ⚠ 两条硬约束（别在推送里说成「国家队进场」）：
 *   ① 份额 ≠ 国家队。宽基 ETF 净申购里同时有保险、理财、私募、个人；份额不含买方身份，
 *      抄底、套利、做市三种行为的份额特征完全相同，归因不唯一。
 *      可核验的对照：国金证券按「个人/机构持有为主」拆分的两条曲线 2026-10 同时转正；
 *      Choice 口径 9-28~11-26 股票型 ETF 净流入 8181 亿元——都不是汇金口径。
 *      瑞银的 4500–5500 亿元是机构估算，不是官方披露。
 *      → 对外措辞只能是「疑似国家队痕迹」，且必须附一句「份额变化含全部机构，非汇金专属口径」。
 *   ② 只能做事后归因，不能当当日实时信号。份额是 T−1 的日终登记结果（见下方期次口径），
 *      上交所约 22 点才更新 T 日数据，东财常慢一期。盘中拿不到当天申赎是必然而非 bug。
 *
 * 数据源（2026-11-27 实测）：
 *   主通道 东财 push2 单只查询，f84 = 总份额(股)、f116 = 总市值(元)、f43 = 最新价×1000
 *           http://push2.eastmoney.com/api/qt/stock/get?secid=<mkt>.<code>&fields=f43,f57,f58,f84,f116
 *           mkt: 上交所=1，深交所=0
 *           f116/f84 可反算出价格，与 f43 对不上说明数据错配 → 免费自校验
 *   校验   上交所官方 ETF 规模表（每日一次，只覆盖沪市）
 *           http://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_L&...
 *           需要 Referer: http://www.sse.com.cn/
 *
 * 期次口径（重要，别搞错）：
 *   f84 是 **T−1 收盘份额**，f116 用 **T 日价格**重估。
 *   三条独立证据（2026-11-27 收盘后实测）：
 *     1. 收盘后 f84 仍等于上交所 STAT_DATE=2026-11-26 那期
 *     2. 换手率反推：510300 成交量 3,028,034,519 ÷ 5.39729% = 561.03 亿份
 *     3. 用今日收盘价才得 561.03 亿份，用昨收得 589.80 亿份
 *   → 做不到盘中实时申赎监测；15:35 拿到 T−1 是必然而非偶发。
 *   → 所以入库判据是「份额有没有变」，不是「日期有没有变」；date 字段填份额期次，不是运行日。
 *
 * 用法：
 *   node etf-flow.mjs            # 正常跑一次，写 etf-flow.json / etf-flow.jsonl
 *   node etf-flow.mjs --dry      # 只打印不写盘
 *   node etf-flow.mjs --quiet    # 只在出错时输出（给 daily-update 用）
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { isTradingDay, lastTradingDayOnOrBefore } from './holidays.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const OUT_JSON = path.join(HERE, 'etf-flow.json');
const OUT_JSONL = path.join(HERE, 'etf-flow.jsonl');
const LOG = path.join(HERE, 'etf-flow.log');

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const QUIET = argv.includes('--quiet');

// ---- 标的：宽基 + 科技，沪市 5 只、深市 3 只 ----
// 覆盖逻辑：沪深300（两只不同管理人，防单一基金公司行为干扰）、中证500、
// 中证2000（小盘，用户持仓）、科创50（用户持仓）、创业板、芯片（两只）。
const ETFS = [
  { code: '510300', mkt: 1, name: '沪深300ETF华泰柏瑞' },
  { code: '510500', mkt: 1, name: '中证500ETF南方' },
  { code: '563300', mkt: 1, name: '中证2000ETF华泰柏瑞' },
  { code: '588000', mkt: 1, name: '科创50ETF华夏' },
  { code: '512760', mkt: 1, name: '芯片ETF国泰' },
  { code: '159915', mkt: 0, name: '创业板ETF易方达' },
  { code: '159919', mkt: 0, name: '沪深300ETF嘉实' },
  { code: '159995', mkt: 0, name: '芯片ETF华夏' },
];

// ---- 阈值：两个阈值不能混用 ----
// 判同期用 0.5%：价差 1% 会让 f116/f84 反推的份额偏移 1%，与「期次不同」的偏移量级接近。
// 判异常用 30%：确认不同期后，单日份额变化超过 30% 才当数据异常（正常申赎一天不会这么大）。
export const PERIOD_TOL = 0.005;
export const VALUE_TOL = 0.30;
// 东财自校验：f116/f84 反推价格 vs f43，超过 0.5% 说明数据错配
const SELFCHECK_TOL = 0.005;

const log = (m) => {
  const line = `[${new Date().toISOString()}] ${m}`;
  if (!QUIET || /^[!✗⚠]/.test(m)) console.log(line);
  if (!DRY) {
    try { appendFileSync(LOG, line + '\n'); } catch { /* 日志写不进去不影响主流程 */ }
  }
};

const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const pct = (a, b) => (a && b ? (a - b) / b : null);

/** 带超时的 fetch，失败返回 null（不抛，调度器不能被一次网络抖动搞死） */
async function jget(url, headers = {}, timeoutMs = 12000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', ...headers },
      signal: ac.signal,
    });
    if (!r.ok) return { err: `HTTP ${r.status}` };
    const t = await r.text();
    if (!t || t.trim() === 'null') return { err: '空响应' };
    return { text: t };
  } catch (e) {
    return { err: e.name === 'AbortError' ? '超时' : String(e.message || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

/** 东财 push2 单只：返回 { code, name, price, shares, mktCap, suspect } */
async function fetchEm(etf) {
  const url = `http://push2.eastmoney.com/api/qt/stock/get?secid=${etf.mkt}.${etf.code}` +
    `&fields=f43,f57,f58,f84,f116&_=${Date.now()}`;
  const r = await jget(url);
  if (r.err) return { ...etf, err: r.err };
  let j;
  try { j = JSON.parse(r.text); } catch { return { ...etf, err: 'JSON 解析失败' }; }
  const d = j?.data;
  if (!d) return { ...etf, err: 'data 为空' };

  const price = Number(d.f43) / 1000;      // f43 是 ×1000 的整数
  const shares = Number(d.f84);            // 股
  const mktCap = Number(d.f116);           // 元
  if (!Number.isFinite(price) || price <= 0) return { ...etf, err: `f43 异常(${d.f43})` };
  if (!Number.isFinite(shares) || shares <= 0) return { ...etf, err: `f84 异常(${d.f84})` };

  // 自校验：市值 ÷ 份额 应等于价格
  const implied = Number.isFinite(mktCap) && mktCap > 0 ? mktCap / shares : null;
  const drift = implied ? Math.abs(implied - price) / price : null;
  const suspect = drift != null && drift > SELFCHECK_TOL;

  return {
    ...etf,
    name: String(d.f58 || etf.name).trim() || etf.name,
    price: r2(price),
    shares,                                  // 股，保持整数精度
    mktCap: Number.isFinite(mktCap) ? mktCap : null,
    impliedPrice: r2(implied),
    drift: drift == null ? null : Math.round(drift * 1e5) / 1e5,
    suspect,
  };
}

/**
 * 上交所官方 ETF 规模表（只覆盖沪市）。
 * 返回 Map<code, {shares, statDate}>，shares 单位=份。
 * 全表 962 条 5 页，只取前 3 页足够覆盖我们的 5 只沪市标的；
 * 取不到就返回 null —— 校验是可选的，不能因为它挂了就整轮失败。
 */
async function fetchSse(etf) {
  const url = `http://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_L` +
    `&isPagination=true&pageHelp.pageSize=200&pageHelp.pageNo=${etf.page}` +
    `&pageHelp.beginPage=${etf.page}&pageHelp.cacheSize=1&pageHelp.endPage=${etf.page}`;
  const r = await jget(url, { Referer: 'http://www.sse.com.cn/' }, 15000);
  if (r.err) return { err: r.err };
  let j;
  try { j = JSON.parse(r.text); } catch { return { err: 'JSON 解析失败' }; }
  const rows = j?.pageHelp?.data;
  if (!Array.isArray(rows)) return { err: 'pageHelp.data 缺失' };
  return { rows };
}

/**
 * 判定份额期次。
 *
 * 实测到的时间差（2026-11-27 晚）：
 *   21:41 上交所 STAT_DATE 还是 2026-11-26，东财 f84 与它逐位相同 → 同一天
 *   22:50 上交所已更新到 2026-11-27（510300 576.37 亿份），东财 f84 仍是 561.03（=11-26 那期）
 * → 上交所约 22 点后出 T 日数据，东财慢一期。所以：
 *   · f84 与上交所最新一期 <0.5% → 同期次，period 直接用 STAT_DATE
 *   · 否则 → f84 是上交所最新一期的**前一个交易日**，period 取那个日子
 *   · 深市不在上交所表里 → 推断为上一交易日，标 periodSource:'guess'
 */
/**
 * 单只标的的判定汇总（纯函数，方便单测）：
 *   crosscheck  —— ok（与官方同期一致）/ lag（慢一期，正常）/ lag_outlier（慢一期但幅度不合理）/ no_sse_row（沪市查不到）/ skip（深市）
 *   sharesChanged —— 有上一期且份额确实变了；首轮（prevShares=null）一律 false，只建基线
 *   inflowYuan —— 份额变化 × 当期价格
 */
export function classify({ mkt, shares, periodSource, periodDiff, price, prevShares }) {
  const sharesChanged = prevShares != null && prevShares !== shares;
  const inflowYuan = sharesChanged ? Math.round((shares - prevShares) * price) : null;

  let crosscheck = 'skip';
  if (periodSource === 'sse') crosscheck = 'ok';
  else if (periodSource === 'sse_lag') crosscheck = periodDiff > VALUE_TOL ? 'lag_outlier' : 'lag';
  else if (mkt === 1) crosscheck = 'no_sse_row';

  return { crosscheck, sharesChanged, inflowYuan };
}

export function resolvePeriod(code, shares, sseMap, sseLatestDate, todayIso) {  const off = sseMap?.get(code);
  if (off && sseLatestDate) {
    const diff = Math.abs(shares - off.shares) / off.shares;
    if (diff < PERIOD_TOL) {
      return { period: sseLatestDate, periodSource: 'sse', periodDiff: diff, lag: false };
    }
    // 差得明显但幅度合理 → 认定为「慢一期」，不是数据错
    const prevDay = lastTradingDayOnOrBefore(shiftIso(sseLatestDate, -1));
    return { period: prevDay, periodSource: 'sse_lag', periodDiff: diff, lag: true };
  }
  const prev = lastTradingDayOnOrBefore(shiftIso(todayIso, -1));
  return { period: prev, periodSource: 'guess', periodDiff: null, lag: false };
}

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function shiftIso(isoStr, days) {
  const d = new Date(isoStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 读上一期（etf-flow.json），用于算增量和去重 */
function readPrev() {
  try {
    return JSON.parse(readFileSync(OUT_JSON, 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  const now = new Date();
  const todayIso = isoOf(now);
  const prev = readPrev();

  log(`=== 开始：${now.toISOString()} 运行日 ${todayIso} 交易时段=${isTradingDay(todayIso)}`);

  // ---- 1. 取 8 只 ----
  const rows = [];
  for (const etf of ETFS) {
    const r = await fetchEm(etf);
    if (r.err) {
      log(`✗ ${etf.code} ${etf.name} 抓取失败：${r.err}`);
      // 失败时沿用上一期，保证输出完整（但要标明 stale）
      const old = prev?.rows?.find((x) => x.code === etf.code);
      if (old) rows.push({ ...old, stale: true });
      continue;
    }
    if (r.suspect) log(`! ${etf.code} ${etf.name} 自校验偏差 ${(r.drift * 100).toFixed(3)}% > 0.5%，标记 suspect`);
    rows.push(r);
  }

  const ok = rows.filter((r) => !r.err && !r.stale);
  if (!ok.length) {
    log('✗ 一只都没拿到，保留原文件');
    return { code: 3 };
  }

  // ---- 2. 上交所交叉校验（沪市 5 只，全表 962 条 5 页）----
  const sseMap = new Map();
  let sseStatDate = null;
  for (const page of [1, 2, 3, 4, 5]) {
    const s = await fetchSse({ page });
    if (s.err) { log(`! 上交所校验第 ${page} 页失败：${s.err}（跳过校验）`); break; }
    for (const row of s.rows) {
      const code = String(row.SEC_CODE || '').trim();
      const vol = parseFloat(String(row.TOT_VOL || '').replace(/,/g, ''));
      if (!code || !Number.isFinite(vol) || vol <= 0) continue;   // "#######" 之类会在这里被丢掉
      const sd = String(row.STAT_DATE || '').slice(0, 10);
      sseMap.set(code, { shares: vol * 1e8, statDate: sd });
      if (sd && (!sseStatDate || sd > sseStatDate)) sseStatDate = sd;
    }
  }
  if (sseMap.size) log(`上交所官方表：最新期 ${sseStatDate}，收录 ${sseMap.size} 只`);

  // ---- 3. 定期次 + 交叉校验 + 增量 ----
  const prevRows = new Map((prev?.rows || []).map((r) => [r.code, r]));
  const hasPrev = prevRows.size > 0;
  let changed = 0;
  const out = [];

  for (const r of rows) {
    if (r.err || r.stale) { out.push(r); continue; }

    const p = resolvePeriod(r.code, r.shares, sseMap, sseStatDate, todayIso);
    const pRow = prevRows.get(r.code);
    const prevShares = pRow ? pRow.shares : null;
    const { crosscheck, sharesChanged, inflowYuan: inflow } = classify({
      mkt: r.mkt, shares: r.shares, periodSource: p.periodSource,
      periodDiff: p.periodDiff, price: r.price, prevShares,
    });
    if (crosscheck === 'lag_outlier') {
      log(`! ${r.code} 与上交所最新期差 ${(p.periodDiff * 100).toFixed(1)}% > 30%，单日不可能这么大，标记异常`);
    }

    out.push({
      code: r.code,
      name: r.name,
      mkt: r.mkt,
      price: r.price,
      shares: r.shares,
      sharesYi: r2(r.shares / 1e8),          // 亿份，便于人读
      prevShares: pRow ? pRow.shares : null,
      sharesChanged,
      inflowYuan: inflow == null ? null : Math.round(inflow),
      inflowYi: inflow == null ? null : r2(inflow / 1e8),
      period: p.period,
      periodSource: p.periodSource,
      crosscheck,
      drift: r.drift,
      suspect: r.suspect,
      stale: false,
    });
    if (sharesChanged) changed++;
  }

  // ---- 4. 汇总 ----
  const live = out.filter((r) => !r.err && !r.stale);
  const totalShares = live.reduce((s, r) => s + (r.shares || 0), 0);
  const totalInflow = live.reduce((s, r) => s + (r.inflowYuan || 0), 0);
  const prevTotalShares = live.reduce((s, r) => s + (r.prevShares || 0), 0);

  // 5 日 / 20 日累计：从 jsonl 历史算（只在份额真的变了的日子计）
  const history = readJsonl();
  const cum = (n) => {
    const days = history.slice(-n);
    return r2(days.reduce((s, d) => s + (d.totalInflowYuan || 0), 0) / 1e8);
  };

  // 期次标签取出现最多的那个（沪市可能 sse、深市可能 guess，混在一起时用众数）
  const periodVotes = new Map();
  for (const r of live) if (r.period) periodVotes.set(r.period, (periodVotes.get(r.period) || 0) + 1);
  const period = [...periodVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || sseStatDate || null;

  const result = {
    generatedAt: now.toISOString(),
    runDate: todayIso,
    baseline: !hasPrev,                        // 首轮只建基线，不算增量
    period,                                    // 份额所属期次（不是运行日）
    sseStatDate,
    changedCount: changed,
    totalSharesYi: r2(totalShares / 1e8),
    prevTotalSharesYi: prevTotalShares ? r2(prevTotalShares / 1e8) : null,
    totalInflowYi: hasPrev ? r2(totalInflow / 1e8) : null,
    cum5dYi: cum(5),
    cum20dYi: cum(20),
    rows: out,
  };

  log(`期次 ${period}  份额变化 ${changed}/${live.length} 只  ` +
    `合计 ${result.totalSharesYi} 亿份  本期净申购 ${result.totalInflowYi == null ? '（基线）' : result.totalInflowYi + ' 亿元'}`);

  if (DRY) {
    console.log(JSON.stringify(result, null, 2));
    return { code: 0 };
  }

  writeFileSync(OUT_JSON, JSON.stringify(result, null, 2));

  // ---- 5. 入库：份额没变就不写新的一行（防止 T 日重复写 T−1 那期）----
  // 上一期已经记过同一个 period 也不写，避免同日多轮运行重复计数。
  const alreadyRecorded = history.some((d) => d.date === period);
  if (changed > 0 && period && !alreadyRecorded) {
    appendFileSync(OUT_JSONL, JSON.stringify({
      date: period,
      runAt: now.toISOString(),
      totalSharesYi: result.totalSharesYi,
      totalInflowYuan: Math.round(totalInflow),
      totalInflowYi: result.totalInflowYi,
      changed: live.filter((r) => r.sharesChanged).map((r) => r.code),
    }) + '\n');
    log(`✓ 入库一期 ${period}`);
  } else if (!changed) {
    log('· 份额无变化，不新增记录（同一期不重复入库）');
  } else if (alreadyRecorded) {
    log(`· 期次 ${period} 已入库过，不重复写`);
  }

  return { code: 0 };
}

function readJsonl() {
  try {
    return readFileSync(OUT_JSONL, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

// 顶层兜底：调度器不能被这个脚本的异常带死。
// 被 import 时不自动跑（单测只想要纯函数）。
const isMain = Boolean(process.argv[1]) && path.basename(process.argv[1]) === 'etf-flow.mjs';
if (isMain) {
  main()
    .then((r) => process.exit(r?.code ?? 0))
    .catch((e) => {
      log(`✗ 未捕获异常：${e && e.stack ? e.stack.split('\n')[0] : e}`);
      process.exit(1);
    });
}
