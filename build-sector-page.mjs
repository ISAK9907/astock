// 板块强度页（自包含 HTML）：TOP10 + 榜首走势 + 登顶次数 + 月度热力图
import { readFileSync, writeFileSync } from 'node:fs';
const D = JSON.parse(readFileSync('sector-strength.json', 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dates = Object.keys(D.days).sort();
const last = dates[dates.length - 1];
const secName = (si) => D.sectors[si].n, secCode = (si) => D.sectors[si].c;
const pct = (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const cls = (v) => (v >= 0 ? 'up' : 'down');

// ---- 节奏观察 ----
let swaps = 0, streak = 1, bestStreak = 1, bestStreakSec = null, bestStreakEnd = null, curSec = null, firstSec = null;
for (let i = 0; i < dates.length; i++) {
  const c = D.champ[dates[i]]; if (!c) continue;
  if (i === 0 || !firstSec) firstSec = c[0];
  if (i > 0 && D.champ[dates[i - 1]]) {
    const p = D.champ[dates[i - 1]];
    if (p[0] !== c[0]) { swaps++; streak = 1; } else streak++;
    if (streak > bestStreak) { bestStreak = streak; bestStreakSec = c[0]; bestStreakEnd = dates[i]; }
  }
  curSec = c[0];
}
const champions = Object.keys(D.cnt).map(Number);
const bestStart = (() => { const idx = dates.indexOf(bestStreakEnd); return dates[idx - bestStreak + 1]; })();
const note = `${dates.length} 个交易日里榜首 ${swaps} 次易主，${champions.length} 个板块先后登顶；${secName(bestStreakSec)} ${bestStart.slice(5)} 至 ${bestStreakEnd.slice(5)} 连续 ${bestStreak} 个交易日霸榜，为区间最长连任。`;

// ---- 登顶次数 ----
const topChamp = champions.sort((a, b) => D.cnt[b] - D.cnt[a]).slice(0, 10);

// ---- 月度上榜热力图 ----
const months = [...new Set(dates.map((d) => d.slice(0, 7)))].sort();
const total = {};
for (const d of dates) for (const t of (D.days[d]?.top || [])) total[t[0]] = (total[t[0]] || 0) + 1;
const hotRows = Object.keys(total).map(Number).sort((a, b) => total[b] - total[a]).slice(0, 30);
const heatColor = (c) => (c >= 17 ? '#8f1f14' : c >= 12 ? '#c0392b' : c >= 8 ? '#e0665a' : c >= 5 ? '#ee9f96' : c >= 3 ? '#f6c6bf' : c >= 1 ? '#fbe3de' : 'transparent');

// ---- 榜首走势 ----
const trend = dates.map((d) => D.champ[d]).filter(Boolean);
const W = 520, H = 190, P = { l: 40, r: 10, t: 10, b: 22 };
const maxS = Math.max(...trend.map((t) => t[1]));
const minS = Math.min(...trend.map((t) => t[1]));
const logMax = Math.log10(maxS * 1.1), logMin = Math.floor(Math.log10(minS)) - 0.1;
const xOf = (i) => P.l + (i / (trend.length - 1)) * (W - P.l - P.r);
const yOf = (s) => P.t + (1 - (Math.log10(s) - logMin) / (logMax - logMin)) * (H - P.t - P.b);
let trendSvg = '';
for (let g = 2; g <= 5; g++) {
  const v = 10 ** g;
  if (Math.log10(v) < logMin || Math.log10(v) > logMax) continue;
  const y = yOf(v);
  trendSvg += `<line x1="${P.l}" x2="${W - P.r}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,.08)"/><text x="${P.l - 4}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#8a94a6">${v >= 1e4 ? v / 1e4 + '万' : v}</text>`;
}
trendSvg += `<polyline fill="none" stroke="#e0453a" stroke-width="1.2" points="${trend.map((t, i) => `${xOf(i).toFixed(1)},${yOf(t[1]).toFixed(1)}`).join(' ')}"/>`;
// x labels: 每 ~5 个月一个刻度，避免重叠
{
  const labStep = Math.max(1, Math.ceil(months.length / 6));
  let firstOf = {};
  dates.forEach((d, i) => { const ym = d.slice(0, 7); if (!(ym in firstOf)) firstOf[ym] = i; });
  months.forEach((m, mi) => {
    if (mi % labStep !== 0 && mi !== months.length - 1) return;
    const i = firstOf[m];
    const anchor = mi === months.length - 1 ? 'end' : 'middle';
    const x = mi === months.length - 1 ? W - P.r : Math.min(W - P.r - 16, xOf(i));
    trendSvg += `<text x="${x.toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" font-size="8.5" fill="#8a94a6">${m.slice(2)}</text>`;
  });
}
const peakIdx = trend.findIndex((t) => t[1] === maxS);
trendSvg += `<circle cx="${xOf(peakIdx).toFixed(1)}" cy="${yOf(maxS).toFixed(1)}" r="3" fill="#e0453a"/><text x="${Math.min(W - 90, xOf(peakIdx)).toFixed(1)}" y="${(yOf(maxS) - 6).toFixed(1)}" font-size="9" fill="#ff8e84">最高 ${maxS.toLocaleString()} · ${esc(secName(trend[peakIdx][0]))} ${dates[peakIdx].slice(5)}</text>`;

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

const rowHeat = (si) => months.map((m) => {
  const c = (D.mom[m] && D.mom[m][si]) || 0;
  return `<td style="background:${heatColor(c)};color:${c >= 8 ? '#fff' : '#3a1a15'}">${c || ''}</td>`;
}).join('');

const html = `<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A股 板块强度</title><style>
:root{--bg:#0f1420;--card:#151d2c;--line:#26324a;--fg:#e6edf7;--fg2:#9aa7bd;--red:#e0453a;--grn:#2f9e6e;--acc:#5aaaff}
body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:10px 10px 30px}
.wrap{max-width:980px;margin:0 auto}
header{display:flex;justify-content:space-between;align-items:center;margin:4px 2px 10px}
h1{font-size:19px;margin:0}h1 span{font-size:12px;color:var(--fg2);font-weight:400;margin-left:6px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 10px;margin-bottom:10px}
.ttl{display:flex;justify-content:space-between;align-items:baseline;font-weight:600;font-size:14px;margin-bottom:6px}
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
.heat{width:100%;border-collapse:collapse;font-size:10.5px}.heat td{text-align:center;height:17px;min-width:15px}.heat th{font-weight:400;color:var(--fg2);font-size:10px;padding:0 2px 2px}.heat td:first-child{text-align:left;padding-right:6px;white-space:nowrap;color:var(--fg)}
select{background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:3px 6px;font-size:12px}
svg{width:100%;height:auto;display:block}
.legend{display:flex;gap:8px;align-items:center;font-size:10px;color:var(--fg2);margin-top:4px}.legend i{display:inline-block;width:12px;height:10px;border-radius:2px;margin-right:2px}
.foot{font-size:10.5px;color:var(--fg2);line-height:1.7;margin-top:8px}
@media(max-width:560px){.nm{width:104px}.sc{width:48px}.heat{table-layout:fixed;width:100%;font-size:8.5px}.heat th,.heat td{padding:0;min-width:0;height:15px}.heat td:first-child,.heat th:first-child{width:80px;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.heat th{font-size:8.5px}}
</style></head><body><div class="wrap">
<header><h1>板块强度<span>同花顺概念指数 · 三因子（涨幅 / 量能 / 持续）</span></h1><select id="dt"></select></header>
<div class="card"><div class="ttl"><div>强度排名 TOP 10</div><small id="dtinfo"></small></div><div id="top10">${top10Html(last)}</div>
<div class="note" id="note">${esc(note)}</div></div>
<div class="card"><div class="ttl"><div>榜首强度走势</div><small>对数坐标 · 区间 ${D.from} ~ ${D.to}</small></div><svg id="trend" viewBox="0 0 ${W} ${H}">${trendSvg}</svg></div>
<div class="card"><div class="ttl"><div>登顶次数 TOP 10</div><small>共 ${dates.length} 个交易日</small></div><div class="pills">${topChamp.map((si) => `<span class="pill">${esc(secName(si))}<b>${D.cnt[si]}</b></span>`).join('')}</div></div>
<div class="card"><div class="ttl"><div>月度上榜热力图</div><small>每个格 = 该板块当月进入前 10 的天数 · 近 30 个月</small></div>
<div style="overflow-x:auto"><table class="heat"><thead><tr><th rowspan="2">板块</th>${(() => { const g = []; months.forEach((m) => { const y = m.slice(2, 4); if (!g.length || g[g.length - 1].y !== y) g.push({ y, n: 1 }); else g[g.length - 1].n++; }); return g.map((x) => `<th colspan="${x.n}" style="border-bottom:1px solid var(--line)">20${x.y}</th>`).join(''); })()}</tr><tr>${months.map((m) => `<th>${m.slice(5)}</th>`).join('')}</tr></thead><tbody>${hotRows.map((si) => `<tr><td>${esc(secName(si))}</td>${rowHeat(si)}</tr>`).join('')}</tbody></table></div>
<div class="legend"><span><i style="background:#fbe3de"></i>1-2</span><span><i style="background:#f6c6bf"></i>3-4</span><span><i style="background:#ee9f96"></i>5-7</span><span><i style="background:#e0665a"></i>8-11</span><span><i style="background:#c0392b"></i>12-16</span><span><i style="background:#8f1f14"></i>17+</span></div></div>
<div class="foot">口径：同花顺概念指数（885xxx / 886xxx）；每日动态池 = 剔除 ST/次新/融资融券等交易属性类后，按当日成交额取前 ${D.rules.pool.replace(/[^0-9]/g, '')} 个概念。<br>
三因子：当日涨幅 ${D.rules.weights.r1 * 100}% + 量能（ln 当日成交额 / 过去20日均额）${D.rules.weights.amt * 100}% + 持续（近 5 日累计涨幅）${D.rules.weights.r5 * 100}%；每因子做稳健 z（中位数/MAD，截断 ±3）后加权，强度分 S = 1000·e<sup>Z</sup>。<br>
数据：同花顺（主源），生成于 ${D.generatedAt.slice(0, 16).replace('T', ' ')} UTC。仅作统计参考，不构成投资建议。</div>
</div>
<script>
const DATA = ${JSON.stringify({ sectors: D.sectors, days: D.days, dates, weights: D.rules.weights })};
const names = DATA.sectors.map((s) => s.n), codes = DATA.sectors.map((s) => s.c);
const sel = document.getElementById('dt'), topEl = document.getElementById('top10'), info = document.getElementById('dtinfo');
DATA.dates.slice().reverse().forEach((d) => { const o = document.createElement('option'); o.value = d; o.textContent = d; sel.appendChild(o); });
sel.value = DATA.dates[DATA.dates.length - 1];
function fmt(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
function draw(date) {
  const top = (DATA.days[date] || {}).top || [];
  const idx = DATA.dates.indexOf(date), prev = idx > 0 ? DATA.days[DATA.dates[idx - 1]] : null;
  const pr = new Map(((prev || {}).top || []).map((t, i) => [t[0], i + 1]));
  const mx = Math.max(...top.map((t) => t[1]), 1);
  topEl.innerHTML = top.map((t, i) => {
    const si = t[0], rk = i + 1, p = pr.get(si); let bd = '';
    if (!p) bd = '<span class="bd new">新进</span>';
    else if (p > rk) bd = '<span class="bd up">↑' + (p - rk) + '</span>';
    else if (p < rk) bd = '<span class="bd dn">↓' + (rk - p) + '</span>';
    return '<div class="row"><div class="rk">' + rk + '</div><div class="nm"><b>' + names[si] + '</b><span class="cd">' + codes[si] + ' ' + bd + '</span></div><div class="bar"><i style="width:' + (Math.sqrt(t[1] / mx) * 100).toFixed(1) + '%"></i></div><div class="sc">' + t[1].toLocaleString() + '</div></div>';
  }).join('');
  info.textContent = date + ' · 池内 ' + ((DATA.days[date] || {}).n || 0) + ' 个概念';
  const nt = document.getElementById('note');
  const p1 = DATA.days[date] ? top[0] : null;
  nt.textContent = p1 ? (date + ' 榜首：' + names[p1[0]] + '（' + p1[1].toLocaleString() + ' 分，当日 ' + fmt(p1[2]) + '，近5日 ' + fmt(p1[3]) + '）') : '';
}
sel.addEventListener('change', () => draw(sel.value));
draw(sel.value);
</script></body></html>`;
writeFileSync('sector-strength.html', html);
console.log('sector-strength.html', (html.length / 1024).toFixed(0), 'KB', 'dates', dates.length, 'last', last);
