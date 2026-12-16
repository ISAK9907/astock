/**
 * watch-panic.mjs —— 盘中「严重恐慌」盯盘 + 手机提醒
 *
 * 干什么：交易时段内常驻，**每 3 秒**抓两样东西（安静时降到 10 秒，见 intervalOf）
 *   1) 东财跌停池（一次请求拿到当前跌停家数 + 代码清单）→ 累积出「今日曾跌停」家数
 *      —— 这就是看板上那个「盘中口径」，只是实时算的
 *   2) 上证/深证/创业板实时涨跌幅
 * 然后按三档阈值判断，超过就发一条微信（dsh-wechat-send），同一档 30 分钟内不重复打扰。
 *
 * 2026-12-02 加：**加速度**。档位是「已经到了多严重」，加速度是「恶化得多快」。
 *   跌停家数 5 分钟涨 40 家（≥8 家/分钟）、或上证 5 分钟再跌 1 个百分点，
 *   哪怕还没到「注意」档也先报一声——恐慌里最快的往往是斜率。
 *
 * 为什么是 3 秒：A 股 Level-1 行情本身就是 3 秒一笔快照，问得更快拿到的还是同一个数。
 * 为什么不用本地模型：这就是三道算术（数家数、比阈值、看跌幅），模型只会更慢更贵。
 *
 * 用法：
 *   node watch-panic.mjs            # 计划任务用；非交易时段直接退出
 *   node watch-panic.mjs --once     # 跑一轮就退出（不看时段，用来测试）
 *   node watch-panic.mjs --dry      # 只打印不推送
 *   node watch-panic.mjs --fast     # 强制固定 3 秒（不降频），用来压测
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { pushMessage } from './push-log.mjs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const STATE = path.join(HERE, 'panic-state.json');
const WECHAT_CLI = 'C:/Users/12452/.dsh/profiles/desktop/node_modules/dsh-wechat-plugin/cli.js';

const argv = process.argv.slice(2);
const ONCE = argv.includes('--once');
const DRY = argv.includes('--dry');
const FORCE_FAST = argv.includes('--fast');

// ---- 轮询节奏 ----------------------------------------------------------------
// A 股 Level-1 行情 3 秒一笔快照，问得更快拿到的还是同一个数，所以 3 秒是下限。
// 完全平静（没跌停、指数几乎不动）时降到 10 秒，省请求也省得被接口限速；
// 只要有一点动静（出现跌停/指数动 0.3%）立刻回到 3 秒。
const FAST_MS = 3000;
const IDLE_MS = 10000;

// ---- 加速度（2026-12-02 新增）------------------------------------------------
// 档位回答「已经多严重」，加速度回答「恶化得多快」。跌停家数 5 分钟涨 40 家
// （≈8 家/分钟）或上证 5 分钟再跌 1 个百分点，就提前报一声。
const ACCEL_WIN_MS = 5 * 60 * 1000;
const ACCEL_DT = 40;      // 5 分钟内跌停家数净增
const ACCEL_IDX = 1.0;    // 5 分钟内上证再跌（百分点）
const ACCEL_CD = 15 * 60 * 1000; // 加速提醒冷却
const HIST_MS = 10 * 60 * 1000;  // 样本只留 10 分钟
const SLOW_MS = 30000;           // 接口连续故障时的退避间隔

// 接口连续失败就退到 30 秒：3 秒一轮把接口打疼了更拿不到数据，也容易被限速。
let failStreak = 0;

// ---- 档位阈值（盘中口径；数值对着历史「盘中崩」的日子定的）------------------
const LEVELS = [
  { lv: 3, name: '极端', dt: 250, touch: 400, idx: -4.5, cd: 30 },
  { lv: 2, name: '严重', dt: 120, touch: 200, idx: -3.0, cd: 30 },
  { lv: 1, name: '注意', dt: 60, touch: 120, idx: -1.8, cd: 60 },
];

// ---- 情绪分（恐慌分位）：把当前的跌停家数/曾跌停家数换算成 0-100 的百分位 ------
// 口径与看板一致：分位 = 历史交易日里「跌停家数比今天少」的比例 ×100。
// 收盘口径用 dt-counts-3y.json（743 天），盘中「曾跌停」口径用 dt-touch.json（740 天）。
const HERE_JSON = (f) => path.join(HERE, f);
function loadSorted(f, pick) {
  try {
    const raw = JSON.parse(readFileSync(HERE_JSON(f), 'utf8'));
    const src = raw.counts || raw.days || {};
    const out = [];
    for (const k of Object.keys(src)) {
      const v = pick(src[k]);
      if (Number.isFinite(v)) out.push(v);
    }
    out.sort((a, b) => a - b);
    return out;
  } catch { return []; }
}
const DT_HIST = loadSorted('dt-counts-3y.json', (x) => x && x.dt);
const TOUCH_HIST = loadSorted('dt-touch.json', (x) => x && x.touch);

/** 分位：历史里严格小于 v 的比例（0-100，一位小数） */
function pctOf(sorted, v) {
  if (!sorted.length || !Number.isFinite(v)) return null;
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1; else hi = mid;
  }
  return Math.round((lo / sorted.length) * 1000) / 10;
}

