/**
 * watch-announcements.mjs —— 持仓公告盯梢（本地模型只做归纳，不做判断）
 *
 * 用户 2026-12-01 原话：
 *   「做 2，1，4 吧，不要造成数据污染，做好备份」
 *   「我希望本地大模型能做一些不需要太高智力的，但是需要长期时间监控的东西」
 *
 * 分工（故意这么切）：
 *   1. 脚本：每 20 分钟查一次持仓 6 个标的的公告列表（东财接口），只做「有没有新公告」这一件事。
 *   2. 本地模型（Ollama qwen3:30b-a3b）：只在新公告出现时醒一次，读正文前 2500 字，
 *      输出 {kind, impact, risk} 三个字段——不判重要性、不判买卖。
 *   3. 规则：kind 落在 ALERT_KINDS 或 risk=true 才推微信，其余只入台账。
 *
 * 数据边界（防污染，用户明确要求）：
 *   · 只读 `holdings.local.json`，绝不写它；
 *   · 状态写 `local-ai/state-ann.json`，台账追加 `local-ai/ann-<YYYY-MM>.jsonl`；
 *   · 每次写状态前先 copy 成 `state-ann.json.bak.<ts>`（保留最近 30 份）；
 *   · 任何一步失败都只影响本轮，不删不改历史文件；
 *   · 抓到的正文落 `local-ai/text/<art_code>.txt`，可回看、可复盘。
 *
 * 用法：
 *   node watch-announcements.mjs            正常跑一轮（发现新公告→模型归纳→按规则推）
 *   node watch-announcements.mjs --dry      只跑不推、不落状态（看会推什么）
 *   node watch-announcements.mjs --no-model 不调模型，只按标题关键词粗分（模型没起来时兜底）
 *   node watch-announcements.mjs --list     只打印最近 10 条公告，不入账
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ASTOCK = join(HERE, '..');
const ARGV = process.argv.slice(2);
const DRY = ARGV.includes('--dry');
const NO_MODEL = ARGV.includes('--no-model');
const LIST_ONLY = ARGV.includes('--list');
const SEED = ARGV.includes('--seed');            // 首次建立基线：只记 seen，不归纳、不推送
const LIMIT = (() => { const a = ARGV.find((x) => x.startsWith('--limit=')); return a ? Math.max(1, Number(a.split('=')[1]) || 1) : 0; })();

const MODEL = process.env.LOCAL_MODEL || 'qwen3:30b-a3b';
const OLLAMA = 'http://127.0.0.1:11434';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

const ALERT_KINDS = new Set(['减持', '问询', '停牌', '诉讼', '质押', '退市', '业绩预亏']);
const FALLBACK_CODES = [
  ['688256', '寒武纪'], ['002594', '比亚迪'], ['002192', '融捷股份'],
  ['513770', '港股互联'], ['563300', '中证2000ETF'], ['588000', '科创50ETF'],
];

function log(...a) { console.log(...a); }
function nowIso() { return new Date().toISOString(); }
function ensureDir(d) { if (!existsSync(d)) mkdirSync(d, { recursive: true }); }

function readJson(p, dflt) {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return dflt; }
}
function writeJsonSafe(p, obj) {
  ensureDir(dirname(p));
  if (existsSync(p)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    copyFileSync(p, `${p}.bak.${ts}`);
    // 只留最近 30 份备份
    const base = `${p}.bak.`;
    const olds = readdirSync(dirname(p)).filter((f) => f.startsWith(base.split('/').pop())).sort();
    for (const f of olds.slice(0, Math.max(0, olds.length - 30))) {
      try { unlinkSync(join(dirname(p), f)); } catch {}
    }
  }
  writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
}

/** 持仓代码从 holdings.local.json 读（只读），读不到用兜底清单 */
function watchList() {
  const h = readJson(join(ASTOCK, 'holdings.local.json'), null);
  const arr = (h && Array.isArray(h.holdings)) ? h.holdings : [];
  const out = [];
  for (const p of arr) {
    const code = String(p.code || p.symbol || '').trim();
    if (/^\d{6}$/.test(code)) out.push([code, String(p.name || '').trim()]);
  }
  return out.length ? out : FALLBACK_CODES;
}

/** Node 的 fetch 在本机对部分东财域名会直接 fetch failed（curl 却正常），
 *  所以失败后退到 curl 再试一次——以本机实测过的方式为准。 */
