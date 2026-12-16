import io

C = r'C:\Users\12452\Desktop\deepseek\astock\candles.js'
t = io.open(C, encoding='utf-8').read()

# 1) 在 tierColor 之后加一个「盘中口径」判定 + 取色（收盘没到档位就用最低档粉）
anchor = """  const daySent = (d) => (DT[d] && DT[d].sent != null ? DT[d].sent : null);"""
add = """  const daySent = (d) => (DT[d] && DT[d].sent != null ? DT[d].sent : null);
  // 盘中口径（与情绪散点、指数曲线同一套）：盘中曾跌停 ≥60 家、且至少是收盘的 1.5 倍。
  // 收盘没到档位的日子取最低档颜色，画成半透明大圈，和收盘标记叠在一起也能分辨。
  const INTRADAY = (() => {
    const o = {};
    const src = window.DTTOUCH || {};
    for (const [d, v] of Object.entries(src)) {
      if (!v || !(v.peak >= 60)) continue;
      if (v.close != null && v.peak < v.close * 1.5) continue;
      o[d] = { peak: v.peak, close: v.close };
    }
    return o;
  })();
  const intraColor = (d) => {
    const s = daySent(d);
    const c = s == null ? null : tierColor(s);
    return c || '#ec4899';
  };"""
assert anchor in t
t = t.replace(anchor, add, 1)

# 2) 蜡烛画完之后，在盘中口径那天的收盘价上画一圈（半透明、比标记条大一圈）
old_body_end = """      s += `<g clip-path="url(#${clipId})">${body}</g>`;"""
new_body_end = """      s += `<g clip-path="url(#${clipId})">${body}</g>`;

      // 盘中口径的日子：在当天 K 线收盘价上画半透明大圈（饱和度减半、比收盘标记大一圈）
      let halos = '';
      for (let i = a; i <= b; i++) {
        const d = B[i].d;
        if (!INTRADAY[d]) continue;
        const cx = xOf(i);
        if (cx < P.l - 2 || cx > W - P.r + 2) continue;
        const col = intraColor(d);
        halos += `<circle cx="${cx.toFixed(1)}" cy="${yOf(B[i].c).toFixed(1)}" r="6.5" fill="${col}" fill-opacity="0.32" stroke="${col}" stroke-opacity="0.75" stroke-width="1"/>`;
      }
      s += `<g clip-path="url(#${clipId})">${halos}</g>`;"""
assert old_body_end in t
t = t.replace(old_body_end, new_body_end, 1)

# 3) 底部标记条：盘中口径的日子再加一条半透明、略高的条（在实心条上方）
old_marks = """        marks += `<rect x="${(cx - w / 2).toFixed(1)}" y="${(P.t + priceH - 4.5).toFixed(1)}" width="${w.toFixed(1)}" height="4.5" fill="${col}"/>`;"""
new_marks = """        marks += `<rect x="${(cx - w / 2).toFixed(1)}" y="${(P.t + priceH - 4.5).toFixed(1)}" width="${w.toFixed(1)}" height="4.5" fill="${col}"/>`;"""
assert old_marks in t

old_loop_end = """        marks += `<rect x="${(cx - w / 2).toFixed(1)}" y="${(P.t + priceH - 4.5).toFixed(1)}" width="${w.toFixed(1)}" height="4.5" fill="${col}"/>`;
      }
      s += `<g clip-path="url(#${clipId})">${marks}</g>`;"""
new_loop_end = """        marks += `<rect x="${(cx - w / 2).toFixed(1)}" y="${(P.t + priceH - 4.5).toFixed(1)}" width="${w.toFixed(1)}" height="4.5" fill="${col}"/>`;
      }
      // 盘中口径：实心条上方再加一条半透明、略宽的条（两层叠加都能看见）
      for (let i = a; i <= b; i++) {
        const d = B[i].d;
        if (!INTRADAY[d]) continue;
        const cx = xOf(i), w = Math.max(bw, 2.5) * 1.9;
        const col = intraColor(d);
        marks += `<rect x="${(cx - w / 2).toFixed(1)}" y="${(P.t + priceH - 8).toFixed(1)}" width="${w.toFixed(1)}" height="3.2" fill="${col}" fill-opacity="0.45" rx="1"/>`;
      }
      s += `<g clip-path="url(#${clipId})">${marks}</g>`;"""
assert old_loop_end in t
t = t.replace(old_loop_end, new_loop_end, 1)

io.open(C, 'w', encoding='utf-8').write(t)
print('candles.js: 日K 光晕 + 半透明标记条已加')
