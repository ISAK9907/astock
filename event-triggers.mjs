// 事件触发 → event-triggers.json
//
// 口径：
//   「触发」= 重要会议/政策通稿落地（政治局会议、中央经济工作会议、国常会、发布会/证监会）
//   触发日（T0）：
//     · 通稿在盘中（时间 < 15:00）→ 当天就是 T0
//     · 通稿在盘后（>= 15:00）或无时间 → 之后第一个交易日为 T0
//   反应：T0 = T0 收盘 vs 前收；T+1 = 次日单日；T+5 = 触发后第 5 个交易日相对 T0 收盘的累计。
//   指数：上证 / 创业板指 / 科创50（candles.json）、中证2000（daily-long.json）
//   数据源：policy/corpus.jsonl（历史 2015 起）、policy/policy-events.jsonl（2026-11-27 起逐日采集）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { isTradingDay } from './holidays.mjs';

const rd = (p) => JSON.parse(readFileSync(p, 'utf8'));
const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const candles = rd('candles.json');
const dailyLong = rd('daily-long.json');

// ---- 指数日线 ----
const idxBars = {};
for (const s of candles.series) idxBars[s.key] = s.bars;
idxBars.csi2000 = (dailyLong.series?.csi2000?.bars) || [];
const shAmt = new Map((dailyLong.series?.sh?.bars || []).map((b) => [b.d, b.amt]));
const days = idxBars.sh.map((b) => b.d);
const dayIdx = new Map(days.map((d, i) => [d, i]));
const closeAt = (key, i) => {
  const b = idxBars[key]?.[i];
  return b ? b.c : null;
};
// 用主指数（上证）的索引对齐其它指数日期
const idxMap = {};
for (const k of Object.keys(idxBars)) idxMap[k] = new Map(idxBars[k].map((b) => [b.d, b.c]));
const nextTradingDayAfter = (dIso) => {
  const t = new Date(dIso + 'T00:00:00Z').getTime();
  for (let k = 1; k <= 15; k++) {
    const x = new Date(t + k * 86400000).toISOString().slice(0, 10);
    if (isTradingDay(x)) return x;
  }
  return null;
};
const closeOf = (key, di) => {
  const m = idxMap[key];
  if (!m) return null;
  const v = m.get(days[di]);
  return v == null ? null : v;
};

// ---- 事件表 ----
/** @type {Map<string, any>} key = date|type */
const evs = new Map();
const add = (e) => {
  if (!e.date || !e.type) return;
  const k = `${e.date}|${e.type}`;
  const cur = evs.get(k);
  // 同一 (date,type) 多份 → 优先带时间的（可判盘中/盘后），其次 L1
  if (!cur || (!cur.time && e.time) || ((cur.level || '') > (e.level || ''))) evs.set(k, { ...e });
};

