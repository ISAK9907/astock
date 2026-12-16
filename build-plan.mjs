// 生成「持仓计划台」plan.html（单文件，含内联数据与脚本）
//
// 页面按**收盘后的使用顺序**排：明日操作 → 检查清单 → ETF 一览 → 持仓 → 闸门 → 日历 → 规则。
// 「执行记录」整块已按用户要求删除（2026-10-20）；只保留闸门行里的「记一笔」按钮，
// 因为 astock.exlog.v1 是「已用 N/4 档」和「时空」两条软条件的唯一数据源，删掉存储会让约束静默失效。
// 和日更看板刻意分开：看板回答「今天发生了什么」，本页回答「我明天该不该动」。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const PLAN = JSON.parse(readFileSync('plan-data.json', 'utf8'));
const planJs = readFileSync('plan.js', 'utf8');
const holdJs = readFileSync('plan-holdings.js', 'utf8');
const gateJs = readFileSync('plan-gate.js', 'utf8');
// 语法闸门：本机没有测试运行器的时候，`new Function` 只**解析不执行**，
// 把语法错误挡在构建阶段——否则产出一个报错的页面，用户打开是一片空白，且看不出哪里错。
// 2026-10-21 加：当日改的是 plan-gate.js / plan-holdings.js，两条线都靠这个兜底。
for (const [fname, src] of [['plan.js', planJs], ['plan-holdings.js', holdJs], ['plan-gate.js', gateJs]]) {
  try { new Function(src); } catch (e) { throw new Error('语法错误 ' + fname + '：' + e.message); }
}
// 个股闸门数据（analyze-stocks.mjs 生成）。缺失时整块不渲染，不让页面因此崩掉。
const GATE = existsSync('stock-gate.json') ? JSON.parse(readFileSync('stock-gate.json', 'utf8')) : null;
// 开盘缺口回测（gap-stats.mjs 生成，活的参考表）。缺失时整块不渲染。
const GAP = existsSync('gap-stats.json') ? JSON.parse(readFileSync('gap-stats.json', 'utf8')) : null;
// 价格序列（画曲线+均线用）。**必须裁剪**：全量每只 ×1600 根会让页面涨近 300 KB，
// 而卡片里只看近期趋势，250 根（约一年）足够。按 [日期, 收盘] 的紧凑格式内联。
const CHART_BARS = 250;
const STOCKS = (() => {
  if (!existsSync('stocks.json')) return null;
  try {
    const raw = JSON.parse(readFileSync('stocks.json', 'utf8'));
    const o = {};
    // [日期, 收盘, 成交量]：第 3 位给卡片图里的量柱和「地量/放量」判定用
    for (const s of Object.values(raw.series)) o[s.name] = s.bars.slice(-CHART_BARS).map((b) => [b.d, b.c, b.v || 0]);
    return o;
  } catch { return null; }
})();
const buildStamp = new Date().toISOString();
// 数据日期：指数估值取 PLAN.today，个股价格取闸门数据里最新的 lastDate。
// 构建时间单独换成北京时间显示（buildStamp 是 UTC，直接显示会差 8 小时）。
const stockDate = (() => {
  const ds = GATE ? Object.values(GATE.stocks || {}).map((s) => s.lastDate).filter(Boolean) : [];
  return ds.length ? ds.sort().at(-1) : '—';
})();
const buildBj = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');

