/**
 * corpus-replay.mjs —— 用全部历史语料回放 policy-watch 的打分，得到分数分布
 *
 * 为什么要它：policy-watch 的推送阈值（70 / 55）是我拍的，只有 3 个真样本撑着。
 * 有了 100+ 篇历史会议，就能把每一篇都当成「当时发生的事件」跑一遍打分，
 * 看分数分布——阈值该定在哪，由分布决定，不再靠拍。
 *
 * 关键点：每篇只用**它自己之前**的语料做「新说法」对比（historyAnchorTexts(beforeDate)），
 * 否则用未来的语料去判过去的新说法，等于偷看答案。
 *
 * 用法：node corpus-replay.mjs [--all]   默认只回放有资本市场内容的
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildEvent, shouldPush } from './policy-watch.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const P = (f) => path.join(HERE, f);
const rows = readFileSync(P('corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
rows.sort((a, b) => (a.date < b.date ? -1 : 1));

// policy-watch 的 levelOfType 没导出，这里用同一份 taxonomy 自己查，避免两套映射漂移。
const TAX = JSON.parse(readFileSync(P('corpus-taxonomy.json'), 'utf8'));
const MT_LEVEL = {};
for (const m of TAX.meetingTypes || []) MT_LEVEL[m.code] = m.level;
const levelOfType = (t) => MT_LEVEL[t] || 'L3';

const ALL = process.argv.includes('--all');
const out = [];
for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  const hist = rows.slice(0, i); // 只看更早的语料
  const histTexts = hist.map((x) => x.text);
  const cand = {
    date: r.date,
    type: r.type,
    title: r.title,
    url: r.url,
    level: levelOfType(r.type),
    // 必须带分钟级时点（corpus.jsonl 的 pub 字段），否则时点牌在回放里恒为 T3，
    // 与 policy-watch --replay 的口径不一致，11-27 会少 2 分。
    time: (r.pub || '').slice(11, 16),
  };
  const ev = buildEvent(cand, r.text, histTexts, { followups: 0, rules: 0 });
  out.push({
    date: r.date,
    type: r.type,
    level: ev.level,
    levelGrade: ev.levelGrade,
    category: ev.category,
    scoreGrade: ev.scoreGrade,
    verbGrade: ev.verbGrade,
    timingGrade: ev.timingGrade,
    score: ev.score,
    agendaMarket: ev.agendaMarket,
    phrases: ev.phrases,
    push: shouldPush(ev),
    agenda: ev.agenda,
    anchorCount: ev.anchorCount,
  });
}

const show = ALL ? out : out.filter((e) => e.agendaMarket || e.score >= 40);
console.log('日期        类型           层级 分档 分  议题 推送  新说法');
for (const e of show) {
  console.log(
    `${e.date}  ${e.type.padEnd(12)} ${e.levelGrade || '微'}  ${e.category}  ${String(e.score).padStart(3)}  ${e.agendaMarket ? '★' : ' '}  ${e.push ? '推' : '  '}   ${(e.phrases || []).join(',') || '-'}`,
  );
}

const scores = out.map((e) => e.score).sort((a, b) => a - b);
const q = (p) => scores[Math.min(scores.length - 1, Math.floor(p * scores.length))];
console.log(`\n样本 ${out.length} 篇 | 分数 min ${scores[0]} / p25 ${q(0.25)} / p50 ${q(0.5)} / p75 ${q(0.75)} / p90 ${q(0.9)} / max ${scores[scores.length - 1]}`);
console.log(`会推送 ${out.filter((e) => e.push).length} 篇（其中议题级 ${out.filter((e) => e.push && e.agendaMarket).length}）`);
const byCat = { 强: 0, 中: 0, 弱: 0, 微: 0 };
for (const e of out) byCat[e.category] = (byCat[e.category] || 0) + 1;
console.log(`分档 强 ${byCat.强} / 中 ${byCat.中} / 弱 ${byCat.弱} / 微 ${byCat.微}`);
const byScore = { 强: 0, 中: 0, 弱: 0, 微: 0 };
for (const e of out) byScore[e.scoreGrade] = (byScore[e.scoreGrade] || 0) + 1;
console.log(`总分 强 ${byScore.强} / 中 ${byScore.中} / 弱 ${byScore.弱} / 微 ${byScore.微}`);
console.log('\n--- 会被推送的全部事件 ---');
for (const e of out.filter((e) => e.push)) console.log(`${e.date} ${e.type} 强度${e.scoreGrade} ${e.score}分 层级${e.levelGrade} 分档${e.category} 议题=${e.agendaMarket}`);
