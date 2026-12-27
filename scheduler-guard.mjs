// scheduler-guard.mjs -- 调度器的看门狗。
//
// 为什么需要：任务计划被收编进 scheduler-daemon 后，那个 node 进程成了单点；
// 万一它被杀掉（任务管理器、崩溃、我误杀），当天的日更就没人跑了。
// 之前用「每 5 分钟触发一次计划任务」兜底，但那正是闪窗的来源。
// 所以改成：一个隐藏的 node 进程每分钟探一次，发现调度器没了就地拉起来。
//
// 它自己不开任何窗口（父进程 spawn 时带 windowsHide），也不写控制台。
// 用法：node scheduler-guard.mjs      （由 scheduler-daemon 启动；也可手动起）
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const PID_FILE = join(HERE, 'scheduler-daemon.pid');
const GUARD_PID = join(HERE, 'scheduler-guard.pid');
const DAEMON = join(HERE, 'scheduler-daemon.mjs');

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function readPid(file) {
  try { return Number(readFileSync(file, 'utf8').trim()) || 0; } catch { return 0; }
}

// 2026-12-27: pid 会被系统复用（那天 guard 的旧 pid 15804 变成了 svchost）→ 只看 alive(pid) 会让
// guard 以为「已有看门狗」直接退出、或以为 daemon 活着永不拉起。所以 alive 之后再看命令行。
function isScript(pid, needle) {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`],
      { encoding: 'utf8', timeout: 8000, windowsHide: true });
    return String(out || '').includes(needle);
  } catch { return false; }
}

// 同一时刻只留一个看门狗
const prevGuard = readPid(GUARD_PID);
if (prevGuard && prevGuard !== process.pid && alive(prevGuard) && isScript(prevGuard, 'scheduler-guard')) process.exit(0);
writeFileSync(GUARD_PID, String(process.pid));

let verifiedDaemon = 0; // 已用命令行确认过的 daemon pid（同一 pid 不重复查，省掉每分钟的 powershell）
function check() {
  const pid = readPid(PID_FILE);
  if (pid && alive(pid)) {
    if (pid === verifiedDaemon) return;
    if (isScript(pid, 'scheduler-daemon')) { verifiedDaemon = pid; return; }
  }
  const child = spawn(process.execPath, [DAEMON], {
    cwd: HERE, detached: true, windowsHide: true, stdio: 'ignore',
  });
  child.unref();
}

check();
setInterval(check, 60 * 1000);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
