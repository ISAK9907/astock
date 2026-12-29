// scheduler-daemon.mjs — 常驻的隐藏调度器，把所有会开窗口的计划任务收编成一个后台进程。
//
// 为什么要有它：Windows 任务计划每次触发都要新建一个控制台进程，即使任务设了 Hidden，
// 那个控制台窗口仍会在桌面上闪一帧；盘中每 5 分钟一次，人根本没法干活。
// 这个进程只起一次（登录时由 DSH_Scheduler 拉起，或手动 node 启动），
// 之后所有子任务都用 windowsHide:true 启动，从头到尾不出现任何窗口。
//
// 接管的任务：
//   intraday   每 5 分钟   watch-intraday.cmd     09:20-15:10 工作日
//   intrametrics 每 5 分钟 collect-intraday.mjs   09:30-15:00 工作日（盘中温度/分化/涨跌停分时 → intraday-metrics.json）
//   panic      每 4 分钟   watch-panic.cmd        09:10-15:10 工作日（脚本常驻，这里只是看门狗）
//   catchup    每 30 分钟  run-catchup.cmd        08:10-16:40 工作日
//   policy     每 15 分钟  run-policy.cmd         08:00-22:40 每天（含周末）
//   premarket  每天 09:26  run-premarket.cmd      工作日（补跑窗口 34 分钟）
//   daily      每天 15:40  run-daily.cmd          工作日
//   closerisk  每天 15:55  run-close-risk.cmd     工作日
//   atc        每 5 分钟   workbench/keepalive.ps1 全天
//   hindsightDaemon   每天 18:00
//   hindsightFlush    每天 12:05 / 18:05
//   knowledgeDigest   每天 08:30
//
// 用法：
//   node scheduler-daemon.mjs            # 常驻（已有实例在跑时自动退出）
//   node scheduler-daemon.mjs --status   # 看它在不在、最近跑了什么
//   node scheduler-daemon.mjs --stop     # 让它退出
//   node scheduler-daemon.mjs --ensure   # 没在跑就拉起一份（不开窗口）
import { spawn } from 'node:child_process';
import net from 'node:net';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const PID_FILE = join(HERE, 'scheduler-daemon.pid');
const STATE_FILE = join(HERE, 'scheduler-daemon.json');
const LOG_FILE = join(HERE, 'scheduler-daemon.log');
const DSH_HOME = 'C:\\Users\\12452\\.dsh';

// 子进程 stdio 是 ignore（为了完全不触发控制台窗口），所以自己写文件日志，出问题能查
function log(line) {
  const ts = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  try { appendFileSync(LOG_FILE, '[' + ts + '] ' + line + '\n'); } catch { /* ignore */ }
}

const tz = (d = new Date()) => new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
const pad = (n) => String(n).padStart(2, '0');

