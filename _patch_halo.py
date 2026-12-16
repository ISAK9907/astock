import io

# ── 1) build-dashboard：把「盘中口径」的日子交给图表 ────────────────────────────
P = r'C:\Users\12452\Desktop\deepseek\astock\build-dashboard.mjs'
t = io.open(P, encoding='utf-8').read()

anchor = """<script>window.DTTIERS = ${JSON.stringify(DT_TIERS)};</script>"""
add = """<script>window.DTTOUCH = ${JSON.stringify(
    (() => {
      // 「盘中曾跌停」的日子（含收盘也被标记的那些）——图表用半透明大点再画一圈，
      // 这样两种标记重叠时两层都能看见（用户 2026-10-23 的要求）。
      const out = {};
      for (const [d, v] of Object.entries(dtTouch)) {
        if (!v || v.touch < INTRADAY_PEAK_MIN) continue;
        if (v.close != null && v.touch < v.close * INTRADAY_RATIO) continue;
        out[d] = { peak: v.touch, close: v.close };
      }
      return out;
    })(),
  )};</script>
<script>window.DTTIERS = ${JSON.stringify(DT_TIERS)};</script>"""
assert anchor in t
t = t.replace(anchor, add, 1)

io.open(P, 'w', encoding='utf-8').write(t)
print('build-dashboard: window.DTTOUCH 已注入')

# ── 2) sentiment-chart：散点上叠一圈半透明大点 ────────────────────────────────
C = r'C:\Users\12452\Desktop\deepseek\astock\sentiment-chart.js'
c = io.open(C, encoding='utf-8').read()

old = """    // ---- 散点 ----
    gDots.textContent = '';
    for (let i = a; i <= b; i++) {
      const r = B[i];
      const c = dotColor(r.sent);
      const hit = c !== '#5b8def';
      gDots.appendChild(mk('circle', {
        cx: +xOf(i, span).toFixed(2), cy: +yOf(r.sent).toFixed(2),
        r: hit ? 2.8 : 1.7, fill: c, opacity: hit ? 1 : 0.7,
      }));
    }"""
new = """    // ---- 散点 ----
    gDots.textContent = '';
    // 盘中口径的日子（window.DTTOUCH）：先画一个**饱和度减半、半径大一圈**的底圈，
    // 再把收盘口径的实心点画在上面 —— 重叠时是一枚「光晕 + 实心核」，两层都看得见。
    const INTRA = window.DTTOUCH || {};
    const tierClr = (sent) => tierColor(sent) || (TIERS.length ? TIERS[TIERS.length - 1].color : '#ec4899');
    for (let i = a; i <= b; i++) {
      const r = B[i];
      const intra = INTRA[r.d];
      if (intra) {
        gDots.appendChild(mk('circle', {
          cx: +xOf(i, span).toFixed(2), cy: +yOf(r.sent).toFixed(2),
          r: 4.6, fill: tierClr(r.sent), 'fill-opacity': 0.42, stroke: tierClr(r.sent), 'stroke-opacity': 0.55, 'stroke-width': 0.8,
        }));
      }
    }
    for (let i = a; i <= b; i++) {
      const r = B[i];
      const c = dotColor(r.sent);
      const hit = c !== '#5b8def';
      gDots.appendChild(mk('circle', {
        cx: +xOf(i, span).toFixed(2), cy: +yOf(r.sent).toFixed(2),
        r: hit ? 2.8 : 1.7, fill: c, opacity: hit ? 1 : 0.7,
      }));
    }"""
assert old in c
c = c.replace(old, new, 1)
io.open(C, 'w', encoding='utf-8').write(c)
print('sentiment-chart: 盘中光晕已加')
