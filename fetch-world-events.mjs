// 抓取外部事件：新浪财经 7×24 快讯 + 东方财富快讯 → 按关键词归类 → world-events.json
// 用法：node fetch-world-events.mjs            （抓取并增量写入 world-events.json）
//       node fetch-world-events.mjs --debug    （只打印命中结果，不写盘）
//       node fetch-world-events.mjs --sina-pages=10 --em-pages=8
// 分类：海外/地缘、公司业绩、行业热点。自动抓取只做关键词筛选，未人工核实；手工补录放 world-events-manual.json。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'world-events.json');
const MANUAL = join(HERE, 'world-events-manual.json');
const args = process.argv.slice(2);
const DEBUG = args.includes('--debug');
const argNum = (name, dflt) => { const a = args.find((x) => x.startsWith('--' + name + '=')); return a ? Math.max(1, Math.min(30, parseInt(a.split('=')[1], 10) || dflt)) : dflt; };
const SINA_PAGES = argNum('sina-pages', 10);
const EM_PAGES = argNum('em-pages', 8);
const KEEP_DAYS = 120;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const strip = (s) => String(s == null ? '' : s)
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').trim();

async function getJson(url, headers) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

async function fetchSina(pages) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    try {
      const t = await getJson(`https://zhibo.sina.com.cn/api/zhibo/feed?page=${p}&page_size=100&zhibo_id=152&tag_id=0`, { Referer: 'https://finance.sina.com.cn/' });
      const j = JSON.parse(t);
      const list = (j && j.result && j.result.data && j.result.data.feed && j.result.data.feed.list) || [];
      if (!list.length) break;
      for (const it of list) {
        const raw = strip(it.rich_text);
        if (!raw) continue;
        let url = '';
        try { url = (JSON.parse(it.ext || '{}').docurl) || it.docurl || ''; } catch (e) { url = it.docurl || ''; }
        let title = raw, summary = raw, bracket = false;
        const m = raw.match(/^【([^】]{2,80})】\s*([\s\S]*)$/);
        if (m) { title = m[1]; summary = m[2] || m[1]; bracket = true; }
        else {
          const sent = raw.match(/^([^。！？]{4,80})[。！？]?/);
          title = sent ? sent[1] : raw.slice(0, 80);
          summary = raw;
        }
        out.push({ src: 'sina', source: '新浪财经 7×24', time: String(it.create_time || ''), date: String(it.create_time || '').slice(0, 10), title: title.trim(), summary: summary.trim(), url, bracket, raw });
      }
    } catch (e) { console.error(`! 新浪第 ${p} 页失败：${e.message}`); break; }
  }
  return out;
}

async function fetchEastmoney(pages) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    try {
      const t = await getJson(`https://newsapi.eastmoney.com/kuaixun/v1/getlist_102_ajaxResult_50_${p}_.html`, { Referer: 'https://kuaixun.eastmoney.com/' });
      const j = JSON.parse(t.replace(/^var\s+ajaxResult\s*=\s*/, '').replace(/;?\s*$/, ''));
      const list = (j && j.LivesList) || [];
      if (!list.length) break;
      for (const it of list) {
        const title = strip(it.title || it.simtitle || '');
        let summary = strip(it.digest || '');
        if (!title && !summary) continue;
        if (!title) title = summary.replace(/^【([^】]+)】.*/, '$1').slice(0, 60);
        summary = summary.replace(/^【[^】]*】\s*/, '');
        const time = String(it.showtime || it.ordertime || '');
        out.push({ src: 'em', source: '东方财富 快讯', time, date: time.slice(0, 10), title, summary, url: it.url_w || it.url_unique || it.url_m || '', bracket: true, raw: title + ' ' + summary });
      }
    } catch (e) { console.error(`! 东财第 ${p} 页失败：${e.message}`); break; }
  }
  return out;
}

