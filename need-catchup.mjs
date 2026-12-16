// 数据落后检查器：盘前任务的第一步，也是「每 30 分钟兜底」任务的全部逻辑。
//
// 它只回答一个问题：**上一个已经收盘的交易日，数据到底落进 version.json 了没有？**
//
// ---- 为什么存在 ----------------------------------------------------------
// 2026-10-22 15:44 的计划日更被 Ctrl+C 打断（子进程 rc=0xC000013A），看板、candles、
// daily-long 全停在前一交易日，没人发现，只能等用户自己看出来。所以加了这个检查：
// 盘前 09:26 先问一句，不新鲜就先把日更补上再跑盘前。
//
// ---- 旧判据为什么会天天误报（2026-11-02 修）------------------------------
// 旧版有两个判据，都会误报，而每次误报的代价是**一次完整日更**（约 30 分钟 + 一次
// Pages 发布 + 一次历史备份），日志里还会留下一条假的「日更成功」：
//   1) 「最近一次构建的 kind 必须是 daily」。可每天 09:26 的盘前任务会把 version.json
//      写成 kind=premarket —— 于是下一个 30 分钟 tick（09:40）立刻判定「最近一次不是
//      日更」，天天上午白跑一次。10-30 09:40、11-02 09:40 就是它。
//   2) 「距上次构建超过 20 小时」。20 小时比一天短，周末、节假日必触发。
//      10-31 12:10、11-01 08:40、11-02 05:10 三次全是这个原因。
// 四次误报都没有产生错误数据（跑的是同一份收盘数据），但白白重算、重复发布，
// 并且让 automation.json 里的「盘后日更」时间显示成 09:42，掩盖真正的 15:44。
//
// ---- 现在的判据 ----------------------------------------------------------
// 只看**数据日期**，不看构建离现在多久，也不看 kind：
//   target = expectedCloseDate(now)   现在「应该已经收盘」的最近一个交易日
//   version.date >= target            -> 新鲜（premarket 构建也带上一交易日的 date，一样算数）
//   version.date <  target            -> 真的落后，调用方去补跑
// 另加一条宽限：target 就是今天时，16:30 之前不催 —— 15:40 的任务正常要跑 4~5 分钟，
// 30 分钟一次的兜底不该在它还没跑完时插一脚（锁能挡住，但会白跑并写一行噪音日志）。
//
// 退出码：0 = 新鲜（不用补）  1 = 不新鲜（调用方去补跑 daily-update.mjs）
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { expectedCloseDate } from './holidays.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VER = join(HERE, 'version.json');

/** 15:40 起算，给正常日更留 50 分钟；这段时间内不算「落后」 */
export const GRACE_MINUTES = 50;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * @param {number} [now] 毫秒时间戳（测试可注入）
 * @param {object|null} [verOverride] 直接给一份 version.json 内容（测试用，跳过读盘）
 * @returns {{fresh:boolean, target:string|null, why:string}}
 */
export function check(now = Date.now(), verOverride = null) {
  const d = new Date(now);
  const target = expectedCloseDate(d);
  const today = iso(d);

  let v;
  if (verOverride) {
    v = verOverride;
  } else {
    if (!existsSync(VER)) return { fresh: false, target, why: '没有 version.json' };
    try {
      v = JSON.parse(readFileSync(VER, 'utf8'));
    } catch (e) {
      return { fresh: false, target, why: 'version.json 解析失败: ' + e.message };
    }
  }

  const date = typeof v.date === 'string' ? v.date : '';
  const t = Date.parse(v.generatedAt || '');
  if (!Number.isFinite(t)) return { fresh: false, target, why: 'version.json 没有合法的 generatedAt' };
  const ageH = (now - t) / 3600e3;

  // date 坏了就别拿它说事，退回「文件年龄」这个粗判据（宁可少补，不可乱补）
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return {
      fresh: ageH <= 20,
      target,
      why: `version.json 的 date 不可用（${date || '缺失'}），只能按文件年龄 ${ageH.toFixed(1)}h 判断`,
    };
  }

  if (date >= target) {
    return {
      fresh: true,
      target,
      why: `数据已是 ${date} 收盘（目标 ${target}，最近构建 ${ageH.toFixed(1)}h 前，kind=${v.kind}）`,
    };
  }

  // 目标交易日就是今天，但日更窗口可能还没结束
  if (target === today) {
    const mins = d.getHours() * 60 + d.getMinutes();
    if (mins < 15 * 60 + 40 + GRACE_MINUTES) {
      return {
        fresh: true,
        target,
        why: `今天 ${target} 的日更窗口还没结束（现在 ${hhmm(d)}，宽限到 16:30；数据停在 ${date}）`,
      };
    }
  }

  return {
    fresh: false,
    target,
    why: `数据停在 ${date}，但目标交易日是 ${target}（最近构建 ${ageH.toFixed(1)}h 前，kind=${v.kind}）`,
  };
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const r = check();
  console.log((r.fresh ? '✓ 数据新鲜：' : '✗ 需要补跑：') + r.why);
  process.exit(r.fresh ? 0 : 1);
}
