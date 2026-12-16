#!/usr/bin/env node
/**
 * sync-holdings.mjs —— 把同花顺投资账本（dsh-ths-holdings 插件 ths_get_positions 的输出）
 * 同步成计划台用的 holdings.local.json，并**自动记账**：与上一次快照比对，
 * 数量变了就推断出一笔加仓/减仓，追加进 trades.jsonl（买点台账）。
 *
 * 用法：
 *   node sync-holdings.mjs [.shot/ths-positions.json] [--dry]
 *
 * 输入：ths_get_positions 返回的整个 JSON（含 data.portfolio / data.assets / data.positions）
 * 输出：holdings.local.json（计划台 build 时由 .shot/make-public.mjs 转成 pa7k3f.json）
 *
 * 买点怎么推的（账本不给成交流水，只给「数量 + 加权成本」）：
 *   加仓 q 股：新成本 c1 = (n0*c0 + q*p) / (n0+q)  →  p = (c1*(n0+q) - n0*c0) / q
 *   减仓 q 股：加权成本不变，推不出成交价 → 记 side=sell、price=null，等你补一句
 * 所以加仓价是精确反推的，减仓价需要人工补 —— 这是账本接口的限制。
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const IN = args.find((a) => !a.startsWith('--')) || '.shot/ths-positions.json';

/** 代码 → 短名 / 赛道。新买一只就在这张表里加一行。 */
const SHORT = {
  "688256": { name: '寒武纪', sector: 'AI芯片' },
  "513310": { name: '中韩半导体ETF', sector: '半导体ETF' },
  "563300": { name: '中证2000ETF', sector: '中证2000宽基' },
  "588000": { name: '科创50ETF', sector: '科创板宽基' },
  "002594": { name: '比亚迪', sector: '新能源汽车' },
  "002192": { name: '融捷股份', sector: '锂资源' },
  "513770": { name: '港股互联', sector: '港股互联' },
  "000792": { name: '盐湖股份', sector: '锂资源' },
  "600111": { name: '北方稀土', sector: '稀土' },
  "688808": { name: '联讯仪器', sector: '半导体设备' },
};

const raw = JSON.parse(readFileSync(IN, 'utf8'));
const d = raw.data || raw;
const pos = d.positions || [];
const a = d.assets || {};
const t = d.totals || {};

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const round = (v, n = 2) => (v === null || Number.isNaN(v) ? null : Number(v.toFixed(n)));
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }); // YYYY-MM-DD

const unknown = [];
const holdings = pos
  .filter((p) => num(p.count) > 0)
  .map((p) => {
    const code = String(p.code);
    const meta = SHORT[code];
    if (!meta) unknown.push(code + ' ' + p.name);
    const qty = num(p.count);
    // 负成本 = 通过做 T / 减仓已经把本金全部收回（剩余仓位是纯利润），
    // 账本此时给的 holding_pct 是「负成本 ÷ 市值」的荒谬值（如 -3220%）。
    // 把成本归一成 0：下游所有「比成本 / 比买点」判断里 base=0 是 falsy、自动跳过，
    // 语义也正确（已回本，无所谓成本价）。pnlpct 同样置空，不在卡片上显示假百分比。
    const rawCost = num(p.cost);
    const negCost = rawCost !== null && rawCost < 0;
    return {
      name: meta ? meta.name : p.name,
      sector: meta ? meta.sector : '其他',
      qty,
      avail: qty,
      cost: negCost ? 0 : rawCost,
      price: num(p.price),
      value: num(p.value),
      pnl: num(p.holding_profit),
      pnlpct: negCost ? null : num(p.holding_pct),
      dayPnl: num(p.day_profit),
      dayPct: num(p.day_pct),
      days: null, // 账本不提供持股天数
      code,
      market: p.market === '2' ? 'sh' : p.market === '1' ? 'sz' : '',
    };
  });