// ---------------- 关键词规则 ----------------
const GEO_ACTOR = /美国|美军|美方|特朗普|白宫|五角大楼|以色列|以军|伊朗|俄罗斯|俄方|俄军|普京|乌克兰|乌军|北约|欧盟|英国|法国|德国|日本|韩国|朝鲜|古巴|委内瑞拉|巴西|墨西哥|加拿大|澳大利亚|印度|巴基斯坦|中东|哈马斯|真主党|胡塞|叙利亚|伊拉克|阿富汗|菲律宾|越南|格陵兰|巴拿马|哥伦比亚|秘鲁|阿根廷|埃及|沙特|卡塔尔|阿联酋|土耳其|波兰|缅甸|泰国|柬埔寨|马来西亚|印尼|新加坡|新西兰|塞尔维亚|科索沃|亚美尼亚|阿塞拜疆|黎巴嫩|约旦|也门|苏丹|尼日尔|马里|刚果|南非/;
const GEO_ACTION = /开火|袭击|遭袭|遇袭|空袭|轰炸|炮击|导弹|火箭弹|无人机|军事行动|出兵|撤军|停火|休战|冲突|战争|交火|宣战|政变|骚乱|暴乱|恐袭|爆炸|枪击|扣押|劫持|封锁|制裁|禁运|加征关税|关税生效|最后通牒|驱逐|断交|核试验|击落|击沉|入侵|占领|地面部队|军事打击|打击/;
const GEO_REACT = /谴责|呼吁|敦促|担忧|声援|批评|抗议|反对|支持|欢迎|违反国际法|提醒|建议|表态|表示|回应|否认|报道|认为|评论|分析|解读|影响|关系|沟通|通话|会谈|会见|访问|计划|将于|不会|拒绝|必须|如果|一旦|是否|为何|能否|称(?!.*(开火|袭击|空袭|击落|击沉|发射|宣布|批准|签署|制裁|打击|出兵|停火))/;
const GEO_SKIP = /行情|涨停|连板|个股|股价|收盘|开盘|A股|港股|美股收盘|ETF|基金|期货|期货市场/;

const COMPANY = /OpenAI|OPENAI|Open AI|奥尔特曼|英伟达|NVIDIA|苹果|特斯拉|微软|谷歌|Alphabet|Meta|亚马逊|AMD|英特尔|Intel|台积电|三星电子|三星|SK海力士|美光|高通|博通|ARM|阿斯麦|ASML|甲骨文|Oracle|Palantir|奈飞|Netflix|Salesforce|Adobe|IBM|戴尔|惠普|思科|德州仪器|应用材料|东京电子|软银|索尼|丰田|大众|奔驰|宝马|波音|空客|礼来|诺和诺德|辉瑞|Moderna|摩根大通|高盛|摩根士丹利|花旗|美银|富国|贝莱德|迪士尼|星巴克|麦当劳|可口可乐|百事|沃尔玛|Costco|阿里巴巴|腾讯|美团|京东|拼多多|百度|小米|比亚迪|宁德时代|华为|中芯国际|寒武纪/;
const EARN = /财报|业绩|营收|净利润|净利|盈利|亏损|利润|收入|毛利|业绩预告|业绩快报|季报|年报|指引|不及预期|低于预期|超预期|落后.*预期|未达.*预期|增长放缓/;
const EARN_SKIP = /研报|评级|目标价|维持.*评级|建议关注|首次覆盖|公告称|异动|涨停|连板|龙虎榜|融资余额/;