// 1) 历史语料（政治局会议 / 中央经济工作会议 / 国常会）
if (existsSync('policy/corpus.jsonl')) {
  for (const line of readFileSync('policy/corpus.jsonl', 'utf8').trim().split('\n')) {
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (!['政治局会议', '中央经济工作会议', '国常会'].includes(r.type)) continue;
    if (r.date < '2022-11-15') continue;
    add({ date: r.date, time: '', type: r.type, level: r.level || '', title: r.title || '', src: 'corpus',
      url: r.url || '', body: clean(r.text || '').slice(0, 700) });
  }
}
// 2) 逐日采集台账（最近一个月：带精确时间）
if (existsSync('policy/policy-events.jsonl')) {
  for (const line of readFileSync('policy/policy-events.jsonl', 'utf8').trim().split('\n')) {
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.date < '2026-11-27') continue;
    // 同一场发布会/通稿可能先在 7×24 快讯里出现（type=快讯），这里按标题归回 5 类
    let etype = r.type;
    if (etype === '快讯') {
      const t = clean(r.title || '');
      if (/^(中国)?证监会/.test(t) && /(召开|举行|发布|就《|公开征求|答记者问|座谈会|党委|局务会|会议|通知|办法|规定|指导意见|意见稿|修订|印发)/.test(t)
          && !/香港|立案|处罚|决定书|警示函/.test(t)) etype = '证监会';
      else if (/^(中共中央政治局召开会议|中央政治局会议)/.test(t)) etype = '政治局会议';
      else if (/^(李强主持召开)?国务院常务会议/.test(t)) etype = '国常会';
      else if (/^中央经济工作会议在/.test(t)) etype = '中央经济工作会议';
    }
    if (!['政治局会议', '中央经济工作会议', '国常会', '发布会', '证监会'].includes(etype)) continue;
    let elvl = r.level || '', elvlName = r.levelName || '';
    if (etype !== r.type) {
      const L = { '政治局会议': ['L1', '中央决策层'], '中央经济工作会议': ['L1', '中央决策层'], '国常会': ['L2', '国务院执行层'], '发布会': ['L3', '部委'], '证监会': ['L3', '部委'] }[etype];
      if (L) { elvl = L[0]; elvlName = L[1]; }
    }
    if (etype === '发布会') {
      const hay = `${r.title || ''} ${(r.agenda || []).join(' ')} ${r.url || ''}`;
      // 只保留国内宏观/金融口径的发布会：不再把裸词「发布会」当通过条件（会混进手机/车企发布会、外央行、地方活动）
      const ok = /金融|货币|降准|降息|资本市场|股市|A股|一行一局一会|国新办|国务院新闻办|国务院政策例行|证监会|央行|外汇|财政|发改委|工信部|统计局|国民经济|经济运行/.test(hay);
      const bad = /新西兰|美联储|欧洲央行|日本央行|英国央行|韩国央行|澳洲联储|加拿大|印度|俄罗斯|土耳其|巴西|比亚迪|华为|小米|苹果|腾讯|新车|手机|开售|上市发布会|缺席|重要财经信息提醒/.test(hay);
      if (!ok || bad) continue;
    }
    let body = '';
    const ek = r.eventKey || '';
    // 正文缓存：eventKey 文件直接信；日期文件只在「标题能对上」时才用
    // （12-11 同时有国常会与国新办发布会，日期文件反而存的是发布会稿 → 不校验就会张冠李戴）
    const _t = clean(r.title || '').replace(/\s+/g, '').slice(0, 12);
    const pickBody = (file, needTitle) => {
      if (!file || !existsSync(file)) return '';
      const t = clean(readFileSync(file, 'utf8'));
      if (needTitle && _t && !t.replace(/\s+/g, '').includes(_t)) return '';
      return t.slice(0, 700);
    };
    if (ek) body = pickBody(`policy/policy-text-${ek}.txt`, false);
    if (!body && r.date) body = pickBody(`policy/policy-text-${r.date}.txt`, true);
    if (!body && r.body) body = clean(r.body).slice(0, 700);
    add({ date: r.date, time: r.time || '', type: etype, level: elvl, levelName: elvlName,
      title: r.title || '', src: 'ledger', url: r.url || '', source: r.source || '', eventKey: ek,
      agenda: Array.isArray(r.agenda) ? r.agenda.slice(0, 8) : [],
      measures: Array.isArray(r.measures) ? r.measures.slice(0, 8) : [],
      phrases: Array.isArray(r.phrases) ? r.phrases.slice(0, 6) : [],
      body });
  }
}

