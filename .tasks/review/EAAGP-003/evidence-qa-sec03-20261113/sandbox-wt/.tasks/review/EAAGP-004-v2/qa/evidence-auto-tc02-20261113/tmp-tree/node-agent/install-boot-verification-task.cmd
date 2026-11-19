@echo off
setlocal
set TASK_NAME=MfgDshNodeAgentBootVerify
set DIR=%~dp0
if not defined SystemRoot set SystemRoot=C:\Windows
set PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe
set SCRIPT=%DIR%verify-system-runtime.ps1
set REPORT=%DIR%..\.runtime\system-boot-verification.json
schtasks /Create /TN "%TASK_NAME%" /SC ONSTART /DELAY 0000:30 /RU SYSTEM /RL HIGHEST /TR "\"%PS%\" -NoProfile -ExecutionPolicy Bypass -File \"%SCRIPT%\" -ReportPath \"%REPORT%\"" /F
if errorlevel 1 (
  echo Boot verification task registration failed.
  exit /b 1
)
echo Registered %TASK_NAME% for pre-logon SYSTEM runtime verification.
