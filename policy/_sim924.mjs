import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { buildEvent, shouldPush } from './policy-watch.mjs';
const P = (f) => new URL(f, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const rows = readFileSync(P('./press-corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const r = rows[0];
const corpus = readFileSync(P('./corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const hist = corpus.filter(x => String(x.date) < '2024-09-24').map(x => x.text);
for (const time of ['09:15', '10:30', '18:51']) {
  const cand = { date: '2024-09-24', time, type: '发布会', title: r.title, url: r.url, level: 'L3' };
  const ev = buildEvent(cand, r.text, hist, { followups: 0, rules: 0 });
  ev.eventKey = `2024-09-24-发布会-${time.replace(':','')}`;
  console.log(time, 'score', ev.score, JSON.stringify(ev.scoreParts), 'cat', ev.category, 'timing', ev.timing, 'push', shouldPush(ev), 'phrases', (ev.phrases||[]).slice(0,3));
  if (time === '09:15') writeFileSync(P('./_sim924-event.json'), JSON.stringify(ev, null, 2), 'utf8');
}
