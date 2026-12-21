// 生成「事件触发」独立页面 event-triggers.html
//   node build-events.mjs
// 数据：event-triggers.json（event-triggers.mjs 生成）
import { readFileSync, writeFileSync } from 'node:fs';
import { injectHide } from './inject-hide.mjs';

const DATA = JSON.parse(readFileSync('event-triggers.json', 'utf8'));
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const GLOSS = {
  'T0': '触发日。通稿在盘中（<15:00）发布 → 当天就是 T0；在盘后（≥15:00）或无发布时间 → 之后第一个交易日。本页的 T0 涨跌指该指数在 T0 当天的涨跌幅（相对前一交易日收盘）。',
  'T+1': '触发后第 1 个交易日的单日涨跌幅（相对 T0 收盘）。用来观察第二天有没有延续。',
  'T+5': '触发后第 5 个交易日相对 T0 收盘的累计涨跌幅。用来观察一周左右的中期反应。',
  '上涨率': '同一类型的所有历史事件中，T0 当天收涨的比例。例如「政治局会议 上涨 74%」= 34 次里有 74% 当天收红。',
  '政治局会议': '中共中央政治局召开的会议。与市场最相关的是每年 4、7、10、12 月分析研究经济工作的那几次；12 月的会议通常为下一年经济政策定调。会议通稿多在收盘后由新华社发布。',
  '中央经济工作会议': '每年 12 月召开的年度最高级别经济工作会议，定次年宏观政策基调（财政、货币、房地产、资本市场等）。会后发布新华社通稿。历史上样本极少（本页只有 5 次），统计代表性有限。',
  '国常会': '国务院常务会议。通常每周一次，部署具体政策执行与落实，通稿多在盘后 18–20 点发布；偶尔在午间（如 12:25）发布，此时按盘中口径计入当天。样本多（本页 71 次），但单个事件的信息量通常低于政治局会议 / 中央经济工作会议。',
  '国务院常务会议': '国务院常务会议（国常会）的正式名称：由总理主持、每周例行的国务院决策会议，审议行政法规草案、部署政策落实。',
  '发布会': '国新办（国务院新闻办公室）、国务院政策例行吹风会，以及一行一局一会（人民银行、金融监管总局、证监会）等召开的新闻发布会。只收录国内宏观/金融口径的，不含公司发布会与海外央行。',
  '证监会': '中国证监会发布的监管/政策类通稿（如就某规则公开征求意见、答记者问等），通常在盘后发布。',
  '通稿': '官方发布的会议新闻稿（新华社或国务院网站），是「事件触发」的判断依据。',
  '盘后': '15:00 收盘之后发布；市场要到下一个交易日才能反应，所以 T0 取下一交易日。',
  '盘中': '9:30–11:30 / 13:00–15:00 发布；当天就能计入 T0。',
  '午休': '11:30–13:00 的午间休市。这段时间发布的通稿，市场要等到 13:00 开盘第一秒才反应，所以分时图的标记打在 13:00 开盘位置。',
  '触发': '重要会议或政策通稿一旦落地，就记一次触发。事件按类型分成 政治局会议 / 中央经济工作会议 / 国常会 / 发布会 / 证监会。',
  '降准': '下调存款准备金率：银行要上交央行的准备金比例降低，释放可贷资金，属于总量宽松的货币政策工具。',
  '降息': '下调政策利率（如 7 天期逆回购利率）或贷款市场报价利率（LPR），降低实体融资成本。',
  '存款准备金率': '银行吸收存款后必须按比例存放在央行的资金比率，下调即「降准」。',
  '逆回购': '央行通过公开市场向银行体系投放短期资金的操作（买入有价证券、约定到期卖回），是短端流动性调节工具。',
  '公开市场操作': '央行在银行间市场买卖债券、开展回购等操作，用来调节短期流动性。',
  'MLF': '中期借贷便利（Medium-term Lending Facility）：央行向商业银行提供中期基础货币的工具，利率常被视为中期政策利率。',
  'LPR': '贷款市场报价利率（Loan Prime Rate）：银行对最优质客户的贷款利率报价，每月 20 日公布，是贷款利率定价基准。',
  '再贷款': '央行向商业银行发放的贷款，定向用于支持特定领域（支农支小、科技创新、设备更新等），属于结构性货币政策工具。',
  '结构性货币政策工具': '央行针对特定领域定向投放资金的工具（再贷款、再贴现、专项再贷款等），区别于全面降准降息。',
  '专项再贷款': '为特定用途设立的再贷款额度（如科技创新和技术改造再贷款、保障性住房再贷款、股票回购增持再贷款等）。',
  '财政政策': '政府通过税收、支出、赤字、债务等调节经济的政策。',
  '货币政策': '央行通过利率、准备金率、公开市场操作、信贷等调节货币与流动性的政策。',
  '专项债': '地方政府专项债券：用于有一定收益的公益性项目，纳入政府性基金预算管理。',
  '特别国债': '为特定用途发行、不列入常规预算赤字的国债（如超长期特别国债支持「两重」建设）。',
  '赤字率': '财政赤字占 GDP 的比重，衡量财政扩张力度。',
  '超长期特别国债': '期限在 10 年以上的特别国债（2024 年起发行），用于国家重大战略和重点领域安全能力建设。',
  '两重': '国家重大战略实施和重点领域安全能力建设。',
  '两新': '大规模设备更新和消费品以旧换新。',
  '两融': '融资融券（margin trading）：投资者向券商借钱买股票（融资）或借券卖出（融券）的信用交易，余额变化反映杠杆资金热度。',
  '融资融券': '同「两融」。',
  '北向资金': '通过沪深港通从香港买入 A 股的资金（境外资金），常被当作外资情绪指标；2024 年起不再实时披露净买入额。',
  '险资': '保险资金：保险公司可用于投资的资金，长期资金代表，常被引导加大权益配置。',
  '中长期资金': '期限较长、追求稳健的机构资金（社保、养老金、保险、企业年金等），政策常提「推动中长期资金入市」。',
  '耐心资本': '愿意承受较长投资周期、支持科技创新和产业升级的资本，政策鼓励发展。',
  '平准基金': '政府或央行支持下设立的股市稳定基金，在极端下跌时入场买入，起到「平准」作用。',
  '中央汇金': '中央汇金投资有限责任公司：国有金融资本投资机构，常在市场大跌时增持 ETF / 银行股，被视为「国家队」代表。',
  '国家队': '以中央汇金、证金公司等为代表的国有资金，常在市场剧烈波动时增持。',
  '社保基金': '全国社会保障基金：长期机构资金，常作为「长期资金入市」的重要来源之一。',
  '新质生产力': '以科技创新为主导的先进生产力，涵盖战略性新兴产业、未来产业等。',
  '以旧换新': '鼓励消费者用旧产品换购新产品的补贴政策（汽车、家电、消费电子等），属于扩内需工具。',
  '设备更新': '鼓励企业更新落后设备，结合超长期特别国债等资金支持。',
  '城市更新': '对城市老旧小区、基础设施等进行改造升级的投资。',
  '化债': '化解地方政府隐性债务风险，常见做法是发行置换债券、展期降息等。',
  '一揽子': '一次性、成体系的政策组合（如一揽子增量政策）。',
  '逆周期调节': '经济下行时加大扩张力度、过热时收紧，以对抗经济周期波动的宏观调控方式。',
  '跨周期调节': '统筹短期与中长期目标的政策设计，兼顾稳增长与防风险。',
  '注册制': '以信息披露为核心的股票发行注册制（全面注册制 2023 年实施）。',
  '退市': '上市公司因财务、交易等指标不达标被终止上市的制度。',
  '市值管理': '上市公司通过回购、分红、并购等提升市场价值的做法，2024 年证监会发布市值管理指引。',
  '并购重组': '企业之间的收购、合并、资产重组。',
  '印花税': '证券交易印花税（A 股卖出单边 0.05%，2023 年 8 月减半），调整时被视为政策信号。',
  '中长期贷款': '期限一年以上的贷款，反映实体中长期融资需求。',
  '社会融资规模': '社融：实体经济从金融体系获得的资金总额（贷款、债券、股票、表外等），衡量信用扩张。',
  'M2': '广义货币供应量（现金+活期+定期+储蓄等），反映货币总量增速。',
  '信贷': '银行贷款投放，反映信用扩张力度。',
  '政策性金融工具': '国开行、农发行、进出口银行等政策性银行提供的工具（如新型政策性金融工具，用于补充项目资本金）。',
  '项目资本金': '固定资产投资项目自有资金部分，政策性金融工具常用作补充。',
  '全国统一大市场': '建设全国统一的要素和商品市场，破除地方保护与市场分割。',
  '反内卷': '整治「内卷式」竞争、治理低价无序竞争的政策提法。',
  '十五五': '第十五个五年规划（2026–2030）。',
  '算力': 'AI 计算所需的芯片与数据中心等基础设施。',
  '扩内需': '扩大内需（消费 + 投资）。',
  '提振消费': '通过补贴、增加收入等措施刺激消费。',
  '稳增长': '稳定经济增长，常与「稳就业、稳预期」并列。',
  '稳就业': '稳定就业总量与重点群体就业。',
  '两会': '全国人民代表大会、全国政协会议（每年 3 月），确定经济增长目标、赤字率等。',
  '政府工作报告': '国务院向全国人大所作的年度政府工作报告，设定 GDP 目标、赤字率、专项债额度等。',
  '资本市场': '股票、债券等直接融资市场的总称。',
  '一行一局一会': '中国人民银行、国家金融监督管理总局、中国证监会。',
  '国新办': '国务院新闻办公室，负责组织新闻发布会。',
  '答记者问': '发布会或新闻稿中的记者问答环节。',
  '吹风会': '国务院政策例行吹风会等，对政策进行解读。',
  '结构性减税': '针对特定行业、环节的税费减免。',
  '房地产': '房地产领域相关政策（保交楼、限购松绑、保障房等）。',
  '消费': '扩内需中的消费刺激政策。',
  '出口': '外贸出口相关支持政策。',
  '科技创新': '科技与产业创新相关政策支持。',
  '高水平开放': '扩大高水平对外开放、稳外贸稳外资的政策提法。',
  '汇率': '人民币汇率（保持基本稳定、防范超调等）。',
  '金融风险': '防范化解金融风险（中小金融机构、地方债务、房地产风险等）。',
  '稳预期': '稳定市场预期（常与稳增长、稳就业并列）。',
};

