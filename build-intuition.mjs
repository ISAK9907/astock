// 第 5 个页面「盘感」· 寒武纪 688256：相似分时检索 + MACD 状态诊断 + 经典案例库
// 输入 intuition-m5.json → 输出 intuition.html（自包含）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';

const D = JSON.parse(readFileSync('intuition-m5.json', 'utf8'));
const days = D.days.map((x) => ({ d: x.d, prev: x.prev, y: x.y, v: x.v }));
const DATA = { code: D.code, name: D.name, times: D.times, generatedAt: D.generatedAt, days };

// ---------- 1 分钟口径 MACD（与同花顺分时 MACD 同口径：1 分钟收盘价、每日重置、EMA 以首值为种子） ----------
const M1 = existsSync('intuition-m1.json') ? JSON.parse(readFileSync('intuition-m1.json', 'utf8')) : { days: {} };
const emaArr = (xs, n) => { const k = 2 / (n + 1); let e = xs[0]; return xs.map((x, i) => { if (i) e = e + k * (x - e); return e; }); };
function macdFromMinute(cl) {
  const e12 = emaArr(cl, 12), e26 = emaArr(cl, 26);
  const dif = e12.map((v, i) => v - e26[i]);
  const dea = emaArr(dif, 9);
  return { dif, dea, h: dif.map((v, i) => 2 * (v - dea[i])) };
}
function interpMinute(y, prev) {
  const out = [];
  for (let i = 0; i < 48; i++) { const p0 = i === 0 ? 0 : y[i - 1]; for (let j = 1; j <= 5; j++) out.push(prev * (1 + (p0 + (y[i] - p0) * j / 5) / 100)); }
  return out;
}
for (const d of days) {
  const real = M1.days && M1.days[d.d];
  let m, idxs = [];
  if (real && real.c && real.c.length >= 200 && real.t) {
    m = macdFromMinute(real.c);
    for (const slot of D.times) { let j = 0; for (let q = 0; q < real.t.length; q++) { if (real.t[q] <= slot) j = q; else break; } idxs.push(j); }
  } else {
    const cl = interpMinute(d.y, d.prev);
    m = macdFromMinute(cl);
    for (let i = 0; i < 48; i++) idxs.push(5 * i + 4);
  }
  d.df = idxs.map((j) => +m.dif[j].toFixed(2));
  d.de = idxs.map((j) => +m.dea[j].toFixed(2));
  d.h = idxs.map((j) => +m.h[j].toFixed(2));
  d.m1 = real ? (real.src || 'real') : 'interp';
  let mmx = 1e-6, hmx = 1e-6;
  for (let j = 0; j < m.h.length; j++) { mmx = Math.max(mmx, Math.abs(m.dif[j]), Math.abs(m.dea[j]), Math.abs(m.h[j])); hmx = Math.max(hmx, Math.abs(m.h[j])); }
  d.msc = +mmx.toFixed(2);
  d.hmx = +hmx.toFixed(2);
}
console.log('MACD days real:', days.filter((d) => d.m1 !== 'interp').length, 'interp:', days.filter((d) => d.m1 === 'interp').length);

// ---------- 经典案例（从 113 天里挑出图最清楚的 8 个；k 为触发时点） ----------
const CASES = [
  {
    d: '20261127', k: 6, name: '底背离后反弹',
    desc: '10:05 回落到日内低点 +0.37%，此时 1 分钟绿柱连续缩短（−3.22 → −2.44 → −1.38），下一根 DIF 上穿 DEA、柱翻红；随后一路走高，收盘 +18.68%。',
    lesson: '动能先于价格见底：价格新低但 DIF 不新低时，等放量、站回均价线再确认。',
  },
  {
    d: '20260710', k: 11, name: '顶背离后回落',
    desc: '10:30 冲到 +1.96% 的全天最高，DIF 到 7.60 后见顶、红柱 4.76 随即转绿（−2.76），死叉；之后单边下跌，收盘 −8.79%。',
    lesson: '价格新高、DIF 不新高 = 顶背离；冲高不放量，要防回落。',
  },
  {
    d: '20261109', k: 31, name: '放量滞涨',
    desc: '13:35–13:40 两根巨量（68 万、55 万股）把价格推到 +8.61% 全天最高，随后一根就回落到 7.22，放量滞涨；收盘 +6.02%。',
    lesson: '量大而价不动，比「量大价涨」更值得警惕。',
  },
  {
    d: '20261104', k: 18, name: '缩量止跌',
    desc: '11:05 价格在 0% 附近不再新低（+0.05%），成交量从 9~10 万股缩到 6.3 万股；随后 DIF 上穿 DEA，午后放量拉升，收盘 +10.38%。',
    lesson: '跌不动 + 缩量 = 抛压出尽的第一信号；等放量上涨确认。',
  },
  {
    d: '20260713', k: 12, name: '倒 V · 冲高回落',
    desc: '早盘 10:35 冲到 +6.81% 的全天最高，DIF 9.94 见顶，下一根掉到 6.18、价格跌 1.1 个点；跌破均价后一路阴跌，收盘 −0.71%。',
    lesson: '早盘急拉后跌破均价线且量缩，容易走成单边阴跌。',
  },
  {
    d: '20261023', k: 21, name: 'V 型反包',
    desc: '11:20 跌到 −5.59% 的日内低点，随后连续反包站回均价线，收盘 +5.46%（从最低拉起 11 个点）。',
    lesson: '早盘跌得越快越深，若午后能放量站回均价线，反抽力度也越大。',
  },
  {
    d: '20260720', k: 42, name: '尾盘偷袭',
    desc: '14:35 之后最后 3 根 5 分钟线放量（46~56 万股）把价格从 −1.06% 拉到 +1.55% 收盘。',
    lesson: '尾盘突袭多为隔日情绪，次日开盘要看是否延续。',
  },
  {
    d: '20261210', k: 16, name: '脉冲量诱多',
    desc: '10:55 一根巨量 80.6 万股（前一根 52 万）把价格拉到 +3.66% 全天最高，随后缩量回落，收盘 −1.41%。',
    lesson: '单根脉冲量不持续，往往是拉高出货；要看后面 2-3 根量能不能跟上。',
  },
];
const KLINE = existsSync('intuition-kline.json') ? (JSON.parse(readFileSync('intuition-kline.json', 'utf8')).bars || []) : [];
const casesIdx = CASES.map((c) => ({ ...c, i: days.findIndex((x) => x.d === c.d) }));

const CASE_SUM = {
  '底背离后反弹': '早盘 10:05 探至当日低点 +0.37%，1 分钟绿柱持续缩短后翻红（DIF 上穿 DEA），随后一路走高，收盘 +18.68% 收在全天最高。',
  '顶背离后回落': '10:30 冲至 +1.96% 全天最高，DIF 7.60 见顶、红柱 4.74 转绿（−2.76）死叉，随后单边下跌，收盘 −8.79% 收在最低。',
  '放量滞涨': '13:35–13:40 两根巨量（68 万 / 55 万股）把价格推到 +8.61% 全天最高，随后回落到 7.22，收盘 +6.02%。',
  '缩量止跌': '11:05 价格在 0% 附近不再新低（+0.05%），成交缩到 6.3 万股，随后 DIF 金叉、午后放量拉升，收盘 +10.38%。',
  '倒 V · 冲高回落': '10:35 冲高 +6.81% 见全天最高，DIF 9.94 见顶后掉到 6.18，跌破均价线阴跌，收盘 −0.71%。',
  'V 型反包': '11:20 探至 −5.59% 的日内低点，随后连续反包站回均价线，收盘 +5.46%，从最低拉起 11 个百分点。',
  '尾盘偷袭': '14:35 后最后 3 根 5 分钟线放量（46~56 万股），把价格从 −1.06% 拉到 +1.55% 收盘。',
  '脉冲量诱多': '10:55 一根 80.6 万股巨量把价格拉到 +3.66% 全天最高，随后缩量回落，收盘 −1.41%。',
};
casesIdx.forEach((c) => { c.sum = CASE_SUM[c.name] || c.desc; });

