// 取用户实际持仓的日线（个股 + ETF）→ stocks.json
//
// 为什么需要：计划台要判「企稳迹象」，就必须有这几只自己的价格序列。
//   宽基指数的日线（daily-long.json）判不了个股；而个股/ETF 的均线·新低关系必须用它自己的数据算。
//
// ⚠️ 关于"这算不算泄露"：持仓本身用户已确认公开（见 deploy-pages.mjs 的 pa7k3f.json），
//    而历史价格是公开行情数据，所以 stocks.json 可以入库。
//
// 数据源选新浪：东财 push2his 会整段封（UND_ERR_SOCKET，一封几小时），
//    而这个脚本每天都要跑，不能靠一个会长时间不可用的源。
import { writeFileSync, existsSync, readFileSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

/** 用户实际持仓（与 holdings.local.json / pa7k3f.json 保持一致）。只放代码，不放数量/成本 —— 那些在持仓文件里。
 *  2026-10-16 清仓 华特气体(sh688268)、中船特气(sh688146)，加入 科创200ETF(sh589780)、港股互联(sh513770)。
 *  2026-11-02 清仓 中矿资源(sz002738)、科创200ETF；新买 寒武纪、中证2000ETF、科创50ETF。
 *  代码都用**截图市值÷份数/股数**对过账（新浪实时价取同一收盘）：
 *    寒武纪(sh688256)      861.000 × 200   ＝ 172,200.00
 *    中证2000ETF(sh563300) 1.229   × 23,700 ＝ 29,127.30
 *    科创50ETF(sh588000)   1.260   × 22,500 ＝ 28,350.00
 *  注意别认错：科创50ETF 有三只，588080 当日 1.222、588000 才是 1.260。 */
// 标的清单是**活的**，不再硬编码：
//   1. 当前持仓（个股+ETF）从 holdings.local.json 读代码，按前缀推断交易所；
//   2. gap-symbols.json 是「开盘缺口回测」的个股清单（含已清仓标的，清仓不删），
//      加进来是为了让清仓个股的日线继续拉、历史回测不丢。
// 两个源合并去重，保证页面走势图有当前持仓、缺口回测有历史个股。
function prefixOf(code) {
  const c = String(code);
  if (c[0] === '6' || c[0] === '5') return 'sh';            // 沪：股票(600/601/603/605/688) / 基金ETF(51x/56x/58x)
  if (c[0] === '0' || c[0] === '3' || c[0] === '1') return 'sz'; // 深：股票(000/001/002/003) / 创业板(300/301) / 基金(15x/16x)
  if (c[0] === '4' || c[0] === '8') return 'bj';            // 北交所（暂未持仓，留规则）
  return null;
}

function buildSyms() {
  // 返回 [[name, sym], …]，顺序必须和下面 `for (const [name, sym] of SYMS)` 的解构一致。
  // 之前用 Map(sym->name) 再 [...map.entries()] 得到的是 [sym, name]，导致 name/sym 换位，
  // kline 拿「中文名」当 symbol 去请求，新浪一律返回 "null"。这里改成显式 out.push([name, sym])。
  const out = [];
  const seen = new Set();
  const push = (name, sym) => {
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      out.push([name || sym, sym]);
    }
  };
  if (existsSync('holdings.local.json')) {
    const hold = JSON.parse(readFileSync('holdings.local.json', 'utf8'));
    for (const h of hold.holdings || []) {
      const p = prefixOf(h.code);
      if (p && h.code) push(h.name || String(h.code), p + String(h.code));
    }
  }
  if (existsSync('gap-symbols.json')) {
    const gap = JSON.parse(readFileSync('gap-symbols.json', 'utf8'));
    for (const g of gap) if (g.sym) push(g.name || g.sym, g.sym);
  }
  return out;
}

const SYMS = buildSyms();

async function kline(sym, n) {
  const url = `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${n}`;
  // 新浪这个接口会**间歇性**返回字面量 "null"（4 字节，HTTP 200）——不是符号错误，
  // 是它的风控/限流：同一 IP 短时间打多次，就吐 "null" 而不是数据。重试几次通常能拿回来。
  const MAX_TRY = 4;
  for (let attempt = 1; attempt <= MAX_TRY; attempt++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 30000);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://finance.sina.com.cn/' }, signal: ac.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const txt = await r.text();
      if (txt.trim() === 'null' || txt.trim() === '') {
        if (attempt < MAX_TRY) {
          await new Promise((s) => setTimeout(s, 1500 * attempt)); // 退避 1.5s / 3s / 4.5s
          continue;
        }
        throw new Error('新浪连续返回 null（限流），已重试 ' + MAX_TRY + ' 次');
      }
      // 新浪返回的是**不带引号的键**（近似 JSON），要补引号才能 parse（现在也兼容已带引号的键）
      const j = JSON.parse(txt.replace(/([{,]\s*)([a-zA-Z_]+)\s*:/g, '$1"$2":'));
      // 开/高/低/收/量全存：回测「开盘缺口→后续走势」必须要有 open，否则算不了 9:30 的开盘幅度。
      // （新浪日线本来就有 volume，单位=股/份，足够用来判地量/天量/价量配合）。
      return j.map((x) => ({ d: x.day, o: +x.open, h: +x.high, l: +x.low, c: +x.close, v: +x.volume || 0 }))
        .filter((b) => b.d && isFinite(b.c) && isFinite(b.o));
    } finally { clearTimeout(t); }
  }
  throw new Error('unreachable');
}

const prev = existsSync('stocks.json') ? JSON.parse(readFileSync('stocks.json', 'utf8')) : null;
const out = { generatedAt: new Date().toISOString(), source: '新浪财经日线（前复权口径按新浪默认）', series: {} };
let ok = 0, reused = 0;

console.log('  名称        代码        根数   区间                      最新');
for (const [name, sym] of SYMS) {
  let bars = [];
  try { bars = await kline(sym, 1600); } catch (e) { console.warn(`  ! ${name} 抓取失败：${String(e.message).slice(0, 40)}`); }
  const old = prev?.series?.[sym];
  // 新鲜度守卫：新数据末日不能比旧的还旧，否则保留旧的（和 fetch-valuation 同一条铁律）
  // 阈值降到 60：新股（如联讯仪器只有 130 根）也要能进 series，否则缺口回测/企稳判断把它漏掉。
  if (bars.length >= 60 && (!old || bars.at(-1).d >= old.bars.at(-1).d)) {
    out.series[sym] = { name, bars };
    ok++;
    console.log(`  ✓ ${name.padEnd(9)} ${sym.padEnd(11)} ${String(bars.length).padStart(5)}  ${bars[0].d}~${bars.at(-1).d}  ${bars.at(-1).c}`);
  } else if (old) {
    out.series[sym] = old;
    reused++;
    console.log(`  ↺ ${name.padEnd(9)} ${sym.padEnd(11)} 沿用旧数据（${old.bars.length} 根，末日 ${old.bars.at(-1).d}）`);
  } else {
    console.warn(`  ✗ ${name.padEnd(9)} ${sym.padEnd(11)} 无可用数据`);
  }
  await new Promise((s) => setTimeout(s, 500)); // 别把新浪打急
}

if (!Object.keys(out.series).length) { console.error('✗ 一只都没拿到，保留原文件'); process.exit(1); }
writeFileSync('stocks.json', JSON.stringify(out), 'utf8');
console.log(`\nwrote stocks.json  成功 ${ok} / 沿用 ${reused} / 共 ${SYMS.length}`);
