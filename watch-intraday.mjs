/**
 * watch-intraday.mjs —— 盘中盯盘：价格/趋势越线就推手机（计划任务 DSH_IntradayWatch 每 5 分钟叫醒）
 *
 * 为什么要有它（用户 2026-11-03 原话）：
 *   「时效性很重要，需要你能定周期的关注盘中价格的变化、趋势的变化，不然的话是没用的。」
 * 收盘后的风控报告（risk-watch.mjs）只能告诉你「今天收盘时越没越线」；
 * 但减仓/加仓是盘中要做的事，所以这一份在交易时段内自己循环检查。
 *
 * 检查什么（全部对着用户自己定的规则，不给买卖建议口吻）：
 *   1. 相对**最近买点**的涨跌：涨 15% → 「可减一档」；跌 10% → 「可加一档」（还要过企稳等级与总仓位闸门）
 *   2. 止损：只对新买入（trades.jsonl 里不是「基线」的那笔）−20%
 *   3. 当日异动：涨/跌 ≥5%
 *   4. 趋势：价格上穿/下穿 MA20（用 stocks.json 的日线算，剔除当天未收盘的那根）
 *   5. 指数加减仓线：ETF 换算成指数量级后与 plan-data.json 的 addLines/cutLines 比
 *   6. 账户：单只占账户上限、总仓位上限
 *
 * 防打扰：同一件事 45 分钟内不重复推；穿越类事件一天只推一次。
 * 推送走 dsh-wechat-send（和 watch-panic 同一条链路），一次 tick 只推一条汇总消息。
 *
 * 用法：
 *   node watch-intraday.mjs         # 计划任务用：非交易时段直接退出，交易时段内每 3 分钟一轮
 *   node watch-intraday.mjs --once  # 只跑一轮（不看时段，测试用）
 *   node watch-intraday.mjs --dry   # 只打印不推送
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { pushMessage, noteSubjects, subjectRepeat, repeatTag } from './push-log.mjs';
import path from 'node:path';
import { isTradingDay } from './holidays.mjs';
import { stabilityPass } from './grade.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const J = (f, d = null) => {
  try {
    return JSON.parse(readFileSync(path.join(HERE, f), 'utf8'));
  } catch {
    return d;
  }
};
const STATE = path.join(HERE, 'intraday-state.json');
const LOG = path.join(HERE, 'intraday-watch.log');
const WECHAT_CLI = 'C:/Users/12452/.dsh/profiles/desktop/node_modules/dsh-wechat-plugin/cli.js';

const argv = process.argv.slice(2);
const ONCE = argv.includes('--once');
const DRY = argv.includes('--dry');

// ---- 阈值（与 risk-watch.mjs 共用同一套规则值，改规则只改 stock-gate.json）----
const RISE_TRIM = 15;
const FALL_ADD = 10;
const DAY_MOVE = 5; // 当日异动
const COOLDOWN_MIN = 45;

const tz = (d = new Date()) => new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d = tz()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dstr2 = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const r2 = (v, n = 2) => Number(v.toFixed(n));
const pctOf = (a, b) => (b ? ((a / b - 1) * 100) : 0);

/** 交易时段（含集合竞价，早盘杀跌要早提醒） */
function inSession(now = tz()) {
  const wd = now.getDay();
  if (wd === 0 || wd === 6) return false;
  if (!isTradingDay(ymd(now))) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  return (m >= 9 * 60 + 15 && m <= 11 * 60 + 30) || (m >= 13 * 60 && m <= 15 * 60 + 5);
}

async function fetchWithTimeout(url, ms = 12000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', referer: 'https://finance.sina.com.cn/' },
      signal: ac.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** 新浪实时行情：返回 { 'sh688256': {name, price, prev, pct, high, low, date, time} } */
async function quotes(symbols) {
  const url = 'https://hq.sinajs.cn/list=' + symbols.join(',');
  const r = await fetchWithTimeout(url);
  const txt = new TextDecoder('gbk').decode(await r.arrayBuffer());
  const out = {};
  for (const line of txt.split('\n')) {
    const m = line.match(/var hq_str_([a-z]{2}\d{6})="(.*)";/);
    if (!m) continue;
    const f = m[2].split(',');
    if (f.length < 32) continue;
    const price = Number(f[3]);
    const prev = Number(f[2]);
    out[m[1]] = {
      name: f[0],
      price,
      prev,
      pct: prev ? (price / prev - 1) * 100 : 0,
      high: Number(f[4]),
      low: Number(f[5]),
      date: f[30],
      time: f[31],
    };
  }
  return out;
}

// ---------- 状态 ----------
function loadState(today) {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'));
    if (s.date === today) return s;
  } catch {
    /* 没有就新建 */
  }
  return { date: today, sent: {}, sign: {}, ticks: 0 };
}
const saveState = (s) => writeFileSync(STATE, JSON.stringify(s, null, 1), 'utf8');

