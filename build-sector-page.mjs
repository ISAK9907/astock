// 板块强度页（自包含 HTML）：TOP10 + 榜首走势(30/90/全部) + 近30日登顶次数 + 近30日热力图
import { readFileSync, writeFileSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';
const D = JSON.parse(readFileSync('sector-strength.json', 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dates = Object.keys(D.days).sort();
const last = dates[dates.length - 1];
const secName = (si) => D.sectors[si].n, secCode = (si) => D.sectors[si].c;
const pct = (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';

// ---- 近 30 个交易日窗口 ----
const WIN = 30;
const d30 = dates.slice(-WIN);

// ---- 节奏观察（近 30 日） ----
let swaps = 0, streak = 1, bestStreak = 1, bestStreakSec = null, bestStreakEnd = null, firstSec = null;
for (let i = 0; i < d30.length; i++) {
  const c = D.champ[d30[i]]; if (!c) continue;
  if (i === 0) firstSec = c[0];
  if (i > 0 && D.champ[d30[i - 1]]) {
    const p = D.champ[d30[i - 1]];
    if (p[0] !== c[0]) { swaps++; streak = 1; } else streak++;
    if (streak > bestStreak) { bestStreak = streak; bestStreakSec = c[0]; bestStreakEnd = d30[i]; }
  }
}
const bestStart = (() => { const idx = d30.indexOf(bestStreakEnd); return d30[idx - bestStreak + 1]; })();
const note = `近 ${d30.length} 个交易日里榜首 ${swaps} 次易主；${secName(bestStreakSec)} ${bestStart.slice(5)} 至 ${bestStreakEnd.slice(5)} 连续 ${bestStreak} 个交易日霸榜，为近 30 日最长连任。`;

// ---- 近 30 日登顶次数 ----
const cnt30 = {};
for (const d of d30) { const c = D.champ[d]; if (c) cnt30[c[0]] = (cnt30[c[0]] || 0) + 1; }
const topChamp = Object.keys(cnt30).map(Number).sort((a, b) => cnt30[b] - cnt30[a] || a - b); // 全列（含并列），不再硬切 10 个

// ---- 近 30 日热力图：按 30 日上榜天数排序（越活跃越靠前） ----
const total30 = {};
for (const d of d30) for (const t of (D.days[d]?.top || [])) total30[t[0]] = (total30[t[0]] || 0) + 1;
const hotAll = Object.keys(total30).map(Number).sort((a, b) => total30[b] - total30[a] || a - b);
const hotCut = hotAll.length > 20 ? total30[hotAll[19]] : 0;
const hotRows = hotAll.filter((si) => total30[si] >= hotCut); // 第 20 名并列的一起列，不再任砍
const rankOf = {}; // date → Map(si → rank 1..10)
for (const d of d30) { const m = new Map(); (D.days[d]?.top || []).forEach((t, i) => m.set(t[0], i + 1)); rankOf[d] = m; }
// 色块热力图：颜色深度 = 当日强度排名（1 最强 = 最深）；不显示数字
const heatA = (rk) => (rk <= 2 ? 1 : rk <= 4 ? 0.82 : rk <= 6 ? 0.64 : rk <= 8 ? 0.46 : 0.30);
const heatBg = (rk) => `rgba(255,88,74,${heatA(rk)})`;
const heatCells = (() => {
  const out = [];
  out.push('<span class="hn hd">板块</span>');
  d30.forEach((d, i) => out.push(`<span class="hcell hdate">${i === 0 || i === d30.length - 1 || i % 6 === 0 ? d.slice(5) : ''}</span>`));
  for (const si of hotRows) {
    out.push(`<span class="hn" title="${esc(secName(si))} · 近 30 日上榜 ${total30[si]} 天">${esc(secName(si))}<em>${total30[si]}</em></span>`);
    for (const d of d30) {
      const rk = rankOf[d].get(si);
      out.push(rk ? `<span class="hcell" style="background:${heatBg(rk)}" title="${d.slice(5)} · 第 ${rk} 名"></span>` : '<span class="hcell"></span>');
    }
  }
  return out.join('');
})();
const heatLegend = [0.30, 0.46, 0.64, 0.82, 1].map((a) => `<i style="background:rgba(255,88,74,${a})"></i>`).join('');

// ---- 默认当日 TOP10 ----
function top10Html(date) {
  const top = D.days[date]?.top || [];
  const prev = dates[dates.indexOf(date) - 1];
  const prevTop = prev ? (D.days[prev]?.top || []) : [];
  const prevRank = new Map(prevTop.map((t, i) => [t[0], i + 1]));
  const max = Math.max(...top.map((t) => t[1]));
  return top.map((t, i) => {
    const si = t[0], rank = i + 1, pr = prevRank.get(si);
    let badge = '';
    if (!pr) badge = '<span class="bd new">新进</span>';
    else if (pr > rank) badge = `<span class="bd up">↑${pr - rank}</span>`;
    else if (pr < rank) badge = `<span class="bd dn">↓${rank - pr}</span>`;
    return `<div class="row"><div class="rk">${rank}</div><div class="nm"><b>${esc(secName(si))}</b><span class="cd">${secCode(si)} ${badge}</span></div><div class="bar"><i style="width:${(Math.sqrt(t[1] / max) * 100).toFixed(1)}%"></i></div><div class="sc">${t[1].toLocaleString()}</div></div>`;
  }).join('');
}

const html = `<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A股 板块强度</title><style>
:root{--bg:#0f1420;--card:#151d2c;--line:#26324a;--fg:#e6edf7;--fg2:#9aa7bd;--red:#e0453a;--grn:#2f9e6e;--acc:#5aaaff}
body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:10px 10px 30px}
.wrap{max-width:980px;margin:0 auto}
header{display:flex;justify-content:space-between;align-items:center;margin:4px 2px 10px;gap:8px;flex-wrap:wrap}
h1{font-size:19px;margin:0}h1 span{font-size:12px;color:var(--fg2);font-weight:400;margin-left:6px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 10px;margin-bottom:10px}
.ttl{display:flex;justify-content:space-between;align-items:baseline;font-weight:600;font-size:14px;margin-bottom:6px;gap:6px;flex-wrap:wrap}
.ttl small{font-weight:400;color:var(--fg2);font-size:11px}
.row{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.05)}
.row:last-child{border-bottom:0}
.rk{width:18px;text-align:center;font-weight:700;color:var(--fg2)}
.row:nth-child(1) .rk,.row:nth-child(2) .rk,.row:nth-child(3) .rk{color:#ff8e84}
.nm{width:128px;line-height:1.25}.nm b{display:block;font-size:13px}.cd{font-size:10.5px;color:var(--fg2)}
.bd{font-size:10px;margin-left:3px;padding:0 4px;border-radius:4px}.bd.new{background:#3a2a12;color:#ffb95a}.bd.up{color:var(--red)}.bd.dn{color:var(--grn)}
.bar{flex:1;height:8px;background:rgba(255,255,255,.06);border-radius:4px;overflow:hidden}.bar i{display:block;height:100%;background:linear-gradient(90deg,#c0392b,#ff6b5e);border-radius:4px}
.sc{width:56px;text-align:right;font-weight:700;color:#ff7a6e;font-variant-numeric:tabular-nums}
.note{font-size:11.5px;color:var(--fg2);line-height:1.6;border-left:2px solid var(--red);padding:4px 10px;margin:8px 0}
.pills{display:flex;flex-wrap:wrap;gap:6px}.pill{font-size:11px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;color:var(--fg2)}.pill b{color:var(--fg);margin-left:3px}
.hm{display:grid;grid-template-columns:100px repeat(30,minmax(0,1fr));gap:5px 3px;align-items:center}
.hm .hn{font-size:11.5px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--fg)}
.hm .hn em{font-style:normal;font-size:10px;color:var(--fg2);margin-left:4px}
.hm .hcell{height:13px;border-radius:3px;display:block}
.hm .hdate{background:none;height:auto;font-size:9px;color:var(--fg2);white-space:nowrap;overflow:visible;line-height:1}
.hm .hd{background:none;font-size:9.5px;color:var(--fg2);font-weight:400}
.hmleg{align-items:center}.hmleg .lg{display:inline-flex;gap:2px;margin-right:2px}
.hmhint{font-size:11px;color:var(--fg2);line-height:1.5;margin:-2px 0 6px}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.seg button{background:var(--card);color:var(--fg2);border:0;padding:2px 9px;font-size:11px;cursor:pointer}
.seg button.on{background:#2a3a55;color:var(--fg)}
select{background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:3px 6px;font-size:12px}
svg{width:100%;height:auto;display:block}
.legend{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:10px;color:var(--fg2);margin-top:4px}.legend i{display:inline-block;width:12px;height:10px;border-radius:2px;margin-right:2px}
.foot{font-size:10.5px;color:var(--fg2);line-height:1.7;margin-top:8px}
@media(max-width:560px){.nm{width:98px}.sc{width:48px}.hm{grid-template-columns:74px repeat(30,minmax(0,1fr));gap:3px 2px}.hm .hn{font-size:9.5px}.hm .hn em{font-size:8.5px;margin-left:2px}.hm .hcell{height:11px;border-radius:2px}.hm .hdate{font-size:7.5px}.hm .hd{font-size:8.5px}}
</style></head><body><div class="wrap">
<header><h1>板块强度<span class="mhelp">同花顺概念指数 · 三因子（涨幅 / 量能 / 持续）</span></h1><select id="dt"></select></header>
<div class="card"><div class="ttl"><div>强度排名 TOP 10</div><small id="dtinfo"></small></div><div id="top10">${top10Html(last)}</div>
<div class="note" id="note"></div></div>
<div class="card"><div class="ttl"><div>榜首强度走势 <span class="muted" id="trInfo"></span></div><div class="seg" id="seg"></div></div><svg id="trend" viewBox="0 0 520 190"></svg></div>
<div class="card"><div class="ttl"><div>近 30 日登顶次数</div><small>共 ${d30.length} 个交易日 · ${topChamp.length} 个板块登顶过 · 并列全列</small></div><div class="pills">${topChamp.map((si) => `<span class="pill">${esc(secName(si))}<b>${cnt30[si]}</b></span>`).join('')}</div></div>
<div class="card"><div class="ttl"><div>近 30 日上榜热力图</div><div class="seg" id="hmSeg"><button data-m="top" class="on">按当日 TOP 10</button><button data-m="act">按 30 日活跃</button></div></div>
<div class="hmhint mhelp" id="hmHint"></div>
<div class="hm" id="hm"></div>
<div class="legend hmleg"><span>弱</span><span class="lg">${heatLegend}</span><span>强</span><span style="margin-left:8px">空白 = 未进前 10</span></div></div>
<div class="foot">口径：同花顺概念指数（885xxx / 886xxx）；每日动态池 = 剔除 ST/次新/融资融券等交易属性类后，按当日成交额取前 ${D.rules.pool.replace(/[^0-9]/g, '')} 个概念。<br>
三因子：当日涨幅 ${D.rules.weights.r1 * 100}% + 量能（ln 当日成交额 / 过去20日均额）${D.rules.weights.amt * 100}% + 持续（近 5 日累计涨幅）${D.rules.weights.r5 * 100}%；每因子做稳健 z（中位数/MAD，截断 ±3）后加权，强度分 S = 1000·e<sup>Z</sup>。<br>
数据：同花顺（主源），生成于 ${D.generatedAt.slice(0, 16).replace('T', ' ')} UTC。仅作统计参考，不构成投资建议。</div>
</div>
<script>
const DATA = ${JSON.stringify({ sectors: D.sectors, days: D.days, dates, champ: D.champ, weights: D.rules.weights })};
const names = DATA.sectors.map((s) => s.n), codes = DATA.sectors.map((s) => s.c);
const sel = document.getElementById('dt'), topEl = document.getElementById('top10'), info = document.getElementById('dtinfo');
DATA.dates.slice().reverse().forEach((d) => { const o = document.createElement('option'); o.value = d; o.textContent = d; sel.appendChild(o); });
sel.value = DATA.dates[DATA.dates.length - 1];
function fmt(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
function top10(list, date) {
  const idx = DATA.dates.indexOf(date), prev = idx > 0 ? DATA.days[DATA.dates[idx - 1]] : null;
  const pr = new Map(((prev || {}).top || []).map((t, i) => [t[0], i + 1]));
  const mx = Math.max(...list.map((t) => t[1]), 1);
  return list.map((t, i) => {
    const si = t[0], rk = i + 1, p = pr.get(si); let bd = '';
    if (!p) bd = '<span class="bd new">新进</span>';
    else if (p > rk) bd = '<span class="bd up">↑' + (p - rk) + '</span>';
    else if (p < rk) bd = '<span class="bd dn">↓' + (rk - p) + '</span>';
    return '<div class="row"><div class="rk">' + rk + '</div><div class="nm"><b>' + names[si] + '</b><span class="cd">' + codes[si] + ' ' + bd + '</span></div><div class="bar"><i style="width:' + (Math.sqrt(t[1] / mx) * 100).toFixed(1) + '%"></i></div><div class="sc">' + t[1].toLocaleString() + '</div></div>';
  }).join('');
}
function draw(date) {
  const top = (DATA.days[date] || {}).top || [];
  topEl.innerHTML = top10(top, date);
  info.textContent = date + ' · 池内 ' + ((DATA.days[date] || {}).n || 0) + ' 个概念';
  const nt = document.getElementById('note');
  const p1 = top[0];
  nt.textContent = p1 ? (date + ' 榜首：' + names[p1[0]] + '（' + p1[1].toLocaleString() + ' 分，当日 ' + fmt(p1[2]) + '，近5日 ' + fmt(p1[3]) + '）') : '';
  drawHeat(date);
}
// ---- 上榜热力图：默认与上方「强度排名 TOP 10」同批同序；可切「按 30 日活跃」 ----
const hmEl = document.getElementById('hm'), hmSeg = document.getElementById('hmSeg'), hmHint = document.getElementById('hmHint');
let hmMode = 'top';
const heatA2 = (rk) => (rk <= 2 ? 1 : rk <= 4 ? 0.82 : rk <= 6 ? 0.64 : rk <= 8 ? 0.46 : 0.30);
function drawHeat(date) {
  const di = DATA.dates.indexOf(date);
  const win = DATA.dates.slice(Math.max(0, di - 29), di + 1);
  const cnt = {}, rank = {};
  for (const d of win) {
    const top = (DATA.days[d] || {}).top || [];
    top.forEach((t, i) => { const si = t[0]; cnt[si] = (cnt[si] || 0) + 1; if (!rank[si]) rank[si] = {}; rank[si][d] = i + 1; });
  }
  let rows;
  if (hmMode === 'top') {
    rows = ((DATA.days[date] || {}).top || []).map((t) => t[0]);
    hmHint.textContent = '行 = 上方「强度排名 TOP 10」的同一批、同一顺序（' + date + '）· 色越深 = 当日排名越靠前 · 空白 = 当日未进前 10';
  } else {
    const all = Object.keys(cnt).map(Number).sort((a, b) => cnt[b] - cnt[a] || a - b);
    const cut = all.length > 20 ? cnt[all[19]] : 0;
    rows = all.filter((si) => cnt[si] >= cut);
    hmHint.textContent = '行 = 近 30 个交易日上榜天数 ≥ 第 20 名的所有板块（并列全列）· 色越深 = 当日排名越靠前';
  }
  const out = ['<span class="hn hd">板块</span>'];
  win.forEach((d, i) => out.push('<span class="hcell hdate">' + (i === 0 || i === win.length - 1 || i % 6 === 0 ? d.slice(5) : '') + '</span>'));
  for (const si of rows) {
    out.push('<span class="hn" title="' + names[si] + ' · 近30日上榜 ' + (cnt[si] || 0) + ' 天">' + names[si] + '<em>' + (cnt[si] || 0) + '</em></span>');
    for (const d of win) {
      const rk = rank[si] && rank[si][d];
      out.push(rk ? '<span class="hcell" style="background:rgba(255,88,74,' + heatA2(rk) + ')" title="' + d.slice(5) + ' · 第 ' + rk + ' 名"></span>' : '<span class="hcell"></span>');
    }
  }
  hmEl.innerHTML = out.join('');
}
hmSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; hmMode = b.dataset.m; [...hmSeg.children].forEach((x) => x.classList.toggle('on', x === b)); drawHeat(sel.value); });
sel.addEventListener('change', () => draw(sel.value));
draw(sel.value);

// ---- 榜首强度走势：可切 近30日 / 近90日 / 全部 ----
const RANGES = [{ k: 30, label: '近30日' }, { k: 90, label: '近90日' }, { k: 0, label: '全部' }];
let curRange = 30, curTrend = null;
const trendEl = document.getElementById('trend'), segEl = document.getElementById('seg'), trInfo = document.getElementById('trInfo');
function drawTrend() {
  const all = DATA.dates.map((d) => ({ d, c: DATA.champ[d] })).filter((x) => x.c);
  const arr = curRange ? all.slice(-curRange) : all;
  curTrend = arr;
  const W = 520, H = 190, P = { l: 40, r: 16, t: 14, b: 24 };
  const maxS = Math.max(...arr.map((x) => x.c[1])), minS = Math.min(...arr.map((x) => x.c[1]));
  const logMax = Math.log10(maxS * 1.1), logMin = Math.floor(Math.log10(minS)) - 0.1;
  const xOf = (i) => P.l + (i / (arr.length - 1)) * (W - P.l - P.r);
  const yOf = (s) => P.t + (1 - (Math.log10(s) - logMin) / (logMax - logMin)) * (H - P.t - P.b);
  let s = '';
  for (let g = 2; g <= 5; g++) {
    const v = 10 ** g;
    if (Math.log10(v) < logMin || Math.log10(v) > logMax) continue;
    const y = yOf(v);
    s += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(255,255,255,.08)"/><text x="' + (P.l - 4) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#8a94a6">' + (v >= 1e4 ? v / 1e4 + '万' : v) + '</text>';
  }
  s += '<polyline fill="none" stroke="#e0453a" stroke-width="1.2" points="' + arr.map((x, i) => xOf(i).toFixed(1) + ',' + yOf(x.c[1]).toFixed(1)).join(' ') + '"/>';
  // x 轴：最多 6 个刻度
  const nLab = Math.min(6, arr.length);
  for (let k = 0; k < nLab; k++) {
    const i = Math.round(k * (arr.length - 1) / (nLab - 1));
    const anchor = k === 0 ? 'start' : k === nLab - 1 ? 'end' : 'middle';
    const x = k === 0 ? P.l : k === nLab - 1 ? W - P.r : xOf(i);
    s += '<text x="' + x.toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '" font-size="8.5" fill="#8a94a6">' + arr[i].d.slice(2) + '</text>';
  }
  const pk = arr.reduce((best, x, i) => (x.c[1] >= arr[best].c[1] ? i : best), 0);
  s += '<circle cx="' + xOf(pk).toFixed(1) + '" cy="' + yOf(arr[pk].c[1]).toFixed(1) + '" r="3" fill="#e0453a"/><text x="' + Math.min(W - 120, Math.max(P.l, xOf(pk) - 40)).toFixed(1) + '" y="' + Math.max(11, yOf(arr[pk].c[1]) - 6).toFixed(1) + '" font-size="9" fill="#ff8e84">最高 ' + arr[pk].c[1].toLocaleString() + ' · ' + names[arr[pk].c[0]] + ' ' + arr[pk].d.slice(5) + '</text>';
  trendEl.innerHTML = s;
  trInfo.textContent = '对数坐标 · ' + arr[0].d + ' ~ ' + arr[arr.length - 1].d + '（' + arr.length + ' 天）';
  [...segEl.children].forEach((b) => b.classList.toggle('on', +b.dataset.k === curRange));
}
segEl.innerHTML = RANGES.map((r) => '<button data-k="' + r.k + '"' + (r.k === curRange ? ' class="on"' : '') + '>' + r.label + '</button>').join('');
segEl.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; curRange = +b.dataset.k; drawTrend(); });
drawTrend();

</script></body></html>`;
writeFileSync('sector-strength.html', html);
injectHide('sector-strength.html');
console.log('sector-strength.html', (html.length / 1024).toFixed(0), 'KB', 'dates', dates.length, 'last', last);