const INDUSTRY = /AI|人工智能|大模型|生成式|算力|数据中心|芯片|半导体|光模块|机器人|人形机器人|新能源|光伏|储能|锂电池|固态电池|电动车|智能驾驶|自动驾驶|低空经济|商业航天|卫星|量子计算|量子科技|脑机接口|创新药|生物医药|稳定币|加密货币|比特币|稀土|核聚变|可控核聚变|6G|消费电子|存储芯片|HBM|晶圆|先进封装/;
const HOT_CATALYST = /突破|量产|发布|上线|开源|涨价|提价|降价|扩产|产能|订单|中标|融资|估值|需求|出口|管制|政策|补贴|监管|批准|上市|并购|收购|合作|出货|销量|渗透率|短缺|过剩|景气|增长|放缓|亏损|盈利|营收|利润|业绩|市场份额|渗透|新模型|新一代|芯片/;
const HOT_SKIP = /回应|答复|表示|公司(已|将|目前|是否|相关|开展|业务|营收|占比|旗下)|股份|集团|证券|基金|ETF|指数|盘中|拉升|涨超|跌超|收涨|收跌|涨幅|跌幅|股价|盘前|开盘|收盘|涨停|连板|龙虎榜|主力|北向|研报|评级|目标价|建议关注|看好|策略|分析师|IPO|上市辅导|港股|A股|沪指|深成指|创业板|北交所|新三板|预警|木马|病毒|规模达|产值|同比增长|统计局|日经|韩国综合|恒生|纳斯达克|道指|标普|财报|业绩|净利润|利润|亏损|交易空间|方案|框架协议|战略合作|已规模化|中标|招标|成果发布|技术创新成果/;
// 行业热点只看「行业级」消息：公司名开头 + 发布/上线/投资… 的个股/初创产品消息不计
const SUBJECT_SKIP = /^(?!美国|中国|英国|法国|德国|日本|韩国|欧盟|欧洲|新加坡|泰国|印度|俄罗斯|沙特|阿联酋|全球|国际|国家|市场监管|工信部|发改委|央行|国务院|特朗普|白宫|北约|OpenAI|英伟达|三星|SK海力士|台积电|苹果|特斯拉|微软|谷歌|Meta|亚马逊|AMD|英特尔|高通|博通|阿斯麦|三星电子)[\u4e00-\u9fa5A-Za-z0-9·]{2,10}(将|发布|上线|开源|推出|投资|入股|签署|寻求|拟)/;

const ENT_CANON = [
  ['美国', /美国|美军|美方|特朗普|白宫|五角大楼|华盛顿/g],
  ['俄罗斯', /俄罗斯|俄方|俄军|普京|莫斯科|克里姆林宫/g],
  ['乌克兰', /乌克兰|乌方|乌军|泽连斯基/g],
  ['以色列', /以色列|以军/g],
  ['伊朗', /伊朗|伊军/g],
  ['古巴', /古巴|哈瓦那/g],
  ['委内瑞拉', /委内瑞拉|马杜罗/g],
  ['日本', /日本|日方|高市早苗|东京/g],
  ['韩国', /韩国|韩方|首尔/g],
  ['朝鲜', /朝鲜|平壤/g],
  ['英国', /英国|英方|伦敦/g],
  ['法国', /法国|法方|马克龙/g],
  ['德国', /德国|德方/g],
  ['欧盟', /欧盟|欧洲理事会|冯德莱恩/g],
  ['北约', /北约/g],
  ['中国', /中国|中方|北京|解放军/g],
  ['巴西', /巴西/g],
  ['印度', /印度|印方/g],
  ['巴基斯坦', /巴基斯坦/g],
  ['沙特', /沙特/g],
  ['伊朗', /伊朗/g],
  ['中东', /中东/g],
];
const COMPANY_CANON = ['OpenAI', '英伟达', '苹果', '特斯拉', '微软', '谷歌', 'Meta', '亚马逊', 'AMD', '英特尔', '台积电', '三星', 'SK海力士', '美光', '高通', '博通', 'ARM', '阿斯麦', '甲骨文', 'Palantir', '奈飞', 'Salesforce', 'Adobe', 'IBM', '戴尔', '惠普', '思科', '德州仪器', '应用材料', '东京电子', '软银', '索尼', '丰田', '大众', '奔驰', '宝马', '波音', '空客', '礼来', '诺和诺德', '辉瑞', 'Moderna', '摩根大通', '高盛', '摩根士丹利', '花旗', '美银', '富国', '贝莱德', '迪士尼', '星巴克', '麦当劳', '可口可乐', '百事', '沃尔玛', 'Costco', '阿里巴巴', '腾讯', '美团', '京东', '拼多多', '百度', '小米', '比亚迪', '宁德时代', '华为', '中芯国际', '寒武纪'];

function geoEntities(text) {
  const set = new Set();
  for (const [name, re] of ENT_CANON) { re.lastIndex = 0; if (re.test(text)) set.add(name); }
  return set;
}
function companyOf(text) { if (/openai|open ai/i.test(text)) return 'OpenAI'; return COMPANY_CANON.find((c) => text.includes(c)) || ''; }

