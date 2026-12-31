// 盘后日更：更新全部数据 → 重算统计 → 生成看板 → 推送手机
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, appendFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { push, loadConfig } from './push-bark.mjs';
import { decide } from './signal.mjs';
import { appendPush } from './push-archive.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
process.chdir(HERE);

// ---------- 单实例锁 ----------
// 手机网页上的「更新」按钮会触发一次日更，而 15:40 的计划任务也可能同时开跑。
// 两个日更并行会同时改同一批 JSON（candles/daily-long/dt-counts/看板），
// 互相覆盖出半新半旧的混合状态 —— 这种损坏很难事后辨认。
// 所以谁先拿到锁谁跑，后来的立刻退出（退出码 3，调用方据此提示「已在更新中」）。
const LOCK = join(HERE, '.daily-update.lock');
function lockHolder() {
  try {
    const t = JSON.parse(readFileSync(LOCK, 'utf8'));
    if (!t?.pid) return null;
    process.kill(t.pid, 0); // 进程不存在会抛错 → 说明是上次崩溃留下的僵尸锁
    return t;
  } catch {
    return null;
  }
}
{
  const h = lockHolder();
  if (h) {
    console.error(`✗ 已有日更在运行（pid ${h.pid}，启动于 ${h.at}），本次退出，避免并发改同一批文件。`);
    process.exit(3);
  }
  writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
  const release = () => { try { unlinkSync(LOCK); } catch { /* 已删 */ } };
  process.on('exit', release);
  process.on('SIGINT', () => { release(); process.exit(130); });
  process.on('SIGTERM', () => { release(); process.exit(143); });
}

