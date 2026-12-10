param(
    [string]$PackageZip = 'C:\eaagp\pkg-p1-25.zip',
    [string]$ExtractRoot = 'C:\eaagp\pkg-p1-25',
    [string]$NodeDir = 'C:\eaagp\node-agent',
    [string]$BackupDir = '',
    [int]$WaitSec = 30,
    [switch]$Rollback
)
$ErrorActionPreference = 'Stop'
$ExpectedZipSha = 'da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb'
$ExpectedZipSize = 207318
$ExpectedManifestVersion = '1.0.0-p1-25-b1'
$TaskName = 'MfgDshNodeAgentSystem'
$EvidenceDir = 'C:\eaagp\evidence\b-1-node-upgrade'
New-Item -ItemType Directory -Force $EvidenceDir | Out-Null
$Report = Join-Path $EvidenceDir ('node-upgrade-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
function Log([string]$m) {
    $line = ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $m)
    Write-Host $line
    Add-Content -LiteralPath $Report -Value $line -Encoding UTF8
}
function Fail([string]$m) { Log ('FAIL: ' + $m); throw $m }
function Get-ConfigPath {
    $p = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
    if ([string]::IsNullOrWhiteSpace($p)) { $p = Join-Path $NodeDir 'resident.env' }
    if (-not (Test-Path -LiteralPath $p)) { Fail "RESIDENT_CONFIG not found: $p" }
    return $p
}
function Read-Lines([string]$p) { return @(Get-Content -LiteralPath $p -Encoding UTF8) }
function Write-NoBom([string]$p, [string[]]$lines) {
    $enc = New-Object System.Text.UTF8Encoding($false)
    $text = ($lines -join "`r`n") + "`r`n"
    [IO.File]::WriteAllText($p, $text, $enc)
}
function Stop-Node {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $stop = Join-Path $NodeDir 'stop-resident.mjs'
    if (Test-Path -LiteralPath $stop) {
        try {
            & 'C:\Program Files\nodejs\node.exe' $stop 2>&1 | ForEach-Object { Log ('stop: ' + $_) }
        } catch {
            Log ('stop-resident warning: ' + $_.Exception.Message + ' (continuing to force-kill)')
        }
    }
    Start-Sleep -Seconds 5
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'eaagp|resident\.mjs|node-agent\.mjs' } |
        ForEach-Object { Log ('kill pid=' + $_.ProcessId); Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 3
    # Clean stale supervisor lock/stop marker left by a timed-out stop
    foreach ($f in @('node-agent-resident.lock','node-agent-resident.stop')) {
        $p = Join-Path 'C:\eaagp\runtime' $f
        if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue; Log ('removed stale ' + $f) }
    }
    $left = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'eaagp|resident\.mjs|node-agent\.mjs' })
    Log ('remaining eaagp node processes=' + $left.Count)
    if ($left.Count -gt 0) { Fail 'eaagp node processes still running after stop' }
}
function Get-LatestBackup {
    $b = Get-ChildItem -LiteralPath 'C:\eaagp\backups' -Directory -Filter 'node-agent-*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $b) { Fail 'no node-agent backup found' }
    return $b.FullName
}

