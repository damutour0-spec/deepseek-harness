# item 117 / M4-B3：生产节点 `node.win.1` 单独升级 + 真实引擎回显窗口 — 最小变更清单与回滚 runbook（DRAFT）

- 状态：**DRAFT / 待 A/C 审阅与 Owner 授权窗口 / 未执行 / NOT RUN**
- 任务：Orca **item 190**（item 117 M4 节点联调的 B 侧最小变更清单 + 回滚 runbook）
- 性质：**docs-only 起草**；本 PR 不改产品代码/迁移/开关/配置，**不连接生产、不执行部署/重启/SSH 写操作、不写生产 DB、不打开 MARKET**；以下全部执行步骤均为**待 Owner 明确授权窗口后由 B/ops 执行**，当前全部 **NOT RUN**
- 角色：**B/ops** 执行与回滚；**A/C** 只读见证与 M4-B3 对账；**Owner** 授权窗口/范围，并由 Owner/环境 owner 通过安全渠道提供真实引擎（RAGFlow/ContextForge）入口/凭据/可用性（A/C 无入口/凭据/可用性信息）；回滚责任人由 Owner 在窗口前指定（建议 B/ops，与见证分离）
- 关系：本窗口独立于 **item 182 外部 QMS/ERP/RIT 联合 LAB**（`docs/ops/item182-external-lab-plan-20261225.md`），**不触碰 item 182 隔离栈**，不把本窗口结果当作 item 182 证据
- 仓库基线：`12212f924cf94ae8ca7bc26e6a561f3d60bea2c4`（PR #175 合并，2026-12-25T06:41:40Z）；`node-agent` 子树 `d1426052a587f072d1aa5f009ade261f4070fa2b` 在 `4311dd9` 与 `12212f9` 相同，`4311dd9` 之后主线无 `node-agent` 变更
- 既有证据：隔离 LAB PR #171（merge `822ff75f54c89a5f219e75298c516a2eb9ddc91f`）**15 PASS / 0 FAIL / 7 NOT RUN**；A/C 逐项互核 PR #175（@`70faca0`，merge `12212f9`）**PASS**。以上仅为**隔离 LAB** 证据，不代表生产节点/真实引擎已验证
- A/C 回复要点（2026-12-25，`msg_2581d0ece030`）已并入本 DRAFT：可排窗口建议、真实引擎边界（未提供即 NOT RUN、不阻断节点升级/回显验证）、能力声明口径、测试 Session/Manifest/Lease 最小对象边界、A/C 复核/见证项与证据清单；**全部仍待 Owner/A/C 确认，未执行**
- **明确不声称**：不称 M4 PASS、不称准入转正、不称 item 182 已验证、不称生产节点已升级、不称真实引擎/mTLS/外部 RIT 已完成（详见 §7）

## 0. 关键事实核对（只读；生产侧为文档既有记录，本任务未复核）

