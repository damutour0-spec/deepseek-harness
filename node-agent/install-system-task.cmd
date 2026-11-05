@echo off
setlocal
set TASK_NAME=MfgDshNodeAgentSystem
set DIR=%~dp0
if not defined RESIDENT_NODE set RESIDENT_NODE=C:\Program Files\nodejs\node.exe
if not exist "%RESIDENT_NODE%" (
  echo System Node not found: %RESIDENT_NODE%
  exit /b 1
)
if not exist "%DIR%resident.env" (
  echo Missing %DIR%resident.env
  exit /b 1
)
schtasks /Create /TN "%TASK_NAME%" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "\"%RESIDENT_NODE%\" \"%DIR%resident.mjs\"" /F
if errorlevel 1 (
  echo Registration failed. Run from an elevated terminal and verify service-account ACLs.
  exit /b 1
)
echo Registered %TASK_NAME% for SYSTEM startup before user logon.
echo Start now: schtasks /Run /TN %TASK_NAME%
echo Inspect: schtasks /Query /TN %TASK_NAME% /V /FO LIST
echo Stop: node "%DIR%stop-resident.mjs"