for (const c of casesIdx) if (c.i < 0) throw new Error('case day not found: ' + c.d);

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>盘感 · 寒武纪</title>
<style>
:root{--bg:#0b1018;--card:#151d2c;--line:#26324a;--fg:#e6ecf6;--fg2:#9fb0c8;--fg3:#6b7c96;--red:#ff5a5a;--green:#22c55e;--blue:#5aaaff;--amber:#ffb020;--purple:#c084fc}
html[data-theme=light]{--bg:#f4f6fb;--card:#ffffff;--line:#dfe6f2;--fg:#0f1a2b;--fg2:#5a6b82;--fg3:#8a9ab0;--red:#d64545;--green:#1f9d55;--blue:#2463c9;--amber:#b97000;--purple:#7c3aed}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;-webkit-text-size-adjust:100%}
.wrap{max-width:980px;margin:0 auto;padding:10px 12px 40px}
h1{font-size:20px;margin:2px 0 2px;letter-spacing:.3px}
.sub{color:var(--fg3);font-size:12px;margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 10px;margin-bottom:10px}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
select,input[type=range]{accent-color:var(--blue)}
select{background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:5px 8px;font-size:13px}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;line-height:1.5}
.b-opp{background:rgba(34,197,94,.15);color:var(--green);border:1px solid rgba(34,197,94,.4)}
.b-risk{background:rgba(255,90,90,.15);color:var(--red);border:1px solid rgba(255,90,90,.4)}
.b-neu{background:rgba(159,176,200,.12);color:var(--fg2);border:1px solid var(--line)}
.state-title{font-size:16px;font-weight:700;margin:8px 0 4px}
.up{color:#ff5a5a}.dn{color:#22c55e}
#stateCard{height:252px;overflow-y:auto;overflow-x:hidden}
#simhint{display:block;height:36px;overflow:hidden;line-height:18px;font-size:12px;color:var(--fg3);margin:0 0 2px}
#simSummary{height:50px;overflow:hidden}
#nowMark{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.state-what{font-size:14px;line-height:1.7;color:var(--fg)}
.state-why{font-size:13px;line-height:1.75;color:var(--fg2);margin-top:6px;padding-left:9px;border-left:2px solid var(--line)}
.state-more{font-size:12.5px;line-height:1.7;color:var(--fg3);margin-top:6px}
.muted{color:var(--fg3);font-size:12px}
.chart-box{position:relative;margin-top:8px}
svg{display:block;width:100%;height:auto}
.legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--fg2);margin:4px 0 0}
.legend i{display:inline-block;width:14px;height:0;border-top:2px solid;vertical-align:middle;margin-right:4px}
.legend i.dash{border-top-style:dashed}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:7px 4px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}
th{color:var(--fg3);font-weight:500;font-size:12px}
td:first-child,th:first-child{text-align:left}
.pos{color:var(--red)} .neg{color:var(--green)}
.summary{font-size:13.5px;line-height:1.7;margin:8px 0 2px}
.summary b{font-size:15px}
.cases{display:grid;grid-template-columns:1fr;gap:10px;margin-top:8px}
.case-sum{margin:8px 0 2px;padding:8px 10px;background:var(--bg);border-left:3px solid var(--amber);border-radius:5px;font-size:13px;line-height:1.7}
.sheet .clb2{font-size:11px;color:var(--fg3);margin:10px 0 2px}
.sheet svg{width:100%;height:auto;display:block}
.case{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px;cursor:pointer}
.case:active{opacity:.75}
.case .nm{font-size:13px;font-weight:700}
.case .dt{font-size:11.5px;color:var(--fg3);margin-top:2px}
.case svg{margin:6px 0 2px}
.case .res{font-size:12px;color:var(--fg2)}
.case .clb{font-size:10px;color:var(--fg3);margin:-2px 0 2px}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;z-index:50;align-items:flex-end;justify-content:center}
.modal.on{display:flex}
.sheet{background:var(--card);border-top-left-radius:16px;border-top-right-radius:16px;width:100%;max-width:640px;max-height:88vh;overflow:auto;padding:14px 14px 22px}
.sheet h3{margin:0 0 4px;font-size:17px}
.sheet .close{float:right;background:var(--bg);border:1px solid var(--line);color:var(--fg2);border-radius:8px;padding:3px 10px;font-size:13px}
.dict details{margin:6px 0;font-size:13.5px;line-height:1.7}
.dict summary{font-weight:600;color:var(--fg)}
.term{border-bottom:1px dotted var(--fg3);cursor:pointer;color:var(--fg)}
.hr{height:1px;background:var(--line);margin:8px 0}
.note{font-size:12px;color:var(--fg3);line-height:1.6}
</style>
</head>
<body>
<div class="wrap">
  <div class="row" style="justify-content:space-between">
    <div>
      <h1>盘感 · 寒武纪 <span style="font-size:13px;color:var(--fg3);font-weight:400">688256</span></h1>
      <div class="sub mhelp" id="subline">5 分钟 · 相似分时回看 · 1 分钟 MACD · 经典案例<span id="liveTag"></span></div>
    </div>
    <div class="row">
      <select id="daySel" title="选择日期"></select>
    </div>
  </div>

  <div class="card" id="stateCard">
    <div class="row" style="justify-content:space-between">
      <div class="row" id="stateHead"></div>
      <div class="muted" id="timeLabel"></div>
    </div>
    <div class="state-title" id="stateTitle"></div>
    <div class="state-what" id="stateWhat"></div>
    <div class="state-why" id="stateWhy"></div>
    <div class="state-more" id="stateMore"></div>
  </div>

  <div class="card" id="todayCard">
    <div style="font-size:15px;font-weight:700">今日走势总结 <span class="muted mhelp" style="font-weight:400;font-size:12px">（数据说话 · 自动生成，不构成预测）</span></div>
    <div id="todaySum" style="font-size:13px;line-height:1.75;margin-top:4px"></div>
  </div>

  <div class="card">
    <div class="row" style="justify-content:space-between">
      <div style="font-size:15px;font-weight:700">分时 · 相似历史日的「之后」</div>
      <div class="row"><span class="muted">时点</span><input id="kSlider" type="range" min="1" max="47" value="47" step="1" style="width:150px"><span id="kText" class="muted" style="min-width:42px;text-align:right"></span></div>
    </div>
    <div id="simhint"></div>
    <div class="chart-box" id="mainChart"></div>
    <div class="legend"><span><i style="border-color:var(--blue)"></i>当日分时</span><span><i style="border-color:var(--amber);border-top-style:dashed"></i><span id="legendDash">相似日的之后（5 条 · 虚线）</span></span><span class="muted" id="nowMark"></span></div>
    <div class="hr"></div>
    <div style="font-size:13px;font-weight:600;margin-bottom:2px">MACD(12,26,9) · 1 分钟（每日重置 · 同花顺口径）</div>
    <div class="chart-box" id="macdChart"></div>
    <div class="legend"><span><i style="border-color:var(--amber)"></i>DIF</span><span><i style="border-color:var(--purple)"></i>DEA</span><span class="muted mhelp">柱：红=多/绿=空</span></div>
    <div class="hr"></div>
    <div style="font-size:13px;font-weight:600;margin-bottom:2px">成交量</div>
    <div class="chart-box" id="volChart"></div>
  </div>

  <div class="card">
    <div style="font-size:15px;font-weight:700">这些相似日之后怎么走 <span class="muted mhelp" style="font-weight:400;font-size:12px">（取时点之前最像的 5 天）</span></div>
    <div class="summary" id="simSummary"></div>
    <table>
      <thead><tr><th>日期</th><th id="simTh1">之后到收盘</th><th>期间最高</th><th>期间最低</th><th>收盘位置</th></tr></thead>
      <tbody id="simRows"></tbody>
    </table>
  </div>

  <div class="card">
    <div style="font-size:15px;font-weight:700">经典案例 <span class="muted mhelp" style="font-weight:400;font-size:12px">（历史回放 · 分时 + 1 分钟 MACD；点开看该案例的总结、分时、日K 与 MACD）</span></div>
    <div class="cases" id="caseGrid"></div>
  </div>

  <div class="card dict">
    <div style="font-size:15px;font-weight:700;margin-bottom:4px">词典</div>
    <details><summary>MACD 到底在算什么？</summary>MACD 用两条均线的差看动能：<b>DIF = EMA(12) − EMA(26)</b>（短均线减小均线），<b>DEA = EMA(DIF, 9)</b> 是 DIF 的平滑，<b>柱 = 2×(DIF−DEA)</b>。在 1 分钟图上（与同花顺分时 MACD 同口径，每日重置），它衡量的是「这一小时里涨/跌的速度」。<br>价格由最新成交价决定，所以常常<b>先动</b>；均线滞后，所以 DIF 后动——但一旦价格「跌速变慢」，短均线就跟着变平，DIF 会先于价格拐头。</details>
    <details><summary>底背离 / 顶背离</summary><b>底背离</b>：价格创新低，但 DIF 不创新低（绿柱缩短）。意思：下跌动能在变弱，但买盘还没进来，所以价格还在被少量卖单压低。确认信号是放量 + 站回均价线 + DIF 上穿 DEA。<br><b>顶背离</b>：价格创新高、DIF 不新高（红柱缩短），上涨在变慢，警惕回落。</details>
    <details><summary>金叉 / 死叉 / 零轴</summary>DIF 上穿 DEA = 金叉（柱翻红），下穿 = 死叉（柱翻绿）。零轴以上金叉通常是强势中的二次进攻；零轴以下的金叉多是弱反弹，「反弹不是反转」。</details>
    <details><summary>均价线 / 放量滞涨 / 缩量止跌 / 脉冲量</summary><b>均价线</b>（VWAP）：当天累计成交额 ÷ 累计成交量，分时上的「多空成本线」。<br><b>放量滞涨</b>：量大但价格不涨，有人在卖。<br><b>缩量止跌</b>：量缩、价不再创新低，抛压衰竭。<br><b>脉冲量</b>：单根巨量拉一下、后面量跟不上，多为诱多。</details>
  </div>
  <div class="note">口径：5 分钟 K 线（09:35–11:30、13:05–15:00 共 48 根），涨跌幅相对昨收；MACD 按 1 分钟收盘价、每日重置（同花顺分时 MACD 口径），最近几天用真实 1 分钟数据、更早的日子由 5 分钟收盘插值近似；相似日是「时点之前走势最接近的 5 个历史交易日」，用它们的「之后」做参考。历史相似不代表未来会重演；样本 113 天，仅供参考，不构成投资建议。</div>
