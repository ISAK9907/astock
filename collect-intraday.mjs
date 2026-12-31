// collect-intraday.mjs — 盘中温度采集器（由 scheduler-daemon 交易日 9:30–15:00 每 5 分钟调用一次）
//
// 写 intraday-metrics.json：{ "YYYY-MM-DD": { "points": [["09:35", T, D, zt, dt, amtYi, sh], ...] } }
//   amtYi = 沪深两市成交额（亿元，腾讯简版指数第 8 列万元 → 亿元）；sh = 上证指数
//   T  = 广度温度（与 live-layer.js 完全同款：0.40×红盘率分位 + 0.25×涨停家数分位
//        + 0.15×连板高度分位 + 0.20×(100 − 炸板率分位)；分位 = 今日实时值在之前 120 个交易日里的百分位）
//   D  = 中证2000 涨跌% − 沪深300 涨跌%（百分点）
//   zt = 涨停家数（东财涨停池 tc），dt = 跌停家数（东财跌停池 tc）
// 数据源：东财 push2ex（ZDFenBu / ZTPool / ZBPool / DTPool）、腾讯 qt.gtimg.cn（上证 / 沪深300）、
//         东财 push2（中证2000 932000）。
// 规则：只记录「数据日期 == 今天（Asia/Shanghai）」且处于交易时段（工作日 9:30–15:00）的数据；
//       任何一项关键数据缺失就不写，避免把半截/隔夜数据写进分时。
//
// 用法：node collect-intraday.mjs          正常采集（非交易时段直接退出，不写文件）
//       node collect-intraday.mjs --dry-run 只抓一次并打印结果，不写文件（用于验证数据源）
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(HERE, 'intraday-metrics.json');
const TEMP_FILE = path.join(HERE, 'temperature.json');
const UT = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';
const DRY = process.argv.includes('--dry-run');
const FORCE = process.argv.includes('--force');
const TIDX = process.argv.indexOf('--time');
const TIME_OVERRIDE = TIDX >= 0 ? String(process.argv[TIDX + 1] || '') : '';
const KEEP_DAYS = 60;
const LOG_FILE = path.join(HERE, 'intraday-collect.log');
function clog(s) {
  try { appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + s + '\n'); } catch (e) {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 时间（Asia/Shanghai，不依赖本机时区） ----------
function shNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return {
    y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay(),
    hh: d.getUTCHours(), mi: d.getUTCMinutes(),
  };
}
const pad = (n) => String(n).padStart(2, '0');
function inSession(n) {
  if (n.wd === 0 || n.wd === 6) return false;
  const m = n.hh * 60 + n.mi;
  return m >= 9 * 60 + 30 && m <= 15 * 60;
}

