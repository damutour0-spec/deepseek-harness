# GAPA-R1-05 isolated LAB bootstrap.
# Creates a one-off PostgreSQL 16 container, applies real migrations, generates
# LAB-only TLS/mTLS certs, and starts the built governance process with
# AUTH_DISABLED=false. Ports are isolated from the B-1/C1 lab ports
# (15432/15433/15439/15446) and from 3000/5432.
param(
  [int]$PgPort = 15450,
  [int]$GovPort = 18085,
  [string]$Container = 'r105-lab-pg'
)
$ErrorActionPreference = 'Stop'
$Lab = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $Lab '..\..\..\..')).Path
$Gov = Join-Path $Root 'governance'
$Runtime = Join-Path $env:TEMP 'r105-lab'
$Certs = Join-Path $Runtime 'certs'
$Logs = Join-Path $Runtime 'logs'
New-Item -ItemType Directory -Force -Path $Runtime, $Certs, $Logs | Out-Null

function Step($m) { Write-Host "[lab] $m" }

# 0. refuse to touch existing observation containers
$forbidden = @('c1rb-drill-postgres-1','b1rb-drill-postgres-1','deploy-postgres-1','eaagp-pg')
if ($forbidden -contains $Container) { throw "refusing to reuse an observation container name: $Container" }
$existing = docker ps -a --format '{{.Names}}' 2>$null
if ($existing -contains $Container) {
  Step "removing previous lab container $Container"
  docker rm -f $Container | Out-Null
}

# 1. PostgreSQL 16 container (test-only credentials)
Step "starting postgres:16 container $Container on 127.0.0.1:$PgPort"
# Random LAB-only DB password; kept in the temp runtime env, never in repository evidence.
$pgPass = if ($env:R105_PG_PASS) { $env:R105_PG_PASS } else { [guid]::NewGuid().ToString('N') }
$env:R105_PG_PASS = $pgPass
docker run -d --name $Container `
  -e POSTGRES_USER=mfg -e POSTGRES_PASSWORD=$pgPass -e POSTGRES_DB=mfg_r105 `
  -p "127.0.0.1:${PgPort}:5432" postgres:16 | Out-Null
for ($i = 0; $i -lt 60; $i++) {
  docker exec $Container pg_isready -U mfg -d mfg_r105 *> $null
  if ($LASTEXITCODE -eq 0) { break }
  Start-Sleep -Milliseconds 500
}
if ($LASTEXITCODE -ne 0) {
  docker logs $Container | Out-File (Join-Path $Logs 'postgres.log') -Encoding utf8
  throw "postgres did not become ready"
}

# 2. migrations (real migration runner, same order as production)
$dbUrl = "postgres://mfg:$pgPass@127.0.0.1:$PgPort/mfg_r105"
Step "applying migrations"
$env:DATABASE_URL = $dbUrl
Push-Location $Gov
try {
  node scripts/migrate-up.mjs *> (Join-Path $Logs 'migrations.log')
  if ($LASTEXITCODE -ne 0) { Get-Content (Join-Path $Logs 'migrations.log') | Select-Object -Last 20; throw 'migrations failed' }
} finally { Pop-Location }

# 3. LAB-only CA + server + sec-service client certificates (never committed)
if (-not (Test-Path (Join-Path $Certs 'ca.crt'))) {
  Step 'generating LAB-only CA/server/client certificates'
  $mount = ($Certs -replace '\\','/')
  $sh = @'
set -e
cd /certs
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3 -subj "/CN=R105 LAB CA" >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=localhost" >/dev/null 2>&1
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 3 -extfile server.ext >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -keyout sec-client.key -out sec-client.csr -subj "/CN=r105-sec-service" >/dev/null 2>&1
printf 'extendedKeyUsage=clientAuth\n' > client.ext
openssl x509 -req -in sec-client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out sec-client.crt -days 3 -extfile client.ext >/dev/null 2>&1
'@
  $shFile = Join-Path $Certs 'gen-certs.sh'
  [IO.File]::WriteAllText($shFile, ($sh -replace "`r`n","`n"))
  docker run --rm -v "${mount}:/certs" --entrypoint /bin/sh postgres:16 /certs/gen-certs.sh
  if ($LASTEXITCODE -ne 0) { throw 'cert generation failed' }
}

# 4. service principal fingerprint (sha256 of DER, uppercase colon form)
$secFp = (node -e "const {X509Certificate}=require('crypto');const fs=require('fs');process.stdout.write(new X509Certificate(fs.readFileSync(process.argv[1])).fingerprint256)" (Join-Path $Certs 'sec-client.crt')).Trim()
$svcJson = '{"' + $secFp + '":"sec"}'

