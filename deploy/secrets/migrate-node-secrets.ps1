<#
EAAGP P1-8b - node secrets migration (DRY-RUN BY DEFAULT). ASCII only.

Moves long-lived credentials out of the agent-readable install directory into a
restricted secrets directory, and rewrites the agent config so it no longer holds
secret values or *_FILE path pointers.

  C:\eaagp\node-agent\config.env            -> C:\eaagp\secrets\resident.env (secrets)
  C:\eaagp\node-agent\*.jwt / *.pem / ...   -> C:\eaagp\secrets\<name>
  C:\eaagp\node-agent\config.env            -> non-secret config only

The supervisor is expected to run with RESIDENT_CONFIG=C:\eaagp\secrets\resident.env
(machine/task level env). This script never restarts the agent and never prints a
secret value.

USAGE
  # 1) inspect the plan (no changes)
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\migrate-node-secrets.ps1

  # 2) apply (requires the agent to be stopped; ACL needs an elevated shell)
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\migrate-node-secrets.ps1 -Apply

  # 3) apply and set the machine-level RESIDENT_CONFIG env (admin)
  ... -Apply -SetMachineEnv

  # 4) rollback the latest migration
  ... -Rollback
  # rollback a specific backup
  ... -Rollback -BackupId 20261126-020000

PARAMETERS
  -NodeAgentDir   install dir (default C:\eaagp\node-agent)
  -SecretsDir     restricted secrets dir (default C:\eaagp\secrets)
  -NodeAccount    account that runs the node (default: current identity). Use
                  "NT AUTHORITY\SYSTEM" for the SYSTEM scheduled task.
  -Apply          execute; without it the script only prints the plan
  -SetMachineEnv  set RESIDENT_CONFIG machine env to <SecretsDir>\resident.env
  -SkipAcl        skip icacls (local dry-run / non-Windows test only)
  -SkipProcessCheck  do not refuse to run while the agent is running
  -KeepEnrollmentToken  keep ENROLLMENT_TOKEN in resident.env (first enrollment only)

