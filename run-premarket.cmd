@echo off
chcp 65001 >nul
rem ============================================================================
rem  DSH pre-market update launcher (called by scheduled task, weekdays 09:26)
rem
rem  Collects overnight US close + Asian early session + A-share call auction.
rem  It writes premarket.json and appends to push-archive.json; the dashboard
rem  picks that up on the next daily rebuild.
rem
rem  WARNING - this file must stay pure ASCII. Under chcp 65001, cmd.exe slices
rem  UTF-8 multibyte lines at byte boundaries and tries to run the tail as a
rem  command. Seen here with a Chinese rem line:
rem    '...  is not recognized as an internal or external command
rem  It happened to be non-fatal, but a mis-slice can land on a real token and
rem  break the run. Chinese belongs in node output, never in this script.
rem
rem  Also: the scheduled task sets no WorkingDirectory, so the cd below is
rem  mandatory - without it the log redirect fails (no write access to System32)
rem  and node cannot even find premarket.mjs.
rem ============================================================================
cd /d "C:\Users\12452\Desktop\deepseek\astock"
set NODE="C:\Program Files\nodejs\node.exe"
set LOG=premarket.log
rem Tell build-dashboard this is the morning build. The cloud gate needs to tell
rem them apart: otherwise a 09:26 premarket build would make the 15:50 cloud daily
rem run think "already updated today" and skip, so the close data would never land.
set BUILD_KIND=premarket
rem Mark this run as scheduled so record-run.mjs can tell it apart from a manual run.
set DSH_RUN_SOURCE=scheduled

echo. >> %LOG%
echo ===== %date% %time% scheduled run ===== >> %LOG%

rem Catch-up guard: if the previous post-close daily update never finished
rem (killed, crashed, machine asleep), the dashboard is silently stuck on the
rem day before. The 09:26 premarket always runs after it, so check freshness
rem first and backfill the daily update when it is stale.
rem See need-catchup.mjs. ASCII only, no ( ) blocks - see the header warning.
%NODE% need-catchup.mjs >> %LOG% 2>&1
if not %ERRORLEVEL%==0 goto catchup
goto market
:catchup
echo [%date% %time%] catchup: missed daily update, backfilling >> %LOG%
%NODE% daily-update.mjs --no-push >> %LOG% 2>&1
set CRC=%ERRORLEVEL%
%NODE% record-run.mjs daily %CRC% >> %LOG% 2>&1
echo [%date% %time%] catchup rc=%CRC% >> %LOG%
:market

rem premarket.mjs writes premarket.json and appends to push-archive.json.
rem RC=3 means either another premarket run already holds the lock (the task
rem occasionally fires twice in the same minute), or we are outside the premarket
rem window 08:45-11:30 Beijing time (premarket.mjs now refuses to run then, because
rem it would overwrite the morning auction data with whatever the current price is).
rem Either way skip the whole round: no record, no rebuild, no deploy.
%NODE% premarket.mjs >> %LOG% 2>&1
set RC=%ERRORLEVEL%
if %RC%==3 goto busy
%NODE% record-run.mjs premarket %RC% >> %LOG% 2>&1
if not %RC%==0 goto failed

rem Rebuild so the morning push shows up on the dashboard the same morning
rem (previously it only appeared after the 15:40 rebuild), then publish.
%NODE% build-dashboard.mjs >> %LOG% 2>&1
set RC=%ERRORLEVEL%
if not %RC%==0 goto failed

%NODE% deploy-pages.mjs >> %LOG% 2>&1
set RC=%ERRORLEVEL%
rem Do NOT record again here. The record above (right after premarket.mjs) is
rem the one that says "today's morning data was produced". Recording again with
rem the deploy rc made one single run appear as TWO premarket runs in runs.jsonl,
rem 53-67 seconds apart (the rebuild+deploy takes that long) - that is what the
rem long-standing "premarket fires twice a day" mystery actually was. The task
rem only ever fired once. Deploy outcome goes to the log only.
echo [%date% %time%] deploy rc=%RC% >> %LOG%
if not %RC%==0 goto failed

echo [%date% %time%] OK >> %LOG%
goto done

:busy
echo [%date% %time%] busy or outside window (rc=3), skipping this round >> %LOG%
goto done

:failed
echo [%date% %time%] FAILED rc=%RC% >> %LOG%

:done
exit /b %RC%