const MIN_DATE = days[0];
const events = [];
for (const e of evs.values()) {
  if (e.date < MIN_DATE) continue;
  const afterClose = !e.time || e.time >= '15:00';
  // T0：盘后通稿 → 之后第一个交易日；盘中/无时间 → 当天或之后第一个交易日
  let i0 = -1;
  if (afterClose) {
    for (let i = 0; i < days.length; i++) if (days[i] > e.date) { i0 = i; break; }
  } else {
    i0 = dayIdx.has(e.date) ? dayIdx.get(e.date) : -1;
    if (i0 < 0) for (let i = 0; i < days.length; i++) if (days[i] > e.date) { i0 = i; break; }
  }
  if (i0 <= 0) {
    // 触发日在最近一个交易日之后（如今晚盘后刚发的通稿）→ 记一条「待 T0」，等下一个交易日有行情再补
    if (i0 < 0 && afterClose) {
      const nt = nextTradingDayAfter(e.date);
      if (nt) {
        events.push({
          date: e.date, time: e.time || '', type: e.type, level: e.level || '', levelName: e.levelName || '',
          title: e.title || '', src: e.src, afterClose, pending: true, t0: nt,
          idx: {}, amtChg: null, url: e.url || '', source: e.source || '', eventKey: e.eventKey || '',
          agenda: e.agenda || [], measures: e.measures || [], phrases: e.phrases || [], body: e.body || '',
        });
      }
    }
    continue;
  }
  const i1 = i0 + 1 < days.length ? i0 + 1 : -1;
  const i5 = i0 + 5 < days.length ? i0 + 5 : -1;
  const iPrev = i0 - 1;
  const pct = (a, b) => (a == null || b == null || b === 0 ? null : +(((a / b) - 1) * 100).toFixed(2));
  const react = {};
  for (const k of ['sh', 'cyb', 'kc50', 'csi2000']) {
    const c0 = closeOf(k, i0), cp = closeOf(k, iPrev);
    const c1 = i1 > 0 ? closeOf(k, i1) : null;
    const c5 = i5 > 0 ? closeOf(k, i5) : null;
    if (c0 == null || cp == null) { react[k] = null; continue; }
    react[k] = {
      t0: pct(c0, cp),
      t1: c1 == null ? null : pct(c1, c0),
      t5: c5 == null ? null : pct(c5, c0),
    };
  }
  const a0 = shAmt.get(days[i0]), ap = shAmt.get(days[iPrev]);
  events.push({
    date: e.date,
    time: e.time || '',
    type: e.type,
    level: e.level || '',
    levelName: e.levelName || '',
    title: e.title || '',
    src: e.src,
    afterClose,
    t0: days[i0],
    idx: react,
    amtChg: a0 != null && ap ? +(((a0 / ap) - 1) * 100).toFixed(1) : null,
    url: e.url || '',
    source: e.source || '',
    eventKey: e.eventKey || '',
    agenda: e.agenda || [],
    measures: e.measures || [],
    phrases: e.phrases || [],
    body: e.body || '',
  });
}
events.sort((a, b) => (a.t0 < b.t0 ? 1 : a.t0 > b.t0 ? -1 : 0));

// ---- 按类型统计 ----
const num = (x) => x != null && Number.isFinite(x);
const stat = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { n: arr.length, mean: +mean.toFixed(2), med: +med.toFixed(2), win: +((arr.filter((v) => v > 0).length / arr.length) * 100).toFixed(0) };
};
const stats = [];
for (const type of ['政治局会议', '中央经济工作会议', '国常会', '发布会', '证监会']) {
  const es = events.filter((e) => e.type === type && e.idx && e.idx.sh && e.idx.sh.t0 != null);
  if (!es.length) continue;
  const pick = (f) => es.map(f).filter(num);
  stats.push({
    type,
    n: es.length,
    span: `${es[es.length - 1].t0.slice(0, 7)} ~ ${es[0].t0.slice(0, 7)}`,
    t0: stat(pick((e) => e.idx.sh.t0)),
    t1: stat(pick((e) => e.idx.sh.t1)),
    t5: stat(pick((e) => e.idx.sh.t5)),
    shT0: stat(pick((e) => e.idx.sh.t0)),
    cybT0: stat(pick((e) => e.idx.cyb?.t0)),
    kcT0: stat(pick((e) => e.idx.kc50?.t0)),
  });
}

// ---- 按年×类型明细（给前端展开用）----
const out = {
  generatedAt: new Date().toISOString(),
  window: `${MIN_DATE} ~ ${days.at(-1)}`,
  define: 'T0：盘后通稿取下一交易日，盘中通稿取当日；T0=当日涨跌，T+1=次日单日，T+5=触发后第5个交易日相对T0收盘累计',
  events: events.slice(0, 200),
  stats,
};
writeFileSync('event-triggers.json', JSON.stringify(out, null, 1));
console.log(`事件触发：${events.length} 起（${events[events.length - 1]?.t0} ~ ${events[0]?.t0}）`);
for (const s of stats) console.log(`  ${s.type} n=${s.n} T0 均值 ${s.t0.mean}% 上涨 ${s.t0.win}% | T+1 ${s.t1.mean}% | T+5 ${s.t5.mean}%`);
