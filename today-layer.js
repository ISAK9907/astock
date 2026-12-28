/*TODAYLAYER v2  看板最顶部：当前市场阶段卡 + 指标模块（温度 T / 分化 D / 涨停·跌停 / 两市成交额 / 上证指数，带缩略 sparkline）+ 近 20 日历史子层 + 数据出处 ⓘ + 记住上次位置 */
(function () {
  if (window.__tldInit) return;
  window.__tldInit = true;

  var PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/i, '') || 'index';
  var LKEY = 'astock.lastpos.v1';

  var RED = '#ef4d5a', GREEN = '#3fa66b', DIM = 'var(--dim,#7b8698)';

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
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function ymdNow() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function zoneOf(t) { return t < 20 ? '冰点' : t < 40 ? '冷' : t < 60 ? '常温' : t < 80 ? '热' : '沸点'; }
  function fmtD(D) { return D == null ? '—' : (D > 0 ? '+' : '') + Number(D).toFixed(2) + 'pp'; }
  function fmtPct(v) { return v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'; }
  function fmtAmt(a) { return a == null ? '—' : (a >= 10000 ? (a / 10000).toFixed(2) + '万亿' : Math.round(a) + '亿'); }
  function pctColor(v) { return v == null ? DIM : (v > 0 ? RED : v < 0 ? GREEN : DIM); }
  function toneForT(T) { return T == null ? DIM : (T >= 50 ? RED : GREEN); }
  function toneForD(D) { return D == null ? DIM : (D > 0 ? RED : D < 0 ? GREEN : DIM); }

  // ---------- 样式 ----------
  var st = document.createElement('style');
  st.id = 'tldStyle';
  st.textContent =
    '.tldcard{background:var(--card,#1b2130);border:1px solid var(--line,#2a3140);border-radius:12px;padding:9px 9px 8px;margin:0 0 10px;box-sizing:border-box}'
    + '.tld-phase{border:1px solid rgba(127,127,127,.25);border-radius:10px;padding:9px 10px 10px 13px;margin-bottom:8px;position:relative;overflow:hidden;box-sizing:border-box}'
    + '.tld-phase:before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--phc,#8a94a6)}'
    + '.tld-phase *{box-sizing:border-box}'
    + '.tld-ph-top{display:flex;align-items:center;gap:6px;margin-bottom:1px;padding-right:64px}'
    + '.tld-ph-k{font-size:12px;font-weight:500;letter-spacing:.6px;color:var(--dim,#7b8698);white-space:nowrap}'
    + '.tld-ph-tag{font-size:11.5px;font-weight:700;line-height:1.5;padding:0 8px;border-radius:999px;border:1px solid #8a94a6;background:rgba(127,127,127,.10);color:var(--fg,#e6ebf5);white-space:nowrap}'
    + '.tld-ph-h{font-size:19px;font-weight:800;line-height:1.3;color:var(--fg,#e6ebf5);margin-top:1px;letter-spacing:.2px}'
    + '.tld-ph-d{font-size:12px;line-height:1.55;color:var(--fg,#e6ebf5);opacity:.78;margin-top:2px;font-variant-numeric:tabular-nums}'
    + '.tld-ph-stat{font-size:12px;line-height:1.6;color:var(--fg,#e6ebf5);opacity:.9;margin-top:4px;font-variant-numeric:tabular-nums}'
    + '.tld-ph-enc{font-size:13px;line-height:1.62;font-weight:600;color:var(--fg,#e6ebf5);margin-top:6px;letter-spacing:.1px}'
    + '.tld-ph-note{font-size:11px;line-height:1.5;color:var(--dim,#7b8698);margin-top:4px}'
    + '.tld-tblwrap{overflow-x:auto;margin:5px -3px 0;-webkit-overflow-scrolling:touch;scrollbar-width:none}'
    + '.tld-tblwrap::-webkit-scrollbar{display:none}'
    + '.tld-tbl{width:100%;border-collapse:collapse;font-size:11px;line-height:1.45;font-variant-numeric:tabular-nums;white-space:nowrap}'
    + '.tld-tbl th{font-weight:500;color:var(--dim,#7b8698);text-align:right;padding:2px 2px;border-bottom:1px solid var(--line,#2a3140)}'
    + '.tld-tbl td{text-align:right;padding:3px 2px;border-top:1px solid var(--line,#2a3140);color:var(--fg,#e6ebf5)}'
    + '.tld-tbl th:first-child,.tld-tbl td:first-child{text-align:left;padding-left:0}'
    + '.tld-tbl th:last-child,.tld-tbl td:last-child{padding-right:0}'
    + '.tld-tbl tr.cur td{font-weight:700;background:rgba(127,127,127,.10)}'
    + '.tld-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}'
    + '.tld-c{display:flex;flex-direction:column;align-items:stretch;text-align:left;gap:0;width:100%;min-width:0;grid-column:span 2;background:rgba(127,127,127,.06);border:1px solid var(--line,#2a3140);border-radius:10px;padding:7px 8px 6px;color:inherit;font-family:inherit;line-height:1.2;cursor:pointer;-webkit-tap-highlight-color:transparent;appearance:none;-webkit-appearance:none;margin:0;box-sizing:border-box}'
    + '.tld-c:active{background:rgba(127,127,127,.15)}'
    + '.tld-c .k{display:flex;align-items:center;gap:2px;font-size:11.5px;font-weight:500;line-height:1.35;color:var(--dim,#7b8698);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.tld-c .k:after{content:"›";margin-left:auto;font-size:12px;opacity:.7}'
    + '.tld-c .v{display:block;font-size:20px;font-weight:800;line-height:1.3;white-space:nowrap;overflow:hidden;font-variant-numeric:tabular-nums;letter-spacing:-.3px;margin-top:1px}'
    + '.tld-c .v .sl{font-weight:500;opacity:.55;margin:0 1px}'
    + '.tld-c.tld-z .v{font-size:18px}'
    + '.tld-c.tld-w{grid-column:span 3}'
    + '.tld-c.tld-w .v{font-size:18px}'
    + '.tld-plot{display:block;position:relative;height:34px;width:100%;margin-top:3px}'
    + '.tld-plot svg{display:block;width:100%;height:34px}'
    + '.tld-empty{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;align-items:center;justify-content:center;font-size:11px;line-height:1;color:var(--dim,#7b8698);border-bottom:1px dashed var(--line,#2a3140);padding-bottom:3px;box-sizing:border-box;white-space:nowrap}'
    + '.tld-live{font-size:11.5px;line-height:1.6;color:var(--dim,#7b8698);margin-top:7px;word-break:break-word;font-variant-numeric:tabular-nums}'
    + '.tld-live b{color:var(--fg,#e6ebf5);font-weight:600}'
    + '@media(max-width:340px){.tld-c .v{font-size:18px}.tld-c.tld-z .v{font-size:16px}.tld-ph-h{font-size:17px}}'
    + '.tldflash{outline:2px solid #5b8def;outline-offset:2px;border-radius:8px}'
    + '.pvis{padding:0 6px!important;color:#8ab4ff!important;font-size:13px!important;line-height:1}'
    + '.pvMask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:99994;display:none;align-items:flex-end;justify-content:center}'
    + '.pvMask.on{display:flex}'
    + '.pvSheet{background:var(--card,#1b2130);color:var(--fg,#e6ebf5);width:100%;max-width:540px;max-height:88vh;overflow:auto;border-radius:16px 16px 0 0;padding:14px 16px 18px;font-size:13px;line-height:1.65;box-sizing:border-box}'
    + '.pvT{font-weight:700;font-size:15px;margin-bottom:6px}'
    + '.pvL{margin:4px 0}'
    + '.tld-hsub{font-size:11.5px;line-height:1.5;color:var(--dim,#7b8698);margin:-2px 0 6px}'
    + '.tld-hdwrap{max-height:58vh;overflow:auto;-webkit-overflow-scrolling:touch}'
    + '.tld-htbl{width:100%;border-collapse:collapse;font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums;white-space:nowrap}'
    + '.tld-htbl td{padding:5px 3px;border-top:1px solid var(--line,#2a3140);text-align:left}'
    + '.tld-htbl td:first-child{padding-left:0}'
    + '.tld-htbl td:last-child{padding-right:0}'
    + '.tld-htbl tr.hrow td{color:var(--dim,#7b8698);font-size:11px;border-top:none;padding-top:0;padding-bottom:3px}'
    + '.tld-htbl td.hi{font-weight:800}'
    + '.pvClose{margin-top:12px;width:100%;padding:10px;border-radius:10px;border:1px solid var(--line,#2a3140);background:transparent;color:inherit;font-size:14px}';
  (document.head || document.documentElement).appendChild(st);

  // ---------- 阶段卡的文案与配色 ----------
  var ZPAL = {
    '冰点': { main: '#5aaaff', bg: 'rgba(90,170,255,.15)', bd: 'rgba(90,170,255,.45)' },
    '冷': { main: '#5aaaff', bg: 'rgba(90,170,255,.10)', bd: 'rgba(90,170,255,.30)' },
    '常温': { main: '#9fb0c8', bg: 'rgba(159,176,200,.12)', bd: 'rgba(159,176,200,.35)' },
    '热': { main: '#ffb020', bg: 'rgba(255,176,32,.13)', bd: 'rgba(255,176,32,.40)' },
    '沸点': { main: '#ff5a5a', bg: 'rgba(255,90,90,.15)', bd: 'rgba(255,90,90,.45)' }
  };
  var ZHEAD = {
    '冰点': '冰点 · 情绪极弱',
    '冷': '偏冷 · 情绪低迷，等待回暖',
    '常温': '常温 · 不冷不热，震荡为主',
    '热': '偏热 · 情绪升温，别追高',
    '沸点': '沸点 · 情绪过热，小心退潮'
  };

  function detailText(T, extra) {
    var ti = window.TEMPERATURE || {};
    var rate = extra && extra.rate != null ? extra.rate : ti.rate;
    var zt = extra && extra.zt != null ? extra.zt : ti.zt;
    var dt = extra && extra.dt != null ? extra.dt : ti.dt;
    return '温度 ' + Number(T).toFixed(1) + ' · 红盘率 ' + (rate == null ? '—' : rate + '%') + ' · 涨停 ' + (zt == null ? '—' : zt) + ' / 跌停 ' + (dt == null ? '—' : dt);
  }

  // ---------- 1. 顶部：阶段卡 + 指标模块 ----------
  function spark(vals, color, vals2, fill) {
    var main = [], second = [];
    (vals || []).forEach(function (v) { if (isNum(v)) main.push(v); });
    (vals2 || []).forEach(function (v) { if (isNum(v)) second.push(v); });
    if (!main.length && !second.length) return '';
    var all = main.concat(second);
    var mn = Math.min.apply(null, all), mx = Math.max.apply(null, all);
    if (mx - mn < 1e-9) { mn -= 1; mx += 1; }
    var H = 34, top = 4, bot = 3;
    function line(arr) {
      var n = arr.length; if (!n) return null;
      if (n === 1) {
        var y0 = Math.round((top + (mx - arr[0]) / (mx - mn) * (H - top - bot)) * 10) / 10;
        return [[0, y0], [100, y0]];
      }
      return arr.map(function (v, i) {
        var x = (i / (n - 1)) * 100;
        var y = top + (mx - v) / (mx - mn) * (H - top - bot);
        return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
      });
    }
    var pts = line(main), pts2 = line(second);
    var s = '<svg viewBox="0 0 100 ' + H + '" preserveAspectRatio="none" aria-hidden="true">';
    function stroke(p, col, f) {
      if (!p) return '';
      var d = p.map(function (q) { return q[0] + ' ' + q[1]; });
      var out = '';
      if (f && p.length > 1) out += '<path d="M' + d.join(' L') + ' L' + p[p.length - 1][0] + ' ' + H + ' L' + p[0][0] + ' ' + H + ' Z" fill="' + f + '"/>';
      out += '<polyline points="' + p.map(function (q) { return q[0] + ',' + q[1]; }).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>';
      return out;
    }
    s += stroke(pts, color, fill || 'rgba(127,127,127,.10)');
    s += stroke(pts2, '#3fa66b', null);
    s += '</svg>';
    return s;
  }
  function emptyPlot() { return '<span class="tld-empty">暂无数据</span>'; }

  function paintSparks(pts) {
    var elT = $('#tldPlotT'), elD = $('#tldPlotD'), elZ = $('#tldPlotZ'), elA = $('#tldPlotA'), elS = $('#tldPlotS');
    if (!elT) return;
    var H = window.INTRADAY_HIST || {};
    function arr(a) { var o = []; (a || []).forEach(function (v) { if (isNum(v)) o.push(v); }); return o; }
    pts = pts || [];
    var vT = arr(H.T), vD = arr(H.D), vZt = arr(H.zt), vDt = arr(H.dt), vA = arr(H.amountYi);
    var vS = [];
    if (Array.isArray(H.sh5m) && H.sh5m.length) {
      H.sh5m.forEach(function (p) { if (p && isNum(p[1])) vS.push(p[1]); });
    }
    if (!vS.length) vS = arr(H.shClose);
    for (var i = 0; i < pts.length; i++) {
      var q = pts[i];
      if (isNum(q[1])) vT.push(q[1]);
      if (isNum(q[2])) vD.push(q[2]);
      if (isNum(q[3])) vZt.push(q[3]);
      if (isNum(q[4])) vDt.push(q[4]);
    }
    if (isNum(liveSh)) vS.push(liveSh);
    elT.innerHTML = vT.length ? spark(vT, toneForT(vT[vT.length - 1]), null, 'rgba(239,77,90,.14)') : emptyPlot();
    elD.innerHTML = vD.length ? spark(vD, toneForD(vD[vD.length - 1]), null, 'rgba(63,166,107,.14)') : emptyPlot();
    elZ.innerHTML = (vZt.length || vDt.length) ? spark(vZt, RED, vDt, null) : emptyPlot();
    var aTone = (vA.length > 1) ? (vA[vA.length - 1] >= vA[vA.length - 2] ? RED : GREEN) : DIM;
    var ti = window.TEMPERATURE || {};
    var sTone = isNum(liveShPct) ? (liveShPct >= 0 ? RED : GREEN) : (ti.shChg != null ? (ti.shChg >= 0 ? RED : GREEN) : DIM);
    if (elA) elA.innerHTML = vA.length ? spark(vA, aTone, null, 'rgba(127,127,127,.10)') : emptyPlot();
    if (elS) elS.innerHTML = vS.length ? spark(vS, sTone, null, 'rgba(239,77,90,.10)') : emptyPlot();
  }

  function phaseHtml(T, N, extra) {
    var z = zoneOf(T);
    var P = ZPAL[z] || ZPAL['常温'];
    var meta = window.TEMP_META || {};
    var stk = meta.streak || {};
    var stats = Array.isArray(meta.stats) ? meta.stats : [];
    var cur = null;
    for (var i = 0; i < stats.length; i++) if (stats[i].key === z) cur = stats[i];
    var gs = Array.isArray(stk.groups) ? stk.groups : [];
    var h = '<div class="tld-phase" style="--phc:' + P.main + ';background:' + P.bg + ';border-color:' + P.bd + '">';
    h += '<div class="tld-ph-top"><span class="tld-ph-k">当前市场阶段</span><span class="tld-ph-tag" style="border-color:' + P.main + '">' + esc(z) + '</span></div>';
    if (z === '冰点' && N >= 1) {
      h += '<div class="tld-ph-h">连续冰点第 ' + N + ' 天</div>';
      h += '<div class="tld-ph-d">' + esc(detailText(T, extra)) + '</div>';
      var gi = Math.min(N, 4) - 1;
      var g = gs[gi] || null;
      if (g && g.d20) {
        h += '<div class="tld-ph-stat">历史上' + esc(g.key) + '之后 20 个交易日（中证2000）：平均 ' + fmtPct(g.d20.avg) + '，上涨 ' + g.d20.win + '%；20 日内最大涨幅平均 ' + (g.mx20 == null ? '—' : '+' + Number(g.mx20).toFixed(2) + '%') + '，最大涨幅≥10% 的占 ' + g.hit10 + '%（20 日样本 n=' + (g.d20.n || g.n) + '）</div>';
      }
      // 鼓励/提醒：用「历史上…」口吻，克制、不喊单；数字全部取自 temperature.json
      var pool = stk.pool || null;
      var g1 = gs[0] || null;
      var enc;
      if (N >= 2 && pool && pool.d20 && g1 && g1.d20) {
        enc = '历史上，连续冰点 ≥2 天之后 20 个交易日：中证2000 平均 ' + fmtPct(pool.d20.avg) + '、上涨 ' + pool.d20.win + '%，20 日内最大涨幅 ≥10% 的占 ' + pool.hit10 + '%；而冰点第 1 天之后 20 日均值只有 ' + fmtPct(g1.d20.avg) + '、上涨 ' + g1.d20.win + '%。走到第 ' + N + ' 天，历史上此后的平均表现好于第 1 天；连续冰点本来就少见（合计出现 ' + pool.n + ' 次），别在最低点把筹码割掉，也别在恐慌里做决定。';
      } else if (g1 && g1.d20) {
        enc = '刚进入冰点第 1 天。历史上，冰点第 1 天之后 20 个交易日：中证2000 平均 ' + fmtPct(g1.d20.avg) + '、上涨 ' + g1.d20.win + '%' + (pool && pool.d20 ? '；连续到 ≥2 天之后，20 日平均 ' + fmtPct(pool.d20.avg) + '、上涨 ' + pool.d20.win + '%' : '') + '。第 1 天通常还不算极端，先给自己留余地，别在恐慌里急着做决定。';
      } else enc = '';
      if (enc) h += '<div class="tld-ph-enc">' + esc(enc) + '</div>';
      // 全部档位（不挑好看的数）
      h += '<div class="tld-tblwrap"><table class="tld-tbl"><thead><tr><th>冰点之后</th><th>出现</th><th>次日</th><th>20日</th><th>20日胜率</th><th>20日内≥10%</th></tr></thead><tbody>';
      var rows = [];
      gs.forEach(function (x) { rows.push({ key: x.key, n: x.n, d1: x.d1, d20: x.d20, hit10: x.hit10 }); });
      if (pool) rows.push({ key: '≥2天合计', n: pool.n, d1: pool.d1, d20: pool.d20, hit10: pool.hit10 });
      rows.forEach(function (r) {
        var isCur = g && r.key === g.key;
        h += '<tr' + (isCur ? ' class="cur"' : '') + '><td>' + esc(r.key) + '</td><td>' + r.n + '</td>'
          + '<td style="color:' + pctColor(r.d1 && r.d1.avg) + '">' + fmtPct(r.d1 && r.d1.avg) + '</td>'
          + '<td style="color:' + pctColor(r.d20 && r.d20.avg) + '">' + fmtPct(r.d20 && r.d20.avg) + '</td>'
          + '<td>' + (r.d20 ? r.d20.win + '%' : '—') + '</td><td>' + (r.hit10 == null ? '—' : r.hit10 + '%') + '</td></tr>';
      });
      h += '</tbody></table></div>';
      h += '<div class="tld-ph-note">「出现」=历史出现次数；各列按有对应后续数据的样本计算（n 可能略少）。均为中证2000 口径；冰点第3天/第4天+ 样本只有 2/1 次，偶然性很大，不构成投资建议。</div>';
    } else {
      h += '<div class="tld-ph-h">' + esc(ZHEAD[z] || z) + '</div>';
      h += '<div class="tld-ph-d">' + esc(detailText(T, extra)) + '</div>';
      if (cur && cur.n20) {
        h += '<div class="tld-ph-stat">历史上「' + esc(z) + '」之后 20 个交易日（中证2000）：平均 ' + fmtPct(cur.n20.avg) + '，上涨 ' + cur.n20.win + '%（样本 n=' + cur.n + '）· 次日 ' + fmtPct(cur.n1 && cur.n1.avg) + '</div>';
        if (stats.length) {
          var cmp = stats.map(function (s) { return esc(s.key) + ' ' + fmtPct(s.n20 && s.n20.avg); }).join(' · ');
          h += '<div class="tld-ph-stat" style="opacity:.72">各档 20 日均涨：' + cmp + '</div>';
        }
      }
      h += '<div class="tld-ph-note">历史回测均为中证2000，全部交易日按温度档位分组；不构成投资建议。</div>';
    }
    h += '</div>';
    return h;
  }

  function liveLine(st) {
    var zbRate = st.zt + st.zb > 0 ? Math.round(1000 * st.zb / (st.zt + st.zb)) / 10 : 0;
    var zx = st.T < 20 ? '极弱区 · 负螺旋' : st.T >= 80 ? '沸腾区 · 正螺旋' : st.T >= 60 ? '偏热区' : st.T >= 40 ? '常温区' : '偏冷区';
    return '<b>实时 ' + esc(st.at) + '：</b>温度 ' + st.T.toFixed(1) + '（' + zoneOf(st.T) + '）· 红盘率 ' + st.rate + '% · 涨停 ' + st.zt + ' / 跌停 ' + st.dt + ' · 连板 ' + st.maxLb + ' 板 · 炸板率 ' + zbRate + '% → ' + zx;
  }

  var liveDate = '', livePts = [], liveSh = null, liveShPct = null;

  function buildSummary() {
    var rb = $('.rollerbar');
    if (!rb || $('#tldCard')) return;
    var ti = window.TEMPERATURE || null;
    var meta = window.TEMP_META || {};
    var kpi = {};
    $$('.kpi').forEach(function (k) {
      var l = txt($('.l', k)), v = txt($('.v', k)), s = txt($('.d', k)).replace(/^较前日\s*/, '');
      if (l) kpi[l] = { v: v, d: s };
    });
    var zt = ti && ti.zt != null ? ti.zt : ((kpi['涨停家数'] || {}).v || '—');
    var dt = ti && ti.dt != null ? ti.dt : ((kpi['跌停家数'] || {}).v || '—');
    var HH = window.INTRADAY_HIST || {};
    var amtArr = HH.amountYi || [];
    var amtLast = amtArr.length ? amtArr[amtArr.length - 1] : null;
    var amtPrev = amtArr.length > 1 ? amtArr[amtArr.length - 2] : null;
    var shArr = HH.shClose || [];
    var shLast = shArr.length ? shArr[shArr.length - 1] : null;
    var amtTone = (amtLast != null && amtPrev != null) ? (amtLast >= amtPrev ? RED : GREEN) : DIM;
    var shTone = ti && ti.shChg != null ? (ti.shChg >= 0 ? RED : GREEN) : DIM;
    var html = '<div id="tldPhase">';
    if (ti && ti.T != null) {
      var zN = ti.T < 20 ? Math.max(1, +(meta.streak && meta.streak.today) || 1) : 0;
      html += phaseHtml(ti.T, zN, null);
    } else {
      html += '<div class="tld-phase" style="--phc:#9fb0c8;background:rgba(159,176,200,.12);border-color:rgba(159,176,200,.35)"><div class="tld-ph-top"><span class="tld-ph-k">当前市场阶段</span><span class="tld-ph-tag">—</span></div><div class="tld-ph-h">暂无温度数据</div><div class="tld-ph-d">温度数据生成后自动显示阶段判断</div></div>';
    }
    html += '</div>';
    // 五个小模块（同一张大卡）：温度 T / 分化 D / 涨停·跌停 / 两市成交额 / 上证指数
    var vT = ti && ti.T != null ? (Math.round(ti.T * 10) / 10).toFixed(1) : '—';
    var D = ti ? ti.D : null;
    var vD = fmtD(D);
    var zTone = (zt !== '—' && dt !== '—' && +zt >= +dt) ? RED : GREEN;
    html += '<div class="tld-grid">'
      + '<button type="button" class="tld-c" data-hist="T" aria-label="温度 T，查看近 20 个交易日历史"><span class="k">温度 T</span><span class="v" id="tldVT" style="color:' + toneForT(ti && ti.T) + '">' + esc(vT) + '</span><span class="tld-plot" id="tldPlotT"></span></button>'
      + '<button type="button" class="tld-c" data-hist="D" aria-label="分化 D，查看近 20 个交易日历史"><span class="k">分化 D</span><span class="v" id="tldVD" style="color:' + toneForD(D) + '">' + esc(vD) + '</span><span class="tld-plot" id="tldPlotD"></span></button>'
      + '<button type="button" class="tld-c tld-z" data-hist="ZT" aria-label="涨停跌停，查看近 20 个交易日历史"><span class="k">涨停 / 跌停</span><span class="v" id="tldVZ" style="color:' + zTone + '"><span id="tldVZt">' + esc(zt) + '</span><span class="sl">/</span><span id="tldVDt">' + esc(dt) + '</span></span><span class="tld-plot" id="tldPlotZ"></span></button>'
      + '<button type="button" class="tld-c tld-w" data-hist="AMT" aria-label="两市成交额，查看近 20 个交易日历史"><span class="k">两市成交额</span><span class="v" id="tldVAmt" style="color:' + amtTone + '">' + esc(fmtAmt(amtLast)) + '</span><span class="tld-plot" id="tldPlotA"></span></button>'
      + '<button type="button" class="tld-c tld-w" data-hist="SH" aria-label="上证指数，查看近 20 个交易日历史"><span class="k">上证指数</span><span class="v" id="tldVS" style="color:' + shTone + '">' + (shLast == null ? '—' : Number(shLast).toFixed(2)) + '</span><span class="tld-plot" id="tldPlotS"></span></button>'
      + '</div>';
    var pts = [];
    if (window.INTRADAY && Array.isArray(window.INTRADAY.points) && ti && window.INTRADAY.date === ti.d) pts = window.INTRADAY.points.slice();
    html += '<div class="tld-live" id="tldLive">' + (ti && ti.d ? '数据截至 ' + esc(ti.d) + ' 收盘 · 缩略为近5日（上证5分钟、其余收盘点）· 点模块看近20日' : '数据生成中…') + '</div>';

    var el = document.createElement('div');
    el.className = 'tldcard';
    el.id = 'tldCard';
    el.innerHTML = html;
    el.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-hist]') : null;
      if (t) showHist(t.getAttribute('data-hist'));
    });
    rb.parentNode.insertBefore(el, rb.nextSibling);
    paintSparks(pts);
  }

  // 实时层每次 tick 成功后调用（live-layer.js apply() 里调用）
  function livemark(live) {
    if (!live || live.ok === false || live.T == null) return;
    var card = $('#tldCard');
    if (!card) return;
    var tT = $('#tldVT'), tD = $('#tldVD'), tZ = $('#tldVZ'), tA = $('#tldVAmt'), tS = $('#tldVS'), hLive = $('#tldLive');
    if (!tT) return;
    tT.textContent = live.T.toFixed(1);
    tT.style.color = toneForT(live.T);
    tD.textContent = fmtD(live.D);
    tD.style.color = toneForD(live.D);
    tZ.style.color = (live.zt >= live.dt ? RED : GREEN);
    var eZt = $('#tldVZt'), eDt = $('#tldVDt');
    if (eZt) eZt.textContent = live.zt;
    if (eDt) eDt.textContent = live.dt;
    liveSh = live.sh; liveShPct = live.shPct;
    if (tS) {
      tS.textContent = live.sh != null ? Number(live.sh).toFixed(2) : '—';
      tS.style.color = live.shPct != null ? (live.shPct >= 0 ? RED : GREEN) : DIM;
    }
    if (hLive) hLive.innerHTML = liveLine(live);
    // 分时点：同一天内追加/覆盖；页面是前一交易日 build 的话从空开始
    var today = ymdNow(), at = live.at || '';
    if (liveDate !== today) {
      liveDate = today;
      livePts = (window.INTRADAY && window.INTRADAY.date === today && Array.isArray(window.INTRADAY.points)) ? window.INTRADAY.points.slice() : [];
    }
    var pt = [at, live.T, live.D, live.zt, live.dt];
    if (livePts.length && livePts[livePts.length - 1][0] === at) livePts[livePts.length - 1] = pt;
    else livePts.push(pt);
    paintSparks(livePts);
    // 阶段卡：连续冰点天数按前一交易日的 streak 顺延
    var base = +(metaStreak() || 0);
    var liveN = live.T < 20 ? (base > 0 ? base + 1 : 1) : 0;
    var ph = $('#tldPhase');
    if (ph) ph.innerHTML = phaseHtml(live.T, liveN, { rate: live.rate, zt: live.zt, dt: live.dt });
  }
  function metaStreak() { return (window.TEMP_META && window.TEMP_META.streak && +window.TEMP_META.streak.today) || 0; }

  // ---------- 1b. 近 20 个交易日历史子层 ----------
  function showHist(which) {
    var H = (window.TEMP_HIST || []).slice(-20);
    var m = ensureProv();
    var titles = { T: '温度 T', D: '分化 D', ZT: '涨停 / 跌停', AMT: '两市成交额', SH: '上证指数' };
    $('#pvT', m).textContent = (titles[which] || '历史') + ' · 近 ' + H.length + ' 个交易日';
    function zOf(T) { return T < 20 ? '冰点' : T < 40 ? '冷' : T < 60 ? '常温' : T < 80 ? '热' : '沸点'; }
    var h = '<div class="tld-hsub">收盘口径 · 每天一行 · 点空白处或「关闭」返回</div><div class="tld-hdwrap"><table class="tld-htbl">';
    h += '<tr class="hrow"><td>日期</td><td>温度 T</td><td>档位</td><td>涨停/跌停</td><td>分化 D</td><td>成交额</td><td>上证</td></tr>';
    for (var i = H.length - 1; i >= 0; i--) {
      var r = H[i], dd = String(r[0]).slice(5), T = r[1], D = r[2];
      var dcol = toneForD(D);
      var amt = r[8], shClose = r[9], shChg = r[10];
      var prevAmt = i > 0 ? H[i - 1][8] : null;
      var aTone2 = (amt != null && prevAmt != null) ? (amt >= prevAmt ? RED : GREEN) : DIM;
      h += '<tr><td>' + esc(dd) + '</td>'
        + '<td' + (which === 'T' ? ' class="hi"' : '') + '>' + (T == null ? '—' : Number(T).toFixed(1)) + '</td>'
        + '<td' + (which === 'T' ? ' class="hi"' : '') + '>' + (T == null ? '—' : zOf(T)) + '</td>'
        + '<td' + (which === 'ZT' ? ' class="hi"' : '') + '>' + (r[4] == null ? '—' : r[4]) + ' / ' + (r[5] == null ? '—' : r[5]) + '</td>'
        + '<td' + (which === 'D' ? ' class="hi"' : '') + ' style="color:' + dcol + '">' + fmtD(D) + '</td>'
        + '<td' + (which === 'AMT' ? ' class="hi"' : '') + ' style="color:' + aTone2 + '">' + (amt == null ? '—' : fmtAmt(amt)) + '</td>'
        + '<td' + (which === 'SH' ? ' class="hi"' : '') + ' style="color:' + pctColor(shChg) + '">' + (shClose == null ? '—' : Number(shClose).toFixed(2)) + '</td></tr>';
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
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' || e.keyCode === 27) pv.classList.remove('on'); });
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

  window.__tld = { PROV: PROV, buildSummary: buildSummary, addProv: addProv, _livemark: livemark, _paintSparks: paintSparks };
})();