const SKIP_PUSH = process.argv.includes('--no-push');
const SKIP_INTRADAY = process.argv.includes('--no-intraday');
// 云端（GitHub Actions）跑时用 --no-backup：backup.mjs 是给本机留历史快照的，
// 在 CI 里提交由 workflow 自己控制（提交信息、author、推送时机都不一样）。
const SKIP_BACKUP = process.argv.includes('--no-backup');
// 收盘推送归档是否已写（见步骤循环：在「生成看板」之前写，保证当天就上页面）
let pushArchived = false;
const steps = [
  ['45日5分钟线', 'fetch-trends-m5.mjs'],
  ['事件日历', 'fetch-events.mjs'],
  ['日线数据', 'fetch-candles.mjs'],
  ['涨跌停/成交额', 'market-data.mjs'],
  // ⚠️ 长历史日线必须排在「统计重算」之前。
  //    analyze-dt.mjs 用 daily-long.json 的索引取当日行情（idxOf.get(d)，取不到就 continue），
  //    sentiment-backtest.mjs 同理。原先它排在第 9 步（统计之后），导致日更当天
  //    daily-long 还停在前一交易日 → 当天整天被跳过 → 恐慌情绪/跌停统计**永远晚一个交易日**。
  //    2026-09-28 发现：dt-counts 已有当天（744 天），统计窗口却仍是 742 天、末日 09-24，
  //    还连带报出「与 sentiment.json 的 sent 有 27/742 天不一致」（两边窗口差一天）。
  ['长历史日线', 'fetch-daily-long.mjs'],
  // 顶部五日分时回填：上证/两市成交额/分化 D（中证2000ETF 代理）来自腾讯 5 日 1 分钟；
  // 温度 T / 涨停 / 跌停 无历史盘中宽度，由 collect-intraday.mjs 每 5 分钟记录后自然补齐。
  // ⚠️ 必须排在 fetch-daily-long 之后：它用 daily-long 的最后 5 个交易日当日期列表，
  //    排在前面时读到的还是上一交易日的旧 daily-long，当天永远回填不进来（2026-12-29 发现）。
  ['五日分时回填', 'fetch-intraday-5d.mjs'],
  // 跌停三维/情绪/统计重算必须排在「温度」之前：compute-temperature 要用当天的
  // sentiment.json（恐慌分位/T1）和 dt-counts.json。原先它们排在温度之后，
  // 导致日更当天温度里 T1 仍是前一天的恐慌分位（2026-12-31 发现）。
  ['跌停三维', 'update-dt-daily.mjs'],
  ['跌停补缺', 'check-dt-gap.mjs'],
  ['盘中跌停补', 'sync-dt-touch.mjs'],
  ['情绪/回测', 'sentiment-backtest.mjs'],
  ['统计重算', 'analyze-dt.mjs'],
  // 事件触发：重大会议/政策通稿落地后的市场反应（读 policy 台账 + 指数日线，不联网）
  ['事件分时', 'fetch-event-intraday.mjs'],
  ['事件触发', 'event-triggers.mjs'],
  ['事件触发页', 'build-events.mjs'],
  // 速查卡（外部冲击 × A 股反应）：刷指数 → 重算 → 重出 shock-card.html（App 也从线上同步）
  ['速查卡', 'refresh-card.mjs'],
  // 盘感（寒武纪 5 分钟：历史 113 天 + 当日实时合并 → intuition.html；抓取失败沿用旧数据）
  ['广度', 'fetch-breadth.mjs'],
  ['温度', 'compute-temperature.mjs'],
  ['盘感', 'fetch-intuition-m5.mjs'],
  ['盘感K线', 'fetch-intuition-kline.mjs'],
  ['盘感页', 'build-intuition.mjs'],
  ['温度页', 'build-temperature.mjs'],
  ['直觉训练页', 'build-guess.mjs'],
  // 开盘跳空情景统计：只依赖 daily-long，排在它之后、生成看板之前即可
  // 自动化健康度：读本机日志判断两个定时任务是否落后/被中断。
  // 必须排在生成看板之前（看板顶部那条状态带要用它）。
  // 注意它读的本步日志里还没有「本次运行」的记录 —— 显示的是上一次的状态，这是有意的。
  ['自动化健康', 'analyze-automation.mjs'], // 见下：跑它时会置 DSH_IN_PIPELINE=1
  ['全球市场日线', 'fetch-global.mjs'],
  // ---- 工具二：持仓计划台 ----
  // 用中证官方一个源同时拿价格+市盈率（绕开东财 push2 的整段封禁）。
  // 必须排在生成看板之前 —— 看板顶部有跳转入口，计划台文件不存在时会指向空页。
  ['估值数据', 'fetch-valuation.mjs'],
  // 用户实际持仓的 5 只个股日线 —— 计划台判「企稳」要用它自己的价格序列，
  // 宽基指数的日线判不了个股。必须排在计划台分析之前。
  ['持仓个股日线', 'fetch-stocks.mjs'],
  // 开盘缺口回测（活的参考表）：读 fetch-stocks 刚更新的 stocks.json + gap-symbols.json，
  // 每只个股用自身 σ 分档、近一年窗口、二项显著性检验，输出 gap-stats.json 给计划台渲染。
  // 必须排在 fetch-stocks 之后（否则今天这根开盘缺口进不了历史），在计划台生成之前。
  ['开盘缺口回测', 'gap-stats.mjs'],
  // 个股闸门：企稳判定（用户定的加仓前置条件）。必须排在计划台生成之前，
  // 因为企稳等级要一起内联进 plan.html 给「明日操作」用。
  ['个股闸门', 'analyze-stocks.mjs'],
  // ETF 份额变化（「国家队有没有真金白银进来」的代理指标，2026-11-27 加）：
  // 纯联网读东财 push2 f84 + 上交所官方表交叉校验，约 8 秒。
  // 期次是 T−1（份额必然慢一天，实测非偶发），所以放在盘后日更里最合适。
  // 产 etf-flow.json / etf-flow.jsonl —— 以后给 policy-watch 判「表态有没有配套的钱」用。
  ['ETF 份额', 'etf-flow.mjs'],
  ['计划台分析', 'plan-analysis.mjs'],
  ['计划台生成', 'build-plan.mjs'],
  // 风控提醒（2026-11-03 加，用户要求「涨多了提醒减、跌多了提醒加」）：
  // 纯读本机文件、不联网，约 50ms。依赖 stock-gate.json（企稳等级/单只上限）
  // 与 plan-data.json（指数加减仓线），所以必须排在它们之后。
  // 产出 risk-alerts.json —— agent 可随时读它推给用户，页面以后也能直接渲染。
  ['风控提醒', 'risk-watch.mjs'],
  ['生成看板', 'build-dashboard.mjs'],
  // ---- 兜底性质的长任务：必须排在**最后** ----
  // ⚠️ 2026-10-13 挪到这里，原因是它把一整天的产出都拖掉了：
  //    这一步是增量回填「标记日·当日跌停家数随时间」曲线。它本身设计成"所有标记日都有曲线就立刻退出"，
  //    但只要有一天待回填，就要重新扫**全市场 5220 只**（实测 40 分钟，日志自报"剩余约 19.8 分钟"）。
  //    它原来排在第 12 步、**在生成看板和发布之前** —— 于是今天 15:40 那次跑到 23.7 分钟被杀（0xC000013A），
  //    后面所有步骤（估值/计划台/生成看板/发布）全部没跑，用户看到的还是早上 09:26 盘前那版。
  //    这和 2026-10-09 丢盘后是同一类事故：**长任务排在关键路径前面**。
  //    挪到最后之后，即使它被杀，当天的看板也已经生成并发布了；曲线明天再补。
  //    代价：新标记日的曲线晚一天上图 —— 这个面板本来就是历史回看用的，可以接受。
  //    （它现在已经不在这个数组里了：挪到「发布之后」执行，见下方同名注释块。）
];