const html = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>持仓计划台</title>
<link rel="manifest" href="manifest-plan.webmanifest">
<meta name="theme-color" content="#141821">
<style>
:root{--bg:#0f131a;--card:#171c25;--line:#252c39;--fg:#e6eaf2;--dim:#7b8698;--sect:#39414f}
html[data-theme="light"]{--bg:#f4f6fa;--card:#fff;--line:#e2e7ef;--fg:#1b2330;--dim:#6b7688;--sect:#c9d2e0}
*{box-sizing:border-box}
body{margin:0;padding:14px 12px 48px;background:var(--bg);color:var(--fg);
  font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
h1{font-size:18px;margin:2px 0 2px}
h2{font-size:13.5px;margin:22px 0 8px;padding-left:8px;border-left:3px solid #5b8def;color:var(--fg);letter-spacing:.5px}
.topnav{font-size:12px;margin:2px 0 0}
.topnav a{color:#5b8def;text-decoration:none}

/* ① 明日操作 —— 全页最大，目的就是打开一眼看到就够 */
.perm{background:var(--card);border:2px solid;border-radius:12px;padding:14px 15px}
.permk{font-size:11.5px;letter-spacing:1.5px;opacity:.85}
.permt{font-size:27px;font-weight:800;line-height:1.25;margin:4px 0 8px;letter-spacing:.5px}
.permd{font-size:14px;line-height:1.7}
.permnote{margin-top:10px;padding-top:9px;border-top:1px solid var(--line);font-size:12px;color:var(--dim);line-height:1.7}

/* ② 检查清单 */
.chk{display:flex;gap:10px;align-items:flex-start;background:var(--card);border:1px solid var(--line);
  border-radius:9px;padding:11px 12px;margin-bottom:8px;font-size:15px;line-height:1.6}
.chki{flex:none;font-size:14px;width:18px;text-align:center;opacity:.9}
.chk.act{border-left:4px solid #2f9e6b}
.chk.wait{border-left:4px solid #5b8def}
.chk.check{border-left:4px solid #e0b23a}
.chk.warn{border-left:4px solid #e0803a;background:rgba(224,128,58,.10)}

/* 表格（明日操作的价格线表 + ETF 一览共用） */
table.etf{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums}
table.etf th{color:var(--dim);font-weight:500;text-align:left;padding:5px 4px;border-bottom:1px solid var(--line);font-size:11px}
table.etf td{padding:7px 4px;border-bottom:1px solid var(--line);vertical-align:top}
table.etf tr.etfr{cursor:pointer}
table.etf tr.etfr:active{background:rgba(91,141,239,.08)}
table.etf td.num{text-align:right;font-weight:600}
table.etf td.linec{font-size:11.5px;line-height:1.6}
table.etf .tag{font-size:10px;margin-left:4px}
.mb{position:relative;display:inline-block;width:30px;height:7px;border-radius:4px;overflow:hidden;
  background:linear-gradient(90deg,rgba(47,158,107,.30) 0 30%,rgba(91,141,239,.20) 30% 70%,rgba(224,128,58,.28) 70% 100%);
  vertical-align:middle;margin-right:4px}
.mb i{position:absolute;top:-2px;width:3px;height:11px;background:var(--fg);border-radius:2px;transform:translateX(-1px)}
.zb{font-size:11px;border:1px solid;border-radius:9px;padding:1px 7px;white-space:nowrap}
tr.etfd td{background:rgba(91,141,239,.05)}

/* 日历 */
.curmon{font-size:13px;margin-bottom:8px}
.star{color:#e0803a;margin-left:3px}
table.mtbl{width:100%;border-collapse:collapse;font-size:11px;font-variant-numeric:tabular-nums}
table.mtbl th{color:var(--dim);font-weight:500;text-align:left;padding:4px 5px;border-bottom:1px solid var(--line)}
table.mtbl td{padding:4px 5px;border-bottom:1px solid var(--line)}
table.mtbl tr.cur{background:rgba(91,141,239,.10)}
table.mtbl tr.cur td:first-child{font-weight:700}
.mcells i{font-style:normal;display:inline-block;min-width:44px;text-align:right;padding-right:6px}
.pos{color:#e08a6a}.neg{color:#4fbf8f}
html[data-theme="light"] .pos{color:#c2410c}
html[data-theme="light"] .neg{color:#0f7a52}

/* 持仓 / 记录 */
.hbox{background:var(--card);border:1px solid var(--line);border-radius:9px;padding:11px;margin-bottom:9px}
.hbox label.hlb{display:block;font-size:12.5px;margin-bottom:6px;color:var(--fg)}
input[type=file]{font-size:12.5px;color:var(--dim);width:100%}
#holdImg{max-width:100%;border-radius:8px;margin-top:9px;border:1px solid var(--line)}
textarea#holdText{width:100%;min-height:104px;background:var(--bg);color:var(--fg);border:1px solid var(--line);
  border-radius:7px;padding:8px;font:12.5px/1.5 ui-monospace,Menlo,Consolas,monospace;margin-top:8px}
.hbtn{margin-top:9px;background:var(--line);color:var(--fg);border:1px solid var(--line);border-radius:8px;
  padding:8px 14px;font-size:13.5px;font-family:inherit;cursor:pointer}
.hbtn.primary{background:#2f6fe0;border-color:#2f6fe0;color:#fff;font-weight:700;padding:11px 16px;font-size:15px}
.hrow{display:grid;gap:4px;align-items:center;margin-bottom:4px}
.hrow.hhead{font-size:10.5px;color:var(--dim);margin-bottom:2px}
.hrow span{font-size:12px;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hrow input,select.logf{width:100%;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:5px;
  padding:6px 5px;font-size:12.5px;font-family:inherit;font-variant-numeric:tabular-nums}
.hstat{display:flex;gap:12px;flex-wrap:wrap;font-size:12.5px;margin-bottom:9px}
.hstat b{font-variant-numeric:tabular-nums}
.hsum{font-size:12px;color:var(--dim);margin:8px 0 4px}
.logform{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.hintbox{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--sect);
  border-radius:8px;padding:9px 11px;font-size:12.5px;line-height:1.75}
details summary{cursor:pointer;font-size:12.5px;color:#5b8def;padding:6px 0}
.chkbox{border-radius:8px;padding:8px 10px;font-size:12px;line-height:1.7;margin-bottom:9px}
.chkbox.good{background:rgba(47,158,107,.12);border-left:3px solid #2f9e6b}
.chkbox.bad{background:rgba(224,128,58,.14);border-left:3px solid #e0803a}
.warnbox{background:rgba(224,128,58,.10);border:1px solid var(--line);border-left:3px solid #e0803a}
/* ① 结论横幅的补充行 */
.permnote{margin-top:10px;padding-top:9px;border-top:1px solid var(--line);font-size:12px;color:var(--dim)}
/* 闸门状态灯：颜色就是结论 */
.grow{display:flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--line);border-left:4px solid;border-radius:8px;padding:9px 11px;margin-bottom:6px}
.gdot{width:9px;height:9px;border-radius:5px;flex:none}
.gname{font-weight:700;font-size:14px;min-width:66px}
.gbig{font-weight:800;font-size:13px;min-width:44px}
.gtags{display:flex;gap:4px;flex-wrap:wrap}
.gtag{font-size:10.5px;color:var(--dim);border:1px solid var(--line);border-radius:8px;padding:1px 6px;white-space:nowrap}
.gnum{margin-left:auto;font-size:12.5px;font-variant-numeric:tabular-nums;color:var(--dim)}
/* 持仓大卡片 */
.hpcard{background:var(--card);border:1px solid var(--line);border-radius:9px;padding:10px 12px;margin-bottom:8px}
.hptop{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.hpname{font-weight:700;font-size:15.5px}
.hpmv{font-weight:800;font-size:19px;font-variant-numeric:tabular-nums}
.hpmid{display:flex;gap:12px;flex-wrap:wrap;font-size:11.5px;color:var(--dim);margin-top:5px;font-variant-numeric:tabular-nums}
.hpmid b{color:var(--fg);font-size:12.5px}
.hppnl{display:flex;gap:12px;flex-wrap:wrap;font-size:13.5px;font-weight:700;margin-top:5px;font-variant-numeric:tabular-nums;align-items:baseline}
.hppnl .dim{font-size:11px;font-weight:400}
.hpbar{height:3px;background:var(--line);border-radius:2px;margin-top:8px;overflow:hidden}
.hpbar i{display:block;height:100%;background:#5b8def}
.hphint{font-size:10.5px;color:var(--dim);margin-top:6px}
/* 明日价位（加仓价 / 减仓价）：每只持仓卡片下面直接写出来，不展开也能看到 */
.hplevel{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}
.hplevel span{font-size:11.5px;padding:2px 8px;border-radius:6px;border:1px solid var(--line);
  font-variant-numeric:tabular-nums;line-height:1.5}
.hplevel .lvadd{color:#7fa7f5;border-color:rgba(91,141,239,.4);background:rgba(91,141,239,.10)}
.hplevel .lvcut{color:#f0a860;border-color:rgba(224,128,58,.4);background:rgba(224,128,58,.10)}
.hplevel .lvoff{color:var(--dim);background:rgba(255,255,255,.03)}
/* 急跌缩量警示（视频《不破不立》：跌停卖不出 ≠ 地量见底） */
.hpwarn{margin-top:6px;padding:4px 8px;border-radius:5px;background:rgba(224,128,58,.12);
  border-left:3px solid #e0803a;color:#f0a860;font-size:11px;line-height:1.4}
.hpdetail{margin-top:8px;padding-top:8px;border-top:1px solid var(--line)}
.hpadv{font-size:12.5px;line-height:1.6;padding:7px 9px;border-radius:7px;margin-bottom:8px}
.hpadv.ok{background:rgba(47,158,107,.12);border-left:3px solid #2f9e6b}
.hpadv.no{background:rgba(224,128,58,.13);border-left:3px solid #e0803a}
.hpprice{font-size:11.5px;color:var(--dim);margin-bottom:5px}
.hppr{display:flex;justify-content:space-between;gap:10px;font-size:12px;padding:3px 0;font-variant-numeric:tabular-nums}
.hppr span{color:var(--dim)}
.hpsvg{width:100%;height:150px;display:block;margin-bottom:6px;background:rgba(255,255,255,.02);border-radius:6px}
.hplegend{display:flex;gap:10px;flex-wrap:wrap;font-size:10.5px;color:var(--dim);margin-bottom:9px;font-variant-numeric:tabular-nums}
.hplegend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;vertical-align:middle}
.dim{color:var(--dim)}
code{background:var(--line);padding:1px 4px;border-radius:3px;font-size:11px}
.datastrip{font-size:11.5px;color:var(--dim);margin:-2px 0 12px;line-height:1.7;font-variant-numeric:tabular-nums}
.datastrip b{color:var(--fg,inherit);font-weight:600}
/* 2026-11-03 精简：静态长文一律折叠，默认收起 —— 首屏只留会变的东西 */
details.fold{margin:14px 0 0}
details.fold>summary{list-style:none;cursor:pointer;font-size:13px;color:var(--fg);padding:7px 10px;
  border-left:3px solid #5b8def;background:rgba(91,141,239,.07);border-radius:0 6px 6px 0;line-height:1.6}
details.fold>summary::-webkit-details-marker{display:none}
details.fold>summary::after{content:' ▸';color:#8a94a6}
details.fold[open]>summary::after{content:' ▾'}
details.fold[open]>summary{margin-bottom:8px}
/* ⑥ 开盘缺口参考表 */
.gcard{margin:0 0 10px;padding:10px 11px;border:1px solid var(--line);border-radius:8px;background:var(--card)}
.gtitle{font-size:13px;font-weight:700;margin-bottom:7px}
.gtitle .dim{font-weight:400;font-size:11px}
.gtbl{width:100%;border-collapse:collapse;font-size:11.5px;font-variant-numeric:tabular-nums}
.gtbl th,.gtbl td{padding:4px 5px;border-bottom:1px solid var(--line);text-align:left}
.gtbl th{color:var(--dim);font-weight:500;font-size:10.5px}
.gtbl .mono{font-variant-numeric:tabular-nums}
.gtbl tr.sig td{background:rgba(91,141,239,.07)}
/* 涨跌数值沿用全局约定：涨红(#e08a6a) / 跌绿(#4fbf8f)，见上方 .pos/.neg 定义 */
.gtbl i.vs,.gtbl i.vsig,.gtbl i.vdim,.gtbl i.vnone{font-style:normal;font-size:10px;padding:1px 6px;border-radius:5px;white-space:nowrap}
.gtbl i.vs{background:rgba(47,158,107,.16);color:#43d19a}
.gtbl i.vsig{background:rgba(91,141,239,.14);color:#7fa7f5}
.gtbl i.vdim{background:rgba(255,255,255,.04);color:var(--dim)}
.gtbl i.vnone{background:rgba(255,255,255,.03);color:var(--dim)}
</style></head><body>
<h1>持仓计划台</h1>
<div class="topnav"><a href="index.html">← 回到日更看板</a></div>
<div class="datastrip">
  数据日期 <b>${PLAN.today}</b>（宽基估值）· 个股价格 <b>${stockDate}</b> · 页面生成 <b>${buildBj}</b>（北京时间）
</div>

<h2>① 明日操作（收盘后看这一段就够）</h2>
<div id="pAction"></div>

<h2>② 必须逐条回答</h2>
<div id="pCheck"></div>

<h2>③ 大盘估值参照</h2>
<details class="fold">
  <summary>这一节是 6 个宽基指数的估值分位（上证/沪深300/中证500/中证2000/科创50/中证红利）— 看你买的指数贵不贵 · 为什么个股不在这里 ▸</summary>
  <div class="hintbox" style="margin:6px 0 2px;font-size:12px;line-height:1.75">
    ⚠️ <b>不是你持有的标的</b>：只判断<b>大盘贵不贵</b>，可以买指数 ETF，也可以只当背景看。<br>
    <b>个股为什么不在这里</b>：锂那两只是周期股，两只 ETF 跟流动性和汇率走 —— 它们的 PE 是<b>反的</b>
    （盈利崩塌时 PE 反而高、景气顶点 PE 反而低），拿「PE 分位越低越便宜」去套会把周期读反。
    所以个股只在 ④ 做<b>集中度与纪律</b>，不做估值价格线。
  </div>
</details>
<div id="pTable"></div>

<h2>④ 我的持仓</h2>
<div id="holdSync"></div>
<div class="hbox" id="holdSaved"></div>
<div class="hbox" id="holdDraft"></div>
<details class="fold">
  <summary>手动导入 / 编辑持仓（一般不用 —— 账本每个交易日 15:55 会自动同步到这里）▸</summary>
  <div class="hbox" style="margin-top:9px">
    <textarea id="holdText" placeholder="把券商 App「提取文字」的结果贴到这里（支持表头列名 / Tab / 逗号 / 多空格分隔，也支持逐条分行）"></textarea>
    <button class="hbtn" id="holdParse" type="button">解析</button>
    <button class="hbtn" id="holdAdd" type="button">手动加一行</button>
    <div class="dim" id="holdParseState" style="margin-top:8px;font-size:12px"></div>
  </div>
  <div class="dim" style="font-size:11.5px;line-height:1.8">
    ⚠️ 解析结果<b>必须逐行确认后再保存</b> —— 识别错一个数字不会报错，只会静默污染后面所有结论。
  </div>
</details>

<h2>⑤ 个股闸门（你定的加仓规则）</h2>
<div id="pGate"></div>

<h2>⑥ 开盘缺口参考表</h2>
<div id="pGap"></div>

<details class="fold" style="margin-top:22px">
  <summary>⑦ 日历过滤器 — 月度季节性，只当背景，不是买卖信号 ▸</summary>
  <div id="pCal"></div>
</details>

<details class="fold">
  <summary>⑧ 规则说明 — 阈值与口径（你定的纪律，工具只执行）▸</summary>
  <div id="pWhy"></div>
</details>

<script>window.PLAN = ${JSON.stringify(PLAN)};</script>
<script>window.GATE = ${JSON.stringify(GATE)};</script>
<script>window.STOCKS = ${JSON.stringify(STOCKS)};</script>
<script>window.GAP = ${JSON.stringify(GAP)};</script>
<script>${planJs}</script>
<script>${holdJs}</script>
<script>${gateJs}</script>
<script>window.PLAN_BUILD = ${JSON.stringify(buildStamp)};</script>
</body></html>`;

writeFileSync('plan.html', html, 'utf8');
writeFileSync('version-plan.json', JSON.stringify({ generatedAt: buildStamp, kind: 'plan' }), 'utf8');
console.log(`wrote plan.html  ${(html.length / 1024).toFixed(1)} KB  标的 ${PLAN.indexes.length}  明日：${PLAN.action.todo.length ? '需要操作' : '不需要'}`);
