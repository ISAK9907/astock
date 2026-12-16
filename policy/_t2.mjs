import { readFileSync, existsSync } from 'node:fs';
import { stageOf, reasonsFor } from './policy-watch.mjs';
const P = (f) => new URL(f, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const rows = readFileSync(P('./policy-events.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l));
for (const k of ['2026-11-27-国常会','2026-11-27-证监会','2026-11-29-快讯-1231','2026-11-29-快讯-1255']) {
  const ev = rows.find(r=>r.eventKey===k); if(!ev){console.log(k,'(missing)');continue;}
  const tf = P(`./policy-text-${k}.txt`);
  const body = existsSync(tf) ? readFileSync(tf,'utf8') : '';
  const st = stageOf(ev, body);
  console.log(k, '|', ev.score, '|', st.name, '| body', body.length, '|', reasonsFor({...ev, stage: st}).slice(0,4).join('；'));
}
