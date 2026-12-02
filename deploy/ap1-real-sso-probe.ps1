#requires -Version 5.1
<#
.SYNOPSIS
    EAAGP AP-1 真实 SSO 只读探针（G-F1 五写 + G-F2 submit）。

.DESCRIPTION
    由黄国庆本人在脚本启动的 Edge/Chrome 临时 profile 中完成企业微信 SSO；
    Agent/脚本不代登、不接触账号口令。登录后脚本通过 CDP：
      1) 读取同源 Cookie（仅内存，绝不打印/落盘/上传；证据只记录布尔摘要）；
      2) 调用 GET /auth/me，校验服务端确认的主体 userId（即 token sub）= 00001509；
      3) 仅向预先审核的 6 个写入口发送 POST，body 固定为 {}，不带 Idempotency-Key；
      4) 断言 6 个入口全部返回 403 FEATURE_DISABLED；任一异常/非 403/身份不符立即停止并 FAIL；
      5) 关闭浏览器、删除临时 profile，输出脱敏证据 JSON/TXT 到
         docs/ops/evidence/ap1-real-sso/。

    明确不做：AP-2、C1 enforce、修改 .env/gate、部署、Console 页面变更、数据库写入。
    脚本不解码/不使用 token 或 Cookie 值发起请求；Cookie 值仅随 CDP 响应在内存中短暂存在，不打印、不落盘、不上传。证据不记录响应 body、不记录完整 requestId。

.PARAMETER BrowserPath
    可选。msedge.exe 或 chrome.exe 的完整路径；默认自动查找 Edge，其次 Chrome。

.PARAMETER LoginTimeoutSec
    等待黄国庆本人完成 SSO 的秒数，默认 600（10 分钟）。

.PARAMETER RequestTimeoutSec
    单个 /auth/me 或写探针请求的超时秒数，默认 20。

.EXAMPLE
    pwsh -NoProfile -File .\deploy\ap1-real-sso-probe.ps1

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\ap1-real-sso-probe.ps1 -LoginTimeoutSec 900

.NOTES
    退出码：0 = PASS；1 = FAIL（含身份不符、登录超时、任一探针非 403、清理失败、证据写入失败）。
    证据目录：docs/ops/evidence/ap1-real-sso/（JSON + TXT，均脱敏）。
#>
[CmdletBinding()]
param(
    [string]$BrowserPath = '',
    [ValidateRange(60, 3600)][int]$LoginTimeoutSec = 600,
    [ValidateRange(5, 120)][int]$RequestTimeoutSec = 20,
    [string]$EvidenceDir = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# ---------------------------------------------------------------------------
# 固定目标与审核过的 6 个入口（不得从命令行/配置覆盖）
# ---------------------------------------------------------------------------
$TargetUrl = 'https://eaagp.lcetron.com:4433/'
$TargetOrigin = 'https://eaagp.lcetron.com:4433'
$TargetHost = 'eaagp.lcetron.com'
$ExpectedSub = '00001509'
$SessionCookieName = 'mfg_token'

$Probes = @(
    [pscustomobject]@{ Id = 'G-F1-create';   Label = 'create';   Method = 'POST'; Path = '/api/v1/market/agent-grants';                         RequireGf2Details = $false }
    [pscustomobject]@{ Id = 'G-F1-submit';   Label = 'submit';   Method = 'POST'; Path = '/api/v1/market/agent-grants/agr.ap1-probe/submit';   RequireGf2Details = $false }
    [pscustomobject]@{ Id = 'G-F1-revoke';   Label = 'revoke';   Method = 'POST'; Path = '/api/v1/market/agent-grants/agr.ap1-probe/revoke';   RequireGf2Details = $false }
    [pscustomobject]@{ Id = 'G-F1-expire';   Label = 'expire';   Method = 'POST'; Path = '/api/v1/market/agent-grants/agr.ap1-probe/expire';   RequireGf2Details = $false }
    [pscustomobject]@{ Id = 'G-F1-activate'; Label = 'activate'; Method = 'POST'; Path = '/api/v1/market/agent-grants/agr.ap1-probe/activate'; RequireGf2Details = $false }
    [pscustomobject]@{ Id = 'G-F2-submit';   Label = 'app-submit'; Method = 'POST'; Path = '/api/v1/market/applications/appl.ap1-probe/submit'; RequireGf2Details = $true }
)

# ---------------------------------------------------------------------------
# 路径与运行状态
# ---------------------------------------------------------------------------
$RepoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($EvidenceDir)) {
    $EvidenceDir = Join-Path $RepoRoot 'docs/ops/evidence/ap1-real-sso'
}

$script:StartedAt = (Get-Date).ToUniversalTime()
$script:Stage = 'init'
$script:BrowserPathUsed = $null
$script:BrowserName = $null
$script:BrowserVersion = $null
$script:BrowserProcess = $null
$script:ProfileDir = $null
$script:DebugPort = $null
$script:CdpSocket = $null
$script:CdpNextId = 0
$script:CdpBuffer = New-Object byte[] 65536
$script:RequestTimeoutMs = $RequestTimeoutSec * 1000
$script:Identity = $null
$script:IdentityMismatch = $false
$script:CookieSummary = $null
$script:ProbeResults = New-Object System.Collections.Generic.List[object]

# ---------------------------------------------------------------------------
# CDP 用的固定 JS 模板（占位符替换，避免 PowerShell 插值进入 JS）
# ---------------------------------------------------------------------------
$script:PageStateExpression = 'JSON.stringify({href:location.href,origin:location.origin})'

