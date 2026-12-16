"""扫描全窗口「盘中曾触及跌停」的个股家数 → dt-touch.json

为什么要单独一遍扫描：
  原来的 fetch-dt-intraday.py 只给**收盘已触发**的标记日画 5 分钟曲线，所以样本里
  peak 永远 ≈ close —— 用户 2026-10-23 说的那种「盘中一度 46 家跌停、尾盘拉回收成 12 家」
  的日子，在那套样本里**根本不存在**，收盘口径会把这一天漏掉。

这一遍用**日线的 low** 判定「盘中是否触及跌停」：
  触及跌停 ⇔ low <= 跌停价 + 0.005（收盘在不在跌停价上另算）
日线 low 是全天最低价，所以这个判定是精确的（不会漏掉任何一次触及），代价只是
一天只能给出「触及家数」的最大值，没有分钟级曲线——足够做「今天算不算恐慌日」的判定。

产出 dt-touch.json（与 dt-intraday.json 并存，各管一件事）：
  { generatedAt, window:{start,end}, stocks,
    days: { 'YYYY-MM-DD': { touch, close } } }   # touch = 盘中曾跌停家数, close = 收盘跌停家数

用法: python fetch-dt-touch.py [--start 2023-09-07] [--force]
"""
import argparse
import json
import os
import socket
import sys
import time

import baostock as bs

socket.setdefaulttimeout(30)
ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "dt-touch.json")
EPS = 0.0049  # 价格都是两位小数，四舍五入误差内算触及


def limit_pct(code6, is_st):
    if code6.startswith(("300", "301", "688")):
        return 20.0
    if code6.startswith(("8", "4")):
        return 30.0
    return 5.0 if is_st == "1" else 10.0


def is_a_stock(code):
    p = code.split(".")
    if len(p) != 2:
        return False
    mkt, c = p
    if mkt == "sh":
        return c.startswith(("600", "601", "603", "605", "688"))
    if mkt == "sz":
        return c.startswith(("000", "001", "002", "003", "300", "301"))
    if mkt == "bj":
        return c.startswith(("4", "8"))
    return False


def fetch_daily(code, start, end):
    for _ in range(3):
        try:
            q = bs.query_history_k_data_plus(
                code, "date,close,low,preclose,isST",
                start_date=start, end_date=end, frequency="d", adjustflag="3")
            rows = []
            while q.error_code == "0" and q.next():
                rows.append(q.get_row_data())
            return rows
        except Exception:
            time.sleep(0.3)
    return []