const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  referer: 'https://quote.eastmoney.com/',
};

const tz = (d = new Date()) =>
  new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

/** A 股连续竞价时段（把集合竞价那 15 分钟也算上，早盘杀跌要早提醒） */
function inSession(now = tz()) {
  const wd = now.getDay();
  if (wd === 0 || wd === 6) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  return (m >= 9 * 60 + 15 && m <= 11 * 60 + 30) || (m >= 13 * 60 && m <= 15 * 60 + 5);
}

/**
 * 带超时的 fetch。
 * ⚠️ 不用 AbortSignal.timeout()：它会在内部留一个 12s 的定时器，脚本 process.exit()
 *    时 libuv 抛 "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)" 直接崩。
 *    手动 AbortController + finally clearTimeout 才干净。
 */
async function fetchWithTimeout(url, ms = 12000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await fetch(url, { headers: HEADERS, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url) {
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** 跌停池：tc = 当前跌停家数，pool = 代码清单 */
async function fetchDtPool() {
  const d = ymd(tz());
  const url =
    'https://push2ex.eastmoney.com/getTopicDTPool' +
    `?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1000&sort=fbt%3Aasc&date=${d}&_=${Date.now()}`;
  const j = await getJson(url);
  const data = j?.data || {};
  const pool = (data.pool || []).map((x) => x.c || x.code).filter(Boolean);
  return { n: Number(data.tc ?? pool.length ?? 0), pool, qdate: data.qdate || d };
}

/**
 * 三大指数实时涨跌幅。
 * ⚠️ 用腾讯 qt.gtimg.cn，不用东财 push2：本机 node 的 fetch 到 push2.eastmoney.com
 *    一直 fetch failed（curl 却正常），而 push2ex / qt.gtimg.cn 都通。
 * 返回格式：v_s_sh000001="1~上证指数~000001~3690.48~32.45~0.89~..."，第 6 个字段是涨跌幅%。
 */
async function fetchIndex() {
  const url = 'https://qt.gtimg.cn/q=s_sh000001,s_sz399001,s_sz399006';
  const r = await fetchWithTimeout(url);
  const txt = Buffer.from(await r.arrayBuffer()).toString('latin1');
  const out = {};
  for (const line of txt.split(';')) {
    const m = line.match(/v_s_(sh|sz)(\d{6})="([^"]*)"/);
    if (!m) continue;
    const f = m[3].split('~');
    const code = m[2];
    out[code] = { name: f[1] || code, pct: Number(f[5]), price: Number(f[3]) };
  }
  return out;
}


/** 已经有一份在跑就不再起第二份（计划任务会反复叫） */
function alreadyRunning() {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'));
    if (!s.runnerPid || s.date !== ymd(tz())) return false;
    process.kill(s.runnerPid, 0);   // 只是探活，不发信号
    return true;
  } catch { return false; }
}

function loadState(today) {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'));
    if (s.date === today) return s;
  } catch { /* 没有就新建 */ }
  return {
    date: today, seen: [], maxDt: 0, maxIdxDrop: 0,
    dtPeakAt: null, touchPeakAt: null, idxLowAt: null,
    lastPush: {}, lastPushLevel: 0, log: [], hist: [], lastAccelAt: 0,
  };
}
// 3 秒一轮时每秒都写盘没意义（一天 4800 次），只在有变化或隔 30 秒才落一次。
let lastSaveAt = 0;
function saveState(s, force = false) {
  const now = Date.now();
  if (!force && now - lastSaveAt < 30000) return;
  lastSaveAt = now;
  writeFileSync(STATE, JSON.stringify(s, null, 1), 'utf8');
}

