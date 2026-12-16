/**
 * close-risk.mjs —— 收盘后一条龙（计划任务 DSH_CloseRisk，工作日 15:50）
 *
 * 目的：让「账本同步 → 记账 → 页面发布 → 风控清单 → 手机推送」整条链**不需要 agent**
 * 就能跑完。用户 2026-11-03 要求「你需要做到自动同步」——之前卡在插件只给 agent 工具；
 * ths-sync.mjs 直连账本后，这条链就全自动了。
 *
 * 依次做：
 *   1. ths-sync.mjs        拉账本持仓 → .shot/ths-positions.json
 *   2. sync-holdings.mjs   比对上次快照，自动记加减仓 → holdings.local.json + trades.jsonl
 *   3. .shot/make-public.mjs  生成公网快照 pa7k3f.json（手机打开页面就自动换新持仓）
 *   4. build-plan.mjs      重建 plan.html
 *   5. deploy-pages.mjs    发布（这一步失败不影响后面的风控推送）
 *   6. risk-watch.mjs      算风控清单 → risk-alerts.json
 *   7. 推送一条短消息到微信
 *
 * 用法：
 *   node close-risk.mjs            # 计划任务用（非交易日直接退出）
 *   node close-risk.mjs --force    # 非交易日也跑（测试）
 *   node close-risk.mjs --dry      # 只算不推送
 */
import { execFileSync } from 'node:child_process';
import { pushMessage, noteSubjects, subjectRepeat, repeatTag } from './push-log.mjs';
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { isTradingDay } from './holidays.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const argv = process.argv.slice(2);
const FORCE = argv.includes('--force');
const DRY = argv.includes('--dry');
const WECHAT_CLI = 'C:/Users/12452/.dsh/profiles/desktop/node_modules/dsh-wechat-plugin/cli.js';

const tz = (d = new Date()) => new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = ymd(tz());

const log = (m) => {
  console.log(m);
  try {
    appendFileSync(path.join(HERE, 'close-risk.log'), `[${new Date().toISOString()}] ${m}\n`, 'utf8');
  } catch {
    /* ignore */
  }
};

if (!isTradingDay(today) && !FORCE) {
  log(`${today} 不是交易日，退出`);
  process.exit(0);
}