// ⚠️ 这个函数**之前根本不存在**，而备份重试逻辑里写着 `await sleep(5000)`（第 349 行）。
//    后果：备份第一次失败时不是重试，而是抛 ReferenceError: sleep is not defined 把整个日更进程干掉 ——
//    实测 2026-10-13 就是这样崩在备份那一步的。而抛出的位置在 catch 块里，
//    所以日志上看起来像"备份失败"，很容易误判成备份本身的问题。
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
console.log(`===== 盘后日更 ${new Date().toLocaleString('zh-CN')} =====`);
// 盘中运行会写入未完成 bar（成交量/涨跌停数都偏小），提醒一下
{
  const n = new Date();
  const mins = n.getHours() * 60 + n.getMinutes();
  const wd = n.getDay();
  if (wd >= 1 && wd <= 5 && mins >= 9 * 60 + 30 && mins < 15 * 60) {
    console.warn('  ⚠️ 现在是 A 股交易时段，抓到的当日数据不完整。建议 15:10 之后再跑（计划任务设在 15:40）。');
  }
}
// ⚠️ 流水线内的步骤看不到"本次运行"（runs.jsonl/日志都在结束时才写）。
//    置这个标记让 analyze-automation 知道"今天这次正在进行、还没到记账的时候"，
//    否则日更成功的当天页面会显示"计划任务未跑成"（2026-10-14 实际发生）。
// 「软失败」步骤：脚本自己承诺"抓不到就沿用旧数据、绝不丢数据"，
// 所以退出码非 0 只代表这次没拿到新数据，不该让整盘日更被记为失败。
// 2026-10-22 之前 fetch-daily-long 偶发 exit=1（东财 kline 整段封禁 + 同花顺残缺 bar 被挡），
// 结果日更天天显示「⚠️ 失败 1 项」，用户以为数据坏了 —— 数据其实是旧的、完整的。
const SOFT_STEPS = new Set(['长历史日线', '全球市场日线', 'ETF 份额', '速查卡', '板块强度', '盘感', '盘感K线', '广度', '温度', '温度页', '直觉训练页']);

