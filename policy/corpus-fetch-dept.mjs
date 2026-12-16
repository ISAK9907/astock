/**
 * corpus-fetch-dept.mjs —— 抓部委（L3）与交易所（L4）的官方新闻列表，补上「配套件数」这张牌
 *
 * 为什么需要它（用户 2026-11-27 的真实教训）：
 *   那天只看到一条国常会通稿，不知道同时还有没有别的动作，于是没重视。
 *   判断一次会议「有没有牙」，关键不是通稿里出现几次"资本市场"，
 *   而是**同一天监管层/交易所还发了什么**——那是"配套件"，是政策有没有落地执行层的直接证据。
 *   只靠 gov.cn 一层，配套件数最多 2，等于没法用。
 *
 * 实测可达性（2026-11-27 探，别重复踩）：
 *   ✅ PBC  静态列表，href 含 2026112718161199485（8 位日期在 id 前 8 位）
 *   ✅ MOF  静态列表，href ./202611/t20261127_4005566.htm
 *   ✅ NDRC 静态列表，href ./202611/t20261126_1409082.html
 *   ✅ STATS 静态列表，href ./202611/t20261123_1965935.html
 *   ✅ SSE  静态列表，href /aboutus/mediacenter/hotandd/c/c_20261123_10838703.shtml
 *   ✅ SAFE 静态列表，href /safe/2026/1127/28178.html，日期在 URL 里
 *   ✅ CSRC 两步走（2026-11-28 攻破，见下）
 *   ❌ SZSE 列表页返回的是 EJS 模板（href="<%=item.docpuburl%>"），ShowReport CATALOGID 未探到
 *
 * CSRC 怎么攻破的（这条最费劲，记下来）：
 *   列表页 /csrc/c100028/common_xq_list.shtml 是 JS 渲染，HTML 里 0 条文章链接。
 *   /csrc/xhtml/js/common_list.js 里写的是
 *       var channelid = GetQueryString('channelid');
 *       $.ajax({ url: '/searchList/' + channelid + '?_isAgg=true&_isJson=true&_pageSize=..&_template=index&...' })
 *   —— 但列表页 URL 本身不带 ?channelid=，所以直接猜 c100028 一律 total:0。
 *   真正的 channelid 是 32 位 hex，藏在同一个 js 里另一个函数 rendChannel() 用的接口：
 *       GET /getLocalList?channelCode=c100028
 *       → {"code":200,"results":{"channelLevel":[{channelId:"d3f6...",channelCode:"c100026",...},
 *                                              {channelId:"a1a078...",channelCode:"c100028",channelName:"证监会要闻"}]}}
 *   取最后一层的 channelId，再打 /searchList/<channelId>?_isAgg=true&_isJson=true&_pageSize=50
 *   &_template=index&_rangeTimeGte=&_channelName=&page=1 —— 通了，还直接带 contentHtml 全文和
 *   publishedTimeStr（精确到秒，能判断收盘前/后），比抓正文页省一半请求。
 *
 * 用法：
 *   node corpus-fetch-dept.mjs                 # 抓各站首屏，只留最近 30 天
 *   node corpus-fetch-dept.mjs --days 7        # 只留最近 7 天
 *   node corpus-fetch-dept.mjs --pages 2       # 翻 2 页
 *   node corpus-fetch-dept.mjs --no-body       # 只存标题+日期（配套件数够用，快很多）
 *   node corpus-fetch-dept.mjs --probe         # 只报每站能认出多少条，不写盘
 *   node corpus-fetch-dept.mjs --stat 2026-11-27   # 报某天各站发了多少条（配套件数）
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const OUT = path.join(HERE, 'dept-corpus.jsonl');
const META = path.join(HERE, 'dept-meta.json');
const TAX = JSON.parse(readFileSync(path.join(HERE, 'corpus-taxonomy.json'), 'utf8'));

const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const DAYS = Number(arg('days', 30));
const PAGES = Number(arg('pages', 1));
const NO_BODY = argv.includes('--no-body');
const PROBE = argv.includes('--probe');
const STAT_DATE = arg('stat', null);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const LEVEL_NAME = Object.fromEntries(TAX.levels.map((l) => [l.id, l.name]));

// ---- 源清单：pageFn(p) 给出第 p 页地址 ----
const SOURCES = [
  {
    code: 'PBC', name: '中国人民银行', level: 'L3', referer: 'http://www.pbc.gov.cn/',
    pageFn: (p) => (p === 1
      ? 'http://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index.html'
      : `http://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index_${p - 1}.html`),
  },
  {
    code: 'MOF', name: '财政部', level: 'L3', referer: 'https://www.mof.gov.cn/zhengwuxinxi/caizhengxinwen/',
    pageFn: (p) => (p === 1
      ? 'https://www.mof.gov.cn/zhengwuxinxi/caizhengxinwen/'
      : `https://www.mof.gov.cn/zhengwuxinxi/caizhengxinwen/index_${p - 1}.htm`),
  },
  {
    code: 'NDRC', name: '国家发展改革委', level: 'L3', referer: 'https://www.ndrc.gov.cn/xwdt/xwfb/',
    pageFn: (p) => (p === 1
      ? 'https://www.ndrc.gov.cn/xwdt/xwfb/'
      : `https://www.ndrc.gov.cn/xwdt/xwfb/index_${p - 1}.html`),
  },
  {
    code: 'STATS', name: '国家统计局', level: 'L3', referer: 'https://www.stats.gov.cn/sj/zxfb/',
    pageFn: (p) => (p === 1
      ? 'https://www.stats.gov.cn/sj/zxfb/'
      : `https://www.stats.gov.cn/sj/zxfb/index_${p - 1}.html`),
  },
  {
    code: 'SSE', name: '上海证券交易所', level: 'L4', referer: 'http://www.sse.com.cn/aboutus/mediacenter/hotandd/',
    pageFn: (p) => (p === 1
      ? 'http://www.sse.com.cn/aboutus/mediacenter/hotandd/'
      : `http://www.sse.com.cn/aboutus/mediacenter/hotandd/index_${p - 1}.shtml`),
  },
  {
    code: 'SAFE', name: '国家外汇管理局', level: 'L3', referer: 'https://www.safe.gov.cn/safe/whxw/index.html',
    // 分页从 index_2.html 起（实测 index_1.html 是 404，别写 p-1）
    pageFn: (p) => (p === 1
      ? 'https://www.safe.gov.cn/safe/whxw/index.html'
      : `https://www.safe.gov.cn/safe/whxw/index_${p}.html`),
  },
];

// ---- 证监会：走 JSON 接口（见文件头「CSRC 怎么攻破的」）----
// 只要两个栏目就够：
//   c100028 证监会要闻 —— 答记者问/规定征求意见/决定/党委会传达，配套件主要在这儿
//   c100029 新闻发布会 —— 发布会实录，偶尔有实质表态
// c100027 时政要闻 基本是转 gov.cn，会和主库重复，不收。
// 注意 level：证监会是**部委级监管机构 = L3**，不是 L4（L4 是上交所/深交所这类自律组织）。
// 一开始写错了 L4，会让「配套件」按层级加权时低估证监会——而证监会恰恰是资本市场这一层
// 最可能出配套动作的机构，绝不能低估。
const CSRC_CHANNELS = [
  { code: 'c100028', name: '证监会要闻', level: 'L3' },
  { code: 'c100029', name: '新闻发布会', level: 'L3' },
];
const CSRC_REF = 'http://www.csrc.gov.cn/csrc/c100028/common_xq_list.shtml';

async function jget(url, referer) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      headers: {
        'User-Agent': UA, Referer: referer || CSRC_REF, 'Accept-Language': 'zh-CN,zh;q=0.9',
        Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest',
      },
    });
    if (!r.ok) return { ok: false, status: r.status, json: null };
    return { ok: true, status: r.status, json: await r.json() };
  } catch (e) {
    return { ok: false, status: 0, json: null, err: String(e.message || e).slice(0, 60) };
  } finally {
    clearTimeout(t);
  }
}

/** 栏目号 c100028 → 32 位 channelId（拿不到返回 null，接口若改版这里会先炸，方便定位） */
export async function csrcChannelId(code) {
  const r = await jget(`http://www.csrc.gov.cn/getLocalList?channelCode=${code}`);
  const lv = r.json?.results?.channelLevel;
  if (!Array.isArray(lv) || !lv.length) return null;
  const hit = lv.find((l) => l.channelCode === code) || lv[lv.length - 1];
  return hit?.channelId || null;
}

