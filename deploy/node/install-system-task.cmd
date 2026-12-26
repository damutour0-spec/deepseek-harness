@echo off
setlocal
REM ============================================================================
REM install-system-task.cmd (CONTROLLED REPOSITORY REPLICA, 2026-12-26)
REM
REM Status: RECONSTRUCTED / PENDING A/C REVIEW. NOT executed during item 117
REM phase 1 offline preparation (strictly zero node/production writes).
REM
REM Reconstruction source: S0 read-only evidence (item117-isolated-lab
REM .tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/S0-investigation-20261226/
REM 02-tasks-detail.txt "Exported XML (read-only)" for MfgDshNodeAgentSystem;
REM exported as UTF-16, re-encoded to UTF-8 for repository review with task
REM content unchanged). See deploy/node/README.md and deploy/node/tasks/.
REM
REM This controlled script registers the canonical SYSTEM task from the
REM exported XML (SYSTEM / HighestAvailable / BootTrigger / ExecutionTimeLimit
REM PT0S / battery allowed / RestartOnFailure 3 x PT1M / WorkingDirectory).
REM It does NOT touch MfgDshNodeAgentResident (that task name is legacy and
REM must not be installed again; see install-resident-task.cmd).
REM
REM Usage (only after A/C review and explicit maintenance authorization):
REM   deploy\node\install-system-task.cmd /INSTALL
REM ============================================================================
set TASK_NAME=MfgDshNodeAgentSystem
if /I not "%~1"=="/INSTALL" (
  echo Usage: %~nx0 /INSTALL
  echo Refusing to register %TASK_NAME% without explicit /INSTALL confirmation.
  exit /b 2
)

set XML=%~dp0tasks\MfgDshNodeAgentSystem.xml
if not exist "%XML%" (
  echo Missing task XML: %XML%
  exit /b 1
)
if not exist "C:\Program Files\nodejs\node.exe" (
  echo Missing system Node: C:\Program Files\nodejs\node.exe
  exit /b 1
)
if not exist "C:\eaagp\node-agent\resident.mjs" (
  echo Missing installed resident script: C:\eaagp\node-agent\resident.mjs
  exit /b 1
)

echo Installing %TASK_NAME% from exported XML: %XML%
schtasks /Create /TN "%TASK_NAME%" /XML "%XML%" /F
if errorlevel 1 (
  echo Registration failed. Run from an elevated terminal and verify the XML/ACLs.
  exit /b 1
)
echo Registered %TASK_NAME% (SYSTEM/Highest, AtStartup, PT0S, RestartOnFailure 3xPT1M).
echo Start now: schtasks /Run /TN %TASK_NAME%
echo Inspect: schtasks /Query /TN %TASK_NAME% /V /FO LIST
echo Do not reinstall the legacy MfgDshNodeAgentResident task.
exit /b 0
