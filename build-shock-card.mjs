// 统一「速查卡」生成器：政策会议（event-triggers.json 124 起）+ 风险台账（risk-ledger 33 起，其中 2 起与政策合并）+ 外部事件（world-events.json 自动 + world-events-manual.json 手工）
// 输出：astock/shock-card.html（注入 hide-blocks.js）并复制到 astock-app/assets/card.html（若存在）
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { injectHide } from './inject-hide.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RISK = resolve(HERE, '..', 'risk-ledger');
const rd = (p, fb) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { console.warn('! 读取失败（用空值继续）', p, e.message); return fb; } };

const triggers = rd(join(HERE, 'event-triggers.json'), { events: [] });
const impacts = rd(join(RISK, 'out', 'impacts-index.json'), []);
const shocks = new Map();
const shockFile = join(RISK, 'data', 'shocks.jsonl');
if (existsSync(shockFile)) {
  for (const line of readFileSync(shockFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const s = JSON.parse(line); shocks.set(s.id, s); } catch (e) { /* ignore bad line */ }
  }
}
const autoWorld = rd(join(HERE, 'world-events.json'), { events: [] });
const manualWorld = rd(join(HERE, 'world-events-manual.json'), []);
const daily = rd(join(HERE, 'daily-long.json'), { series: {} });
const candles = rd(join(HERE, 'candles.json'), { series: [] });
const intra = rd(join(HERE, 'event-intraday.json'), { series: {} });
const knowledge = rd(join(HERE, 'event-knowledge.json'), { entries: [], principles: [] });

let GLOSS = {};
try {
  const src = readFileSync(join(HERE, 'build-events.mjs'), 'utf8');
  const m = src.match(/const GLOSS = (\{[\s\S]*?\n\});/);
  if (m) GLOSS = Function('"use strict";return (' + m[1] + ');')();
  else console.warn('! 未能从 build-events.mjs 提取 GLOSS（名词解释将为空）');
} catch (e) { console.warn('! 提取 GLOSS 失败：' + e.message); }

// ---------- 日线序列（仅收盘价） ----------
const shBars = ((daily.series && daily.series.sh && daily.series.sh.bars) || []).map((b) => [b.d, Number(b.c)]);
const csiBars = ((daily.series && daily.series.csi2000 && daily.series.csi2000.bars) || []).map((b) => [b.d, Number(b.c)]);
if (!shBars.length) { console.error('! daily-long.json 缺少上证日线，无法计算区间涨跌'); process.exit(1); }
const mkIdx = (bars) => { const m = new Map(); bars.forEach((b, i) => m.set(b[0], i)); return m; };
const IX = { sh: mkIdx(shBars), csi2000: mkIdx(csiBars) };
const SERIES = { sh: shBars, csi2000: csiBars };

function calcFor(t0) {
  const out = {};
  for (const sym of ['sh', 'csi2000']) {
    const bars = SERIES[sym];
    const i = IX[sym].get(t0);
    const w = { t0: null, t3: null, t10: null, t20: null };
    if (i != null) {
      if (i > 0) w.t0 = +((bars[i][1] / bars[i - 1][1] - 1) * 100).toFixed(2);
      for (const [k, n] of [['t3', 3], ['t10', 10], ['t20', 20]]) {
        if (i + n < bars.length) w[k] = +((bars[i + n][1] / bars[i][1] - 1) * 100).toFixed(2);
      }
    }
    out[sym] = w;
  }
  return out;
}

// ---------- 1) 政策会议 124 起 ----------
const policy = (triggers.events || []).map((e, i) => ({
  id: 'P' + String(i + 1).padStart(3, '0'),
  kind: 'policy',
  date: e.date || '',
  hm: e.time || '',
  t0: e.t0 || '',
  type: e.type || '政策',
  level: e.level || '',
  levelName: e.levelName || '',
  title: e.title || '',
  src: e.src || '',
  afterClose: !!e.afterClose,
  url: e.url || '',
  sourceText: e.source || (e.src === 'corpus' ? '新华社 / 中国政府网（历史语料）' : '政策台账'),
  eventKey: e.eventKey || '',
  agenda: e.agenda || [],
  measures: e.measures || [],
  phrases: e.phrases || [],
  body: e.body || '',
  amtChg: e.amtChg == null ? null : e.amtChg,
  sides: [],
  merged: [],
}));

// ---------- 2) 风险台账 33 起：H004/H005 与政策会议合并 ----------
const SIDE_LABEL = { risk: '外部冲击', counter: '中国反制', hedge: '国内对冲', ease: '中美缓和' };
const impactsById = new Map((impacts || []).map((r) => [r.id, r]));
const standaloneRisk = [];
for (const s of shocks.values()) {
  const r = impactsById.get(s.id) || {};
  const react = r.react || s.react || '';
  const side = s.side || 'risk';
  const st = s.title || r.title || '';
  const subtype = /国常会/.test(st) ? '国常会' : (/中央经济工作会议/.test(st) ? '中央经济工作会议' : null);
  let target = null;
  if (subtype) target = policy.find((p) => p.type === subtype && p.t0 === react && p.date === (r.date || s.date));
  if (target) {
    target.sides = [side];
    target.merged.push(s.id);
    target.risk = {
      id: s.id,
      side,
      cat: s.cat || '',
      actor: s.actor || '',
      sev: s.sev || '',
      conf: s.conf || '',
      title: st,
      detail: s.detail || r.detail || '',
      resp: (s.resp && s.resp !== '—') ? s.resp : '',
      respDate: (s.respDate && s.respDate !== '—') ? s.respDate : '',
      respLevel: s.respLevel || '',
    };
  } else if (r.id || s.id) {
    standaloneRisk.push({
      id: s.id,
      kind: 'risk',
      side,
      date: react,
      hm: '',
      eventDate: r.date || s.date || '',
      t0: react,
      type: SIDE_LABEL[side] || '外部冲击',
      title: st,
      sides: [side],
      cat: s.cat || r.cat || '',
      actor: s.actor || r.actor || '',
      sev: s.sev || r.sev || '',
      conf: s.conf || r.conf || '',
      detail: s.detail || r.detail || '',
      resp: (s.resp && s.resp !== '—') ? s.resp : '',
      respDate: (s.respDate && s.respDate !== '—') ? s.respDate : '',
      respLevel: s.respLevel || '',
      src: 'ledger',
      url: '',
      sourceText: '风险台账（risk-ledger）',
      merged: [],
    });
  }
}
console.log('风险台账 ' + shocks.size + ' 起：与政策合并 ' + (shocks.size - standaloneRisk.length) + ' 起，独立 ' + standaloneRisk.length + ' 起');

