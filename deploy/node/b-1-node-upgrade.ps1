# ============================================================================
# b-1-node-upgrade.ps1 (CONTROLLED REPOSITORY COPY)
#
# Status: DRAFT / OFFLINE PREPARATION ONLY (2026-12-26).
#   - Reconstructed from the S0 root-cause report and S0 read-only evidence for
#     the node-side script C:\eaagp\b-1-node-upgrade.ps1 (which was not kept in
#     the repository). The on-node original only copied node-agent and never
#     copied bundles (see docs/ops/item117-* S0 evidence in the item 117
#     evidence branch). This controlled revision MUST be reviewed by A/C before
#     any execution; this repository copy was NOT executed in phase 1.
#   - Requirements covered:
#       * copy BOTH node-agent and bundles from the extracted package;
#       * never overwrite config.env / resident.env;
#       * raw MANIFEST per-file sha256 + size check (72/72 for the frozen
#         target/baseline packages) before starting the resident task;
#       * back up node-agent, bundles and config files and record rollback
#         information (backup-info.json, ROLLBACK.txt);
#       * clean the two known non-manifest legacy test files under bundles;
#       * handle non-manifest runtime files in node-agent via an explicit
#         allowlist (preserved) and clean replacement for non-allowlisted files.
#
# Default mode is DRY-RUN. Add -Apply to change files. Add -Rollback -Apply
# -BackupDir <dir> to restore a recorded backup.
# ============================================================================
[CmdletBinding()]
param(
  [string]$ExtractRoot = '',
  [string]$ManifestPath = '',
  [string]$InstallRoot = 'C:\eaagp',
  [string]$NodeAgentDir = '',
  [string]$BundlesDir = '',
  [string]$SecretsDir = '',
  [string]$ResidentEnv = '',
  [string]$ConfigEnv = '',
  [string]$TaskName = 'MfgDshNodeAgentSystem',
  [string]$ExpectedVersion = '',
  [string]$ExpectedZipSha256 = '',
  [string]$ZipPath = '',
  [int]$ExpectedFileCount = 0,
  [string]$BackupRoot = '',
  [string[]]$NodeAgentRuntimeAllowlist = @('config.env', 'resident.env', 'artifacts', '.runtime', 'node_modules'),
  [string[]]$LegacyBundleExtraFiles = @(
    'bundles/artifact-skill-provider/test/provider.test.mjs',
    'bundles/ontology-provider/test/provider.test.mjs'
  ),
  [switch]$Apply,
  [switch]$Rollback,
  [string]$BackupDir = '',
  [switch]$AllowCrlf,
  [switch]$SkipTaskStop,
  [switch]$SkipTaskStart,
  [int]$WaitSeconds = 20
)

$ErrorActionPreference = 'Stop'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Say([string]$Message) { Write-Host $Message }
function Throw-Error([string]$Message) { throw $Message }