</div>

<div class="modal" id="modal"><div class="sheet" id="sheet"></div></div>

<script>
const DATA = ${JSON.stringify(DATA)};
const CASES = ${JSON.stringify(casesIdx)};
const KL = ${JSON.stringify(KLINE)};
const TIMES = DATA.times, DAYS = DATA.days, G = 48;
let N = DAYS.length;

// ---------- MACD(12,26,9)：1 分钟收盘价、按日重置（同花顺分时 MACD 口径）；历史日缺 1 分钟数据时由 5 分钟插值近似 ----------
let DIF = [], DEA = [], HIST = [];
function ema(xs, n) { const k = 2 / (n + 1); let e = xs[0]; return xs.map((x, i) => { if (i) e = e + k * (x - e); return e; }); }
function macdFromMinute(cl) {
  const e12 = ema(cl, 12), e26 = ema(cl, 26);
  const dif = e12.map((v, i) => v - e26[i]);
  const dea = ema(dif, 9);
  return { dif, dea, h: dif.map((v, i) => 2 * (v - dea[i])) };
}
function interpMinute(y, prev) {
  const out = [];
  for (let i = 0; i < 48; i++) { const p0 = i === 0 ? 0 : y[i - 1]; for (let j = 1; j <= 5; j++) out.push(prev * (1 + (p0 + (y[i] - p0) * j / 5) / 100)); }
  return out;
}
function calcMacd() {
  N = DAYS.length;
  DIF = []; DEA = []; HIST = [];
  for (const d of DAYS) {
    if (!d.df) {
      const cl = interpMinute(d.y, d.prev);
      const m = macdFromMinute(cl);
      d.df = []; d.de = []; d.h = [];
      for (let i = 0; i < G; i++) { const j = 5 * i + 4; d.df.push(m.dif[j]); d.de.push(m.dea[j]); d.h.push(m.h[j]); }
    }
    DIF.push(d.df); DEA.push(d.de); HIST.push(d.h);
  }
}
calcMacd();

// ---------- 相似日 ----------
function zs(a) { const m = a.reduce((s, v) => s + v, 0) / a.length; const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length) || 1; return a.map((v) => (v - m) / sd); }
function similar(di, k) {
  const cur = DAYS[di].y.slice(0, k + 1);
  const zc = zs(cur);
  const res = [];
  for (let j = 0; j < di; j++) {
    const h = DAYS[j].y.slice(0, k + 1);
    const zh = zs(h);
    let sz = 0, sy = 0;
    for (let t = 0; t <= k; t++) { const dz = zc[t] - zh[t]; const dy = cur[t] - h[t]; sz += dz * dz; sy += dy * dy; }
    const rmseZ = Math.sqrt(sz / (k + 1)), rmseY = Math.sqrt(sy / (k + 1));
    res.push({ j, d: 0.6 * rmseZ + 0.2 * rmseY });
  }
  res.sort((a, b) => a.d - b.d);
  const atClose = k >= G - 1;
  return res.slice(0, 5).map((r) => {
    const yd = DAYS[r.j].y;
    if (atClose) { // 收盘后没有「之后」：比全天
      let hi = -1e9, lo = 1e9;
      for (let t = 0; t < G; t++) { if (yd[t] > hi) hi = yd[t]; if (yd[t] < lo) lo = yd[t]; }
      const end = yd[G - 1];
      return { j: r.j, rem: end, hi, lo, pos: hi > lo ? (end - lo) / (hi - lo) : 0.5, base: yd[0], end };
    }
    const base = yd[k];
    let hi = -1e9, lo = 1e9;
    for (let t = k; t < G; t++) { if (yd[t] > hi) hi = yd[t]; if (yd[t] < lo) lo = yd[t]; }
    const end = yd[G - 1];
    return { j: r.j, rem: end - base, hi: hi - base, lo: lo - base, pos: hi > lo ? (end - lo) / (hi - lo) : 0.5, base, end };
  });
}

