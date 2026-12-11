# ============================================================================
# d1c-disable-erp-mcp.ps1
# D1-C：节点机停用 ERP MCP + 清理 gateway/ERP token（单文件自包含）
#
# 作用（-Apply 时）：
#   1) 停止 node-agent 进程（脚本自身不做 npm run resident:stop）
#   2) 备份 config.env / resident.env / token 文件到 <SecretsDir>\.d1c-backup\<stamp>\
#   3) config.env + resident.env：
#        ERP_MCP_ENABLED=false
#        删除 ERP_MCP_TOKEN、ERP_MCP_TOKEN_FILE、DSH_MCP_GATEWAY_TOKEN、DSH_MCP_GATEWAY_TOKEN_FILE
#        （含被 # 注释的同名行）
#   4) 仅当 JWT 已过期（或 -ForceDeleteToken）时删除 token 文件（备份后删除）
#   5) 重启 node-agent，并做自检（日志无 erp MCP registration / gateway token ready）
#
# 安全：
#   - 默认 dry-run，必须 -Apply 才改文件
#   - 不打印任何 token 明文；只打印文件路径/键名/exp 结论
#   - 写文件使用 UTF-8 无 BOM，保留原换行风格
#   - 回滚：-Rollback -BackupId <stamp>（或 -Rollback 取最近一次）
#
# 用法（节点机 PowerShell，管理员；默认相对路径：在 C:\eaagp\node-agent 目录运行）：
#   # 1) 预览（不改任何东西）
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\d1c-disable-erp-mcp.ps1
#
#   # 2) 执行（会停/重启代理）
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\d1c-disable-erp-mcp.ps1 -Apply
#
#   # 3) 只改配置、不重启（人工稍后重启）
#   ... -Apply -NoRestart
#
#   # 4) 连带删除已过期 token 文件（未过期需 -ForceDeleteToken）
#   ... -Apply -DeleteTokenFile
#
#   # 5) 回滚最近一次
#   ... -Rollback
#   # 回滚指定一次
#   ... -Rollback -BackupId 20261126-093000
#
# 退出码：0=成功/预览成功；1=失败
# ============================================================================
[CmdletBinding()]
param(
  [string]$NodeAgentDir = '.',
  [string]$SecretsDir   = '..\secrets',
  [string]$ConfigPath   = '',
  [string]$ResidentPath = '',
  [string]$NodeExe      = '',
  [switch]$Apply,
  [switch]$Rollback,
  [string]$BackupId     = '',
  [switch]$DeleteTokenFile,
  [switch]$ForceDeleteToken,
  [switch]$SkipProcessCheck,
  [switch]$NoRestart,
  [int]$RestartWaitSeconds = 15
)

$ErrorActionPreference = 'Stop'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:Failures = 0

function Say([string]$m)  { Write-Host $m }
function Step([string]$m) { Write-Host ('  [plan] ' + $m) }
function Done([string]$m) { Write-Host ('  [done] ' + $m) }
function Warn([string]$m) { Write-Host ('  [warn] ' + $m) }
function FailNow([string]$m) {
  Write-Host ('ERROR: ' + $m) -ForegroundColor Red
  exit 1
}

function Read-Text([string]$p) {
  return [IO.File]::ReadAllText($p, $script:Utf8NoBom)
}
function Write-Text([string]$p, [string]$t) {
  [IO.File]::WriteAllText($p, $t, $script:Utf8NoBom)
}
function Get-Eol([string]$t) {
  if ($t.Contains("`r`n")) { return "`r`n" }
  return "`n"
}
function Get-EnvKey([string]$line) {
  $s = $line.Trim()
  if ($s.StartsWith('#')) { $s = $s.Substring(1).Trim() }
  $i = $s.IndexOf('=')
  if ($i -lt 1) { return $null }
  return $s.Substring(0, $i).Trim()
}
function Get-EnvValue([string]$line) {
  $i = $line.IndexOf('=')
  if ($i -lt 0) { return $null }
  return $line.Substring($i + 1).Trim()
}
function Test-CommentLine([string]$line) {
  return $line.TrimStart().StartsWith('#')
}