process.env.DSH_IN_PIPELINE = '1';
for (const [name, script] of steps) {
  // ⚠️ 收盘推送必须在「生成看板」**之前**写好归档。
  //    原来这段代码在步骤循环之后（生成看板 → 部署 → 才写归档），后果是：
  //    当天收盘推送要**等到下一次构建**（次日 09:26 盘前）才会出现在页面上 ——
  //    晚上打开看板回看当天推送是空的。2026-10-09 就是这么被误认为「没有推送盘后」。
  if (script === 'build-dashboard.mjs' && !pushArchived) {
    pushArchived = true;
    await buildAndArchivePush();
  }
  // 「盘中跌停曲线」是增量的，但一旦积压就很重：它要先全市场扫一遍（约 5200 次调用）
  // 找出各标记日的跌停股，再按「天 × 跌停股数」取 5 分钟线。标记日从 15 涨到 37 之后
  // 积压 22 天 ≈ 1 万次调用 / 50~90 分钟。单步超时 40 分钟会在中途杀掉它，
  // 而 Python 只在最后才写文件 —— 那 40 分钟就白跑了。所以给它一个逃生出口。
  if (SKIP_INTRADAY && script === 'fetch-dt-intraday.mjs') {
    console.log(`  – ${name.padEnd(14)} 跳过（--no-intraday；清积压请单独跑 node fetch-dt-intraday.mjs）`);
    results.push({ name, ok: true, skipped: true, ms: 0 });
    continue;
  }
  const t0 = Date.now();
  try {
    // 必须用 inherit/ignore：沙箱下捕获子进程输出（stdio:'pipe'）会 EPERM
    execFileSync('node', [script], { stdio: 'inherit', timeout: 40 * 60 * 1000 });
    const ms = Date.now() - t0;
    results.push({ name, ok: true, ms });
    console.log(`  ✓ ${name.padEnd(14)} ${(ms / 1000).toFixed(1)}s`);
  } catch (e) {
    const ms = Date.now() - t0;
    const err = `exit=${e.status ?? '?'} ${e.signal ?? ''} ${String(e.message).slice(0, 80)}`;
    const soft = SOFT_STEPS.has(name);
    results.push({ name, ok: false, ms, err, soft });
    console.log(`  ${soft ? '⚠' : '✗'} ${name.padEnd(14)} ${(ms / 1000).toFixed(1)}s  ${err}${soft ? '（软失败：沿用旧数据，不算整盘失败）' : ''}`);
  }
}
const failed = results.filter((r) => !r.ok && !r.soft);
const softFailed = results.filter((r) => !r.ok && r.soft);
console.log(`\n完成 ${results.length - failed.length - softFailed.length}/${results.length}`
  + `${failed.length ? `，失败: ${failed.map((f) => f.name).join(', ')}` : ''}`
  + `${softFailed.length ? `，软失败: ${softFailed.map((f) => f.name).join(', ')}` : ''}`);

