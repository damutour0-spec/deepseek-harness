# B-1 节点侧 Ops 一页卡（N1–N7）

- 任务：`B-1-DEPLOY-20261208-01` 的**节点段**；治理面 G1–G7 / policy / 决策查询由治理面 Ops 负责。
- 执行位置：**`node.win.1` 本机**，管理员 PowerShell。**节点私钥只允许在节点本机**；**严禁**在治理面主机 `/opt/eaagp/deploy/mtls/` 或 `/opt/eaagp/secrets/mtls/` 使用 `node.win.1.key` 代节点身份做任何步骤/探针（`09f5cb8` 只是把私钥迁到 root-only 目录，未改变“私钥仍在治理面主机”的事实）。
- 前置：治理面已通知 **G7 403、policy apply 后置 PASS、V4 200/PERMIT**；未收到 → **不要开始 N1**。
- 发布物（2026-12-08 B-1 历史发布物，已 **superseded**）：`eaagp-node-pkg-1.0.0-p1-25-b1.zip`，sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`，**207,318 B**；`MANIFEST.package.version=1.0.0-p1-25-b1`。**item 117 阶段 1 改用 C1 LF 身份（见下方同步注记与 PR #177 §2.3）**。
- 本卡**不代签**：见证人 W-1…W-7、QA/SEC 签署由对应人员完成；节点侧 Ops 只回传事实证据。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-12-08 B-1 历史记录）**：本卡为 B-1 窗口历史操作卡；旧包 `1.0.0-p1-25-b1`/`da353ff1…67ccb` 已 **superseded**，新 C1 LF 冻结身份为基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`，206,373 B）与目标 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`，211,043 B），见 PR #177 §2.3 与产品 PR #183（DRAFT/OPEN，未执行）。**唯一规范任务为 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除）；不新增 Logon 触发**；PR #183 `deploy/node/install-resident-task.cmd` 为遗留 tombstone（拒绝注册/运行），`deploy/node/install-system-task.cmd` 按导出 XML 注册且需显式 `/INSTALL`（RECONSTRUCTED/PENDING A/C REVIEW），均**未执行**。复用 N2/N4 时须显式过滤 Disabled 遗留任务（避免 MATCH_COUNT=2）、复制 node-agent + bundles 两目录、保留 config/resident/信任库、启动前 72/72 raw 校验、清理 2 个非 MANIFEST 测试文件与 allowlist 外文件。item 117 升级窗口维持**零配置变更**，本卡 N5（写 `SESSION_PENDING_ROUTE=nodes`）为 B-1 历史动作，不得用于 item 117 升级窗口；S0-4 配置收敛在Owner 2A-2 独立节点维护窗口。Owner 2026-12-26 定案与 S0 只读调查见 PR #177（本地 S0 证据未跟踪、不提交 PR）。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（push run `51919508866`/pull_request run `51919512800` 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1。**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**（不得用其注册旧 ONLOGON/72h 任务或无导出 XML 设置的任务）。

## 0. 开窗变量（先填再执行）

```powershell
$ErrorActionPreference = 'Stop'
$E        = 'C:\eaagp\evidence\b-1-<window>'       # 节点本机证据目录
$zipUrl   = 'https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip'
$zipSha   = 'da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb'   # 旧 B-1 身份（superseded；item 117 新 C1 LF 身份见顶部同步注记）
$zipSize  = 207318
$pkgDir   = 'C:\eaagp\nodepkg-1.0.0-p1-25-b1'
New-Item -ItemType Directory -Force $E | Out-Null
```

## N1 下载 + 校验

```powershell
$zip = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-25-b1.zip'
Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zip
Invoke-WebRequest -UseBasicParsing -Uri ($zipUrl -replace '\.zip$','.manifest.json') `
  -OutFile (Join-Path $E 'eaagp-node-pkg-1.0.0-p1-25-b1.manifest.json')
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($sha -ne $zipSha) { throw "N1_SHA_MISMATCH=$sha" }
if ((Get-Item $zip).Length -ne $zipSize) { throw 'N1_SIZE_MISMATCH' }
if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
Expand-Archive -Path $zip -DestinationPath $pkgDir -Force
$m = Get-Content (Join-Path $pkgDir 'MANIFEST.json') -Raw | ConvertFrom-Json
if ($m.package.version -ne '1.0.0-p1-25-b1') { throw "N1_MANIFEST_VERSION=$($m.package.version)" }
$markers = @(Select-String -Path (Join-Path $pkgDir 'node-agent\session-client.mjs') -Pattern 'nodeSessions|pendingRoute').Count
if ($markers -lt 1) { throw 'N1_B1_MARKERS=0' }
"N1_OK zip_sha=$sha size=$((Get-Item $zip).Length) markers=$markers manifest=$($m.package.version)" |
  Tee-Object "$E\n1-verify.txt"
```

