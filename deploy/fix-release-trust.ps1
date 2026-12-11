# Add release-signing trust key to node-agent config.env, then stop the agent.
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-agent\fix-release-trust.ps1
$ErrorActionPreference = 'Stop'

$cfg = 'C:\eaagp\node-agent\config.env'
$newLine = 'RELEASE_TRUSTED_PUBLIC_KEYS=[{"keyId":"key.00b0ae8b8f0946d0","publicKey":"-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAEwjdAeNT/SOZTsxiyTbRTro3bjJ0+acH6k9NfaDs43M=\n-----END PUBLIC KEY-----"}]'

Write-Host '--- [1/3] stop running node-agent processes ---'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*node-agent*' } |
  ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop; Write-Host "killed PID $($_.ProcessId)" }
    catch { Write-Host "could not kill PID $($_.ProcessId): $($_.Exception.Message)" }
  }

Write-Host '--- [2/3] rewrite RELEASE_TRUSTED_PUBLIC_KEYS (drop old line, UTF8 no BOM) ---'
if (-not (Test-Path $cfg)) { throw "config.env not found: $cfg" }
$existing = @(Get-Content -LiteralPath $cfg -Encoding UTF8)
$kept = @($existing | Where-Object { $_ -notmatch '^RELEASE_TRUSTED_PUBLIC_KEYS=' })
$txt = $kept + $newLine
[System.IO.File]::WriteAllLines($cfg, $txt, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '--- [3/3] verify ---'
$trust = @(Get-Content -LiteralPath $cfg -Encoding UTF8 | Where-Object { $_ -match '^RELEASE_TRUSTED_PUBLIC_KEYS=' })
if ($trust.Count -ne 1) { throw "expected exactly 1 RELEASE_TRUSTED_PUBLIC_KEYS line, found $($trust.Count)" }
if ($trust[0] -notmatch 'key\.00b0ae8b8f0946d0') { throw 'keyId mismatch after rewrite' }
Write-Host 'OK: exactly one release trust line, keyId = key.00b0ae8b8f0946d0'
Write-Host ''
Write-Host 'Next: open a NEW PowerShell window and run:'
Write-Host '  cd C:\eaagp\node-agent'
Write-Host '  node node-agent.mjs *> agent.log'