/** 把 searchList 的一条 result 归一成 {href,title,date,time,text,chars} */
export function csrcRow(it) {
  const url = String(it.url || '').trim();
  if (!url) return null;
  const href = url.startsWith('//') ? 'https:' + url : url;
  const title = String(it.title || it.subTitle || '').trim();
  const pts = String(it.publishedTimeStr || '');
  const date = /^\d{4}-\d{2}-\d{2}/.test(pts) ? pts.slice(0, 10) : null;
  if (!title || !date) return null;
  // contentHtml 是正文 HTML，复用 extractBody 抽纯文本；没有就退 memo（导语，通常 100 字）
  const html = String(it.contentHtml || '');
  const b = html ? extractBody(html) : { text: String(it.memo || '').trim(), chars: 0 };
  const chars = b.chars || (b.text.match(/[\u4e00-\u9fa5]/g) || []).length;
  return { href, title, date, time: pts.slice(11, 16) || null, text: b.text, chars };
}

// ---- 网络 ----
async function fetchText(url, referer) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      headers: { 'User-Agent': UA, Referer: referer || '', 'Accept-Language': 'zh-CN,zh;q=0.9' },
    });
    if (!r.ok) return { ok: false, status: r.status, text: '' };
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || '';
    const head = buf.slice(0, 1200).toString('latin1');
    const text = /gbk|gb2312/i.test(ct) || /charset=["']?(gbk|gb2312)/i.test(head)
      ? new TextDecoder('gbk').decode(buf)
      : buf.toString('utf8');
    return { ok: true, status: r.status, text };
  } catch (e) {
    return { ok: false, status: 0, text: '', err: String(e.message || e).slice(0, 60) };
  } finally {
    clearTimeout(t);
  }
}

