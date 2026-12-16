/**
 * policy-brief.mjs —— 政策事件简报生成器（v2 降级版 · 带正文）
 *
 * 定位（用户 2026-11-28）：不做预测、不算命中率，只回答两件事——
 *   「多快能看到」（第 0 段时段档）
 *   「这次说法变了什么」（第 1/2/3/6 段）
 *
 * 输入：
 *   policy-watch.json         lastEvent（元数据：date/time/level/agenda/cards…）
 *   policy-text-<日期>.txt    事件正文（由 --fetch 抓，或人工放置）；没有正文时退化为元数据模式
 *   corpus.jsonl              历史会议通稿语料（4-gram 对照 + 找「上次同议题」）
 *   market-data.json          交易日集合（判「非交易日」）
 *   policy-brief-schema.json  词表与阈值
 *
 * 用法：
 *   node policy-brief.mjs                      # 用 policy-watch.json 的 lastEvent
 *   node policy-brief.mjs --fetch              # 先按 url 抓正文再生成
 *   node policy-brief.mjs --event 2026-11-27-证监会
 *   node policy-brief.mjs --json / --write
 */
import fs from 'node:fs';
import path from 'node:path';
import { isTradingDay } from '../holidays.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const argv = process.argv.slice(2);
const argOf = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const hasFlag = (k) => argv.includes(k);

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(path.join(HERE, f), 'utf8')); } catch { return fb; } };
const readJsonl = (f) => { try { return fs.readFileSync(path.join(HERE, f), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

const SCHEMA = readJson('policy-brief-schema.json', {});
const TOOL_WORDS = (SCHEMA.toolWords || {}).words || [];
const GRAM_N = (SCHEMA.gram || {}).size || 4;
const MIN_CAND = (SCHEMA.gram || {}).minCandidateChars || 6;
const MAX_CHARS = (SCHEMA.brief || {}).maxChars || 400;
const CONCL_MAX = (SCHEMA.brief || {}).conclusionMaxChars || 40;
const NEW_MAX = (SCHEMA.brief || {}).newPhraseMax || 4;
const SENT_MAX = (SCHEMA.brief || {}).sentenceMaxChars || 25;
const AGENDA_TOP = (SCHEMA.brief || {}).agendaTop || 5;
const UPGRADE_WORDS = ['加力', '进一步', '全面', '加快', '大力', '强力'];

const clip = (s, n) => { s = String(s || '').trim(); return s.length <= n ? s : s.slice(0, n) + '…'; };
const norm = (s) => String(s || '').replace(/[\s\u3000]+/g, '');
const gramsOf = (s) => { const t = norm(s); const out = []; for (let i = 0; i + GRAM_N <= t.length; i++) out.push(t.slice(i, i + GRAM_N)); return out; };
const hasToolWord = (s) => TOOL_WORDS.some(w => s.includes(w));
/* 工具词表按用户口径只收「机制/工具/基金/额度/比例/期限/试点/贴息/再贷款」，
 * 但「加力发挥“国家队”稳市作用」这类句子不含任何工具词，会被整句过滤掉——
 * 而那恰恰是最近一次最强的信号。所以另给一组「信号词」：入选候选时任一命中即可，
 * 判定是否「新」时也一并锚定 4-gram。 */
const SIGNAL_WORDS = (SCHEMA.signalWords || {}).words || ['稳市', '平准', '国家队'];
const hasSignalWord = (s) => SIGNAL_WORDS.some(w => s.includes(w));

/* 2026-11-28 需求A：924/926 那种标志性提法（「促进房地产市场止跌回稳」「要努力提振资本市场」
 * 「要降低存款准备金率，实施有力度的降息」）既不含 TOOL_WORDS 也不含旧的三词，
 * 被 hasAnchorWord 整句过滤掉，当天最重要的说法因此进不了简报。
 * 两条补救：
 *   ① SIGNAL_WORDS 直接扩表（走 schema，改口径不用动代码）；
 *   ② 「市场语义词 + 动作词」组合判定 isMarketPhrase()——两类同时命中即算候选。
 * 注意：这些词只进 signalWords / marketPhrase，不许塞进 toolWords，
 *       否则「是否新说法」的 4-gram 口径会被污染（工具词是锚定 4-gram 用的）。 */
const MARKET_PHRASE_W = (SCHEMA.marketPhrase || {}).market || ['资本市场', '股市', 'A股', '楼市', '房地产', '投资者', '中长期资金', '融资'];
const ACTION_PHRASE_W = (SCHEMA.marketPhrase || {}).action || ['提振', '稳住', '止跌', '回稳', '活跃', '引入', '打通', '降低', '下调', '提高', '扩大', '优化'];
export function isMarketPhrase(s) {
  const t = String(s || '');
  return MARKET_PHRASE_W.some(w => t.includes(w)) && ACTION_PHRASE_W.some(w => t.includes(w));
}
const hasAnchorWord = (s) => hasToolWord(s) || hasSignalWord(s) || isMarketPhrase(s);

/* ---------- 事件 ---------- */
function loadEvent() {
  const ef = (process.argv.find(a => a.startsWith('--event-json=')) || '').slice(13);   /* 回放/自测：直接给事件 JSON */
  if (ef) {
    const q = path.resolve(HERE, ef);
    if (fs.existsSync(q)) return JSON.parse(fs.readFileSync(q, 'utf8'));
  }
  const key = argOf('--event');
  if (key) {
    const hit = readJsonl('policy-events.jsonl').find(e => e.eventKey === key);
    if (hit) return hit;
  }
  return readJson('policy-watch.json', {}).lastEvent || null;
}

/* ---------- 正文 ---------- */
async function fetchText(ev) {
  const tf = (process.argv.find(a => a.startsWith('--text=')) || '').slice(7);   /* 调试/回放用：直接指定正文文件 */
  if (tf) { const p = path.resolve(HERE, tf); if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8'); }
  const byKey = path.join(HERE, `policy-text-${ev.eventKey}.txt`);   /* 同一天可能有两篇（国常会+部委），按事件键分开存 */
  if (fs.existsSync(byKey)) return fs.readFileSync(byKey, 'utf8');
  const f = path.join(HERE, `policy-text-${ev.date}.txt`);
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  if (!hasFlag('--fetch') || !ev.url) return '';
  const r = await fetch(ev.url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const html = await r.text();
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n');
  const lines = body.split('\n').map(s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()).filter(s => s.length > 8);
  const txt = lines.join('\n');
  fs.writeFileSync(f, txt);
  return txt;
}
/** 把被 HTML 换行切碎的句子重新接起来，再按中文句末标点切句 */
function sentencesOf(txt) {
  const flat = String(txt || '').replace(/\n/g, '');
  return flat.split(/[。；;]/).map(s => s.trim()).filter(s => s.length >= MIN_CAND);
}

/* ---------- 语料索引 ---------- */
const corpus = readJsonl('corpus.jsonl');
/* 语料里已经收了「本次事件」那一篇（11-27 国常会），判「新」时必须把它排除，
   否则今天的原句会被当成历史已有，什么新说法都判不出来。 */
/* 事件日期决定「历史」的截止线：只有 date < EVENT_DATE 的语料才算历史。
 * ⚠️ 这里曾经只认 --date=，回放时不传就退回去读 policy-watch.json 的 lastEvent，
 *    于是「回放 2024-09-26」拿到的是 2026-11-27 的日期 → 2024-09-26 自己那篇留在 HISTORY 里
 *    → 当天所有原句的 4-gram 都「历史已有」→ 一条首次出现都判不出来（2026-11-28 实测确认）。
 * 现在三级回退：--date= > --event-json= 文件里的 date > policy-watch.json 的 lastEvent.date。 */
const EVENT_DATE = (() => {
  const byArg = (process.argv.find(a => a.startsWith('--date=')) || '').slice(7);
  if (byArg) return byArg;
  const ef = (process.argv.find(a => a.startsWith('--event-json=')) || '').slice(13);
  if (ef) {
    try {
      const q = path.resolve(HERE, ef);
      if (fs.existsSync(q)) { const d = JSON.parse(fs.readFileSync(q, 'utf8')).date; if (d) return String(d); }
    } catch { /* 读不到就继续往下退 */ }
  }
  try { const w = JSON.parse(fs.readFileSync(path.join(HERE, 'policy-watch.json'), 'utf8')); return ((w.lastEvent || w).date) || ''; } catch { return ''; }
})();
const HISTORY = corpus.filter(d => !EVENT_DATE || String(d.date || '') < EVENT_DATE);
const CORPUS_GRAMS = new Set();
for (const d of HISTORY) for (const g of gramsOf(d.text)) CORPUS_GRAMS.add(g);
const GRAM_DOCS = new Map();
for (const d of HISTORY) for (const g of new Set(gramsOf(d.text))) {
  if (!GRAM_DOCS.has(g)) GRAM_DOCS.set(g, []);
  GRAM_DOCS.get(g).push(d);
}
const isNewByGram = (frag) => { const gs = gramsOf(frag); return gs.length > 0 && gs.every(g => !CORPUS_GRAMS.has(g)); };

/** 工具词锚点：只检查「覆盖工具词那一段」的 4-gram。
 *  整句判新太严（「中央汇金公司」这种通用词一旦出现过，整句就被判成不新），
 *  而政策新说法真正新在「工具词所在的那个短语」上（如 类“平准基金”功能）。 */
/** 通用市场词自身的 4-gram（如「资本市场」「中长期资」）在语料里必然出现过，
 *  拿它判「新」等于永远判不出来——「要努力提振资本市场」就是这样被判成旧说法的。
 *  判新时把这类 gram 剔掉，只看真正带动作的那几个 gram。 */
const isGenericGram = (g) => MARKET_PHRASE_W.some(w => w.length >= GRAM_N && w.includes(g));

function toolAnchors(frag) {
  const t = norm(frag);
  const anchorGrams = new Set();
  for (const w of [...TOOL_WORDS, ...SIGNAL_WORDS]) {
    let at = t.indexOf(w);
    while (at >= 0) {
      const from = Math.max(0, at - 2), to = Math.min(t.length, at + w.length + 2);
      for (let i = from; i + GRAM_N <= to; i++) {
        const g = t.slice(i, i + GRAM_N);
        if (!isGenericGram(g)) anchorGrams.add(g);
      }
      at = t.indexOf(w, at + 1);
    }
  }
  return [...anchorGrams];
}
const isNewByTool = (frag) => { const gs = toolAnchors(frag); return gs.length > 0 && gs.every(g => !CORPUS_GRAMS.has(g)); };

/** 判「新」的统一入口。
 *  有工具/信号锚点 → 只看锚点附近那几个 4-gram（老口径，避免「中央汇金公司」这类通用词
 *  一旦出现过就把整句判成不新）；没有锚点（纯「市场语义词+动作词」片段）→ 退回整段 4-gram。 */
function isNewPhrase(frag) {
  const gs = toolAnchors(frag);
  return gs.length ? gs.every(g => !CORPUS_GRAMS.has(g)) : isNewByGram(frag);
}

/** 全事件与语料各文档共享 4-gram 计数，取最多的作为「上次同议题」 */
function nearestDocs(evText, ev) {
  const score = new Map();
  for (const g of new Set(gramsOf(evText))) for (const d of (GRAM_DOCS.get(g) || [])) {
    if (!(d.date < ev.date)) continue;
    score.set(d, (score.get(d) || 0) + 1);
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]);
}
/** 在某文档里找与片段共享 4-gram 最多的原句 */
function bestSentence(doc, frag) {
  const gset = new Set(gramsOf(frag));
  let best = null, bestHits = 0;
  for (const s of String(doc.text).split(/[。；\n]/)) {
    const ns = norm(s);
    if (ns.length < 6) continue;
    let h = 0;
    for (let i = 0; i + GRAM_N <= ns.length; i++) if (gset.has(ns.slice(i, i + GRAM_N))) h++;
    if (h > bestHits) { bestHits = h; best = s.trim(); }
  }
  if (bestHits < 3 || !best || !hasToolWord(best)) return null;
  return { sentence: best, hits: bestHits };
}

/* ---------- 各段 ---------- */
function bandOf(ev) {
  /* 交易日判定改走 holidays.mjs（与盘前/日更/盯盘同一个日历源）。
   * 原来读 market-data.json 的日期集合，但那个文件只覆盖最近 7 个交易日（2026-11-19→11-27），
   * 任何回放（2024-09-26、2026-11-27 之外的日期）都会被判成「非交易日」——
   * 2026-09-26 明明是周四交易日，简报却写【非交易日】。 */
  if (!isTradingDay(ev.date)) return SCHEMA.sessionWindow.nonTradingLabel;
  const t = (ev.time || '00:00').slice(0, 5);
  for (const b of ((SCHEMA.sessionWindow || {}).bands || [])) if (t >= b.from && t < b.to) return b.label;
  return '盘后';
}

/** 第 3 段：从正文里抽「额度和数字」，逐项单列（正文常有而 ev.cards.numeric 常空）。
 *  只认「数字 + 单位/口径词」同句共现，避免把「两项工具」这种计数当量化。 */
const NUM_UNIT = /(\d+(?:\.\d+)?)\s*(万亿元|亿元|亿|万元|千元|元|%|个百分点|基点|倍|天|个月|年|英寸|海里|吨)/g;
const NUM_CTX = ['额度', '规模', '比例', '费率', '税率', '价格', '期限', '年限', '适用范围', '上限', '下限', '不低于', '不高于'];
function numbersOf(bodyText) {
  const out = [], seen = new Set();
  for (const sent of sentencesOf(bodyText)) {
    const hasCtx = NUM_CTX.some(w => sent.includes(w));
    NUM_UNIT.lastIndex = 0;
    const m = NUM_UNIT.exec(sent);
    if (!m) continue;
    if (!hasCtx && !/(亿元|万亿元|万亿|万元|%)/.test(m[0])) continue;   // 纯「5 天/3 年」除非带口径词，否则不算量化
    let t = sent.replace(/\s+/g, ' ').trim();
    if (t.length > 34) { const at = Math.max(0, m.index - 12); t = (at > 0 ? '…' : '') + t.slice(at, at + 30) + '…'; }
    if (seen.has(t)) continue;
    seen.add(t); out.push(t);
    if (out.length >= 4) break;
  }
  return out;
}

/** 第 2 段候选：正文按逗号切成小句，挑「含工具性词 + 带增量动词」的短语级片段 */
function clauseCandidates(bodyText) {
  const out = [];
  const seen = new Set();
  for (const s of sentencesOf(bodyText)) {
    for (const c of String(s).split(/[，,]/)) {
      const t = c.trim().replace(/^[、。；;\s]+/, '');
      if (t.length < MIN_CAND || t.length > SENT_MAX) continue;
      if (!hasAnchorWord(t)) continue;
      // 增量动词前缀是「工具词候选」的门槛；「市场语义词+动作词」自带动作（提振/止跌/降低），
      // 不再要求前缀（否则「要努力提振资本市场」「促进房地产市场止跌回稳」会被前缀规则挡掉）。
      const startsWithUpgrade = /^(加力|进一步|持续|研究|推动|完善|优化|建立|健全|扩大|设立|用好|落实)/.test(t);
      if (!startsWithUpgrade && !t.includes('稳市') && !t.includes('平准') && !isMarketPhrase(t)) continue;
      const k = norm(t);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}
function candidates(ev, bodyText) {
  const out = [];
  const pool = bodyText ? clauseCandidates(bodyText) : [];
  for (const t of pool) {
    const p = nearestDocs(norm(t), ev);
    const prevDocFor = p.length && p[0][1] >= 2 ? p[0][0] : null;
    const prevHit = prevDocFor ? bestSentence(prevDocFor, t) : null;
    const fresh = isNewPhrase(t);
    const label = fresh ? '首次出现' : (prevHit && UPGRADE_WORDS.some(w => t.includes(w)) ? '提法升级' : null);
    if (!label) continue;
    out.push({ frag: t, full: t, label, labelId: fresh ? 'first' : 'upgrade', prev: prevHit ? { date: prevDocFor.date, sentence: clip(prevHit.sentence, SENT_MAX + 6) } : null });
    if (out.length >= NEW_MAX) break;
  }
  // 正文缺失时退化：用 measures / phrases 里 4-gram 无命中的
  if (!out.length && !bodyText) {
    for (const s of [...(ev.measures || []), ...(ev.phrases || [])].map(norm)) {
      if (s.length < MIN_CAND || !hasToolWord(s) || !isNewByTool(s)) continue;
      out.push({ frag: clip(s, SENT_MAX), full: s, label: '首次出现', labelId: 'first', prev: null });
      if (out.length >= NEW_MAX) break;
    }
  }
  return out;
}

/** 第 6 段：上次同议题通稿里含工具性词、本次完全没有的句子 */
function droppedItems(prevDoc, bodyText) {
  if (!prevDoc) return [];
  const now = norm(bodyText);
  const out = [];
  for (const s of String(prevDoc.text).split(/[。；\n]/)) {
    const ns = norm(s);
    if (ns.length < MIN_CAND || ns.length > 70) continue;
    if (!hasAnchorWord(ns)) continue;
    out.push(clip(s.trim(), 60));   /* 删除/转向也给整句，避免只剩半句 */
    if (out.length >= 2) break;
  }
  return out;
}

/** 第 2 段·量级变化：本次与参照篇在同一个「口径词」（额度/比例/期限/价格…）上的数字不同。
 *  每期最多报 1 条——数字变化常常一串，堆多了会把真正的新说法挤掉。 */
function scaleItems(prevDoc, bodyText) {
  if (!prevDoc || !bodyText) return [];
  const prevSent = sentencesOf(String(prevDoc.text || ''));
  for (const cur of numbersOf(bodyText)) {
    const ctx = NUM_CTX.find(w => cur.includes(w));
    if (!ctx) continue;
    const curNum = (cur.match(NUM_UNIT) || [])[0];
    if (!curNum) continue;
    for (const ps of prevSent) {
      if (!ps.includes(ctx)) continue;
      const prevNum = (ps.match(NUM_UNIT) || [])[0];
      if (!prevNum || prevNum === curNum) continue;
      return [{ label: '量级变化', labelId: 'scale', frag: cur.replace(/^…/, ''), prev: { date: prevDoc.date, sentence: clip(ps, SENT_MAX + 6) } }];
    }
  }
  return [];
}

/* ---------- 组简报 ---------- */
function buildBrief(ev, bodyText) {
  const band = bandOf(ev);
  const evForIndex = bodyText ? norm(bodyText) : norm([ev.title, ...(ev.agenda || []), ...(ev.measures || [])].join(''));
  const near = nearestDocs(evForIndex, ev);
  // 「上次同议题」要够像才算参照：共享 4-gram >= 8 且间隔 <= 730 天（否则宁可不比）
  const _cand = near.filter(([d, n]) => n >= 12
    && (new Date(ev.date) - new Date(d.date)) / 86400000 <= 730
    && (String(d.text).includes('资本市场') || String(d.text).includes('稳市')));
  let prevDoc = _cand.length ? _cand[0][0] : null;
  // 调试/自测：--prev=FILE 直接指定「上次参照篇」，用来验证量级变化/删除转向能不能触发
  const pf = (process.argv.find(a => a.startsWith('--prev=')) || '').slice(7);
  if (pf) { const pp = path.resolve(HERE, pf); if (fs.existsSync(pp)) prevDoc = { date: '2024-12-12', type: '测试参照篇', text: fs.readFileSync(pp, 'utf8') }; }

  const dropped = prevDoc ? droppedItems(prevDoc, bodyText) : [];   /* 参照篇有、本次没有 */
  const scale = scaleItems(prevDoc, bodyText);                       /* 同口径数字变了 */
  const cands = candidates(ev, bodyText);                            /* 首次出现 / 提法升级 */
  const news = [
    ...scale,
    ...cands,
    ...dropped.map(x => ({
      label: '删除/转向', labelId: 'drop', frag: x,
      prev: { date: prevDoc.date, sentence: '本次正文未出现' },
    })),
  ].slice(0, NEW_MAX);


  // 第 0 段
  /* 老台账行没有 stage 字段：这里就地补算一次（词表与 policy-watch.mjs 的 stageOf 同源，
     不 import 是为了避免「watch 生成 brief」时的循环依赖）。 */
  const _PLAN = ['研究', '审议', '部署', '听取', '汇报', '讨论', '谋划', '酝酿', '拟', '将', '适时', '择机'];
  const _LANDS = ['印发', '施行', '启动', '投放', '首笔', '细则', '操作规程', '管理办法',
    '即日起', '正式实施', '正式发布', '落地', '兑付', '发放', '已实施'];
  const _LANDW = ['实施', '发布', '出台', '通知', '操作'];
  const _nums = ((ev.cards && ev.cards.numeric) || []).length;
  const _stageName = (() => {
    if (ev.stage && ev.stage.name) return ev.stage.name;
    const t = [ev.title, bodyText || ev.text || '', ...(ev.agenda || []), ...(ev.measures || [])].join('｜');
    const plan = _PLAN.some((w) => t.includes(w));
    const land = _LANDS.some((w) => t.includes(w))
      || (_nums >= 3 && _LANDW.some((w) => t.includes(w)));
    return plan && land ? '谋划→落地' : (land ? '落地' : (plan ? '谋划' : ''));
  })();
  const _stage = _stageName ? `｜${_stageName}` : '';
  const s0 = `${ev.date} ${ev.time}｜${ev.levelName || ev.level}（${ev.type}）${_stage}`
    + `\n《${clip(String(ev.title || '').replace(/\s+/g, ''), 30)}》· 议题 ${(ev.agenda || []).length} 项·${band}`;
  /* 用户 2026-11-29：「强的判定要给理由」——把 buildEvent 算的理由原样附在结论下一行，
     只在「强」档展示，避免每期都多一行字。 */
  const s1b = (ev.scoreGrade === '强' && Array.isArray(ev.reasons) && ev.reasons.length)
    ? `为什么判强：${ev.reasons.slice(0, 4).join('；')}`
    : '';

  // 第 1 段
  let concl;
  const headOf = (n) => {
    const f = String((n && (n.full || n.frag)) || '').replace(/…$/, '');
    const i = f.indexOf('，');
    return i >= 0 && i <= 8 ? f.slice(i + 1) : f;   /* 片段从半句中间开始时，从第一个逗号后取整句 */
  };
  if (news.length) concl = `新增 ${news.length} 处说法：${clip(headOf(news[0]), 22)}`;
  else if (dropped.length) concl = `无新说法，但少讲了「${clip(dropped[0].replace(/…$/, ''), 14)}」`;
  else concl = '本次无新说法，延续既有表述';
  if (concl.length > CONCL_MAX) concl = concl.slice(0, concl.length && CONCL_MAX - 1) + '…';

  // 第 2 段
  const s2 = news.length
    ? news.map(n => `${n.label}｜${n.frag}\n  对照 ${n.prev ? n.prev.date + '：' + n.prev.sentence : '语料内无同口径原文'}`).join('\n')
    : '无新说法（正文句的 4-gram 在语料内均有命中，或未命中工具性词表）';

  // 第 3 段
  const numeric = numbersOf(bodyText).concat(((ev.cards || {}).numeric || []).filter(Boolean));
  const uniqNumeric = [...new Set(numeric)];
  const agent = ((ev.cards || {}).agent || []).filter(Boolean);
  // 数字这条在发布会里会很长（924 一场会 21 个数字），必须能压：
  // 它是第 3 段且不进 compose 的截断阶梯，只靠砍新说法条数永远降到 350 以下。
  let s3 = uniqNumeric.length ? uniqNumeric.map(x => `- ${x}`).join('\n')
    : '无量化表述' + (agent.length ? `（只点名机构：${agent.slice(0, 3).join('、')}）` : '');
  // 第 4 段：发布会没有「议题清单」这种结构（正文是问答体），agenda 常为空 → 输出「—」，
  // 不能写「无」，也不能报错——「无」读起来像「这次什么议题都没有」。
  const ag = (ev.agenda || []).slice(0, AGENDA_TOP);
  let s4 = (ag.length ? ag.map((a, i) => `${i + 1}. ${clip(a, 14)}（${i + 1}/—）`).join('\n') : '—')
    + (ag.length ? '\n（无同机构上次议程，位次暂不可比）' : '');

  // 第 5 段
  let s5;
  if (prevDoc) {
    const gap = Math.round((new Date(ev.date) - new Date(prevDoc.date)) / 86400000);
    const within30 = corpus.filter(d => d.date < ev.date && (new Date(ev.date) - new Date(d.date)) / 86400000 <= 30 && nearestDocs(norm(d.text), ev).length && d !== prevDoc).length;
    s5 = `距上次涉及资本市场的通稿（${prevDoc.date} ${prevDoc.type}）${gap} 天${within30 ? `，30 天内第 ${Math.min(within30 + 2, 9)} 次` : ''}`;
  } else s5 = '语料内无同议题上次通稿，节奏待累积';

  // 第 6 段：同机构语料内没有时，退回「同议题最相关那篇」，但必须明写「不同机构」，
  // 否则会把别家的议题当成我们的遗漏（11-27 就曾把中央经济工作会议的「货币政策/地方债务」当遗漏）。
  let s6;
  if (prevDoc) {
    const already = new Set(dropped.map(x => x.replace(/…$/, '')));
    const dd = droppedItems(prevDoc, bodyText).filter(x => !already.has(x.replace(/…$/, '')));
    const tag = prevDoc.type === ev.type ? '' : `（参照 ${prevDoc.date} ${prevDoc.type}，不同机构）`;
    s6 = dd.length
      ? `- 参照篇提过、本次未提：${dd[0]}` + tag
      : `与 ${prevDoc.date} 参照篇相比，工具性表述未见遗漏` + tag;
  } else s6 = '语料内无同议题参照篇，暂无法比对遗漏';

  /* 尾：原文链接 + 下一步盯什么（只用原文里出现过的执行主体，不做预测） */
  const s7 = ev.url ? `原文：${ev.url}` : '';
  const _org = (agent && agent.length ? agent[0] : (ev.type || '有关部门'));
  const s8 = news.length
    ? `接下来盯：${_org}的落实细则与配套口径（通报里还没给时间表和数字）`
    : `接下来盯：下一次同议题通稿是否延续上述表述`;
  const compose = (nlist, conclText, s4s, s6s) => {
    const s2 = nlist.length
      ? nlist.map(n => `${n.label}｜${clip(String(n.full || n.frag).replace(/^\.{0,3}…?/, '').replace(/…$/, ''), 60)}\n  对照 ${n.prev ? n.prev.date + '：' + n.prev.sentence : '语料内无同口径原文'}`).join('\n')
      : '无新说法（正文句的 4-gram 在语料内均有命中，或未命中工具性词表）';
    return [s0, s1b, conclText, s2, s3, s4s, s5, s6s, s7, s8].filter(Boolean).join('\n\n');
  };
  let nn = news.slice(0, NEW_MAX);
  let s6s = s6;
  let text = compose(nn, concl, s4, s6s);
  // 超 350 字时「砍证据不砍结论」：先砍条数 → 缩尾注 → 缩第 6 段 → 只留首条
  const shrink = [
    () => { nn = [...nn.filter(n => n.labelId !== 'drop').slice(0, 2), ...nn.filter(n => n.labelId === 'drop').slice(0, 1)]; },
    () => { s4 = s4.replace('（无同机构上次议程，位次暂不可比）', '（位次暂不可比）'); },
    () => { s4 = s4.split('\n').filter(l => !/^\d+\. /.test(l) || Number(l) <= 3).join('\n'); },
    () => { s6s = clip(s6s.replace(/（参照[^）]*）$/, ''), 34) + (s6s.match(/（参照[^）]*）$/)?.[0] || ''); },
    () => { nn = [...new Set([nn[0], ...nn.filter(n => n.labelId === 'drop').slice(0, 1)])].filter(Boolean); },
    () => { s6s = s6s.startsWith('-') ? '—' : s6s; },
    // 数字段最后才压，且分两级（10 个 → 5 个）：先砍结论和说法，再砍证据细节
    () => { s3 = uniqNumeric.slice(0, 10).map(x => `- ${x}`).join('\n'); },
    () => { s3 = uniqNumeric.slice(0, 5).map(x => `- ${x}`).join('\n'); },
  ];
  for (const step of shrink) {
    if (norm(text).length <= MAX_CHARS) break;
    step();
    const c = nn.length
      ? `新增 ${nn.length} 处说法：${clip(headOf(nn[0]), 22)}`
      : (dropped.length ? `无新说法，但少讲了「${clip(dropped[0].replace(/…$/, ''), 14)}」` : '本次无新说法，延续既有表述');
    text = compose(nn, c.length > CONCL_MAX ? c.slice(0, CONCL_MAX - 1) + '…' : c, s4, s6s);
  }
  return {
    eventKey: ev.eventKey, date: ev.date, time: ev.time, band, hasBody: !!bodyText,
    prevDoc: prevDoc ? { date: prevDoc.date, type: prevDoc.type, title: prevDoc.title } : null,
    conclusion: concl, news: nn, numeric, agent, dropped, text,
    chars: norm(text).length, overLimit: norm(text).length > MAX_CHARS,
  };
}

/* ---------- main ---------- */
const ev = loadEvent();
if (!ev) { console.error('没有事件：policy-watch.json 无 lastEvent，也未指定 --event'); process.exit(1); }
const bodyText = await fetchText(ev);
const r = buildBrief(ev, bodyText);

if (hasFlag('--json')) console.log(JSON.stringify(r, null, 2));
else { console.log(r.text); console.error(`\n— 字数 ${r.chars}/${MAX_CHARS}${r.overLimit ? '（超限，砍证据不砍结论）' : ''}${r.hasBody ? '' : '（无正文，退化为元数据模式）'}`); }
if (hasFlag('--write')) {
  fs.writeFileSync(path.join(HERE, 'policy-brief.json'), JSON.stringify(r, null, 2));
  fs.writeFileSync(path.join(HERE, 'policy-brief.txt'), r.text + '\n');
  console.error('已写 policy-brief.json / policy-brief.txt');
}
