# -*- coding: utf-8 -*-
"""通达信盘后包 → 全市场 A 股红盘率（breadth.json）
用法: python fetch-breadth-tdx.py [起始索引或天数]
"""
import io, os, sys, json, struct, zipfile, subprocess, time
from concurrent.futures import ThreadPoolExecutor

HERE = r'C:\Users\12452\Desktop\deepseek\astock'
CACHE = os.path.join(HERE, 'tdx-cache')
OUT = os.path.join(HERE, 'breadth.json')
os.makedirs(CACHE, exist_ok=True)

AP = ('600', '601', '603', '605', '688', '689', '000', '001', '002', '003', '300', '301', '920', '430', '830', '831', '832', '833', '834', '835', '836', '837', '838', '839', '870', '871', '872', '873', '874', '875', '876', '877', '878', '879')


def is_a(code):
    if code.startswith(('600', '601', '603', '605', '688', '689')):
        return True
    if code.startswith(('000', '001', '002', '003', '300', '301')):
        return True
    if code.startswith(('920', '43', '83', '87')):
        return True
    return False


def download(ymd):
    f = os.path.join(CACHE, ymd + '.zip')
    if os.path.exists(f) and os.path.getsize(f) > 100000:
        return f
    url = 'https://www.tdx.com.cn/products/data/data/g4day/%s.zip' % ymd
    for a in range(3):
        r = subprocess.run(['curl', '-s', '-o', f, '--max-time', '120', url])
        if os.path.exists(f) and os.path.getsize(f) > 100000:
            return f
        time.sleep(1.5)
    return None


def parse(ymd):
    f = os.path.join(CACHE, ymd + '.zip')
    z = zipfile.ZipFile(f)
    names = set(z.namelist())
    up = down = flat = 0
    tot = 0
    for market in ('sh', 'sz', 'bj'):
        cod = market + ymd[2:] + '.cod'
        md1 = market + ymd[2:] + '.md1'
        if cod not in names or md1 not in names:
            if market == 'bj':
                continue
            raise RuntimeError('missing ' + cod)
        c = z.read(cod); m = z.read(md1)
        for off in range(0, len(c), 150):
            rec = c[off:off + 150]
            code = rec[0:6].rstrip(b'\x00 ').decode('ascii', 'replace')
            if not is_a(code):
                continue
            seq = struct.unpack('<H', rec[32:34])[0]
            blk = m[seq * 512:(seq + 1) * 512]
            if len(blk) != 512:
                continue
            pc = struct.unpack('<d', blk[4:12])[0]
            close = struct.unpack('<d', blk[36:44])[0]
            if not (close > 0) or not (pc > 0):
                continue
            tot += 1
            if close > pc:
                up += 1
            elif close < pc:
                down += 1
            else:
                flat += 1
    return {'up': up, 'down': down, 'flat': flat, 'tot': tot,
            'rate': round(100.0 * up / tot, 2) if tot else None}


def main():
    temps = json.load(io.open(os.path.join(HERE, 'temperature.json'), encoding='utf-8'))
    dates = [x['d'] for x in temps['daily']][-250:]
    out = {}
    if os.path.exists(OUT):
        out = json.load(io.open(OUT, encoding='utf-8'))
    todo = [d for d in dates if d.replace('-', '') not in out]
    print('todo', len(todo))
    if not todo:
        return

    def work(d):
        ymd = d.replace('-', '')
        try:
            f = download(ymd)
            if not f:
                return (ymd, None, 'download-fail')
            r = parse(ymd)
            return (ymd, r, None)
        except Exception as e:
            return (ymd, None, str(e)[:80])

    t0 = time.time()
    with ThreadPoolExecutor(max_workers=6) as ex:
        for i, (ymd, r, err) in enumerate(ex.map(work, todo)):
            if r:
                out[ymd] = r
            elif err:
                print(ymd, 'ERR', err)
            if (i + 1) % 10 == 0:
                json.dump(out, io.open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
                print(i + 1, '/', len(todo), 'elapsed', round(time.time() - t0), 's', ymd, r)
    json.dump(out, io.open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
    print('saved', len(out), 'elapsed', round(time.time() - t0), 's')


if __name__ == '__main__':
    main()
