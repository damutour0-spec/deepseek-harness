# item 117 / M4-B3：生产节点 `node.win.1` 单独升级 + 真实引擎回显窗口 — 最小变更清单与回滚 runbook（DRAFT）

- 状态：**DRAFT / 待 A/C 逐行复核（blocking 关闭确认）与 Owner 窗口前最终书面授权 E-00 / 未执行 / NOT RUN**
- 任务：Orca **item 190**（item 117 M4 节点联调的 B 侧最小变更清单 + 回滚 runbook）
- 性质：**docs-only 起草**；本 PR 不改产品代码/迁移/开关/配置，**不连接生产、不执行部署/重启/SSH 写操作、不写生产 DB、不打开 MARKET**；Owner 已确认执行窗口为 **12-26 下午 14:00–18:00 CST**；全部执行步骤仍须 **Owner 窗口前最终书面授权（E-00）** 后由 B/ops 执行，当前全部 **NOT RUN**
- 角色：**B/ops** 执行与回滚；**A/C** 只读见证与 M4-B3 对账；**Owner** 授权窗口/范围并做最终书面授权；真实引擎（RAGFlow/ContextForge）入口/凭据由**环境 owner 通过安全渠道提供（A/C 无凭据）**；回滚责任人由 Owner 在窗口前指定（建议 B/ops，与见证分离）
- 关系：本窗口独立于 **item 182 外部 QMS/ERP/RIT 联合 LAB**（`docs/ops/item182-external-lab-plan-20261225.md`），**不触碰 item 182 隔离栈**，不把本窗口结果当作 item 182 证据
- 关系（补充引用）：**item 191**（item 182 外部 LAB / MARKET·M4 硬前置，独立于本窗口）；**PR #168**（M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`，OPEN，待 A/C/RUN/Owner 评审）；**PR #178**（item 201 `context.provider.v1` 心跳能力声明，OPEN/A/C 复核中）
- 仓库基线：核对时 `origin/feat/eaagp001-ontology-skill` tip = **`25375c6d5d345d696af9c78729819bcbf8476ea8`**（2026-12-25T06:53:36Z，PR #174 合并；较 `12212f9` 仅新增非 `node-agent` 改动）；`node-agent` 子树仍为 `d1426052a587f072d1aa5f009ade261f4070fa2b`，与 `4311dd9`/`12212f9` 相同，`4311dd9` 之后主线无 `node-agent` 变更（`4311dd9` 仅作历史核对基线，**不作为本窗口可执行目标包输入**，见 §2.3）
- 既有证据：隔离 LAB PR #171（merge `822ff75f54c89a5f219e75298c516a2eb9ddc91f`）**15 PASS / 0 FAIL / 7 NOT RUN**；A/C 逐项互核 PR #175（@`70faca0`，merge `12212f9`）**PASS**。以上仅为**隔离 LAB** 证据，不代表生产节点/真实引擎已验证
- A/C 评审意见已并入本 DRAFT：第一轮 `msg_2581d0ece030` 要点 + 本轮 A/C 只读审阅的 **3 项 blocking（W-2 备份 ACL/保留、回滚配置口径统一、E-08 移出 RIT 撤销）与高优先补项（P0 MANIFEST 逐文件比对、清理/teardown、目标包冻结占位、E-12 见证渠道、item 201 处置）**；Owner 已确认窗口 12-26 14:00–18:00 CST；**全部仍 DRAFT/NOT RUN，待 A/C 按行复核 blocking 关闭确认与 Owner 窗口前最终书面授权 E-00**
- **明确不声称**：不称 M4 PASS、不称准入转正、不称 item 182 已验证、不称生产节点已升级、不称真实引擎/mTLS/外部 RIT 已完成（详见 §7）

## 0. 关键事实核对（只读；生产侧为文档既有记录，本任务未复核）

