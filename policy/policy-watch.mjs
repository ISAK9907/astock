/**
 * policy-watch.mjs —— 政策事件探测与推送（事件驱动，不做每日批量抓取）
 *
 * 用户 2026-11-27 原话：
 *   「这东西不需要每天抓，而是和持仓提醒一样，探测到触发再发送，什么会议，什么措施，
 *     什么层级，什么新说法，然后根据语义库和历史定义重要性。」
 *
 * 所以它长这样：
 *   1. 每轮只做「标题级」探测（gov.cn 滚动 JSON 1 个请求 + 证监会 2 个 + 部委 6 个列表首页），
 *      标题命中白名单才叫「候选」；
 *   2. 只有候选才去取正文（证监会接口自带全文，省一次请求）；
 *   3. 正文里抽出五要素：会议 / 层级 / 措施 / 新说法 / 重要性；
 *   4. 只有够重要且不在静默时段的，才推微信。其余只入台账，不打扰。
 *
 * 为什么不能每天批量：语料库是「离线研究」，这个是「在线告警」。每天抓一遍等于每天
 * 推一堆「今天没大事」，用户会关掉通知；而真正要抓的是「今天出了个以前没见过的说法」。
 *
 * 重要性怎么算（score 0-100，全部可解释，不是黑箱）：
 *   层级基础分        L1 40 / L2 30 / L3 15 / L4 8 / L5 3
 *   议题级命中        agenda 里出现市场词 +25（只是正文顺带提到 +8）
 *   配对件（上限 35） 规模数字 +15（有牙）/ 具体时点 +10 / 执行主体 +10
 *   配套件（上限 21） T+0..T+2 每 1 条「贯彻类」+8；当日「规则类」≥2 条 +5
 *                     （只在议题级命中时才算——实测方向是反的，见 scoreEvent 注释）
 *   新说法（上限 9）  每 1 个历史没出现过的政策短语 +3
 *   发布时点（上限 2）T0 盘中 +2 / T1 午间休市 +2 / T2 盘后 +1 / T3 非交易时段 0
 *   动词强度（上限 5）V3 加力·进一步优化 +5 / V4 有量化目标 +8 / V2·V1 0
 *   分档：>=70 C 政策级 / 45-69 B 表态+工具 / <45 A 纯表态
 *
 * 为什么时点和动词只给这么小的分：
 *   2026 年 25 次国常会通稿里 24 次都是盘后（19:35–21:05），T0/T1 本身就是低频信号，
 *   给它大权重会让「正好在午休发」压过「议题是不是真落到资本市场上」。它俩的用处
 *   不是排序，是让人一眼看出「这次为什么不一样」——11-27 午休发+独立议题+V3，
 *   11-06 盘后+一句话带过+V2。所以它们进推送文案的「形态」那一行。
 *
 * 还没接进来的一块（有意留白）：
 *   ETF 份额（astock/etf-flow.mjs）只能做「事后归因」，不能当当日实时信号——
 *   份额是 T−1 的日终登记结果，上交所约 22 点才更新，东财常慢一期。
 *   接入时措辞必须是「疑似国家队痕迹」，并在文案固定加一句
 *   「份额变化含全部机构，非汇金专属口径」：宽基 ETF 净申购里同时有保险、理财、
 *   私募、个人，份额不含买方身份，抄底/套利/做市特征相同，归因不唯一。
 *
 * 分档（category）和分数（score）是两件事，别混：
 *   category 只看「配没配对数字化」，是语义判断（A/B/C）；
 *   score 是综合重要性，用来决定推不推、排哪个前面。
 *
 * 一条反例，别用它反推力度：
 *   11-27 通稿没有任何量化数字，当天沪指 +3.73%、创业板 +11.61%；
 *   2024-09-26 政治局通稿有「有力度的降息」，当天 +3.61%。
 *   → 不能用量化数字缺席判「力度不足」，也不能用当日涨幅反推通稿力度。
 *
 * 推送节流（四层，用户定的「不要吵」）：
 *   ① 事件去重：eventKey = <日期>-<会议类型>，同一事件只推一次，除非事后追加了配套件（升级推送一次）
 *   ② A 类且 score < 45 一律不推，只入库
 *   ③ 每日配额：交易时段（09:15-15:05）≤3 条，其余时段 ≤2 条
 *   ④ 夜间静默 22:30-07:00：只入库，次日 08:00 汇总一条
 *
 * 用法：
 *   node policy-watch.mjs              # 正常一轮（计划任务用）
 *   node policy-watch.mjs --dry        # 只打印判定，不写盘不推送
 *   node policy-watch.mjs --replay 2026-11-27   # 用 corpus.jsonl 离线回放某天（验收用）
 *   node policy-watch.mjs --force      # 忽略配额与静默（手动验证推送用）
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { pushMessage } from '../push-log.mjs';
import path from 'node:path';
import { extractBody, meetingType, pubFromHtml } from './corpus-fetch.mjs';
import { kindOf } from './corpus-fetch-dept.mjs';
import { isTradingDay } from '../holidays.mjs';
import {
  GRADES,
  gradeRank,
  gradeOfLevel,
  gradeOfCard,
  gradeOfVerb,
  gradeOfTiming,
  gradeOfScore,
  isGrade,
  LEVEL_NAME,
  TIMING_NAME,
} from '../grade.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const P = (f) => path.join(HERE, f);
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const FORCE = argv.includes('--force');
const REPLAY = (() => {
  const i = argv.indexOf('--replay');
  return i >= 0 ? argv[i + 1] : null;
})();
const LOOKBACK = (() => {
  const i = argv.indexOf('--days');
  return i >= 0 ? Number(argv[i + 1]) || 3 : 3;
})();

const readJson = (f, d = null) => {
  try {
    return JSON.parse(readFileSync(P(f), 'utf8'));
  } catch {
    return d;
  }
};
const readLines = (f) => {
  try {
    return readFileSync(P(f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------- 语义库
const TAX = readJson('corpus-taxonomy.json', { levels: [], keywordLayers: {} });
const LEVEL_W = {};
for (const l of TAX.levels || []) for (const c of l.codes || []) LEVEL_W[c] = l.weight;
// 等级词汇表统一在 grade.mjs（强/中/弱/微）。这里只留 L1–L5 作为内部键，
// 任何给人看的输出都必须过 gradeOfLevel()。LEVEL_NAME 也从那里来。
const KW = TAX.keywordLayers || {};
const MARKET = KW.market || [];
const INST = KW.institution || [];
const TOOL = KW.tool || [];
const REGU = KW.regulator || [];
const POLICY_VOCAB = [...MARKET, ...INST, ...TOOL, ...REGU];

/* 财税类政策（2026-12-16 用户：「消费税相关新闻也算金融相关，也得推」）。
 * 消费税/增值税/个税/关税等「税制调整」直接改消费、汽车、奢侈品、地方财政的现金流，是可交易政策。
 * 旧锚点只认「资本市场」字样，一篇消费税公告整篇没有锚点句 → 32 分「微」，永远不推。
 * 判定要求「税种/税制词」+「政策动作词」同时出现，避免「对美加征关税」这类纯贸易战快讯被顺手抬进来。 */
const TAX_WORDS = ['消费税', '增值税', '企业所得税', '个人所得税', '个税', '关税', '关税税则', '印花税', '资源税', '房产税',
  '车辆购置税', '购置税', '契税', '土地增值税', '城建税', '车船税', '环境保护税', '耕地占用税', '烟叶税', '船舶吨税',
  '应税消费品', '税收', '税制', '税目', '税率', '税负', '减税', '退税', '免税', '征收环节', '双边环节', '财政补贴', '特别国债',
  '专项债', '赤字率', '转移支付', '财政政策', '税收优惠', '税收收入', '免征', '减征', '开征'];
const TAX_ACTION = /(调整|改革|征收|后移|划分|下划|免征|减征|减半|退还|退税|优惠|公告|决定|办法|方案|征求意见|实施|施行|起执行|起实施|下调|上调|开征|扩围|试点|划转|研究|新政|加计扣除|留抵退税|即征即退|先征后返|起征点|免征额|缓缴|预缴|征收环节|提高|降低|取消|暂免|延续)/;
export function isTaxPolicy(text) {
  const t = String(text || '');
  return TAX_WORDS.some((w) => t.includes(w)) && TAX_ACTION.test(t);
}

const MT_LEVEL = {};
for (const m of TAX.meetingTypes || []) MT_LEVEL[m.code] = m.level;
/* 发布会是「信源类型」不是「会议类型」，taxonomy 的 meetingTypes 里没有它。
 * 层级按部委级（L3）算：发布会本身不发文件，是部委/一行一局一会对外口径，
 * 所以基础分低（24），靠「多部门同台」和「关键词」两项补上去。 */
MT_LEVEL['发布会'] = 'L3';
/* 「快讯」是新浪 7×24 的实时碎片（「潘功胜：将下调存款准备金率0.5个百分点」）。
 * 它不是会议也不是发布会，是「会还在开、官方通稿还没发」时唯一的实时线索。
 * 层级同样按部委级（L3）算——快讯本身不是文件，只是口径。 */
MT_LEVEL['快讯'] = 'L3';
/* 「国资委」是 titleTrigger 给国资重组类标题的兜底类型（不是会议）。
 * 它要么由国资委发公告、要么由部委转发，按部委级 L3 算基础分 24；
 * 真正把它推出去的是 scoreEvent 里的 soeRestructure +25。 */
MT_LEVEL['国资委'] = 'L3';
/* 层级不认「载体」只认「谁在说」。
 *
 * 原来 '快讯' 和 '发布会' 一律 L3(部委)，结果券商/媒体的一条快讯也跟部委同分——
 * 用户原话：「券商的新闻怎么和部委层级一样了」。载体（新浪7×24、发布会直播）
 * 只说明渠道，不说明分量：国常会通稿是 L2，券商研报快讯是 L4，媒体转述是 L5。
 * 顺序从高到低匹配，命中即止；都不命中按 L4（行业机构），默认不当部委。 */
const SUBJ_LEVELS = [
  [/(中共中央|中央政治局|政治局会议|中央经济工作会议|总书记|中央委员会)/, 'L1'],
  [/(国务院|国常会|国务院常务会议|总理|副总理)/, 'L2'],
  // 部委主体：机构名 + 现任负责人姓名/头衔——「潘功胜：将降准」是央行口径，不是券商快讯
  // 部委主体：只认机构名与现任负责人姓名；不认「行长/局长」这类泛头衔，
  // 也不把交易所算部委——「某公司债将在深交所上市」的主体是公司，不是深交所。
  [/(证监会|人民银行|央行|财政部|金融监管总局|发改委|外汇局|国新办|国务院新闻办|工信部|商务部|海关总署|税务总局|国资委|一行一局一会|潘功胜|吴清|蓝佛安|郑栅洁|李云泽|朱鹤新|宣昌能)/, 'L3'],
  // 媒体转述先判：判成 L5 是因为「谁说的」不明，只见到二手描述
  [/(媒体|记者|报道|采访|网传|转发|评论|社论|专栏|据悉|消息人士)/, 'L5'],
  // 境外口径：即便进了候选也不该按部委算
  [/(美联储|欧洲央行|日本央行|英国央行|美国财政部|欧盟|美国|欧洲|日本|韩国|英国|澳洲|澳大利亚)/, 'L5'],
  [/(券商|证券公司|基金公司|银行|保险|信托|资管|研报|首席|分析师|上市公司|行业协会|交易所)/, 'L4'],
];
function subjectLevel(title, body) {
  const head = String(title || '').slice(0, 120);
  const tail = String(body || '').slice(0, 200);
  // 2026-12-18：标题以部委开头时，层级按部委算，即使标题里提到「中央经济工作会议」。
  // 例：「中国证监会贯彻中央经济工作会议精神 召开专家企业家座谈会」——主体是证监会（部委 L3），
  // 不是中央决策层；不先判主语会把所有「贯彻中央经济工作会议」的部委稿都抬成 L1。
  if (/^(中国证监会|证监会|中国人民银行|人民银行|国家金融监督管理总局|金融监管总局|财政部|国家发展改革委|发改委|国家外汇管理局|外汇局|国务院新闻办公室|国新办|工业和信息化部|工信部|商务部|海关总署|国家税务总局|税务总局|国资委|国家统计局|中国民航局|民航局)/.test(head)) return 'L3';
  // 层级只由「标题里的主语」决定。正文里出现「证监会」不代表这条是证监会发的——
  // 快讯正文几乎都会带监管机构名，用正文升层会把所有券商/公司消息抬成部委级。
  for (const [re, lv] of SUBJ_LEVELS) if (re.test(head)) return lv;
  void tail;
  return 'L4';
}
const levelOfType = (t, title, body) => (t === '快讯' || t === '发布会')
  ? subjectLevel(title, body)
  : (MT_LEVEL[t] || (LEVEL_W[t] ? 'L3' : 'L5'));
const weightOfType = (t) => LEVEL_W[t] ?? 3;

/* 发布会白名单/部门词/关键词奖励都放在 policy-brief-schema.json 的 pressWhitelist 里，
 * 与简报共用一份口径（schema 自己的定位就是「改口径只改这个文件」）。 */
const BRIEF_SCHEMA = readJson('policy-brief-schema.json', {});
const PRESS_CFG = BRIEF_SCHEMA.pressWhitelist || {};
const PRESS_WORDS = PRESS_CFG.words || ['发布会', '吹风会', '答记者问', '新闻发布', '国新办', '一行一局一会', '金融支持'];
const PRESS_EXCLUDE = PRESS_CFG.exclude || [];
const PRESS_KW = PRESS_CFG.keywordBonus || ['降准', '降息', '平准', '中长期资金', '稳楼市', '稳股市'];

/** 标题级判定：是不是一条「发布会/吹风会/答记者问」类信源。
 *  2024-09-24（国新办「一行一局一会」发布会，924 行情起点）就是被这条抓进来的——
 *  它既不是会议通稿、也不在 gov.cn 滚动要闻里，旧探测源完全没有这类事件。 */
export function pressTrigger(title) {
  const t = String(title || '').trim();
  if (!t) return null;
  if (PRESS_EXCLUDE.some((w) => t.includes(w))) return null;
  return PRESS_WORDS.some((w) => t.includes(w)) ? '发布会' : null;
}

