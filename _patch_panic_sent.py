import io, re, sys

P = r"C:\Users\12452\Desktop\deepseek\astock\watch-panic.mjs"
src = io.open(P, encoding="utf-8").read()

# ---------------------------------------------------------------- 1) 历史分位
anchor = "const HEADERS = {"
assert anchor in src
hist = '''// ---- 情绪分（恐慌分位）：把当前的跌停家数/曾跌停家数换算成 0-100 的百分位 ------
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

'''
src = src.replace(anchor, hist + anchor, 1)

# ------------------------------------------------- 2) 状态里记「峰值发生在几点」
old_state = """  return { date: today, seen: [], maxDt: 0, maxIdxDrop: 0, lastPush: {}, log: [] };"""
new_state = """  return {
    date: today, seen: [], maxDt: 0, maxIdxDrop: 0,
    dtPeakAt: null, touchPeakAt: null, idxLowAt: null,
    lastPush: {}, lastPushLevel: 0, log: [],
  };"""
assert old_state in src
src = src.replace(old_state, new_state, 1)

# ------------------------------------- 3) tick 里记录峰值时间 + 分位 + 推送文案
old_tick = """  if (pool) {
    for (const c of pool.pool) if (!s.seen.includes(c)) s.seen.push(c);
    s.dtNow = pool.n;
    s.maxDt = Math.max(s.maxDt || 0, pool.n);
  }
  if (idx && idx['000001']) {
    const sh = { pct: idx['000001'].pct, sz: idx['399001']?.pct, cyb: idx['399006']?.pct };
    s.idx = { sh: sh.pct, sz: sh.sz ?? null, cyb: sh.cyb ?? null };
    s.maxIdxDrop = Math.min(s.maxIdxDrop || 0, s.idx.sh);
  }
  s.touch = s.seen.length;
  s.lastTick = now.toISOString();
"""
new_tick = """  const hhmmNow = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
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
  s.lastTick = now.toISOString();
  s.sentNow = pctOf(DT_HIST, s.dtNow);          // 情绪分：按收盘跌停家数分布
  s.sentTouch = pctOf(TOUCH_HIST, s.touch);      // 情绪分：按「曾跌停」分布
"""
assert old_tick in src
src = src.replace(old_tick, new_tick, 1)

old_push = """  if (L) {
    const lp = s.lastPush[L.lv] || 0;
    if (Date.now() - lp >= L.cd * 60 * 1000) {
      const sh = s.idx?.sh ?? 0;
      const text =
        `【${L.name}·盘中恐慌】${hhmm}\\n` +
        `跌停 ${s.dtNow} 家（曾跌停 ${s.touch} 家）\\n` +
        `上证 ${sh.toFixed(2)}% · 创业板 ${(s.idx?.cyb ?? 0).toFixed(2)}%\\n` +
        `今天最差：跌停 ${s.maxDt} 家 / 上证 ${s.maxIdxDrop.toFixed(2)}%`;
      const r = await push(text);
      s.lastPush[L.lv] = Date.now();
      pushed = { lv: L.lv, r };
      console.log(`[push L${L.lv} ${L.name}] ${r}`);
    }
  }
"""
new_push = """  if (L) {
    const lp = s.lastPush[L.lv] || 0;
    const cooled = Date.now() - lp >= L.cd * 60 * 1000;
    // 不重复打扰：只有「档位升级」或「冷却到点且刚刚又创新纪录」才推送。
    const escalated = L.lv > (s.lastPushLevel || 0);
    if (escalated || (cooled && newPeak)) {
      const sh = s.idx?.sh ?? 0;
      const sent = s.sentNow ?? 0;
      const worst = [];
      if (s.dtPeakAt) worst.push(`跌停 ${s.maxDt} 家（${s.dtPeakAt}）`);
      if (s.touchPeakAt) worst.push(`曾跌停 ${Math.max(s.touch, s.maxTouch || 0)} 家（${s.touchPeakAt}）`);
      if (s.idxLowAt) worst.push(`上证 ${s.maxIdxDrop.toFixed(2)}%（${s.idxLowAt}）`);
      const text =
        `【${L.name}·盘中恐慌】${hhmm}\\n` +
        `跌停 ${s.dtNow} 家（曾跌停 ${s.touch} 家）· 情绪分 ${sent.toFixed(1)}\\n` +
        (s.sentTouch != null ? `曾跌停分位 ${s.sentTouch.toFixed(1)}（历史 740 天）\\n` : '') +
        `上证 ${sh.toFixed(2)}% · 创业板 ${(s.idx?.cyb ?? 0).toFixed(2)}%\\n` +
        `今天最差：${worst.join(' / ') || '—'}`;
      const r = await push(text);
      s.lastPush[L.lv] = Date.now();
      s.lastPushLevel = L.lv;
      pushed = { lv: L.lv, r };
      console.log(`[push L${L.lv} ${L.name}] ${r}`);
    }
  }
"""
assert old_push in src
src = src.replace(old_push, new_push, 1)

# --------------------------------- 4) 每轮把「当日曾跌停峰值」也记下来（给文案用）
old_touchline = "  s.touch = s.seen.length;"
new_touchline = "  s.touch = s.seen.length;\n  s.maxTouch = Math.max(s.maxTouch || 0, s.touch);"
src = src.replace(old_touchline, new_touchline, 1)

# --------------------------------- 5) 日志行带上情绪分，便于以后回看
old_log = "  s.log.push({ t: hhmm, dt: s.dtNow, touch: s.touch, sh: s.idx?.sh?.pct ?? null, lv: L ? L.lv : 0 });"
new_log = "  s.log.push({ t: hhmm, dt: s.dtNow, touch: s.touch, sent: s.sentNow, sh: s.idx?.sh ?? null, lv: L ? L.lv : 0 });"
assert old_log in src
src = src.replace(old_log, new_log, 1)

io.open(P, "w", encoding="utf-8").write(src)
print("patched")