/** 加速度：拿 5 分钟前的样本比，返回 {dDt, dSh, perMin} 或 null */
export function accelOf(s, nowMs) {
  const hist = (s.hist || []).filter((h) => nowMs - h.t <= HIST_MS);
  if (hist.length < 2) return null;
  const target = nowMs - ACCEL_WIN_MS;
  // 取最接近「5 分钟前」的那条（容差 ±90 秒）
  let best = null;
  for (const h of hist) if (!best || Math.abs(h.t - target) < Math.abs(best.t - target)) best = h;
  if (!best || Math.abs(best.t - target) > 90000) return null;
  const spanMin = (nowMs - best.t) / 60000;
  if (spanMin < 2) return null;           // 样本太近，算不出速率
  const dDt = (s.dtNow || 0) - (best.dt || 0);
  const dSh = (best.sh || 0) - (s.idx?.sh ?? 0);  // 正数 = 又跌了
  return { dDt, dSh, spanMin, perMin: dDt / spanMin, fromDt: best.dt || 0, fromSh: best.sh || 0 };
}

// 统一走 push-log.mjs（2026-12-03）：重试、静音、台账都在那里做，这里只管文案。
async function push(text, meta = {}) {
  const r = await pushMessage({
    channel: 'panic',
    key: meta.key || '',
    grade: meta.grade || '',
    text,
    dry: DRY,
  });
  if (r.skipped) return r.skipped;
  if (!r.ok) return `fail:${r.err}`;
  return r.status === 'queued' ? 'queued' : 'ok';
}

function pickLevel(s) {
  const sh = s.idx?.sh ?? 0;
  return LEVELS.find((L) => s.dtNow >= L.dt || s.touch >= L.touch || sh <= L.idx) || null;
}

