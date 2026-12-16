import io

# ── 1) 把「盘中口径」日子 + 档位色一起塞进 window.INTRA ─────────────────────────
P = r'C:\Users\12452\Desktop\deepseek\astock\build-dashboard.mjs'
t = io.open(P, encoding='utf-8').read()

old = """<script>window.INTRA = ${JSON.stringify(intra.payload)};</script>"""
new = """<script>window.INTRA = ${JSON.stringify({
      ...intra.payload,
      // 盘中口径的日子（与情绪散点的半透明大圈同一套逻辑）：曲线图上也在对应点画一圈
      intra: (() => {
        const low = DT_TIERS.length ? DT_TIERS[DT_TIERS.length - 1].color : '#ec4899';
        const out = [];
        for (const [d, v] of Object.entries(dtTouch)) {
          if (!v || v.touch < INTRADAY_PEAK_MIN) continue;
          if (v.close != null && v.touch < v.close * INTRADAY_RATIO) continue;
          const sent = senti?.daily?.[d]?.sent ?? null;
          const tier = sent == null ? null : DT_TIERS.find((x) => sent >= x.minSent);
          out.push({ d: d.replace(/-/g, ''), color: tier ? tier.color : low, peak: v.touch, close: v.close });
        }
        return out;
      })(),
    })};</script>"""
assert old in t
t = t.replace(old, new, 1)
io.open(P, 'w', encoding='utf-8').write(t)
print('build-dashboard: window.INTRA.intra 已注入')

# ── 2) 曲线图上画半透明大圈 ───────────────────────────────────────────────────
C = r'C:\Users\12452\Desktop\deepseek\astock\intraday-zoom.js'
c = io.open(C, encoding='utf-8').read()

anchor = """      out += `<line x1="${P.l}" y1="${P.t + ih}" x2="${W - P.r}" y2="${P.t + ih}" stroke="#39414f"/>`;"""
add = """      out += `<line x1="${P.l}" y1="${P.t + ih}" x2="${W - P.r}" y2="${P.t + ih}" stroke="#39414f"/>`;

      // 盘中口径的日子：在三条曲线的当日最后一点上各画一个半透明大圈（饱和度减半、比普通点大一圈）。
      // 与情绪散点图同一套逻辑：和收盘标记重叠时是「光晕 + 实心核」，两层都看得见。
      const HALO = D.intra || [];
      if (HALO.length) {
        const dayIdx = new Map(D.days.map((d, i) => [d, i]));
        D.series.forEach((s, k) => {
          for (const h of HALO) {
            const di = dayIdx.get(h.d);
            if (di == null) continue;
            const a0 = di * GP;
            let last = null;
            for (const p of s.points) if (p[0] >= a0 && p[0] < a0 + GP) last = p;
            if (!last) continue;
            const v = norm(k, last[0], last[1], inst.mode);
            if (v == null) continue;
            out += `<circle cx="${xOf(last[0]).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="6.5" fill="${h.color}" fill-opacity="0.35" stroke="${h.color}" stroke-opacity="0.75" stroke-width="1"/>`;
          }
        });
      }"""
assert anchor in c
c = c.replace(anchor, add, 1)
io.open(C, 'w', encoding='utf-8').write(c)
print('intraday-zoom: 曲线光晕已加')
