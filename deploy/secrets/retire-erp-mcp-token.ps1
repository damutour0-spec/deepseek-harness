<#
EAAGP P1-8b - erp-mcp.jwt retirement preparation (DRY-RUN BY DEFAULT). ASCII only.

Disables the node-side ERP MCP registration and removes every gateway token pointer,
so a DSH session started afterwards cannot receive mcp__erp__* tools or a gateway Bearer.

  ERP_MCP_ENABLED=false
  remove ERP_MCP_TOKEN / ERP_MCP_TOKEN_FILE
  remove DSH_MCP_GATEWAY_TOKEN / DSH_MCP_GATEWAY_TOKEN_FILE

Why both: `node-agent.mjs` resolves the gateway token independently of ERP_MCP_ENABLED,
so setting ERP_MCP_ENABLED=false alone still injects the gateway token into the DSH child env.

The script never restarts the agent, never prints a token, and refuses to delete a token
file that is still valid unless -Force is given.

USAGE
  # 1) plan only
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\retire-erp-mcp-token.ps1

  # 2) apply (agent stopped; config files are backed up under the restricted secrets dir)
  ... -Apply

  # 3) apply and delete the expired token file (only after verifying exp)
  ... -Apply -DeleteTokenFile

  # 4) rollback a run
  ... -Rollback -BackupId 20261126-020000

PARAMETERS
  -NodeAgentDir  default C:\eaagp\node-agent
  -SecretsDir    default C:\eaagp\secrets
  -ConfigPath    default <NodeAgentDir>\config.env
  -ResidentPath  default <SecretsDir>\resident.env if present, else <NodeAgentDir>\resident.env
  -Apply         execute; without it only the plan is printed
  -DeleteTokenFile  move the token file into the backup dir and delete it (expired only)
  -Force         allow deleting a token file whose exp is still in the future
  -SkipProcessCheck  do not refuse while the agent is running