// ---------- 与上次快照比对，推断成交 ----------
const PREV = 'holdings.prev.json';
/** 'YYYY-MM-DD HH:MM' 北京时间（盘中探测时精确到分钟，收盘同步时只有日期） */
const atNow = (() => {
  const d = new Date(Date.now() + 8 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
})();
/** 由探测脚本调用时写精确时间；默认仍写日期，close-risk.mjs 用 t.at === today 过滤 */
const STAMP = process.argv.includes('--stamp') ? atNow : today;
const prev = existsSync(PREV) ? JSON.parse(readFileSync(PREV, 'utf8')) : null;
const trades = [];
if (prev && Array.isArray(prev.holdings)) {
  const byCode = new Map(prev.holdings.filter((h) => h.code).map((h) => [h.code, h]));
  for (const h of holdings) {
    const p = byCode.get(h.code);
    if (!p) {
      trades.push({ at: STAMP, code: h.code, name: h.name, side: 'buy', qty: h.qty, price: h.cost, src: '新开仓（账本成本）' });
      continue;
    }
    byCode.delete(h.code);
    const dq = h.qty - p.qty;
    if (dq > 1e-9) {
      const n0 = p.qty;
      const derived = (h.cost * (n0 + dq) - p.cost * n0) / dq;
      const ok = Number.isFinite(derived) && derived > 0;
      trades.push({
        at: STAMP,
        code: h.code,
        name: h.name,
        side: 'buy',
        qty: dq,
        price: ok ? round(derived, 3) : round(h.cost, 3),
        src: ok ? '成本反推' : '账本成本（反推不可靠）',
      });
    } else if (dq < -1e-9) {
      trades.push({ at: STAMP, code: h.code, name: h.name, side: 'sell', qty: -dq, price: null, src: '数量变化（账本不给卖出价）' });
    } else if (p.cost != null && h.cost != null && Math.abs(h.cost - p.cost) > 0.0005) {
      trades.push({
        at: STAMP,
        code: h.code,
        name: h.name,
        side: 'adjust',
        qty: 0,
        price: h.cost,
        src: '成本变了但数量没变（补仓后卖出/摊薄），成本 ' + p.cost + ' → ' + h.cost,
      });
    }
  }
  for (const gone of byCode.values()) {
    trades.push({ at: STAMP, code: gone.code, name: gone.name, side: 'sell', qty: gone.qty, price: null, src: '清仓（账本不给卖出价）' });
  }
}

/* 手动录入保护：holdings.local.json 带 manualLock（用户按截图核对的真实持仓）时，
   账本那份可能还是旧的，别拿它覆盖。要强制覆盖加 --force。 */
if (!DRY && !process.argv.includes('--force') && existsSync('holdings.local.json')) {
  try {
    const cur = JSON.parse(readFileSync('holdings.local.json', 'utf8'));
    if (cur && cur.manualLock) {
      console.log('⏸ 跳过自动同步：holdings.local.json 是手动按持仓截图录入的（manualLock）。');
      console.log('   账本数据：' + holdings.length + ' 只 / 总资产 ' + num(a.total_asset) + '；要覆盖请加 --force。');
      process.exit(0);
    }
  } catch (e) {}
}
const mvSum = holdings.reduce((s, h) => s + (h.value || 0), 0);
const pnlSum = holdings.reduce((s, h) => s + (h.pnl || 0), 0);
const out = {
  updatedAt: new Date().toISOString(),
  source: '同花顺投资账本 · 组合' + (d.portfolio ? '「' + d.portfolio.name + '」' : '') + '（插件自动同步）',
  ledger: {
    queriedAt: d.queried_at || null,
    uploadedAt: d.uploaded_at || null,
    portfolioId: d.portfolio ? d.portfolio.id : null,
    broker: d.portfolio ? d.portfolio.broker : null,
  },
  account: {
    assets: num(a.total_asset),
    marketValue: num(a.total_value),
    cash: num(a.cash),
    pnl: num(t.holding_profit),
    dayPnl: num(t.day_profit),
    posPct: num(a.invested_pct),
  },
  holdings,
  note:
    '市值合计 ' + round(mvSum) + '（账本总市值 ' + num(a.total_value) + '，差 ' + round(mvSum - (num(a.total_value) || 0)) + '）；持仓浮盈合计 ' +
    round(pnlSum) + '（账本浮动盈亏 ' + num(t.holding_profit) + '）。数字直接来自同花顺投资账本。',
};

if (DRY) {
  console.log('[dry] 不写文件。推断出的成交：');
  for (const tr of trades) console.log('  ' + JSON.stringify(tr));
} else {
  writeFileSync('holdings.local.json', JSON.stringify(out, null, 1) + '\n', 'utf8');
  writeFileSync(PREV, JSON.stringify(out, null, 1) + '\n', 'utf8');
  if (trades.length) appendFileSync('trades.jsonl', trades.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  console.log('✓ holdings.local.json 已更新：' + holdings.length + ' 只，总资产 ' + out.account.assets + '，现金 ' + out.account.cash + '，仓位 ' + out.account.posPct + '%');
  for (const h of holdings) console.log('  ' + h.name.padEnd(14) + h.qty + ' × ' + h.price + ' = ' + h.value + '  ' + (h.pnl >= 0 ? '+' : '') + h.pnl);
  if (trades.length) {
    console.log('✓ 记账 ' + trades.length + ' 笔 → trades.jsonl：');
    for (const tr of trades) console.log('  ' + tr.side + ' ' + tr.name + ' ' + tr.qty + ' @ ' + (tr.price === null ? '待补' : tr.price) + '  [' + tr.src + ']');
  } else if (!prev) {
    console.log('（第一次跑，没有上一份快照，所以没生成成交记录；从下次开始自动比对）');
  } else {
    console.log('（持仓数量和成本都没变，没有新成交）');
  }
}
if (unknown.length) console.log('⚠ 没在 SHORT 表里的代码（已按原名/赛道其他写入）：' + unknown.join('，'));
if (raw.status && raw.status !== 'ok') console.log('⚠ 插件返回 status=' + raw.status + ' warnings=' + JSON.stringify(raw.warnings || []));
