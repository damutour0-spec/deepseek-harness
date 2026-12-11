# ============================================================================
# upgrade-and-repair-node.ps1
# 节点包升级 + resident 路径修复（单文件；供任意能跑 PowerShell 的 Agent 执行）
#
# v1.1（2026-11-26）相对 v1.0 的变化：
#   1) 启动后做“真实健康检查”：state.childPid 存活 + 本次运行日志出现 agent started，
#      且之后没有 agent start failed / agent exited。v1.0 只数 node.exe 进程数，
#      把 supervisor 本身当成“启动成功”（实测漏报 22 次崩溃循环）。
#   2) 任何失败（含未捕获异常）都写 status=FAILED 报告，不再“崩了就没报告”。
#   3) 启动前预检 CONTROL_PLANE：loopback（模板默认 http://localhost:3000）或不可达时
#      直接失败并给出改法，避免升级完进入 5s→60s 的无意义重启循环。
#   4) -AdoptFromConfig：把 config.env 的 CONTROL_PLANE / NODE_ID / INSTANCE_ID / TENANT_ID /
#      DEPLOYMENT_ENV / MTLS_* 合并进 resident.env（模板里缺这些必然起不来）；
#      -TenantId 可直接指定租户（config.env 没有 TENANT_ID 时用）。
#   5) 新增 -CheckOnly（只体检不落盘）、-SkipPayload（只修配置、不重灌 payload）；
#      -KeepBackups N 实装；回滚改为先改名再复制。
#
# 功能（-Apply 时）：
#   1) 停止 resident 监督进程与 node-agent 子进程（脚本不调用 npm）
#   2) 备份 node-agent / bundles / resident.env（时间戳目录）
#   3) 解压节点包到 staging，复制 payload（不覆盖 config.env / resident.env）
#   4) 修复 resident.env：删除 4 个绝对路径变量，改相对路径
#        RESIDENT_LOG_DIR=..\runtime
#        DSH_CWD=..\node-workspace
#        DSH_BUNDLE_ROOT=..\bundles
#        ARTIFACT_ROOT=..\artifacts
#   5) 创建 <root>\{runtime,node-workspace,artifacts}
#   6) 启动 resident，等待，做健康检查 + D1-C 自检
#   7) 输出/写回报告 JSON（P1-12 schema）；可选 -PostTo/-Token 自动上传
#
# 默认 dry-run；-Apply 执行；-CheckOnly 只体检；-Rollback -BackupDir <dir> 回滚。
#
# 用法（在 C:\eaagp\node-agent 目录执行）：
#   .\upgrade-and-repair-node.ps1 -ZipPath ..\eaagp-node-pkg-1.0.0.zip
#   .\upgrade-and-repair-node.ps1 -ZipPath ..\eaagp-node-pkg-1.0.0.zip -Apply `
#     -AdoptFromConfig -ReportPath C:\eaagp\secrets\node-task-report.json
#   .\upgrade-and-repair-node.ps1 -CheckOnly
#
# 退出码：0=成功/预览/体检通过；1=失败
# ============================================================================
[CmdletBinding()]
param(
  [string]$ZipPath        = '',
  [string]$NodeAgentDir   = '.',
  [string]$BundlesDir     = '',
  [string]$SecretsDir     = '',
  [string]$ResidentEnv    = '',
  [string]$NodeExe        = '',
  [string]$ReportPath     = '',
  [string]$PostTo         = '',
  [string]$Token          = '',
  [string]$TaskId         = 'node-task-0002-node-pkg-upgrade-and-repair',
  [string]$ConfigEnv      = '',
  [string]$TenantId       = '',
  [switch]$AdoptFromConfig,
  [switch]$Apply,
  [switch]$Rollback,
  [switch]$CheckOnly,
  [switch]$SkipPayload,
  [string]$BackupDir      = '',
  [switch]$SkipProcessCheck,
  [switch]$SkipControlPlaneCheck,
  [switch]$NoRestart,
  [int]$KeepBackups       = 5,
  [int]$RestartWaitSeconds = 25
)