| 项 | 核实到的事实 | 来源/边界 |
|---|---|---|
| PR #164 合并提交 | `96f2df1e9255bec294058166f5490fdac75a71df`（Merge PR #164，2026-12-25T03:24:04Z）；其提交 `8e6f339ded3bf1d59b3838223d28860dca64227c` 修改 `node-agent/session-protocol.mjs` 与 `node-agent/test/knowledge-reference.test.mjs`（另含 item 161/164 治理改动） | `git show 96f2df1` / `git show 8e6f339`（仓库只读核对） |
| PR #166 合并提交 | `4311dd9a2e06a1160b6101c082eb2fc61c4391f0`（Merge PR #166，2026-12-25T04:49:39Z）；其提交 `cd4ee0ea39858015d957678b80b7efc05fa741b7` 将空/空白 `evaluationRunId` 统一为 `MF_INVALID_CONTEXT_ENTRY`，并补 M4 启动计划与 item 182 外部 LAB 计划 | 同上 |
| 主线包含关系 | `96f2df1`、`4311dd9` 均为当前 `origin/feat/eaagp001-ontology-skill`（`12212f9`）祖先；`node-agent/session-protocol.mjs` 当前含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及 `MF_INVALID_CONTEXT_ENTRY` / `MF_BAD_DIGEST` 校验 | 源码只读核对 |
| 生产 `node.win.1` 文档既有现状（**待窗口前只读复核**） | 节点包 **`1.0.0-p1-25-b1`**（zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`，207,318 B，自 `00dc6248a4fbf95118be20725e2688b982a9b3e0` 构建；包内 `node-agent/package.json` 仍标 `1.0.0-p1-24`，属既有标注差异）；`SESSION_PENDING_ROUTE=nodes`；`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；安装根 `C:\eaagp\node-agent`、bundle 根 `C:\eaagp\bundles` | `docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/handoff-to-ac-manager-20261212.md`。**本次未连接生产；窗口前必须按 §2.1 只读复核** |
| 生产治理面既有基线（文档记录） | 镜像 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81c…`；migrations 88（v82）；health 200；`MARKET_*` 关闭/absent；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；节点 epoch=2；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0 | `docs/ops/handover-20261225.md`、`docs/ops/admission-baseline-20261225.md`（交接时只读基线；窗口前复核） |
| 治理面 CONTEXT 契约现状 | 生产镜像基线 `407bc56` 的 `governance/src/delivery/session-manifest.ts` 已包含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及校验；本窗口**不需要部署/重启治理面** | `git grep 407bc56 -- governance/src/delivery/session-manifest.ts` |
| item 117 代码现状 | `node-agent/session-protocol.mjs` CONTEXT 白名单含 `verificationDigest`、`evaluationRunId`；非法 digest → `MF_BAD_DIGEST`；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；未知键仍丢弃；`materialized=false` / `registered=true` / 不落正文语义未变；隔离单测 37/37 PASS | 源码 + `docs/ops/item117-context-node-metadata-20261225.md` |
| 目标包相对现网包的产品差异 | 从 `00dc6248a4fbf95118be20725e2688b982a9b3e0`（p1-25-b1）到 `4311dd9` 的 `node-agent/` 变更：`node-agent.mjs`、`session-client.mjs`、`session-protocol.mjs`、`session-ready.mjs`、`README.md` + 测试；`bundles/` **无差异**。含 R4-01 E-02 外层副本一致性加固、ONTOLOGY artifact digest 辅助、item 117 CONTEXT metadata 与错误码统一 | `git diff --stat 00dc624 4311dd9 -- node-agent bundles` |
| 可排窗口（A/C 建议，Owner 最终确认） | **12-26 下午 CST 建议 14:00–18:00**；或 **12-29 上午 CST 建议 09:00–12:00**；A/C 参与人：**manager agent 2 + 必要时一名只读复核 worker**（只读见证并记录）。最终窗口/时长/参与人由 Owner 确认 | A/C 回复 `msg_2581d0ece030`；**待 Owner/A/C 确认**；本文未据此执行 |
| **关键阻塞事实（能力声明口径，重点）** | 主线 `node-agent/node-agent.mjs:218` 的 `NODE_CAPABILITIES` 仍为 `['ontology.artifact.v1', 'knowledge.reference.v1']`，**未声明 `context.provider.v1`**；治理面 capability gate 在节点已上报 capabilities 数组时按数组判定，未声明则裁掉 CONTEXT（required 时签发失败 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`；非 required 时裁掉并记 limitations）。隔离 LAB 是向隔离 `node.capabilities` 夹具行声明该能力。**真实节点升级后仍不会上报 `context.provider.v1`**。item 201 正在做小 PR/提案（dispatch `ctx_0b008f42a5a2`）：真机要触发 required CONTEXT 回显，需明确是「升级包包含 item 201 能力声明 PR 合入后的主线 commit（重新构建，目标 SHA/包哈希随之更新）」还是「由节点注册/配置声明」；当前源码中 capabilities 为硬编码常量，未发现 env/config 覆盖路径；若拟走节点注册/配置声明路径，需 Owner/A/C 明确机制与授权（直接改生产 DB 不在本窗口边界内） | `node-agent/node-agent.mjs:218`、`governance/src/delivery/capabilities.ts`、`governance/src/delivery/session-manifest.ts`、`node-agent/README.md`；item 201（待确认）；主线尚无对应产品 PR |
| 真实引擎现状与 A/C 边界 | RAGFlow remote adapter 有配置口径（`RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL`、SecretRef、`RAGFLOW_PROVIDER_REF`），但 CONTEXT 真实引擎回显 **NOT RUN**；ContextForge 为可选 Adapter 占位，`CONTEXT_FORGE_ADAPTER_MODE` 默认 disabled，配置后仍返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络），**未实现远端**，本窗口不可验收。**A/C 无入口/凭据/可用性信息**，需 Owner/环境 owner 通过安全渠道提供（不入库/不进聊天）；窗口前未提供或不可用 → 真实引擎项明确 **NOT RUN**，**不阻断节点升级/回显验证** | `docs/ops/p1-13-ragflow-remote-runbook.md`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-ragflow-provider.ts`、A/C 回复 `msg_2581d0ece030` |

## 1. 范围与边界

### 1.1 在范围内（仅在 Owner 明确授权窗口后由 B/ops 执行）

1. **仅 `node.win.1` 单节点** `node-agent` 包升级（含 `C:\eaagp\node-agent` 运行时文件替换与 resident 重启）；不涉及其他节点。
2. **变更前只读基线**：health、节点包版本/关键文件摘要、计划任务/进程、配置键存在性（不打印值）、节点心跳/attestation、治理面 `MARKET_*` 保持关闭；只读。
3. **升级后只读验收**：节点 health/心跳、版本/标记、RIT/mTLS 日志与 attestation；CONTEXT metadata 回显与错误码的**受控验证**（前提见 §3 与 §6）。
4. **真实引擎回显（可排附加项）**：仅在 Owner/环境 owner 提供入口/凭据/可用性并由 Owner 明确授权的前提下，验证真实 RAGFlow（及如已具备的 ContextForge）相关 CONTEXT 回显；A/C 无入口/凭据/可用性信息。窗口前未提供或不可用 → 真实引擎项如实 **NOT RUN**，**不阻断节点升级与 CONTEXT metadata 回显验证**（受控/隔离证据或窗口可得范围内），不得用 mock/隔离夹具结果冒充真实引擎验证。
5. **证据与回滚**：脱敏证据归档；回滚点/备份保留；必要时按 §4 回滚。
6. **见证**：A/C 只读见证；B/ops 执行与回滚，责任分离。

### 1.2 明确不在范围内（硬边界）

1. **`MARKET` 保持关闭**：不设置、不修改、不开启任何 `MARKET_*`（`MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` / `MARKET_APPLICATION_ENABLED` 等保持 absent）；不开放生产 C 类业务写入；不重开 C-A/MARKET 窗口。
2. **不改生产 DB / 不写 SQL / 不改 schema / 不跑迁移**：本窗口不做任何人为 DB 写入、DDL、迁移或夹具造数。**说明**：节点 resident/agent 既有正常运行会继续写心跳、attestation 续期、`enrollment-tokens` 等运行态行（现网既有行为，非本窗口新增写入）；窗口前须向 A/C 见证说明，不将其计为业务写入。只读查询（SELECT/只读接口）需 Owner/ops 授权并全程留证；本计划不含 SQL 写。
3. **不动生产容器/治理面**：不部署、不重启、不修改 `deploy-governance-1` / `deploy-postgres-1` / `deploy-caddy-1` / `.env.prod` / compose / Caddy / policy / 迁移；除节点主机的 `node-agent`/`bundles` 文件替换与 resident 计划任务重启外，不改动生产主机其他内容。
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

## 2. 最小变更清单（全部为**待 Owner 授权后执行**；当前 NOT RUN）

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

# 3) 节点包身份（只读）
$pkg = Get-Content 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
"package.json.version=$($pkg.version)" | Tee-Object "$E\p0-pkg-version.txt"
$hashReport = foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
  $h = (Get-FileHash "C:\eaagp\node-agent\$f" -Algorithm SHA256).Hash.ToLower()
  "$h  $f"
}
$hashReport | Tee-Object "$E\p0-file-sha256.txt"
$item117 = (Select-String -Path 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
"item117_markers=$item117 (期望 0=旧包；>0 说明已是目标包，须停止并重新确认)" | Tee-Object -Append "$E\p0-file-sha256.txt"
$b1 = (Select-String -Path 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
"b1_markers=$b1 (期望 >0)" | Tee-Object -Append "$E\p0-file-sha256.txt"

# 4) 健康/日志（只读，不打印 token/Authorization）
Get-Content 'C:\eaagp\logs\resident.log' -Tail 40 -ErrorAction SilentlyContinue | Tee-Object "$E\p0-log-tail.txt"
```

治理面只读核对（由 Owner/ops 授权渠道，只读；当前 NOT RUN）：
- `GET https://eaagp.lcetron.com:4433/healthz` → **200**；确认容器未重启/镜像未变（只读 `docker ps`/`docker inspect` 如授权）；
- 节点心跳新鲜：`node.win.1` 的 `last_seen` 在近 1 分钟内，`enrollment_status='enrolled'`；`runtime_instance` 状态符合现状；`flt_dsh_resource`（`dshres.tenant-a.node.win.1.dsh.win.1`）`attestation_state=VALID`；
- `node.capabilities` 当前为 `["knowledge.reference.v1","ontology.artifact.v1"]`（顺序以实际为准）；
- `MARKET_*` absent（容器 env 与 `.env.prod` 只读核对）；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0；
- 无 RUNNING TaskRun（如有 → 停止，另行安排）。

**P0 判定**：
- 期望现网节点包为 **`1.0.0-p1-25-b1`**（zip sha `da353ff1…67ccb`），`SESSION_PENDING_ROUTE=nodes`，`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；若现场不是该基线（例如已被升级或包被替换）→ **S0 停止**，更新本计划后重新报批。
- 期望 `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`、`SESSION_PROTOCOL_ENABLED=true`、`SESSION_RESOURCE_ID`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE`、`RUNTIME_IDENTITY_ENABLED=true`、`NODE_ID=node.win.1`、`INSTANCE_ID=dsh.win.1` 均已存在且非空；具体值只记录存在性/枚举型非密值，不输出密钥/证书内容。若任一缺失 → **S0 停止**，本窗口不补配置（需另行授权）。

### 2.2 现网 `node.win.1` 现状（文档既有记录；待 §2.1 复核）