def save(days, window, stocks, path=OUT):
    # ⚠️ 防清空：抓到 0 只股票（baostock 超时/网络异常）时绝不能覆盖已有文件
    if not days or not stocks:
        alt = path.replace(".json", ".failed.json")
        with open(alt, "w", encoding="utf-8") as f:
            f.write('{"error":"scan produced no data","generatedAt":"%s"}' % time.strftime("%Y-%m-%dT%H:%M:%S"))
        print(f"!! 抓到 {stocks} 只 / {len(days)} 天，判定为抓取失败，不覆盖 {path}（详情见 {alt}）", flush=True)
        sys.exit(2)
    with open(path, "w", encoding="utf-8") as f:
        json.dump({
            "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "source": "baostock 日线 low：touch=盘中最低价触及跌停价的家数；close=收盘封死跌停家数",
            "window": window,
            "stocks": stocks,
            "days": days,
        }, f, ensure_ascii=False, separators=(",", ":"))
    print(f"\nwrote {path}（{len(days)} 天）", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2023-09-07")
    ap.add_argument("--end", default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--shard", default="", help="i/n：只扫第 i 片（0-based），结果写 dt-touch.part<i>.json")
    ap.add_argument("--merge", action="store_true", help="把 dt-touch.part*.json 合并进 dt-touch.json（增量）")
    ap.add_argument("--days-back", type=int, default=0,
                    help="只扫最近 N 个自然日（日常更新用）。请求数由**股票数**决定，"
                         "和窗口长度关系不大，所以日常也建议配 --shard 分片并行。")
    args = ap.parse_args()

    with open(os.path.join(ROOT, "dt-stats.json"), encoding="utf-8") as f:
        stats = json.load(f)
    win = stats.get("window") or {}
    start = args.start or win.get("start")
    end = args.end or win.get("end") or time.strftime("%Y-%m-%d")
    if args.days_back > 0:
        import datetime
        end_d = datetime.date.fromisoformat(end)
        start = (end_d - datetime.timedelta(days=args.days_back)).isoformat()
    window = {"start": start, "end": end}

    if args.merge:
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
        parts = sorted(glob.glob(os.path.join(ROOT, "dt-touch.part*.json")))
        if not parts:
            print("没有找到分片文件 dt-touch.part*.json")
            sys.exit(1)
        stocks = 0
        seen_days = set()
        for p in parts:
            j = json.load(open(p, encoding="utf-8"))
            stocks += j.get("stocks", 0)
            for d, v in (j.get("days") or {}).items():
                # 同一片内累加；跨天用分片值覆盖（增量补跑的日期以最新为准）
                e = merged.setdefault(d, {"touch": 0, "close": 0})
                if d in seen_days:
                    e["touch"] += v["touch"]
                    e["close"] += v["close"]
                else:
                    e["touch"], e["close"] = v["touch"], v["close"]
                    seen_days.add(d)
        save(merged, window, stocks)
        rows = sorted(merged.items(), key=lambda kv: -(kv[1]["touch"] - kv[1]["close"]))
        print("\n盘中触及 - 收盘封死 差值最大的 20 天：")
        for d, v in rows[:20]:
            print(f"  {d}  盘中 {v['touch']:>4}  收盘 {v['close']:>4}  差 {v['touch']-v['close']:>4}")
        return

    days = {}
    if os.path.exists(OUT) and not args.force:
        try:
            old = json.load(open(OUT, encoding="utf-8"))
            # --days-back 是增量补跑：哪怕窗口末日相同也必须重扫最近这几天
            if args.days_back == 0 and not args.force and (old.get("window") or {}).get("end") == end:
                print(f"{OUT} 窗口 {start}~{end} 已扫过，无需重扫（--force 可强制）")
                return
        except Exception:
            pass

    lg = bs.login()
    if lg.error_code != "0":
        print("login failed:", lg.error_msg)
        sys.exit(1)

    rs = bs.query_all_stock(day=end)
    codes = []
    while rs.error_code == "0" and rs.next():
        c = rs.get_row_data()[0]
        if is_a_stock(c):
            codes.append(c)
    codes = sorted(set(codes))
    print(f"窗口 {start} ~ {end} · 全市场 {len(codes)} 只", flush=True)

    shard_i, shard_n = 0, 1
    if args.shard:
        a, b = args.shard.split("/")
        shard_i, shard_n = int(a), int(b)
        codes = [c for k, c in enumerate(codes) if k % shard_n == shard_i]
        print(f"分片 {shard_i}/{shard_n}：本片 {len(codes)} 只", flush=True)
    out_path = os.path.join(ROOT, f"dt-touch.part{shard_i}.json") if shard_n > 1 else OUT

    t0 = time.time()
    for k, code in enumerate(codes):
        c6 = code.split(".")[-1]
        for d, close, low, preclose, is_st in fetch_daily(code, start, end):
            if not close or not low or not preclose:
                continue
            pre = float(preclose)
            if pre <= 0:
                continue
            lim = round(pre * (1 - limit_pct(c6, is_st) / 100.0), 2)
            lo = float(low)
            cl = float(close)
            if lo > lim + EPS:
                continue
            e = days.setdefault(d, {"touch": 0, "close": 0})
            e["touch"] += 1
            if cl <= lim + EPS:
                e["close"] += 1
        if (k + 1) % 300 == 0:
            el = time.time() - t0
            left = el / (k + 1) * (len(codes) - k - 1) / 60
            print(f"  {k+1}/{len(codes)}  {el:.0f}s  剩余约 {left:.1f} 分钟 · 已有 {len(days)} 天", flush=True)
        if (k + 1) % 400 == 0:
            save(days, window, len(codes), out_path)  # 中途落盘，断了不用从头来

    bs.logout()
    # 增量补跑（--days-back）必须并入历史，否则只写最近几天会把 700+ 天冲掉
    if args.days_back > 0 and shard_n == 1 and os.path.exists(OUT):
        try:
            old = json.load(open(OUT, encoding="utf-8"))
            base = dict(old.get("days") or {})
            base.update(days)  # 重扫到的日子以新值为准，其余保留
            days = base
            window = {"start": (old.get("window") or {}).get("start", window["start"]), "end": end}
            print(f"增量补跑：并入历史后共 {len(days)} 天", flush=True)
        except Exception as e:
            print(f"!! 合并历史失败：{e}", flush=True)
    save(days, window, len(codes), out_path)

    # 扫完立刻把「盘中吓人、收盘修复」的日子列出来，方便人工核对
    if shard_n == 1:
        rows = sorted(days.items(), key=lambda kv: -(kv[1]["touch"] - kv[1]["close"]))
        print("\n盘中触及 - 收盘封死 差值最大的 20 天：")
        for d, v in rows[:20]:
            print(f"  {d}  盘中 {v['touch']:>4}  收盘 {v['close']:>4}  差 {v['touch']-v['close']:>4}")


if __name__ == "__main__":
    main()
