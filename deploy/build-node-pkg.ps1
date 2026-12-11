<#
EAAGP node package builder wrapper (P1-8b). ASCII only (Windows PowerShell 5.1 safe).

Build a reproducible, credential-free node package:
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\build-node-pkg.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\build-node-pkg.ps1 -Version 1.0.0-20261126 -OutDir deploy\dist

Outputs (gitignored): deploy\dist\eaagp-node-pkg-<version>.zip
                      deploy\dist\eaagp-node-pkg-<version>.manifest.json
                      deploy\dist\eaagp-node-pkg-<version>.sha256

The same inputs always produce the same archive bytes. No network, no credentials.
#>
[CmdletBinding()]
param(
  [string]$Version = '',
  [string]$OutDir = 'deploy/dist',
  [switch]$IncludeTests,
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
$script = Join-Path $PSScriptRoot 'pkg\build-node-pkg.mjs'
if (-not (Test-Path -LiteralPath $script)) { throw "builder not found: $script" }

$nodeArgs = @($script)
if ($Version) { $nodeArgs += @('--version', $Version) }
if ($OutDir) { $nodeArgs += @('--out-dir', $OutDir) }
if ($IncludeTests) { $nodeArgs += '--include-tests' }
if ($Json) { $nodeArgs += '--json' }

& $node @nodeArgs
exit $LASTEXITCODE
