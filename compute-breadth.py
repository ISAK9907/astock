# -*- coding: utf-8 -*-
"""从 tdx-cache 的盘后包算全市场广度全套（不依赖东财池接口——它的历史只有最近 ~30 天）
输出 breadth.json（v2）:
  d: {up,dn,fl,tot,rate, zt,dt,zb,zbRate,maxLb,yizi}
  涨停/跌停用 昨收×涨跌幅上限 四舍五入到分 判断；炸板=最高价触涨停但收盘没封住
"""
import io, os, sys, json, struct, zipfile
from decimal import Decimal, ROUND_HALF_UP

HERE = r'C:\Users\12452\Desktop\deepseek\astock'
CACHE = os.path.join(HERE, 'tdx-cache')


def limit_pct(code, name):
    if 'ST' in name:  # main board ST 5%, 创业/科创 ST 20%
        if code.startswith(('300', '301', '688', '689')):
            return 0.20
        if code.startswith(('92', '43', '83', '87')):
            return 0.30
        return 0.05
    if code.startswith(('300', '301', '688', '689')):
        return 0.20
    if code.startswith(('92', '43', '83', '87')):
        return 0.30
    return 0.10


def r2(x):
    return float(Decimal(str(x)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))


def parse_day(ymd):
    z = zipfile.ZipFile(os.path.join(CACHE, ymd + '.zip'))
    names = set(z.namelist())
    up = dn = fl = 0
    zt = dt = zb = yizi = 0
    rows = []
    for market in ('sh', 'sz', 'bj'):
        cod = market + ymd[2:] + '.cod'
        md1 = market + ymd[2:] + '.md1'
        if cod not in names or md1 not in names:
            continue
        c = z.read(cod); m = z.read(md1)
        for off in range(0, len(c), 150):
            rec = c[off:off + 150]
            code = rec[0:6].rstrip(b'\x00 ').decode('ascii', 'replace')
            if not (code.startswith(('600', '601', '603', '605', '688', '689', '000', '001', '002', '003', '300', '301')) or code.startswith(('920', '43', '83', '87'))):
                continue
            name = rec[40:72].split(b'\x00')[0].decode('gbk', 'replace')
            seq = struct.unpack('<H', rec[32:34])[0]
            b = m[seq * 512:seq * 512 + 512]
            if len(b) != 512:
                continue
            pc = struct.unpack('<d', b[4:12])[0]
            o, h, l, cl = struct.unpack('<4d', b[12:44])
            if not (cl > 0 and pc > 0):
                continue
            tot_ = 1
            if cl > pc: up += 1
            elif cl < pc: dn += 1
            else: fl += 1
            p = limit_pct(code, name)
            lu = r2(pc * (1 + p)); ld = r2(pc * (1 - p))
            is_zt = abs(cl - lu) < 0.005
            is_dt = abs(cl - ld) < 0.005
            if is_zt:
                zt += 1
                if abs(o - lu) < 0.005 and abs(l - lu) < 0.005:
                    yizi += 1
                rows.append(code)
            elif abs(h - lu) < 0.005 and cl < lu - 0.005:
                zb += 1
            elif is_dt:
                dt += 1
    return {'up': up, 'dn': dn, 'fl': fl, 'tot': up + dn + fl, 'rate': round(100.0 * up / (up + dn + fl), 2) if (up + dn + fl) else None,
            'zt': zt, 'dt': dt, 'zb': zb, 'ztCodes': rows}


def main():
    ymds = sorted(f[:-4] for f in os.listdir(CACHE) if f.endswith('.zip'))
    print('zips', len(ymds), ymds[0], ymds[-1])
    out = {}
    streaks = {}
    # 需要上一交易日的 streak 延续 → 用 5 日前的日期序
    for i, ymd in enumerate(ymds):
        r = parse_day(ymd)
        if r['tot'] < 1000:
            continue
        prev_day = (int(ymds[i - 1]) if i else None)
        if prev_day is None:
            streaks = {}
        codes = set(r['ztCodes'])
        newst = {}
        for c in codes:
            newst[c] = streaks.get(c, 0) + 1
        streaks = newst
        r['maxLb'] = max(streaks.values()) if streaks else 0
        r['lb2'] = sum(1 for v in streaks.values() if v >= 2)
        r['zbRate'] = round(100.0 * r['zb'] / (r['zt'] + r['zb']), 1) if (r['zt'] + r['zb']) else None
        del r['ztCodes']
        out[ymd] = r
    outname = sys.argv[1] if len(sys.argv) > 1 else 'breadth.json'
    json.dump(out, io.open(os.path.join(HERE, outname), 'w', encoding='utf-8'), ensure_ascii=False)
    for ymd in ymds[-6:]:
        print(ymd, out[ymd])


if __name__ == '__main__':
    main()