| 项 | 文档既有值 | 复核要求 |
|---|---|---|
| 主机/节点 | `node.win.1`（Windows；tenant-a）；资源 `dshres.tenant-a.node.win.1.dsh.win.1`（DSH `dsh.win.1`） | 窗口前只读确认节点在线/心跳新鲜 |
| 安装路径 | `C:\eaagp\node-agent`；bundle `C:\eaagp\bundles`；artifacts `C:\eaagp\node-agent\artifacts`（或既有配置路径） | 只读确认存在与文件摘要基线 |
| 现网节点包/commit/校验和 | `1.0.0-p1-25-b1`；zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`；207,318 B；文档记录自 `00dc6248a4fbf95118be20725e2688b982a9b3e0` 构建；包内 `node-agent/package.json` 仍 `1.0.0-p1-24`（已知标注差异，**不以 package.json 单独作版本判据**）；安装文件校验和由 P0 `p0-file-sha256.txt` 只读基线记录 | 窗口前只读确认实际包版本/构建 commit/文件摘要；若不一致停止重报 |
| 服务单元/进程名/启动方式 | 计划任务 `MfgDshNodeAgent*` 中**唯一活跃任务**（历史 `MfgDshNodeAgentSystem` SYSTEM/ONSTART；当前用户 ONLOGON `MfgDshNodeAgentResident`，以实测为准）；进程名为 Windows `node.exe`：supervisor `resident.mjs` + 子进程 `node-agent.mjs`；`resident.mjs` 按需签发短期 enrollment token、异常重启、指数退避、offline 上报；`npm run resident` / `npm run resident:stop`；共享运行锁，不得双启 | 窗口前只读确认任务名/Principal/Action/Trigger/State 与进程列表，证据记录 |
| 监督配置 | `RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`（Machine 级；ACL 收紧，Agent 不可读目录；`config.env` 仅非密项） | 只读确认路径/ACL/键存在性；不输出值 |
| 日志 | `%RESIDENT_LOG_DIR%`（默认相对 `node-agent` 的 `.runtime`）：`node-agent-resident.out.log`、`.err.log`、`node-agent-resident-supervisor.log`、`node-agent-resident-state.json`；既有文档亦出现 `C:\eaagp\logs\resident.log` / `C:\eaagp\runtime\...` | 窗口前定位实际日志路径并记录；回传脱敏 tail |
| 认证/运行身份 | mTLS 客户端证书（`MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`）；`RUNTIME_IDENTITY_ENABLED=true`（RIT，scope 含会话读取与工具调用；`RIT_LEGACY_FALLBACK` 默认关闭）；`RUNTIME_IDENTITY_MODE=enforce`（治理面） | 只确认键存在；窗口内日志确认 RIT ready（不含 token） |
| 会话路由 | `SESSION_PENDING_ROUTE=nodes`（`GET /api/v1/nodes/node.win.1/sessions`；需治理面 `mkt.session.read` policy） | 窗口前复核键值与路由可用（只读） |
| 能力声明 | `["knowledge.reference.v1","ontology.artifact.v1"]`（**不含 `context.provider.v1`**） | 只读确认；见 §6 阻塞项 |
| 旧配置备份与恢复点 | 窗口前备份 `C:\eaagp\backups\item117-node-<stamp>\`（含 `config.env`、`resident.env`、`node-agent/`、`bundles/` 及 sha256）；回滚点 `RBK-ITEM117-NODE-<stamp>`（§4.2） | 窗口前确认备份目录/ACL/空间；恢复时只还原程序文件，配置保持/核对一致 |

### 2.3 目标 node-agent 包与 commit（**尚未构建/发布；NOT RUN**）

| 项 | 值/口径 |
|---|---|
| 目标源码 commit（建议钉住，待 Owner/A/C 确认） | **`4311dd9a2e06a1160b6101c082eb2fc61c4391f0`**（PR #166 合并提交，包含 PR #164 节点改动 `96f2df1e9255bec294058166f5490fdac75a71df`）。**若 Owner/A/C 决定将 item 201 能力声明修复纳入目标包**，则目标 commit 改为 **item 201 PR 合入后的主线 commit**（届时核定具体 SHA）并重新构建/校验/登记包哈希 |
| 备选等价基线 | 当前最新主线 `12212f924cf94ae8ca7bc26e6a561f3d60bea2c4`；其 `node-agent` 子树与 `4311dd9` **完全相同**（`d1426052a587f072d1aa5f009ade261f4070fa2b`），`4311dd9` 之后无 `node-agent` 变更。Owner/A/C 确认取哪一个作为发布基线并记录 |
| 目标包版本（建议，待确认） | 候选 **`1.0.0-p1-26-item117`**（由构建脚本 `--version` 指定；`node-agent/package.json` 仍为 `1.0.0-p1-24`，除非另批产品 PR 升版本）。**尚未构建，zip sha/大小/文件数 TBD** |
| 是否需构建制品 | **是**：需由 B/ops 从 Owner/A/C 确认的主线 commit 净源构建新 zip 并运行 `verify-node-pkg`（当前**未构建**；zip sha256/大小/文件数/`MANIFEST` 哈希 TBD）；构建制品（zip + `.sha256` + `.manifest.json` + 构建/校验输出）纳入证据 E-02。若目标包含 item 201 修复，制品需按其合入后的主线 commit 重新构建 |
| 构建命令（B/ops，在净源检出执行；当前 NOT RUN） | `node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-26-item117 --out-dir deploy/dist`；`node deploy/pkg/verify-node-pkg.mjs deploy/dist/eaagp-node-pkg-1.0.0-p1-26-item117.zip` 期望 **15/15 PASS**、secret scan 0 findings；`node --test node-agent/test/knowledge-reference.test.mjs node-agent/test/session-manifest.test.mjs node-agent/test/session-ready.test.mjs` 期望 37/37 PASS（隔离 LAB 已跑；构建机复跑待窗口前） |
| 发布（B/ops；需在授权范围内；当前 NOT RUN） | 复制 zip + `.sha256` + `.manifest.json` 到既有静态工具目录（如 `/opt/eaagp/console/dist/tools/`，`0644`），记录 URL/HTTP 200/下载复算 sha；**该发布是生产主机静态目录变更，须在 Owner 授权的窗口前准备范围内**；若 Owner 要求不发布静态目录，则改用经批准的带外传输并记录 sha，不改变节点侧校验口径 |
| 发布物身份判据 | **zip sha256 + 文件大小 + `MANIFEST.package.version` + 关键标记**（`session-protocol.mjs` 含 `verificationDigest`/`evaluationRunId` 且 `MF_INVALID_CONTEXT_ENTRY`；`session-client.mjs` 含 `nodeSessions`/`pendingRoute`）；**不以 `node-agent/package.json` 的 `1.0.0-p1-24` 单独判失败**（既有标注差异，见 `docs/ops/b-1-node-side-ops-card.md` 禁止事项 4） |
| 包内容边界 | `node-agent/` 运行时文件（`node-agent.mjs`、`session-client.mjs`、`session-protocol.mjs`、`session-ready.mjs` 等）+ `bundles/`；**`bundles/` 相对现网无代码差异**；不打入 `config.env`、`resident.env`、`*.jwt`、`*.pem`、`*.key` |

### 2.4 resident 启动方式/路径与配置变更

| 配置项 | 现网（文档口径） | 本窗口是否变更 | 说明 |
|---|---|---|---|
| 安装/启动路径 | `C:\eaagp\node-agent\resident.mjs` 监督 `node-agent.mjs`；`bundles` 在 `C:\eaagp\bundles` | **否**（仅替换 `node-agent` 与 `bundles` 文件，保留 `config.env` / `resident.env`） | 复制前后 `config.env` / `resident.env` sha256 必须一致（硬校验，失败即回滚） |
| 计划任务/启动方式 | `MfgDshNodeAgentResident`（或其他 `MfgDshNodeAgent*` 唯一活跃任务）；`npm run resident` / `npm run resident:stop` | **否** | 由实际任务托管时使用 `Stop-ScheduledTask` / `Start-ScheduledTask`；**不得同时用前台 `npm run resident` 与计划任务双启**（共享运行锁） |
| `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE` | 已配置在 `C:\eaagp\secrets\resident.env`（生产必需） | **否** | 只确认键存在与文件可读（ACL）；不读取/不打印内容；不改证书 |
| `RUNTIME_IDENTITY_ENABLED` | 期望 `true`（RIT；生产 `RUNTIME_IDENTITY_MODE=enforce`） | **否** | 窗口前确认键值（非密）；升级后日志确认 RIT 正常、无 401 |
| `RIT_SCOPES` / `RIT_RESOURCE_ID` / `RIT_TTL_SECONDS` / `RIT_REFRESH_BEFORE_SECONDS` / `RIT_SPAWN_MIN_REMAINING_SECONDS` / `RIT_LEGACY_FALLBACK` | 既有配置（`RIT_RESOURCE_ID` 默认取 `SESSION_RESOURCE_ID`；TTL 默认 300s/上限 3600s；`RIT_LEGACY_FALLBACK` 默认关闭） | **否** | 不新增/不改 scope/TTL/回退开关；窗口前只读确认键值（不打印 token） |
| `SESSION_PROTOCOL_ENABLED` | 期望 `true` | **否** | CONTEXT 回显依赖会话协议开启 |
| `SESSION_RESOURCE_ID` / `SESSION_TENANT_ID` | 期望 `dshres.tenant-a.node.win.1.dsh.win.1` / `tenant-a` | **否** | 窗口前只读确认 |
| `SESSION_PENDING_ROUTE` | `nodes` | **否** | 保持 `nodes`；不切回 legacy |
| `SESSION_TRUSTED_PUBLIC_KEYS_FILE` / `SESSION_RESOURCE_PRIVATE_KEY` | 既有带外信任库/资源私钥路径 | **否** | 只确认存在；不打印密钥 |
| `CONTROL_PLANE` | 生产 HTTPS 治理面 | **否** | 不改 |
| 进程名/服务配置 | Windows `node.exe` 运行 `resident.mjs`（supervisor）与子进程 `node-agent.mjs`；服务由计划任务 `MfgDshNodeAgentResident`/`MfgDshNodeAgentSystem`（实际唯一活跃任务）与 Machine 级 `RESIDENT_CONFIG` 托管 | **否** | 启停使用实际计划任务；不新增服务/任务定义；不改 Principal/Trigger |
| 旧配置备份与恢复点 | 备份 `config.env`、`resident.env` 到 `C:\eaagp\backups\item117-node-<stamp>\`（只记录 sha256，不输出内容）；恢复点 `RBK-ITEM117-NODE-<stamp>` | **否** | 若复制导致配置 sha 变化即回滚；回滚时恢复旧配置（§4.2/§4.3） |
| 产品代码/能力声明 | 目标包含 item 117 校验/回显；`NODE_CAPABILITIES` 仍不含 `context.provider.v1`（硬编码常量，未发现 env/config 覆盖路径） | **否（需另批）** | 见 §0 能力声明口径与 §6 #3：是「目标包包含 item 201 合入后的主线 commit」还是「由节点注册/配置声明」待 Owner/A/C 明确；不在本窗口夹带产品代码 |
| 治理面 env/schema/迁移/MARKET 开关 | `MARKET_*` absent；`AUTHZ_PEP_MODE` unset；migrations 88 | **否** | 本窗口零变更；不写 DB |

**结论**：本窗口预期 **零配置变更**（仅包替换 + 重启）。任何配置差异都不是本窗口授权内的操作。

### 2.5 部署/替换与重启步骤（待 Owner 授权窗口后执行；当前全部 NOT RUN）

> 前置：§2.1 P0 通过；Owner 窗口授权与 A/C 见证已到位；目标包已按 §2.3 构建、校验、取得（sha/大小/MANIFEST 已记录）；回滚点/备份目录确认。
> **W-0～W-5 应在同一管理员 PowerShell 会话按顺序执行**；开窗前先填共享参数（占位值必须替换；本文件未执行）：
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
if ($item117 -lt 2 -or $b1 -lt 1) { throw "W1_MARKERS item117=$item117 b1=$b1" }
```
记录 `W1_OK zip_sha=… size=… manifest_version=… markers=…`；任何不符 → **S0 停止**，不解包/不替换。