// ---- 从 URL 里抠日期（六个站实测都能抠出来，不必依赖页面上的日期元素）----
export function dateFromUrl(href) {
  // /safe/2026/1127/28178.html
  let m = href.match(/\/(20\d{2})\/(\d{2})(\d{2})\//);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // t20261127_xxx / c_20261123_xxx / 2026112718161199485
  m = href.match(/(20\d{2})(\d{2})(\d{2})/);
  if (m) {
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return null;
}

const NAV_WORDS = /^(首页|上一页|下一页|尾页|更多|返回|登录|注册|English|简体|繁体|无障碍|网站地图|联系我们|关于我们|版权声明|主办单位)/;

/** 从列表页里抽 {href,title,date}，通用做法：扫所有 <a>，用 URL 里的日期当锚点 */
export function parseList(html, baseUrl) {
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi)) {
    const attrs = m[1] || '';
    const hrefM = attrs.match(/href\s*=\s*["']([^"']+)["']/i);
    if (!hrefM) continue;
    const href = hrefM[1].trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript')) continue;
    const date = dateFromUrl(href);
    if (!date) continue;
    // 标题优先级：title 属性 > 内层文本
    const titleAttr = (attrs.match(/title\s*=\s*["']([^"']{4,120})["']/i) || [])[1];
    const inner = m[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    const title = (titleAttr || inner || '').trim();
    if (!title || title.length < 5) continue;
    if (NAV_WORDS.test(title)) continue;
    if (!/[\u4e00-\u9fa5]{4}/.test(title)) continue;
    let abs;
    try { abs = new URL(href, baseUrl).href; } catch { continue; }
    if (abs.includes('templateresource') || /\.(css|js|ico|png|jpg)$/i.test(abs)) continue;
    if (seen.has(abs)) continue;
    seen.add(abs);
    out.push({ href: abs, title, date });
  }
  return out;
}

const FOOT_CUT = /【?(打印本页|关闭窗口|扫一扫在手机打开当前页|分享到|责任编辑|相关附件|网站声明|版权所有)】?/;

/** 正文抽取：<p> 聚合优先，不足 120 中文字再退回整页 strip */
export function extractBody(html) {
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const strip = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const cjk = (s) => (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  const ps = [...clean.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => strip(m[1])).filter((s) => cjk(s) >= 8);
  let text = ps.join('\n');
  if (cjk(text) < 120) {
    const bodyM = clean.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
    text = strip(bodyM ? bodyM[1] : clean);
  }
  const cut = text.search(FOOT_CUT);
  if (cut > 200) text = text.slice(0, cut);
  return { text: text.replace(/\n{2,}/g, '\n').trim(), chars: cjk(text) };
}

// ---- 关键词打标（与 corpus-tag 同口径，但这里只算 kw 不做经济判定）----
const hits = (t, list) => list.filter((w) => t.includes(w));
function tagKw(text) {
  const kw = {};
  for (const [layer, list] of Object.entries(TAX.keywordLayers)) {
    if (layer === '_readme' || layer === 'noise') continue;
    const h = hits(text, list);
    if (h.length) kw[layer] = h;
  }
  return kw;
}

// ---- 配套件分类（2026-11-28 定，四个档，优先级从高到低）----
// 这个分类是整套「配套件数」的核心口径，改之前先看下面的 11-06 / 11-27 实测对照。
//
// FOLLOWUP 贯彻类 —— 执行层当天开会**传达**上级会议精神。**最强信号**：
//   它证明的不是"发了份文件"，而是"最高层开了会，执行层当天就接了指令"。
//   RULE 可能是巧合（部委规章有自己的节奏，11-09 那天 4 条规则类市场毫无反应），
//   FOLLOWUP 几乎不可能是巧合——没人会无缘无故开党委会传达一个不重要的会。
//
// 判据必须收得很紧，只认"传达"这个动作 + 标题里就写着：
//   ① 证监会 2026-11-27「中国证监会传达学习贯彻国务院常务会议精神」✓
//   ② 证监会 2026-10-30「中国证监会党委传达贯彻党的二十届五中全会精神」✓
//   ③ 财政部某监管局「认真贯彻落实财政科学管理试点座谈会精神」✗ —— 没"传达"，是内部工作报道
//   ④ 证监会「召开树立和践行正确政绩观学习教育总结会议」✗ —— 没"传达"
// 第一版把 ③④ 都算成贯彻类（8 条里 6 条是噪声），所以改成只看标题 + 必须有"传达"。
// 正文首句不参与判定：正文里到处都有"贯彻落实"，一放进来就全是误报。
const RE_FOLLOWUP = /(传达学习|传达贯彻|学习贯彻)[^。；]{0,16}精神/;
const RE_RULE = /(办法|规定|通知|意见|指引|规则|条例|细则|公告|决定|答记者问)/;
const RE_DATA = /(公布|数据|统计|指数|报告|运行情况)/;

export function kindOf(title, text = '') {
  if (RE_FOLLOWUP.test(title)) return '贯彻类';
  if (RE_RULE.test(title)) return '规则类';
  if (RE_DATA.test(title)) return '数据发布类';
  return '其他';
}

// ---- 主流程 ----
// 包成 main() 是为了让别的脚本能 import kindOf / csrcChannelId 等纯函数而不触发抓取
// （不加守卫时 import 一次就会跑一遍全站抓取，踩过一次）
async function main() {
const existing = existsSync(OUT)
  ? readFileSync(OUT, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : [];
const seenUrls = new Set(existing.map((r) => r.url));

if (STAT_DATE) {
  // 某天的配套件数。
  // 只看条数没用——例行数据发布（外汇局每月公布储备/收支）会把所有日子都填满。
  // 真正有信息的是「规则类」：办法/规定/通知/意见/指引/规则/条例/细则/公告。
  const RULE = RE_RULE;
  const DATA = RE_DATA;
  const day = existing.filter((r) => r.date === STAT_DATE);
  const kind = (r) => kindOf(r.title, r.text || '');
  const rel = (r) => {
    const k = r.kw || {};
    return [...(k.market || []), ...(k.tool || []), ...(k.regulator || [])];
  };
  const bySrc = {};
  for (const r of day) (bySrc[r.sourceName] ||= []).push(r);
  const of = (k) => day.filter((r) => kind(r) === k);
  const related = day.filter((r) => rel(r).length);
  console.log(`\n${STAT_DATE} 官方发文 ${day.length} 条（本地 ${existing.length} 条记录）`);
  // 贯彻类是最强信号，单独排在最前面，不混在"规则类"里
  console.log(`  ★★ 贯彻类 ${of('贯彻类').length} 条（执行层当天开会传达会议精神，最强信号）`);
  console.log(`  ★  规则类 ${of('规则类').length} 条、命中金融关键词 ${related.length} 条`);
  console.log(`  例行数据发布 ${of('数据发布类').length} 条（这类不带信息，别数它）`);
  for (const [n, arr] of Object.entries(bySrc)) {
    console.log(`\n  ${n}（${arr[0].level}）${arr.length} 条`);
    for (const r of arr) {
      const tag = kind(r);
      const rl = rel(r);
      // time 只有证监会接口给；收盘 15:00 是判断"对当天有没有解释力"的分界线
      const when = r.time ? ` ${r.time}${r.time > '15:00' ? '（收盘后）' : ''}` : '';
      const mark = tag === '贯彻类' ? '★★' : tag === '规则类' ? '★ ' : '  ';
      console.log(`    ${mark}[${tag}]${when} ${r.title}${rl.length ? `  ⟨${rl.slice(0, 4).join('、')}⟩` : ''}`);
    }
  }
  if (!day.length) console.log('  （这天没有任何记录；要么真没发，要么还没抓过这天）');
  process.exitCode = 0;
} else {
  const cutoff = new Date(Date.now() + 8 * 3600e3 - DAYS * 864e5).toISOString().slice(0, 10);
  const added = [];
  console.log(`抓各站列表（留最近 ${DAYS} 天，从 ${cutoff} 起，每站 ${PAGES} 页）\n`);
  for (const s of SOURCES) {
    for (let p = 1; p <= PAGES; p++) {
      const url = s.pageFn(p);
      const r = await fetchText(url, s.referer);
      if (!r.ok) { console.log(`  ✗ ${s.code} 第${p}页 ${r.status} ${r.err || ''}`); break; }
      const items = parseList(r.text, url);
      const keep = items.filter((it) => it.date >= cutoff);
      console.log(`  ${s.code.padEnd(6)} 第${p}页 认出 ${String(items.length).padStart(3)} 条，${cutoff} 之后 ${String(keep.length).padStart(2)} 条  ${items[0] ? '最新 ' + items[0].date : ''}`);
      for (const it of keep) {
        if (seenUrls.has(it.href)) continue;
        seenUrls.add(it.href);
        added.push({ ...it, source: s.code, sourceName: s.name, level: s.level, referer: s.referer });
      }
      if (items.length && items[items.length - 1].date < cutoff) break; // 已翻到更早的，不用继续
    }
  }

  // ---- 证监会：JSON 接口，一次拿 50 条 + 全文 ----
  for (const ch of CSRC_CHANNELS) {
    const cid = await csrcChannelId(ch.code);
    if (!cid) { console.log(`  ✗ CSRC ${ch.name} 取不到 channelId（接口可能改版）`); continue; }
    let got = 0, keepN = 0;
    for (let p = 1; p <= PAGES; p++) {
      const r = await jget(`http://www.csrc.gov.cn/searchList/${cid}?_isAgg=true&_isJson=true&_pageSize=50&_template=index&_rangeTimeGte=&_channelName=&page=${p}`);
      const res = r.json?.data?.results;
      if (!Array.isArray(res) || !res.length) { if (p === 1) console.log(`  ✗ CSRC ${ch.name} 第1页空（${r.status}）`); break; }
      got += res.length;
      let oldest = null;
      for (const it of res) {
        const row = csrcRow(it);
        if (!row) continue;
        oldest = row.date;
        if (row.date < cutoff) continue;
        if (seenUrls.has(row.href)) continue;
        seenUrls.add(row.href);
        keepN++;
        // preText：正文已在 JSON 里拿到，主循环不再重复请求正文页
        added.push({ ...row, source: 'CSRC', sourceName: `证监会·${ch.name}`, level: ch.level, referer: CSRC_REF, preText: true });
      }
      if (oldest && oldest < cutoff) break;
    }
    console.log(`  CSRC   ${ch.name.padEnd(6)} 拿 ${String(got).padStart(3)} 条，${cutoff} 之后新增 ${String(keepN).padStart(2)} 条`);
  }

  // 抓正文（证监会那批已经带全文，跳过）
  let bodyOk = 0;
  if (!NO_BODY) {
    for (const it of added) {
      if (it.preText) { if (it.chars >= 60) bodyOk++; continue; }
      const r = await fetchText(it.href, it.referer);
      if (!r.ok) { it.text = ''; it.chars = 0; continue; }
      const b = extractBody(r.text);
      it.text = b.text;
      it.chars = b.chars;
      if (b.chars >= 60) bodyOk++;
    }
  }

  const rows = added.map((it) => ({
    url: it.href,
    date: it.date,
    time: it.time || null, // 只有证监会接口给到秒级时间，能判断收盘前/后
    source: it.source,
    sourceName: it.sourceName,
    level: it.level,
    title: it.title,
    kind: kindOf(it.title, it.text || ''), // 贯彻类/规则类/数据发布类/其他，写盘时定好，下游别重算
    text: it.text || '',
    chars: it.chars || 0,
    kw: it.text ? tagKw(it.text) : {},
    fetchedAt: new Date().toISOString(),
  }));

  console.log(`\n新增 ${rows.length} 条（正文成功 ${bodyOk} 条）`);
  if (PROBE) {
    console.log('--probe 模式，不写盘');
  } else if (rows.length) {
    appendFileSync(OUT, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const all = [...existing, ...rows];
    const byDate = {};
    for (const r of all) byDate[r.date] = (byDate[r.date] || 0) + 1;
    const bySrc = {};
    for (const r of all) bySrc[r.sourceName] = (bySrc[r.sourceName] || 0) + 1;
    writeFileSync(META, JSON.stringify({
      lastRunAt: new Date().toISOString(),
      total: all.length,
      bySource: bySrc,
      byLevel: all.reduce((a, r) => ((a[r.level] = (a[r.level] || 0) + 1), a), {}),
      earliest: all.reduce((m, r) => (m && m < r.date ? m : r.date), null),
      latest: all.reduce((m, r) => (m && m > r.date ? m : r.date), null),
      lastRunAdded: rows.length,
      blocked: { SZSE: '列表页是 EJS 模板，ShowReport CATALOGID 未探到' },
      csrcChannels: CSRC_CHANNELS.map((c) => c.name),
    }, null, 2));
    console.log(`✓ 已追加 ${OUT}，共 ${all.length} 条`);
  } else {
    console.log('没有新增（都是已抓过的）');
  }
}
}

if (path.basename(process.argv[1] || '') === 'corpus-fetch-dept.mjs') await main();
