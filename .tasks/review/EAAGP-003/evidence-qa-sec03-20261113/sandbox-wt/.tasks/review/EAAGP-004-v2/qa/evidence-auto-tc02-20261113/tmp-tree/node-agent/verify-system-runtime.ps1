param([string]$ReportPath)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$runtime = Join-Path $root '.runtime'
$statePath = Join-Path $runtime 'logs\node-agent-resident-state.json'
if (-not $ReportPath) { $ReportPath = Join-Path $runtime 'system-runtime-verification.json' }
$state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
$processIds = @([int]$state.supervisorPid)
if ($state.childPid) { $processIds += [int]$state.childPid }
$processes = @(foreach ($processId in $processIds) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
  if ($null -eq $process) { throw "Node process not found: $processId" }
  $owner = Invoke-CimMethod -InputObject $process -MethodName GetOwner
  if ($owner.ReturnValue -ne 0) { throw "GetOwner failed for PID ${processId}: $($owner.ReturnValue)" }
  [PSCustomObject]@{
    processId = $process.ProcessId
    parentProcessId = $process.ParentProcessId
    name = $process.Name
    domain = $owner.Domain
    user = $owner.User
    sessionId = $process.SessionId
  }
})
$task = Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
$taskInfo = Get-ScheduledTaskInfo -TaskName 'MfgDshNodeAgentSystem'
$controlPlaneError = $null
try {
  $instances = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/v1/runtime-instances' -TimeoutSec 15
  $instance = $instances.items | Where-Object { $_.id -eq $state.instanceId } | Select-Object -First 1
} catch {
  $instance = $null
  $controlPlaneError = $_.Exception.Message
}
$os = Get-CimInstance Win32_OperatingSystem
$report = [PSCustomObject]@{
  capturedAt = (Get-Date).ToUniversalTime().ToString('o')
  lastBootUpTime = $os.LastBootUpTime.ToUniversalTime().ToString('o')
  task = [PSCustomObject]@{
    name = $task.TaskName
    state = [string]$task.State
    userId = $task.Principal.UserId
    logonType = [string]$task.Principal.LogonType
    runLevel = [string]$task.Principal.RunLevel
    lastRunTime = $taskInfo.LastRunTime.ToUniversalTime().ToString('o')
    lastTaskResult = $taskInfo.LastTaskResult
  }
  nodeId = $state.nodeId
  instanceId = $state.instanceId
  stateUpdatedAt = $state.updatedAt
  processes = $processes
  instance = $instance
  controlPlaneError = $controlPlaneError
}
$report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $ReportPath -Encoding UTF8
$report | ConvertTo-Json -Depth 8 -Compress