**W-2 停 resident + 备份 + 替换 + 本地自检**
```powershell
# 记录停前基线（任务名/进程/配置 sha/文件摘要）
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' -and $_.State -in @('Running','Ready') })
if ($tasks.Count -ne 1) { throw "W2_ACTIVE_TASK_COUNT=$($tasks.Count)" }
$taskName = $tasks[0].TaskName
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
$backup = "C:\eaagp\backups\item117-node-$stamp"
$rbkId = "RBK-ITEM117-NODE-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
Copy-Item -Recurse -Force 'C:\eaagp\node-agent' (Join-Path $backup 'node-agent')
Copy-Item -Recurse -Force 'C:\eaagp\bundles'    (Join-Path $backup 'bundles')
if (Test-Path 'C:\eaagp\node-agent\config.env') { Copy-Item 'C:\eaagp\node-agent\config.env' (Join-Path $backup 'config.env') }
Copy-Item $cfg (Join-Path $backup 'resident.env')
$cfgShaBefore = (Get-FileHash $cfg -Algorithm SHA256).Hash.ToLower()
$cfEnvShaBefore = if (Test-Path 'C:\eaagp\node-agent\config.env') { (Get-FileHash 'C:\eaagp\node-agent\config.env' -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
"ROLLBACK_POINT=$rbkId BACKUP=$backup" | Tee-Object "$E\w2-backup.txt"
"RESIDENT_CONFIG_SHA=$cfgShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"CONFIG_ENV_SHA=$cfEnvShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"$rbkId" | Set-Content "$E\rollback-point.txt" -Encoding ascii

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
# 任务名以 W-2 记录为准（w2-task-name.txt 为 TASK_NAME=<name> 格式，下面按唯一 Running/Ready 任务重新确认）
$active = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' -and $_.State -in @('Running','Ready') })
if ($active.Count -ne 1) { throw "W3_ACTIVE_TASK_COUNT=$($active.Count)" }
$taskName = $active[0].TaskName
$logged = (Get-Content "$E\w2-task-name.txt" -ErrorAction SilentlyContinue)
if ($logged -ne "TASK_NAME=$taskName") { throw "W3_TASK_NAME_MISMATCH logged=$logged actual=$taskName" }
Start-ScheduledTask -TaskName $taskName
$tStart = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"T_START_UTC=$tStart TASK=$taskName" | Tee-Object "$E\w3-start.txt"
Start-Sleep -Seconds 20
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State | Tee-Object -Append "$E\w3-start.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CreationDate | Tee-Object -Append "$E\w3-start.txt"
```
（不得同时前台再起 `npm run resident`；若任务托管失败，按 §4 回滚或升级为停止事件。）

