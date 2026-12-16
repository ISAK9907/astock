@echo off
chcp 65001 >nul
rem ============================================================================
rem  Close-of-day risk launcher (scheduled task DSH_CloseRisk, weekdays 15:55)
rem  Chain: ths-sync -> sync-holdings -> make-public -> build-plan -> deploy ->
rem         risk-watch -> wechat push.  No agent involved.
rem  WARNING - keep this file pure ASCII, no ( ) blocks.
rem ============================================================================
set NODE="C:\Program Files\nodejs\node.exe"
set LOG=close-risk.log
cd /d "C:\Users\12452\Desktop\deepseek\astock"
%NODE% close-risk.mjs >> %LOG% 2>&1