// ---------- HTTP（强制 IPv4 + 超时 + 重试；push2 走 IPv6 时会被对端断连） ----------
function fetchBuf(host, pathname) {
  return new Promise((resolve, reject) => {
    const req = https.get({
      host, path: pathname, family: 4, timeout: 9000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
        'Referer': 'https://quote.eastmoney.com/', 'Accept': '*/*',
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        resolve(Buffer.concat(chunks));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function withRetry(fn, n = 3) {
  let err;
  for (let i = 0; i < n; i++) {
    try { return await fn(); } catch (e) { err = e; await sleep(500 * (i + 1)); }
  }
  throw err;
}
const getJson = async (host, pathname) => JSON.parse((await fetchBuf(host, pathname)).toString('utf8'));

// ---------- 分位 / 温度（与 live-layer.js 相同公式） ----------
function pctRank(arr, v) {
  const m = arr.length; let c = 0;
  for (let i = 0; i < m; i++) if (arr[i] != null && arr[i] <= v) c++;
  return Math.round(1000 * c / m) / 10;
}
function loadConfig(todayIso) {
  const lt = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  const ds = (lt.daily || []).filter((r) => r.T != null && r.d < todayIso);
  const p = ds.slice(-120);
  if (p.length < 20) throw new Error('temperature.json 历史不足：' + p.length);
  return {
    base: ds[ds.length - 1].d,
    rate: p.map((r) => r.rate), zt: p.map((r) => r.zt),
    maxLb: p.map((r) => r.maxLb), zbRate: p.map((r) => r.zbRate),
  };
}

// ---------- 主流程 ----------
async function main() {
  const n = shNow();
  const ymd = `${n.y}${pad(n.mo)}${pad(n.d)}`;
  const todayIso = `${n.y}-${pad(n.mo)}-${pad(n.d)}`;
  const hhmm = /^\d{2}:\d{2}$/.test(TIME_OVERRIDE) ? TIME_OVERRIDE : `${pad(n.hh)}:${pad(n.mi)}`;

  if (!DRY && !FORCE && !inSession(n)) {
    clog(`skip outside session ${todayIso} ${hhmm}`);
    console.log(`[collect-intraday] ${todayIso} ${hhmm} 非交易时段，跳过`);
    return;
  }

  const cfg = loadConfig(todayIso);

  const [fb, ztJ, zbJ, dtJ, txBuf, csiJ] = await Promise.all([
    withRetry(() => getJson('push2ex.eastmoney.com', '/getTopicZDFenBu?' + UT)),
    withRetry(() => getJson('push2ex.eastmoney.com', '/getTopicZTPool?' + UT + '&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=' + ymd)),
    withRetry(() => getJson('push2ex.eastmoney.com', '/getTopicZBPool?' + UT + '&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=' + ymd)),
    withRetry(() => getJson('push2ex.eastmoney.com', '/getTopicDTPool?' + UT + '&Pageindex=0&pagesize=500&sort=fund%3Aasc&date=' + ymd)),
    withRetry(() => fetchBuf('qt.gtimg.cn', '/q=s_sh000001,s_sz399001,s_sh000300')),
    withRetry(() => getJson('push2.eastmoney.com', '/api/qt/stock/get?secid=2.932000&fields=f43,f170,f58')),
  ]);

  // 1) 涨跌分布
  if (!fb || !fb.data || String(fb.data.qdate) !== ymd || !fb.data.fenbu) {
    clog(`skip fenbu date mismatch got=${fb && fb.data && fb.data.qdate} want=${ymd}`);
    console.log(`[collect-intraday] 涨跌分布数据日期不匹配（got ${fb && fb.data && fb.data.qdate}，want ${ymd}），跳过`);
    return;
  }
  let up = 0, dn = 0, fl = 0;
  for (const b of fb.data.fenbu) for (const k in b) { const v = +k; if (v > 0) up += b[k]; else if (v < 0) dn += b[k]; else fl += b[k]; }
  if (up + dn + fl <= 100) { clog('skip fenbu count abnormal'); console.log('[collect-intraday] 涨跌分布家数异常，跳过'); return; }
  const rate = Math.round(1000 * up / (up + dn + fl)) / 10;

  // 2) 涨停 / 炸板 / 跌停
  if (!ztJ || !ztJ.data || !ztJ.data.pool) { clog(`skip zt pool missing date=${ymd}`); console.log('[collect-intraday] 涨停池缺数据，跳过'); return; }
  let maxLb = 0; for (const p of ztJ.data.pool) { const k = +p.lbc || 0; if (k > maxLb) maxLb = k; }
  const zt = ztJ.data.tc != null ? +ztJ.data.tc : ztJ.data.pool.length;
  const zbJd = (zbJ && zbJ.data) || {};
  const zb = +(zbJd.tc != null ? zbJd.tc : (zbJd.pool ? zbJd.pool.length : 0));
  const dtJd = (dtJ && dtJ.data) || {};
  if (dtJd.tc == null && !dtJd.pool) { clog(`skip dt pool missing date=${ymd}`); console.log('[collect-intraday] 跌停池缺数据，跳过'); return; }
  const dt = +(dtJd.tc != null ? dtJd.tc : dtJd.pool.length);

  // 3) 上证 / 沪深300（腾讯 GBK）
  const tx = new TextDecoder('gbk').decode(txBuf);
  function parseTx(name) {
    const m = tx.match(new RegExp('v_' + name + '="([^"]+)"'));
    if (!m) return null;
    const p = m[1].split('~');
    return { v: +p[3], pct: +p[5], amt: +p[7] };
  }
  const sh = parseTx('s_sh000001'), sz = parseTx('s_sz399001'), hs = parseTx('s_sh000300');
  if (!sh || !sz || !hs || !(sh.v > 0) || !(sz.v > 0) || !(hs.v > 0)) { clog('skip tencent quote abnormal'); console.log('[collect-intraday] 腾讯指数行情异常，跳过'); return; }
  const amtYi = (sh.amt > 0 && sz.amt > 0) ? Math.round((sh.amt + sz.amt) / 10) / 1000 : null;

  // 4) 中证2000
  if (!csiJ || !csiJ.data || !(csiJ.data.f43 > 0)) { clog('skip csi2000 quote abnormal'); console.log('[collect-intraday] 中证2000 行情异常，跳过'); return; }
  const csiPct = (+csiJ.data.f170) / 100;

  // 5) 温度 / 分化
  const P_rate = pctRank(cfg.rate, rate), P_zt = pctRank(cfg.zt, zt);
  const P_lb = pctRank(cfg.maxLb, maxLb);
  const zbRate = zt + zb > 0 ? Math.round(1000 * zb / (zt + zb)) / 10 : 0;
  const P_zb = pctRank(cfg.zbRate, zbRate);
  const T = Math.round(10 * (0.40 * P_rate + 0.25 * P_zt + 0.15 * P_lb + 0.20 * (100 - P_zb))) / 10;
  const D = Math.round(100 * (csiPct - hs.pct)) / 100;

  const point = [hhmm, T, D, zt, dt, amtYi, sh.v];
  const summary = `[collect-intraday] ${todayIso} ${hhmm} T=${T} D=${D} zt=${zt} dt=${dt} zb=${zb} maxLb=${maxLb} rate=${rate}% 上证=${sh.v}(${sh.pct}%) 成交额=${amtYi}亿 沪深300=${hs.v}(${hs.pct}%) 中证2000=${csiPct}% base=${cfg.base}`;

  if (DRY) {
    clog(summary + ' [dry-run]');
    console.log(summary + '  [dry-run 不写文件]');
    console.log(JSON.stringify({ date: todayIso, point }));
    return;
  }

  // 6) 写入（按 H:M 去重；保留最近 KEEP_DAYS 天）
  let data = {};
  try { data = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')) || {}; } catch (e) {
    if (fs.existsSync(OUT_FILE)) { try { fs.copyFileSync(OUT_FILE, OUT_FILE + '.bak'); } catch (e2) {} }
  }
  if (!data[todayIso] || typeof data[todayIso] !== 'object') data[todayIso] = { points: [] };
  if (!Array.isArray(data[todayIso].points)) data[todayIso].points = [];
  const pts = data[todayIso].points;
  const prev = pts.length ? pts[pts.length - 1] : null;
  if (prev && prev[0] === hhmm) {
    pts[pts.length - 1] = point; // 同一分钟重跑（补跑/手动）只保留最新
  } else {
    pts.push(point);
    pts.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86400 * 1000).toISOString().slice(0, 10);
  for (const k of Object.keys(data)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < cutoff) delete data[k];
  }
  const tmp = OUT_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
  fs.renameSync(tmp, OUT_FILE);
  clog(summary + ` → wrote point ${pts.length}`);
  console.log(summary + `  → 已写入第 ${pts.length} 个点`);
}

main().catch((e) => { clog('ERROR ' + (e && e.stack ? e.stack.split('\n').slice(0, 2).join(' | ') : e)); console.error('[collect-intraday] 失败：' + (e && e.message ? e.message : e)); process.exitCode = 1; });