> `node-agent/package.json` 仍是 `1.0.0-p1-24` 属已知标注差异（构建用 `--version` 覆盖包版本）；**不要**拿它当失败判据。`verify-node-pkg` 15/15 已在构建机 C-8 完成，节点侧不重复跑。

## N2 停 resident（按实际任务名，不假定只有 System）

```powershell
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$tasks | Select-Object TaskName,State | Tee-Object "$E\n2-tasks-before.txt"
$enabled = @($tasks | Where-Object { $_.State -ne 'Disabled' })
$legacy = @($tasks | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($enabled.Count -ne 1 -or $enabled[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "N2_ENABLED_TASK_COUNT=$($enabled.Count) -> STOP and report (S0-2; 显式过滤 Disabled 遗留任务)" }
if ($legacy.Count -eq 1 -and $legacy[0].State -ne 'Disabled') { throw "N2_LEGACY_TASK_NOT_DISABLED=$($legacy[0].State) -> STOP and report" }
$taskName = $enabled[0].TaskName
"TASK_NAME=$taskName" | Tee-Object "$E\n2-task-name.txt"
Stop-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 5
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
$procs | Select-Object ProcessId | Tee-Object "$E\n2-procs-after-stop.txt"
if ($procs.Count -gt 0) {
  $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Start-Sleep -Seconds 3
  $still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
  if ($still.Count -gt 0) { throw "N2_PROCESSES_REMAIN=$($still.Count)" }
}
```