#>
[CmdletBinding()]
param(
  [string]$NodeAgentDir = 'C:\eaagp\node-agent',
  [string]$SecretsDir = 'C:\eaagp\secrets',
  [string]$ConfigPath = '',
  [string]$ResidentPath = '',
  [switch]$Apply,
  [switch]$Rollback,
  [string]$BackupId = '',
  [string]$Backup = '',
  [switch]$DeleteTokenFile,
  [switch]$Force,
  [switch]$SkipProcessCheck
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$TokenKeys = @('ERP_MCP_TOKEN', 'ERP_MCP_TOKEN_FILE', 'DSH_MCP_GATEWAY_TOKEN', 'DSH_MCP_GATEWAY_TOKEN_FILE')
$FilePointerKeys = @('ERP_MCP_TOKEN_FILE', 'DSH_MCP_GATEWAY_TOKEN_FILE')

function Say([string]$message) { Write-Host $message }
function Step([string]$message) { Write-Host ('[plan] ' + $message) }
function Done([string]$message) { Write-Host ('[done] ' + $message) }
function Fail([string]$message) { Write-Host ('ERROR: ' + $message); exit 1 }

function Read-Text([string]$path) { return [IO.File]::ReadAllText($path, $utf8NoBom) }
function Write-Text([string]$path, [string]$text) { [IO.File]::WriteAllText($path, $text, $utf8NoBom) }
function Get-Eol([string]$text) { if ($text.Contains("`r`n")) { return "`r`n" } return "`n" }
function Split-TextLines([string]$text) { return [string[]]($text -split "`r?`n") }
function Get-EnvKey([string]$line) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') { return $Matches[1] }
  return $null
}
function Get-EnvValue([string]$line) {
  if ($line -match '^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*?)\s*$') { return $Matches[1] }
  return $null
}
function Set-EnvKey([string[]]$lines, [string]$key, [string]$value) {
  $found = $false
  $out = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    $k = Get-EnvKey $line
    if ($k -and ($k -eq $key)) { $out.Add($key + '=' + $value); $found = $true }
    else { $out.Add($line) }
  }
  if (-not $found) { $out.Add($key + '=' + $value) }
  return $out.ToArray()
}
function Remove-EnvKeys([string[]]$lines, [string[]]$keys, [switch]$IncludeComments) {
  $out = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    $k = Get-EnvKey $line
    if ($k -and ($keys -contains $k)) { continue }
    if ($IncludeComments -and $line -match '^\s*#') {
      $drop = $false
      foreach ($key in $keys) {
        if ($line -match ('(?i)^\s*#.*\b' + [regex]::Escape($key) + '\b\s*=')) { $drop = $true; break }
      }
      if ($drop) { continue }
    }
    $out.Add($line)
  }
  return $out.ToArray()
}
function Get-FullPath([string]$path) { return [IO.Path]::GetFullPath($path).TrimEnd([char[]]@('\', '/')) }
function Test-UnderDir([string]$file, [string]$dir) {
  $f = [IO.Path]::GetFullPath($file)
  $d = [IO.Path]::GetFullPath($dir).TrimEnd([char[]]@('\', '/')) + [IO.Path]::DirectorySeparatorChar
  return $f.StartsWith($d, [StringComparison]::OrdinalIgnoreCase)
}
function Test-NodeProcess {
  try {
    $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like '*node-agent.mjs*' -or $_.CommandLine -like '*resident.mjs*' }
    return @($procs)
  } catch {
    Say ('WARN: process check skipped: ' + $_.Exception.Message)
    return @()
  }
}
function Get-JwtExp([string]$token) {
  try {
    if (-not $token) { return $null }
    $parts = $token.Trim().Split('.')
    if ($parts.Length -ne 3) { return $null }
    $payload = $parts[1].Replace('-', '+').Replace('_', '/')
    switch ($payload.Length % 4) {
      2 { $payload += '==' }
      3 { $payload += '=' }
    }
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload))
    $obj = $json | ConvertFrom-Json
    if ($obj.exp) { return [int64]$obj.exp }
  } catch { }
  return $null
}
function Format-Utc([int64]$epochSeconds) {
  return ([DateTime]'1970-01-01T00:00:00Z').AddSeconds($epochSeconds).ToString('yyyy-MM-ddTHH:mm:ssZ')
}
function Get-NowEpoch() {
  return [int64](([DateTime]::UtcNow - [DateTime]'1970-01-01T00:00:00Z').TotalSeconds)
}
function Get-RetireBackupRoot([string]$secretsDir, [string]$nodeAgentDir) {
  if (Test-Path -LiteralPath $secretsDir) { return (Join-Path $secretsDir '.retire-backup') }
  Say ('WARN: secrets dir missing (' + $secretsDir + '); backups go to the agent dir. Run the migration first.')
  return (Join-Path $nodeAgentDir '.retire-backup')
}

# ---------------------------------------------------------------------------
# Resolve targets
# ---------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $NodeAgentDir -PathType Container)) { Fail ('node agent dir not found: ' + $NodeAgentDir) }
if (-not $ConfigPath) { $ConfigPath = Join-Path $NodeAgentDir 'config.env' }
if (-not $ResidentPath) {
  $secretsResident = Join-Path $SecretsDir 'resident.env'
  if (Test-Path -LiteralPath $secretsResident) { $ResidentPath = $secretsResident }
  else { $ResidentPath = Join-Path $NodeAgentDir 'resident.env' }
}
$targets = New-Object System.Collections.Generic.List[string]
if (Test-Path -LiteralPath $ConfigPath -PathType Leaf) { $targets.Add((Get-FullPath $ConfigPath)) }
if ((Test-Path -LiteralPath $ResidentPath -PathType Leaf) -and ((Get-FullPath $ResidentPath) -ne (Get-FullPath $ConfigPath))) {
  $targets.Add((Get-FullPath $ResidentPath))
}
if ($targets.Count -eq 0) { Fail ('no config file found (config=' + $ConfigPath + ', resident=' + $ResidentPath + ')') }

Say '==== EAAGP P1-8b erp-mcp.jwt retirement ===='
$modeLabel = if ($Rollback) { 'ROLLBACK' } elseif ($Apply) { 'APPLY' } else { 'DRY-RUN (no changes)' }
Say ('mode         = ' + $modeLabel)
Say ('nodeAgentDir = ' + $NodeAgentDir)
Say ('configPath   = ' + $ConfigPath)
Say ('residentPath = ' + $ResidentPath)

# ---------------------------------------------------------------------------
# Rollback
# ---------------------------------------------------------------------------
if ($Rollback) {
  $backupDir = $Backup
  if (-not $backupDir) {
    $root = Get-RetireBackupRoot $SecretsDir $NodeAgentDir
    if (Test-Path -LiteralPath $root) {
      $dirs = Get-ChildItem -LiteralPath $root -Directory | Sort-Object Name -Descending
      if ($dirs.Count -gt 0) {
        if ($BackupId) { $backupDir = Join-Path $root $BackupId } else { $backupDir = $dirs[0].FullName }
      }
    }
  }
  if (-not $backupDir -or -not (Test-Path -LiteralPath $backupDir)) { Fail 'retire backup not found (pass -Backup <dir> or -BackupId <stamp>)' }
  $recordPath = Join-Path $backupDir 'retire.json'
  if (-not (Test-Path -LiteralPath $recordPath)) { Fail ('retire.json missing in ' + $backupDir) }
  $record = [IO.File]::ReadAllText($recordPath, $utf8NoBom) | ConvertFrom-Json
  if ((-not $SkipProcessCheck) -and (@(Test-NodeProcess).Count -gt 0)) {
    Fail 'node-agent/resident is running; stop it first (cd <node-agent>; npm run resident:stop)'
  }
  foreach ($target in @($record.targets | Where-Object { $_ })) {
    $backupFile = Join-Path $backupDir $target.backup
    if (-not (Test-Path -LiteralPath $backupFile)) { Fail ('target backup missing: ' + $backupFile) }
    Copy-Item -LiteralPath $backupFile -Destination $target.path -Force
    Done ('restored ' + $target.path)
  }
  foreach ($tokenFile in @($record.tokenFiles | Where-Object { $_ -and $_.action -eq 'deleted' })) {
    $tokenBackup = Join-Path $backupDir $tokenFile.backup
    if (Test-Path -LiteralPath $tokenBackup) {
      $parent = Split-Path -Parent $tokenFile.path
      if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
      Copy-Item -LiteralPath $tokenBackup -Destination $tokenFile.path -Force
      Done ('restored token file ' + $tokenFile.path)
    }
  }
  Say ''
  Say 'ROLLBACK APPLIED. Restart the agent and re-check the ERP MCP / gateway token log lines.'
  exit 0
}

# ---------------------------------------------------------------------------
# Plan
# ---------------------------------------------------------------------------
if ((-not $SkipProcessCheck) -and (@(Test-NodeProcess).Count -gt 0)) {
  $pids = (@(Test-NodeProcess) | ForEach-Object { $_.ProcessId }) -join ','
  if ($Apply) { Fail ('node-agent/resident is running (pid=' + $pids + '); stop it first: cd ' + $NodeAgentDir + '; npm run resident:stop') }
  else { Say ('WARN: node-agent/resident is running (pid=' + $pids + '); -Apply will refuse until stopped') }
}

$now = Get-NowEpoch
$plans = New-Object System.Collections.Generic.List[object]
$tokenFiles = @{}
foreach ($targetPath in $targets) {
  $text = Read-Text $targetPath
  $eol = Get-Eol $text
  $lines = Split-TextLines $text
  $map = @{}
  foreach ($line in $lines) {
    $k = Get-EnvKey $line
    if ($k) { $map[$k] = Get-EnvValue $line }
  }
  $previousEnabled = if ($map.ContainsKey('ERP_MCP_ENABLED')) { [string]$map['ERP_MCP_ENABLED'] } else { '<absent>' }
  foreach ($pointerKey in $FilePointerKeys) {
    if (-not $map.ContainsKey($pointerKey)) { continue }
    $value = [string]$map[$pointerKey]
    if ([string]::IsNullOrWhiteSpace($value)) { continue }
    if (-not $tokenFiles.ContainsKey($value)) { $tokenFiles[$value] = $true }
  }
  $newLines = Set-EnvKey $lines 'ERP_MCP_ENABLED' 'false'
  $newLines = Remove-EnvKeys $newLines $TokenKeys -IncludeComments
  $newText = (($newLines) -join $eol)
  $changed = ($newText -ne $text)
  $plans.Add([pscustomobject]@{ path = $targetPath; changed = $changed; previousEnabled = $previousEnabled; newText = $newText; originalText = $text })
  if ($changed) {
    Step ('disable ERP MCP and remove token keys in ' + $targetPath + ' (previous ERP_MCP_ENABLED=' + $previousEnabled + ')')
  } else {
    Step ('no change needed in ' + $targetPath + ' (already retired)')
  }
}

$tokenRecords = New-Object System.Collections.Generic.List[object]
foreach ($tokenPath in $tokenFiles.Keys) {
  $exists = Test-Path -LiteralPath $tokenPath -PathType Leaf
  $exp = $null
  $expired = $null
  $action = 'keep-file'
  if ($exists) {
    $exp = Get-JwtExp (Read-Text $tokenPath)
    if ($null -ne $exp) {
      $expired = ($exp -lt $now)
      Step ('token file ' + $tokenPath + ': exp=' + (Format-Utc $exp) + ' expired=' + $expired)
    } else {
      Step ('token file ' + $tokenPath + ': not a decodable JWT (exp unknown)')
    }
    if ($DeleteTokenFile) {
      if ((-not $expired) -and (-not $Force)) { $action = 'kept-not-expired'; Step ('WARN: token still valid, not deleted (use -Force to override)') }
      else { $action = 'delete'; Step ('delete token file after backup: ' + $tokenPath) }
    }
  } else {
    Step ('token file not present: ' + $tokenPath)
    $action = 'absent'
  }
  $tokenRecords.Add([pscustomobject]@{ path = $tokenPath; exp = $exp; expired = $expired; action = $action; exists = $exists })
}

if (-not $Apply) {
  Say ''
  Say 'DRY-RUN complete: no file changed, no token deleted.'
  Say 'Re-run with -Apply in a maintenance window (agent stopped, backup kept).'
  exit 0
}

# ---------------------------------------------------------------------------
# Apply
# ---------------------------------------------------------------------------
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Get-RetireBackupRoot $SecretsDir $NodeAgentDir
$backupDir = Join-Path $backupRoot $stamp
if (Test-Path -LiteralPath $backupDir) { Fail ('backup dir already exists: ' + $backupDir) }
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $backupDir 'targets') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $backupDir 'tokens') -Force | Out-Null