// ---------- 图表数据：5 日 K 线（上证 / 科创50 / 中证2000）+ T0 日 5 分钟分时 ----------
const DAY = {};
try {
  const c = JSON.parse(readFileSync('candles.json', 'utf8'));
  (c.series || []).forEach((x) => { DAY[x.key] = (x.bars || []).map((b) => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c })); });
  const dl = JSON.parse(readFileSync('daily-long.json', 'utf8'));
  const b2 = dl.series && dl.series.csi2000 && dl.series.csi2000.bars;
  if (b2) DAY.csi2000 = b2.map((b) => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c }));
} catch (err) { console.warn('! 日线数据读取失败：' + err.message); }

let INTRA = null;
try { INTRA = JSON.parse(readFileSync('event-intraday.json', 'utf8')); } catch (err) { console.warn('! 缺少 event-intraday.json（分时图将留空）：' + err.message); }

const ETPLOT = {};
{
  const t0s = [...new Set((DATA.events || []).map((e) => e.t0).filter(Boolean))];
  const dayBars = DAY.sh || [];
  for (const t0 of t0s) {
    const i0 = dayBars.findIndex((b) => b.d === t0);
    if (i0 < 0) continue;
    const win = [i0 - 1, i0, i0 + 1].filter((ix) => ix >= 0 && ix < dayBars.length).map((ix) => dayBars[ix].d);
    const o = { days: win, t: win.indexOf(t0), s: {} };
    for (const k of ['sh', 'kc50', 'csi2000']) {
      const dm = (INTRA && INTRA.series && INTRA.series[k] && INTRA.series[k].days) || {};
      const vals = [];
      let any = false;
      for (const d of win) {
        const m = dm[d];
        let base = null;
        for (let j = 0; j < 48; j++) {
          const v = m ? m[j] : null;
          if (v == null) { vals.push(null); continue; }
          if (base == null) base = v;
          any = true;
          vals.push(+((v / base - 1) * 100).toFixed(2));
        }
      }
      if (any) o.s[k] = vals;
    }
    ETPLOT[t0] = o;
  }
}
const PAGE_JS = readFileSync('events-page.js', 'utf8');