async function tick() {
  const now = tz();
  const today = ymd(now);
  const s = loadState(today);

  let pool, idx;
  try { pool = await fetchDtPool(); } catch (e) { pool = null; console.error('跌停池失败:', e.message); }
  try { idx = await fetchIndex(); } catch (e) { idx = null; console.error('指数失败:', e.message); }
  // 两个都失败才记一次「连续失败」——单边失败（只有指数挂了）不降频
  if (!pool && !idx) failStreak += 1; else failStreak = 0;

  const hhmmNow = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  let newPeak = false;
  if (pool) {
    const before = s.seen.length;
    for (const c of pool.pool) if (!s.seen.includes(c)) s.seen.push(c);
    s.dtNow = pool.n;
    if (pool.n > (s.maxDt || 0)) { s.maxDt = pool.n; s.dtPeakAt = hhmmNow; newPeak = true; }
    if (s.seen.length > before) s.touchPeakAt = hhmmNow;
  }
  if (idx && idx['000001']) {
    const sh = { pct: idx['000001'].pct, sz: idx['399001']?.pct, cyb: idx['399006']?.pct };
    s.idx = { sh: sh.pct, sz: sh.sz ?? null, cyb: sh.cyb ?? null };
    if (s.idx.sh < (s.maxIdxDrop || 0)) { s.maxIdxDrop = s.idx.sh; s.idxLowAt = hhmmNow; newPeak = true; }
  }
  s.touch = s.seen.length;
  s.maxTouch = Math.max(s.maxTouch || 0, s.touch);
  s.lastTick = now.toISOString();
  s.sentNow = pctOf(DT_HIST, s.dtNow);          // 情绪分：按收盘跌停家数分布
  s.sentTouch = pctOf(TOUCH_HIST, s.touch);      // 情绪分：按「曾跌停」分布

  // 采样：每 30 秒留一条（3 秒一轮全留会让 10 分钟窗口塞 200 条，算加速度没必要那么密）
  s.hist = (s.hist || []).filter((h) => now.getTime() - h.t <= HIST_MS);
  const lastH = s.hist[s.hist.length - 1];
  if (!lastH || now.getTime() - lastH.t >= 30000) {
    s.hist.push({ t: now.getTime(), dt: s.dtNow, sh: s.idx?.sh ?? 0 });
  }
  const acc = accelOf(s, now.getTime());

  const L = pickLevel(s);
  const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  let pushed = null;

  // 收盘后不再打扰：只有交易时段内才允许推送（哪怕进程拖到收盘后、或有人手工 --once 跑）
  const canPush = inSession(now);
  if (L && !canPush) {
    console.log('[跳过推送] 非交易时段，只记状态');
  }
  if (L && canPush) {
    const lp = s.lastPush[L.lv] || 0;
    const cooled = Date.now() - lp >= L.cd * 60 * 1000;
    // 不重复打扰：只有「档位升级」或「冷却到点且刚刚又创新纪录」才推送。
    const escalated = L.lv > (s.lastPushLevel || 0);
    if (escalated || (cooled && newPeak)) {
      const sh = s.idx?.sh ?? 0;
      const sent = s.sentNow ?? 0;
      const worst = [];
      if (s.maxDt && !s.dtPeakAt) s.dtPeakAt = hhmm;
      if (s.maxIdxDrop && !s.idxLowAt) s.idxLowAt = hhmm;
      if (s.dtPeakAt) worst.push(`跌停 ${s.maxDt} 家（${s.dtPeakAt}）`);
      if (s.touchPeakAt) worst.push(`曾跌停 ${Math.max(s.touch, s.maxTouch || 0)} 家（${s.touchPeakAt}）`);
      if (s.idxLowAt) worst.push(`上证 ${s.maxIdxDrop.toFixed(2)}%（${s.idxLowAt}）`);
      const dtLine = s.touch > 0
        ? `跌停 ${s.dtNow} 家（曾跌停 ${s.touch} 家）· 情绪分 ${(s.sentNow ?? 0).toFixed(1)}`
        : `跌停 ${s.dtNow} 家 · 情绪分 ${(s.sentNow ?? 0).toFixed(1)}`;
      const text =
        `【${L.name}·盘中恐慌】${hhmm}\n` +
        `${dtLine}\n` +
        `上证 ${sh.toFixed(2)}% · 创业板 ${(s.idx?.cyb ?? 0).toFixed(2)}%\n` +
        `今天最差：${worst.join(' / ') || '—'}`;
      if (DRY) { console.log('[dry 文案]'); console.log(text); }
      const r = await push(text, { key: `${s.date}-L${L.lv}`, grade: L.name });
      s.lastPush[L.lv] = Date.now();
      s.lastPushLevel = L.lv;
      pushed = { lv: L.lv, r };
      console.log(`[push L${L.lv} ${L.name}] ${r}`);
    }
  }

  // ---- 加速度：还没到档位，但恶化很快 ----
  // 只在「本次没有推档位」时走这条，避免同一条消息说两遍。
  // 3 秒一轮意味着加速判定可能每分钟命中一次，所以冷却 15 分钟；
  // 且要求确实在恶化（跌停净增或指数再跌），不是抖动。
  // 集合竞价（09:15-09:30）不算加速度：那会儿跌停池会从 0 一下跳到几十家，
  // 是挂单还没成交，不是恐慌在扩散。9:30 开盘后才有连续成交可比。
  const mins2 = now.getHours() * 60 + now.getMinutes();
  const accOk = (mins2 >= 9 * 60 + 30 && mins2 <= 11 * 60 + 30)     // 上午连续竞价
             || (mins2 >= 13 * 60 && mins2 <= 15 * 60 + 5);          // 下午连续竞价（午休不判，午休数据不动）
  if (!pushed && canPush && acc && accOk) {
    const hotDt = acc.dDt >= ACCEL_DT;
    const hotSh = acc.dSh >= ACCEL_IDX;
    const cooled2 = Date.now() - (s.lastAccelAt || 0) >= ACCEL_CD;
    if ((hotDt || hotSh) && cooled2) {
      const text = accelText(s, acc, L, hhmm);
      if (DRY) { console.log('[dry 加速文案]'); console.log(text); }
      const r2 = await push(text, { key: `${s.date}-accel-${hhmm.replace(':', '')}`, grade: '加速' });
      s.lastAccelAt = Date.now();
      pushed = { lv: 0, r: r2 };
      console.log(`[push 加速] ${r2}`);
    }
  }

  // 日志：3 秒一轮时不再每轮都记一条（一天 4800 条会很吵），改成「数值有变化」或「隔 60 秒」记一条
  const lastLog = (s.log || [])[s.log.length - 1];
  const lvNow = L ? L.lv : 0;
  const changed = !lastLog || lastLog.dt !== s.dtNow || lastLog.lv !== lvNow
    || (lastLog.t !== hhmm && lastLog.min !== Math.floor(now.getTime() / 60000));
  if (changed) {
    s.log.push({ t: hhmm, min: Math.floor(now.getTime() / 60000), dt: s.dtNow, touch: s.touch, sent: s.sentNow, sh: s.idx?.sh ?? null, lv: lvNow });
  }
  if (s.log.length > 400) s.log = s.log.slice(-400);
  saveState(s, !!pushed);
  return s;
}

