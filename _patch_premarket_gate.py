import io
P = r"C:\Users\12452\Desktop\deepseek\astock\.github\workflows\premarket.yml"
src = io.open(P, encoding="utf-8").read()

old = """          if [ '${{ inputs.force }}' = 'true' ]; then
            echo "fresh=false" >> "$GITHUB_OUTPUT"; echo '→ 手动指定 force，照常在云端运行'
          elif [ "$kind" = 'premarket' ] && { [ "${stamp:0:10}" = "$d_bj" ] || [ "${stamp:0:10}" = "$d_utc" ]; }; then
            echo "fresh=true" >> "$GITHUB_OUTPUT"; echo '→ 本机今天的盘前已经跑过，云端跳过'
          else
            echo "fresh=false" >> "$GITHUB_OUTPUT"; echo "→ 本机今天没跑盘前（kind=${kind:-无}），云端接手（兜底）"
          fi
"""

new = """          # 盘后日更（kind=daily，本机 15:40 / 云端 15:50）跑过之后，绝不能再让「盘前更新」把
          # 页面盖回去：盘前 build 的 date 是上一个交易日，会直接把当天的日更结果冲掉。
          # 2026-10-30 就踩过这个坑 —— GitHub 的 schedule 延迟了 6 小时，本来 02:30Z 的盘前
          # 一直到 08:52Z 才跑，正好在日更（07:43Z）之后，把页面日期写回了 10-28。
          # 所以多两道闸：① 今天已经有 daily 构建 → 跳过；② 当前已是北京 15:00 之后 → 跳过。
          hour_bj=$(TZ=Asia/Shanghai date +%H)
          is_daily_today=false
          if [ "$kind" = 'daily' ] && { [ "${stamp:0:10}" = "$d_bj" ] || [ "${stamp:0:10}" = "$d_utc" ]; }; then
            is_daily_today=true
          fi
          if [ '${{ inputs.force }}' = 'true' ]; then
            echo "fresh=false" >> "$GITHUB_OUTPUT"; echo '→ 手动指定 force，照常在云端运行'
          elif [ "$is_daily_today" = 'true' ]; then
            echo "fresh=true" >> "$GITHUB_OUTPUT"; echo '→ 今天的盘后日更已经构建过，盘前兜底跳过（避免把页面日期写回上一交易日）'
          elif [ "$hour_bj" -ge 15 ] 2>/dev/null; then
            echo "fresh=true" >> "$GITHUB_OUTPUT"; echo "→ 现在已是北京时间 ${hour_bj} 点，过了盘前时段，跳过兜底"
          elif [ "$kind" = 'premarket' ] && { [ "${stamp:0:10}" = "$d_bj" ] || [ "${stamp:0:10}" = "$d_utc" ]; }; then
            echo "fresh=true" >> "$GITHUB_OUTPUT"; echo '→ 本机今天的盘前已经跑过，云端跳过'
          else
            echo "fresh=false" >> "$GITHUB_OUTPUT"; echo "→ 本机今天没跑盘前（kind=${kind:-无}），云端接手（兜底）"
          fi
"""

assert old in src
src = src.replace(old, new, 1)
io.open(P, "w", encoding="utf-8").write(src)
print("premarket gate patched")