// 事件常识库（event-knowledge.json）：每类事件「是什么 / 为什么值得看 / 可能利好 / 可能利空 / 注意点」
const KNOW = JSON.parse(readFileSync('event-knowledge.json', 'utf8'));
const KB = {};
for (const [type, id] of [['政治局会议', 'politburo'], ['中央经济工作会议', 'cewc'], ['国常会', 'stateCouncil'], ['发布会', 'presser'], ['证监会', 'csrc']]) {
  const e = (KNOW.entries || []).find((x) => x.id === id);
  if (e) KB[type] = e;
}

const HTML = `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>事件触发 · 重大会议与政策通稿后的市场反应</title>
<style>
:root{
  --bg:#0f1420; --card:#151d2c; --card2:#1a2334; --line:#26334a; --fg:#e8eefc; --fg2:#9fb0cc; --dim:#7b8aa3;
  --acc:#5aaaff; --up:#f87171; --down:#34d399; --chip:#1d2941;
}
html[data-theme="light"]{
  --bg:#f4f6fa; --card:#ffffff; --card2:#f2f5fa; --line:#c8d2e0; --fg:#101a28; --fg2:#5b6c85; --dim:#7b8aa3;
  --acc:#1857bd; --up:#c0392b; --down:#1e8449; --chip:#e7edf6;
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;padding:0;background:var(--bg);color:var(--fg);-webkit-text-size-adjust:100%}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;font-size:14px;line-height:1.55;padding:0 0 28px}
a{color:var(--acc);text-decoration:none}
.wrap{max-width:900px;margin:0 auto;padding:10px 12px 0}
h1{font-size:19px;margin:6px 0 2px;letter-spacing:.2px}
.sub{color:var(--fg2);font-size:12px;line-height:1.6}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 12px;margin:10px 0}
.sect{font-size:12px;color:var(--fg2);letter-spacing:.4px;margin:2px 0 6px;font-weight:600}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sp{flex:1}
.pill{background:var(--chip);border:1px solid var(--line);color:var(--fg2);border-radius:999px;padding:4px 11px;font-size:12px;cursor:pointer;white-space:nowrap}
.pill.on{background:var(--acc);border-color:var(--acc);color:#fff}
html[data-theme="light"] .pill.on{color:#fff}
.btn{background:var(--chip);border:1px solid var(--line);color:var(--fg);border-radius:9px;padding:6px 12px;font-size:12.5px;cursor:pointer}
input.search{flex:1;min-width:120px;background:var(--card2);border:1px solid var(--line);border-radius:10px;padding:8px 11px;color:var(--fg);font-size:13px;outline:none}
input.search::placeholder{color:var(--dim)}
.badge{display:inline-block;border-radius:6px;padding:1px 7px;font-size:11px;font-weight:600;white-space:nowrap}
.b-政治局会议{background:#243356;color:#a9c8ff}
.b-中央经济工作会议{background:#5a2230;color:#ff9aa4}
.b-国常会{background:#17362f;color:#7fe3c0}
.b-发布会{background:#3a2b12;color:#f0c25a}
.b-证监会{background:#2a2f45;color:#b9c4ff}
html[data-theme="light"] .b-政治局会议{background:#dbe8ff;color:#1b4696}
html[data-theme="light"] .b-中央经济工作会议{background:#fde2e6;color:#b4232f}
html[data-theme="light"] .b-国常会{background:#d5f2e8;color:#0d6b52}
html[data-theme="light"] .b-发布会{background:#fbeccb;color:#8a5a00}
html[data-theme="light"] .b-证监会{background:#e3e7fb;color:#3a3f9c}
.lvl{font-size:10.5px;color:var(--dim);border:1px solid var(--line);border-radius:5px;padding:0 5px}
table{width:100%;border-collapse:collapse;font-size:12px}
th{text-align:left;color:var(--fg2);font-weight:500;font-size:11px;padding:4px 5px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:5px 5px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.up{color:var(--up)} .down{color:var(--down)} .na{color:var(--dim)}
.strow{cursor:pointer}
.strow:active{background:var(--card2)}
.ev{padding:9px 2px;border-bottom:1px solid var(--line);cursor:pointer}
.ev:last-child{border-bottom:0}
.ev:active{background:var(--card2)}
.ev-top{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.date{font-variant-numeric:tabular-nums;font-size:12.5px;color:var(--fg)}
.ev-title{font-size:13.5px;line-height:1.5;margin:3px 0 3px;color:var(--fg)}
.ev-nums{font-size:11.5px;color:var(--fg2);display:flex;gap:4px 10px;flex-wrap:wrap}
.ev-nums b{font-weight:600}
.year{font-size:12px;color:var(--fg2);font-weight:700;padding:10px 2px 2px;letter-spacing:1px}
.mini{font-size:10.5px;color:var(--dim)}
.term{border-bottom:1px dashed var(--fg2);cursor:pointer;color:var(--fg)}
.detail-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
.detail-title{font-size:16px;font-weight:700;line-height:1.45;margin:4px 0 5px}
.meta{font-size:11.5px;color:var(--fg2);line-height:1.6}
.kv{display:flex;gap:6px;font-size:12px;color:var(--fg2);margin:3px 0}
.kv b{color:var(--fg);font-weight:600}
.body{font-size:13px;line-height:1.75;color:var(--fg);word-break:break-word;white-space:pre-wrap}
.body.clip{max-height:9.5em;overflow:hidden;position:relative}
.expand{color:var(--acc);font-size:12px;cursor:pointer;margin-top:2px;display:inline-block}
.tags{display:flex;gap:6px;flex-wrap:wrap;margin:3px 0}
.tag{background:var(--chip);color:var(--fg2);border-radius:6px;padding:2px 7px;font-size:11px}
ul.ag{margin:3px 0 6px;padding-left:18px;font-size:12.5px;line-height:1.7}
ul.ag li{margin:1px 0}
.blockquote{border-left:2px solid var(--acc);padding:2px 0 2px 9px;margin:6px 0;font-size:12.5px;line-height:1.7;color:var(--fg)}
.src{font-size:11px;color:var(--dim);margin-top:8px;line-height:1.7}
.foot{font-size:11px;color:var(--dim);line-height:1.7;margin:10px 2px}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:none;z-index:50;align-items:flex-end;justify-content:center}
.modal.on{display:flex}
.sheet{background:var(--card);border:1px solid var(--line);border-radius:16px 16px 0 0;width:100%;max-width:700px;max-height:76vh;overflow:auto;padding:12px 14px 20px}
.sheet h3{margin:2px 0 8px;font-size:15px}
.term-item{margin:8px 0;padding-bottom:8px;border-bottom:1px solid var(--line)}
.term-item:last-child{border-bottom:0}
.term-item b{font-size:13px;color:var(--acc)}
.term-item p{margin:2px 0 0;font-size:12.5px;line-height:1.7;color:var(--fg2)}
.close{float:right;background:var(--chip);border:1px solid var(--line);border-radius:8px;color:var(--fg2);padding:3px 10px;font-size:12px;cursor:pointer}
.chartbox{margin-top:8px;border-top:1px solid var(--line);padding-top:8px}
.chartbox svg{width:100%;height:auto;display:block;margin:2px 0 4px}
.ev5leg{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0 2px;font-size:12px;color:var(--fg2)}
.ev5l{display:inline-flex;align-items:center;gap:5px}
.ev5l i{width:9px;height:9px;border-radius:2px;display:inline-block}
.hidden{display:none!important}
.kbrow{display:flex;gap:8px;font-size:12.5px;line-height:1.7;margin:4px 0;color:var(--fg)}
.kbrow>b{flex:0 0 72px;color:var(--fg2);font-weight:600}
.kbt{font-size:11.5px;color:var(--fg2);font-weight:600;margin:8px 0 2px;letter-spacing:.3px}
.kbl{margin:0;padding-left:18px;font-size:12.5px;line-height:1.7;color:var(--fg)}
.kbl li{margin:2px 0}
@media(min-width:760px){
  body{font-size:14px}
  .wrap{padding:14px 18px 0}
  .sheet{border-radius:16px;margin:auto}
  .modal{align-items:center}
}
</style>
</head>
<body>
<div class="wrap">

<!-- ===================== 列表视图 ===================== -->
<div id="listView">
  <div class="row" style="margin-top:4px">
    <div>
      <h1>事件触发</h1>
      <div class="sub" id="sub">重大会议 / 政策通稿落地后的市场反应</div>
    </div>
  </div>

  <div class="card mhelp">
    <div class="sect">怎么读这张表</div>
    <div class="sub" style="line-height:1.75">
      <b class="term" data-t="触发" onclick="showTerm('触发')">触发</b>：政治局会议、中央经济工作会议、国常会、发布会、证监会通稿落地即记一次。<br>
      <b class="term" data-t="T0" onclick="showTerm('T0')">T0</b>：通稿在盘中（&lt;15:00）发布→当天；盘后或没有时间→下一个交易日。<br>
      <b class="term" data-t="T+1" onclick="showTerm('T+1')">T+1</b>：次日单日涨跌；<b class="term" data-t="T+5" onclick="showTerm('T+5')">T+5</b>：第 5 个交易日相对 T0 收盘的累计。<br>
      红涨绿跌（A 股口径）。点任意一条可看具体详情（含这类事件的「常识」：是什么、为什么看、利好/利空、注意点）。
    </div>
  </div>

  <div class="card">
    <div class="sect">按类型 · 触发后市场反应（上证）</div>
    <table id="statTable"></table>
    <div class="mini mhelp" style="margin-top:6px">点某一行 = 只看该类事件</div>
  </div>

  <div class="card">
    <div class="row" style="margin-bottom:8px">
      <input class="search" id="q" placeholder="搜关键词，如 降准 / 平准 / 政治局" oninput="renderList()">
    </div>
    <div class="row" id="chips" style="gap:6px"></div>
    <div id="list"></div>
  </div>

  <div class="foot">
    数据源：policy/corpus.jsonl（历史会议通稿）、policy/policy-events.jsonl（2026-11-27 起逐日采集，带发布时间）、指数日线（上证 / 创业板指 / 科创50 / 中证2000）。
    历史统计不代表未来。
  </div>
</div>

<!-- ===================== 详情视图 ===================== -->
<div id="detailView" class="hidden">
  <div class="row" style="margin-top:8px;margin-bottom:6px">
    <button class="btn" onclick="back()">← 返回列表</button>
    <div class="sp"></div>
    <button class="btn" id="termBtn" onclick="openGlossary()">本事件名词</button>
  </div>
  <div class="card" id="detail"></div>
  <div class="foot">反应均为指数自身涨跌幅（非超额）。T+1 / T+5 尚未到期的显示「—」。历史统计不代表未来。</div>
</div>

</div>

<!-- ===================== 名词解释弹层 ===================== -->
<div class="modal" id="modal" onclick="if(event.target===this)closeGlossary()">
  <div class="sheet">
    <button class="close" onclick="closeGlossary()">关闭</button>
    <h3 id="glossTitle">名词解释</h3>
    <div id="glossList"></div>
  </div>
</div>

<script>
const DATA = ${safeJson(DATA)};
const GLOSS = ${safeJson(GLOSS)};
const KB = ${safeJson(KB)};
const KPRIN = ${safeJson(KNOW.principles || [])};
const ETPLOT = ${safeJson(ETPLOT)};
${PAGE_JS}
</script>
</body>
</html>
`;

writeFileSync('event-triggers.html', HTML);
injectHide('event-triggers.html');
console.log('wrote event-triggers.html', (HTML.length / 1024).toFixed(1) + ' KB', (DATA.events || []).length + ' events');