$targetRecords = New-Object System.Collections.Generic.List[object]
$index = 0
foreach ($plan in $plans) {
  $index += 1
  $backupRel = 'targets/' + $index.ToString('000') + '-' + [IO.Path]::GetFileName($plan.path)
  Copy-Item -LiteralPath $plan.path -Destination (Join-Path $backupDir $backupRel) -Force
  if ($plan.changed) {
    Write-Text $plan.path $plan.newText
    Done ('retired ' + $plan.path)
  } else {
    Done ('unchanged ' + $plan.path)
  }
  $targetRecords.Add([pscustomobject]@{ path = $plan.path; backup = $backupRel; changed = $plan.changed; previousErpMcpEnabled = $plan.previousEnabled })
}

$tokenIndex = 0
foreach ($token in $tokenRecords) {
  if ($token.action -eq 'delete') {
    $tokenIndex += 1
    $tokenBackupRel = 'tokens/' + $tokenIndex.ToString('000') + '-' + [IO.Path]::GetFileName($token.path)
    Copy-Item -LiteralPath $token.path -Destination (Join-Path $backupDir $tokenBackupRel) -Force
    Remove-Item -LiteralPath $token.path -Force
    $token.action = 'deleted'
    $token | Add-Member -NotePropertyName backup -NotePropertyValue $tokenBackupRel -Force
    Done ('deleted token file (backed up): ' + $token.path)
  }
}