function classify(it) {
  const title = it.title || '';
  const text = title + ' ' + (it.summary || '').slice(0, 120);
  // 1) 海外/地缘：标题里同时出现海外主体 + 冲突/行动词；过滤纯表态与行情噪音
  if (GEO_ACTOR.test(title) && GEO_ACTION.test(title) && !GEO_REACT.test(title) && !GEO_SKIP.test(title) && !/^[^，。：]{2,14}：/.test(title)) {
    const ents = geoEntities(title);
    if (ents.size >= 1) {
      const tags = [...ents].slice(0, 4);
      if (/开火|袭击|遭袭|遇袭|空袭|轰炸|炮击|导弹|军事行动|军事打击|出兵|地面部队|入侵|占领/.test(title)) tags.push('军事冲突');
      if (/制裁|禁运|出口管制/.test(title)) tags.push('制裁');
      if (/关税/.test(title)) tags.push('关税');
      if (/停火|休战/.test(title)) tags.push('停火');
      return { type: '海外/地缘', tags: [...new Set(tags)] };
    }
  }
  // 2) 公司业绩：标题含海外/全球大公司 + 业绩/财报/营收词；过滤券商研报与个股异动
  if (EARN.test(title) && COMPANY.test(title) && !EARN_SKIP.test(title)) {
    const co = companyOf(title);
    const tags = [co && co !== 'Open AI' ? co : 'OpenAI'];
    if (/不及预期|低于预期|落后.*预期|未达.*预期|放缓|亏损/.test(title)) tags.push('不及预期');
    else if (/超预期/.test(title)) tags.push('超预期');
    if (/AI|人工智能/.test(text)) tags.push('AI');
    return { type: '公司业绩', tags: [...new Set(tags.filter(Boolean))] };
  }
  // 3) 行业热点：标题含全球热门行业词 + 产业催化词；过滤研报/个股公告
  if (INDUSTRY.test(title) && HOT_CATALYST.test(title) && !EARN_SKIP.test(title) && !HOT_SKIP.test(title) && !SUBJECT_SKIP.test(title) && !/^[^，。：]{2,14}：/.test(title) && !/公告|拟|涨停|连板|减持|增持|质押|回购|中标|A股|沪指|深成指|创业板指|主力资金|北向资金/.test(title)) {
    const tags = [...new Set((title.match(new RegExp(INDUSTRY.source, 'g')) || []).slice(0, 3))];
    return { type: '行业热点', tags };
  }
  return null;
}

function normTitle(s) { return String(s || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase(); }
function bigrams(s) { const t = normTitle(s); const out = new Set(); for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2)); return out; }
function jaccard(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); }
function isSubset(a, b) { if (!a.size || !b.size) return false; for (const x of a) if (!b.has(x)) return false; return true; }
// 地缘冲突的「战区」：去掉美国后剩下的当事方（只有美国时保留美国）；局部的表态/后续报道与主事件同战区即合并
function theater(ents) {
  const s = new Set();
  for (const e of ents) { if (e !== '美国') s.add(e); }
  return s.size ? s : new Set(['美国']);
}
function overlapSize(a, b) { let n = 0; for (const x of a) if (b.has(x)) n++; return n; }

function score(it, cls) {
  let s = 0;
  if (it.bracket) s += 3;
  if (it.src === 'sina') s += 0.5;
  if (/证实|宣布|正式|签署|发布|批准|通过|达成|生效|开火|袭击|遭袭/.test(it.title)) s += 2;
  if (it.title.length >= 10 && it.title.length <= 42) s += 1;
  if (cls.type === '公司业绩' && /不及预期|低于预期|超预期|未达|落后.*预期|财报|业绩|营收/.test(it.title)) s += 1;
  if (cls.type === '海外/地缘' && /美军|特朗普|白宫|外交部|国防部/.test(it.title)) s += 1;
  if (it.url) s += 0.2;
  return s;
}

function dedupe(items) {
  // 1) 同日 + 类型 + 实体/公司/标题相似度聚类：同一簇取分数最高的一条
  const kept = [];
  const sorted = items.slice().sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  for (const it of sorted) {
    if (!it.type) continue;
    let merged = false;
    for (const k of kept) {
      if (k.date !== it.date || k.type !== it.type) continue;
      if (k.url && it.url && k.url === it.url) { merged = true; break; }
      if (k._norm === it._norm) { merged = true; break; }
      if (it.type === '海外/地缘') {
        if (isSubset(it._theater, k._theater) || isSubset(k._theater, it._theater)) { if (it._score > k._score) Object.assign(k, it); merged = true; break; }
      } else if (it.type === '公司业绩') {
        if (it._co && k._co && it._co === k._co) { if (it._score > k._score) Object.assign(k, it); merged = true; break; }
      } else if (it.type === '行业热点') {
        if (jaccard(it._bg, k._bg) >= 0.5) { if (it._score > k._score) Object.assign(k, it); merged = true; break; }
      }
    }
    if (!merged) kept.push(it);
  }
  return kept;
}

