@echo off
chcp 65001 >nul
rem ============================================================================
rem  DSH catch-up checker (scheduler slot: every 15 min, 08:10-23:30 weekdays)
rem
rem  Why this exists: the daily task fires once at 15:40 weekdays. If the PC is
rem  asleep / off at that moment Windows normally skips it (or fires late if
rem  StartWhenAvailable is on), and then the whole day is lost -- the only other
rem  safety net was need-catchup.mjs inside run-premarket.cmd, which runs the
rem  NEXT morning and therefore shows yesterday's data all day.
rem
rem  This script is cheap: need-catchup.mjs only reads version.json. The heavy
rem  daily-update.mjs runs only when the data is actually stale, and it has its
rem  own lock file, so running it concurrently with the 15:40 task is safe.
rem
rem  NOTE (2026-11-28): the policy watcher was MOVED OUT of this script into its
rem  own slot (run-policy.cmd, every 15 min 08:00-22:40). Reason: this window
rem  closes at 16:40, but most State Council readouts come out 19:35-21:05.
rem  Keeping the two apart also means a slow gov.cn request can never delay the
rem  daily update.
rem
rem  WARNING - this file must stay pure ASCII and must NOT use ( ) blocks.
rem  Under chcp 65001, cmd.exe mis-parses UTF-8 text combined with parenthesised
rem  blocks. Control flow uses if ... goto, never blocks.
rem ============================================================================
cd /d "C:\Users\12452\Desktop\deepseek\astock"
set NODE="C:\Program Files\nodejs\node.exe"
set LOG=catchup.log

%NODE% need-catchup.mjs >> %LOG% 2>&1
if not %ERRORLEVEL%==0 goto stale
exit /b 0

:stale
echo. >> %LOG%
echo ===== %date% %time% stale data, running catch-up ===== >> %LOG%
set DSH_RUN_SOURCE=scheduled
%NODE% daily-update.mjs >> %LOG% 2>&1
echo exit=%ERRORLEVEL% >> %LOG%
exit /b 0