$record = [pscustomobject]@{
  schema = 'eaagp.erp-mcp-retirement/v1'
  createdAt = (Get-Date).ToUniversalTime().ToString('o')
  operator = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  nodeAgentDir = $NodeAgentDir
  secretsDir = $SecretsDir
  deleteTokenFile = [bool]$DeleteTokenFile
  targets = $targetRecords.ToArray()
  tokenFiles = $tokenRecords.ToArray()
}
Write-Text (Join-Path $backupDir 'retire.json') (($record | ConvertTo-Json -Depth 8) + "`n")
Done ('wrote retirement record ' + (Join-Path $backupDir 'retire.json'))

Say ''
Say 'RETIREMENT APPLIED (agent NOT restarted). Verify (D1-C):'
Say '  1) restart: cd <node-agent>; npm run resident:stop; npm run resident'
Say '  2) logs (expect no ERP MCP registration and no gateway token ready):'
Say '       Get-Content <node-agent>\.runtime\node-agent-resident.out.log -Tail 80 |'
Say '         Select-String "erp MCP|DSH gateway token"'
Say '     Allowed once: "DSH gateway token not injected" warning; forbidden:'
Say '       "erp MCP registration enabled" / "DSH gateway token ready"'
Say '  3) read-only TaskRun: agent visibleTools must not contain mcp__erp__*'
Say '  4) governance side: no new 401 from this node on POST /gateway/mcp/check'
Say '  5) fail-closed probe (no credentials):'
Say '       curl -sS -o /dev/null -w "%{http_code}\n" -X POST <governance>/gateway/mcp/check \'
Say '         -H "content-type: application/json" -d "{\"server\":\"erp\",\"tool\":\"erp.query_work_order\"}"'
Say '       (expected 401: no Bearer, no ERP tool execution)'
Say ('  6) rollback: -Rollback -BackupId ' + $stamp)
Say ('  7) backup dir: ' + $backupDir)
exit 0