/** 从正文/标题里认「谁来了」。924 那种「一行一局一会同台」是真正的信号，
 *  但一篇稿子里三个部门都点名，靠标题是看不出来的，必须读正文。 */
export function pressDepts(text) {
  const t = String(text || '');
  const hit = [];
  if (/中国人民银行|人民银行|央行/.test(t)) hit.push('人民银行');
  if (/国家金融监督管理总局|金融监督管理总局|金融监管总局/.test(t)) hit.push('金融监管总局');
  if (/中国证券监督管理委员会|证券监督管理委员会|证监会/.test(t)) hit.push('证监会');
  if (/国务院新闻办|国务院新闻办公室|国新办/.test(t)) hit.push('国新办');
  return hit;
}

/** 发布会开始时间：正文一般写「于2024年9月24日（星期二）上午9时举行新闻发布会」。
 *  不取正文页的 firstpublishedtime——那是发稿时间（0924 是 18:51），
 *  发布会 09:00 开的，用发稿时间会把「盘前」判成「盘后」。 */
export function pressStartTime(text) {
  const t = String(text || '').slice(0, 4000);
  const m = t.match(/(上午|下午|晚上)?\s*(\d{1,2})\s*时\s*(半)?[^。；\n]{0,25}?举行/);
  if (!m) return '';
  let h = Number(m[2]);
  if (!Number.isFinite(h) || h > 23) return '';
  if ((m[1] === '下午' || m[1] === '晚上') && h < 12) h += 12;
  return `${String(h).padStart(2, '0')}:${m[3] ? '30' : '00'}`;
}

// ---------------------------------------------------------------- 文本工具
const cjkOf = (s) => (String(s).match(/[\u4e00-\u9fa5]/g) || []).join('');

