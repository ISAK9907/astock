#!/usr/bin/env node
/**
 * ths-sync.mjs —— 直接从同花顺投资账本拉持仓，不经过 agent、不经过插件进程。
 *
 * 为什么要有这个脚本
 * ------------------
 * dsh-ths-holdings 插件只在 agent 会话里暴露 ths_get_positions 工具；它的 host HTTP 路由
 * /api/stock-pnl/positions 一律返回 401（要 GUI 自己的鉴权）。于是「让脚本自己定时同步」
 * 就断在这里。这个脚本绕开插件，直接用同样的 Cookie 打同样的三个端点：
 *
 *   POST pc/account/v1/account_list      → 账本列表（拿 fund_key）
 *   POST pc/asset/v1/stock_position      → 持仓明细 + 资产
 *   POST pc/optional/v1/sort_list        → 代码→名称（持仓行本身也可能带 name）
 *
 * Cookie 从 %USERPROFILE%\.dsh\.credentials.yaml 的 STOCK_PNL_COOKIE 读（也就是插件登录时
 * 写进去的那一份）。也可以用环境变量 STOCK_PNL_COOKIE 覆盖。
 *
 * 输出：.shot/ths-positions.json —— 与插件 ths_get_positions 返回值**同结构**，
 * 所以 sync-holdings.mjs 不用改一行就能接着跑。
 *
 * 用法：
 *   node ths-sync.mjs              # 拉一次，写 .shot/ths-positions.json
 *   node ths-sync.mjs --verbose    # 打印账本 id / 持仓只数 / 警告
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { refreshLedgerCookie } from './v-token.mjs';

const VERBOSE = process.argv.includes('--verbose');
const BASE = 'https://tzzb.10jqka.com.cn/caishen_httpserver/tzzb/caishen_fund/';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
const OUT = '.shot/ths-positions.json';
const CACHE = '.shot/ths-portfolio.json';

// ---------- 1. 取 Cookie ----------
/** 把 YAML 折行/引号还原成一条能用的 Cookie 串 */
function normalizeCookie(s) {
  return String(s)
    .split(/;\s*/)
    .map((p) => p.replace(/\s+/g, ''))
    .filter(Boolean)
    .join('; ');
}

function cookieFromYaml() {
  const p = join(homedir(), '.dsh', '.credentials.yaml');
  if (!existsSync(p)) return null;
  const lines = readFileSync(p, 'utf8').split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*STOCK_PNL_COOKIE\s*:/.test(l));
  if (i < 0) return null;
  const head = lines[i].replace(/^\s*STOCK_PNL_COOKIE\s*:/, '').trim();
  // ⚠️ YAML 序列化器会把长值折行：首行只放前 68 个字符，其余在**后面几行、缩进 4 个空格**。
  // 早先的版本只在首行为空时才去收集续行，于是只拿到 "shoudNotCookieRefresh=…; PHPSESSID=…"，
  // 缺 userid/ticket 等字段 → 直接报「Cookie 里没有 userid」。必须无条件收集续行。
  const parts = head ? [head] : [];
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j];
    if (!l.trim()) continue;
    const indent = (l.match(/^\s*/) || [''])[0].length;
    if (indent < 4) break; // 回到同级/更浅的键 → Cookie 结束
    parts.push(l.trim());
  }
  let v = parts.join('').replace(/^["']|["']$/g, '').trim();
  return v || null;
}

const STORED_COOKIE = normalizeCookie(process.env.STOCK_PNL_COOKIE || cookieFromYaml() || '');
if (!STORED_COOKIE) {
  console.error('✗ 没有 Cookie：请在插件设置里登录一次同花顺账本，或设 STOCK_PNL_COOKIE 环境变量');
  process.exit(2);
}
// 存的 Cookie 是登录那一刻的快照，其中 `v=` 令牌编码了时间戳：过期后边缘 Nginx
// 连业务层都不进，直接 403「Nginx forbidden」。每次请求前用当前时间重签一次。
const cookie = refreshLedgerCookie(STORED_COOKIE);
const user = (cookie.match(/(?:^|;\s*)userid=([^;]*)/) || [])[1] || '';
if (!user) {
  console.error('✗ Cookie 里没有 userid 字段 —— 可能不是账本登录态，请重新登录');
  process.exit(2);
}
if (VERBOSE) console.log('· Cookie 字段：' + cookie.split('; ').map((p) => p.split('=')[0]).join(', ') + '（长度 ' + cookie.length + '）');

// ---------- 2. 请求封装 ----------
async function post(path, extra = {}, minimal = false) {
  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': UA,
    // 每次请求都重签 `v=` 令牌（时间戳 + 计数器），和官方页面/插件的行为一致
    Cookie: refreshLedgerCookie(STORED_COOKIE),
  };
  if (!minimal) {
    headers.Accept = 'application/json, text/plain, */*';
    headers['Accept-Language'] = 'zh-CN,zh;q=0.9';
    headers.Referer = 'https://tzzb.10jqka.com.cn/pc/index.html';
  }
  const body = new URLSearchParams({ terminal: '1', version: '0.0.0', userid: user, user_id: user, ...extra }).toString();
  const res = await fetch(BASE + path, { method: 'POST', headers, body });
  const text = await res.text();
  if (!res.ok) throw new Error(path + ' → HTTP ' + res.status + '：' + text.slice(0, 120));
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(path + ' → 不是 JSON：' + text.slice(0, 120));
  }
  if (j.status !== undefined && String(j.status) !== '0' && String(j.status) !== '200') {
    throw new Error(path + ' → 业务失败 status=' + j.status + ' msg=' + (j.msg || j.message || ''));
  }
  return j;
}

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const round = (v, n = 4) => (v === null || Number.isNaN(v) ? null : Number(v.toFixed(n)));
/** 账本里的百分比字段是分数（0.2431），转成百分数（24.31） */
const pct = (v) => (num(v) === null ? null : round(num(v) * 100, 2));

