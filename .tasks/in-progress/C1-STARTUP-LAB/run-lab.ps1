# C1-STARTUP-LAB local reproduction. Test materials only. Does not touch deploy-* containers.
$ErrorActionPreference = 'Continue'
$PSNativeCommandUseErrorActionPreference = $false

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Runtime = Join-Path $Root '.runtime'
$Certs = Join-Path $Runtime 'certs'
$Logs = Join-Path $Root 'logs'
New-Item -ItemType Directory -Force -Path $Certs, $Logs | Out-Null

function Save-Utf8([string]$Path, [string]$Text) {
  [System.IO.File]::WriteAllText($Path, $Text, [System.Text.UTF8Encoding]::new($false))
}

function Invoke-DockerCapture([string[]]$ArgumentList) {
  $p = New-Object System.Diagnostics.Process
  $p.StartInfo.FileName = 'docker'
  $p.StartInfo.Arguments = ($ArgumentList | ForEach-Object {
    if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
  }) -join ' '
  $p.StartInfo.RedirectStandardOutput = $true
  $p.StartInfo.RedirectStandardError = $true
  $p.StartInfo.UseShellExecute = $false
  $p.StartInfo.CreateNoWindow = $true
  $p.StartInfo.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $p.StartInfo.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)
  [void]$p.Start()
  $outTask = $p.StandardOutput.ReadToEndAsync()
  $errTask = $p.StandardError.ReadToEndAsync()
  $p.WaitForExit()
  return @{ Exit = $p.ExitCode; Stdout = $outTask.Result; Stderr = $errTask.Result }
}

function Get-DockerLogs([string]$Name) {
  $captured = Invoke-DockerCapture @('logs', '-t', $Name)
  return ($captured.Stdout + $captured.Stderr)
}

$image = 'eaagp-governance:c1-56a231b'
$expectedId = 'sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb'
$idCapture = Invoke-DockerCapture @('image', 'inspect', $image, '--format', '{{.Id}} {{.Os}}/{{.Architecture}}')
Save-Utf8 (Join-Path $Logs 'image-id.txt') ($idCapture.Stdout.Trim() + "`n" + $idCapture.Stderr.Trim() + "`n")
if ($idCapture.Stdout.Trim() -notlike "$expectedId*") {
  Save-Utf8 (Join-Path $Logs 'RESULT.txt') "IMAGE MISMATCH`n$($idCapture.Stdout)`n$($idCapture.Stderr)`n"
  exit 2
}

$jwt = 'c1-startup-lab-test-' + [guid]::NewGuid().ToString('N')
$pgPassword = 'c1lab-' + [guid]::NewGuid().ToString('N')
if ($jwt.Length -lt 32) { throw "generated JWT shorter than 32" }
$envFile = Join-Path $Runtime 'gov.env'
$envBody = @"
DEPLOYMENT_ENV=production
NODE_ENV=production
DATABASE_URL=postgres://mfg:${pgPassword}@c1-startup-lab-pg:5432/mfg_governance
PORT=3000
TLS_CERT_FILE=/run/c1-startup-lab-test-certs/server.crt
TLS_KEY_FILE=/run/c1-startup-lab-test-certs/server.key
MTLS_CA_FILE=/run/c1-startup-lab-test-certs/ca.crt
MTLS_REQUIRE_CLIENT_CERT=true
AUTH_COOKIE_SECURE=true
AUTH_DISABLED=false
JWT_SECRET=$jwt
WECOM_CORP_ID=TEST-CORP-C1-STARTUP-LAB
WECOM_CORP_SECRET=TEST-SECRET-C1-STARTUP-LAB-NOT-A-REAL-WECOM-CREDENTIAL
AUTH_REDIRECT_URI=https://c1-startup-lab.test.invalid/auth/wecom/callback
"@
Save-Utf8 $envFile (($envBody.Trim() -replace "`r`n", "`n") + "`n")
Save-Utf8 (Join-Path $Runtime 'material-note.txt') @"
TEST MATERIALS ONLY. Not production credentials.
JWT_SECRET length=$($jwt.Length) prefix=c1-startup-lab-test- banned-list=no
WECOM_CORP_ID=TEST-CORP-C1-STARTUP-LAB
AUTH_REDIRECT_URI=https://c1-startup-lab.test.invalid/auth/wecom/callback
AUTH_COOKIE_SECURE=true
AUTH_DISABLED=false
MTLS_REQUIRE_CLIENT_CERT=true
DEPLOYMENT_ENV=production
NODE_ENV=production
Postgres user=mfg database=mfg_governance container=c1-startup-lab-pg
Cert CN/SAN: test CA CN=C1-STARTUP-LAB-TEST-CA-NOT-PRODUCTION; server CN=localhost SAN=DNS:localhost,IP:127.0.0.1
Full secret values stay in this .runtime directory and are not copied into committed evidence.
"@