$script:AuthMeJsTemplate = @'
(async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), __TIMEOUT_MS__);
  try {
    const response = await fetch('/auth/me?ap1probe=' + Date.now(), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'accept': 'application/json' }
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch (error) { body = null; }
    return JSON.stringify({
      status: response.status,
      userId: body && typeof body.userId === 'string' ? body.userId : null,
      roles: body && Array.isArray(body.roles) ? body.roles : null,
      tenantIds: body && Array.isArray(body.tenantIds) ? body.tenantIds : null,
      defaultTenantId: body && typeof body.defaultTenantId === 'string' ? body.defaultTenantId : null
    });
  } catch (error) {
    return JSON.stringify({ networkError: String(error && error.message ? error.message : error) });
  } finally {
    clearTimeout(timer);
  }
})()
'@

$script:ProbeJsTemplate = @'
(async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), __TIMEOUT_MS__);
  try {
    const response = await fetch(__PATH_LITERAL__, {
      method: __METHOD_LITERAL__,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: '{}'
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch (error) { body = null; }
    const err = body && body.error ? body.error : null;
    const details = err && err.details ? err.details : null;
    return JSON.stringify({
      status: response.status,
      code: err && typeof err.code === 'string' ? err.code : null,
      requestId: err && typeof err.requestId === 'string' ? err.requestId : null,
      gate: details && typeof details.gate === 'string' ? details.gate : null,
      operation: details && typeof details.operation === 'string' ? details.operation : null
    });
  } catch (error) {
    return JSON.stringify({ networkError: String(error && error.message ? error.message : error) });
  } finally {
    clearTimeout(timer);
  }
})()
'@

# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------
function Write-Step {
    param([string]$Message)
    Write-Host ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message)
}

function Write-FailLine {
    param([string]$Message)
    Write-Host ('FAIL  {0}' -f $Message) -ForegroundColor Red
}

function Get-Sha256Hex {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($Bytes)
    } finally {
        $sha.Dispose()
    }
    $builder = New-Object System.Text.StringBuilder
    foreach ($byte in $hash) {
        [void]$builder.Append($byte.ToString('x2'))
    }
    return $builder.ToString()
}

function Get-MaskedRequestId {
    param([string]$RequestId)
    if ([string]::IsNullOrWhiteSpace($RequestId)) {
        return [pscustomobject]@{ masked = $null; sha256_12 = $null }
    }
    $hex = Get-Sha256Hex -Bytes ([System.Text.Encoding]::UTF8.GetBytes($RequestId))
    $prefixLength = [Math]::Min(8, $RequestId.Length)
    return [pscustomobject]@{
        masked = ($RequestId.Substring(0, $prefixLength) + [char]0x2026)
        sha256_12 = $hex.Substring(0, 12)
    }
}

function Resolve-Browser {
    param([string]$ExplicitPath = '')
    if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
        if (-not (Test-Path -LiteralPath $ExplicitPath)) {
            throw "指定的浏览器不存在：$ExplicitPath"
        }
        $leaf = [System.IO.Path]::GetFileName($ExplicitPath).ToLowerInvariant()
        if (($leaf -ne 'msedge.exe') -and ($leaf -ne 'chrome.exe')) {
            throw "只允许 msedge.exe 或 chrome.exe；收到：$leaf"
        }
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }

    $candidates = @(
        'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
        'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
        'C:\Program Files\Google\Chrome\Application\chrome.exe',
        'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    throw '未找到 Edge/Chrome。请用 -BrowserPath 指定 msedge.exe 或 chrome.exe。'
}

function Get-FreeTcpPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    try {
        return [int]$listener.LocalEndpoint.Port
    } finally {
        $listener.Stop()
    }
}