function finalize(it, cls) {
  const ents = cls.type === '海外/地缘' ? geoEntities(it.title) : new Set();
  return {
    ...it,
    type: cls.type,
    tags: cls.tags,
    _ents: ents,
    _theater: cls.type === '海外/地缘' ? theater(ents) : new Set(),
    _co: cls.type === '公司业绩' ? companyOf(it.title) : '',
    _bg: bigrams(it.title),
    _norm: normTitle(it.title),
    _score: score(it, cls),
  };
}

async function main() {
  const [sina, em] = await Promise.all([fetchSina(SINA_PAGES), fetchEastmoney(EM_PAGES)]);
  const raw = [...sina, ...em].filter((x) => x.date && x.title);
  const matched = [];
  const countByType = {};
  for (const it of raw) {
    const cls = classify(it); if (!cls) continue;
    countByType[cls.type] = (countByType[cls.type] || 0) + 1;
    matched.push(finalize(it, cls));
  }
  const CAP = { '海外/地缘': 8, '公司业绩': 6, '行业热点': 8 };
  const picked = dedupe(matched);
  const capCount = {};
  const capped = [];
  for (const e of picked.slice().sort((a, b) => (b._score - a._score) || (b.time || '').localeCompare(a.time || ''))) {
    const k = e.date + '|' + e.type;
    capCount[k] = (capCount[k] || 0) + 1;
    if (capCount[k] <= CAP[e.type]) capped.push(e);
  }
  const fresh = capped.map(({ _ents, _theater, _co, _bg, _norm, _score, raw, bracket, ...rest }) => ({ ...rest, origin: 'auto', verified: false }));
  fresh.forEach((e) => { e.id = 'W' + createHash('sha1').update(e.date + '|' + e.time + '|' + normTitle(e.title)).digest('hex').slice(0, 8); });

  // 读已有自动数据（跨天累积）
  let old = [];
  try { const j = JSON.parse(readFileSync(OUT, 'utf8')); old = Array.isArray(j) ? j : (j.events || []); } catch (e) {}
  const byKey = new Map();
  for (const e of old) { if (e && e.date && e.title) byKey.set(e.id || ('W' + createHash('sha1').update(e.date + '|' + e.time + '|' + normTitle(e.title)).digest('hex').slice(0, 8)), e); }
  for (const e of fresh) byKey.set(e.id, e);
  const minDate = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const events = [...byKey.values()].filter((e) => e.date >= minDate).sort((a, b) => (b.time || '').localeCompare(a.time || ''));

  console.log(`抓取 ${sina.length}+${em.length} 条快讯；关键词命中 ${matched.length}；去重后当日新增/保留 ${fresh.length}；累计 ${events.length}`);
  for (const t of ['海外/地缘', '公司业绩', '行业热点']) console.log(`  ${t}: 命中 ${countByType[t] || 0} → 保留 ${fresh.filter((e) => e.type === t).length}`);
  if (DEBUG) {
    for (const t of ['海外/地缘', '公司业绩', '行业热点']) {
      console.log('\n== ' + t + ' ==');
      for (const e of fresh.filter((x) => x.type === t).sort((a, b) => (b.time || '').localeCompare(a.time || ''))) console.log(`  ${e.date.slice(5)} ${e.time.slice(11)} [${e.tags.join(',')}] ${e.title}`);
    }
    return;
  }
  if (!existsSync(MANUAL) && !events.length) throw new Error('没有抓到可用快讯且无已有数据，未写盘');
  writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), sources: ['新浪财经 7×24', '东方财富 快讯'], events }, null, 1));
  console.log('写入 world-events.json:', events.length, '条');
}

main().catch((e) => { console.error('fetch-world-events 失败:', e.message); process.exit(1); });
