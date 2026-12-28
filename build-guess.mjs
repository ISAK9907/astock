// 直觉训练页：盘前写下判断 → 收盘自动对答案（temperature.json → guess.html）
import { readFileSync, writeFileSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';
import { isTradingDay } from './holidays.mjs';

const T = JSON.parse(readFileSync('temperature.json', 'utf8'));
const ZONES = ['冰点', '冷', '常温', '热', '沸点'];
const zoneOf = (v) => (v < 20 ? '冰点' : v < 40 ? '冷' : v < 60 ? '常温' : v < 80 ? '热' : '沸点');
const rows = T.daily.filter((r) => r.T != null).map((r) => ({ d: r.d, T: r.T, z: zoneOf(r.T), s: r.shChg == null ? null : Math.round(r.shChg * 100) / 100, D: r.D }));
const last = rows[rows.length - 1];
const nextDay = (d) => {
  const x = new Date(d + 'T00:00:00Z');
  for (let i = 0; i < 15; i++) {
    x.setUTCDate(x.getUTCDate() + 1);
    const iso = x.toISOString().slice(0, 10);
    if (isTradingDay(iso)) return iso;
  }
  return null;
};
const D = { g: T.generatedAt, rows: rows.slice(-120), next: nextDay(last.d), last };

const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>直觉训练 · 盘前判断 → 收盘对答案</title>
<style>
:root{--bg:#0b1018;--card:#151d2c;--line:#26324a;--fg:#e6ecf6;--fg2:#9fb0c8;--fg3:#6b7c96;--red:#ff5a5a;--green:#22c55e;--blue:#5aaaff;--amber:#ffb020}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif}
.wrap{max-width:980px;margin:0 auto;padding:10px 12px 40px}
h1{font-size:20px;margin:2px 0}
.sub{color:var(--fg3);font-size:12px;margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:10px}
h2{font-size:14px;margin:0 0 8px}
.muted{color:var(--fg3);font-size:11.5px;line-height:1.6}
.q{margin:9px 0 2px;font-size:12px;color:var(--fg2)}
.choices{display:flex;flex-wrap:wrap;gap:6px;margin:5px 0 2px}
.choices button{border:1px solid var(--line);background:rgba(127,127,127,.06);color:var(--fg);border-radius:8px;padding:5px 10px;font-size:12.5px}
.choices button.on{border-color:#5aaaff;background:rgba(90,170,255,.18);color:#bfe0ff;font-weight:700}
textarea{width:100%;min-height:52px;background:rgba(127,127,127,.06);border:1px solid var(--line);border-radius:8px;color:var(--fg);font-size:13px;padding:6px;margin-top:4px}
.save{margin-top:10px;width:100%;padding:10px;border-radius:10px;border:1px solid #5aaaff;background:rgba(90,170,255,.18);color:#cfe6ff;font-size:14px;font-weight:600}
table{width:100%;border-collapse:collapse;font-size:12px}
th,td{padding:5px 3px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--fg3);font-weight:500}
.ok{color:#22c55e}.bad{color:#ff5a5a}.wait{color:var(--fg3)}
.stat{display:flex;flex-wrap:wrap;gap:8px}
.sbox{flex:1 1 120px;background:rgba(127,127,127,.06);border:1px solid var(--line);border-radius:8px;padding:6px 8px}
.sbox .k{font-size:11px;color:var(--fg3)}.sbox .v{font-size:20px;font-weight:700}
</style></head><body><div class="wrap">
<h1>直觉训练</h1>
<div class="sub">盘前写下判断 → 收盘自动对答案　·　只存在这台手机（localStorage），不上传</div>

<div class="card" id="formCard">
  <h2 id="formTitle">写下判断</h2>
  <div class="muted" id="formTip"></div>
  <div class="q">① 下一个交易日，温度档位会是？</div>
  <div class="choices" id="qZone"></div>
  <div class="q">② 上证指数会？</div>
  <div class="choices" id="qDir"></div>
  <div class="q">③ 分化（中证2000 − 沪深300）会？</div>
  <div class="choices" id="qDiv"></div>
  <div class="q">④ 一句话理由（可不填）</div>
  <textarea id="qNote" placeholder="例：冰点 + 缩量 + 跌停 66 → 明天看反抽"></textarea>
  <button class="save" id="saveBtn">保存判断</button>
  <div class="muted" id="saveMsg" style="margin-top:6px"></div>
</div>

<div class="card">
  <h2>对答案（最近 20 条）</h2>
  <div id="answers"></div>
</div>

<div class="card">
  <h2>校准</h2>
  <div class="stat" id="stats"></div>
  <div class="muted" style="margin-top:6px">命中率会随样本增加而变得可信；命中率低不要紧，重要的是<b>写下来 → 对答案 → 改口径</b>。</div>
</div>

<div class="card">
  <h2>口径</h2>
  <div class="muted">
    温度档位：冰点 &lt;20 · 冷 20–40 · 常温 40–60 · 热 60–80 · 沸点 ≥80（广度为 v2 温度，见 temperature.html）。<br>
    上证方向：涨 = 涨跌幅 &gt; 0；跌 = &lt; 0；平 = |涨跌| ≤ 0.2%。<br>
    分化：小盘强 = D &gt; 0；小盘弱 = D &lt; 0；差不多 = |D| ≤ 0.5pp。<br>
    实际值来自 temperature.json（收盘后更新）；预测存在 localStorage 的 astock.guess.v1。
  </div>
</div>

</div>
<script>
const D = ${JSON.stringify(D)};
const KEY = 'astock.guess.v1';
const $ = (s) => document.querySelector(s);
const rows = D.rows;
const byDate = {}; rows.forEach((r) => byDate[r.d] = r);
let store = {};
try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { store = {}; }
const dateShown = D.next || D.last.d; // 写判断的对象：下一个交易日
const draft = { zone: '', dir: '', div: '' };
function buildChoices(id, opts, key) {
  const el = $(id);
  el.innerHTML = opts.map((o) => '<button type="button" data-v="' + o + '">' + o + '</button>').join('');
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    draft[key] = b.getAttribute('data-v');
    el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  const saved = store[dateShown] && store[dateShown][key];
  if (saved) { draft[key] = saved; el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.getAttribute('data-v') === saved)); }
}
buildChoices('#qZone', ['冰点', '冷', '常温', '热', '沸点'], 'zone');
buildChoices('#qDir', ['涨', '跌', '平'], 'dir');
buildChoices('#qDiv', ['小盘强', '小盘弱', '差不多'], 'div');
if (store[dateShown] && store[dateShown].note) $('#qNote').value = store[dateShown].note;
$('#formTitle').textContent = '写下对 ' + dateShown + ' 的判断';
$('#formTip').textContent = D.next ? ('下一个交易日 · 上一个交易日是 ' + D.last.d + '（温度 ' + D.last.T + ' ' + D.last.z + '，上证 ' + (D.last.s > 0 ? '+' : '') + D.last.s + '%）') : '已没有下一交易日（数据走到最后一天）';
$('#saveBtn').addEventListener('click', () => {
  if (!draft.zone || !draft.dir || !draft.div) { $('#saveMsg').textContent = '三项都要选。'; return; }
  store[dateShown] = { zone: draft.zone, dir: draft.dir, div: draft.div, note: $('#qNote').value.trim(), at: new Date().toISOString() };
  try { localStorage.setItem(KEY, JSON.stringify(store)); $('#saveMsg').textContent = '已保存 ' + dateShown + ' 的判断（' + new Date().toLocaleString() + '）'; } catch (e) { $('#saveMsg').textContent = '保存失败：' + e.message; }
  renderAnswers();
});

function actualDir(r) { return r.s > 0.2 ? '涨' : r.s < -0.2 ? '跌' : '平'; }
function actualDiv(r) { return r.D > 0.5 ? '小盘强' : r.D < -0.5 ? '小盘弱' : '差不多'; }

function renderAnswers() {
  const ds = Object.keys(store).sort().reverse().slice(0, 20);
  if (!ds.length) { $('#answers').innerHTML = '<div class="muted">还没有记录。上面写完一条，收盘后会出现在这里。</div>'; return; }
  let h = '<table><thead><tr><th>日期</th><th>你的判断</th><th>实际</th><th>结果</th></tr></thead><tbody>';
  for (const d of ds) {
    const g = store[d]; const r = byDate[d];
    if (!r) { h += '<tr><td>' + d + '</td><td>' + g.zone + ' / ' + g.dir + ' / ' + g.div + '</td><td class="wait">待开盘</td><td class="wait">—</td></tr>'; continue; }
    const az = r.z, ad = actualDir(r), av = actualDiv(r);
    const zOk = g.zone === az, dOk = g.dir === ad, vOk = g.div === av;
    h += '<tr><td>' + d + '</td><td>' + g.zone + ' / ' + g.dir + ' / ' + g.div + (g.note ? '<div class="muted">' + g.note.replace(/</g, '&lt;') + '</div>' : '') + '</td>'
      + '<td>' + r.T + ' ' + az + ' / ' + (r.s > 0 ? '+' : '') + r.s.toFixed(2) + '% ' + ad + ' / ' + (r.D > 0 ? '+' : '') + (r.D == null ? '—' : r.D.toFixed(2)) + 'pp ' + av + '</td>'
      + '<td>' + (zOk ? '<span class="ok">档位✓</span>' : '<span class="bad">档位✗</span>') + ' ' + (dOk ? '<span class="ok">方向✓</span>' : '<span class="bad">方向✗</span>') + ' ' + (vOk ? '<span class="ok">分化✓</span>' : '<span class="bad">分化✗</span>') + '</td></tr>';
  }
  h += '</tbody></table>';
  $('#answers').innerHTML = h;

  const done = ds.map((d) => ({ d, g: store[d], r: byDate[d] })).filter((x) => x.r);
  let hz = done.filter((x) => x.g.zone === x.r.z).length;
  let hd = done.filter((x) => x.g.dir === actualDir(x.r)).length;
  let hv = done.filter((x) => x.g.div === actualDiv(x.r)).length;
  const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '—';
  $('#stats').innerHTML = [['已对答案', done.length + ' 次'], ['档位命中', pct(hz, done.length)], ['方向命中', pct(hd, done.length)], ['分化命中', pct(hv, done.length)]]
    .map(([k, v]) => '<div class="sbox"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('');
}
renderAnswers();
</script>
</body></html>`;

writeFileSync('guess.html', html);
injectHide('guess.html');
console.log('wrote guess.html', html.length, 'chars · next', D.next);