function curlJson(url, timeout = 12000) {
  const out = execFileSync('curl', ['-s', '--max-time', String(Math.ceil(timeout / 1000)),
    '-H', `User-Agent: ${UA}`, '-H', 'Referer: https://data.eastmoney.com/', url],
  { encoding: 'utf8', timeout: timeout + 3000, maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(out);
}

async function fetchJson(url, timeout = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA, Referer: 'https://data.eastmoney.com/' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } catch (e) {
    try { return curlJson(url, timeout); }
    catch (e2) { throw new Error(`${e.message} / curl: ${String(e2.message).slice(0, 60)}`); }
  } finally { clearTimeout(t); }
}

async function listAnnouncements(code) {
  const url = 'https://np-anotice-stock.eastmoney.com/api/security/ann'
    + `?sr=-1&page_size=10&page_index=1&ann_type=A&client_source=web&stock_list=${code}`;
  const j = await fetchJson(url);
  const list = (j && j.data && j.data.list) || [];
  return list.map((x) => ({
    art: x.art_code,
    code,
    title: String(x.title || '').trim(),
    date: String(x.notice_date || x.display_time || '').slice(0, 10),
    column: (x.columns && x.columns[0] && x.columns[0].column_name) || '',
  }));
}

async function fetchContent(art) {
  const url = `https://np-cnotice-stock.eastmoney.com/api/content/ann?art_code=${art}&client_source=web&page_index=1`;
  // 东财正文接口偶发空响应/ECONNRESET（实测同一 URL 隔几分钟又正常），重试 3 次、退避 1.5s；
  // 仍失败就返回空正文，由标题规则兜底（不阻塞、更不重推）。
  let j = null;
  for (let i = 0; i < 3; i++) {
    try { j = await fetchJson(url, 15000); if (j && j.data) break; } catch {}
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  const d = (j && j.data) || {};
  const text = String(d.notice_content || '').replace(/\u3000/g, ' ').replace(/[ \t]+/g, ' ').trim();
  return { text, title: String(d.notice_title || '').trim(), url: `https://data.eastmoney.com/notices/detail/${art}.html` };
}

/** 规则兜底：模型没起来时，按标题关键词粗分 */
function ruleKind(title) {
  const T = title.replace(/\s/g, '');
  if (/减持/.test(T)) return { kind: '减持', impact: '股东减持类公告', risk: true };
  if (/增持/.test(T)) return { kind: '增持', impact: '股东增持类公告', risk: false };
  if (/问询|关注函|监管函/.test(T)) return { kind: '问询', impact: '交易所问询/监管函', risk: true };
  if (/停牌|终止上市|退市/.test(T)) return { kind: '停牌', impact: '停牌或退市相关', risk: true };
  if (/诉讼|仲裁|处罚/.test(T)) return { kind: '诉讼', impact: '诉讼/处罚相关', risk: true };
  if (/质押/.test(T)) return { kind: '质押', impact: '股份质押相关', risk: true };
  if (/回购/.test(T)) return { kind: '回购', impact: '公司回购', risk: false };
  if (/分红|权益分派|利润分配/.test(T)) return { kind: '分红', impact: '分红/权益分派', risk: false };
  if (/业绩|年度报告|季度报告|预告/.test(T)) return { kind: '业绩', impact: '业绩披露', risk: false };
  if (/激励|持股计划/.test(T)) return { kind: '激励', impact: '股权激励/持股计划', risk: false };
  return { kind: '其它', impact: '其它公告', risk: false };
}

/** 本地模型归纳：只输出 JSON 三字段 */
async function modelSummarize(name, title, text) {
  const prompt = [
    '你在做A股公告的机械归纳，不判断买卖、不给建议。只输出 JSON。',
    `公司：${name}`, `公告标题：${title}`, '正文（可能被截断）：',
    text.slice(0, 2500),
    '',
    '输出格式：{"kind":"分红|增持|减持|回购|激励|业绩|问询|停牌|诉讼|质押|其它","impact":"不超过30字，说这条对持股人意味着什么","risk":true或false}',
    'risk=true 仅当出现：减持、问询/监管函、停牌、退市、诉讼处罚、质押平仓风险、业绩预亏。',
  ].join('\n');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 180000);
  try {
    const r = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL, stream: false, think: false, format: 'json',
        options: { temperature: 0.1, num_predict: 200 },
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) throw new Error('ollama HTTP ' + r.status);
    const j = await r.json();
    const raw = String((j.message && j.message.content) || '').trim();
    const obj = JSON.parse(raw);
    const kind = String(obj.kind || '其它');
    return { kind, impact: String(obj.impact || '').slice(0, 40), risk: !!obj.risk, by: 'model' };
  } finally { clearTimeout(t); }
}

function pushWeChat(text) {
  const cli = join(process.env.USERPROFILE || '', '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-wechat-plugin', 'cli.js');
  if (!existsSync(cli)) { log('  ! 找不到微信 cli，跳过推送'); return false; }
  try {
    execFileSync(process.execPath, [cli, text], { stdio: 'ignore', timeout: 30000 });
    return true;
  } catch (e) { log('  ! 推送失败：' + e.message.slice(0, 80)); return false; }
}