/** 议题：从正文首段抽，「听取/研究/审议通过…」后面的动宾短语 */
const AGENDA_VERB = /(听取|研究|审议通过|审议|讨论|部署|决定|分析研究|学习贯彻|通过了?|原则通过)[^。；\n]{2,44}/g;
export function extractAgenda(text) {
  const head = String(text).slice(0, 1000);
  const out = [];
  for (const m of head.matchAll(AGENDA_VERB)) {
    const s = m[0].replace(/\s+/g, '').trim();
    if (s.length >= 4 && !out.some((x) => x.includes(s) || s.includes(x))) out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

/** 锚点句：只有谈到资本市场的句子才参与「四要素」判定。
 *  不做这一步就会像 2026-11-06 那样，把标题里的「前三季度」当成"有具体时点"、
 *  把随便一句「国务院」当成"有执行主体"，结果一篇纯表态被判成 B 类。 */
const ANCHOR = /资本市场|稳市|中长期资金|平准基金|分红|回购|投资者|股市|证券|上市公司|直接融资/;
/* 发布会/实时快讯要放宽锚点：会上真正有分量的数字往往不带「资本市场」四个字。
 * 实测 2024-09-24 那场：「将下调存款准备金率0.5个百分点，提供长期流动性约1万亿元」
 * 整句一个锚点词都没有 → 被旧口径过滤掉 → 数字牌 0 分 → 99 分的会只剩 50 分、不推。
 * 放宽的范围只限「货币/信贷/房地产」这类可交易的工具名词，不放到「提振」「支持」这种泛动词，
 * 否则任何一条快讯都能凑成锚点句。 */
const ANCHOR_WIDE =
  /资本市场|稳市|中长期资金|平准基金|分红|回购|投资者|股市|证券|上市公司|直接融资|降准|降息|平准|汇金|国家队|存款准备金|再贷款|逆回购|房贷|楼市|房地产|保险资金|货币信贷/;
export function anchorSentences(text, wide = false) {
  const re = wide ? ANCHOR_WIDE : ANCHOR;
  return String(text)
    // gov.cn 的正文容器里第一块是标题行（会议名 + 逐条议题），紧接着是「新华社北京11月27日电」，
    // 中间没有句号。直接按句号切，标题块会和正文首段粘成一句 300 多字的大坨
    // （2026-11-27 实测就是这样），核对时看不出哪句是议题、哪句是正文。
    // 在电头前补一个句号，把「标题块」和「正文首段」分开；电头不在开头 400 字内就不动。
    .replace(/(新华社[^。；\n]{0,24}?电)/g, '。$1')
    .split(/[。！？\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6 && (re.test(s) || isTaxPolicy(s)));
}
export { ANCHOR };

/** 四要素在锚点句里检测。三条都要「同一句内」命中才算，不能全篇扫。 */
const RE_NUMERIC = /(\d+(?:\.\d+)?)\s*(万亿|亿元|亿|万元|万|个百分点|%|只|家|手)/;
const RE_DATEPART = /(20\d{2}年\d{1,2}月|\d{1,2}月底前|20\d{2}年底前|明年一季度|年底前)/;
const AGENT_CUT = new Set(['国务院']); // 国常会稿件里恒为真，区分度为零（实测 11-27/11-06 各 4 次）
// 「主体」这张牌问的是「谁来做」，不是「钱从哪来」。taxonomy 的 institution 层把两类混在一起，
// 直接用会让 2018 中央经济工作会议只因提到「中长期资金」就升 B 类——那是资金类别，不是执行主体。
// 126 篇回放实测：不剔除的话 B 类 5 篇里 3 篇是误升（2018-12-21 / 2024-08-30 / 2024-12-12）。
const FUNDING_CUT = new Set(['中长期资金', '保险资金', '企业年金', '公募基金', '私募基金', '银行理财']);
// 「汇金公司」是「中央汇金」的简称，同一句话里两个都命中会让主体牌虚高，只留全称。
const ALIAS_CUT = new Set(['汇金公司']);
export function detectCards(sentences) {
  const num = [];
  const dat = [];
  const agt = [];
  const org = [];
  for (const s of sentences) {
    const m = s.match(RE_NUMERIC);
    if (m) num.push(m[0].trim());
    const d = s.match(RE_DATEPART);
    if (d) dat.push(d[0].trim());
    for (const a of INST) {
      if (s.includes(a) && !AGENT_CUT.has(a) && !FUNDING_CUT.has(a) && !ALIAS_CUT.has(a) && !agt.includes(a)) agt.push(a);
    }
    for (const r of REGU) if (s.includes(r) && !org.includes(r)) org.push(r);
  }
  return { numeric: num, date: dat, agent: agt, org };
}
export { INST };

/** 分档（内部码）：有数字 = C（能算账）；只有主体/时点 = B（有牙没肉）；都没有 = A（纯表态）
 *  C/B/A 只是内部键，对外一律用 gradeOfCard() 换成 强/中/弱/微：
 *    C→强、B→中、A→弱、没谈到资本市场→微。
 *  保留原始码是因为 jsonl 里已经落了历史记录，改键等于一次数据迁移。 */
export function categorize(cards) {
  if (cards.numeric.length) return 'C';
  if (cards.agent.length || cards.date.length) return 'B';
  return 'A';
}
/** 对外等级（强/中/弱/微）。anchorCount=0 表示整篇没谈资本市场 → 微。 */
export const cardGrade = (cards, anchorCount = 1) => (anchorCount === 0 ? '微' : gradeOfCard(categorize(cards)));

// ---------------------------------------------------------------- 发布时点四档
/** T0 盘中 / T1 午间休市 / T2 盘后当日 / T3 非交易日或次日
 *
 *  为什么必须把「午间休市」从「盘中」里拆出来：11:30–13:00 不是连续竞价，
 *  消息落在集合竞价前，跳空会被放大，形态和 10:30 发布不一样。
 *
 *  实测基准（2026 年 25 次国常会通稿，时间取 gov.cn 的 firstpublishedtime）：
 *    T2 24 次（19:35–21:05）、T1 1 次（2026-11-27 12:25）、T0 0 次、T3 0 次。
 *  → 「周五 + 盘后」是国常会的默认格式（周五 18/25），T0/T1 本身就是低频信号，
 *    所以时点只给很小的权重（+2），不能因为「是国常会」就加分。 */
export function timingTier(date, time) {
  const iso = String(date || '').slice(0, 10);
  if (!/^\d{2}:\d{2}$/.test(time || '')) return 'T3';
  if (!isTradingDay(iso)) return 'T3';
  const mins = +time.slice(0, 2) * 60 + +time.slice(3, 5);
  if (mins >= 9 * 60 + 30 && mins < 11 * 60 + 30) return 'T0';
  if (mins >= 11 * 60 + 30 && mins < 13 * 60) return 'T1';
  if (mins >= 13 * 60 && mins < 15 * 60) return 'T0';
  if (mins >= 15 * 60) return 'T2';
  return 'T3'; // 00:00–09:30 发布，等于隔夜消息
}
export const TIMING_SCORE = { T0: 2, T1: 2, T2: 1, T3: 0 };
// TIMING_NAME 来自 grade.mjs（与四档等级同源），这里不再重复定义。

// ---------------------------------------------------------------- 动词强度 V1–V4
/** 同一政策对象，动词本身就是力度。这条比「新词牌」硬：
 *  新词牌要依赖语料库覆盖度，动词强度只需要读这一篇原文。
 *
 *  2026-11-06「**完善**资本市场稳市机制」= V2
 *  2026-11-27「**加力**发挥国家队稳市作用」「**进一步优化**…类平准基金功能」= V3
 *  实测 142 篇会议通稿里 V4（量化数字）命中 0 —— 通稿从不写金额，
 *  所以 V4 一旦出现就是罕见强信号（924 的「有力度的降息」在政治局通稿里也没有金额）。 */
const V1 = /(关注|重视|研究|支持|鼓励)/;
const V2 = /(完善|健全|优化|推动|促进|培育|壮大)/;
const V3 = /(加力|加大|加快|加强|强化|着力|深化|用好|发挥|进一步优化|持续完善|坚决|严格)/;
export function verbLevel(marketSentences) {
  let best = 0;
  for (const s of marketSentences) {
    if (V3.test(s)) best = Math.max(best, 3);
    else if (V2.test(s)) best = Math.max(best, 2);
    else if (V1.test(s)) best = Math.max(best, 1);
  }
  return best ? 'V' + best : '';
}
export const VERB_SCORE = { V1: 0, V2: 0, V3: 5, V4: 8 };

// ---------------------------------------------------------------- 议题位置
/** 独立议题 / 段落内并列 / 一句话带过
 *  判据不看标题（gov.cn 的 <title> 常被截成「…等」，11-27 的 title 里就没有资本市场），
 *  而看两件事：议题列表里有没有它 + 正文里谈到它的句子有几条。
 *  2026-11-27 → 独立议题（议程第 2 项，7 句）
 *  2026-11-06 → 一句话带过（不在议程，正文 1 句，在防风险段落里）
 *  2024-12-24 → 一句话带过（不在议程，1 句） */
export function agendaPosition(agendaMarket, marketSentenceCount) {
  if (agendaMarket) return '独立议题';
  if (marketSentenceCount >= 2) return '段落内并列';
  return '一句话带过';
}

/** 新说法 = 语义库里 ≥3 字的政策词，本篇出现、历史同类稿件从未出现过。
 *  不用 4-gram 滑窗：那样会产出「股市内在」「善资本市」这种半截碎片，
 *  看着像新词其实只是切分噪声。用词表反倒精准——2026-11-27 正好抓到
 *  「中央汇金」「企业年金」「全链条监管」这三个真正的新提法。 */
const CORE = [...new Set([...MARKET, ...INST, ...TOOL, ...REGU, '分红回购', '内在稳定性', '类平准基金'])].filter(
  (k) => k.length >= 3 && !['汇金公司', '国家队'].includes(k), // 别名的规范称是「中央汇金」，只留一个
);
export function newPhrases(anchorText, historyTexts, max = 4) {
  const t = cjkOf(anchorText);
  const old = new Set();
  for (const h of historyTexts) {
    const ht = cjkOf(h);
    for (const c of CORE) if (ht.includes(c)) old.add(c);
  }
  const novel = CORE.filter((c) => !old.has(c) && t.includes(c));
  return novel.sort((a, b) => score4(b) - score4(a)).slice(0, max);
}
const score4 = (w) => {
  let n = 0;
  for (const x of INST) if (w.includes(x.slice(0, 2))) n += 3;
  for (const x of MARKET) if (w.includes(x.slice(0, 2))) n += 2;
  return n + w.length * 0.1;
};

// ---------------------------------------------------------------- 打分
const LEVEL_BASE = { L1: 40, L2: 32, L3: 24, L4: 8, L5: 4 };
export function scoreEvent({ type, level, agendaMarket, cards, followups, rules, phrases, timing = 'T2', verb = '', press = null, soeRestructure = false, taxAction = false }) {
  // 快讯/发布会是「载体」，基础分要按「谁在说」给——旧写法把券商快讯也算 24 分（部委级），
  // 于是「某券商所长：稳市组合加码」能拿 83 分被推送。载体不改口径，主体才改。
  const base = (type === '快讯' || type === '发布会')
    ? (LEVEL_BASE[level] ?? 24)
    : weightOfType(type) * 8; // 会议类沿用 L1 40 / L2 32 / L3 24 / L4 16 / L5 8
  const out = { base, agenda: 0, cards: 0, followup: 0, phrase: 0, timing: 0, verb: 0 };
  out.agenda = agendaMarket ? 25 : 8;
  out.cards = Math.min(
    35,
    (cards.numeric.length ? 15 : 0) + (cards.date.length ? 10 : 0) + (cards.agent.length ? 10 : 0),
  );
  // 配套件只在「这次会议确实专门研究了资本市场」时才加分。
  // 依据：一年窗口内 14 个经济会议实测，贯彻类>=1 的 5 次 T+20 均值 −2.60%，
  // 贯彻类=0 的 9 次 +1.35%——方向是反的。原因是贯彻类多往往意味着议题宏大
  // （如 2026-10-29 五中全会 4 条传达），但议题不落在可交易标的上。
  // 所以它不是「重要性」的证据，只是「执行层真的接了指令」的证据，必须配议题级命中一起读。
  out.followup = agendaMarket ? Math.min(21, followups * 8 + (rules >= 2 ? 5 : 0)) : 0;
  out.phrase = Math.min(9, phrases.length * 3);
  // 时点：24/25 次国常会都是 T2，所以这一项只用来区分「罕见地在交易时段发」的那一次。
  out.timing = TIMING_SCORE[timing] ?? 0;
  // 动词强度：完善(V2) → 加力/进一步优化(V3) 是可核验的力度升级，比新词牌稳。
  out.verb = VERB_SCORE[verb] ?? 0;
  // 发布会加分（仅 type==='发布会'）：基础分只有 L3 的 24 分，靠这两项才够 55 的门槛。
  // 924 实测：一行一局一会同台（3 部门）+10、命中降准降息（+8）→ 24+25+15+2+8+10 = 84。
  // 这个键只在发布会事件里出现，非发布会的事件对象保持原样（回放输出逐字节不变）。
  if (type === '发布会' && press) {
    out.press = ((press.deptCount || 0) >= 2 ? 10 : 0) + (press.kw ? 8 : 0);
  }
  // 国资产业重组（国资委批准组建/重组集团）：没有数字、没有新提法、没有动词强度，
  // 24+8+2 只有 34 分，永远过不了闸。但它对 A 股是同业整合级别的结构性事件
  //（旗下上市公司、同业竞争者都会被重新定价），所以单独给一档 25 分。
  if (soeRestructure) out.restructure = 25;
  // 财税政策动作（消费税/增值税/个税等调整）：金额、税率、生效日都是可算账的字眼，
  // 但官媒稿常没有「听取/研究/审议」这类议题动词（agenda 抓不到）→ agenda 只拿 8 分，
  // 24+8+25=57 过不了谋划类 70 的门槛。给一档 15 分，让「有数字/有生效日的财税正式文件」够线。
  if (taxAction) out.tax = 15;
  const score = Math.min(
    100,
    out.base + out.agenda + out.cards + out.followup + out.phrase + out.timing + out.verb
      + (out.press || 0) + (out.restructure || 0) + (out.tax || 0),
  );
  return { score, parts: out };
}
/** 总分 → 四档（强/中/弱/微），映射在 grade.mjs 的 gradeOfScore()。
 *  保留旧名 categoryOfScore 只为兼容老脚本，新代码请直接用 gradeOfScore。 */
export const categoryOfScore = gradeOfScore;

/** 推不推（决定「吵不吵」的唯一闸门，改这里就够了）。
 *  - 强层级（L1）且议题级命中：必推（政治局会议/中央经济工作会议真谈资本市场，一年也没几次）
 *  - 否则总分到「强」（≥70）：推
 *  - 否则分档不是「弱/微」且总分 ≥55：推（有主体/数字，说明不是空话）
 *  - 其余只入库。2026-11-06 那种「顺带提一句」总分 49 → 不推，这就是想要的静默。 */
/** 「跟 A 股有没有关系」——按主体判，不是关键词命中就算。
 *  反例（2026-11-29 实测被误推的两条）：
 *    · 澳大利亚住房拍卖清盘率 41.1%（有数字、有主体、score 57）
 *    · 泰国央行行长称泰铢贬值不是主要担忧（score 32）
 *  判法：先要有「中国资本市场类锚点」，再看主体是境内还是境外——
 *  只有境外主体、境内锚点一个没有的，一律只入库不推。
 *  这样「美联储降息对 A 股影响」仍会推（含 A 股/央行等境内锚点），
 *  而「澳洲房价」「泰国汇率」不会。 */
const CN_BODY = ['中国', '我国', '国内', '国务院', '中共中央', '证监会', '人民银行', '央行',
  '财政部', '发改委', '金融监管总局', '国资委', '外汇局', '交易所', '沪深', '北交所',
  'A股', '上市公司', '券商', '证券公司', '基金公司', '公募', '私募', '保险资金', '社保基金',
  '汇金', '中投', '银行间', '国债', '人民币', '境内'];
const CN_MARKET = [...MARKET, ...TOOL, '互换便利', '再贷款', '降准', '降息', '回购', '增持',
  '分红', '市值管理', '中长期资金', '退市', '再融资', '平准', '稳市', '类平准基金', '股票回购'];
const FOREIGN = ['澳大利亚', '美国', '美联储', '欧洲', '欧元区', '英国', '日本', '韩国', '泰国',
  '印度', '巴西', '俄罗斯', '加拿大', '新加坡', '越南', '美股', '欧股', '日经', '纳指', '道指',
  '标普', '泰铢', '日元', '韩元', '澳元', '港元'];
export function aShareRelevant(ev) {
  const parts = [ev.title, ev.text, ...(ev.agenda || []), ...(ev.measures || []),
    JSON.stringify(ev.cards || {})].map((x) => String(x == null ? '' : x));
  const t = cjkOf(parts.join('｜'));
  // 国资主体做产业重组（「国务院国资委：组建中国特种化工集团有限公司」）直接算相关：
  // 旗下上市公司、同业整合都会动，但它一个「资本市场」字样都没有，旧闸会整条挡掉。
  if (/(国资委|国务院国资委|国务院批准|中央企业|央企)/.test(t)
      && /(组建|重组|整合|无偿划转|股权划转|资产注入|批复)/.test(t)) return true;
  // 财税政策（消费税/增值税/个税等调整）也算金融相关：直接改消费/汽车/奢侈品/地方财政的现金流
  if (!CN_MARKET.some((k) => t.includes(k)) && !parts.some((x) => isTaxPolicy(x))) return false;      // 连资本市场类锚点都没有
  const cn = CN_BODY.filter((k) => t.includes(k)).length;
  const foreign = FOREIGN.filter((k) => t.includes(k)).length;
  if (cn === 0 && foreign > 0) return false;                    // 只有境外主体，没有境内锚点
  return true;
}

/* ---------------------------------------------------------------- 谋划 / 落地
 * 用户 2026-11-29：「一定要分清楚，政策谋划和政策落地的区别」。
 * 一句话：谋划是「说了要干」，落地是「已经干起来了」。
 *   谋划：会议研究/审议/部署/听取汇报，用「将、拟、适时、择机、加快研究」；
 *         没有生效时间、没有执行主体动作、没有已投放金额。
 *   落地：正式印发/发布/施行，有额度、有比例、有生效日、有「首笔/已投放/启动操作」。
 * 同一条里两样都有（9·24 发布会当天宣布 + 央行当日启动操作）→ 记「谋划→落地」。
 */
const PLAN_WORDS = ['研究', '审议', '部署', '听取', '汇报', '讨论', '谋划', '酝酿', '拟', '将', '适时', '择机'];
// 强落地词：出现即说明「已经在执行」（有动作/有生效日/有细则）
const LAND_STRONG = ['印发', '施行', '启动', '投放', '首笔', '细则', '操作规程', '管理办法', '组建', '挂牌', '批复',
  '即日起', '正式实施', '正式发布', '落地', '兑付', '发放', '已实施'];
// 弱落地词：「实施/出台/发布」在会议通稿里常指「将要做」（研究出台、抓好实施），
// 只有同时出现 ≥3 个具体数字才当落地证据。
const LAND_WEAK = ['实施', '发布', '出台', '通知', '操作'];
export function stageOf(ev, bodyText) {
  // 注意：buildEvent 返回的事件里不存正文（text 恒空），所以判阶段必须由调用方把正文传进来，
  // 否则只能看标题+措施，9·24 这种「宣布+启动」会被误判成纯落地。
  const t = cjkOf([ev.title, bodyText || ev.text || '', ...(ev.agenda || []), ...(ev.measures || [])].join('｜'));
  const nums = (ev.cards && ev.cards.numeric) || [];
  const plan = PLAN_WORDS.some((w) => t.includes(w));
  const land = LAND_STRONG.some((w) => t.includes(w))
    || (nums.length >= 3 && LAND_WEAK.some((w) => t.includes(w)));
  if (plan && land) return { key: 'both', name: '谋划→落地' };
  if (land) return { key: 'land', name: '落地' };
  return { key: 'plan', name: '谋划' };
}

/* 「为什么判这么高」——用户 2026-11-29：「强的判定要给理由」。
 * 只用已有的分项分数与字段说话，不再加新权重；输出是给人看的一句话列表。 */
export function reasonsFor(ev) {
  const out = [];
  const P = ev.scoreParts || {};
  const lv = ev.level || '';
  if (lv === 'L1') out.push('会议层级最高（中央决策层）');
  else if (lv === 'L2') out.push('国务院层面');
  else if (lv === 'L3') out.push('部委层面');
  if (P.agenda >= 25) out.push('议题直接谈资本市场');
  else if (P.agenda > 0) out.push('正文顺带提到资本市场');
  if (P.cards >= 30) out.push('带具体额度/比例');
  else if (P.cards > 0) out.push('有量化表述');
  if (P.press) out.push('多部门同台发布会');
  if (P.phrase) out.push(`有新提法：${(ev.phrases || []).slice(0, 2).join('、') || '—'}`);
  if (P.verb >= 5) out.push('动词是有量化目标/加力');
  if (ev.stage && ev.stage.key === 'land') out.push('已进入落地（有执行动作或额度）');
  if (ev.stage && ev.stage.key === 'plan') out.push('仍属谋划（待细则）');
  return out;
}

/** 开会就提醒（不判重要性）。
 *  用户 2026-12-07：「虽然不用着重提醒，但是如果开了会，还是要给我说一声，然后我自己会去看；
 *  然后再发生了什么重要的政策、新的说法，再按照我们的体系推送。」
 *  所以这里只做一件事：高层会议一旦进候选，就发一条「开了什么会」的短消息；
 *  政策/新说法仍由 shouldPush + formatPushWithBrief 那套判断，两条通道互不替代。 */
const MEETING_NOTICE = /(政治局会议|中央政治局|国务院常务会议|国常会|中央经济工作会议|中央金融工作会议)/;
// 只提醒「和金融有关」的会（用户 2026-12-07）：政治局会议研究三农/生态/党建这种不报。
const FIN_MEET = /(经济工作|经济形势|经济运行|经济工作|金融|资本市场|股市|楼市|房地产市场|货币政策|财政政策|宏观政策|宏观调控|稳增长|扩大内需|专项债|特别国债|信贷|社融|汇率|保险资金|中长期资金)/;
/* 2026-12-12 用户 m25376「无关经济的会议不推」——两个真事：
 *   ① 中信证券分析师的「解读」快讯，正文里写了「中央经济工作会议在北京举行」→ 被当成开会提醒；
 *   ② 「生态环境部党组召开会议…统一到中央经济工作会议精神」→ 也报了一条。
 * 所以收紧成三个条件同时成立：标题不是解读/传达类、事件本身就是会议类型（不是快讯转载）、
 * 且标题或议程里真的谈经济金融。部委党组会/地方会一律不提醒。 */
const NOTICE_EXCLUDE = /(解读|专访|评论员|谈体会|反响|传达学习|学习贯彻)/;   // 只挡「解读/学习/评论」类标题；「贯彻落实」这种在国常会标题里是正文，不挡
const NOTICE_TYPES = new Set(['政治局会议', '中央经济工作会议', '中央金融工作会议', '中央全会', '国常会']);
export function isMeetingNotice(ev) {
  if (!ev) return false;
  const t = String(ev.title || '');
  if (NOTICE_EXCLUDE.test(t)) return false;
  if (!NOTICE_TYPES.has(ev.type)) return false;   // 快讯转载、部委党组会、地方会都不报
  const ctx = [t, ...(ev.agenda || [])].join('｜');   // 只看标题与议题，不看正文（正文常引用会议名）
  return FIN_MEET.test(ctx);
}
function meetingNote(ev) {
  const items = (ev.agenda || []).filter(Boolean).slice(0, 3)
    .map((a) => String(a).replace(/^[\d一二三四五六七八九十、.．\s]+/, '').slice(0, 28));
  const head = `【会议】${String(ev.date || '').slice(5)} ${ev.time || ''} ${ev.levelName || ev.level || ''}`;
  const body = `《${String(ev.title || '').slice(0, 46)}》`;
  const ag = items.length ? `\n议题：${items.join('；')}` : '';
  return `${head}\n${body}${ag}\n只是「开了会」的提醒；有重要政策或新说法，会再按分级体系单独推。`;
}

export function shouldPush(ev) {
  if (!aShareRelevant(ev)) return false;
  // 券商/媒体转述（L4/L5）的快讯与发布会不单独推：那是「别人怎么说」，不是谁的政策。
  // 真要推，至少得够「强」（≥70）——说明数字/动作够硬。
  if ((ev.type === '快讯' || ev.type === '发布会')
      && (ev.level === 'L4' || ev.level === 'L5')
      && (ev.score || 0) < 70) {
    log(`  · 转述类（${ev.level}）${ev.score} 分，不单独推`);
    return false;
  }   // 先过相关性闸，再谈分数（2026-11-29 澳洲房价误推）
  if (gradeOfLevel(ev.level) === '强' && ev.agendaMarket) return true;
  if (ev.scoreGrade === '强' || ev.score >= 70) return true;
  // 兼容老台账：jsonl 里 11-27 那两条是统一等级前写的（category:'B' 这类内部码），
  // 直接 gradeRank('B') 得 0 会把 57 分的证监会事件误判成不推。能换算就换算。
  const rawCat = isGrade(ev.category) ? ev.category : ev.categoryCode || ev.category;
  const CAT_COMPAT = { C: '强', B: '中', A: '弱' };   // 统一等级之前 jsonl 里落的是内部码
  const cat = CAT_COMPAT[String(rawCat || '').toUpperCase()] || rawCat;
  // 国资重组这类事件没有量化卡片，categorize() 会给「微」，靠 cat 档会一直被拦；
  // 但它有自己的一档 25 分（restructure），够 55 就该推。
  if (ev.scoreParts && ev.scoreParts.restructure && (ev.score || 0) >= 55) return true;
  // 财税政策动作（消费税/增值税/个税等调整，2026-12-16 用户要求）：有生效日/税率的正式文件就该推，
  // 不受「谋划类 70 分」限制 —— 公告类官媒稿常没有「听取/研究/审议」议题动词，agenda 只拿 8 分。
  if (ev.scoreParts && ev.scoreParts.tax && (ev.score || 0) >= 55) return true;
  if (gradeRank(cat) < gradeRank('中')) return false;
  // 谋划类（研究/部署，没细则没额度）提高门槛到 70：避免「开会研究」刷屏；落地类维持 55。
  const st = (ev.stage && ev.stage.key) || stageOf(ev).key;
  return ev.score >= (st === 'plan' ? 70 : 55);
}

// ---------------------------------------------------------------- 探测：标题级
const RE_MEETING = [
  [/^中国共产党第.{1,6}届中央委员会第.{1,3}次全体会议(公报|在京举行)/, '中央全会'],
  [/^(?:中共中央)?政治局召开会议|^中共中央政治局.{0,10}会议/, '政治局会议'],
  [/^中央经济工作会议在北京举行/, '中央经济工作会议'],
  [/^中央金融工作会议/, '中央金融工作会议'],
  [/^李强主持召开国务院常务会议|^国务院常务会议/, '国常会'],
];
const EXCLUDE = /^【视频】|解读|反响|学习贯彻.{0,8}会议精神|评论|答记者问：|专访/;
/* 国资/央企主体与动作：用于 titleTrigger 与相关性闸，「国资委组建/重组/批复某集团」这类
   不是会议、也不是资本市场表述，但属于该盯的政策动作。 */
const SOE_SUBJECT = /(国资委|国务院国资委|中央企业|央企|国有资本|国有企业|国企改革)/;
const SOE_ACTION = /(组建|重组|整合|无偿划转|股权划转|资产注入|批复|挂牌|混改|合并)/;

export function titleTrigger(title) {
  const t = String(title).trim();
  if (EXCLUDE.test(t)) return null;
  for (const [re, code] of RE_MEETING) if (re.test(t)) return code;
  // 国资/央企的产业重组类：不发会议通稿，但确实是「政策动作」，单独兜一层。
  // 2026-12-03 用户 m24869：国资委公告「组建中国特种化工集团」没抓到，起因是这里只认会议标题。
  if (SOE_SUBJECT.test(t) && SOE_ACTION.test(t)) return '国资委';
  return null;
}

// ---------------------------------------------------------------- 抓取
async function jget(url, referer, asText = false) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
        Referer: referer || 'https://www.gov.cn/',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: asText ? 'text/html,*/*' : 'application/json, text/javascript, */*',
      },
    });
    if (!r.ok) return null;
    return asText ? await r.text() : await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const GOV_ROLLING = 'https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json';

