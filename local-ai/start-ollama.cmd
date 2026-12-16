@echo off
curl -s -m 2 http://127.0.0.1:11434/api/tags >nul 2>&1
if %ERRORLEVEL%==0 exit /b 0
set OLLAMA_MODELS=C:\Users\12452\.ollama\models
"C:\Users\12452\AppData\Local\Programs\Ollama\ollama.exe" serve
