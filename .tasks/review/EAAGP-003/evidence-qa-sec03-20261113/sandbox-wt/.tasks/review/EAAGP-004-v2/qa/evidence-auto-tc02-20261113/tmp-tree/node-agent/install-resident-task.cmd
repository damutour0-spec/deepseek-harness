@echo off
setlocal
set TASK_NAME=MfgDshNodeAgentResident
set DIR=%~dp0
if not defined RESIDENT_NODE set RESIDENT_NODE=C:\Program Files\nodejs\node.exe
if not exist "%RESIDENT_NODE%" (
  echo System Node not found: %RESIDENT_NODE%
  exit /b 1
)
schtasks /Create /TN "%TASK_NAME%" /SC ONLOGON /RL LIMITED /TR "\"%RESIDENT_NODE%\" \"%DIR%resident.mjs\"" /F
if errorlevel 1 exit /b 1
echo Registered %TASK_NAME% for current-user logon startup.
echo Start now: schtasks /Run /TN %TASK_NAME%
echo Stop: node "%DIR%stop-resident.mjs"
