@echo off
chcp 65001 >nul
rem ============================================================================
rem  Policy watcher launcher (own scheduler slot, NOT inside run-catchup.cmd)
rem
rem  Why its own slot (2026-11-28):
rem    The policy module used to piggyback on run-catchup.cmd, whose window is
rem    08:10-16:40 weekdays. But 23 of the 25 State Council meeting readouts in
rem    2026 were published 19:35-21:05 -- i.e. AFTER that window closed. They
rem    would only be seen the next morning at 08:10, up to 13 hours late.
rem    So policy-watch now has its own slot: every 15 minutes, 08:00-22:40,
rem    weekends included (ministry notices do come out on weekends).
rem
rem  Cost: ~12 HTTP requests per tick, titles only. Bodies are fetched only for
rem    candidates that match the whitelist.
rem
rem  WARNING - this file must stay pure ASCII and must NOT use ( ) blocks.
rem  Under chcp 65001, cmd.exe mis-parses UTF-8 text combined with parenthesised
rem  blocks. Control flow uses if ... goto, never blocks.
rem ============================================================================
cd /d "C:\Users\12452\Desktop\deepseek\astock"
set NODE="C:\Program Files\nodejs\node.exe"

if not exist policy\policy-watch.mjs goto done
%NODE% policy\policy-watch.mjs >> policy\policy-watch.log 2>&1

:done
exit /b 0