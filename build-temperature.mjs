// 温度页 v2：temperature.json → temperature.html（自包含）
import { readFileSync, writeFileSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';

const T = JSON.parse(readFileSync('temperature.json', 'utf8'));
const daily = T.daily.filter((r) => r.T != null).slice(-160).map((r) => [r.d, r.T, r.csiChg, r.D, r.sent == null ? null : r.sent]);
const D = { g: T.generatedAt, v: T.v, today: T.today, zones: T.zones, stats: T.stats, sigStats: T.sigStats, signals: T.signals.slice(-12), daily, bt: T.backtestDays, streak: T.streak };

const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>温度 · 情绪温度计</title>
<style>
:root{--bg:#0b1018;--card:#151d2c;--line:#26324a;--fg:#e6ecf6;--fg2:#9fb0c8;--fg3:#6b7c96;--red:#f23645;--green:#00b578;--blue:#5aaaff;--amber:#ffb020}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;-webkit-text-size-adjust:100%}
.wrap{max-width:980px;margin:0 auto;padding:10px 12px 40px}
h1{font-size:20px;margin:2px 0}
.sub{color:var(--fg3);font-size:12px;margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 10px;margin-bottom:10px}
.muted{color:var(--fg3);font-size:11.5px;line-height:1.6}
.big{font-size:44px;font-weight:700;line-height:1.05}
.big small{font-size:14px;font-weight:400;color:var(--fg2);margin-left:6px}
.badge{display:inline-block;white-space:nowrap;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;line-height:1.5}
.b-ice{background:rgba(90,170,255,.15);color:#8cc5ff;border:1px solid rgba(90,170,255,.45)}
.b-cold{background:rgba(90,170,255,.10);color:#a9c9ee;border:1px solid rgba(90,170,255,.3)}
.b-mid{background:rgba(159,176,200,.12);color:var(--fg2);border:1px solid var(--line)}
.b-hot{background:rgba(255,176,32,.13);color:#ffc65c;border:1px solid rgba(255,176,32,.4)}
.b-boil{background:rgba(255,90,90,.15);color:#ff8c8c;border:1px solid rgba(255,90,90,.45)}
.gauge{display:flex;gap:3px;margin:8px 0 2px}
.gauge div{flex:1;border-radius:4px;padding:4px 0;text-align:center;font-size:11px}
.gl{background:rgba(90,170,255,.18)}.gm{background:rgba(159,176,200,.10)}.gh{background:rgba(255,176,32,.16)}.gb{background:rgba(255,90,90,.18)}
.gauge div.on{outline:2px solid currentColor;outline-offset:1px;font-weight:700}
.mark{font-size:11px;color:var(--fg3);display:flex;justify-content:space-between}
.row{display:flex;flex-wrap:wrap;gap:8px}
@media(max-width:520px){.kvrow{display:grid;grid-template-columns:repeat(2,1fr)}}
.kv{flex:1 1 120px;background:rgba(127,127,127,.06);border:1px solid var(--line);border-radius:8px;padding:6px 8px;min-width:0}
.kv .k{font-size:11px;color:var(--fg3)}
.kv .v{font-size:17px;font-weight:600;white-space:nowrap}
.kv .s{font-size:10.5px;color:var(--fg3);white-space:normal;line-height:1.4}
table{width:100%;border-collapse:collapse;font-size:12px}
th,td{padding:5px 4px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left}
th{color:var(--fg3);font-weight:500}
.up{color:#f23645}.dn{color:#00b578}
svg{display:block;width:100%;height:auto}
.legend{font-size:11px;color:var(--fg2);margin-top:2px}
h2{font-size:14px;margin:0 0 4px}
@media(max-width:420px){table{font-size:11px}th,td{padding:4px 2px}}
</style></head>
<body><div class="wrap">
<h1>温度 · 情绪温度计</h1>
<div class="sub">广度温度 T（0–100）· 分化 D · 温度 ≠ 价格　<span style="color:var(--fg3)">v2 · 广度分位</span></div>

<div class="card" id="hero">
  <div class="row" style="align-items:center;justify-content:space-between">
    <div class="big" id="bigT">—<small>温度 T</small></div>
    <div style="text-align:right"><span class="badge" id="zoneBadge"></span><div class="muted" id="dateLine"></div></div>
  </div>
  <div class="gauge" id="gauge"></div>
  <div class="mark"><span>0 冰点</span><span>20</span><span>40</span><span>60</span><span>80</span><span>100 沸点</span></div>
  <div class="row kvrow" style="margin-top:10px">
    <div class="kv"><div class="k">红盘率</div><div class="v" id="kvRate">—</div><div class="s" id="kvRateS"></div></div>
    <div class="kv"><div class="k">涨停 / 跌停</div><div class="v" id="kvZT">—</div><div class="s" id="kvZTS"></div></div>
    <div class="kv"><div class="k">连板高度</div><div class="v" id="kvLB">—</div><div class="s" id="kvLBS"></div></div>
    <div class="kv"><div class="k">炸板率</div><div class="v" id="kvZB">—</div><div class="s" id="kvZBS"></div></div>
  </div>
  <div class="row kvrow" style="margin-top:8px">
    <div class="kv"><div class="k">分化 D</div><div class="v" id="kvD">—</div><div class="s" id="kvDs"></div></div>
    <div class="kv"><div class="k">中证2000</div><div class="v" id="kvSh">—</div><div class="s">当日收盘</div></div>
    <div class="kv"><div class="k">老温度 T1（100−恐慌分位）</div><div class="v" id="kvT1">—</div><div class="s">v1 对照</div></div>
  </div>
  <div style="margin-top:8px;font-size:13px" id="verdict"></div>
</div>

<div class="card">
  <h2>今天的温度怎么来的（四个分位加权）</h2>
  <div id="compTable"></div>
  <div class="muted" style="margin-top:4px">分位 = 该指标在<b>之前 120 个交易日</b>里的百分位（0–100，越大越热）。炸板率越高越差，所以用 100 − 分位。四项按权重加权 = 温度 T。</div>
</div>

<div class="card">
  <h2>温度 T vs 恐慌分位（近 160 个交易日 · 折线对比）</h2>
  <div id="chart"></div>
  <div style="font-size:11.5px;color:#9fb0c8;margin-top:6px;line-height:1.8"><span style="color:var(--fg)">━</span> 温度 T（0–100，越高越热）　<span style="color:#f23645">━</span> 恐慌分位（0–100，越高越恐慌）　<span style="color:#f5c542">━</span> 中证2000 收盘（右轴，已按区间缩放）　灰带 = 20–80 常温区</div>
</div>

<div class="card">
  <h2>温度分档 → 之后表现（<span id="btN"></span> 天回测，中证2000）</h2>
  <div id="statTable"></div>
  <div class="muted" style="margin-top:6px">均值 = 该档之后 N 个交易日的中证2000 涨跌%（相对当日收盘）；胜率 = 上涨天数占比。<b>单日温度低不等于马上涨</b>（看表里的次日均值与胜率）；连续冰点另有表。</div>
</div>

<div class="card">
  <h2>连续冰点 → 之后（T &lt; 20 连续天数）</h2>
  <div id="stkNow" style="font-size:12.5px;margin-bottom:4px"></div>
  <div id="stkTable"></div>
  <div class="muted" style="margin-top:6px">连续冰点 = 温度 T 连续 &lt; 20 的天数（同花顺口径：连续冰点越久，后面出现大级别反弹行情的概率越高）。逐日样本：比如「冰点第 2 天」= 当天是连续冰点的第 2 天，看它之后 1/5/20 日的中证2000 涨跌，和之后 20 日内相对当日收盘的最大涨幅（≥10% 的占比）。小样本，只当背景概率。</div>
</div>

<div class="card">
  <h2>温度 ≠ 价格 · 背离</h2>
  <div id="divStats" class="row"></div>
  <div id="sigList" style="margin-top:6px"></div>
  <div class="muted" style="margin-top:6px">底背离 = 中证2000 创 20 日新低但温度 T 没有新低（跌势在变慢）；顶背离 = 中证2000 创 20 日新高但 T 没有新高（阈值 8 分）。只在当日收盘后确认，不是买卖信号。</div>
</div>

<div class="card" style="display:none">
  <h2>口径（v2 · 广度分位）</h2>
  <div class="muted">
    温度 T = 0.40×红盘率分位 + 0.25×涨停家数分位 + 0.15×连板高度分位 + 0.20×(100−炸板率分位)。<br>
    原始数据：通达信盘后日线包（全市场 A 股，约 5780 只，含北交所）自己算：红盘率 = 上涨家数 ÷ 总家数；涨停/跌停 = 收盘价 = 昨收×(1±涨跌幅上限)（主板 10%、创业/科创 20%、北交 30%、ST 5%）；炸板 = 最高价触涨停但收盘没封住；连板高度 = 连续涨停天数最大值。<br>
    分化 D = 中证2000 涨跌% − 沪深300 涨跌%（百分点，正 = 小盘强于大盘）。<br>
    <b>注意</b>：涨跌停家数是自己按价格算的，和东财「涨停池」略有差（如 12-25 涨停 24 对 24 ✓；跌停 74 对 66，差在 ST 及开过板的）；不追求逐个对齐，只求同一把尺子贯穿 250 天。
  </div>
</div>

<div class="muted" style="margin:8px 0"><a href="guess.html" style="color:#5aaaff">→ 直觉训练：写下对下一个交易日的判断，收盘自动对答案</a></div>
</div>
<script>
const D = ${JSON.stringify(D)};
const ZC = {'冰点':'b-ice','冷':'b-cold','常温':'b-mid','热':'b-hot','沸点':'b-boil'};
const $ = (s) => document.querySelector(s);
const t = D.today;
$('#bigT').innerHTML = t.T + '<small>温度 T</small>';
const zb = $('#zoneBadge'); zb.textContent = t.zone; zb.className = 'badge ' + (ZC[t.zone] || '');
$('#dateLine').textContent = t.d + ' 收盘';
const zs = D.zones;
$('#gauge').innerHTML = zs.map((z, i) => {
  const cls = i === 0 ? 'gl' : i === 1 ? 'gl' : i === 2 ? 'gm' : i === 3 ? 'gh' : 'gb';
  const on = z.key === t.zone ? ' on' : '';
  return '<div class="' + cls + on + '">' + z.key + (z.key === t.zone ? ' ◀ ' + t.T : '') + '</div>';
}).join('');
$('#kvRate').textContent = t.rate + '%';
$('#kvRateS').textContent = '涨 ' + t.up + ' / 跌 ' + t.dn + ' / 平 ' + t.fl;
$('#kvZT').textContent = t.zt + ' / ' + t.dt;
$('#kvZTS').textContent = '炸板 ' + t.zb + ' 只';
$('#kvLB').textContent = t.maxLb + ' 板';
$('#kvLBS').textContent = '连板≥2：' + t.lb2 + ' 只';
$('#kvZB').textContent = t.zbRate + '%';
$('#kvZBS').textContent = '炸板 ÷ (涨停+炸板)';
$('#kvD').textContent = t.D == null ? '—' : (t.D > 0 ? '+' : '') + t.D.toFixed(2) + 'pp';
$('#kvDs').textContent = t.D == null ? '缺数据' : (t.D > 0 ? '小盘强于大盘' : '小盘弱于大盘');
const sh = t.csiChg == null ? null : t.csiChg;
$('#kvSh').innerHTML = sh == null ? '—' : '<span class="' + (sh > 0 ? 'up' : 'dn') + '">' + (sh > 0 ? '+' : '') + sh.toFixed(2) + '%</span>';
$('#kvT1').textContent = t.T1 == null ? '—' : t.T1;
$('#verdict').innerHTML = '<b>一句：</b>温度 ' + t.T + '（' + t.zone + '）· 红盘率 ' + t.rate + '% · 涨停 ' + t.zt + ' / 跌停 ' + t.dt + ' · 分化 ' + (t.D == null ? '—' : ((t.D > 0 ? '+' : '') + t.D.toFixed(2) + 'pp')) + ' · 中证2000 ' + (sh == null ? '—' : ((sh > 0 ? '+' : '') + sh.toFixed(2) + '%')) + ' → ' + (t.T < 20 ? '极弱区（桃哥说的负螺旋）' : t.T >= 80 ? '沸腾区（正螺旋，别追高）' : '观望/常温区');

// ---- 构成表 ----
const comps = [
  ['红盘率', t.rate + '%（' + t.up + ' 涨 / ' + t.dn + ' 跌）', t.P_rate, '40%', 0.40 * t.P_rate],
  ['涨停家数', t.zt + ' 只', t.P_zt, '25%', 0.25 * t.P_zt],
  ['连板高度', t.maxLb + ' 板', t.P_lb, '15%', 0.15 * t.P_lb],
  ['炸板率（反向）', t.zbRate + '%', t.P_zb, '20%', 0.20 * (100 - t.P_zb)],
];
let ch = '<table><thead><tr><th>指标</th><th>当前</th><th>120日分位</th><th>权重</th><th>贡献</th></tr></thead><tbody>';
for (const c of comps) ch += '<tr><td>' + c[0] + '</td><td>' + c[1] + '</td><td>' + (c[2] == null ? '—' : c[2]) + '</td><td>' + c[3] + '</td><td>' + c[4].toFixed(1) + '</td></tr>';
ch += '<tr><td><b>温度 T</b></td><td></td><td></td><td></td><td><b>' + t.T + '</b></td></tr></tbody></table>';
$('#compTable').innerHTML = ch;

// ---- 回测表 ----
let th = '<table><thead><tr><th>温度档</th><th>天数</th><th>次日</th><th>胜率</th><th>5日</th><th>20日</th><th>20日胜率</th></tr></thead><tbody>';
for (const s of D.stats) {
  th += '<tr><td>' + s.key + '</td><td>' + s.n + '</td>'
    + (s.n1 ? '<td class="' + (s.n1.avg > 0 ? 'up' : 'dn') + '">' + (s.n1.avg > 0 ? '+' : '') + s.n1.avg.toFixed(2) + '%</td><td>' + s.n1.win + '%</td>' : '<td>—</td><td>—</td>')
    + (s.n5 ? '<td class="' + (s.n5.avg > 0 ? 'up' : 'dn') + '">' + (s.n5.avg > 0 ? '+' : '') + s.n5.avg.toFixed(2) + '%</td>' : '<td>—</td>')
    + (s.n20 ? '<td class="' + (s.n20.avg > 0 ? 'up' : 'dn') + '">' + (s.n20.avg > 0 ? '+' : '') + s.n20.avg.toFixed(2) + '%</td>' : '<td>—</td>')
    + '<td>' + (s.n20 ? s.n20.win + '%' : '—') + '</td></tr>';
}
th += '</tbody></table>';
$('#statTable').innerHTML = th;
$('#btN').textContent = D.bt;

// ---- 连续冰点 ----
(function () {
  const SK = D.streak;
  if (!SK) return;
  $('#stkNow').innerHTML = SK.today >= 2 ? '<b>今天：连续冰点第 ' + SK.today + ' 天</b>' : (t.zone === '冰点' ? '今天：冰点第 1 天（还没连续）' : '今天：非冰点（连续冰点 0 天）· 今日 T ' + t.T);
  const cell = (o) => o ? '<td class="' + (o.avg > 0 ? 'up' : 'dn') + '">' + (o.avg > 0 ? '+' : '') + o.avg.toFixed(2) + '%</td>' : '<td>—</td>';
  let kh = '<table><thead><tr><th>连续冰点</th><th>样本</th><th>次日</th><th>5日</th><th>20日</th><th>20日最大涨</th><th>≥10%</th></tr></thead><tbody>';
  for (const g of SK.groups) {
    kh += '<tr><td>' + g.key + '</td><td>' + g.n + '</td>' + cell(g.d1) + cell(g.d5) + cell(g.d20)
      + '<td>' + (g.mx20 == null ? '—' : '+' + g.mx20.toFixed(2) + '%') + '</td>'
      + '<td>' + (g.hit10 == null ? '—' : g.hit10 + '%') + '</td></tr>';
  }
  if (SK.pool) kh += '<tr><td><b>≥2天合计</b></td><td>' + SK.pool.n + '</td>' + cell(SK.pool.d1) + cell(SK.pool.d5) + cell(SK.pool.d20) + '<td>' + (SK.pool.mx20 == null ? '—' : '+' + SK.pool.mx20.toFixed(2) + '%') + '</td><td>' + (SK.pool.hit10 == null ? '—' : SK.pool.hit10 + '%') + '</td></tr>';
  kh += '</tbody></table>';
  $('#stkTable').innerHTML = kh;
})();

// ---- 背离 ----
const ds = D.sigStats;
$('#divStats').innerHTML = [['底背离', ds.bottom], ['顶背离', ds.top]].map(([k, v]) =>
  '<div class="kv" style="flex:1 1 200px"><div class="k">' + k + '</div><div class="v">' + v.n + ' 次</div><div class="s">5 日 ' + (v.d5 ? (v.d5.avg > 0 ? '+' : '') + v.d5.avg.toFixed(2) + '%（胜率 ' + v.d5.win + '%）' : '—') + ' · 20 日 ' + (v.d20 ? (v.d20.avg > 0 ? '+' : '') + v.d20.avg.toFixed(2) + '%（胜率 ' + v.d20.win + '%）' : '—') + '</div></div>').join('');
$('#sigList').innerHTML = D.signals.length ? D.signals.slice().reverse().map((s) => '<div class="muted">' + s.d + ' · <b>' + s.type + '</b> · T ' + s.T + '</div>').join('') : '<div class="muted">近 160 日没有背离信号</div>';

// ---- 图 ----
(function chart() {
  const rows = D.daily; // [d, T, csiChg, D]
  const W = 720, H = 250, L = 34, R = 44, Tp = 10, B = 22;
  const n = rows.length;
  const x = (i) => L + (W - L - R) * i / Math.max(1, n - 1);
  const yT = (v) => Tp + (H - Tp - B) * (1 - v / 100);
  let p = 100; const px = [];
  for (let i = 0; i < n; i++) { if (i > 0) p = p * (1 + (rows[i][2] || 0) / 100); px.push(p); }
  const pmin = Math.min(...px), pmax = Math.max(...px);
  const yP = (v) => Tp + (H - Tp - B) * (1 - (v - pmin) / Math.max(1e-9, pmax - pmin));
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg">';
  s += '<rect x="' + L + '" y="' + yT(80) + '" width="' + (W - L - R) + '" height="' + (yT(20) - yT(80)) + '" fill="rgba(159,176,200,.07)"/>';
  for (const v of [0, 20, 40, 60, 80, 100]) {
    s += '<line x1="' + L + '" y1="' + yT(v) + '" x2="' + (W - R) + '" y2="' + yT(v) + '" stroke="' + (v === 50 ? '#3a4a66' : '#1f2a3d') + '" stroke-width="1"/>';
    s += '<text x="' + (L - 4) + '" y="' + (yT(v) + 3) + '" font-size="9" fill="#6b7c96" text-anchor="end">' + v + '</text>';
  }
  let dT = '', dP = '', dS = '', onS = false;
  for (let i = 0; i < n; i++) {
    const xx = x(i).toFixed(1);
    dT += (i ? 'L' : 'M') + xx + ' ' + yT(rows[i][1]).toFixed(1);
    dP += (i ? 'L' : 'M') + xx + ' ' + yP(px[i]).toFixed(1);
    if (rows[i][4] != null) { dS += (onS ? 'L' : 'M') + xx + ' ' + yT(rows[i][4]).toFixed(1); onS = true; }
  }
  s += '<path d="' + dP + '" fill="none" stroke="#f5c542" stroke-width="1.2" opacity=".8"/>';
  s += '<path d="' + dS + '" fill="none" stroke="#f23645" stroke-width="1.5" opacity=".95"/>';
  s += '<path d="' + dT + '" fill="none" stroke="var(--fg)" stroke-width="1.8"/>';
  for (const d of [0, Math.floor(n / 3), Math.floor(2 * n / 3), n - 1]) {
    s += '<text x="' + x(d) + '" y="' + (H - 4) + '" font-size="9" fill="#6b7c96" text-anchor="middle">' + rows[d][0].slice(5) + '</text>';
  }
  s += '<text x="' + (W - R + 4) + '" y="' + (Tp + 8) + '" font-size="9" fill="#f5c542">' + pmax.toFixed(0) + '</text>';
  s += '<text x="' + (W - R + 4) + '" y="' + (H - B) + '" font-size="9" fill="#f5c542">' + pmin.toFixed(0) + '</text>';
  s += '</svg>';
  document.getElementById('chart').innerHTML = s;
})();
</script>
</body></html>`;

writeFileSync('temperature.html', html);
injectHide('temperature.html');
console.log('wrote temperature.html', html.length, 'chars');