// ---------- MACD 状态 ----------
const STATES = {
  syncDown: {
    tone: 'risk', tag: '偏风险', title: '股价下行 + MACD 同步下行',
    what: '股价在往下走，DIF 也跟着往下、绿柱在拉长——下跌还在加速，卖盘还没有出完。',
    why: 'DIF = 12 期均线 − 26 期均线。下跌时短期均线跌得比长期均线快，差值为负并越拉越大；绿柱（2×(DIF−DEA)）放大说明下跌的「速度」在加快，而不是快到止跌了。',
    more: '要等绿柱开始缩短、DIF 拐头，或者价格站回均价线，才算跌势放缓。',
  },
  macdBottom: {
    tone: 'opp', tag: '偏机会', title: 'MACD 先见底，股价还在跌',
    what: '价格还在创新低，但 DIF 已经不跟跌、绿柱在缩短——下跌动能先于价格见底（底背离雏形 / 成立）。',
    why: '价格还在新低，是因为最新成交价仍被卖盘压着；但「跌速」已经变慢，短期均线跟着走平，DIF 就先止跌。买盘还没进场，所以价格还不动。',
    more: '背离可以一背再背。确认要看：放量、站回均价线、DIF 上穿 DEA（金叉）。没有确认前，可能继续阴跌。',
  },
  syncUp: {
    tone: 'opp', tag: '偏机会', title: '股价上行 + MACD 同步上行',
    what: '价格在涨、DIF 也跟着走、红柱在放大——上涨动能在增强。',
    why: '短期均线上穿长期均线并越拉越开，红柱放大说明涨的「速度」在加快；这通常是趋势延续。',
    more: '追在红柱最高点往往买在短线高点；等回踩不破均价线 / DIF 回抽不破零轴再考虑。',
  },
  topDiv: {
    tone: 'risk', tag: '偏风险', title: 'MACD 走弱，股价还在新高',
    what: '价格还在创新高，但 DIF 不再新高、红柱在缩短——上涨动能先于价格见顶（顶背离雏形 / 成立）。',
    why: '价格新高，但涨速变慢 → 短期均线走平 → DIF 涨不动；高位接盘的人开始变少。',
    more: '顶背离不等于马上跌；要看是否放量回落、跌破均价线、DIF 下穿 DEA。',
  },
  neutral: {
    tone: 'neu', tag: '观望', title: '方向不明（震荡 / 整理）',
    what: '当前没有明确的方向信号：价格与 MACD 不同步，或者都在小幅波动。',
    why: '震荡里均线缠绕、DIF 在零轴附近来回穿——这时候的指标信号最不可靠，多数是噪音。',
    more: '等价格突破区间（创日内新高/新低）或放量打破平衡，再看方向。',
  },
};
function diagnose(di, k) {
  const y = DAYS[di].y, df = DIF[di], h = HIST[di];
  const yk = y[k], prev = k > 0 ? y[k - 1] : yk;
  let lo = yk, hi = yk;
  for (let t = 0; t <= k; t++) { if (y[t] < lo) lo = y[t]; if (y[t] > hi) hi = y[t]; }
  const newLow = yk <= lo + 1e-9, newHigh = yk >= hi - 1e-9;
  const falling = yk < prev - 1e-9, rising = yk > prev + 1e-9;
  const dfUp = k > 0 && df[k] > df[k - 1] + 1e-9, dfDn = k > 0 && df[k] < df[k - 1] - 1e-9;
  const hUp = k > 0 && h[k] > h[k - 1] + 1e-9, hDn = k > 0 && h[k] < h[k - 1] - 1e-9;
  let key = 'neutral';
  if ((newLow || falling) && (dfUp || hUp) && !(h[k] > 0 && dfUp && rising)) key = 'macdBottom';
  else if ((newLow || falling) && (dfDn || hDn) && h[k] < 0) key = 'syncDown';
  else if ((newHigh || rising) && dfDn && h[k] > 0) key = 'topDiv';
  else if ((newHigh || rising) && dfUp && h[k] > 0) key = 'syncUp';
  else if (h[k] < 0 && dfDn) key = 'syncDown';
  else if (h[k] > 0 && dfUp) key = 'syncUp';
  // 金叉/死叉
  let cross = '';
  if (k > 0) {
    const a0 = df[k - 1] - DEA[di][k - 1], a1 = df[k] - DEA[di][k];
    if (a0 <= 0 && a1 > 0) cross = (df[k] > 0 ? '零轴上方金叉' : '零轴下方金叉');
    if (a0 >= 0 && a1 < 0) cross = (df[k] > 0 ? '零轴上方死叉' : '零轴下方死叉');
  }
  return { key, ...STATES[key], cross, newLow, newHigh, falling, rising, yk };
}

