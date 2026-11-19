param(
  [Parameter(Mandatory=$true)][string]$LogFile,
  [Parameter(Mandatory=$true)][string]$WorkDir,
  [Parameter(Mandatory=$true)][string]$FileName,
  [Parameter(Mandatory=$true)][string[]]$ArgumentList
)
$ErrorActionPreference = "Stop"
chcp 65001 | Out-Null
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$utf8 = New-Object System.Text.UTF8Encoding $false
$start = Get-Date
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $FileName
$quoted = @()
foreach ($a in $ArgumentList) {
  if ($a -match '[\s"]') { $quoted += '"' + ($a -replace '"','\"') + '"' } else { $quoted += $a }
}
$psi.Arguments = $quoted -join ' '
$psi.WorkingDirectory = $WorkDir
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
$psi.CreateNoWindow = $true
# Ensure node is first on PATH for child
$psi.Environment["PATH"] = "C:\Program Files\nodejs;" + [Environment]::GetEnvironmentVariable("PATH", "Machine") + ";" + [Environment]::GetEnvironmentVariable("PATH", "User")
$p = New-Object System.Diagnostics.Process
$p.StartInfo = $psi
[void]$p.Start()
$out = $p.StandardOutput.ReadToEnd()
$err = $p.StandardError.ReadToEnd()
$p.WaitForExit()
$end = Get-Date
$header = "cmd=$FileName $($psi.Arguments)`ncwd=$WorkDir`nstart=$($start.ToString('yyyy-MM-dd HH:mm:ss zzz'))`nend=$($end.ToString('yyyy-MM-dd HH:mm:ss zzz'))`nexit_code=$($p.ExitCode)`n--- stdout ---`n"
$text = $header + $out + "`n--- stderr ---`n" + $err
$text = $text.Replace("`r`n","`n").Replace("`r","`n")
if (-not $text.EndsWith("`n")) { $text += "`n" }
[System.IO.File]::WriteAllText($LogFile, $text, $utf8)
Write-Output "exit_code=$($p.ExitCode)"
exit $p.ExitCode