// ---------- 3. 拉数据 ----------
let accounts;
try {
  accounts = (await post('pc/account/v1/account_list', {}, true)).ex_data?.common ?? [];
} catch (e) {
  console.error('✗ 账本列表拉取失败：' + e.message);
  console.error('  401/未登录 → 重新登录插件；其他 → 检查网络策略是否放行 tzzb.10jqka.com.cn');
  process.exit(3);
}
const portfolios = accounts
  .map((x) => ({ fund_key: String(x.fund_key ?? ''), manualname: String(x.manualname ?? ''), brokername: String(x.brokername ?? '') }))
  .filter((x) => x.fund_key);
if (!portfolios.length) {
  console.error('✗ 登录成功但账号下没有账本（先去同花顺投资账本建一个组合）');
  process.exit(4);
}

const cached = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
const wanted = process.env.THS_FUND_KEY || cached.fund_key || '';
const portfolio = portfolios.find((p) => p.fund_key === wanted) || portfolios[0];
if (portfolios.length > 1 && !wanted && VERBOSE) console.log('· 有 ' + portfolios.length + ' 个账本，取第一个：' + portfolio.manualname);
if (VERBOSE) console.log('· 账本：' + portfolio.manualname + '（' + portfolio.fund_key + '，' + portfolio.brokername + '）');

const raw = await post('pc/asset/v1/stock_position', {
  manual_id: '',
  fund_key: portfolio.fund_key,
  rzrq_fund_key: '',
  is_merge: '0',
});
const data = raw.ex_data || {};
if (!Array.isArray(data.position)) {
  console.error('✗ 持仓响应里没有 position 数组：' + JSON.stringify(raw).slice(0, 200));
  process.exit(5);
}

const assets = {
  cash: num(data.money_remain),
  total_value: num(data.total_value),
  total_asset: num(data.total_asset),
  total_liability: num(data.total_liability),
  invested_pct: pct(data.position_rate),
};

const warnings = [];
const positions = data.position.map((row) => {
  const code = String(row.code ?? '');
  const market = String(row.market ?? '');
  const p = {
    market,
    code,
    name: String(row.name ?? code),
    count: num(row.count),
    cost: num(row.cost),
    price: num(row.price),
    value: num(row.value),
    holding_profit: num(row.hold_profit),
    holding_pct: pct(row.hold_rate),
    day_profit: num(row.pre_profit),
    day_pct: pct(row.pre_rate),
    weight_in_positions_pct: pct(row.position_rate),
    weight_in_assets_pct: assets.total_asset ? round(num(row.value) / assets.total_asset, 4) : null,
  };
  if (Object.values(p).some((v) => v === null)) warnings.push('MISSING_POSITION_FIELDS:' + market + ':' + code);
  return p;
});

// 名称：持仓行有时不给 name，用 sort_list 补
if (positions.some((p) => !p.name || /^\d{6}$/.test(p.name))) {
  try {
    const list = (await post('pc/optional/v1/sort_list', { sort_rule: '', sort_order: '' })).ex_data?.list ?? [];
    const names = new Map(list.map((x) => [String(x.market) + ':' + String(x.code), String(x.name ?? '')]));
    for (const p of positions) p.name = names.get(p.market + ':' + p.code) || p.name;
  } catch {
    warnings.push('NAME_LOOKUP_UNAVAILABLE');
  }
}

const uploadMs = num(data.upload_time);
const uploaded_at = uploadMs ? new Date(uploadMs < 1e12 ? uploadMs * 1000 : uploadMs).toISOString() : null;

const out = {
  status: warnings.length ? 'partial' : 'ok',
  code: warnings.length ? 'PARTIAL_DATA' : 'OK',
  message: '',
  warnings,
  data: {
    portfolio,
    currency: 'CNY',
    queried_at: new Date().toISOString(),
    uploaded_at,
    quote_date: null,
    assets,
    totals: {
      holding_profit: positions.reduce((s, p) => s + (p.holding_profit ?? 0), 0),
      day_profit: positions.reduce((s, p) => s + (p.day_profit ?? 0), 0),
    },
    positions,
    position_count: positions.length,
    analysis_available: true,
  },
  source: 'ths-sync.mjs（直连账本，非插件）',
};

if (!existsSync('.shot')) mkdirSync('.shot');
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n', 'utf8');
writeFileSync(CACHE, JSON.stringify({ fund_key: portfolio.fund_key, manualname: portfolio.manualname, brokername: portfolio.brokername, at: out.data.queried_at }, null, 1) + '\n', 'utf8');

console.log(
  '✓ 账本持仓已拉取：' +
    dossier(out) +
    (warnings.length ? ' · 警告 ' + warnings.length + ' 条' : '')
);
if (VERBOSE) {
  for (const p of positions) console.log('  ' + p.name.padEnd(12, ' ') + ' ' + p.count + ' 股 @成本 ' + p.cost + ' → 现价 ' + p.price);
}

function dossier(o) {
  const d = o.data;
  return (
    d.position_count +
    ' 只 · 总资产 ' +
    (d.assets.total_asset ?? 0).toLocaleString('zh-CN') +
    ' · 市值 ' +
    (d.assets.total_value ?? 0).toLocaleString('zh-CN') +
    ' · 现金 ' +
    (d.assets.cash ?? 0).toLocaleString('zh-CN') +
    ' · 仓位 ' +
    (d.assets.invested_pct ?? 0) +
    '%'
  );
}