NOT RUN BY THIS SCRIPT: token rotation, agent restart, production execution.
#>
[CmdletBinding()]
param(
  [string]$NodeAgentDir = 'C:\eaagp\node-agent',
  [string]$SecretsDir = 'C:\eaagp\secrets',
  [string]$NodeAccount = '',
  [switch]$Apply,
  [switch]$Rollback,
  [string]$BackupId = '',
  [switch]$SkipAcl,
  [switch]$SkipProcessCheck,
  [switch]$KeepEnrollmentToken,
  [switch]$SetMachineEnv
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$SecretValueKeys = @('DEEPSEEK_API_KEY', 'ENROLLMENT_TOKEN', 'ERP_MCP_TOKEN', 'DSH_MCP_GATEWAY_TOKEN')
$FilePointerKeys = @('ERP_MCP_TOKEN_FILE', 'DSH_MCP_GATEWAY_TOKEN_FILE', 'MTLS_CLIENT_CERT_FILE', 'MTLS_CLIENT_KEY_FILE', 'MTLS_CA_FILE', 'SESSION_RESOURCE_PRIVATE_KEY', 'SESSION_TRUSTED_PUBLIC_KEYS_FILE')
$KnownTokenFiles = @('erp-mcp.jwt', 'dsh-mcp-gateway.jwt')
$CredentialExtensions = @('.jwt', '.pem', '.key', '.p12', '.pfx')
$script:Plan = New-Object System.Collections.Generic.List[string]
$script:Applied = New-Object System.Collections.Generic.List[string]

function Say([string]$message) { Write-Host $message }
function Plan([string]$message) { $script:Plan.Add($message); Write-Host ('[plan] ' + $message) }
function Done([string]$message) { $script:Applied.Add($message); Write-Host ('[done] ' + $message) }
function Fail([string]$message) { Write-Host ('ERROR: ' + $message); exit 1 }

function Read-Text([string]$path) {
  return [IO.File]::ReadAllText($path, $utf8NoBom)
}
function Write-Text([string]$path, [string]$text) {
  [IO.File]::WriteAllText($path, $text, $utf8NoBom)
}
function Get-Eol([string]$text) {
  if ($text.Contains("`r`n")) { return "`r`n" }
  return "`n"
}
function Split-TextLines([string]$text) {
  return [string[]]($text -split "`r?`n")
}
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
function Get-Sha256([string]$path) {
  return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLower()
}
function Get-FullPath([string]$path) {
  return [IO.Path]::GetFullPath($path).TrimEnd([char[]]@('\', '/'))
}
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
function Invoke-Icacls([string]$path, [string[]]$arguments) {
  & icacls.exe $path @arguments | Out-Null
  if ($LASTEXITCODE -ne 0) { throw ('icacls failed (' + $LASTEXITCODE + '): ' + $path + ' ' + ($arguments -join ' ')) }
}
function Set-DirAcl([string]$dir, [string]$account) {
  Invoke-Icacls $dir @('/inheritance:r')
  Invoke-Icacls $dir @('/grant:r', 'NT AUTHORITY\SYSTEM:(OI)(CI)F', 'BUILTIN\Administrators:(OI)(CI)F')
  if ($account) { Invoke-Icacls $dir @('/grant:r', ($account + ':(OI)(CI)RX')) }
  foreach ($broad in @('BUILTIN\Users', 'NT AUTHORITY\Authenticated Users', 'Everyone')) {
    & icacls.exe $dir /remove:g $broad 2>&1 | Out-Null
  }
}
function Set-FileAcl([string]$file, [string]$account) {
  Invoke-Icacls $file @('/inheritance:r')
  Invoke-Icacls $file @('/grant:r', 'NT AUTHORITY\SYSTEM:F', 'BUILTIN\Administrators:F')
  if ($account) { Invoke-Icacls $file @('/grant:r', ($account + ':R')) }
  foreach ($broad in @('BUILTIN\Users', 'NT AUTHORITY\Authenticated Users', 'Everyone')) {
    & icacls.exe $file /remove:g $broad 2>&1 | Out-Null
  }
}
function Get-LatestBackup([string]$secretsDir) {
  $root = Join-Path $secretsDir '.migration-backup'
  if (-not (Test-Path -LiteralPath $root)) { return $null }
  $dirs = Get-ChildItem -LiteralPath $root -Directory | Sort-Object Name -Descending
  if ($dirs.Count -eq 0) { return $null }
  return $dirs[0].FullName
}

# ---------------------------------------------------------------------------
# Rollback
# ---------------------------------------------------------------------------
if ($Rollback) {
  $backupDir = ''
  if ($BackupId) { $backupDir = Join-Path (Join-Path $SecretsDir '.migration-backup') $BackupId }
  else { $backupDir = Get-LatestBackup $SecretsDir }
  if (-not $backupDir -or -not (Test-Path -LiteralPath $backupDir)) { Fail ('backup not found under ' + (Join-Path $SecretsDir '.migration-backup')) }
  $manifestPath = Join-Path $backupDir 'migration.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) { Fail ('migration.json missing in ' + $backupDir) }
  $migration = [IO.File]::ReadAllText($manifestPath, $utf8NoBom) | ConvertFrom-Json
  Say ('==== EAAGP secrets migration ROLLBACK ====')
  Say ('backup       = ' + $backupDir)
  Say ('nodeAgentDir = ' + $migration.nodeAgentDir)
  Say ('secretsDir   = ' + $migration.secretsDir)

  if ((-not $SkipProcessCheck) -and (@(Test-NodeProcess).Count -gt 0)) {
    Fail 'node-agent/resident is running; stop it first (cd <node-agent>; npm run resident:stop)'
  }

  foreach ($moved in @($migration.movedFiles | Where-Object { $_ })) {
    $sourceBackup = Join-Path $backupDir $moved.backup
    if (-not (Test-Path -LiteralPath $sourceBackup)) { Fail ('backup file missing: ' + $sourceBackup) }
    $parent = Split-Path -Parent $moved.from
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item -LiteralPath $sourceBackup -Destination $moved.from -Force
    Done ('restored ' + $moved.from)
  }

  $configBackup = Join-Path $backupDir $migration.configBackup
  if (-not (Test-Path -LiteralPath $configBackup)) { Fail ('config backup missing: ' + $configBackup) }
  Copy-Item -LiteralPath $configBackup -Destination $migration.configPath -Force
  Done ('restored ' + $migration.configPath)

  $residentPath = $migration.residentPath
  $residentOriginalPath = $migration.residentOriginalPath
  if ($migration.residentEnvCreated -and (Test-Path -LiteralPath $residentPath)) {
    Remove-Item -LiteralPath $residentPath -Force
    Done ('removed created ' + $residentPath)
  }
  if ($migration.residentExisted) {
    $residentBackup = Join-Path $backupDir $migration.residentBackup
    if (-not (Test-Path -LiteralPath $residentBackup)) { Fail ('resident backup missing: ' + $residentBackup) }
    if (-not $residentOriginalPath) { $residentOriginalPath = (Join-Path $migration.nodeAgentDir 'resident.env') }
    $parent = Split-Path -Parent $residentOriginalPath
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item -LiteralPath $residentBackup -Destination $residentOriginalPath -Force
    Done ('restored ' + $residentOriginalPath)
  }

  if ($migration.machineEnv -and $migration.machineEnv.changed) {
    $previous = $migration.machineEnv.previous
    if ([string]::IsNullOrEmpty($previous)) {
      [Environment]::SetEnvironmentVariable('RESIDENT_CONFIG', $null, 'Machine')
      Done 'removed machine env RESIDENT_CONFIG'
    } else {
      [Environment]::SetEnvironmentVariable('RESIDENT_CONFIG', [string]$previous, 'Machine')
      Done ('restored machine env RESIDENT_CONFIG=' + $previous)
    }
  }

  Say ''
  Say 'ROLLBACK APPLIED. Next:'
  Say '  1) start the supervisor: cd <node-agent>; npm run resident'
  Say '  2) verify startup log + one read-only TaskRun (docs/ops/node-token-hygiene.md 4.3)'
  Say ('  3) keep the backup dir for audit: ' + $backupDir)
  exit 0
}

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------
Say '==== EAAGP P1-8b node secrets migration ===='
Say ('mode         = ' + $(if ($Apply) { 'APPLY' } else { 'DRY-RUN (no changes)' }))
Say ('nodeAgentDir = ' + $NodeAgentDir)
Say ('secretsDir   = ' + $SecretsDir)

if ($env:OS -ne 'Windows_NT') { Fail 'this script targets Windows (icacls / machine env)' }
if (-not (Test-Path -LiteralPath $NodeAgentDir -PathType Container)) { Fail ('node agent dir not found: ' + $NodeAgentDir) }
$configPath = Join-Path $NodeAgentDir 'config.env'
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) { Fail ('config.env not found: ' + $configPath) }
$nodeFull = Get-FullPath $NodeAgentDir
$secretsFull = Get-FullPath $SecretsDir
if ($nodeFull -eq $secretsFull) { Fail 'secrets dir must differ from node agent dir' }
if (Test-UnderDir $SecretsDir $NodeAgentDir) { Fail 'secrets dir must not be inside the agent-readable node agent dir' }

if (-not $NodeAccount) {
  $NodeAccount = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  Say ('nodeAccount  = ' + $NodeAccount + ' (default: current identity; pass -NodeAccount for SYSTEM/task account)')
} else {
  Say ('nodeAccount  = ' + $NodeAccount)
}

$residentPath = Join-Path $SecretsDir 'resident.env'
$existingMachineResident = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG', 'Machine')
$existingUserResident = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG', 'User')
if ($existingMachineResident -and ((Get-FullPath $existingMachineResident) -ne (Get-FullPath $residentPath))) {
  Fail ('machine RESIDENT_CONFIG already points elsewhere: ' + $existingMachineResident)
}
if ($existingUserResident -and ((Get-FullPath $existingUserResident) -ne (Get-FullPath $residentPath))) {
  Fail ('user RESIDENT_CONFIG already points elsewhere: ' + $existingUserResident)
}
if (Test-Path -LiteralPath $residentPath) {
  Fail ('resident env already exists: ' + $residentPath + ' (use -Rollback or remove it deliberately)')
}
if ((-not $SkipProcessCheck) -and @(Test-NodeProcess).Count -gt 0) {
  $pids = (@(Test-NodeProcess) | ForEach-Object { $_.ProcessId }) -join ','
  if ($Apply) { Fail ('node-agent/resident is running (pid=' + $pids + '); stop it first: cd ' + $NodeAgentDir + '; npm run resident:stop') }
  else { Say ('WARN: node-agent/resident is running (pid=' + $pids + '); -Apply will refuse until stopped') }
}

# ---------------------------------------------------------------------------
# Plan: parse config
# ---------------------------------------------------------------------------
$configText = Read-Text $configPath
$eol = Get-Eol $configText
$configLines = Split-TextLines $configText
$configMap = @{}
foreach ($line in $configLines) {
  $k = Get-EnvKey $line
  if ($k) { $configMap[$k] = Get-EnvValue $line }
}

$residentSourcePath = Join-Path $NodeAgentDir 'resident.env'
$residentExisted = Test-Path -LiteralPath $residentSourcePath -PathType Leaf
$residentBaseText = if ($residentExisted) { Read-Text $residentSourcePath } else { $configText }
$residentBaseLines = Split-TextLines $residentBaseText

# Pointer plan
$pointerPlans = New-Object System.Collections.Generic.List[object]
foreach ($key in $FilePointerKeys) {
  if (-not $configMap.ContainsKey($key)) { continue }
  $value = [string]$configMap[$key]
  if ([string]::IsNullOrWhiteSpace($value)) { continue }
  if ($value -match '^-----BEGIN') {
    $pointerPlans.Add([pscustomobject]@{ key = $key; kind = 'inline'; old = $value; new = $value })
    continue
  }
  if (-not (Test-Path -LiteralPath $value -PathType Leaf)) {
    $pointerPlans.Add([pscustomobject]@{ key = $key; kind = 'missing'; old = $value; new = $value })
    continue
  }
  if (Test-UnderDir $value $NodeAgentDir) {
    $dest = Join-Path $SecretsDir ([IO.Path]::GetFileName($value))
    if ((Get-FullPath $dest) -eq (Get-FullPath $value)) { Fail ('pointer target equals destination: ' + $value) }
    $pointerPlans.Add([pscustomobject]@{ key = $key; kind = 'move'; old = $value; new = $dest })
  } else {
    $pointerPlans.Add([pscustomobject]@{ key = $key; kind = 'external'; old = $value; new = $value })
  }
}

# Discover credential files that live in the install dir even without a pointer.
$moves = New-Object System.Collections.Generic.List[object]
$moveSources = @{}
foreach ($pointer in $pointerPlans) {
  if ($pointer.kind -ne 'move') { continue }
  $sourceFull = Get-FullPath $pointer.old
  if ($moveSources.ContainsKey($sourceFull)) { continue }
  $moveSources[$sourceFull] = $true
  $moves.Add([pscustomobject]@{ from = $sourceFull; to = $pointer.new; sha256 = (Get-Sha256 $sourceFull); size = (Get-Item -LiteralPath $sourceFull).Length })
}
$discovered = Get-ChildItem -LiteralPath $NodeAgentDir -File -ErrorAction SilentlyContinue | Where-Object {
  ($KnownTokenFiles -contains $_.Name) -or ($CredentialExtensions -contains $_.Extension.ToLower())
}
foreach ($file in $discovered) {
  $sourceFull = Get-FullPath $file.FullName
  if ($moveSources.ContainsKey($sourceFull)) { continue }
  if ($file.Name -match '(?i)\.example$') { continue }
  $moveSources[$sourceFull] = $true
  $moves.Add([pscustomobject]@{ from = $sourceFull; to = (Join-Path $SecretsDir $file.Name); sha256 = (Get-Sha256 $sourceFull); size = $file.Length })
}

# Destination conflicts are resolved before any mutation.
foreach ($move in $moves) {
  if (Test-Path -LiteralPath $move.to -PathType Leaf) {
    $destSha = Get-Sha256 $move.to
    if ($destSha -ne $move.sha256) { Fail ('destination exists with different content: ' + $move.to) }
    $move | Add-Member -NotePropertyName alreadyMigrated -NotePropertyValue $true
  } else {
    $move | Add-Member -NotePropertyName alreadyMigrated -NotePropertyValue $false
  }
}

$secretKeyPlans = New-Object System.Collections.Generic.List[object]
foreach ($key in $SecretValueKeys) {
  if (-not $configMap.ContainsKey($key)) { continue }
  $value = [string]$configMap[$key]
  if ([string]::IsNullOrWhiteSpace($value)) { continue }
  if ($key -eq 'ENROLLMENT_TOKEN' -and -not $KeepEnrollmentToken) { continue }
  $secretKeyPlans.Add([pscustomobject]@{ key = $key; length = $value.Length })
}

# Build target file contents in memory.
$residentLines = $residentBaseLines
foreach ($entry in $secretKeyPlans) {
  $residentLines = Set-EnvKey $residentLines $entry.key ([string]$configMap[$entry.key])
}
foreach ($pointer in $pointerPlans) {
  if ($pointer.kind -eq 'move') { $residentLines = Set-EnvKey $residentLines $pointer.key $pointer.new }
}
if (-not $KeepEnrollmentToken) { $residentLines = Remove-EnvKeys $residentLines @('ENROLLMENT_TOKEN') -IncludeComments }
$residentHeader = @(
  '# EAAGP node supervisor config (P1-8b). ACL-restricted; contains credentials.',
  '# Loaded through RESIDENT_CONFIG; do not copy into an agent-readable directory.',
  ''
)
$residentText = (($residentHeader + $residentLines) -join $eol)

$configOutLines = Remove-EnvKeys $configLines $SecretValueKeys
$configOutLines = Remove-EnvKeys $configOutLines $FilePointerKeys -IncludeComments
$configHeader = @(
  '# EAAGP node agent config (P1-8b): non-secret settings only.',
  '# Secret values and *_FILE pointers are injected by the resident supervisor from the',
  '# restricted supervisor config (RESIDENT_CONFIG). Never store credentials here.',
  ''
)
$configTextOut = (($configHeader + $configOutLines) -join $eol)

# ---------------------------------------------------------------------------
# Print plan
# ---------------------------------------------------------------------------
foreach ($move in $moves) {
  if ($move.alreadyMigrated) { Plan ('already migrated (same sha256): ' + $move.from + ' -> ' + $move.to) }
  else { Plan ('move credential file: ' + $move.from + ' -> ' + $move.to + ' (sha256=' + $move.sha256.Substring(0, 12) + ', ' + $move.size + ' bytes)') }
}
foreach ($pointer in $pointerPlans) {
  switch ($pointer.kind) {
    'move' { Plan ('repoint ' + $pointer.key + ' to ' + $pointer.new) }
    'external' { Plan ('keep external pointer ' + $pointer.key + ' (already outside the install dir)') }
    'missing' { Plan ('WARN missing pointer target ' + $pointer.key + ' (value kept in resident env)') }
    'inline' { Plan ('keep inline secret ' + $pointer.key + ' only in resident env') }
  }
}
foreach ($entry in $secretKeyPlans) { Plan ('move secret value ' + $entry.key + ' (len=' + $entry.length + ') into resident env') }
if (-not $KeepEnrollmentToken) { Plan 'remove ENROLLMENT_TOKEN from persistent config (resident mints short-lived tokens)' }
if ($residentExisted) { Plan ('remove stale ' + $residentSourcePath + ' after writing the restricted copy') }
Plan ('write ' + $residentPath + ' (UTF-8 no BOM)')
Plan ('write ' + $configPath + ' (non-secret config, UTF-8 no BOM)')
if ($SkipAcl) { Plan 'skip icacls (explicit -SkipAcl)' }
else {
  Plan ('icacls ' + $SecretsDir + ' /inheritance:r; grant SYSTEM/Administrators F; ' + $NodeAccount + ' RX; remove Users/Authenticated Users/Everyone')
  Plan ('icacls each secret file /inheritance:r; SYSTEM/Administrators F; ' + $NodeAccount + ' R')
}
if ($SetMachineEnv) { Plan ('set machine env RESIDENT_CONFIG=' + $residentPath) }
else { Plan ('set RESIDENT_CONFIG=' + $residentPath + ' at machine/task level before restart (not changed by this run)') }

if (-not $Apply) {
  Say ''
  Say 'DRY-RUN complete: no directories created, no file changed, no ACL changed.'
  Say 'Re-run with -Apply during a maintenance window (agent stopped, backups kept).'
  exit 0
}

# ---------------------------------------------------------------------------
# Apply
# ---------------------------------------------------------------------------
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $SecretsDir '.migration-backup'
$backupDir = Join-Path $backupRoot $stamp
if (Test-Path -LiteralPath $backupDir) { Fail ('backup dir already exists: ' + $backupDir) }

if (-not (Test-Path -LiteralPath $SecretsDir)) {
  New-Item -ItemType Directory -Path $SecretsDir -Force | Out-Null
  Done ('created ' + $SecretsDir)
}
if (-not $SkipAcl) { Set-DirAcl $SecretsDir $NodeAccount; Done ('ACL tightened on ' + $SecretsDir) }
New-Item -ItemType Directory -Path (Join-Path $backupDir 'files') -Force | Out-Null

Copy-Item -LiteralPath $configPath -Destination (Join-Path $backupDir 'config.env') -Force
$configBackupRel = 'config.env'
Done ('backed up ' + $configPath)
$residentBackupRel = ''
if ($residentExisted) {
  Copy-Item -LiteralPath $residentSourcePath -Destination (Join-Path $backupDir 'resident.env') -Force
  $residentBackupRel = 'resident.env'
  Done ('backed up ' + $residentSourcePath)
}

$movedRecords = New-Object System.Collections.Generic.List[object]
$index = 0
foreach ($move in $moves) {
  $index += 1
  $backupRel = 'files/' + $index.ToString('000') + '-' + [IO.Path]::GetFileName($move.from)
  Copy-Item -LiteralPath $move.from -Destination (Join-Path $backupDir $backupRel) -Force
  if (-not $move.alreadyMigrated) {
    if (Test-Path -LiteralPath $move.to) { Remove-Item -LiteralPath $move.to -Force }
    Move-Item -LiteralPath $move.from -Destination $move.to -Force
  } else {
    Remove-Item -LiteralPath $move.from -Force
  }
  if (-not $SkipAcl) { Set-FileAcl $move.to $NodeAccount }
  $movedRecords.Add([pscustomobject]@{
    from = $move.from; to = $move.to; backup = $backupRel;
    sha256 = $move.sha256; size = $move.size; alreadyMigrated = $move.alreadyMigrated
  })
  Done ('moved ' + $move.from + ' -> ' + $move.to)
}

Write-Text $residentPath $residentText
if (-not $SkipAcl) { Set-FileAcl $residentPath $NodeAccount }
Done ('wrote ' + $residentPath)
if ($residentExisted) {
  Remove-Item -LiteralPath $residentSourcePath -Force
  Done ('removed stale ' + $residentSourcePath)
}

Write-Text $configPath $configTextOut
Done ('wrote non-secret ' + $configPath)

$machineEnv = [pscustomobject]@{ changed = $false; name = 'RESIDENT_CONFIG'; previous = $existingMachineResident; value = $residentPath }
if ($SetMachineEnv) {
  [Environment]::SetEnvironmentVariable('RESIDENT_CONFIG', $residentPath, 'Machine')
  $machineEnv.changed = $true
  Done ('set machine env RESIDENT_CONFIG=' + $residentPath)
}

$migration = [pscustomobject]@{
  schema = 'eaagp.node-secrets-migration/v1'
  createdAt = (Get-Date).ToUniversalTime().ToString('o')
  operator = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  nodeAgentDir = $NodeAgentDir
  secretsDir = $SecretsDir
  configPath = $configPath
  residentPath = $residentPath
  residentOriginalPath = $residentSourcePath
  residentExisted = $residentExisted
  residentEnvCreated = $true
  configBackup = $configBackupRel
  residentBackup = $residentBackupRel
  aclApplied = (-not $SkipAcl)
  nodeAccount = $NodeAccount
  machineEnv = $machineEnv
  movedFiles = $movedRecords.ToArray()
  renamedPointers = @($pointerPlans | Where-Object { $_.kind -eq 'move' } | ForEach-Object { [pscustomobject]@{ key = $_.key; old = $_.old; new = $_.new } })
  secretKeysMoved = $secretKeyPlans.ToArray()
  enrollmentTokenRemoved = (-not $KeepEnrollmentToken)
}
Write-Text (Join-Path $backupDir 'migration.json') (($migration | ConvertTo-Json -Depth 8) + "`n")
Done ('wrote migration record ' + (Join-Path $backupDir 'migration.json'))

Say ''
Say 'MIGRATION APPLIED (agent NOT restarted). Next:'
Say ('  1) ensure RESIDENT_CONFIG=' + $residentPath + ' is set for the task/machine')
Say '  2) stop/start the supervisor: cd <node-agent>; npm run resident:stop; npm run resident'
Say '  3) verify: startup log "DSH gateway token ready (source=file)" + erp MCP probe + one read-only TaskRun'
Say ('  4) rollback if needed: -Rollback -BackupId ' + $stamp)
Say ('  5) backup dir (restricted): ' + $backupDir)
exit 0
