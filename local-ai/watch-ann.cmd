@echo off
setlocal
cd /d "%~dp0"
"C:\Program Files\nodejs\node.exe" watch-announcements.mjs >> watch.log 2>&1
endlocal