$ErrorActionPreference = 'Stop'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$startedAt = (Get-Date).ToUniversalTime().ToString('o')
$steps = New-Object System.Collections.Generic.List[object]
$evidence = @{}

function Say([string]$m)  { Write-Host $m }
function Step([string]$m) { Write-Host ('  [plan] ' + $m) }
function Done([string]$m) { Write-Host ('  [done] ' + $m) }
function Warn([string]$m) { Write-Host ('  [warn] ' + $m) }
function Add-Step([string]$name, [string]$status, [string]$detail) {
  $steps.Add([pscustomobject]@{ name = $name; status = $status; detail = $detail }) | Out-Null
}
function Read-Text([string]$p) { return [IO.File]::ReadAllText($p, $Utf8NoBom) }
function Write-Text([string]$p, [string]$t) { [IO.File]::WriteAllText($p, $t, $Utf8NoBom) }
function Get-Eol([string]$t) { if ($t.Contains("`r`n")) { return "`r`n" } return "`n" }
function Get-EnvMap([string]$text) {
  $map = @{}
  foreach ($line in ($text -split "`r?`n")) {
    $m = [regex]::Match($line, '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
    if ($m.Success) { $map[$m.Groups[1].Value] = $m.Groups[2].Value }
  }
  return $map
}

# ------------------------------- 报告 --------------------------------------
function Save-Report([string]$status, [string]$summary) {
  $finishedAt = (Get-Date).ToUniversalTime().ToString('o')
  $report = [ordered]@{
    reportId   = [guid]::NewGuid().ToString()
    taskId     = $TaskId
    status     = $status
    startedAt  = $startedAt
    finishedAt = $finishedAt
    steps      = @($steps.ToArray())
    summary    = $summary
    evidence   = $evidence
  }
  $json = $report | ConvertTo-Json -Depth 8
  if ($ReportPath) {
    $dir = Split-Path $ReportPath -Parent
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Write-Text $ReportPath ($json + "`n")
    Done ('报告已写入 ' + $ReportPath)
  }
  if ($PostTo -and $Token) {
    try {
      $resp = Invoke-RestMethod -Method Post -Uri $PostTo -Headers @{ 'x-node-task-token' = $Token } `
        -ContentType 'application/json' -Body $json -TimeoutSec 30
      Done ('报告已上传: ' + ($resp | ConvertTo-Json -Compress))
    } catch {
      Warn ('报告上传失败: ' + $_.Exception.Message)
    }
  } elseif ($PostTo -and -not $Token) {
    Warn '已给 -PostTo 但缺 -Token，跳过上传（报告只落本地）'
  }
  return $json
}
function FailNow([string]$m) {
  Write-Host ('ERROR: ' + $m) -ForegroundColor Red
  Add-Step 'fatal' 'FAILED' $m
  if ($Apply) {
    try { Save-Report 'FAILED' ('failed: ' + $m) | Out-Null }
    catch { Write-Host ('  [warn] FAILED 报告写入失败: ' + $_.Exception.Message) }
  }
  exit 1
}
trap {
  $msg = $_.Exception.Message
  Write-Host ('ERROR: ' + $msg) -ForegroundColor Red
  Add-Step 'fatal' 'FAILED' ($msg + ' @ ' + $_.InvocationInfo.PositionMessage)
  if ($Apply) {
    try { Save-Report 'FAILED' ('aborted: ' + $msg) | Out-Null }
    catch { Write-Host ('  [warn] FAILED 报告写入失败: ' + $_.Exception.Message) }
  }
  exit 1
}

# ---------------------------- 进程与启动 -----------------------------------
function Get-AgentProcesses {
  return @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*') })
}
function Stop-Agents([switch]$WhatIfOnly) {
  $procs = @(Get-AgentProcesses)
  if ($procs.Count -eq 0) { Done '没有运行中的 resident/node-agent 进程'; return }
  foreach ($p in $procs) {
    if ($WhatIfOnly) { Step ("将停止 node.exe PID " + $p.ProcessId) }
    else {
      try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; Done ("已停止 PID " + $p.ProcessId) }
      catch { Warn ("停止 PID " + $p.ProcessId + " 失败: " + $_.Exception.Message) }
    }
  }
  if (-not $WhatIfOnly) { Start-Sleep -Seconds 2 }
}
function Resolve-NodeExe {
  if ($NodeExe -and (Test-Path $NodeExe)) { return $NodeExe }
  $running = Get-AgentProcesses | Select-Object -First 1
  if ($running -and $running.ExecutablePath -and (Test-Path $running.ExecutablePath)) { return $running.ExecutablePath }
  foreach ($c in @('C:\Program Files\nodejs\node.exe','C:\Program Files (x86)\nodejs\node.exe')) { if (Test-Path $c) { return $c } }
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}
function Start-Resident([switch]$WhatIfOnly) {
  $exe = Resolve-NodeExe
  if (-not $exe) { FailNow '找不到 node.exe；请用 -NodeExe 指定' }
  $resident = Join-Path $NodeAgentDir 'resident.mjs'
  if (-not (Test-Path $resident)) { FailNow ('resident.mjs 不存在: ' + $resident) }
  if (-not (Test-Path $runtimeDir)) { New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null }
  if ($WhatIfOnly) { Step ('将启动 resident: ' + $exe + ' ' + $resident + '（cwd ' + $NodeAgentDir + '）'); return }
  $env:RESIDENT_CONFIG = $ResidentEnvFinal
  # UseShellExecute：不继承调用方的 stdout/stderr 句柄。否则 Agent 用管道捕获输出时会一直挂住
  # （v1.0 用 Start-Process 重定向，实测调用方 5 分钟仍不返回）。resident 自己写 supervisor.log。
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = 'resident.mjs'
  $psi.WorkingDirectory = $NodeAgentDir
  $psi.UseShellExecute = $true
  $psi.WindowStyle = 'Hidden'
  [System.Diagnostics.Process]::Start($psi) | Out-Null
  Done ('已启动 resident，等待 ' + $RestartWaitSeconds + 's')
  Start-Sleep -Seconds $RestartWaitSeconds
}

# ------------------------------ 健康检查 -----------------------------------
function Test-ResidentHealth {
  param([string]$Runtime, [int]$FromIndex = -1)
  $stateFile = Join-Path $Runtime 'node-agent-resident-state.json'
  $logFile   = Join-Path $Runtime 'node-agent-resident-supervisor.log'
  $r = [ordered]@{ ok = $false; reason = ''; childPid = 0; supervisorPid = 0; logTail = @() }
  $lines = @()
  if (Test-Path $logFile) {
    $lines = @(Get-Content -LiteralPath $logFile -ErrorAction SilentlyContinue)
    $tailFrom = [Math]::Max(0, $lines.Count - 8)
    if ($lines.Count -gt 0) { $r.logTail = @($lines[$tailFrom..($lines.Count - 1)] | ForEach-Object { [string]$_ }) }
  }
  if ($FromIndex -ge 0) {
    if ($FromIndex -lt $lines.Count) { $scan = @($lines[$FromIndex..($lines.Count - 1)]) } else { $scan = @() }
  } else {
    $lastSup = -1
    for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match 'supervisor started pid=') { $lastSup = $i } }
    if ($lastSup -ge 0) { $scan = @($lines[$lastSup..($lines.Count - 1)]) } else { $scan = @($lines) }
  }
  $started = @($scan | Where-Object { $_ -match 'agent started pid=' })
  $failedLines = @($scan | Where-Object { $_ -match 'agent start failed' -or $_ -match 'agent exited' })

  if (Test-Path $stateFile) {
    try {
      $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
      $r.childPid = [int]$state.childPid
      $r.supervisorPid = [int]$state.supervisorPid
    } catch { }
  }
  if ($failedLines.Count -gt 0) {
    $r.reason = ('日志: ' + $failedLines[-1].Trim())
    return [pscustomobject]$r
  }
  if ($started.Count -eq 0) {
    $r.reason = '本次运行日志没有 agent started（子进程从未启动）'
    return [pscustomobject]$r
  }
  if (-not $r.childPid) {
    $r.reason = 'state 文件没有 childPid（supervisor 未记录子进程）'
    return [pscustomobject]$r
  }
  if (-not (Get-Process -Id $r.childPid -ErrorAction SilentlyContinue)) {
    $r.reason = ('childPid ' + $r.childPid + ' 不在运行')
    return [pscustomobject]$r
  }
  $r.ok = $true
  $r.reason = ('agent pid=' + $r.childPid + ' 运行中；本次日志 ' + $started.Count + ' 次 agent started，无失败/退出')
  return [pscustomobject]$r
}

# --------------------------- CONTROL_PLANE 预检 ----------------------------
function Test-ControlPlane([string]$url) {
  try { $u = [Uri]$url } catch { return @{ ok = $false; reason = ('CONTROL_PLANE 不是合法 URL: ' + $url) } }
  $hostName = $u.Host
  $port = $u.Port
  if ($port -le 0) { $port = if ($u.Scheme -eq 'https') { 443 } else { 80 } }
  $loopback = $hostName -in @('localhost', '127.0.0.1', '::1', '[::1]')
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect($hostName, $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(3000)) { return @{ ok = $false; loopback = $loopback; reason = ('治理面 TCP 连接超时: ' + $hostName + ':' + $port) } }
    $client.EndConnect($iar)
    return @{ ok = $true; loopback = $loopback; reason = ('治理面可达: ' + $hostName + ':' + $port) }
  } catch {
    return @{ ok = $false; loopback = $loopback; reason = ('无法连接治理面 ' + $hostName + ':' + $port + ': ' + $_.Exception.Message) }
  } finally { $client.Close() }
}

# ------------------------------- 主流程 ------------------------------------
Say '=== 节点包升级 + resident 路径修复 (v1.1) ==='
Say ('模式        : ' + $(if ($CheckOnly) { 'CHECK-ONLY' } elseif ($Rollback) { 'ROLLBACK' } elseif ($Apply) { 'APPLY' } else { 'DRY-RUN' }))

$NodeAgentDir = (Resolve-Path -LiteralPath $NodeAgentDir).Path
$base = Split-Path $NodeAgentDir -Parent
$runtimeDir = Join-Path $base 'runtime'
if ($CheckOnly) {
  $health = Test-ResidentHealth -Runtime $runtimeDir
  $health | ConvertTo-Json -Depth 5
  exit $(if ($health.ok) { 0 } else { 1 })
}
if (-not $BundlesDir) { $BundlesDir = Join-Path $base 'bundles' }
if (-not (Test-Path $BundlesDir)) { FailNow ('Bundles 目录不存在: ' + $BundlesDir) }
$BundlesDir = (Resolve-Path -LiteralPath $BundlesDir).Path
if (-not $SecretsDir) { $SecretsDir = Join-Path $base 'secrets' }
if (-not $ResidentEnv) {
  $c1 = Join-Path $SecretsDir 'resident.env'
  $c2 = Join-Path $NodeAgentDir 'resident.env'
  if (Test-Path $c1) { $ResidentEnv = (Resolve-Path -LiteralPath $c1).Path }
  elseif (Test-Path $c2) { $ResidentEnv = (Resolve-Path -LiteralPath $c2).Path }
}
Say ('NodeAgentDir: ' + $NodeAgentDir)
Say ('BundlesDir  : ' + $BundlesDir)
Say ('RuntimeDir  : ' + $runtimeDir)
Say ('ResidentEnv : ' + $(if ($ResidentEnv) { $ResidentEnv } else { '(未找到)' }))

if (-not $ResidentEnv) { FailNow '找不到 resident.env（用 -ResidentEnv 指定）' }
$ResidentEnvFinal = $ResidentEnv

# ============================== ROLLBACK ===================================
if ($Rollback) {
  if (-not $BackupDir) { FailNow '回滚需要 -BackupDir <备份目录>' }
  if (-not (Test-Path $BackupDir)) { FailNow ('备份目录不存在: ' + $BackupDir) }
  Say ('回滚备份: ' + $BackupDir)
  $procs = @(Get-AgentProcesses)
  if ($procs.Count -gt 0 -and -not $SkipProcessCheck) {
    if ($Apply) { Stop-Agents } else { Stop-Agents -WhatIfOnly }
  }
  $naBak = Join-Path $BackupDir 'node-agent'
  $bBak  = Join-Path $BackupDir 'bundles'
  $envBak = Join-Path $BackupDir 'resident.env'
  if (-not $Apply) {
    if (Test-Path $naBak) { Step '将恢复 node-agent' }
    if (Test-Path $bBak)  { Step '将恢复 bundles' }
    if (Test-Path $envBak) { Step '将恢复 resident.env' }
    Say '=== 回滚预览完成（加 -Apply 执行）==='
    exit 0
  }
  if (Test-Path $naBak) {
    $aside = $NodeAgentDir + '.rollback-' + $stamp
    Move-Item -LiteralPath $NodeAgentDir -Destination $aside -Force
    try {
      Copy-Item -LiteralPath $naBak -Destination $NodeAgentDir -Recurse -Force
      Remove-Item -LiteralPath $aside -Recurse -Force -ErrorAction SilentlyContinue
      Done '已恢复 node-agent'
    } catch {
      Remove-Item -LiteralPath $NodeAgentDir -Recurse -Force -ErrorAction SilentlyContinue
      Move-Item -LiteralPath $aside -Destination $NodeAgentDir -Force
      throw ('恢复 node-agent 失败，已回退到原目录: ' + $_.Exception.Message)
    }
  }
  if (Test-Path $bBak)  { Copy-Item -Path (Join-Path $bBak '*') -Destination $BundlesDir -Recurse -Force; Done '已恢复 bundles' }
  if (Test-Path $envBak) { Copy-Item -LiteralPath $envBak -Destination $ResidentEnv -Force; Done '已恢复 resident.env' }
  Add-Step 'rollback' 'SUCCESS' ('restored from ' + $BackupDir)
  if (-not $NoRestart) {
    Start-Resident
    $logFile = Join-Path $runtimeDir 'node-agent-resident-supervisor.log'
    $off = 0; if (Test-Path $logFile) { $off = @(Get-Content -LiteralPath $logFile).Count }
    Start-Sleep -Seconds 2
    $h = Test-ResidentHealth -Runtime $runtimeDir -FromIndex $off
    Say ('回滚后体检: ' + $h.reason)
    if (-not $h.ok) { Warn '回滚后 resident 仍未健康，请查看日志' }
  }
  Save-Report 'SUCCESS' 'rollback completed' | Out-Null
  exit 0
}

# ================================ 升级 =====================================
if (-not $ZipPath) { FailNow '需要 -ZipPath <节点包 zip>' }
if (-not (Test-Path $ZipPath)) { FailNow ('节点包不存在: ' + $ZipPath) }
$ZipPath = (Resolve-Path -LiteralPath $ZipPath).Path
$zipHash = (Get-FileHash $ZipPath -Algorithm SHA256).Hash.ToLower()
$zipSize = (Get-Item $ZipPath).Length
Say ('Zip         : ' + $ZipPath + ' (' + $zipSize + ' B, sha256 ' + $zipHash + ')')
$evidence['package'] = @{ path = $ZipPath; sha256 = $zipHash; size = $zipSize }

# --- 读 resident.env / 可选合并 config.env ---
$envText = Read-Text $ResidentEnv
$eol = Get-Eol $envText
$envMap = Get-EnvMap $envText
$origLines = [string[]]($envText -split "`r?`n")

$adopted = @{}
if ($AdoptFromConfig) {
  if (-not $ConfigEnv) {
    $cand = Join-Path $NodeAgentDir 'config.env'
    if (Test-Path $cand) { $ConfigEnv = $cand }
  }
  if (-not $ConfigEnv -or -not (Test-Path $ConfigEnv)) { FailNow '-AdoptFromConfig 需要可读的 config.env（用 -ConfigEnv 指定）' }
  $cfgMap = Get-EnvMap (Read-Text $ConfigEnv)
  $keys = @('DEPLOYMENT_ENV','CONTROL_PLANE','NODE_ID','INSTANCE_ID','TENANT_ID','MTLS_CLIENT_CERT_FILE','MTLS_CLIENT_KEY_FILE','MTLS_CA_FILE')
  foreach ($k in $keys) {
    if ($cfgMap.ContainsKey($k) -and $cfgMap[$k]) { $envMap[$k] = $cfgMap[$k]; $adopted[$k] = $cfgMap[$k] }
  }
  if (-not $adopted.ContainsKey('DEPLOYMENT_ENV')) { $envMap['DEPLOYMENT_ENV'] = 'production'; $adopted['DEPLOYMENT_ENV'] = 'production' }
  foreach ($k in @('MTLS_CLIENT_CERT_FILE','MTLS_CLIENT_KEY_FILE','MTLS_CA_FILE')) {
    if ($adopted.ContainsKey($k) -and -not (Test-Path $adopted[$k])) { FailNow ('config.env 里的 ' + $k + ' 不存在: ' + $adopted[$k]) }
  }
  Say ('将从 config.env 合并: ' + (($adopted.Keys | Sort-Object) -join ', '))
}
if ($TenantId) {
  $envMap['TENANT_ID'] = $TenantId
  $adopted['TENANT_ID'] = $TenantId
  Say ('TENANT_ID 指定为: ' + $TenantId)
}

$cp = $envMap['CONTROL_PLANE']
if (-not $cp) { FailNow 'resident.env 缺少 CONTROL_PLANE（模板默认 localhost 不可用于节点）' }

if ($AdoptFromConfig) {
  $probe = Test-ControlPlane $cp
  $evidence['controlPlane'] = @{ url = $cp; ok = $probe.ok; detail = $probe.reason; adopted = ($adopted.Keys -join ',') }
  Say ('CONTROL_PLANE: ' + $cp + ' -> ' + $probe.reason)
  if (-not $probe.ok -and $Apply) { FailNow ('治理面预检失败，已中止（未改动任何文件）：' + $probe.reason) }
} else {
  $loopback = $cp -match '^(?i)https?://(localhost|127\.0\.0\.1|\[::1\])(:|/|$)'
  if ($loopback) {
    $msg = 'resident.env 的 CONTROL_PLANE 仍是模板默认值 ' + $cp + '；节点上不会有治理面，resident 会进入崩溃重启循环。' +
           ' 改用 config.env 的治理面与 mTLS：加 -AdoptFromConfig（或手工改 CONTROL_PLANE/MTLS_*/DEPLOYMENT_ENV）。' +
           ' 确实要在 loopback 上试跑时加 -SkipControlPlaneCheck。'
    if ($Apply -and -not $SkipControlPlaneCheck) { FailNow $msg } else { Warn $msg }
  } elseif ($Apply -and -not $SkipControlPlaneCheck) {
    $probe = Test-ControlPlane $cp
    $evidence['controlPlane'] = @{ url = $cp; ok = $probe.ok; detail = $probe.reason }
    Say ('CONTROL_PLANE: ' + $cp + ' -> ' + $probe.reason)
    if (-not $probe.ok) { FailNow ('治理面预检失败，已中止（未改动任何文件）：' + $probe.reason) }
  }
}

# --- 备份 ---
$backupRoot = Join-Path $base ('backups\node-upgrade-' + $stamp)
$backupDir = Join-Path $backupRoot 'payload'
Say ''
Say ('备份目录: ' + $backupDir)
if ($Apply) {
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  Copy-Item -LiteralPath $NodeAgentDir -Destination (Join-Path $backupDir 'node-agent') -Recurse -Force
  Copy-Item -LiteralPath $BundlesDir -Destination (Join-Path $backupDir 'bundles') -Recurse -Force
  Copy-Item -LiteralPath $ResidentEnv -Destination (Join-Path $backupDir 'resident.env') -Force
  Done '已备份 node-agent / bundles / resident.env'
  Add-Step 'backup' 'SUCCESS' $backupDir
  $evidence['backupDir'] = $backupDir
  if ($KeepBackups -gt 0) {
    $all = @(Get-ChildItem (Join-Path $base 'backups') -Directory -Filter 'node-upgrade-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
    if ($all.Count -gt $KeepBackups) {
      $all[$KeepBackups..($all.Count - 1)] | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
      Done ('已清理旧备份，保留最近 ' + $KeepBackups + ' 份')
    }
  }
} else {
  Step ('将备份到 ' + $backupDir)
}

# --- 停进程 ---
$procs = @(Get-AgentProcesses)
Say ('运行中的 resident/node-agent 进程: ' + $procs.Count)
if ($procs.Count -gt 0 -and -not $SkipProcessCheck) {
  if ($Apply) { Stop-Agents } else { Step '将停止 resident/node-agent（脚本不调用 npm）' }
  Add-Step 'stop-processes' 'SUCCESS' ($procs.Count.ToString() + ' stopped')
} elseif ($procs.Count -gt 0) {
  Warn '检测到进程但指定了 -SkipProcessCheck'
}

# --- 解压 + 复制 ---
$stage = Join-Path $base ('nodepkg-' + $stamp)
Say ''
Say ('解压到: ' + $stage)
if ($Apply -and -not $SkipPayload) {
  Expand-Archive -LiteralPath $ZipPath -DestinationPath $stage -Force
  Add-Step 'expand' 'SUCCESS' $stage
  $srcNa = Join-Path $stage 'node-agent'
  $srcB  = Join-Path $stage 'bundles'
  if (-not (Test-Path $srcNa)) { FailNow '节点包缺少 node-agent 目录' }
  Copy-Item -Path (Join-Path $srcNa '*') -Destination $NodeAgentDir -Force -Recurse
  if (Test-Path $srcB) { Copy-Item -Path (Join-Path $srcB '*') -Destination $BundlesDir -Force -Recurse }
  Done '已复制 payload（config.env / resident.env 保持不变）'
  Add-Step 'copy-payload' 'SUCCESS' ('node-agent + bundles -> ' + $NodeAgentDir)
} elseif ($Apply) {
  Warn '按 -SkipPayload 跳过解压/复制（只做配置修复与重启）'
  Add-Step 'copy-payload' 'SKIPPED' 'SkipPayload'
} else {
  Step ('将解压并复制 payload 到 ' + $NodeAgentDir)
}

# --- 修复 resident.env ---
$absoluteVars = @('RESIDENT_LOG_DIR','DSH_CWD','DSH_BUNDLE_ROOT','ARTIFACT_ROOT')
$relative = [ordered]@{
  'RESIDENT_LOG_DIR' = '..\runtime'
  'DSH_CWD'          = '..\node-workspace'
  'DSH_BUNDLE_ROOT'  = '..\bundles'
  'ARTIFACT_ROOT'    = '..\artifacts'
}
$dropKeys = New-Object System.Collections.Generic.List[string]
foreach ($k in $absoluteVars) { if (-not $dropKeys.Contains($k)) { $dropKeys.Add($k) } }
foreach ($k in $adopted.Keys) { if (-not $dropKeys.Contains($k)) { $dropKeys.Add($k) } }
$removed = 0
$outLines = New-Object System.Collections.Generic.List[string]
foreach ($line in $origLines) {
  $m = [regex]::Match($line, '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
  if ($m.Success -and $dropKeys.Contains($m.Groups[1].Value)) { $removed++; continue }
  $outLines.Add($line)
}
foreach ($k in $adopted.Keys) { $outLines.Add($k + '=' + $adopted[$k]) }
foreach ($k in $relative.Keys) { $outLines.Add($k + '=' + $relative[$k]) }
Say ''
Say ('resident.env: 删除 ' + $removed + ' 个被替换变量（含 4 个绝对路径），写入 ' + ($relative.Count + $adopted.Count) + ' 个')
if ($Apply) {
  Write-Text $ResidentEnv ($outLines -join $eol)
  Done ('已修复 ' + $ResidentEnv)
  Add-Step 'repair-resident-env' 'SUCCESS' ('removed=' + $removed + '; relative=' + $relative.Count + '; adopted=' + $adopted.Count)
  $evidence['residentEnv'] = $ResidentEnv
} else {
  Step '将删除绝对路径并写入相对路径（dry-run 不改）'
}

# --- 建目录 ---
$dirs = @(
  (Join-Path $base 'runtime'),
  (Join-Path $base 'node-workspace'),
  (Join-Path $base 'artifacts')
)
Say ''
Say '目录:'
foreach ($d in $dirs) { if ($Apply) { New-Item -ItemType Directory -Path $d -Force | Out-Null } ; Say ('  - ' + $d) }
if ($Apply) { Add-Step 'create-dirs' 'SUCCESS' ($dirs -join '; ') }

# --- 启动 + 健康检查 + D1-C ---
Say ''
if ($Apply -and -not $NoRestart) {
  $logFile = Join-Path $runtimeDir 'node-agent-resident-supervisor.log'
  $logOffset = 0
  if (Test-Path $logFile) { $logOffset = @(Get-Content -LiteralPath $logFile -ErrorAction SilentlyContinue).Count }
  Start-Resident
  Start-Sleep -Seconds 2
  $health = Test-ResidentHealth -Runtime $runtimeDir -FromIndex $logOffset
  Say ('健康检查: ' + $health.reason)
  $evidence['health'] = @{ ok = $health.ok; reason = $health.reason; childPid = $health.childPid; supervisorPid = $health.supervisorPid; logTail = @($health.logTail) }
  if (-not $health.ok) {
    Warn 'resident 未进入健康状态（子进程没起来）；报告将写 FAILED'
    Add-Step 'start-resident' 'FAILED' $health.reason
  } else {
    Done 'resident 健康：' + $health.reason
    Add-Step 'start-resident' 'SUCCESS' $health.reason
  }

  $logCandidates = @(
    $logFile,
    (Join-Path $runtimeDir 'node-agent-resident.err.log'),
    (Join-Path $NodeAgentDir 'agent-p07.log')
  )
  $bad = @()
  foreach ($lp in $logCandidates) {
    if (Test-Path $lp) {
      $tail = Get-Content -LiteralPath $lp -Tail 200 -ErrorAction SilentlyContinue
      $bad += @($tail | Where-Object { $_ -match 'erp MCP registration enabled' -or $_ -match 'DSH gateway token ready' })
    }
  }
  if ($bad.Count -eq 0) {
    Done 'D1-C 自检通过：无 erp MCP registration / gateway token ready'
    Add-Step 'self-check-d1c' 'SUCCESS' 'no erp mcp registration / gateway token ready'
  } else {
    Warn ('日志出现 ' + $bad.Count + ' 行凭据/注册迹象')
    Add-Step 'self-check-d1c' 'PARTIAL' ($bad.Count.ToString() + ' suspicious lines')
  }
} elseif ($Apply) {
  Warn '已按 -NoRestart 跳过启动'
  Add-Step 'start-resident' 'SKIPPED' 'NoRestart'
} else {
  Step '将启动 resident 并做健康检查 + D1-C 自检'
}

$status = 'SUCCESS'
foreach ($s in $steps) { if ($s.status -eq 'FAILED') { $status = 'FAILED'; break } }
if ($status -eq 'SUCCESS' -and (@($steps | Where-Object { $_.status -eq 'PARTIAL' }).Count -gt 0)) { $status = 'PARTIAL' }
$summary = 'node package upgrade + resident repair (' + $(if ($Apply) { 'applied' } else { 'dry-run' }) + '); steps=' + $steps.Count
if ($Apply) { Save-Report $status $summary | Out-Null }
Say ''
Say '=== 结果 ==='
Say ('模式    : ' + $(if ($Apply) { 'APPLY' } else { 'DRY-RUN' }))
Say ('备份    : ' + $(if ($Apply) { $backupDir } else { '(未执行)' }))
Say ('状态    : ' + $status)
Say ('回滚    : .\upgrade-and-repair-node.ps1 -Rollback -Apply -BackupDir ' + $backupDir)
if (-not $Apply) { Say '提示    : 这是预览；确认后加 -Apply 执行' }
exit $(if ($status -eq 'FAILED') { 1 } else { 0 })
