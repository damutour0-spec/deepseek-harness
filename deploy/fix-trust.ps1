# Fix node-agent session-manifest trust key (correct keyId = sha256(publicKey) prefix).
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-agent\fix-trust.ps1
$ErrorActionPreference = 'Stop'

$cfg = 'C:\eaagp\node-agent\config.env'
$newLine = 'SESSION_TRUSTED_PUBLIC_KEYS=[{"keyId": "key.d0ceda756c995466", "publicKey": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA8UH1WOKOdyaFmEu8bTPiUh9HB5TN5gxLqR9FkDie+cE=\n-----END PUBLIC KEY-----\n"}]'

Write-Host '--- [1/3] stop running node-agent processes ---'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*node-agent*' } |
  ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop; Write-Host "killed PID $($_.ProcessId)" }
    catch { Write-Host "could not kill PID $($_.ProcessId): $($_.Exception.Message)" }
  }

Write-Host '--- [2/3] rewrite SESSION_TRUSTED_PUBLIC_KEYS (drop old line, write UTF8 no BOM) ---'
if (-not (Test-Path $cfg)) { throw "config.env not found: $cfg" }
$existing = @(Get-Content -LiteralPath $cfg -Encoding UTF8)
$kept = @($existing | Where-Object { $_ -notmatch '^SESSION_TRUSTED_PUBLIC_KEYS=' })
$txt = $kept + $newLine
[System.IO.File]::WriteAllLines($cfg, $txt, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '--- [3/3] verify ---'
$trust = @(Get-Content -LiteralPath $cfg -Encoding UTF8 | Where-Object { $_ -match '^SESSION_TRUSTED_PUBLIC_KEYS=' })
if ($trust.Count -ne 1) { throw "expected exactly 1 SESSION_TRUSTED_PUBLIC_KEYS line, found $($trust.Count)" }
if ($trust[0] -notmatch 'key\.d0ceda756c995466') { throw 'keyId mismatch after rewrite' }
Write-Host 'OK: exactly one trust line, keyId = key.d0ceda756c995466'
Write-Host ''
Write-Host 'Next: open a NEW PowerShell window and run:'
Write-Host '  cd C:\eaagp\node-agent'
Write-Host '  node node-agent.mjs *> agent.log'
