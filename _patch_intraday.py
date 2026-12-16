import io, re

P = r'C:\Users\12452\Desktop\deepseek\astock\build-dashboard.mjs'
t = io.open(P, encoding='utf-8').read()

# ── 1) 读盘中跌停曲线（dt-intraday.json），供「盘中恐慌」判定用
anchor = """// 三档门槛现在挂在**恐慌分位 sent** 上（前 5% / 3% / 1%），与面板刻度同一量纲，"""
add = """// 盘中跌停曲线（dt-intraday.json）：只有 38 天有回填数据。
// 为什么需要：收盘跌停家数是个**快照**——盘中一度 46 家跌停、尾盘拉回收成 12 家，
// 按收盘算这一天根本不算恐慌日，但当天持有人的体感是崩过的。用户 2026-10-23 提的就是这个。
// 口径：盘中峰值 ≥ INTRADAY_PEAK_MIN 家（与面板「60 家记满分」同一把尺）就记为盘中恐慌日，
// 即使收盘已经修复，也要进标记名单，并明确标出「盘中 46 → 收盘 12」这种落差。
const INTRADAY_PEAK_MIN = 60;
let dtIntra = {};
try {
  dtIntra = JSON.parse(readFileSync('dt-intraday.json', 'utf8')).days ?? {};
} catch {
  console.warn('警告: dt-intraday.json 不存在，盘中恐慌日将无法识别');
}
const intradayOf = (d) => {
  const x = dtIntra[d];
  if (!x) return null;
  const curve = Array.isArray(x.curve) ? x.curve : [];
  const touch = Array.isArray(x.touch) ? x.touch : [];
  const peak = x.max ?? Math.max(0, ...touch, ...curve);
  const close = curve.length ? curve[curve.length - 1] : null;
  return { peak, close };
};

// 三档门槛现在挂在**恐慌分位 sent** 上（前 5% / 3% / 1%），与面板刻度同一量纲，"""
assert anchor in t
t = t.replace(anchor, add, 1)

# ── 2) markedDays 改成「收盘标记 ∪ 盘中恐慌」
old = """const markedDays = Object.entries(dtDaily)
  .map(([d, v]) => ({ d, ...v, sent: senti?.daily?.[d]?.sent ?? null }))
  .filter((v) => v.sent != null && v.sent >= (dtStats?.tiers?.[0]?.sentLo ?? 95))
  .sort((a, b) => b.sent - a.sent);"""
new = """const SENT_LO = dtStats?.tiers?.[0]?.sentLo ?? 95;
const closeMarked = Object.entries(dtDaily)
  .map(([d, v]) => ({ d, ...v, sent: senti?.daily?.[d]?.sent ?? null }))
  .filter((v) => v.sent != null && v.sent >= SENT_LO)
  .sort((a, b) => b.sent - a.sent);
const closeMarkedSet = new Set(closeMarked.map((v) => v.d));
// 收盘看不出来、但盘中崩过的那几天：补进标记名单，并带上「峰值 → 收盘」的落差
const intradayMarked = Object.entries(dtIntra)
  .map(([d, x]) => ({ d, intra: intradayOf(d), day: dtDaily[d] }))
  .filter((o) => o.intra && o.intra.peak >= INTRADAY_PEAK_MIN && !closeMarkedSet.has(o.d))
  .map(({ d, intra, day }) => ({
    d,
    ...(day ?? { dt: intra.close ?? 0, cap: 0, mem: 0, big: 0, mid: 0, small: 0, score: 0, type: null }),
    sent: senti?.daily?.[d]?.sent ?? null,
    intra,
    viaIntraday: true,
  }))
  .sort((a, b) => b.intra.peak - a.intra.peak);
const markedDays = [...closeMarked, ...intradayMarked];
if (intradayMarked.length) {
  console.log(`盘中恐慌: 补进 ${intradayMarked.length} 天（收盘没触发、盘中峰值 ≥${INTRADAY_PEAK_MIN} 家）: ${intradayMarked.map((v) => `${v.d}(${v.intra.peak}→${v.intra.close ?? '—'})`).join(' ')}`);
}"""
assert old in t
t = t.replace(old, new, 1)

# ── 3) 列表加「盘中」列，并在表头说明里把两种口径写清楚
old_row = """        <tr><th>日期</th><th>情绪分<em class="tag">0-100</em></th><th>类型</th><th>大/中/小</th><th>市值占比</th></tr>
        ${markedDays
          .map(
            (r) => `<tr><td>${r.d}</td><td>${sentStr(r.d)}<span class="tiny"> 严重度 ${r.score}</span></td>
          <td><i class="mk" style="background:${typeColor[r.type] ?? '#555'}"></i>${r.type ?? '—'}</td>
          <td>${r.big}/${r.mid}/${r.small}</td><td>${r.cap.toFixed(2)}%</td></tr>`,
          )
          .join('')}"""
new_row = """        <tr><th>日期</th><th>情绪分<em class="tag">0-100</em></th><th>盘中峰值 → 收盘</th><th>类型</th><th>大/中/小</th><th>市值占比</th></tr>
        ${markedDays
          .map(
            (r) => `<tr${r.viaIntraday ? ' class="stale"' : ''}><td>${r.d}${r.viaIntraday ? '<span class="tag">盘中</span>' : ''}</td>
          <td>${sentStr(r.d)}<span class="tiny"> 严重度 ${r.score}</span></td>
          <td>${r.intra ? `${r.intra.peak} 家 → ${r.intra.close ?? '—'} 家` : '<span class="tiny">无盘中数据</span>'}</td>
          <td><i class="mk" style="background:${typeColor[r.type] ?? '#555'}"></i>${r.type ?? '—'}</td>
          <td>${r.big}/${r.mid}/${r.small}</td><td>${(r.cap ?? 0).toFixed(2)}%</td></tr>`,
          )
          .join('')}"""
assert old_row in t
t = t.replace(old_row, new_row, 1)

old_note = """「严重度」是绝对强度分 = max(跌停家数/60, 跌停市值占比/1.0, 权重股跌停数/12)。<b>标记日按情绪分筛（门槛 ${dtStats?.tiers?.[0]?.sentLo ?? 74.7}）</b>，共 ${markedDays.length} 天，列表可滚动。</div>"""
new_note = """「严重度」是绝对强度分 = max(跌停家数/60, 跌停市值占比/1.0, 权重股跌停数/12)。<b>标记日有两种来源</b>：①收盘情绪分 ≥ ${SENT_LO}（${closeMarked.length} 天）；②<b>盘中跌停峰值 ≥ ${INTRADAY_PEAK_MIN} 家</b>、收盘已修复（${intradayMarked.length} 天，行内标「盘中」）——只统计收盘会把这一天漏掉。合计 ${markedDays.length} 天，列表可滚动。</div>"""
assert old_note in t
t = t.replace(old_note, new_note, 1)

io.open(P, 'w', encoding='utf-8').write(t)
print('patched build-dashboard.mjs')
