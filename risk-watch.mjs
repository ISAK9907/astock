#!/usr/bin/env node
/**
 * risk-watch.mjs —— 收盘后跑一遍，把「该不该减 / 该不该加」算成一张提醒清单。
 *
 * 这是**执行用户定好的规则**，不做预测、不给方向，只回答三个问题：
 *   1. 有没有哪只已经涨多了（相对最近买点）→ 该按纪律减一档？
 *   2. 有没有哪只已经跌多了、而且企稳了 → 该加一档？
 *   3. 账户层面有没有越线（总仓位 / 现金 / 单只 / 赛道）？
 *
 * 输入（全部本机文件，不联网）：holdings.local.json / holdings.prev.json /
 * trades.jsonl / stock-gate.json / plan-data.json / version.json
 * 输出：risk-alerts.json + 控制台清单
 *
 * 阈值来自用户 2026-11-03 原话：「涨多了需要减仓、跌多了需要加仓时提醒我做风控」。
 *   RISE_TRIM = 15%  相对最近买点涨这么多 → 提示可减一档
 *   FALL_ADD  = 10%  跌这么多且已企稳     → 提示可加一档
 * 止损 −20% 沿用 analyze-stocks.mjs 的 stopLoss，**只对新买入逐笔生效**；
 * trades.jsonl 里 src 含「基线」的是历史加权成本，不是某笔新买入，不触发止损。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { stabilityPass } from './grade.mjs';

const read = (f, dflt) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : dflt);
const RISE_TRIM = 15;
const FALL_ADD = 10;

const hold = read('holdings.local.json', null);
if (!hold) {
  console.log('✗ 没有 holdings.local.json，先跑 sync-holdings.mjs');
  process.exit(1);
}
const gate = read('stock-gate.json', { rules: {}, stocks: {} });
const plan = read('plan-data.json', { indexes: [] });
const ver = read('version.json', {});
const R = gate.rules || {};
// 用 stock-gate 的最新收盘价重算市值，别用 holdings.local.json 里可能冻结的旧价/旧市值
const freshPrice = {};
for (const s of Object.values(gate.stocks || {})) if (s.name && s.last != null) freshPrice[s.name] = s.last;
const mv = hold.holdings.reduce((s, h) => s + (freshPrice[h.name] ?? h.price ?? 0) * (h.qty || 0), 0);
const cash = hold.account?.cash ?? (hold.account?.assets || 0) - (hold.account?.marketValue || 0);
const A = cash + mv;
const posPct = A ? (mv / A) * 100 : 0;
const cashPct = A ? (cash / A) * 100 : 0;

// 买点台账：每只取最近一笔 buy
const trades = existsSync('trades.jsonl')
  ? readFileSync('trades.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : [];
const lastBuy = new Map();
for (const t of trades) if (t.side === 'buy' && t.price) lastBuy.set(t.code || t.name, t);

// 持仓 ETF → 对应指数代码（用于加减仓线；指数点位和 ETF 价格是两套单位，不能混着比）
const INDEX_OF = { '563300': '932000', '588000': '000688' };

const items = [];
const add = (sev, name, title, text) => items.push({ sev, name, title, text });

/** 按整手（100 股/份）算，不足一手时如实说明 */
function lotText(over, price) {
  const raw = over / price;
  const lots = Math.floor(raw / 100);
  if (lots >= 1) return '卖约 ' + (lots * 100).toLocaleString('zh-CN') + ' 股/份（≈' + Math.round(over).toLocaleString('zh-CN') + ' 元）';
  return '卖出空间不足 1 手（1 手 = ' + Math.round(price * 100).toLocaleString('zh-CN') + ' 元，卖 1 手会卖过头），这笔超限只能靠时间或加仓把分母做大';
}

// ---------- 账户层面 ----------
if (R.maxTotalPos && posPct > R.maxTotalPos * 100 + 0.05) {
  add('warn', '账户', '总仓位 ' + posPct.toFixed(1) + '% 超上限 ' + (R.maxTotalPos * 100).toFixed(0) + '%',
    '现在只许减不许加。要回到上限下方，需卖出约 ' + Math.round(mv - A * R.maxTotalPos).toLocaleString('zh-CN') + ' 元市值。');
}
if (R.minCash && cashPct < R.minCash * 100 - 0.05) {
  add('warn', '账户', '现金 ' + cashPct.toFixed(1) + '% 低于底线 ' + (R.minCash * 100).toFixed(0) + '%', '现金 ' + Math.round(cash).toLocaleString('zh-CN') + ' 元。');
}

