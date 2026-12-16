/**
 * corpus-fetch.mjs —— 会议通稿语料采集（Step 0）
 *
 * 为什么要它（用户 2026-11-27 原话）：
 *   「样本的选取方案，太少了，至少得搜集历年官方的发言遣词造句的习惯，
 *     文章关键字重点词的出现频率影响等」
 * → 要判断「这次会议的说法重不重」，得先有历年同类会议的原文可比。
 *
 * 数据来源（2026-11-27 实测过哪些能用、哪些不能用，别重复踩）：
 *   ✅ 滚动要闻列表 JSON：https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json
 *      字段 {TITLE, SUB_TITLE, URL, DOCRELPUBTIME}，约 400 条，**只覆盖最近 3 周左右**
 *   ✅ 正文页：https://www.gov.cn/yaowen/liebiao/YYYYMM/content_<id>.htm
 *      正文在 <div class="pages_content">；页面时间戳（新华社电头）在正文开头
 *   ❌ gov.cn 搜索 API（sousuo.www.gov.cn）只收政策文件/公报，收不到会议通稿
 *   ❌ /yaowen/liebiao/ 月归档页、栏目页、sitemap、RSS 全部 404/403
 *   ❌ 新华网搜索 API 403、人民网搜索是 SPA 壳
 *   → 结论：**历史只能靠枚举 content_id**（id 随时间单调递增，约 100 个/天）。
 *     滚动 JSON 每天跑一次即可持续积累；历史回填用 --scan 按月份区间枚举。
 *
 * 用法：
 *   node corpus-fetch.mjs                    # 抓滚动窗口（最近 3 周），日常用
 *   node corpus-fetch.mjs --scan 2026-10-01:2026-10-31   # 枚举某区间的 id（历史回填）
 *   node corpus-fetch.mjs --dry              # 只打印匹配到的标题，不写盘、不抓正文
 *   node corpus-fetch.mjs --probe 20         # 只枚举 20 个 id，测速/验证用
 *
 * 输出：
 *   corpus.jsonl  每行 {url, date, type, title, text, chars, fetchedAt}
 *   corpus-meta.json  最近一次运行的统计（覆盖范围、命中数、失败数）
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const CORPUS = path.join(HERE, 'corpus.jsonl');
const META = path.join(HERE, 'corpus-meta.json');
const LIST_JSON = 'https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const HDR = { 'User-Agent': UA, Referer: 'https://www.gov.cn/', 'Accept-Language': 'zh-CN,zh;q=0.9' };

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const SCAN = (() => {
  const i = argv.indexOf('--scan');
  if (i < 0) return null;
  const v = argv[i + 1] || '';
  const [from, to] = v.split(':');
  return { from, to: to || from };
})();
const PROBE = (() => {
  const i = argv.indexOf('--probe');
  return i < 0 ? null : Number(argv[i + 1] || 20);
})();
// —— 显式 id 区间模式（历史回填用：先定好某个目录的 id 范围，再整段扫）——
//   node corpus-fetch.mjs --ym 202610 --ids 7081000:7086000
const FORCE_YM = (() => { const i = argv.indexOf('--ym'); return i < 0 ? null : argv[i + 1]; })();
const IDS = (() => {
  const i = argv.indexOf('--ids');
  if (i < 0) return null;
  const [a, b] = (argv[i + 1] || '').split(':').map(Number);
  return Number.isFinite(a) && Number.isFinite(b) ? { from: a, to: b } : null;
})();

// ---- 标题判定：只收「会议通稿」，不收会议预告/解读/评论 ----
// 通稿的标志：标题本身就是会议名，且通常带主持人（李强主持召开…）或「举行/召开」。
const MEETING = [
  // 中央全会（公报）—— 层级最高，定五年规划/重大改革，必须收。
  // 2026-10-30 二十届五中全会公报原来漏掉了：它不在下面五类里，标题也不含「召开会议」，
  // 结果「10-30 有 4 个部委当天传达」这个最好的对照样本在语料里查不到会议本身。
  { type: '中央全会', re: /^中国共产党第.{1,6}届中央委员会第.{1,3}次全体会议(公报|在京举行)/ },
  // 同一场会，gov.cn 的标题写法随年份变：2017 前是「中共中央政治局召开会议…」，
  // 2018 后改成「习近平主持中共中央政治局会议…」。只认前者会把 2019/2020/2021 的
  // 政治局会议全部漏掉（实测 6 条被误判为「不是会议通稿」）。
  // 政治局常委会（如 2026-01-08 听取人大/国务院/政协/两高党组工作汇报）—— 必须排在「政治局会议」
  // 之前，否则会被下面那条 `^中共中央政治局.{0,10}会议` 误吞成政治局会议。
  { type: '政治局常委会', re: /^中共中央政治局常务委员会召开会议/ },
  { type: '政治局会议', re: /^(?:习近平主持)?(?:中共中央|中央)政治局(?:召开)?会议|^中共中央政治局.{0,10}会议/ },
  { type: '国常会', re: /^(?:李强|李克强|温家宝)主持召开国务院常务会议|^国务院常务会议/ },
  { type: '中央经济工作会议', re: /^中央经济工作会议在北京举行/ },
  { type: '中央金融工作会议', re: /^中央金融工作会议.{0,6}(举行|召开)/ },
  { type: '政治局集体学习', re: /^中共中央政治局.{0,6}集体学习/ },
  // 以下四类是「同样能定调、但标题不带『召开会议』」的会，原来全部漏掉：
  // 中央财经委（总书记主持，议题直指统一大市场/海洋经济）、中央城市工作会议（十年一次）、
  // 经济形势专家和企业家座谈会（总理主持，季度 GDP 后开）、政府工作报告（增速目标就在里面）。
  { type: '中央财经委', re: /^习近平主持召开中央财经委员会第.{1,3}次会议/ },
  { type: '中央城市工作会议', re: /^中央城市工作会议在北京举行/ },
  { type: '座谈会', re: /^李强主持召开经济形势专家和企业家座谈会/ },
  { type: '政府工作报告', re: /^李强在政府工作报告中/ },
  { type: '民企座谈会', re: /^习近平在民营企业座谈会上/ },
  { type: '发改工作会议', re: /^全国发展和改革工作会议在京召开/ },
];
// 明确排除：视频版（同一篇的重复）、解读、社会各界反响
const EXCLUDE = /^【视频】|解读|反响|学习贯彻.{0,8}会议精神|评论/;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const r1 = (x) => Math.round(x * 10) / 10;

async function jget(url, asJson = true, timeoutMs = 15000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: HDR, signal: ac.signal });
    if (!r.ok) return { err: `HTTP ${r.status}`, status: r.status };
    const txt = await r.text();
    if (asJson) { try { return { json: JSON.parse(txt) }; } catch { return { err: 'JSON 解析失败' }; } }
    return { text: txt };
  } catch (e) {
    return { err: e.name === 'AbortError' ? '超时' : String(e.message || e).slice(0, 60) };
  } finally {
    clearTimeout(t);
  }
}

/**
 * 从正文页抽正文。必须限定到正文容器 —— 整页 strip 会把页头（标题+导航+无障碍链接）
 * 粘成一个大句，导致锚点句检测和 4-gram 全部失真（2026-11-27 实测踩过）。
 */
