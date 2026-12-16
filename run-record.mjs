// 统一的运行记录写入器（runs.jsonl）
//
// 背景：run-daily.cmd / run-premarket.cmd 会把「计划任务有没有跑成」写进 runs.jsonl，
// 但**手动补跑没人记**。2026-10-22 那次日更被杀后我是手工补跑的，runs.jsonl 里没有
// daily 记录，于是看板顶部的健康带一直说「盘后日更落后 1 个交易日」——数据其实是新的，
// 记录却停留在前一次成功，属于「记录与事实脱节」。
//
// 规则：
//   · source = scheduled（由启动器设 DSH_RUN_SOURCE=scheduled）或 manual
//   · 同 kind + 同 rc + 3 分钟内的重复记录自动跳过（启动器和脚本可能都记一次）
//   · 写失败只打印，绝不影响主流程
import { appendFileSync, readFileSync, existsSync } from 'node:fs';

// 3 分钟，不是 60 秒：启动器与脚本都会记一次，而两次之间隔着「重建 + 发布」，
// 实测 53~67 秒（2026-10-09~10-28 每天两条盘前记录就是这么来的，一度以为任务跑了两遍）。
// 60 秒窗口刚好漏掉 60 秒以上的那些。真实的两次失败重试相隔 15 分钟，不会被吞。
const DEDUPE_MS = 180_000;

// 看最后 50 行就够：既要挡住「同一件事被记两遍」，又不能因为中间插了别的 kind
// （日更和盘前挨着跑）就漏掉去重 —— 只看最后一行会漏：实测 daily、premarket、daily
// 三步连着走，第三条 daily 又记了一遍（2026-10-23 15:42 的重复记录就是这么来的）。
function recentRecords(n = 50) {
  try {
    if (!existsSync('runs.jsonl')) return [];
    const lines = readFileSync('runs.jsonl', 'utf8').trim().split('\n').slice(-n);
    return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {
    return [];
  }
}

export function sourceOf() {
  return process.env.DSH_RUN_SOURCE === 'scheduled' ? 'scheduled' : 'manual';
}

export function record(kind, rc, source = sourceOf(), at = new Date().toISOString()) {
  const dup = recentRecords().find((r) => r.kind === kind && r.rc === Number(rc)
    && r.source === source && Math.abs(Date.parse(at) - Date.parse(r.at)) < DEDUPE_MS);
  if (dup) {
    console.log(`  [runs.jsonl] ${kind} 刚记过（${dup.at}），跳过重复`);
    return false;
  }
  const rec = { at, kind, rc: Number(rc), ok: Number(rc) === 0, source };
  try {
    appendFileSync('runs.jsonl', JSON.stringify(rec) + '\n', 'utf8');
    console.log(`  [runs.jsonl] 记录一次 ${kind} 运行：source=${source} rc=${rc} ${rec.ok ? 'ok' : 'FAILED'}`);
    return true;
  } catch (e) {
    console.log(`  ! runs.jsonl 写入失败: ${e.message}（不影响主流程）`);
    return false;
  }
}

// 命令行用法：node run-record.mjs <kind> <rc> [--at ISO] [--source manual|scheduled]
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const args = process.argv.slice(2);
  const kind = args[0] ?? 'unknown';
  const rc = Number(args[1] ?? 0);
  const ai = args.indexOf('--at');
  const si = args.indexOf('--source');
  record(kind, rc, si >= 0 ? args[si + 1] : sourceOf(), ai >= 0 ? args[ai + 1] : new Date().toISOString());
}
