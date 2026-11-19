# EAAGP 一键部署：本机构建 → 同步服务器 → 重启 → 验证
# 用法：pwsh -File deploy/deploy.ps1
# 目标：https://eaagp.lcetron.com:4433/

param(
    [switch]$SkipBuild,
    [switch]$SkipGovernance
)

$ErrorActionPreference = 'Continue'
$ROOT = Split-Path -Parent $PSScriptRoot
if (-not $ROOT) { $ROOT = (Get-Location).Path }
$KEY = "$env:USERPROFILE\.ssh\eaagp_deploy"
$Server = 'cocomao@10.0.6.185'
$SSH_OPTS = @('-i', $KEY, '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null')

function Run-Ssh($cmd) { & ssh @SSH_OPTS $Server $cmd 2>&1 }
function Run-Scp($src, $dst) { & scp -i $KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null $src "${Server}:${dst}" 2>&1 }

Write-Host '=== 1/5 构建管理台 ===' -ForegroundColor Cyan
if (-not $SkipBuild) {
    Push-Location "$ROOT\console"
    & "C:\Program Files\nodejs\npm.cmd" run build
    if ($LASTEXITCODE -ne 0) { throw 'console build 失败' }
    Pop-Location
}

Write-Host '=== 2/5 同步管理台 dist ===' -ForegroundColor Cyan
$distTar = "$env:TEMP\eaagp-dist.tar.gz"
tar -czf $distTar -C "$ROOT\console\dist" .
Run-Scp $distTar '/tmp/eaagp-dist.tar.gz' | Out-Null
Run-Ssh "mkdir -p /opt/eaagp/console/dist && cd /opt/eaagp/console/dist && tar -xzf /tmp/eaagp-dist.tar.gz && echo DIST_SYNCED && ls assets/*.js | tail -1" | Select-Object -Last 3

Write-Host '=== 3/5 同步 governance src ===' -ForegroundColor Cyan
if (-not $SkipGovernance) {
    $tar = "$env:TEMP\eaagp-gov-src.tar.gz"
    tar -czf $tar -C "$ROOT\governance" src db
    Run-Scp $tar '/tmp/eaagp-gov-src.tar.gz' | Out-Null
    Run-Ssh "cd /opt/eaagp/governance && tar -xzf /tmp/eaagp-gov-src.tar.gz && echo GOV_SRC_SYNCED" | Select-Object -Last 2
}

Write-Host '=== 4/5 重建 governance + 保留 WW_verify ===' -ForegroundColor Cyan
$rebuild = if ($SkipGovernance) { '' } else { 'docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build governance 2>&1 | tail -3; sleep 10;' }
Run-Ssh "cd /opt/eaagp/deploy; echo \"$env:EAAGP_SUDO_PW\" | sudo -S cp /tmp/WW.txt /opt/eaagp/console/dist/WW_verify_8mUX4AvVtGYmz5pg.txt 2>/dev/null || true; $rebuild curl -s -o /dev/null -w 'healthz=%{http_code}\n' --max-time 10 https://eaagp.lcetron.com:4433/healthz" | Select-Object -Last 6

Write-Host '=== 5/5 验证 ===' -ForegroundColor Cyan
$code = (curl.exe -s -o NUL -w "%{http_code}" --max-time 10 https://eaagp.lcetron.com:4433/healthz)
Write-Host "服务器 healthz = $code"
if ($code -ne '200') { Write-Host '部署后 healthz 非 200，请检查！' -ForegroundColor Red; exit 1 }
Write-Host '部署完成 ✅ 测试地址：https://eaagp.lcetron.com:4433/' -ForegroundColor Green
