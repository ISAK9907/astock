// 单实例锁：一个可注入的纯判定（holderOf）+ 一个拿锁入口（acquire）。
//
// 为什么需要：Windows 计划任务偶尔会在同一分钟把同一个 .cmd 跑两遍
// （实测 2026-10-21/22/23/27/28 盘前两次相隔约 53 秒；任务只有一个触发器、
// MultipleInstancesPolicy=IgnoreNew，原因没查到）。两遍并行会各推一次 Pages、
// 各写一条 runs.jsonl，从日志看就像出了两回事，还会让第二次覆盖第一次刚写好的
// premarket.json。拿不到锁的直接退出，**不排队** —— 排队只会用更旧的数据覆盖新的。
//
// 僵尸锁：进程被强杀时不会走到 release，锁文件会留下。判据有两条：
//   · 锁里记的 pid 已经不在（同一台机器、同一个用户，process.kill(pid, 0) 可靠）
//   · 锁文件的 at 超过 STALE_MS（pid 可能被系统回收给别的活进程，光看 pid 会误判）
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';

/** 锁超过这个岁数就当僵尸锁 */
export const STALE_MS = 30 * 60 * 1000;

/**
 * 读锁文件，判断现在是否有人持有。不存在 / 坏文件 / 僵尸锁一律返回 null。
 * @param {string} file 锁文件路径
 * @param {{now?:number, isAlive?:(pid:number)=>boolean}} [opts] 测试可注入
 * @returns {{pid:number, at:string}|null}
 */
export function holderOf(file, opts = {}) {
  const now = opts.now ?? Date.now();
  const isAlive = opts.isAlive ?? ((pid) => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  });

  let t;
  try {
    t = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;                    // 没有锁文件，或者内容坏了
  }
  if (!t?.pid) return null;

  const at = Date.parse(t.at || '');
  if (Number.isFinite(at) && now - at > STALE_MS) return null;   // 太老 → 僵尸锁
  return isAlive(t.pid) ? t : null;                              // 进程不在 → 僵尸锁
}

/**
 * 拿锁。成功返回 {ok:true}，已被持有返回 {ok:false, holder}（调用方决定怎么退出）。
 * 成功时注册 exit/SIGINT/SIGTERM 清理，进程正常结束不会留下锁文件。
 * @param {string} file 锁文件路径
 */
export function acquire(file) {
  const h = holderOf(file);
  if (h) return { ok: false, holder: h, release() { /* 不是我拿的，不删 */ } };

  writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
  const release = () => { try { unlinkSync(file); } catch { /* 已删 */ } };
  process.on('exit', release);
  process.on('SIGINT', () => { release(); process.exit(130); });
  process.on('SIGTERM', () => { release(); process.exit(143); });
  return { ok: true, holder: { pid: process.pid, at: new Date().toISOString() }, release };
}
