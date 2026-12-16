"""按实时行情重算持仓市值/盈亏（股数与成本仍取同花顺账本）。

用法：node 无关，纯 python。
  python live-revalue.py            # 只算并打印
  python live-revalue.py --write    # 写回 holdings.local.json 与 pa7k3f.json
"""
import json
import os
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL = os.path.join(HERE, 'holdings.local.json')
PUBLIC = os.path.join(HERE, 'pa7k3f.json')


def q(code, market):
    m = market or ('sh' if code[0] in '56' else 'sz')
    return m + code


def fetch_quotes(codes):
    url = 'https://qt.gtimg.cn/q=' + ','.join('s_' + c for c in codes)
    req = urllib.request.Request(url, headers={'Referer': 'https://gu.qq.com/'})
    raw = urllib.request.urlopen(req, timeout=10).read().decode('gbk', 'ignore')
    out = {}
    for line in raw.strip().split(';'):
        if '=' not in line:
            continue
        _, v = line.split('=', 1)
        f = v.strip().strip('"').split('~')
        if len(f) < 6:
            continue
        code = f[2]
        try:
            price = float(f[3])
            pct = float(f[5])
        except ValueError:
            continue
        if price <= 0:
            continue
        out[code] = {'price': price, 'pct': pct,
                     'prev': round(price / (1 + pct / 100.0), 3)}
    return out


def r2(x):
    return round(x + 1e-9, 2)


def main():
    write = '--write' in sys.argv
    d = json.load(open(LOCAL, encoding='utf-8'))
    hs = d['holdings']
    quotes = fetch_quotes([q(h['code'], h.get('market')) for h in hs])
    acc = d['account']
    cash = float(acc.get('cash') or 0)
    mv = pnl = day = 0.0
    for h in hs:
        k = q(h['code'], h.get('market'))
        qt = quotes.get(h['code'])
        if not qt:
            print('  ! 没取到行情', h['name'], h['code'])
            mv += float(h.get('value') or 0)
            pnl += float(h.get('pnl') or 0)
            day += float(h.get('dayPnl') or 0)
            continue
        qty = float(h.get('qty') or 0)
        cost = float(h.get('cost') or 0)
        old_price = float(h.get('price') or 0)
        old_pnl = float(h.get('pnl') or 0)
        value = qty * qt['price']
        if qty and cost > 0:
            p = qty * (qt['price'] - cost)
        elif qty and old_price > 0:
            # 成本缺字段（账本没给）时，按价格变动增量调整原盈亏
            p = old_pnl + qty * (qt['price'] - old_price)
        else:
            p = old_pnl
        dp = qty * (qt['price'] - qt['prev'])
        h['price'] = round(qt['price'], 3)
        h['value'] = r2(value)
        h['pnl'] = r2(p)
        h['pnlpct'] = round(p / (qty * cost) * 100, 2) if qty and cost else None
        h['dayPnl'] = r2(dp)
        h['dayPct'] = round(qt['pct'], 2)
        mv += value
        pnl += p
        day += dp
        print('  %-10s %6.0f × %-8.3f = %10.2f  %+9.2f  %+6.2f%%' %
              (h['name'], qty, qt['price'], value, p, qt['pct']))
    assets = cash + mv
    acc['marketValue'] = r2(mv)
    acc['assets'] = r2(assets)
    acc['pnl'] = r2(pnl)
    acc['dayPnl'] = r2(day)
    acc['posPct'] = round(mv / assets * 100, 2) if assets else 0
    d['updatedAt'] = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime())
    d['source'] = '同花顺投资账本（股数/成本）+ 腾讯行情（实时价）'
    d['note'] = '市值 %.2f，浮盈 %.2f，当日 %+.2f；价格取自腾讯行情，股数与成本取自同花顺账本。' % (mv, pnl, day)
    d['revaluedAt'] = d['updatedAt']
    print('\n总资产 %.2f  市值 %.2f  现金 %.2f  浮盈 %.2f  当日 %+.2f  仓位 %.2f%%'
          % (assets, mv, cash, pnl, day, acc['posPct']))
    if write:
        for p in (LOCAL, PUBLIC):
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(d, f, ensure_ascii=False, indent=1)
        print('已写回', LOCAL, '和', PUBLIC)


if __name__ == '__main__':
    main()