# 5. JWT secret (LAB test key; 48 random bytes)
$jwtSecret = (node -e "process.stdout.write(require('crypto').randomBytes(48).toString('hex'))").Trim()

# 6. start the real governance process with AUTH_DISABLED=false
Step "starting governance on 127.0.0.1:$GovPort"
$env:DEPLOYMENT_ENV = 'lab'
$env:AUTH_DISABLED = 'false'
$env:AUTH_COOKIE_SECURE = 'false'
$env:JWT_SECRET = $jwtSecret
$env:PORT = "$GovPort"
$env:DATABASE_URL = $dbUrl
$env:TLS_CERT_FILE = (Join-Path $Certs 'server.crt')
$env:TLS_KEY_FILE = (Join-Path $Certs 'server.key')
$env:MTLS_CA_FILE = (Join-Path $Certs 'ca.crt')
$env:MTLS_REQUIRE_CLIENT_CERT = 'false'
$env:SERVICE_PRINCIPALS = $svcJson
$env:SERVICE_TENANT_ID = 'tenant-a'
$env:AUTHZ_PEP_MODE = 'shadow'
# LAB-only: exercise the real "consume after withdrawal" negative. Default is off.
$env:SEC_APPROVAL_WITHDRAW_ENABLED = 'true'
$env:NATS_URL = 'nats://127.0.0.1:1'
$stdout = Join-Path $Logs 'governance.out.log'
$stderr = Join-Path $Logs 'governance.err.log'
# Windows PowerShell 5.1 Start-Process fails when the environment contains keys
# that differ only by case (e.g. NO_PROXY / no_proxy). Drop the lowercase copies.
foreach ($dup in @('no_proxy','http_proxy','https_proxy','all_proxy')) {
  if (Test-Path "Env:$dup") { Remove-Item "Env:$dup" -ErrorAction SilentlyContinue }
}
$proc = Start-Process -FilePath 'node' -ArgumentList 'dist/index.js' -WorkingDirectory $Gov -PassThru `
  -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden
$proc.Id | Out-File (Join-Path $Runtime 'governance.pid') -Encoding ascii
$pidValue = $proc.Id

# 7. wait for healthz over TLS
$ready = $false
$probeScript = Join-Path $Lab 'health-probe.mjs'
for ($i = 0; $i -lt 120; $i++) {
  if ($proc.HasExited) { break }
  $probeOut = & node $probeScript "$GovPort" 2>$null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Milliseconds 500
}
if (-not $ready) {
  Write-Host '--- governance stdout ---'; Get-Content $stdout -ErrorAction SilentlyContinue | Select-Object -Last 40
  Write-Host '--- governance stderr ---'; Get-Content $stderr -ErrorAction SilentlyContinue | Select-Object -Last 40
  throw "governance did not become ready (pid=$pidValue)"
}

$envInfo = [ordered]@{
  generatedAt = (Get-Date).ToUniversalTime().ToString('o')
  commit = (git -C $Root rev-parse HEAD).Trim()
  branch = (git -C $Root branch --show-current).Trim()
  baseUrl = "https://127.0.0.1:$GovPort"
  governancePid = $pidValue
  pgContainer = $Container
  pgPort = $PgPort
  dbUrl = $dbUrl
  jwtSecret = $jwtSecret
  servicePrincipalFingerprint = $secFp
  certsDir = $Certs
  logsDir = $Logs
  authDisabled = 'false'
  pepMode = 'shadow'
  secApprovalWithdrawEnabled = 'true'
}
$envInfo | ConvertTo-Json | Out-File (Join-Path $Runtime 'lab-env.json') -Encoding utf8
# The evidence copy is sanitized BEFORE writing: never persist the LAB JWT secret
# or the database password into the repository.
$redacted = [ordered]@{}
foreach ($key in $envInfo.Keys) { $redacted[$key] = $envInfo[$key] }
$redacted.jwtSecret = '<redacted: LAB runtime only>'
$redacted.dbUrl = "postgres://mfg:<redacted>@127.0.0.1:$PgPort/mfg_r105"
$redacted.certsDir = '<LAB temp dir; not committed>'
$redacted.Remove('logsDir')
$redacted.Remove('governancePid')
$redacted | ConvertTo-Json | Out-File (Join-Path (Join-Path $Lab '..\evidence') 'lab-env.json') -Encoding utf8
Step "ready: governance pid=$pidValue base=$($envInfo.baseUrl) pg=$PgPort"