export function extractBody(html) {
  const start = html.search(/<div[^>]*class="[^"]*pages_content[^"]*"/i);
  if (start < 0) return { text: '', ok: false };
  // 从容器起点做 div 深度扫描，找到配对的闭合
  let i = start, depth = 0, end = -1;
  const tagRe = /<(\/?)div\b[^>]*>/gi;
  tagRe.lastIndex = start;
  let m;
  while ((m = tagRe.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) { end = m.index + m[0].length; break; }
  }
  const raw = html.slice(start, end > 0 ? end : undefined);

  let text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();

  // 去掉常见的页尾噪声（否则 4-gram 里全是「扫一扫在手机打开当前页」）
  text = text.split(/扫一扫在手机打开当前页/)[0].trim();
  return { text, ok: text.length > 100 };
}

/** 标题里的会议类型 */
export function meetingType(title) {
  const t = String(title || '').trim();
  if (EXCLUDE.test(t)) return null;
  for (const m of MEETING) if (m.re.test(t)) return m.type;
  return null;
}

/**
 * 从页面推出通稿日期。**不能取「全页第一个日期」**——2024 年的老模板页里
 * 有固定出现的 2025-03-02 之类（实测 75 篇里 20 篇被它带错，全部集中到
 * 几个固定值上），会把演化链整体错位。
 *
 * 正确来源（按优先级）：
 *   1. 电头「新华社北京3月22日电」——只有月日没有年份，年份用 URL 目录补；
 *      目录与电头跨年时（目录 202401 + 电头 12月）要往前推一年
 *   2. 正文容器内第一个「20XX年X月X日」
 *   3. 目录年月 + 15 号（兜底，日志里会带 ~ 标记提示不可信）
 */