function Get-AgentProcesses {
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*node-agent.mjs*' })
  return $procs
}
function Stop-Agent([switch]$WhatIfOnly) {
  $procs = @(Get-AgentProcesses)
  if ($procs.Count -eq 0) { Done '没有运行中的 node-agent 进程'; return }
  foreach ($p in $procs) {
    if ($WhatIfOnly) { Step ("将停止 node.exe PID " + $p.ProcessId) }
    else {
      try {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
        Done ("已停止 node.exe PID " + $p.ProcessId)
      } catch {
        FailNow ("停止 PID " + $p.ProcessId + " 失败: " + $_.Exception.Message)
      }
    }
  }
  if (-not $WhatIfOnly) { Start-Sleep -Seconds 2 }
}

function Resolve-NodeExe {
  if ($NodeExe -and (Test-Path $NodeExe)) { return $NodeExe }
  $running = Get-AgentProcesses | Select-Object -First 1
  if ($running -and $running.ExecutablePath -and (Test-Path $running.ExecutablePath)) {
    return $running.ExecutablePath
  }
  $candidates = @(
    'C:\Program Files\nodejs\node.exe',
    'C:\Program Files (x86)\nodejs\node.exe'
  )
  foreach ($c in $candidates) { if (Test-Path $c) { return $c } }
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

function Start-Agent([switch]$WhatIfOnly) {
  $exe = Resolve-NodeExe
  if (-not $exe) { FailNow '找不到 node.exe；请用 -NodeExe 指定' }
  $out = Join-Path $NodeAgentDir 'agent-p07.log'
  $err = Join-Path $NodeAgentDir 'agent-p07.err.log'
  if ($WhatIfOnly) {
    Step ("将使用 " + $exe + " 启动 node-agent.mjs（日志 " + $out + "）")
    return
  }
  Start-Process -FilePath $exe -ArgumentList 'node-agent.mjs' -WorkingDirectory $NodeAgentDir `
    -RedirectStandardOutput $out -RedirectStandardError $err -WindowStyle Hidden | Out-Null
  Done ('已启动 node-agent（' + $exe + '），等待 ' + $RestartWaitSeconds + 's')
  Start-Sleep -Seconds $RestartWaitSeconds
}

function Get-TokenFiles([string]$configText) {
  $files = New-Object System.Collections.Generic.List[string]
  foreach ($line in ($configText -split "`r?`n")) {
    $k = Get-EnvKey $line
    if (-not $k) { continue }
    if (Test-CommentLine $line) { continue }
    if ($k -eq 'ERP_MCP_TOKEN_FILE' -or $k -eq 'DSH_MCP_GATEWAY_TOKEN_FILE') {
      $v = Get-EnvValue $line
      if ($v) {
        $p = $v
        if (-not [IO.Path]::IsPathRooted($p)) { $p = Join-Path $NodeAgentDir $p }
        if (-not $files.Contains($p)) { $files.Add($p) }
      }
    }
  }
  foreach ($name in @('erp-mcp.jwt','dsh-mcp-gateway.jwt')) {
    $p = Join-Path $NodeAgentDir $name
    if ((Test-Path $p) -and -not $files.Contains($p)) { $files.Add($p) }
  }
  return $files
}

function Get-JwtExp([string]$path) {
  try {
    $raw = Read-Text $path
    $tok = $raw.Trim()
    $parts = $tok.Split('.')
    if ($parts.Count -lt 2) { return $null }
    $b = $parts[1].Replace('-','+').Replace('_','/')
    while ($b.Length % 4 -ne 0) { $b += '=' }
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b))
    $m = [regex]::Match($json, '"exp"\s*:\s*(\d+)')
    if (-not $m.Success) { return $null }
    return [int64]$m.Groups[1].Value
  } catch { return $null }
}

function New-Backup([string]$stamp, $files) {
  $dir = Join-Path $SecretsDir ('.d1c-backup\' + $stamp)
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  foreach ($f in $files) {
    if (Test-Path $f) {
      $leaf = Split-Path $f -Leaf
      Copy-Item $f (Join-Path $dir $leaf) -Force
      Done ('已备份 ' + $leaf)
    }
  }
  return $dir
}

function Get-LatestBackupId {
  $root = Join-Path $SecretsDir '.d1c-backup'
  if (-not (Test-Path $root)) { return $null }
  $d = Get-ChildItem $root -Directory | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $d) { return $null }
  return $d.Name
}

function Test-AgentLog([string]$path) {
  if (-not (Test-Path $path)) { Warn ('日志不存在: ' + $path); return }
  $tail = Get-Content $path -Tail 200 -ErrorAction SilentlyContinue
  $bad = @($tail | Where-Object {
    $_ -match 'erp MCP registration enabled' -or $_ -match 'DSH gateway token ready'
  })
  if ($bad.Count -eq 0) { Done '日志自检通过：无 erp MCP registration / gateway token ready' }
  else {
    $script:Failures++
    Warn ('日志仍出现凭据/注册迹象 ' + $bad.Count + ' 行（请人工复核）')
  }
}

# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
Say '=== D1-C：停用节点 ERP MCP（单文件脚本）==='
Say ('模式        : ' + $(if ($Rollback) { 'ROLLBACK' } elseif ($Apply) { 'APPLY' } else { 'DRY-RUN' }))
Say ('NodeAgentDir: ' + $NodeAgentDir)
Say ('SecretsDir  : ' + $SecretsDir)

if (-not (Test-Path $NodeAgentDir)) { FailNow ('NodeAgentDir 不存在: ' + $NodeAgentDir) }

if (-not $ConfigPath) { $ConfigPath = Join-Path $NodeAgentDir 'config.env' }
if (-not $ResidentPath) {
  $candidate = Join-Path $SecretsDir 'resident.env'
  if (Test-Path $candidate) { $ResidentPath = $candidate }
  elseif (Test-Path (Join-Path $NodeAgentDir 'resident.env')) { $ResidentPath = Join-Path $NodeAgentDir 'resident.env' }
}
if (-not (Test-Path $ConfigPath)) { FailNow ('config.env 不存在: ' + $ConfigPath) }
Say ('ConfigPath  : ' + $ConfigPath)
if ($ResidentPath) { Say ('ResidentPath: ' + $ResidentPath) } else { Say 'ResidentPath: (无)' }

$envFiles = New-Object System.Collections.Generic.List[string]
$envFiles.Add($ConfigPath)
if ($ResidentPath -and (Test-Path $ResidentPath)) { $envFiles.Add($ResidentPath) }

$configText = Read-Text $ConfigPath
$tokenFiles = Get-TokenFiles $configText

# ============================== ROLLBACK ==================================
if ($Rollback) {
  $id = $BackupId
  if (-not $id) { $id = Get-LatestBackupId }
  if (-not $id) { FailNow '没有可用备份（-BackupId 未指定且无 .d1c-backup）' }
  $dir = Join-Path $SecretsDir ('.d1c-backup\' + $id)
  if (-not (Test-Path $dir)) { FailNow ('备份目录不存在: ' + $dir) }

  Say ''
  Say ('回滚备份: ' + $id)
  $procs = @(Get-AgentProcesses)
  if ($procs.Count -gt 0 -and -not $SkipProcessCheck) {
    Step '将先停止 node-agent 再恢复文件'
    if ($Apply) { Stop-Agent } else { Stop-Agent -WhatIfOnly }
  }

  $restored = 0
  foreach ($f in $envFiles) {
    $leaf = Split-Path $f -Leaf
    $src = Join-Path $dir $leaf
    if (Test-Path $src) {
      if ($Apply) { Copy-Item $src $f -Force; Done ('已恢复 ' + $leaf) }
      else { Step ('将恢复 ' + $leaf) }
      $restored++
    }
  }
  if ($Apply) { $tokenFiles = Get-TokenFiles (Read-Text $ConfigPath) }
  $backupTokens = @(Get-ChildItem $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '\.(jwt|pem|key|p12|pfx)$' })
  foreach ($bt in $backupTokens) {
    $target = $null
    foreach ($f in $tokenFiles) { if ((Split-Path $f -Leaf) -eq $bt.Name) { $target = $f; break } }
    if ($target -and -not (Test-Path (Split-Path $target -Parent))) { $target = $null }
    if (-not $target) { $target = Join-Path $NodeAgentDir $bt.Name }
    if (-not (Test-Path $target)) {
      if ($Apply) {
        try { Copy-Item $bt.FullName $target -Force; Done ('已恢复 token 文件 ' + $bt.Name) }
        catch { Warn ('恢复 token 文件失败 ' + $bt.Name + ': ' + $_.Exception.Message); $script:Failures++ }
      } else { Step ('将恢复 token 文件 ' + $bt.Name) }
      $restored++
    }
  }
  if ($restored -eq 0) { Warn '备份目录中没有匹配文件可恢复' }

  if ($Apply -and -not $NoRestart) { Start-Agent }
  Say ''
  Say $(if ($Apply) { '=== 回滚完成 ===' } else { '=== 回滚预览完成（加 -Apply 执行）===' })
  exit $(if ($script:Failures -gt 0) { 1 } else { 0 })
}

# =============================== APPLY / DRY ==============================
$procs = @(Get-AgentProcesses)
Say ''
Say ('运行中的 node-agent 进程: ' + $procs.Count)
$residents = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -match 'resident' })
if ($residents.Count -gt 0) {
  Warn ('检测到 resident 进程 ' + $residents.Count + ' 个；请先执行 npm run resident:stop，否则 node-agent 可能被自动重启')
}
if ($procs.Count -gt 0 -and -not $SkipProcessCheck) {
  Step '将停止 node-agent（脚本不调用 npm）'
  if ($Apply) { Stop-Agent } else { Stop-Agent -WhatIfOnly }
} elseif ($procs.Count -gt 0) {
  Warn '检测到代理仍在运行，但你指定了 -SkipProcessCheck（可能导致重启前配置被覆盖）'
}

# 备份计划
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupFiles = New-Object System.Collections.Generic.List[string]
$backupFiles.Add($ConfigPath)
if ($ResidentPath -and (Test-Path $ResidentPath)) { $backupFiles.Add($ResidentPath) }
foreach ($t in $tokenFiles) { if (Test-Path $t) { $backupFiles.Add($t) } }

Say ''
Say '备份计划：'
foreach ($b in $backupFiles) { Say ('  - ' + $b) }

$backupDir = $null
if ($Apply) {
  $backupDir = New-Backup $stamp $backupFiles
  Say ('备份目录: ' + $backupDir)
} else {
  Step ('将备份到 ' + (Join-Path $SecretsDir ('.d1c-backup\' + $stamp)))
}

# 计算新内容（先预算，dry-run 也展示）
$removeKeys = @('ERP_MCP_TOKEN','ERP_MCP_TOKEN_FILE','DSH_MCP_GATEWAY_TOKEN','DSH_MCP_GATEWAY_TOKEN_FILE')
$changedFiles = New-Object System.Collections.Generic.List[string]
$deletedTokenFiles = New-Object System.Collections.Generic.List[string]

foreach ($f in $envFiles) {
  $text = Read-Text $f
  $eol = Get-Eol $text
  $lines = [string[]]($text -split "`r?`n")
  $out = New-Object System.Collections.Generic.List[string]
  $foundEnabled = $false
  $removed = 0
  foreach ($line in $lines) {
    $k = Get-EnvKey $line
    if ($k -eq 'ERP_MCP_ENABLED') {
      $foundEnabled = $true
      if (-not (Test-CommentLine $line)) {
        $out.Add('ERP_MCP_ENABLED=false')
        $removed++
        continue
      }
      # 注释行：保留注释，但确保有显式 false？保留原注释即可
    }
    if ($k -and ($removeKeys -contains $k)) { $removed++; continue }
    $out.Add($line)
  }
  if (-not $foundEnabled) {
    $out.Add('ERP_MCP_ENABLED=false')
    $removed++
  }
  if ($removed -gt 0) { $changedFiles.Add($f) }
  Say ('  ' + (Split-Path $f -Leaf) + '：将修改/删除 ' + $removed + ' 行' + $(if ($f -eq $ConfigPath) { '（ERP_MCP_ENABLED=false + 4 个 token 键）' } elseif ($foundEnabled) { '（含 ERP_MCP_ENABLED）' } else { '' }))
  if ($Apply) {
    Write-Text $f ($out -join $eol)
    Done ('已写入 ' + (Split-Path $f -Leaf))
  }
}

# token 文件处理
Say ''
Say 'token 文件处理：'
if ($tokenFiles.Count -eq 0) { Say '  (未发现 token 文件)' }
foreach ($t in $tokenFiles) {
  if (-not (Test-Path $t)) { Say ('  - 不存在: ' + $t); continue }
  $exp = Get-JwtExp $t
  $now = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
  $expText = '未知'
  if ($exp) {
    $dt = [DateTimeOffset]::FromUnixTimeSeconds($exp).ToLocalTime().ToString('yyyy-MM-dd HH:mm:ss zzz')
    if ($exp -le $now) { $expText = '已过期 (' + $dt + ')' } else { $expText = '未过期 (' + $dt + ')' }
  }
  Say ('  - ' + (Split-Path $t -Leaf) + '：exp=' + $expText)
  $canDelete = $false
  if ($DeleteTokenFile) {
    if ($exp -and $exp -le $now) { $canDelete = $true }
    elseif ($ForceDeleteToken) { $canDelete = $true }
    else { Warn ('  ' + (Split-Path $t -Leaf) + ' 未过期或 exp 未知，未删除（需 -ForceDeleteToken）') }
  }
  if ($canDelete) {
    if ($Apply) {
      Remove-Item $t -Force
      Done ('已删除 token 文件 ' + (Split-Path $t -Leaf))
      $deletedTokenFiles.Add($t) | Out-Null
    } else { Step ('将删除 token 文件 ' + (Split-Path $t -Leaf)) }
  }
}

# 重启
Say ''
if ($Apply -and -not $NoRestart) {
  Start-Agent
  Get-AgentProcesses | ForEach-Object { Done ('运行中 PID ' + $_.ProcessId) }
  Say ''
  Say '日志自检：'
  Test-AgentLog (Join-Path $NodeAgentDir 'agent-p07.log')
} elseif ($Apply) {
  Warn '已按 -NoRestart 跳过重启；请人工重启 node-agent'
} else {
  Step '将重启 node-agent'
}

Say ''
Say '=== 结果 ==='
Say ('模式      : ' + $(if ($Apply) { 'APPLY' } else { 'DRY-RUN' }))
Say ('备份      : ' + $(if ($backupDir) { $backupDir } else { '(未执行)' }))
Say ('修改文件  : ' + $(if ($changedFiles.Count -gt 0) { ($changedFiles | ForEach-Object { Split-Path $_ -Leaf }) -join ', ' } else { '(无)' }))
Say ('删除 token: ' + $(if ($deletedTokenFiles.Count -gt 0) { ($deletedTokenFiles | ForEach-Object { Split-Path $_ -Leaf }) -join ', ' } else { '(无)' }))
if (-not $Apply) { Say '提示      : 这是预览；确认无误后加 -Apply 执行' }
if ($Apply) { Say ('回滚命令  : ...\d1c-disable-erp-mcp.ps1 -Rollback -BackupId ' + $stamp) }
Say $(if ($script:Failures -gt 0) { '=== 完成（有告警，请复核）===' } else { '=== 完成 ===' })
exit $(if ($script:Failures -gt 0) { 1 } else { 0 })
