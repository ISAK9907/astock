import { readFileSync } from 'node:fs';
import { singleToCandidate, buildEvent, shouldPush, historyAnchorTexts, stageOf, reasonsFor } from './policy-watch.mjs';
const r = await fetch('https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=100&zhibo_id=152&tag_id=0', { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' } });
const j = await r.json();
const list = j.result.data.feed.list;
const hist = historyAnchorTexts('2026-12-18');
for (const id of ['5289767', '5289761']) {
  const x = list.find(o => String(o.id) === id);
  const text = String(x.rich_text || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const o = { at: String(x.create_time || ''), text, url: String(x.docurl || ''), id };
  const cand = singleToCandidate(o);
  console.log('KEY', cand && cand.eventKey, 'TITLE', cand && cand.title);
  const ev = buildEvent(cand, text, hist, { followups: 0, rules: 0 });
  console.log('score', ev.score, 'cat', ev.category, 'grade', ev.scoreGrade, 'parts', JSON.stringify(ev.scoreParts));
  console.log('stage', ev.stage && ev.stage.name, 'reasons', JSON.stringify(ev.reasons));
  console.log('agenda', JSON.stringify(ev.agenda), 'measures', JSON.stringify(ev.measures), 'phrases', JSON.stringify(ev.phrases));
  console.log('shouldPush', shouldPush(ev));
}
