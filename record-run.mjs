// 启动器用的运行记录入口 —— 转调 run-record.mjs（**只保留一份实现**）
//
// 历史：这个文件原来自己写 runs.jsonl，而 daily-update.mjs 里又有一份记录逻辑，
// 两边都没有统一去重，于是同一次日更会被记两遍（2026-10-23 15:42 就是这样：
// runs.jsonl 里两条 daily 记录相差 59 毫秒）。现在只留 run-record.mjs 一个写者，
// 这里退化成一层薄壳，保持 run-daily.cmd / run-premarket.cmd 的调用方式不变。
//
// 用法（由 run-daily.cmd / run-premarket.cmd 调用）：
//   node record-run.mjs <daily|premarket> <退出码>
// 环境变量 DSH_RUN_SOURCE 由启动器设为 scheduled；手动运行时不设，记为 manual。
import { record, sourceOf } from './run-record.mjs';

const KIND = process.argv[2] ?? 'unknown';
const RC = Number(process.argv[3] ?? 0);

record(KIND, RC, sourceOf());
