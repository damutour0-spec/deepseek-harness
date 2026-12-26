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
REM A/C review hardening (2026-12-26):
REM   - require explicit /INSTALL and elevated terminal;
REM   - block when legacy MfgDshNodeAgentResident is present and not Disabled
REM     (prevents recreating the dual-task race from S0-1/S0-2);
REM   - back up the existing MfgDshNodeAgentSystem XML before /F overwrite;
REM     fail closed if the backup cannot be written.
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

REM --- elevation check via WindowsPrincipal (does not depend on Server service)
set ELEVATED=0
for /f "usebackq delims=" %%E in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent()); if ($p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Output '1' } else { Write-Output '0' }"`) do set ELEVATED=%%E
if not "%ELEVATED%"=="1" (
  echo Registration requires an elevated terminal with Administrator role.
  exit /b 1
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

REM --- legacy MfgDshNodeAgentResident pre-check (block unless absent/Disabled)
set LEGACY_STATE=UNKNOWN
for /f "usebackq delims=" %%S in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident' -ErrorAction SilentlyContinue; if ($null -eq $t) { Write-Output 'ABSENT' } else { Write-Output ([string]$t.State) }"`) do set LEGACY_STATE=%%S
echo LEGACY_TASK_CHECK MfgDshNodeAgentResident state=%LEGACY_STATE%
if /I "%LEGACY_STATE%"=="ABSENT" goto legacy_ok
if /I "%LEGACY_STATE%"=="Disabled" goto legacy_ok
echo BLOCKED: legacy task MfgDshNodeAgentResident is present with state=%LEGACY_STATE%.
echo Disable it in an authorized maintenance step before registering the canonical SYSTEM task.
exit /b 1
:legacy_ok

REM --- back up existing MfgDshNodeAgentSystem XML before /F overwrite
set STAMP=manual
for /f "usebackq delims=" %%T in (`powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"`) do set STAMP=%%T
set BACKUP_ROOT=C:\eaagp\backups\item117-system-task-%STAMP%
set BACKUP_FILE=%BACKUP_ROOT%\MfgDshNodeAgentSystem.before.xml
set BACKUP_META=%BACKUP_ROOT%\backup-status.txt
if not exist "%BACKUP_ROOT%" mkdir "%BACKUP_ROOT%"
if errorlevel 1 (
  echo BLOCKED: cannot create backup directory %BACKUP_ROOT%.
  exit /b 1
)

set BACKUP_RC=1
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = Get-ScheduledTask -TaskName '%TASK_NAME%' -ErrorAction SilentlyContinue; if ($null -eq $t) { exit 42 }; try { Export-ScheduledTask -TaskName '%TASK_NAME%' -ErrorAction Stop | Set-Content -LiteralPath '%BACKUP_FILE%' -Encoding Unicode -ErrorAction Stop; exit 0 } catch { Write-Output $_.Exception.Message; exit 43 }"
set BACKUP_RC=%ERRORLEVEL%
if "%BACKUP_RC%"=="42" (
  echo Existing task %TASK_NAME% not found before /F; recording absence.
  echo ABSENT> "%BACKUP_META%"
) else if "%BACKUP_RC%"=="0" (
  echo Existing %TASK_NAME% XML backed up to %BACKUP_FILE%
  echo BACKED_UP=%BACKUP_FILE%> "%BACKUP_META%"
) else (
  echo BLOCKED: failed to back up existing %TASK_NAME% XML, rc=%BACKUP_RC%. Refusing /F overwrite.
  exit /b 1
)
if not exist "%BACKUP_META%" (
  echo BLOCKED: backup metadata missing; refusing /F overwrite.
  exit /b 1
)

echo Installing %TASK_NAME% from exported XML: %XML%
schtasks /Create /TN "%TASK_NAME%" /XML "%XML%" /F
if errorlevel 1 (
  echo Registration failed. Verify XML/ACLs and review %BACKUP_ROOT%.
  exit /b 1
)
echo Registered %TASK_NAME% (SYSTEM/Highest, AtStartup, PT0S, RestartOnFailure 3xPT1M).
echo Backup record: %BACKUP_ROOT%
if "%BACKUP_RC%"=="0" echo Rollback: schtasks /Create /TN "%TASK_NAME%" /XML "%BACKUP_FILE%" /F
echo Start now: schtasks /Run /TN %TASK_NAME%
echo Inspect: schtasks /Query /TN %TASK_NAME% /V /FO LIST
echo Do not reinstall the legacy MfgDshNodeAgentResident task.
exit /b 0