| 项 | 核实到的事实 | 来源/边界 |
|---|---|---|
| PR #164 合并提交 | `96f2df1e9255bec294058166f5490fdac75a71df`（Merge PR #164，2026-12-25T03:24:04Z）；其提交 `8e6f339ded3bf1d59b3838223d28860dca64227c` 修改 `node-agent/session-protocol.mjs` 与 `node-agent/test/knowledge-reference.test.mjs`（另含 item 161/164 治理改动） | `git show 96f2df1` / `git show 8e6f339`（仓库只读核对） |
| PR #166 合并提交 | `4311dd9a2e06a1160b6101c082eb2fc61c4391f0`（Merge PR #166，2026-12-25T04:49:39Z）；其提交 `cd4ee0ea39858015d957678b80b7efc05fa741b7` 将空/空白 `evaluationRunId` 统一为 `MF_INVALID_CONTEXT_ENTRY`，并补 M4 启动计划与 item 182 外部 LAB 计划 | 同上 |
| 主线包含关系 | `96f2df1`、`4311dd9` 均为当前 `origin/feat/eaagp001-ontology-skill`（核对时 tip `25375c6`；此前 `12212f9`）祖先；`node-agent/session-protocol.mjs` 当前含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及 `MF_INVALID_CONTEXT_ENTRY` / `MF_BAD_DIGEST` 校验 | 源码只读核对（`git fetch` 后核对 tip 与 `node-agent` 子树） |
| 生产 `node.win.1` 文档既有现状（**待窗口前只读复核**） | 节点包 **`1.0.0-p1-25-b1`**（zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`，207,318 B，自 `00dc6248a4fbf95118be20725e2688b982a9b3e0` 构建；包内 `node-agent/package.json` 仍标 `1.0.0-p1-24`，属既有标注差异）；`SESSION_PENDING_ROUTE=nodes`；`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；安装根 `C:\eaagp\node-agent`、bundle 根 `C:\eaagp\bundles` | `docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/handoff-to-ac-manager-20261212.md`。**本次未连接生产；窗口前必须按 §2.1 只读复核** |
| 生产治理面既有基线（文档记录） | 镜像 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81c…`；migrations 88（v82）；health 200；`MARKET_*` 关闭/absent；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；节点 epoch=2；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0 | `docs/ops/handover-20261225.md`、`docs/ops/admission-baseline-20261225.md`（交接时只读基线；窗口前复核） |
| 治理面 CONTEXT 契约现状 | 生产镜像基线 `407bc56` 的 `governance/src/delivery/session-manifest.ts` 已包含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及校验；本窗口**不需要部署/重启治理面** | `git grep 407bc56 -- governance/src/delivery/session-manifest.ts` |
| item 117 代码现状 | `node-agent/session-protocol.mjs` CONTEXT 白名单含 `verificationDigest`、`evaluationRunId`；非法 digest → `MF_BAD_DIGEST`；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；未知键仍丢弃；`materialized=false` / `registered=true` / 不落正文语义未变；隔离单测 37/37 PASS | 源码 + `docs/ops/item117-context-node-metadata-20261225.md` |
| 目标包相对现网包的产品差异 | 从 `00dc6248a4fbf95118be20725e2688b982a9b3e0`（p1-25-b1）到 `4311dd9` 的 `node-agent/` 变更：`node-agent.mjs`、`session-client.mjs`、`session-protocol.mjs`、`session-ready.mjs`、`README.md` + 测试；`bundles/` **无差异**。含 R4-01 E-02 外层副本一致性加固、ONTOLOGY artifact digest 辅助、item 117 CONTEXT metadata 与错误码统一；**PR #178 合并后目标包还将包含 `context.provider.v1` 能力声明**（最终差异以 §2.3 冻结 commit 的 diff 为准） | `git diff --stat 00dc624 4311dd9 -- node-agent bundles`；PR #178 合并后再按冻结 commit 复核 |
| 已确认窗口（Owner） | **12-26 下午 CST 14:00–18:00**（Owner 已确认；原 12-29 建议不再作为当前窗口）；A/C 参与人：**manager agent 2 + 必要时一名只读复核 worker**（只读见证并记录）。**仍需 Owner 窗口前最终书面授权 E-00**（窗口 ID/范围/执行人/回滚负责人/停止条件） | Owner 已确认窗口；E-00 待窗口前完成；A/C 只读复核后由 Owner 最终授权；本文未据此执行 |
| **能力声明口径（已明确处置，冻结前置）** | 主线 `node-agent/node-agent.mjs:218` 的 `NODE_CAPABILITIES` 仍为 `['ontology.artifact.v1', 'knowledge.reference.v1']`，**未声明 `context.provider.v1`**；治理面 capability gate 在节点已上报 capabilities 数组时按数组判定，未声明则裁掉 CONTEXT（required 时签发失败 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`；非 required 时裁掉并记 limitations）。隔离 LAB 是向隔离 `node.capabilities` 夹具行声明该能力。**处置：PR #178（head `5efcb350e7cf3d5d00bb26ff07f00887fc21c924`，A/C 复核中）合并后将其 commit 纳入目标包；若未纳入/未合并，则真机 CONTEXT 回显 BLOCKED/NOT RUN**；作为窗口前冻结前置条件，不采用节点注册/配置声明或直接改生产 DB 绕过（当前源码 capabilities 为硬编码常量，未发现 env/config 覆盖路径） | `node-agent/node-agent.mjs:218`、`governance/src/delivery/capabilities.ts`、`governance/src/delivery/session-manifest.ts`、`node-agent/README.md`；PR #178（OPEN，待合并/冻结）；item 201（dispatch `ctx_0b008f42a5a2`） |
| 真实引擎现状与 A/C 边界 | RAGFlow remote adapter 有配置口径（`RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL`、SecretRef、`RAGFLOW_PROVIDER_REF`），但 CONTEXT 真实引擎回显 **NOT RUN**；ContextForge 为可选 Adapter 占位，`CONTEXT_FORGE_ADAPTER_MODE` 默认 disabled，配置后仍返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络），**未实现远端**，本窗口不可验收。**A/C 无入口/凭据/可用性信息**；入口/凭据由**环境 owner 通过安全渠道提供**（不入库/不进聊天）；窗口前未提供或不可用 → 真实引擎项明确 **NOT RUN**，**不阻断节点升级/回显验证** | `docs/ops/p1-13-ragflow-remote-runbook.md`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-ragflow-provider.ts`、A/C 回复 `msg_2581d0ece030` 与本轮 A/C 审阅 |

## 1. 范围与边界

### 1.1 在范围内（仅在 Owner 明确授权窗口后由 B/ops 执行）

1. **仅 `node.win.1` 单节点** `node-agent` 包升级（含 `C:\eaagp\node-agent` 运行时文件替换与 resident 重启）；不涉及其他节点。
2. **变更前只读基线**：health、节点包版本/关键文件摘要、计划任务/进程、配置键存在性（不打印值）、节点心跳/attestation、治理面 `MARKET_*` 保持关闭；只读。
3. **升级后只读验收**：节点 health/心跳、版本/标记、RIT/mTLS 日志与 attestation；CONTEXT metadata 回显与错误码的**受控验证**（前提见 §3 与 §6）。
4. **真实引擎回显（可排附加项）**：仅在**环境 owner 通过安全渠道提供入口/凭据/可用性**并由 Owner 明确授权的前提下，验证真实 RAGFlow（及如已具备的 ContextForge）相关 CONTEXT 回显；A/C 无凭据。窗口前未提供或不可用 → 真实引擎项如实 **NOT RUN**，**不阻断节点升级与 CONTEXT metadata 回显验证**（受控/隔离证据或窗口可得范围内），不得用 mock/隔离夹具结果冒充真实引擎验证。
5. **证据与回滚**：脱敏证据归档；回滚点/备份保留；必要时按 §4 回滚。
6. **见证**：A/C 只读见证；B/ops 执行与回滚，责任分离。

### 1.2 明确不在范围内（硬边界）

1. **`MARKET` 保持关闭**：不设置、不修改、不开启任何 `MARKET_*`（`MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` / `MARKET_APPLICATION_ENABLED` 等保持 absent）；不开放生产 C 类业务写入；不重开 C-A/MARKET 窗口。
2. **不改生产 DB / 不写 SQL / 不改 schema / 不跑迁移**：本窗口不做任何人为 DB 写入、DDL、迁移或夹具造数。**说明**：节点 resident/agent 既有正常运行会继续写心跳、attestation 续期、`enrollment-tokens` 等运行态行（现网既有行为，非本窗口新增写入）；窗口前须向 A/C 见证说明，不将其计为业务写入。只读查询（SELECT/只读接口）需 Owner/ops 授权并全程留证；本计划不含 SQL 写。
3. **不动生产容器/治理面**：不部署、不重启、不修改 `deploy-governance-1` / `deploy-postgres-1` / `deploy-caddy-1` / `.env.prod` / compose / Caddy / policy / 迁移；除节点主机的 `node-agent`/`bundles` 文件替换与 resident 计划任务重启外，不改动生产主机其他内容。
   - **不执行 RIT 撤销 / revocation epoch bump**：本窗口仅只读采集 RIT 签发/TTL/续期事实；RIT 撤销移出本窗口（另批窗口或归 item 182），不改治理面/DB。
4. **不碰 item 182 隔离栈**：不启动、不修改、不复用 item 182 的隔离 LAB 环境/脚本/数据；不把 item 182 栈状态纳入本窗口。
5. **不写产品代码/迁移/开关**：本 PR 与窗口执行均不改 `governance/**`、`node-agent/**` 产品源码（目标包来自已合并主线 commit；如需产品改动另开 PR 并重新审阅）。
6. **配置不变更**：不改 `config.env` / `resident.env` 的任何键值（§2.4）；若窗口前只读复核发现必需键缺失，**停止并重新报批**，不在本窗口夹带配置变更。
7. **凭据不入库/不打印/不落盘到证据**：token、JWT、私钥、证书私钥、`resident.env` 全文、Authorization 头、真实 nonce/签名原值不得进入仓库、聊天、工单或证据包。
8. **不 force / rebase / amend 既有历史**；不自行合并 PR。
9. **不称 M4 PASS / 不称准入 / 不称 item 182 已验证**（§7）。

### 1.3 角色与授权

| 角色 | 职责 |
|---|---|
| Owner | 明确授权窗口（窗口 ID/时间/范围/参与人/回滚负责人）；确认目标包/commit 与测试夹具/真实引擎可用性；最终判定 |
| B/ops | 执行前只读基线、备份、替换、重启、只读验收、回滚；回传脱敏事实 |
| A/C | 只读见证；独立复核证据；M4-B3 逐项对账；不代签、不执行 |
| RUN | 确认 M4-B3 对账口径与是否需要 DSH 真实激活证据（本窗口默认不含 DSH 真实激活/PEP 真机） |

## 2. 最小变更清单（全部为**待 Owner 窗口前最终书面授权 E-00 后执行**；当前 NOT RUN）

### 2.1 变更前只读基线（窗口前 P0；只读，不打印秘密值；当前 NOT RUN）

**目标**：在动任何文件前确认现网节点与文档基线一致；任一不符 → **S0 停止**，不开窗，重新报批。

只读核对（在 `node.win.1` 管理员 PowerShell；不修改节点程序/配置/DB、不重启，仅向证据目录写脱敏文本；**不打印 `resident.env`/`config.env` 的值**）：

```powershell
$ErrorActionPreference = 'Stop'
$E = 'C:\eaagp\evidence\item117-node-WINDOW'   # 窗口前把 WINDOW 替换为实际窗口标识并创建；仅存脱敏文本
New-Item -ItemType Directory -Force $E | Out-Null

# 1) 计划任务/进程（只读）
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$tasks | Select-Object TaskName,State | Tee-Object "$E\p0-tasks.txt"
$tasks | ForEach-Object { ($_ | Select-Object TaskName,@{n='Action';e={$_.Actions.Execute + ' ' + $_.Actions.Arguments}},@{n='Trigger';e={($_.Triggers | ForEach-Object CimClass.CimClassName) -join ','}}) } |
  Format-List | Out-String | Tee-Object "$E\p0-task-detail.txt"
# 固化实测唯一活跃任务名（W-2/W-3 只使用该名称，不再用通配符猜任务名）
$activeTasks = @($tasks | Where-Object { $_.State -in @('Running','Ready') })
if ($activeTasks.Count -ne 1) { throw "P0_ACTIVE_TASK_COUNT=$($activeTasks.Count)" }
$taskName = $activeTasks[0].TaskName
"TASK_NAME=$taskName" | Tee-Object "$E\p0-task-name.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CreationDate | Tee-Object "$E\p0-processes.txt"

# 2) 配置位置与键名（只列键名/是否存在，绝不输出值）
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
"RESIDENT_CONFIG=$cfg" | Tee-Object "$E\p0-resident-config-path.txt"
$expectKeys = @(
  'MTLS_CLIENT_CERT_FILE','MTLS_CLIENT_KEY_FILE','MTLS_CA_FILE',
  'RUNTIME_IDENTITY_ENABLED','SESSION_PROTOCOL_ENABLED','SESSION_RESOURCE_ID',
  'SESSION_TENANT_ID','SESSION_PENDING_ROUTE','SESSION_TRUSTED_PUBLIC_KEYS_FILE',
  'NODE_ID','INSTANCE_ID','CONTROL_PLANE'
)
$keyReport = foreach ($k in $expectKeys) {
  $line = (Select-String -Path $cfg -Pattern "^\s*$k\s*=" | Select-Object -First 1)
  if ($line) {
    $v = if ($line.Line -match "^\s*$k\s*=\s*(.*)$") { $Matches[1].Trim() } else { '' }
    if ($k -match 'KEY_FILE|CERT_FILE|CA_FILE|KEYS_FILE|PRIVATE_KEY') { "$k=PRESENT" }
    elseif ($k -in @('NODE_ID','INSTANCE_ID','SESSION_TENANT_ID','SESSION_PENDING_ROUTE')) { "$k=$v" }
    else { "$k=PRESENT_NONEMPTY=$([bool]$v)" }
  } else { "$k=ABSENT" }
}
$keyReport | Tee-Object "$E\p0-config-keys.txt"
# 只读文件 ACL（不输出内容）
icacls $cfg | Tee-Object "$E\p0-config-acl.txt"

# 3) 节点包身份（只读；注意旧 p1-24 同样有 b1 标记且 package.json 仍标 1.0.0-p1-24，不能只靠版本/标记判身份）
$pkg = Get-Content 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
"package.json.version=$($pkg.version) (仅作参考；p1-25-b1 与旧 p1-24 均标 1.0.0-p1-24，非判据)" | Tee-Object "$E\p0-pkg-version.txt"
$hashReport = foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
  $h = (Get-FileHash "C:\eaagp\node-agent\$f" -Algorithm SHA256).Hash.ToLower()
  "$h  $f"
}
$hashReport | Tee-Object "$E\p0-file-sha256.txt"
$item117 = (Select-String -Path 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
"item117_markers=$item117 (期望 0=旧包；>0 说明已是目标包，须停止并重新确认)" | Tee-Object -Append "$E\p0-file-sha256.txt"
$b1 = (Select-String -Path 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
"b1_markers=$b1 (期望 >0；注意旧 p1-24 也含 b1 标记，仅作辅助，不能替代下方 MANIFEST 比对)" | Tee-Object -Append "$E\p0-file-sha256.txt"

# 3b) 与 p1-25-b1 MANIFEST 期望哈希逐文件比对（只读；任何一个不符 → S0 中止）
$expVersion = '1.0.0-p1-25-b1'
$expZipSha = 'da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb'
$expZipSize = 207318
$expPayloadDigest = 'sha256:8e97ac33eddc0bec8903765cc91ec15de906288127b7cbfc0aa5cc1b1611d385'
$expFileCount = 72
# 期望 manifest：窗口前由 B/ops 经 Owner 授权的只读渠道取得 p1-25-b1 兄弟 manifest（或本地已有旧包发布副本）到证据目录，
# 并记录其 sha256；不得覆盖/写入节点安装目录。例：
# Invoke-WebRequest -UseBasicParsing -Uri 'https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.manifest.json' -OutFile $oldManifestFile
$oldManifestFile = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-25-b1.manifest.json'
if (-not (Test-Path -LiteralPath $oldManifestFile)) { throw 'P0_OLD_MANIFEST_MISSING' }
$oldManifestSha = (Get-FileHash -LiteralPath $oldManifestFile -Algorithm SHA256).Hash.ToLower()
"OLD_MANIFEST_SHA256=$oldManifestSha" | Tee-Object "$E\p0-old-manifest.txt"
$oldManifest = Get-Content -LiteralPath $oldManifestFile -Raw | ConvertFrom-Json
$identityOk = ($oldManifest.package.version -eq $expVersion) -and ($oldManifest.archive.sha256 -eq $expZipSha) -and
  ([int64]$oldManifest.archive.size -eq $expZipSize) -and ($oldManifest.payloadDigest -eq $expPayloadDigest) -and
  ([int]$oldManifest.fileCount -eq $expFileCount)
if (-not $identityOk) { throw 'P0_OLD_MANIFEST_IDENTITY_MISMATCH' }
$manifestMismatch = @()
foreach ($f in @($oldManifest.files)) {
  $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { $manifestMismatch += "$($f.path):MISSING"; continue }
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  $sz = (Get-Item -LiteralPath $p).Length
  if ($h -ne $f.sha256 -or [int64]$sz -ne [int64]$f.size) { $manifestMismatch += "$($f.path):sha=$h size=$sz" }
}
if ($manifestMismatch.Count -gt 0) {
  $manifestMismatch | Tee-Object "$E\p0-manifest-mismatch.txt"
  throw "P0_MANIFEST_MISMATCH=$($manifestMismatch.Count)"
}
"P0_MANIFEST_MATCH version=$expVersion zip_sha=$expZipSha files=$($oldManifest.fileCount) manifest_sha=$oldManifestSha" |
  Tee-Object "$E\p0-manifest-match.txt"

# 4) 健康/日志（只读；原始日志不得直接写证据：先脱敏+扫描，命中即不写原文）
function Get-RedactedLogTail {
  param([string]$Path, [int]$Tail = 80)
  if (-not (Test-Path -LiteralPath $Path)) { return @('<log-missing>') }
  $raw = (Get-Content -LiteralPath $Path -Tail $Tail -ErrorAction Stop) -join "`n"
  $red = $raw `
    -replace '(?i)Bearer\s+[A-Za-z0-9._~+/=-]+', 'Bearer [REDACTED]' `
    -replace 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', '[REDACTED-JWT]' `
    -replace '(?i)["'']?(token|secret|password|api[_-]?key|authorization|enrollment[_-]?token)["'']?\s*[:=]\s*["'']?\S+', '$1=[REDACTED]' `
    -replace '(?i)BEGIN [A-Z ]*PRIVATE KEY', '[REDACTED-PRIVATE-KEY]'
  if ($red -match '(?i)(eyJ[A-Za-z0-9_-]{8,}\.|BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[A-Za-z0-9._~+/=-]{8,})') {
    return @('<redaction-verification-failed>')
  }
  return @($red -split "`n")
}
$logPath = 'C:\eaagp\logs\resident.log'   # 按 §2.2/P0 实测日志路径替换（如 node-agent\.runtime\node-agent-resident.err.log）
Get-RedactedLogTail -Path $logPath -Tail 80 | Tee-Object "$E\p0-log-tail.txt"
```

治理面只读核对（由 Owner/ops 授权渠道，只读；当前 NOT RUN）：
- `GET https://eaagp.lcetron.com:4433/healthz` → **200**；确认容器未重启/镜像未变（只读 `docker ps`/`docker inspect` 如授权）；
- 节点心跳新鲜：`node.win.1` 的 `last_seen` 在近 1 分钟内，`enrollment_status='enrolled'`；`runtime_instance` 状态符合现状；`flt_dsh_resource`（`dshres.tenant-a.node.win.1.dsh.win.1`）`attestation_state=VALID`；
- `node.capabilities` 当前为 `["knowledge.reference.v1","ontology.artifact.v1"]`（顺序以实际为准）；
- `MARKET_*` absent（容器 env 与 `.env.prod` 只读核对）；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0；
- 无 RUNNING TaskRun（如有 → 停止，另行安排）。

**P0 判定**：
- 期望现网节点包为 **`1.0.0-p1-25-b1`**（zip sha `da353ff1…67ccb`，size 207,318 B，fileCount 72，`payloadDigest` `sha256:8e97ac33…1d385`）；P0 必须完成 §2.1 3b 的 **MANIFEST 逐文件期望哈希比对**（72/72 文件 sha256+size 全部匹配），**`session-protocol.mjs`/`node-agent.mjs` 等文件 hash 与 manifest 不一致、或旧 p1-24 混入（即使有 b1 标记/package.json 同为 1.0.0-p1-24）→ S0 中止**，不更新/不替换、重新报批。
- 期望 `SESSION_PENDING_ROUTE=nodes`，`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；P0 固化的实际唯一活跃任务名（`p0-task-name.txt`）已记录；若现场不是该基线（例如已被升级或包被替换）→ **S0 停止**。
- 期望 `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`、`SESSION_PROTOCOL_ENABLED=true`、`SESSION_RESOURCE_ID`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE`、`RUNTIME_IDENTITY_ENABLED=true`、`NODE_ID=node.win.1`、`INSTANCE_ID=dsh.win.1` 均已存在且非空；具体值只记录存在性/枚举型非密值，不输出密钥/证书内容。若任一缺失 → **S0 停止**，本窗口不补配置（需另行授权）。

### 2.2 现网 `node.win.1` 现状（文档既有记录；待 §2.1 复核）

| 项 | 文档既有值 | 复核要求 |
|---|---|---|
| 主机/节点 | `node.win.1`（Windows；tenant-a）；资源 `dshres.tenant-a.node.win.1.dsh.win.1`（DSH `dsh.win.1`） | 窗口前只读确认节点在线/心跳新鲜 |
| 安装路径 | `C:\eaagp\node-agent`；bundle `C:\eaagp\bundles`；artifacts `C:\eaagp\node-agent\artifacts`（或既有配置路径） | 只读确认存在与文件摘要基线 |
| 现网节点包/commit/校验和 | `1.0.0-p1-25-b1`；zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`；207,318 B；文档记录自 `00dc6248a4fbf95118be20725e2688b982a9b3e0` 构建；包内 `node-agent/package.json` 仍 `1.0.0-p1-24`（已知标注差异，**不以 package.json 单独作版本判据**）；安装文件校验和由 P0 `p0-file-sha256.txt` 只读基线记录 | 窗口前只读确认实际包版本/构建 commit/文件摘要；若不一致停止重报 |
| 服务单元/进程名/启动方式 | 计划任务 `MfgDshNodeAgent*` 中**唯一活跃任务**（历史 `MfgDshNodeAgentSystem` SYSTEM/ONSTART；当前用户 ONLOGON `MfgDshNodeAgentResident`，以 P0 实测并固化到 `p0-task-name.txt` 的名称为准）；进程名为 Windows `node.exe`：supervisor `resident.mjs` + 子进程 `node-agent.mjs`；`resident.mjs` 按需签发短期 enrollment token、异常重启、指数退避、offline 上报；`npm run resident` / `npm run resident:stop`；共享运行锁，不得双启 | 窗口前只读确认任务名/Principal/Action/Trigger/State 与进程列表，固化实际任务名并记录证据 |
| 监督配置 | `RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`（Machine 级；ACL 收紧，Agent 不可读目录；`config.env` 仅非密项） | 只读确认路径/ACL/键存在性；不输出值 |
| 日志 | `%RESIDENT_LOG_DIR%`（默认相对 `node-agent` 的 `.runtime`）：`node-agent-resident.out.log`、`.err.log`、`node-agent-resident-supervisor.log`、`node-agent-resident-state.json`；既有文档亦出现 `C:\eaagp\logs\resident.log` / `C:\eaagp\runtime\...` | 窗口前定位实际日志路径并记录；回传脱敏 tail |
| 认证/运行身份 | mTLS 客户端证书（`MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`）；`RUNTIME_IDENTITY_ENABLED=true`（RIT，scope 含会话读取与工具调用；`RIT_LEGACY_FALLBACK` 默认关闭）；`RUNTIME_IDENTITY_MODE=enforce`（治理面） | 只确认键存在；窗口内日志确认 RIT ready（不含 token） |
| 会话路由 | `SESSION_PENDING_ROUTE=nodes`（`GET /api/v1/nodes/node.win.1/sessions`；需治理面 `mkt.session.read` policy） | 窗口前复核键值与路由可用（只读） |
| 能力声明 | `["knowledge.reference.v1","ontology.artifact.v1"]`（**不含 `context.provider.v1`**）；PR #178 合并并纳入目标包后才会上报 | 只读确认；见 §0 能力声明口径、§2.3 冻结清单与 §6 #3 |
| 旧配置备份与恢复点 | 窗口前备份到 `C:\eaagp\backups\item117-node-<stamp>\`（含 `node-agent/`、`bundles/`、`config.env`、`resident.env` 及 sha256；备份目录 ACL 默认**仅 B/ops 账户可读写**，见 W-2；如需 SYSTEM 访问须窗口前 A/C 确认并记录）；回滚点 `RBK-ITEM117-NODE-<stamp>`（§4.2/§4.3） | 窗口前只读确认备份父目录/空间；恢复时先还原程序文件并核对配置 sha；**仅当配置 sha 异常（≠停前值）时**走 §4.3 配置异常恢复分支从备份还原并复核 |

### 2.3 目标 node-agent 包与 commit（**待 PR #178 合并后冻结；当前 NOT RUN / 不可执行**）

> **冻结门禁**：PR #178（`feat(node): item 201 心跳能力声明 context.provider.v1`，head `5efcb350e7cf3d5d00bb26ff07f00887fc21c924`，OPEN，A/C 复核中）合并前，下列冻结项均为**占位/未冻结**；**禁止把 TBD/占位值当作可执行输入**。窗口执行前必须完成下方「执行前冻结检查清单」，并把冻结值回填本文/证据 E-02 后再开窗；收到 PR #178 合并 commit 后再补 freeze 值并 push。

| 冻结项（待 PR #178 合并后冻结） | 当前状态 / 口径 |
|---|---|
| 目标主线 commit SHA | **待冻结（占位）**：PR #178 合并后的 `origin/feat/eaagp001-ontology-skill` 主线 commit（应包含 PR #164 `96f2df1e9255bec294058166f5490fdac75a71df`、PR #166 `4311dd9a2e06a1160b6101c082eb2fc61c4391f0`、PR #178 的 `context.provider.v1` 能力声明）。合并前**不得**以 `4311dd9`/`12212f9`/`25375c6` 或任何 TBD 作为可执行目标包输入 |
| 构建制品来源 | **待冻结（占位）**：PR #178 合并后主线 commit 的本地隔离净源构建（`deploy/pkg/build-node-pkg.mjs`），或 Coordinator/A/C 提供的同源构建制品及来源记录；禁止未来源可追溯/未校验的包 |
| 目标包版本 | **待冻结（占位）**：由冻结后的构建 `--version` 决定（候选命名示例 `1.0.0-p1-26-item117`；`node-agent/package.json` 仍可能标 `1.0.0-p1-24`，属既有标注差异，**不能单独作身份判据**） |
| 包 SHA256 / 大小 / 文件数 | **待冻结（占位）**：zip sha256、字节数、payload 文件数、`payloadDigest`、兄弟 `.manifest.json` sha256（由冻结构建输出回填；窗口前写入 E-02） |
| 构建/校验证据 | **待冻结（占位）**：`node --check`（`session-protocol.mjs`/`session-client.mjs`/`session-ready.mjs`/`node-agent.mjs`/`resident.mjs`）、单测（`knowledge-reference` + `session-manifest` + `session-ready` 期望 37/37；合并后全量回归以 CI/冻结记录为准）、`node deploy/pkg/verify-node-pkg.mjs <zip>` 期望 **15/15 PASS**、secret scan 0 findings、关键标记核对（`context.provider.v1` 能力声明、`verificationDigest`/`evaluationRunId`/`MF_INVALID_CONTEXT_ENTRY`、B-1 `nodeSessions`/`pendingRoute`） |
| 发布/交付 | **待冻结（占位）**：是否发布既有静态工具目录或采用带外传输需 Owner 授权（静态目录发布属生产主机变更）；两者均须以冻结的包 SHA256 校验；当前 NOT RUN |
| 包内容边界 | `node-agent/` 运行时文件 + `bundles/`（冻结记录中确认 `bundles/` 差异）；不打入 `config.env`、`resident.env`、`*.jwt`、`*.pem`、`*.key` |
| 能力声明冻结条件 | **处置已明确**：PR #178 合并后将其 commit 纳入目标包；**若未纳入/未合并 → 真机 CONTEXT 回显 BLOCKED/NOT RUN**；作为窗口前冻结前置条件，不得以节点注册/配置声明或直接改生产 DB 绕过（本窗口边界禁止 DB 写） |

**执行前冻结检查清单（全部满足才可进入 W-0；任一项未冻结/缺失 → S0 不开窗）**：
- [ ] PR #178 已合并且已记录合并后主线 commit SHA（冻结 commit）；确认 `origin/feat/eaagp001-ontology-skill` 包含该 commit。
- [ ] 目标包由冻结 commit 构建（或来源可追溯的同源制品）；zip sha256/大小/文件数/`payloadDigest`/兄弟 manifest sha256 已回填本文 §2.3 与 E-02。
- [ ] 冻结证据齐备：`verify-node-pkg` 15/15 PASS、secret scan 0 findings、`node --check` 通过、相关单测通过（合并后全量回归以 CI/冻结记录为准）。
- [ ] 解包核对：`node-agent/node-agent.mjs` 的 `NODE_CAPABILITIES` 包含 `context.provider.v1`；`session-protocol.mjs` 含 item 117 标记；`session-client.mjs` 含 B-1 标记；`package.json` 版本差异已在证据中注明。
- [ ] A/C 已复核目标包与现网 `1.0.0-p1-25-b1` 的差异/兼容性（含 R4-01 E-02/ONTOLOGY/item 117/PR #178），且本文冻结值已推送更新。
- [ ] Owner 窗口前最终书面授权 E-00（12-26 14:00–18:00 CST 窗口）与 A/C 只读复核确认已记录；**任一未满足不得开窗**。

### 2.4 resident 启动方式/路径与配置变更

| 配置项 | 现网（文档口径） | 本窗口是否变更 | 说明 |
|---|---|---|---|
| 安装/启动路径 | `C:\eaagp\node-agent\resident.mjs` 监督 `node-agent.mjs`；`bundles` 在 `C:\eaagp\bundles` | **否**（仅替换 `node-agent` 与 `bundles` 文件，保留 `config.env` / `resident.env`） | 复制前后 `config.env` / `resident.env` sha256 必须一致（硬校验，失败即回滚） |
| 计划任务/启动方式 | P0 固化的唯一活跃任务（文档既有 `MfgDshNodeAgentResident`/历史 `MfgDshNodeAgentSystem`，以 `p0-task-name.txt` 为准）；`npm run resident` / `npm run resident:stop` | **否** | 由实际任务托管时使用 `Stop-ScheduledTask` / `Start-ScheduledTask`；W-2/W-3 只使用 P0 固化任务名；**不得同时用前台 `npm run resident` 与计划任务双启**（共享运行锁） |
| `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE` | 已配置在 `C:\eaagp\secrets\resident.env`（生产必需） | **否** | 只确认键存在与文件可读（ACL）；不读取/不打印内容；不改证书 |
| `RUNTIME_IDENTITY_ENABLED` | 期望 `true`（RIT；生产 `RUNTIME_IDENTITY_MODE=enforce`） | **否** | 窗口前确认键值（非密）；升级后日志确认 RIT 正常、无 401 |
| `RIT_SCOPES` / `RIT_RESOURCE_ID` / `RIT_TTL_SECONDS` / `RIT_REFRESH_BEFORE_SECONDS` / `RIT_SPAWN_MIN_REMAINING_SECONDS` / `RIT_LEGACY_FALLBACK` | 既有配置（`RIT_RESOURCE_ID` 默认取 `SESSION_RESOURCE_ID`；TTL 默认 300s/上限 3600s；`RIT_LEGACY_FALLBACK` 默认关闭） | **否** | 不新增/不改 scope/TTL/回退开关；窗口前只读确认键值（不打印 token） |
| `SESSION_PROTOCOL_ENABLED` | 期望 `true` | **否** | CONTEXT 回显依赖会话协议开启 |
| `SESSION_RESOURCE_ID` / `SESSION_TENANT_ID` | 期望 `dshres.tenant-a.node.win.1.dsh.win.1` / `tenant-a` | **否** | 窗口前只读确认 |
| `SESSION_PENDING_ROUTE` | `nodes` | **否** | 保持 `nodes`；不切回 legacy |
| `SESSION_TRUSTED_PUBLIC_KEYS_FILE` / `SESSION_RESOURCE_PRIVATE_KEY` | 既有带外信任库/资源私钥路径 | **否** | 只确认存在；不打印密钥 |
| `CONTROL_PLANE` | 生产 HTTPS 治理面 | **否** | 不改 |
| 进程名/服务配置 | Windows `node.exe` 运行 `resident.mjs`（supervisor）与子进程 `node-agent.mjs`；服务由计划任务 `MfgDshNodeAgentResident`/`MfgDshNodeAgentSystem`（实际唯一活跃任务）与 Machine 级 `RESIDENT_CONFIG` 托管 | **否** | 启停使用实际计划任务；不新增服务/任务定义；不改 Principal/Trigger |
| 旧配置备份与恢复点 | 备份 `config.env`、`resident.env` 到 `C:\eaagp\backups\item117-node-<stamp>\`（目录 ACL 默认**仅 B/ops 账户可读写**；只记录 sha256，不输出内容）；恢复点 `RBK-ITEM117-NODE-<stamp>` | **否（计划零配置变更）** | 若复制导致配置 sha 变化即触发回滚；回滚时先核对配置 sha，**仅异常（≠停前值）时**从备份还原并核对回停前值（统一口径见 §4.3） |
| 产品代码/能力声明 | 目标包含 item 117 校验/回显；主线 `NODE_CAPABILITIES` 当前未含 `context.provider.v1`；PR #178（head `5efcb35`，OPEN/A/C 复核中）合并后纳入目标包 | **否（需 PR #178 合入后冻结构建）** | 见 §0 能力声明口径、§2.3 冻结检查清单与 §6 #3：PR #178 合并后纳入目标包 commit；若未纳入/未合并 → 真机 CONTEXT 回显 BLOCKED/NOT RUN；不在本节点窗口夹带产品代码/DB 写 |
| 治理面 env/schema/迁移/MARKET 开关 | `MARKET_*` absent；`AUTHZ_PEP_MODE` unset；migrations 88 | **否** | 本窗口零变更；不写 DB |

**结论（统一口径）**：本窗口预期 **零配置变更**（仅包替换 + 重启）；`config.env`/`resident.env` 应保持停前字节/摘要。若复制导致配置 sha 变化即触发失败回滚；回滚默认不覆盖配置，仅当配置 sha 与停前值不一致时进入 §4.3「配置异常恢复分支」从备份还原并核对回停前值；任何配置异常均记录并通知 A/C。

### 2.5 部署/替换与重启步骤（待 Owner 窗口前最终书面授权 E-00 后执行；当前全部 NOT RUN）

> 前置：§2.1 P0 通过；Owner 窗口授权与 A/C 见证已到位；目标包已按 §2.3 构建、校验、取得（sha/大小/MANIFEST 已记录）；回滚点/备份目录确认。
> **W-0～W-5 应在同一管理员 PowerShell 会话按顺序执行**；开窗前先填共享参数（占位值必须替换；**仅在 §2.3 冻结检查清单全部完成后填入冻结值**；本文件未执行）：
>
> ```powershell
> $version = 'FILL-AT-WINDOW'    # 目标包版本（§2.3 确认后）
> $zipSha  = 'FILL-AT-WINDOW'    # 目标包 zip sha256
> $size    = 0                   # 目标包字节数
> $pkgUrl  = 'FILL-AT-WINDOW'    # 经批准的包 URL/带外路径
> $E       = 'C:\eaagp\evidence\item117-node-WINDOW'  # 把 WINDOW 替换为实际窗口标识
> $pkgDir  = "C:\eaagp\nodepkg-$version"
> if ($version -like 'FILL*' -or $zipSha -like 'FILL*' -or $pkgUrl -like 'FILL*' -or $size -le 0) { throw 'WINDOW_PARAMS_NOT_SET' }
> ```

**W-0 开窗确认（只读 + 记录）**
1. 记录窗口 ID、UTC/本地时间、B/ops 执行人、A/C 见证人、回滚负责人；确认 `MARKET_*` 保持 absent、`AUTHZ_PEP_MODE` unset、无 RUNNING TaskRun、治理面 healthz 200。
2. 停止条件确认：任一 P0 不符、意外生产变更、窗口外变更 → **S0 停止**。

**W-1 下载/解包目标包（不覆盖现网）**
```powershell
$zipName = "eaagp-node-pkg-$version.zip"
$zip = Join-Path $E $zipName
Invoke-WebRequest -UseBasicParsing -Uri $pkgUrl -OutFile $zip
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($sha -ne $zipSha) { throw "W1_SHA_MISMATCH=$sha" }
if ((Get-Item $zip).Length -ne $size) { throw 'W1_SIZE_MISMATCH' }
if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
Expand-Archive -Path $zip -DestinationPath $pkgDir -Force
$m = Get-Content (Join-Path $pkgDir 'MANIFEST.json') -Raw | ConvertFrom-Json
if ($m.package.version -ne $version) { throw "W1_MANIFEST_VERSION=$($m.package.version)" }
$item117 = (Select-String -Path (Join-Path $pkgDir 'node-agent\session-protocol.mjs') -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
$b1 = (Select-String -Path (Join-Path $pkgDir 'node-agent\session-client.mjs') -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
$ctxCap = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'context\.provider\.v1' | Measure-Object).Count
if ($item117 -lt 2 -or $b1 -lt 1 -or $ctxCap -lt 1) { throw "W1_MARKERS item117=$item117 b1=$b1 ctxCap=$ctxCap" }
```
记录 `W1_OK zip_sha=… size=… manifest_version=… markers=…`；任何不符 → **S0 停止**，不解包/不替换。

**W-2 停 resident + 备份 + 替换 + 本地自检**
```powershell
# 记录停前基线：任务名使用 P0 固化的实测名称（不再用通配符猜）
$p0TaskLine = Get-Content "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch '^TASK_NAME=(.+)$') { throw 'W2_P0_TASK_NAME_MISSING' }
$taskName = $Matches[1].Trim()
$activeNamed = @(Get-ScheduledTask -TaskName $taskName -ErrorAction Stop | Where-Object { $_.State -in @('Running','Ready') })
if ($activeNamed.Count -ne 1) { throw "W2_ACTIVE_TASK_COUNT=$($activeNamed.Count)" }
"TASK_NAME=$taskName" | Set-Content "$E\w2-task-name.txt" -Encoding ascii
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
if (-not (Test-Path $cfg)) { throw 'W2_RESIDENT_CONFIG_MISSING' }

# 停止计划任务 + 请求 supervisor 停止 + 清理残留进程
Stop-ScheduledTask -TaskName $taskName
$env:RESIDENT_CONFIG = $cfg
Push-Location 'C:\eaagp\node-agent'
npm run resident:stop
Pop-Location
Start-Sleep -Seconds 3
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
if ($procs.Count -gt 0) {
  $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Start-Sleep -Seconds 3
  $still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
  if ($still.Count -gt 0) { throw "W2_PROCESSES_REMAIN=$($still.Count)" }
}

# 备份（停后备份；保留 config.env/resident.env；只记录摘要，不打印内容）
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$opsAccount = 'FILL-AT-WINDOW'   # 窗口前填 B/ops 运行账户（DOMAIN\user）；用于备份目录 ACL
if ($opsAccount -like 'FILL*') { throw 'W2_OPS_ACCOUNT_NOT_SET' }
$backup = "C:\eaagp\backups\item117-node-$stamp"
$rbkId = "RBK-ITEM117-NODE-$stamp"
$backupsRoot = 'C:\eaagp\backups'
New-Item -ItemType Directory -Force $backupsRoot | Out-Null
New-Item -ItemType Directory -Force $backup | Out-Null
# 备份目录受限 ACL：禁用继承，仅 B/ops 账户可读写；如需 SYSTEM 访问须窗口前经 A/C 确认并在证据中记录；不打印密钥配置内容
icacls $backup /inheritance:r /grant "${opsAccount}:(OI)(CI)F" | Out-Null
$extraAcl = @((Get-Acl -LiteralPath $backup).Access | Where-Object { $_.IdentityReference.Value -ne $opsAccount })
if ($extraAcl.Count -gt 0) { throw "W2_BACKUP_ACL_EXTRA=$($extraAcl.IdentityReference.Value -join ',')" }
(Get-Acl -LiteralPath $backup).Access | Select-Object IdentityReference,FileSystemRights,IsInherited |
  Out-String | Tee-Object "$E\w2-backup-acl.txt"

Copy-Item -Recurse -Force 'C:\eaagp\node-agent' (Join-Path $backup 'node-agent')
Copy-Item -Recurse -Force 'C:\eaagp\bundles'    (Join-Path $backup 'bundles')
if (Test-Path 'C:\eaagp\node-agent\config.env') { Copy-Item 'C:\eaagp\node-agent\config.env' (Join-Path $backup 'config.env') }
Copy-Item $cfg (Join-Path $backup 'resident.env')
$badFileAcl = @(Get-ChildItem -LiteralPath $backup -Recurse -File | Where-Object {
  @((Get-Acl -LiteralPath $_.FullName).Access | Where-Object { $_.IdentityReference.Value -ne $opsAccount }).Count -gt 0
})
if ($badFileAcl.Count -gt 0) { throw "W2_BACKUP_FILE_ACL_EXTRA=$($badFileAcl.Count)" }
$cfgShaBefore = (Get-FileHash $cfg -Algorithm SHA256).Hash.ToLower()
$cfEnvShaBefore = if (Test-Path 'C:\eaagp\node-agent\config.env') { (Get-FileHash 'C:\eaagp\node-agent\config.env' -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
"ROLLBACK_POINT=$rbkId BACKUP=$backup" | Tee-Object "$E\w2-backup.txt"
"RESIDENT_CONFIG_SHA=$cfgShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"CONFIG_ENV_SHA=$cfEnvShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"$rbkId" | Set-Content "$E\rollback-point.txt" -Encoding ascii
$backup | Set-Content "$E\backup-dir.txt" -Encoding ascii
$cfgShaBefore | Set-Content "$E\resident-config.sha256.baseline" -Encoding ascii
$cfEnvShaBefore | Set-Content "$E\config-env.sha256.baseline" -Encoding ascii

# 替换（保留 config.env / resident.env；bundles 与现网应无差异）
$payload = if (Test-Path "$pkgDir\payload") { "$pkgDir\payload" } else { $pkgDir }
Copy-Item "$payload\node-agent\*" 'C:\eaagp\node-agent\' -Recurse -Force -Exclude 'config.env','resident.env'
Copy-Item -Recurse -Force "$payload\bundles\*" 'C:\eaagp\bundles\'
$cfgShaAfter = (Get-FileHash $cfg -Algorithm SHA256).Hash.ToLower()
$cfEnvShaAfter = if (Test-Path 'C:\eaagp\node-agent\config.env') { (Get-FileHash 'C:\eaagp\node-agent\config.env' -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
if ($cfgShaAfter -ne $cfgShaBefore -or $cfEnvShaAfter -ne $cfEnvShaBefore) { throw 'W2_CONFIG_CHANGED_BY_COPY' }

# 目标标记/语法自检（只读、无网络、无 DB）
$item117 = (Select-String -Path 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
if ($item117 -lt 2) { throw "W2_ITEM117_MARKERS=$item117" }
$b1 = (Select-String -Path 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
if ($b1 -lt 1) { throw "W2_B1_MARKERS=$b1" }
$ctxCap = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
if ($ctxCap -lt 1) { throw "W2_CONTEXT_CAPABILITY_MARKERS=$ctxCap" }
Set-Location 'C:\eaagp\node-agent'
node --check session-protocol.mjs
node --check session-client.mjs
node --check session-ready.mjs
node --check node-agent.mjs
```

**W-2b 已安装包的离线内存自检（不建会话、不写文件、不访问网络/DB）**：
```powershell
Set-Location 'C:\eaagp\node-agent'
node -e "import('file:///C:/eaagp/node-agent/session-protocol.mjs').then(m=>{
  const d='sha256:'+'a'.repeat(64);
  const base=()=>({assetId:'context.x',assetVersionId:'context.x@1.0.0',indexBuildId:null,providerRef:'ragflow-provider@1.0.0',accessScope:'tenant:tenant-a',required:true,mandatory:true,delivery:'REFERENCE',type:'CONTEXT',ref:'context.x',version:'1.0.0',digest:d});
  const ok=m.normalizeSessionEntries([{...base(),metadata:{schemaVersion:'eaagp.context/v1',verificationDigest:d,evaluationRunId:'aer.item117.prod',unknownKey:'drop-me'}}])[0];
  if(ok.metadata.verificationDigest!==d||ok.metadata.evaluationRunId!=='aer.item117.prod') throw new Error('ECHO_FAIL');
  if(Object.prototype.hasOwnProperty.call(ok.metadata,'unknownKey')) throw new Error('UNKNOWN_KEY_NOT_DROPPED');
  let badDigest=null; try{ m.normalizeSessionEntries([{...base(),metadata:{verificationDigest:'sha256:not-a-digest'}}]); }catch(e){ badDigest=e.code; }
  if(badDigest!=='MF_BAD_DIGEST') throw new Error('BAD_DIGEST_CODE='+badDigest);
  let emptyRun=null; try{ m.normalizeSessionEntries([{...base(),metadata:{verificationDigest:d,evaluationRunId:'   '}}]); }catch(e){ emptyRun=e.code; }
  if(emptyRun!=='MF_INVALID_CONTEXT_ENTRY') throw new Error('EMPTY_RUN_CODE='+emptyRun);
  console.log('ITEM117_LOCAL_CHECK_OK');
}).catch(e=>{console.error('ITEM117_LOCAL_CHECK_FAIL',e.message);process.exit(1);})"
```
> 该自检只证明**已安装包**的纯函数行为（不依赖会话/DB/真实引擎），**不替代**真实 Manifest/Ready 回显与真实引擎证据；记录为 E-06b 单独项。

**W-3 启动 resident**
```powershell
# 任务名以 P0 固化、W-2 记录为准（不接受通配符重猜）
$p0TaskLine = Get-Content "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch '^TASK_NAME=(.+)$') { throw 'W3_P0_TASK_NAME_MISSING' }
$taskName = $Matches[1].Trim()
$logged = (Get-Content "$E\w2-task-name.txt" -ErrorAction SilentlyContinue)
if ($logged -ne "TASK_NAME=$taskName") { throw "W3_TASK_NAME_MISMATCH logged=$logged actual=$taskName" }
$taskNow = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
if ($taskNow.State -notin @('Running','Ready')) { throw "W3_TASK_STATE=$($taskNow.State)" }
Start-ScheduledTask -TaskName $taskName
$tStart = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"T_START_UTC=$tStart TASK=$taskName" | Tee-Object "$E\w3-start.txt"
Start-Sleep -Seconds 20
$taskAfter = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
$taskAfter | Select-Object TaskName,State | Tee-Object -Append "$E\w3-start.txt"
$procsAfter = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
$procsAfter | Select-Object ProcessId,CreationDate | Tee-Object -Append "$E\w3-start.txt"
$resCount = @($procsAfter | Where-Object { $_.CommandLine -match 'resident\.mjs' }).Count
$agentCount = @($procsAfter | Where-Object { $_.CommandLine -match 'node-agent\.mjs' }).Count
if ($taskAfter.State -ne 'Running' -or $resCount -ne 1 -or $agentCount -lt 1) {
  throw "W3_START_FAILED task=$($taskAfter.State) resident=$resCount agent=$agentCount"
}
```
（不得同时前台再起 `npm run resident`；若任务托管失败，按 §4 回滚或升级为停止事件。）

**W-4 只读验收**：按 §3 执行；升级后只读采集命令见 §5.3；不做业务写请求、不做 SQL 写、不开关 MARKET。
**W-5 关窗**：记录时间线、脱敏证据、SHA256SUMS；A/C 见证；按 §2.7 记录保留/清理决策（E-16）；若触发停止条件按 §4 回滚。

### 2.6 是否需在生产创建测试 Session/Manifest/Lease（待 Owner/A/C 确认；默认 NOT RUN）

- **默认口径**：本节点升级窗口**不创建**任何生产测试 Session / SessionManifest / Lease / Grant / Listing / Release，不做生产 DB 写入；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset。在此前提下真实节点 CONTEXT 端到端回显（§3.2 E-07）只能 **NOT RUN / BLOCKED**；节点升级本身、只读验收与已安装包离线自检可独立进行。
- **为什么需要额外授权**：E-01 仅接受 human SSO（mTLS 节点会 `403 HUMAN_ONLY`）；创建 Session 需已有 ACTIVE Grant（及其绑定的 Release/ACTIVE ReleaseManifest、岗位投影、资源归属/attestation、信任库等；如启用订阅检查还需满足订阅）；生产当前 ACTIVE Grant=0 / PUBLISHED Listing=0 / live Session=0，且 `MARKET_*` 关闭时 Listing/Grant/Application 写 API 返回 `403 FEATURE_DISABLED`。因此不调整现网开关/不写生产 DB 就无法产生新测试 Session。
- **若 Owner/A/C 要求生产端到端回显的最小对象范围（建议、待确认）**：
  1. 一个已绑定且 `PUBLISHED` 的 context provider 资产版本（`sourceKind` 按可用引擎/受控夹具；真实引擎不可用时不得把 mock 冒充真实引擎，仅可作为受控夹具并明确标注）；
  2. 一个含 CONTEXT Entry 的 Release/ReleaseManifest（ACTIVE），CONTEXT metadata 含 `verificationDigest`（`sha256:<64hex>`）与非空 `evaluationRunId`（由 context reference closure/评估运行产生），且节点能力声明满足 `context.provider.v1`（见 §2.3、§6 #3）；
  3. 最小范围 ACTIVE Grant（钉住上述 Release；主体含 human SSO 的 ACTIVE 岗位；`allowedCapabilities` 最小化）；必要时最小 Listing/订阅对象（按现场校验路径确认）；
  4. 由 human SSO 经 E-01 创建测试 Session/Manifest/Lease，随后节点 E-02/E-03 回显。
- **授权要求**：上述任一对象创建/开关调整均超出本节点窗口边界，须 **Owner 单独批准 C-A/MARKET 类窗口**（或明确的数据写入授权）并在获批窗口执行；`AUTHZ_PEP_MODE` 不放开；不得用直接 SQL 写库绕过治理 API/审计；本节点窗口不夹带。
- **清理/回滚方案（随另批窗口一起确认）**：优先使用治理面授权 API 终止测试 Session/Lease、撤销/下线测试 Grant/Listing（若 API 提供）；不直接 SQL `DELETE` 绕过审计；保留审计与证据；如曾调整任何开关，恢复为窗口前值并核对 `.env.prod`/容器 env 与窗口前一致（如逐字节/摘要一致）；若 API 不支持清理，记录残留对象与原因并取得 Owner/A/C 书面接受；清理失败按回滚/停止事件记录。
- **当前状态**：**待 Owner/A/C/RUN 确认**；默认 **NOT RUN**；本 DRAFT 不包含任何生产夹具创建/清理执行步骤。

### 2.7 清理/teardown 与保留策略（待 Owner/A/C 确认；当前 NOT RUN）

| 对象 | 位置/动作 | 保留/清理策略（决策） |
|---|---|---|
| 备份目录 `RBK-ITEM117-NODE-<stamp>` | `C:\eaagp\backups\item117-node-<stamp>\`（含 `node-agent/`、`bundles/`、`config.env`、`resident.env`；ACL 默认仅 B/ops 账户可读写，W-2 校验；如需 SYSTEM 访问须窗口前 A/C 确认并记录） | **默认保留**：至少保留至 A/C 复核完成且 Owner 书面确认关闭窗口；期间不删除、不改 ACL、不复制内容到证据/聊天/仓库；关闭后清理或长期保留由 Owner 书面决定并记录（清理前记录清单/sha 与见证） |
| 旧包 p1-25-b1 zip / 发布物 | 既有静态工具目录/本地基线（sha256 `da353ff1…67ccb`，207,318 B） | **不覆盖、不删除**；至少保留至 Owner/A/C 确认关闭窗口，作为回滚点 |
| 解包目录 `C:\eaagp\nodepkg-<frozen-version>` | 窗口内由 `Expand-Archive` 创建（W-1） | 验收通过且 Owner/A/C 确认后可清理；清理前记录路径与文件清单（不含任何配置/密钥内容）；回滚场景保留至回滚完成/确认；不得与备份目录混放 |
| 下载的目标 zip | `$E\eaagp-node-pkg-<frozen-version>.zip` | 保留至验收/回滚确认（复核来源，记录 sha256）；关闭后按 Owner/A/C 确认清理/归档并记录；不删除旧包 zip |
| 脱敏证据目录 `$E` | `C:\eaagp\evidence\item117-node-WINDOW` | 保留并收紧 ACL（Administrators/SYSTEM 或 Owner/A/C 认可等价）；生成 `SHA256SUMS.txt`；仅放脱敏文本；原始日志/密钥配置不得进入；如日志脱敏校验失败，不写原文 |
| 临时脚本/临时文件 | 不落生产脚本；任何临时文件不得遗留生产目录或进入证据目录 | 关窗前清点；不遗留凭据副本 |

**清理执行原则**：清理动作仅在 Owner/A/C 确认后由 B/ops 执行并留证；**备份目录与旧包 p1-25-b1 不得在未获确认前清理**；清理前先记录对象清单/sha；清理结果写入 E-10/E-16；如回滚发生，先完成回滚与 E-RBACK 记录，再按同一策略处理临时目录。

**清理命令示例（仅在 Owner/A/C 确认后执行；当前 NOT RUN；先记录清单/sha，再决定是否删除）**：

```powershell
$E = 'C:\eaagp\evidence\item117-node-WINDOW'
$pkgDir = 'C:\eaagp\nodepkg-FILL-FROZEN-VERSION'   # 用 §2.3 冻结版本替换
if (Test-Path -LiteralPath $pkgDir) {
  Get-ChildItem -LiteralPath $pkgDir -Recurse -File |
    Select-Object FullName,Length | Tee-Object "$E\teardown-nodepkg-list.txt"
  # Remove-Item -LiteralPath $pkgDir -Recurse -Force   # 仅在 Owner/A/C 确认且记录清单/sha 后取消注释
}
# 备份目录 RBK-* 与旧包 p1-25-b1：未获 Owner/A/C 确认前不得删除、不得改 ACL
```

（当前 NOT RUN；本 DRAFT 不执行任何清理。）

## 3. 回显与验收步骤（待授权后执行；未授权/不可用一律 NOT RUN）

### 3.1 升级前后 health 与版本

| 验收项 | 升级前（只读） | 升级后（只读） | 证据 | 当前状态 |
|---|---|---|---|---|
| 治理面 health | `GET /healthz` → 200；容器未重启、镜像未变 | 同左（本窗口不改治理面） | 脱敏 HTTP 状态/时间；只读 `docker ps/inspect`（如授权） | **NOT RUN** |
| 节点心跳/在线 | `node.win.1` `last_seen` 新鲜（≤1 分钟）、`enrolled`；`runtime_instance` 状态符合基线 | 重启后恢复心跳且无 >2 分钟断档（阈值由 Owner/A/C 确认） | 只读查询结果/时间戳；脱敏 | **NOT RUN** |
| 节点包身份 | `1.0.0-p1-25-b1`；zip sha `da353ff1…67ccb`；`item117_markers=0`；`b1_markers>0` | 目标包 `<version>` / `<zipSha>`；`MANIFEST.package.version=<version>`；`item117_markers≥2`；`b1_markers≥1`；`config.env`/`resident.env` sha 不变 | P0/W-1/W-2 文本 | **NOT RUN** |
| 节点进程/任务 | 唯一活跃任务、resident+agent 进程存在 | 任务 Running；单实例（共享运行锁）；进程存在 | 任务/进程列表 | **NOT RUN** |
| RIT/mTLS 运行 | 日志含 RIT ready（不含 token）；心跳 200；无 `RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE` | 升级后同样正常；无 `401`/`403` 异常、无 `digest mismatch`、无 `MF_*` 装载错误 | 脱敏日志匹配行 | **NOT RUN** |
| 能力声明 | `node.capabilities = ["knowledge.reference.v1","ontology.artifact.v1"]` | 目标包含 PR #178 后应包含 `context.provider.v1`（若 PR #178 未纳入目标包则保持不含并据此判 CONTEXT 回显 BLOCKED/NOT RUN） | 只读查询/脱敏日志 | **NOT RUN** |
| attestation | `flt_dsh_resource` `attestation_state=VALID` | 持续续期、无 `SHR_ATTESTATION_INVALID` | 只读查询/脱敏日志 | **NOT RUN** |

> 节点无独立 HTTP `/healthz`；节点“health”以任务/进程 Running + 心跳新鲜 + 日志无错误 + 治理面只读状态共同判定，并如实记录依据。
> 升级后只读采集命令（任务/进程/版本/文件哈希/标记/脱敏日志）见 §5.3；采集结果写入 `post-*` 证据并纳入 E-04/E-14。

### 3.2 CONTEXT metadata 回显与错误码

**前提与阻塞（必须先满足，否则真实节点回显只能 NOT RUN）**：
1. **能力声明处置（冻结前置）**：目标节点包须向治理面声明 `context.provider.v1`，否则治理面 capability gate 会裁掉 CONTEXT（required → 签发 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`；可选 → 裁掉并记 limitations），节点根本看不到 CONTEXT Entry。当前主线 `NODE_CAPABILITIES` 缺该能力（§0）；**处置：PR #178（head `5efcb35`）合并后将其 commit 纳入目标包（重新冻结构建、目标 SHA/包哈希随之更新）；若未纳入/未合并，则真机 CONTEXT 回显 BLOCKED/NOT RUN**；不得以节点注册/配置声明或直接改生产 DB 绕过（当前源码为硬编码常量，未发现 env/config 覆盖路径；本窗口禁止 DB 写）。未完成冻结前，真实生产 CONTEXT 回显只能 **BLOCKED / NOT RUN**。
2. 需要一个包含 CONTEXT Entry 的 ReleaseManifest/SessionManifest 与测试 Session；E-01 仅接受 **human SSO**（mTLS 节点身份会被 `403 HUMAN_ONLY` 拒绝），且需要 ACTIVE Grant、Release/ReleaseManifest、岗位/资源 attestation 等最小对象。创建这些对象需要生产 DB 写入与 MARKET 写口/C-A 窗口（范围、授权与清理/回滚见 §2.6），**不在本节点窗口授权内**；未另行授权则整体 **NOT RUN**。

**正向验收（真实 Manifest → 节点回显；待授权）**：

| id | 步骤/断言 | 期望 | 当前状态 |
|---|---|---|---|
| E-07a | 治理面签发含 CONTEXT Entry 的 SessionManifest（测试夹具，需另行授权）；CONTEXT metadata 含 `verificationDigest`（`sha256:<64hex>`）与**非空字符串** `evaluationRunId`；另注入未知键（如 `unknownKey`） | 治理面归一化/签发丢弃未知键；Manifest 保留 `verificationDigest`/`evaluationRunId`；`X-EAAGP-Manifest-Digest` 与 DB/签名 Manifest `contentDigest` 一致 | **NOT RUN** |
| E-07b | 节点轮询（`/nodes/node.win.1/sessions`）→ E-02 取 Manifest 验签 → 装载 → Ready E-03 | E-02 200；验签通过；加载项 `type=CONTEXT`、`delivery=REFERENCE`、`materialized=false`、`registered=true`、无 `path`；`loaded[].reference.metadata` 回显 `verificationDigest` + 非空 `evaluationRunId`；无未知键；`contextRefs[]` 同源登记；Ready 证据与节点内存/治理证据一致 | **NOT RUN** |
| E-07c | 不物化正文 | `ARTIFACT_ROOT` 下无 CONTEXT 正文文件；`loaded[]`/证据中无 `text/content/body/chunks...`；metadata ≤8 KiB | **NOT RUN** |
| E-08 | unknown key 丢弃 | 治理面签发与节点 `normalizeSessionEntries` 均丢弃未知键；不因丢弃未知键改变 8KiB 大小判定（按原始 metadata 计算） | **NOT RUN** |
| E-09 | 空/空白 `evaluationRunId` | 治理面 HTTP（E-01/签发）→ **422 `MF_INVALID_CONTEXT_ENTRY`**；节点 `normalizeSessionEntries` → **`MF_INVALID_CONTEXT_ENTRY`**；负向不落 `market_session` 行、不授权（按隔离证据口径不增加 `authorization_decisions`/`market_grant`，以实测为准） | **NOT RUN**（隔离 LAB 已 PASS，见 PR #171/#175；生产真机待授权） |
| E-10 | 非法 `verificationDigest`（如 `sha256:not-a-digest`、大写/短 hex） | 治理面 HTTP → **422 `MF_BAD_DIGEST`**；节点 → **`MF_BAD_DIGEST`**；负向不落会话行、不授权 | **NOT RUN**（隔离 LAB 已 PASS） |
| E-11 | metadata >8 KiB | 治理面 HTTP → **422 `MF_INVALID_ENTRY`**；节点 → **`MF_INVALID_ENTRY`**；禁止键（如 `content`）→ context code；负向不落会话行、不授权 | **NOT RUN**（隔离 LAB 已 PASS） |
| E-06b | 已安装包离线内存自检（§2.5 W-2b） | 输出 `ITEM117_LOCAL_CHECK_OK`（回显/未知键/空 runId/坏 digest 行为） | **NOT RUN** |

**在 MARKET 关闭前提下，Session/Manifest 如何处理（明确边界）**：
- `MARKET_*` 关闭时，Listing/Grant/Application 等写 API fail-closed 返回 `403 FEATURE_DISABLED`；生产当前 ACTIVE Grant=0 / PUBLISHED Listing=0 / live Session=0，因此**无法在不写生产 DB、不开 MARKET/C-A 的前提下产生新的测试 Session/Manifest**。
- E-01 只接受 human SSO；节点 mTLS 调 E-01 会 `403 HUMAN_ONLY`（且可能写 `authorization_decisions` 拒绝审计行）。本窗口**默认不发起 E-01 写请求/负向探测**，避免产生生产 DB 审计写入。
- 若 Owner/A/C 需要验证 MARKET 关闭下拒绝行为（如 `403 FEATURE_DISABLED`）或需要真实测试 Session，**须另行授权 C-A/MARKET 窗口与测试夹具写入**；未获授权则相关项全部 **NOT RUN**，不得以“无异常”当作 PASS。
- 在未创建测试 Session 时，只能做只读检查：治理面 health/只读状态、节点 health/版本/日志、已安装包离线自检；会话/Manifest 端到端项如实 **NOT RUN**。

### 3.3 真实引擎 RAGFlow / ContextForge 接入与回显步骤（入口/凭据由环境 owner 通过安全渠道提供；A/C 无凭据；不可用即 NOT RUN，不阻断节点升级/回显验证）

| 项 | 步骤/入口 | 需要的输入（由环境 owner 通过安全渠道提供；A/C 无凭据；不落仓库/不打印） | 当前状态 |
|---|---|---|---|
| 真实 RAGFlow（CONTEXT `ragflow-index`） | 1) 确认治理面 `RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL` 可达、`RAGFLOW_API_KEY_SECRET` 为 SecretRef（`file:<path>` 或 `env:<NAME>`），`RAGFLOW_PROVIDER_REF` 与 providerRef 一致；2) 确认 context provider 资产版本已绑定且 `PUBLISHED`、使用 `sourceKind=ragflow-index` 且声明 `config.engineDatasetId`、`config.indexBuildId`；3) 确认 context reference closure 的评估运行 `passed`，产生非空 `evaluationRunId` 与 `sha256:<64hex>` `verificationDigest` 写入 CONTEXT metadata；4) 在获批测试 Session 中调用/解析并从节点回显验证（同 §3.2 E-07a/b/c）。 | RAGFlow 端点可达性、SecretRef 路径/引用、数据集/索引构建与 provider 资产版本、评估运行、测试 Session 授权与夹具；由 Owner/环境 owner 通过安全渠道提供，不进入聊天/证据/仓库 | **NOT RUN**（A/C 无入口/凭据/可用性信息；窗口前未提供或不可用 → NOT RUN，不阻断节点升级/回显验证；启用/修改治理面配置或重启治理面属窗口外变更，需 Owner 扩大授权） |
| 真实 ContextForge | `context-forge@x.y.z` 为可选 Adapter：`CONTEXT_FORGE_ADAPTER_MODE` 默认 `disabled`；配置 `CONTEXT_FORGE_ENDPOINT`/`CONTEXT_FORGE_SECRET_REF` 后仍 fail-closed 返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络）。**当前产品未实现远端 ContextForge**。 | 无（当前不可验收）；若未来实现，需另行选型（O-02/D1）、产品实现、独立授权窗口与凭据 | **NOT RUN / 当前不可验收** |
| 真实 mTLS / 外部 RIT 节点/证书 | 本窗口节点 `node.win.1` 使用生产既有 mTLS 客户端证书与 RIT；**外部独立 RIT 节点/证书**属 item 182 范围，不在本窗口。本窗口**只采集只读/签发/TTL/续期事实**（TLS/证书链、mTLS 终止、`X-Client-Cert-Fingerprint` 映射、RIT 签发/TTL/续期，脱敏，不输出私钥/token）；**不执行 RIT 撤销/撤销验证（移出本窗口，另批或归 item 182）**；不把隔离 LAB 的指纹头替身当作真实 mTLS。 | 生产节点本机 mTLS/RIT 运行日志/只读状态（脱敏）；如要求独立外部 RIT 节点/撤销验证 → 另批或 item 182 | **NOT RUN** |
| 真实外部 QMS/ERP | 属 item 182，不在本窗口。 | — | **NOT RUN** |

> 真实引擎若不可用/未提供入口/未授权：**如实 NOT RUN**，不得用 mock/隔离夹具结果替代；隔离 LAB 的 `verificationDigest`/`evaluationRunId` 为测试夹具，不冒充真实引擎验证结果。按 A/C 回复：真实引擎项 NOT RUN **不阻断节点升级/回显验证**；但节点升级窗口内的真实引擎项仍不得标 PASS。外部独立 RIT 节点/证书与真实 QMS/ERP 仍属 item 182，不在本窗口。

## 4. 回滚步骤

### 4.1 停止/回滚触发条件（任一触发即停）

`healthz ≠ 200`；治理面 5xx/Caddy 502；心跳中断 >2 分钟或任务 crash loop；目标包身份/冻结值/标记不符（含 §2.3 未冻结）；`config.env`/`resident.env` sha 与停前值不一致；备份目录 ACL 校验异常；`node.capabilities`/路由异常；出现 `401`/`RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE`/`digest mismatch`/`MF_*` 异常；出现任何未授权的 DB/schema/MARKET/policy/容器变更；A/C 见证人提出停止；窗口超时。

**失败即回滚**：窗口内任一验证失败或出现上述异常，立即停止后续步骤并按 §4.3 回滚到旧包/旧配置（含配置异常恢复分支）；不尝试“带病继续”或扩大改动；回滚失败/中止按 §4.3 处理；回滚后重新评估、保留证据并报告 Owner/A/C。

### 4.2 回滚点

| 回滚点 | 内容 | 保留要求 |
|---|---|---|
| `RBK-ITEM117-NODE-<stamp>` | §2.5 W-2 的备份目录 `C:\eaagp\backups\item117-node-<stamp>\`：旧 `node-agent/`、`bundles/`、`config.env`、`resident.env`（含 sha 记录，**内容不进入证据/聊天**）；目录 ACL 默认仅 B/ops 账户可读写（W-2 校验） | 窗口后至少保留至 A/C 复核与 Owner 确认；**不删除备份**；保留/清理策略见 §2.7 |
| 配置恢复点 | `RBK-*` 备份目录内 `resident.env`、`config.env` 及其 sha256；本窗口计划**零配置变更**，仅在复制异常/意外变化时由配置异常恢复分支使用 | 配置备份不进入证据/聊天；回滚后核对 sha 回到停前值；恢复失败则中止并升级 Owner/A/C |
| 旧包发布物 | `eaagp-node-pkg-1.0.0-p1-25-b1.zip`（sha256 `da353ff1…67ccb`，207,318 B）保持在既有静态工具目录/本地备份 | 不覆盖、不删除旧 zip/tag |
| 仓库回滚点 | 本 DRAFT 文档 PR（docs-only）：如需撤销文档，使用普通 `git revert`；不影响产品/生产 | 不 force/rebase/amend；既有历史保留 |
| 回滚判定时限 | 发现失败起 **10 分钟内**决定并开始回滚；超时升级 Owner/回滚负责人 | 记录时间线 |

### 4.3 配置口径（统一）与回滚操作步骤（B/ops 执行，A/C 见证；当前 NOT RUN）

**配置口径（统一、消除歧义）**：
- 本窗口计划 **零配置变更**：`config.env` / `resident.env` 应保持停前内容与 sha256；不修改任何键值、不新增配置。
- **触发**：升级替换后若配置 sha 偏离停前值（W-2 `W2_CONFIG_CHANGED_BY_COPY`）→ 立即停止并进入回滚；配置 sha 变化属于 §4.1 触发条件。
- **回滚默认行为**：先还原程序文件（`node-agent/`、`bundles/`），**不覆盖配置**；随后核对 `config.env`/`resident.env` sha 与停前值（基线文件 `resident-config.sha256.baseline`、`config-env.sha256.baseline`）。
- **配置异常恢复分支**：仅当回滚时配置 sha 仍 ≠ 停前值（说明复制/操作异常或配置被意外修改）→ 从 `RBK-*` 备份还原 `resident.env` 与 `config.env`（不打印内容），再次核对 sha 必须**逐字节/摘要回到停前值**；若仍不匹配 → 中止回滚步骤（不继续扩大改动），保留现场与证据，立即升级 Owner/A/C；不得手工改键值“凑回”摘要。
- **恢复后**：配置 sha 必须等于停前基线；任何差异都记录为失败/中止事件；不写 DB/不改 schema/不碰 MARKET。
- **回滚失败/中止处理**：任一 R 步骤失败 → 停止后续步骤，保留当前文件/备份/证据/日志（脱敏）；立即通知 Owner/A/C 与回滚负责人；由 Owner/回滚负责人决定重试一次已失败步骤（仅限可安全重试的启动/等待，不重复删除/覆盖数据）或升级为人工恢复事件另批处理；不删除备份、不 force 清理状态。

**步骤概览（串行执行，详细逻辑见下方可复跑脚本）**：

| 步骤 | 动作 | 预计耗时 | 校验/输出 |
|---|---|---|---|
| R-1 | 读 P0 固化任务名并 `Stop-ScheduledTask` | ~5 s | 记录 `R1_STOP_BEGIN`/T_ROLLBACK_START UTC |
| R-2 | `node stop-resident.mjs`（`RESIDENT_CONFIG` 指向实际配置；supervisor 停止并上报 offline，最多等待 20 s）；残留 `resident.mjs`/`node-agent.mjs` 强制清理并复核 | ≤20 s + ~5 s | 无残留进程；记录 `R2_STOP_SUPERVISOR_OK` |
| R-3 | 从 `RBK-*` 备份还原 `node-agent/` 与 `bundles/`（**不覆盖配置**） | ~5–15 s | 记录 `R3_RESTORE_PROGRAM_OK` |
| R-4 | 核对配置 sha：等于停前值 → 通过；不等于 → **配置异常恢复分支**从备份还原 `resident.env`/`config.env` 并复核；仍不等 → 中止升级 Owner/A/C | ~5–15 s | 记录 `R4_CONFIG_OK`/`R4_CONFIG_ANOMALY`；失败抛 `RB_CONFIG_RESTORE_FAILED` |
| R-5 | 复核旧包身份：`package.json` 参考版本、`item117_markers=0`、`b1_markers≥1`、关键运行时文件与备份 sha 一致 | ~5 s | 记录 `R5_PACKAGE_IDENTITY_OK` |
| R-6 | `Start-ScheduledTask` 原任务并等待 20 s；检查任务 Running、resident 1 个、agent ≥1 个 | ~15–30 s | 记录 `T_RESTORE_START_UTC`/`R6_START_OK`；失败抛 `RB_START_FAILED` |
| R-7 | 只读验证（日志脱敏 tail + 治理面只读 healthz 200/心跳新鲜/attestation VALID/容器未变；能力声明不变；旧包对 CONTEXT metadata 未知键丢弃、`materialized=false` 语义不变）；保留备份/旧包/证据；记录 `ROLLBACK_RESULT` 并通知 Owner/A/C | ~15–60 s | 写 `$E\rollback-<stamp>.txt`、`rollback-log-tail.txt`、E-RBACK；不写 DB/不改 schema/MARKET |

**独立可复跑回滚脚本（窗口前冻结/填参数；本文件未执行；应在同一管理员 PowerShell 会话中按 W-2 后执行；变量可复用但不依赖 W-1/W-2 的内存变量）**：

```powershell
# 回滚独立脚本（R-1..R-7）；执行前核对：P0/W-2 已完成、backup-dir.txt 与 baseline 文件存在
$ErrorActionPreference = 'Stop'
$E = 'C:\eaagp\evidence\item117-node-WINDOW'                 # 窗口前替换 WINDOW
$p0TaskLine = Get-Content -LiteralPath "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch '^TASK_NAME=(.+)$') { throw 'RB_P0_TASK_NAME_MISSING' }
$taskName = $Matches[1].Trim()
$backup = (Get-Content -LiteralPath "$E\backup-dir.txt" -Raw -ErrorAction Stop).Trim()
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
if ($E -like '*WINDOW*' -or -not (Test-Path -LiteralPath $E) -or -not (Test-Path -LiteralPath $backup) -or -not $cfg) { throw 'RB_PARAMS_NOT_SET' }
$cfgBaselineFile = Join-Path $E 'resident-config.sha256.baseline'
$envBaselineFile = Join-Path $E 'config-env.sha256.baseline'
if (-not (Test-Path -LiteralPath $cfgBaselineFile) -or -not (Test-Path -LiteralPath $envBaselineFile)) { throw 'RB_BASELINE_MISSING' }
$cfgShaBefore = (Get-Content -LiteralPath $cfgBaselineFile -Raw).Trim()
$cfEnvShaBefore = (Get-Content -LiteralPath $envBaselineFile -Raw).Trim()
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$rbLog = Join-Path $E "rollback-$stamp.txt"
function Write-RbLog([string]$m) {
  $line = "$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')) $m"
  $line | Tee-Object -Append -FilePath $rbLog
}
$rbResult = 'FAILED'
try {
  # R-1 停任务
  Write-RbLog "R1_STOP_BEGIN task=$taskName rollback_point=$(Split-Path -Leaf $backup) started_utc=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))"
  Stop-ScheduledTask -TaskName $taskName -ErrorAction Stop
  Start-Sleep -Seconds 5

  # R-2 停 supervisor/清理残留进程
  Write-RbLog 'R2_STOP_SUPERVISOR_BEGIN'
  $env:RESIDENT_CONFIG = $cfg
  if (Test-Path -LiteralPath 'C:\eaagp\node-agent\stop-resident.mjs') {
    Push-Location 'C:\eaagp\node-agent'
    try { node stop-resident.mjs } finally { Pop-Location }
  }
  Start-Sleep -Seconds 3
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
  if ($procs.Count -gt 0) {
    $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 3
    $still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
    if ($still.Count -gt 0) { throw "RB_PROCESSES_REMAIN=$($still.Count)" }
  }
  Write-RbLog 'R2_STOP_SUPERVISOR_OK'

  # R-3 还原程序文件（默认不动配置）
  Write-RbLog 'R3_RESTORE_PROGRAM_BEGIN'
  $bkAgent = Join-Path $backup 'node-agent'
  $bkBundles = Join-Path $backup 'bundles'
  if (-not (Test-Path -LiteralPath $bkAgent) -or -not (Test-Path -LiteralPath $bkBundles)) { throw 'RB_BACKUP_PROGRAM_MISSING' }
  Copy-Item -Path (Join-Path $bkAgent '*') -Destination 'C:\eaagp\node-agent\' -Recurse -Force -Exclude 'config.env','resident.env'
  Copy-Item -Path (Join-Path $bkBundles '*') -Destination 'C:\eaagp\bundles\' -Recurse -Force
  Write-RbLog 'R3_RESTORE_PROGRAM_OK'

  # R-4 核对配置；异常时进入配置异常恢复分支
  Write-RbLog 'R4_CONFIG_CHECK_BEGIN'
  $cfEnvPath = 'C:\eaagp\node-agent\config.env'
  $cfgShaNow = (Get-FileHash -LiteralPath $cfg -Algorithm SHA256).Hash.ToLower()
  $cfEnvNow = if (Test-Path -LiteralPath $cfEnvPath) { (Get-FileHash -LiteralPath $cfEnvPath -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
  $configRecovered = $false
  if ($cfgShaNow -ne $cfgShaBefore -or $cfEnvNow -ne $cfEnvShaBefore) {
    $configRecovered = $true
    Write-RbLog "R4_CONFIG_ANOMALY branch=restore_from_backup cfg_ok=$($cfgShaNow -eq $cfgShaBefore) env_ok=$($cfEnvNow -eq $cfEnvShaBefore)"
    $bkResidentEnv = Join-Path $backup 'resident.env'
    if (-not (Test-Path -LiteralPath $bkResidentEnv)) { throw 'RB_BACKUP_RESIDENT_ENV_MISSING' }
    Copy-Item -LiteralPath $bkResidentEnv -Destination $cfg -Force
    if ($cfEnvShaBefore -ne 'MISSING') {
      $bkConfigEnv = Join-Path $backup 'config.env'
      if (-not (Test-Path -LiteralPath $bkConfigEnv)) { throw 'RB_BACKUP_CONFIG_ENV_MISSING' }
      Copy-Item -LiteralPath $bkConfigEnv -Destination $cfEnvPath -Force
    }
    $cfgShaNow = (Get-FileHash -LiteralPath $cfg -Algorithm SHA256).Hash.ToLower()
    $cfEnvNow = if (Test-Path -LiteralPath $cfEnvPath) { (Get-FileHash -LiteralPath $cfEnvPath -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
    if ($cfgShaNow -ne $cfgShaBefore -or $cfEnvNow -ne $cfEnvShaBefore) { throw 'RB_CONFIG_RESTORE_FAILED' }
  }
  Write-RbLog "R4_CONFIG_OK config_recovered=$configRecovered cfg_sha=$cfgShaNow env_sha=$cfEnvNow"

  # R-5 旧包身份与还原文件校验
  Write-RbLog 'R5_PACKAGE_IDENTITY_BEGIN'
  $pkgNow = Get-Content -LiteralPath 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
  $oldItem117 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
  $oldB1 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
  $keyMismatch = @()
  foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
    $src = Join-Path $bkAgent $f; $dst = Join-Path 'C:\eaagp\node-agent' $f
    if (-not (Test-Path -LiteralPath $src) -or -not (Test-Path -LiteralPath $dst)) { $keyMismatch += "$f:MISSING"; continue }
    if ((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash) { $keyMismatch += "$f:SHA_MISMATCH" }
  }
  if ($oldItem117 -ne 0 -or $oldB1 -lt 1 -or $keyMismatch.Count -gt 0) {
    throw "RB_PACKAGE_IDENTITY_FAILED item117=$oldItem117 b1=$oldB1 mismatch=$($keyMismatch -join ';')"
  }
  Write-RbLog "R5_PACKAGE_IDENTITY_OK package_json_version=$($pkgNow.version) item117_markers=$oldItem117 b1_markers=$oldB1"

  # R-6 启动并观察
  Write-RbLog 'R6_START_BEGIN'
  Start-ScheduledTask -TaskName $taskName
  $tRestore = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
  Write-RbLog "T_RESTORE_START_UTC=$tRestore"
  Start-Sleep -Seconds 20
  $taskAfter = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  $resProcs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs' })
  $agentProcs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'node-agent\.mjs' })
  if ($taskAfter.State -ne 'Running' -or $resProcs.Count -ne 1 -or $agentProcs.Count -lt 1) {
    throw "RB_START_FAILED task=$($taskAfter.State) resident=$($resProcs.Count) agent=$($agentProcs.Count)"
  }
  Write-RbLog "R6_START_OK task=$($taskAfter.State) resident=$($resProcs.Count) agent=$($agentProcs.Count)"

  # R-7 只读验证与日志脱敏（healthz/心跳/attestation/容器由治理面只读通道回填）
  Write-RbLog 'R7_VERIFY_BEGIN'
  $logCandidates = @(
    'C:\eaagp\logs\resident.log',
    'C:\eaagp\node-agent\.runtime\node-agent-resident.err.log',
    'C:\eaagp\node-agent\.runtime\node-agent-resident.out.log'
  )
  $logPath = $logCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($logPath) {
    $raw = (Get-Content -LiteralPath $logPath -Tail 80 -ErrorAction Stop) -join "`n"
    $red = $raw `
      -replace '(?i)Bearer\s+[A-Za-z0-9._~+/=-]+', 'Bearer [REDACTED]' `
      -replace 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', '[REDACTED-JWT]' `
      -replace '(?i)["'']?(token|secret|password|api[_-]?key|authorization|enrollment[_-]?token)["'']?\s*[:=]\s*["'']?\S+', '$1=[REDACTED]' `
      -replace '(?i)BEGIN [A-Z ]*PRIVATE KEY', '[REDACTED-PRIVATE-KEY]'
    if ($red -match '(?i)(eyJ[A-Za-z0-9_-]{8,}\.|BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[A-Za-z0-9._~+/=-]{8,})') { throw 'RB_LOG_REDACTION_FAILED' }
    $red | Set-Content -LiteralPath "$E\rollback-log-tail.txt" -Encoding UTF8
    $red -split "`n" | Select-String -Pattern 'RIT ready|RIT unavailable|401|403|digest mismatch|MF_|SHR_ATTESTATION_INVALID|RUNTIME_LEGACY_JWT_FORBIDDEN|RUNTIME_AUDIT_UNAVAILABLE' |
      Select-Object -First 40 | Tee-Object -Append -FilePath $rbLog
  } else {
    Write-RbLog 'R7_LOG_NOT_FOUND'
  }
  # 治理面只读回填项（由授权只读渠道/见证人补充到 E-RBACK）：healthz 200、心跳新鲜、attestation VALID、容器/镜像/restart 未变、能力声明正常
  # 旧包对 CONTEXT metadata 中 verificationDigest/evaluationRunId 应作为未知键丢弃（不报错/不回显）；materialized=false 语义不变
  $rbResult = 'SUCCEEDED'
  Write-RbLog 'R7_VERIFY_OK (补全治理面只读回填与 E-RBACK 后由 A/C 见证)'
} catch {
  Write-RbLog "ROLLBACK_RESULT=FAILED reason=$($_.Exception.Message)"
  # 回滚失败/中止：不扩大改动、不删除备份；立即通知 Owner/A/C 与回滚负责人；保留现场与脱敏证据，按失败/升级事件处理
  throw
} finally {
  Write-RbLog "ROLLBACK_RESULT=$rbResult"
  Write-RbLog "ROLLBACK_NOTES 不写生产 DB/不改 schema/不碰 MARKET；备份保留至 Owner/A/C 确认（§2.7）；回滚点=$(Split-Path -Leaf $backup)"
}
```

- 总操作时间：正常情况下约 **1–2 分钟**（不含观察）；观察 1–2 分钟后决定恢复窗口或终止。
- 回滚后不修改生产 DB/schema/MARKET/治理面容器；如需回滚窗口前准备阶段发布的静态包文件，由 B/ops 在 Owner 授权范围内按同样证据方式处理（保留旧包不删）。
- 回滚失败/中止时：保留原样与证据，不删除备份、不扩大改动；由 Owner/回滚负责人决定下一步；E-RBACK 记录原因与状态。

## 5. 证据清单与脱敏要求

### 5.1 证据清单（窗口执行项当前全部 **NOT RUN**；隔离 LAB 既有证据另列参考）

| id | 证据项 | 期望/判定 | 当前状态 |
|---|---|---|---|
| E-00 | Owner 窗口前最终书面授权 E-00/变更批准（窗口 12-26 14:00–18:00 CST、窗口 ID、范围、参与人、回滚负责人、停止条件）与 A/C 见证确认 | 明确、在窗口前；A/C 确认 blocking 关闭 | **NOT RUN** |
| E-01 | 升级前 P0 只读基线：node-agent 版本/包/构建 commit/文件校验和、**p1-25-b1 MANIFEST 逐文件期望哈希比对（72 文件 sha256+size；不一致即中止）**、P0 固化实测任务名（`p0-task-name.txt`）、服务单元与运行路径、resident/进程状态；治理面 health/开关/基线；节点配置键/日志（**先脱敏+扫描**）；capabilities/attestation | 与文档基线一致；MANIFEST 72/72 匹配；无秘密值；记录具体版本/commit/校验和 | **NOT RUN** |
| E-02 | 目标包冻结证据：**PR #178 合并后目标主线 commit SHA、构建制品来源、版本、zip sha256/大小/文件数/payloadDigest/兄弟 manifest sha256**、`node --check`、单测、`verify-node-pkg` 15/15、secret scan 0 findings、关键标记（`context.provider.v1`/`verificationDigest`/`evaluationRunId`/B-1）；未冻结不得执行 | 身份可复算；冻结值已回填 §2.3 与 E-02；标记齐全 | **NOT RUN（待 PR #178 合并后冻结）** |
| E-03 | 停/启时间线与备份（`T_STOP`、`T_START_UTC`、`RBK-*`、`backup-dir.txt`、`w2-backup-acl.txt`（默认仅 B/ops 可读；如有例外须 A/C 确认）、`config.env`/`resident.env` sha 前后一致、基线 sha 文件、服务/进程状态、无残留进程） | 时间线完整；备份 ACL 校验通过；备份在本地保留 | **NOT RUN** |
| E-04 | 升级后版本/health/日志（目标包版本/包/commit/文件校验和、标记、服务单元与 resident/进程状态、心跳/RIT、无 401/`digest mismatch`/`MF_*`、healthz 200） | 全部满足 | **NOT RUN** |
| E-05 | 真实或受控 Manifest+Session 下 CONTEXT 正向回显（`verificationDigest`=`sha256:<64hex>`、非空 `evaluationRunId`、`materialized=false`、`registered=true`、无 `path`/正文、无未知键、`contextRefs[]`/Ready 证据一致） | 节点与治理证据可对账 | **NOT RUN / BLOCKED**（见 §6 #3/#4 与 E-13） |
| E-06 | 未知键丢弃与错误码矩阵（unknownKey 丢弃；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；非法 digest → `MF_BAD_DIGEST`；>8KiB → `MF_INVALID_ENTRY`；禁止键 → context code；治理 HTTP 与 node 同码） | 治理与节点同口径；负向不落会话行/不授权 | **NOT RUN** |
| E-06b | 已安装包离线内存自检（§2.5 W-2b） | `ITEM117_LOCAL_CHECK_OK` | **NOT RUN** |
| E-07 | MARKET 关闭下的 Session/Manifest 行为 | 仅只读；未授权不发起写请求/不造夹具；如需验证拒绝行为需另行授权 | **NOT RUN**（默认无写请求） |
| E-08 | 真实 mTLS/外部 RIT 只读/受控采集（按窗口可得范围）：CA/证书链、mTLS 终止路径（Caddy 或直连）、`X-Client-Cert-Fingerprint` 映射、**RIT 签发/TTL/续期事实**；本窗口仅只读采集，RIT 生命周期变更类动作不在本窗口（另批或归 item 182）；节点本机日志/只读状态脱敏 | 真实连接与 RIT 签发/TTL/续期正常；不含 token/私钥/nonce/签名原值；外部独立 RIT 节点/证书及生命周期变更属另批或 item 182 | **NOT RUN** |
| E-09 | 真实引擎 RAGFlow/ContextForge 回显（环境 owner 通过安全渠道提供入口/凭据/可用性并授权；A/C 无凭据） | 真实引擎回显或如实 NOT RUN（不阻断节点升级/回显验证）；不以 mock 替代 | **NOT RUN** |
| E-10 | 回滚就绪/回滚记录/清理记录（备份 sha、回滚点、备份 ACL、配置异常恢复分支记录（如触发）、`ROLLBACK_RESULT`；如另批测试对象窗口则含清理结果与残留记录；§2.7 teardown 决策） | 回滚点/备份保留；失败即回滚；配置口径统一；清理可追溯 | **NOT RUN** |
| E-11 | 脱敏扫描与封存（证据目录 ACL、SHA256SUMS；无 token/私钥/nonce/签名原值/`resident.env` 全文/Authorization） | 敏感命中 0；A/C 见证 | **NOT RUN** |
| E-12 | A/C 只读见证与 M4-B3 对账：**B/ops 执行、窗口内脱敏命令/输出/证据按模板落盘供 A/C 只读复核**；见证记录（窗口时间、参与人 manager agent 2 + 必要时一名只读复核 worker、命令、输出摘要、版本 hash）；逐项 PASS/FAIL/NOT RUN；关联 M4-B3 边界；**渠道细节待 A/C 确认** | A/C 独立复核记录，不改证据、不代签 | **NOT RUN**（渠道细节待 A/C 确认） |
| E-13 | 前置阻塞解除记录（`context.provider.v1` 能力声明修复/或 Owner/A/C 决定保持 NOT RUN；测试 Session/C-A 授权） | 明确记录 | **NOT RUN** |
| E-14 | 逐项结果+命令+输出摘要+证据路径模板（§5.3；逐项含结果 PASS/FAIL/NOT RUN、实际命令、退出码/输出摘要、证据路径/sha256、时间/参与人、备注；升级后只读采集命令见 §5.3） | 每条 PASS/FAIL/NOT RUN 可复核/可复跑；证据落盘可追溯 | **NOT RUN** |
| E-15 | Owner 授权/变更批准/回滚/清理记录（窗口授权与范围、变更批准、回滚/清理决定与执行记录；如另批测试对象窗口，附清理/残留清单） | 完整、可追溯、与证据一致 | **NOT RUN** |
| E-16 | 清理/teardown 记录（nodepkg 解包目录、下载 zip、备份保留/清理决策、证据目录 ACL/SHA256SUMS、遗留清单；§2.7） | 清理仅在 Owner/A/C 确认后执行并留证；备份/旧包未确认前不清理 | **NOT RUN** |

> 既有隔离证据（不属于本窗口执行，仅供对照）：PR #171 `15 PASS / 0 FAIL / 7 NOT RUN`；PR #175 A/C 互核 PASS。**不得将它们改写为本窗口生产的 PASS**。

### 5.2 脱敏与封存要求

1. **禁止进入证据/聊天/仓库**：JWT/SSH/sudo/DB/API Key/token、客户端/CA 私钥内容、证书私钥、`resident.env`/`config.env` 全文、`Authorization` 头、真实 nonce 原值、签名原值、完整证书 PEM、真实用户凭证。
2. **可记录**：sha256/文件指纹、证书指纹（脱敏前缀或明确允许时）、HTTP 状态码、错误码/原因码、`requestId`/`sessionId`/`manifestDigest`（如非敏感，按既有文档口径）、时间戳、任务/进程状态、日志匹配行（已确认不含秘密）。
3. **日志裁剪**：只保留匹配行/脱敏片段；输出前对 token/密钥/Authorization 关键词做扫描，命中即剔除并重做。
4. **目录与权限**：节点证据目录限制为 `Administrators` + `SYSTEM`（或 Owner/A/C 认可的等价收紧 ACL）；生成 `SHA256SUMS.txt`；治理面证据目录沿用 `700 root:root` / 文件 `600`（如需落盘）。
5. **A/C 见证**：**B/ops 执行、窗口内脱敏命令/输出/证据按模板（§5.3）落盘供 A/C 只读复核；渠道细节待 A/C 确认**；见证记录包含窗口时间、参与人（manager agent 2 + 必要时一名只读复核 worker）、命令、输出摘要、版本 hash（E-12）；不代签、不改证据。
6. **状态口径**：每项只记 **PASS / FAIL / NOT RUN**；未执行/不可用/未授权 = **NOT RUN**；不得用“无异常”替代未执行项，不得把部分成功写成 PASS。

### 5.3 逐项证据模板与升级后只读采集命令（窗口执行时回填；当前 NOT RUN）

**逐项证据模板**（每项按 `E-xx-<名>.txt/json` 落盘；仅脱敏内容；`证据路径` 需纳入 `SHA256SUMS.txt`）：

| 字段 | 填写要求 |
|---|---|
| id | `E-xx`（与 §5.1 一致；含 `E-06b`/`E-14`/`E-16`） |
| 结果 | `PASS` / `FAIL` / `NOT RUN`（未执行/不可用/未授权一律 NOT RUN；不得写“部分通过”） |
| 实际命令 | 窗口内实际执行的命令（脱敏；不含 token/密钥/完整凭据/SecretRef 内容） |
| 输出摘要 | 退出码 + 关键输出行/HTTP 状态码/错误码/摘要值（脱敏；可复跑） |
| 证据路径 | 落盘路径（相对/绝对）+ 文件 sha256（须在 `SHA256SUMS.txt` 中） |
| 时间/参与人 | UTC 与 CST 时间、B/ops 执行人、A/C 见证人 |
| 备注 | 偏差/停止点/后续项；NOT RUN 原因与关联待确认项编号 |

**升级后只读采集命令（W-4/E-04；待授权后执行；不打印秘密；日志必须先脱敏扫描）**：

```powershell
$E = 'C:\eaagp\evidence\item117-node-WINDOW'   # 窗口前替换 WINDOW（与 P0 同一证据目录）
$p0TaskLine = Get-Content -LiteralPath "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch '^TASK_NAME=(.+)$') { throw 'POST_P0_TASK_NAME_MISSING' }
$taskName = $Matches[1].Trim()
$stampPost = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"POST_SAMPLE_UTC=$stampPost TASK=$taskName" | Tee-Object "$E\post-summary.txt"
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State | Tee-Object -Append "$E\post-summary.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CreationDate | Tee-Object "$E\post-processes.txt"
$pkgNow = Get-Content -LiteralPath 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
"package.json.version=$($pkgNow.version) (仅参考；以冻结包 sha/MANIFEST 为准)" | Tee-Object "$E\post-pkg-version.txt"
$postReport = foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
  $h = (Get-FileHash -LiteralPath "C:\eaagp\node-agent\$f" -Algorithm SHA256).Hash.ToLower()
  "$h  $f"
}
$postReport | Tee-Object "$E\post-file-sha256.txt"
$postItem117 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
$postCap = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
$postB1 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
"item117_markers=$postItem117 (期望 >=2); context_capability_markers=$postCap (期望 >=1); b1_markers=$postB1 (期望 >=1)" |
  Tee-Object -Append "$E\post-file-sha256.txt"
# 升级后同样需按 §2.3 冻结的目标 manifest 逐文件比对已安装文件（按 P0 3b 同一逻辑；不一致即按 §4 回滚）
# 日志脱敏：复用 §2.1 Get-RedactedLogTail 定义（新会话请重贴函数）；原始日志不得直接入证据
# Get-RedactedLogTail -Path '<实测日志路径>' -Tail 80 | Tee-Object "$E\post-log-tail.txt"
```

> 治理面只读回填（healthz 200、节点心跳/`last_seen`、attestation、容器镜像/restart、`node.capabilities`）由 Owner/ops 授权只读渠道采集并写入对应 E-01/E-04/E-08 证据；本文件不执行任何生产采集。

## 6. 待确认项（A/C / RUN / Owner）

| # | 待确认项 | 责任方 | 阻塞/影响 |
|---|---|---|---|
| 1 | **Owner 窗口前最终书面授权 E-00（窗口已确认）**：Owner 已确认窗口为 **12-26 下午 CST 14:00–18:00**（原 12-29 建议不再作为当前窗口）；A/C 参与人：manager agent 2 + 必要时一名只读复核 worker（只读见证并记录）；窗口 ID/范围（仅 `node.win.1` 包升级+回显验证；真实引擎为可选附加，环境 owner 未提供/不可用 → NOT RUN 不阻断）、B/ops 执行人、回滚负责人、停止条件需在 **Owner 窗口前最终书面授权 E-00** 中明确并记录；**窗口已确认 ≠ 最终书面授权已到** | Owner（A/C 见证确认） | 未取得 E-00 不得执行任何步骤（全部 NOT RUN） |
| 2 | **目标包冻结（待 PR #178 合并后）**：当前 §2.3 为占位/未冻结；**禁止把 TBD/旧基线 `4311dd9`/`12212f9`/`25375c6` 当作可执行输入**。PR #178 合并后需冻结：目标主线 commit SHA、构建制品来源、目标版本、zip sha256/大小/文件数/payloadDigest/兄弟 manifest sha、`node --check`+单测+`verify-node-pkg` 15/15 证据；是否另行把 `node-agent/package.json` 升版本（产品 PR，不在本文）；执行前冻结检查清单见 §2.3 | Owner/A/C/B | 未冻结不得开窗；当前 NOT RUN |
| 3 | **`context.provider.v1` 能力声明处置（冻结前置）**：处置明确为 **PR #178 合并后将其 commit 纳入目标包**；若未纳入/未合并 → 真机 CONTEXT 回显 **BLOCKED/NOT RUN**；不得以节点注册/配置声明或直接改生产 DB 绕过（当前源码硬编码无 env/config 覆盖；本窗口禁止 DB 写）。PR #178（head `5efcb350e7cf3d5d00bb26ff07f00887fc21c924`）当前 OPEN/A/C 复核中，合并后由 Coordinator/A/C 给出合并后主线 commit 与构建制品信息 | Owner/A/C + B/Coordinator | **窗口前冻结前置条件**；不满足则 E-05/E-06 生产端只能 NOT RUN |
| 4 | **测试 Session/Manifest/Lease 与 C-A/MARKET**：E-01 仅 human SSO，需要 ACTIVE Grant/Release/ReleaseManifest、岗位投影、资源归属/attestation、最小 Release/Context provider 等对象（详见 §2.6 最小范围）；创建需生产 DB 写入与 MARKET 写口/C-A 窗口；是否另行授权 C-A/MARKET 类窗口（含清理/回滚方案），还是本窗口只做节点升级+离线/只读验证（Session/Manifest 端到端 NOT RUN） | Owner/A/C/RUN | 决定 E-05/E-06/E-07 能否执行；默认 NOT RUN；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 不放开 |
| 5 | **真实引擎可用性**：入口/凭据 = **环境 owner 通过安全渠道提供（A/C 无凭据）**，不入库/不进聊天；RAGFlow 端点/SecretRef/dataset/indexBuild/context provider 资产版本/评估运行（`evaluationRunId`/`verificationDigest` 来源）是否可用；是否需要变更/重启治理面 env（属窗口外变更，需扩大授权）；ContextForge 当前未实现远端（NOT RUN）；窗口前未提供或不可用 → 真实引擎项 NOT RUN、不阻断节点升级/回显验证 | 环境 owner + Owner/A/C/RUN | 不可用/未授权 → E-09 NOT RUN；不得用 mock 替代；不阻断节点升级/受控回显验证 |
| 6 | **M4-B3 对账口径/RUN 交付物**：本窗口只覆盖 node-agent 会话协议 CONTEXT 回显与节点升级；是否还需 DSH 真实激活/PEP 真机证据、Manifest 验签/DSH 装载/TaskRun 回溯的 Joint Gate 对账（哪些由 RUN/A/C 提供） | A/C/RUN/Owner | 明确本窗口在 M4-B3 中的边界；不把本窗口当作 M4 退出 |
| 7 | **只读见证与数据访问方式（待 A/C 确认渠道细节）**：B/ops 执行、窗口内脱敏命令/输出/证据按模板（§5.3）落盘供 A/C 只读复核；A/C 查看节点健康/证据与治理面只读状态（`last_seen`/attestation/Manifest/Ready 证据）的具体渠道细节待 A/C 确认；是否允许 B/ops 执行只读 SELECT 并脱敏归档 | A/C/Owner/B | 影响证据完整性与见证方式；**待 A/C 确认** |
| 8 | **回滚点/备份方案（方案已定，见 §2.7/§4.2/§4.3）**：备份目录 `C:\eaagp\backups\item117-node-<stamp>\` 创建与受限 ACL（默认仅 B/ops 账户可读写；W-2 命令 + `Get-Acl` 校验、异常即中止；不暴露密钥配置；如需 SYSTEM 访问须窗口前 A/C 确认并记录）；旧包 `p1-25-b1` 保留位置与 sha；备份/旧包保留至 Owner/A/C 确认，清理/teardown 策略见 §2.7；回滚负责人由 Owner 在 E-00 指定；是否非生产预演另批 | Owner/B/A/C（窗口前核对目录/空间/负责人，非未决方案） | 方案已定，不再作为未决项；窗口前核对目录/空间与 E-00 回滚负责人即可 |
| 9 | **现网只读复核（P0）**：文档记录节点包为 `1.0.0-p1-25-b1`；如窗口前只读发现现状不同（已被变更/包不同/配置键缺失），需更新计划并重新报批 | B/ops + A/C 见证 | 任一不符 → S0 停止 |
| 10 | **窗口内运行态写入告知**：resident 启动会按既有设计签发短期 enrollment token、心跳与 attestation 续期（非业务写入）；A/C/Owner 确认接受并在证据中写明 | Owner/A/C | 避免把既有运行态写入误判为违规；不进行任何人为 SQL 写 |
| 11 | **A/C 按行复核与 Owner 窗口前最终授权**：A/C 对本轮修订逐行复核，确认 3 项 blocking（W-2 备份 ACL/保留、回滚配置口径、E-08 移出 RIT 撤销）与高优先补项关闭；Owner 窗口前最终书面授权 E-00（12-26 14:00–18:00 CST）；PR 保持 DRAFT，不自行合并；执行前不碰生产 | A/C/Owner/B | A/C 确认 blocking 关闭 + Owner E-00 后方可排执行；当前 NOT RUN |
| 12 | **PR #178 合并后冻结回填**：PR #178 合并后，B 按 Coordinator/A/C 给出的合并后主线 commit 与构建制品信息回填 §2.3 冻结项（目标 commit SHA/构建制品来源/包 SHA256/`node --check`+单测+`verify-node-pkg` 证据/冻结检查清单）并 push 更新本文，再由 A/C 复核 | A/C/Coordinator/B | 冻结回填前不得开窗；当前 NOT RUN |

## 7. 明确不声称

1. **不声称 M4 PASS**：M4 仍 **NOT PASS**；M4 退出前 item 182 真实外部 LAB 为硬前置；本文件不构成 M4 退出证据。
2. **不声称准入转正**：准入保持 **CONDITIONALLY ADMITTED**；不称正式/无条件准入。
3. **不声称 item 182 已验证**：item 182 保持 **NOT RUN / 残余**；本窗口独立于 item 182，不触碰其隔离栈、不关闭/不降级 item 182。
4. **不声称生产节点已升级、不声称真实引擎已验证**：本文件所有执行步骤与验收项当前均为 **NOT RUN**；窗口执行后也只按实际证据逐项记 PASS/FAIL/NOT RUN。
5. **不声称真实 mTLS/外部 RIT/QMS/ERP 已验证**：外部 RIT 节点/证书与外部 QMS/ERP 属 item 182；本窗口即使执行，也只记录节点本机既有真实 mTLS/RIT 运行事实（如采集），不冒充外部 LAB 验收。
6. **不声称隔离 LAB 等于生产验收**：PR #171 的 15 PASS / 0 FAIL / 7 NOT RUN 与 PR #175 A/C 互核 PASS 仅证明隔离 LAB 的 CONTEXT metadata 行为；其中 node 身份为本地代理指纹头替身、引擎为夹具，真实 mTLS/真实引擎/生产节点均 NOT RUN。
7. **不改变门禁/开关**：`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset、不写生产 DB、不改 schema/迁移、不重开 window1、不部署/重启治理面容器。
8. **本文为 DRAFT**：供 A/C 逐行复核与 Owner 窗口前最终授权使用；Owner 已确认窗口为 12-26 14:00–18:00 CST，但仍须取得 **Owner 窗口前最终书面授权 E-00** 且 A/C 确认 blocking 关闭；未经 E-00 不执行任何生产操作；未执行项一律 **NOT RUN**；PR 保持 DRAFT，不合并。

## 附录：参考文档与源码位置（只读核对）

- 交接与门禁：`docs/ops/handover-20261225.md`、`docs/ops/handover-signoff-20261225.md`、`docs/ops/admission-baseline-20261225.md`、`docs/ops/m4-kickoff-plan-20261225.md`
- item 117：`docs/ops/item117-context-node-metadata-20261225.md`、`docs/ops/item117-m4-b3-evidence-20261225.md`、`docs/ops/item117-m4-b3-crosscheck-20261225.md`、`docs/ops/item117-m4-b3-ac-lab-20261225.md`
- item 182（独立，不在本窗口）：`docs/ops/item182-external-lab-plan-20261225.md`
- 关联项：**item 191**（item 182 外部 LAB / MARKET·M4 硬前置，独立于本窗口）；**PR #168**（OPEN；M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`，待 A/C/RUN/Owner 评审）；**PR #178**（OPEN/A/C 复核中；item 201 `context.provider.v1` 心跳能力声明，合并后冻结纳入目标包）
- 节点包/部署/回滚先例：`docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-task-0010-knowledge-entry-support.md`、`docs/ops/node-task-0011-build-content-digest-v2.md`、`docs/ops/node-task-0008-machine-resident-config.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/node-token-hygiene.md`
- 真实引擎：`docs/ops/p1-13-ragflow-remote-runbook.md`、`docs/ops/p1-4-context-provider-runbook.md`、`docs/ops/p1-5-manifest-knowledge-context-runbook.md`、`docs/contracts/phase2-p1-context-implementation-notes.md`、`docs/adr/0019-context-provider-vs-context-forge.md`
- 源码核对点：`node-agent/session-protocol.mjs`（CONTEXT 白名单/校验/错误码）、`node-agent/session-loader.mjs`（REFERENCE 登记、`materialized=false`）、`node-agent/node-agent.mjs:218`（`NODE_CAPABILITIES`）、`node-agent/resident.mjs` + `node-agent/stop-resident.mjs`（监督与停止）、`node-agent/transport.mjs`（mTLS 配置）、`node-agent/rit.mjs`（RIT 配置/状态）、`governance/src/delivery/capabilities.ts`（capability gate）、`governance/src/delivery/session-manifest.ts`（CONTEXT metadata 校验）、`governance/src/delivery/session-api.ts`（E-01 human-only/资源门禁）、`governance/src/delivery/session-store.ts`（会话创建）、`governance/src/context/context-ragflow-provider.ts`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-reference-closure.ts`、`governance/src/delivery/knowledge-context-entry.ts`
- 打包/校验：`deploy/pkg/build-node-pkg.mjs`、`deploy/pkg/verify-node-pkg.mjs`