// every: 每隔几分钟；from/to: 生效窗口（当天分钟数，闭区间）；weekdaysOnly: 只在周一到周五
// at: 每天固定时刻（分钟数）；times: 每天多个固定时刻；lateMin: 补跑窗口（分钟）
// exe/argv/cwd: 直接运行程序（默认走 cmd.exe /c <HERE>/<cmd>）
const JOBS = [
  { id: 'intraday', cmd: 'watch-intraday.cmd', every: 5, from: 9 * 60 + 20, to: 15 * 60 + 10, weekdaysOnly: true },
  // 盘中分时指标采集（看板顶部 sparkline 的数据来源）：独立槽，跟 watch-intraday 互不影响。
  // 每次要抓 6 个接口（东财 4 个池/分布 + 腾讯 2 个指数 + 中证2000），自带 IPv4/超时/重试。
  // 采到的点写 intraday-metrics.json；看板下次 build 时读入页面。非交易时段脚本自己跳过。
  { id: 'intrametrics', exe: process.execPath, argv: [join(HERE, 'collect-intraday.mjs')], every: 5, from: 9 * 60 + 30, to: 15 * 60, weekdaysOnly: true },
  { id: 'panic', cmd: 'watch-panic.cmd', every: 4, from: 9 * 60 + 10, to: 15 * 60 + 10, weekdaysOnly: true },
  // 2026-12-29：窗口只到 16:40，电脑白天休眠/关机后晚上起来就再也不会补跑（12-29 事故）。
  // 窗口延到 23:30，每 15 分钟只读一次 version.json，数据新鲜时开销极小。
  { id: 'catchup', cmd: 'run-catchup.cmd', every: 15, from: 8 * 60 + 10, to: 23 * 60 + 30, weekdaysOnly: true },
  // 政策探测：独立槽，不跟 catchup 共用窗口。2026 年 25 次国常会里 23 次是 19:35–21:05
  // 发布的，catchup 窗口 16:40 就关了 → 会漏到次日早上。所以这个槽开到 22:40，且周末也跑
  // （部委文件周末照发）。每 15 分钟一轮，每轮只抓标题，约 12 个请求。
  // 2026-12-02 用户先叫停、当天又要求恢复（「政策事件推送也开着」）→ 保持启用。
  { id: 'policy', cmd: 'run-policy.cmd', every: 15, from: 8 * 60, to: 22 * 60 + 40, weekdaysOnly: false, enabled: true },
  { id: 'premarket', cmd: 'run-premarket.cmd', at: 9 * 60 + 26, weekdaysOnly: true, lateMin: 34 },
  { id: 'daily', cmd: 'run-daily.cmd', at: 15 * 60 + 40, weekdaysOnly: true },
  { id: 'closerisk', cmd: 'run-close-risk.cmd', at: 15 * 60 + 55, weekdaysOnly: true },
  {
    id: 'atc',
    exe: 'powershell.exe',
    argv: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File',
      'C:\\Users\\12452\\Desktop\\deepseek\\tools\\workbench\\keepalive.ps1'],
    every: 5, from: 0, to: 24 * 60 - 1, weekdaysOnly: false,
  },
  {
    id: 'hindsightDaemon',
    exe: 'cmd.exe',
    argv: ['/c', join(DSH_HOME, 'tools', 'hidden', 'Hindsight_Daemon_DeepSeek_off_peak_.cmd')],
    cwd: DSH_HOME, at: 18 * 60, weekdaysOnly: false,
  },
  {
    id: 'hindsightFlush',
    exe: 'cmd.exe',
    argv: ['/c', join(DSH_HOME, 'tools', 'hidden', 'Hindsight_off_peak_flush_memory_writes_.cmd')],
    cwd: DSH_HOME, times: [12 * 60 + 5, 18 * 60 + 5], weekdaysOnly: false,
  },
  {
    id: 'knowledgeDigest',
    exe: 'cmd.exe',
    argv: ['/c', join(DSH_HOME, 'tools', 'hidden', 'Hindsight_.cmd')],
    cwd: DSH_HOME, at: 8 * 60 + 30, weekdaysOnly: false,
  },
];

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(s) {
  try { writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); } catch { /* ignore */ }
}
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function readPid() {
  try { return Number(readFileSync(PID_FILE, 'utf8').trim()) || 0; } catch { return 0; }
}

if (process.argv.includes('--status')) {
  const pid = readPid();
  const st = loadState();
  process.stdout.write(JSON.stringify({ pid, running: alive(pid), last: st.last || {}, ticks: st.ticks || 0 }, null, 2) + '\n');
  process.exit(0);
}
if (process.argv.includes('--stop')) {
  const pid = readPid();
  if (alive(pid)) { process.kill(pid); process.stdout.write('stopped ' + pid + '\n'); }
  else { process.stdout.write('not running\n'); }
  process.exit(0);
}
if (process.argv.includes('--ensure')) {
  const pid = readPid();
  if (pid && alive(pid)) { process.stdout.write('already running pid=' + pid + '\n'); process.exit(0); }
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    cwd: HERE, detached: true, windowsHide: true, stdio: 'ignore',
  });
  child.unref();
  process.stdout.write('started pid=' + child.pid + '\n');
  process.exit(0);
}

// 单实例：光靠 pid 文件不可靠（pid 会被系统复用，进程被强杀时文件还会残留成"看似活着"），
// 改成占一个本机端口。进程一死，端口由内核回收，绝不会留下假活锁。
// 端口冲突（EADDRINUSE）就是"已经有一份在跑"，直接退出。
const LOCK_PORT = 17890;
const lockServer = net.createServer((sock) => sock.destroy());
lockServer.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log('已有调度器在跑（端口 ' + LOCK_PORT + ' 被占），本份退出 pid=' + process.pid);
    process.exit(0);
  }
  log('[lock-error] ' + e.message);
});
lockServer.listen(LOCK_PORT, '127.0.0.1');

const prev = readPid();
if (prev && prev !== process.pid && alive(prev)) {
  log('已有调度器在跑 pid=' + prev + '，本份退出');
  process.exit(0);
}
writeFileSync(PID_FILE, String(process.pid));

