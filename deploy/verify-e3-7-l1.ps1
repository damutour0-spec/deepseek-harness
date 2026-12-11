# E3-7 L1 取证：用节点 mTLS 客户端证书直接下载 ARTIFACT 内容，与 Manifest entry digest 比对
param(
  [string]$SessionId = "ses.1795404817728.8f50b204",
  [string]$EntryRef  = "skill.e37.01",
  [string]$ExpectDigest = "sha256:a2b04f6287ebb607077faf9ae375f136fe4b71c8126fbe1ce4724e67132f0976"
)
$ErrorActionPreference = 'Stop'
$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
if (-not (Test-Path $openssl)) { $openssl = "openssl" }
$work = Join-Path $env:TEMP ("e37l1-" + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  tar -xzf "deploy/node-win.1-mtls.tar.gz" -C $work
  $cert  = Join-Path $work 'node.win.1.pem'
  $key   = Join-Path $work 'node.win.1.key'
  $ca    = Join-Path $work 'server-ca.pem'
  $p12   = Join-Path $work 'client.p12'
  $out   = Join-Path $work 'content.bin'
  $hdr   = Join-Path $work 'headers.txt'
  $pw    = 'e37tmp'
  & $openssl pkcs12 -export -out $p12 -inkey $key -in $cert -certfile $ca -passout "pass:$pw" 2>$null
  if (-not (Test-Path $p12)) { throw 'openssl pkcs12 export failed' }
  $url = "https://eaagp.lcetron.com:4433/api/v1/market/sessions/$SessionId/entries/$EntryRef/content"
  Write-Host "URL = $url"
  $status = & curl.exe -sS --cert-type P12 --cert "$p12`:$pw" --cacert $ca -D $hdr -o $out -w '%{http_code}' $url
  Write-Host "HTTP = $status"
  Write-Host '--- response headers ---'
  Get-Content $hdr | Where-Object { $_ -match 'HTTP/|content-type|content-length|x-eaagp|cache-control' }
  if (-not (Test-Path $out)) { throw 'no response body written' }
  $size = (Get-Item $out).Length
  Write-Host "bytes = $size"
  $hash = (Get-FileHash -Algorithm SHA256 -Path $out).Hash.ToLower()
  $actual = "sha256:$hash"
  Write-Host "actual   = $actual"
  Write-Host "expected = $ExpectDigest"
  if ($actual -eq $ExpectDigest) { Write-Host 'L1_RESULT=MATCH' } else { Write-Host 'L1_RESULT=MISMATCH' }
  if ($size -gt 0) {
    $n = [Math]::Min(160, $size)
    $bytes = [System.IO.File]::ReadAllBytes($out)
    Write-Host '--- first bytes ---'
    Write-Host ([System.Text.Encoding]::UTF8.GetString($bytes, 0, $n))
  }
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
