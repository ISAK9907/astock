/**
 * v-token.mjs —— 刷新同花顺账本 Cookie 里的 `v=` 令牌。
 *
 * 为什么需要：`tzzb.10jqka.com.cn` 的边缘 Nginx 会校验 Cookie 中 `v` 这个令牌里
 * 编码的时间戳。存的 Cookie 是登录那一刻的快照，时间一过，服务端直接返回
 * 「Nginx forbidden.」（HTTP 403，连业务层都没到）—— 看起来像掉登录，其实是
 * 令牌过期。官方页面每发一次请求都会重新计算这个令牌，插件 dsh-ths-holdings
 * 也是这么做的；我们的脚本之前没有，所以白天还能同步、隔天就 403。
 *
 * 令牌格式（对照官方 chameleon v3 脚本，2026-10-18 校验）：
 *   45 字节：bytes[0] 版本=3，bytes[1] 校验和，bytes[2..44] 是 43 字节载荷，
 *   逐字节 XOR 一个会滚动的状态字（state = ~(state * 131)）加密。
 *   载荷里 40..41 是计数器，8..11 是 unix 秒；42 是版本=3。
 * 刷新 = 解密 → 写入当前秒 + 计数器+1 → 重算校验和 → 重新加密。
 *
 * 用法：
 *   import { refreshLedgerCookie } from './v-token.mjs';
 *   const fresh = refreshLedgerCookie(cookie);
 * 返回新 Cookie 串；格式不认识时原样返回（不改坏调用方的凭据）。
 */

function checksum(payload) {
  let value = 0;
  for (const byte of payload) value = ((value << 5) - value + byte) & 0xffffffff;
  return value & 255;
}

const counters = new Map();

export function refreshLedgerCookie(cookie, now = Date.now()) {
  if (typeof cookie !== 'string') return cookie;
  const matches = [...cookie.matchAll(/(?:^|;\s*)v=([^;]*)/g)];
  if (matches.length !== 1) return cookie;
  // matchAll 返回的是「匹配数组的数组」，token 在 [0][1]，写成 [1] 会静默取到 undefined
  const token = matches[0][1];
  if (!/^[A-Za-z0-9_-]{60}$/.test(token)) return cookie;
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.length !== 45 || bytes[0] !== 3) return cookie;

  const payload = Buffer.alloc(43);
  let state = bytes[1];
  for (let i = 0; i < payload.length; i++) {
    payload[i] = bytes[i + 2] ^ (state & 255);
    state = ~(state * 131);
  }
  if (payload[42] !== 3 || checksum(payload) !== bytes[1]) return cookie;

  const seconds = Math.floor(now / 1000);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 4294967295) return cookie;

  const counter = ((counters.get(token) ?? payload.readUInt16BE(40)) + 1) & 65535;
  counters.delete(token);
  if (counters.size >= 32) counters.delete(counters.keys().next().value);
  counters.set(token, counter);

  payload.writeUInt32BE(seconds, 8);
  payload.writeUInt16BE(counter, 40);
  bytes[1] = state = checksum(payload);
  for (let i = 0; i < payload.length; i++) {
    bytes[i + 2] = payload[i] ^ (state & 255);
    state = ~(state * 131);
  }
  const refreshed = bytes.toString('base64url');
  return cookie.replace(/((?:^|;\s*)v=)[^;]*/, (_m, prefix) => prefix + refreshed);
}