Invoke-DockerCapture @('rm', '-f', 'c1-startup-lab-gov-cold', 'c1-startup-lab-gov-skip', 'c1-startup-lab-pg') | Out-Null
Invoke-DockerCapture @('network', 'rm', 'c1-startup-lab') | Out-Null

if (-not (Test-Path (Join-Path $Certs 'server.crt'))) {
  $genSrc = Join-Path $Root 'gen-certs.sh'
  $genScript = Join-Path $Runtime 'gen-certs.lf.sh'
  $genRaw = [System.IO.File]::ReadAllText($genSrc)
  Save-Utf8 $genScript (($genRaw -replace "`r`n", "`n" -replace "`r", "`n").Trim() + "`n")
  $gen = Invoke-DockerCapture @(
    'run', '--rm', '--entrypoint', 'sh',
    '-v', "${Certs}:/certs",
    '-v', "${genScript}:/gen-certs.sh:ro",
    'postgres:16',
    '/gen-certs.sh'
  )
  Save-Utf8 (Join-Path $Logs 'cert-gen.txt') ($gen.Stdout + $gen.Stderr + "`nexit=$($gen.Exit)`n")
  if ($gen.Exit -ne 0) { exit 3 }
}

$net = Invoke-DockerCapture @('network', 'create', 'c1-startup-lab')
Save-Utf8 (Join-Path $Logs 'network.txt') ($net.Stdout + $net.Stderr + "`nexit=$($net.Exit)`n")

$pg = Invoke-DockerCapture @(
  'run', '-d', '--name', 'c1-startup-lab-pg', '--network', 'c1-startup-lab',
  '-e', 'POSTGRES_USER=mfg',
  '-e', "POSTGRES_PASSWORD=$pgPassword",
  '-e', 'POSTGRES_DB=mfg_governance',
  '--health-cmd', 'pg_isready -U mfg -d mfg_governance',
  '--health-interval', '2s', '--health-timeout', '3s', '--health-retries', '30',
  'postgres:16'
)
Save-Utf8 (Join-Path $Logs 'pg-create.txt') ($pg.Stdout + $pg.Stderr + "`nexit=$($pg.Exit)`n")
if ($pg.Exit -ne 0) { exit 4 }

$pgHealthy = $false
for ($i = 0; $i -lt 40; $i++) {
  $health = Invoke-DockerCapture @('inspect', '--format', '{{.State.Health.Status}}', 'c1-startup-lab-pg')
  if ($health.Stdout.Trim() -eq 'healthy') { $pgHealthy = $true; break }
  Start-Sleep -Seconds 2
}
Save-Utf8 (Join-Path $Logs 'pg-health.txt') "healthy=$pgHealthy`n"
if (-not $pgHealthy) { exit 7 }

function Start-Gov([string]$Name) {
  $hostBefore = [DateTimeOffset]::UtcNow
  $run = Invoke-DockerCapture @(
    'run', '-d', '--name', $Name, '--network', 'c1-startup-lab',
    '-p', '127.0.0.1:13000:3000',
    '--env-file', $envFile,
    '-v', "${Certs}:/run/c1-startup-lab-test-certs:ro",
    '--label', 'c1-startup-lab=test-only',
    $image
  )
  $started = Invoke-DockerCapture @('inspect', '--format', '{{.State.StartedAt}}', $Name)
  return @{
    Exit = $run.Exit
    Create = ($run.Stdout + $run.Stderr).Trim()
    HostBefore = $hostBefore.ToString('o')
    StartedAt = $started.Stdout.Trim()
  }
}