const state = loadState();
state.startedAt = new Date().toISOString();
state.ticks = state.ticks || 0;
state.last = state.last || {};
saveState(state);

function runJob(job, slot) {
  const now = tz();
  state.last[job.id] = { at: now.toISOString(), slot };
  saveState(state);
  try {
    const exe = job.exe || 'cmd.exe';
    const argv = job.argv || ['/c', join(HERE, job.cmd)];
    const child = spawn(exe, argv, {
      cwd: job.cwd || HERE,
      windowsHide: true,
      detached: false,
      stdio: 'ignore',
    });
    child.on('error', (e) => log('[spawn-error] ' + job.id + ' ' + e.message));
    log('run ' + job.id + ' pid=' + child.pid + ' slot=' + slot + ' by=' + process.pid);
  } catch (e) {
    log('[error] ' + job.id + ' ' + e.message);
  }
}

function tick() {
  state.ticks = (state.ticks || 0) + 1;
  const now = tz();
  const wd = now.getDay();
  const isWeekend = (wd === 0 || wd === 6);
  const m = now.getHours() * 60 + now.getMinutes();
  const dayKey = '' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate());
  for (const job of JOBS) {
    if (job.enabled === false) continue; // 显式停用的槽直接跳过（2026-12-02 policy 用）
    if (job.weekdaysOnly && isWeekend) continue;
    const fixed = job.times || (job.at !== undefined ? [job.at] : null);
    if (fixed) {
      for (const at of fixed) {
        const late = job.lateMin === undefined ? 120 : job.lateMin;
        if (m < at || m > at + late) continue;
        const slot = dayKey + 'T' + pad(Math.floor(at / 60)) + pad(at % 60);
        if (state.last[job.id] && state.last[job.id].slot === slot) continue;
        runJob(job, slot);
        break;
      }
      continue;
    }
    if (m < job.from || m > job.to) continue;
    // 用「距上次真实运行的时间」判断，不用「分钟数取模」。
    // 取模的坑（2026-12-06 实测）：tick 落在偶数分钟、every=15 的槽只会在 30 的倍数上命中，
    // 实际间隔变成 30 分钟；机器停机后重启也要等到下一个整除点才补跑。
    // 改成时间差后：重启第一跳就把窗口内该跑的都补上。
    const lastAt = state.last[job.id] && state.last[job.id].at ? Date.parse(state.last[job.id].at) : 0;
    const dueMs = job.every * 60 * 1000;
    if (lastAt && now.getTime() - lastAt < dueMs) continue;
    const slot = dayKey + 'T' + pad(now.getHours()) + pad(now.getMinutes());
    if (state.last[job.id] && state.last[job.id].slot === slot) continue;
    if (!lastAt || now.getTime() - lastAt > 2 * dueMs) {
      log('补跑 ' + job.id + '（距上次 ' + (lastAt ? Math.round((now.getTime() - lastAt) / 60000) + ' 分钟' : '从未跑过') + '）');
    }
    runJob(job, slot);
  }
  saveState(state);
}

// 出事要能自证：这几类错误默认会让进程直接消失，日志里只留下"最后一条 run"看不出原因。
process.on('uncaughtException', (e) => {
  log('[uncaught] ' + (e && e.stack ? e.stack.split('\n')[0] : String(e)) + ' | n=' + ((globalThis.__fatalN = (globalThis.__fatalN || 0) + 1)));
  if (globalThis.__fatalN > 20) process.exit(1);
});
process.on('unhandledRejection', (e) => {
  log('[reject] ' + (e && e.stack ? e.stack.split('\n')[0] : String(e)));
});
process.on('exit', (code) => { try { log('scheduler-daemon 退出 code=' + code + ' pid=' + process.pid); } catch { /* ignore */ } });

process.on('SIGINT', () => { try { saveState(state); } catch { /* ignore */ } process.exit(0); });
process.on('SIGTERM', () => { try { saveState(state); } catch { /* ignore */ } process.exit(0); });

// 心跳：每 5 分钟留一行，事后能一眼看出"它是在哪个时刻停的"，并与系统日志对齐。
setInterval(() => { log('心跳 pid=' + process.pid + ' ticks=' + (state.ticks || 0)); }, 5 * 60 * 1000);

log('scheduler-daemon 启动 pid=' + process.pid + ' jobs=' + JOBS.map((j) => j.id).join(','));
setInterval(tick, 20000);
tick();
