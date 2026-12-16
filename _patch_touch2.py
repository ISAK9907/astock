import io

P = r'C:\Users\12452\Desktop\deepseek\astock\build-dashboard.mjs'
t = io.open(P, encoding='utf-8').read()

old = """  const peakCurve = x ? (x.max ?? Math.max(0, ...touch, ...curve)) : 0;
  const closeCurve = curve.length ? curve[curve.length - 1] : null;
  const peak = Math.max(peakCurve, s?.touch ?? 0);
  const close = s ? s.close : closeCurve;
  return { peak, close };"""
new = """  // ⚠️ 两个来源的家数**不能混着比**：dt-touch 只含「现在还在市」的个股，家数系统性地比
  // dt-stats 的 dt 少（例如 2024-02-05：dt-stats 记 1344 家，dt-touch 记 617 家）。
  // 所以峰值/收盘两个数一律取同一来源：有 dt-touch 就用它自己的 touch/close。
  if (s) return { peak: s.touch, close: s.close };
  const peakCurve = x.max ?? Math.max(0, ...touch, ...curve);
  const closeCurve = curve.length ? curve[curve.length - 1] : null;
  return { peak: peakCurve, close: closeCurve };"""
assert old in t
t = t.replace(old, new, 1)

# 说明里标注口径差异，避免和上面的「跌停家数」对不上时被当成 bug
old2 = """②<b>盘中跌停峰值 ≥ ${INTRADAY_PEAK_MIN} 家、且至少是收盘的 ${INTRADAY_RATIO} 倍</b>"""
new2 = """②<b>盘中跌停峰值 ≥ ${INTRADAY_PEAK_MIN} 家、且至少是收盘的 ${INTRADAY_RATIO} 倍</b>（家数取自同一遍全市场日线扫描：只含当前仍在市的个股，故比上面的 dt 家数略少）"""
assert old2 in t
t = t.replace(old2, new2, 1)

io.open(P, 'w', encoding='utf-8').write(t)
print('ok')
