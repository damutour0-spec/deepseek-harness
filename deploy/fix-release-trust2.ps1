# Trust the release signing key on BOTH config paths (env line + JSON file), then stop the agent.
# The node prefers release-trusted-public-keys.json over the env var, so both must agree.
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-agent\fix-release-trust2.ps1
$ErrorActionPreference = 'Stop'

$root = 'C:\eaagp\node-agent'
$cfg  = Join-Path $root 'config.env'
$keysFile = Join-Path $root 'release-trusted-public-keys.json'

# NOTE: single-quoted here-string keeps \n literal, which is what JSON needs.
$jsonText = '[{"keyId":"key.00b0ae8b8f0946d0","publicKey":"-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAEwjdAeNT/SOZTsxiyTbRTro3bjJ0+acH6k9NfaDs43M=\n-----END PUBLIC KEY-----"}]'
$envLine  = 'RELEASE_TRUSTED_PUBLIC_KEYS=' + $jsonText

Write-Host '--- [1/4] stop running node-agent processes ---'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*node-agent*' } |
  ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop; Write-Host "killed PID $($_.ProcessId)" }
    catch { Write-Host "could not kill PID $($_.ProcessId): $($_.Exception.Message)" }
  }

Write-Host '--- [2/4] write release-trusted-public-keys.json (file has precedence) ---'
if (Test-Path $keysFile) {
  Copy-Item -LiteralPath $keysFile -Destination "$keysFile.bak" -Force
  Write-Host '  backed up existing file to release-trusted-public-keys.json.bak'
}
[System.IO.File]::WriteAllText($keysFile, $jsonText, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '--- [3/4] rewrite RELEASE_TRUSTED_PUBLIC_KEYS in config.env ---'
if (-not (Test-Path $cfg)) { throw "config.env not found: $cfg" }
$kept = @(Get-Content -LiteralPath $cfg -Encoding UTF8 | Where-Object { $_ -notmatch '^RELEASE_TRUSTED_PUBLIC_KEYS=' })
$txt = $kept + $envLine
[System.IO.File]::WriteAllLines($cfg, $txt, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '--- [4/4] verify ---'
$parsed = Get-Content -LiteralPath $keysFile -Raw -Encoding UTF8 | ConvertFrom-Json
if ($parsed[0].keyId -ne 'key.00b0ae8b8f0946d0') { throw 'file keyId mismatch' }
if ($parsed[0].publicKey -notmatch 'BEGIN PUBLIC KEY') { throw 'file publicKey malformed' }
$trust = @(Get-Content -LiteralPath $cfg -Encoding UTF8 | Where-Object { $_ -match '^RELEASE_TRUSTED_PUBLIC_KEYS=' })
if ($trust.Count -ne 1) { throw "expected exactly 1 env line, found $($trust.Count)" }
Write-Host 'OK: json file + config.env both trust key.00b0ae8b8f0946d0'
Write-Host ''
Write-Host 'Next: open a NEW PowerShell window and run:'
Write-Host '  cd C:\eaagp\node-agent'
Write-Host '  node node-agent.mjs *> agent.log'