**W-4 只读验收**：按 §3 执行；不做业务写请求、不做 SQL 写、不开关 MARKET。
**W-5 关窗**：记录时间线、脱敏证据、SHA256SUMS；A/C 见证；若触发停止条件按 §4 回滚。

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

## 3. 回显与验收步骤（待授权后执行；未授权/不可用一律 NOT RUN）

### 3.1 升级前后 health 与版本

| 验收项 | 升级前（只读） | 升级后（只读） | 证据 | 当前状态 |
|---|---|---|---|---|
| 治理面 health | `GET /healthz` → 200；容器未重启、镜像未变 | 同左（本窗口不改治理面） | 脱敏 HTTP 状态/时间；只读 `docker ps/inspect`（如授权） | **NOT RUN** |
| 节点心跳/在线 | `node.win.1` `last_seen` 新鲜（≤1 分钟）、`enrolled`；`runtime_instance` 状态符合基线 | 重启后恢复心跳且无 >2 分钟断档（阈值由 Owner/A/C 确认） | 只读查询结果/时间戳；脱敏 | **NOT RUN** |
| 节点包身份 | `1.0.0-p1-25-b1`；zip sha `da353ff1…67ccb`；`item117_markers=0`；`b1_markers>0` | 目标包 `<version>` / `<zipSha>`；`MANIFEST.package.version=<version>`；`item117_markers≥2`；`b1_markers≥1`；`config.env`/`resident.env` sha 不变 | P0/W-1/W-2 文本 | **NOT RUN** |
| 节点进程/任务 | 唯一活跃任务、resident+agent 进程存在 | 任务 Running；单实例（共享运行锁）；进程存在 | 任务/进程列表 | **NOT RUN** |
| RIT/mTLS 运行 | 日志含 RIT ready（不含 token）；心跳 200；无 `RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE` | 升级后同样正常；无 `401`/`403` 异常、无 `digest mismatch`、无 `MF_*` 装载错误 | 脱敏日志匹配行 | **NOT RUN** |
| 能力声明 | `node.capabilities = ["knowledge.reference.v1","ontology.artifact.v1"]` | 不变（目标包未新增 `context.provider.v1`） | 只读查询 | **NOT RUN** |
| attestation | `flt_dsh_resource` `attestation_state=VALID` | 持续续期、无 `SHR_ATTESTATION_INVALID` | 只读查询/脱敏日志 | **NOT RUN** |

> 节点无独立 HTTP `/healthz`；节点“health”以任务/进程 Running + 心跳新鲜 + 日志无错误 + 治理面只读状态共同判定，并如实记录依据。

### 3.2 CONTEXT metadata 回显与错误码

