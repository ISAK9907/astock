import io
P = r"C:\Users\12452\Desktop\deepseek\astock\watch-panic.mjs"
src = io.open(P, encoding="utf-8").read()

start_mark = "      const text ="
end_mark = "      const r = await push(text);"
i = src.index(start_mark)
j = src.index(end_mark, i)

block = '''      const worst = [];
      if (s.maxDt && !s.dtPeakAt) s.dtPeakAt = hhmm;
      if (s.maxIdxDrop && !s.idxLowAt) s.idxLowAt = hhmm;
      if (s.dtPeakAt) worst.push(`跌停 ${s.maxDt} 家（${s.dtPeakAt}）`);
      if (s.touchPeakAt) worst.push(`曾跌停 ${Math.max(s.touch, s.maxTouch || 0)} 家（${s.touchPeakAt}）`);
      if (s.idxLowAt) worst.push(`上证 ${s.maxIdxDrop.toFixed(2)}%（${s.idxLowAt}）`);
      const dtLine = s.touch > 0
        ? `跌停 ${s.dtNow} 家（曾跌停 ${s.touch} 家）· 情绪分 ${(s.sentNow ?? 0).toFixed(1)}`
        : `跌停 ${s.dtNow} 家 · 情绪分 ${(s.sentNow ?? 0).toFixed(1)}`;
      const text =
        `【${L.name}·盘中恐慌】${hhmm}\\n` +
        `${dtLine}\\n` +
        `上证 ${sh.toFixed(2)}% · 创业板 ${(s.idx?.cyb ?? 0).toFixed(2)}%\\n` +
        `今天最差：${worst.join(' / ') || '—'}`;
'''

src = src[:i] + block + src[j:]
io.open(P, "w", encoding="utf-8").write(src)
print("rewrote push block")
