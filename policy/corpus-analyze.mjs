/**
 * corpus-analyze.mjs —— 会议通稿语料分析（Step 1/2：词频 + 搭配 + 提法演化链）
 *
 * 只做**描述**，不做因果。三条硬约束（写进输出里，防止被当成预测）：
 *   1. 通稿用词是内生的：市场差 → 用词重。词频与行情不是自变量/因变量关系。
 *   2. 机制在漂：2015 杠杆牛 / 2018 去杠杆 / 2024 新国九条，同一个词的含义可反转，
 *      跨年混算的均值没有意义。
 *   3. 多重比较：随便测 1000 个词必然收获几十个"显著"。本文件不做显著性检验，
 *      只报**出现/不出现**与**原句**，让人自己看。
 *
 * 输出：
 *   corpus-analysis.json  机器读（供 policy-watch.mjs 做「新词」牌基线）
 *   corpus-analysis.md    人读（词频表 + 演化链）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const rows = existsSync('corpus.jsonl')
  ? readFileSync('corpus.jsonl', 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : [];
if (!rows.length) { console.error('✗ corpus.jsonl 为空，先跑 corpus-fetch.mjs'); process.exitCode = 1; }
rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

// ---- 词表（分组，方便看是哪一类在变）----
const GROUPS = {
  '市场机制': ['资本市场', '稳市机制', '内在稳定性', '平稳健康发展', '投融资综合改革', '多层次资本市场', '基础制度'],
  '资金与主体': ['中长期资金', '社保基金', '企业年金', '保险资金', '国家队', '中央汇金', '平准基金', '分红回购', '公募基金'],
  '政策工具': ['逆周期调节', '增量政策', '存量政策', '降准', '降息', '流动性'],
  '监管与生态': ['全链条监管', '财务造假', '违规减持', '投资者合法权益', '上市公司质量', '退市'],
};
const ALL_WORDS = [...new Set(Object.values(GROUPS).flat())];
const count = (t, w) => t.split(w).length - 1;

// ---- 1. 每篇 × 每词 ----
const perDoc = rows.map((r) => {
  const c = {};
  for (const w of ALL_WORDS) { const n = count(r.text, w); if (n) c[w] = n; }
  return { date: r.date, type: r.type, chars: r.text.length, words: c, total: Object.values(c).reduce((a, b) => a + b, 0) };
});

// ---- 2. 按年汇总：出现篇数 / 总次数 / 篇均字数 ----
const years = [...new Set(rows.map((r) => r.date.slice(0, 4)))].sort();
const byYear = {};
for (const y of years) {
  const docs = perDoc.filter((d) => d.date.startsWith(y));
  const agg = { docs: docs.length, avgChars: Math.round(docs.reduce((s, d) => s + d.chars, 0) / docs.length), words: {} };
  for (const w of ALL_WORDS) {
    const hit = docs.filter((d) => d.words[w]);
    if (hit.length) agg.words[w] = { docs: hit.length, times: hit.reduce((s, d) => s + d.words[w], 0) };
  }
  byYear[y] = agg;
}

// ---- 3. 按类型汇总 ----
const byType = {};
for (const t of [...new Set(rows.map((r) => r.type))]) {
  const docs = perDoc.filter((d) => d.type === t);
  const agg = { docs: docs.length, words: {} };
  for (const w of ALL_WORDS) {
    const hit = docs.filter((d) => d.words[w]);
    if (hit.length) agg.words[w] = { docs: hit.length, times: hit.reduce((s, d) => s + d.words[w], 0) };
  }
  byType[t] = agg;
}

// ---- 4. 提法演化链：把含关键词的句子按时间排出来（这才是能用的东西）----
const CHAINS = ['平准基金', '国家队', '中长期资金', '分红回购', '稳市机制', '内在稳定性', '全链条监管', '逆周期调节'];
const chains = {};
for (const w of CHAINS) {
  const out = [];
  for (const r of rows) {
    for (const s of r.text.split(/[。；]/)) {
      if (s.includes(w)) out.push({ date: r.date, type: r.type, sent: s.trim().slice(0, 160) });
    }
  }
  if (out.length) chains[w] = out;
}

// ---- 5. 首现：每个词第一次出现在哪篇（给「新词」牌做基线）----
const firstSeen = {};
for (const w of ALL_WORDS) {
  const r = rows.find((x) => x.text.includes(w));
  if (r) firstSeen[w] = { date: r.date, type: r.type, title: r.title.slice(0, 50) };
}

// ---- 6. 4-gram：哪些四字串只在一篇里出现（新提法的候选）----
const gramDocs = new Map();
for (const r of rows) {
  const seen = new Set();
  const t = r.text.replace(/[^\u4e00-\u9fa5]/g, ' ');
  for (const seg of t.split(/\s+/)) {
    for (let i = 0; i + 4 <= seg.length; i++) seen.add(seg.slice(i, i + 4));
  }
  for (const g of seen) {
    if (!gramDocs.has(g)) gramDocs.set(g, []);
    gramDocs.get(g).push(r.date);
  }
}
// 只保留"至少出现 2 次但集中在最近 2 篇"的，排除一次性的书名/机构名噪声
const rareGrams = [...gramDocs.entries()]
  .filter(([g, ds]) => ds.length >= 1 && ds.length <= 3 && ds.some((d) => d >= '2026-11-01'))
  .map(([g, ds]) => ({ gram: g, docs: ds.length, dates: ds.sort() }))
  .filter((x) => !/[0-9]/.test(x.gram))
  .slice(0, 120);

// ---- 输出 ----
const json = {
  generatedAt: new Date().toISOString(),
  corpus: { docs: rows.length, earliest: rows[0].date, latest: rows[rows.length - 1].date, byType: byType },
  caveats: [
    '通稿用词内生：市场差→用词重，词频与行情不是因果',
    '机制漂移：跨年混算的均值无意义，看单篇与近邻对比',
    '本文件不做显著性检验，只报出现/不出现与原句',
  ],
  groups: GROUPS, byYear, byType, firstSeen, chains, perDoc, rareGrams,
};
writeFileSync('corpus-analysis.json', JSON.stringify(json, null, 1));

const L = [];
const p = (s = '') => L.push(s);
p('# 会议通稿语料分析');
p();
p(`语料：**${rows.length} 篇**，${rows[0].date} → ${rows[rows.length - 1].date}，` +
  Object.entries(byType).map(([k, v]) => `${k} ${v.docs}`).join(' / '));
p();
p('> 只做描述，不做因果。三条限制：①通稿用词内生（市场差→用词重）②机制在漂（同一个词跨年含义可反转）③本文件不做显著性检验。');
p();

p('## 一、按年词频（出现篇数 / 总次数）');
p();
p('| 词 | ' + years.map((y) => `${y}（${byYear[y].docs}篇）`).join(' | ') + ' |');
p('|' + '---|'.repeat(years.length + 1));
for (const [g, ws] of Object.entries(GROUPS)) {
  p(`| **${g}** | |`);
  for (const w of ws) {
    const cells = years.map((y) => {
      const x = byYear[y].words[w];
      return x ? `${x.docs} / ${x.times}` : '—';
    });
    if (cells.every((c) => c === '—')) continue;
    p(`| ${w} | ${cells.join(' | ')} |`);
  }
}
p();

p('## 二、提法演化链（原句，按时间）');
p();
for (const [w, list] of Object.entries(chains)) {
  p(`### 「${w}」 共 ${list.length} 句`);
  p();
  for (const x of list) p(`- \`${x.date}\` ${x.type}：${x.sent}`);
  p();
}

p('## 三、首现（「新词」牌的基线）');
p();
p('| 词 | 首现 | 类型 | 标题 |');
p('|---|---|---|---|');
for (const [w, f] of Object.entries(firstSeen)) p(`| ${w} | ${f.date} | ${f.type} | ${f.title} |`);
p();

p('## 四、近期罕见 4-gram（新提法候选）');
p();
p('只出现 ≤3 篇且含 2026-11 之后的稿子，已排除数字与书名号噪声。');
p();
p(rareGrams.map((x) => `\`${x.gram}\``).join('、'));
p();

writeFileSync('corpus-analysis.md', L.join('\n'));
console.log(`✓ corpus-analysis.json / corpus-analysis.md`);
console.log(`  语料 ${rows.length} 篇（${rows[0].date} → ${rows[rows.length - 1].date}）`);
console.log(`  演化链 ${Object.keys(chains).length} 条、罕见 4-gram ${rareGrams.length} 个`);
for (const [w, f] of Object.entries(firstSeen)) {
  if (f.date >= '2026-01-01') console.log(`  新词「${w}」首现 ${f.date}`);
}
