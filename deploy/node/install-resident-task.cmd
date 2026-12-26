@echo off
setlocal
REM ============================================================================
REM install-resident-task.cmd (LEGACY / RETIRED - DO NOT RUN)
REM
REM S0-1/S0-2 root cause: the legacy current-user/ONLOGON task
REM MfgDshNodeAgentResident (created by the old node-agent copy of this file)
REM has a default PT72H execution limit, battery stop flags, no restart policy,
REM and coexists with MfgDshNodeAgentSystem, sharing the same resident.mjs lock.
REM It must NOT be installed or started again.
REM
REM This controlled repository copy intentionally refuses to run. The packaged
REM copy under node-agent/install-resident-task.cmd is left unchanged only to
REM keep the frozen source payload identity (ed05033) intact for LF re-freeze.
REM Use deploy/node/install-system-task.cmd after A/C review and authorization.
REM ============================================================================
echo ============================================================================
echo LEGACY / DO NOT RUN: installation of MfgDshNodeAgentResident is retired.
echo This script refuses to register or start the legacy task (exit code 1).
echo Canonical task: MfgDshNodeAgentSystem (deploy\node\install-system-task.cmd).
echo ============================================================================
exit /b 1
