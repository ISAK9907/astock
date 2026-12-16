/**
 * push-log.mjs —— 所有微信推送的唯一出口
 *
 * 为什么要有它（2026-12-03 用户看过链路逻辑图后定的事）：
 *   原来四个脚本（watch-panic / watch-intraday / close-risk / policy-watch）各写一份发送代码，
 *   各自硬编码 cli 路径、各自的错误处理，于是出现四个缺口：
 *     1. 没有统一台账 —— 事后答不了「今天推了几条、分别是什么」
 *     2. 没有送达确认 —— 退出码 0 只代表交给了插件
 *     4. 没有重试、没有静音
 *   这个文件把「发一条消息」收敛成一处：重试、静音、台账都在这里做。
 *
 * 三条约定：
 *   · 任何脚本都不许再直接 execFile dsh-wechat-send，一律 await pushMessage()
 *   · 退出码 3 是「微信窗口关着、插件已排队补发」，不是失败，记 queued、不重试
 *   · 台账 push-events.jsonl 只追加，不修改；正文只存前 300 字（够后面认出是哪条）
 *
 * 用法：
 *   import { pushMessage } from './push-log.mjs';
 *   const r = await pushMessage({ channel: 'intraday', key: 'sz002594|fall|1', grade: '弱', text });
 *
 * CLI：
 *   node push-log.mjs --today             今天推了几条、每条什么、有没有失败
 *   node push-log.mjs --tail 10           最近 10 条
 *   node push-log.mjs --mute 90m          全部静音 90 分钟
 *   node push-log.mjs --mute 2h --channels policy,intraday
 *   node push-log.mjs --unmute
 */
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
export const WECHAT_CLI = 'C:/Users/12452/.dsh/profiles/desktop/node_modules/dsh-wechat-plugin/cli.js';
// 测试时可用环境变量改路径，避免污染真台账
export const LOG_FILE = process.env.PUSH_LOG_FILE || path.join(HERE, 'push-events.jsonl');
/** 微信插件自己的状态文件（含待补发队列）。只读，用来回答「刚才那条到底发出去没有」。 */
export const WECHAT_STATE = process.env.WECHAT_STATE_FILE
  || 'C:/Users/12452/.dsh/wechat/state.json';
export const MUTE_FILE = process.env.PUSH_MUTE_FILE || path.join(HERE, 'push-mute.json');
export const TEXT_KEEP = 300;
export const RETRY_WAITS = [0, 3000, 8000]; // 共 3 次尝试

export const CHANNELS = { panic: '恐慌盯盘', intraday: '持仓盯盘', close: '收盘总结', policy: '政策解读', manual: '手动' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(f, dflt) {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return dflt;
  }
}

/** 北京时间日期（不是本机时区） */
export function bjDate(t = Date.now()) {
  const d = t instanceof Date ? t : new Date(t);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

/**
 * 静音是否生效。until 接受 ISO 字符串；channels 为空或缺省 = 全部通道。
 * 返回 {muted, until, channels, reason, leftMin}
 */
export function muteInfo(now = Date.now()) {
  const m = readJson(MUTE_FILE, null);
  if (!m || !m.until) return { muted: false };
  const t = Date.parse(m.until);
  if (!Number.isFinite(t) || t <= now) return { muted: false, expired: m.until };
  return {
    muted: true,
    until: m.until,
    channels: Array.isArray(m.channels) ? m.channels : [],
    reason: m.reason || '',
    leftMin: Math.round((t - now) / 60000),
  };
}

/** 「90m」「2h」「2026-12-04T09:00」→ ISO 字符串 */
export function parseUntil(s, now = Date.now()) {
  const v = String(s || '').trim();
  const m = v.match(/^(\d+(?:\.\d+)?)\s*(m|min|h|d)$/i);
  if (m) {
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    const ms = unit.startsWith('m') ? n * 60000 : unit === 'h' ? n * 3600000 : n * 86400000;
    return new Date(now + ms).toISOString();
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function writeMute({ until, channels = [], reason = '' }) {
  writeFileSync(MUTE_FILE, JSON.stringify({ until, channels, reason, createdAt: new Date().toISOString() }, null, 1), 'utf8');
}
export function clearMute() {
  if (existsSync(MUTE_FILE)) writeMute({ until: new Date(0).toISOString(), channels: [], reason: 'cleared' });
}

/** 默认发送器：走 dsh-wechat-send。返回 {ok,status,out,err} */
export function defaultSender(cli, text) {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, text], { timeout: 30000 }, (err, so, se) => {
      if (!err) return resolve({ ok: true, status: 0, out: String(so || '').trim(), err: '' });
      const status = typeof err.code === 'number' ? err.code : err.signal ? String(err.signal) : null;
      const msg = String(se || '').trim() || String(err.message || '').split('\n')[0];
      resolve({ ok: false, status, out: String(so || ''), err: msg });
    });
  });
}