function Watch-Healthz([string]$Name, [int]$Seconds) {
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("offset_ms`tutc`thttp_or_error`tbody_or_note")
  $deadline = [DateTimeOffset]::UtcNow.AddSeconds($Seconds)
  $startedRaw = (Invoke-DockerCapture @('inspect', '--format', '{{.State.StartedAt}}', $Name)).Stdout.Trim()
  $started = [DateTimeOffset]::Parse($startedRaw)
  $first200 = $null
  $bodyPath = Join-Path $Runtime 'healthz-body.txt'
  while ([DateTimeOffset]::UtcNow -lt $deadline) {
    $now = [DateTimeOffset]::UtcNow
    $offset = [int]($now - $started).TotalMilliseconds
    $code = 'curl-fail'
    $note = ''
    try {
      $code = & curl.exe -sS -o $bodyPath -w '%{http_code}' --max-time 2 --cacert (Join-Path $Certs 'ca.crt') --resolve "localhost:13000:127.0.0.1" "https://localhost:13000/healthz" 2>$null
      if (-not $code) { $code = 'empty' }
      $code = "$code".Trim()
      if (Test-Path $bodyPath) { $note = ([System.IO.File]::ReadAllText($bodyPath) -replace '\s+', ' ').Trim() }
    } catch {
      $code = 'curl-exception'
      $note = $_.Exception.Message
    }
    if ($code -ne '200') {
      $insecure = & curl.exe -k -sS -o $bodyPath -w '%{http_code}' --max-time 2 "https://127.0.0.1:13000/healthz" 2>$null
      $insecure = "$insecure".Trim()
      if ($insecure -and $insecure -ne $code) { $note = "verified=$code insecure=$insecure $note" }
      if ($insecure -eq '200') { $code = '200-insecure'; if (Test-Path $bodyPath) { $note = ([System.IO.File]::ReadAllText($bodyPath) -replace '\s+', ' ').Trim() } }
    }
    $lines.Add("$offset`t$($now.ToString('o'))`t$code`t$note")
    if ($code -eq '200' -or $code -eq '200-insecure') { $first200 = $offset; break }
    $state = (Invoke-DockerCapture @('inspect', '--format', '{{.State.Status}} {{.State.ExitCode}}', $Name)).Stdout.Trim()
    if ($state -like 'exited*') {
      $lines.Add("$offset`t$($now.ToString('o'))`tcontainer-exited`t$state")
      break
    }
    Start-Sleep -Milliseconds 500
  }
  $inspect = Invoke-DockerCapture @('inspect', '--format', 'Status={{.State.Status}} Exit={{.State.ExitCode}} OOM={{.State.OOMKilled}} Error={{.State.Error}} StartedAt={{.State.StartedAt}} FinishedAt={{.State.FinishedAt}}', $Name)
  return @{ Lines = $lines; First200Ms = $first200; Inspect = $inspect.Stdout.Trim() }
}

function Save-Run([string]$Name, $meta, $watch) {
  $log = Get-DockerLogs $Name
  Save-Utf8 (Join-Path $Logs "$Name-docker-log.txt") $log
  Save-Utf8 (Join-Path $Logs "$Name-meta.txt") @"
create_exit=$($meta.Exit)
create=$($meta.Create)
host_before=$($meta.HostBefore)
started_at=$($meta.StartedAt)
$($watch.Inspect)
first_200_offset_ms=$($watch.First200Ms)
"@
  Save-Utf8 (Join-Path $Logs "$Name-healthz.tsv") (($watch.Lines -join "`n") + "`n")
}

$cold = Start-Gov 'c1-startup-lab-gov-cold'
if ($cold.Exit -ne 0) {
  Save-Utf8 (Join-Path $Logs 'RESULT.txt') "COLD CREATE FAILED`n$($cold.Create)`n"
  exit 5
}
$coldWatch = Watch-Healthz 'c1-startup-lab-gov-cold' 90
Save-Run 'c1-startup-lab-gov-cold' $cold $coldWatch

$counts = Invoke-DockerCapture @('exec', 'c1-startup-lab-pg', 'psql', '-U', 'mfg', '-d', 'mfg_governance', '-tAc', "SELECT count(*) FROM schema_migrations; SELECT COALESCE(max(filename),'') FROM schema_migrations WHERE filename LIKE 'migration-%'; SELECT count(*) FROM information_schema.tables WHERE table_name='tenant_config';")
Save-Utf8 (Join-Path $Logs 'schema-after-cold.txt') ($counts.Stdout + $counts.Stderr + "`nexit=$($counts.Exit)`n")

Invoke-DockerCapture @('rm', '-f', 'c1-startup-lab-gov-cold') | Out-Null

$skip = Start-Gov 'c1-startup-lab-gov-skip'
if ($skip.Exit -ne 0) {
  Save-Utf8 (Join-Path $Logs 'RESULT.txt') "SKIP CREATE FAILED`n$($skip.Create)`n"
  exit 6
}
$skipWatch = Watch-Healthz 'c1-startup-lab-gov-skip' 90
Save-Run 'c1-startup-lab-gov-skip' $skip $skipWatch

$counts2 = Invoke-DockerCapture @('exec', 'c1-startup-lab-pg', 'psql', '-U', 'mfg', '-d', 'mfg_governance', '-tAc', "SELECT count(*) || ' rows; max_migration=' || COALESCE(max(filename),'') FROM schema_migrations WHERE filename LIKE 'migration-%';")
Save-Utf8 (Join-Path $Logs 'schema-after-skip.txt') ($counts2.Stdout + "`n")

Save-Utf8 (Join-Path $Logs 'RESULT.txt') @"
cold_first_200_ms=$($coldWatch.First200Ms)
skip_first_200_ms=$($skipWatch.First200Ms)
cold_inspect=$($coldWatch.Inspect)
skip_inspect=$($skipWatch.Inspect)
"@
Write-Output "DONE cold_ms=$($coldWatch.First200Ms) skip_ms=$($skipWatch.First200Ms)"