/** 探测一：gov.cn 滚动要闻（1 请求，覆盖最近约 3 周） */
async function probeGov() {
  const arr = await jget(GOV_ROLLING);
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const it of arr) {
    const url = it.URL || it.url;
    const title = it.TITLE || it.title;
    if (!url || !title) continue;
    const t = titleTrigger(title);
    if (!t) continue;
    out.push({ url, title, type: t, source: 'gov.cn', sourceName: '中国政府网', level: levelOfType(t, it.TITLE || it.DOCTITLE || '', it.DOCSUBJECT || ''), date: (it.DOCRELPUBTIME || '').slice(0, 10), needBody: true });
  }
  return out;
}

/** 探测二：证监会要闻 + 新闻发布会（自带全文与秒级时间） */
const CSRC_CHANNELS = [
  { code: 'c100028', name: '证监会要闻' },
  { code: 'c100029', name: '新闻发布会' },
];
async function probeCsrc() {
  const out = [];
  for (const ch of CSRC_CHANNELS) {
    const cid = await (async () => {
      const j = await jget(`http://www.csrc.gov.cn/getLocalList?channelCode=${ch.code}`, 'http://www.csrc.gov.cn/');
      const lv = j?.results?.channelLevel;
      return Array.isArray(lv) && lv.length ? lv[lv.length - 1].channelId : null;
    })();
    if (!cid) continue;
    const j = await jget(
      `http://www.csrc.gov.cn/searchList/${cid}?_isAgg=true&_isJson=true&_pageSize=30&_template=index&_rangeTimeGte=&_channelName=&page=1`,
      `http://www.csrc.gov.cn/csrc/${ch.code}/common_list.shtml`,
    );
    for (const it of j?.data?.results || []) {
      const title = it.title || '';
      const k = kindOf(title);
      // 只对「贯彻类」和「规则类」触发；例行许可/数据发布不推。
      // 另外：标题是发布会/吹风会/答记者问的，按「发布会」事件收（需求B）——
      // 证监会自己的新闻发布会（c100029 栏目）就是这样进候选的。
      const isPress = pressTrigger(title) === '发布会';
      if (!isPress && k !== '贯彻类' && k !== '规则类') continue;
      const pub = it.publishedTimeStr || '';
      out.push({
        url: 'https:' + (it.url || it.docpuburl || ''),
        title,
        type: isPress ? '发布会' : '证监会',
        kind: k,
        source: 'csrc',
        sourceName: `证监会·${ch.name}`,
        level: 'L3',
        date: pub.slice(0, 10),
        time: pub.slice(11, 16),
        text: it.content || it.contentHtml || '',
        needBody: !(it.content || it.contentHtml),
      });
    }
  }
  return out;
}

/** 探测三：部委列表首页，只认「贯彻类」标题 */
const DEPT_LISTS = [
  { code: 'pbc', name: '人民银行', level: 'L3', url: 'http://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index.html', ref: 'http://www.pbc.gov.cn/' },
  { code: 'mof', name: '财政部', level: 'L3', url: 'https://www.mof.gov.cn/zhengwuxinxi/caizhengxinwen/', ref: 'https://www.mof.gov.cn/' },
  { code: 'ndrc', name: '发改委', level: 'L3', url: 'https://www.ndrc.gov.cn/xwdt/xwfb/', ref: 'https://www.ndrc.gov.cn/' },
  { code: 'safe', name: '外汇局', level: 'L3', url: 'https://www.safe.gov.cn/safe/whxw/index.html', ref: 'https://www.safe.gov.cn/' },
  { code: 'sse', name: '上交所', level: 'L4', url: 'http://www.sse.com.cn/aboutus/mediacenter/hotandd/', ref: 'http://www.sse.com.cn/' },
];
async function probeDept() {
  const out = [];
  for (const s of DEPT_LISTS) {
    const html = await jget(s.url, s.ref, true);
    if (!html) continue;
    const seen = new Set();
    for (const m of html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>(?:<[^>]+>)*([^<]{6,90})/g)) {
      const [, href, raw] = m;
      const title = raw.trim();
      if (!title || seen.has(title)) continue;
      // 部委列表里也有发布会/答记者问（人民银行「…答记者问」就是），一并按发布会事件收；
      // 其余仍只认「贯彻类」，否则每天的例行数据发布会把候选池撑满。
      const isPress = pressTrigger(title) === '发布会';
      const _soe = SOE_SUBJECT.test(title) && SOE_ACTION.test(title);
      if (!isPress && kindOf(title) !== '贯彻类' && !_soe) continue;
      seen.add(title);
      let abs;
      try {
        abs = new URL(href, s.url).href;
      } catch {
        continue;
      }
      const dm = abs.match(/(20\d{2})[/-]?(\d{2})[/-]?(\d{2})/);
      out.push({
        url: abs,
        title,
        type: isPress ? '发布会' : s.name,
        kind: isPress ? kindOf(title) : '贯彻类',
        source: s.code,
        sourceName: s.name,
        level: s.level,
        date: dm ? `${dm[1]}-${dm[2]}-${dm[3]}` : '',
        needBody: true,
      });
    }
  }
  return out;
}

/** 探测四：发布会类（国新办/政策例行吹风会/部委答记者问）。
 *  源用 gov.cn「发布会」栏目的通用列表 JSON——一次请求覆盖 2022-10 至今 700+ 条，
 *  比爬 scio.gov.cn 可靠：scio 对非浏览器返回 521 + JS cookie 挑战，抓不动。
 *  只做标题级判定，命中白名单才去取正文（正文页要单独抓，省请求）。 */
const PRESS_LIST = 'https://www.gov.cn/lianbo/fabu/TONGYONGLIEBIAODRQ.json';
async function probePress() {
  const arr = await jget(PRESS_LIST, 'https://www.gov.cn/lianbo/fabu/');
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const it of arr) {
    const title = it.TITLE || it.title || '';
    const url = it.URL || it.url || '';
    if (!title || !url) continue;
    if (!pressTrigger(title)) continue;
    out.push({
      url,
      title,
      type: '发布会',
      kind: '发布会',
      source: 'govcn_press',
      sourceName: '中国政府网·发布会',
      level: 'L3',
      date: String(it.DOCRELPUBTIME || '').slice(0, 10),
      needBody: true,
    });
  }
  return out;
}

/* ================================================================ 新浪 7×24 实时快讯
 *
 * 为什么必须有这一路（2026-11-28 用户 m09303「好的」）：
 *   gov.cn 的发布会栏目（TONGYONGLIEBIAODRQ.json）是**发稿后才收录**的。
 *   2024-09-24「一行一局一会」发布会 09:00 开讲、通稿 18:51 才发 →
 *   只靠官方源，那天要等到收盘后 3 小时才知道，对当天完全没用。
 *   而新浪 7×24 是逐条滚动播报（「潘功胜：…」），发布会开到一半就能拿到。
 *
 * 代价与对策：
 *   · 噪声极大（地震、巴西柴油补贴……）→ 先用 SINA_KW 粗筛政策金融类；
 *   · 只保留最近 100 条 ≈ 55 分钟 → 每 15 分钟扫一次（run-policy.cmd 就是这个频率）；
 *   · 同一场会会碎成几十条 → 按「相邻间隔 ≤ SINA_GAP_MIN 归成一簇」聚合成一个事件；
 *   · 每轮会重复看到同一簇 → 用 policy-sina.json 的 lastAt 断点，只处理新条目。
 *
 * 与官方源的分工：新浪这路负责「会还在开」的实时预警，官方那路负责事后完整口径。
 * 发布会簇的 eventKey 与官方发布会相同（<date>-发布会），所以同一天同一场会
 * 先到先推、后到的不重复推。 */

const SINA_LIVE_URL =
  'https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=100&zhibo_id=152&tag_id=0';
const SINA_REFERER = 'https://finance.sina.com.cn/';
const SINA_GAP_MIN = 20; // 相邻两条间隔超过 20 分钟就算两场事
const SINA_SEEN = () => readJson('policy-sina.json', { lastAt: '' });

/** 快讯粗筛：只留政策/金融相关的话，把地震、外盘杂讯挡在外面。
 *  宁可宽一点——分数低的自会沉在库里，不会推。 */
const SINA_KW =
  /(降准|降息|平准|汇金|国家队|中长期资金|资本市场|股市|A股|证监会|人民银行|央行|国常会|政治局|金融监管总局|国务院新闻办|国新办|发布会|吹风会|答记者问|稳楼市|稳股市|房贷|房地产|楼市|再贷款|逆回购|存款准备金|LPR|IPO|融资|货币|信贷|债券|保险|券商|基金|监管|国资委|央企|中央企业|国有企业|国企改革|国有资本|组建|重组|整合|划转|资产注入|混改)/;

/* ---------------------------------------------------------------- 实时快讯的「按场聚合」
 *
 * 为什么不能逐条判分（2024-09-24 实测）：
 *   924 发布会从 09:00 开到 11:30，一行一局一会各说各的，新浪会碎成几十条。
 *   单条「降准0.5个百分点、1万亿流动性」判出来只有 47 分（部委级基础分 24 + 一个数字 15 + …），
 *   5 条全在 37~52 分，**一条都过不了 55 的门槛**。
 *   而同一批话合并成一篇 17369 字的通稿，判出来是 99 分。
 *   → 差别不在内容，在「一次判多少字」。所以实时源必须先把同一场会攒起来再判。
 *
 * 归属规则（liveSessionOf）：文本里出现国新办/新闻发布会/吹风会/答记者问/一行一局一会，
 * 或者「<部委名>…发布会」，就归到当天的「发布会」这一场。
 * 判据故意只认这几类强词，不用光秃秃的「发布会」——不然「某公司新品发布会」也会被攒进来。
 *
 * 攒到什么程度才判：每轮都把当天的累积文本重新判一次分，
 * 分数够门槛就推；分数比上次推的时候又上了一个档（55/70/85），再推一次升级版。
 * 这样 924 那种会：10 点前后攒到两个数字就能先推一条「降准+降房贷」，
 * 到 11 点攒到互换便利 5000 亿、回购再贷款 3000 亿，再推一条升级版。 */

const LIVE_PRESS =
  /(国新办|国务院新闻办|国务院新闻办公室|新闻发布会|政策例行吹风会|吹风会|答记者问|一行一局一会|人民银行[^。；\n]{0,12}发布会|证监会[^。；\n]{0,12}发布会|金融监管总局[^。；\n]{0,12}发布会)/;

/** 这条快讯属于哪一场会？返回 sessionKey 或 null（null = 按原来的单簇处理）。 */
export function liveSessionOf(text, date) {
  const t = String(text || '');
  if (!LIVE_PRESS.test(t)) return null;
  // 「将于 10 时举行发布会」是预告，不是实况，不攒
  if (/将于|定于|拟于|将举行|拟举行/.test(t)) return null;
  return `${date}-发布会`;
}

/** 把当天累积的同一场会的若干条快讯，合成一个候选事件。 */
export function pressSessionCandidate(session, date) {
  const items = (session && session.items) || [];
  const text = items.map((x) => x.text).join('。');
  if (text.length < 40) return null;
  const rawAt = items[0] && items[0].at ? items[0].at : '';
  // at 可能是完整时间戳（生产：YYYY-MM-DD HH:MM:SS），也可能只有 HH:MM（仿真/测试）
  const first = rawAt.includes(' ') ? rawAt : `${date} ${rawAt || '09:00'}`;
  return {
    url: '',
    title: items[0] ? items[0].text.slice(0, 70) : '发布会',
    text,
    type: '发布会',
    kind: '发布会',
    source: 'sina_live',
    sourceName: '新浪财经·7×24',
    level: subjectLevel(items[0] ? items[0].text : '', text),
    date,
    time: first.slice(11, 16),
    needBody: false,
    liveNow: true,
    aggCount: items.length,
    // 与官方发布会共用 key：先到先推，官方通稿 18:51 再发时不会重复推。
    eventKey: `${date}-发布会`,
  };
}

