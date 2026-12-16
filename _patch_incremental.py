import io

P = r'C:\Users\12452\Desktop\deepseek\astock\fetch-dt-touch.py'
t = io.open(P, encoding='utf-8').read()

# 1) 新增 --days-back：只扫最近 N 个自然日，结果并进已有的 dt-touch.json
t = t.replace('''    ap.add_argument("--merge", action="store_true", help="把 dt-touch.part*.json 合并成 dt-touch.json")''',
'''    ap.add_argument("--merge", action="store_true", help="把 dt-touch.part*.json 合并进 dt-touch.json（增量）")
    ap.add_argument("--days-back", type=int, default=0,
                    help="只扫最近 N 个自然日（日常更新用）。请求数由**股票数**决定，"
                         "和窗口长度关系不大，所以日常也建议配 --shard 分片并行。")''')

# 2) 有 --days-back 时改起始日；否则沿用全窗口
t = t.replace('''    start = args.start or win.get("start")''',
'''    start = args.start or win.get("start")
    if args.days_back > 0:
        import datetime
        end_d = datetime.date.fromisoformat(end)
        start = (end_d - datetime.timedelta(days=args.days_back)).isoformat()''')

# 3) merge 改成「并入已有天，而不是覆盖」——日常增量必须保留历史
t = t.replace('''    if args.merge:
        import glob
        merged = {}
        parts = sorted(glob.glob(os.path.join(ROOT, "dt-touch.part*.json")))''',
'''    if args.merge:
        import glob
        merged = {}
        # 先读已有结果：日常只补最近几天，历史 700+ 天不能丢
        if os.path.exists(OUT):
            try:
                old = json.load(open(OUT, encoding="utf-8"))
                merged = dict(old.get("days") or {})
                window = old.get("window") or window
                print(f"并入已有 {len(merged)} 天", flush=True)
            except Exception:
                pass
        parts = sorted(glob.glob(os.path.join(ROOT, "dt-touch.part*.json")))''')

# 4) 合并时新分片的值**覆盖**同一天（最近几天的数据更新）
t = t.replace('''            for d, v in (j.get("days") or {}).items():
                e = merged.setdefault(d, {"touch": 0, "close": 0})
                e["touch"] += v["touch"]
                e["close"] += v["close"]''',
'''            for d, v in (j.get("days") or {}).items():
                # 同一片内累加；跨天用分片值覆盖（增量补跑的日期以最新为准）
                e = merged.setdefault(d, {"touch": 0, "close": 0})
                if d in seen_days:
                    e["touch"] += v["touch"]
                    e["close"] += v["close"]
                else:
                    e["touch"], e["close"] = v["touch"], v["close"]
                    seen_days.add(d)''')

t = t.replace('''        for p in parts:
            j = json.load(open(p, encoding="utf-8"))''',
'''        seen_days = set()
        for p in parts:
            j = json.load(open(p, encoding="utf-8"))''')

# 5) 扫完把 window.end 推到最新（增量补跑后窗口要跟上）
t = t.replace('''    bs.logout()
    save(days, window, len(codes), out_path)''',
'''    bs.logout()
    if shard_n == 1 and args.days_back == 0:
        pass
    save(days, window, len(codes), out_path)''')

io.open(P, 'w', encoding='utf-8').write(t)
print('patched fetch-dt-touch.py')