function alreadyRunning() {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'));
    if (!s.runnerPid || s.date !== ymd(tz())) return false;
    process.kill(s.runnerPid, 0);
    return true;
  } catch {
    return false;
  }
}

// 统一走 push-log.mjs（2026-12-03）：重试、静音、台账都在那里做，这里只管文案。
async function push(text, meta = {}) {
  const r = await pushMessage({
    channel: 'intraday',
    key: meta.key || '',
    grade: meta.grade || '',
    text,
    dry: DRY,
  });
  if (r.skipped) return r.skipped;
  if (!r.ok) return `fail:${r.err}`;
  return r.status === 'queued' ? 'queued' : 'ok';
}

// ---------- 一轮 ----------
/**
 * 每一轮先探一次账本：数量/成本一变就立刻反推成交流价、写进 trades.jsonl。
 * 这样「买点」是你真实加减仓的时刻（粒度 = 探测间隔），而不是收盘后的加权成本。
 * 探测失败（Cookie 过期 / 网络不通）不影响本轮风控判断，接着用手里的持仓算。
 */
function countTrades() {
  const f = path.join(HERE, 'trades.jsonl');
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0;
}

/** 本轮新记下的成交代码；读不到就返回空数组（不影响风控） */
function newTradesSince(before) {
  const f = path.join(HERE, 'trades.jsonl');
  if (!existsSync(f)) return [];
  const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
  if (lines.length <= before) return [];
  const codes = [];
  for (const l of lines.slice(before)) {
    try {
      const t = JSON.parse(l);
      if (t && t.code) codes.push(String(t.code));
    } catch {
      /* 忽略坏行 */
    }
  }
  return codes;
}

