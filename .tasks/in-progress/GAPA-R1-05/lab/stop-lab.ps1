# Tear down the GAPA-R1-05 LAB: stop only the process/container created by start-lab.ps1.
param([switch]$Keep)
$ErrorActionPreference = 'Continue'
$Runtime = Join-Path $env:TEMP 'r105-lab'
$pidFile = Join-Path $Runtime 'governance.pid'
if (-not $Keep -and (Test-Path $pidFile)) {
  $gpid = (Get-Content $pidFile -Raw).Trim()
  if ($gpid) {
    Write-Host "[lab] stopping governance pid $gpid"
    Stop-Process -Id ([int]$gpid) -Force -ErrorAction SilentlyContinue
  }
}
$envInfo = Join-Path $Runtime 'lab-env.json'
$container = 'r105-lab-pg'
if (Test-Path $envInfo) {
  try { $container = (Get-Content $envInfo -Raw | ConvertFrom-Json).pgContainer } catch { }
}
if (-not $Keep) {
  Write-Host "[lab] removing container $container"
  docker rm -f $container *> $null
  Remove-Item (Join-Path $Runtime 'governance.pid') -Force -ErrorAction SilentlyContinue
}
# Verify no lab process/container remains
Write-Host "[lab] remaining lab containers:"
docker ps -a --format '{{.Names}} {{.Status}}' | Select-String 'r105-lab' 
Write-Host '[lab] cleanup done'