// ---------- 可选：部署到 GitHub Pages（配置了 token 才跑）----------
{
  let hasToken = !!(process.env.GITHUB_TOKEN || process.env.DSH_GH_TOKEN);
  if (!hasToken && existsSync('deploy-config.json')) {
    try { hasToken = !!JSON.parse(readFileSync('deploy-config.json', 'utf8')).token; } catch { /* 忽略 */ }
  }
  if (hasToken && !process.argv.includes('--no-deploy')) {
    const t0 = Date.now();
    try {
      execFileSync('node', ['deploy-pages.mjs'], { stdio: 'inherit', timeout: 10 * 60 * 1000 });
      console.log(`  ✓ 部署到 GitHub Pages  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      console.log(`  ✗ 部署失败  exit=${e.status ?? '?'}（看板本身不受影响）`);
      results.push({ name: '部署 Pages', ok: false, ms: Date.now() - t0 });
    }
  }
}

// ---------- 源码同步到仓库（本地跑且配了 token 时）----------
// 云端日更/盘前用仓库里的源码重建看板。本地改了源码不同步，云端一跑就拿旧源码把线上
// 覆盖回旧版（2026-12-16 事故 A：仓库缺 table-fit.js、candles.js 是旧版）。
// 所以本机每次部署后自动同步源码；失败只告警（soft），不影响本次已上线的页面。
{
  let hasToken = !!(process.env.GITHUB_TOKEN || process.env.DSH_GH_TOKEN);
  if (!hasToken && existsSync('deploy-config.json')) {
    try { hasToken = !!JSON.parse(readFileSync('deploy-config.json', 'utf8')).token; } catch { /* 忽略 */ }
  }
  if (hasToken && !process.argv.includes('--no-deploy') && !process.env.GITHUB_ACTIONS) {
    const t0 = Date.now();
    try {
      execFileSync('node', ['push-source.mjs'], { stdio: 'inherit', timeout: 8 * 60 * 1000 });
      console.log(`  ✓ 源码同步到仓库  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      results.push({ name: '源码同步', ok: true, ms: Date.now() - t0 });
    } catch (e) {
      console.log(`  ! 源码同步失败 exit=${e.status ?? '?'}（本次线上页面不受影响；云端下次重建前需手动 node push-source.mjs）`);
      results.push({ name: '源码同步', ok: true, soft: true, ms: Date.now() - t0 });
    }
  }
}

// ---------- 板块强度：慢任务放到发布之后后台跑，不阻塞看板 ----------
// 2026-12-31：refresh-sectors 曾把整个日更拖在中间（轮到它已 15:35）。
// 现在拆成后台任务，先让看板/温度/盘感按时上线；它完成后再单独部署一次板块页。
if (!process.env.GITHUB_ACTIONS) {
  try {
    const child = spawn(process.execPath, ['refresh-sectors-deploy.mjs'], {
      cwd: HERE, detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
    console.log(`  → 板块强度后台刷新 pid=${child.pid}（日志 sector-post.log）`);
  } catch (e) {
    console.log(`  ! 板块强度后台任务启动失败（忽略）：${e.message}`);
  }
}

// ---------- 兜底性质的长任务：发布完成之后才跑 ----------
// ⚠️ 2026-10-13 从步骤数组里挪出来放这里，原因是它把一整天的产出拖掉了：
//    这一步增量回填「标记日·当日跌停家数随时间」曲线，设计上是"所有标记日都有曲线就立刻退出"，
//    但只要有一天待回填，就要重新扫**全市场 5220 只**（实测 40 分钟）。
//    它原来排在步骤数组里、**在生成看板和发布之前** —— 今天 15:40 那次跑到 23.7 分钟被杀
//    （exit=0xC000013A，日志里能看到 ^C），后面所有步骤全没跑，用户看到的还是早上 09:26 那版。
//    和 2026-10-09 丢盘后是同一类事故：**长任务排在关键路径前面**。
//    现在它排在「生成看板 → 发布」**之后**：即使被杀，当天的页面也已经上线；曲线明天再补。
//    代价：新标记日的曲线晚一天上图 —— 那个面板是历史回看用的，可以接受。
if (!process.argv.includes('--no-intraday')) {
  const t0 = Date.now();
  try {
    execFileSync('node', ['fetch-dt-intraday.mjs'], { stdio: 'inherit', timeout: 60 * 60 * 1000 });
    console.log(`  ✓ 盘中跌停曲线回填  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    // 故意不记为失败：它是可选的增量回填，跑不完不该让整次日更算"未跑成"
    console.log(`  ⚠️ 盘中跌停曲线未完成 exit=${e.status ?? '?'}（页面已发布，曲线下次再补）`);
  }
}

// ---------- 汇总推送内容 ----------
// 抽成函数：必须能在「生成看板」之前被调用（见步骤循环里的说明），
// 否则收盘推送要等下一次构建才上页面。
async function buildAndArchivePush() {
const read = (p, d = null) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
const md = read('market-data.json', []);
const last = md.at(-1), prev = md.at(-2);
const stats = read('dt-stats.json');
const senti = read('sentiment.json');
const daily = stats?.daily ?? {};
const sdaily = senti?.daily ?? {};
const today = last?.date;
const drec = daily[today] ?? {};
const srec = sdaily[today] ?? {};

const pct = (a, b) => (a != null && b != null ? `${a - b >= 0 ? '+' : ''}${((a / b - 1) * 100).toFixed(2)}%` : '—');
const num = (v, d = 0) => (v == null ? '—' : Number(v).toFixed(d));

const lines = [];
lines.push(`上证 ${num(last?.shClose, 2)} ${pct(last?.shClose, prev?.shClose)}`);
lines.push(`成交 ${last ? (last.amountYi / 10000).toFixed(2) + ' 万亿' : '—'} ${last && prev ? ((last.amountYi - prev.amountYi >= 0 ? '+' : '') + (last.amountYi - prev.amountYi).toFixed(0) + ' 亿') : ''}`);
lines.push(`涨停 ${last?.zt ?? '—'} / 跌停 ${last?.dt ?? '—'}`);
if (today && daily[today]) {
  // 2026-10-13 改口径：sent 现在是**经验分位**（0~100，50 = 中位），不再是 50+15·Φ⁻¹(p)。
      // 旧口径下这个数看起来像一把「恐慌刻度尺」，其实是把排名过了一遍正态变换 —— 分布的正态是造出来的。
      // 现在它可以直接读成「今天在近 N 个交易日里排第几」。
      lines.push(`恐慌分位 ${srec.sent ?? '—'}%（近 ${senti?.window?.n ?? '—'} 个交易日，50 = 中位）${drec.type ? ` · ${drec.type}` : ''}`);
  lines.push(`跌停市值占比 ${num(drec.cap, 2)}% · 权重股 ${drec.mem ?? '—'} 只`);
}
// ⚠️ 这里**不能**用外层那个 `failed`：本函数在步骤循环里、构建之前就被调用，
//    而外层的 `const failed = results.filter(...)` 定义在循环之后 ——
//    引用它会抛暂时性死区 ReferenceError（踩过一次，整个日更直接崩掉）。
//    就地按当前 results 算：此刻正好是「除生成看板之外」的完成情况。
// 软失败不算失败：它们自己承诺"抓不到就沿用旧数据"，写进推送会让人以为数据坏了。
const failedNow = results.filter((r) => !r.ok && !r.soft);
const softNow = results.filter((r) => !r.ok && r.soft);
if (failedNow.length) lines.push(`⚠️ 失败 ${failedNow.length} 项: ${failedNow.map((f) => f.name).join('、')}`);
if (softNow.length) lines.push(`（${softNow.map((f) => f.name).join('、')} 这次没抓到新数据，沿用旧数据）`);

// ---------- 最新事件提醒 ----------
const evs = read('events.json', {})?.events ?? [];
const dayTo = (d) => Math.round((new Date(`${d}T00:00:00`) - new Date(new Date().toDateString())) / 86400000);
const upcoming = evs
  .map((e) => ({ ...e, days: dayTo(e.date), endDays: dayTo(e.endDate ?? e.date) }))
  .filter((e) => e.endDays >= 0)
  .sort((a, b) => a.days - b.days)
  .slice(0, 3);
if (upcoming.length) {
  lines.push('—— 临近事件 ——');
  for (const e of upcoming) {
    const when = e.days <= 0 ? `进行中(剩${e.endDays}天)` : e.days === 0 ? '今天' : `${e.days}天后`;
    const tag = e.src === 'habit' ? '（惯例）' : '';
    lines.push(`${when} · ${e.name}${tag}`);
  }
}

// ---------- 明日开盘预判 + 明日操作 ----------
const sig = read('signal-state.json', null);
if (sig?.states?.length) {
  const s0 = sig.states.find((s) => s.key === 'sh') ?? sig.states[0];
  lines.push('—— 明日开盘预判 ——');
  // 只用今日收盘：回归 16 年数据得 明日跳空 ≈ -0.135% + 0.09 × 今日涨跌幅（r=0.142，分桶单调）
  // 这只是「无条件基准 + 收盘动量」的一阶估；真正的跳空要看隔夜美股与亚洲早盘，明早 09:26 更新
  const fc = -0.135 + 0.09 * s0.retT;
  lines.push(`仅用今日收盘：明日开盘约 ${fc >= 0 ? '+' : ''}${fc.toFixed(2)}%（今日 ${s0.retT >= 0 ? '+' : ''}${s0.retT.toFixed(2)}%）`);
  lines.push(`明早 09:26 会用美股 + 亚洲早盘 + 集合竞价更新`);
  // ⚠️ open-forecast.json 必须继续写：premarket.mjs 读它来对比「下午预判 vs 清晨预判」。
  //    删「明日开盘应对」那一节时顺手删过这个写入，是错的 —— 它跟那一节无关。
  try {
    writeFileSync('open-forecast.json', JSON.stringify({ generatedAt: new Date().toISOString(), T: sig.T, retT: s0.retT, predicted: +fc.toFixed(3), base: sig.states.map((s) => ({ key: s.key, close: s.close })) }, null, 1), 'utf8');
  } catch { /* 忽略 */ }
}
  // ---------- 明日操作 ----------
  // 这一节**替代**了原来的「明日开盘应对」（若明日高开>1% → 怎样）。
  // 那套条件规则只覆盖 2.6% 的交易日，对应面板已删；改成报告「价格线有没有被触发」——
  // 这是可以直接执行的，而且和持仓计划台的第一屏是同一份数据、同一套口径。
  // ⚠️ plan-data.json 由 plan-analysis.mjs 生成，排在「生成看板」之前，所以这里一定读得到。
  const plan = read('plan-data.json', null);
  if (plan?.action) {
    const A = plan.action;
    lines.push('—— 明日操作 ——');
    if (A.todo?.length) {
      for (const t of A.todo) {
        const a = (A.active ?? []).find((x) => x.name === t.name);
        if (t.hitAdd > 0) {
          lines.push(`⚠️ ${t.name} 第 ${t.hitAdd} 档加仓已触发（PE 分位 ${a?.pePct ?? '—'}%）`);
          if (a?.nextAdd) lines.push(`    下档 @${a.nextAdd.price}（${a.nextAdd.pct >= 0 ? '+' : ''}${a.nextAdd.pct}%）`);
        }
        if (t.hitCut > 0) lines.push(`⚠️ ${t.name} 第 ${t.cutTier} 档减仓已触发`);
      }
    } else {
      lines.push('明天不需要操作');
      if (A.closest) lines.push(`最近加仓线：${A.closest.name} @${A.closest.price}（还差 ${A.closest.pct}%）`);
    }
    if (plan.discipline?.permission) lines.push(`规则判定：${plan.discipline.permission.title}`);
  }

const title = `${today ?? '无数据'} A股盘后`;
const body = lines.join('\n');

console.log(`\n--- 推送内容 ---\n${title}\n${body}\n---------------`);

// 归档到 push-archive.json，供看板顶部的日期滚轮回看（不论是否真的推送都存）
try { appendPush('close', title, body, today); } catch (e) { console.log(`  ! 推送归档失败: ${e.message}`); }

// 推送：默认**没有配置就静默跳过**，不再打印成 ✗ 失败。
// 原因：每天都红一句「未配置 Bark 地址」，会让人对日志里的红色麻木 ——
// 到真出问题时反而看不见。用户明确表示不需要推送，所以这里只留一行中性说明。
if (SKIP_PUSH) {
  console.log('  – 推送手机           跳过（--no-push）');
  results.push({ name: '推送手机', ok: true, skipped: true, ms: 0 });
} else {
  const cfg = loadConfig();
  const target = cfg.barkUrl || cfg.webhook?.url;
  if (!target) {
    console.log('  – 推送手机           未配置（不需要推送就保持这样；要开启见 push-config.json）');
    results.push({ name: '推送手机', ok: true, skipped: true, ms: 0 });
  } else {
    const t0 = Date.now();
    const r = await push(title, body);
    console.log(r.ok ? '✓ 已推送到手机' : `✗ 推送失败: ${r.message}`);
    results.push({ name: '推送手机', ok: !!r.ok, ms: Date.now() - t0, err: r.ok ? undefined : r.message });
  }
}
}

// ---------- 重建实时信号 Worker ----------
// 日更重写了 signal-state.json，而 Worker 把它内联在包里 —— 不重建的话，
// 第二天 Worker 里的 T 日状态就过期了，它会一直返回 status="stale"（设计如此，但实时层就白搭了）。
{
  try {
    execFileSync('node', ['build-worker.mjs'], { stdio: 'inherit', timeout: 60 * 1000 });
  } catch (e) {
    console.log(`  ✗ 重建 Worker 包失败 exit=${e.status ?? '?'}（不影响看板）`);
  }
  // 首次要先手动跑一次 `cd worker && npx wrangler login && npx wrangler deploy`；
  // 成功后建一个 worker/deploy.enabled 标记，日更才会替你自动部署（见 worker/README.md）。
  if (existsSync('worker/deploy.enabled') && !process.argv.includes('--no-worker')) {
    const t0 = Date.now();
    try {
      // npx 在 Windows 上是 npx.cmd，必须走 shell；stdio 用 inherit 避免沙箱的管道限制
      execFileSync('npx', ['wrangler', 'deploy'], { cwd: 'worker', stdio: 'inherit', shell: true, timeout: 5 * 60 * 1000 });
      console.log(`  ✓ 部署实时 Worker  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      console.log(`  ✗ 部署实时 Worker 失败 exit=${e.status ?? '?'}（看板与备份不受影响）`);
      results.push({ name: '部署 Worker', ok: false, ms: Date.now() - t0 });
    }
  } else {
    console.log('  (未启用 Worker 自动部署 —— 建 worker/deploy.enabled 后开启，见 worker/README.md)');
  }
}

// ---------- 历史版本备份 ----------
// 把工作区快照提交进本地 git。这是唯一的回退手段（源文件是手改的，出过事）。
// 放在最后，好把 open-forecast.json / push-archive.json 这些本轮产物一起纳入。
{
  const t0 = Date.now();
  if (SKIP_BACKUP) {
    console.log('  – 历史备份      跳过（--no-backup，由 CI 自行提交）');
    results.push({ name: '历史备份', ok: true, skipped: true, ms: 0 });
  } else {
    // 备份是纯本地 git 操作（实测带改动约 0.3s），但 2026-10-10 那次跑满 2 分钟超时被杀、
    // 子进程一句输出都没有 —— 属偶发卡死。所以：超时放宽 + 失败重试一次 + 打出 signal，
    // 免得「历史快照」这种不可再生的东西因为一次抖动就丢掉。
    let backupErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        // ⚠️ 这里原来写的是 `日更 ${today ?? ''}`，而 today 是 buildAndArchivePush() 的**函数局部变量**，
        //    在这个作用域里根本不存在 → 抛 ReferenceError（被下面的 catch 吞掉，只显示"备份失败"）。
        //    改成就地取最近交易日，不再依赖别处的变量。
        const backupDay = (() => {
          try { return JSON.parse(readFileSync('market-data.json', 'utf8')).at(-1)?.date ?? ''; } catch { return ''; }
        })();
        execFileSync('node', ['backup.mjs', `日更 ${backupDay}`.trim()], { stdio: 'inherit', timeout: 5 * 60 * 1000 });
        results.push({ name: '历史备份', ok: true, ms: Date.now() - t0 });
        backupErr = null;
        break;
      } catch (e) {
        backupErr = e;
        console.log(
          `  ! 历史备份第 ${attempt} 次失败 status=${e.status ?? '?'} signal=${e.signal ?? '-'} code=${e.code ?? '-'}（${String(e.message).slice(0, 70)}）`,
        );
        if (attempt < 2) await sleep(5000);
      }
    }
    if (backupErr) results.push({ name: '历史备份', ok: false, ms: Date.now() - t0 });
  }
}

const logLine = `${new Date().toISOString()}\t${results.map((r) => `${r.name}:${r.ok ? 'ok' : (r.soft ? 'warn' : 'FAIL')}`).join(' ')}\n`;
try { appendFileSync('daily-update.log', logLine); } catch { /* 忽略 */ }

// 手动跑的也要留一条结构化记录 —— 否则「数据是新的」和「记录说落后」会互相打脸。
// 计划任务那层由启动器调用 record-run.mjs，这里 60 秒内同 kind/rc/source 会被去重。
try {
  const { record } = await import('./run-record.mjs');
  record('daily', failed.length ? 1 : 0);
} catch (e) { console.log(`  ! 写运行记录失败: ${e.message}（不影响主流程）`); }

process.exit(failed.length ? 1 : 0);