/** 推送档位：分数落在哪一档。用来决定「攒到更好的版本要不要再推一次」。 */
export function pushBand(score) {
  const s = Number(score) || 0;
  if (s >= 85) return 3;
  if (s >= 70) return 2;
  if (s >= 55) return 1;
  return 0;
}

/** 累积状态：policy-live-agg.json = { "<date>": { items: [{at,text}], lastAt } } */
/** 把新到的快讯并进当天的累积池（纯函数，便于单测）。
 *  pressItems: [{at, text}]，at 是完整时间戳；todayIso 用来裁掉 3 天前的旧场次。 */
export function accumulatePress(agg0, pressItems, todayIso) {
  const agg = agg0 || {};
  for (const it of pressItems) {
    const day = agg[it.date] || { items: [], lastAt: '' };
    // 同一秒同一条会重复进来（lastAt 断点只保证不重读，边界会重叠一条）
    if (!day.items.some((x) => x.at === it.at && x.text === it.text)) day.items.push({ at: it.at, text: it.text });
    day.lastAt = it.at;
    agg[it.date] = day;
  }
  const keepFrom = new Date(Date.parse(todayIso + 'T00:00:00Z') - 2 * 864e5).toISOString().slice(0, 10);
  for (const k of Object.keys(agg)) if (k < keepFrom) delete agg[k];
  return agg;
}

const LIVE_AGG = () => readJson('policy-live-agg.json', {});
function saveLiveAgg(obj) {
  try {
    writeFileSync(P('policy-live-agg.json'), JSON.stringify(obj, null, 2));
  } catch (e) {
    log(`  ! 写 policy-live-agg.json 失败：${e.message}`);
  }
}

/** 个股/公司新闻：不是政策，直接踢出候选（用户 2026-12-01：「个股的咨询也到不了这个层级」）。
 *  判据只认「个股特征」，不认行业词——「银行下调房贷利率」是行业政策，「某银行公告…」才是公司新闻。 */
const COMPANY_EVENT = /(公告称|发布公告|公告[：:]|董事会|股东大会|股东|回购|增持|减持|中标|签订合?同|签署|业绩预告|年报|半年报|一季报|三季报|营收|净利润|股价|涨停|跌停|龙虎榜|融资余额|解禁|质押|定增|非公开|可转债|股权激励|员工持股|分红派息|限售股)/;
const POLICY_SUBJECT = /(国务院|国常会|中共中央|中央政治局|政治局|证监会|人民银行|央行|财政部|发改委|金融监管总局|外汇局|国新办|国务院新闻|工信部|商务部|海关总署|税务总局|国资委|住建部|统计局|一行一局一会|潘功胜|吴清|蓝佛安|郑栅洁|李云泽|朱鹤新)/;
/** 标题形如「一汽解放：…」「贵州茅台：…」——「简称+冒号」是公司口径的典型写法，
 *  但「证监会：…」「潘功胜：…」不是，所以先排除政策主体。 */
const TICKER_PREFIX = /^[【\[]?([\u4e00-\u9fa5A-Za-z0-9]{2,8})[】\]]?[：:]/;
export function isCompanyNews(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  // 带股票代码的一律按公司新闻处理（含「（600519）」这种括注）
  if (/(^|[^0-9])(00|30|60|68|8[3-9])[0-9]{4}([^0-9]|$)/.test(t) || /[（(]\s*\d{6}\s*[)）]/.test(t)) return true;
  const m = t.match(TICKER_PREFIX);
  const head = m ? m[1] : '';
  const hasCompanyEvent = COMPANY_EVENT.test(t);
  // 「简称+冒号」+ 金额/发行/上市 也算公司口径（「一汽解放：10亿元…债券将于深交所上市」）
  const moneyOrIssue = /\d+(\.\d+)?(亿|万)/.test(t) || /(上市|发行|募资|增发)/.test(t);
  if (!hasCompanyEvent && !(m && moneyOrIssue)) return false;
  // 「证监会：…」「财政部：…」这类是主体表态，留着
  if (head && POLICY_SUBJECT.test(head)) return false;
  return true;
}

export function sinaLiveHit(text) {
  return SINA_KW.test(String(text || ''));
}

/** 解析新浪 7×24 返回体（结构：result.data.feed.list[]）。
 *  create_time 形如 "2026-11-28 21:50:45"（北京时间），rich_text 带 html 标签。 */
export function parseSinaFeed(j) {
  const list = (j && j.result && j.result.data && j.result.data.feed && j.result.data.feed.list) || [];
  const out = [];
  for (const x of list) {
    const at = String(x.create_time || x.update_time || '').trim();
    const raw = String(x.rich_text || x.text || '');
    const text = raw
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(at) || !text) continue;
    out.push({ at, text, url: String(x.docurl || ''), id: String(x.id || '') });
  }
  out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return out;
}

/** 把按时间排好序的条目聚成「簇」：相邻间隔 > gapMin 就断开。
 *  一场发布会会碎成几十条，不聚合的话每一轮都会推出七八条互相重复的消息。 */