function record(entry) {
  try {
    appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n', 'utf8');
  } catch {
    /* 台账写不进去不能影响推送 */
  }
}

/**
 * 发一条消息并记账。永不抛异常，返回值一定带 ok。
 * @param {{channel:string, text:string, key?:string, grade?:string, dry?:boolean, now?:number, sender?:Function, retry?:number[]}} opt
 */
export async function pushMessage(opt) {
  const {
    channel = 'manual',
    text = '',
    key = '',
    grade = '',
    dry = false,
    now = Date.now(),
    sender = defaultSender,
    retry = RETRY_WAITS,
  } = opt || {};

  const t0 = Date.now();
  const base = {
    at: new Date(now).toISOString(),
    channel,
    key,
    grade,
    chars: [...String(text)].length,
    head: String(text).replace(/\n/g, ' / ').slice(0, TEXT_KEEP),
  };

  const m = muteInfo(now);
  if (m.muted && (!m.channels.length || m.channels.includes(channel))) {
    const e = { ...base, ok: true, skipped: 'muted', status: 'muted', tries: 0, ms: 0, note: m.reason || `静音至 ${m.until}` };
    record(e);
    return e;
  }

  if (dry) {
    const e = { ...base, ok: true, skipped: 'dry', status: 'dry', tries: 0, ms: 0 };
    record(e);
    return e;
  }

  let last = { ok: false, status: null, err: '未发出' };
  for (let i = 0; i < retry.length; i++) {
    if (retry[i] > 0) await sleep(retry[i]);
    const r = await sender(WECHAT_CLI, text);
    if (r.ok) {
      const e = { ...base, ok: true, status: 0, tries: i + 1, ms: Date.now() - t0 };
      record(e);
      return e;
    }
    // 退出码 3：窗口关着，插件已进补发队列。算成功，不重试，否则会把同一条排两遍。
    if (r.status === 3) {
      const e = { ...base, ok: true, status: 'queued', tries: i + 1, ms: Date.now() - t0, err: String(r.err || '').slice(0, 160) };
      record(e);
      return e;
    }
    last = r;
  }
  const e = {
    ...base,
    ok: false,
    status: last.status,
    tries: retry.length,
    ms: Date.now() - t0,
    err: String(last.err || '').slice(0, 200),
  };
  // 退出码 0 只说明插件收下了；再看一眼它的待补发队列，能区分「真发出去了」和「其实在排队」。
  if (e.ok && !e.skipped && e.status === 'sent') {
    const back = isStillQueued(text);
    if (back) {
      e.status = 'queued';
      e.queuedTruth = true;
    }
    const n = pendingCount();
    if (n) e.pending = n;
  }
  record(e);
  return e;
}

/**
 * 插件待补发队列（只读）。
 * 微信插件在「窗口关着 / 被拒」时会把消息塞进 state.json 的 pendingNotifications，
 * 等用户下次发消息时一并补发。CLI 退出码 0 只代表「交出去了」，这个才是真的有没有落地。
 */
export function pendingList() {
  try {
    const st = JSON.parse(readFileSync(WECHAT_STATE, 'utf8'));
    return Object.values(st.pendingNotifications || {}).filter((x) => x && typeof x.text === 'string');
  } catch {
    return [];
  }
}

/** 队列里有几条 */
export function pendingCount() {
  return pendingList().length;
}