// ---------- 逐只 ----------
for (const h of hold.holdings) {
  const g = Object.values(gate.stocks || {}).find((s) => s.name === h.name) || null;
  const level = g?.level ?? '—';
  const price = g?.last ?? h.price;
  const value = price * h.qty;
  if (!price) continue;
  const pct = A ? (value / A) * 100 : 0;

  // 单只上限（寒武纪 35% 是 60 天豁免，见 analyze-stocks.mjs 的 maxSingleUntil）
  const cap = (R.maxSingle?.[h.name] ?? R.maxSingle?.default ?? 0.2) * 100;
  if (pct > cap + 0.05) {
    const over = value - (cap / 100) * A;
    add('warn', h.name, '占账户 ' + pct.toFixed(1) + '% 超单只上限 ' + cap.toFixed(0) + '%',
      '超了 ' + (pct - cap).toFixed(1) + ' 个点，按纪律只许减：' + lotText(over, price) + '。');
  }

  // 账户超总仓位上限时，「可以加一档」是自相矛盾的 —— 加下去只会更超限
  const overCap = !!R.maxTotalPos && posPct > R.maxTotalPos * 100 + 0.05;

  // 相对最近买点的涨跌
  const buy = lastBuy.get(h.code);
  const isBaseline = !buy || /基线/.test(buy.src || '');
  const base = isBaseline ? h.cost : buy.price;
  if (base && price) {
    const chg = (price / base - 1) * 100;
    const tag = (isBaseline ? '加权成本 ' : '最近买点 ') + base;
    if (chg >= RISE_TRIM) {
      add('warn', h.name, '涨多了：比' + tag + ' +' + chg.toFixed(1) + '%',
        '到 +' + RISE_TRIM + '% 减仓观察线，按纪律可减一档（减多少你定，工具不替你拍数）。');
    } else if (!isBaseline && chg <= -100 * (R.stopLoss ?? 0.2)) {
      add('warn', h.name, '触及止损：比' + tag + ' ' + chg.toFixed(1) + '%',
        '跌过 −' + ((R.stopLoss ?? 0.2) * 100).toFixed(0) + '% 止损线 —— 这条只对**新买入**生效，这一笔是新买的，按规则该走。');
    } else if (chg <= -FALL_ADD) {
      const ok = stabilityPass(level);
      // 三种情况分开说，别把「可以加」和「不能加」挤在同一句里
      const text = !ok
        ? '到 −' + FALL_ADD + '% 加仓观察线，但企稳等级「' + level + '」不通过（还在下跌趋势里）→ 先不加。'
        : overCap
          ? '到 −' + FALL_ADD + '% 加仓观察线，企稳等级「' + level + '」也通过 —— 但账户总仓位已超上限，这一档冻结，现在不能加。'
          : '到 −' + FALL_ADD + '% 加仓观察线，且企稳等级「' + level + '」通过 → 可按档加一档。';
      add(ok && !overCap ? 'warn' : 'info', h.name, '跌多了：比' + tag + ' ' + chg.toFixed(1) + '%', text);
    }
  }

  // 指数加减仓线（用指数点位比，不拿 ETF 价格比）
  const idxCode = INDEX_OF[h.code];
  if (idxCode) {
    const idx = (plan.indexes || []).find((x) => String(x.code) === idxCode);
    const cur = idx?.last?.c;
    if (idx && cur) {
      const cut = (idx.cutLines || []).find((l) => cur >= l.price);
      const hitsAdd = (idx.addLines || []).filter((l) => cur <= l.price);
      if (cut) {
        add('warn', h.name, '已到' + idx.name + '减仓线（第 ' + cut.tier + ' 档）', idx.name + ' ' + cur + ' ≥ 减仓线 ' + cut.price + '，按计划该减。');
      } else if (hitsAdd.length) {
        const deepest = hitsAdd[hitsAdd.length - 1];
        add('info', h.name, '已到' + idx.name + '第 ' + deepest.tier + ' 档加仓线',
          idx.name + ' ' + cur + ' ≤ ' + deepest.price + '（ETF 现价 ' + price + '），属计划内加仓位置'
            + (overCap ? ' —— 但账户总仓位已超上限，这一档冻结。' : '（还要过个股企稳闸门）。'));
      }
    }
  }
}

// 账户已经超总仓位上限时，「可以加一档」这类提示是自相矛盾的（加了会更超限）。
// 不删掉它 —— 用户需要知道位置到了 —— 但要标明它被账户层冻结了。
const overTotalCap = !!R.maxTotalPos && posPct > R.maxTotalPos * 100 + 0.05;
if (overTotalCap) {
  for (const it of items) {
    // 正文已经写明冻结，这里只兜底处理还没提到冻结的条目
    if (/加仓|加一档/.test(it.title + it.text) && !/冻结/.test(it.text)) {
      it.text += '（⚠ 账户已超总仓位上限，这一档先冻结，不能加）';
    }
    if (it.sev === 'warn' && /加一档|加仓/.test(it.title) && !/减仓|止损/.test(it.title)) it.sev = 'info';
  }
}

const order = { warn: 0, info: 1 };
items.sort((x, y) => order[x.sev] - order[y.sev]);
const warns = items.filter((i) => i.sev === 'warn').length;

const out = {
  generatedAt: new Date().toISOString(),
  dataDate: ver.date || null,
  quoteFrom: 'ledger',
  thresholds: { riseTrim: RISE_TRIM, fallAdd: FALL_ADD, stopLoss: (R.stopLoss ?? 0.2) * 100 },
  account: { assets: A, marketValue: mv, cash, posPct: Number(posPct.toFixed(2)), cashPct: Number(cashPct.toFixed(2)) },
  counts: { warn: warns, info: items.length - warns },
  items,
};
writeFileSync('risk-alerts.json', JSON.stringify(out, null, 1) + '\n', 'utf8');

console.log('风控提醒 · 数据日 ' + (out.dataDate || '—') + '（' + new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '）');
console.log('账户：总资产 ' + Math.round(A).toLocaleString('zh-CN') + ' · 市值 ' + Math.round(mv).toLocaleString('zh-CN') + ' · 仓位 ' + posPct.toFixed(1) + '% · 现金 ' + Math.round(cash).toLocaleString('zh-CN') + '（' + cashPct.toFixed(1) + '%）');
if (!items.length) console.log('✓ 没有任何线被触发（涨跌都在观察区内）。');
for (const it of items) console.log((it.sev === 'warn' ? '⚠ ' : '· ') + it.name + '｜' + it.title + '\n    ' + it.text);
console.log('wrote risk-alerts.json（' + items.length + ' 条，其中 ' + warns + ' 条需处理）');