export function burstOf(items, gapMin = SINA_GAP_MIN) {
  const out = [];
  let cur = [];
  const ms = (s) => Date.parse(s.replace(' ', 'T') + '+08:00');
  for (const o of items) {
    if (!cur.length) {
      cur = [o];
      continue;
    }
    const gap = (ms(o.at) - ms(cur[cur.length - 1].at)) / 60000;
    if (gap > gapMin) {
      out.push(cur);
      cur = [o];
    } else {
      cur.push(o);
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** 一个「簇」→ 一个候选事件。抽成独立函数是为了能单测（不必联网）。 */
/** 标题 → 8 位短哈希，用来让 eventKey 区分「同一天的不同事件」。
 *  为什么需要（2026-12-06 实测）：原来官方源的事件键是 `<date>-<type>`，
 *  同一天有两场发布会（或一条快讯误判成发布会）时，后来的那条会被当成
 *  「已推过」直接丢掉——12-06 证监会的公司治理答记者问（68 分，该推）
 *  就是被同一天一条人形机器人快讯吃掉了。 */
export function slugOf(s) {
  return createHash('sha1').update(String(s || ''), 'utf8').digest('hex').slice(0, 8);
}

export function burstToCandidate(b) {
  const text = b.map((o) => o.text).join('。');
  if (text.length < 40) return null;
  const at = b[0].at;
  const date = at.slice(0, 10);
  const hhmm = at.slice(11, 16);
  // 「将于10时举行发布会」是预告不是实况，当快讯处理（分数低，自然不会推）
  // 只有真的能归到某场发布会（国新办/一行一局一会/答记者问…）才算发布会；
  // 只靠 pressTrigger 会把「XX发布首款人形机器人」这种标题也判成发布会。
  const isPress = !!liveSessionOf(text, date);
  const type = isPress ? '发布会' : '快讯';
  return {
    url: b[0].url || '',
    title: b[0].text.slice(0, 70),
    text,
    type,
    kind: type,
    source: 'sina_live',
    sourceName: '新浪财经·7×24',
    level: subjectLevel(b[0].text, text),
    date,
    time: hhmm,
    needBody: false, // body 直接用 text，不再抓
    liveNow: true, // 告诉 buildEvent：不要用正文里的「X时举行」覆盖真实发生时刻
    // 发布会与官方源共用 <date>-发布会：先到先推，官方通稿 18:51 再发时不会重复推。
    // 快讯的 key 里不能带冒号——eventKey 会被拼进 policy-text-<key>.txt 的文件名，
    // Windows 文件名不允许 ':'，带冒号会写盘失败。
    eventKey: isPress ? `${date}-发布会` : `${date}-快讯-${hhmm.replace(':', '')}`,
  };
}

/** 快讯的「主体」——只认中央部委/国务院级机构，用来决定同簇内哪几条该并成一场事。
 *  故意不认「央行」两个字（会把西班牙央行、德国央行认成中国人民银行）。 */
const SUBJ_KEYS = ['中国证监会', '证监会', '中国人民银行', '人民银行', '财政部', '金融监管总局',
  '国家发展改革委', '发改委', '外汇局', '国新办', '国务院新闻办', '国务院', '国常会',
  '工信部', '商务部', '海关总署', '税务总局', '国资委', '国家统计局', '住建部', '能源局',
  '卫健委', '教育部', '科技部', '交通运输部', '民航局', '农业农村部', '人社部', '生态环境部',
  '文旅部', '应急管理部', '市场监管总局', '国家数据局', '中央经济工作会议', '政治局'];
export function subjectOf(text) {
  const t = String(text || '');
  for (const k of SUBJ_KEYS) if (t.includes(k)) return k === '中国证监会' ? '证监会' : k === '国务院新闻办' || k === '国新办' ? '国新办' : k;
  return '';
}

/** 同主体的一簇快讯 → 一个候选事件（标题取第一条，正文拼起来）。
 *  单条时退化为 singleToCandidate（同一个 eventKey 规则，避免同一条在不同路径下键不同）。 */
export function groupToCandidate(arr) {
  if (!arr || !arr.length) return null;
  if (arr.length === 1) return singleToCandidate(arr[0]);
  const b = arr.slice().sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  const text = b.map((o) => String(o.text || '').trim()).join('。');
  if (text.length < 20) return null;
  const atm = String(b[0].at || '');
  const date = atm.slice(0, 10);
  const hhmm = atm.slice(11, 16);
  const m = text.match(/^【([^】]{2,40})】/);
  const title = (m ? m[1] : text).slice(0, 70);
  return {
    url: b[0].url || '',
    title,
    text,
    type: '快讯',
    kind: '快讯',
    source: 'sina_live',
    sourceName: '新浪财经·7×24',
    level: subjectLevel(text, text),
    date,
    time: hhmm,
    needBody: false,
    liveNow: true,
    eventKey: `${date}-快讯-${hhmm}-${slugOf(text)}`,
  };
}

/** 单条快讯 → 候选事件（2026-12-18 起非发布会快讯逐条成事件）。 */
export function singleToCandidate(o) {
  const text = String(o.text || '').trim();
  if (text.length < 20) return null;
  const atm = String(o.at || '');
  const date = atm.slice(0, 10);
  const hhmm = atm.slice(11, 16);
  const m = text.match(/^【([^】]{2,40})】/);
  const title = (m ? m[1] : text).slice(0, 70);
  return {
    url: o.url || '',
    title,
    text,
    type: '快讯',
    kind: '快讯',
    source: 'sina_live',
    sourceName: '新浪财经·7×24',
    level: subjectLevel(text, text),
    date,
    time: hhmm,
    needBody: false,
    liveNow: true,
    eventKey: `${date}-快讯-${hhmm}-${slugOf(text)}`,
  };
}

/** 探测新浪 7×24 并聚合出新事件。
 *  返回的候选带 text（needBody:false），不再二次抓正文。
 *  断点（lastAt）只在真正运行（非 --dry / --cands / --replay）时推进，
 *  否则调一次 dry 就把当天的实时条目「吃掉」了。 */
async function probeSinaLive() {
  const j = await jget(SINA_LIVE_URL, SINA_REFERER);
  const items = parseSinaFeed(j);
  if (!items.length) return [];
  const seen = SINA_SEEN();
  const lastAt = seen.lastAt || '';
  const fresh = items.filter((o) => !lastAt || o.at > lastAt);
  const hits = fresh.filter((o) => sinaLiveHit(o.text));
  const out = [];

  // 分两路：
  //   · 能归到「某一场发布会」的 → 按场累积到 policy-live-agg.json，整场重新判分（见 liveSessionOf 注释）
  //   · 归不进去的（单条表态、某个部委一句话）→ 仍按相邻间隔聚簇，走原来的路
  const pressItems = [];
  const restItems = [];
  let droppedCompany = 0;
  for (const o of hits) {
    // 个股/公司新闻不是政策事件，直接踢掉：既不该判分，也不该进推送
    if (isCompanyNews(o.text)) { droppedCompany++; continue; }
    const date = o.at.slice(0, 10);
    const key = liveSessionOf(o.text, date);
    if (key) pressItems.push({ at: o.at, text: o.text, url: o.url || '', date });
    else restItems.push(o);
  }

  if (droppedCompany) log(`  · 剔除个股/公司新闻 ${droppedCompany} 条`);
  // 2026-12-18：非发布会快讯改为「按主体分组」成事件，不再按 20 分钟整簇并成一条。
  // 事故：19:01 那批把「西班牙央行」「证监会吴清座谈会×2」「德国央行」「高盛」并成一个事件，
  // 标题取了第一条（西班牙央行），吴清被吞在正文里——83 分推出去也不是吴清的名字；
  // 拆成单条又各自只有 52/58 分（同一次座谈会被新浪拆成两条发）。
  // 所以同一簇内：同一部委主体的多条并成一个事件（19:04+19:05 两条证监会→一场座谈会），
  // 没有主体的（外盘/公司/宏观数据）各自独立，绝不互相并。
  for (const b of burstOf(restItems)) {
    const bySubj = new Map();
    const singles = [];
    for (const o of b) {
      const s = subjectOf(o.text);
      if (!s) { singles.push(o); continue; }
      if (!bySubj.has(s)) bySubj.set(s, []);
      bySubj.get(s).push(o);
    }
    for (const arr of bySubj.values()) { const c = groupToCandidate(arr); if (c) out.push(c); }
    for (const o of singles) { const c = singleToCandidate(o); if (c) out.push(c); }
  }

  if (pressItems.length) {
    const today = bjNow().iso;
    const agg = accumulatePress(LIVE_AGG(), pressItems, today);
    if (!DRY && !argv.includes('--cands')) saveLiveAgg(agg);
    // 只把「今天」的那场重新判分；往前翻历史会让旧事件被反复重推。
    const c = pressSessionCandidate(agg[today], today);
    if (c) out.push(c);
  }
  // 断点要「每轮都推进」，不能只在有命中时推进：安静的几小时里 lastAt 一直不动，
  // 等真出事时一轮会把攒了很久的旧条目全当新的重新判一遍。
  if (items.length && !DRY && !argv.includes('--cands')) {
    try {
      writeFileSync(P('policy-sina.json'), JSON.stringify({ lastAt: items[items.length - 1].at, at: new Date().toISOString() }, null, 2));
    } catch (e) {
      log(`  ! 写 policy-sina.json 失败：${e.message}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 历史语料（算「新说法」）
export function historyAnchorTexts(beforeDate) {
  // 对比范围是「所有类型的会议」，不只是同类型：判断某句话是不是新提法，
  // 要比的是「过去任何一次会议有没有说过」，而不是「过去国常会有没有说过」。
  const rows = readLines('corpus.jsonl').filter((r) => r.date < beforeDate);
  return rows.map((r) => anchorSentences(r.text || '').join('。'));
}

// ---------------------------------------------------------------- 事件组装
const CN = (n) => String(n).padStart(2, '0');
const bjNow = () => {
  const d = new Date(Date.now() + 8 * 3600e3);
  return { iso: d.toISOString().slice(0, 10), hhmm: `${CN(d.getUTCHours())}:${CN(d.getUTCMinutes())}`, mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
};

export function buildEvent(cand, bodyText, histTexts, extras = { followups: 0, rules: 0 }) {
  const text = bodyText || '';
  // 发布会/实时快讯用放宽版锚点（见 ANCHOR_WIDE 注释）；会议通稿仍用原口径。
  const isPressLike = cand.type === '发布会' || cand.type === '快讯';
  const sent = anchorSentences(text, isPressLike);
  // 发布会正文是问答体，没有「听取/研究/审议」那种议题动词，extractAgenda 抓到的是
  // 答问里的半句残片（实测 0924 抓到「决定性作用，保持汇率弹性…」）。所以发布会不抽议题。
  const agenda = cand.type === '发布会' ? [] : extractAgenda(text);
  const agendaMarket = agenda.some((a) => MARKET.some((k) => a.includes(k)) || isTaxPolicy(a));
  // 国资产业重组：主体是国资委/国务院批准，动作是组建/重组/整合/划转。
  const soeRestructure =
    /(国资委|国务院国资委|国务院批准|中央企业|央企)/.test(text + (cand.title || ''))
    && /(组建|重组|整合|无偿划转|股权划转|资产注入)/.test(text + (cand.title || ''));
  // 财税政策动作：要求「税种/税制词 + 政策动作词」且出自财税/国务院层面（排除券商转述与纯境外）
  const _taxText = (cand.title || '') + '｜' + text;
  const taxAction = isTaxPolicy(_taxText)
    && /(财政部|国家税务总局|税务总局|海关总署|国务院|全国人大|全国人大常委会|两部门|三部门|四部门)/.test(_taxText);
  const cards = detectCards(sent);
  const phrases = newPhrases(sent.join('。'), histTexts);
  const categoryCode = categorize(cards);
  const marketSent = sent.filter((s) => MARKET.some((k) => s.includes(k)) || isTaxPolicy(s));
  // 发布会没有「会议开始」这种字段，时间从正文里读（「于…上午9时举行新闻发布会」）。
  // 用正文页的 firstpublishedtime 会得到发稿时间（0924 是 18:51），把 09:00 开的盘前会判成盘后。
  // 所以发布会一律以正文里的开始时间为准，读不到才退回发稿时间。
  const press = cand.type === '发布会' ? pressExtras(text) : null;
  // 实时快讯簇（liveNow）本来就在「会开着」的时候抓到的，cand.time 就是发生时刻；
  // 不能再被正文里的「X时举行」覆盖，否则 09:12 抓到的会显示成 09:00。
  if (press && !cand.liveNow) {
    const st = pressStartTime(text);
    if (st) cand.time = st;
  }
  const timing = timingTier(cand.date, cand.time);
  const verb = verbLevel(marketSent.length ? marketSent : sent);
  const position = agendaPosition(agendaMarket, marketSent.length);
  const { score, parts } = scoreEvent({
    type: cand.type,
    level: cand.level,
    agendaMarket,
    cards,
    followups: extras.followups,
    rules: extras.rules,
    phrases,
    timing,
    verb,
    press,
    soeRestructure,
    taxAction,
  });
  // 措施：只从「谈到资本市场」的句子里取动作短语。
  // 全锚点句都取会把「推动高质量发展综合督查情况汇报」这类不相关议题当成措施。
  const MEASURE = /(加力|加大|加快|加强|优化|完善|持续|着力|壮大|深化|强化|用好|发挥|推动|推出|研究|支持)[^。；，]{4,30}/g;
  const measures = [];
  // 发布会/快讯的「措施」要从全部放宽锚点句里取：会上真正可交易的表述
  // （「下调存款准备金率」「降低存量房贷利率」）本来就不含「资本市场」四个字，
  // 只扫 marketSent 会一条措施都取不到。
  for (const s of isPressLike ? sent : marketSent.length ? marketSent : sent) {
    // 快讯的句子带着「【标题】」前缀，直接在原句上取措施会捞到
    // 「持续回暖有望获支撑】11月27日召开的…」这种跨括号的垃圾，先剥掉方括号内容再匹配。
    for (const m of s.replace(/【[^】]*】/g, '').matchAll(MEASURE)) {
      const v = m[0].trim();
      if (v.length < 6) continue;
      if (/汇报|情况$|督查|工作$/.test(v)) continue; // 议题名词，不是措施
      if (!measures.some((x) => x.includes(v) || v.includes(x))) measures.push(v);
    }
  }
  const _ev = {
    // 实时快讯自带 eventKey（同一场发布会与官方源共用 <date>-发布会，先到先推、后到不重推）
    // 官方源没有 eventKey → 用「日期+类型+标题哈希」，同一天多场会/多条稿不会互相吞掉。
    eventKey: cand.eventKey || `${cand.date}-${cand.type}-${slugOf(cand.title)}`,
    liveNow: !!cand.liveNow,
    date: cand.date,
    time: cand.time || '',
    type: cand.type,
    level: cand.level,
    levelName: LEVEL_NAME[cand.level] || '',
    // ---- 四档等级（强/中/弱/微）：所有对外显示都用这几个字段，不用 L1/A/V3/T2 ----
    levelGrade: gradeOfLevel(cand.level),
    cardGrade: sent.length === 0 ? '微' : gradeOfCard(categoryCode),
    verbGrade: gradeOfVerb(verb),
    timingGrade: gradeOfTiming(timing),
    scoreGrade: gradeOfScore(score),
    title: cand.title,
    url: cand.url,
    source: cand.sourceName || cand.source || '',
    agenda,
    agendaMarket,
    agendaPosition: position,
    timing,
    timingName: TIMING_NAME[timing] || '',
    verb,
    measures: measures.slice(0, 4),
    phrases,
    cards,
    category: sent.length === 0 ? '微' : gradeOfCard(categoryCode), // 对外等级（强/中/弱/微）
    categoryCode, // 内部码 C/B/A，只进 jsonl 备查
    pressDepts: press ? pressDepts(text) : [], // 发布会：同台部门（≥2 家才加分）
    pressKw: press ? press.kw : false,
    // 实时源按场聚合的条数（单条事件没有这个字段）。
    // ≥2 才允许「分数上档就再推一次升级版」——见主循环的 canUpgrade。
    aggCount: cand.aggCount || 0,
    score,
    scoreParts: parts,
    anchorCount: sent.length,
  };
  _ev.stage = stageOf(_ev, text);
  _ev.reasons = reasonsFor(_ev);
  return _ev;
}

// ---------------------------------------------------------------- 节流
const PUSH_STATE = () => readJson('policy-push.json', { sent: {}, dayCount: {}, quietQueue: [] });
export function quotaFor(mins) {
  const trading = mins >= 9 * 60 + 15 && mins <= 15 * 60 + 5;
  return trading ? 3 : 2;
}
export function isQuiet(mins) {
  return mins >= 22 * 60 + 30 || mins < 7 * 60;
}

// ---------------------------------------------------------------- 推送文案
/** 全篇只出现一套等级词：强 / 中 / 弱 / 微。
 *  不再出现 L2、B 类、V3、T1 这种内部码——那些只留在 jsonl 里备查。 */
export function formatPush(ev) {
  const lv = `${ev.levelGrade || gradeOfLevel(ev.level)}${ev.levelName ? ' · ' + ev.levelName : ''}`;
  // 实时源按场聚合的，抬头要标出来：否则用户看到「发布会 09:00」会以为是官方通稿，
  // 实际上这是会还在开、我们边听边攒的第一版。
  const aggTag = (ev.aggCount || 0) >= 2 ? ` · 实时聚合 ${ev.aggCount} 条` : '';
  const head = `🏛 ${ev.type}（${lv}）${ev.date.slice(5)}${ev.time ? ' ' + ev.time : ''}${aggTag}`;
  const lines = [head];
  const ag0 = ev.agenda.filter((a) => MARKET.some((k) => a.includes(k)));
  const ag = (ag0.length ? ag0 : ev.agenda).slice(0, 2);
  if (ag.length) lines.push(`议题：${ag.join('｜')}`);
  else if (ev.title) lines.push(`${ev.type === '快讯' ? '快讯' : '通稿'}：${ev.title.slice(0, 40)}`);
  if (ev.measures.length) lines.push(`措施：${ev.measures.slice(0, 3).join('｜')}`);
  if (ev.phrases.length) lines.push(`新说法：${ev.phrases.slice(0, 3).join('、')}`);
  const bits = [];
  if (ev.cards.numeric.length) bits.push(`数字 ${ev.cards.numeric.slice(0, 2).join('/')}`);
  else bits.push('无量化数字');
  if (ev.cards.agent.length) bits.push(`主体 ${ev.cards.agent.slice(0, 2).join('/')}`);
  const sg = ev.scoreGrade || gradeOfScore(ev.score);
  lines.push(`强度：${sg} ${ev.score} 分｜${bits.join('｜')}`);
  // 分项四档：让用户一眼看出「这次为什么不一样」——
  // 11-27 是 层级中 / 分档中 / 力度中 / 时点强；11-06 是 层级中 / 分档弱 / 力度弱 / 时点中。
  const dims = [
    `层级 ${ev.levelGrade || gradeOfLevel(ev.level)}`,
    `分档 ${ev.cardGrade || ev.category}`,
    `力度 ${ev.verbGrade || gradeOfVerb(ev.verb)}`,
    `时点 ${ev.timingGrade || gradeOfTiming(ev.timing)}`,
  ];
  lines.push(`分项：${dims.join('｜')}`);
  const marks = [];
  if (ev.agendaPosition) marks.push(ev.agendaPosition);
  // T3 同时装着「盘前」和「盘后隔日」两种情形，文案上必须分开：
  // 09:00 开的发布会是当天开盘就定价的，写成「非交易时段/隔日」会让人误以为要等到明天。
  const timingLabel =
    ev.timing === 'T3' && ev.time && ev.time < '09:30' && isTradingDay(ev.date) ? '盘前（当日开盘定价）' : ev.timingName;
  if (timingLabel) marks.push(timingLabel);
  if (marks.length) lines.push(`形态：${marks.join('｜')}`);
  // 发布会独有：同台部门数。924 那种「一行一局一会」同台是真正的信号——
  // 单个部门例行吹风会和三家同台讲一揽子政策，分量完全不同。
  if (ev.type === '发布会' && Array.isArray(ev.pressDepts) && ev.pressDepts.length) {
    lines.push(`同日多部门：${ev.pressDepts.length} 家（${ev.pressDepts.join('/')}）`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- 简报（六段结构）
/** 探测到事件后，优先发「六段简报」（policy-brief.mjs 产出）；
 *  生成失败/太短就退回原来的 formatPush 简版，保证不会因为简报挂了而漏推。 */
/**
 * 本地模型「三句话速读」——只在真要推送时调用。
 * 定位：它不做判定（分数、等级、推不推都不归它），只把正文压成三句人话，
 * 让人在手机上一眼知道「这条讲了什么 / 比上次变了哪 / 跟我有啥关系」。
 * 失败、超时、模型没起，一律静默跳过，推送照发（绝不能因为模型挂了漏掉政策）。
 */
function modelRead(text) {
  if (!text || text.length < 200) return '';
  const prompt = '读下面这条政策通稿，用中文填三个字段，只输出 JSON，不要输出任何解释或思考过程。\n'
    + '{"what":"这条通稿是谁发的、核心动作是什么，不超过28字",'
    + '"newer":"和以往比有什么新提法/新工具/新数字，没有就写 无新表述，不超过28字",'
    + '"impact":"对A股哪类资产有影响，没直接关系就写 无直接关系，不超过28字"}\n\n'
    + '通稿正文：\n' + text.slice(0, 3000);
  try {
    const out = execFileSync('curl', ['-s', '--max-time', '90', '-X', 'POST', 'http://127.0.0.1:11434/api/chat',
      '-H', 'Content-Type: application/json',
      '-d', JSON.stringify({ model: process.env.LOCAL_MODEL || 'qwen3:30b-a3b', stream: false, think: false, format: 'json',
        options: { temperature: 0.1, num_predict: 160 }, messages: [{ role: 'user', content: prompt }] })],
      { encoding: 'utf8', timeout: 100000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    const j = JSON.parse(String(out || '{}'));
    let c = (j.message && j.message.content || '').trim();
    const m = c.match(/\{[\s\S]*\}/);
    if (m) c = m[0];
    let o = null;
    try { o = JSON.parse(c); } catch (e) { o = null; }
    if (!o) return '';
    const clean = (x) => String(x || '').replace(/[\r\n]+/g, ' ').replace(/^[\s\-•\d.、)）]+/, '').trim().slice(0, 30);
    const rows = [['讲了什么', clean(o.what)], ['新在哪', clean(o.newer)], ['影响谁', clean(o.impact)]]
      .filter(([, v]) => v && v.length > 2 && !/^(无|没有|未知|null)/.test(v) === false ? true : !!v);
    if (!rows.length) return '';
    return rows.map(([k, v]) => '· ' + k + '：' + v).join('\n');
  } catch (e) {
    log('  · 本地模型速读跳过：' + String(e.message || e).slice(0, 60));
    return '';
  }
}

function formatPushWithBrief(ev, bodyText) {
  const fallback = formatPush(ev);
  let tmp = null;
  if (bodyText || (ev && ev.__fromReplay)) {
    try {
      tmp = P('policy-event-tmp.json');
      writeFileSync(tmp, JSON.stringify(ev, null, 2), 'utf8');
      if (bodyText) writeFileSync(P(`policy-text-${ev.eventKey}.txt`), bodyText, 'utf8');
    } catch (e) { log('  · 回放事件落盘失败：' + String(e.message || e).slice(0, 80)); tmp = null; }
  }
  try {
    const out = execFileSync(
      process.execPath,
      tmp ? [P('policy-brief.mjs'), `--event-json=${tmp}`] : [P('policy-brief.mjs'), '--event', ev.eventKey],
      { cwd: HERE, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const t = String(out || '').replace(/\n*—\s*字数\s*\d+\s*\/\s*\d+\s*$/, '').trim();
    if (t && t.length >= 80) {
      // 简报是规则生成的骨架，本地模型补的只有「人话三句」，读不到就不加，不影响推送。
      const read = modelRead(bodyText || (() => { try { return readFileSync(P(`policy-text-${ev.eventKey}.txt`), 'utf8'); } catch (e) { return ''; } })());
      return read ? t + '\n\n—— 本地模型速读 ——\n' + read : t;
    }
    log('  · 简报过短，退回简版');
  } catch (e) {
    log('  · 简报生成失败，退回简版：' + String(e.message || e).slice(0, 100));
  }
  return fallback;
}

// ---------------------------------------------------------------- 主流程
function recordEvent(ev) {
  if (DRY) return;
  appendFileSync(P('policy-events.jsonl'), JSON.stringify({ ...ev, runAt: new Date().toISOString() }) + '\n');
  writeFileSync(P('policy-watch.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    lastEvent: ev,
  }, null, 2) + '\n');
}

// 统一走 push-log.mjs（2026-12-03）：重试、静音、台账都在那里做，这里只管文案。
// 注意：cli.js 的用法是 `cli.js "消息内容"`，没有 `send` 子命令——这条已经在 push-log 里固化。
async function push(text, meta = {}) {
  const r = await pushMessage({
    channel: 'policy',
    key: meta.key || '',
    grade: meta.grade || '',
    text,
    dry: DRY,
  });
  if (r.skipped === 'muted') log('  · 静音中，这条没发');
  else if (r.skipped) log('  · dry，未真发');
  else if (!r.ok) log(`  ✗ 推送失败（试了 ${r.tries} 次）：${String(r.err || '').slice(0, 120)}`);
  else if (r.status === 'queued') log('  · 微信窗口关着，已排队补发');
  else log(r.tries > 1 ? `  ✓ 已推送微信（第 ${r.tries} 次成功）` : '  ✓ 已推送微信');
  return !!r.ok && !r.skipped;
}

/** 探测七：东方财富「新闻搜索」——兜底国资委官网公告这类「不发快讯、官网又是 JS 渲染」的稿子。
 *
 * 为什么非得绕这一道（2026-12-03 实测，别再试官网）：
 *   · sasac.gov.cn 的新闻发布/通知公告两个列表都是 JS 拼接（服务端 HTML 里没有条目），
 *     index_2603340_1.html 这类静态分页只到 2018 年；
 *   · 该站没有 RSS（/rss.xml 与 /n2588025/n2588119/rss.xml 都是 404）；
 *   · 中国政府网要闻流（GOV_ROLLING 400 条）当天没有收录国资委这条公告。
 * 东财搜索接口是公开 JSONP，按时间倒序，财经媒体转载过就能搜到；搜不到就只能等媒体转。
 * 只搜 3 条固定 query（每轮 3 个请求），不做全站爬。 */
const EM_QUERIES = ['国资委 组建', '国资委 重组', '国务院批准 组建'];
const EM_SEARCH = (kw) =>
  'https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=' +
  encodeURIComponent(JSON.stringify({
    uid: '', keyword: kw, type: ['cmsArticleWebOld'], client: 'web', clientType: 'web', clientVersion: 'curr',
    param: { cmsArticleWebOld: { searchScope: 'default', sort: 'time', pageIndex: 1, pageSize: 5 } },
  }));

async function probeEmSearch() {
  const out = [];
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  for (const kw of EM_QUERIES) {
    const raw = await jget(EM_SEARCH(kw), 'https://so.eastmoney.com/', true);
    if (!raw) continue;
    const m = /^\s*cb\(([\s\S]*)\)\s*;?\s*$/.exec(raw);
    let j = null;
    try { j = JSON.parse(m ? m[1] : raw); } catch { continue; }
    const list = (((j.result || {}).cmsArticleWebOld) || []);
    for (const it of list) {
      const title = String(it.title || '').replace(/<[^>]+>/g, '').trim();
      const url = it.url || '';
      const date = String(it.date || '').slice(0, 10);
      if (!title || !url || !date) continue;
      // 只认「今天/昨天」的新稿，且必须是国资重组动作，别把「国资委开会」全拉进来
      if (date < today.slice(0, 8) + String(Number(today.slice(8)) - 1).padStart(2, '0')) continue;
      if (!(SOE_SUBJECT.test(title) && SOE_ACTION.test(title))) continue;
      if (out.some((x) => x.url === url)) continue;
      out.push({ url, title, type: '国资委', source: 'eastmoney_search', sourceName: '东方财富·搜索', level: 'L3', date, needBody: true });
    }
  }
  return out;
}

/* ================================================================ 人民日报（数字报）
 *
 * 2026-12-11 用户 m25259：「接上吧」——中午的钟才文评论、社论这类东西我们一条都没探测到，
 * 因为原来七路源里没有任何人民日报。
 *
 * 为什么不用人民网 RSS：`people.com.cn/rss/{finance,politics}.xml` 都停在 2025-06-05（实测），
 * 是死源。改用「人民日报数字报」版页（paper.people.com.cn/rmrb/pc/layout/YYYYMM/DD/node_0N.html）：
 * 那是当天见报的原文，头版/要闻/评论版各页里每篇文章都是一个 content_*.html 链接。
 *
 * 分层：社论 / 钟才文 / 评论员 按 L2（党媒定调），其余评论按 L3。
 * 分数仍走原来那套——官媒评论没有额度、没有执行主体，通常 34 分上下，只入库不推；
 * 但从此「有没有说过」这件事能在台账里查到。 */
const PD_LAYOUT = (d, n) =>
  `http://paper.people.com.cn/rmrb/pc/layout/${d.slice(0, 4)}${d.slice(5, 7)}/${d.slice(8, 10)}/node_0${n}.html`;
const PD_PAGES = [1, 2, 3, 4, 5];              // 头版 / 要闻 / 要闻 / 要闻 / 评论
const stripTags = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const PD_SKIP = /^(图片|导读|广告|版权|第\d+版|视觉)/;
const PD_TITLE_KW = /(经济|金融|资本|股市|楼市|房地产|货币|财政|会议|规划|政策|改革|消费|投资|产业|科技|就业|物价|债|银行|保险|监管|开放|贸易|关税|民营|制造)/;

/** 人民日报数字报的正文抽取：页面里正文就是一组 <p>，没有 gov.cn 的 pages_content 容器。
 *  不单独抽的话 extractBody 返回空 → 候选被 120 字门槛整条丢掉（v2.12 踩过）。 */
function extractPeopleBody(html) {
  const JUNK = /^(第\d+版|人民日报\s*\d{4}\s*年|本版新闻|PDF\s*下载|上一篇|下一篇|返回目录|版面导航|版权)/;
  const ps = [...String(html || '').matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => stripTags(m[1]).replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 12 && !JUNK.test(t));
  return ps.join('\n');
}

/* 人民网首页（网络首发）—— 纸版要等见报，网络版中午就发。
 * 2026-12-11 用户 m25354「好的」：把「钟才文·五个必须」这种网络首发也收进来。
 * 做法：只读首页（1 请求），取当天 n1/YYYY/MMDD/ 的链接标题；
 * 正文容器是 rm_txt_con（和数字报的 <p> 流不一样，各用各的抽取器）。 */
const PEOPLE_HOME = 'http://www.people.com.cn/';
const PW_TITLE_KW = /(经济|金融|资本|股市|楼市|房地产|货币|财政|中央|国务院|会议|政策|改革|消费|投资|产业|科技|就业|物价|债|银行|保险|监管|开放|贸易|关税|民营|制造|评论|社论|钟才文|信号|解读)/;

export function extractPeopleWebBody(html) {
  const i = String(html || '').search(/class="[^"]*rm_txt_con[^"]*"/);
  if (i < 0) return '';
  const seg = String(html).slice(Math.max(0, i - 200), i + 30000);
  const ps = [...seg.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => stripTags(m[1]).replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 12 && !/^(点击播报|责任编辑|分享|扫一扫)/.test(t));
  return ps.join('\n');
}

async function probePeopleWeb(dateIso) {
  const html = await jget(PEOPLE_HOME, 'http://www.people.com.cn/', true);
  if (!html) return [];
  const seg = dateIso.slice(0, 4) + '/' + dateIso.slice(5, 7) + dateIso.slice(8, 10);
  const re = new RegExp('<a[^>]+href="(https?://[^"]*n1/' + seg + '/[^"]+)"[^>]*>([\\s\\S]{4,120}?)</a>', 'g');
  const out = [];
  const seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    const url = m[1];
    const title = stripTags(m[2]).replace(/\s+/g, '').trim();
    if (!title || title.length < 6 || seen.has(url)) continue;
    if (!PW_TITLE_KW.test(title)) continue;
    seen.add(url);
    const lv = /(社论|钟才文|评论员)/.test(title) ? 'L2' : 'L3';
    out.push({
      url, title, type: '官媒', kind: '网络首发',
      source: 'people_web', sourceName: '人民网·网络首发', level: lv,
      date: dateIso, needBody: true,
    });
  }
  return out;
}

async function probePeople(dateIso) {
  const out = [];
  for (const n of PD_PAGES) {
    const html = await jget(PD_LAYOUT(dateIso, n), 'http://paper.people.com.cn/', true);
    if (!html) continue;
    const pageUrl = PD_LAYOUT(dateIso, n);
    const re = /<a[^>]+href="([^"]*content_[^"]+)"[^>]*>([\s\S]{2,160}?)<\/a>/g;
    let m;
    while ((m = re.exec(html))) {
      const href = m[1];
      let url;
      try { url = new URL(href, pageUrl).href; } catch { continue; }   /* v2.12 修：相对 ../../../content 必须相对版页拼 */
      const title = stripTags(m[2]).replace(/\s+/g, '').trim();
      if (!title || title.length < 6 || PD_SKIP.test(title)) continue;
      if (!PD_TITLE_KW.test(title) && !/(社论|钟才文|评论员)/.test(title)) continue;   // 社论/钟才文不看关键词，必收
      const lv = /(社论|钟才文|评论员|本报评论员)/.test(title) ? 'L2' : 'L3';
      out.push({
        url, title, type: '官媒', kind: '社论/评论',
        source: 'people_paper', sourceName: '人民日报·数字报', level: lv,
        date: dateIso, needBody: true,
      });
    }
  }
  const seen = new Set();
  return out.filter((c) => (seen.has(c.title) ? false : (seen.add(c.title), true)));
}

async function collectCandidates() {
  const [gov, csrc, dept, press, sina, em, pd, pw] = await Promise.all([
    probeGov(),
    probeCsrc(),
    probeDept(),
    probePress(),
    probeSinaLive(),
    probeEmSearch(),
    probePeople(bjNow().iso),
    probePeopleWeb(bjNow().iso),
  ]);
  if (em && em.length) log(`  · 东财搜索兜底命中 ${em.length} 条（国资委/央企重组）`);
  if (pd && pd.length) log(`  · 人民日报数字报命中 ${pd.length} 条（社论/评论）`);
  if (pw && pw.length) log(`  · 人民网网络首发命中 ${pw.length} 条`);
  // 同一篇稿子常同时出现在数字报和人民网首页 → 按标题去重，数字报优先（它是见报原文）
  const all = [...gov, ...csrc, ...dept, ...press, ...sina, ...(em || []), ...(pd || []), ...(pw || [])];
  const tseen = new Set();
  return all.filter((c) => {
    if (!c.date) return false;
    const k = String(c.title || '').replace(/\s+/g, '');
    if (tseen.has(k)) return false;
    tseen.add(k);
    return true;
  });
}

/** 发布会专属的加分项（需求B）：
 *  +10 同日同题 ≥2 个不同部门同台（924 的「一行一局一会」就是这种）；
 *  +8  标题或正文命中降准/降息/平准/中长期资金/稳楼市/稳股市。
 *  其余维度一律不动——发布会基础分低（L3=24）是刻意的，避免例行吹风会天天推。 */
export function pressExtras(text) {
  const t = String(text || '');
  return {
    deptCount: pressDepts(t).length,
    kw: PRESS_KW.some((w) => t.includes(w)),
  };
}

function runReplay(date) {
  // 会议通稿在 corpus.jsonl；发布会单独放 press-corpus.jsonl（它是信源类型不是会议类型，
  // 混进 corpus.jsonl 会污染「会议语料」的按类型统计与 corpus-index 的分级表）。
  const rows = [...readLines('corpus.jsonl'), ...readLines('press-corpus.jsonl')].filter(
    (r) => r.date === date && r.type !== '中央全会',
  );
  if (!rows.length) return log(`✗ 语料里没有 ${date} 的会议通稿`);
  const dept = readLines('dept-corpus.jsonl');
  const plusDays = (iso, n) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const to = plusDays(date, 2);
  for (const r of rows) {
    const fol = dept.filter((d) => kindOf(d.title) === '贯彻类' && d.date >= date && d.date <= to);
    const rules = dept.filter((d) => kindOf(d.title) === '规则类' && d.date === date);
    const ev = buildEvent(
      {
        url: r.url,
        title: r.title,
        type: r.type,
        level: levelOfType(r.type),
        date,
        // 回放也要带分钟级时点，否则时点牌在回放里恒为 T3，测不出 11-27 的 T1。
        time: (r.pub || '').slice(11, 16),
        sourceName: 'gov.cn',
      },
      r.text,
      historyAnchorTexts(date),
      { followups: fol.length, rules: rules.length },
    );
    log(`\n=== ${date} ${r.type} ===`);
    ev.__fromReplay = true;
    log(formatPushWithBrief(ev, r.text));
    log(`  score 分解：${JSON.stringify(ev.scoreParts)}  锚点句 ${ev.anchorCount}`);
    log(`  随事件去重键：${ev.eventKey}`);
  }
}

/* ================================================================ 央行公开市场（逆回购/买断式/国债买卖）
 * 2026-12-14 用户 m25434「逆回购为什么没有触发」→ 原来只盯了人行「沟通交流」栏，
 * 「公开市场业务」栏根本没接；新浪窗口只留 100 条也滑走了。
 * 规则（用户 m25456「好」= 方案①）：常规 7 天/隔夜逆回购天天有，只记不推；
 * 只有「不常规」才推——买断式逆回购 / 国债买卖 / MLF、利率下调、单日 ≥ 5000 亿。 */
const PBC_OMO = 'http://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125431/index.html';
export function pbcOmoUnusual(body) {
  const t = String(body || '');
  const m = t.match(/开展[了]?\s*([\d.]+)\s*亿元/);   // 原文是「开展了3190亿元」，去标签后可能带空格
  const amt = m ? parseFloat(m[1]) : 0;
  const kind = /买断式/.test(t) ? '买断式逆回购' : (/国债买卖/.test(t) ? '国债买卖' : (/中期借贷便利|MLF/.test(t) ? 'MLF' : (/逆回购/.test(t) ? '逆回购' : '操作')));
  const down = /(下调|降息|中标利率.{0,6}下降)/.test(t);
  return { amt, kind, down, unusual: kind !== '逆回购' || down || amt >= 5000 };
}
async function checkPbcOmo(state, now, dryRun) {
  const html = await jget(PBC_OMO, 'http://www.pbc.gov.cn/', true);
  if (!html) return 0;
  const re = /<a[^>]+href="([^"]+)"[^>]*>\s*([^<]{4,60}?)\s*<\/a>[\s\S]{0,160}?(\d{4}-\d{2}-\d{2})/g;
  let m, hit = null;
  while ((m = re.exec(html))) {
    if (m[3] === now.iso && /公开市场业务交易公告|买断式逆回购|国债买卖|中期借贷便利/.test(m[2])) { hit = { href: m[1], title: m[2] }; break; }
  }
  if (!hit) return 0;
  const key = now.iso + ':' + hit.title;
  state.pbcOmo = state.pbcOmo || {};
  if (state.pbcOmo[key]) return 0;
  const page = await jget(new URL(hit.href, 'http://www.pbc.gov.cn/').href, 'http://www.pbc.gov.cn/', true);
  const txt = String(page || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const u = pbcOmoUnusual(txt);
  const line = `央行今日${u.kind} ${u.amt || '?'} 亿元${u.down ? '，利率下调' : ''}`;
  if (!u.unusual) {
    state.pbcOmo[key] = { at: now.hhmm, routine: true };
    log(`  · 央行公开市场：${line}（常规，不推）`);
    return 0;
  }
  const text = `🏦 ${line}\n《${hit.title}》\n不是例行操作，值得看一眼：http://www.pbc.gov.cn${hit.href}`;
  if (dryRun) { log(text); state.pbcOmo[key] = { at: now.hhmm }; return 0; }
  const ok = await push(text, { key: 'pbc-' + now.iso, grade: '中' });
  if (ok) state.pbcOmo[key] = { at: now.hhmm };
  return ok ? 1 : 0;
}

async function main() {
  if (REPLAY) return runReplay(REPLAY);

  const now = bjNow();
  log(`[policy-watch] ${now.iso} ${now.hhmm} 北京`);
  // 列表接口会翻出几十条历史文章，只处理最近 LOOKBACK 天内的，否则每轮都在重判旧事件。
  const from = new Date(Date.parse(now.iso + 'T00:00:00Z') - (LOOKBACK - 1) * 864e5).toISOString().slice(0, 10);
  const cands = (await collectCandidates()).filter((c) => c.date >= from);
  log(`  候选 ${cands.length} 条（${from} 起）`);
  // --cands：只列候选不判分不推送，用来核对探测源到底抓到了什么（调源时用）
  if (argv.includes('--cands')) {
    for (const c of cands) log(`    ${c.date} ${c.time || '  :  '} ${c.type} · ${c.kind || ''} · ${c.sourceName || c.source} · ${c.title.slice(0, 48)}`);
    return;
  }

  const state = PUSH_STATE();
  const dayCount = state.dayCount[now.iso] || 0;
  const pbcPushed = await checkPbcOmo(state, now, DRY);
  let pushed = 0;
  let notified = 0;   // 会议提醒条数（不计入政策推送配额）

  // 夜间静默攒下的事件，次日 08:00-09:00 合并成一条发出去（否则队列只进不出）。
  if (!FORCE && !DRY && state.quietQueue.length && now.mins >= 8 * 60 && now.mins < 9 * 60) {
    const text = `🌙 昨夜政策（${state.quietQueue.length} 条）\n${state.quietQueue.map((q) => q.text).join('\n—\n')}`;
    if (await push(text, { key: `quiet-${now.iso}`, grade: '中' })) {
      state.quietQueue = [];
      pushed++;
    }
  }

  for (const c of cands) {
    let body = '';
    if (c.needBody) {
      const html = await jget(c.url, 'https://www.gov.cn/', true);
      if (html) {
        const r = c.source === 'people_web'
          ? { text: extractPeopleWebBody(html), ok: true }
          : c.source === 'people_paper'
          ? { text: extractPeopleBody(html), ok: true }
          : extractBody(html); // 返回 {text, ok} 不是字符串
        body = r && typeof r === 'object' ? r.text || '' : String(r || '');
        // gov.cn 滚动列表的 DOCRELPUBTIME 只有日期（如 "2026-11-27"），
        // 分钟级时点只在正文页的 <meta name="firstpublishedtime"> 里。
        // 不补这一步，2026-11-27 那条「午间休市发布」会被判成「非交易时段」，
        // 时点牌就等于白做（24/25 次国常会都是盘后，能区分的正是那 1 次）。
        if (!c.time) c.time = pubFromHtml(html).slice(11, 16);
      }
    } else {
      body = c.text;
    }
    // 实时快讯本身就是碎片，一条常常只有 60–100 字，120 字的门槛会把
    // 「【央行：降准0.5个百分点】」这种短而重要的一条整个丢掉。
    if (!body || body.length < (c.liveNow ? 40 : 120)) continue;
    // 正文落盘：简报生成器（policy-brief.mjs）读 policy-text-<date>.txt，
    // 不落盘的话它得再抓一次，且拿不到 gov.cn 正文页的分钟级发布时间。
    if (!DRY) {
      const tf = P(`policy-text-${c.eventKey || c.date}.txt`);
      if (!existsSync(tf) || readFileSync(tf, 'utf8').length < 200) writeFileSync(tf, body, 'utf8');
    }

    // 配套件：本轮探测到的「贯彻类」「规则类」本身就是配套动作，直接数，不用再抓一遍。
    // 贯彻类按 T+0..T+2 算——通稿晚上发、部委次日才开会传达，只数当天会漏掉最强的那次。
    const plus = (iso, n) => {
      const d = new Date(iso + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const to = plus(c.date, 2);
    const followups = cands.filter(
      (x) => x.kind === '贯彻类' && x.date >= c.date && x.date <= to && x.title !== c.title,
    ).length;
    const rules = cands.filter((x) => x.kind === '规则类' && x.date === c.date).length;
    const ev = buildEvent(c, body, historyAnchorTexts(c.date), { followups, rules });

    // 台账只记「第一次见到这个事件」。放在 seen 检查之前会让每轮 tick 都重复写一遍
    // （同一事件一天被 30 分钟任务扫 20 次就记 20 行），台账会无意义地膨胀。
    const seen = state.sent[ev.eventKey];
    const band = pushBand(ev.score);
    if (seen) {
      // 按场聚合的发布会：会还在开，攒到的内容越来越多，分数上了一个档就再推一次升级版。
      // 单条事件（aggCount 为空）永远只推一次——同一句话反复推是骚扰。
      // 档位只有 55/70/85 三道，所以一场会最多推 3 次。
      const canUpgrade = (ev.aggCount || 0) >= 2 && band > (seen.band || 0);
      if (!canUpgrade) {
        log(`  · ${ev.eventKey} 已推过（${seen.at}，${seen.category}/${seen.score}），跳过`);
        continue;
      }
      log(`  · ${ev.eventKey} 升级重推：${seen.score} → ${ev.score} 分（已攒 ${ev.aggCount} 条快讯）`);
    } else {
      recordEvent(ev);
      // 同一场发布会只推一次（2026-12-06 教训：官方稿与新浪快讯是同一场会，
      // 但键不同了就都会推）。规则：后到的那份只有明显更强（+25 分）才补推。
      if (ev.type === '发布会') {
        const live = state.sent[`${ev.date}-发布会`];
        if (!ev.liveNow && live && (ev.score || 0) <= (live.score || 0) + 25) {
          log(`  · ${ev.eventKey} 同场实时版已推（${live.score} 分），官方版未明显更强，跳过`);
          continue;
        }
        if (ev.liveNow) {
          const offBest = Object.keys(state.sent)
            .filter((k) => k.startsWith(`${ev.date}-发布会-`))
            .reduce((mx, k) => Math.max(mx, state.sent[k].score || 0), 0);
          if (offBest && (ev.score || 0) <= offBest + 25) {
            log(`  · ${ev.eventKey} 同场官方版已推（${offBest} 分），实时版未明显更强，跳过`);
            continue;
          }
        }
      }
    }

    if (!shouldPush(ev)) {
      log(`  · ${ev.eventKey} 不重要（${ev.category} 类 ${ev.score} 分），只入库不推`);
      // 但「开会」本身要报一声（2026-12-07 用户要求）：与政策推送是两条独立通道。
      if (isMeetingNotice(ev) && ev.type !== '官媒') {   // 官媒转载/社论不算「开了会」，别再报一次
        state.noticeMeetings = state.noticeMeetings || {};
        if (state.noticeMeetings[ev.eventKey]) {
          log(`  · ${ev.eventKey} 会议提醒已发过，跳过`);
        } else if (DRY) {
          log(meetingNote(ev));
          log(`  · ${ev.eventKey} 会议提醒（dry，发送 1 条）`);
          notified++;
        } else if (isQuiet(now.mins)) {
          state.quietQueue = state.quietQueue.filter((q) => q.eventKey !== ev.eventKey);
          state.quietQueue.push({ eventKey: ev.eventKey, text: meetingNote(ev), at: new Date().toISOString(), notice: true });
          log(`  · ${ev.eventKey} 会议提醒夜间静默，已入队等次日 08:00`);
        } else {
          const okNote = await push(meetingNote(ev), { key: ev.eventKey + ':notice', grade: '会议' });
          if (okNote) {
            state.noticeMeetings[ev.eventKey] = { at: now.hhmm };
            log(`  · ${ev.eventKey} 已发会议提醒（不算政策推送）`);
            notified++;
          }
        }
      }
      continue;
    }
    if (!FORCE) {
      // 同类冷却：同一来源（新浪快讯/证监会要闻…）15 分钟内最多推一条。
      // 12:45 与 13:00 连推两条快讯就是这么漏出去的——两条内容完全不同，只靠 eventKey 去重拦不住。
      // 2026-12-18：快讯的冷却键再带上「主体」（证监会/人民银行…），否则 19:15 一条无关快讯
      // 会把 19:04 已判定「该推」的证监会吴清座谈会挡在冷却里（实测就发生了）。
      const cdKey = (ev.sourceName || ev.source || ev.type) + (ev.type === '快讯' ? '|' + (subjectOf(ev.title) || subjectOf(ev.text) || '') : '');
      const lastPushAt = (state.lastBySource || {})[cdKey];
      if (lastPushAt && Date.now() - Date.parse(lastPushAt) < 15 * 60000) {
        log(`  · ${ev.eventKey} 同类冷却（${cdKey} 15 分钟内已推过），本轮不推`);
        continue;
      }
      if (isQuiet(now.mins)) {
        // 同一事件只留一条，重复入队会让次日 08:00 的汇总发两遍
        state.quietQueue = state.quietQueue.filter((q) => q.eventKey !== ev.eventKey);
        state.quietQueue.push({ eventKey: ev.eventKey, text: formatPushWithBrief(ev), at: new Date().toISOString() });
        log(`  · ${ev.eventKey} 夜间静默，已入队等次日 08:00 汇总`);
        continue;
      }
      if (dayCount + pushed >= quotaFor(now.mins)) {
        log(`  · ${ev.eventKey} 今日配额已满（${dayCount + pushed}），跳过`);
        continue;
      }
    }
    const msg = formatPushWithBrief(ev);
    const ok = DRY ? (log(msg), true) : await push(msg, { key: ev.eventKey, grade: ev.scoreGrade || '' });
    if (ok && !DRY) {
      state.sent[ev.eventKey] = { at: now.hhmm, category: ev.category, score: ev.score, band, agg: (ev.aggCount || 0) >= 2 };
      state.lastBySource = state.lastBySource || {};
      state.lastBySource[(ev.sourceName || ev.source || ev.type) + (ev.type === '快讯' ? '|' + (subjectOf(ev.title) || subjectOf(ev.text) || '') : '')] = new Date().toISOString();
      pushed++;
    }
  }

  if (!DRY) {
    state.dayCount[now.iso] = dayCount + pushed;
    for (const k of Object.keys(state.noticeMeetings || {})) if (k.slice(0, 10) < new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)) delete state.noticeMeetings[k];
    // 清理 30 天前的去重键
    const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    for (const k of Object.keys(state.sent)) if (k.slice(0, 10) < cutoff) delete state.sent[k];
    writeFileSync(P('policy-push.json'), JSON.stringify(state, null, 2) + '\n');
  }
  log(`  本轮推送 ${pushed} 条` + (notified ? `（另发会议提醒 ${notified} 条）` : ''));
}

if (path.basename(process.argv[1] || '') === 'policy-watch.mjs') {
  main().catch((e) => {
    console.error('✗ policy-watch 异常：' + (e && e.message));
    process.exitCode = 1;
  });
}