/** 刚才这段文字是否还躺在队列里（没真送到） */
export function isStillQueued(text) {
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const head = norm(text).slice(0, 30);
  if (!head) return false;
  return pendingList().some((x) => {
    const q = norm(x.text);
    if (!q) return false;
    // 两边都可能更长/更短（插件可能截断、我们可能带尾巴），所以双向比前缀
    return q.startsWith(head) || (q.length >= 10 && head.startsWith(q.slice(0, 30)));
  });
}

/** 读台账（坏行跳过） */
export function readLog() {
  try {
    return readFileSync(LOG_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 某天（北京时间）的推送汇总；dry / muted 单独计数，不算真发 */
export function daySummary(dateIso = bjDate(), rows = readLog()) {
  const day = rows.filter((r) => bjDate(r.at) === dateIso);
  const sent = day.filter((r) => !r.skipped);
  const failed = sent.filter((r) => !r.ok);
  const queued = sent.filter((r) => r.status === 'queued');
  const byChannel = {};
  for (const r of sent) byChannel[r.channel] = (byChannel[r.channel] || 0) + 1;
  return {
    date: dateIso,
    total: sent.length,
    failed: failed.length,
    queued: queued.length,
    muted: day.filter((r) => r.skipped === 'muted').length,
    dry: day.filter((r) => r.skipped === 'dry').length,
    byChannel,
    items: sent,
  };
}

// ---------- CLI ----------
const argv = process.argv.slice(2);

/* ── 按「事项」记账（跨通道去重 + 长期问题降级）──────────────────────
 * 一条消息里可能装着好几件事（寒武纪超限 + 融捷可加一档）。只记「消息」答不了
 * 「这件事是不是昨天也报过、盘中是不是已经提过」，所以另开一个事项台账。
 * subject 约定：`<股票代码或事件键>|<原因>`，如 688256|cap、688256|rise。
 */
export const SUBJ_FILE = process.env.PUSH_SUBJ_FILE || path.join(HERE, 'push-subjects.jsonl');

/** 记一批事项（只记真发出去的；dry/静音由调用方决定是否调用） */
export function noteSubjects(list, at = new Date().toISOString()) {
  if (!Array.isArray(list) || !list.length) return 0;
  const date = bjDate(at);
  const rows = list
    .filter((x) => x && x.subject)
    .map((x) => JSON.stringify({
      date,
      at,
      channel: x.channel || '',
      subject: x.subject,
      sev: x.sev || '',
      name: x.name || '',
    }));
  if (!rows.length) return 0;
  try {
    appendFileSync(SUBJ_FILE, rows.join('\n') + '\n', 'utf8');
  } catch {
    return 0;
  }
  return rows.length;
}

/** 读事项台账（坏行跳过） */
export function readSubjects() {
  try {
    return readFileSync(SUBJ_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 这件事在 <= dateIso 的日子里出现过哪几天 */
export function subjectDays(subject, dateIso = bjDate()) {
  const ds = new Set();
  for (const r of readSubjects()) {
    if (r.subject === subject && typeof r.date === 'string' && r.date <= dateIso) ds.add(r.date);
  }
  return [...ds].sort();
}

/** 这件事今天被哪些通道推过 */
export function subjectChannels(subject, dateIso = bjDate()) {
  const set = new Set();
  for (const r of readSubjects()) {
    if (r.subject === subject && r.date === dateIso) set.add(r.channel);
  }
  return [...set];
}

/**
 * 算「这是第几次、别的通道是不是已经提过」。
 * n 含今天（今天还没记账时 +1），这样文案能写「第 3 次」。
 */
export function subjectRepeat(subject, dateIso = bjDate()) {
  const days = subjectDays(subject, dateIso);
  const hasToday = days.includes(dateIso);
  return {
    days: days.length,
    n: days.length + (hasToday ? 0 : 1),
    first: days[0] || dateIso,
    channels: subjectChannels(subject, dateIso),
  };
}

/** 把 subjectRepeat 的结果变成一句尾巴；没话说就返回空串 */
export function repeatTag(rep, selfChannel = '') {
  const parts = [];
  if (rep && rep.n >= 2) parts.push(`已 ${rep.n} 次`);
  const others = ((rep && rep.channels) || []).filter((c) => c && c !== selfChannel);
  if (others.length) parts.push(`${CHANNELS[others[0]] || others[0]}已提过`);
  return parts.length ? `（${parts.join('，')}）` : '';
}

const IS_MAIN = path.basename(process.argv[1] || '') === 'push-log.mjs';

function main() {
  // 同时支持 --channels=a,b 和 --channels a,b 两种写法
  const arg = (name, dflt = '') => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    if (hit) return hit.slice(name.length + 3);
    const i = argv.indexOf(`--${name}`);
    if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
    return dflt;
  };
  const flag = (name) => argv.includes(`--${name}`);

  if (flag('mute')) {
    const i = argv.indexOf('--mute');
    const until = parseUntil(argv[i + 1] || arg('mute', '60m'));
    if (!until) {
      console.error('✗ 看不懂这个时长：' + (argv[i + 1] || ''));
      process.exitCode = 1;
      return;
    }
    const channels = arg('channels', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    writeMute({ until, channels, reason: 'manual' });
    console.log(`✓ 已静音${channels.length ? '：' + channels.map((c) => CHANNELS[c] || c).join('、') : '（全部通道）'}，至 ${until}`);
    console.log('  恢复：node push-log.mjs --unmute');
    return;
  }
  if (flag('unmute')) {
    clearMute();
    console.log('✓ 已取消静音');
    return;
  }
  const mt = muteInfo();
  if (flag('status')) {
    if (!mt.muted) console.log('静音：未开启');
    else console.log(`静音：${mt.channels.length ? mt.channels.join(',') : '全部通道'}，还剩 ${mt.leftMin} 分钟（至 ${mt.until}）`);
    const l = daySummary();
    const pend = pendingList();
    if (pend.length) {
      const now = Date.now();
      console.log(`插件待补发：${pend.length} 条（等你下次发消息时一并送出）`);
      for (const x of pend.slice(0, 3)) {
        const ago = x.queuedAt ? Math.max(0, Math.round((now - Number(x.queuedAt)) / 60000)) : null;
        console.log(`        ${ago === null ? '' : ago + ' 分钟前'}　${String(x.text || '').replace(/\n/g, ' / ').slice(0, 50)}`);
      }
    }
    console.log(`今天（${l.date}）推送 ${l.total} 条${l.failed ? `，失败 ${l.failed}` : ''}${l.queued ? `，排队补发 ${l.queued}` : ''}${l.muted ? `，静音跳过 ${l.muted}` : ''}`);
    return;
  }
  if (flag('today') || flag('tail') || argv.length === 0) {
    const date = arg('date', bjDate());
    const rows = flag('tail') ? readLog().slice(-Math.max(1, Number(arg('tail', '10')) || 10)) : daySummary(date).items;
    if (!rows.length) {
      console.log(`（${date} 没有推送记录）`);
      return;
    }
    console.log(`=== ${flag('tail') ? '最近' : date} ${rows.length} 条`);
    for (const r of rows) {
      const t = new Date(r.at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
      const st = r.skipped ? r.skipped : r.ok ? (r.status === 'queued' ? '排队补发' : '已发') : '失败';
      console.log(`${t}  ${CHANNELS[r.channel] || r.channel}  ${st}${r.grade ? '  ' + r.grade : ''}  ${r.chars}字`);
      console.log(`        ${r.head.slice(0, 60)}`);
      if (r.err) console.log(`        错误：${r.err.slice(0, 80)}`);
    }
    const s = daySummary(date);
    if (!flag('tail')) {
      console.log(`--- 合计 ${s.total} 条（失败 ${s.failed}、排队 ${s.queued}），静音跳过 ${s.muted}、dry ${s.dry}`);
      console.log('--- 分通道：' + Object.entries(s.byChannel).map(([k, v]) => `${CHANNELS[k] || k} ${v}`).join('，'));
    }
    return;
  }
  console.log('用法：--today | --tail N | --status | --mute 90m [--channels a,b] | --unmute');
}

if (IS_MAIN) main();