**前提与阻塞（必须先满足，否则真实节点回显只能 NOT RUN）**：
1. **能力声明口径（待 Owner/A/C 确认）**：目标节点包须向治理面声明 `context.provider.v1`，否则治理面 capability gate 会裁掉 CONTEXT（required → 签发 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`；可选 → 裁掉并记 limitations），节点根本看不到 CONTEXT Entry。当前主线 `NODE_CAPABILITIES` 缺该能力（§0、§6），item 201 正在做小 PR/提案（dispatch `ctx_0b008f42a5a2`）；需明确是①目标包包含 item 201 合入后的主线 commit（重新构建，目标 SHA/包哈希随之更新），还是②由节点注册/配置声明（当前源码为硬编码常量、未发现 env/config 覆盖路径，机制与授权待明确；直接改生产 DB 不在本窗口边界内）。未明确前，真实生产 CONTEXT 回显只能 **BLOCKED / NOT RUN**。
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

### 3.3 真实引擎 RAGFlow / ContextForge 接入与回显步骤（入口/凭据由 Owner/环境 owner 安全渠道提供；A/C 无入口/凭据/可用性信息；不可用即 NOT RUN，不阻断节点升级/回显验证）

| 项 | 步骤/入口 | 需要的输入（由 Owner/A/C 提供，不落仓库/不打印） | 当前状态 |
|---|---|---|---|
| 真实 RAGFlow（CONTEXT `ragflow-index`） | 1) 确认治理面 `RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL` 可达、`RAGFLOW_API_KEY_SECRET` 为 SecretRef（`file:<path>` 或 `env:<NAME>`），`RAGFLOW_PROVIDER_REF` 与 providerRef 一致；2) 确认 context provider 资产版本已绑定且 `PUBLISHED`、使用 `sourceKind=ragflow-index` 且声明 `config.engineDatasetId`、`config.indexBuildId`；3) 确认 context reference closure 的评估运行 `passed`，产生非空 `evaluationRunId` 与 `sha256:<64hex>` `verificationDigest` 写入 CONTEXT metadata；4) 在获批测试 Session 中调用/解析并从节点回显验证（同 §3.2 E-07a/b/c）。 | RAGFlow 端点可达性、SecretRef 路径/引用、数据集/索引构建与 provider 资产版本、评估运行、测试 Session 授权与夹具；由 Owner/环境 owner 通过安全渠道提供，不进入聊天/证据/仓库 | **NOT RUN**（A/C 无入口/凭据/可用性信息；窗口前未提供或不可用 → NOT RUN，不阻断节点升级/回显验证；启用/修改治理面配置或重启治理面属窗口外变更，需 Owner 扩大授权） |
| 真实 ContextForge | `context-forge@x.y.z` 为可选 Adapter：`CONTEXT_FORGE_ADAPTER_MODE` 默认 `disabled`；配置 `CONTEXT_FORGE_ENDPOINT`/`CONTEXT_FORGE_SECRET_REF` 后仍 fail-closed 返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络）。**当前产品未实现远端 ContextForge**。 | 无（当前不可验收）；若未来实现，需另行选型（O-02/D1）、产品实现、独立授权窗口与凭据 | **NOT RUN / 当前不可验收** |
| 真实 mTLS / 外部 RIT 节点/证书 | 本窗口节点 `node.win.1` 使用生产既有 mTLS 客户端证书与 RIT；**外部独立 RIT 节点/证书**属 item 182 范围，不在本窗口。可在窗口内以脱敏日志/只读状态记录真实 mTLS 连接成功（TLS/证书指纹，不输出私钥）与 RIT 签发/续期事实；不把隔离 LAB 的指纹头替身当作真实 mTLS。 | 生产节点本机 mTLS/RIT 运行日志（脱敏）；如要求独立外部 RIT 节点 → item 182 另行安排 | **NOT RUN** |
| 真实外部 QMS/ERP | 属 item 182，不在本窗口。 | — | **NOT RUN** |

> 真实引擎若不可用/未提供入口/未授权：**如实 NOT RUN**，不得用 mock/隔离夹具结果替代；隔离 LAB 的 `verificationDigest`/`evaluationRunId` 为测试夹具，不冒充真实引擎验证结果。按 A/C 回复：真实引擎项 NOT RUN **不阻断节点升级/回显验证**；但节点升级窗口内的真实引擎项仍不得标 PASS。外部独立 RIT 节点/证书与真实 QMS/ERP 仍属 item 182，不在本窗口。

## 4. 回滚步骤

### 4.1 停止/回滚触发条件（任一触发即停）

`healthz ≠ 200`；治理面 5xx/Caddy 502；心跳中断 >2 分钟或任务 crash loop；目标包身份/标记不符；`config.env`/`resident.env` sha 发生变化；`node.capabilities`/路由异常；出现 `401`/`RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE`/`digest mismatch`/`MF_*` 异常；出现任何未授权的 DB/schema/MARKET/policy/容器变更；A/C 见证人提出停止；窗口超时。

**失败即回滚**：窗口内任一验证失败或出现上述异常，立即停止后续步骤并按 §4.3 回滚到旧包/旧配置；不尝试“带病继续”或扩大改动；回滚后重新评估、保留证据并报告 Owner/A/C。

### 4.2 回滚点

| 回滚点 | 内容 | 保留要求 |
|---|---|---|
| `RBK-ITEM117-NODE-<stamp>` | §2.5 W-2 的备份目录 `C:\eaagp\backups\item117-node-<stamp>\`：旧 `node-agent/`、`bundles/`、`config.env`、`resident.env`（含 sha 记录，**内容不进入证据/聊天**） | 窗口后至少保留至 A/C 复核与 Owner 确认；**不删除备份** |
| 旧包发布物 | `eaagp-node-pkg-1.0.0-p1-25-b1.zip`（sha256 `da353ff1…67ccb`，207,318 B）保持在既有静态工具目录/本地备份 | 不覆盖、不删除旧 zip/tag |
| 仓库回滚点 | 本 DRAFT 文档 PR（docs-only）：如需撤销文档，使用普通 `git revert`；不影响产品/生产 | 不 force/rebase/amend；既有历史保留 |
| 回滚判定时限 | 发现失败起 **10 分钟内**决定并开始回滚；超时升级 Owner/回滚负责人 | 记录时间线 |

### 4.3 回滚操作顺序与耗时（B/ops 执行，A/C 见证；当前 NOT RUN）

| 步骤 | 动作 | 预计耗时 | 说明/校验 |
|---|---|---|---|
| R-1 | 宣告停止并 `Stop-ScheduledTask -TaskName $taskName` | ~5 s | 记录 T_ROLLBACK_START UTC；防止任务自动拉起 |
| R-2 | `npm run resident:stop`（`RESIDENT_CONFIG` 指向实际配置；stop-resident 写停止文件，supervisor 停止并上报 offline，最多等待 20 s） | ≤20 s | 若超时/残留：`taskkill /pid <pid> /T /F` 或 `Stop-Process -Force` 清理 `resident.mjs`/`node-agent.mjs` 进程（~3–5 s）并复核无残留 |
| R-3 | 从备份恢复 `node-agent/` 与 `bundles/`（**不覆盖** `config.env`/`resident.env`，并核对 sha 与停前一致） | ~5–15 s | 硬校验：配置 sha 未变；恢复文件摘要匹配 P0 基线；旧包 `item117_markers=0`、`b1_markers>0` |
| R-4 | 复核恢复身份：`package.json.version=1.0.0-p1-24`、`session-protocol.mjs` 无 `verificationDigest`/`evaluationRunId` 标记、`session-client.mjs` 仍有 `nodeSessions`/`pendingRoute` | ~5 s | 不把 package.json 单独当版本判据；同时记录文件 sha |
| R-5 | 启动原计划任务 `Start-ScheduledTask -TaskName $taskName`；记录 T_RESTORE_START | ~15–30 s 观察 | 不双启前台/任务；等待心跳恢复 |
| R-6 | 回滚后只读验证：任务 Running、单实例、心跳新鲜、`healthz=200`、治理面容器/镜像/restart 与回滚前一致（只读；如授权）、RIT ready/无 401、日志无 `digest mismatch`/`MF_*`/`SHR_ATTESTATION_INVALID`；能力声明不变（`knowledge.reference.v1`/`ontology.artifact.v1`）；旧包对 CONTEXT metadata 中 `verificationDigest`/`evaluationRunId` 的行为 = 作为未知键**丢弃**（不报错、不回显）；`materialized=false` 语义不变 | ~15–60 s | 记录 E-RBACK；若仍异常 → 继续按失败事件处理，不扩大改动 |
| R-7 | 保留备份/旧包/证据（含 SHA256SUMS），通知 Owner 与 A/C；恢复点保留；记录 `ROLLBACK_RESULT` 与原因 | — | 不写 DB、不改 schema、不碰 MARKET；不删除备份 |

- 总操作时间：正常情况下约 **1–2 分钟**（不含观察）；观察 1–2 分钟后决定恢复窗口或终止。
- 回滚后不修改生产 DB/schema/MARKET/治理面容器；如需回滚窗口前准备阶段发布的静态包文件，由 B/ops 在 Owner 授权范围内按同样证据方式处理（保留旧包不删）。

## 5. 证据清单与脱敏要求

### 5.1 证据清单（窗口执行项当前全部 **NOT RUN**；隔离 LAB 既有证据另列参考）

| id | 证据项 | 期望/判定 | 当前状态 |
|---|---|---|---|
| E-00 | Owner 窗口授权/变更批准（窗口 ID/时间/范围/参与人/回滚负责人）与 A/C 见证确认 | 明确、在窗口前 | **NOT RUN** |
| E-01 | 升级前 P0 只读基线：node-agent 版本/包/构建 commit/文件校验和、服务单元与运行路径、resident/进程状态；治理面 health/开关/基线；节点配置键/日志；capabilities/attestation | 与文档基线一致；无秘密值；记录具体版本/commit/校验和 | **NOT RUN** |
| E-02 | 目标包构建/校验证据（目标主线 commit SHA（含 PR #164 节点改动）、是否需构建制品、`--version`、zip sha/大小、MANIFEST 哈希、`verify-node-pkg` 15/15、单测 37/37、静态发布/交付记录） | 身份可复算；标记齐全；包哈希明确 | **NOT RUN** |
| E-03 | 停/启时间线与备份（`T_STOP`、`T_START_UTC`、`RBK-*`、`config.env`/`resident.env` sha 前后一致、服务/进程状态、无残留进程） | 时间线完整；备份在本地保留 | **NOT RUN** |
| E-04 | 升级后版本/health/日志（目标包版本/包/commit/文件校验和、标记、服务单元与 resident/进程状态、心跳/RIT、无 401/`digest mismatch`/`MF_*`、healthz 200） | 全部满足 | **NOT RUN** |
| E-05 | 真实或受控 Manifest+Session 下 CONTEXT 正向回显（`verificationDigest`=`sha256:<64hex>`、非空 `evaluationRunId`、`materialized=false`、`registered=true`、无 `path`/正文、无未知键、`contextRefs[]`/Ready 证据一致） | 节点与治理证据可对账 | **NOT RUN / BLOCKED**（见 §6 #3/#4 与 E-13） |
| E-06 | 未知键丢弃与错误码矩阵（unknownKey 丢弃；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；非法 digest → `MF_BAD_DIGEST`；>8KiB → `MF_INVALID_ENTRY`；禁止键 → context code；治理 HTTP 与 node 同码） | 治理与节点同口径；负向不落会话行/不授权 | **NOT RUN** |
| E-06b | 已安装包离线内存自检（§2.5 W-2b） | `ITEM117_LOCAL_CHECK_OK` | **NOT RUN** |
| E-07 | MARKET 关闭下的 Session/Manifest 行为 | 仅只读；未授权不发起写请求/不造夹具；如需验证拒绝行为需另行授权 | **NOT RUN**（默认无写请求） |
| E-08 | 真实 mTLS/外部 RIT 受控证明（按窗口可得范围）：CA/证书链、mTLS 终止路径（Caddy 或直连）、`X-Client-Cert-Fingerprint` 映射、RIT 签发/TTL/续期/撤销（如可安全复现）；节点本机日志/只读状态脱敏 | 真实连接与 RIT 正常；不含 token/私钥/nonce/签名原值；外部独立 RIT 节点/证书属 item 182 | **NOT RUN** |
| E-09 | 真实引擎 RAGFlow/ContextForge 回显（Owner/环境 owner 提供入口/凭据/可用性并授权；A/C 无入口/凭据/可用性信息） | 真实引擎回显或如实 NOT RUN（不阻断节点升级/回显验证）；不以 mock 替代 | **NOT RUN** |
| E-10 | 回滚就绪/回滚记录/清理记录（备份 sha、回滚点、如触发则 `ROLLBACK_RESULT`；如另批测试对象窗口则含清理结果与残留记录） | 回滚点/备份保留；失败即回滚；清理可追溯 | **NOT RUN** |
| E-11 | 脱敏扫描与封存（证据目录 ACL、SHA256SUMS；无 token/私钥/nonce/签名原值/`resident.env` 全文/Authorization） | 敏感命中 0；A/C 见证 | **NOT RUN** |
| E-12 | A/C 只读见证与 M4-B3 对账：见证记录（窗口时间、参与人 manager agent 2 + 必要时一名只读复核 worker、命令、输出摘要、版本 hash）；逐项 PASS/FAIL/NOT RUN；关联 M4-B3 边界 | A/C 独立复核记录，不改证据、不代签 | **NOT RUN** |
| E-13 | 前置阻塞解除记录（`context.provider.v1` 能力声明修复/或 Owner/A/C 决定保持 NOT RUN；测试 Session/C-A 授权） | 明确记录 | **NOT RUN** |
| E-14 | 可复跑命令与输出摘要（逐项证据附实际命令、退出码/输出摘要、脱敏后原始文件路径或归档位置） | 每条 PASS/FAIL/NOT RUN 可复核/可复跑 | **NOT RUN** |
| E-15 | Owner 授权/变更批准/回滚/清理记录（窗口授权与范围、变更批准、回滚/清理决定与执行记录；如另批测试对象窗口，附清理/残留清单） | 完整、可追溯、与证据一致 | **NOT RUN** |

> 既有隔离证据（不属于本窗口执行，仅供对照）：PR #171 `15 PASS / 0 FAIL / 7 NOT RUN`；PR #175 A/C 互核 PASS。**不得将它们改写为本窗口生产的 PASS**。

### 5.2 脱敏与封存要求

1. **禁止进入证据/聊天/仓库**：JWT/SSH/sudo/DB/API Key/token、客户端/CA 私钥内容、证书私钥、`resident.env`/`config.env` 全文、`Authorization` 头、真实 nonce 原值、签名原值、完整证书 PEM、真实用户凭证。
2. **可记录**：sha256/文件指纹、证书指纹（脱敏前缀或明确允许时）、HTTP 状态码、错误码/原因码、`requestId`/`sessionId`/`manifestDigest`（如非敏感，按既有文档口径）、时间戳、任务/进程状态、日志匹配行（已确认不含秘密）。
3. **日志裁剪**：只保留匹配行/脱敏片段；输出前对 token/密钥/Authorization 关键词做扫描，命中即剔除并重做。
4. **目录与权限**：节点证据目录限制为 `Administrators` + `SYSTEM`（或 Owner/A/C 认可的等价收紧 ACL）；生成 `SHA256SUMS.txt`；治理面证据目录沿用 `700 root:root` / 文件 `600`（如需落盘）。
5. **A/C 见证**：A/C 只读核对证据完整性、时间线、脱敏结果与状态判定；记录窗口时间、参与人（manager agent 2 + 必要时一名只读复核 worker）、命令、输出摘要、版本 hash（E-12）；不代签、不改证据。
6. **状态口径**：每项只记 **PASS / FAIL / NOT RUN**；未执行/不可用/未授权 = **NOT RUN**；不得用“无异常”替代未执行项，不得把部分成功写成 PASS。

## 6. 待确认项（A/C / RUN / Owner）

| # | 待确认项 | 责任方 | 阻塞/影响 |
|---|---|---|---|
| 1 | **Owner 最终确认可排窗口与授权**：A/C 建议 **12-26 下午 CST 14:00–18:00** 或 **12-29 上午 CST 09:00–12:00**（A/C 参与人：manager agent 2 + 必要时一名只读复核 worker，只读见证并记录）；最终窗口 ID/时间/时长、范围（仅 `node.win.1` 包升级+回显验证；真实引擎为可选附加，未提供 NOT RUN 不阻断）、B/ops 执行人、回滚负责人、停止条件由 Owner 最终确认；**A/C 建议窗口不是授权** | Owner（A/C 见证确认） | 未授权不得执行任何步骤（全部 NOT RUN） |
| 2 | **目标包/commit 口径**：钉住 `4311dd9a2e06a1160b6101c082eb2fc61c4391f0` 还是最新主线 `12212f924cf94ae8ca7bc26e6a561f3d60bea2c4`（两者 `node-agent` 子树相同）；是否需构建制品（**是**，当前未构建）；候选包版本（如 `1.0.0-p1-26-item117`）与包哈希（构建后回填）；是否另行把 `node-agent/package.json` 升版本（产品 PR，不在本文） | Owner/A/C/B | 影响包身份、构建与证据；当前 NOT RUN |
| 3 | **`context.provider.v1` 能力声明阻塞（重点）**：目标主线 `NODE_CAPABILITIES` 不含该能力，治理面会裁掉 CONTEXT；item 201 正在做小 PR/提案（dispatch `ctx_0b008f42a5a2`）。需明确：①升级包包含 item 201 合入后的主线 commit（届时核定新 commit SHA/重新构建/包哈希更新），还是②由节点注册/配置声明（当前源码为硬编码常量、未发现 env/config 覆盖路径，需明确机制与授权；直接改生产 DB 不在本窗口边界内）；否则真实生产 CONTEXT 回显保持 BLOCKED/NOT RUN | Owner/A/C + B（如另开 PR/构建） | **真实生产 CONTEXT 回显的必要前提**；不解决则 E-05/E-06 生产端只能 NOT RUN |
| 4 | **测试 Session/Manifest/Lease 与 C-A/MARKET**：E-01 仅 human SSO，需要 ACTIVE Grant/Release/ReleaseManifest、岗位投影、资源归属/attestation、最小 Release/Context provider 等对象（详见 §2.6 最小范围）；创建需生产 DB 写入与 MARKET 写口/C-A 窗口；是否另行授权 C-A/MARKET 类窗口（含清理/回滚方案），还是本窗口只做节点升级+离线/只读验证（Session/Manifest 端到端 NOT RUN） | Owner/A/C/RUN | 决定 E-05/E-06/E-07 能否执行；默认 NOT RUN；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 不放开 |
| 5 | **真实引擎可用性**：A/C 无入口/凭据/可用性信息，需 Owner/环境 owner 安全渠道提供（不入库/不进聊天）；RAGFlow 端点/SecretRef/dataset/indexBuild/context provider 资产版本/评估运行（`evaluationRunId`/`verificationDigest` 来源）是否可用；是否需要变更/重启治理面 env（属窗口外变更，需扩大授权）；ContextForge 当前未实现远端（NOT RUN）是否接受；窗口前未提供/不可用 → 真实引擎项 NOT RUN、不阻断节点升级/回显验证 | Owner/环境 owner + A/C/RUN | 不可用/未授权 → E-09 NOT RUN；不得用 mock 替代；不阻断节点升级/受控回显验证 |
| 6 | **M4-B3 对账口径/RUN 交付物**：本窗口只覆盖 node-agent 会话协议 CONTEXT 回显与节点升级；是否还需 DSH 真实激活/PEP 真机证据、Manifest 验签/DSH 装载/TaskRun 回溯的 Joint Gate 对账（哪些由 RUN/A/C 提供） | A/C/RUN/Owner | 明确本窗口在 M4-B3 中的边界；不把本窗口当作 M4 退出 |
| 7 | **只读见证与数据访问方式**：A/C 只读查看节点健康/证据与治理面只读状态（`last_seen`/attestation/Manifest/Ready 证据）的渠道；是否允许 B/ops 执行只读 SELECT 并脱敏归档 | Owner/A/C | 影响证据完整性与见证方式 |
| 8 | **回滚点确认**：备份目录/ACL、旧包 `p1-25-b1` 保留位置与 sha、回滚负责人、是否需要在非生产环境预演回滚步骤（本窗口前可做只读核对/演练另批） | Owner/B/A/C | 影响回滚就绪 |
| 9 | **现网只读复核（P0）**：文档记录节点包为 `1.0.0-p1-25-b1`；如窗口前只读发现现状不同（已被变更/包不同/配置键缺失），需更新计划并重新报批 | B/ops + A/C 见证 | 任一不符 → S0 停止 |
| 10 | **窗口内运行态写入告知**：resident 启动会按既有设计签发短期 enrollment token、心跳与 attestation 续期（非业务写入）；A/C/Owner 确认接受并在证据中写明 | Owner/A/C | 避免把既有运行态写入误判为违规；不进行任何人为 SQL 写 |
| 11 | **草稿审阅与排期**：A/C 在本 DRAFT 发出后只读审阅；Owner 确认授权窗口后再排执行；审阅意见/修改回填本文并更新 PR | A/C/Owner/B | 审阅/授权前不执行；PR 保持 DRAFT，不自行合并 |

## 7. 明确不声称

1. **不声称 M4 PASS**：M4 仍 **NOT PASS**；M4 退出前 item 182 真实外部 LAB 为硬前置；本文件不构成 M4 退出证据。
2. **不声称准入转正**：准入保持 **CONDITIONALLY ADMITTED**；不称正式/无条件准入。
3. **不声称 item 182 已验证**：item 182 保持 **NOT RUN / 残余**；本窗口独立于 item 182，不触碰其隔离栈、不关闭/不降级 item 182。
4. **不声称生产节点已升级、不声称真实引擎已验证**：本文件所有执行步骤与验收项当前均为 **NOT RUN**；窗口执行后也只按实际证据逐项记 PASS/FAIL/NOT RUN。
5. **不声称真实 mTLS/外部 RIT/QMS/ERP 已验证**：外部 RIT 节点/证书与外部 QMS/ERP 属 item 182；本窗口即使执行，也只记录节点本机既有真实 mTLS/RIT 运行事实（如采集），不冒充外部 LAB 验收。
6. **不声称隔离 LAB 等于生产验收**：PR #171 的 15 PASS / 0 FAIL / 7 NOT RUN 与 PR #175 A/C 互核 PASS 仅证明隔离 LAB 的 CONTEXT metadata 行为；其中 node 身份为本地代理指纹头替身、引擎为夹具，真实 mTLS/真实引擎/生产节点均 NOT RUN。
7. **不改变门禁/开关**：`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset、不写生产 DB、不改 schema/迁移、不重开 window1、不部署/重启治理面容器。
8. **本文为 DRAFT**：供 A/C 审阅与 Owner 授权窗口使用；A/C 建议的 12-26/12-29 窗口不是授权；未经 Owner 明确授权不执行任何生产操作；未执行项一律 **NOT RUN**。

