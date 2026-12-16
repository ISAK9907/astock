import json, io, subprocess, sys, os
ROOT = r"C:\Users\12452\Desktop\deepseek\astock"
sys.stdout.reconfigure(encoding='utf-8')
dl = json.load(io.open(os.path.join(ROOT, 'daily-long.json'), encoding='utf-8'))
days = [b['d'] for b in dl['series']['sh']['bars'] if '2026-09-25' <= b['d'] <= '2026-11-19']
dc = json.load(io.open(os.path.join(ROOT, 'dt-counts.json'), encoding='utf-8'))['counts']
missing = [d for d in days if d not in dc]
print('交易日区间内', len(days), '缺', len(missing))
print('缺失日期', missing)
json.dump(missing, io.open(os.path.join(ROOT, '_missing_dt.json'), 'w'), ensure_ascii=False)