/** 加速提醒的文案（抽出来单独可测） */
export function accelText(s, acc, L, hhmm) {
  const span = spanTxt(acc.spanMin);
  const dtLine = s.touch > 0
    ? `跌停 ${s.dtNow} 家（曾跌停 ${s.touch} 家，${span}前 ${acc.fromDt} 家）`
    : `跌停 ${s.dtNow} 家（${span}前 ${acc.fromDt} 家）`;
  const parts = [];
  if (acc.dDt >= ACCEL_DT) parts.push(`跌停 +${acc.dDt} 家`);
  if (acc.dSh >= ACCEL_IDX) parts.push(`上证再跌 ${acc.dSh.toFixed(2)} 个百分点`);
  return (
    `【加速·盘中恐慌】${hhmm}\n` +
    `${dtLine}\n` +
    `上证 ${(s.idx?.sh ?? 0).toFixed(2)}% · 创业板 ${(s.idx?.cyb ?? 0).toFixed(2)}%\n` +
    `变化：${parts.length ? parts.join('、') : '小幅波动'}（${span}内）` +
    (L ? `\n档位：${L.name}` : `\n档位：还没到「注意」线，但速度值得看一眼`)
  );
}

/** 「5 分钟」「3.2 分钟」这种，给文案用 */
export function spanTxt(min) {
  return min >= 10 ? `${Math.round(min)} 分钟` : `${min.toFixed(1)} 分钟`;
}

/** 本轮跑完到下一轮之间睡多久：有动静 3 秒，完全平静 10 秒 */
export function intervalOf(s, fails = failStreak) {
  if (FORCE_FAST) return FAST_MS;
  if (fails >= 3) return SLOW_MS;
  const dt = s?.dtNow ?? 0;
  const sh = Math.abs(s?.idx?.sh ?? 0);
  const cyb = Math.abs(s?.idx?.cyb ?? 0);
  const calm = dt === 0 && sh < 0.3 && cyb < 0.5;
  return calm ? IDLE_MS : FAST_MS;
}

// 只在直接运行时跑主流程（被 import 时只提供纯函数，别抓网络、别写状态）
const IS_MAIN = path.basename(process.argv[1] || '') === 'watch-panic.mjs';

if (IS_MAIN) {
  const s = await tick();
  const L = pickLevel(s);
  console.log(JSON.stringify({
    date: s.date, t: s.lastTick, dtNow: s.dtNow, touch: s.touch,
    sh: s.idx?.sh ?? null, level: L ? `${L.lv} ${L.name}` : 'none',
    pushed: s.lastPush, dry: DRY,
  }, null, 1));
}

// 非 --once：
//   · 不在交易时段 → 直接退出（计划任务每 10 分钟都会叫一次，白天之外都是空跑）
//   · 已经有一份在跑 → 退出，别起第二份
//   · 否则一直循环到收盘
//
// ⚠️ 这里刻意不用 process.exit()：undici 的 keep-alive 连接还开着时强退，
//    Windows 上 libuv 会抛 "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)"。
//    改成 return 让 node 自己收尾（最多多等 4 秒 keep-alive）。
async function runLoop() {
  if (!inSession()) {
    console.log('非交易时段，退出');
    return;
  }
  if (alreadyRunning()) {
    console.log('已有一份盯盘在跑，退出');
    return;
  }
  const st0 = loadState(ymd(tz()));
  st0.runnerPid = process.pid;
  saveState(st0);
  const clearPid = () => {
    try { const s2 = loadState(ymd(tz())); s2.runnerPid = 0; saveState(s2, true); } catch { /* ignore */ }
  };
  process.on('SIGINT', () => { clearPid(); process.exitCode = 0; });
  process.on('SIGTERM', () => { clearPid(); process.exitCode = 0; });
  try {
    let last = null;
    while (inSession()) {
      last = await tick().catch(() => last);
      if (!inSession()) break;
      await new Promise((r) => setTimeout(r, intervalOf(last)));
    }
  } finally {
    clearPid();
  }
}

if (IS_MAIN && !ONCE) {
  await runLoop();
  // 收尾：undici 的 keep-alive 连接可能让进程多挂几分钟，计划任务会以为上一轮仍在跑
  // （MultipleInstances=IgnoreNew）→ 下一轮 10 分钟触发被跳过，盘中可能整段漏看。
  // 给 4 秒自然关闭；若事件循环已空，unref 的定时器不会阻止退出。
  setTimeout(() => { try { process.exit(0); } catch (_) { /* ignore */ } }, 4000).unref();
}