// ---------- 3) 外部事件：自动抓取 + 手工补录（去重，手工优先） ----------
const normTitle = (t) => String(t || '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
const bigrams = (s) => { const a = []; for (let i = 0; i < s.length - 1; i++) a.push(s.slice(i, i + 2)); return a; };
const sim = (a, b) => {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a), B = bigrams(b);
  if (!A.length || !B.length) return 0;
  const m = new Map();
  B.forEach((g) => m.set(g, (m.get(g) || 0) + 1));
  let hit = 0;
  A.forEach((g) => { const c = m.get(g) || 0; if (c > 0) { hit++; m.set(g, c - 1); } });
  return (2 * hit) / (A.length + B.length);
};
const autoList = Array.isArray(autoWorld.events) ? autoWorld.events : [];
const manualList = Array.isArray(manualWorld) ? manualWorld : (manualWorld.events || []);
const ext = [];
for (const a of autoList) {
  // 同一天同一类、标题高度相似的自动快讯视为同一事件（如新浪同一件事前后两条）
  const nt = normTitle(a.title);
  const dup = ext.find((x) => x.date === a.date && x.type === a.type && sim(normTitle(x.title), nt) >= 0.35);
  if (dup) { console.log('外部自动去重：' + a.title + ' ≈ ' + dup.title); continue; }
  ext.push({ ...a, origin: a.origin || 'auto' });
}
let manualHits = 0;
for (const m of manualList) {
  const nt = normTitle(m.title);
  const idx = ext.findIndex((x) => (m.url && x.url && x.url === m.url) || (x.date === m.date && normTitle(x.title) === nt) || (x.date === m.date && x.type === m.type && sim(normTitle(x.title), nt) >= 0.7));
  const item = { ...m, origin: 'manual' };
  if (idx >= 0) { item.id = m.id || ext[idx].id; ext[idx] = item; manualHits++; } else ext.push(item);
}
console.log('外部事件：自动 ' + autoList.length + ' 条，手工 ' + manualList.length + ' 条（命中并覆盖自动/去重 ' + manualHits + ' 条），合计 ' + ext.length + ' 条');

const MAXD = shBars[shBars.length - 1][0];
const isTrading = (d) => IX.sh.has(d);
const nextBarAfter = (d) => {
  let lo = 0, hi = shBars.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (shBars[mid][0] > d) { ans = mid; hi = mid - 1; } else lo = mid + 1; }
  return ans >= 0 ? shBars[ans][0] : null;
};
const nextWeekday = (d) => {
  const dt = new Date(d + 'T00:00:00Z');
  do { dt.setUTCDate(dt.getUTCDate() + 1); } while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6);
  return dt.toISOString().slice(0, 10);
};
function extT0(date, hm) {
  if (date > MAXD) {
    const wd = new Date(date + 'T00:00:00Z').getUTCDay();
    if (wd !== 0 && wd !== 6 && hm && hm < '15:00') return date;
    return nextWeekday(date);
  }
  if (isTrading(date) && hm && hm < '15:00') return date;
  const nb = nextBarAfter(date);
  if (nb) return nb;
  return nextWeekday(date);
}
const extEvents = ext.map((e) => {
  const hm = (String(e.time || '').match(/\d{2}:\d{2}/) || [''])[0];
  const date = e.date || '';
  const t0 = extT0(date, hm);
  return {
    id: e.id,
    kind: 'external',
    date,
    hm,
    time: e.time || '',
    t0,
    type: e.type || '行业热点',
    title: e.title || '',
    summary: e.summary || '',
    tags: e.tags || [],
    url: e.url || '',
    src: e.src || '',
    sourceText: e.source || e.src || '公开快讯',
    origin: e.origin || 'auto',
    verified: !!e.verified,
    note: e.note || '',
    afterClose: t0 !== date,
    sides: [],
    merged: [],
  };
});

// ---------- 合并、排序、计算四区间 ----------
const events = [...policy, ...standaloneRisk, ...extEvents];
for (const e of events) {
  e.calc = calcFor(e.t0);
  e.pending = !IX.sh.has(e.t0);
  e.grp = e.kind === 'policy' ? e.type : (e.kind === 'risk' ? (SIDE_LABEL[e.side] || '外部冲击') : e.type);
}
events.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.hm || '').localeCompare(a.hm || '') || (a.title || '').localeCompare(b.title || ''));

// ---------- 分组统计（T0 / T0+3 / T0+10 / T0+20） ----------
const WINS = ['t0', 't3', 't10', 't20'];
const stat = (vals) => {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { n: vals.length, mean: +mean.toFixed(3), med: +med.toFixed(3), win: +(vals.filter((v) => v > 0).length / vals.length * 100).toFixed(1), min: s[0], max: s[s.length - 1] };
};
const statsOf = (list) => {
  const out = { sh: {}, csi2000: {} };
  for (const sym of ['sh', 'csi2000']) for (const w of WINS) out[sym][w] = stat(list.map((e) => e.calc[sym][w]).filter((v) => v != null));
  return out;
};
const GROUPS_DEF = [
  { key: '政治局会议', label: '政治局会议', kind: 'policy', match: (e) => e.kind === 'policy' && e.type === '政治局会议' },
  { key: '中央经济工作会议', label: '中央经济工作会议', kind: 'policy', match: (e) => e.kind === 'policy' && e.type === '中央经济工作会议' },
  { key: '国常会', label: '国常会', kind: 'policy', match: (e) => e.kind === 'policy' && e.type === '国常会' },
  { key: '发布会', label: '发布会', kind: 'policy', match: (e) => e.kind === 'policy' && e.type === '发布会' },
  { key: '证监会', label: '证监会', kind: 'policy', match: (e) => e.kind === 'policy' && e.type === '证监会' },
  { key: '外部冲击', label: '外部冲击', kind: 'risk', match: (e) => (e.sides || []).includes('risk') },
  { key: '中国反制', label: '中国反制', kind: 'risk', match: (e) => (e.sides || []).includes('counter') },
  { key: '国内对冲', label: '国内对冲', kind: 'risk', match: (e) => (e.sides || []).includes('hedge') },
  { key: '中美缓和', label: '中美缓和', kind: 'risk', match: (e) => (e.sides || []).includes('ease') },
  { key: '海外/地缘', label: '海外/地缘', kind: 'external', match: (e) => e.kind === 'external' && e.type === '海外/地缘' },
  { key: '公司业绩', label: '公司业绩', kind: 'external', match: (e) => e.kind === 'external' && e.type === '公司业绩' },
  { key: '行业热点', label: '行业热点', kind: 'external', match: (e) => e.kind === 'external' && e.type === '行业热点' },
];
const groups = GROUPS_DEF.map((d) => { const list = events.filter(d.match); return { key: d.key, label: d.label, kind: d.kind, n: list.length, stats: statsOf(list) }; });
const STAT = {};
for (const g of groups) STAT[g.key] = g.stats;

// ---------- 常识库 & 通用常识 ----------
const KB_BY_TYPE = { '政治局会议': 'politburo', '中央经济工作会议': 'cewc', '国常会': 'stateCouncil', '发布会': 'presser', '证监会': 'csrc' };
const KB = {};
for (const [type, id] of Object.entries(KB_BY_TYPE)) {
  const entry = (knowledge.entries || []).find((x) => x.id === id);
  if (entry) KB[type] = entry;
}
const GENERIC = {
  risk: '外部冲击（制裁、关税、地缘等）：先看风险偏好与受影响产业链，再看国内对冲。同类中位只说明历史平均反应，不代表本次一定同向。',
  '海外/地缘': '海外地缘 / 突发：先看全球风险偏好与大宗商品（原油、黄金）的即时反应，再看 A 股映射（军工、黄金、能源、航运、出口链）。情绪冲击往往短促，持续性取决于是否升级。',
  '公司业绩': '海外龙头业绩：核心看营收 / 利润增速与指引相对「市场或公司内部预期」的偏离，再映射到 A 股产业链（算力、芯片、AI 应用、供应链）。注意市场是否已提前定价。',
  '行业热点': '全球行业热点：看需求、价格、政策或技术变化能否持续，以及 A 股对应板块的兑现节奏（订单、产能、业绩）。主题炒作波动大，追高需谨慎。',
};