export function dateFromHtml(html, ym) {
  const y = Number(String(ym).slice(0, 4));
  const mo = Number(String(ym).slice(4, 6));

  const el = String(html).match(/新华社\s*北京\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*电/);
  if (el) {
    const em = Number(el[1]), ed = Number(el[2]);
    let year = y;
    if (em > mo + 1) year = y - 1;      // 目录 202401，电头 12 月 → 2023
    else if (em < mo - 1) year = y + 1; // 目录 202412，电头 1 月 → 2025
    if (em >= 1 && em <= 12 && ed >= 1 && ed <= 31) {
      return `${year}-${pad(em)}-${pad(ed)}`;
    }
  }

  const { text } = extractBody(html);
  const bd = text.match(/(20\d{2})年(\d{1,2})月(\d{1,2})日/);
  if (bd) return `${bd[1]}-${pad(Number(bd[2]))}-${pad(Number(bd[3]))}`;

  return Number.isFinite(y) && Number.isFinite(mo) ? `~${y}-${pad(mo)}-15` : '';
}

/**
 * 发布时刻（精确到分钟）。gov.cn 每页都带
 *   <meta name="firstpublishedtime" content="2026-11-27-12:25:00">
 * 这是唯一可信的时点来源：地方转载页会差 20~30 分钟，正文电头只到「日」。
 * 拿到它才能回答「通稿是盘中还是盘后发的」——这决定了当天那根 K 线算不算反应。
 */
