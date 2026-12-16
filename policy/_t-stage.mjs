import { readFileSync } from 'node:fs';
import { buildEvent, shouldPush } from './policy-watch.mjs';
const P = (f) => new URL(f, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const rows = readFileSync(P('./policy-events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
for (const ev of rows.filter(e => /2026-11-27|2026-11-29-快讯-1231/.test(e.eventKey))) {
  console.log(ev.eventKey, '|', ev.score, '|', ev.category, '|', ev.stage ? ev.stage.name : '(old row)', '|', shouldPush(ev), '|', (ev.reasons||[]).join('；'));
}
const press = readFileSync(P('./press-corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))[0];
const corpus = readFileSync(P('./corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const hist = corpus.filter(x => String(x.date) < '2024-09-24').map(x => x.text);
const ev = buildEvent({ date:'2024-09-24', time:'09:15', type:'发布会', title: press.title, url: press.url, level:'L3' }, press.text, hist, { followups:0, rules:0 });
console.log('9-24', '|', ev.score, '|', ev.stage.name, '|', shouldPush(ev), '|', ev.reasons.join('；'));
