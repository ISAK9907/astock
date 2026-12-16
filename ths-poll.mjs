#!/usr/bin/env node
/**
 * ths-poll.mjs —— 盘中探测账本，把「加减仓」变成带时间戳和反推成交价的买点记录。
 *
 * 为什么需要它：
 *   同花顺账本没有成交流水端点，只给「当前数量 + 加权成本」。但每次探测
 *   （默认 5 分钟一次，由 DSH_IntradayWatch 拉起）都能看到一个数量/成本的新状态，
 *   于是用两次探测之间的差值就能反推出这笔加仓的均价：
 *       加仓 q 股：c1 = (n0*c0 + q*p) / (n0+q)  →  p = (c1*(n0+q) − n0*c0) / q
 *   探测越密，反推出的价格越接近你真实的成交价（同一天内的多次加仓还能分开记）。
 *   对**过去**的成交无效 —— 那时没有快照，只能靠加权成本当基线。
 *
 * 一条龙（保证只有一处记账，避免重复写 trades.jsonl）：
 *   1. ths-sync.mjs        拉账本 → .shot/ths-positions.json
 *   2. sync-holdings.mjs   比对 holdings.prev.json，写 holdings.local.json + trades.jsonl
 *   3. 本脚本               把本次探测结果追加进 holdings-snap.jsonl（时间序列，可回溯）
 *
 * 用法：
 *   node ths-poll.mjs           # 正常跑
 *   node ths-poll.mjs --quiet   # 只在有新成交时说话（供 watch-intraday 调用）
 *   node ths-poll.mjs --dry     # 只探测，不写任何文件
 *
 * 退出码：0 = 正常（含「没变化」）；1 = 账本没拉到（Cookie 过期等），持仓保持不动。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const args = process.argv.slice(2);
const QUIET = args.includes('--quiet');
const DRY = args.includes('--dry');

const SNAP = path.join(HERE, 'holdings-snap.jsonl');
const POS = path.join(HERE, '.shot', 'ths-positions.json');
const TRADES = path.join(HERE, 'trades.jsonl');
const MAX_SNAP_LINES = 6000;

const say = (s) => {
  if (!QUIET) console.log(s);
};

function run(script, extra = []) {
  try {
    return execFileSync(process.execPath, [path.join(HERE, script), ...extra], {
      cwd: HERE,
      encoding: 'utf8',
      timeout: 90000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error((e.stdout || '') + (e.stderr || '') || e.message);
  }
}

// 1. 拉账本
let syncOut = '';
try {
  syncOut = run('ths-sync.mjs');
} catch (e) {
  const msg = String(e.message || e).split('\n').filter(Boolean).slice(-2).join(' ');
  console.error('✗ 账本没拉到，本次不更新持仓：' + msg);
  process.exit(1);
}
if (!QUIET) for (const l of syncOut.split('\n').filter(Boolean)) console.log(l);
if (!existsSync(POS)) {
  console.error('✗ 没生成 ' + POS);
  process.exit(1);
}

// 2. 记账（比对上一份快照 → trades.jsonl）
const tradesBefore = existsSync(TRADES) ? readFileSync(TRADES, 'utf8').split('\n').filter(Boolean).length : 0;
let holdOut = '';
try {
  // --stamp：把成交时间写成「YYYY-MM-DD HH:MM」（探测时刻），而不是只写日期
  holdOut = run('sync-holdings.mjs', [POS, '--stamp', ...(DRY ? ['--dry'] : [])]);
} catch (e) {
  console.error('✗ 同步持仓失败：' + String(e.message || e).split('\n').slice(-2).join(' '));
  process.exit(1);
}
const tradesAfter = existsSync(TRADES) ? readFileSync(TRADES, 'utf8').split('\n').filter(Boolean).length : 0;
const newCount = tradesAfter - tradesBefore;
if (newCount > 0) {
  const lines = readFileSync(TRADES, 'utf8').split('\n').filter(Boolean).slice(-newCount);
  for (const l of lines) {
    let t;
    try {
      t = JSON.parse(l);
    } catch {
      continue;
    }
    console.log(
      '✓ 探测到' + (t.side === 'buy' ? '加仓' : t.side === 'sell' ? '减仓' : '成本变动') +
        '：' + (t.name || t.code) + ' ' + (t.qty ?? '') + ' 股 @ ' +
        (t.price === null || t.price === undefined ? '待补' : t.price) +
        '（' + (t.src || '') + '，' + String(t.at || '').slice(0, 16).replace('T', ' ') + '）'
    );
  }
} else if (!QUIET) {
  for (const l of holdOut.split('\n').filter(Boolean)) console.log(l);
}

// 3. 时间序列快照（回溯用；trades.jsonl 才是买点台账）
if (!DRY) {
  const raw = JSON.parse(readFileSync(POS, 'utf8'));
  const d = raw.data || raw;
  const rows = (d.positions || []).map((p) => ({
    code: String(p.code),
    // 账本/插件这一层叫 count，不是 qty（下面 sync-holdings 才转成 qty）
    qty: Number(p.count),
    cost: p.cost === null ? null : Number(Number(p.cost).toFixed(4)),
    price: p.price === null ? null : Number(Number(p.price).toFixed(3)),
  }));
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    // uploaded_at 在顶层，不在 assets 里
    uploaded: d.uploaded_at || null,
    positions: rows,
  });
  const prevLines = existsSync(SNAP) ? readFileSync(SNAP, 'utf8').split('\n').filter(Boolean) : [];
  // 账本没变（uploaded_at 与每只的数量/成本都一样）就不重复写，免得文件虚胖
  let same = false;
  if (prevLines.length) {
    try {
      const pl = JSON.parse(prevLines[prevLines.length - 1]);
      same =
        String(pl.uploaded) === String(JSON.parse(line).uploaded) &&
        JSON.stringify(pl.positions) === JSON.stringify(rows);
    } catch {
      same = false;
    }
  }
  if (!same) {
    const next = prevLines.concat([line]).slice(-MAX_SNAP_LINES);
    writeFileSync(SNAP, next.join('\n') + '\n', 'utf8');
  } else if (!QUIET) {
    say('（账本快照没变化，未追加 holdings-snap.jsonl）');
  }
}

say('✓ 探测完成 ' + new Date().toISOString().slice(0, 19).replace('T', ' ') +
  '，持仓 ' + (existsSync(path.join(HERE, 'holdings.local.json')) ? JSON.parse(readFileSync(path.join(HERE, 'holdings.local.json'), 'utf8')).holdings.length : '?') + ' 只' +
  (newCount ? '，新成交 ' + newCount + ' 笔' : '，无新成交'));
