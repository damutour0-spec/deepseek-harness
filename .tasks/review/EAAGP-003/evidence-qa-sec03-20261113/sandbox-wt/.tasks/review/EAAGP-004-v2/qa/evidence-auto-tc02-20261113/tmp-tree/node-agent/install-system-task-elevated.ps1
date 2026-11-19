$ErrorActionPreference = 'Stop'
$installer = Join-Path $PSScriptRoot 'install-system-task.cmd'
$log = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\.runtime')).Path 'system-task-install.log'
$command = '""{0}" > "{1}" 2>&1"' -f $installer, $log
$process = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $command -Verb RunAs -Wait -PassThru
if ($process.ExitCode -ne 0) {
  if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log }
  throw "Elevated SYSTEM task registration failed with exit code $($process.ExitCode)"
}
Get-Content -LiteralPath $log