function backupInfo() {
  const dir = HERE;
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => !f.endsWith('.mjs')) : [];
  return files.length;
}

async function main() {
  ensureDir(HERE);
  ensureDir(join(HERE, 'text'));
  const statePath = join(HERE, 'state-ann.json');
  const state = readJson(statePath, { seen: {}, lastRun: '' });
  const list = watchList();
  log(`[公告盯梢] ${nowIso()} 标的 ${list.length}：${list.map((x) => x[1] || x[0]).join('、')}${DRY ? '（dry）' : ''}`);

  const fresh = [];
  for (const [code, name] of list) {
    let items = [];
    try { items = await listAnnouncements(code); }
    catch (e) { log(`  ! ${name || code} 列表失败：${e.message.slice(0, 60)}`); continue; }
    const today = new Date().toISOString().slice(0, 10);
    for (const it of items) {
      if (it.date && it.date < '2026-01-01') continue;      // 太久的历史不入账
      if (state.seen[it.art]) continue;
      if (it.date > today) continue;                         // 接口会带未来日期，跳过
      fresh.push({ ...it, name: name || code });
    }
    log(`  · ${name || code}：${items.length} 条公告${items[0] ? '，最新 ' + items[0].date + ' ' + items[0].title.slice(0, 22) : ''}`);
  }

  if (LIST_ONLY) { for (const f of fresh.slice(0, 10)) log('   ', f.date, f.name, f.title.slice(0, 40)); return; }

  if (SEED) {
    // 首次运行：把当前能看到的都记成已读，避免一上来把历史公告当新闻推一遍
    for (const f of fresh) state.seen[f.art] = f.date || today0();
    state.lastRun = nowIso();
    state.seededAt = nowIso();
    writeJsonSafe(statePath, state);
    log(`  已建立基线：记为已读 ${fresh.length} 条（未归纳、未推送）`);
    return;
  }

  const todo = LIMIT ? fresh.slice(0, LIMIT) : fresh;
  log(`  新公告 ${todo.length} 条${fresh.length > todo.length ? `（共 ${fresh.length}，本轮只处理 ${todo.length}）` : ''}`);
  const monthFile = join(HERE, `ann-${new Date().toISOString().slice(0, 7)}.jsonl`);
  const pushes = [];

  for (const f of todo) {
    let body = '';
    try {
      const c = await fetchContent(f.art);
      body = c.text;
      writeFileSync(join(HERE, 'text', `${f.art}.txt`), body, 'utf8');
    } catch (e) { log(`  ! 正文失败 ${f.art}：${e.message.slice(0, 60)}`); }

    let res;
    if (NO_MODEL || !body) res = ruleKind(f.title);
    else {
      try { res = await modelSummarize(f.name, f.title, body); }
      catch (e) { log(`  ! 模型失败，退回规则：${e.message.slice(0, 60)}`); res = ruleKind(f.title); }
    }
    const rec = {
      at: nowIso(), code: f.code, name: f.name, art: f.art, date: f.date,
      title: f.title, column: f.column, url: `https://data.eastmoney.com/notices/detail/${f.code}/${f.art}.html`,
      kind: res.kind, impact: res.impact, risk: !!res.risk, by: res.by || 'rule',
      alerted: false,
    };
    const alert = rec.risk || ALERT_KINDS.has(rec.kind);
    rec.alerted = alert;
    if (alert) pushes.push(rec);

    if (!DRY) {
      ensureDir(dirname(monthFile));
      writeFileSync(monthFile, JSON.stringify(rec) + '\n', { flag: 'a', encoding: 'utf8' });
      state.seen[f.art] = f.date || today0();
    }
    log(`    · ${f.name}｜${rec.kind}${rec.risk ? '⚠' : ''}｜${f.title.slice(0, 30)}｜${rec.impact}`);
  }

  // 推送：一条消息汇总，避免刷屏
  if (pushes.length && !DRY) {
    const lines = pushes.slice(0, 6).map((r) => `· ${r.name}：${r.kind}｜${r.impact}\n  ${r.title.slice(0, 40)}`);
    const text = `【持仓公告 ${pushes.length} 条】\n${lines.join('\n')}\n（其余只入台账，不打扰）`;
    if (pushWeChat(text)) log('  已推微信');
  } else if (pushes.length) {
    log(`  dry：本应推 ${pushes.length} 条`);
  }

  if (!DRY) {
    state.lastRun = nowIso();
    state.lastCount = fresh.length;
    writeJsonSafe(statePath, state);
    log(`  状态已存（备份 ${backupInfo()} 个文件）`);
  }
}

function today0() { return new Date().toISOString().slice(0, 10); }

main().catch((e) => { console.error('[公告盯梢] 失败：', e && e.stack || e); process.exitCode = 1; });