export function pubFromHtml(html) {
  const m = String(html).match(/firstpublishedtime"?\s+content="(20\d{2})-(\d{2})-(\d{2})-(\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : '';
}

function readCorpus() {
  if (!existsSync(CORPUS)) return [];
  return readFileSync(CORPUS, 'utf8').trim().split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

const seenUrls = new Set(readCorpus().map((r) => r.url));

/** 抓滚动列表，返回候选 { url, title, date } */
async function fromRolling() {
  const r = await jget(LIST_JSON);
  if (r.err) { console.log(`✗ 滚动列表抓取失败：${r.err}`); return { cands: [], anchor: null }; }
  const j = r.json;
  if (!Array.isArray(j)) { console.log('✗ 滚动列表结构变了（不是数组）'); return { cands: [], anchor: null }; }
  const cands = [];
  let anchor = null;
  for (const it of j) {
    const url = it.URL, title = it.TITLE, date = it.DOCRELPUBTIME;
    if (!url || !title) continue;
    const id = Number((url.match(/content_(\d+)\.htm/) || [])[1]);
    if (Number.isFinite(id) && date && !anchor) anchor = { id, date };
    const type = meetingType(title);
    if (type) cands.push({ url, title, date, type });
  }
  console.log(`滚动列表 ${j.length} 条，命中会议通稿 ${cands.length} 条`);
  return { cands, anchor };
}

/**
 * 枚举模式：按日期区间推算 id 区间再逐个试探。
 * id 随时间单调递增约 100 个/天，这里用滚动列表里最新的 (id, date) 当锚点外推。
 */
async function fromScan(fromIso, toIso, anchor) {
  if (!anchor) { console.log('✗ 没有锚点（滚动列表拿不到 id/日期），无法枚举'); return []; }
  const dayDiff = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 864e5);

  // 用「锚点那天」估算 id/天：再找一个更早的锚点做差值
  const rate = 100;                       // 实测 2026-11：7087510-7085401=2109，跨 21 天
  const padIds = 400;
  const idFrom = Math.max(1, anchor.id + dayDiff(fromIso, anchor.date) * rate - padIds);
  const idTo = anchor.id + dayDiff(toIso, anchor.date) * rate + padIds;
  console.log(`枚举 ${fromIso} → ${toIso}：id ${idFrom}…${idTo}（${idTo - idFrom} 个，按 ${rate}/天估算）`);
  return scanRange(idFrom, idTo, (id) => yyyymm(id, anchor));
}

/**
 * 扫一个 id 区间，返回命中的会议通稿。
 * ymFn(id) 决定去哪个月份目录取（猜错就是 404，靠相邻月份的扫描窗口重叠来自愈）。
 */
async function scanRange(idFrom, idTo, ymFn) {
  const found = [];
  let tried = 0, hit404 = 0, errs = 0;
  const t0 = Date.now();
  const CONC = 8;

  let next = idFrom;
  const worker = async () => {
    while (next <= idTo) {
      const id = next++;
      tried++;
      const url = `https://www.gov.cn/yaowen/liebiao/${ymFn(id)}/content_${id}.htm`;
      const r = await jget(url, false);
      if (r.status === 404) { hit404++; continue; }
      if (r.err) { errs++; continue; }
      const title = (r.text.match(/<title>([^<]*)<\/title>/) || [, ''])[1].replace(/__中国政府网\s*$/, '').trim();
      const type = meetingType(title);
      if (!type) continue;
      const date = dateFromHtml(r.text, ymFn(id));
      found.push({ url, title, date: date || '', type });
      console.log(`  ✓ ${type}  ${date || '?'}  ${title.slice(0, 44)}`);
      if (PROBE && found.length >= PROBE) return;
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));

  const sec = (Date.now() - t0) / 1000;
  console.log(`枚举完成：试 ${tried} 个、404 ${hit404}、错 ${errs}、命中 ${found.length}；` +
    `耗时 ${r1(sec)}s = ${r1(tried / sec)} 个/秒`);
  return found;
}

/** 从 id 推算它属于哪个月目录（用锚点日期 + id 差反推） */
function yyyymm(id, anchor) {
  const d = new Date(anchor.date + 'T00:00:00Z');
  const days = Math.round((id - anchor.id) / 100);
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}`;
}

async function fetchBodies(cands) {
  const out = [];
  for (const c of cands) {
    if (seenUrls.has(c.url)) continue;
    if (DRY) { console.log(`  [dry] ${c.type}\t${c.date}\t${c.title.slice(0, 50)}`); continue; }
    const r = await jget(c.url, false);
    if (r.err) { console.log(`  ✗ ${c.url} ${r.err}`); continue; }
    const { text, ok } = extractBody(r.text);
    if (!ok) { console.log(`  ! 正文抽取失败或过短（${text.length} 字）${c.url}`); continue; }
    out.push({
      url: c.url, date: c.date, type: c.type, title: c.title,
      pub: pubFromHtml(r.text),
      text, chars: text.length, fetchedAt: new Date().toISOString(),
    });
    seenUrls.add(c.url);
    console.log(`  + ${c.type}  ${c.date}  ${text.length} 字  ${c.title.slice(0, 40)}`);
  }
  return out;
}

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`=== 语料采集 ${startedAt}${SCAN ? `（枚举 ${SCAN.from}:${SCAN.to}）` : '（滚动窗口）'}`);

  const { cands: rolling, anchor } = await fromRolling();
  let cands = rolling;

  if (IDS) {
    if (!FORCE_YM) { console.log('✗ --ids 必须配 --ym YYYYMM'); return { code: 2 }; }
    console.log(`枚举指定区间 id ${IDS.from}…${IDS.to}，目录 ${FORCE_YM}`);
    const scanned = await scanRange(IDS.from, IDS.to, () => FORCE_YM);
    const seen = new Set(cands.map((c) => c.url));
    cands = cands.concat(scanned.filter((c) => !seen.has(c.url)));
  } else if (SCAN) {
    const scanned = await fromScan(SCAN.from, SCAN.to, anchor);
    const seen = new Set(cands.map((c) => c.url));
    cands = cands.concat(scanned.filter((c) => !seen.has(c.url)));
  }
  if (PROBE) cands = cands.slice(0, 0);          // --probe 只测速，不抓正文

  const added = await fetchBodies(cands);

  if (!DRY && added.length) {
    appendFileSync(CORPUS, added.map((r) => JSON.stringify(r)).join('\n') + '\n');
    console.log(`✓ 新增 ${added.length} 篇入库`);
  }

  if (!DRY) {
    const all = readCorpus();
    const byType = {};
    for (const r of all) byType[r.type] = (byType[r.type] || 0) + 1;
    const dates = all.map((r) => r.date).filter(Boolean).sort();
    const meta = {
      lastRunAt: startedAt,
      total: all.length,
      byType,
      earliest: dates[0] || null,
      latest: dates[dates.length - 1] || null,
      lastRunAdded: added.length,
    };
    writeFileSync(META, JSON.stringify(meta, null, 2));
    console.log(`语料库：${all.length} 篇  ${JSON.stringify(byType)}  ${meta.earliest} → ${meta.latest}`);
  }
  return { code: 0 };
}

const isMain = Boolean(process.argv[1]) && path.basename(process.argv[1]) === 'corpus-fetch.mjs';
if (isMain) {
  main()
    .then((r) => process.exit(r?.code ?? 0))
    .catch((e) => { console.log(`✗ 未捕获异常：${e && e.stack ? e.stack.split('\n')[0] : e}`); process.exit(1); });
}
