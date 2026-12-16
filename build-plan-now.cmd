@echo off
rem Rebuild the plan page and deploy it. Double-click this file.
rem Pure ASCII only - cmd.exe slices non-ASCII lines and executes the tail.
rem Everything is written to build-plan-now.log so the log can be read back directly.
cd /d "C:\Users\12452\Desktop\deepseek\astock"
if errorlevel 1 goto cdfail
set LOG=build-plan-now.log
echo ==== where node ==== > "%LOG%"
where node >> "%LOG%" 2>&1
echo ==== node -v ==== >> "%LOG%"
node -v >> "%LOG%" 2>&1
echo ==== build-plan.mjs ==== >> "%LOG%"
node build-plan.mjs >> "%LOG%" 2>&1
set RC=%errorlevel%
echo build-plan exit=%RC% >> "%LOG%"
if not "%RC%"=="0" goto fail
echo ==== deploy-pages.mjs ==== >> "%LOG%"
node deploy-pages.mjs >> "%LOG%" 2>&1
set RC=%errorlevel%
echo deploy exit=%RC% >> "%LOG%"
if not "%RC%"=="0" goto fail
echo ==== version-plan.json ==== >> "%LOG%"
type version-plan.json >> "%LOG%"
echo BUILD_AND_DEPLOY_OK >> "%LOG%"
type "%LOG%"
pause
exit /b 0

:fail
echo BUILD_OR_DEPLOY_FAILED >> "%LOG%"
type "%LOG%"
pause
exit /b 1

:cdfail
echo cannot cd into the astock folder
pause
exit /b 1
