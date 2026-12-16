/**
 * corpus-tag.mjs —— 给语料打标：层级（L1~L5）+ 是否经济主题 + 关键词分层命中
 *
 * 口径全部来自 corpus-taxonomy.json，改规则只改那个文件，不改代码。
 *
 * 经济判定顺序（v2，为什么这样，见 corpus-taxonomy.json 的 economicFilter 说明）：
 *   ① 标题命中 strongTitle → 算经济（压倒 excludeTitle）
 *      例：2024-12-09「分析研究2025年经济工作 研究部署党风廉政…」标题同时含「经济工作」和「党风廉政」，
 *          按 v1 的「排除词一票否决」会被判成非经济 —— 那是最重要的经济会议之一，误伤代价很大。
 *   ② 标题命中 excludeTitle → 不算
 *   ③ 标题命中 economicTitle → 算
 *   ④ 正文命中 economicBody ≥ minBodyHits → 算
 *
 * 用法：
 *   node corpus-tag.mjs            # 打标并写回 corpus.jsonl
 *   node corpus-tag.mjs --stat     # 只统计，不写回
 *   node corpus-tag.mjs --kw       # 额外打印关键词分层命中排行
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const TAX = JSON.parse(readFileSync('corpus-taxonomy.json', 'utf8'));
const STAT_ONLY = process.argv.includes('--stat');
const SHOW_KW = process.argv.includes('--kw');
const rows = existsSync('corpus.jsonl')
  ? readFileSync('corpus.jsonl', 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : [];
if (!rows.length) { console.error('✗ corpus.jsonl 为空'); process.exitCode = 1; }

// 用 code 对齐：corpus-fetch.mjs 的 meetingType() 返回的是简称（"政治局会议"/"国常会"），
// v1 用 type 全称查表 → 21 篇政治局会议全兜底成 L3。这里必须用 code。
const LEVEL_OF = Object.fromEntries(TAX.meetingTypes.map((m) => [m.code, m.level]));
// 层级 → 四档等级（强/中/弱/微）。taxonomy 的 levels[].grade 是权威值，缺了就按 L1–L5 兜底。
const GRADE_OF = Object.fromEntries((TAX.levels || []).map((l) => [l.id, l.grade || '微']));
const WEIGHT_OF = Object.fromEntries(TAX.levels.map((l) => [l.id, l.weight]));
const hits = (t, list) => list.filter((w) => t.includes(w));

/**
 * extractAgenda(text) —— 从正文里抽出「议题列表」。
 *
 * 为什么非抽不可：gov.cn 的 <title> 只保留了第一项议题 + 「等」，真正的主题经常被截掉。
 * 实例（2026-11-27 vs 2025-11-27）：
 *   两篇 <title> 都是「…听取推动高质量发展综合督查情况汇报等」，
 *   但 2026 那篇真正的议题是「研究持续深化资本市场投融资综合改革工作」——
 *   只看标题会把最重要的一次会议判成「督查会」。所以议题必须从正文开头取。
 *
 * 结构：正文首段 = 会议名 + 各议题（换行分隔）+ 「新华社北京X月X日电」+ 会议详情。
 * 取「新华社…电」之前那段，按议题动词切分。
 */
const AGENDA_VERB = /(听取|研究|审议通过|审议|讨论|部署|决定|分析研究|学习贯彻|通过了?|原则通过)[^。；\n]{2,44}/g;
function extractAgenda(text) {
  const cut = text.search(/新华社\s*\S{0,12}\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*电/);
  const head = cut > 0 ? text.slice(0, cut) : text.slice(0, 400);
  const found = (head.match(AGENDA_VERB) || []).map((s) => s.trim()).filter((s) => s.length >= 4);
  // 去重保序
  return [...new Set(found)];
}

const F = TAX.economicFilter;
// ⑤ 会议类型层面直接定经济（2026-11-28 加）
// 为什么需要：2026-10-29 二十届五中全会公报（5380 字，定十五五规划）按正文词频只命中 2 个
// economicBody 词（阈值 3），被判成非经济，「配套件」表里查不到 10-30 那天 4 个部委传达。
// 公报这种文体本来就不堆经济名词（它写的是"高质量发展""改革攻坚"这类总纲词），
// 靠词频判必然漏。全会公报/中央经济工作会议/中央金融工作会议——这三个类型不看正文也成立。
const ALWAYS_ECO = new Set(F.alwaysEconomic || []);

function judgeEconomic(headText, text) {
  // headText = 标题 + 议题列表；正文用于 bodyHits
  const strong = hits(headText, F.strongTitle);
  const excl = hits(headText, F.excludeTitle);
  const titleHit = hits(headText, F.economicTitle);
  const bodyHit = hits(text, F.economicBody);
  if (strong.length) return { economic: true, by: 'strongTitle', titleHit: strong, bodyHit, excl };
  if (excl.length) return { economic: false, by: 'excludeTitle', titleHit, bodyHit, excl };
  if (titleHit.length) return { economic: true, by: 'economicTitle', titleHit, bodyHit, excl };
  if (bodyHit.length >= F.minBodyHits) return { economic: true, by: 'bodyHits', titleHit, bodyHit, excl };
  return { economic: false, by: 'bodyHits', titleHit, bodyHit, excl };
}

