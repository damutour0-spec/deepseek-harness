# 重新生成 FLT 模块截图（设计证据工具，不是生产代码）
# 用法：在仓库根目录执行
#   powershell -NoProfile -ExecutionPolicy Bypass -File .tasks/review/EAAGP-004-v2/pd-flt/prototype/render-screenshots.ps1
# 前置：Microsoft Edge（Windows 默认安装路径）。输出到 ../assets/。
$ErrorActionPreference = 'Continue'
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edge)) { $edge = "C:\Program Files\Microsoft\Edge\Application\msedge.exe" }
if (-not (Test-Path $edge)) { throw "未找到 Microsoft Edge：$edge" }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$html = (Resolve-Path (Join-Path $here "flt-prototype.html")).Path
$uri = ([System.Uri]$html).AbsoluteUri
$assets = (Resolve-Path (Join-Path $here "..\assets")).Path
$profile = Join-Path $env:TEMP "eaagp-flt-profile"
New-Item -ItemType Directory -Force -Path $profile | Out-Null

$shots = @(
  '01-pools','02-pools-empty','03-pools-loading','04-pool-detail','05-pool-detail-draining',
  '06-pool-members','07-pool-members-excluded','08-pool-wizard','09-pool-preview',
  '10-resources','11-resources-gate-empty','12-resource-detail','13-resource-attestation-expired',
  '14-resource-unreachable','15-register-step1','16-register-challenge-error','17-lifecycle',
  '18-lifecycle-revoke-confirm','19-health','20-health-no-capacity','21-gate-denied-events',
  '22-denied-403','23-error','24-selftest','25-resource-compliance','26-resource-tool-events'
)
$ok = 0
foreach ($shot in $shots) {
  $out = Join-Path $assets "$shot.png"
  if (Test-Path $out) { Remove-Item $out -Force -ErrorAction SilentlyContinue }
  $url = $uri + '?shot=' + $shot
  & $edge --headless=new --disable-gpu --hide-scrollbars --no-first-run --disable-extensions --disable-sync `
    --window-size=1440,900 --force-device-scale-factor=1 --virtual-time-budget=2500 `
    --user-data-dir="$profile" --screenshot="$out" $url 2>$null | Out-Null
  $deadline = (Get-Date).AddSeconds(15)
  while (!(Test-Path $out) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
  if (Test-Path $out) { $ok++; Write-Host ("OK   {0}" -f $shot) } else { Write-Host ("MISS {0}" -f $shot) }
}
Write-Host ("`nRendered {0}/{1} screenshots to {2}" -f $ok, $shots.Count, $assets)
if ($ok -ne $shots.Count) { exit 2 }
