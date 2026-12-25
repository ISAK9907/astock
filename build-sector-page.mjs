// 板块涨幅榜（自包含 HTML）：涨幅 TOP10 + 榜首走势(30/90/全部) + 近30日登顶次数 + 近30日热力图（v2：按当日涨幅排序，不用三因子打分）
import { readFileSync, writeFileSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';
const D = JSON.parse(readFileSync('sector-strength.json', 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dates = Object.keys(D.days).sort();
const last = dates[dates.length - 1];
const secName = (si) => D.sectors[si].n, secCode = (si) => D.sectors[si].c;

const WIN = 30;
const d30 = dates.slice(-WIN);
const heatLegend = [0.30, 0.46, 0.64, 0.82, 1].map((a) => `<i style="background:rgba(255,88,74,${a})"></i>`).join('');

const html = `<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A股 板块涨幅榜</title><style>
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
.sc.dn{color:#4cc38a}
.sc small{display:block;font-weight:400;font-size:10px;color:var(--fg2);margin-top:1px}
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
<header><h1>板块涨幅榜<span class="mhelp">同花顺概念指数 · 当日成交额前 100 · 按当日涨幅排序</span></h1><select id="dt"></select></header>
<div class="card"><div class="ttl"><div>涨幅排名 TOP 10</div><small id="dtinfo"></small></div><div id="top10"></div>
<div class="note" id="note"></div></div>
<div class="card"><div class="ttl"><div>涨幅榜首走势 <span class="muted" id="trInfo"></span></div><div class="seg" id="seg"></div></div><svg id="trend" viewBox="0 0 520 190"></svg></div>
<div class="card"><div class="ttl"><div>近 30 日登顶次数</div><small id="champInfo"></small></div><div class="pills" id="pills"></div></div>
<div class="card"><div class="ttl"><div>近 30 日上榜热力图</div><div class="seg" id="hmSeg"><button data-m="top" class="on">按当日 TOP 10</button><button data-m="act">按 30 日活跃</button></div></div>
<div class="hmhint mhelp" id="hmHint"></div>
<div class="hm" id="hm"></div>
<div class="legend hmleg"><span>弱</span><span class="lg">${heatLegend}</span><span>强</span><span style="margin-left:8px">空白 = 未进前 10</span></div></div>
<div class="foot">口径：同花顺概念指数（885xxx / 886xxx）日 K；概念池 = 同花顺概念中剔除 ST/次新/融资融券等交易属性、事件类后 ${D.sectors.length} 个；每天先取<b>当日成交额前 100</b> 个概念作为池，再按<b>当日涨跌幅（%）从高到低</b>排序（同涨幅按成交额）。<br>
红涨绿跌。「上榜」= 当日涨幅前 10；「登顶」= 当日涨幅第 1 名；走势图 = 每日涨幅第 1 名的当日涨幅。数据：同花顺（主源），生成于 ${D.generatedAt.slice(0, 16).replace('T', ' ')} UTC。仅作统计参考，不构成投资建议。</div>
</div>
<script>
const DATA = ${JSON.stringify({ sectors: D.sectors, days: D.days, dates, champ: D.champ })};
const names = DATA.sectors.map((s) => s.n), codes = DATA.sectors.map((s) => s.c);
const sel = document.getElementById('dt'), topEl = document.getElementById('top10'), info = document.getElementById('dtinfo');
DATA.dates.slice().reverse().forEach((d) => { const o = document.createElement('option'); o.value = d; o.textContent = d; sel.appendChild(o); });
sel.value = DATA.dates[DATA.dates.length - 1];
function fmt(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
function top10(list, date) {
  const idx = DATA.dates.indexOf(date), prev = idx > 0 ? DATA.days[DATA.dates[idx - 1]] : null;
  const pr = new Map(((prev || {}).top || []).map((t, i) => [t[0], i + 1]));
  const mx = Math.max(...list.map((t) => t[1]), 0.01);
  return list.map((t, i) => {
    const si = t[0], rk = i + 1, r1 = t[1], amt = t[2], r5 = t[3], p = pr.get(si); let bd = '';
    if (!p) bd = '<span class="bd new">新进</span>';
    else if (p > rk) bd = '<span class="bd up">↑' + (p - rk) + '</span>';
    else if (p < rk) bd = '<span class="bd dn">↓' + (rk - p) + '</span>';
    const cls = r1 < 0 ? 'sc dn' : 'sc';
    return '<div class="row"><div class="rk">' + rk + '</div><div class="nm"><b>' + names[si] + '</b><span class="cd">' + codes[si] + ' ' + bd + '</span></div><div class="bar"><i style="width:' + (Math.max(0, Math.sqrt(r1 / mx)) * 100).toFixed(1) + '%"></i></div><div class="' + cls + '">' + fmt(r1) + '<small>' + amt.toFixed(0) + ' 亿</small></div></div>';
  }).join('');
}
function draw(date) {
  const top = (DATA.days[date] || {}).top || [];
  topEl.innerHTML = top10(top, date);
  info.textContent = date + ' · 池内 ' + ((DATA.days[date] || {}).n || 0) + ' 个概念';
  const nt = document.getElementById('note');
  const p1 = top[0];
  nt.textContent = p1 ? (date + ' 榜首：' + names[p1[0]] + '（' + fmt(p1[1]) + '，成交 ' + p1[2].toFixed(1) + ' 亿，近5日 ' + fmt(p1[3]) + '）') : '';
  drawHeat(date);
}
// ---- 上榜热力图：默认与上方「涨幅排名 TOP 10」同批同序；可切「按 30 日活跃」 ----
const hmEl = document.getElementById('hm'), hmSeg = document.getElementById('hmSeg'), hmHint = document.getElementById('hmHint');
let hmMode = 'top';
const heatA = (rk) => (rk <= 2 ? 1 : rk <= 4 ? 0.82 : rk <= 6 ? 0.64 : rk <= 8 ? 0.46 : 0.30);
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
    hmHint.textContent = '行 = 上方「涨幅排名 TOP 10」的同一批、同一顺序（' + date + '）· 色越深 = 当日涨幅名次越靠前（第 1 名最深）· 空白 = 当日未进前 10';
  } else {
    const all = Object.keys(cnt).map(Number).sort((a, b) => cnt[b] - cnt[a] || a - b);
    const cut = all.length > 20 ? cnt[all[19]] : 0;
    rows = all.filter((si) => cnt[si] >= cut);
    hmHint.textContent = '行 = 近 30 个交易日「当日涨幅前 10」上榜天数 ≥ 第 20 名的所有板块（并列全列）· 色越深 = 当日涨幅名次越靠前';
  }
  const out = ['<span class="hn hd">板块</span>'];
  win.forEach((d, i) => out.push('<span class="hcell hdate">' + (i === 0 || i === win.length - 1 || i % 6 === 0 ? d.slice(5) : '') + '</span>'));
  for (const si of rows) {
    out.push('<span class="hn" title="' + names[si] + ' · 近30日上榜 ' + (cnt[si] || 0) + ' 天">' + names[si] + '<em>' + (cnt[si] || 0) + '</em></span>');
    for (const d of win) {
      const rk = rank[si] && rank[si][d];
      out.push(rk ? '<span class="hcell" style="background:rgba(255,88,74,' + heatA(rk) + ')" title="' + d.slice(5) + ' · 第 ' + rk + ' 名"></span>' : '<span class="hcell"></span>');
    }
  }
  hmEl.innerHTML = out.join('');
}
hmSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; hmMode = b.dataset.m; [...hmSeg.children].forEach((x) => x.classList.toggle('on', x === b)); drawHeat(sel.value); });
sel.addEventListener('change', () => draw(sel.value));
draw(sel.value);

// ---- 近 30 日登顶次数（涨幅第 1 名） ----
(function () {
  const w = DATA.dates.slice(-30), cnt = {};
  for (const d of w) { const c = DATA.champ[d]; if (c) cnt[c[0]] = (cnt[c[0]] || 0) + 1; }
  const rows = Object.keys(cnt).map(Number).sort((a, b) => cnt[b] - cnt[a] || a - b);
  document.getElementById('champInfo').textContent = '共 ' + w.length + ' 个交易日 · ' + rows.length + ' 个板块登顶过 · 并列全列';
  document.getElementById('pills').innerHTML = rows.map((si) => '<span class="pill">' + names[si] + '<b>' + cnt[si] + '</b></span>').join('');
})();

// ---- 涨幅榜首走势：可切 近30日 / 近90日 / 全部 ----
const RANGES = [{ k: 30, label: '近30日' }, { k: 90, label: '近90日' }, { k: 0, label: '全部' }];
let curRange = 30;
const trendEl = document.getElementById('trend'), segEl = document.getElementById('seg'), trInfo = document.getElementById('trInfo');
function drawTrend() {
  const all = DATA.dates.map((d) => ({ d, c: DATA.champ[d] })).filter((x) => x.c);
  const arr = curRange ? all.slice(-curRange) : all;
  const W = 520, H = 190, P = { l: 44, r: 16, t: 18, b: 24 };
  const vs = arr.map((x) => x.c[1]);
  let vmax = Math.max(...vs), vmin = Math.min(...vs);
  const padV = Math.max(0.3, (vmax - vmin) * 0.12); vmax += padV; vmin -= padV;
  const xOf = (i) => P.l + (i / (arr.length - 1)) * (W - P.l - P.r);
  const yOf = (v) => P.t + (1 - (v - vmin) / (vmax - vmin)) * (H - P.t - P.b);
  let s = '';
  for (let g = 0; g <= 3; g++) {
    const v = vmin + (vmax - vmin) * g / 3;
    const y = yOf(v);
    s += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(255,255,255,.08)"/><text x="' + (P.l - 4) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#8a94a6">' + (v >= 0 ? '+' : '') + v.toFixed(1) + '%</text>';
  }
  s += '<polyline fill="none" stroke="#e0453a" stroke-width="1.2" points="' + arr.map((x, i) => xOf(i).toFixed(1) + ',' + yOf(x.c[1]).toFixed(1)).join(' ') + '"/>';
  const nLab = Math.min(6, arr.length);
  for (let k = 0; k < nLab; k++) {
    const i = Math.round(k * (arr.length - 1) / (nLab - 1));
    const anchor = k === 0 ? 'start' : k === nLab - 1 ? 'end' : 'middle';
    const x = k === 0 ? P.l : k === nLab - 1 ? W - P.r : xOf(i);
    s += '<text x="' + x.toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '" font-size="8.5" fill="#8a94a6">' + arr[i].d.slice(2) + '</text>';
  }
  const pk = arr.reduce((best, x, i) => (x.c[1] >= arr[best].c[1] ? i : best), 0);
  s += '<circle cx="' + xOf(pk).toFixed(1) + '" cy="' + yOf(arr[pk].c[1]).toFixed(1) + '" r="3" fill="#e0453a"/><text x="' + Math.min(W - 130, Math.max(P.l, xOf(pk) - 40)).toFixed(1) + '" y="' + Math.max(11, yOf(arr[pk].c[1]) - 6).toFixed(1) + '" font-size="9" fill="#ff8e84">最高 ' + fmt(arr[pk].c[1]) + ' · ' + names[arr[pk].c[0]] + ' ' + arr[pk].d.slice(5) + '</text>';
  trendEl.innerHTML = s;
  trInfo.textContent = '当日涨幅 · ' + arr[0].d + ' ~ ' + arr[arr.length - 1].d + '（' + arr.length + ' 天）';
  [...segEl.children].forEach((b) => b.classList.toggle('on', +b.dataset.k === curRange));
}
segEl.innerHTML = RANGES.map((r) => '<button data-k="' + r.k + '"' + (r.k === curRange ? ' class="on"' : '') + '>' + r.label + '</button>').join('');
segEl.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; curRange = +b.dataset.k; drawTrend(); });
drawTrend();

</script></body></html>`;
writeFileSync('sector-strength.html', html);
injectHide('sector-strength.html');
console.log('sector-strength.html', (html.length / 1024).toFixed(0), 'KB', 'dates', dates.length, 'last', last);