// ---------- 绘图 ----------
const svgPct = (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const fmtT = (t) => TIMES[t].slice(0, 2) + ':' + TIMES[t].slice(2);
function niceTicks(a, b, n) { const out = []; const step = (b - a) / n; for (let i = 0; i <= n; i++) out.push(a + step * i); return out; }

function drawDay(mainEl, macdEl, volEl, di, k, sims, opts) {
  const y = DAYS[di].y, h = HIST[di], df = DIF[di], de = DEA[di], v = DAYS[di].v;
  const W = 460, ML = 34, MR = 8;

  // ---- 主图：当日 + 5 条相似日「之后」 ----
  const HM = 190, MT = 8, MB = 18;
  const X = (t) => ML + (t * (W - ML - MR)) / (G - 1);
  const atClose = k >= G - 1;
  const cont = (sims || []).map((s) => {
    const yd = DAYS[s.j].y, out = [];
    if (atClose) { for (let t = 0; t < G; t++) out.push({ t, v: yd[t] }); return out; }
    const base = yd[k];
    for (let t = k; t < G; t++) out.push({ t, v: y[k] + (yd[t] - base) });
    return out;
  });
  let lo = 0, hi = 0;
  for (let t = 0; t <= k; t++) { if (y[t] < lo) lo = y[t]; if (y[t] > hi) hi = y[t]; }
  for (const c of cont) for (const p of c) { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; }
  const pad = Math.max(0.35, (hi - lo) * 0.12); lo -= pad; hi += pad;
  const Y = (val) => MT + ((hi - val) / (hi - lo)) * (HM - MT - MB);
  const pal = ['#ffb020', '#c084fc', '#5ad1a8', '#ff8a8a', '#8ab4ff'];
  let s = '<svg viewBox="0 0 ' + W + ' ' + HM + '" preserveAspectRatio="xMidYMid meet">';
  // 网格
  for (const tv of niceTicks(lo, hi, 4)) {
    s += '<line x1="' + ML + '" y1="' + Y(tv).toFixed(1) + '" x2="' + (W - MR) + '" y2="' + Y(tv).toFixed(1) + '" stroke="' + (Math.abs(tv) < 1e-9 ? '#3a4a66' : '#222d42') + '" stroke-width="1" ' + (Math.abs(tv) < 1e-9 ? 'stroke-dasharray="3 3"' : '') + '/>';
    s += '<text x="' + (ML - 5) + '" y="' + (Y(tv) + 3.5).toFixed(1) + '" fill="#8b9bb5" font-size="10" text-anchor="end">' + tv.toFixed(1) + '%</text>';
  }
  // x 轴时间
  for (const t of [0, 12, 24, 36, 47]) {
    s += '<text x="' + X(t).toFixed(1) + '" y="' + (HM - 3) + '" fill="#8b9bb5" font-size="10" text-anchor="' + (t === 0 ? 'start' : t === 47 ? 'end' : 'middle') + '">' + fmtT(t) + '</text>';
  }
  // 相似日之后（虚线）
  cont.forEach((c, idx) => {
    if (!c.length) return;
    s += '<polyline fill="none" stroke="' + pal[idx] + '" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.9" points="' + c.map((p) => X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ') + '"/>';
  });
  // 当日
  const pts = [];
  for (let t = 0; t <= k; t++) pts.push(X(t).toFixed(1) + ',' + Y(y[t]).toFixed(1));
  s += '<polyline fill="none" stroke="#5aaaff" stroke-width="2" points="' + pts.join(' ') + '"/>';
  // 当前点
  s += '<line x1="' + X(k) + '" y1="' + MT + '" x2="' + X(k) + '" y2="' + (HM - MB) + '" stroke="#5aaaff" stroke-width="1" stroke-dasharray="3 3" opacity=".7"/>';
  s += '<circle cx="' + X(k).toFixed(1) + '" cy="' + Y(y[k]).toFixed(1) + '" r="3.2" fill="#5aaaff"/>';
  s += '<text x="' + Math.min(W - MR - 2, X(k) + 4).toFixed(1) + '" y="' + (MT + 10) + '" fill="#5aaaff" font-size="10" text-anchor="end" opacity="0.9">' + (opts && opts.nowLabel || '现在') + '</text>';
  s += '</svg>';
  mainEl.innerHTML = s;

  // ---- MACD ----
  const H2 = 76, T2 = 6, B2 = 10;
  // 量程与同花顺分时 MACD 一致：按全天「柱」的最大绝对值对称（同花顺 12-21 轴标 1.88 = max|HIST|）
  let m2 = Math.max(1e-6, DAYS[di].hmx || 0);
  m2 *= 1.05;
  const Y2 = (val) => T2 + ((m2 - val) / (2 * m2)) * (H2 - T2 - B2);
  const zero = Y2(0);
  let s2 = '<svg viewBox="0 0 ' + W + ' ' + H2 + '">';
  s2 += '<line x1="' + ML + '" y1="' + zero.toFixed(1) + '" x2="' + (W - MR) + '" y2="' + zero.toFixed(1) + '" stroke="#3a4a66" stroke-width="1"/>';
  const cw = Math.max(1, ((W - ML - MR) / (G - 1)) * 0.55);
  for (let t = 0; t <= k; t++) {
    const yy = Y2(h[t]);
    s2 += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + Math.min(yy, zero).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.abs(yy - zero).toFixed(1) + '" fill="' + (h[t] >= 0 ? '#ff5a5a' : '#22c55e') + '" opacity=".75"/>';
  }
  for (const [arr, col] of [[df, '#ffb020'], [de, '#c084fc']]) {
    const p = []; for (let t = 0; t <= k; t++) p.push(X(t).toFixed(1) + ',' + Y2(arr[t]).toFixed(1));
    s2 += '<polyline fill="none" stroke="' + col + '" stroke-width="1.5" points="' + p.join(' ') + '"/>';
  }
  s2 += '<text x="' + (ML - 5) + '" y="' + (zero + 3.5) + '" fill="#8b9bb5" font-size="9" text-anchor="end">0</text>';
  s2 += '</svg>';
  macdEl.innerHTML = s2;

  // ---- 量 ----
  const H3 = 58, T3 = 4, B3 = 6;
  let mv = 1e-6; for (let t = 0; t <= k; t++) mv = Math.max(mv, v[t]);
  const Y3 = (val) => T3 + ((mv - val) / mv) * (H3 - T3 - B3);
  let s3 = '<svg viewBox="0 0 ' + W + ' ' + H3 + '">';
  for (let t = 0; t <= k; t++) {
    const up = t === 0 ? y[t] >= 0 : y[t] >= y[t - 1];
    const yy = Y3(v[t]);
    s3 += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + yy.toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + (H3 - B3 - yy).toFixed(1) + '" fill="' + (up ? '#ff5a5a' : '#22c55e') + '" opacity=".7"/>';
  }
  s3 += '<text x="' + (ML - 5) + '" y="' + (T3 + 8) + '" fill="#8b9bb5" font-size="9" text-anchor="end">' + (mv / 1e4).toFixed(0) + '万</text>';
  s3 += '</svg>';
  volEl.innerHTML = s3;
}

// ---------- 页面状态 ----------
const el = (id) => document.getElementById(id);
let curDi = N - 1, curK = 47;
let mini = false; // 缩略图模式（案例卡）

function todaySumHtml(di) {
  const dd = DAYS[di], y = dd.y, v = dd.v, n = y.length;
  const prev = dd.prev;
  const hi = Math.max(...y), lo = Math.min(...y);
  const hiI = y.indexOf(hi), loI = y.indexOf(lo);
  const chg = y[n - 1];
  const amp = hi - lo;
  const pos = amp > 0 ? (chg - lo) / amp * 100 : 50;
  const segs = [[0, 11, '09:35–10:30'], [12, 23, '10:35–11:30'], [24, 35, '13:05–14:00'], [36, 47, '14:05–15:00']];
  const segTxt = segs.map(([a, b, nm]) => { const p0 = a === 0 ? 0 : y[a - 1]; return nm + ' ' + snapPct(y[b] - p0); }).join('；');
  const vol = v.reduce((a, b) => a + b, 0);
  const pv = []; for (let j = Math.max(0, di - 5); j < di; j++) pv.push(DAYS[j].v.reduce((a, b) => a + b, 0));
  const avgPv = pv.length ? pv.reduce((a, b) => a + b, 0) / pv.length : vol;
  const vr = avgPv ? (vol / avgPv) : 1;
  let mv = 0, mi = 0; for (let i = 0; i < n; i++) if (v[i] > mv) { mv = v[i]; mi = i; }
  const w5 = []; for (let j = Math.max(0, di - 4); j <= di; j++) w5.push(fmtDate(DAYS[j].d).slice(5) + ' ' + snapPct(DAYS[j].y[47]));
  const dif = dd.df ? dd.df[n - 1] : 0, de = dd.de ? dd.de[n - 1] : 0, hh = dd.h ? dd.h[n - 1] : 0;
  const up = chg >= 0;
  const L = [];
  L.push('<b>一句话</b>：昨收 ' + prev.toFixed(2) + ' → 收 ' + (prev * (1 + chg / 100)).toFixed(2) + '（<b class="' + (up ? 'up' : 'dn') + '">' + snapPct(chg) + '</b>）；最高 ' + (prev * (1 + hi / 100)).toFixed(2) + '（' + snapPct(hi) + '，' + fmtT(hiI) + '）、最低 ' + (prev * (1 + lo / 100)).toFixed(2) + '（' + snapPct(lo) + '，' + fmtT(loI) + '）；振幅 ' + amp.toFixed(2) + '%。');
  L.push('<b>节奏</b>：' + segTxt + '。');
  L.push('<b>量能</b>：共 ' + (vol / 1e4).toFixed(1) + ' 万股，为前 ' + pv.length + ' 日均量的 <b>' + vr.toFixed(2) + ' 倍</b>；最大量在 ' + fmtT(mi) + '（' + (mv / 1e4).toFixed(0) + ' 万股）。');
  L.push('<b>收盘位置</b>：处于全天振幅的 <b>' + pos.toFixed(0) + '%</b>（0%=最低，100%=最高）；1 分钟 DIF ' + dif.toFixed(2) + ' / DEA ' + de.toFixed(2) + '，柱 ' + (hh >= 0 ? '+' : '') + hh.toFixed(2) + '（' + (hh >= 0 ? '红' : '绿') + '）' + (dif >= 0 ? '，在零轴上方' : '，在零轴下方') + '。');
  L.push('<b>近 5 日</b>：' + w5.join(' / ') + '。');
  return L.map((x) => '<div>' + x + '</div>').join('');
}

function render() {
  const di = curDi, k = curK;
  const sims = similar(di, k);
  const st = diagnose(di, k);
  // 状态卡
  el('stateHead').innerHTML = '<span class="badge ' + (st.tone === 'risk' ? 'b-risk' : st.tone === 'opp' ? 'b-opp' : 'b-neu') + '">' + st.tag + '</span>' +
    (st.cross ? '<span class="badge b-neu">' + st.cross + '</span>' : '');
  el('timeLabel').textContent = fmtDate(DAYS[di].d) + ' ' + fmtT(k) + ' · 现价 ' + (DAYS[di].prev * (1 + DAYS[di].y[k] / 100)).toFixed(2) + '（' + snapPct(DAYS[di].y[k]) + '）';
  el('stateTitle').textContent = '【' + st.title + '】';
  el('stateWhat').textContent = st.what;
  el('stateWhy').innerHTML = '<b>为什么会这样：</b>' + st.why;
  el('stateMore').innerHTML = '<b>接下来看什么：</b>' + st.more;
  if (el('todaySum')) el('todaySum').innerHTML = todaySumHtml(di);
  // 图
  drawDay(el('mainChart'), el('macdChart'), el('volChart'), di, k, sims, { nowLabel: k < 47 ? fmtT(k) : '收盘' });
  el('kText').textContent = fmtT(k);
  el('nowMark').textContent = k < 47 ? '（时点 ' + fmtT(k) + ' 之前 48 根中只用前 ' + (k + 1) + ' 根）' : (DAYS[di].d === DAYS[N - 1].d ? '（今日收盘）' : '（历史日回放）');
  const atClose0 = k >= G - 1;
  el('legendDash').textContent = atClose0 ? '最像今天的 5 天全天走势（虚线 · 对照）' : '相似日的之后（5 条 · 虚线）';
  el('simTh1').textContent = atClose0 ? '当天涨跌' : '之后到收盘';
  el('simhint').textContent = sims.length ? (atClose0 ? '（已收盘：虚线为最像今天的 5 天全天走势，供对照；拖时点可回看当时之后的走势）' : '（往前找最像的 5 天，虚线是它们在这之后的走势）') : '';
  // 汇总 + 表
  const n = sims.length;
  if (n) {
    const ups = sims.filter((s) => s.rem > 0).length;
    const avg = sims.reduce((a, s) => a + s.rem, 0) / n;
    const worst = Math.min(...sims.map((s) => s.rem)), best = Math.max(...sims.map((s) => s.rem));
    let tone = 'b-neu', verdict = '分歧较大';
    if (ups >= 4) { tone = 'b-opp'; verdict = '偏机会'; }
    else if (ups <= 1) { tone = 'b-risk'; verdict = '偏风险'; }
    const wUp = atClose0 ? '收涨' : '之后上涨', wDn = atClose0 ? '收跌' : '下跌';
    el('simSummary').innerHTML = '5 个相似日里 <b>' + ups + ' 个</b>' + wUp + '、<b>' + (n - ups) + ' 个</b>' + wDn + '；平均 ' + snapPct(avg) + '（最好 ' + snapPct(best) + '，最差 ' + snapPct(worst) + '）→ <span class="badge ' + tone + '">' + verdict + '</span>';
    el('simRows').innerHTML = sims.map((s) => '<tr><td>' + fmtDate(DAYS[s.j].d) + '</td><td class="' + (s.rem >= 0 ? 'pos' : 'neg') + '">' + snapPct(s.rem) + '</td><td class="' + (s.hi >= 0 ? 'pos' : 'neg') + '">' + snapPct(s.hi) + '</td><td class="' + (s.lo >= 0 ? 'pos' : 'neg') + '">' + snapPct(s.lo) + '</td><td>' + Math.round(s.pos * 100) + '%</td></tr>').join('');
  } else {
    el('simSummary').textContent = '这一天之前没有历史样本可比较。';
    el('simRows').innerHTML = '';
  }
  // 状态卡标题时点
}
function snapPct(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
function fmtDate(d) { return d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8); }

// 日期下拉
const sel = el('daySel');
function fillDaySel(keep) {
  sel.innerHTML = '';
  for (let i = N - 1; i >= 0; i--) { const o = document.createElement('option'); o.value = i; o.textContent = fmtDate(DAYS[i].d) + (i === N - 1 ? '（今日）' : ''); sel.appendChild(o); }
  sel.value = keep != null ? keep : N - 1;
}
fillDaySel();
sel.addEventListener('change', () => { curDi = +sel.value; curK = 47; el('kSlider').value = 47; render(); });
el('kSlider').addEventListener('input', () => { curK = +el('kSlider').value; render(); });

// ---------- 盘中实时：新浪 5 分钟 JSONP（与归档同源，数据口径一致） ----------
// http://quotes.sina.cn/cn/api/jsonp_v2.php/<cb>/CN_MarketDataService.getKLineData?symbol=sh688256&scale=5&datalen=60
let liveSeq = 0, liveBusy = false;
function sinaJsonp(cb) {
  const name = 'sinaK' + (++liveSeq);
  let done = false;
  const finish = () => { if (done) return; done = true; try { delete window[name]; } catch (e) {} if (s && s.parentNode) s.parentNode.removeChild(s); };
  const s = document.createElement('script');
  window[name] = function (arr) { finish(); cb(arr); };
  s.src = 'https://quotes.sina.cn/cn/api/jsonp_v2.php/' + name + '/CN_MarketDataService.getKLineData?symbol=sh688256&scale=5&ma=no&datalen=60&_=' + Date.now();
  s.onerror = function () { finish(); cb(null); };
  document.head.appendChild(s);
  setTimeout(function () { if (!done) { finish(); cb(null); } }, 9000);
}
function mergeLive(arr) {
  if (!Array.isArray(arr) || !arr.length) return;
  // 按日分组 → 48 槽
  const byDay = {};
  for (const b of arr) {
    const d = String(b.day || '').slice(0, 10).replace(/-/g, '');
    const hhmm = String(b.day || '').slice(11, 16).replace(':', '');
    const ti = TIMES.indexOf(hhmm);
    if (ti < 0 || !isFinite(+b.close)) continue;
    (byDay[d] = byDay[d] || {})[ti] = { c: +b.close, v: +b.volume || 0 };
  }
  const dates = Object.keys(byDay).sort();
  if (!dates.length) return;
  const lastD = dates[dates.length - 1];
  const dayObj = byDay[lastD];
  const slots = Object.keys(dayObj).map(Number).sort((a, b) => a - b);
  if (!slots.length) return;
  const lastSlot = slots[slots.length - 1];
  const idx = DAYS.findIndex((x) => x.d === lastD);
  let prev;
  if (idx >= 0) prev = DAYS[idx].prev;
  else { const p = DAYS[DAYS.length - 1]; prev = +(p.prev * (1 + p.y[G - 1] / 100)).toFixed(4); }
  if (!(prev > 0)) return;
  const y = new Array(G).fill(0), v = new Array(G).fill(0);
  let any = false;
  for (let i = 0; i < G; i++) {
    if (dayObj[i]) { y[i] = +(((dayObj[i].c / prev) - 1) * 100).toFixed(3); v[i] = Math.round(dayObj[i].v); any = true; }
    else if (i > 0) { y[i] = y[i - 1]; v[i] = 0; }
  }
  if (!any) return;
  const isNew = idx < 0;
  const todayStr = bjDayStr();
  if (isNew) {
    if (lastD < DAYS[DAYS.length - 1].d) return;
    DAYS.push({ d: lastD, prev, y, v });
  } else {
    const cur = DAYS[idx];
    // 不改历史：只更新最新一天，且只在数据变多/变新时重画
    if (idx !== N - 1) return;
    if (cur.y.join() === y.join() && cur.v.join() === v.join()) {
      if (idx === N - 1 && curDi === N - 1) { liveTagText(lastSlot, lastD); }
      return;
    }
    cur.y = y; cur.v = v;
    delete cur.df; delete cur.de; delete cur.h; // 实时变动 → 按 5 分钟插值重算
  }
  calcMacd();
  if (isNew) fillDaySel();
  const wasLatest = curDi === N - 1;
  curDi = N - 1;
  if (wasLatest || isNew) { curK = Math.min(G - 1, lastSlot); el('kSlider').value = curK; }
  liveTagText(lastSlot, lastD);
  render();
}
function bjParts() {
  const t = new Date(Date.now() + 8 * 3600 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes() };
}
function bjDayStr() { const p = bjParts(); return '' + p.y + (p.m < 10 ? '0' : '') + p.m + (p.d < 10 ? '0' : '') + p.d; }
function liveTagText(lastSlot, lastD) {
  const p = bjParts();
  const hm = p.hh * 60 + p.mm;
  const inSession = (hm >= 9 * 60 + 30 && hm <= 11 * 60 + 30) || (hm >= 13 * 60 && hm <= 15 * 60 + 5);
  const elT = el('liveTag'); if (!elT) return;
  if (lastD === bjDayStr() && inSession && lastSlot < G - 1) elT.textContent = ' · 实时 ' + fmtT(lastSlot);
  else elT.textContent = ' · 已收盘';
}
function liveTick() {
  if (liveBusy) return;
  liveBusy = true;
  sinaJsonp(function (arr) { liveBusy = false; if (arr) { try { mergeLive(arr); } catch (e) {} } });
  setTimeout(function () { liveBusy = false; }, 10000);
}
liveTick();
setInterval(function () {
  const p = bjParts(); const hm = p.hh * 60 + p.mm;
  const inSession = (hm >= 9 * 60 + 30 && hm <= 11 * 60 + 35) || (hm >= 12 * 60 + 55 && hm <= 15 * 60 + 10);
  if (inSession) liveTick();
}, 5 * 60 * 1000);
document.addEventListener('visibilitychange', function () { if (!document.hidden) liveTick(); });

// 经典案例：一排一张（分时 + 1 分钟 MACD 大图）；点开看该案例的「一句话总结 + 分时 + 日K + MACD」
function caseChartSvg(di, k, big) {
  const y = DAYS[di].y;
  const W = big ? 420 : 320, H = big ? 165 : 104, ML = 6, MR = 6, MT = 10, MB = 20;
  const smin = Math.min(0, ...y), smax = Math.max(0, ...y);
  const X = (t) => ML + t * (W - ML - MR) / 47;
  const Y = (v) => MT + (smax - v) / (smax - smin || 1) * (H - MT - MB);
  let o = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet">';
  o += '<line x1="' + ML + '" y1="' + Y(0).toFixed(1) + '" x2="' + (W - MR) + '" y2="' + Y(0).toFixed(1) + '" stroke="#3a4a66" stroke-width="1"/>';
  const pts = []; for (let t = 0; t < 48; t++) pts.push(X(t).toFixed(1) + ',' + Y(y[t]).toFixed(1));
  o += '<polyline fill="none" stroke="#5aaaff" stroke-width="' + (big ? 2 : 1.8) + '" points="' + pts.join(' ') + '"/>';
  o += '<line x1="' + X(k).toFixed(1) + '" y1="' + MT + '" x2="' + X(k).toFixed(1) + '" y2="' + (H - MB) + '" stroke="#ffb020" stroke-width="1.2" stroke-dasharray="4 3"/>';
  o += '<text x="' + Math.min(X(k) + 4, W - 34).toFixed(1) + '" y="' + (MT + 10) + '" fill="#ffb020" font-size="10">' + fmtT(k) + '</text>';
  for (const t of [0, 12, 24, 36, 47]) o += '<text x="' + X(t).toFixed(1) + '" y="' + (H - 4) + '" fill="#8b9bb5" font-size="10" text-anchor="' + (t === 0 ? 'start' : t === 47 ? 'end' : 'middle') + '">' + fmtT(t) + '</text>';
  o += '<text x="' + (ML + 2) + '" y="' + (Y(0) - 3).toFixed(1) + '" fill="#8b9bb5" font-size="9">0%</text>';
  return o + '</svg>';
}
function caseMacdSvg(di, k, big) {
  const df = DIF[di], de = DEA[di], h = HIST[di];
  const W = big ? 420 : 320, H = big ? 92 : 64, MT = 8, MB = 12;
  const m = Math.max(1e-6, DAYS[di].hmx || 0) * 1.05;
  const X = (t) => 6 + t * (W - 12) / 47;
  const Y = (v) => MT + ((m - v) / (2 * m)) * (H - MT - MB);
  const zero = Y(0);
  let o = '<svg viewBox="0 0 ' + W + ' ' + H + '">';
  o += '<line x1="6" y1="' + zero.toFixed(1) + '" x2="' + (W - 6) + '" y2="' + zero.toFixed(1) + '" stroke="#3a4a66" stroke-width="1"/>';
  const cw = Math.max(1.2, (W - 12) / 47 * 0.52);
  for (let t = 0; t < 48; t++) { const yy = Y(h[t]); o += '<rect x="' + (X(t) - cw / 2).toFixed(1) + '" y="' + Math.min(yy, zero).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.abs(yy - zero).toFixed(1) + '" fill="' + (h[t] >= 0 ? '#ff5a5a' : '#22c55e') + '" opacity=".75"/>'; }
  for (const [arr, col] of [[df, '#ffb020'], [de, '#c084fc']]) { const p = []; for (let t = 0; t < 48; t++) p.push(X(t).toFixed(1) + ',' + Y(arr[t]).toFixed(1)); o += '<polyline fill="none" stroke="' + col + '" stroke-width="' + (big ? 1.6 : 1.4) + '" points="' + p.join(' ') + '"/>'; }
  o += '<line x1="' + X(k).toFixed(1) + '" y1="2" x2="' + X(k).toFixed(1) + '" y2="' + (H - 2) + '" stroke="#ffb020" stroke-width="1" stroke-dasharray="4 3"/>';
  o += '<text x="' + (W - 4) + '" y="' + (MT + 8) + '" fill="#8b9bb5" font-size="9" text-anchor="end">±' + m.toFixed(1) + '</text>';
  return o + '</svg>';
}
function klineSvg(di) {
  const d = DAYS[di].d;
  if (!KL.length) return '';
  let idx = -1; for (let j = 0; j < KL.length; j++) if (KL[j].d === d) idx = j;
  if (idx < 0) return '';
  const a = Math.max(0, idx - 24), b = Math.min(KL.length - 1, idx + 4);
  const seg = KL.slice(a, b + 1);
  const W = 420, H = 128, MT = 8, MB = 18, ML = 6, MR = 46;
  const hi = Math.max(...seg.map((x) => x.h)), lo = Math.min(...seg.map((x) => x.l));
  const Y = (v) => MT + (hi - v) / (hi - lo || 1) * (H - MT - MB);
  const step = (W - ML - MR) / seg.length;
  const bw = Math.max(1.5, step * 0.55);
  let o = '<svg viewBox="0 0 ' + W + ' ' + H + '">';
  seg.forEach((x, i) => {
    const cx = ML + step * i + step / 2;
    const col = x.c >= x.o ? '#ff5a5a' : '#22c55e';
    if (a + i === idx) o += '<rect x="' + (ML + step * i).toFixed(1) + '" y="0" width="' + step.toFixed(1) + '" height="' + H + '" fill="#5aaaff" opacity=".12"/>';
    o += '<line x1="' + cx.toFixed(1) + '" y1="' + Y(x.h).toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + Y(x.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>';
    const y1 = Y(Math.max(x.o, x.c)), y2 = Y(Math.min(x.o, x.c));
    o += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + col + '"/>';
  });
  const last = seg[seg.length - 1];
  o += '<line x1="' + ML + '" y1="' + Y(last.c).toFixed(1) + '" x2="' + (W - MR) + '" y2="' + Y(last.c).toFixed(1) + '" stroke="#3a4a66" stroke-width=".8" stroke-dasharray="3 3"/>';
  o += '<text x="' + (W - 4) + '" y="' + (Y(last.c) + 3).toFixed(1) + '" fill="#8b9bb5" font-size="9" text-anchor="end">' + last.c.toFixed(2) + '</text>';
  seg.forEach((x, i) => { if (i % 6 === 0 || i === seg.length - 1) o += '<text x="' + (ML + step * i + step / 2).toFixed(1) + '" y="' + (H - 4) + '" fill="#8b9bb5" font-size="9" text-anchor="middle">' + x.d.slice(4, 6) + '/' + x.d.slice(6) + '</text>'; });
  return o + '</svg>';
}
el('caseGrid').innerHTML = CASES.map((c, idx) => {
  const yd = DAYS[c.i].y;
  const res = snapPct(yd[47]);
  return '<div class="case" data-i="' + idx + '"><div class="nm">' + c.name + '</div><div class="dt">' + fmtDate(DAYS[c.i].d) + ' · 当天 ' + res + '</div>' +
    caseChartSvg(c.i, c.k, false) + '<div class="clb">分时</div>' + caseMacdSvg(c.i, c.k, false) + '<div class="clb">MACD(1分钟)</div>' +
    '<div class="res">' + fmtT(c.k) + ' 触发 → 收盘 ' + res + '</div></div>';
}).join('');
function macdBrief(di, k) {
  const df = DIF[di], de = DEA[di], h = HIST[di];
  const kk = Math.max(0, k - 3), k2 = Math.min(47, k + 1);
  const hs = h.slice(kk, k2 + 1).map((x) => (x >= 0 ? '+' : '') + x.toFixed(2)).join(' → ');
  const prev = k > 0 ? h[k - 1] : h[k];
  const grow = Math.abs(h[k]) > Math.abs(prev);
  const rising = grow ? '拉长' : '缩短';
  return '柱：' + hs + '；触发时 DIF ' + df[k].toFixed(2) + '、DEA ' + de[k].toFixed(2) + '（' + (df[k] >= de[k] ? 'DIF 在 DEA 上方' : 'DIF 在 DEA 下方') + '，' + (h[k] >= 0 ? '红柱' : '绿柱') + rising + '）。';
}
function openCase(idx) {
  const c = CASES[idx], dd = DAYS[c.i];
  const difk = dd.df[c.k], dek = dd.de[c.k], hk = dd.h[c.k];
  const kl = klineSvg(c.i);
  let h = '<button class="close" onclick="closeModal()">关闭</button><h3>' + c.name + '</h3>' +
    '<div class="muted">' + fmtDate(dd.d) + ' · 触发时点 ' + fmtT(c.k) + ' · 当天 ' + snapPct(dd.y[47]) + '</div>' +
    '<div class="case-sum"><b>一句话总结：</b>' + c.sum + '</div>' +
    '<div class="clb2">分时 · 当日 48 根 5 分钟（竖线 = 触发时点 ' + fmtT(c.k) + '）</div>' + caseChartSvg(c.i, c.k, true) +
    '<div class="clb2">MACD(12,26,9) · 1 分钟（每日重置）　触发时 DIF ' + difk.toFixed(2) + ' / DEA ' + dek.toFixed(2) + ' / 柱 ' + (hk >= 0 ? '+' : '') + hk.toFixed(2) + '</div>' + caseMacdSvg(c.i, c.k, true);
  if (kl) h += '<div class="clb2">日 K 线 · 近 30 个交易日（高亮 = 案例当天）</div>' + kl;
  h += '<div class="clb2">MACD 总结（1 分钟，12,26,9）</div><div class="state-more">' + macdBrief(c.i, c.k) + '</div>' +
    '<div class="state-what" style="margin:10px 0 4px"><b>过程：</b>' + c.desc + '</div><div class="state-more"><b>教训：</b>' + c.lesson + '</div>';
  el('sheet').innerHTML = h;
  el('modal').classList.add('on');
}
el('caseGrid').addEventListener('click', (e) => {
  const card = e.target.closest('.case'); if (!card) return;
  openCase(+card.dataset.i);
});
function closeModal() { el('modal').classList.remove('on'); }

el('modal').addEventListener('click', (e) => { if (e.target === el('modal')) closeModal(); });

render();
</script>
</body>
</html>`;

writeFileSync('intuition.html', html);
injectHide('intuition.html');
console.log(`wrote intuition.html ${(html.length / 1024).toFixed(0)} KB, days ${days.length}, cases ${casesIdx.length}`);