// ---------- 分时图数据（与事件触发页同口径：T0 及前后一日的 5 分钟分时，每日归零） ----------
const DAY = {};
(candles.series || []).forEach((x) => { if (x && x.key) DAY[x.key] = (x.bars || []).map((b) => ({ d: b.d })); });
const ETPLOT = {};
{
  const t0s = [...new Set(events.map((e) => e.t0).filter(Boolean))];
  const dayBars = DAY.sh || [];
  for (const t0 of t0s) {
    const i0 = dayBars.findIndex((b) => b.d === t0);
    if (i0 < 0) continue;
    const win = [i0 - 1, i0, i0 + 1].filter((ix) => ix >= 0 && ix < dayBars.length).map((ix) => dayBars[ix].d);
    const o = { days: win, t: win.indexOf(t0), s: {} };
    for (const k of ['sh', 'kc50', 'csi2000']) {
      const dm = (intra && intra.series && intra.series[k] && intra.series[k].days) || {};
      const vals = [];
      let any = false;
      for (const d of win) {
        const m = dm[d];
        let base = null;
        for (let j = 0; j < 48; j++) {
          const v = m ? m[j] : null;
          if (v == null) { vals.push(null); continue; }
          if (base == null) base = v;
          any = true;
          vals.push(+((v / base - 1) * 100).toFixed(2));
        }
      }
      if (any) o.s[k] = vals;
    }
    ETPLOT[t0] = o;
  }
}

// ---------- 输出数据 ----------
const nPolicy = events.filter((e) => e.kind === 'policy').length;
const nRisk = events.filter((e) => e.kind === 'risk').length;
const nExt = events.filter((e) => e.kind === 'external').length;
const nMerged = events.reduce((n, e) => n + (e.merged ? e.merged.length : 0), 0);
const DATA = {
  events,
  groups,
  series: SERIES,
  etplot: ETPLOT,
  gloss: GLOSS,
  kb: KB,
  kprin: knowledge.principles || [],
  generic: GENERIC,
  meta: { nPolicy, nRisk, nExt, nMerged, latest: MAXD, builtAt: new Date().toISOString() },
};
const json = JSON.stringify(DATA).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const CHIP_KEYS = [['all', '全部'], ['policy', '政策会议'], ['risk', '外部冲击'], ['counter', '中国反制'], ['hedge', '国内对冲'], ['ease', '中美缓和'], ['海外/地缘', '海外/地缘'], ['公司业绩', '公司业绩'], ['行业热点', '行业热点']];

const PAGE_CSS = `
*{box-sizing:border-box}
:root{--bg:#0f1420;--bg2:#151d2c;--bg3:#1c2739;--line:#26334a;--fg:#e8eefc;--fg2:#9fb0cc;--fg3:#6b7d99;--acc:#5aaaff;--chipOnFg:#08111e;--up:#f23645;--down:#00b578;--dim:#6b7d99}
html[data-theme=light]{--bg:#f4f6fa;--bg2:#ffffff;--bg3:#eef2f8;--line:#d7e0ee;--fg:#16203a;--fg2:#42526e;--fg3:#6b7d99;--acc:#1f6feb;--chipOnFg:#ffffff;--up:#f23645;--down:#00b578;--dim:#7a8aa3}
body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1240px;margin:0 auto;padding:9px 12px 44px}
header h1{font-size:19px;margin:0 0 2px}
.sub{color:var(--fg3);font-size:12px;margin-bottom:7px}
.search input{width:100%;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg2);color:var(--fg);font-size:14px;outline:none}
.search input:focus{border-color:var(--acc)}
.chipwrap{display:flex;flex-wrap:wrap;gap:5px;margin:7px 0 8px}
.chip{padding:3px 9px;font-size:12px;border-radius:999px;border:1px solid var(--line);background:var(--bg3);color:var(--fg2);cursor:pointer;line-height:1.5}
.chip.on{background:var(--acc);color:var(--chipOnFg);border-color:transparent;font-weight:600}
main{display:block}
#listView{background:var(--bg2);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.year{padding:7px 12px 5px;font-size:12px;font-weight:700;color:var(--fg3);letter-spacing:.04em;background:var(--bg2)}
.ev{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-top:1px solid var(--line);cursor:pointer}
.ev:hover,.ev.on{background:var(--bg3)}
.dot{flex:0 0 auto;width:22px;height:22px;border-radius:7px;color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;margin-top:1px}
.evmain{flex:1;min-width:0}
.t1{font-size:13.5px;font-weight:600;line-height:1.4;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.t2{font-size:11.5px;color:var(--fg3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mx{flex:0 0 auto;text-align:right;font-size:11px;line-height:1.45;color:var(--fg2);font-variant-numeric:tabular-nums}
.mx i{display:block;font-style:normal;color:var(--fg3);font-size:10px}
.chev{color:var(--fg3);font-size:15px;align-self:center}
.up{color:var(--up)}.down{color:var(--down)}.na{color:var(--fg3)}
#detailView{min-width:0}
.backbtn{display:none}
.card{background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:9px 12px;margin-top:9px}
#detail>.card{padding:10px 12px}
.dtop{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.badge{display:inline-block;padding:1px 7px;border-radius:6px;font-size:11px;font-weight:600;color:#fff;line-height:1.6}
.lvl{font-size:11px;color:var(--fg2)}
.termbtn{margin-left:auto;background:var(--bg3);color:var(--acc);border:1px solid var(--line);border-radius:8px;padding:2px 8px;font-size:11.5px;cursor:pointer}
h2.dtitle{font-size:16.5px;margin:7px 0 3px;line-height:1.4}
.dwhen{font-size:11.5px;color:var(--fg3);margin-bottom:4px}
.sec{margin-top:10px}
h3{font-size:13px;margin:0 0 5px;font-weight:700}
.h3s{font-weight:400;color:var(--fg3);font-size:11px}
table{width:100%;border-collapse:collapse;font-size:12px}
th,td{padding:4px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--fg3);font-weight:600;font-size:11px}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
td i{display:block;font-style:normal;font-size:10px;color:var(--fg3)}
.blockquote{background:var(--bg3);border-left:3px solid var(--acc);border-radius:6px;padding:6px 9px;font-size:12px;margin-top:6px;color:var(--fg2);line-height:1.6}
.mini{font-size:11.5px;color:var(--fg3)}
.note{font-size:11px;color:var(--fg3);margin-top:4px;line-height:1.5}
.pending{color:var(--acc)}
.kv{font-size:12.5px;line-height:1.65;color:var(--fg);white-space:pre-wrap}
.body{font-size:12.5px;line-height:1.7;color:var(--fg)}
.body.clip{max-height:150px;overflow:hidden;position:relative}
.expand{display:inline-block;margin-top:3px;color:var(--acc);cursor:pointer;font-size:12px}
.term{color:var(--acc);border-bottom:1px dashed var(--acc);cursor:pointer}
.ag{margin:2px 0 0;padding-left:16px;font-size:12px}
.ag li{margin:2px 0}
.tags{display:flex;flex-wrap:wrap;gap:5px}
.tag{font-size:11px;padding:1px 6px;border-radius:5px;background:var(--bg3);color:var(--fg2)}
.sect{font-size:12px;font-weight:700;margin-bottom:4px}
.src{font-size:11.5px;color:var(--fg3);margin-top:9px}
.src a{color:var(--acc);text-decoration:none}
details>summary{cursor:pointer;list-style:none;outline:none}
details>summary::-webkit-details-marker{display:none}
.kbx>summary,.sumcard summary{font-size:13px;font-weight:700}
.kbx>summary:before,.sumcard summary:before{content:"▸ ";color:var(--acc)}
.kbx[open]>summary:before,.sumcard details[open] summary:before{content:"▾ "}
.kbrow{display:flex;gap:7px;font-size:12px;margin-top:6px}
.kbrow b{flex:0 0 66px;color:var(--fg2);font-weight:600}
.kbt{font-size:12px;font-weight:700;margin-top:6px;color:var(--fg2)}
.kbl{margin:2px 0 0;padding-left:16px;font-size:12px;color:var(--fg2)}
.kbl li{margin:2px 0;line-height:1.6}
.kbp{font-size:12px;color:var(--fg2);margin:6px 0 0;line-height:1.65}
#cM{display:block;width:100%;height:auto;max-height:190px}
.ev5leg{display:flex;gap:12px;flex-wrap:wrap;font-size:11px;color:var(--fg2);margin-bottom:2px}
.ev5l i{display:inline-block;width:9px;height:3px;border-radius:2px;margin-right:4px;vertical-align:middle}
.row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.row input[type=date],.row select{background:var(--bg2);border:1px solid var(--line);color:var(--fg);border-radius:8px;padding:5px 7px;font-size:12px}
.btn{background:var(--acc);color:var(--chipOnFg);border:0;border-radius:8px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer}
#sumTable{margin-top:6px}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.5);display:none;align-items:center;justify-content:center;z-index:50;padding:14px}
.modal.on{display:flex}
.mbox{background:var(--bg2);border:1px solid var(--line);border-radius:12px;max-width:560px;width:100%;max-height:82vh;overflow:auto;padding:12px 14px;position:relative}
.mbox .x{position:absolute;top:6px;right:9px;background:none;border:0;color:var(--fg3);font-size:20px;cursor:pointer}
.mbox h3{margin:0 0 6px;font-size:14px}
.term-item{padding:6px 0;border-bottom:1px solid var(--line)}
.term-item b{font-size:12.5px;color:var(--acc)}
.term-item p{margin:2px 0 0;font-size:12px;color:var(--fg2)}
.term-item.hi{background:var(--bg3)}
.empty{padding:16px 0;text-align:center;color:var(--fg3);font-size:12px}
@media(max-width:899px){
  main.showlist #detailView{display:none}
  main.showdetail #listView{display:none}
  main.showdetail .backbtn{display:inline-block;margin:0 0 7px;background:var(--bg3);border:1px solid var(--line);color:var(--fg2);border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer}
  body.detail header,body.detail .search,body.detail .chipwrap,body.detail .card.query,body.detail .sumcard{display:none}
  .wrap{padding:8px 9px 36px}
  .chip{padding:3px 8px}
}
@media(min-width:900px){
  main.showlist,main.showdetail{display:grid;grid-template-columns:390px 1fr;gap:10px;align-items:start}
  #listView{max-height:calc(100vh - 150px);overflow:auto;position:sticky;top:8px}
  .backbtn{display:none!important}
}
`;

