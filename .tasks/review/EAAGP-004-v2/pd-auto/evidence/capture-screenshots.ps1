# Capture AUTO v3 screenshots (Windows + Chrome/Edge headless).
# Scope: dispatch queue / scheduler health / G3 modals / embedded components / states.
# Outputs: ../assets/*.png and screenshot-manifest.csv (size/SHA256/capturedAt).
# ASCII-only on purpose, so Windows PowerShell 5.1 parses it under any code page.

$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..\..\..\..").Path
$chromeCandidates = @(
  "C:\Program Files\Google\Chrome\Application\chrome.exe",
  "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
  "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
)
$chrome = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { throw "Chrome/Edge not found; cannot capture screenshots." }

$pdDir = Resolve-Path "$PSScriptRoot\.."
$protoPath = Join-Path $pdDir "prototype\auto-console.html"
$assetDir = Join-Path $pdDir "assets"
$profileRoot = Join-Path $root ".tmp\chrome-auto-v3"
New-Item -ItemType Directory -Force -Path $assetDir, $profileRoot | Out-Null
Get-ChildItem -Path $assetDir -Filter *.png -File | Remove-Item -Force

$urlPath = ([uri]::EscapeUriString("file:///" + ($protoPath -replace '\\','/'))).Replace('%3F','?').Replace('%3D','=')
$shots = @(
  @{ n="01-dispatch-queue";                 s="dispatch-queue" },
  @{ n="02-dispatch-queue-queued";           s="queue-queued" },
  @{ n="03-dispatch-queue-rejected";         s="queue-errors" },
  @{ n="04-dispatch-queue-deadletter";       s="queue-deadletter" },
  @{ n="05-dispatch-detail-decision";        s="dispatch-drawer" },
  @{ n="06-dispatch-detail-queued";          s="dispatch-drawer-queued" },
  @{ n="07-modal-cancel";                    s="modal-cancel" },
  @{ n="08-modal-retry";                     s="modal-retry" },
  @{ n="09-modal-replay";                    s="modal-replay" },
  @{ n="10-scheduler-health";                s="scheduler-health" },
  @{ n="11-scheduler-health-cross-sub";      s="scheduler-scroll" },
  @{ n="12-scheduler-health-degraded";       s="scheduler-degraded" },
  @{ n="13-component-run-dispatch-card";     s="component-run-card" },
  @{ n="14-component-subscription-subarea";  s="component-subarea" },
  @{ n="15-state-empty";                     s="state-empty" },
  @{ n="16-state-loading";                   s="state-loading" },
  @{ n="17-state-error";                     s="state-error" },
  @{ n="18-state-denied";                    s="state-denied" },
  @{ n="19-state-partial";                   s="state-partial" },
  @{ n="20-state-stale";                     s="state-stale" },
  @{ n="21-state-unknown-down";              s="state-unknown" },
  @{ n="22-state-capability";                s="state-capability" },
  @{ n="23-selftest";                        s="selftest" }
)

$manifest = @()
$i = 0
foreach ($shot in $shots) {
  $i++
  $out = Join-Path $assetDir ($shot.n + ".png")
  $profile = Join-Path $profileRoot ("p" + $i)
  New-Item -ItemType Directory -Force -Path $profile | Out-Null
  $target = "$urlPath`?shot=$($shot.s)"
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  & $chrome --headless=new --disable-gpu --no-first-run --hide-scrollbars --window-size=1440,900 --force-device-scale-factor=1 --virtual-time-budget=3500 --user-data-dir="$profile" --screenshot="$out" $target 2>$null | Out-Null
  $ErrorActionPreference = $prevEap
  if (-not (Test-Path $out)) { throw "Screenshot failed: $($shot.n) ($target)" }
  $f = Get-Item $out
  $hash = (Get-FileHash -Algorithm SHA256 -Path $out).Hash.ToLower()
  $manifest += [pscustomobject]@{
    file = ($shot.n + ".png"); shot = $shot.s; width = 1440; height = 900;
    bytes = $f.Length; sha256 = $hash; capturedAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssK");
    source = "prototype/auto-console.html?shot=$($shot.s)"; note = "demo data rendering; not backend or acceptance evidence"
  }
  Write-Output ("[{0}/{1}] {2} ({3} bytes)" -f $i, $shots.Count, $shot.n, $f.Length)
}
$manifest | Export-Csv -Path (Join-Path $PSScriptRoot "screenshot-manifest.csv") -NoTypeInformation -Encoding UTF8
Write-Output ("DONE {0} screenshots -> {1}" -f $manifest.Count, $assetDir)
