# EAAGP E3 Windows DSH 节点自动部署脚本
# 用法（在那台 Windows 节点上以管理员运行）：
#   .\setup-windows-node.ps1 -ControlPlane "https://eaagp.lcetron.com:4433" -NodeId "node.win.1" -InstanceId "dsh.win.1" -EnrollmentToken "<token>"
# 也可由 Lead 远程执行（需 RDP/WinRM/SSH）

param(
    [string]$ControlPlane = "https://eaagp.lcetron.com:4433",
    [string]$NodeId = "node.win.1",
    [string]$InstanceId = "dsh.win.1",
    [string]$EnrollmentToken = "",
    [string]$InstallRoot = "C:\eaagp"
)

$ErrorActionPreference = 'Continue'

Write-Host '=== 1/6 检查 Node.js ===' -ForegroundColor Cyan
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host '未找到 Node.js，尝试 winget 安装...' -ForegroundColor Yellow
    winget install OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
    $env:PATH = [Environment]::GetEnvironmentVariable('PATH','Machine') + ';' + [Environment]::GetEnvironmentVariable('PATH','User')
}
Write-Host "node: $(& node --version 2>&1)"
Write-Host "npm : $(& npm --version 2>&1)"

Write-Host '=== 2/6 检查 DSH ===' -ForegroundColor Cyan
$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if ($dsh) { Write-Host "dsh: $(& dsh --version 2>&1)" } else { Write-Host '未找到 dsh，请先安装 DSH 0.2.2-rc.1' -ForegroundColor Yellow }

Write-Host '=== 3/6 连通性 ===' -ForegroundColor Cyan
try {
    $r = Invoke-WebRequest -Uri "$ControlPlane/healthz" -TimeoutSec 10 -UseBasicParsing
    Write-Host "healthz = $($r.StatusCode)"
} catch { Write-Host "healthz 失败: $($_.Exception.Message)" -ForegroundColor Red }

Write-Host '=== 4/6 准备目录 ===' -ForegroundColor Cyan
$agentDir = Join-Path $InstallRoot 'node-agent'
New-Item -ItemType Directory -Force -Path $agentDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstallRoot 'logs') | Out-Null
Write-Host "agentDir = $agentDir"
Write-Host '（把 repo 的 node-agent/* 复制到该目录后继续）'

Write-Host '=== 5/6 写 .env ===' -ForegroundColor Cyan
$envFile = Join-Path $agentDir '.env'
@"
DEPLOYMENT_ENV=production
CONTROL_PLANE=$ControlPlane
NODE_ID=$NodeId
INSTANCE_ID=$InstanceId
ENROLLMENT_TOKEN=$EnrollmentToken
DSH_RUNTIME_VERSION=0.2.2-rc.1
SESSION_PROTOCOL_ENABLED=true
HEARTBEAT_MS=15000
POLL_MS=5000
MAX_CONCURRENT_TASKS=8
"@ | Set-Content -Path $envFile -Encoding UTF8
Write-Host ".env 已写: $envFile"

Write-Host '=== 6/6 启动 node-agent ===' -ForegroundColor Cyan
if (Test-Path (Join-Path $agentDir 'node-agent.mjs')) {
    Push-Location $agentDir
    Start-Process -FilePath "node" -ArgumentList "node-agent.mjs" -WorkingDirectory $agentDir -RedirectStandardOutput (Join-Path $InstallRoot 'logs\node-agent.out.log') -RedirectStandardError (Join-Path $InstallRoot 'logs\node-agent.err.log') -NoNewWindow
    Pop-Location
    Write-Host 'node-agent 已启动（后台），日志: ' + (Join-Path $InstallRoot 'logs')
} else {
    Write-Host 'node-agent.mjs 不存在，先复制代码' -ForegroundColor Yellow
}
