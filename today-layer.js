/*TODAYLAYER v2  看板最顶部：当前市场阶段卡 + 指标模块（温度 T / 分化 D / 涨停·跌停 / 两市成交额 / 上证指数，带缩略 sparkline）+ 近 20 日历史子层 + 数据出处 ⓘ + 记住上次位置 */
(function () {
  if (window.__tldInit) return;
  window.__tldInit = true;

  var PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/i, '') || 'index';
  var LKEY = 'astock.lastpos.v1';

  // 同花顺风格曲线配色：白=价格主线、黄=均线/辅助、红涨绿跌、平盘灰白
  var TNC = { white: '#eef2f8', yellow: '#f5c542', red: '#f23645', green: '#00b578', blue: '#4c9aff', flat: '#c8cfda' };
  var RED = TNC.red, GREEN = TNC.green, DIM = 'var(--dim,#7b8698)';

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
    + '.tld-dims{display:grid;grid-template-columns:1fr 1fr;gap:5px 8px;margin-top:7px}'
    + '.tld-dim{background:rgba(127,127,127,.07);border:1px solid rgba(127,127,127,.16);border-radius:8px;padding:4px 6px 4px;min-width:0}'
    + '.tld-dim .dr{display:flex;align-items:baseline;justify-content:space-between;gap:4px;line-height:1.2}'
    + '.tld-dim .dn{font-size:10.5px;color:var(--dim,#7b8698);white-space:nowrap}'
    + '.tld-dim .dv{font-size:13px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}'
    + '.tld-dim .db{display:block;height:5px;border-radius:3px;background:rgba(127,127,127,.14);margin:3px 0 2px;overflow:hidden}'
    + '.tld-dim .db i{display:block;height:5px;border-radius:3px}'
    + '.tld-dim .ds{display:block;font-size:9.5px;line-height:1.25;color:var(--dim,#7b8698);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.tld-struct{font-size:11px;line-height:1.5;color:var(--fg,#e6ebf5);opacity:.88;margin-top:6px}'
    + '.tld-comp{font-size:12px;line-height:1.6;color:var(--fg,#e6ebf5);margin-top:5px;font-variant-numeric:tabular-nums}'
    + '.tld-comp b{font-weight:800}'
    + '.tld-comp-f{font-size:10.5px;color:var(--dim,#7b8698);margin-left:4px}'
    + '.tld-gauge{margin-top:6px}'
    + '.tld-gauge-h{display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:10.5px;line-height:1.4;color:var(--dim,#7b8698)}'
    + '.tld-gauge-h b{font-size:12.5px;font-weight:800;color:var(--fg,#e6ebf5);font-variant-numeric:tabular-nums}'
    + '.tld-gauge-live{color:#f5c542;font-weight:700}'
    + '.tld-gbar{position:relative;height:10px;border-radius:3px;overflow:hidden;background:#1a2030;margin-top:3px}'
    + '.tld-gseg{position:absolute;top:0;height:10px}'
    + '.tld-gmark{position:absolute;top:-2px;width:2px;height:14px;background:#fff;border-radius:1px;box-shadow:0 0 4px rgba(255,255,255,.8)}'
    + '.tld-gscale{position:relative;height:12px;margin-top:1px}'
    + '.tld-gscale span{position:absolute;transform:translateX(-50%);font-size:8.5px;line-height:1.2;color:var(--dim,#7b8698)}'
    + '.tld-bars{margin-top:7px;border-top:1px solid var(--line,#2a3140);padding-top:5px}'
    + '.tld-bh{display:flex;justify-content:space-between;gap:6px;font-size:10.5px;line-height:1.4;color:var(--dim,#7b8698);margin-bottom:2px}'
    + '.tld-brow{display:flex;align-items:center;gap:5px;font-size:11px;line-height:1.75;font-variant-numeric:tabular-nums}'
    + '.tld-bn{flex:none;width:66px;color:var(--fg,#e6ebf5);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.tld-bt{position:relative;flex:1;height:7px;border-radius:4px;background:rgba(127,127,127,.10);overflow:hidden}'
    + '.tld-bt:before{content:"";position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(127,127,127,.35)}'
    + '.tld-bt i{position:absolute;top:0;bottom:0;border-radius:3px;min-width:2px}'
    + '.tld-bv{flex:none;width:46px;text-align:right;font-weight:700}'
    + '.tld-bw{flex:none;width:62px;text-align:right;color:var(--dim,#7b8698);font-size:10px}'
    + '.tld-brow.cur .tld-bn{font-weight:800;color:var(--fg,#e6ebf5)}'
    + '.tld-brow.cur .tld-bv{text-decoration:underline;text-underline-offset:2px}'
    + '.tld-crow{display:flex;align-items:center;gap:5px;font-size:11px;line-height:1.35;padding:2px 0;border-top:1px dashed rgba(127,127,127,.18);font-variant-numeric:tabular-nums}'
    + '.tld-cl{flex:1;min-width:0;color:var(--fg,#e6ebf5)}'
    + '.tld-cl em{font-style:normal;color:var(--dim,#7b8698);font-size:9.5px;margin-left:3px}'
    + '.tld-cbt{position:relative;flex:none;width:44px;height:6px;border-radius:3px;background:rgba(127,127,127,.10);overflow:hidden}'
    + '.tld-cbt:before{content:"";position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(127,127,127,.35)}'
    + '.tld-cbt i{position:absolute;top:0;bottom:0;border-radius:3px;min-width:1px}'
    + '.tld-cv{flex:none;width:42px;text-align:right;font-weight:700}'
    + '.tld-cw{flex:none;width:34px;text-align:right;color:var(--dim,#7b8698);font-size:10px}'
    + '.tld-tblwrap{overflow-x:auto;margin:5px -3px 0;-webkit-overflow-scrolling:touch;scrollbar-width:none}'
    + '.tld-tblwrap::-webkit-scrollbar{display:none}'
    + '.tld-tbl{width:100%;border-collapse:collapse;font-size:11px;line-height:1.45;font-variant-numeric:tabular-nums;white-space:nowrap}'
    + '.tld-tbl th{font-weight:500;color:var(--dim,#7b8698);text-align:right;padding:2px 2px;border-bottom:1px solid var(--line,#2a3140)}'
    + '.tld-tbl td{text-align:right;padding:3px 2px;border-top:1px solid var(--line,#2a3140);color:var(--fg,#e6ebf5)}'
    + '.tld-tbl th:first-child,.tld-tbl td:first-child{text-align:left;padding-left:0}'
    + '.tld-tbl th:last-child,.tld-tbl td:last-child{padding-right:0}'
    + '.tld-tbl tr.cur td{font-weight:700;background:rgba(127,127,127,.10)}'
    + '.tld-fold{margin-top:2px}'
    + '.tld-fold>summary{font-size:10.5px;line-height:1.6;color:var(--dim,#7b8698);cursor:pointer;list-style:none;outline:none;padding:1px 0}'
    + '.tld-fold>summary::-webkit-details-marker{display:none}'
    + '.tld-fold>summary:before{content:"▸ ";font-size:9px}'
    + '.tld-fold[open]>summary:before{content:"▾ "}'
    + '.tld-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}'
    + '.tld-grid{margin-top:6px}'
    + '.tld-c{display:flex;flex-direction:column;align-items:stretch;text-align:left;gap:0;width:100%;min-width:0;grid-column:span 2;background:rgba(127,127,127,.06);border:1px solid var(--line,#2a3140);border-radius:10px;padding:7px 8px 6px;color:inherit;font-family:inherit;line-height:1.2;cursor:pointer;-webkit-tap-highlight-color:transparent;appearance:none;-webkit-appearance:none;margin:0;box-sizing:border-box}'
    + '.tld-c:active{background:rgba(127,127,127,.15)}'
    + '.tld-c .k{display:flex;align-items:center;gap:2px;font-size:11.5px;font-weight:500;line-height:1.35;color:var(--dim,#7b8698);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.tld-c .k:after{content:"›";margin-left:auto;font-size:12px;opacity:.7}'
    + '.tld-c .v{display:block;font-size:20px;font-weight:800;line-height:1.3;white-space:nowrap;overflow:hidden;font-variant-numeric:tabular-nums;letter-spacing:-.3px;margin-top:1px}'
    + '.tld-c .v .sl{font-weight:500;opacity:.55;margin:0 1px}'
    + '.tld-cmp{display:block;font-size:9px;line-height:1.38;color:var(--dim,#7b8698);font-variant-numeric:tabular-nums;margin-top:1px;white-space:normal}'
    + '.tld-cmp span{display:block;white-space:nowrap}'
    + '.tld-cmp b{font-weight:600}'
    + '.tld-dcmp{display:block;font-size:9px;line-height:1.4;color:var(--dim,#7b8698);font-variant-numeric:tabular-nums;margin-top:1px;white-space:normal}'
    + '.tld-dcmp span{display:inline-block;margin-right:5px;white-space:nowrap}'
    + '.tld-dcmp b{font-weight:600}'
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
    + '.pvClose{margin-top:12px;width:100%;padding:10px;border-radius:10px;border:1px solid var(--line,#2a3140);background:transparent;color:inherit;font-size:14px}'
    + '.chartMask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:99995;display:none;align-items:flex-end;justify-content:center}'
    + '.chartMask.on{display:flex}'
    + '.chartSheet{background:var(--card,#1b2130);color:var(--fg,#e6ebf5);width:100%;max-width:560px;max-height:90vh;overflow:auto;border-radius:16px 16px 0 0;padding:12px 14px 16px;font-size:13px;line-height:1.6;box-sizing:border-box;will-change:transform}'
    + '.chartSheet.dragging{transition:none}'
    + '.chartSheet.returning{transition:transform .18s ease-out}'
    + '.chTop{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;margin-bottom:2px}'
    + '.chVal{font-size:20px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}'
    + '.chTabs{display:flex;gap:5px;margin:6px 0 4px;flex-wrap:wrap}'
    + '.chTab{font:inherit;font-size:12px;line-height:1.4;padding:4px 10px;border-radius:8px;border:1px solid var(--line,#2a3140);background:transparent;color:var(--dim,#7b8698);cursor:pointer}'
    + '.chTab.on{color:var(--fg,#e6ebf5);border-color:#5b8def;background:rgba(91,141,239,.14);font-weight:700}'
    + '.chOv{display:flex;flex-wrap:wrap;gap:5px;margin:2px 0 5px}'
    + '.chOvB{font:inherit;font-size:11px;line-height:1.4;padding:3px 8px;border-radius:7px;border:1px solid var(--line,#2a3140);background:transparent;color:var(--dim,#7b8698);cursor:pointer;-webkit-tap-highlight-color:transparent}'
    + '.chOvB i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:4px;vertical-align:0}'
    + '.chOvB.on{color:var(--fg,#e6ebf5);border-color:var(--fg,#e6ebf5);background:rgba(127,127,127,.12);font-weight:700}'
    + '.chSub{font-size:11px;line-height:1.5;color:var(--dim,#7b8698);margin-bottom:2px}'
    + '.chWrap{position:relative;margin-top:2px}'
    + '.chWrap svg{display:block;width:100%;height:auto;touch-action:pan-y}'
    + '.chTip{position:absolute;top:0;left:0;pointer-events:none;background:var(--card,#1b2130);border:1px solid var(--line,#2a3140);border-radius:8px;padding:4px 8px;font-size:11px;line-height:1.5;white-space:nowrap;display:none;z-index:2;box-shadow:0 2px 8px rgba(0,0,0,.25)}'
    + '.chLegend{display:flex;flex-wrap:wrap;gap:10px;font-size:11px;color:var(--dim,#7b8698);margin-top:2px}'
    + '.chLegend i{display:inline-block;width:10px;height:3px;border-radius:2px;margin-right:4px;vertical-align:middle}'
    + '.chLegend i.bar{width:8px;height:8px;border-radius:1px}'
    + '.chRecent{margin-top:8px;border-top:1px solid var(--line,#2a3140);padding-top:4px}'
    + '.chRow{display:flex;justify-content:space-between;flex-wrap:wrap;gap:2px 8px;font-size:12px;line-height:1.75;font-variant-numeric:tabular-nums}'
    + '.chRow span:first-child{color:var(--dim,#7b8698)}'
    + '.chRow span:last-child{text-align:right;margin-left:auto}'
    + '.chEmpty{padding:26px 0;text-align:center;color:var(--dim,#7b8698);font-size:12px}'
    + '.chHistBadge{display:inline-block;margin-left:6px;font-size:10.5px;font-weight:600;color:#5b8def;border:1px solid rgba(91,141,239,.45);border-radius:5px;padding:0 5px;vertical-align:1px}';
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
        return [[96, y0], [100, y0]];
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
    s += stroke(pts2, TNC.green, null);
    s += '</svg>';
    return s;
  }
  // 成交额缩略图：直方图（柱=每5分钟成交额；传入的是累计成交额的逐档增量）
  function sparkBars(vals, color, colors) {
    var H = 34, top = 4, bot = 3, n = (vals || []).length;
    if (!n) return '';
    var mx = 0;
    vals.forEach(function (v) { if (isNum(v) && v > mx) mx = v; });
    if (mx <= 0) mx = 1;
    var step = 100 / n, bw = Math.max(0.28, step * 0.72);
    var s = '<svg viewBox="0 0 100 ' + H + '" preserveAspectRatio="none" aria-hidden="true">';
    vals.forEach(function (v, i) {
      if (!isNum(v) || v <= 0) return;
      var h = Math.max(0.6, (v / mx) * (H - top - bot));
      var x = i * step + (step - bw) / 2;
      var c = (colors && colors[i]) || color;
      s += '<rect x="' + (Math.round(x * 100) / 100) + '" y="' + (H - bot - h).toFixed(2) + '" width="' + (Math.round(bw * 100) / 100) + '" height="' + h.toFixed(2) + '" fill="' + c + '" opacity="0.92"/>';
    });
    s += '</svg>';
    return s;
  }
  // 把五日累计成交额（每日 50 档）转成每 5 分钟成交额柱（首档=09:30 集合竞价+开盘首档）
  function amtBarsFromDays(F) {
    var out = [];
    F.d5.forEach(function (d) {
      var a = (F.byDay[d] && F.byDay[d].amtYi) || [];
      var prev = null;
      for (var i = 0; i < F.slots.length; i++) {
        var v = a[i];
        if (!isNum(v)) { out.push(null); continue; }
        var dv = prev == null ? v : (v - prev);
        if (dv < 0) dv = 0;
        out.push(dv);
        prev = v;
      }
    });
    return out;
  }
  // 成交额柱的颜色按同花顺口径：该时段价格较上一时点涨=红、跌=绿、平=灰白
  function shBarColors(F) {
    var rows = window.TEMP_HIST || [];
    var idx = {};
    rows.forEach(function (r, i) { idx[r[0]] = i; });
    var out = [];
    F.d5.forEach(function (d) {
      var arr = (F.byDay[d] && F.byDay[d].sh) || [];
      var ri = idx[d];
      var last = (ri > 0 && rows[ri - 1]) ? rows[ri - 1][9] : null;
      F.slots.forEach(function (_, i) {
        var v = arr[i];
        if (!isNum(v)) { out.push(null); return; }
        out.push(!isNum(last) ? TNC.flat : (v > last ? TNC.red : v < last ? TNC.green : TNC.flat));
        last = v;
      });
    });
    return out;
  }
  function emptyPlot(text) { return '<span class="tld-empty">' + esc(text || '暂无数据') + '</span>'; }

  // 五日分时的 50 个时间档：09:30..11:30（25 档）+ 13:00..15:00（25 档）
  var DEF_SLOTS = (function () {
    var a = [], p = function (n) { return (n < 10 ? '0' : '') + n; };
    for (var m = 570; m <= 690; m += 5) a.push(p(Math.floor(m / 60)) + ':' + p(m % 60));
    for (var m2 = 780; m2 <= 900; m2 += 5) a.push(p(Math.floor(m2 / 60)) + ':' + p(m2 % 60));
    return a;
  })();

  // 当日分时数据源：历史 min 文件 + byDay + 今日实时（页面累加 / localStorage 持久化）
  var LIVE_PTS_KEY = 'astock.livepts.v1';
  function loadStoredLive(date) {
    try {
      var o = JSON.parse(localStorage.getItem(LIVE_PTS_KEY) || '{}') || {};
      return Array.isArray(o[date]) ? o[date] : [];
    } catch (e) { return []; }
  }
  function saveStoredLive(date, pts) {
    try {
      var o = {};
      try { o = JSON.parse(localStorage.getItem(LIVE_PTS_KEY) || '{}') || {}; } catch (e2) {}
      o[date] = (pts || []).slice(-260).map(function (q) { return q.slice(0, 7); });
      var keys = Object.keys(o).sort().slice(-12), out = {};
      keys.forEach(function (k) { out[k] = o[k]; });
      localStorage.setItem(LIVE_PTS_KEY, JSON.stringify(out));
    } catch (e) {}
  }
  function liveSlotsFromSheet() { var H = window.INTRADAY_HIST || {}; return (Array.isArray(H.slots) && H.slots.length) ? H.slots.slice() : DEF_SLOTS.slice(); }
  function daySource(date, slots) {
    var H = window.INTRADAY_HIST || {};
    var si = {};
    slots.forEach(function (t, i) { si[String(t).replace(':', '')] = i; });
    var src = (H.byDay && H.byDay[date]) || {};
    var o = {};
    ['sh', 'amtYi', 'D', 'T', 'zt', 'dt'].forEach(function (k) {
      var arr = Array.isArray(src[k]) ? src[k] : [];
      o[k] = slots.map(function (_, i) { return isNum(arr[i]) ? arr[i] : null; });
    });
    function applyPts(pts) {
      (pts || []).forEach(function (q) {
        if (!q) return;
        var i = si[String(q[0] || '').replace(':', '')];
        if (i == null) return;
        if (isNum(q[1])) o.T[i] = q[1];
        if (isNum(q[2])) o.D[i] = q[2];
        if (isNum(q[3])) o.zt[i] = q[3];
        if (isNum(q[4])) o.dt[i] = q[4];
        if (isNum(q[5])) o.amtYi[i] = q[5];
        if (isNum(q[6])) o.sh[i] = q[6];
      });
    }
    if (H.metrics && H.metrics[date]) applyPts(H.metrics[date]);
    applyPts(loadStoredLive(date));
    if (window.INTRADAY && window.INTRADAY.date === date) applyPts(window.INTRADAY.points);
    if (liveDate === date) applyPts(livePts);
    return o;
  }

  // 围绕 date（默认最新）的最近 5 个交易日分时数据；date 为最新且盘中时，自动把今天（liveDate）并入窗口
  function fiveDayBlock(date) {
    var rows = window.TEMP_HIST || [];
    var latest = rows.length ? rows[rows.length - 1][0] : '';
    var dates = rows.map(function (r) { return r[0]; });
    if (liveDate && liveDate > latest) dates.push(liveDate);
    var dateIdx = dates.lastIndexOf(date);
    if (dateIdx < 0) dateIdx = dates.length - 1;
    var slots = liveSlotsFromSheet();
    var d5 = dates.slice(Math.max(0, dateIdx - 4), dateIdx + 1);
    var byDay = {};
    d5.forEach(function (d) { byDay[d] = daySource(d, slots); });
    return { d5: d5, slots: slots, byDay: byDay, latest: latest, liveDate: (liveDate && liveDate > latest) ? liveDate : '' };
  }
  function oneDayBlock(date) {
    var slots = liveSlotsFromSheet();
    return { date: date, slots: slots, y: daySource(date, slots) };
  }
  // 当日成交额（累计→每 5 分钟增量）
  function amtBarsFromDay(B) {
    var a = (B.y && B.y.amtYi) || [], out = [], prev = null;
    for (var i = 0; i < B.slots.length; i++) {
      var v = a[i];
      if (!isNum(v)) { out.push(null); continue; }
      var dv = prev == null ? v : (v - prev);
      if (dv < 0) dv = 0;
      out.push(dv); prev = v;
    }
    return out;
  }
  // 当日成交额柱色：较上一时点涨=红、跌=绿、平=灰白；当天首档对比前一交易日收盘
  function shBarColorsDay(date, slots, arr) {
    var rows = window.TEMP_HIST || [];
    var ri = histIndex(date);
    var last = null;
    if (ri > 0) last = rows[ri - 1][9];
    else if (ri < 0 && rows.length) last = rows[rows.length - 1][9];
    var out = [];
    slots.forEach(function (_, i) {
      var v = arr[i];
      if (!isNum(v)) { out.push(null); return; }
      out.push(!isNum(last) ? TNC.flat : (v > last ? TNC.red : v < last ? TNC.green : TNC.flat));
      last = v;
    });
    return out;
  }

  // 缩略图：只画所选日期（默认当日）的分时，不把 5 天拼在一起
  function paintSparks(pts, date) {
    var elT = $('#tldPlotT'), elD = $('#tldPlotD'), elZ = $('#tldPlotZ'), elA = $('#tldPlotA'), elS = $('#tldPlotS');
    if (!elT) return;
    var rows = window.TEMP_HIST || [];
    var latest = rows.length ? rows[rows.length - 1][0] : '';
    var d = date || latest;
    if (liveDate && liveDate > latest && (!date || date === latest) && (!viewDate || viewDate === latest)) d = liveDate;
    var B = oneDayBlock(d);
    function nn(a) { return (a || []).filter(isNum); }
    var vT = nn(B.y.T), vD = nn(B.y.D), vZt = nn(B.y.zt), vDt = nn(B.y.dt), vS = nn(B.y.sh);
    var vBars = amtBarsFromDay(B);
    var vBarColors = shBarColorsDay(d, B.slots, B.y.sh);
    var miss = '当日分时未采集';
    elT.innerHTML = vT.length ? spark(vT, TNC.blue, null, 'none') : emptyPlot(miss);
    elD.innerHTML = vD.length ? spark(vD, TNC.yellow, null, 'none') : emptyPlot(miss);
    elZ.innerHTML = (vZt.length || vDt.length) ? spark(vZt, TNC.red, vDt, 'none') : emptyPlot(miss);
    if (elA) elA.innerHTML = vBars.some(function (v) { return isNum(v) && v > 0; }) ? sparkBars(vBars, TNC.flat, vBarColors) : emptyPlot(miss);
    if (elS) elS.innerHTML = vS.length ? spark(vS, TNC.white, null, 'none') : emptyPlot(miss);
  }

  // ---------- 指标对比：较昨日 / 近 5 个交易日均值 ----------
  function avgNums(a) { var v = (a || []).filter(isNum); return v.length ? v.reduce(function (s, x) { return s + x; }, 0) / v.length : null; }
  function rowFieldVal(r, which) {
    if (!r) return null;
    switch (which) {
      case 'T': return r[1];
      case 'D': return r[2];
      case 'RATE': return r[3];
      case 'ZT': return r[4];
      case 'DT': return r[5];
      case 'AMT': return r[8];
      case 'SH': return r[9];
      case 'T1': return r[15];
      case 'SENT': return isNum(r[15]) ? 100 - r[15] : null;
      case 'COMP': return (isNum(r[1]) && isNum(r[15])) ? 0.65 * r[1] + 0.35 * r[15] : null;
    }
    return null;
  }
  function closeRefs(which, refIdx, rows) {
    var y = refIdx > 0 ? rowFieldVal(rows[refIdx - 1], which) : null;
    var arr = [];
    for (var i = refIdx - 5; i < refIdx; i++) { if (i >= 0) { var v = rowFieldVal(rows[i], which); if (isNum(v)) arr.push(v); } }
    return { y: isNum(y) ? y : null, w: arr.length >= 5 ? avgNums(arr) : null };
  }
  function posAt(i, rows) {
    if (i < 0 || i >= rows.length) return null;
    var cl = [];
    for (var j = Math.max(0, i - 59); j <= i; j++) if (rows[j] && isNum(rows[j][9])) cl.push(rows[j][9]);
    if (cl.length < 30 || !isNum(rows[i][9])) return null;
    var mn = Math.min.apply(null, cl), mx = Math.max.apply(null, cl);
    return mx > mn ? (rows[i][9] - mn) / (mx - mn) * 100 : null;
  }
  function posRefs(refIdx, rows) {
    var y = posAt(refIdx - 1, rows), arr = [];
    for (var i = refIdx - 5; i < refIdx; i++) { var v = posAt(i, rows); if (isNum(v)) arr.push(v); }
    return { y: isNum(y) ? y : null, w: arr.length >= 5 ? avgNums(arr) : null };
  }
  function slotMin(t) {
    var s = String(t == null ? '' : t).replace(':', '');
    if (s.length < 4) return -1;
    return (+s.slice(0, 2)) * 60 + (+s.slice(2, 4));
  }
  function nearestSlotIndex(slots, at) {
    var t = slotMin(at);
    if (t < 0) return -1;
    var best = -1;
    for (var i = 0; i < slots.length; i++) if (slotMin(slots[i]) <= t) best = i;
    return best;
  }
  function sameSlotRefs(which, si, rows) {
    var slots = liveSlotsFromSheet();
    var prevDates = rows.slice(-5).map(function (r) { return r[0]; });
    if (!prevDates.length) return { y: null, w: null };
    var field = which === 'SH' ? 'sh' : which === 'AMT' ? 'amtYi' : which === 'D' ? 'D' : null;
    if (!field) return { y: null, w: null };
    var ys = daySource(prevDates[prevDates.length - 1], slots);
    var yv = (ys[field] || [])[si];
    var vals = [];
    prevDates.forEach(function (d) {
      var a = (daySource(d, slots) || {})[field] || [];
      if (isNum(a[si])) vals.push(a[si]);
    });
    return { y: isNum(yv) ? yv : null, w: vals.length >= 5 ? avgNums(vals) : null };
  }
  function fmtDelta(which, d) {
    if (!isNum(d)) return '—';
    var sign = d > 0 ? '+' : '';
    if (which === 'T' || which === 'COMP' || which === 'SENT') return sign + d.toFixed(1);
    if (which === 'D' || which === 'RATE' || which === 'POS') return sign + d.toFixed(2) + 'pp';
    if (which === 'AMT') return sign + (Math.abs(d) >= 10000 ? (d / 10000).toFixed(2) + '万亿' : Math.round(d) + '亿');
    if (which === 'SH') return sign + d.toFixed(2);
    return sign + Math.round(d);
  }
  function deltaB(which, d) {
    var col = !isNum(d) ? DIM : d > 0 ? RED : d < 0 ? GREEN : DIM;
    return '<b style="color:' + col + '">' + fmtDelta(which, d) + '</b>';
  }
  function cmpPiece(label, which, cur, ref) {
    var d = (isNum(cur) && isNum(ref)) ? cur - ref : null;
    return '<span>' + label + ' ' + deltaB(which, d) + '</span>';
  }
  function cmpLine(which, cur, yRef, wRef, ly, lw) {
    return cmpPiece(ly || '较昨收', which, cur, yRef) + cmpPiece(lw || '较5日均', which, cur, wRef);
  }
  function closeCmpHtml(which, cur, refIdx, rows, ly, lw) {
    var rf = closeRefs(which, refIdx, rows);
    return cmpLine(which, cur, rf.y, rf.w, ly, lw);
  }
  function posCmpHtml(curPos, refIdx, rows) {
    var rf = posRefs(refIdx, rows);
    return cmpLine('POS', curPos, rf.y, rf.w, '较昨收', '较5日均');
  }
  function zCmpHtml(zt, dt, refIdx, rows) {
    var y = rows[refIdx - 1] || null;
    var p = rows.slice(Math.max(0, refIdx - 5), refIdx);
    var az = avgNums(p.map(function (r) { return r[4]; })), ad = avgNums(p.map(function (r) { return r[5]; }));
    function line(label, zRef, dRef) {
      var dz = (isNum(zt) && isNum(zRef)) ? zt - zRef : null;
      var dd = (isNum(dt) && isNum(dRef)) ? dt - dRef : null;
      return '<span>' + label + ' 涨' + deltaB('ZT', dz) + ' 跌' + deltaB('DT', dd) + '</span>';
    }
    return line('较昨收', y ? y[4] : null, y ? y[5] : null) + line('5日均', az, ad);
  }
  function moduleCmpHtml(which, cur, refIdx, rows, live, liveAt) {
    if (live && (which === 'D' || which === 'AMT' || which === 'SH')) {
      var slots = liveSlotsFromSheet();
      var si = nearestSlotIndex(slots, liveAt);
      if (si >= 0) {
        var ss = sameSlotRefs(which, si, rows);
        if (isNum(ss.y) || isNum(ss.w)) return cmpLine(which, cur, ss.y, ss.w, '较昨同刻', '较5日同刻');
      }
    }
    return closeCmpHtml(which, cur, refIdx, rows, '较昨收', '较5日均');
  }
  function fillModuleCmps(cur, refIdx, live, liveAt) {
    var rows = window.TEMP_HIST || [];
    function set(id, html) { var el = $('#' + id); if (el) el.innerHTML = html; }
    set('tldCmpT', moduleCmpHtml('T', cur.T, refIdx, rows, false, liveAt));
    set('tldCmpD', moduleCmpHtml('D', cur.D, refIdx, rows, live, liveAt));
    set('tldCmpZ', zCmpHtml(cur.zt, cur.dt, refIdx, rows));
    set('tldCmpA', moduleCmpHtml('AMT', cur.amt, refIdx, rows, live, liveAt));
    set('tldCmpS', moduleCmpHtml('SH', cur.sh, refIdx, rows, live, liveAt));
  }

  // ---------- 阶段卡：把注释文字改成图形（参照桃哥：环境/群体/位置/量能/修复） ----------
  function dimCell(label, val, ratio, color, sub, cmp) {
    var w = Math.max(0, Math.min(100, isNum(ratio) ? ratio * 100 : 0));
    return '<div class="tld-dim"><div class="dr"><span class="dn">' + esc(label) + '</span><span class="dv" style="color:' + color + '">' + esc(val) + '</span></div>'
      + '<span class="db"><i style="width:' + w.toFixed(1) + '%;background:' + color + '"></i></span>'
      + '<span class="ds">' + esc(sub) + '</span>' + (cmp ? '<span class="tld-dcmp">' + cmp + '</span>' : '') + '</div>';
  }
  function barRowsHtml(items, opts) {
    var maxAbs = 0.01;
    items.forEach(function (it) { if (it && isNum(it.value)) maxAbs = Math.max(maxAbs, Math.abs(it.value)); });
    return items.map(function (it) {
      if (!it || !isNum(it.value)) return '';
      var v = it.value;
      var w = Math.min(50, Math.abs(v) / maxAbs * 50);
      var left = v >= 0 ? 50 : 50 - w;
      var col = v >= 0 ? RED : GREEN;
      return '<div class="tld-brow' + (it.cur ? ' cur' : '') + '">'
        + '<span class="tld-bn">' + esc(it.label) + '</span>'
        + '<span class="tld-bt"><i style="left:' + left.toFixed(2) + '%;width:' + Math.max(1, w).toFixed(2) + '%;background:' + col + '"></i></span>'
        + '<span class="tld-bv" style="color:' + col + '">' + fmtPct(v) + '</span>'
        + '<span class="tld-bw">' + (it.win == null ? '—' : it.win + '%') + (it.n != null ? '·n' + it.n : '') + '</span></div>';
    }).join('');
  }
  function conditionsHtml(model) {
    var conds = (model && Array.isArray(model.conditions)) ? model.conditions : [];
    if (!conds.length) return '';
    var maxAbs = 0.01;
    conds.forEach(function (c) { if (isNum(c.avg)) maxAbs = Math.max(maxAbs, Math.abs(c.avg)); });
    var rows = conds.map(function (c) {
      var v = c.avg;
      if (!isNum(v)) return '<div class="tld-crow"><span class="tld-cl">' + esc(c.label) + '<em>n=0</em></span><span class="tld-cbt"></span><span class="tld-cv" style="color:' + DIM + '">—</span><span class="tld-cw">—</span></div>';
      var w = Math.min(50, Math.abs(v) / maxAbs * 50);
      var left = v >= 0 ? 50 : 50 - w;
      var col = v >= 0 ? RED : GREEN;
      return '<div class="tld-crow"><span class="tld-cl">' + esc(c.label) + '<em>n=' + c.n + '</em></span>'
        + '<span class="tld-cbt"><i style="left:' + left.toFixed(2) + '%;width:' + Math.max(1, w).toFixed(2) + '%;background:' + col + '"></i></span>'
        + '<span class="tld-cv" style="color:' + col + '">' + fmtPct(v) + '</span>'
        + '<span class="tld-cw">' + (c.win == null ? '—' : c.win + '%') + '</span></div>';
    }).join('');
    return '<div class="tld-bars"><div class="tld-bh"><span>与今天相似的历史环境 · 20日中证2000</span><span>均涨 / 上涨%</span></div>' + rows + '</div>';
  }
  function sentGaugeHtml(val, live, cmp) {
    if (!isNum(val)) return '';
    var p = Math.max(0, Math.min(100, val));
    var segs = [0, 20, 40, 60, 80].map(function (v, i) {
      return '<span class="tld-gseg" style="left:' + v + '%;width:20%;background:' + ['#2f3b52', '#3b4a66', '#5b4a7a', '#8a4a8a', '#c25a3a'][i] + '"></span>';
    }).join('');
    var marks = [0, 20, 40, 60, 80, 100].map(function (v) {
      return '<span style="left:' + v + '%">' + v + '</span>';
    }).join('');
    return '<div class="tld-gauge"><div class="tld-gauge-h"><span>恐慌刻度（0 平静 · 100 极端恐慌）</span><span>'
      + (live ? '<span class="tld-gauge-live">实时估算</span> ' : '')
      + '当前 <b>' + Number(val).toFixed(1) + '</b></span></div>'
      + '<div class="tld-gbar">' + segs + '<span class="tld-gmark" style="left:' + Math.max(0.5, Math.min(99.5, p)).toFixed(1) + '%"></span></div>'
      + '<div class="tld-gscale">' + marks + '</div>'
      + (cmp ? '<div class="tld-dcmp">' + cmp + '</div>' : '') + '</div>';
  }

  function phaseHtml(T, N, extra, label, live) {
    extra = extra || {};
    var z = zoneOf(T);
    var P = ZPAL[z] || ZPAL['常温'];
    var meta = window.TEMP_META || {};
    var stk = meta.streak || {};
    var stats = Array.isArray(meta.stats) ? meta.stats : [];
    var gs = Array.isArray(stk.groups) ? stk.groups : [];
    var pool = stk.pool || null;
    var model = window.STAGE_MODEL || null;
    var curM = model && model.current ? model.current : null;
    var rowsH = window.TEMP_HIST || [];
    var idx = rowsH.length - 1;
    if (extra.date) for (var ri = rowsH.length - 1; ri >= 0; ri--) if (rowsH[ri][0] === extra.date) { idx = ri; break; }
    var cmpRef = live ? rowsH.length : idx;
    var isModelDate = !extra.date || (model && extra.date === model.date);

    var D = extra.D != null ? extra.D : (curM ? curM.D : null);
    var rate = extra.rate != null ? extra.rate : (curM ? curM.rate : null);
    var zt = extra.zt != null ? extra.zt : (curM ? curM.zt : null);
    var dt = extra.dt != null ? extra.dt : (curM ? curM.dt : null);
    var amt = extra.amt != null ? extra.amt : (curM ? curM.amt : null);
    var amtRatio = curM ? curM.amtRatio : null;
    if (extra.amt != null && curM && curM.amt && curM.amtRatio) {
      var bese = curM.amt / curM.amtRatio;
      if (bese > 0) amtRatio = Math.round(extra.amt / bese * 100) / 100;
    }
    var refT = idx >= 5 ? rowsH[idx - 5][1] : null;
    var t5 = (refT != null && isNum(T)) ? Math.round((T - refT) * 10) / 10 : (curM ? curM.t5 : null);
    var trend = t5 == null ? null : t5 >= 8 ? '升温' : t5 <= -8 ? '降温' : '走平';
    var pos = curM ? curM.shPos60 : null;
    if (idx >= 59) {
      var cl = [];
      for (var j = idx - 59; j <= idx; j++) if (rowsH[j] && isNum(rowsH[j][9])) cl.push(rowsH[j][9]);
      var shv = extra.sh != null ? extra.sh : (rowsH[idx] ? rowsH[idx][9] : null);
      if (cl.length >= 30 && isNum(shv)) {
        var mn = Math.min.apply(null, cl), mx = Math.max.apply(null, cl);
        if (mx > mn) pos = Math.round((shv - mn) / (mx - mn) * 1000) / 10;
      }
    }
    var dlabel = D == null ? '—' : D >= 0.5 ? '小盘偏强' : D <= -0.5 ? '小盘偏弱' : '大小盘均衡';
    var amtstate = amtRatio == null ? '—' : amtRatio >= 1.1 ? '放量' : amtRatio <= 0.9 ? '缩量' : '量能平稳';
    var posstate = pos == null ? '—' : pos >= 70 ? '高位' : pos <= 30 ? '低位' : '中位';
    var ztdTone = (zt != null && dt != null && +zt >= +dt) ? RED : GREEN;
    var ztdRatio = (zt != null && dt != null && (+zt + +dt) > 0) ? +zt / (+zt + +dt) : 0.5;

    var h = '<div class="tld-phase" style="--phc:' + P.main + ';background:' + P.bg + ';border-color:' + P.bd + '">';
    h += '<div class="tld-ph-top"><span class="tld-ph-k">' + esc(label || '当前市场阶段') + '</span><span class="tld-ph-tag" style="border-color:' + P.main + '">' + esc(z) + '</span></div>';
    if (z === '冰点' && N >= 1) h += '<div class="tld-ph-h">连续冰点第 ' + N + ' 天</div>';
    else h += '<div class="tld-ph-h">' + esc(ZHEAD[z] || z) + '</div>';

    // 六维里带分时的 T / 分化D / 涨跌停 / 量能 由下方 .tld-grid 模块替代；这里只保留无分时的两个维度
    h += '<div class="tld-dims">'
      + dimCell('红盘率', rate == null ? '—' : rate + '%', rate == null ? 0 : rate / 100, rate == null ? DIM : (rate >= 50 ? RED : GREEN), '上涨覆盖面', closeCmpHtml('RATE', rate, cmpRef, rowsH, live ? '较昨收' : '较昨收', '较5日均'))
      + dimCell('位置', pos == null ? '—' : pos.toFixed(0) + '%', pos == null ? 0 : pos / 100, pos == null ? DIM : (pos >= 70 ? RED : pos <= 30 ? GREEN : '#f5c542'), '上证60日 ' + posstate, posCmpHtml(pos, cmpRef, rowsH))
      + '</div>';
    h += '<div id="tldGridSlot"></div>';
    var t1v = rowsH[idx] && isNum(rowsH[idx][15]) ? rowsH[idx][15] : null;
    if (t1v != null && isNum(T)) {
      var compV = Math.round((0.65 * T + 0.35 * t1v) * 10) / 10;
      h += '<div class="tld-comp">综合分 <b>' + compV.toFixed(1) + '</b><span class="tld-comp-f">' + (live ? '盘中估算（T1取最近收盘）' : '参考 · 65% 温度T + 35% 老温度T1') + '</span>'
        + '<div class="tld-dcmp">' + closeCmpHtml('COMP', compV, cmpRef, rowsH, '较昨收', '较5日均') + '</div></div>';
    }
    var sentV = null, sentLive = false;
    if (extra.sent != null && isNum(extra.sent)) sentV = extra.sent;
    else if (live && live.sentEst != null && isNum(live.sentEst)) { sentV = live.sentEst; sentLive = true; }
    else if (rowsH[idx] && isNum(rowsH[idx][15])) sentV = 100 - rowsH[idx][15];
    if (sentV != null) h += sentGaugeHtml(sentV, sentLive, closeCmpHtml('SENT', sentV, cmpRef, rowsH, '较昨收', '较5日均'));

    // 冰点：连续几天之后的历史博弈价值（图形化，不写长段）
    var streakItems = gs.map(function (x, i) {
      if (!x || !x.d20) return null;
      var nm = String(x.key).replace('冰点第', '第');
      return { label: nm, value: x.d20.avg, win: x.d20.win, n: x.n, cur: N >= 1 && i === Math.min(N, 4) - 1 };
    }).filter(Boolean);
    if (pool && pool.d20) streakItems.push({ label: '≥2天合计', value: pool.d20.avg, win: pool.d20.win, n: pool.n, cur: N >= 2 });
    if (streakItems.length) {
      var sCur = streakItems.filter(function (x) { return x.cur; });
      var sOther = streakItems.filter(function (x) { return !x.cur; });
      h += '<div class="tld-bars"><div class="tld-bh"><span>连续冰点之后 · 20日中证2000（当前' + (N >= 1 ? '第' + N + '天' : '不在冰点') + '）</span><span>均涨 / 上涨%·n</span></div>'
        + barRowsHtml(sCur)
        + (sOther.length ? '<details class="tld-fold"><summary>' + (sCur.length ? '其他连冰天数（' + sOther.length + '）' : '展开全部（当前不在冰点）') + '</summary>' + barRowsHtml(sOther) + '</details>' : '')
        + '</div>';
    }

    // 温度档：各档之后的历史表现（横条图）
    var zoneItems = stats.map(function (x) { return { label: x.key, value: x.n20 && x.n20.avg, win: x.n20 && x.n20.win, n: x.n, cur: x.key === z }; });
    if (zoneItems.length) {
      var zCur = zoneItems.filter(function (x) { return x.cur; });
      var zOther = zoneItems.filter(function (x) { return !x.cur; });
      h += '<div class="tld-bars"><div class="tld-bh"><span>各温度档之后 · 20日中证2000</span><span>均涨 / 上涨%·n</span></div>'
        + barRowsHtml(zCur)
        + (zOther.length ? '<details class="tld-fold"><summary>其他温度档（' + zOther.length + '）</summary>' + barRowsHtml(zOther) + '</details>' : '')
        + '</div>';
    }

    // 相似环境条件分层（仅最新交易日；样本不足时也展示 n，让用户看到不确定性）
    if (model && isModelDate) {
      h += conditionsHtml(model);
      if (model.baseline && model.baseline.n) {
        h += '<div class="tld-ph-note">全样本基准 20 日均涨 ' + fmtPct(model.baseline.avg) + '、上涨 ' + model.baseline.win + '%（n=' + model.baseline.n + '）。分层样本少时波动大，' + esc(model.caveat || '') + '</div>';
      }
    } else if (model) {
      h += '<div class="tld-ph-note">历史日期回看：相似环境的分层统计只在最新交易日提供，这里只展示该日环境与温度档历史。</div>';
    }
    if (z === '冰点' && N >= 1 && pool && pool.d20) {
      h += '<div class="tld-ph-enc">连续冰点第 ' + N + ' 天 · 历史上 ≥2 天之后 20 个交易日，中证2000 平均 ' + fmtPct(pool.d20.avg) + '、上涨 ' + pool.d20.win + '%（n=' + pool.n + '；样本少，仅作历史参照，不是保证）。</div>';
    }
    h += '</div>';
    return h;
  }

  function liveLine(st) {
    return '<b>实时 ' + esc(st.at) + '</b> · 盘中估算自动刷新（T1取最近收盘）';
  }

  function mountGrid() {
    var g = $('#tldGrid'), s = $('#tldGridSlot');
    if (g && s) s.appendChild(g);
  }

  // 阶段卡重绘前先把带分时的五个模块移出 #tldPhase，避免被 innerHTML 清掉；重绘后再放进卡内
  function renderPhase(html) {
    var card = $('#tldCard'), ph = $('#tldPhase'), g = $('#tldGrid');
    if (g && card && g.parentNode !== card) card.appendChild(g);
    if (ph) ph.innerHTML = html;
    mountGrid();
  }

  var liveDate = '', livePts = [], liveSh = null, liveShPct = null, liveAmt = null;
  var viewDate = '';

  function histLatest() {
    var rows = window.TEMP_HIST || [];
    if (rows.length) return rows[rows.length - 1][0];
    var ti = window.TEMPERATURE || {};
    return ti.d || '';
  }
  function histIndex(date) {
    var rows = window.TEMP_HIST || [];
    for (var i = rows.length - 1; i >= 0; i--) if (rows[i][0] === date) return i;
    return -1;
  }

  // 按 viewDate（最新收盘日或历史某天）渲染整张顶部卡：阶段 + 五个指标 + 缩略图
  function renderView() {
    var rows = window.TEMP_HIST || [];
    if (!rows.length) return;
    var latest = rows[rows.length - 1][0];
    var idx = histIndex(viewDate);
    if (idx < 0) { viewDate = latest; idx = rows.length - 1; }
    var isHist = viewDate !== latest;
    var r = rows[idx];
    var T = r[1], N = 0;
    if (T != null && T < 20) for (var j = idx; j >= 0 && rows[j][1] != null && rows[j][1] < 20; j--) N++;
    var ph = $('#tldPhase');
    if (ph) {
      if (T != null) renderPhase(phaseHtml(T, N, { date: viewDate, rate: r[3], zt: r[4], dt: r[5], D: r[2], amt: r[8], sh: r[9], shChg: r[10] }, isHist ? ('历史阶段 · ' + viewDate + ' 收盘') : '当前市场阶段'));
      else renderPhase('<div class="tld-phase"><div class="tld-ph-h">暂无温度数据</div></div>');
    }
    var tT = $('#tldVT'), tD = $('#tldVD'), tZ = $('#tldVZ'), tA = $('#tldVAmt'), tS = $('#tldVS'), hLive = $('#tldLive');
    var D = r[2], zt = r[4], dt = r[5], amt = r[8], shClose = r[9], shChg = r[10];
    if (tT) { tT.textContent = T == null ? '—' : Number(T).toFixed(1); tT.style.color = toneForT(T); }
    if (tD) { tD.textContent = fmtD(D); tD.style.color = toneForD(D); }
    if (tZ) { tZ.style.color = (zt != null && dt != null && +zt >= +dt) ? RED : GREEN; }
    var eZt = $('#tldVZt'), eDt = $('#tldVDt');
    if (eZt) eZt.textContent = zt == null ? '—' : zt;
    if (eDt) eDt.textContent = dt == null ? '—' : dt;
    var prev = idx > 0 ? rows[idx - 1] : null;
    if (tA) {
      tA.textContent = fmtAmt(amt);
      tA.style.color = (amt != null && prev && prev[8] != null) ? (amt >= prev[8] ? RED : GREEN) : DIM;
    }
    if (tS) {
      tS.textContent = shClose == null ? '—' : Number(shClose).toFixed(2);
      tS.style.color = shChg == null ? DIM : (shChg >= 0 ? RED : GREEN);
    }
    fillModuleCmps({ T: T, D: D, zt: zt, dt: dt, amt: amt, sh: shClose }, idx, false, '');
    if (hLive) {
      if (isHist) {
        hLive.innerHTML = '<b>回看 ' + esc(viewDate) + ' 收盘</b> · 点日期条最近一天返回实时';
      } else {
        hLive.textContent = '数据截至 ' + latest + ' 收盘 · 缩略为当日分时（09:30–15:00，成交额为5分钟柱）· 点模块看5日/20日/60日历史';
      }
    }
    var pts = [];
    if (isHist) {
      var mp = (window.INTRADAY_HIST && window.INTRADAY_HIST.metrics && window.INTRADAY_HIST.metrics[viewDate]) || [];
      pts = Array.isArray(mp) ? mp : [];
    } else if (window.INTRADAY && Array.isArray(window.INTRADAY.points) && window.INTRADAY.date === viewDate) {
      pts = window.INTRADAY.points.slice();
      if (liveDate === viewDate && livePts.length) pts = livePts.slice();
    }
    paintSparks(pts, viewDate);
  }

  function buildSummary() {
    var rb = $('.rollerbar');
    if (!rb || $('#tldCard')) return;
    var ti = window.TEMPERATURE || null;
    // 五个小模块（同一张大卡）：温度 T / 分化 D / 涨停·跌停 / 两市成交额 / 上证指数
    var html = '<div id="tldPhase"></div>'
      + '<div class="tld-grid" id="tldGrid">'
      + '<button type="button" class="tld-c" data-hist="T" aria-label="温度 T，查看图形历史"><span class="k">温度 T</span><span class="v" id="tldVT" style="color:' + toneForT(ti && ti.T) + '">—</span><span class="tld-cmp" id="tldCmpT"></span><span class="tld-plot" id="tldPlotT"></span></button>'
      + '<button type="button" class="tld-c" data-hist="D" aria-label="分化 D，查看图形历史"><span class="k">分化 D</span><span class="v" id="tldVD" style="color:' + toneForD(ti && ti.D) + '">—</span><span class="tld-cmp" id="tldCmpD"></span><span class="tld-plot" id="tldPlotD"></span></button>'
      + '<button type="button" class="tld-c tld-z" data-hist="ZT" aria-label="涨停跌停，查看图形历史"><span class="k">涨停 / 跌停</span><span class="v" id="tldVZ" style="color:' + DIM + '"><span id="tldVZt">—</span><span class="sl">/</span><span id="tldVDt">—</span></span><span class="tld-cmp" id="tldCmpZ"></span><span class="tld-plot" id="tldPlotZ"></span></button>'
      + '<button type="button" class="tld-c tld-w" data-hist="AMT" aria-label="两市成交额，查看图形历史"><span class="k">两市成交额</span><span class="v" id="tldVAmt" style="color:' + DIM + '">—</span><span class="tld-cmp" id="tldCmpA"></span><span class="tld-plot" id="tldPlotA"></span></button>'
      + '<button type="button" class="tld-c tld-w" data-hist="SH" aria-label="上证指数，查看图形历史"><span class="k">上证指数</span><span class="v" id="tldVS" style="color:' + DIM + '">—</span><span class="tld-cmp" id="tldCmpS"></span><span class="tld-plot" id="tldPlotS"></span></button>'
      + '</div>'
      + '<div class="tld-live" id="tldLive">数据截至 ' + esc(histLatest()) + ' 收盘 · 缩略为当日分时（09:30–15:00，成交额为5分钟柱）· 点模块看5日/20日/60日历史</div>';

    var el = document.createElement('div');
    el.className = 'tldcard';
    el.id = 'tldCard';
    el.innerHTML = html;
    el.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-hist]') : null;
      if (t) openChart(t.getAttribute('data-hist'));
    });
    rb.parentNode.insertBefore(el, rb.nextSibling);
    var dr = (window.__dateRoller && window.__dateRoller.get) ? window.__dateRoller.get() : null;
    viewDate = (dr && dr.shown && dr.date) ? dr.date : '';
    if (viewDate && histIndex(viewDate) < 0) viewDate = '';
    renderView();
  }

  // 实时层每次 tick 成功后调用（live-layer.js apply() 里调用）
  function livemark(live) {
    if (!live || live.ok === false || live.T == null) return;
    var rows = window.TEMP_HIST || [];
    var latest = rows.length ? rows[rows.length - 1][0] : '';
    // 正在看历史日期：不让实时数据盖掉回看快照
    if (viewDate && viewDate !== latest) return;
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
    if (live.amt != null) {
      liveAmt = live.amt;
      if (tA) {
        tA.textContent = fmtAmt(live.amt);
        var prevAmt = rows.length > 1 ? rows[rows.length - 2][8] : null;
        tA.style.color = prevAmt != null ? (live.amt >= prevAmt ? RED : GREEN) : DIM;
      }
    }
    fillModuleCmps({ T: live.T, D: live.D, zt: live.zt, dt: live.dt, amt: live.amt, sh: live.sh }, rows.length, true, live.at || '');
    if (hLive) hLive.innerHTML = liveLine(live);
    // 分时点：同一天内追加/覆盖；页面是前一交易日 build 的话从空开始；持久化到 localStorage 防刷新丢失
    var today = ymdNow(), at = live.at || '';
    if (liveDate !== today) {
      liveDate = today;
      livePts = [];
      var seedPts = (window.INTRADAY && window.INTRADAY.date === today && Array.isArray(window.INTRADAY.points)) ? window.INTRADAY.points.slice() : [];
      seedPts = seedPts.concat(loadStoredLive(today));
      seedPts.forEach(function (q) { if (q) addLivePoint(livePts, q); });
    }
    var pt = [at, live.T, live.D, live.zt, live.dt, live.amt != null ? live.amt : null, live.sh != null ? live.sh : null];
    addLivePoint(livePts, pt);
    saveStoredLive(today, livePts);
    paintSparks(null, today);
    // 阶段卡：连续冰点天数按前一交易日的 streak 顺延
    var base = +(metaStreak() || 0);
    var liveN = live.T < 20 ? (base > 0 ? base + 1 : 1) : 0;
    var ph = $('#tldPhase');
    if (ph) renderPhase(phaseHtml(live.T, liveN, { rate: live.rate, zt: live.zt, dt: live.dt, D: live.D, amt: live.amt, sh: live.sh, shChg: live.shPct }, '盘中市场阶段 · 实时估算', live));
  }
  function addLivePoint(pts, q) {
    if (!q) return;
    var at = String(q[0] || '').replace(':', '');
    if (!at) return;
    var row = [at, isNum(q[1]) ? q[1] : null, isNum(q[2]) ? q[2] : null, isNum(q[3]) ? q[3] : null, isNum(q[4]) ? q[4] : null, isNum(q[5]) ? q[5] : null, isNum(q[6]) ? q[6] : null];
    for (var i = 0; i < pts.length; i++) {
      if (String(pts[i] && pts[i][0] || '').replace(':', '') === at) { pts[i] = row; return; }
    }
    pts.push(row);
    pts.sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])); });
  }
  function metaStreak() { return (window.TEMP_META && window.TEMP_META.streak && +window.TEMP_META.streak.today) || 0; }

  // 日期条切换：date === 最新收盘日 → 实时/最新；更早 → 历史整页快照
  function applyDate(date, shown) {
    var latest = histLatest();
    if (shown !== false && date && date !== latest && histIndex(date) >= 0) viewDate = date;
    else viewDate = latest;
    renderView();
    var st = window.__LIVE_LAYER && window.__LIVE_LAYER.state;
    if (viewDate === latest && st && st.ok) { try { livemark(st); } catch (e) {} }
  }

  // ---------- 1b. 图形化历史指标（五日分时叠加 / 20日 / 60日，触摸查看数值，下滑或边缘滑动返回） ----------
  var CH_TITLES = { T: '温度 T', D: '分化 D', ZT: '涨停 / 跌停', AMT: '两市成交额', SH: '上证指数' };
  var CH_KEYS = ['T', 'D', 'ZT', 'DT', 'AMT', 'SH'];
  var CH_META = {
    T: { name: '温度 T', color: '#4c9aff' },
    D: { name: '分化 D', color: '#f5c542' },
    ZT: { name: '涨停家数', color: '#f23645' },
    DT: { name: '跌停家数', color: '#00b578' },
    AMT: { name: '两市成交额', color: '#e6a23c' },
    SH: { name: '上证指数', color: '#eef2f8' }
  };
  function swatch(key) {
    return key === 'AMT' ? 'linear-gradient(90deg,#f23645 0 50%,#00b578 50% 100%)' : ((CH_META[key] && CH_META[key].color) || '#fff');
  }
  function defaultActive(which) { return which === 'ZT' ? ['ZT', 'DT'] : [which]; }
  function chFmt(key, v) {
    if (v == null || !isFinite(v)) return '—';
    if (key === 'T') return Number(v).toFixed(1);
    if (key === 'D') return (v > 0 ? '+' : '') + Number(v).toFixed(2) + 'pp';
    if (key === 'AMT') return fmtAmt(v);
    if (key === 'SH') return Number(v).toFixed(2);
    return String(Math.round(v));
  }
  function chAxis(key, v) {
    if (key === 'AMT') return Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + '万亿' : Math.round(v) + '亿';
    if (key === 'D') return (v > 0 ? '+' : '') + Number(v).toFixed(1);
    if (key === 'T') return Number(v).toFixed(0);
    if (key === 'SH') return Number(v).toFixed(0);
    return String(Math.round(v));
  }
  function chNormAxis(v) { return (v >= 0 ? '+' : '') + (v * 100).toFixed(0) + '%'; }
  function chDispAxis(l) { return l.length > 10 ? l.slice(5, 10) : String(l).slice(5).replace('-', '/'); }
  function chDispTip(l) { return l.length > 10 ? l.slice(5, 16) : String(l).slice(5); }
  function lastNum(vals) { for (var i = (vals || []).length - 1; i >= 0; i--) if (isNum(vals[i])) return vals[i]; return null; }

  function intradayData(keys, date) {
    var F = fiveDayBlock(date);
    var labels = [];
    F.d5.forEach(function (d) { F.slots.forEach(function (t) { labels.push(d + ' ' + t); }); });
    var series = [];
    keys.forEach(function (key) {
      var field = key === 'SH' ? 'sh' : key === 'AMT' ? 'amtYi' : key === 'ZT' ? 'zt' : key === 'DT' ? 'dt' : key;
      var vals = [];
      F.d5.forEach(function (d) {
        var a = (F.byDay[d] && F.byDay[d][field]) || [];
        F.slots.forEach(function (_, i) { vals.push(isNum(a[i]) ? a[i] : null); });
      });
      if (!vals.some(isNum)) return;
      var item = { key: key, name: CH_META[key].name, color: CH_META[key].color, vals: vals };
      if (key === 'AMT') {
        var bv = [];
        F.d5.forEach(function (d) {
          var a = (F.byDay[d] && F.byDay[d].amtYi) || [];
          var prev = null;
          F.slots.forEach(function (_, i) {
            var v = a[i];
            if (!isNum(v)) { bv.push(null); return; }
            var dv = prev == null ? v : (v - prev);
            if (dv < 0) dv = 0;
            bv.push(dv);
            prev = v;
          });
        });
        item.bar = true;
        item.barVals = bv;
        item.barColors = shBarColors(F);
      }
      series.push(item);
    });
    return { labels: labels, series: series, F: F };
  }

  function dailyData(keys, date, tab) {
    var rows = window.TEMP_HIST || [];
    var idx = histIndex(date);
    if (idx < 0) idx = rows.length - 1;
    if (idx < 0) return { labels: [], series: [] };
    var n = Math.max(1, +tab || 20);
    var sub = rows.slice(Math.max(0, idx - n + 1), idx + 1);
    var colIdx = { T: 1, D: 2, ZT: 4, DT: 5, AMT: 8, SH: 9 };
    var labels = sub.map(function (r) { return r[0]; });
    var series = keys.map(function (key) {
      var vals = sub.map(function (r) { return isNum(r[colIdx[key]]) ? r[colIdx[key]] : null; });
      var item = { key: key, name: CH_META[key].name, color: CH_META[key].color, vals: vals };
      if (key === 'AMT') { item.bar = true; item.barVals = vals.slice(); item.barColors = sub.map(function (r) { var v = r[10]; return isNum(v) ? (v > 0 ? TNC.red : v < 0 ? TNC.green : TNC.flat) : null; }); }
      return item;
    });
    return { labels: labels, series: series };
  }

  function unitOf(key) { return key === 'ZT' || key === 'DT' ? 'count' : key; }
  function normalizeSeries(inSeries) {
    var units = {};
    inSeries.forEach(function (s) { units[unitOf(s.key)] = 1; });
    var norm = Object.keys(units).length > 1;
    var out = inSeries.map(function (s) {
      if (!norm) return { key: s.key, name: s.name, color: s.color, bar: !!s.bar, raw: s.vals, barRaw: s.barVals || null, barColors: s.barColors || null, vals: s.bar ? s.barVals : s.vals };
      if (s.bar) {
        var braw = s.barVals || [], bmax = 0;
        braw.forEach(function (v) { if (isNum(v)) bmax = Math.max(bmax, Math.abs(v)); });
        if (bmax < 1e-9) bmax = 1;
        return {
          key: s.key, name: s.name, color: s.color, bar: true, barColors: s.barColors || null,
          raw: s.vals, barRaw: braw,
          vals: braw.map(function (v) { return isNum(v) ? v / bmax : null; })
        };
      }
      var first = null;
      for (var i = 0; i < s.vals.length; i++) if (isNum(s.vals[i])) { first = s.vals[i]; break; }
      var span = 0;
      if (first != null) s.vals.forEach(function (v) { if (isNum(v)) span = Math.max(span, Math.abs(v - first)); });
      if (span < 1e-9) span = 1;
      return {
        key: s.key, name: s.name, color: s.color, bar: false, barRaw: null, barColors: null,
        raw: s.vals,
        vals: s.vals.map(function (v) { return isNum(v) ? (v - first) / span : null; })
      };
    });
    return { series: out, norm: norm };
  }

  var chMask = null, chSheet = null, chWhich = 'T', chTab = '', chModel = null, chGeom = null, chActive = ['T'];
  function chartTabList(which, date) {
    var tabs = [['分时', '5日分时']];
    var rows = window.TEMP_HIST || [];
    var idx = histIndex(date);
    if (idx < 0) idx = rows.length - 1;
    var nAvail = idx + 1;
    if (nAvail >= 2) tabs.push(['20', '20日']);
    if (nAvail >= 5) tabs.push(['60', '60日']);
    return tabs;
  }
  function closeChart() {
    if (!chMask) return;
    chMask.classList.remove('on');
    chSheet.style.transform = '';
    var tip = $('#chartTip', chMask); if (tip) tip.style.display = 'none';
    var cross = $('#chCross', chMask); if (cross) cross.style.display = 'none';
  }
  function drawActiveChart() {
    var rows = window.TEMP_HIST || [];
    var latest = histLatest();
    var date = (viewDate && viewDate !== latest && histIndex(viewDate) >= 0) ? viewDate : ((liveDate && liveDate > latest) ? liveDate : latest);
    var tabs = chartTabList(chWhich, date);
    if (!tabs.some(function (t) { return t[0] === chTab; })) chTab = tabs[0][0];
    var tabEl = $('#chartTabs', chMask);
    tabEl.innerHTML = tabs.map(function (t) { return '<button type="button" class="chTab' + (t[0] === chTab ? ' on' : '') + '" data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('');
    var ov = $('#chartOverlays', chMask);
    if (ov) ov.innerHTML = CH_KEYS.map(function (key) {
      var on = chActive.indexOf(key) >= 0;
      return '<button type="button" class="chOvB' + (on ? ' on' : '') + '" data-ckey="' + key + '"><i style="background:' + swatch(key) + '"></i>' + esc(CH_META[key].name) + '</button>';
    }).join('');
    var intra = chTab === '分时';
    var raw = intra ? intradayData(chActive, date) : dailyData(chActive, date, chTab);
    var svg = $('#chartSvg', chMask), sub = $('#chartSub', chMask), leg = $('#chartLegend', chMask), recent = $('#chartRecent', chMask);
    $('#chartTitle', chMask).textContent = CH_TITLES[chWhich] + ((date !== latest && date !== liveDate) ? ' · 回看 ' + date : ' · ' + date);
    if (!raw.series.length) {
      chModel = null;
      $('#chartVal', chMask).textContent = '—';
      sub.textContent = intra
        ? '所选范围暂无分时数据（未采集的日期留空，不会用收盘值冒充分时）· 可切换 20日 / 60日 看收盘历史'
        : '暂无数据';
      svg.innerHTML = '<text x="170" y="105" text-anchor="middle" fill="var(--dim,#7b8698)" font-size="12">暂无5日分时</text>';
      leg.innerHTML = ''; recent.innerHTML = '';
      return;
    }
    var nz = normalizeSeries(raw.series);
    chModel = { labels: raw.labels, series: nz.series, norm: nz.norm, intraday: intra, which: chWhich, date: date };
    if (intra) {
      chModel.tickIdx = raw.F.d5.map(function (_, i) { return i * raw.F.slots.length; });
      chModel.dayStarts = raw.F.d5.slice(1).map(function (_, i) { return (i + 1) * raw.F.slots.length; });
    }
    var valKeys = chWhich === 'ZT' ? ['ZT', 'DT'] : [chWhich];
    var headParts = [], headRaw = [];
    valKeys.forEach(function (key) {
      var s = null;
      for (var i = 0; i < raw.series.length; i++) if (raw.series[i].key === key) s = raw.series[i];
      if (!s) return;
      var lv = lastNum(s.vals);
      headParts.push(chFmt(key, lv)); headRaw.push(lv);
    });
    if (!headParts.length) { var fs = raw.series[0]; var flv = lastNum(fs.vals); headParts.push(chFmt(fs.key, flv)); headRaw.push(flv); }
    var valEl = $('#chartVal', chMask);
    valEl.textContent = headParts.join(' / ');
    if (valKeys.length === 1) {
      var hv = headRaw[0];
      valEl.style.color = chWhich === 'D' ? (hv == null ? DIM : (hv > 0 ? RED : hv < 0 ? GREEN : DIM)) : chWhich === 'T' ? toneForT(hv) : 'var(--fg,#e6ebf5)';
    } else {
      valEl.style.color = 'var(--fg,#e6ebf5)';
    }
    var clickedMissing = intra && (chWhich === 'T' || chWhich === 'ZT') && raw.series.length && !raw.series.some(function (s) { return s.key === chWhich; });
    var tipMissing = clickedMissing ? '（' + CH_TITLES[chWhich] + ' 在所选范围内暂无分时：缺采日留空）' : '';
    var proxyNote = (intra && chActive.indexOf('D') >= 0) ? ' · D 分时用中证2000ETF(563300)代理，收盘已对齐官方 D' : '';
    var amtNote = raw.series.some(function (s) { return s.key === 'AMT'; })
      ? (intra ? ' · 成交额为柱状图（红涨绿跌，每5分钟成交额增量；顶部/图例为当日累计）' : ' · 成交额为每日成交额柱状图（红涨绿跌）')
      : '';
    sub.textContent = intra
      ? '5日分时 · ' + raw.F.d5.length + ' 个交易日 × 50 档（09:30–15:00）· ' + (nz.norm ? '叠加 ' + raw.series.length + ' 项，各自归一化（起点=0，按各自最大波动缩放，只看相对走势）· 触摸显示真实值' : '原始数值 · 触摸/移动查看时刻数值') + ' · 缺采日留空' + tipMissing + proxyNote + amtNote + ' · 下滑或边缘滑动返回'
      : '收盘口径 · 近 ' + raw.labels.length + ' 个交易日 · ' + (nz.norm ? '叠加 ' + raw.series.length + ' 项，各自归一化（只看相对走势）· 触摸显示真实值' : '触摸/移动查看当日数值') + amtNote + ' · 下滑或边缘滑动返回';
    leg.innerHTML = nz.series.map(function (s) {
      var lv = lastNum(s.raw);
      return '<span><i' + (s.key === 'AMT' ? ' class="bar"' : '') + ' style="background:' + (s.key === 'AMT' ? swatch('AMT') : s.color) + '"></i>' + esc(s.name) + (lv != null ? ' ' + esc(chFmt(s.key, lv)) : '') + '</span>';
    }).join('');
    var rn = raw.labels.length, start = Math.max(0, rn - 5), rh = '';
    for (var i = start; i < rn; i++) {
      var parts = nz.series.map(function (s) { return chFmt(s.key, s.raw[i]); });
      rh += '<div class="chRow"><span>' + esc(chDispTip(raw.labels[i])) + '</span><span>' + parts.map(function (p) { return esc(p); }).join(' / ') + '</span></div>';
    }
    recent.innerHTML = '<div class="chRow" style="opacity:.7"><span>最近 ' + (rn - start) + ' 个' + (intra ? '时点' : '交易日') + '</span><span>' + nz.series.map(function (s) { return esc(s.name); }).join(' / ') + '</span></div>' + rh;
    drawChartSvg();
  }

  function drawChartSvg() {
    var svg = $('#chartSvg', chMask); if (!svg || !chModel) return;
    var m = chModel, W = 340, H = 200, L = 42, R = 10, T = 14, B = 26;
    var n = m.labels.length;
    var allBar = m.series.length > 0 && m.series.every(function (s) { return s.bar; });
    var mn = Infinity, mx = -Infinity;
    m.series.forEach(function (s) { s.vals.forEach(function (v) { if (isNum(v)) { if (v < mn) mn = v; if (v > mx) mx = v; } }); });
    if (!isFinite(mn)) { mn = 0; mx = 1; }
    if (m.norm || m.series[0].key === 'D' || m.series[0].key === 'DT' || m.series[0].key === 'ZT') { mn = Math.min(mn, 0); mx = Math.max(mx, 0); }
    if (allBar) {
      mn = 0; if (mx < 1e-9) mx = 1; mx *= 1.08;
    } else {
      if (mx - mn < 1e-9) { var pad = Math.abs(mx) * 0.01 + 1; mn -= pad; mx += pad; }
      var pad2 = (mx - mn) * 0.08; mn -= pad2; mx += pad2;
    }
    function xOf(i) { return L + (n <= 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R)); }
    function yOf(v) { return T + ((mx - v) / (mx - mn)) * (H - T - B); }
    var s = '';
    for (var g = 0; g <= 3; g++) {
      var gv = mx - ((mx - mn) * g / 3);
      var gy = yOf(gv);
      s += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="var(--line,#2a3140)" stroke-width="0.6" opacity="0.55"/>';
      s += '<text x="' + (L - 5) + '" y="' + (gy + 3).toFixed(1) + '" fill="var(--dim,#7b8698)" font-size="8.5" text-anchor="end">' + esc(m.norm ? chNormAxis(gv) : chAxis(allBar ? 'AMT' : m.series[0].key, allBar ? Math.max(0, gv) : gv)) + '</text>';
    }
    if (mn < 0 && mx > 0) {
      var zy = yOf(0);
      s += '<line x1="' + L + '" y1="' + zy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + zy.toFixed(1) + '" stroke="var(--dim,#7b8698)" stroke-width="0.8" stroke-dasharray="3 3" opacity="0.7"/>';
    }
    if (m.dayStarts) {
      m.dayStarts.forEach(function (di) {
        var dx = xOf(di);
        s += '<line x1="' + dx.toFixed(1) + '" y1="' + T + '" x2="' + dx.toFixed(1) + '" y2="' + (H - B) + '" stroke="var(--line,#2a3140)" stroke-width="0.7" stroke-dasharray="2 3" opacity="0.7"/>';
      });
    }
    var xi = m.tickIdx || (n <= 1 ? [0] : [0, Math.floor((n - 1) / 2), n - 1]);
    var seen = {};
    xi.forEach(function (i) {
      if (seen[i]) return; seen[i] = 1;
      var anchor = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
      s += '<text x="' + xOf(i).toFixed(1) + '" y="' + (H - 6) + '" fill="var(--dim,#7b8698)" font-size="8.5" text-anchor="' + anchor + '">' + esc(chDispAxis(m.labels[i])) + '</text>';
    });
    // 成交额柱状图（直方图）：单看时按原始成交额，叠加时按归一化高度；柱底=0 轴
    var baseYbar = (mn <= 0 && mx >= 0) ? yOf(0) : (H - B);
    m.series.forEach(function (ser) {
      if (!ser.bar) return;
      var bw = Math.max(0.7, (W - L - R) / Math.max(1, n) * 0.62);
      ser.vals.forEach(function (v, i) {
        if (!isNum(v)) return;
        var y = yOf(v);
        var topY = Math.min(y, baseYbar), hh = Math.abs(baseYbar - y);
        if (hh < 0.5) hh = 0.5;
        var bc = (ser.barColors && ser.barColors[i]) || ser.color;
        s += '<rect x="' + (xOf(i) - bw / 2).toFixed(2) + '" y="' + topY.toFixed(2) + '" width="' + bw.toFixed(2) + '" height="' + hh.toFixed(2) + '" fill="' + bc + '" opacity="' + (m.series.length > 1 ? '0.62' : '0.92') + '"/>';
      });
    });
    m.series.forEach(function (ser) {
      if (ser.bar) return;
      var pts = [], dpath = '', move = true;
      ser.vals.forEach(function (v, i) {
        if (!isNum(v)) { move = true; return; }
        pts.push([i, v]);
        dpath += (move ? 'M' : 'L') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1);
        move = false;
      });
      if (!pts.length) return;
      s += '<path d="' + dpath + '" fill="none" stroke="' + ser.color + '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>';
      var lp = pts[pts.length - 1];
      s += '<circle cx="' + xOf(lp[0]).toFixed(1) + '" cy="' + yOf(lp[1]).toFixed(1) + '" r="2.4" fill="' + ser.color + '"/>';
    });
    s += '<line id="chCross" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '" stroke="var(--dim,#7b8698)" stroke-width="0.8" stroke-dasharray="3 2" style="display:none"/>';
    svg.innerHTML = s;
    chGeom = { L: L, T: T, H: H, B: B, R: R, W: W, n: n, mn: mn, mx: mx };
  }

  function chShowCross(idx) {
    if (!chMask || !chModel || !chGeom) return;
    var g = chGeom, i = Math.max(0, Math.min(g.n - 1, idx));
    var x = g.L + (g.n <= 1 ? (g.W - g.L - g.R) / 2 : (i / (g.n - 1)) * (g.W - g.L - g.R));
    var cross = $('#chCross', chMask); if (cross) { cross.setAttribute('x1', x.toFixed(1)); cross.setAttribute('x2', x.toFixed(1)); cross.style.display = ''; }
    var tip = $('#chartTip', chMask);
    if (!tip) return;
    var html = '<b>' + esc(chDispTip(chModel.labels[i])) + '</b>';
    chModel.series.forEach(function (s) {
      var v = s.raw ? s.raw[i] : s.vals[i];
      html += '<br><span style="color:' + s.color + '">' + esc(s.name) + '</span> ' + esc(chFmt(s.key, v));
      if (s.bar && s.barRaw && chModel.intraday) {
        var bv = s.barRaw[i];
        if (isNum(bv)) html += ' <span style="opacity:.72">(' + esc(chFmt('AMT', bv)) + ' / 5分钟)</span>';
      }
    });
    tip.innerHTML = html;
    tip.style.display = 'block';
    var svg = $('#chartSvg', chMask), rect = svg.getBoundingClientRect();
    var px = (x / g.W) * rect.width;
    var tw = tip.offsetWidth || 90;
    tip.style.left = Math.max(2, Math.min(rect.width - tw - 2, px - tw / 2)) + 'px';
    tip.style.top = '2px';
  }
  function bindChartPointer(svg) {
    function idxFromEvent(ev) {
      if (!chModel || !chGeom) return 0;
      var rect = svg.getBoundingClientRect();
      var cx = (ev.touches && ev.touches[0] ? ev.touches[0].clientX : ev.clientX) - rect.left;
      var padL = chGeom.L / chGeom.W * rect.width, padR = chGeom.R / chGeom.W * rect.width;
      var plotW = Math.max(1, rect.width - padL - padR);
      return Math.round(((cx - padL) / plotW) * (chGeom.n - 1));
    }
    svg.addEventListener('pointerdown', function (ev) { chShowCross(idxFromEvent(ev)); });
    svg.addEventListener('pointermove', function (ev) { if (ev.pointerType === 'mouse' || ev.buttons) chShowCross(idxFromEvent(ev)); });
    svg.addEventListener('pointerleave', function () { var t = $('#chartTip', chMask), c = $('#chCross', chMask); if (t) t.style.display = 'none'; if (c) c.style.display = 'none'; });
  }
  function bindChartGestures(mask, sheet) {
    var sx = 0, sy = 0, dx = 0, dy = 0, dir = '', active = false;
    function reset() { active = false; dir = ''; dx = 0; dy = 0; sheet.classList.add('returning'); sheet.style.transform = ''; setTimeout(function () { sheet.classList.remove('returning'); }, 220); }
    mask.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { dir = 'none'; return; }
      var t = e.touches[0]; sx = t.clientX; sy = t.clientY; dx = 0; dy = 0; dir = ''; active = true; sheet.classList.remove('returning');
    }, { passive: true });
    mask.addEventListener('touchmove', function (e) {
      if (!active || e.touches.length !== 1) return;
      var t = e.touches[0]; dx = t.clientX - sx; dy = t.clientY - sy;
      if (!dir) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dy > Math.abs(dx) * 1.15 && dy > 0) dir = 'down';
        else if (Math.abs(dx) > Math.abs(dy) * 1.15 && ((sx < 42 && dx > 0) || (sx > window.innerWidth - 42 && dx < 0))) dir = 'side';
        else dir = 'none';
      }
      if (dir === 'down') { e.preventDefault(); sheet.style.transform = 'translateY(' + Math.max(0, dy) + 'px)'; }
      else if (dir === 'side') { e.preventDefault(); sheet.style.transform = 'translateX(' + (dx > 0 ? Math.max(0, dx) : Math.min(0, dx)) + 'px)'; }
    }, { passive: false });
    mask.addEventListener('touchend', function () {
      if (!active) return;
      var d = dir; active = false; dir = '';
      if ((d === 'down' && dy > 90) || (d === 'side' && Math.abs(dx) > 70)) { closeChart(); }
      else reset();
    }, { passive: true });
    mask.addEventListener('touchcancel', function () { if (active) reset(); active = false; dir = ''; }, { passive: true });
  }
  function ensureChart() {
    if (chMask) return chMask;
    chMask = document.createElement('div');
    chMask.id = 'chartMask';
    chMask.className = 'chartMask';
    chMask.innerHTML = '<div class="chartSheet" id="chartSheet">'
      + '<div class="chTop"><div class="pvT" id="chartTitle" style="margin:0"></div><div class="chVal" id="chartVal"></div></div>'
      + '<div class="chTabs" id="chartTabs"></div>'
      + '<div class="chOv" id="chartOverlays"></div>'
      + '<div class="chSub" id="chartSub"></div>'
      + '<div class="chWrap"><svg id="chartSvg" viewBox="0 0 340 200" preserveAspectRatio="xMidYMid meet"></svg><div class="chTip" id="chartTip"></div></div>'
      + '<div class="chLegend" id="chartLegend"></div>'
      + '<div class="chRecent" id="chartRecent"></div>'
      + '<button type="button" class="pvClose" id="chartClose">关闭</button>'
      + '</div>';
    document.body.appendChild(chMask);
    chSheet = $('#chartSheet', chMask);
    chMask.addEventListener('click', function (e) { if (e.target === chMask) closeChart(); });
    $('#chartClose', chMask).addEventListener('click', closeChart);
    $('#chartTabs', chMask).addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.chTab') : null;
      if (!b) return;
      chTab = b.getAttribute('data-tab') || '';
      drawActiveChart();
    });
    $('#chartOverlays', chMask).addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.chOvB') : null;
      if (!b) return;
      var key = b.getAttribute('data-ckey');
      if (!key) return;
      var pos = chActive.indexOf(key);
      if (pos >= 0) {
        if (chActive.length <= 1) return;
        chActive.splice(pos, 1);
      } else chActive.push(key);
      drawActiveChart();
    });
    document.addEventListener('keydown', function (e) { if ((e.key === 'Escape' || e.keyCode === 27) && chMask.classList.contains('on')) closeChart(); });
    bindChartPointer($('#chartSvg', chMask));
    bindChartGestures(chMask, chSheet);
    return chMask;
  }
  function openChart(which) {
    var rows = window.TEMP_HIST || [];
    if (!rows.length) return;
    chWhich = which || 'T';
    chActive = defaultActive(chWhich);
    chTab = '分时';
    ensureChart();
    chMask.classList.add('on');
    chSheet.scrollTop = 0;
    drawActiveChart();
  }
  function backTld() {
    if (chMask && chMask.classList.contains('on')) { closeChart(); return true; }
    if (pv && pv.classList.contains('on')) { pv.classList.remove('on'); return true; }
    var hm = document.querySelector('.hbmenu'); if (hm && !hm.hidden) { hm.hidden = true; return true; }
    return false;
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
    window.addEventListener('astock:date', function (e) {
      var d = e && e.detail ? e.detail : {};
      try { applyDate(d.date, d.shown !== false); } catch (err) {}
    });
    try { buildSummary(); } catch (e) {}
    try { addProv(); } catch (e) {}
    try { restorePos(); } catch (e) {}
    if (!suppressSave) return;
    setTimeout(function () { suppressSave = false; }, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__tld = { PROV: PROV, buildSummary: buildSummary, addProv: addProv, _livemark: livemark, _paintSparks: paintSparks, _openChart: openChart, _applyDate: applyDate, _back: backTld, _state: function () { return { viewDate: viewDate, liveDate: liveDate, livePts: livePts, chTab: chTab, chWhich: chWhich }; } };
})();
