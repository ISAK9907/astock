/**
 * corpus-index.mjs —— 把打标后的语料汇成一份人类可读的分级索引（corpus-index.md）
 *
 * 用户 2026-11-27 的要求：「通稿的汇总分级」。这份文件就是那张总表：
 *   - 按等级分组（强 中央决策层 / 中 国务院执行层），等级内按日期倒序
 *     等级是强/中/弱/微四档（见 grade.mjs）；L1/L2 只是 json 里的内部键，这里不再显示。
 *   - 每篇标：是否经济主题、判定依据、命中的关键词层（market/institution/tool/regulator）
 *   - 单独拉出「提到资本市场的篇目」一节 —— 这是真正要盯的少数几篇
 *   - 单独拉出「机构名 / 工具词」首现表 —— 提法演化的锚点
 *
 * 依赖：先跑 corpus-tag.mjs（写回 corpus.jsonl 的 level/economic/kw），再跑本脚本。
 *
 * 用法：node corpus-index.mjs [--out corpus-index.md]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
// 配套件的四档分类只有一套实现，放在 corpus-fetch-dept.mjs 里（那边写盘时也算同一个函数）
import { kindOf } from './corpus-fetch-dept.mjs';

const TAX = JSON.parse(readFileSync('corpus-taxonomy.json', 'utf8'));
const OUT = (() => {
  const i = process.argv.indexOf('--out');
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : 'corpus-index.md';
})();
if (!existsSync('corpus.jsonl')) { console.error('✗ 缺 corpus.jsonl，先跑 corpus-fetch.mjs'); process.exitCode = 1; }
const rows = readFileSync('corpus.jsonl', 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
if (!rows.length) { console.error('✗ corpus.jsonl 为空'); process.exitCode = 1; }
if (rows[0].level === undefined) { console.error('✗ 语料尚未打标，先跑 corpus-tag.mjs'); process.exitCode = 1; }

rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // 倒序
const LEVEL_NAME = Object.fromEntries(TAX.levels.map((l) => [l.id, l.name]));
const LEVEL_NOTE = Object.fromEntries(TAX.levels.map((l) => [l.id, l.note]));
const LEVEL_GRADE = Object.fromEntries(TAX.levels.map((l) => [l.id, l.grade || '微']));
const G = (lv) => LEVEL_GRADE[lv] || '微';
const KW_ORDER = ['market', 'institution', 'tool', 'regulator', 'macro'];

const md = [];
const P = (...a) => md.push(...a);

P('# 会议通稿语料索引（分级汇总）', '');
P(`生成时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')}（北京时间 ${new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')}）`, '');
P(`语料 ${rows.length} 篇，最早 ${rows[rows.length - 1].date}，最新 ${rows[0].date}。打标口径见 \`corpus-taxonomy.json\`。`, '');

// ---- 概览 ----
const ecoAll = rows.filter((r) => r.economic);
P('## 概览', '');
P('| 等级 | 名称 | 篇数 | 其中经济主题 | 时间跨度 |');
P('| --- | --- | ---: | ---: | --- |');
for (const L of TAX.levels) {
  const all = rows.filter((r) => r.level === L.id);
  if (!all.length) continue;
  const e = all.filter((r) => r.economic).length;
  P(`| ${L.grade || '微'} | ${L.name} | ${all.length} | ${e} | ${all[all.length - 1].date} → ${all[0].date} |`);
}
const unk = rows.filter((r) => !r.level);
if (unk.length) P(`| 微 | 未识别 | ${unk.length} | ${unk.filter((r) => r.economic).length} | — |`);
P('', `经济主题合计 **${ecoAll.length}/${rows.length}**。`, '');
P('等级含义（强 > 中 > 弱 > 微）：', ...TAX.levels.filter((L) => rows.some((r) => r.level === L.id)).map((L) => `- **${L.grade || '微'} ${L.name}**（权重 ${L.weight}）：${L.note}`), '');

// ---- 资本市场相关（最要紧的少数几篇） ----
const mktAll = rows.filter((r) => (r.kw?.market || []).length);
const mktAgenda = mktAll.filter((r) => r.marketInAgenda);
const mktBody = mktAll.filter((r) => !r.marketInAgenda);
P('## 一、资本市场：分「议题级」和「顺带提一句」两档', '');
P('为什么分两档：国常会一次通常 3~5 个议题。**能进议题列表 = 国务院这次专门研究了它**；只在正文段落出现 = 顺带表述（如「要持续完善资本市场稳市机制」）。', '');
P(`全语料 ${rows.length} 篇里，正文提到资本市场语义场 ${mktAll.length} 篇，其中**议题级只有 ${mktAgenda.length} 篇**。`, '');
P('### 1.1 议题级（专门上会研究）', '');
if (!mktAgenda.length) P('（无）');
else {
  P('| 日期 | 层级 | 类型 | 议题 | 命中词 |');
  P('| --- | --- | --- | --- | --- |');
  for (const r of mktAgenda) {
    const a = r.agenda.filter((x) => (r.kw?.market || []).some((w) => x.includes(w)));
    P(`| ${r.date} | ${G(r.level)} | ${r.type} | ${a.join('；').slice(0, 60)} | ${(r.kw?.market || []).join('、')} |`);
  }
}
P('', '### 1.2 正文提及级（顺带表述，不代表专门研究）', '');
P('| 日期 | 层级 | 类型 | 命中词 | 议题 |');
P('| --- | --- | --- | --- | --- |');
for (const r of mktBody) {
  const topic = (r.agenda && r.agenda.length) ? r.agenda.join('；') : r.title;
  P(`| ${r.date} | ${G(r.level)} | ${r.type} | ${(r.kw?.market || []).join('、')} | ${topic.slice(0, 54)} |`);
}
P('');

// ---- 机构名 / 工具词出现表 ----
for (const layer of ['institution', 'tool', 'regulator']) {
  const hit = rows.filter((r) => (r.kw?.[layer] || []).length);
  if (!hit.length) continue;
  const label = { institution: '机构名（谁来做）', tool: '工具词（用什么做）', regulator: '监管动作（怎么做）' }[layer];
  P(`## 二、${label} —— 出现篇目`, '');
  const cnt = new Map();
  for (const r of hit) for (const w of r.kw[layer]) cnt.set(w, (cnt.get(w) || 0) + 1);
  P('词频：' + [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w}×${n}`).join('  '), '');
  P('| 首现 | 最近 | 次数 | 词 | 首次出现的篇目 |');
  P('| --- | --- | ---: | --- | --- |');
  for (const [w, n] of [...cnt.entries()].sort((a, b) => b[1] - a[1])) {
    const withW = rows.filter((r) => (r.kw?.[layer] || []).includes(w)).sort((a, b) => (a.date < b.date ? -1 : 1));
    P(`| ${withW[0].date} | ${withW[withW.length - 1].date} | ${n} | ${w} | ${withW[0].title.slice(0, 34)} |`);
  }
  P('');
}

// ---- 全量分级索引 ----
P('## 三、全量分级索引（按层级 → 日期倒序）', '');
for (const L of TAX.levels) {
  const all = rows.filter((r) => r.level === L.id);
  if (!all.length) continue;
  P(`### ${L.id} ${L.name}（权重 ${L.weight}，${all.length} 篇）`, '');
  P('| 日期 | 类型 | 经济 | 议题 | 关键词（market / institution / tool） |');
  P('| --- | --- | :---: | --- | --- |');
  for (const r of all) {
    const kws = ['market', 'institution', 'tool'].map((k) => (r.kw?.[k] || []).length ? `[${k}] ${r.kw[k].slice(0, 3).join('、')}` : '').filter(Boolean).join('；');
    const topic = (r.agenda && r.agenda.length) ? r.agenda.join('；') : r.title;
    P(`| ${r.date} | ${r.type} | ${r.economic ? '✓' : ''} | ${topic.slice(0, 58)} | ${kws} |`);
  }
  P('');
}

// ---- 四、配套件：强/中 等级会议日当天，弱/微 等级部门发了什么 ----
// 这是判「有没有牙」最直接的一张表：会议说了方向，当天部委/交易所出了多少条动作。
// 分类口径统一走 corpus-fetch-dept.mjs 的 kindOf()，别在这儿再写一套正则。
//
// 为什么单列「贯彻类」（2026-11-28 新增，这是本轮最重要的一列）：
//   贯彻类 = 执行层当天开会**传达**上级会议精神，标题里有「传达学习/传达贯彻…精神」。
//   它证明的不是"发了份文件"，而是"最高层开了会，执行层当天就接了指令"。
//   实测对照组：
//     2026-10-30 二十届五中全会 → 发改委/外汇局/财政部/证监会 **4 个部门当天传达**
//     2026-11-06 国常会        → **0 条**
//     2026-11-27 国常会（资本市场专题）→ 证监会 **1 条**，18:53《中国证监会传达学习贯彻国务院常务会议精神》
//   但不能拿它当涨跌预测：10-30 那天贯彻类最多（4 条），上证 **−1.44%**。
//   它衡量的是政策传导强度，不是市场反应。市场反应取决于议题能不能直接对上一个可交易变量。
if (existsSync('dept-corpus.jsonl')) {
  const dept = readFileSync('dept-corpus.jsonl', 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const kind = (r) => r.kind || kindOf(r.title, r.text || '');
  const byDate = {};
  for (const r of dept) (byDate[r.date] ||= []).push(r);
  const coverageFrom = dept.reduce((m, r) => (!m || r.date < m ? r.date : m), null);
  const days = Object.keys(byDate).length;
  const all = { 贯彻类: 0, 规则类: 0, 数据发布类: 0, 其他: 0 };
  for (const r of dept) all[kind(r)] = (all[kind(r)] || 0) + 1;

  P('## 四、配套件：会议当天 L3/L4 发了什么', '');
  P(`数据：${dept.length} 条部委/交易所发文，${days} 个有记录的日子，平均每天 ${(dept.length / days).toFixed(1)} 条。**覆盖范围 ${coverageFrom} 起**（更早的会议日没数据，下表直接略过，不充零）。`, '');
  P(`分类：贯彻类 ${all['贯彻类']} / 规则类 ${all['规则类']} / 数据发布类 ${all['数据发布类']} / 其他 ${all['其他']}。`, '');
  P('只数总条数没意义——外汇局每月公布储备/收支这种例行数据会把所有日子填满。分四档，**只有前两档算信息**：', '');
  P('| 档 | 判据 | 含义 |', '| --- | --- | --- |');
  P('| ★★ 贯彻类 | 标题含「传达学习/传达贯彻/学习贯彻…精神」 | 执行层当天开会传达上级会议精神，**最强信号**，几乎不可能是巧合 |');
  P('| ★ 规则类 | 办法/规定/通知/意见/指引/条例/细则/公告/决定/答记者问 | 有文件落地，可能是巧合（部委有自己的发布节奏） |');
  P('| 数据发布类 | 公布/数据/统计/指数/报告/运行情况 | 例行发布，不带信息，**别数它** |');
  P('| 其他 | 会见外宾、集体学习、许可注册等 | 一般无信息 |', '');
  P('| 会议日 | 层级 | 议题 | 当日发文 | ★★贯彻(T+0..T+2) | ★规则(当日) | 传达的部门 |');
  P('| --- | --- | --- | ---: | ---: | ---: | --- |');
  // 「传达」通常不在会议当天——2026-10-29 公报晚上发，四个部委是 10-30 才开会传达。
  // 所以贯彻类必须按 T+0..T+2 窗口数，只数当天会把最强的那次漏掉（10-30 那天 4 条）。
  const plusDays = (iso, n) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const meetings = rows.filter((r) => r.economic && (r.level === 'L1' || r.level === 'L2') && r.date >= coverageFrom);
  for (const m of meetings) {
    const d = byDate[m.date] || [];
    const to = plusDays(m.date, 2);
    const fol = dept.filter((r) => kind(r) === '贯彻类' && r.date >= m.date && r.date <= to);
    const rules = d.filter((r) => kind(r) === '规则类');
    const topic = (m.agenda && m.agenda.length ? m.agenda.join('；') : m.title).replace(/\|/g, '/').slice(0, 40);
    const folTxt = fol
      .map((r) => `${r.date.slice(5)} ${r.time ? r.time + ' ' : ''}${r.sourceName.replace(/^证监会·/, '')}`)
      .join('；') || '—';
    P(`| ${m.date} | ${G(m.level)} | ${topic} | ${d.length} | ${fol.length} | ${rules.length} | ${folTxt.replace(/\|/g, '/')} |`);
  }
  P('');
  P('怎么读这张表：', '');
  P('- **★★ 贯彻类 ≥1** = 执行层当天就接了指令，这件事不是说说。');
  P('- **只有 ★规则类** = 有文件在动，但可能是例行节奏，别直接归因。');
  P('- **只有例行数据 / 一条都没有** = 按纯表态处理。');
  P('- 反面提醒一：同日发文≠为这件事发文。');
  P('- 反面提醒二：**贯彻类不能预测涨跌**。三个实测样本：');
  P('  - 2026-10-29 二十届五中全会（层级 强，传导最强：10-30 发改委/外汇局/财政部/证监会 4 个部门当天传达）→ 10-30 上证 **−1.44%**');
  P('  - 2026-11-06 国常会（层级 中，讲经济形势）→ 0 条贯彻 → 上证 −1.10%');
  P('  - 2026-11-27 国常会（层级 中，专题研究资本市场）→ 1 条贯彻 → 上证 **+3.73%**');
  P('  传导最强的那个反而跌了。区别在**议题有没有直接落在一个可交易标的上**：五中全会议题是五年规划，11-27 的议题就是资本市场本身。');
  P('  所以贯彻类要配合「议题级命中」一起读，不能单看条数。', '');
} else {
  P('## 四、配套件：会议当天 L3/L4 发了什么', '');
  P('（尚未抓取，先跑 `node corpus-fetch-dept.mjs`）', '');
}

writeFileSync(OUT, md.join('\n') + '\n');
console.log(`✓ 已写 ${OUT}（${md.length} 行，语料 ${rows.length} 篇，资本市场相关 ${mktAll.length} 篇，其中议题级 ${mktAgenda.length}）`);
