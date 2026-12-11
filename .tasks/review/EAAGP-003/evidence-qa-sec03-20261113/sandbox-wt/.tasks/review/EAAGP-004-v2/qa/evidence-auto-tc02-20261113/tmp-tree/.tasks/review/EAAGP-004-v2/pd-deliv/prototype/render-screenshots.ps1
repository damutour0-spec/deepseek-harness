# DELIV 原型截图渲染脚本（仅用于评审截图证据，不参与产品实现）
# 运行：pwsh -NoProfile -File .\render-screenshots.ps1
# 输出：../assets/*.png + ../evidence/screenshot-hashes.json
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot          # .tasks/review/EAAGP-004-v2/pd-deliv
$html = Join-Path $root 'prototype\deliv-prototype.html'
$assets = Join-Path $root 'assets'
$evidence = Join-Path $root 'evidence'
New-Item -ItemType Directory -Force -Path $assets, $evidence | Out-Null

$browser = @(
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Google\Chrome\Application\chrome.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'No Edge/Chrome found' }

$uri = 'file:///' + ($html -replace '\\', '/' -replace ' ', '%20')
$shots = @(
  @('dv-01', '01-manifest-verify.png', 'DV-01 会话准备 / Manifest 校验'),
  @('dv-02', '02-loading.png', 'DV-02 类型化装载清单（强制/可选）'),
  @('dv-03', '03-load-failed.png', 'DV-03 装载失败（强制项 fail-closed）'),
  @('dv-04', '04-degraded.png', 'DV-04 可选降级 DEGRADED_READY（DD-31）'),
  @('dv-05', '05-ready-evidence.png', 'DV-05 Ready 证据与 EAAGP 校验'),
  @('dv-05b', '05b-ready-evidence-invalid.png', 'DV-05b Ready 证据被拒绝'),
  @('dv-06', '06-session.png', 'DV-06 DSH 会话（固定版本/工具子集/数据范围）'),
  @('dv-07', '07-terminated.png', 'DV-07 立即终止（TERMINATED partial）'),
  @('dv-08', '08-offline-halted.png', 'DV-08 离线挂起（OFFLINE_HALTED）'),
  @('dv-09', '09-manifest-superseded.png', 'DV-09 Manifest 被取代（SM_SUPERSEDED）'),
  @('a1', '10-admin-session-evidence.png', 'A1 会话证据 P22'),
  @('a2', '11-admin-load-diagnosis.png', 'A2 装载失败诊断'),
  @('a3', '12-admin-release-manifest.png', 'A3 ReleaseManifest 详情'),
  @('a4', '13-admin-lease-monitor.png', 'A4 SessionLease 监控'),
  @('selftest', '14-selftest.png', '自检（原型逻辑，不是验收证据）')
)

$rows = @()
$startedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
foreach ($s in $shots) {
  $out = Join-Path $assets $s[1]
  if (Test-Path $out) { Remove-Item $out -Force }
  $url = $uri + '?shot=' + $s[0] + '&shots=1'
  $args = @('--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1440,900',
    "--screenshot=$out", $url)
  & $browser @args 2>&1 | Out-Null
  if (-not (Test-Path $out)) { throw "screenshot failed: $($s[1])" }
  $f = Get-Item $out
  $hash = (Get-FileHash -Algorithm SHA256 -Path $out).Hash.ToLower()
  $rows += [pscustomobject]@{
    file = $s[1]; page = $s[0]; pageName = $s[2]; width = 1440; height = 900;
    bytes = $f.Length; sha256 = $hash; url = ('?shot=' + $s[0] + '&shots=1'); renderedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
  }
  Write-Output ("OK {0} {1} bytes" -f $s[1], $f.Length)
}

# 自检 DOM（文本证据：PASS 数量）
$selftestOut = Join-Path $evidence 'selftest-dom.html'
& $browser @('--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--dump-dom', ($uri + '?selftest=1')) 2>&1 | Set-Content -Path $selftestOut -Encoding UTF8

[pscustomobject]@{
  generator = $browser
  renderedStartedAt = $startedAt
  renderedFinishedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
  viewport = '1440x900'
  prototype = 'prototype/deliv-prototype.html'
  note = 'Screenshots are prototype renders with PROTOTYPE demo data; not backend/acceptance evidence.'
  shots = $rows
} | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $evidence 'screenshot-hashes.json') -Encoding UTF8

Write-Output 'DONE'
