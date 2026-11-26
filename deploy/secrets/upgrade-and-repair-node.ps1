# ============================================================================
# upgrade-and-repair-node.ps1
# 节点包升级 + resident 路径修复（单文件；供任意能跑 PowerShell 的 Agent 执行）
#
# 功能（-Apply 时）：
#   1) 停止 resident 监督进程与 node-agent 子进程（脚本不调用 npm）
#   2) 备份 node-agent / bundles / resident.env（时间戳目录，-KeepBackups 保留）
#   3) 解压节点包到 staging，复制 payload（不覆盖 config.env / resident.env）
#   4) 修复 resident.env：删除 E: 等绝对路径变量，改相对路径
#        RESIDENT_LOG_DIR=..\runtime
#        DSH_CWD=..\node-workspace
#        DSH_BUNDLE_ROOT=..\bundles
#        ARTIFACT_ROOT=..\artifacts
#   5) 创建 C:\eaagp\{runtime,node-workspace,artifacts}
#   6) 启动 resident，等待，做自检（D1-C：日志无 erp MCP registration / gateway token）
#   7) 输出/写回报告 JSON（P1-12 schema）；可选 -PostTo/-Token 自动上传
#
# 默认 dry-run；-Apply 执行；-Rollback -BackupDir <dir> 回滚。
#
# 用法（在 C:\eaagp\node-agent 目录执行）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\upgrade-and-repair-node.ps1 `
#     -ZipPath ..\eaagp-node-pkg-1.0.0.zip
#   # 正式执行
#   ... -Apply -ReportPath C:\eaagp\secrets\node-task-report.json
#   # 自动上传（部署后可用）
#   ... -Apply -PostTo https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0002-node-pkg-upgrade-and-repair/report -Token <token>
#
# 退出码：0=成功/预览；1=失败
# ============================================================================
[CmdletBinding()]
param(
  [string]$ZipPath        = '',
  [string]$NodeAgentDir   = '.',
  [string]$BundlesDir     = '..\bundles',
  [string]$SecretsDir     = '..\secrets',
  [string]$ResidentEnv    = '',
  [string]$NodeExe        = '',
  [string]$ReportPath     = '',
  [string]$PostTo         = '',
  [string]$Token          = '',
  [string]$TaskId         = 'node-task-0002-node-pkg-upgrade-and-repair',
  [switch]$Apply,
  [switch]$Rollback,
  [string]$BackupDir      = '',
  [switch]$SkipProcessCheck,
  [switch]$NoRestart,
  [switch]$KeepBackups,
  [int]$RestartWaitSeconds = 20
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
function Warn([string]$m) { Write-Host ('  [warn] ' + $m); }
function FailNow([string]$m) { Write-Host ('ERROR: ' + $m) -ForegroundColor Red; exit 1 }
function Add-Step([string]$name, [string]$status, [string]$detail) {
  $steps.Add([pscustomobject]@{ name = $name; status = $status; detail = $detail }) | Out-Null
}
function Read-Text([string]$p) { return [IO.File]::ReadAllText($p, $Utf8NoBom) }
function Write-Text([string]$p, [string]$t) { [IO.File]::WriteAllText($p, $t, $Utf8NoBom) }
function Get-Eol([string]$t) { if ($t.Contains("`r`n")) { return "`r`n" } return "`n" }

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
  $logDir = Join-Path $NodeAgentDir '..\runtime'
  if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
  $out = Join-Path $logDir 'node-agent-resident.out.log'
  $err = Join-Path $logDir 'node-agent-resident.err.log'
  if ($WhatIfOnly) { Step ('将启动 resident: ' + $exe + ' ' + $resident + '（cwd ' + $NodeAgentDir + '）'); return }
  $env:RESIDENT_CONFIG = $ResidentEnvFinal
  Start-Process -FilePath $exe -ArgumentList 'resident.mjs' -WorkingDirectory $NodeAgentDir `
    -RedirectStandardOutput $out -RedirectStandardError $err -WindowStyle Hidden | Out-Null
  Done ('已启动 resident，等待 ' + $RestartWaitSeconds + 's')
  Start-Sleep -Seconds $RestartWaitSeconds
}
function Get-TokenFiles([string]$configText, [string]$baseDir) {
  $files = New-Object System.Collections.Generic.List[string]
  foreach ($line in ($configText -split "`r?`n")) {
    if ($line.TrimStart().StartsWith('#')) { continue }
    $m = [regex]::Match($line, '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
    if (-not $m.Success) { continue }
    $k = $m.Groups[1].Value; $v = $m.Groups[2].Value
    if ($k -eq 'ERP_MCP_TOKEN_FILE' -or $k -eq 'DSH_MCP_GATEWAY_TOKEN_FILE') {
      if ($v) { $p = $v; if (-not [IO.Path]::IsPathRooted($p)) { $p = Join-Path $baseDir $p }; if (-not $files.Contains($p)) { $files.Add($p) } }
    }
  }
  foreach ($name in @('erp-mcp.jwt','dsh-mcp-gateway.jwt')) {
    $p = Join-Path $baseDir $name
    if ((Test-Path $p) -and -not $files.Contains($p)) { $files.Add($p) }
  }
  return $files
}
function Save-Report([string]$status, [string]$summary) {
  $finishedAt = (Get-Date).ToUniversalTime().ToString('o')
  $report = @{
    reportId = [guid]::NewGuid().ToString()
    taskId   = $TaskId
    status   = $status
    startedAt = $startedAt
    finishedAt = $finishedAt
    steps    = $steps.ToArray()
    summary  = $summary
    evidence = $evidence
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
  }
  return $json
}

# ------------------------------- 主流程 ------------------------------------
Say '=== 节点包升级 + resident 路径修复 ==='
Say ('模式        : ' + $(if ($Rollback) { 'ROLLBACK' } elseif ($Apply) { 'APPLY' } else { 'DRY-RUN' }))

$NodeAgentDir = (Resolve-Path $NodeAgentDir).Path
if (-not $BundlesDir) { $BundlesDir = Join-Path (Split-Path $NodeAgentDir -Parent) 'bundles' }
$BundlesDir = (Resolve-Path $BundlesDir).Path
if (-not $ResidentEnv) {
  $c1 = Join-Path $SecretsDir 'resident.env'; $c2 = Join-Path $NodeAgentDir 'resident.env'
  if (Test-Path $c1) { $ResidentEnv = (Resolve-Path $c1).Path } elseif (Test-Path $c2) { $ResidentEnv = (Resolve-Path $c2).Path }
}
Say ('NodeAgentDir: ' + $NodeAgentDir)
Say ('BundlesDir  : ' + $BundlesDir)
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
  if (Test-Path $naBak) { Remove-Item $NodeAgentDir -Recurse -Force; Copy-Item $naBak $NodeAgentDir -Recurse -Force; Done '已恢复 node-agent' }
  if (Test-Path $bBak)  { Copy-Item (Join-Path $bBak '*') $BundlesDir -Recurse -Force; Done '已恢复 bundles' }
  if (Test-Path $envBak) { Copy-Item $envBak $ResidentEnv -Force; Done '已恢复 resident.env' }
  Add-Step 'rollback' 'SUCCESS' ('restored from ' + $BackupDir)
  if (-not $NoRestart) { Start-Resident }
  Save-Report 'SUCCESS' 'rollback completed' | Out-Null
  exit 0
}

# ================================ 升级 =====================================
if (-not $ZipPath) { FailNow '需要 -ZipPath <节点包 zip>' }
if (-not (Test-Path $ZipPath)) { FailNow ('节点包不存在: ' + $ZipPath) }
$ZipPath = (Resolve-Path $ZipPath).Path
$zipHash = (Get-FileHash $ZipPath -Algorithm SHA256).Hash.ToLower()
$zipSize = (Get-Item $ZipPath).Length
Say ('Zip         : ' + $ZipPath + ' (' + $zipSize + ' B, sha256 ' + $zipHash + ')')
$evidence['package'] = @{ path = $ZipPath; sha256 = $zipHash; size = $zipSize }

# 备份
$backupRoot = Join-Path (Split-Path $NodeAgentDir -Parent) ('backups\node-upgrade-' + $stamp)
$backupDir = Join-Path $backupRoot 'payload'
Say ''
Say ('备份目录: ' + $backupDir)
if ($Apply) {
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  Copy-Item $NodeAgentDir (Join-Path $backupDir 'node-agent') -Recurse -Force
  Copy-Item $BundlesDir (Join-Path $backupDir 'bundles') -Recurse -Force
  Copy-Item $ResidentEnv (Join-Path $backupDir 'resident.env') -Force
  Done '已备份 node-agent / bundles / resident.env'
  Add-Step 'backup' 'SUCCESS' $backupDir
  $evidence['backupDir'] = $backupDir
} else {
  Step ('将备份到 ' + $backupDir)
}

# 停进程
$procs = @(Get-AgentProcesses)
Say ('运行中的 resident/node-agent 进程: ' + $procs.Count)
if ($procs.Count -gt 0 -and -not $SkipProcessCheck) {
  if ($Apply) { Stop-Agents } else { Step '将停止 resident/node-agent（脚本不调用 npm）' }
  Add-Step 'stop-processes' 'SUCCESS' ($procs.Count.ToString() + ' stopped')
} elseif ($procs.Count -gt 0) {
  Warn '检测到进程但指定了 -SkipProcessCheck'
}

# 解压 + 复制
$stage = Join-Path (Split-Path $NodeAgentDir -Parent) ('nodepkg-' + $stamp)
Say ''
Say ('解压到: ' + $stage)
if ($Apply) {
  Expand-Archive -Path $ZipPath -DestinationPath $stage -Force
  Add-Step 'expand' 'SUCCESS' $stage
  $srcNa = Join-Path $stage 'node-agent'
  $srcB  = Join-Path $stage 'bundles'
  if (-not (Test-Path $srcNa)) { FailNow '节点包缺少 node-agent 目录' }
  Copy-Item (Join-Path $srcNa '*') $NodeAgentDir -Force -Recurse
  if (Test-Path $srcB) { Copy-Item (Join-Path $srcB '*') $BundlesDir -Force -Recurse }
  Done '已复制 payload（config.env / resident.env 保持不变）'
  Add-Step 'copy-payload' 'SUCCESS' ('node-agent + bundles -> ' + $NodeAgentDir)
} else {
  Step ('将解压并复制 payload 到 ' + $NodeAgentDir)
}

# 修复 resident.env
$envText = Read-Text $ResidentEnv
$eol = Get-Eol $envText
$lines = [string[]]($envText -split "`r?`n")
$absoluteVars = @('RESIDENT_LOG_DIR','DSH_CWD','DSH_BUNDLE_ROOT','ARTIFACT_ROOT')
$relative = [ordered]@{
  'RESIDENT_LOG_DIR' = '..\runtime'
  'DSH_CWD'          = '..\node-workspace'
  'DSH_BUNDLE_ROOT'  = '..\bundles'
  'ARTIFACT_ROOT'    = '..\artifacts'
}
$out = New-Object System.Collections.Generic.List[string]
$removed = 0
foreach ($line in $lines) {
  $m = [regex]::Match($line, '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
  if ($m.Success -and ($absoluteVars -contains $m.Groups[1].Value)) { $removed++; continue }
  $out.Add($line)
}
foreach ($k in $relative.Keys) { $out.Add($k + '=' + $relative[$k]) }
Say ''
Say ('resident.env: 删除 ' + $removed + ' 个绝对路径变量，追加 4 个相对路径')
if ($Apply) {
  Write-Text $ResidentEnv ($out -join $eol)
  Done ('已修复 ' + $ResidentEnv)
  Add-Step 'repair-resident-env' 'SUCCESS' ('removed=' + $removed + '; relative paths set')
  $evidence['residentEnv'] = $ResidentEnv
} else {
  Step '将删除 E: 绝对路径并写入相对路径（dry-run 不改）'
}

# 建目录
$base = Split-Path $NodeAgentDir -Parent
$dirs = @(
  (Join-Path $base 'runtime'),
  (Join-Path $base 'node-workspace'),
  (Join-Path $base 'artifacts')
)
Say ''
Say '目录:'
foreach ($d in $dirs) { if ($Apply) { New-Item -ItemType Directory -Path $d -Force | Out-Null } ; Say ('  - ' + $d) }
if ($Apply) { Add-Step 'create-dirs' 'SUCCESS' ($dirs -join '; ') }

# 启动 + 自检
Say ''
if ($Apply -and -not $NoRestart) {
  Start-Resident
  Start-Sleep -Seconds 5
  $procs2 = @(Get-AgentProcesses)
  Say ('启动后进程数: ' + $procs2.Count)
  $evidence['processes'] = @($procs2 | ForEach-Object { @{ pid = $_.ProcessId; cmd = $_.CommandLine } })
  Add-Step 'start-resident' $(if ($procs2.Count -gt 0) { 'SUCCESS' } else { 'FAILED' }) ($procs2.Count.ToString() + ' processes')
  $logCandidates = @(
    (Join-Path $base 'runtime\node-agent-resident-supervisor.log'),
    (Join-Path $base 'runtime\node-agent-resident.err.log'),
    (Join-Path $NodeAgentDir 'agent-p07.log')
  )
  $bad = @()
  foreach ($lp in $logCandidates) {
    if (Test-Path $lp) {
      $tail = Get-Content $lp -Tail 200 -ErrorAction SilentlyContinue
      $bad += @($tail | Where-Object { $_ -match 'erp MCP registration enabled' -or $_ -match 'DSH gateway token ready' })
    }
  }
  if ($bad.Count -eq 0) {
    Done '日志自检通过：无 erp MCP registration / gateway token ready'
    Add-Step 'self-check-d1c' 'SUCCESS' 'no erp mcp registration / gateway token ready'
  } else {
    Warn ('日志出现 ' + $bad.Count + ' 行凭据/注册迹象')
    Add-Step 'self-check-d1c' 'PARTIAL' ($bad.Count.ToString() + ' suspicious lines')
  }
} elseif ($Apply) {
  Warn '已按 -NoRestart 跳过启动'
  Add-Step 'start-resident' 'SKIPPED' 'NoRestart'
} else {
  Step '将启动 resident 并自检'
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
Say ('回滚    : ...\upgrade-and-repair-node.ps1 -Rollback -Apply -BackupDir ' + $backupDir)
if (-not $Apply) { Say '提示    : 这是预览；确认后加 -Apply 执行' }
exit $(if ($status -eq 'FAILED') { 1 } else { 0 })
