const TYPE_ORDER = ['政治局会议', '中央经济工作会议', '国常会', '发布会', '证监会'];
const EV = DATA.events || [];
const ST = DATA.stats || [];
const CIDX = [['sh', '上证指数'], ['kc50', '科创50'], ['csi2000', '中证2000']];
let curType = '全部', curQ = '';
let curDetail = -1, curTerms = [], cIdx = 'sh';

(function initTheme() {
  try {
    const t = localStorage.getItem('astock.theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      document.documentElement.setAttribute('data-theme', 'light');
    }
  } catch (e) {}
})();

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 2) => {
  if (v == null || !isFinite(v)) return '<span class="na">—</span>';
  const cls = v > 0 ? 'up' : v < 0 ? 'down' : '';
  return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%</span>';
};
const fmtRaw = (v, d = 2) => {
  if (v == null || !isFinite(v)) return '—';
  return (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
};
const idxLabel = { sh: '上证', cyb: '创业板指', kc50: '科创50', csi2000: '中证2000' };

function statRow(s) {
  const on = curType === s.type;
  return '<tr class="strow' + (on ? ' on' : '') + '" onclick="setType(\'' + s.type + '\')">' +
    '<td><span class="badge b-' + s.type + '">' + s.type + '</span></td>' +
    '<td class="n">' + s.n + '</td>' +
    '<td class="n">' + fmt(s.t0.mean) + '</td>' +
    '<td class="n">' + s.t0.win + '%</td>' +
    '<td class="n">' + fmt(s.t1.mean) + '</td>' +
    '<td class="n">' + fmt(s.t5.mean) + '</td></tr>';
}
function renderStats() {
  document.getElementById('statTable').innerHTML =
    '<tr><th>类型</th><th class="n">次数</th><th class="n">T0 均值</th><th class="n">上涨率</th><th class="n">T+1</th><th class="n">T+5</th></tr>' +
    ST.map(statRow).join('');
}

function renderChips() {
  const types = ['全部'].concat(ST.map((s) => s.type));
  document.getElementById('chips').innerHTML = types.map((t) =>
    '<button class="pill' + (curType === t ? ' on' : '') + '" onclick="setType(\'' + t + '\')">' + t + '</button>'
  ).join('');
}
function setType(t) { curType = (curType === t && t !== '全部') ? '全部' : t; renderChips(); renderStats(); renderList(); window.scrollTo({ top: 0 }); }

function filtered() {
  const q = curQ.trim();
  return EV.filter((e) => {
    if (curType !== '全部' && e.type !== curType) return false;
    if (q && !(e.title + ' ' + (e.body || '')).includes(q)) return false;
    return true;
  });
}

function renderList() {
  const qEl = document.getElementById('q');
  curQ = qEl ? (qEl.value || '') : '';
  const arr = filtered();
  const el = document.getElementById('list');
  if (!arr.length) { el.innerHTML = '<div class="mini" style="padding:14px 0">没有匹配的事件</div>'; return; }
  let html = '', lastY = '';
  arr.forEach((e) => {
    const y = (e.pending ? e.date : e.t0).slice(0, 4);
    if (y !== lastY) { html += '<div class="year">' + y + '</div>'; lastY = y; }
    const i = EV.indexOf(e);
    const sh = e.idx && e.idx.sh;
    html += '<div class="ev" onclick="openDetail(' + i + ')">' +
      '<div class="ev-top"><span class="date">' + (e.pending ? e.date : e.t0) + '</span>' +
      (e.pending ? '<span class="lvl">待 T0 · ' + e.t0 + ' 开盘</span>' : '') +
      '<span class="badge b-' + e.type + '">' + e.type + '</span>' +
      (e.level ? '<span class="lvl">' + e.level + (e.levelName ? ' · ' + esc(e.levelName) : '') + '</span>' : '') +
      '</div>' +
      '<div class="ev-title">' + esc(e.title) + '</div>' +
      '<div class="ev-nums"><span>上证 T0 ' + (sh ? fmt(sh.t0) : '<span class="na">—</span>') + '</span>' +
      '<span>T+1 ' + (sh ? fmt(sh.t1) : '<span class="na">—</span>') + '</span>' +
      '<span>T+5 ' + (sh ? fmt(sh.t5) : '<span class="na">—</span>') + '</span>' +
      (e.amtChg != null ? '<span class="mini">成交额 ' + (e.amtChg > 0 ? '+' : '') + e.amtChg + '%</span>' : '') +
      '</div></div>';
  });
  el.innerHTML = html;
}

// ===================== 名词解释（只解释本事件里出现的） =====================
function termsOf(e) {
  if (!e) return [];
  const hay = [e.title || '', e.body || '', (e.agenda || []).join(' '), (e.measures || []).join(' '), (e.phrases || []).join(' ')].join(' ');
  const hits = [];
  Object.keys(GLOSS).forEach((k) => {
    if (k === e.type) return;
    const i = hay.indexOf(k);
    if (i >= 0) hits.push([i, k]);
  });
  hits.sort((a, b) => a[0] - b[0]);
  const out = hits.map((x) => x[1]);
  if (e.type && GLOSS[e.type] && out.indexOf(e.type) < 0) out.unshift(e.type);
  return out;
}

function linkTerms(txt, terms) {
  const keys = (terms && terms.length ? terms : Object.keys(GLOSS)).slice().sort((a, b) => b.length - a.length);
  let out = esc(txt);
  keys.forEach((k) => {
    const re = new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    out = out.replace(re, '<span class="term" onclick="showTerm(\'' + k + '\')">' + k + '</span>');
  });
  return out;
}

// ===================== 详情 =====================
function openDetail(i) {
  const e = EV[i];
  if (!e) return;
  curDetail = i;
  curTerms = termsOf(e);
  cIdx = 'sh';
  const sh = e.idx && e.idx.sh;
  const same = EV.filter((x) => x.type === e.type && x.idx && x.idx.sh && x.idx.sh.t0 != null);
  const st = ST.find((s) => s.type === e.type);
  let rank = '';
  if (e.pending) rank = 'T0 尚未开盘（' + e.t0 + '），本次反应待补';
  if (sh && sh.t0 != null && same.length > 1) {
    const sorted = same.map((x) => x.idx.sh.t0).sort((a, b) => b - a);
    const k = sorted.indexOf(sh.t0) + 1;
    rank = '本次 T0 ' + fmtRaw(sh.t0) + ' 在同类 ' + same.length + ' 次中排第 ' + k + ' 高';
  }
  const when = e.date + (e.time ? ' ' + e.time + ' 发布' : ' 发布（无时间）') +
    (e.pending ? ' · 盘后发布 · T0 待 ' + e.t0 + ' 开盘（行情未出）'
               : ' · ' + (e.afterClose ? '盘后 → 触发日 ' + e.t0 : '盘中 → 触发日 ' + e.t0));
  let idxRows = '';
  ['sh', 'cyb', 'kc50', 'csi2000'].forEach((k) => {
    const r = e.idx && e.idx[k];
    if (!r) { idxRows += '<tr><td>' + idxLabel[k] + '</td><td class="n na">—</td><td class="n na">—</td><td class="n na">—</td></tr>'; return; }
    idxRows += '<tr><td>' + idxLabel[k] + '</td><td class="n">' + fmt(r.t0) + '</td><td class="n">' + fmt(r.t1) + '</td><td class="n">' + fmt(r.t5) + '</td></tr>';
  });
  const bodyHtml = linkTerms(e.body || '', curTerms);
  const long = (e.body || '').length > 180;
  let extra = '';
  const ag = (e.agenda || []).map((x) => String(x || '').trim()).filter((x) => x.length >= 6);
  if (ag.length) extra += '<div class="sect" style="margin-top:10px">通稿要点 <span class="mini mhelp" style="font-weight:400">（机器抽取，可能断句，以通稿全文为准）</span></div><ul class="ag">' + ag.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
  if (e.measures && e.measures.length) extra += '<div class="sect" style="margin-top:8px">措施 / 提法</div><div class="tags">' + e.measures.map((x) => '<span class="tag">' + esc(x) + '</span>').join('') + '</div>';
  if (e.phrases && e.phrases.length) extra += '<div class="sect" style="margin-top:8px">新说法</div><div class="tags">' + e.phrases.map((x) => '<span class="tag">' + esc(x) + '</span>').join('') + '</div>';
  const link = e.url ? ' · <a href="' + esc(e.url) + '" target="_blank" rel="noopener">查看原文</a>' : '';
  // 这类事件的「常识」：是什么 / 为什么看 / 可能利好 / 可能利空 / 注意点（event-knowledge.json 注入）
  const kb = (typeof KB !== 'undefined' && KB) ? KB[e.type] : null;
  let kbHtml = '';
  if (kb) {
    const klist = (arr) => '<ul class="kbl">' + (arr || []).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
    kbHtml = '<div class="card" style="margin:8px 0 8px;background:var(--card2)">' +
      '<div class="sect">这类事件怎么看（常识）</div>' +
      '<div class="kbrow"><b>是什么</b><span>' + esc(kb.what) + '</span></div>' +
      '<div class="kbrow"><b>为什么值得看</b><span>' + esc(kb.why) + '</span></div>' +
      '<div class="kbt">可能利好（辩证看）</div>' + klist(kb.bull) +
      '<div class="kbt">可能利空 / 风险</div>' + klist(kb.bear) +
      '<div class="kbt">注意点</div>' + klist(kb.watch) +
      (typeof KPRIN !== 'undefined' && KPRIN && KPRIN.length ? '<div class="kbt">通用原则</div>' + klist(KPRIN) : '') +
      '</div>';
  }
  document.getElementById('detail').innerHTML =
    '<div class="detail-head"><span class="badge b-' + e.type + '">' + e.type + '</span>' +
    (e.level ? '<span class="lvl">' + e.level + (e.levelName ? ' · ' + esc(e.levelName) : '') + '</span>' : '') +
    '<span class="mini">' + when + '</span></div>' +
    '<div class="detail-title">' + esc(e.title) + '</div>' +
    '<div class="card" style="margin:8px 0 8px;background:var(--card2)">' +
      '<div class="sect">本次市场反应（各自涨跌幅）</div>' +
      '<table><tr><th>指数</th><th class="n">T0</th><th class="n">T+1</th><th class="n">T+5</th></tr>' + idxRows + '</table>' +
      (e.amtChg != null ? '<div class="kv" style="margin-top:6px"><span>两市成交额（vs 前一日）</span><b>' + (e.amtChg > 0 ? '+' : '') + e.amtChg + '%</b></div>' : '') +
      '<div class="chartbox" id="chartBox">' +
        '<div class="ev5leg" id="cLeg"></div>' +
        '<svg id="cM" viewBox="0 0 360 150" preserveAspectRatio="xMidYMid meet"></svg>' +
        '<div class="mini" id="cMLab" style="margin-top:2px"></div>' +
      '</div>' +
    '</div>' +
    (st ? '<div class="blockquote"><b>' + e.type + '</b> 历史同类 ' + st.n + ' 次（' + st.span + '）：T0 均值 ' + fmtRaw(st.t0.mean) + ' · 中位 ' + fmtRaw(st.t0.med) + ' · 上涨率 ' + st.t0.win + '%' +
      '；T+1 均值 ' + fmtRaw(st.t1.mean) + '；T+5 均值 ' + fmtRaw(st.t5.mean) + '。' + (rank ? '<br>' + rank + '。' : '') + '</div>' : '') +
    kbHtml +
    (e.body ? '<div class="sect" style="margin-top:10px">通稿内容</div><div class="body' + (long ? ' clip' : '') + '" id="bodyBox">' + bodyHtml + '</div>' +
      (long ? '<span class="expand" id="expBtn" onclick="toggleBody()">展开全文 ▾</span>' : '') : '') +
    extra +
    '<div class="src">来源：' + esc(e.source || (e.src === 'corpus' ? '新华社 / 中国政府网（历史语料）' : '政策台账')) + link + '</div>' +
    '<div class="mini mhelp" style="margin-top:6px">带下划线的词只解释本事件里出现的名词（点右上「本事件名词」看全部）；历史统计不代表未来。</div>';
  const tb = document.getElementById('termBtn');
  if (tb) {
    tb.textContent = '本事件名词（' + curTerms.length + '）';
    tb.style.display = curTerms.length ? '' : 'none';
  }
  document.getElementById('listView').classList.add('hidden');
  document.getElementById('detailView').classList.remove('hidden');
  drawCharts();
  window.scrollTo({ top: 0 });
}

function toggleBody() {
  const b = document.getElementById('bodyBox');
  if (!b) return;
  b.classList.toggle('clip');
  document.getElementById('expBtn').textContent = b.classList.contains('clip') ? '展开全文 ▾' : '收起 ▴';
}
function back() {
  curDetail = -1;
  curTerms = [];
  document.getElementById('detailView').classList.add('hidden');
  document.getElementById('listView').classList.remove('hidden');
  window.scrollTo({ top: 0 });
}

// ===================== 图表：5 日 K 线 + T0 分时 =====================

function evtMark(e) {
  if (!e || !e.time) return null;
  const hm = String(e.time).split(':');
  const t = (+hm[0]) * 60 + (+hm[1] || 0);
  const sameDay = e.date === e.t0;
  if (!sameDay || t >= 900) return { min: 0, lab: e.time + ' 盘后 → 09:30', text: '事件 ' + e.date + ' ' + e.time + ' 盘后发布 → 标记在 T0 开盘 09:30' };
  if (t < 570) return { min: 0, lab: e.time + ' 盘前 → 09:30', text: '事件 ' + e.date + ' ' + e.time + ' 盘前发布 → 标记在 09:30 开盘' };
  if (t < 690) return { min: t - 570, lab: e.time + ' 盘中', text: '事件 ' + e.time + ' 盘中发布 → 标记在 ' + e.time };
  if (t < 780) return { min: 120, lab: e.time + ' 午休 → 13:00', text: '事件 ' + e.time + ' 午间休市发布 → 标记在 13:00 开盘第一秒' };
  return { min: 120 + (t - 780), lab: e.time + ' 盘中', text: '事件 ' + e.time + ' 盘中发布 → 标记在 ' + e.time };
}

const SCOL = { sh: '#5aaaff', kc50: '#f0a35c', csi2000: '#b07cff' };
const SNAME = { sh: '上证指数', kc50: '科创50', csi2000: '中证2000' };

function drawCharts() {
  const e = EV[curDetail];
  if (!e) return;
  const el = document.getElementById('cM'), lab = document.getElementById('cMLab'), leg = document.getElementById('cLeg');
  if (!el) return;
  const P = ETPLOT && ETPLOT[e.t0];
  const keys = P && P.s ? ['sh', 'kc50', 'csi2000'].filter((k) => P.s[k]) : [];
  if (!keys.length) {
    el.innerHTML = ''; if (leg) leg.innerHTML = '';
    el.setAttribute('viewBox', '0 0 360 40');
    if (lab) lab.textContent = e.pending ? ('T0（' + e.t0 + '）尚未开盘，5 日 K 线 / 分时开盘后自动补上')
      : ('T0（' + e.t0 + '）的 5 分钟分时不可回溯：新浪分钟线只覆盖近 105 个交易日（2026-07-14 起）');
    return;
  }
  el.setAttribute('viewBox', '0 0 360 150');
  const W = 360, H = 150, L = 34, R = 4, T = 14, B = 20;
  const nd = P.days.length, segW = (W - L - R) / nd;
  const xOf = (di, j) => L + segW * (di + (j < 24 ? (j + 1) * 5 : 120 + (j - 23) * 5) / 240);
  let mx = 0.3;
  keys.forEach((k) => P.s[k].forEach((v) => { if (v != null) mx = Math.max(mx, Math.abs(v)); }));
  mx = Math.ceil(mx * 1.15 * 10) / 10;
  const yOf = (v) => T + (mx - v) / (2 * mx) * (H - T - B);
  let s = '';
  for (let di = 0; di < nd; di++) {
    if (di === P.t) s += '<rect x="' + (L + segW * di).toFixed(1) + '" y="' + T + '" width="' + segW.toFixed(1) + '" height="' + (H - T - B) + '" fill="var(--acc)" opacity="0.06"/>';
    s += '<line x1="' + (L + segW * di).toFixed(1) + '" y1="' + T + '" x2="' + (L + segW * di).toFixed(1) + '" y2="' + (H - B) + '" stroke="var(--line)" opacity="0.7"/>';
    const dl = (di === P.t ? '当日 ' : di < P.t ? '前日 ' : '后日 ') + P.days[di].slice(5);
    s += '<text x="' + (L + segW * (di + 0.5)).toFixed(1) + '" y="' + (H - 6) + '" fill="' + (di === P.t ? 'var(--acc)' : 'var(--dim)') + '" font-size="8.5" text-anchor="middle">' + dl + '</text>';
  }
  s += '<line x1="' + L + '" y1="' + yOf(0).toFixed(1) + '" x2="' + (W - R) + '" y2="' + yOf(0).toFixed(1) + '" stroke="var(--line)" stroke-dasharray="3 3"/>';
  s += '<text x="' + (L - 4) + '" y="' + (T + 2) + '" fill="var(--dim)" font-size="8.5" text-anchor="end">+' + mx.toFixed(1) + '%</text>';
  s += '<text x="' + (L - 4) + '" y="' + (yOf(0) + 3).toFixed(1) + '" fill="var(--dim)" font-size="8.5" text-anchor="end">0</text>';
  s += '<text x="' + (L - 4) + '" y="' + (H - B + 2) + '" fill="var(--dim)" font-size="8.5" text-anchor="end">-' + mx.toFixed(1) + '%</text>';
  keys.forEach((k) => {
    const v = P.s[k];
    let d = '', pen = false;
    for (let di = 0; di < nd; di++) {
      pen = false;
      for (let j = 0; j < 48; j++) {
        const val = v[di * 48 + j];
        if (val == null) { pen = false; continue; }
        d += (pen ? 'L' : 'M') + xOf(di, j).toFixed(1) + ' ' + yOf(val).toFixed(1);
        pen = true;
      }
    }
    s += '<path d="' + d + '" fill="none" stroke="' + SCOL[k] + '" stroke-width="1.25" stroke-linejoin="round"/>';
  });
  const mk = evtMark(e);
  if (mk) {
    const xx = L + segW * (P.t + mk.min / 240);
    const slot = mk.min < 120 ? Math.max(0, Math.min(23, Math.round(mk.min / 5) - 1)) : Math.min(47, 24 + Math.max(0, Math.min(23, Math.round((mk.min - 120) / 5) - 1)));
    const base = P.s.sh || P.s[keys[0]];
    const yv = base[P.t * 48 + slot];
    s += '<line x1="' + xx.toFixed(1) + '" y1="' + T + '" x2="' + xx.toFixed(1) + '" y2="' + (H - B) + '" stroke="var(--up)" stroke-width="1" stroke-dasharray="2 2"/>';
    if (yv != null) s += '<circle cx="' + xx.toFixed(1) + '" cy="' + yOf(yv).toFixed(1) + '" r="2.6" fill="var(--up)"/>';
    const anc = xx > W * 0.62 ? 'end' : 'start';
    const tx = xx + (anc === 'end' ? -4 : 4);
    s += '<text x="' + tx.toFixed(1) + '" y="' + (T - 4) + '" fill="var(--up)" font-size="9" text-anchor="' + anc + '">' + mk.lab + '</text>';
  }
  el.innerHTML = s;
  if (leg) leg.innerHTML = keys.map((k) => '<span class="ev5l"><i style="background:' + SCOL[k] + '"></i>' + SNAME[k] + '</span>').join('');
  if (lab) lab.textContent = 'T0 及前后一日的 5 分钟分时（' + P.days.join(' / ') + '，每日自行归零：各日首点 = 0%）' +
    (mk ? ' · ' + mk.text : (e.time ? '' : ' · 历史语料无发布时刻，未打时间标记'));
}

function openGlossary(term) {
  const inDetail = curDetail >= 0 && !document.getElementById('detailView').classList.contains('hidden');
  const keys = inDetail ? curTerms.slice() : (term && GLOSS[term] ? [term] : Object.keys(GLOSS));
  const titleEl = document.getElementById('glossTitle');
  if (titleEl) titleEl.textContent = inDetail ? '本事件出现的名词（' + keys.length + ' 个）' : '名词解释';
  document.getElementById('glossList').innerHTML = keys.map((k) =>
    '<div class="term-item' + (term === k ? ' hi' : '') + '"><b>' + esc(k) + '</b><p>' + esc(GLOSS[k] || '') + '</p></div>'
  ).join('');
  document.getElementById('modal').classList.add('on');
  if (term) setTimeout(() => {
    const hi = document.querySelector('.term-item.hi');
    if (hi) hi.scrollIntoView({ block: 'center' });
  }, 30);
}
function closeGlossary() { document.getElementById('modal').classList.remove('on'); }
function showTerm(k) {
  if (!GLOSS[k]) return;
  const inDetail = curDetail >= 0 && !document.getElementById('detailView').classList.contains('hidden');
  if (inDetail && curTerms.indexOf(k) < 0) return; // 详情页只解释本事件里出现的名词
  openGlossary(k);
}

renderStats();
renderChips();
renderList();
document.getElementById('sub').innerHTML = '<span class="mhelp">重大会议 / 政策通稿落地后的市场反应 · </span>共 ' + EV.length + ' 起 · ' + (DATA.window || '');
