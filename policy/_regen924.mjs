import { readFileSync, writeFileSync } from 'node:fs';
import { buildEvent } from './policy-watch.mjs';
const P = (f) => new URL(f, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const press = readFileSync(P('./press-corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))[0];
const corpus = readFileSync(P('./corpus.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const hist = corpus.filter(x => String(x.date) < '2024-09-24').map(x => x.text);
const ev = buildEvent({ date:'2024-09-24', time:'09:15', type:'发布会', title: press.title, url: press.url, level:'L3' }, press.text, hist, { followups:0, rules:0 });
writeFileSync(P('./_sim924-event.json'), JSON.stringify(ev, null, 2), 'utf8');
console.log(ev.stage, ev.score, ev.reasons.length);