const run = (script, extraArgs = []) => {
  const t0 = Date.now();
  try {
    execFileSync(process.execPath, [path.join(HERE, script), ...extraArgs], { cwd: HERE, stdio: 'inherit', timeout: 12 * 60 * 1000 });
    log(`✓ ${script}（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
    return true;
  } catch (e) {
    log(`✗ ${script} 失败：status=${e.status ?? '?'} ${String(e.message).slice(0, 120)}`);
    return false;
  }
};

// 0. 等日更落地（2026-12-02 事故：调度器 16:38 才起来，daily 与 closerisk 同时触发，
//    closerisk 在 16:40 跑风控时 stock-gate/version 还是昨天的 → 推了一条用昨收算的消息）。
//    没有当天的收盘价，后面所有「占比 / 比成本涨跌」都是错的，所以先在这里等。
const verDate = () => {
  try {
    return JSON.parse(readFileSync(path.join(HERE, 'version.json'), 'utf8')).date || '';
  } catch {
    return '';
  }
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const WAIT_MIN = 14; // 日更正常 3-5 分钟，给足余量
let waited = 0;
while (verDate() !== today && waited < WAIT_MIN) {
  if (waited === 0) log(`· 数据日还是 ${verDate() || '空'}，等日更落地（最多 ${WAIT_MIN} 分钟）`);
  sleep(30 * 1000);
  waited += 0.5;
}
if (verDate() !== today) {
  log(`! 等了 ${WAIT_MIN} 分钟日更仍没落地（${verDate() || '空'}），自己跑一次`);
  run('daily-update.mjs');
  if (verDate() !== today) log('✗ 日更没跑起来，下面的占比会是旧价算的，推送里会标明');
}

// 1-2. 账本 → 本地持仓 + 买点台账
const synced = run('ths-sync.mjs');
if (synced) run('sync-holdings.mjs');
else log('! 账本没拉到，沿用上一次的 holdings.local.json');

// 3-5. 页面
run('.shot/make-public.mjs');
run('build-plan.mjs');
// --dry 只用来验文案和接线，不该真发布（2026-12-03 加的：之前 --dry 也会推 Pages）
const deployed = DRY ? true : run('deploy-pages.mjs');

// 6. 风控
run('risk-watch.mjs');

// 7. 推送
let alerts = { items: [], account: {}, dataDate: null, counts: { warn: 0, info: 0 } };
try {
  alerts = JSON.parse(readFileSync(path.join(HERE, 'risk-alerts.json'), 'utf8'));
} catch {
  /* ignore */
}
let newTrades = [];
try {
  const lines = readFileSync(path.join(HERE, 'trades.jsonl'), 'utf8').split('\n').filter(Boolean);
  const cutoff = Date.now() - 12 * 3600 * 1000; // 只看这次运行产生的（sync-holdings 写的是今天日期）
  newTrades = lines
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((t) => String(t.at || '').startsWith(today) && !/基线/.test(t.src || ''));
} catch {
  /* ignore */
}

const a = alerts.account || {};
const head = `${alerts.dataDate || today} 收盘｜总资产 ${Math.round(a.assets || 0).toLocaleString('zh-CN')}　仓位 ${(a.posPct ?? 0).toFixed(1)}%　现金 ${((a.cashPct ?? 0)).toFixed(1)}%`;
const lines = [head];
// 事项级标记（2026-12-03）：同一只股票同一个原因第几次出现要写出来；
// 连续多天都在的老问题降级成一行，不再每天占一条 ⚠。
// 注意：这里匹配的是 risk-watch 的**标题**（「涨多了：…」「占账户 … 超单只上限」），
// 不是正文里的「可减一档」。键要和 watch-intraday 的 `${code}|${kind}` 一一对齐。
const SUBJ_KINDS = [
  [/超单只/, 'cap'],
  [/总仓位|现金 .*% 低于/, 'pos'],
  [/涨多了/, 'rise'],
  [/跌多了/, 'fall'],
  [/止损/, 'stop'],
  [/MA20|上穿|下穿/, 'ma20'],
  [/减仓线/, 'cut'],
  [/加仓线/, 'add'],
  [/异动/, 'day'],
];
const KIND_NAME = { cap: '超单只', pos: '总仓位', rise: '涨多', fall: '跌多', stop: '止损', ma20: 'MA20', cut: '减仓线', add: '加仓线', day: '异动', other: '提醒' };
const subjKind = (t) => {
  const hit = SUBJ_KINDS.find(([re]) => re.test(t || ''));
  return hit ? hit[1] : 'other';
};
// 用代码对齐盘中盯盘的事项键（那边是 `${code}|kind`），否则跨通道认不出同一件事。
const CODE_OF = (() => {
  try {
    const h = JSON.parse(readFileSync(path.join(HERE, 'holdings.local.json'), 'utf8'));
    return new Map((h.holdings || []).filter((x) => x && x.name).map((x) => [x.name, String(x.code || x.name)]));
  } catch {
    return new Map();
  }
})();
const annotated = (alerts.items || []).map((it) => {
  const subject = `${CODE_OF.get(it.name) || it.name}|${subjKind(it.title)}`;
  const rep = subjectRepeat(subject, today);
  return { it, subject, rep, tag: repeatTag(rep, 'close') };
});
const freshWarn = annotated.filter((x) => x.it.sev === 'warn' && x.rep.n <= 3).slice(0, 4);
const chronic = annotated.filter((x) => x.it.sev === 'warn' && x.rep.n > 3);
const infos = annotated.filter((x) => x.it.sev !== 'warn').slice(0, 3);
for (const x of freshWarn) lines.push('⚠ ' + x.it.name + '｜' + x.it.title + x.tag);
if (chronic.length) {
  lines.push(
    '⚠ 长期未解决 ' + chronic.length + ' 项：' +
      chronic.slice(0, 4).map((x) => x.it.name + KIND_NAME[subjKind(x.it.title)] + `（${x.rep.n} 次）`).join('、')
  );
}
for (const x of infos) lines.push('· ' + x.it.name + '｜' + x.it.title + x.tag);
if (!(alerts.items || []).length) lines.push('今天没有任何线被触发。');
// 成交本身不再回显（用户 2026-11-04：不要「探测到加仓」这类回执，只要警告和提醒）。
// 唯一需要他动手的是「卖出价账本不给」——这条补不上，台账里就会空着。
const missing = newTrades.filter((t) => t.side !== 'buy' && (t.price === null || t.price === undefined));
if (missing.length) {
  lines.push('待补卖出价：' + missing.slice(0, 4).map((t) => t.name + ' ' + t.qty).join('、'));
}
if (!deployed) lines.push('（发布失败，页面今天还是旧的）');
if (alerts.dataDate && alerts.dataDate !== today) {
  lines.unshift(`（注：下面用的是 ${alerts.dataDate} 的收盘价，今天的日更还没落地）`);
}
const msg = lines.join('\n');

if (DRY) {
  log('dry：\n' + msg);
} else {
  // 统一走 push-log.mjs（2026-12-03）：重试、静音、台账都在那里做。
  // 退出码 3（微信窗口关着、插件已排队补发）由 push-log 识别成 queued，不当失败。
  const pr = await pushMessage({
    channel: 'close',
    key: `close-${today}`,
    grade: (alerts.counts || {}).warn >= 3 ? '强' : (alerts.counts || {}).warn ? '中' : '弱',
    text: msg,
    dry: DRY,
  });
  if (pr.ok && !pr.skipped) {
    noteSubjects(annotated.map((x) => ({ channel: 'close', subject: x.subject, sev: x.it.sev, name: x.it.name })));
  }
  if (pr.skipped === 'muted') log('· 静音中，今天这条没发');
  else if (pr.skipped) log('· dry，未真发');
  else if (!pr.ok) log(`✗ 推送失败（${pr.status ?? '无退出码'}，试了 ${pr.tries} 次）：${String(pr.err || '').slice(0, 200)}`);
  else if (pr.status === 'queued') log('· 微信窗口关着，已排队等补发：' + String(pr.err || '').slice(0, 80));
  else log(pr.tries > 1 ? `✓ 已推送微信（第 ${pr.tries} 次成功）` : '✓ 已推送微信');
  log(msg);
}