const PAGE_JS = `
const EV=DATA.events, GR=DATA.groups, SERS=DATA.series, ETPLOT=DATA.etplot, GLOSS=DATA.gloss, KB=DATA.kb, KPRIN=DATA.kprin||[], GENERIC=DATA.generic;
const WINS=[['t0','T0'],['t3','T0+3'],['t10','T0+10'],['t20','T0+20']];
const SIDE_LABEL={risk:'外部冲击',counter:'中国反制',hedge:'国内对冲',ease:'中美缓和'};
const BADGE={risk:['外','外部冲击','#2b4a7d'],counter:['反','中国反制','#c05a1e'],hedge:['冲','国内对冲','#b3352f'],ease:['缓','中美缓和','#4a7c59'],policy:['会','政策会议','#6b4fa0'],'海外/地缘':['缘','海外/地缘','#a63d40'],'公司业绩':['绩','公司业绩','#2e6e8e'],'行业热点':['热','行业热点','#8a6a1f']};
const SYMNAME={sh:'上证指数',csi2000:'中证2000'};
const IDX={}; EV.forEach(e=>{IDX[e.id]=e;});
let f='all', curId=null, curTerms=[];
const HAB_KEY='astock.habit.v1';
let HAB={v:1,updatedAt:0,events:{}}, showHidden=false;
function loadHabit(){try{const j=JSON.parse(localStorage.getItem(HAB_KEY)||'null');if(j&&j.events)HAB=j;}catch(e){}}
function saveHabit(){HAB.updatedAt=Date.now();try{localStorage.setItem(HAB_KEY,JSON.stringify(HAB));}catch(e){}try{if(window.AstockNative&&AstockNative.save)AstockNative.save(JSON.stringify(HAB));}catch(e){}}
function habitOf(id){return HAB.events[id]||null;}
function hid(e){const h=habitOf(e.id);return !!(h&&(h.s==='done'||h.s==='drop'));}
function habitCounts(){let done=0,drop=0,useful=0;Object.keys(HAB.events).forEach(k=>{const s=HAB.events[k]&&HAB.events[k].s;if(s==='done')done++;else if(s==='drop')drop++;else if(s==='useful')useful++;});return{done:done,drop:drop,useful:useful,hide:done+drop};}
function redrawAfterHabit(){renderChips();renderList();if(curId&&document.body.classList.contains('detail')&&IDX[curId])document.getElementById('detail').innerHTML=detailCard(IDX[curId]);}
function setHabit(id,s){if(!IDX[id])return;const h=habitOf(id);if(h&&h.s===s)delete HAB.events[id];else HAB.events[id]={s:s,at:Date.now()};saveHabit();redrawAfterHabit();}
function toggleHidden(){showHidden=!showHidden;renderChips();renderList();window.scrollTo({top:0});}
window.__habitApply=function(json){try{const j=JSON.parse(json||'null');if(j&&j.events){HAB=j;try{localStorage.setItem(HAB_KEY,json);}catch(e){}redrawAfterHabit();}}catch(e){}};
loadHabit();
(function initTheme(){try{const t=localStorage.getItem('astock.theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t);else if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches)document.documentElement.setAttribute('data-theme','light');}catch(e){}})();
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmtRaw=(v,d)=>{if(v==null||!isFinite(v))return '—';return (v>0?'+':'')+Number(v).toFixed(d==null?2:d)+'%';};
const fmt=(v,d)=>{if(v==null||!isFinite(v))return '<span class="na">—</span>';const cls=v>0?'up':v<0?'down':'';return '<span class="'+cls+'">'+fmtRaw(v,d)+'</span>';};
function mainKey(e){return e.kind==='policy'?'policy':(e.kind==='external'?e.type:e.side);}
function mainLabel(e){return e.kind==='policy'?e.type:(e.kind==='external'?e.type:(SIDE_LABEL[e.side]||'外部冲击'));}
function hay(e){if(!e._h)e._h=[e.title,mainLabel(e),e.type||'',e.cat||'',(e.tags||[]).join(' '),e.summary||'',e.body||'',e.detail||'',e.risk&&e.risk.detail||'',(e.agenda||[]).join(' '),(e.measures||[]).join(' '),(e.phrases||[]).join(' ')].join(' ').toLowerCase();return e._h;}
function pass(e){
  if(f!=='all'){
    if(f==='policy'){if(e.kind!=='policy')return false;}
    else if(f==='risk'||f==='counter'||f==='hedge'||f==='ease'){if((e.sides||[]).indexOf(f)<0)return false;}
    else{if(e.kind!=='external'||e.type!==f)return false;}
  }
  const q=(document.getElementById('q').value||'').trim().toLowerCase();
  if(q&&hay(e).indexOf(q)<0)return false;
  if(hid(e)&&!showHidden)return false;
  return true;
}
function renderChips(){
  document.getElementById('chips').innerHTML=DATA.chips.map(c=>'<button class="chip'+(f===c[0]?' on':'')+'" onclick="setF(\\''+c[0]+'\\')">'+c[1]+'</button>').join('')+'<button class="chip'+(showHidden?' on':'')+'" onclick="toggleHidden()">已剔除 '+(habitCounts().hide)+'</button>';
}
function setF(k){f=k;renderChips();renderList();window.scrollTo({top:0});}
function renderList(){
  const arr=EV.filter(pass);
  const el=document.getElementById('list');
  if(!arr.length){el.innerHTML='<div class="empty">没有匹配的事件</div>';return;}
  let html='', lastY='';
  arr.forEach(e=>{
    const y=(e.date||e.t0||'').slice(0,4);
    if(y!==lastY){html+='<div class="year">'+esc(y)+'</div>';lastY=y;}
    const k=mainKey(e), bd=BADGE[k]||BADGE.policy;
    const sh=(e.calc&&e.calc.sh)||{};
    const mx='<i>T0 '+fmtRaw(sh.t0)+'</i><i>T0+3 '+fmtRaw(sh.t3)+'</i><i>T0+10 '+fmtRaw(sh.t10)+'</i><i>T0+20 '+fmtRaw(sh.t20)+'</i>';
    let t2=e.date;
    if(e.hm)t2+=' '+e.hm;
    t2+=' · '+mainLabel(e);
    if(e.kind==='policy'&&e.sides&&e.sides.length)t2+=' + '+e.sides.map(s=>SIDE_LABEL[s]).join('/');
    if(e.kind==='external')t2+=' · '+(e.origin==='manual'?'手工':'自动');
    if(e.pending)t2+=' · 待开盘';
    const hh=habitOf(e.id); if(hh&&hh.s==='useful')t2+=' · 有用';
    html+='<div class="ev'+(curId===e.id?' on':'')+'" onclick="pick(\\''+e.id+'\\')">'+
      '<div class="dot" style="background:'+bd[2]+'">'+bd[0]+'</div>'+
      '<div class="evmain"><div class="t1">'+esc(e.title)+'</div><div class="t2">'+esc(t2)+'</div></div>'+
      '<div class="mx">'+mx+'</div><span class="chev">›</span></div>';
  });
  el.innerHTML=html;
}
function termsOf(e){
  if(!e)return [];
  const hay=[e.title||'',e.body||'',e.summary||'',e.detail||'',e.risk&&e.risk.detail||'',(e.agenda||[]).join(' '),(e.measures||[]).join(' '),(e.phrases||[]).join(' '),(e.tags||[]).join(' ')].join(' ');
  const hits=[];
  Object.keys(GLOSS).forEach(k=>{if(k===e.type)return;const i=hay.indexOf(k);if(i>=0)hits.push([i,k]);});
  hits.sort((a,b)=>a[0]-b[0]);
  const out=[]; hits.forEach(x=>{if(out.indexOf(x[1])<0)out.push(x[1]);});
  if(e.type&&GLOSS[e.type]&&out.indexOf(e.type)<0)out.unshift(e.type);
  return out;
}
function linkTerms(txt,terms){
  const keys=(terms&&terms.length?terms:Object.keys(GLOSS)).slice().sort((a,b)=>b.length-a.length);
  let out=esc(txt);
  keys.forEach(k=>{const re=new RegExp(k.replace(/[.*+?^\${}()|[\\]\\\\]/g,'\\\\$&'),'g');out=out.replace(re,'<span class="term" onclick="showTerm(\\''+k+'\\')">'+k+'</span>');});
  return out;
}
function verdict(e,st){
  const a=(e.calc&&e.calc.sh)||{};
  const mine=WINS.map(([k,l])=>l+' '+(a[k]==null?'—':fmtRaw(a[k]))).join(' / ');
  const s=WINS.map(([k,l])=>{const z=st.sh[k];return l+' 同类中位 '+(z?fmtRaw(z.med):'—')+'（'+(z?z.n:0)+'起）';}).join('；');
  return '本次上证 '+mine+'；'+s+'。历史统计不代表未来。';
}
function kbBlock(kb){
  const klist=(t,arr)=>'<div class="kbt">'+t+'</div><ul class="kbl">'+(arr||[]).map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
  return '<details class="sec kbx"><summary>常识 · 这类事件怎么看</summary>'+
    '<div class="kbrow"><b>是什么</b><span>'+esc(kb.what)+'</span></div>'+
    '<div class="kbrow"><b>为什么值得看</b><span>'+esc(kb.why)+'</span></div>'+
    klist('可能利好（辩证看）',kb.bull)+klist('可能利空 / 风险',kb.bear)+klist('注意点',kb.watch)+
    (KPRIN.length?klist('通用原则',KPRIN):'')+'</details>';
}
function detailCard(e){
  const c=e.calc||{sh:{},csi2000:{}}, st=STAT[e.grp]||null;
  const k=mainKey(e), bd=BADGE[k]||BADGE.policy;
  let badges='<span class="badge" style="background:'+bd[2]+'">'+esc(mainLabel(e))+'</span>';
  if(e.kind==='policy'&&e.sides&&e.sides.length){
    e.sides.forEach(s=>{const b=BADGE[s];badges+=' <span class="badge" style="background:'+b[2]+'">'+b[1]+'</span>';});
    badges+=' <span class="lvl">合并原风险台账 '+esc((e.merged||[]).join('/'))+'</span>';
  }
  if(e.level)badges+=' <span class="lvl">'+esc(e.level+(e.levelName?' · '+e.levelName:''))+'</span>';
  if(e.kind==='external')badges+=' <span class="lvl">'+(e.origin==='manual'?'手工补录':'自动抓取')+(e.verified?' · 已核对来源':'')+'</span>';
  badges+='<button class="termbtn" id="termBtn" onclick="openGlossary()"'+(curTerms.length?'':' style="display:none"')+'>本事件名词（'+curTerms.length+'）</button>';
  let when=e.date+(e.hm?' '+e.hm+' 发布':' 发布');
  when+=e.pending?' · T0 待 '+e.t0+' 开盘（行情未出）':' · '+(e.afterClose?'盘后/休市 → 触发日 ':'盘中 → 触发日 ')+e.t0;
  let mRows='';
  [['sh','上证指数'],['csi2000','中证2000']].forEach(([sym,name])=>{
    const w=c[sym]||{};
    mRows+='<tr><td>'+name+'</td>'+WINS.map(([kk])=>'<td class="n">'+fmt(w[kk])+'</td>').join('')+'</tr>';
  });
  const meas='<div class="sec"><h3>本次实测 <span class="h3s">区间涨跌幅（T0+N 相对 T0 收盘累计）</span></h3><table><tr><th>指数</th>'+WINS.map(([kk,l])=>'<th class="n">'+l+'</th>').join('')+'</tr>'+mRows+'</table>'+
    (e.pending?'<div class="mini pending">T0（'+esc(e.t0)+'）尚未开盘，本次行情待补。</div>':'')+
    (e.amtChg!=null?'<div class="mini">两市成交额（vs 前一日）'+(e.amtChg>0?'+':'')+e.amtChg+'%</div>':'')+
    '<div class="note">T0＝触发日收盘相对前一交易日收盘；T0+N＝之后第 N 个交易日收盘相对 T0 收盘的累计涨跌；— 为未到期 / 无数据。中证2000 日线截至 '+esc((SERS.csi2000[SERS.csi2000.length-1]||[''])[0])+'。</div></div>';
  let chart='';
  const P=ETPLOT[e.t0];
  if(P&&P.s&&['sh','kc50','csi2000'].some(kk=>P.s[kk])){
    chart='<div class="sec"><h3>分时走势 <span class="h3s">T0 及前后一日的 5 分钟分时（每日归零）</span></h3><div class="ev5leg" id="cLeg"></div><svg id="cM" viewBox="0 0 360 150" preserveAspectRatio="xMidYMid meet"></svg><div class="mini" id="cMLab"></div></div>';
  }
  let sim='';
  if(st){
    let rows='';
    [['sh','上证指数'],['csi2000','中证2000']].forEach(([sym,name])=>{
      rows+='<tr><td>'+name+'</td>'+WINS.map(([kk])=>{const s=st[sym][kk];return '<td class="n">'+(s?'<b>'+fmtRaw(s.med)+'</b><i>'+Number(s.min).toFixed(2)+'~'+Number(s.max).toFixed(2)+'</i>':'<span class="na">—</span>')+'</td>';}).join('')+'</tr>';
    });
    sim='<div class="sec"><h3>同类历史 <span class="h3s">'+esc(e.grp)+' · '+st.n+' 起 · 中位（下为最差~最好）</span></h3><table><tr><th>指数</th>'+WINS.map(([kk,l])=>'<th class="n">'+l+'</th>').join('')+'</tr>'+rows+'</table><div class="blockquote">'+esc(verdict(e,st))+'</div></div>';
  }
  let kbHtml='';
  const kb=e.kind==='policy'?KB[e.type]:null;
  if(kb)kbHtml=kbBlock(kb);
  else{
    const g=GENERIC[e.kind==='external'?e.type:e.kind]||'';
    if(g)kbHtml='<details class="sec kbx"><summary>常识 · 怎么看这类事件</summary><p class="kbp">'+esc(g)+'</p></details>';
  }
  let content='';
  if(e.kind==='policy'){
    if(e.risk){
      const r=e.risk;
      content+='<div class="sec"><h3>风险台账归因 <span class="h3s">'+esc(SIDE_LABEL[r.side]||'')+' · '+esc(r.cat)+' · 强度'+esc(r.sev)+' · 置信'+esc(r.conf)+'</span></h3><div class="kv">'+esc(r.detail)+'</div>'+(r.title&&r.title!==e.title?'<div class="mini">台账标题：'+esc(r.title)+'</div>':'')+(r.resp?'<div class="sec"><h3>国内应对 <span class="h3s">'+esc(r.respDate+' '+r.respLevel)+'</span></h3><div class="kv">'+esc(r.resp)+'</div></div>':'')+'</div>';
    }
    if(e.body){
      const bodyHtml=linkTerms(e.body,curTerms), long=(e.body||'').length>240;
      content+='<div class="sec"><h3>通稿内容</h3><div class="body'+(long?' clip':'')+'" id="bodyBox">'+bodyHtml+'</div>'+(long?'<span class="expand" id="expBtn" onclick="toggleBody()">展开全文 ▾</span>':'')+'</div>';
    }
    const ag=(e.agenda||[]).map(x=>String(x||'').trim()).filter(x=>x.length>=6);
    if(ag.length)content+='<div class="sec"><h3>通稿要点 <span class="h3s">机器抽取，以全文为准</span></h3><ul class="ag">'+ag.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></div>';
    if((e.measures||[]).length||(e.phrases||[]).length){
      content+='<div class="sec">'+(e.measures&&e.measures.length?'<div class="sect">措施 / 提法</div><div class="tags">'+e.measures.map(x=>'<span class="tag">'+esc(x)+'</span>').join('')+'</div>':'')+(e.phrases&&e.phrases.length?'<div class="sect" style="margin-top:6px">新说法</div><div class="tags">'+e.phrases.map(x=>'<span class="tag">'+esc(x)+'</span>').join('')+'</div>':'')+'</div>';
    }
  } else if(e.kind==='risk'){
    if(e.detail)content+='<div class="sec"><h3>事件内容 <span class="h3s">'+esc(e.cat||'')+(e.actor?' · '+esc(e.actor):'')+' · 强度'+esc(e.sev||'')+' · 置信'+esc(e.conf||'')+'</span></h3><div class="kv">'+linkTerms(e.detail,curTerms)+'</div></div>';
    if(e.resp)content+='<div class="sec"><h3>国内应对 <span class="h3s">'+esc(e.respDate+' '+e.respLevel)+'</span></h3><div class="kv">'+esc(e.resp)+'</div></div>';
  } else {
    if(e.summary)content+='<div class="sec"><h3>事件内容</h3><div class="kv">'+linkTerms(e.summary,curTerms)+'</div></div>';
    const tagRow=(e.tags||[]).map(x=>'<span class="tag">'+esc(x)+'</span>').join('');
    if(tagRow||e.note)content+='<div class="sec"><div class="tags">'+tagRow+'</div>'+(e.note?'<div class="mini note">'+esc(e.note)+'</div>':'')+'</div>';
  }
  const link=e.url?' · <a href="'+esc(e.url)+'" target="_blank" rel="noopener">查看原文</a>':'';
  const hb=habitOf(e.id), hs=hb?hb.s:'';
  const habitBar='<div class="habit"><span class="hl">使用习惯</span>'+
    '<button class="hbtn'+(hs==='done'?' on':'')+'" onclick="setHabit(\\''+e.id+'\\',\\'done\\')">已触发 · 不再推</button>'+
    '<button class="hbtn'+(hs==='useful'?' on':'')+'" onclick="setHabit(\\''+e.id+'\\',\\'useful\\')">有用 · 多推</button>'+
    '<button class="hbtn'+(hs==='drop'?' on':'')+'" onclick="setHabit(\\''+e.id+'\\',\\'drop\\')">剔除</button>'+
    (hb?'<button class="hbtn" onclick="setHabit(\\''+e.id+'\\',\\''+hb.s+'\\')">恢复</button>':'')+'</div>';
  return '<div class="card">'+
    '<div class="dtop">'+badges+'</div>'+
    '<h2 class="dtitle">'+esc(e.title)+'</h2>'+
    '<div class="dwhen">'+esc(when)+'</div>'+
    habitBar+
    meas+chart+sim+
    (content?'<div class="card" style="margin:8px 0 0;background:var(--bg2)">'+content+'</div>':'')+
    kbHtml+
    '<div class="src">来源：'+esc(e.sourceText||'')+link+'</div>'+
    '</div>';
}
function pick(id){
  const e=IDX[id]; if(!e)return;
  curId=id; curTerms=termsOf(e);
  document.getElementById('detail').innerHTML=detailCard(e);
  const main=document.getElementById('main');
  main.className='showdetail';
  document.body.classList.add('detail');
  drawCharts(e);
  renderList();
  window.scrollTo({top:0});
}
function back(){
  const main=document.getElementById('main');
  main.className='showlist';
  document.body.classList.remove('detail');
  window.scrollTo({top:0});
}
function toggleBody(){
  const b=document.getElementById('bodyBox'); if(!b)return;
  b.classList.toggle('clip');
  document.getElementById('expBtn').textContent=b.classList.contains('clip')?'展开全文 ▾':'收起 ▴';
}
function evtMark(e){
  if(!e||!e.hm)return null;
  const hm=String(e.hm).split(':');
  const t=(+hm[0])*60+(+hm[1]||0);
  if(e.date!==e.t0||t>=900)return {min:0,lab:e.hm+' 盘后 → 09:30',text:'事件 '+e.date+' '+e.hm+' 盘后发布 → 标记在 T0 开盘 09:30'};
  if(t<570)return {min:0,lab:e.hm+' 盘前 → 09:30',text:'事件 '+e.date+' '+e.hm+' 盘前发布 → 标记在 09:30 开盘'};
  if(t<690)return {min:t-570,lab:e.hm+' 盘中',text:'事件 '+e.hm+' 盘中发布 → 标记在 '+e.hm};
  if(t<780)return {min:120,lab:e.hm+' 午休 → 13:00',text:'事件 '+e.hm+' 午间休市发布 → 标记在 13:00 开盘第一秒'};
  return {min:120+(t-780),lab:e.hm+' 盘中',text:'事件 '+e.hm+' 盘中发布 → 标记在 '+e.hm};
}
const SCOL={sh:'var(--fg)',kc50:'#f5c542',csi2000:'#4c9aff'};
const SNAME={sh:'上证指数',kc50:'科创50',csi2000:'中证2000'};
function drawCharts(e){
  const el=document.getElementById('cM'), lab=document.getElementById('cMLab'), leg=document.getElementById('cLeg');
  if(!el||!e)return;
  const P=ETPLOT[e.t0];
  const keys=P&&P.s?['sh','kc50','csi2000'].filter(k=>P.s[k]):[];
  if(!keys.length)return;
  const W=360,H=150,L=34,R=4,T=14,B=20, nd=P.days.length, segW=(W-L-R)/nd;
  const xOf=(di,j)=>L+segW*(di+(j<24?(j+1)*5:120+(j-23)*5)/240);
  let mx=0.3;
  keys.forEach(k=>P.s[k].forEach(v=>{if(v!=null)mx=Math.max(mx,Math.abs(v));}));
  mx=Math.ceil(mx*1.15*10)/10;
  const yOf=v=>T+(mx-v)/(2*mx)*(H-T-B);
  let s='';
  for(let di=0;di<nd;di++){
    if(di===P.t)s+='<rect x="'+(L+segW*di).toFixed(1)+'" y="'+T+'" width="'+segW.toFixed(1)+'" height="'+(H-T-B)+'" fill="var(--acc)" opacity="0.06"/>';
    s+='<line x1="'+(L+segW*di).toFixed(1)+'" y1="'+T+'" x2="'+(L+segW*di).toFixed(1)+'" y2="'+(H-B)+'" stroke="var(--line)" opacity="0.7"/>';
    const dl=(di===P.t?'当日 ':di<P.t?'前日 ':'后日 ')+P.days[di].slice(5);
    s+='<text x="'+(L+segW*(di+0.5)).toFixed(1)+'" y="'+(H-6)+'" fill="'+(di===P.t?'var(--acc)':'var(--dim)')+'" font-size="8.5" text-anchor="middle">'+dl+'</text>';
  }
  s+='<line x1="'+L+'" y1="'+yOf(0).toFixed(1)+'" x2="'+(W-R)+'" y2="'+yOf(0).toFixed(1)+'" stroke="var(--line)" stroke-dasharray="3 3"/>';
  s+='<text x="'+(L-4)+'" y="'+(T+2)+'" fill="var(--dim)" font-size="8.5" text-anchor="end">+'+mx.toFixed(1)+'%</text>';
  s+='<text x="'+(L-4)+'" y="'+(yOf(0)+3).toFixed(1)+'" fill="var(--dim)" font-size="8.5" text-anchor="end">0</text>';
  s+='<text x="'+(L-4)+'" y="'+(H-B+2)+'" fill="var(--dim)" font-size="8.5" text-anchor="end">-'+mx.toFixed(1)+'%</text>';
  keys.forEach(k=>{
    const v=P.s[k]; let d='',pen=false;
    for(let di=0;di<nd;di++){
      pen=false;
      for(let j=0;j<48;j++){
        const val=v[di*48+j];
        if(val==null){pen=false;continue;}
        d+=(pen?'L':'M')+xOf(di,j).toFixed(1)+' '+yOf(val).toFixed(1);
        pen=true;
      }
    }
    s+='<path d="'+d+'" fill="none" stroke="'+SCOL[k]+'" stroke-width="1.25" stroke-linejoin="round"/>';
  });
  const mk=evtMark(e);
  if(mk){
    const xx=L+segW*(P.t+mk.min/240);
    const slot=mk.min<120?Math.max(0,Math.min(23,Math.round(mk.min/5)-1)):Math.min(47,24+Math.max(0,Math.min(23,Math.round((mk.min-120)/5)-1)));
    const base=P.s.sh||P.s[keys[0]];
    const yv=base[P.t*48+slot];
    s+='<line x1="'+xx.toFixed(1)+'" y1="'+T+'" x2="'+xx.toFixed(1)+'" y2="'+(H-B)+'" stroke="var(--up)" stroke-width="1" stroke-dasharray="2 2"/>';
    if(yv!=null)s+='<circle cx="'+xx.toFixed(1)+'" cy="'+yOf(yv).toFixed(1)+'" r="2.6" fill="var(--up)"/>';
    const anc=xx>W*0.62?'end':'start', tx=xx+(anc==='end'?-4:4);
    s+='<text x="'+tx.toFixed(1)+'" y="'+(T-4)+'" fill="var(--up)" font-size="9" text-anchor="'+anc+'">'+mk.lab+'</text>';
  }
  el.innerHTML=s;
  if(leg)leg.innerHTML=keys.map(k=>'<span class="ev5l"><i style="background:'+SCOL[k]+'"></i>'+SNAME[k]+'</span>').join('');
  if(lab)lab.textContent='T0 及前后一日的 5 分钟分时（'+P.days.join(' / ')+'，每日自行归零：各日首点 = 0%）'+(mk?' · '+mk.text:(e.hm?'':' · 无发布时刻，未打时间标记'));
}
function openGlossary(term){
  const keys=term&&GLOSS[term]?[term]:curTerms.slice();
  document.getElementById('glossTitle').textContent='本事件出现的名词（'+keys.length+' 个）';
  document.getElementById('glossList').innerHTML=keys.map(k=>'<div class="term-item'+(term===k?' hi':'')+'"><b>'+esc(k)+'</b><p>'+esc(GLOSS[k]||'')+'</p></div>').join('')||'<div class="mini">本事件没有可解释的名词</div>';
  document.getElementById('modal').classList.add('on');
}
function closeGlossary(){document.getElementById('modal').classList.remove('on');}
window.__astockBackPage=function(){
  var main=document.getElementById('main');
  if(main && main.className.indexOf('showdetail')>=0){back();return true;}
  var md=document.getElementById('modal');
  if(md && md.classList.contains('on')){closeGlossary();return true;}
  return false;
};
function showTerm(k){if(!GLOSS[k])return;if(curTerms.indexOf(k)<0)return;openGlossary(k);}
function renderSum(){
  document.getElementById('sumTable').innerHTML='<table><tr><th>类型</th><th class="n">次数</th>'+WINS.map(([k,l])=>'<th class="n">'+l+'</th>').join('')+'</tr>'+GR.map(g=>'<tr><td>'+esc(g.label)+'</td><td class="n">'+g.n+'</td>'+WINS.map(([k])=>{const s=g.stats.sh[k];return '<td class="n">'+(s?fmt(s.mean):'<span class="na">—</span>')+'</td>';}).join('')+'</tr>').join('')+'</table>';
}
function calcBars(bars,iso){
  let i=-1;
  for(let j=0;j<bars.length;j++){if(bars[j][0]>=iso){i=j;break;}}
  if(i<=0)return null;
  const w={t0:null,t3:null,t10:null,t20:null};
  w.t0=(bars[i][1]/bars[i-1][1]-1)*100;
  WINS.slice(1).forEach(([k],n)=>{const steps=[3,10,20][n];if(i+steps<bars.length)w[k]=(bars[i+steps][1]/bars[i][1]-1)*100;});
  return {date:bars[i][0],calc:w};
}
function calcDate(iso){return {sh:calcBars(SERS.sh,iso),csi2000:calcBars(SERS.csi2000,iso)};}
(function init(){
  const statEl=document.getElementById('stat');
  statEl.innerHTML='共 '+EV.length+' 起 · 政策 '+DATA.meta.nPolicy+' / 风险台账 '+DATA.meta.nRisk+' / 外部 '+DATA.meta.nExt+' · 合并重复 '+DATA.meta.nMerged+' 条 · 数据至 '+DATA.meta.latest;
  document.getElementById('cs').innerHTML=GR.map(g=>'<option value="'+esc(g.key)+'">'+esc(g.label)+'（'+g.n+'）</option>').join('');
  document.getElementById('cd').value=SERS.sh[SERS.sh.length-1][0];
  document.getElementById('chips').innerHTML='';
  loadHabit();
  f='all'; renderChips(); renderSum(); renderList();
  document.getElementById('q').oninput=renderList;
  document.getElementById('go').onclick=function(){
    const iso=document.getElementById('cd').value, out=document.getElementById('cres');
    if(!iso){out.innerHTML='<div class="mini">请选择日期</div>';return;}
    const r=calcDate(iso), g=GR.find(x=>x.key===document.getElementById('cs').value);
    if(!r.sh){out.innerHTML='<div class="mini">该日期晚于日线数据（最新 '+SERS.sh[SERS.sh.length-1][0]+'）</div>';return;}
    let html='<div class="mini">触发日 T0 = '+r.sh.date+'（输入 '+esc(iso)+'）</div><table><tr><th>指数</th>'+WINS.map(([k,l])=>'<th class="n">'+l+'</th>').join('')+'</tr>';
    ['sh','csi2000'].forEach(sym=>{
      const o=r[sym];
      html+='<tr><td>'+SYMNAME[sym]+'</td>'+WINS.map(([k])=>{const w=o?o.calc[k]:null;return '<td class="n">'+fmt(w)+'</td>';}).join('')+'</tr>';
    });
    html+='</table>';
    if(g)html+='<div class="mini">同类「'+esc(g.label)+'」中位（'+g.n+' 起）：'+WINS.map(([k,l])=>{const s=g.stats.sh[k];return l+' '+(s?fmtRaw(s.med):'—');}).join(' · ')+'</div>';
    out.innerHTML=html;
  };
  if(EV.length){pick(EV[0].id);back();}
})();
`;