function tag(r) {
  const title = r.title || '';
  const text = r.text || '';
  const agenda = extractAgenda(text);
  const headText = title + ' ' + agenda.join(' ');
  const j = ALWAYS_ECO.has(r.type)
    ? { economic: true, by: 'type', titleHit: [], bodyHit: hits(text, F.economicBody), excl: [] }
    : judgeEconomic(headText, text);
  const kw = {};
  for (const [layer, list] of Object.entries(TAX.keywordLayers)) {
    if (layer === '_readme') continue;
    if (layer === 'noise') continue; // noise 层只用于 4-gram 过滤，不入 kw
    const h = hits(text, list);
    if (h.length) kw[layer] = h;
  }
  const lv = LEVEL_OF[r.type];
  // 资本市场是「这次专门研究了它」还是「顺带提了一句」——这是本表最有用的一个区分。
  // 国常会一次 3~5 个议题，能进议题列表 = 专门上会；只在正文段落里出现 = 顺带表述。
  // 实测：75 篇里议题级命中只有 2026-11-27 一次（"研究持续深化资本市场投融资综合改革工作"）。
  const marketInAgenda = agenda.some((a) => hits(a, TAX.keywordLayers.market).length > 0);
  return {
    ...r,
    agenda,
    marketInAgenda,
    level: lv || null,
    levelGrade: lv ? GRADE_OF[lv] || '微' : '微', // 对外显示用这个，不用 L1/L2
    levelWeight: lv ? WEIGHT_OF[lv] || 0 : 0,
    economic: j.economic,
    ecoBy: j.by,
    ecoTitle: j.titleHit,
    ecoBodyHits: j.bodyHit.length,
    ecoExcluded: j.excl,
    kw,
  };
}

const tagged = rows.map(tag);
tagged.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

// ---- 统计 ----
const pct = (a, b) => `${a}/${b} (${b ? Math.round((a / b) * 100) : 0}%)`;
const eco = tagged.filter((r) => r.economic);
const noLevel = tagged.filter((r) => !r.level);
console.log(`语料 ${tagged.length} 篇 → 经济主题 ${pct(eco.length, tagged.length)}`);
if (noLevel.length) {
  console.log(`⚠ ${noLevel.length} 篇层级未识别（corpus-taxonomy.json 的 meetingTypes 缺对应 code）：`);
  for (const t of [...new Set(noLevel.map((r) => r.type))]) console.log(`   - ${t}`);
}
console.log('');
console.log('按层级：');
for (const L of TAX.levels) {
  const all = tagged.filter((r) => r.level === L.id);
  const e = all.filter((r) => r.economic);
  if (!all.length) continue;
  const span = all.length ? `${all[0].date} → ${all[all.length - 1].date}` : '';
  console.log(`  ${(L.grade || '微')} ${L.name.padEnd(8)} 共 ${String(all.length).padStart(2)} 篇，经济主题 ${String(e.length).padStart(2)} 篇  ${span}`);
}
console.log('');
console.log('按会议类型：');
const byType = {};
for (const r of tagged) (byType[r.type] ||= []).push(r);
for (const [t, arr] of Object.entries(byType).sort((a, b) => b[1].length - a[1].length)) {
  const e = arr.filter((r) => r.economic).length;
  console.log(`  ${t.padEnd(10)} ${String(arr.length).padStart(2)} 篇（经济 ${e}）${arr[0].date} → ${arr[arr.length - 1].date}`);
}
console.log('');
console.log('经济主题篇目（层级 | 日期 | 类型 | 判定依据 | 标题）：');
for (const r of eco) console.log(`  ${r.levelGrade || '微'} ${r.date} ${(r.type || '').padEnd(9)} ${(r.ecoBy || '').padEnd(12)} ${r.title.slice(0, 44)}`);
console.log('');
console.log('非经济主题（被排除的）：');
for (const r of tagged.filter((r) => !r.economic)) {
  const why = r.ecoExcluded.length ? `排除词 ${r.ecoExcluded.join('/')}` : `正文命中仅 ${r.ecoBodyHits}`;
  console.log(`  ${r.date} ${(r.type || '').padEnd(9)} ${r.title.slice(0, 40)}  ← ${why}`);
}

if (SHOW_KW) {
  console.log('');
  console.log('关键词分层命中（篇数 / 总次数）：');
  for (const layer of Object.keys(TAX.keywordLayers)) {
    if (layer === '_readme') continue;
    const cnt = new Map();
    for (const r of tagged) for (const w of (r.kw || {})[layer] || []) cnt.set(w, (cnt.get(w) || 0) + 1);
    const rank = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (!rank.length) continue;
    console.log(`  [${layer}] ` + rank.map(([w, n]) => `${w}${n}`).join(' '));
  }
}

if (!STAT_ONLY) {
  writeFileSync('corpus.jsonl', tagged.map((r) => JSON.stringify(r)).join('\n') + '\n');
  console.log(`\n✓ 已写回 corpus.jsonl（含 level / economic / ecoBy / kw 字段）`);
}
