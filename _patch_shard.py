import io, re

P = r'C:\Users\12452\Desktop\deepseek\astock\fetch-dt-touch.py'
t = io.open(P, encoding='utf-8').read()

# 1) 参数：--shard i/n（分片并行）+ --merge（合并分片）
t = t.replace("""    ap.add_argument("--force", action="store_true")""",
"""    ap.add_argument("--force", action="store_true")
    ap.add_argument("--shard", default="", help="i/n：只扫第 i 片（0-based），结果写 dt-touch.part<i>.json")
    ap.add_argument("--merge", action="store_true", help="把 dt-touch.part*.json 合并成 dt-touch.json")""")

# 2) merge 分支 + 分片输出路径
t = t.replace("""    days = {}
    if os.path.exists(OUT) and not args.force:""",
"""    if args.merge:
        import glob
        merged = {}
        parts = sorted(glob.glob(os.path.join(ROOT, "dt-touch.part*.json")))
        if not parts:
            print("没有找到分片文件 dt-touch.part*.json")
            sys.exit(1)
        stocks = 0
        for p in parts:
            j = json.load(open(p, encoding="utf-8"))
            stocks += j.get("stocks", 0)
            for d, v in (j.get("days") or {}).items():
                e = merged.setdefault(d, {"touch": 0, "close": 0})
                e["touch"] += v["touch"]
                e["close"] += v["close"]
        save(merged, window, stocks)
        rows = sorted(merged.items(), key=lambda kv: -(kv[1]["touch"] - kv[1]["close"]))
        print("\\n盘中触及 - 收盘封死 差值最大的 20 天：")
        for d, v in rows[:20]:
            print(f"  {d}  盘中 {v['touch']:>4}  收盘 {v['close']:>4}  差 {v['touch']-v['close']:>4}")
        return

    days = {}
    if os.path.exists(OUT) and not args.force:""")

t = t.replace("""    t0 = time.time()
    for k, code in enumerate(codes):""",
"""    shard_i, shard_n = 0, 1
    if args.shard:
        a, b = args.shard.split("/")
        shard_i, shard_n = int(a), int(b)
        codes = [c for k, c in enumerate(codes) if k % shard_n == shard_i]
        print(f"分片 {shard_i}/{shard_n}：本片 {len(codes)} 只", flush=True)
    out_path = os.path.join(ROOT, f"dt-touch.part{shard_i}.json") if shard_n > 1 else OUT

    t0 = time.time()
    for k, code in enumerate(codes):""")

# 3) 落盘函数支持分片路径
t = t.replace("""def save(days, window, stocks):
    with open(OUT, "w", encoding="utf-8") as f:""",
"""def save(days, window, stocks, path=OUT):
    with open(path, "w", encoding="utf-8") as f:""")
t = t.replace("""    print(f"\\nwrote {OUT}（{len(days)} 天）", flush=True)""",
"""    print(f"\\nwrote {path}（{len(days)} 天）", flush=True)""")
t = t.replace("""        if (k + 1) % 1500 == 0:
            save(days, window, len(codes))  # 中途落盘，断了不用从头来""",
"""        if (k + 1) % 400 == 0:
            save(days, window, len(codes), out_path)  # 中途落盘，断了不用从头来""")
t = t.replace("""    bs.logout()
    save(days, window, len(codes))""",
"""    bs.logout()
    save(days, window, len(codes), out_path)""")

# 4) 分片模式下不打印全局统计
t = t.replace("""    rows = sorted(days.items(), key=lambda kv: -(kv[1]["touch"] - kv[1]["close"]))
    print("\\n盘中触及 - 收盘封死 差值最大的 20 天：")
    for d, v in rows[:20]:
        print(f"  {d}  盘中 {v['touch']:>4}  收盘 {v['close']:>4}  差 {v['touch']-v['close']:>4}")""",
"""    if shard_n == 1:
        rows = sorted(days.items(), key=lambda kv: -(kv[1]["touch"] - kv[1]["close"]))
        print("\\n盘中触及 - 收盘封死 差值最大的 20 天：")
        for d, v in rows[:20]:
            print(f"  {d}  盘中 {v['touch']:>4}  收盘 {v['close']:>4}  差 {v['touch']-v['close']:>4}")""")

io.open(P, 'w', encoding='utf-8').write(t)
print('sharded')