## N3 备份（留本机；`resident.env` 内容不进证据/聊天）

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
Copy-Item -Recurse -Force C:\eaagp\node-agent (Join-Path $bk 'node-agent')
Copy-Item -Recurse -Force C:\eaagp\bundles   (Join-Path $bk 'bundles')
Copy-Item C:\eaagp\node-agent\config.env     (Join-Path $bk 'config.env')
# 若 P0 已记录实际路径，先用该值覆盖 $cfg；下面只是 Machine 级推导
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\node-agent\resident.env' }
"RESIDENT_CONFIG=$cfg" | Tee-Object (Join-Path $bk 'resident-config-path.txt')
if (Test-Path $cfg) {
  Copy-Item $cfg (Join-Path $bk 'resident.env')
  (Get-FileHash $cfg -Algorithm SHA256).Hash | Tee-Object (Join-Path $bk 'resident-config.sha256')
}
$bk | Tee-Object "$E\n3-backup-path.txt"
Get-ChildItem $bk | Select-Object Name,Length | Tee-Object "$E\n3-backup-list.txt"
```

## N4 解包 + 复制（保留 `config.env` / `resident.env`）

```powershell
$cfgBefore = if (Test-Path C:\eaagp\node-agent\config.env) { (Get-FileHash C:\eaagp\node-agent\config.env -Algorithm SHA256).Hash } else { 'MISSING' }
$resBefore = if (Test-Path $cfg) { (Get-FileHash $cfg -Algorithm SHA256).Hash } else { 'MISSING' }
Copy-Item -Force "$pkgDir\node-agent\*" C:\eaagp\node-agent
Copy-Item -Recurse -Force "$pkgDir\bundles\*" C:\eaagp\bundles
$cfgAfter = if (Test-Path C:\eaagp\node-agent\config.env) { (Get-FileHash C:\eaagp\node-agent\config.env -Algorithm SHA256).Hash } else { 'MISSING' }
$resAfter = if (Test-Path $cfg) { (Get-FileHash $cfg -Algorithm SHA256).Hash } else { 'MISSING' }
if ($cfgBefore -ne $cfgAfter -or $resBefore -ne $resAfter) { throw 'N4_CONFIG_CHANGED_BY_COPY' }
"N4_OK config_sha=$cfgAfter resident_sha=$resAfter" | Tee-Object "$E\n4-copy.txt"
```

> **item 117 同步**：N4 必须复制 `node-agent` 与 `bundles` 两目录、保留 `config.env`/`resident.env`/信任库；按 PR #183 受控脚本口径在备份后清理 2 个非 MANIFEST 测试文件（`bundles/artifact-skill-provider/test/provider.test.mjs`、`bundles/ontology-provider/test/provider.test.mjs`）与 allowlist 外文件，并在启动前完成 72/72 raw MANIFEST 校验（0 CRLF）；本 B-1 历史卡未执行该步骤，item 117 升级窗口不得照搬旧流程跳过校验。

## N5 写 `SESSION_PENDING_ROUTE=nodes`

```powershell
if (-not (Test-Path $cfg)) { throw "N5_RESIDENT_CONFIG_NOT_FOUND=$cfg" }
Copy-Item $cfg "$cfg.b1-$stamp"
$lines = @(Get-Content $cfg)
if ($lines -match '^SESSION_PENDING_ROUTE=') {
  $lines = @($lines | ForEach-Object { $_ -replace '^SESSION_PENDING_ROUTE=.*$', 'SESSION_PENDING_ROUTE=nodes' })
} else {
  $lines += 'SESSION_PENDING_ROUTE=nodes'
}
# 必须 UTF-8 no BOM：resident.mjs 的 parseEnvText 不剥 BOM
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($cfg, (($lines -join "`r`n") + "`r`n"), $utf8NoBom)
$routeHits = @(Select-String -Path $cfg -Pattern '^SESSION_PENDING_ROUTE=')
if ($routeHits.Count -ne 1 -or $routeHits[0].Line -ne 'SESSION_PENDING_ROUTE=nodes') { throw 'N5_ROUTE_INVALID' }
$nodeHit = @(Select-String -Path $cfg -Pattern '^NODE_ID=')
if ($nodeHit.Count -ne 1 -or $nodeHit[0].Line -ne 'NODE_ID=node.win.1') { throw 'N5_NODE_ID_MISMATCH' }
"N5_OK cfg=$cfg route=$($routeHits[0].Line) node=$($nodeHit[0].Line)" | Tee-Object "$E\n5-config.txt"
```

> 只改 supervisor **实际加载**的那份配置（`RESIDENT_CONFIG`）。`config.env` 仅在变量未设置时补充；改错文件会导致变量不生效。若 P0 证明 `SESSION_PENDING_ROUTE` 只由 `config.env` 提供，则把 `$cfg` 指向它，并在 `n5-config.txt` 记录实际路径。
>
> **item 117 同步**：N5 属于 2026-12-08 B-1 历史配置动作；item 117 升级窗口维持**零配置变更**，不得在升级窗口执行 N5；S0-4 配置收敛（`SESSION_PROTOCOL_ENABLED`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE`、受限 `session-trusted-public-keys.json`、卫生项）在Owner 2A-2 独立节点维护窗口执行（见 PR #177 §2.4.1）。

## N6 启动 + 记录 `N6_START_UTC`

```powershell
Start-ScheduledTask -TaskName $taskName
$n6 = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"N6_START_UTC=$n6" | Tee-Object "$E\n6-start.txt"
Start-Sleep -Seconds 20
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State | Tee-Object "$E\n6-task.txt"
$log = 'C:\eaagp\logs\resident.log'
if (-not (Test-Path $log)) {
  $log = (Get-ChildItem 'C:\eaagp' -Recurse -Filter 'resident*.log' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $log) { throw 'N6_LOG_NOT_FOUND' }
"LOG=$log" | Tee-Object "$E\n6-log-path.txt"
$bad = @(Get-Content $log -Tail 200 |
  Select-String -Pattern '会话清单拉取失败|list pending sessions failed|RIT unavailable|RIT config error|digest mismatch')
$bad | Tee-Object "$E\n6-log-errors.txt"
if ($bad.Count -gt 0) { throw "N6_LOG_ERRORS=$($bad.Count)" }
```