try {
    Log '=== B-1 node upgrade ==='
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $isAdmin) { Fail 'run as Administrator' }

    if ($Rollback) {
        $b = if ($BackupDir) { $BackupDir } else { Get-LatestBackup }
        Log ('ROLLBACK from ' + $b)
        Stop-Node
        Copy-Item -Path (Join-Path $b '*') -Destination $NodeDir -Recurse -Force
        $cfg = Get-ConfigPath
        $lines = Read-Lines $cfg | Where-Object { $_ -notmatch '^SESSION_PENDING_ROUTE=' }
        Write-NoBom $cfg $lines
        Start-ScheduledTask -TaskName $TaskName
        Start-Sleep -Seconds $WaitSec
        Log ('state=' + (Get-ScheduledTask -TaskName $TaskName).State)
        Log ('version=' + ((Get-Content -LiteralPath (Join-Path $NodeDir 'package.json') -Raw | ConvertFrom-Json).version))
        Log 'ROLLBACK DONE'
        exit 0
    }

    # 1) package identity
    if (-not (Test-Path -LiteralPath $PackageZip)) { Fail "zip missing: $PackageZip" }
    $sha = (Get-FileHash -LiteralPath $PackageZip -Algorithm SHA256).Hash.ToLower()
    $size = (Get-Item -LiteralPath $PackageZip).Length
    Log ("zip sha=$sha size=$size")
    if ($sha -ne $ExpectedZipSha) { Fail 'zip sha mismatch' }
    if ($size -ne $ExpectedZipSize) { Fail 'zip size mismatch' }

    $man = Join-Path $ExtractRoot 'MANIFEST.json'
    if (-not (Test-Path -LiteralPath $man)) { Fail "MANIFEST missing: $man" }
    $mv = (Get-Content -LiteralPath $man -Raw | ConvertFrom-Json).package.version
    Log ("manifest package.version=$mv")
    if ($mv -ne $ExpectedManifestVersion) { Fail 'MANIFEST version mismatch' }

    $src = Join-Path $ExtractRoot 'node-agent'
    if (-not (Test-Path -LiteralPath (Join-Path $src 'node-agent.mjs'))) { Fail 'payload node-agent.mjs missing' }
    Select-String -LiteralPath (Join-Path $src 'session-client.mjs') -Pattern 'pendingRoute|nodeSessions' | Select-Object -First 2 |
        ForEach-Object { Log ('marker: ' + $_.Line.Trim()) }

    # 2) config path
    $cfg = Get-ConfigPath
    Log ("RESIDENT_CONFIG=$cfg")
    $lines = Read-Lines $cfg
    $nodeId = $lines | Where-Object { $_ -match '^NODE_ID=' } | Select-Object -First 1
    $instId = $lines | Where-Object { $_ -match '^INSTANCE_ID=' } | Select-Object -First 1
    Log ("before: $nodeId ; $instId")
    if ($nodeId -notmatch '^NODE_ID=node\.win\.1$') { Fail 'NODE_ID mismatch' }
    if ($instId -notmatch '^INSTANCE_ID=dsh\.win\.1$') { Fail 'INSTANCE_ID mismatch' }

    # 3) stop
    Stop-Node
    $state = (Get-ScheduledTask -TaskName $TaskName).State
    Log ("task after stop=$state")
    if ($state -eq 'Running') { Fail 'task still running' }

    # 4) copy payload (force overwrite, keep env)
    Log 'robocopy payload'
    $robo = robocopy $src $NodeDir /E /IS /XF resident.env config.env /R:2 /W:2
    $rc = $LASTEXITCODE
    Log ("robocopy rc=$rc")
    if ($rc -ge 8) { Fail "robocopy failed rc=$rc" }

    # 5) write exactly one SESSION_PENDING_ROUTE=nodes (UTF-8 no BOM)
    $clean = $lines | Where-Object { $_ -notmatch '^SESSION_PENDING_ROUTE=' }
    $clean += 'SESSION_PENDING_ROUTE=nodes'
    Write-NoBom $cfg $clean
    $check = @(Select-String -LiteralPath $cfg -Pattern '^SESSION_PENDING_ROUTE=nodes$')
    Log ("SESSION_PENDING_ROUTE matches=$($check.Count)")
    if ($check.Count -ne 1) { Fail 'SESSION_PENDING_ROUTE not exactly 1 line' }
    $bytes = [IO.File]::ReadAllBytes($cfg)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        # strip BOM if present
        [IO.File]::WriteAllBytes($cfg, $bytes[3..($bytes.Length-1)])
        Log 'stripped UTF-8 BOM'
    }

    # 6) start
    $n6 = (Get-Date).ToUniversalTime().ToString('o')
    Log ("N6_START_UTC=$n6")
    Start-ScheduledTask -TaskName $TaskName
    Start-Sleep -Seconds $WaitSec

    # 7) verify
    $state = (Get-ScheduledTask -TaskName $TaskName).State
    Log ("task state=$state")
    $pkgVersion = (Get-Content -LiteralPath (Join-Path $NodeDir 'package.json') -Raw | ConvertFrom-Json).version
    Log ("package.json version=$pkgVersion (known difference; identity uses MANIFEST)")
    $stateFile = 'C:\eaagp\runtime\node-agent-resident-state.json'
    if (Test-Path -LiteralPath $stateFile) {
        Log ('state.json=' + (Get-Content -LiteralPath $stateFile -Raw))
    } else { Log 'state.json missing' }
    $outLog = 'C:\eaagp\runtime\node-agent-resident.out.log'
    $errLog = 'C:\eaagp\runtime\node-agent-resident.err.log'
    $tail = if (Test-Path -LiteralPath $outLog) { Get-Content -LiteralPath $outLog -Tail 30 } else { @() }
    $tail | ForEach-Object { Log ('log: ' + $_) }
    $bad = @($tail | Where-Object { $_ -match '会话清单拉取失败|list pending sessions failed' })
    if ($bad.Count -gt 0) {
        Log 'WARN: session fetch failure lines present'
    }
    if (Test-Path -LiteralPath $errLog) {
        Get-Content -LiteralPath $errLog -Tail 10 | ForEach-Object { Log ('err: ' + $_) }
    }
    if ($state -ne 'Running') { Fail 'task not running' }
    Log 'UPGRADE DONE. Verify governance mkt.session.node.list PERMIT within 15s.'
    Write-Host ''
    Write-Host ('SUCCESS: report=' + $Report) -ForegroundColor Green
    exit 0
}
catch {
    Log ('ERROR: ' + $_.Exception.Message)
    Write-Host ''
    Write-Host ('FAILED: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host ('Report: ' + $Report)
    exit 1
}