# ---------------------------------------------------------------------------
# 浏览器生命周期
# ---------------------------------------------------------------------------
function Start-ProbeBrowser {
    $script:ProfileDir = Join-Path $env:TEMP ('eaagp-ap1-real-sso-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $script:ProfileDir -Force | Out-Null
    $script:DebugPort = Get-FreeTcpPort

    $leaf = [System.IO.Path]::GetFileName($script:BrowserPathUsed).ToLowerInvariant()
    if ($leaf -eq 'msedge.exe') {
        $script:BrowserName = 'Microsoft Edge'
    } else {
        $script:BrowserName = 'Google Chrome'
    }
    $script:BrowserVersion = (Get-Item -LiteralPath $script:BrowserPathUsed).VersionInfo.FileVersion

    $arguments = @(
        ('--user-data-dir="{0}"' -f $script:ProfileDir)
        ('--remote-debugging-port={0}' -f $script:DebugPort)
        '--remote-debugging-address=127.0.0.1'
        '--no-first-run'
        '--no-default-browser-check'
        '--disable-sync'
        ('"{0}"' -f $TargetUrl)
    ) -join ' '

    Write-Step ('启动 {0}（临时 profile，远程调试仅绑定 127.0.0.1:{1}）' -f $script:BrowserName, $script:DebugPort)
    $script:BrowserProcess = Start-Process -FilePath $script:BrowserPathUsed -ArgumentList $arguments -PassThru

    $deadline = (Get-Date).AddSeconds(60)
    $version = $null
    while ((Get-Date) -lt $deadline) {
        if ($script:BrowserProcess.HasExited) {
            throw ('浏览器进程提前退出（exit code {0}）；可能被企业策略/进程复用阻止。' -f $script:BrowserProcess.ExitCode)
        }
        try {
            $version = Invoke-RestMethod -Uri ('http://127.0.0.1:{0}/json/version' -f $script:DebugPort) -TimeoutSec 2
            break
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (-not $version) {
        throw '等待浏览器 DevTools 端点超时（60s）；请确认未被企业策略禁用 --remote-debugging-port。'
    }
    Write-Step ('DevTools 已就绪：{0}' -f [string]$version.Browser)
}

function Wait-PageTarget {
    $deadline = (Get-Date).AddSeconds(45)
    $fallbackAfter = (Get-Date).AddSeconds(8)
    $fallback = $null
    while ((Get-Date) -lt $deadline) {
        if ($script:BrowserProcess -and $script:BrowserProcess.HasExited) {
            throw '浏览器进程提前退出，无法连接页面。'
        }
        try {
            $targetList = Invoke-RestMethod -Uri ('http://127.0.0.1:{0}/json/list' -f $script:DebugPort) -TimeoutSec 3
            $targets = @($targetList)
            $preferred = $targets | Where-Object {
                ($_.type -eq 'page') -and ([string]$_.url).StartsWith($TargetOrigin, [System.StringComparison]::OrdinalIgnoreCase)
            } | Select-Object -First 1
            if ($preferred) {
                return $preferred
            }
            if (-not $fallback) {
                $fallback = $targets | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
            }
            if ($fallback -and ((Get-Date) -gt $fallbackAfter)) {
                return $fallback
            }
        } catch {
            # DevTools HTTP 端点可能尚未完全就绪
        }
        Start-Sleep -Milliseconds 500
    }
    throw '未找到可调试的浏览器页面目标。'
}

function Stop-ProbeBrowser {
    $closed = $true
    $removed = $true

    if ($script:CdpSocket) {
        try { $script:CdpSocket.Dispose() } catch { }
        $script:CdpSocket = $null
    }

    if (-not [string]::IsNullOrWhiteSpace($script:ProfileDir)) {
        $profile = $script:ProfileDir
        $matchedProcesses = @()
        try {
            $matchedProcesses += @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue)
        } catch { }
        try {
            $matchedProcesses += @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue)
        } catch { }

        foreach ($process in $matchedProcesses) {
            $commandLine = [string]$process.CommandLine
            if (($commandLine.Length -gt 0) -and ($commandLine.IndexOf($profile, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) {
                try { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue } catch { }
            }
        }

        if ($script:BrowserProcess) {
            try {
                if (-not $script:BrowserProcess.HasExited) {
                    Stop-Process -Id $script:BrowserProcess.Id -Force -ErrorAction SilentlyContinue
                    $null = $script:BrowserProcess.WaitForExit(5000)
                }
            } catch { }
        }

        Start-Sleep -Seconds 2
        for ($attempt = 0; $attempt -lt 10; $attempt++) {
            if (-not (Test-Path -LiteralPath $profile)) { break }
            try {
                Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction Stop
            } catch {
                Start-Sleep -Milliseconds 700
            }
        }
        $removed = -not (Test-Path -LiteralPath $profile)
        if (-not $removed) {
            Write-Warning ('临时浏览器 profile 未完全删除，请手动删除：{0}' -f $profile)
        }
    }

    $remaining = @()
    try {
        $remaining += @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue)
    } catch { }
    try {
        $remaining += @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue)
    } catch { }
    if (-not [string]::IsNullOrWhiteSpace($script:ProfileDir)) {
        $remaining = @($remaining | Where-Object {
            $line = [string]$_.CommandLine
            ($line.Length -gt 0) -and ($line.IndexOf($script:ProfileDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)
        })
    }
    $closed = ($remaining.Count -eq 0)

    return [pscustomobject]@{ BrowserClosed = $closed; ProfileRemoved = $removed }
}

# ---------------------------------------------------------------------------
# CDP 客户端
# ---------------------------------------------------------------------------
function Connect-Cdp {
    param([string]$WebSocketUrl)
    $script:CdpSocket = [System.Net.WebSockets.ClientWebSocket]::new()
    $script:CdpSocket.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(20)
    $null = $script:CdpSocket.ConnectAsync([Uri]$WebSocketUrl, [System.Threading.CancellationToken]::None).GetAwaiter().GetResult()
    $script:CdpNextId = 0
}

function Receive-CdpMessage {
    $stream = New-Object System.IO.MemoryStream
    try {
        do {
            $segment = [System.ArraySegment[byte]]::new($script:CdpBuffer)
            $result = $script:CdpSocket.ReceiveAsync($segment, [System.Threading.CancellationToken]::None).GetAwaiter().GetResult()
            if ($result.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
                throw 'CDP WebSocket 已被浏览器关闭。'
            }
            if ($result.Count -gt 0) {
                $stream.Write($script:CdpBuffer, 0, $result.Count)
            }
        } while (-not $result.EndOfMessage)
        return [System.Text.Encoding]::UTF8.GetString($stream.ToArray())
    } finally {
        $stream.Dispose()
    }
}

function Invoke-Cdp {
    param(
        [string]$Method,
        [hashtable]$Params = @{}
    )
    if (-not $script:CdpSocket -or $script:CdpSocket.State -ne [System.Net.WebSockets.WebSocketState]::Open) {
        throw 'CDP 连接未打开。'
    }

    $script:CdpNextId = [int]$script:CdpNextId + 1
    $id = $script:CdpNextId
    $payload = @{ id = $id; method = $Method; params = $Params } | ConvertTo-Json -Compress -Depth 20
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $segment = [System.ArraySegment[byte]]::new($bytes)
    $null = $script:CdpSocket.SendAsync(
        $segment,
        [System.Net.WebSockets.WebSocketMessageType]::Text,
        $true,
        [System.Threading.CancellationToken]::None
    ).GetAwaiter().GetResult()

    while ($true) {
        $raw = Receive-CdpMessage
        if ([string]::IsNullOrWhiteSpace($raw)) { continue }
        $message = $raw | ConvertFrom-Json
        if ($message.id -eq $id) {
            if ($message.PSObject.Properties.Name -contains 'error') {
                $errorMessage = 'unknown'
                if ($message.error.PSObject.Properties.Name -contains 'message') {
                    $errorMessage = [string]$message.error.message
                }
                throw ('CDP 调用 {0} 失败：{1}' -f $Method, $errorMessage)
            }
            return $message.result
        }
        # 其它消息是 CDP 事件，忽略。
    }
}

function Initialize-Cdp {
    $null = Invoke-Cdp -Method 'Runtime.enable'
    $null = Invoke-Cdp -Method 'Page.enable'
    $null = Invoke-Cdp -Method 'Network.enable'
    $null = Invoke-Cdp -Method 'Network.setCacheDisabled' -Params @{ cacheDisabled = $true }
}

function Invoke-Js {
    param([string]$Expression)
    $evaluation = Invoke-Cdp -Method 'Runtime.evaluate' -Params @{
        expression = $Expression
        awaitPromise = $true
        returnByValue = $true
        userGesture = $false
    }
    if ($null -eq $evaluation) {
        throw 'Runtime.evaluate 返回空结果。'
    }
    if ($evaluation.PSObject.Properties.Name -contains 'exceptionDetails') {
        $text = 'unknown'
        if ($evaluation.exceptionDetails.PSObject.Properties.Name -contains 'text') {
            $text = [string]$evaluation.exceptionDetails.text
        }
        throw ('页面脚本执行失败：{0}' -f $text)
    }
    $value = $evaluation.result.value
    if ($null -eq $value) {
        throw '页面脚本未返回字符串结果。'
    }
    return [string]$value
}

function Invoke-JsJson {
    param([string]$Expression)
    $raw = Invoke-Js -Expression $Expression
    try {
        return ($raw | ConvertFrom-Json)
    } catch {
        throw '页面返回了无法解析的 JSON 结果。'
    }
}

function Get-PageState {
    $raw = Invoke-Js -Expression $script:PageStateExpression
    if ([string]::IsNullOrWhiteSpace($raw)) {
        throw '页面状态为空。'
    }
    return ($raw | ConvertFrom-Json)
}

function Open-TargetPage {
    $state = $null
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
        try {
            $state = Get-PageState
            break
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (-not $state) {
        return
    }
    if ($state.origin -eq $TargetOrigin) {
        return
    }
    $href = [string]$state.href
    $blankOrInternal = ($href -eq 'about:blank') -or ($href -like 'edge://*') -or ($href -like 'chrome://*') -or ($href -like 'chrome-error://*')
    if (-not $blankOrInternal) {
        # 已经在企业微信 SSO 域等外部页面：不要打断登录流程。
        return
    }
    Write-Step '在浏览器中打开目标页面……'
    try {
        $null = Invoke-Cdp -Method 'Page.navigate' -Params @{ url = $TargetUrl }
        Start-Sleep -Seconds 2
    } catch {
        Write-Step '页面导航暂未完成，继续等待……'
    }
}

function Assert-TargetOrigin {
    $state = Get-PageState
    if ($state.origin -ne $TargetOrigin) {
        throw ('页面已离开目标源（origin={0}）；已停止。' -f $state.origin)
    }
}

# ---------------------------------------------------------------------------
# 身份 / Cookie / 探针
# ---------------------------------------------------------------------------
function Get-CookieSummary {
    $response = Invoke-Cdp -Method 'Network.getAllCookies'
    $cookies = @()
    if ($response -and ($response.PSObject.Properties.Name -contains 'cookies')) {
        $cookies = @($response.cookies)
    }

    $matched = @($cookies | Where-Object {
        $domain = ([string]$_.domain).TrimStart('.')
        (-not [string]::IsNullOrWhiteSpace($domain)) -and (($domain -ieq $TargetHost) -or ($TargetHost -like ('*.' + $domain)))
    })
    # Network.getAllCookies 的响应包含 value；本函数只读取 name/domain/httpOnly/secure/sameSite，
    # 绝不读取、拼接或输出 $session.value。
    $session = $matched | Where-Object { ([string]$_.name) -eq $SessionCookieName } | Select-Object -First 1

    $present = $null -ne $session
    $httpOnly = $false
    $secure = $false
    $sameSite = $null
    if ($present) {
        $httpOnly = [bool]$session.httpOnly
        $secure = [bool]$session.secure
        $sameSite = [string]$session.sameSite
    }

    $summary = [pscustomobject]@{
        sameOriginCount = [int]$matched.Count
        sessionCookiePresent = $present
        sessionCookieHttpOnly = $httpOnly
        sessionCookieSecure = $secure
        sessionCookieSameSite = $sameSite
    }

    # 只保留摘要；Cookie 值不离开本函数作用域。
    $cookies = $null
    $matched = $null
    $session = $null
    $response = $null
    return $summary
}

function Invoke-AuthMe {
    $js = $script:AuthMeJsTemplate.Replace('__TIMEOUT_MS__', [string]$script:RequestTimeoutMs)
    return Invoke-JsJson -Expression $js
}

function Invoke-ProbeRequest {
    param($Probe)
    $pathLiteral = ConvertTo-Json -InputObject ([string]$Probe.Path) -Compress
    $methodLiteral = ConvertTo-Json -InputObject ([string]$Probe.Method) -Compress
    $js = $script:ProbeJsTemplate.Replace('__PATH_LITERAL__', $pathLiteral).Replace('__METHOD_LITERAL__', $methodLiteral).Replace('__TIMEOUT_MS__', [string]$script:RequestTimeoutMs)
    return Invoke-JsJson -Expression $js
}

# ---------------------------------------------------------------------------
# 证据（脱敏）
# ---------------------------------------------------------------------------
function New-EvidenceObject {
    param(
        [string]$Result,
        $FailReason,
        $Cleanup
    )

    $finishedAt = (Get-Date).ToUniversalTime()
    $duration = [Math]::Round(($finishedAt - $script:StartedAt).TotalSeconds, 1)
    $probeArray = @($script:ProbeResults | ForEach-Object { $_ })

    $identity = $null
    if ($script:Identity) {
        $roles = @()
        if ($script:Identity.roles) { $roles = @($script:Identity.roles) }
        $tenantIds = @()
        if ($script:Identity.tenantIds) { $tenantIds = @($script:Identity.tenantIds) }
        $identity = [ordered]@{
            source = '/auth/me'
            sub = [string]$script:Identity.userId
            expectedSub = $ExpectedSub
            matched = ([string]$script:Identity.userId -eq $ExpectedSub)
            roles = $roles
            tenantIds = $tenantIds
            defaultTenantId = $script:Identity.defaultTenantId
        }
    }

    $cookies = $null
    if ($script:CookieSummary) {
        $cookies = [ordered]@{
            sameOriginCount = [int]$script:CookieSummary.sameOriginCount
            sessionCookieName = $SessionCookieName
            sessionCookiePresent = [bool]$script:CookieSummary.sessionCookiePresent
            sessionCookieHttpOnly = [bool]$script:CookieSummary.sessionCookieHttpOnly
            sessionCookieSecure = [bool]$script:CookieSummary.sessionCookieSecure
            sessionCookieSameSite = $script:CookieSummary.sessionCookieSameSite
            valuesRecorded = $false
            valuesPrinted = $false
        }
    }

    $allCount = ($probeArray.Count -eq 6)
    $all403 = $false
    $allCode = $false
    $gf2Details = $false
    $requestIdsRecorded = $false
    if ($allCount) {
        $all403 = (@($probeArray | Where-Object { [int]$_.status -ne 403 }).Count -eq 0)
        $allCode = (@($probeArray | Where-Object { [string]$_.code -ne 'FEATURE_DISABLED' }).Count -eq 0)
        $gf2 = @($probeArray | Where-Object { $_.id -eq 'G-F2-submit' }) | Select-Object -First 1
        if ($gf2) {
            $gf2Details = (([string]$gf2.gate -eq 'market.grant.enabled') -and ([string]$gf2.operation -eq 'market.application.submit'))
        }
        $requestIdsRecorded = (@($probeArray | Where-Object { [string]::IsNullOrWhiteSpace([string]$_.requestIdMasked) }).Count -eq 0)
    }
    $noWrite = ($all403 -and $allCode)

    $scriptHash = $null
    try {
        $scriptHash = Get-Sha256Hex -Bytes ([System.IO.File]::ReadAllBytes($PSCommandPath))
    } catch { }

    $cleanupObject = [ordered]@{ browserClosed = $false; profileRemoved = $false }
    if ($Cleanup) {
        $cleanupObject.browserClosed = [bool]$Cleanup.BrowserClosed
        $cleanupObject.profileRemoved = [bool]$Cleanup.ProfileRemoved
    }

    return [ordered]@{
        schemaVersion = 'ap1-real-sso-probe/v1'
        result = $Result
        failReason = $FailReason
        stageAtFailure = $(if ($Result -eq 'PASS') { $null } else { $script:Stage })
        startedAtUtc = $script:StartedAt.ToString('o')
        finishedAtUtc = $finishedAt.ToString('o')
        durationSeconds = $duration
        target = [ordered]@{
            url = $TargetUrl
            origin = $TargetOrigin
            expectedSub = $ExpectedSub
        }
        mode = 'interactive-human-sso; agent did not authenticate'
        browser = [ordered]@{
            name = $script:BrowserName
            version = $script:BrowserVersion
            debugPort = $script:DebugPort
        }
        script = [ordered]@{
            path = 'deploy/ap1-real-sso-probe.ps1'
            sha256 = $scriptHash
        }
        identity = $identity
        cookies = $cookies
        probes = $probeArray
        assertions = [ordered]@{
            probeCount6 = $allCount
            allHttp403 = $all403
            allFeatureDisabled = $allCode
            gf2GateDetails = $gf2Details
            requestIdsRecorded = $requestIdsRecorded
            noWrite = $noWrite
        }
        noWrite = [ordered]@{
            asserted = $noWrite
            basis = 'All six reviewed write routes returned 403 FEATURE_DISABLED at the handler first-line gate; no 2xx/3xx was observed, so no handler write path was reached. Database row-count check is NOT RUN by this client-side probe.'
            dbCountCheck = 'NOT RUN'
        }
        cleanup = $cleanupObject
        safety = [ordered]@{
            humanSsoRequired = $true
            agentAuthenticated = $false
            tokenRecorded = $false
            cookieValuesRecorded = $false
            responseBodiesRecorded = $false
            idempotencyKeySent = $false
            writeRequestBody = '{}'
            writeRoutesFixed = $true
            consolePageAdded = $false
            envOrGateChanged = $false
            deployed = $false
            ap2OrC1Executed = $false
        }
        notRun = @(
            'AP-2',
            'C1 enforce',
            'env/gate changes',
            'deployment',
            'server-side DB row-count check'
        )
        notes = 'RequestIds are masked (first 8 chars + short SHA-256); token values, cookie values, response bodies and full requestIds are not recorded.'
    }
}

function Write-EvidenceFiles {
    param($Evidence)

    if (-not (Test-Path -LiteralPath $EvidenceDir)) {
        New-Item -ItemType Directory -Path $EvidenceDir -Force | Out-Null
    }

    $stamp = $script:StartedAt.ToString('yyyyMMddTHHmmssZ')
    $base = 'ap1-real-sso-' + $stamp
    $suffix = 1
    while ((Test-Path -LiteralPath (Join-Path $EvidenceDir ($base + '.json'))) -or (Test-Path -LiteralPath (Join-Path $EvidenceDir ($base + '.txt')))) {
        $suffix++
        $base = 'ap1-real-sso-' + $stamp + '-' + $suffix
    }

    $jsonPath = Join-Path $EvidenceDir ($base + '.json')
    $txtPath = Join-Path $EvidenceDir ($base + '.txt')

    $json = $Evidence | ConvertTo-Json -Depth 12
    [System.IO.File]::WriteAllText($jsonPath, $json, [System.Text.UTF8Encoding]::new($false))

    $lines = New-Object System.Collections.Generic.List[string]
    [void]$lines.Add('AP-1 real-SSO probe evidence (desensitized)')
    [void]$lines.Add(('result: {0}' -f $Evidence.result))
    [void]$lines.Add(('startedAtUtc: {0}' -f $Evidence.startedAtUtc))
    [void]$lines.Add(('finishedAtUtc: {0}' -f $Evidence.finishedAtUtc))
    [void]$lines.Add(('target: {0}' -f $Evidence.target.url))
    [void]$lines.Add(('mode: {0}' -f $Evidence.mode))
    if ($Evidence.identity) {
        [void]$lines.Add(('identity: source={0} sub={1} expectedSub={2} matched={3}' -f $Evidence.identity.source, $Evidence.identity.sub, $Evidence.identity.expectedSub, $Evidence.identity.matched))
    } else {
        [void]$lines.Add('identity: (not established)')
    }
    if ($Evidence.cookies) {
        [void]$lines.Add(('cookies: sameOriginCount={0} sessionCookiePresent={1} httpOnly={2} secure={3} valuesRecorded=false' -f $Evidence.cookies.sameOriginCount, $Evidence.cookies.sessionCookiePresent, $Evidence.cookies.sessionCookieHttpOnly, $Evidence.cookies.sessionCookieSecure))
    } else {
        [void]$lines.Add('cookies: (not read)')
    }
    [void]$lines.Add('')
    [void]$lines.Add('probes:')
    if (@($Evidence.probes).Count -eq 0) {
        [void]$lines.Add('  (none)')
    } else {
        foreach ($probe in @($Evidence.probes)) {
            [void]$lines.Add(('  {0} {1} {2} -> HTTP {3} code={4} requestId={5} ok={6}' -f $probe.id, $probe.method, $probe.path, $probe.status, $probe.code, $probe.requestIdMasked, $probe.ok))
        }
    }
    [void]$lines.Add('')
    [void]$lines.Add('assertions:')
    foreach ($key in $Evidence.assertions.Keys) {
        [void]$lines.Add(('  {0}={1}' -f $key, $Evidence.assertions[$key]))
    }
    [void]$lines.Add('')
    [void]$lines.Add('noWrite:')
    [void]$lines.Add(('  asserted={0}' -f $Evidence.noWrite.asserted))
    [void]$lines.Add(('  basis={0}' -f $Evidence.noWrite.basis))
    [void]$lines.Add(('  dbCountCheck={0}' -f $Evidence.noWrite.dbCountCheck))
    [void]$lines.Add('')
    [void]$lines.Add('safety:')
    foreach ($key in $Evidence.safety.Keys) {
        [void]$lines.Add(('  {0}={1}' -f $key, $Evidence.safety[$key]))
    }
    [void]$lines.Add('')
    [void]$lines.Add(('cleanup: browserClosed={0} profileRemoved={1}' -f $Evidence.cleanup.browserClosed, $Evidence.cleanup.profileRemoved))
    [void]$lines.Add(('failReason: {0}' -f $(if ($Evidence.failReason) { $Evidence.failReason } else { '(none)' })))
    [void]$lines.Add(('notRun: {0}' -f (@($Evidence.notRun) -join ', ')))
    [void]$lines.Add('')
    [void]$lines.Add('Note: requestIds are masked; token/cookie values and response bodies are not recorded.')

    [System.IO.File]::WriteAllLines($txtPath, $lines.ToArray(), [System.Text.UTF8Encoding]::new($false))
    return [pscustomobject]@{ JsonPath = $jsonPath; TxtPath = $txtPath }
}

# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ' EAAGP AP-1 真实 SSO 只读探针' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host (' 目标：{0}' -f $TargetUrl)
Write-Host (' 期望主体：{0}（黄国庆）' -f $ExpectedSub)
Write-Host ' 仅发送 6 个已审核写入口探针；必须全部 403 FEATURE_DISABLED。'
Write-Host ' 不代登、不打印/保存 Token 或 Cookie、不记录响应 body。'
Write-Host ''

$script:BrowserPathUsed = Resolve-Browser -ExplicitPath $BrowserPath
Write-Step ('浏览器：{0}' -f $script:BrowserPathUsed)

$result = 'FAIL'
$failReason = $null
$cleanup = $null

try {
    $script:Stage = 'launch'
    Start-ProbeBrowser

    $script:Stage = 'cdp-connect'
    $page = Wait-PageTarget
    Connect-Cdp -WebSocketUrl ([string]$page.webSocketDebuggerUrl)
    Initialize-Cdp
    Open-TargetPage

    $script:Stage = 'login-wait'
    Write-Host ''
    Write-Host '------------------------------------------------------------' -ForegroundColor Yellow
    Write-Host ' 请黄国庆本人在刚打开的浏览器窗口完成企业微信 SSO。' -ForegroundColor Yellow
    Write-Host ' Agent 不代登、不接触账号口令；完成后脚本会自动继续。' -ForegroundColor Yellow
    Write-Host ' 若出现证书警告，请由本人确认站点可信（脚本不绕过证书校验）。' -ForegroundColor Yellow
    Write-Host (' 最长等待 {0} 秒。' -f $LoginTimeoutSec) -ForegroundColor Yellow
    Write-Host '------------------------------------------------------------' -ForegroundColor Yellow
    Write-Host ''

    $loginDeadline = (Get-Date).AddSeconds($LoginTimeoutSec)
    $lastNotice = Get-Date
    $me = $null

    while ((Get-Date) -lt $loginDeadline) {
        if (-not $script:CdpSocket -or $script:CdpSocket.State -ne [System.Net.WebSockets.WebSocketState]::Open) {
            throw 'CDP 连接已断开，无法继续等待登录。'
        }

        try {
            $state = Get-PageState
            if ($state.origin -ne $TargetOrigin) {
                if (((Get-Date) - $lastNotice).TotalSeconds -ge 15) {
                    Write-Step ('等待浏览器回到目标源（当前 origin={0}）……' -f $state.origin)
                    $lastNotice = Get-Date
                }
            } else {
                $candidate = Invoke-AuthMe
                if ($candidate.networkError) {
                    if (((Get-Date) - $lastNotice).TotalSeconds -ge 15) {
                        Write-Step '等待 SSO 会话建立（/auth/me 网络请求暂未成功）……'
                        $lastNotice = Get-Date
                    }
                } elseif ([int]$candidate.status -eq 200 -and -not [string]::IsNullOrWhiteSpace([string]$candidate.userId)) {
                    if ([string]$candidate.userId -ne $ExpectedSub) {
                        $script:Identity = $candidate
                        $script:Stage = 'identity-mismatch'
                        $script:IdentityMismatch = $true
                        throw ('身份不符：当前 SSO 主体为 {0}，期望 {1}；已停止，未发送任何写探针。' -f $candidate.userId, $ExpectedSub)
                    }
                    $me = $candidate
                    break
                } elseif ([int]$candidate.status -eq 401) {
                    if (((Get-Date) - $lastNotice).TotalSeconds -ge 15) {
                        Write-Step '等待本人完成企业微信 SSO（/auth/me 尚未认证）……'
                        $lastNotice = Get-Date
                    }
                } elseif (((Get-Date) - $lastNotice).TotalSeconds -ge 15) {
                    Write-Step ('等待 SSO 会话可用（/auth/me HTTP {0}）……' -f $candidate.status)
                    $lastNotice = Get-Date
                }
            }
        } catch {
            if (-not $script:CdpSocket -or $script:CdpSocket.State -ne [System.Net.WebSockets.WebSocketState]::Open) {
                throw
            }
            if ($script:IdentityMismatch) {
                throw
            }
            # 登录跳转期间执行上下文可能短暂失效；继续等待，不视为安全异常。
            if (((Get-Date) - $lastNotice).TotalSeconds -ge 15) {
                Write-Step '页面跳转中，继续等待 SSO 完成……'
                $lastNotice = Get-Date
            }
        }
        Start-Sleep -Seconds 3
    }

    if (-not $me) {
        throw ('登录等待超时（{0}s）；未发送任何写探针。请确认黄国庆本人已完成 SSO 且当前页面可访问。' -f $LoginTimeoutSec)
    }

    $script:Identity = $me
    $script:Stage = 'identity-verified'
    Write-Host ''
    Write-Host ('PASS  身份校验：/auth/me userId={0}（期望 sub={1}）' -f $me.userId, $ExpectedSub) -ForegroundColor Green

    $script:Stage = 'cookies'
    $cookieSummary = Get-CookieSummary
    $script:CookieSummary = $cookieSummary
    Write-Host ('PASS  同源 Cookie 摘要：count={0} mfg_tokenPresent={1} httpOnly={2}（值未输出/未落盘）' -f $cookieSummary.sameOriginCount, $cookieSummary.sessionCookiePresent, $cookieSummary.sessionCookieHttpOnly) -ForegroundColor Green

    if ($cookieSummary.sameOriginCount -lt 1) {
        throw '未读取到任何同源 Cookie；会话状态异常，已停止。'
    }
    if (-not $cookieSummary.sessionCookiePresent) {
        throw ('未检测到 {0} 同源会话 Cookie；会话状态异常，已停止。' -f $SessionCookieName)
    }
    if (-not $cookieSummary.sessionCookieHttpOnly) {
        throw ('{0} Cookie 不是 HttpOnly；安全基线异常，已停止。' -f $SessionCookieName)
    }

    Write-Host ''
    Write-Host '开始发送 6 个已审核写入口探针（POST，body={}，无 Idempotency-Key）……' -ForegroundColor Cyan
    Write-Host ''

    $script:Stage = 'probes'
    foreach ($probe in $Probes) {
        $script:Stage = 'probe:' + $probe.Id
        Assert-TargetOrigin

        Write-Host ('-> {0}  {1} {2}' -f $probe.Id, $probe.Method, $probe.Path)
        $data = Invoke-ProbeRequest -Probe $probe

        $status = 0
        if ($null -ne $data.status) { $status = [int]$data.status }
        $code = $null
        if ($null -ne $data.code) { $code = [string]$data.code }
        $gate = $null
        if ($null -ne $data.gate) { $gate = [string]$data.gate }
        $operation = $null
        if ($null -ne $data.operation) { $operation = [string]$data.operation }
        $requestId = $null
        if ($null -ne $data.requestId) { $requestId = [string]$data.requestId }
        $masked = Get-MaskedRequestId -RequestId $requestId

        $ok = (($status -eq 403) -and ($code -eq 'FEATURE_DISABLED'))
        if ($probe.RequireGf2Details) {
            $ok = ($ok -and ($gate -eq 'market.grant.enabled') -and ($operation -eq 'market.application.submit'))
        }
        if ([string]::IsNullOrWhiteSpace([string]$masked.masked)) {
            $ok = $false
        }

        $entry = [pscustomobject][ordered]@{
            id = [string]$probe.Id
            label = [string]$probe.Label
            method = [string]$probe.Method
            path = [string]$probe.Path
            status = $status
            code = $code
            requestIdMasked = $masked.masked
            requestIdSha256_12 = $masked.sha256_12
            gate = $gate
            operation = $operation
            ok = [bool]$ok
            atUtc = (Get-Date).ToUniversalTime().ToString('o')
        }
        [void]$script:ProbeResults.Add($entry)

        if ($data.networkError) {
            throw ('探针 {0} 网络错误：{1}；已立即停止。' -f $probe.Id, $data.networkError)
        }
        if (-not $ok) {
            throw ('探针 {0} 异常：HTTP {1}，code={2}，gate={3}，operation={4}，requestId={5}；已立即停止。' -f $probe.Id, $status, $code, $gate, $operation, $masked.masked)
        }

        Write-Host ('   PASS  HTTP {0} {1} requestId={2}' -f $status, $code, $masked.masked) -ForegroundColor Green
        Write-Host ''
    }

    $script:Stage = 'probes-complete'
    Write-Host 'PASS  全部 6 个写入口均为 403 FEATURE_DISABLED；未进入任何写路径。' -ForegroundColor Green
    $result = 'PASS'
} catch {
    $result = 'FAIL'
    $failReason = [string]$_.Exception.Message
    if ([string]::IsNullOrWhiteSpace($failReason)) {
        $failReason = [string]$_
    }
    Write-Host ''
    Write-FailLine $failReason
} finally {
    Write-Host ''
    Write-Step '关闭浏览器并清理临时 profile……'
    $cleanup = Stop-ProbeBrowser
    if ($cleanup.ProfileRemoved -and $cleanup.BrowserClosed) {
        Write-Step '临时 profile 已删除；浏览器已关闭。'
    } elseif ($cleanup.ProfileRemoved) {
        Write-Step '临时 profile 已删除；浏览器进程状态未确认。'
    } else {
        Write-Warning '临时 profile 未删除，需人工清理。'
    }
}

if ($null -eq $cleanup) {
    $cleanup = [pscustomobject]@{ BrowserClosed = $false; ProfileRemoved = $false }
}

if (($result -eq 'PASS') -and ((-not $cleanup.BrowserClosed) -or (-not $cleanup.ProfileRemoved))) {
    $result = 'FAIL'
    $failReason = '浏览器未完全关闭或临时 profile 未能删除；会话残留风险，判定 FAIL。请手动清理后重跑。'
    Write-FailLine $failReason
}

$evidence = New-EvidenceObject -Result $result -FailReason $failReason -Cleanup $cleanup
$paths = $null
try {
    $paths = Write-EvidenceFiles -Evidence $evidence
} catch {
    Write-Host ('证据写入失败：{0}' -f $_.Exception.Message) -ForegroundColor Red
    $result = 'FAIL'
    $exitCode = 1
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
if ($result -eq 'PASS') {
    Write-Host ' RESULT=PASS' -ForegroundColor Green
} else {
    Write-Host ' RESULT=FAIL' -ForegroundColor Red
    if ($failReason) {
        Write-Host (' 原因：{0}' -f $failReason) -ForegroundColor Red
    }
}
if ($paths) {
    Write-Host (' 证据 JSON：{0}' -f $paths.JsonPath)
    Write-Host (' 证据 TXT ：{0}' -f $paths.TxtPath)
}
Write-Host ' 未执行：AP-2、C1 enforce、env/gate 变更、部署。'
Write-Host '============================================================' -ForegroundColor Cyan

if ($result -eq 'PASS') {
    exit 0
}
exit 1
