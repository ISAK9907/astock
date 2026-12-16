import io

P = r'C:\Users\12452\Desktop\deepseek\astock\build-dashboard.mjs'
t = io.open(P, encoding='utf-8').read()

old = """const intradayOf = (d) => {
  const x = dtIntra[d];
  if (!x) return null;
  const curve = Array.isArray(x.curve) ? x.curve : [];
  const touch = Array.isArray(x.touch) ? x.touch : [];
  const peak = x.max ?? Math.max(0, ...touch, ...curve);
  const close = curve.length ? curve[curve.length - 1] : null;
  return { peak, close };
};"""
new = """// 第二份数据：dt-touch.json = 全窗口「日线最低价触及跌停价」的家数（fetch-dt-touch.py 产出）。
// dt-intraday.json 只覆盖收盘已触发的标记日，样本里 peak 永远≈close；要识别
// 「盘中崩、收盘修复」的日子必须靠这份全窗口扫描。
let dtTouch = {};
try {
  dtTouch = JSON.parse(readFileSync('dt-touch.json', 'utf8')).days ?? {};
} catch {
  console.warn('警告: dt-touch.json 不存在，盘中恐慌只能依赖 38 天的分钟级样本');
}
// 相对口径：盘中峰值至少是收盘的 1.5 倍才算「盘中崩过、收盘修复」，否则就是整天封死
// （那种日子收盘口径本来就会标记，不需要盘中口径再补一遍）。
const INTRADAY_RATIO = 1.5;
const intradayOf = (d) => {
  const x = dtIntra[d];
  const s = dtTouch[d];
  if (!x && !s) return null;
  const curve = Array.isArray(x?.curve) ? x.curve : [];
  const touch = Array.isArray(x?.touch) ? x.touch : [];
  const peakCurve = x ? (x.max ?? Math.max(0, ...touch, ...curve)) : 0;
  const closeCurve = curve.length ? curve[curve.length - 1] : null;
  const peak = Math.max(peakCurve, s?.touch ?? 0);
  const close = s ? s.close : closeCurve;
  return { peak, close };
};"""
assert old in t
t = t.replace(old, new, 1)

old2 = """  .filter((o) => o.intra && o.intra.peak >= INTRADAY_PEAK_MIN && !closeMarkedSet.has(o.d))"""
new2 = """  .filter((o) => o.intra && o.intra.peak >= INTRADAY_PEAK_MIN && !closeMarkedSet.has(o.d)
    && (o.intra.close == null || o.intra.peak >= o.intra.close * INTRADAY_RATIO))"""
assert old2 in t
t = t.replace(old2, new2, 1)

# 候选来源：dt-touch 覆盖全窗口，dt-intraday 只有 38 天 → 取并集
old3 = """const intradayMarked = Object.entries(dtIntra)"""
new3 = """const intradayMarked = [...new Set([...Object.keys(dtTouch), ...Object.keys(dtIntra)])]"""
assert old3 in t
t = t.replace(old3, new3, 1)

old4 = """  .map(([d, x]) => ({ d, intra: intradayOf(d), day: dtDaily[d] }))"""
new4 = """  .map((d) => ({ d, intra: intradayOf(d), day: dtDaily[d] }))"""
assert old4 in t
t = t.replace(old4, new4, 1)

old_note = """②<b>盘中跌停峰值 ≥ ${INTRADAY_PEAK_MIN} 家</b>、收盘已修复（${intradayMarked.length} 天，行内标「盘中」）——只统计收盘会把这一天漏掉。"""
new_note = """②<b>盘中跌停峰值 ≥ ${INTRADAY_PEAK_MIN} 家、且至少是收盘的 ${INTRADAY_RATIO} 倍</b>（即盘中崩过、收盘明显修复，${intradayMarked.length} 天，行内标「盘中」）——只统计收盘会把这一天漏掉。"""
assert old_note in t
t = t.replace(old_note, new_note, 1)

io.open(P, 'w', encoding='utf-8').write(t)
print('patched for dt-touch.json')