function Get-Sha256([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-FileState([string]$Path) {
  if (Test-Path -LiteralPath $Path -PathType Leaf) {
    $item = Get-Item -LiteralPath $Path
    return [pscustomobject]@{ Exists = $true; Size = $item.Length; Sha256 = (Get-Sha256 $Path) }
  }
  return [pscustomobject]@{ Exists = $false; Size = 0; Sha256 = $null }
}

function Get-RelativeFileList([string]$Root) {
  $result = New-Object System.Collections.Generic.List[string]
  if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return @() }
  $rootFull = (Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
  foreach ($item in @(Get-ChildItem -LiteralPath $Root -Recurse -File -Force)) {
    $rel = $item.FullName.Substring($rootFull.Length + 1) -replace '\\', '/'
    $result.Add($rel) | Out-Null
  }
  return @($result.ToArray() | Sort-Object)
}

function Get-TreeManifest([string]$Root) {
  $entries = New-Object System.Collections.Generic.List[object]
  if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return @() }
  $rootFull = (Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
  foreach ($item in @(Get-ChildItem -LiteralPath $Root -Recurse -File -Force)) {
    $rel = $item.FullName.Substring($rootFull.Length + 1) -replace '\\', '/'
    $entries.Add([pscustomobject]@{ path = $rel; size = $item.Length; sha256 = (Get-Sha256 $item.FullName) }) | Out-Null
  }
  $arr = @($entries.ToArray())
  $arr = @($arr | Sort-Object -Property path)
  return $arr
}

function Get-MetaDigest($Entries) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($entry in @($Entries)) {
    [void]$sb.Append([string]$entry.path).Append("`t").Append([string]$entry.size).Append("`t").Append([string]$entry.sha256).Append("`n")
  }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($sb.ToString()))
    return 'sha256:' + ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Get-ByteStats([string]$Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  $hasNul = $false
  $crlf = 0
  $loneCr = 0
  for ($i = 0; $i -lt $bytes.Length; $i++) {
    if ($bytes[$i] -eq 0) { $hasNul = $true }
    if ($bytes[$i] -eq 13) {
      if (($i + 1) -lt $bytes.Length -and $bytes[$i + 1] -eq 10) {
        $crlf++
        $i++
      } else {
        $loneCr++
      }
    }
  }
  return [pscustomobject]@{ Binary = $hasNul; Crlf = $crlf; LoneCr = $loneCr; Size = $bytes.Length }
}

function Read-JsonFile([string]$Path) {
  $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  return ($raw | ConvertFrom-Json)
}

function Write-JsonFile([string]$Path, $Object) {
  $json = ($Object | ConvertTo-Json -Depth 10) + "`n"
  [System.IO.File]::WriteAllText($Path, $json, $Utf8NoBom)
}

function Get-AgentProcesses {
  return @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*') })
}

function Stop-ResidentTask {
  if ($SkipTaskStop) {
    Say 'TASK_STOP=SKIPPED'
    return
  }
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $task) {
    Say ("TASK_NOT_FOUND " + $TaskName + " (no scheduled-task stop)")
  } elseif ($task.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    Say ("TASK_STOPPED " + $TaskName)
  } else {
    Say ("TASK_STATE " + $task.State + " (no stop needed)")
  }
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  while ($true) {
    $procs = @(Get-AgentProcesses)
    if ($procs.Count -eq 0) { return }
    if ((Get-Date) -ge $deadline) { break }
    Start-Sleep -Milliseconds 500
  }
  $remaining = @(Get-AgentProcesses)
  if ($remaining.Count -gt 0) {
    Throw-Error ("RESIDENT_PROCESS_STILL_RUNNING count=" + $remaining.Count + " (stop resident/node-agent and retry)")
  }
}

function Start-ResidentTask {
  if ($SkipTaskStart) {
    Say 'TASK_START=SKIPPED'
    return
  }
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $task) { Throw-Error ("TASK_NOT_FOUND " + $TaskName) }
  Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  while ($true) {
    $state = 'UNKNOWN'
    $current = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($current) { $state = [string]$current.State }
    $procs = @(Get-AgentProcesses)
    if ($state -eq 'Running' -or $procs.Count -gt 0) {
      Say ("TASK_STARTED " + $TaskName + " state=" + $state + " processes=" + $procs.Count)
      return
    }
    if ((Get-Date) -ge $deadline) { break }
    Start-Sleep -Milliseconds 500
  }
  Throw-Error ("TASK_NOT_RUNNING " + $TaskName + " state=" + $state)
}