## N7 节点侧 200（PERMIT 由治理面 DB 确认）

```powershell
$getEnv = { param($f,$k) $line = (Select-String -Path $f -Pattern "^$k=" | Select-Object -First 1); if ($line) { $line.Line.Substring($k.Length + 1) } else { $null } }
$cert = & $getEnv $cfg 'MTLS_CLIENT_CERT_FILE'; if (-not $cert) { $cert = 'C:\eaagp\secrets\node.crt' }
$key  = & $getEnv $cfg 'MTLS_CLIENT_KEY_FILE';  if (-not $key)  { $key  = 'C:\eaagp\secrets\node.key' }
$ca   = & $getEnv $cfg 'MTLS_CA_FILE';          if (-not $ca)   { $ca   = 'C:\eaagp\secrets\ca.crt' }
if (-not (Test-Path $cert) -or -not (Test-Path $key) -or -not (Test-Path $ca)) { throw 'N7_MTLS_FILES_MISSING' }
$uri = 'https://eaagp.lcetron.com:4433/api/v1/nodes/node.win.1/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1&status=MANIFEST_READY'
$js = @'
const fs=require('fs'),https=require('https');
const [cert,key,ca,url]=process.argv.slice(1);
const u=new URL(url);
const req=https.request({host:u.hostname,port:u.port||4433,path:u.pathname+u.search,method:'GET',
  cert:fs.readFileSync(cert),key:fs.readFileSync(key),ca:fs.readFileSync(ca),rejectUnauthorized:true},r=>{
  let b='';r.on('data',d=>b+=d);r.on('end',()=>{
    let items=null;try{items=(JSON.parse(b).items||[]).length}catch{}
    console.log('NODE_ROUTE_HTTP='+r.statusCode);
    console.log('REQUEST_ID='+(r.headers['x-request-id']||r.headers['request-id']||''));
    console.log('ITEMS='+items);
    process.exit(r.statusCode===200?0:1);
  });
});
req.on('error',e=>{console.error('NODE_ROUTE_ERR='+e.code);process.exit(2)});req.end();
'@
& 'C:\Program Files\nodejs\node.exe' -e $js $cert $key $ca $uri 2>&1 | Tee-Object "$E\n7-local-probe.txt"
$rc = $LASTEXITCODE
"EXIT=$rc" | Tee-Object -Append "$E\n7-local-probe.txt"
if ($rc -ne 0) { throw "N7_LOCAL_HTTP_FAIL=$rc" }
"N7_LOCAL_OK at=$([DateTime]::UtcNow.ToString('o')) PERMIT=PENDING_GOVERNANCE" | Tee-Object "$E\n7-local-probe-summary.txt"
```

> 节点侧只能证明**本机 mTLS 200 + items**；`PERMIT / EXPLICIT_ALLOW`、5 分钟 ≥10 次、legacy 新行 0、`T_switch` 必须由治理面 Ops 从 `authorization_decisions` 查询后回填。**不要在节点证据里写“PERMIT”或“已验收”。**

## 验收（缺一不可）

| # | 判据 | 证据 |
|---|---|---|
| N1 | zip sha256/大小/manifest 版本/B-1 标记全部符合 | `n1-verify.txt` |
| N2 | 唯一规范任务 `MfgDshNodeAgentSystem` 已记录；遗留 `MfgDshNodeAgentResident` 为 Disabled（显式过滤记录）；停后无 `resident.mjs`/`node-agent.mjs` 进程 | `n2-task-name.txt`、`n2-procs-after-stop.txt` |
| N3 | `node-agent`、`bundles`、`config.env`、实际 `resident.env` 已备份 | `n3-backup-*` |
| N4 | `config.env` / `resident.env` 复制前后 sha 不变 | `n4-copy.txt` |
| N5 | `SESSION_PENDING_ROUTE=nodes` 恰 1 行；`NODE_ID=node.win.1`；UTF-8 no BOM | `n5-config.txt` |
| N6 | 任务 Running；日志无 `会话清单拉取失败` / `list pending sessions failed` / RIT/digest 错误；`N6_START_UTC` 已记录 | `n6-*` |
| N7 | 节点本机 `NODE_ROUTE_HTTP=200`、有 `REQUEST_ID`；治理面回填 `PERMIT` 后才算切换完成 | `n7-local-probe*.txt` + 治理面决策 |

