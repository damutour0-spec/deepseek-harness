<#
EAAGP node package verifier wrapper (P1-8b). ASCII only (Windows PowerShell 5.1 safe).

  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\verify-node-pkg.ps1 -Zip deploy\dist\eaagp-node-pkg-1.0.0.zip
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\verify-node-pkg.ps1 -Zip <zip> -Json

Checks the manifest, per-file sha256, payload digest, credential-free content and the
deterministic archive metadata. Also compares the sibling .manifest.json when present.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Zip,
  [string]$Manifest = '',
  [switch]$Json,
  [string]$NodeExe = ''
)

$ErrorActionPreference = 'Stop'

function Resolve-Node([string]$explicit) {
  if ($explicit) {
    if (-not (Test-Path -LiteralPath $explicit)) { throw "node executable not found: $explicit" }
    return $explicit
  }
  $candidates = @('C:\Program Files\nodejs\node.exe')
  $cmd = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { $candidates += $cmd.Source }
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
  }
  throw "node executable not found; pass -NodeExe <path>"
}

$node = Resolve-Node $NodeExe
$script = Join-Path $PSScriptRoot 'pkg\verify-node-pkg.mjs'
if (-not (Test-Path -LiteralPath $script)) { throw "verifier not found: $script" }

$nodeArgs = @($script, $Zip)
if ($Manifest) { $nodeArgs += @('--manifest', $Manifest) }
if ($Json) { $nodeArgs += '--json' }

& $node @nodeArgs
exit $LASTEXITCODE
