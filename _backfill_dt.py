"""把缺失的 dt-counts 交易日补回来（只补缺失日，不覆盖已有值）。
数据来源：
  1) astock-dashboard.html 里的 window.PUSHLOG（每日推送文本已含 跌停家数 / 跌停市值占比 / 权重股跌停）
  2) 东财跌停池（少数仍可取到的历史日，可拿到完整市值分层）
补出来的记录 big/mid/small 缺失 → 标 _est:'pushlog'，由 analyze-dt 判为「类型未知」而不是乱贴标签。
"""
import io, json, re, os, sys, subprocess
ROOT = r"C:\Users\12452\Desktop\deepseek\astock"
sys.stdout.reconfigure(encoding='utf-8')

caps = json.load(io.open(os.path.join(ROOT, 'caps.json'), encoding='utf-8'))['caps']
allCap = sum(c.get('cap') or 0 for c in caps)
memN = 0
try:
    cons = json.load(io.open(os.path.join(ROOT, 'constituents.json'), encoding='utf-8'))
    s = set()
    for k in ('hs300', 'zz500'):
        for m in cons.get(k) or []:
            s.add(m['code'])
    memN = len(s)
except Exception:
    pass

dc = json.load(io.open(os.path.join(ROOT, 'dt-counts.json'), encoding='utf-8'))
counts = dc['counts']
miss = json.load(io.open(os.path.join(ROOT, '_missing_dt.json'), encoding='utf-8'))

html = io.open(os.path.join(ROOT, 'astock-dashboard.html'), encoding='utf-8').read()
m = re.search(r'window\.PUSHLOG\s*=\s*(\[.*?\]);</script>', html, re.S)
pl = {p['date']: p['body'] for p in json.loads(m.group(1))}


def parse(body):
    dt = re.search(r'跌停\s*(\d+)', body)
    cap = re.search(r'跌停市值占比\s*([\d.]+)%', body)
    mem = re.search(r'权重股\s*(\d+)', body)
    if not (dt and cap):
        return None
    return int(dt.group(1)), float(cap.group(1)), int(mem.group(1)) if mem else 0


def rec_from_pushlog(d):
    b = pl.get(d)
    if not b:
        return None
    p = parse(b)
    if not p:
        return None
    dt, capPct, mem = p
    r = {k: 0 for k in ['dt', 'n', 'dtCap', 'allCap', 'big', 'mid', 'small',
                        'mBig', 'mMid', 'mSmall', 'mem', 'memN', 'noCap', 'zt']}
    r['dt'] = dt
    r['n'] = len(caps)
    r['allCap'] = allCap
    r['dtCap'] = round(capPct / 100 * allCap)
    r['mem'] = mem
    r['memN'] = memN
    r['_est'] = 'pushlog'
    return r


added, skipped = [], []
for d in miss:
    if d in counts:
        skipped.append((d, 'already'))
        continue
    r = rec_from_pushlog(d)
    if r:
        counts[d] = r
        added.append(d)
    else:
        skipped.append((d, 'no-source'))

dc['counts'] = {k: counts[k] for k in sorted(counts)}
io.open(os.path.join(ROOT, 'dt-counts.json'), 'w', encoding='utf-8').write(json.dumps(dc, ensure_ascii=False, indent=1))
print('补入', len(added), '天：', added)
print('仍缺', [d for d, why in skipped if why == 'no-source'])
