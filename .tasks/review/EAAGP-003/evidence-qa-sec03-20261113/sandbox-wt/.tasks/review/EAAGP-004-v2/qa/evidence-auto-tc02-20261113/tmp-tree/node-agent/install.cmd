@echo off
REM Node Agent install helper (Windows): copy config template if missing
setlocal
set DIR=%~dp0
if not exist "%DIR%config.env" (
  copy "%DIR%config.env.example" "%DIR%config.env" >nul
  echo Created %DIR%config.env - edit NODE_ID / INSTANCE_ID / ENROLLMENT_TOKEN / DSH_CLI first.
) else (
  echo config.env already exists, skipped.
)
echo.
echo To run (after editing config.env):
echo   node "%DIR%node-agent.mjs"
echo.
echo Required: system Node ^>= 18 (use "C:\Program Files\nodejs\node.exe" if WeChat devtools shadows PATH).
