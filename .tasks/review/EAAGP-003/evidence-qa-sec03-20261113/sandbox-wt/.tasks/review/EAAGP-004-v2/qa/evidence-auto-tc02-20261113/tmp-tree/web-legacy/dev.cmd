@echo off
rem Start frontend dev with system Node v24 (bypass old Node in PATH/npm)
cd /d "%~dp0"
"C:\Program Files\nodejs\node.exe" "%~dp0node_modules\vite\bin\vite.js"
