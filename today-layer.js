/*TODAYLAYER v1  看板「今日速览」摘要层 + 数据出处角标 ⓘ + 记住上次位置 */
(function () {
  if (window.__tldInit) return;
  window.__tldInit = true;

  var PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/i, '') || 'index';
  var LKEY = 'astock.lastpos.v1';

  // 每个面板的出处（来源 / 更新 / 口径）——点 ⓘ 看
  var PROV = {
    pushlog: { t: '历史推送', lines: ['来源：盘前 / 盘后推送正文（scripts: premarket / close-push）', '更新：每日 09:26 盘前、15:40 盘后各一次', '口径：原文照录，未改写；发布时间见左上「盘前 / 盘后」'] },
    intra: { t: '三大指数 45 日 5 分钟线', lines: ['来源：新浪财经 5 分钟 K 线', '更新：每日 15:40 日更后重算', '口径：上=累计涨跌幅（区间首点为基准）· 下=每日归零 · 45 个交易日 · 半透明大圈=盘中口径'] },
    candles: { t: '上证指数 K 线', lines: ['来源：新浪日 K（最近 60 根）', '更新：每日 15:40', '口径：叠加恐慌分位 0–100 的每日散点（越高越恐慌）；与双创 K 线、恐慌散点图 四图联动（同一日期窗口）'] },
    cyb: { t: '双创（创业板指 / 科创50）', lines: ['来源：新浪日 K（最近 60 根）', '更新：每日 15:40', '口径：与上证 K 线联动缩放平移；同样叠加恐慌分位散点'] },
    dtstat: { t: '跌停家数 × 市值 × 权重股 · 统计关系', lines: ['来源：全市场本地计算（跌停家数、跌停市值占比、权重股跌停）', '更新：每日 15:40', '口径：2023-11-28 ~ 2026-12-21 · 743 个交易日 · 权重股=当前沪深300+中证500（有成分变更前视偏差）', '样本：约 743 日；失败个股约 3%，会小幅低估'] },
    state: { t: '恐慌分位状态描述器', lines: ['来源：全市场涨跌停 / 市值结构 → 情绪分（0–100，越高越恐慌）', '更新：每日 15:40', '口径：743 个交易日样本；左轴情绪分，右轴乐观指数（=100−情绪分，镜像）', '只做状态刻画，不输出预测概率'] },
    ztdt: { t: '涨停 / 跌停家数', lines: ['来源：全市场涨停、跌停家数（本地计算）', '更新：每日 15:40', '口径：含 ST 与否按交易所口径；见日更脚本 dt-counts'] },
    amount: { t: '两市成交额', lines: ['来源：沪深两市成交额合计（本地计算）', '更新：每日 15:40', '口径：单位亿元 / 万亿'] },
    events: { t: '后续重要事件倒计时', lines: ['来源：官方日程 + 惯例推算（events.json）', '更新：每日 15:40（fetch-events.mjs）', '口径：「惯例推算」= 按往年规律推的日期，非官方公告；点开每条可看常识'] }
  };
  var SHORT = { pushlog: '历史推送', intra: '三大指数', candles: '上证K线', cyb: '双创', dtstat: '跌停统计', state: '恐慌分位', ztdt: '涨跌停家数', amount: '成交额', events: '事件倒计时' };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function txt(e) { return ((e && e.textContent) || '').replace(/\s+/g, ' ').trim(); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  var st = document.createElement('style');
  st.id = 'tldStyle';
  st.textContent =
    '.tldcard{background:var(--card,#1b2130);border:1px solid var(--line,#2a3140);border-radius:10px;padding:11px 13px;margin:0 0 12px}'
    + '.tldcard .tld-h{display:flex;align-items:baseline;gap:8px;margin-bottom:8px}'
    + '.tldcard .tld-h b{font-size:15px;white-space:nowrap;flex:0 0 auto}'
    + '.tldcard .tld-h .tld-d{color:var(--dim,#7b8698);font-size:11px;white-space:nowrap}'
    + '.tldcard .tld-h .tld-tip{margin-left:auto;color:var(--dim,#7b8698);font-size:10.5px;white-space:nowrap}'
    + '.tldcard .tld-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}'
    + '@media(max-width:380px){.tldcard .tld-grid{grid-template-columns:repeat(2,1fr)}}'
    + '.tldcard .tld-grid.tld-env3{grid-template-columns:repeat(3,1fr)}'
    + '.tldcard .tld-click{cursor:pointer}'
    + '.tldcard .tld-click .k:after{content:" ›";color:var(--dim)}'
    + '@media(max-width:380px){.tldcard .tld-grid.tld-env3{grid-template-columns:repeat(3,1fr)}}'
    + '.tldcard .tld-c{background:rgba(127,127,127,.06);border:1px solid var(--line,#2a3140);border-radius:8px;padding:6px 8px;min-width:0}'
    + '.tldcard .tld-c .k{color:var(--dim,#7b8698);font-size:10.5px;white-space:nowrap}'
    + '.tldcard .tld-c .v{font-size:16px;font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.tldcard .tld-c .s{font-size:10px;color:var(--dim,#7b8698);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.tldcard .tld-v{font-size:12px;line-height:1.55;margin-top:8px}'
    + '.tldcard .tld-g{margin-top:7px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;font-size:10.5px;color:var(--dim,#7b8698);pointer-events:none;opacity:.72}'
    + '.tldcard .tld-g i{font-style:normal;border:1px dashed var(--line,#2a3140);border-radius:999px;padding:1px 7px}'
    + '.tldflash{outline:2px solid #5b8def;outline-offset:2px;border-radius:8px}'
    + '.pvis{padding:0 6px!important;color:#8ab4ff!important;font-size:13px!important;line-height:1}'
    + '.pvMask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:99994;display:none;align-items:flex-end;justify-content:center}'
    + '.pvMask.on{display:flex}'
    + '.pvSheet{background:var(--card,#1b2130);color:var(--fg,#e6ebf5);width:100%;max-width:540px;border-radius:16px 16px 0 0;padding:14px 16px 18px;font-size:13px;line-height:1.65;box-sizing:border-box}'
    + '.pvT{font-weight:700;font-size:15px;margin-bottom:6px}'
    + '.pvL{margin:4px 0}'
    + '.pvClose{margin-top:12px;width:100%;padding:10px;border-radius:10px;border:1px solid var(--line,#2a3140);background:transparent;color:inherit;font-size:14px}';
  (document.head || document.documentElement).appendChild(st);

  // ---------- 1. 今日速览 ----------
  function buildSummary() {
    var rb = $('.rollerbar');
    if (!rb || $('#tldCard')) return;
    var dts = Object.keys(window.DTDATA || {}).sort();
    var dk = dts[dts.length - 1] || '';
    var D = (window.DTDATA || {})[dk] || {};
    var kpi = {};
    $$('.kpi').forEach(function (k) {
      var l = txt($('.l', k)), v = txt($('.v', k)), s = txt($('.d', k)).replace(/^较前日\s*/, '');
      if (l) kpi[l] = { v: v, d: s };
    });
    var zt = (kpi['涨停家数'] || {}).v || '—';
    var dt = (kpi['跌停家数'] || {}).v || '—';
    var amt = kpi['两市成交额'] || { v: '—', d: '' };
    var sh = kpi['上证指数'] || { v: '—', d: '' };
    var sent = D.sent == null ? null : Math.round(D.sent * 10) / 10;
    var zone = sent == null ? '' : (sent >= 70 ? '恐慌' : sent <= 30 ? '乐观' : '中位');
    var zn = +zt, dn = +dt;
    var tone = (zn > dn) ? '涨多跌少' : (dn > zn ? '跌多涨少' : '涨跌相当');
    var verdict = '情绪' + zone + '（' + sent + '）· ' + (D.type || '无明显结构') + ' · 涨停 ' + zt + ' / 跌停 ' + dt + ' → ' + tone;

    function cell(k, v, s, hl, hist) {
      return '<div class="tld-c' + (hist ? ' tld-click" data-hist="' + hist : '') + '"><div class="k">' + esc(k) + '</div><div class="v"' + (hl ? ' style="color:' + hl + '"' : '') + '>' + esc(v) + '</div><div class="s">' + esc(s) + '</div></div>';
    }
    var dcol = sh.d && sh.d.indexOf('-') === 0 ? '#3fa66b' : '#ef4d5a';
    var ti = window.TEMPERATURE;
    var nowD = new Date();
    var todayIso = nowD.getFullYear() + '-' + ('0' + (nowD.getMonth() + 1)).slice(-2) + '-' + ('0' + nowD.getDate()).slice(-2);
    var preClose = dk !== todayIso;
    var html = '<div class="tld-h"><b>' + (preClose ? '速览' : '今日速览') + '</b><span class="tld-d">' + esc(dk) + (preClose ? ' 收盘（上一交易日）' : '') + '</span><span class="tld-tip">点 ⓘ 看出处</span></div>';
    if (ti && ti.T != null) {
      var dstr = ti.D == null ? '—' : (ti.D > 0 ? '+' : '') + ti.D.toFixed(2) + 'pp';
      var ztxt = ti.T < 20 ? '极弱区 · 负螺旋' : ti.T >= 80 ? '沸腾区 · 正螺旋' : '常温区';
      html += '<div class="tld-grid tld-env3">'
        + cell('温度 T', String(Math.round(ti.T * 10) / 10), ti.zone + ' · 广度分位 0–100', null, 'T')
        + cell('分化 D', dstr, '中证2000 − 沪深300', null, 'D')
        + cell('上证指数', sh.v, '较前日 ' + (sh.d || '—'), dcol)
        + '</div>'
        + '<div class="tld-v"><b>' + (preClose ? '环境：' : '今日环境：') + '</b>温度 ' + ti.T + '（' + esc(ti.zone) + '）· 红盘率 ' + ti.rate + '% · 涨停 ' + ti.zt + ' / 跌停 ' + ti.dt + ' · 成交 ' + esc(amt.v) + ' → ' + ztxt + '</div>'
        + '<div class="tld-v tld-sub" style="color:var(--dim);font-size:11px">恐慌分位 ' + sent + ' → 老温度 T1 ' + ti.T1 + '（v1 口径，对照）· 家数为通达信日线自算（含 ST），与东财行情家数略有出入</div>';
    } else {
      html += '<div class="tld-grid">'
        + cell('恐慌分位', sent == null ? '—' : sent, zone + (D.type ? ' · ' + D.type : ''))
        + cell('涨停 / 跌停', zt + ' / ' + dt, '较前日 ' + ((kpi['涨停家数'] || {}).d || '—') + ' / ' + ((kpi['跌停家数'] || {}).d || '—'))
        + cell('两市成交额', amt.v, '较前日 ' + (amt.d || '—'))
        + cell('上证指数', sh.v, '较前日 ' + (sh.d || '—'), dcol)
        + '</div>'
        + '<div class="tld-v"><b>一句话：</b>' + esc(verdict) + '</div>';
    }
    var pills = $$('[data-panel]').map(function (p) {
      var id = p.getAttribute('data-panel');
      return '<i>' + esc(SHORT[id] || id) + '</i>';
    }).join('');
    html += '<div class="tld-g">往下还有 ' + pills + '</div>';

    var el = document.createElement('div');
    el.className = 'tldcard';
    el.id = 'tldCard';
    el.innerHTML = html;
    el.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-hist]') : null;
      if (t) showHist(t.getAttribute('data-hist'));
    });
    rb.parentNode.insertBefore(el, rb.nextSibling);
  }

  // ---------- 1b. 温度 / 分化 近 30 个交易日历史 ----------
  function showHist(which) {
    var H = window.TEMP_HIST || [];
    var m = ensureProv();
    $('#pvT', m).textContent = (which === 'D' ? '分化 D' : '温度 T') + ' · 近 ' + H.length + ' 个交易日';
    function zOf(T) { return T < 20 ? '冰点' : T < 40 ? '冷' : T < 60 ? '常温' : T < 80 ? '热' : '沸点'; }
    var h = '<div style="max-height:56vh;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px">';
    h += '<tr style="color:var(--dim)"><td style="padding:3px 4px">日期</td><td>温度 T</td><td>档位</td><td>分化 D</td><td>红盘率</td><td>涨停/跌停</td></tr>';
    for (var i = H.length - 1; i >= 0; i--) {
      var r = H[i], dd = String(r[0]).slice(5), T = r[1], D = r[2];
      var dcol = D > 0 ? '#ef4d5a' : (D < 0 ? '#3fa66b' : 'var(--dim)');
      h += '<tr style="border-top:1px solid var(--line)"><td style="padding:4px 4px">' + esc(dd) + '</td>'
        + '<td><b>' + (T == null ? '—' : T) + '</b></td><td>' + (T == null ? '—' : zOf(T)) + '</td>'
        + '<td style="color:' + dcol + '">' + (D == null ? '—' : (D > 0 ? '+' : '') + D.toFixed(2) + 'pp') + '</td>'
        + '<td>' + (r[3] == null ? '—' : r[3] + '%') + '</td>'
        + '<td>' + r[4] + ' / ' + r[5] + '</td></tr>';
    }
    h += '</table></div>';
    $('#pvB', m).innerHTML = h;
    m.classList.add('on');
  }

  // ---------- 2. 数据出处 ⓘ ----------
  var pv = null;
  function ensureProv() {
    if (pv) return pv;
    pv = document.createElement('div');
    pv.id = 'pvMask';
    pv.className = 'pvMask';
    pv.innerHTML = '<div class="pvSheet"><div class="pvT" id="pvT"></div><div id="pvB"></div><button type="button" class="pvClose" id="pvClose">关闭</button></div>';
    document.body.appendChild(pv);
    pv.addEventListener('click', function (e) { if (e.target === pv) pv.classList.remove('on'); });
    $('#pvClose', pv).addEventListener('click', function () { pv.classList.remove('on'); });
    return pv;
  }
  function showProv(id) {
    var P = PROV[id];
    if (!P) return;
    var m = ensureProv();
    $('#pvT', m).textContent = P.t + ' · 数据出处';
    $('#pvB', m).innerHTML = P.lines.map(function (s) { return '<div class="pvL">' + esc(s) + '</div>'; }).join('');
    m.classList.add('on');
  }
  function addProv() {
    $$('[data-panel]').forEach(function (p) {
      var id = p.getAttribute('data-panel');
      if (!PROV[id]) return;
      var tools = $('.ptools', p);
      if (!tools || $('.pvis', tools)) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pbtn pvis';
      b.setAttribute('aria-label', '数据出处');
      b.textContent = 'ⓘ';
      b.addEventListener('click', function (ev) { ev.stopPropagation(); showProv(id); });
      tools.insertBefore(b, tools.firstChild);
    });
  }

  // ---------- 3. 记住上次位置（日期 + 滚动） ----------
  var suppressSave = true;
  function curDate() { var on = $('#rStrip .rchip.on'); return on ? on.getAttribute('data-date') : ''; }
  function savePos() {
    try { localStorage.setItem(LKEY, JSON.stringify({ p: PAGE, y: Math.round(window.scrollY), d: curDate(), t: Date.now() })); } catch (e) {}
  }
  var saveT = null;
  window.addEventListener('scroll', function () {
    if (suppressSave) return;
    clearTimeout(saveT);
    saveT = setTimeout(savePos, 250);
  }, { passive: true });
  document.addEventListener('click', function (e) {
    var c = e.target && e.target.closest ? e.target.closest('#rStrip .rchip') : null;
    if (c) setTimeout(savePos, 400);
  }, true);

  function restorePos() {
    try {
      var o = JSON.parse(localStorage.getItem(LKEY) || 'null');
      if (!o || o.p !== PAGE || !o.t || Date.now() - o.t > 12 * 3600 * 1000) return;
      if (o.d) {
        var chip = $('#rStrip .rchip[data-date="' + o.d + '"]');
        if (chip && !chip.classList.contains('on')) chip.click();
      }
      if (o.y > 120) window.scrollTo(0, o.y);
    } catch (e) {}
    setTimeout(function () { suppressSave = false; }, 900);
  }

  function init() {
    try { buildSummary(); } catch (e) {}
    try { addProv(); } catch (e) {}
    try { restorePos(); } catch (e) {}
    if (!suppressSave) return;
    setTimeout(function () { suppressSave = false; }, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__tld = { PROV: PROV, buildSummary: buildSummary, addProv: addProv };
})();
