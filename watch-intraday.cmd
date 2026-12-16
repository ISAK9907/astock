@echo off
chcp 65001 >nul
rem ============================================================================
rem  Intraday watcher launcher (scheduled task DSH_IntradayWatch, every 5 min)
rem  The script itself decides: outside 09:15-11:30 / 13:00-15:05 on trading days
rem  it just exits, it loops every 3 minutes while in session, and it keeps a
rem  pid guard so a second copy does not start.
rem  WARNING - keep this file pure ASCII, no ( ) blocks.
rem ============================================================================
set NODE="C:\Program Files\nodejs\node.exe"
set LOG=intraday-watch.log
cd /d "C:\Users\12452\Desktop\deepseek\astock"
%NODE% watch-intraday.mjs >> %LOG% 2>&1
