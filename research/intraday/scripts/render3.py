# -*- coding: utf-8 -*-
"""分时图卡 v3：50 点（含 9:30 / 13:00）、纵轴自适应、均价线按成交额校准"""
import json, sys, math
from PIL import Image, ImageDraw, ImageFont

D = json.load(open('.shot/shape-min2.json', encoding='utf-8'))
S = 2
PW, PH = 600, 300          # 单面板
GX, GY = 30, 50            # 面板间距
COLS, ROWS = 3, 2
W = PW * COLS + GX * (COLS - 1)
H = (PH + 46) * ROWS + GY * (ROWS - 1)
BLUE = (46, 86, 158)
AMBER = (206, 150, 78)
RED = (198, 78, 64)
GREEN = (46, 150, 112)
INK = (34, 34, 34)
MUT = (150, 150, 150)
GRID = (228, 228, 228)
WHITE = (255, 255, 255)


def font(sz, bold=False):
    for p in ('C:/Windows/Fonts/msyhbd.ttc' if bold else 'C:/Windows/Fonts/msyh.ttc',
              'C:/Windows/Fonts/simhei.ttf'):
        try:
            return ImageFont.truetype(p, sz * S)
        except Exception:
            pass
    return ImageFont.load_default()


F9, F11, F13, F15 = font(9), font(11), font(13), font(15, True)


def nice_step(m):
    for c in (1, 2, 2.5, 5):
        for e in (0, 1):
            pass
    v = m / 4.0
    p = 10 ** math.floor(math.log10(v))
    for k in (1, 2, 2.5, 5, 10):
        if k * p >= v:
            return k * p
    return 10 * p


def panel(img, d, x0, y0):
    dr = ImageDraw.Draw(img)
    px0, py0, px1, py1 = x0 + 44 * S, y0 + 30 * S, x0 + PW * S - 6 * S, y0 + (PH - 16) * S
    ys, vw = d['y'], d['vw']
    M = max(max(abs(v) for v in ys), max(abs(v) for v in vw), 0.8)
    lim = M * 1.08
    step = nice_step(lim)
    lim = math.ceil(lim / step) * step

    vh = 0.16

    def X(i):
        return px0 + (px1 - px0) * i / 49.0

    def Y(v):
        return py0 + (py1 - py0) * (1 - vh) * (0.5 - v / (2 * lim))

    # 网格与刻度
    k = -lim
    while k <= lim + 1e-9:
        y = Y(k)
        if abs(k) < 1e-9:
            dr.line([px0, y, px1, y], fill=(200, 200, 200), width=1)
        else:
            dr.line([px0, y, px1, y], fill=GRID, width=1)
        dr.text((px0 - 5 * S, y - 5 * S), ('%+.1f%%' % k) if abs(k) < 0.05 or step < 0.05 else ('%+.0f%%' % k),
                font=F9, fill=MUT, anchor='ra')
        k += step

    # 午休分隔
    dr.line([X(24), py0, X(24), py1], fill=(214, 214, 214), width=1)
    # 量柱
    vmax = max(d['v']) or 1
    base = py1
    for i in range(48):
        c = ys[i] >= (ys[i - 1] if i else ys[0])
        bh = (py1 - py0) * vh * d['v'][i] / vmax
        xa = X(i + 1) - 1.0 * S
        dr.line([xa, base, xa, base - bh], fill=RED if c else GREEN, width=2 * S)

    # 每根 5 分钟 K 线的高低包络（浅色），补回 bar 内极值
    if 'hi48' in d:
        for i in range(48):
            xi = i + 1 if i < 24 else i + 2
            xa = X(xi)
            dr.line([xa, Y(d['hi48'][i]), xa, Y(d['lo48'][i])], fill=(196, 212, 232), width=2 * S)

    # 均价线
    dr.line([(X(i), Y(v)) for i, v in enumerate(vw)], fill=AMBER, width=2 * S, joint='curve')
    # 价格线
    dr.line([(X(i), Y(v)) for i, v in enumerate(ys)], fill=BLUE, width=2 * S, joint='curve')

    # 标题
    col = RED if d['chg'] >= 0 else GREEN
    dr.text((x0 + 2 * S, y0 + 8 * S), d['d'], font=F15, fill=INK)
    dr.text((px1, y0 + 8 * S), '%+.2f%%' % d['chg'], font=F15, fill=col, anchor='ra')
    dr.text((x0 + 2 * S, y0 + (PH - 14) * S), '缩放 ±%.0f%%' % lim, font=F9, fill=MUT)
    dr.text((px0, y0 + (PH - 14) * S), '9:30', font=F9, fill=MUT, anchor='la')
    dr.text((px1, y0 + (PH - 14) * S), '15:00', font=F9, fill=MUT, anchor='ra')
    hi = max(ys); lo = min(ys)
    dr.text((px1 - 62 * S, y0 + (PH - 14) * S), '高%+.1f 低%+.1f 早%+.1f' % (hi, lo, d['am']), font=F9, fill=MUT, anchor='ra')


for si in range(0, len(D), COLS * ROWS):
    chunk = D[si:si + COLS * ROWS]
    img = Image.new('RGB', (W * S, H * S), WHITE)
    dr = ImageDraw.Draw(img)
    dr.text((0, 6 * S), '寒武纪 688256 · 分时图卡 v3（50 点 / 纵轴自适应 ±8% 留白 / 均价线按日成交额校准）',
            font=F13, fill=INK)
    for i, d in enumerate(chunk):
        r, c = divmod(i, COLS)
        panel(img, d, c * (PW + GX) * S, (r * (PH + 46) + GY) * S)
    n = si // (COLS * ROWS)
    out = '.shot/sheet3-%02d.png' % n
    img.save(out)
    print(out, len(chunk))