function Read-Manifest([string]$Path) {
  $manifest = Read-JsonFile $Path
  if ([string]$manifest.schemaVersion -ne 'eaagp.node-pkg-manifest/v1') {
    Throw-Error ("MANIFEST_SCHEMA_UNEXPECTED " + [string]$manifest.schemaVersion)
  }
  $files = @($manifest.files)
  if ($files.Count -eq 0) { Throw-Error 'MANIFEST_NO_FILES' }
  if ([int]$manifest.fileCount -ne $files.Count) {
    Throw-Error ("MANIFEST_FILE_COUNT_MISMATCH declared=" + $manifest.fileCount + " actual=" + $files.Count)
  }
  if ($ExpectedFileCount -gt 0 -and $files.Count -ne $ExpectedFileCount) {
    Throw-Error ("MANIFEST_EXPECTED_FILE_COUNT_MISMATCH expected=" + $ExpectedFileCount + " actual=" + $files.Count)
  }
  if ($ExpectedVersion -and ([string]$manifest.package.version) -ne $ExpectedVersion) {
    Throw-Error ("MANIFEST_VERSION_MISMATCH expected=" + $ExpectedVersion + " actual=" + [string]$manifest.package.version)
  }
  $seen = @{}
  $sb = New-Object System.Text.StringBuilder
  foreach ($file in $files) {
    $p = [string]$file.path
    if ($seen.ContainsKey($p)) { Throw-Error ("MANIFEST_DUPLICATE_PATH " + $p) }
    $seen[$p] = $true
    if ($p -notmatch '^(node-agent|bundles)/') { Throw-Error ("MANIFEST_BAD_PATH " + $p) }
    if ($p.Contains('\') -or $p.Contains('..')) { Throw-Error ("MANIFEST_UNSAFE_PATH " + $p) }
    if ([string]$file.sha256 -notmatch '^[0-9a-f]{64}$') { Throw-Error ("MANIFEST_BAD_SHA256 " + $p) }
    [void]$sb.Append($p).Append("`t").Append([string]$file.size).Append("`t").Append([string]$file.sha256).Append("`n")
  }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $computed = ''
  try {
    $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($sb.ToString()))
    $computed = 'sha256:' + ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
  if ($computed -ne [string]$manifest.payloadDigest) {
    Throw-Error ("MANIFEST_PAYLOAD_DIGEST_MISMATCH expected=" + [string]$manifest.payloadDigest + " computed=" + $computed)
  }
  return $manifest
}

function Compare-PayloadRoot([string]$Root, $Files) {
  $matched = 0
  foreach ($file in @($Files)) {
    $p = Join-Path $Root (([string]$file.path) -replace '/', '\')
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { Throw-Error ("PAYLOAD_MISSING " + [string]$file.path) }
    $item = Get-Item -LiteralPath $p
    if ([int64]$item.Length -ne [int64]$file.size) {
      Throw-Error ("PAYLOAD_SIZE_MISMATCH " + [string]$file.path + " expected=" + $file.size + " actual=" + $item.Length)
    }
    $actual = Get-Sha256 $p
    if ($actual -ne ([string]$file.sha256).ToLowerInvariant()) {
      Throw-Error ("PAYLOAD_SHA256_MISMATCH " + [string]$file.path)
    }
    $matched++
  }
  return $matched
}

function Test-NodeAgentAllowlisted([string]$RelPath) {
  foreach ($entry in @($NodeAgentRuntimeAllowlist)) {
    $e = ([string]$entry) -replace '\\', '/'
    if ($RelPath -eq $e) { return $true }
    $prefix = $e.TrimEnd('/') + '/'
    if ($RelPath.StartsWith($prefix)) { return $true }
  }
  return $false
}

function Remove-EmptyDirectories([string]$Root, [bool]$UseNodeAgentAllowlist) {
  if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return }
  $rootFull = (Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
  $dirs = @(Get-ChildItem -LiteralPath $Root -Recurse -Directory -Force)
  $dirs = @($dirs | Sort-Object @{ Expression = { $_.FullName.Length }; Descending = $true })
  foreach ($dir in $dirs) {
    $rel = $dir.FullName.Substring($rootFull.Length + 1) -replace '\\', '/'
    if ($UseNodeAgentAllowlist -and (Test-NodeAgentAllowlisted $rel)) { continue }
    if (@(Get-ChildItem -LiteralPath $dir.FullName -Force).Count -eq 0) {
      Remove-Item -LiteralPath $dir.FullName -Force -ErrorAction SilentlyContinue
    }
  }
}

function Test-Eol([string]$Root, $Files, [switch]$Installed) {
  $crlf = 0
  $binary = 0
  foreach ($file in @($Files)) {
    if ($Installed) {
      $p = Get-InstallPathForManifestPath ([string]$file.path)
    } else {
      $p = Join-Path $Root (([string]$file.path) -replace '/', '\')
    }
    $stats = Get-ByteStats $p
    if ($stats.Binary) { $binary++ } else { $crlf += $stats.Crlf }
  }
  Say ("EOL_STATS crlf=" + $crlf + " binaryFiles=" + $binary)
  if (-not $AllowCrlf -and $crlf -gt 0) {
    Throw-Error ("PACKAGE_OR_INSTALL_HAS_CRLF count=" + $crlf + " (LF freeze expected; use -AllowCrlf only with A/C approval)")
  }
}

function Copy-PayloadFiles([string]$FromRoot, [string]$ToNodeAgentDir, [string]$ToBundlesDir, $Files) {
  foreach ($file in @($Files)) {
    $p = [string]$file.path
    $src = Join-Path $FromRoot ($p -replace '/', '\')
    if ($p.StartsWith('node-agent/')) {
      $rel = $p.Substring(11)
      if ($rel -eq 'config.env' -or $rel -eq 'resident.env') {
        Throw-Error ("PACKAGE_CONTAINS_PROTECTED_CONFIG " + $p)
      }
      $dst = Join-Path $ToNodeAgentDir ($rel -replace '/', '\')
    } elseif ($p.StartsWith('bundles/')) {
      $rel = $p.Substring(8)
      $dst = Join-Path $ToBundlesDir ($rel -replace '/', '\')
    } else {
      Throw-Error ("BAD_PAYLOAD_PATH " + $p)
    }
    $parent = Split-Path -Parent $dst
    if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
      New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item -LiteralPath $src -Destination $dst -Force
  }
}

function Get-InstallPathForManifestPath([string]$ManifestRelativePath) {
  if ($ManifestRelativePath.StartsWith('node-agent/')) {
    return (Join-Path $NodeAgentDir (($ManifestRelativePath.Substring(11)) -replace '/', '\'))
  }
  if ($ManifestRelativePath.StartsWith('bundles/')) {
    return (Join-Path $BundlesDir (($ManifestRelativePath.Substring(8)) -replace '/', '\'))
  }
  Throw-Error ("BAD_MANIFEST_PATH " + $ManifestRelativePath)
}

function Test-InstalledManifest($Files) {
  $matched = 0
  foreach ($file in @($Files)) {
    $p = [string]$file.path
    $dst = Get-InstallPathForManifestPath $p
    if (-not (Test-Path -LiteralPath $dst -PathType Leaf)) { Throw-Error ("INSTALLED_MISSING " + $p) }
    $item = Get-Item -LiteralPath $dst
    if ([int64]$item.Length -ne [int64]$file.size) {
      Throw-Error ("INSTALLED_SIZE_MISMATCH " + $p + " expected=" + $file.size + " actual=" + $item.Length)
    }
    if ((Get-Sha256 $dst) -ne ([string]$file.sha256).ToLowerInvariant()) {
      Throw-Error ("INSTALLED_SHA256_MISMATCH " + $p)
    }
    $matched++
  }
  Say ("MANIFEST_RAW_MATCH=" + $matched + "/" + @($Files).Count)
  return $matched
}

function Test-InstalledExtras($Files) {
  $expectedNodeAgent = @($Files | Where-Object { ([string]$_.path).StartsWith('node-agent/') } | ForEach-Object { ([string]$_.path).Substring(11) })
  $expectedBundles = @($Files | Where-Object { ([string]$_.path).StartsWith('bundles/') } | ForEach-Object { ([string]$_.path).Substring(8) })
  $actualNodeAgent = @(Get-RelativeFileList $NodeAgentDir)
  $actualBundles = @(Get-RelativeFileList $BundlesDir)
  $nodeAgentExtras = @($actualNodeAgent | Where-Object { $expectedNodeAgent -notcontains $_ })
  $bundlesExtras = @($actualBundles | Where-Object { $expectedBundles -notcontains $_ })
  foreach ($extra in $nodeAgentExtras) {
    if (-not (Test-NodeAgentAllowlisted $extra)) {
      Throw-Error ("NODE_AGENT_UNEXPECTED_NON_MANIFEST_FILE " + $extra)
    }
  }
  if ($bundlesExtras.Count -gt 0) {
    Throw-Error ("BUNDLES_UNEXPECTED_NON_MANIFEST_FILES " + ($bundlesExtras -join ', '))
  }
  Say ("NODE_AGENT_ALLOWLISTED_EXTRAS=" + $nodeAgentExtras.Count + " (" + ($nodeAgentExtras -join ', ') + ")")
}

function Compare-ConfigState($Before, $After, [string]$Label) {
  if ($Before.Exists -ne $After.Exists) {
    Throw-Error ("CONFIG_EXISTENCE_CHANGED " + $Label + " before=" + $Before.Exists + " after=" + $After.Exists)
  }
  if ($Before.Exists -and $Before.Sha256 -ne $After.Sha256) {
    Throw-Error ("CONFIG_SHA256_CHANGED " + $Label)
  }
}

function Restore-Tree([string]$BackupTree, [string]$TargetDir) {
  if (-not (Test-Path -LiteralPath $BackupTree -PathType Container)) { Throw-Error ("BACKUP_TREE_MISSING " + $BackupTree) }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $aside = $TargetDir + '.failed-' + $stamp
  if (Test-Path -LiteralPath $TargetDir) {
    Move-Item -LiteralPath $TargetDir -Destination $aside -Force
  }
  try {
    Copy-Item -LiteralPath $BackupTree -Destination $TargetDir -Recurse -Force
    if (Test-Path -LiteralPath $aside) { Remove-Item -LiteralPath $aside -Recurse -Force }
  } catch {
    if (Test-Path -LiteralPath $TargetDir) { Remove-Item -LiteralPath $TargetDir -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $aside) { Move-Item -LiteralPath $aside -Destination $TargetDir -Force }
    throw
  }
}

function Restore-FromBackup([string]$BackupDirectory, $Info) {
  $bakNodeAgent = Join-Path $BackupDirectory 'node-agent'
  $bakBundles = Join-Path $BackupDirectory 'bundles'
  $bakConfig = Join-Path $BackupDirectory 'config.env'
  $bakResident = Join-Path $BackupDirectory 'resident.env'
  $targetNodeAgent = [string]$Info.nodeAgentDir
  $targetBundles = [string]$Info.bundlesDir
  $targetConfig = [string]$Info.configEnvPath
  $targetResident = [string]$Info.residentEnvPath
  Restore-Tree $bakNodeAgent $targetNodeAgent
  Restore-Tree $bakBundles $targetBundles
  if (Test-Path -LiteralPath $bakConfig -PathType Leaf) {
    $parent = Split-Path -Parent $targetConfig
    if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item -LiteralPath $bakConfig -Destination $targetConfig -Force
  } elseif ($Info.configBefore.Exists -eq $false -and (Test-Path -LiteralPath $targetConfig -PathType Leaf)) {
    Remove-Item -LiteralPath $targetConfig -Force
  }
  if (Test-Path -LiteralPath $bakResident -PathType Leaf) {
    $parent = Split-Path -Parent $targetResident
    if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item -LiteralPath $bakResident -Destination $targetResident -Force
  } elseif ($Info.residentEnvBefore.Exists -eq $false -and (Test-Path -LiteralPath $targetResident -PathType Leaf)) {
    Remove-Item -LiteralPath $targetResident -Force
  }
  $restoredNodeAgentDigest = Get-MetaDigest (Get-TreeManifest $targetNodeAgent)
  $restoredBundlesDigest = Get-MetaDigest (Get-TreeManifest $targetBundles)
  if ($restoredNodeAgentDigest -ne [string]$Info.nodeAgentTreeDigest) {
    Throw-Error ("RESTORE_NODE_AGENT_DIGEST_MISMATCH " + $restoredNodeAgentDigest)
  }
  if ($restoredBundlesDigest -ne [string]$Info.bundlesTreeDigest) {
    Throw-Error ("RESTORE_BUNDLES_DIGEST_MISMATCH " + $restoredBundlesDigest)
  }
  Say ("RESTORED node-agent=" + $targetNodeAgent + " bundles=" + $targetBundles)
  Say ("RESTORED configEnv=" + $targetConfig + " residentEnv=" + $targetResident)
}

# Resolve defaults (used for every mode except explicit rollback, which uses backup-info paths).
if (-not $NodeAgentDir) { $NodeAgentDir = Join-Path $InstallRoot 'node-agent' }
if (-not $BundlesDir) { $BundlesDir = Join-Path $InstallRoot 'bundles' }
if (-not $SecretsDir) { $SecretsDir = Join-Path $InstallRoot 'secrets' }
if (-not $ConfigEnv) { $ConfigEnv = Join-Path $NodeAgentDir 'config.env' }
if (-not $ResidentEnv) { $ResidentEnv = Join-Path $SecretsDir 'resident.env' }
if (-not $BackupRoot) { $BackupRoot = Join-Path $InstallRoot 'backups' }

Say ('MODE=' + $(if ($Rollback) { 'ROLLBACK' } elseif ($Apply) { 'APPLY' } else { 'DRY-RUN' }))
Say ('InstallRoot=' + $InstallRoot)
Say ('NodeAgentDir=' + $NodeAgentDir)
Say ('BundlesDir=' + $BundlesDir)
Say ('ConfigEnv=' + $ConfigEnv)
Say ('ResidentEnv=' + $ResidentEnv)
Say ('TaskName=' + $TaskName)

if ($Rollback) {
  if (-not $BackupDir) { Throw-Error 'ROLLBACK_REQUIRES_-BackupDir' }
  if (-not (Test-Path -LiteralPath $BackupDir -PathType Container)) { Throw-Error ("BACKUP_DIR_MISSING " + $BackupDir) }
  $infoPath = Join-Path $BackupDir 'backup-info.json'
  if (-not (Test-Path -LiteralPath $infoPath -PathType Leaf)) { Throw-Error ("BACKUP_INFO_MISSING " + $infoPath) }
  $info = Read-JsonFile $infoPath
  if (-not $Apply) {
    Say ('ROLLBACK_PLAN backupDir=' + $BackupDir)
    Say ('ROLLBACK_PLAN nodeAgent=' + [string]$info.nodeAgentDir)
    Say ('ROLLBACK_PLAN bundles=' + [string]$info.bundlesDir)
    Say ('ROLLBACK_PLAN configEnv=' + [string]$info.configEnvPath)
    Say ('ROLLBACK_PLAN residentEnv=' + [string]$info.residentEnvPath)
    Say 'DRY-RUN: add -Apply to restore (no files changed).'
    exit 0
  }
  $TaskName = [string]$info.taskName
  Stop-ResidentTask
  Restore-FromBackup $BackupDir $info
  Start-ResidentTask
  Say 'ROLLBACK_RESULT=SUCCESS'
  exit 0
}

if (-not $ExtractRoot) { Throw-Error 'UPGRADE_REQUIRES_-ExtractRoot' }
if (-not (Test-Path -LiteralPath $ExtractRoot -PathType Container)) { Throw-Error ("EXTRACT_ROOT_MISSING " + $ExtractRoot) }
$ExtractRoot = (Resolve-Path -LiteralPath $ExtractRoot).Path
if (-not $ManifestPath) { $ManifestPath = Join-Path $ExtractRoot 'MANIFEST.json' }
if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) { Throw-Error ("MANIFEST_MISSING " + $ManifestPath) }

if ($ZipPath) {
  if (-not (Test-Path -LiteralPath $ZipPath -PathType Leaf)) { Throw-Error ("ZIP_MISSING " + $ZipPath) }
  $zipItem = Get-Item -LiteralPath $ZipPath
  $zipSha = Get-Sha256 $ZipPath
  Say ("ZIP file=" + $ZipPath + " size=" + $zipItem.Length + " sha256=" + $zipSha)
  if ($ExpectedZipSha256 -and $zipSha -ne $ExpectedZipSha256.ToLowerInvariant()) {
    Throw-Error ("ZIP_SHA256_MISMATCH expected=" + $ExpectedZipSha256.ToLowerInvariant() + " actual=" + $zipSha)
  }
}

$manifest = Read-Manifest $ManifestPath
$files = @($manifest.files)
Say ("MANIFEST version=" + [string]$manifest.package.version + " files=" + $files.Count + " payloadDigest=" + [string]$manifest.payloadDigest)

$extractMatched = Compare-PayloadRoot $ExtractRoot $files
Say ("EXTRACT_MANIFEST_RAW_MATCH=" + $extractMatched + "/" + $files.Count)

$expectedNodeAgent = @($files | Where-Object { ([string]$_.path).StartsWith('node-agent/') } | ForEach-Object { ([string]$_.path).Substring(11) })
$expectedBundles = @($files | Where-Object { ([string]$_.path).StartsWith('bundles/') } | ForEach-Object { ([string]$_.path).Substring(8) })
$extractNodeAgent = @(Get-RelativeFileList (Join-Path $ExtractRoot 'node-agent'))
$extractBundles = @(Get-RelativeFileList (Join-Path $ExtractRoot 'bundles'))
$extraExtractNodeAgent = @($extractNodeAgent | Where-Object { $expectedNodeAgent -notcontains $_ })
$extraExtractBundles = @($extractBundles | Where-Object { $expectedBundles -notcontains $_ })
if ($extraExtractNodeAgent.Count -gt 0) { Throw-Error ("EXTRACT_UNEXPECTED_NODE_AGENT_FILES " + ($extraExtractNodeAgent -join ', ')) }
if ($extraExtractBundles.Count -gt 0) { Throw-Error ("EXTRACT_UNEXPECTED_BUNDLES_FILES " + ($extraExtractBundles -join ', ')) }

# EOL preflight on extracted payload (LF freeze).
Test-Eol $ExtractRoot $files

# Preflight existing install: configs, non-manifest cleanup plan.
$configBefore = Get-FileState $ConfigEnv
$residentBefore = Get-FileState $ResidentEnv
Say ("CONFIG_BEFORE configEnvExists=" + $configBefore.Exists + " configEnvSha256=" + $configBefore.Sha256 + " residentEnvExists=" + $residentBefore.Exists + " residentEnvSha256=" + $residentBefore.Sha256)

$existingNodeAgentFiles = @(Get-RelativeFileList $NodeAgentDir)
$existingBundlesFiles = @(Get-RelativeFileList $BundlesDir)
$nodeAgentExtrasToRemove = @($existingNodeAgentFiles | Where-Object { ($expectedNodeAgent -notcontains $_) -and (-not (Test-NodeAgentAllowlisted $_)) })
$nodeAgentExtrasPreserved = @($existingNodeAgentFiles | Where-Object { ($expectedNodeAgent -notcontains $_) -and (Test-NodeAgentAllowlisted $_) })
$bundleExtras = @($existingBundlesFiles | Where-Object { $expectedBundles -notcontains $_ })
$legacyBundleRelative = @($LegacyBundleExtraFiles | ForEach-Object { ([string]$_) -replace '^bundles/', '' })
$bundleExtrasUnexpected = @($bundleExtras | Where-Object { $legacyBundleRelative -notcontains $_ })
if ($bundleExtrasUnexpected.Count -gt 0) {
  Throw-Error ("BUNDLES_UNEXPECTED_NON_MANIFEST_FILES " + ($bundleExtrasUnexpected -join ', '))
}
Say ("NODE_AGENT_EXTRAS_PRESERVED=" + $nodeAgentExtrasPreserved.Count + " (" + ($nodeAgentExtrasPreserved -join ', ') + ")")
Say ("NODE_AGENT_EXTRAS_TO_CLEAN=" + $nodeAgentExtrasToRemove.Count + " (" + ($nodeAgentExtrasToRemove -join ', ') + ")")
Say ("BUNDLES_LEGACY_EXTRAS_TO_CLEAN=" + $bundleExtras.Count + " (" + ($bundleExtras -join ', ') + ")")

if (-not $Apply) {
  Say 'DRY-RUN: preflight passed; no files were changed. Add -Apply to execute.'
  Say 'PLAN: backup node-agent/bundles/config -> stop task -> clean non-manifest extras -> copy 72 payload files -> verify 72/72 raw MANIFEST + config sha + EOL -> start task.'
  exit 0
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $BackupRoot ('item117-b1-node-upgrade-' + $stamp)
$preNodeAgentManifest = @(Get-TreeManifest $NodeAgentDir)
$preBundlesManifest = @(Get-TreeManifest $BundlesDir)
$preNodeAgentDigest = Get-MetaDigest $preNodeAgentManifest
$preBundlesDigest = Get-MetaDigest $preBundlesManifest

New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
if (Test-Path -LiteralPath $NodeAgentDir -PathType Container) {
  Copy-Item -LiteralPath $NodeAgentDir -Destination (Join-Path $backupDir 'node-agent') -Recurse -Force
}
if (Test-Path -LiteralPath $BundlesDir -PathType Container) {
  Copy-Item -LiteralPath $BundlesDir -Destination (Join-Path $backupDir 'bundles') -Recurse -Force
}
if ($configBefore.Exists) { Copy-Item -LiteralPath $ConfigEnv -Destination (Join-Path $backupDir 'config.env') -Force }
if ($residentBefore.Exists) { Copy-Item -LiteralPath $ResidentEnv -Destination (Join-Path $backupDir 'resident.env') -Force }

$bakNodeAgentDigest = Get-MetaDigest (Get-TreeManifest (Join-Path $backupDir 'node-agent'))
$bakBundlesDigest = Get-MetaDigest (Get-TreeManifest (Join-Path $backupDir 'bundles'))
if ($bakNodeAgentDigest -ne $preNodeAgentDigest) { Throw-Error 'BACKUP_NODE_AGENT_DIGEST_MISMATCH' }
if ($bakBundlesDigest -ne $preBundlesDigest) { Throw-Error 'BACKUP_BUNDLES_DIGEST_MISMATCH' }
$backupInfo = [ordered]@{
  schema = 'item117-node-upgrade-backup/v1'
  createdAtUtc = (Get-Date).ToUniversalTime().ToString('o')
  installRoot = $InstallRoot
  nodeAgentDir = $NodeAgentDir
  bundlesDir = $BundlesDir
  configEnvPath = $ConfigEnv
  residentEnvPath = $ResidentEnv
  taskName = $TaskName
  configBefore = $configBefore
  residentEnvBefore = $residentBefore
  nodeAgentTreeDigest = $preNodeAgentDigest
  bundlesTreeDigest = $preBundlesDigest
  nodeAgentFileCount = $preNodeAgentManifest.Count
  bundlesFileCount = $preBundlesManifest.Count
  manifestVersion = [string]$manifest.package.version
  manifestPayloadDigest = [string]$manifest.payloadDigest
}
Write-JsonFile (Join-Path $backupDir 'backup-info.json') $backupInfo
$rollbackCommand = 'powershell -NoProfile -ExecutionPolicy Bypass -File deploy\node\b-1-node-upgrade.ps1 -Rollback -Apply -BackupDir "' + $backupDir + '"'
$rollbackText = @(
  'item 117 node package upgrade rollback record',
  'backupDir=' + $backupDir,
  'createdAtUtc=' + $backupInfo.createdAtUtc,
  'nodeAgentDir=' + $NodeAgentDir,
  'bundlesDir=' + $BundlesDir,
  'configEnv=' + $ConfigEnv,
  'residentEnv=' + $ResidentEnv,
  'taskName=' + $TaskName,
  'nodeAgentTreeDigest=' + $preNodeAgentDigest,
  'bundlesTreeDigest=' + $preBundlesDigest,
  'rollback=' + $rollbackCommand
) -join "`n"
[System.IO.File]::WriteAllText((Join-Path $backupDir 'ROLLBACK.txt'), ($rollbackText + "`n"), $Utf8NoBom)
Say ('BACKUP_DIR=' + $backupDir)

$upgradeSucceeded = $false
try {
  Stop-ResidentTask

  # Clean non-allowlisted node-agent extras before copy.
  foreach ($rel in $nodeAgentExtrasToRemove) {
    $target = Join-Path $NodeAgentDir ($rel -replace '/', '\')
    if (Test-Path -LiteralPath $target -PathType Leaf) {
      Remove-Item -LiteralPath $target -Force
      Say ('CLEANED_NODE_AGENT_EXTRA=' + $rel)
    }
  }
  Remove-EmptyDirectories $NodeAgentDir $true

  # Clean the two known legacy bundles test files before copy.
  foreach ($rel in $bundleExtras) {
    $target = Join-Path $BundlesDir ($rel -replace '/', '\')
    if (Test-Path -LiteralPath $target -PathType Leaf) {
      Remove-Item -LiteralPath $target -Force
      Say ('CLEANED_BUNDLES_LEGACY_EXTRA=' + $rel)
    }
  }
  Remove-EmptyDirectories $BundlesDir $false

  Copy-PayloadFiles $ExtractRoot $NodeAgentDir $BundlesDir $files

  $installedMatched = Test-InstalledManifest $files
  if ($installedMatched -ne $files.Count) { Throw-Error ("INSTALLED_MATCH_COUNT " + $installedMatched + "/" + $files.Count) }
  Test-InstalledExtras $files

  $configAfter = Get-FileState $ConfigEnv
  $residentAfter = Get-FileState $ResidentEnv
  Compare-ConfigState $configBefore $configAfter 'config.env'
  Compare-ConfigState $residentBefore $residentAfter 'resident.env'
  Say 'CONFIG_SHA256_UNCHANGED=True'

  Test-Eol $InstallRoot $files -Installed

  Start-ResidentTask
  $upgradeSucceeded = $true
  Say 'UPGRADE_RESULT=SUCCESS'
} catch {
  $failure = $_.Exception.Message
  Say ('UPGRADE_FAILED=' + $failure)
  if (Test-Path -LiteralPath $backupDir -PathType Container) {
    try {
      Stop-ResidentTask
      Restore-FromBackup $backupDir $backupInfo
      Say 'AUTO_ROLLBACK=SUCCESS'
      try {
        Start-ResidentTask
        Say 'AUTO_ROLLBACK_TASK_START=SUCCESS'
      } catch {
        Say ('AUTO_ROLLBACK_TASK_START=FAILED ' + $_.Exception.Message)
      }
    } catch {
      Say ('AUTO_ROLLBACK=FAILED ' + $_.Exception.Message)
      Throw-Error ('UPGRADE_FAILED_AND_ROLLBACK_FAILED failure=' + $failure + ' rollback=' + $_.Exception.Message)
    }
  }
  Throw-Error ('UPGRADE_FAILED ' + $failure)
}

if (-not $upgradeSucceeded) { exit 1 }
exit 0
