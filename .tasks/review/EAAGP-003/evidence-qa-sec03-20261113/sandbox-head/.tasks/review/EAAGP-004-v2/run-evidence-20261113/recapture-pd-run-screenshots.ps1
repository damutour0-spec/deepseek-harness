# PD-RUN-01 截图重拍（2026-11-13，RUN 模块执行；仅评审证据，不覆盖旧图）
# 输出：pd-run/assets/recapture-20261113/*.png + SHA256SUMS.txt + recapture-manifest.json + selftest-dom.html
$ErrorActionPreference = 'Stop'
$repo = 'E:\work\deepseek harness'
$pdrun = Join-Path $repo '.tasks\review\EAAGP-004-v2\pd-run'
$outDir = Join-Path $pdrun 'assets\recapture-20261113'
if (Test-Path $outDir) { throw "exists: $outDir" }
New-Item -ItemType Directory -Path $outDir | Out-Null
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$base = 'file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/pd-run/prototype/index.html'
$shots = @(
 @('01-run-monitor-running','shot=run-monitor'), @('02-run-monitor-review','shot=run-monitor-review'),
 @('03-run-monitor-failed','shot=run-monitor-failed'), @('04-run-monitor-terminating','shot=run-monitor-terminating'),
 @('05-run-monitor-terminated','shot=run-monitor-terminated'), @('06-run-monitor-dispatch','shot=run-monitor-dispatch'),
 @('07-run-detail-running','shot=run-detail'), @('08-run-detail-session-lease','shot=run-detail-session-lease'),
 @('09-run-detail-dispatch','shot=run-detail-dispatch'), @('10-run-detail-output','shot=run-detail-output'),
 @('11-run-detail-review','shot=run-detail-review'), @('12-run-detail-terminating','shot=run-detail-terminating'),
 @('13-run-detail-partial','shot=run-detail-partial'), @('14-run-detail-grace-uncertain','shot=run-detail-grace-uncertain'),
 @('15-run-detail-uncertain','shot=run-detail-uncertain'), @('16-run-detail-rejected','shot=run-detail-rejected'),
 @('17-run-detail-completed','shot=run-detail-completed'), @('18-terminate-confirm','shot=terminate-confirm'),
 @('19-review-queue','shot=review-queue'), @('20-review-queue-escalated','shot=review-queue-escalated'),
 @('21-review-queue-cancelled','shot=review-queue-cancelled'), @('22-review-detail','shot=review-detail'),
 @('23-review-detail-escalated','shot=review-detail-escalated'), @('24-review-detail-cancelled','shot=review-detail-cancelled'),
 @('25-review-detail-conflict','shot=state-conflict'), @('26-terminations','shot=terminations'),
 @('27-termination-detail','shot=termination-detail'), @('28-termination-grace-uncertain','shot=termination-grace-uncertain'),
 @('29-termination-uncertain','shot=termination-uncertain'), @('30-state-empty','shot=state-empty'),
 @('31-state-loading','shot=state-loading'), @('32-state-error','shot=state-error'),
 @('33-state-denied','shot=state-denied'), @('34-state-unknown','shot=state-unknown'),
 @('35-selftest','selftest=1')
)
$rows = @()
foreach ($s in $shots) {
  $tmp = Join-Path $env:TEMP ("pdrun-" + $s[0] + ".png")
  if (Test-Path $tmp) { Remove-Item $tmp }
  $ud = Join-Path $env:TEMP ("edge-pdrun-" + [guid]::NewGuid().ToString('N'))
  $url = "${base}?$($s[1])&panel=0"
  $p = Start-Process -FilePath $edge -ArgumentList @('--headless=new','--disable-gpu','--no-first-run','--hide-scrollbars',"--user-data-dir=$ud",'--window-size=1440,960','--virtual-time-budget=2500',"--screenshot=$tmp","`"$url`"") -Wait -PassThru -WindowStyle Hidden
  Start-Sleep -Milliseconds 600
  $dest = Join-Path $outDir ($s[0] + '.png')
  if (Test-Path $tmp) { Copy-Item $tmp $dest; Remove-Item $tmp }
  Remove-Item $ud -Recurse -Force -ErrorAction SilentlyContinue
  $new = if (Test-Path $dest) { (Get-FileHash $dest -Algorithm SHA256).Hash.ToLower() } else { $null }
  $oldPath = Join-Path $pdrun ("assets\" + $s[0] + '.png')
  $old = if (Test-Path $oldPath) { (Get-FileHash $oldPath -Algorithm SHA256).Hash.ToLower() } else { $null }
  $rows += [ordered]@{ file = $s[0] + '.png'; url = "?$($s[1])&panel=0"; exitCode = $p.ExitCode; bytes = $(if ($new) { (Get-Item $dest).Length } else { 0 }); sha256 = $new; oldSha256 = $old; oldMtime = $(if ($old) { (Get-Item $oldPath).LastWriteTime.ToString('yyyy-MM-ddTHH:mm:sszzz') } else { $null }); identicalToOld = ($new -and $new -eq $old) }
  Write-Output ("{0} exit={1} bytes={2} identical={3}" -f $s[0], $p.ExitCode, $rows[-1].bytes, $rows[-1].identicalToOld)
}
# 原型自检 DOM（24/24 期望）
$ud = Join-Path $env:TEMP ("edge-pdrun-" + [guid]::NewGuid().ToString('N'))
$dom = & $edge --headless=new --disable-gpu --no-first-run "--user-data-dir=$ud" --virtual-time-budget=2500 --dump-dom "${base}?selftest=1&panel=0" 2>$null | Out-String
Remove-Item $ud -Recurse -Force -ErrorAction SilentlyContinue
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText((Join-Path $outDir 'selftest-dom.html'), $dom.Replace("`r`n","`n"), $utf8)
$m = [regex]::Match($dom, 'SELFTEST_RESULT\s*(\d+)\s*/\s*(\d+)')
$selftest = if ($m.Success) { "$($m.Groups[1].Value)/$($m.Groups[2].Value)" } else { 'NOT_FOUND' }
Write-Output "SELFTEST_RESULT $selftest"
$sums = ($rows | Where-Object { $_.sha256 } | ForEach-Object { "$($_.sha256)  $($_.file)" }) -join "`n"
[IO.File]::WriteAllText((Join-Path $outDir 'SHA256SUMS.txt'), $sums + "`n", $utf8)
$manifest = [ordered]@{
  capturedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'); capturedBy = 'RUN 模块（Grok Bot 执行者）'; card = 'TC-PD-RUN-01'
  browser = $edge; browserVersion = (Get-Item $edge).VersionInfo.ProductVersion; window = '1440x960'
  prototype = '.tasks/review/EAAGP-004-v2/pd-run/prototype/index.html'
  prototypeSha256 = (Get-FileHash (Join-Path $pdrun 'prototype\index.html') -Algorithm SHA256).Hash.ToLower()
  prototypeMtime = (Get-Item (Join-Path $pdrun 'prototype\index.html')).LastWriteTime.ToString('yyyy-MM-ddTHH:mm:sszzz')
  selftest = $selftest; dataNature = 'PROTOTYPE DATA（不代表后端事实）'; shots = $rows
}
[IO.File]::WriteAllText((Join-Path $outDir 'recapture-manifest.json'), ($manifest | ConvertTo-Json -Depth 5).Replace("`r`n","`n") + "`n", $utf8)
Write-Output "DONE $($rows.Count) shots"