const CHIP_JSON = JSON.stringify(CHIP_KEYS);
const DATA_JS = 'const DATA=' + json + ';DATA.chips=' + CHIP_JSON + ';const STAT=(function(){const o={};DATA.groups.forEach(g=>{o[g.key]={n:g.n,sh:g.stats.sh,csi2000:g.stats.csi2000};});return o;})();';

const HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>A股事件速查卡</title>
<style>${PAGE_CSS}.habit{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 2px;align-items:center}.habit .hl{font-size:11px;color:var(--dim)}.hbtn{font:inherit;font-size:12px;padding:5px 10px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--fg2);min-height:36px}.hbtn.on{border-color:var(--acc);color:var(--acc);background:rgba(90,170,255,.12);font-weight:700}</style>
</head>
<body>
<div class="wrap">
<header><h1>A股事件速查卡</h1><div class="sub" id="stat"></div></header>
<div class="search"><input id="q" placeholder="搜关键词：政治局 / 关税 / OpenAI / 稀土" autocomplete="off"></div>
<div class="chipwrap"><div class="chips" id="chips"></div></div>
<main id="main" class="showlist">
<section id="listView"><div class="list" id="list"></div></section>
<section id="detailView"><button class="backbtn" id="back" onclick="back()">← 返回列表</button><div id="detail"></div></section>
</main>
<div class="card sumcard"><details><summary>按类型汇总 <span class="h3s">T0 / T0+3 / T0+10 / T0+20 · 上证均值（%）</span></summary><div id="sumTable"></div></details></div>
<div class="card query">
<div class="sect">自己查一个日期</div>
<div class="row"><input type="date" id="cd"><select id="cs"></select><button class="btn" id="go">算一下</button></div>
<div id="cres"></div>
<div class="note">日期为事件日：若休市或盘后，触发日 T0 顺延至下一交易日；T0＝触发日相对前一交易日收盘，T0+N＝之后第 N 个交易日相对 T0 收盘的累计涨跌。数据：腾讯日线（不复权）。</div>
</div>
</div>
<div class="modal" id="modal" onclick="if(event.target===this)closeGlossary()"><div class="mbox"><button class="x" onclick="closeGlossary()">×</button><h3 id="glossTitle"></h3><div id="glossList"></div></div></div>
<script>${DATA_JS}
${PAGE_JS}
</script>
</body>
</html>
`;

const OUT = join(HERE, 'shock-card.html');
writeFileSync(OUT, HTML, 'utf8');
injectHide(OUT);
const sz = Buffer.byteLength(readFileSync(OUT));
const appCard = resolve(HERE, '..', 'astock-app', 'assets', 'card.html');
if (existsSync(dirname(appCard))) {
  try { copyFileSync(OUT, appCard); console.log('已复制到 ' + appCard); } catch (e) { console.warn('! 复制失败：' + e.message); }
}
console.log('✅ shock-card.html 已生成：' + sz + ' bytes；事件 ' + events.length + ' 起（政策 ' + nPolicy + '，风险台账 ' + nRisk + '，外部 ' + nExt + '，合并重复 ' + nMerged + '）');
console.log('   政策类型：' + [...new Set(events.filter((e) => e.kind === 'policy').map((e) => e.type))].join(' / '));
console.log('   外部类型：' + [...new Set(events.filter((e) => e.kind === 'external').map((e) => e.type))].join(' / '));
