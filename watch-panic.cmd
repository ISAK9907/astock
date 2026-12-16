@echo off
chcp 65001 >nul
rem ============================================================================
rem  Intraday panic watcher launcher (scheduled task DSH_PanicWatch, every 10 min)
rem  The script itself decides: outside 09:15-11:30 / 13:00-15:05 it just exits,
rem  and it keeps a pid guard so a second copy does not start.
rem  WARNING - keep this file pure ASCII, no ( ) blocks.
rem ============================================================================
set NODE="C:\Program Files\nodejs\node.exe"
set LOG=watch-panic.log
cd /d "C:\Users\12452\Desktop\deepseek\astock"
%NODE% watch-panic.mjs >> %LOG% 2>&1