## 附录：参考文档与源码位置（只读核对）

- 交接与门禁：`docs/ops/handover-20261225.md`、`docs/ops/handover-signoff-20261225.md`、`docs/ops/admission-baseline-20261225.md`、`docs/ops/m4-kickoff-plan-20261225.md`
- item 117：`docs/ops/item117-context-node-metadata-20261225.md`、`docs/ops/item117-m4-b3-evidence-20261225.md`、`docs/ops/item117-m4-b3-crosscheck-20261225.md`、`docs/ops/item117-m4-b3-ac-lab-20261225.md`
- item 182（独立，不在本窗口）：`docs/ops/item182-external-lab-plan-20261225.md`
- 节点包/部署/回滚先例：`docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-task-0010-knowledge-entry-support.md`、`docs/ops/node-task-0011-build-content-digest-v2.md`、`docs/ops/node-task-0008-machine-resident-config.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/node-token-hygiene.md`
- 真实引擎：`docs/ops/p1-13-ragflow-remote-runbook.md`、`docs/ops/p1-4-context-provider-runbook.md`、`docs/ops/p1-5-manifest-knowledge-context-runbook.md`、`docs/contracts/phase2-p1-context-implementation-notes.md`、`docs/adr/0019-context-provider-vs-context-forge.md`
- 源码核对点：`node-agent/session-protocol.mjs`（CONTEXT 白名单/校验/错误码）、`node-agent/session-loader.mjs`（REFERENCE 登记、`materialized=false`）、`node-agent/node-agent.mjs:218`（`NODE_CAPABILITIES`）、`node-agent/resident.mjs` + `node-agent/stop-resident.mjs`（监督与停止）、`node-agent/transport.mjs`（mTLS 配置）、`node-agent/rit.mjs`（RIT 配置/状态）、`governance/src/delivery/capabilities.ts`（capability gate）、`governance/src/delivery/session-manifest.ts`（CONTEXT metadata 校验）、`governance/src/delivery/session-api.ts`（E-01 human-only/资源门禁）、`governance/src/delivery/session-store.ts`（会话创建）、`governance/src/context/context-ragflow-provider.ts`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-reference-closure.ts`、`governance/src/delivery/knowledge-context-entry.ts`
- 打包/校验：`deploy/pkg/build-node-pkg.mjs`、`deploy/pkg/verify-node-pkg.mjs`