function pollLedger() {
  try {
    const out = execFileSync(
      process.execPath,
      [path.join(HERE, 'ths-poll.mjs'), '--quiet', ...(DRY ? ['--dry'] : [])],
      { cwd: HERE, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const hit = out.split('\n').filter((l) => l.includes('探测到'));
    return hit.length ? hit : null;
  } catch (e) {
    return ['（账本探测失败，本轮用本地持仓：' + String((e.stdout || '') + (e.stderr || '')).split('\n').filter(Boolean).slice(-1)[0] + '）'];
  }
}

async function tick() {
  const now = tz();
  const today = ymd(now);
  const s = loadState(today);
  s.ticks += 1;

  // 先探测账本（加减仓立刻入账），再读持仓算风控 —— 顺序不能反
  const tradesBefore = countTrades();
  const pollMsg = pollLedger();
  if (pollMsg) for (const l of pollMsg) console.log(l);
  // 这一轮刚记下的成交（用来重置该股的提醒档位，让它按新买点重算）
  const freshCodes = newTradesSince(tradesBefore);

  const hold = J('holdings.local.json');
  const stocks = J('stocks.json', { series: {} });
  const gate = J('stock-gate.json', { rules: {}, stocks: {} });
  const plan = J('plan-data.json', { indexes: [] });
  const trades = existsSync(path.join(HERE, 'trades.jsonl'))
    ? readFileSync(path.join(HERE, 'trades.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    : [];
  if (!hold) {
    console.log('缺 holdings.local.json，跳过');
    return;
  }

  const R = gate.rules || {};
  const lastBuy = new Map();
  for (const t of trades) if (t.side === 'buy' && t.price && t.code) lastBuy.set(t.code, t);

  const rows = hold.holdings.filter((h) => h.qty > 0);
  const syms = rows.map((h) => (h.market || 'sz') + h.code);
  let q = {};
  try {
    q = await quotes(syms);
  } catch (e) {
    console.error('行情失败：' + e.message);
    return;
  }

  const A0 = hold.account?.assets || 0;
  const cash = hold.account?.cash ?? 0;
  let mv = 0;
  for (const h of rows) {
    const x = q[(h.market || 'sz') + h.code];
    if (x && x.price) mv += h.qty * x.price;
  }
  const assetsNow = mv + cash;
  const posPct = assetsNow ? (mv / assetsNow) * 100 : 0;

  // 刚加/减仓的股票：旧买点的提醒档位作废，按新买点重新判断
  if (freshCodes.length) {
    for (const code of freshCodes) {
      for (const k of Object.keys(s.sent || {})) if (k.startsWith(code + '|')) delete s.sent[k];
    }
    console.log('· 今天新成交的标的已按新买点重算：' + [...new Set(freshCodes)].join('、'));
  }

  const alerts = [];
  const addAlert = (key, sev, text) => {
    const last = s.sent[key] || 0;
    if (Date.now() - last < COOLDOWN_MIN * 60000) return;
    alerts.push({ key, sev, text });
  };

  const capOf = (name) => {
    const until = R.maxSingleUntil?.[name];
    if (until && Date.now() > Date.parse(until + 'T00:00:00+08:00')) return R.maxSingle?.default ?? 0.2;
    return R.maxSingle?.[name] ?? R.maxSingle?.default ?? 0.2;
  };

  if (R.maxTotalPos && posPct > R.maxTotalPos * 100 + 0.05) {
    addAlert('acct|pos|' + Math.floor(posPct), 'warn', `账户仓位 ${posPct.toFixed(1)}% 超上限 ${(R.maxTotalPos * 100).toFixed(0)}%（盘中估算）`);
  }

  for (const h of rows) {
    const sym = (h.market || 'sz') + h.code;
    const x = q[sym];
    if (!x || !x.price) continue;
    const name = h.name;
    const price = x.price;
    const pct = x.pct;
    const value = h.qty * price;

    // 1. 当日异动
    if (Math.abs(pct) >= DAY_MOVE) {
      addAlert(`${h.code}|day|${Math.floor(Math.abs(pct) / 5)}`, 'info',
        `${name} 当日 ${pct > 0 ? '+' : ''}${pct.toFixed(2)}%（${price}），异动`);
    }

    // 2. 相对最近买点 / 成本
    const buy = lastBuy.get(h.code || h.name);
    const isBaseline = !buy || /基线/.test(buy.src || '');
    const base = isBaseline ? h.cost : buy.price;
    if (base) {
      const chg = pctOf(price, base);
      const tag = isBaseline
        ? '加权成本 ' + r2(base, 3)
        : '最近买点（' + String(buy.at || '').slice(5, 16).replace('T', ' ') + ' 买在 ' + r2(base, 3) + '）';
      if (chg >= RISE_TRIM) {
        addAlert(`${h.code}|rise|${Math.floor(chg / RISE_TRIM)}`, 'warn', `${name} ${price} 比${tag} +${chg.toFixed(1)}% → 可减一档（+${RISE_TRIM}% 线）`);
      } else if (!isBaseline && chg <= -100 * (R.stopLoss ?? 0.2)) {
        addAlert(`${h.code}|stop`, 'warn', `${name} ${price} 比最近买点 ${chg.toFixed(1)}% → 触及 −${((R.stopLoss ?? 0.2) * 100).toFixed(0)}% 止损线`);
      } else if (chg <= -FALL_ADD) {
        const lv = (Object.values(gate.stocks || {}).find((g) => g.name === name) || {}).level;
        const ok = stabilityPass(lv);
        const frozen = R.maxTotalPos && posPct > R.maxTotalPos * 100 + 0.05;
        addAlert(`${h.code}|fall|${Math.floor(-chg / FALL_ADD)}`, ok && !frozen ? 'warn' : 'info',
          `${name} ${price} 比${tag} ${chg.toFixed(1)}% → 到加仓观察线` + (ok ? `（企稳「${lv}」通过${frozen ? '，但账户超仓位上限，冻结' : ''}）` : `（企稳「${lv ?? '—'}」不通过，先不加）`));
      }
    }

    // 3. MA20 穿越（用日线，剔除今天未收盘的那根）
    const bars = stocks.series?.[sym]?.bars || [];
    if (bars.length >= 21) {
      const hist = bars.filter((b) => b.d && b.d < today).slice(-20);
      if (hist.length === 20) {
        const ma20 = hist.reduce((t, b) => t + b.c, 0) / 20;
        const sign = price > ma20 ? 1 : -1;
        const prevSign = s.sign[h.code];
        if (prevSign && prevSign !== sign) {
          addAlert(`${h.code}|ma20|${sign}`, 'warn',
            `${name} ${price} ${sign > 0 ? '上穿' : '下穿'} MA20 ${r2(ma20)}（趋势变化）`);
        }
        s.sign[h.code] = sign;
      }
    }

    // 4. 单只上限
    const cap = capOf(name) * 100;
    if (assetsNow && (value / assetsNow) * 100 > cap + 0.05) {
      addAlert(`${h.code}|cap|${Math.floor((value / assetsNow) * 100)}`, 'warn',
        `${name} 占账户 ${((value / assetsNow) * 100).toFixed(1)}% 超单只上限 ${cap.toFixed(0)}%`);
    }

    // 5. 指数加减仓线（ETF 换算成指数量级再比）
    const idxCode = h.code === '563300' ? '932000' : h.code === '588000' ? '000688' : null;
    if (idxCode) {
      const idx = (plan.indexes || []).find((i) => String(i.code) === idxCode);
      const etfBars = bars.filter((b) => b.d && b.d < today);
      const etfLast = etfBars.length ? etfBars[etfBars.length - 1].c : null;
      if (idx && idx.last?.c && etfLast) {
        const estIdx = price * (idx.last.c / etfLast);
        for (const l of idx.addLines || []) {
          if (estIdx <= l.price) {
            addAlert(`${h.code}|add|${l.tier}`, 'info',
              `${h.name}：${idx.name} 折算 ${Math.round(estIdx)} ≤ 第 ${l.tier} 档加仓线 ${l.price}（ETF ${price}）`);
            break;
          }
        }
        for (const l of idx.cutLines || []) {
          if (estIdx >= l.price) {
            addAlert(`${h.code}|cut|${l.tier}`, 'warn',
              `${h.name}：${idx.name} 折算 ${Math.round(estIdx)} ≥ 第 ${l.tier} 档减仓线 ${l.price}（ETF ${price}）`);
          }
        }
      }
    }
  }

  // ---------- 会话摘要 + 推送 ----------
  const sh = await quotes(['sh000001']).catch(() => ({}));
  const shPct = sh.sh000001 ? sh.sh000001.pct : null;
  const head = `盯盘 ${hhmm(now)}` + (shPct === null ? '' : `　上证 ${shPct > 0 ? '+' : ''}${shPct.toFixed(2)}%`) + `　仓位 ${posPct.toFixed(1)}%`;

  const line = (a) => (a.sev === 'warn' ? '⚠ ' : '· ') + a.text;
  // 只推「现在该做点什么」的提醒：越线、止损、异动、趋势、仓位。
  // 探测到的成交只静默入账 trades.jsonl —— 用户明确不要「探测到加仓」这类回执。
  if (alerts.length) alerts.sort((a, b) => (a.sev === b.sev ? 0 : a.sev === 'warn' ? -1 : 1));
  // 事项级标记（2026-12-03）：同一只股票同一个原因今天/最近第几次，标在行尾。
  // 键取 `${code}|${kind}`（去掉后面的档位桶），跟收盘总结那边对齐。
  const subjOf = (a) => String(a.key || '').split('|').slice(0, 2).join('|');
  const marks = new Map(alerts.map((a) => [a.key, repeatTag(subjectRepeat(subjOf(a), ymd(tz(now))), 'intraday')]));
  const marked = (a) => line(a) + (marks.get(a.key) || '');
  const bodyLines = alerts.slice(0, 6).map(marked);
  if (bodyLines.length) {
    const body = [head, ...bodyLines].join('\n');
    const r = await push(body, {
      key: alerts.slice(0, bodyLines.length).map((a) => a.key).join(','),
      grade: alerts.slice(0, bodyLines.length).filter((a) => a.sev === 'warn').length ? '强' : '弱',
    });
    // 只给真正进了正文的那几条盖冷却戳：没推出去的不能被吞掉，下一轮继续排。
    const sentAlerts = alerts.slice(0, bodyLines.length);
    for (const a of sentAlerts) s.sent[a.key] = Date.now();
    if (!DRY && (r === 'ok' || r === 'queued')) {
      noteSubjects(sentAlerts.map((a) => ({ channel: 'intraday', subject: subjOf(a), sev: a.sev })));
    }
    // dry 跑不写日志（避免验证时的假记录混进真实日志）
    // 日志被别的进程占着（cmd 的 >> 重定向、或另一份 watcher）时不能把进程带走
    if (!DRY) {
      try {
        appendFileSync(LOG, `[${new Date().toISOString()}] ${bodyLines.length} 条 → ${r}\n${body}\n---\n`, 'utf8');
      } catch (e) {
        console.log(`（日志写不进去，跳过：${String(e.message).slice(0, 80)}）`);
      }
    }
    console.log(body);
    console.log('推送：' + r);
  } else {
    console.log(head + '　无越线');
  }
  saveState(s);
}

// ---------- 入口 ----------
if (ONCE) {
  try {
    await tick();
  } finally {
    // undici keep-alive 未关时强退在 Windows 会触发 libuv 断言，这里等 socket 自己收尾
  }
} else {
  if (!inSession()) {
    console.log(`${hhmm()} 非交易时段，退出`);
  } else if (alreadyRunning()) {
    console.log('已有一份盘中盯盘在跑，退出');
  } else {
    const st0 = loadState(ymd(tz()));
    st0.runnerPid = process.pid;
    saveState(st0);
    const clearPid = () => {
      try {
        const s2 = loadState(ymd(tz()));
        s2.runnerPid = 0;
        saveState(s2);
      } catch {
        /* ignore */
      }
    };
    process.on('SIGINT', () => {
      clearPid();
      process.exitCode = 0;
    });
    process.on('SIGTERM', () => {
      clearPid();
      process.exitCode = 0;
    });
    try {
      while (inSession()) {
        await tick().catch((e) => console.error('tick 失败：' + e.message));
        await new Promise((r) => setTimeout(r, 180000));
      }
    } finally {
      clearPid();
    }
  }
}
