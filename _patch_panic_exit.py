# -*- coding: utf-8 -*-
"""Give watch-panic a hard exit after the loop: undici keep-alive can keep node alive
for minutes, which makes Task Scheduler believe the previous run is still going and
skip the next 10-minute trigger."""
import io, sys

p = r"C:\Users\12452\Desktop\deepseek\astock\watch-panic.mjs"
s = io.open(p, encoding="utf-8").read()

old = "if (!ONCE) await runLoop();"
new = """if (!ONCE) {
  await runLoop();
  // 收尾：undici 的 keep-alive 连接可能让进程多挂几分钟，计划任务会以为上一轮仍在跑
  // （MultipleInstances=IgnoreNew）→ 下一轮 10 分钟触发被跳过，盘中可能整段漏看。
  // 给 4 秒自然关闭；若事件循环已空，unref 的定时器不会阻止退出。
  setTimeout(() => { try { process.exit(0); } catch (_) { /* ignore */ } }, 4000).unref();
}"""

if old not in s:
    print("ANCHOR NOT FOUND"); sys.exit(1)
if "setTimeout(() => { try { process.exit(0); }" in s:
    print("ALREADY PATCHED"); sys.exit(0)
s = s.replace(old, new, 1)
io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("patched")