**回传治理面的证据**（只回传脱敏文本，不回传私钥/证书/`resident.env` 全文）：

```powershell
Get-ChildItem $E -Recurse -File | Select-Object FullName,Length
Get-ChildItem $E -Recurse -File | Get-FileHash -Algorithm SHA256 |
  ForEach-Object { "$($_.Hash.ToLower())  $($_.Path)" } | Set-Content "$E\SHA256SUMS.txt" -Encoding ascii
```

## 回滚 R1（节点侧；治理面先确认/批准）

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
# 任务名优先用 n2-task-name.txt；没有则按 Running/Ready 的唯一 MfgDshNodeAgent* 判定
$taskName = $null
if (Test-Path "$E\n2-task-name.txt") {
  $taskName = ((Get-Content "$E\n2-task-name.txt" -Raw) -replace '^TASK_NAME=','').Trim()
}
if (-not $taskName) {
  $active = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' -and $_.State -in @('Running','Ready') })
  if ($active.Count -eq 1) { $taskName = $active[0].TaskName }
}
if (-not $taskName) { throw 'R1_TASK_NAME_UNRESOLVED' }
Stop-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
$candidates = @()
$cfgPath = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if ($cfgPath) { $candidates += $cfgPath }
$candidates += @('C:\eaagp\node-agent\resident.env','C:\eaagp\node-agent\config.env')
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
foreach ($f in ($candidates | Select-Object -Unique)) {
  if (-not (Test-Path $f)) { continue }
  if (-not (Select-String -Path $f -Pattern '^SESSION_PENDING_ROUTE=' -Quiet)) { continue }
  Copy-Item $f (Join-Path $bk ((Split-Path $f -Leaf) + '.b1'))
  $kept = @((Get-Content $f) | Where-Object { $_ -notmatch '^SESSION_PENDING_ROUTE=' })
  [System.IO.File]::WriteAllText($f, (($kept -join "`r`n") + "`r`n"), $utf8NoBom)
  "REMOVED=$f"
}
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 20
Get-Content 'C:\eaagp\logs\resident.log' -Tail 30
```

- 验证：`SESSION_PENDING_ROUTE` 行已消失；节点日志不再出现 `会话清单拉取失败`；治理面看到 `mkt.session.list` 恢复 200/轮询、`mkt.session.node.list` 不再新增。
- 如包级回滚：解包前备份的 `node-agent`/`bundles` 恢复（先停任务），再启动；**不要**覆盖 `config.env`/`resident.env`。
- 回滚后立即通知治理面 Ops 与见证人；治理面按部署包 §11 决定是否 R2（删 policy）/R3（回镜像）。

## 禁止事项

1. 不把 `node.win.1.key`、`resident.env`、任何 token 复制到治理面主机、聊天、工单或证据包。
2. 不在治理面主机 `/opt/eaagp/deploy/mtls/` 或 `/opt/eaagp/secrets/mtls/` 用节点私钥跑 V3/V4/V6/V7 或任何“代节点”步骤。
3. 不改 `AUTHZ_PEP_MODE`、不改治理面 env/compose、不写 DB policy、不删除审计。
4. 不把 `node-agent/package.json` 的 `1.0.0-p1-24` 当失败判据；发布物身份以 zip sha + `MANIFEST.package.version` + B-1 标记为准。
5. 不代签 W-1…W-7 / QA / SEC；节点侧只回传事实证据。

## 参考

- 部署包 §5.0（F-13 A）、§7（G1 时间门禁）、§8.1（N1–N7 完整命令）、§9（V9 双分支）、§11（R1–R3）
- [`b-1-deployment-evidence-20261209.md`](b-1-deployment-evidence-20261209.md)（上一窗口 ABORTED @ S4；节点段 NOT RUN）
- [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)（私钥驻留治理面主机的风险与处置选项）
