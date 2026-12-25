# item 117 / M4-B3：生产节点 `node.win.1` 单独升级 + 真实引擎回显窗口 — 最小变更清单与回滚 runbook（DRAFT）

- 状态：**DRAFT / Owner E-00 书面授权已获（2026-12-25 event e2500；窗口 12-26 14:00–18:00 CST）/ 未执行 / 执行项 E-01..E-16 仍全部 NOT RUN（仅 E-02 隔离冻结证据 PASS）/ 不合并**
- 任务：Orca **item 190**（item 117 M4 节点联调的 B 侧最小变更清单 + 回滚 runbook）
- 性质：**docs-only 起草**；本 PR 不改产品代码/迁移/开关/配置，**不连接生产、不执行部署/重启/SSH 写操作、不写生产 DB、不打开 MARKET**；Owner 已于 **2026-12-25** 书面授权 **E-00**（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`；窗口 **12-26 14:00–18:00 CST**；event `e2500`；见 §8）；**E-00 仅为执行授权记录，本 PR 当前未执行任何生产操作**；目标包冻结证据已写入 §2.3（隔离构建，未部署/未发布）；全部生产执行步骤当前仍 **NOT RUN**
- 角色：**B/ops** 执行与回滚负责（按 §4.4 失败判定/5-10-15 分钟时限/停止范围/证据保留）；**A/C** 只读见证与 M4-B3 对账（E-12/E-14；manager agent 2 + 必要时一名只读复核 worker）；**Owner** 已书面授权 E-00；真实引擎（RAGFlow/ContextForge）入口/凭据由**环境 owner 通过安全渠道窗口前交付（A/C 无凭据）**，未交付/不可用即 NOT RUN、不阻断；回滚负责人为 B/ops（Owner 已在 E-00 授权记录中确认）
- 关系：本窗口独立于 **item 182 外部 QMS/ERP/RIT 联合 LAB**（`docs/ops/item182-external-lab-plan-20261225.md`），**不触碰 item 182 隔离栈**，不把本窗口结果当作 item 182 证据
- 关系（补充引用）：**item 191**（item 182 外部 LAB / MARKET·M4 硬前置，独立于本窗口）；**PR #168**（已合并基线 merge `bdbc95793c52b16835eb03fcee88417a2fabf09f`；M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`，A/C 终核 PASS WITH OBSERVATIONS，DRAFT 基线，不称 M4 PASS）；**PR #178**（已合并 `ed05033a66843f471a412734c3a085280289a6af`；item 201 `context.provider.v1` 心跳能力声明）
- 仓库基线：目标冻结 commit = **`ed05033a66843f471a412734c3a085280289a6af`**（PR #178 merge，2026-12-25T07:17:22Z）；核对时 `origin/feat/eaagp001-ontology-skill` tip = `e035c6aad04b5fbd4ad69d19f3b96d24cab2628c`（PR #176 仅 docs drill 合并，晚于 `ed05033`）；`node-agent` 子树在 `ed05033` 与 `e035c6a` 相同（`65ebbed47513b3e7f319f9be37cae640523f2f45`），且包含 PR #164 `96f2df1`、PR #166 `4311dd9`、PR #178 三能力声明。**`4311dd9`/`12212f9`/`25375c6` 仅作历史核对，不作为可执行目标包输入**。（A/C 本轮告知：当前 origin tip 已推进至 `6182282f6d67785b00d245ffb7491a295467acab`（PR #179，2026-12-25T07:46:48Z），`node-agent` 子树 `39a3d36e51b678875936b693915e401d53d073cd`（含 deploy 导出 1 行 + 2 测试文件）；**本窗口目标仍冻结 `ed05033`，不随 tip 变更**）
- 既有证据：隔离 LAB PR #171（merge `822ff75f54c89a5f219e75298c516a2eb9ddc91f`）**15 PASS / 0 FAIL / 7 NOT RUN**；A/C 逐项互核 PR #175（@`70faca0`，merge `12212f9`）**PASS**。以上仅为**隔离 LAB** 证据，不代表生产节点/真实引擎已验证
- A/C 评审意见已并入本 DRAFT：`msg_2581d0ece030`（第一轮要点）+ `msg_80b6ec240b10`（f177rev/f177sup：B1-B4 与高优先补项）+ `msg_d0de87905146`（E-12 见证渠道/脱敏模板确认；PR #168 合并 `bdbc957`）+ `msg_1fef328fc3bb`（PR #178 合并 `ed05033` 与目标包冻结要求）+ `msg_b54c45502605`（Owner E-00 书面授权 event `e2500`；写入 §8）。A/C 已对 `@cd7d15c` 按行复核 **PASS**（blocking 全部关闭）；4 项非阻断更正已落实；**目标包冻结已完成并写入 §2.3**；**Owner E-00 已获（仅授权记录，不等于执行）**；**全部执行项仍 DRAFT/NOT RUN，未执行、不合并**
- **E-00 授权记录（已获）**：Owner 于 **2026-12-25** 在 Orca item 190 书面选择「书面授权执行（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`）」（event `e2500`）；窗口 **12-26 14:00–18:00 CST**；范围/角色/冻结确认/停止回滚/联系渠道/真实引擎（窗口前交付）见 **§8**；**E-00 不改变执行项 E-01..E-16 仍全部 NOT RUN（仅 E-02 隔离冻结证据 PASS），不表示已执行、不称 M4 PASS/准入**
- **明确不声称**：不称 M4 PASS、不称准入转正、不称 item 182 已验证、不称生产节点已升级、不称真实引擎/mTLS/外部 RIT 已完成（详见 §7）

## 0. 关键事实核对（只读；生产侧为文档既有记录，本任务未复核）

| 项 | 核实到的事实 | 来源/边界 |
|---|---|---|
| PR #164 合并提交 | `96f2df1e9255bec294058166f5490fdac75a71df`（Merge PR #164，2026-12-25T03:24:04Z）；其提交 `8e6f339ded3bf1d59b3838223d28860dca64227c` 修改 `node-agent/session-protocol.mjs` 与 `node-agent/test/knowledge-reference.test.mjs`（另含 item 161/164 治理改动） | `git show 96f2df1` / `git show 8e6f339`（仓库只读核对） |
| PR #166 合并提交 | `4311dd9a2e06a1160b6101c082eb2fc61c4391f0`（Merge PR #166，2026-12-25T04:49:39Z）；其提交 `cd4ee0ea39858015d957678b80b7efc05fa741b7` 将空/空白 `evaluationRunId` 统一为 `MF_INVALID_CONTEXT_ENTRY`，并补 M4 启动计划与 item 182 外部 LAB 计划 | 同上 |
| 主线包含关系 | `96f2df1`、`4311dd9`、`bdbc957`、`ed05033` 均为当前主线祖先（核对时 tip `e035c6a`；冻结目标 `ed05033`）；`node-agent/session-protocol.mjs` 含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及 `MF_INVALID_CONTEXT_ENTRY` / `MF_BAD_DIGEST` 校验；`node-agent/node-agent.mjs` 含三能力声明 `ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1` | 源码只读核对（`git fetch` 后核对 tip、冻结 commit 与 `node-agent` 子树 `65ebbed…`） |
| 生产 `node.win.1` 文档既有现状（**待窗口前只读复核**） | 节点包 **`1.0.0-p1-25-b1`**（zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`，207,318 B，自 `00dc6248a4fbf95118be20725e2688b982a9b3e0` 构建；包内 `node-agent/package.json` 仍标 `1.0.0-p1-24`，属既有标注差异）；`SESSION_PENDING_ROUTE=nodes`；`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；安装根 `C:\eaagp\node-agent`、bundle 根 `C:\eaagp\bundles` | `docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/handoff-to-ac-manager-20261212.md`。**本次未连接生产；窗口前必须按 §2.1 只读复核** |
| 生产治理面既有基线（文档记录） | 镜像 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81c…`；migrations 88（v82）；health 200；`MARKET_*` 关闭/absent；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；节点 epoch=2；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0 | `docs/ops/handover-20261225.md`、`docs/ops/admission-baseline-20261225.md`（交接时只读基线；窗口前复核） |
| 治理面 CONTEXT 契约现状 | 生产镜像基线 `407bc56` 的 `governance/src/delivery/session-manifest.ts` 已包含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及校验；本窗口**不需要部署/重启治理面** | `git grep 407bc56 -- governance/src/delivery/session-manifest.ts` |
| item 117 代码现状 | `node-agent/session-protocol.mjs` CONTEXT 白名单含 `verificationDigest`、`evaluationRunId`；非法 digest → `MF_BAD_DIGEST`；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；未知键仍丢弃；`materialized=false` / `registered=true` / 不落正文语义未变；隔离单测 37/37 PASS | 源码 + `docs/ops/item117-context-node-metadata-20261225.md` |
| 目标包相对现网包的产品差异 | 从 `00dc6248a4fbf95118be20725e2688b982a9b3e0`（p1-25-b1）到冻结目标 `ed05033` 的 `node-agent/` 变更（16 文件，`bundles/` 无差异）：`node-agent.mjs`、`session-client.mjs`、`session-protocol.mjs`、`session-ready.mjs`、`README.md` + 测试；含 R4-01 E-02 外层副本一致性加固、ONTOLOGY artifact digest 辅助、item 117 CONTEXT metadata 与错误码统一、**PR #178 三能力声明（含 `context.provider.v1`）** | `git diff --stat 00dc624 ed05033 -- node-agent bundles`（16 files changed，1435 insertions/136 deletions） |
| 目标包冻结（2026-12-25 隔离构建） | 目标 commit **`ed05033a66843f471a412734c3a085280289a6af`**（PR #178 merge，不是 `5efcb35`）；净源构建于隔离临时 detached worktree；包 `1.0.0-p1-26-item117`，zip sha256 `3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523`，212,006 B，72 文件（node-agent 32 + bundles 40）；`verify-node-pkg` **15/15 PASS**，`node --check` 5/5，受影响单测 **46/46 PASS**；详见 §2.3 | 冻结证据写入 PR #177；制品保存在本地隔离临时路径（未入库/未发布/未连接生产）；执行时不得变更目标包未经 A/C 复核/Owner 授权 |
| Owner E-00 书面授权（已获）与窗口 | **Owner 已书面授权 E-00**：2026-12-25 在 Orca item 190 选择「书面授权执行（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`）」（event `e2500`；详见 §8）；窗口 **12-26 14:00–18:00 CST**（原 12-29 未选/备用）；A/C 参与人：manager agent 2 + 必要时一名只读复核 worker。范围含 node.win.1 node-agent 升级+真实引擎回显验证；**不含 §2.6 最小生产测试 Session/Manifest/Lease（默认 NOT RUN，需另行单独书面授权）**、不含 RIT 生命周期变更/撤销、不写生产 DB/不改 schema、`MARKET_*` 关闭、`AUTHZ_PEP_MODE` 不放开 | Owner 授权记录已获（仅授权，不等于执行）；**当前未执行、执行项 E-01..E-16 仍 NOT RUN**；执行须在窗口内由 B/ops 执行、A/C 见证 |
| **能力声明（已合入并冻结）** | PR #178 已合并为 `ed05033a66843f471a412734c3a085280289a6af`，冻结目标包 `NODE_CAPABILITIES` = **`['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']`**（三能力），心跳 `POST /api/v1/nodes/:id/heartbeat` 应回显三能力；旧现网 p1-25-b1 仅两能力（`ontology.artifact.v1`、`knowledge.reference.v1`）。升级后若未上报 `context.provider.v1`，真机 CONTEXT 回显仍 **BLOCKED/NOT RUN** 且按失败/回滚处理；不采用节点注册/配置声明或改生产 DB 绕过 | `ed05033:node-agent/node-agent.mjs`（NODE_CAPABILITIES）、`governance/src/delivery/capabilities.ts`、`governance/src/delivery/session-manifest.ts`；PR #178 合并证据 |
| 真实引擎现状与 A/C 边界 | RAGFlow remote adapter 有配置口径（`RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL`、SecretRef、`RAGFLOW_PROVIDER_REF`），但 CONTEXT 真实引擎回显 **NOT RUN**；ContextForge 为可选 Adapter 占位，`CONTEXT_FORGE_ADAPTER_MODE` 默认 disabled，配置后仍返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络），**未实现远端**，本窗口不可验收。**A/C 无入口/凭据/可用性信息**；入口/凭据由**环境 owner 通过安全渠道提供**（不入库/不进聊天）；窗口前未提供或不可用 → 真实引擎项明确 **NOT RUN**，**不阻断节点升级/回显验证** | `docs/ops/p1-13-ragflow-remote-runbook.md`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-ragflow-provider.ts`、A/C 回复 `msg_2581d0ece030` 与后续 A/C 审阅 |
| 关联已合并基线 | PR #168 已合并 `bdbc95793c52b16835eb03fcee88417a2fabf09f`（M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`；A/C 终核 PASS WITH OBSERVATIONS；DRAFT 基线，不称 M4 PASS）；item 191（item 182 外部 LAB / MARKET·M4 硬前置，独立） | 主线 commit / 仓库文档；仅引用关系，不扩大本窗口范围 |

## 1. 范围与边界

### 1.1 在范围内（Owner E-00 已获；仅在 12-26 14:00–18:00 CST 窗口内由 B/ops 执行；当前 NOT RUN）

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
| Owner | 已于 **2026-12-25** 书面授权 **E-00**（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`；窗口 12-26 14:00–18:00 CST；event `e2500`；详见 §8）；确认真实引擎窗口前交付/测试夹具可用性；最终判定；**E-00 仅为授权记录，不等于已执行** |
| B/ops | 执行前只读基线、备份、替换、重启、只读验收、回滚；回传脱敏事实 |
| A/C | 只读见证；独立复核证据；M4-B3 逐项对账；不代签、不执行 |
| RUN | 确认 M4-B3 对账口径与是否需要 DSH 真实激活证据（本窗口默认不含 DSH 真实激活/PEP 真机） |

## 2. 最小变更清单（Owner E-00 已获；全部生产步骤仅在 12-26 14:00–18:00 CST 窗口内执行；当前 NOT RUN）

### 2.1 变更前只读基线（窗口前 P0；只读，不打印秘密值；当前 NOT RUN）

**目标**：在动任何文件前确认现网节点与文档基线一致；任一不符 → **S0 停止**，不开窗，重新报批。

只读核对（在 `node.win.1` 管理员 PowerShell；不修改节点程序/配置/DB、不重启，仅向证据目录写脱敏文本；**不打印 `resident.env`/`config.env` 的值**）：

```powershell
$ErrorActionPreference = 'Stop'
$E = 'C:\eaagp\evidence\item117-node-WINDOW'   # 窗口前把 WINDOW 替换为实际窗口标识并创建；仅存脱敏文本
$opsAccount = 'WINDOW-OPS-ACCOUNT'   # 窗口前填 B/ops 运行账户（DOMAIN\user）；证据目录与备份目录使用同一账户
if ($opsAccount -like 'WINDOW-*') { throw 'P0_OPS_ACCOUNT_NOT_SET' }
New-Item -ItemType Directory -Force $E | Out-Null
# 独立证据目录 ACL 收缩（与 §2.7/§5.2 配套）：禁用继承，仅 B/ops 账户可读写；校验无其他主体
icacls $E /inheritance:r /grant "${opsAccount}:(OI)(CI)F" | Out-Null
$extraEvidenceAcl = @((Get-Acl -LiteralPath $E).Access | Where-Object { $_.IdentityReference.Value -ne $opsAccount })
if ($extraEvidenceAcl.Count -gt 0) { throw "P0_EVIDENCE_ACL_EXTRA=$($extraEvidenceAcl.IdentityReference.Value -join ',')" }
(Get-Acl -LiteralPath $E).Access | Select-Object IdentityReference,FileSystemRights,IsInherited |
  Out-String | Tee-Object "$E\p0-evidence-acl.txt"

# 1) 计划任务/进程（只读）
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$tasks | Select-Object TaskName,State | Tee-Object "$E\p0-tasks.txt"
$tasks | ForEach-Object { ($_ | Select-Object TaskName,@{n='Action';e={$_.Actions.Execute + ' ' + $_.Actions.Arguments}},@{n='Trigger';e={($_.Triggers | ForEach-Object CimClass.CimClassName) -join ','}}) } |
  Format-List | Out-String | Tee-Object "$E\p0-task-detail.txt"
# 固化实测唯一活跃任务名（W-2/W-3 只使用该名称，不再用通配符猜任务名）
# 优先取 Running 的唯一任务（避免历史 MfgDshNodeAgentSystem 仍为 Ready 时误判）；无 Running 时才取 Ready 的唯一任务
$runningTasks = @($tasks | Where-Object { $_.State -eq 'Running' })
$readyTasks = @($tasks | Where-Object { $_.State -eq 'Ready' })
$activeTasks = if ($runningTasks.Count -ge 1) { $runningTasks } else { $readyTasks }
if ($activeTasks.Count -ne 1) { throw "P0_ACTIVE_TASK_COUNT running=$($runningTasks.Count) ready=$($readyTasks.Count)" }
$taskName = $activeTasks[0].TaskName
"TASK_NAME=$taskName" | Tee-Object "$E\p0-task-name.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CreationDate | Tee-Object "$E\p0-processes.txt"
"P0_NODE_SAMPLE_UTC=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')) TASK=$taskName running=$($runningTasks.Count) ready=$($readyTasks.Count)" | Tee-Object "$E\p0-summary.txt"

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

# 3) 节点包身份（只读；旧 p1-24 包 2026-11-30 构建于 9cdcdf0，早于 2026-12-08 加入 nodeSessions/pendingRoute，b1 标记匹配应为 0；p1-25-b1 与旧 p1-24 的 package.json 同为 1.0.0-p1-24；唯一判据为 p1-25-b1 MANIFEST 逐文件 sha/size）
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
"b1_markers=$b1 (期望 >0；旧 p1-24 构建早于 b1 标记引入，session-client 匹配应为 0；b1 标记仅作辅助，唯一判据为下方 p1-25-b1 MANIFEST 逐文件 sha/size 比对)" | Tee-Object -Append "$E\p0-file-sha256.txt"

# 3b) 与 p1-25-b1 MANIFEST 期望哈希逐文件比对（只读；任何一个不符 → S0 中止）
$expVersion = '1.0.0-p1-25-b1'
$expZipSha = 'da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb'
$expZipSize = 207318
$expPayloadDigest = 'sha256:8e97ac33eddc0bec8903765cc91ec15de906288127b7cbfc0aa5cc1b1611d385'
$expFileCount = 72   # 覆盖 node-agent/ 与 bundles/ 全部文件（含 bundles/ 完整清单）；逐一比对 sha256+size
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

**窗口前确认/创建脱敏证据主路径（由 B/ops 在开窗前执行；当前 NOT RUN）**：
仓库侧脱敏证据主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 在冻结基线 `ed05033`/`e035c6a` 尚不存在；窗口前由 B/ops 在证据归档分支/工作区创建并校验（该目录只放脱敏证据，原始未脱敏日志不进入、不提交未脱敏内容；如改用其他约定路径须 W-0 记录并经 A/C 确认）：

```powershell
# 在工作区/证据归档分支根目录执行（窗口前；当前 NOT RUN）
$repoEvidence = '.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence'
New-Item -ItemType Directory -Force $repoEvidence | Out-Null
if (-not (Test-Path -LiteralPath $repoEvidence -PathType Container)) { throw 'EVIDENCE_MAIN_DIR_MISSING' }
"EVIDENCE_MAIN_DIR=$repoEvidence CHECKED_UTC=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))"
```

治理面只读核对（由 Owner/ops 授权渠道，只读；当前 NOT RUN）：
- **升级前 health 采集记录/时间戳**：记录采样 UTC/CST 时间戳；`GET https://eaagp.lcetron.com:4433/healthz` → **200**；确认容器未重启/镜像未变（只读 `docker ps`/`docker inspect` 如授权）；采集结果写入 E-01/E-04（含采样时间、状态码、镜像/restart、节点心跳时间）；
- 节点心跳新鲜：`node.win.1` 的 `last_seen` 在近 1 分钟内，`enrollment_status='enrolled'`；`runtime_instance` 状态符合现状；`flt_dsh_resource`（`dshres.tenant-a.node.win.1.dsh.win.1`）`attestation_state=VALID`；
- `node.capabilities` 当前为 `["knowledge.reference.v1","ontology.artifact.v1"]`（顺序以实际为准）；
- `MARKET_*` absent（容器 env 与 `.env.prod` 只读核对）；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0；
- 无 RUNNING TaskRun（如有 → 停止，另行安排）。

**P0 判定**：
- 期望现网节点包为 **`1.0.0-p1-25-b1`**（zip sha `da353ff1…67ccb`，size 207,318 B，fileCount 72，`payloadDigest` `sha256:8e97ac33…1d385`）；P0 必须完成 §2.1 3b 的 **MANIFEST 逐文件期望哈希比对**（72/72 文件 sha256+size 全部匹配，覆盖 `node-agent/` 与 `bundles/` 完整文件清单），**`session-protocol.mjs`/`node-agent.mjs` 等文件 hash 与 manifest 不一致、或旧 p1-24 混入（旧 p1-24 构建早于 b1 标记引入，session-client 匹配为 0，但 `package.json` 同为 `1.0.0-p1-24`；唯一判据是 MANIFEST 逐文件 sha/size）→ S0 中止**，不更新/不替换、重新报批。**不能用 `package.json` 版本或 b1 标记区分新旧包**（R-4 回滚身份同样如此）。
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
| 能力声明（升级前/后） | 升级前现网 `p1-25-b1`：`["knowledge.reference.v1","ontology.artifact.v1"]`（旧两能力，**不含 `context.provider.v1`**）；升级后目标包（冻结 `ed05033`）：三能力 `ontology.artifact.v1` / `knowledge.reference.v1` / `context.provider.v1`，心跳应回显三能力 | P0 只读确认旧两能力；升级后只读确认心跳 `node.capabilities` 含三能力（缺 `context.provider.v1` 即判失败/回滚）；见 §0、§2.3、§3.1、§6 #3 |
| 旧配置备份与恢复点 | 窗口前备份到 `C:\eaagp\backups\item117-node-<stamp>\`（含 `node-agent/`、`bundles/`、`config.env`、`resident.env` 及 sha256；备份目录 ACL 默认**仅 B/ops 账户可读写**，见 W-2；如需 SYSTEM 访问须窗口前 A/C 确认并记录）；回滚点 `RBK-ITEM117-NODE-<stamp>`（§4.2/§4.3） | 窗口前只读确认备份父目录/空间；恢复时先还原程序文件并核对配置 sha；**仅当配置 sha 异常（≠停前值）时**走 §4.3 配置异常恢复分支从备份还原并复核 |

### 2.3 目标 node-agent 包冻结记录（**已冻结；隔离构建；当前 NOT RUN / 未发布/未部署**）

> **冻结结论（2026-12-25，按 A/C `msg_1fef328fc3bb`）**：目标包取 **PR #178 合入后的主线 merge commit `ed05033a66843f471a412734c3a085280289a6af`**（不是分支 head `5efcb35`；其父为 `bdbc957` 与 `5efcb35`，含 #178 三能力声明与 #164 metadata 白名单 `96f2df1` 祖先）。已在**隔离临时目录的净源 detached worktree** 构建/校验；未连接生产/未使用生产凭据/未发布静态目录；**冻结记录随 PR #177 与 Owner 授权请求（E-00）提交；执行时不得变更目标包未经 A/C 复核/Owner 授权**。

| 冻结项 | 冻结值 / 证据 |
|---|---|
| 目标主线 commit SHA | **`ed05033a66843f471a412734c3a085280289a6af`**（Merge PR #178，2026-12-25T07:17:22Z；父 `bdbc95793c52b16835eb03fcee88417a2fabf09f` + `5efcb350e7cf3d5d00bb26ff07f00887fc21c924`）。核对时 `origin/feat/eaagp001-ontology-skill` tip = `e035c6aad04b5fbd4ad69d19f3b96d24cab2628c`（PR #176 仅 docs drill，晚于 `ed05033`）；`node-agent` 子树在 `ed05033` 与 `e035c6a` 相同（`65ebbed47513b3e7f319f9be37cae640523f2f45`）。**不是 `5efcb35`** |
| 净源构建/制品来源 | 隔离临时目录 `C:\Users\刘国良\AppData\Local\Temp\item117-freeze-ed05033` 下 `git worktree add --detach <isolated-temp>\src ed05033a66843f471a412734c3a085280289a6af` 净源快照（构建后已移除 worktree 元数据与源码目录，保留制品/日志）；使用仓库既有构建器 `deploy/pkg/build-node-pkg.mjs`；未连接生产/10.0.6.185、未读取任何生产私钥/凭据；未将制品/二进制提交入库 |
| 目标包版本/文件名 | **`1.0.0-p1-26-item117`**；`eaagp-node-pkg-1.0.0-p1-26-item117.zip`；同目录 `eaagp-node-pkg-1.0.0-p1-26-item117.manifest.json` 与 `.sha256`。包内 `node-agent/package.json` / `components.nodeAgent.version` 仍为 `1.0.0-p1-24`（已知标注差异，**不能单独作身份判据**） |
| zip SHA256 / 大小 / 文件数 | zip sha256 **`3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523`**；大小 **212,006 B**；`fileCount=72`（`node-agent/` 32 + `bundles/` 40）；`totalBytes=525,590`；`payloadDigest` **`sha256:5e4f42e82873701e8a67b512177911b6f3faa776220380e90bae61b83bc455f4`**；secret scan 0 findings；`.sha256` 内容与 zip 一致 |
| MANIFEST（兄弟/embedded） | 兄弟 `eaagp-node-pkg-1.0.0-p1-26-item117.manifest.json`：**14,023 B**，sha256 **`c29b81895d749c5d0942d2c8909ec7d5bf4565459f036d25b19ceefff865e0d5`**，`archive.sha256/size` 与 zip 一致，`fileCount=72`，version `1.0.0-p1-26-item117`；`files[]` 覆盖 `node-agent/` 32 + `bundles/` 40 完整清单；另行解包核对 `node-agent/` 与 `bundles/` 文件数一致 |
| 关键文件 SHA256（MANIFEST 记录） | `node-agent/node-agent.mjs` `5e2f95031a0486c89928f28c15a031cb3875cad8694191870d4b87e2f0b73b72`（128,700 B）；`node-agent/session-protocol.mjs` `61989dbff38c2461b50613f951ee8dffa02384668cfbf50e4a703994f6f3fee3`（32,010 B）；`node-agent/session-client.mjs` `d150bdfce34e944a1306c045f4761fda809568559b47e8c7b03416dffb6ea5a2`（21,054 B）；`node-agent/session-ready.mjs` `1e0f748cafd311805c60dde98d807a7ddea90fdf5606e95e019ae5acac22542e`（20,938 B）；`node-agent/resident.mjs` `3fb168863f6d9cf6bf5e234e326eb4abce896ee597ef3f42ad5d498031049274`（9,509 B） |
| 三能力声明/标记核对 | 冻结快照 `node-agent/node-agent.mjs`：`export const NODE_CAPABILITIES = Object.freeze(['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']);`（解包后 `context.provider.v1` 标记 2 处）；`session-protocol.mjs` item 117 标记 6 处；`session-client.mjs` B-1 标记 9 处；`bundles/` 相对现网无变化（以 MANIFEST 清单核对） |
| `node --check` | 5/5 exit 0：`node-agent.mjs`、`session-protocol.mjs`、`session-client.mjs`、`session-ready.mjs`、`resident.mjs` |
| 受影响单测 | 冻结快照执行 `node --test node-agent/test/knowledge-reference.test.mjs node-agent/test/session-manifest.test.mjs node-agent/test/session-ready.test.mjs node-agent/test/ontology-node-capabilities.test.mjs node-agent/test/ontology-compat.test.mjs` → **tests 46 / pass 46 / fail 0 / exit 0**（覆盖 item 117 metadata 回显/错误码与 item 201 三能力） |
| `verify-node-pkg` | `node deploy/pkg/verify-node-pkg.mjs <zip> --json` → **ok:true，15/15 PASS，exit 0**（含 `archive-readable`、`payload-digest`、`manifest-payload-digest`、`deterministic-archive`、`no-credential-files`、`no-secret-content` 0 findings、`sibling-manifest`/`sibling-manifest-payload`） |
| 全量 node-agent 观察（非冻结判据） | 同快照全量 `node --test --test-concurrency=1 test/*.test.mjs`：**332 tests / 329 pass / 3 fail**；3 fail 均为 `test/erp-mcp.e2e.test.mjs` 的 DSH e2e（`one or more listeners of event "sdk-preset/bound" failed`，环境/DSH 相关，非本次改动文件）；如实记录为观察，**受影响单测 46/46 与冻结校验 15/15 为冻结判据** |
| 可复跑命令（隔离临时目录；不连生产/凭据） | `git worktree add --detach <isolated-temp>\src ed05033a66843f471a412734c3a085280289a6af`；`Push-Location <isolated-temp>\src`；`node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-26-item117 --out-dir <isolated-temp>\dist --json`；`node deploy/pkg/verify-node-pkg.mjs <isolated-temp>\dist\eaagp-node-pkg-1.0.0-p1-26-item117.zip --json`；`foreach ($f in @('node-agent/node-agent.mjs','node-agent/session-protocol.mjs','node-agent/session-client.mjs','node-agent/session-ready.mjs','node-agent/resident.mjs')) { node --check $f }`；`node --test node-agent/test/knowledge-reference.test.mjs node-agent/test/session-manifest.test.mjs node-agent/test/session-ready.test.mjs node-agent/test/ontology-node-capabilities.test.mjs node-agent/test/ontology-compat.test.mjs`；构建/校验输出存于 `<isolated-temp>\build.json.txt`、`verify.json.txt`、`targeted-tests.txt`、`full-node-agent-tests.txt` |
| 本地制品保留路径 | `C:\Users\刘国良\AppData\Local\Temp\item117-freeze-ed05033\dist\eaagp-node-pkg-1.0.0-p1-26-item117.zip`（及 `.manifest.json`/`.sha256`；构建/verify/测试日志在上级目录）；sha256 见上；**未入库/未发布**；交付窗口由 Owner/A/C 指定受控带外路径或经批准方式，W-1 按冻结值校验 |
| 交付/变更边界 | 未发布生产静态工具目录、未改产品代码/迁移/开关/凭据；执行时**不得变更目标包未经 A/C 复核/Owner 授权**；W-1 必须按上述冻结 commit/zip sha/size/fileCount/payloadDigest/标记/三能力校验，不符即 S0 停止 |

**冻结构建/校验输出摘要**（本地隔离临时目录 `C:\Users\刘国良\AppData\Local\Temp\item117-freeze-ed05033\`；原文 `build.json.txt`、`verify.json.txt`、`targeted-tests.txt`、`full-node-agent-tests.txt`）：

```text
build:  {"ok":true,"version":"1.0.0-p1-26-item117","zipSha256":"3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523","zipSize":212006,"manifest":"eaagp-node-pkg-1.0.0-p1-26-item117.manifest.json","fileCount":72,"totalBytes":525590,"payloadDigest":"sha256:5e4f42e82873701e8a67b512177911b6f3faa776220380e90bae61b83bc455f4","secretFindings":0}
verify: {"ok":true,"zipSha256":"3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523","zipSize":212006,"version":"1.0.0-p1-26-item117","fileCount":72,"checks":"15/15 PASS","final":"verify-node-pkg: PASS (exit 0)"}
node --check: 5/5 exit 0 (node-agent.mjs, session-protocol.mjs, session-client.mjs, session-ready.mjs, resident.mjs)
targeted tests: tests 46 / pass 46 / fail 0 / exit 0
full node-agent tests (observation only, not freeze criterion): tests 332 / pass 329 / fail 3 (test/erp-mcp.e2e.test.mjs, DSH e2e "sdk-preset/bound" listener errors; unrelated to item117/item201 changed files)
```

**执行前冻结检查清单（已冻结项 + 待确认项；全部满足才可进入 W-0；任一未满足 → S0 不开窗）**：
- [x] PR #178 已合并；冻结 commit = `ed05033a66843f471a412734c3a085280289a6af`（已确认 `origin/feat/eaagp001-ontology-skill` 含该 commit）。
- [x] 目标包由冻结 commit 净源构建；zip sha256/大小/文件数/`payloadDigest`/兄弟 manifest sha256 已回填 §2.3 与 E-02。
- [x] 冻结证据齐备：`verify-node-pkg` 15/15 PASS、secret scan 0 findings、`node --check` 5/5、受影响单测 46/46（全量 329/332 观察项已如实记录）。
- [x] 解包核对：`NODE_CAPABILITIES` 含 `ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1` 三能力；`session-protocol.mjs` 含 item 117 标记；`session-client.mjs` 含 B-1 标记；`package.json` 版本差异已注明。
- [x] **A/C 已对 `@cd7d15c` 按行复核 PASS**（3 项 blocking 与前次 B1-B4/高优先项全部关闭；冻结记录/本地冻结制品逐项核验一致；E-12/E-14 符合口径）；本轮 4 项非阻断更正 + E-00 记录待 A/C 按新 head 最终确认（非阻断）。
- [x] **Owner E-00 书面授权已获**：2026-12-25 event `e2500` 答「书面授权执行（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`）」；窗口 12-26 14:00–18:00 CST；范围/回滚负责人/冻结确认/停止条件/联系渠道/真实引擎窗口前交付见 §8；**E-00 仅授权记录，当前仍未执行（NOT RUN）**。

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
| 产品代码/能力声明 | 冻结目标 `ed05033` 已含 PR #178 三能力（`ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1`）与 item 117；现网旧包 `p1-25-b1` 仅两能力（不含 `context.provider.v1`） | **否（仅替换冻结目标包）** | 升级后心跳 `node.capabilities` 应回显三能力（缺 `context.provider.v1` 即失败/回滚；若冻结包未含则 CONTEXT 回显 BLOCKED/NOT RUN）；不夹带产品代码/DB 写；见 §0、§2.3、§3.1、§6 #3 |
| 治理面 env/schema/迁移/MARKET 开关 | `MARKET_*` absent；`AUTHZ_PEP_MODE` unset；migrations 88 | **否** | 本窗口零变更；不写 DB |

**结论（统一口径）**：本窗口预期 **零配置变更**（仅包替换 + 重启）；`config.env`/`resident.env` 应保持停前字节/摘要。若复制导致配置 sha 变化即触发失败回滚；回滚默认不覆盖配置，仅当配置 sha 与停前值不一致时进入 §4.3「配置异常恢复分支」从备份还原并核对回停前值；任何配置异常均记录并通知 A/C。

### 2.5 部署/替换与重启步骤（Owner E-00 已获；仅限 12-26 14:00–18:00 CST 窗口内执行；当前全部 NOT RUN）

> 前置：§2.1 P0 通过；Owner E-00 已获（2026-12-25 event `e2500`；§8）且窗口前检查完成（A/C 见证就绪、证据目录创建/ACL、交付路径确认）；目标包按 §2.3 冻结记录校验/取得（`ed05033`、zip sha `3eea…`、212,006 B、72 文件、`payloadDigest` `5e4f…`、verify 15/15、受影响单测 46/46）；回滚点/备份目录确认。**执行时不得变更目标包未经 A/C 复核/Owner 授权；当前 NOT RUN。**
> **W-0～W-5 应在同一管理员 PowerShell 会话按顺序执行**；冻结值已填；仅窗口 ID 与受控交付路径在开窗前按 E-00 填写（不得更改包内容/冻结值；本文件未执行）：
>
> ```powershell
> $version = '1.0.0-p1-26-item117'
> $zipSha  = '3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523'
> $size    = 212006
> $payloadDigest = 'sha256:5e4f42e82873701e8a67b512177911b6f3faa776220380e90bae61b83bc455f4'
> $pkgSource = 'WINDOW-CONTROLLED-DELIVERY-PATH'   # 开窗前按 E-00 填受控带外路径（或经 Owner 授权的发布 URL）；不得改写包内容
> $E       = 'C:\eaagp\evidence\item117-node-WINDOW'  # 把 WINDOW 替换为实际窗口标识
> $pkgDir  = "C:\eaagp\nodepkg-$version"
> if ($version -ne '1.0.0-p1-26-item117' -or $zipSha -ne '3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523' -or $size -ne 212006) { throw 'FROZEN_PACKAGE_PARAMS_MISMATCH' }
> if ($pkgSource -like 'WINDOW-*' -or $E -like '*WINDOW*') { throw 'WINDOW_DELIVERY_PARAMS_NOT_SET' }
> ```

**W-0 开窗确认（只读 + 记录）**
1. 仅可在 **12-26 14:00–18:00 CST** 窗口内执行；记录窗口 ID、UTC/本地时间、B/ops 执行人、A/C 见证人、回滚负责人；核对 **Owner E-00 书面授权记录**（2026-12-25 event `e2500`；见 §8）的范围/回滚负责人/冻结目标包 `ed05033` 记录确认/停止条件/交付路径；确认仓库侧脱敏证据主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 已由 B/ops 窗口前创建并校验（§2.1）且节点证据目录 `$E` ACL 仅 B/ops；确认 `MARKET_*` 保持 absent、`AUTHZ_PEP_MODE` unset、无 RUNNING TaskRun、治理面 healthz 200 并记录时间戳。
2. 停止条件确认：任一 P0 不符、意外生产变更、窗口外变更 → **S0 停止**。

**W-1 下载/解包目标包（不覆盖现网）**
```powershell
$zipName = "eaagp-node-pkg-$version.zip"
$zip = Join-Path $E $zipName
if ($pkgSource -match '^https?://') {
  Invoke-WebRequest -UseBasicParsing -Uri $pkgSource -OutFile $zip
} else {
  if (-not (Test-Path -LiteralPath $pkgSource)) { throw 'W1_SOURCE_MISSING' }
  Copy-Item -LiteralPath $pkgSource -Destination $zip -Force
}
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($sha -ne $zipSha) { throw "W1_SHA_MISMATCH=$sha" }
if ((Get-Item $zip).Length -ne $size) { throw 'W1_SIZE_MISMATCH' }
if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
Expand-Archive -Path $zip -DestinationPath $pkgDir -Force
$m = Get-Content (Join-Path $pkgDir 'MANIFEST.json') -Raw | ConvertFrom-Json
if ($m.package.version -ne $version) { throw "W1_MANIFEST_VERSION=$($m.package.version)" }
if ([int]$m.fileCount -ne 72 -or $m.payloadDigest -ne $payloadDigest) { throw "W1_MANIFEST_IDENTITY_MISMATCH fileCount=$($m.fileCount) payload=$($m.payloadDigest)" }
$embedManifestPath = Join-Path $E "eaagp-node-pkg-$version.embedded-manifest.json"
Copy-Item -LiteralPath (Join-Path $pkgDir 'MANIFEST.json') -Destination $embedManifestPath -Force
"EMBEDDED_MANIFEST_SHA256=$((Get-FileHash -LiteralPath $embedManifestPath -Algorithm SHA256).Hash.ToLower())" | Tee-Object "$E\w1-manifest-sha.txt"
# 冻结关键文件 hash 核对（W-1 按冻结记录校验，不一致即 S0）
$expectedKeyHashes = @{
  'node-agent/node-agent.mjs' = '5e2f95031a0486c89928f28c15a031cb3875cad8694191870d4b87e2f0b73b72'
  'node-agent/session-protocol.mjs' = '61989dbff38c2461b50613f951ee8dffa02384668cfbf50e4a703994f6f3fee3'
  'node-agent/session-client.mjs' = 'd150bdfce34e944a1306c045f4761fda809568559b47e8c7b03416dffb6ea5a2'
  'node-agent/session-ready.mjs' = '1e0f748cafd311805c60dde98d807a7ddea90fdf5606e95e019ae5acac22542e'
  'node-agent/resident.mjs' = '3fb168863f6d9cf6bf5e234e326eb4abce896ee597ef3f42ad5d498031049274'
}
foreach ($kv in $expectedKeyHashes.GetEnumerator()) {
  $p = Join-Path $pkgDir ($kv.Key -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { throw "W1_KEY_MISSING=$($kv.Key)" }
  if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() -ne $kv.Value) { throw "W1_KEY_HASH_MISMATCH=$($kv.Key)" }
}
$item117 = (Select-String -Path (Join-Path $pkgDir 'node-agent\session-protocol.mjs') -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
$b1 = (Select-String -Path (Join-Path $pkgDir 'node-agent\session-client.mjs') -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
$capOnt = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
$capKnow = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
$capCtx = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'context\.provider\.v1' | Measure-Object).Count
if ($item117 -lt 2 -or $b1 -lt 1 -or $capOnt -lt 1 -or $capKnow -lt 1 -or $capCtx -lt 1) {
  throw "W1_MARKERS item117=$item117 b1=$b1 caps=$capOnt/$capKnow/$capCtx"
}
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
$opsAccount = 'WINDOW-OPS-ACCOUNT'   # 窗口前填 B/ops 运行账户（DOMAIN\user）；用于备份目录 ACL；仅在开窗时填
if ($opsAccount -like 'WINDOW-*') { throw 'W2_OPS_ACCOUNT_NOT_SET' }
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
$capOnt = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
$capKnow = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
$capCtx = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
if ($capOnt -lt 1 -or $capKnow -lt 1 -or $capCtx -lt 1) { throw "W2_CAPABILITY_MARKERS ont=$capOnt know=$capKnow ctx=$capCtx" }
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

### 2.6 是否需在生产创建测试 Session/Manifest/Lease（A/C 倾向默认 NOT RUN；Owner 待决；当前 NOT RUN）

- **默认口径（A/C 倾向；Owner 待决）**：**本次节点窗口默认不创建、不发起 E-01 写探测**，不创建任何生产测试 Session / SessionManifest / Lease / Grant / Listing / Release，不做生产 DB 写入；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset。在此前提下真实节点 CONTEXT 端到端回显（§3.2 E-07）只能 **NOT RUN / BLOCKED**；节点升级本身、只读验收与已安装包离线自检可独立进行。
- **若必需**：须 **Owner 单独明确授权**（是否另批 C-A/MARKET 窗口由 Owner 决定），给出最小对象范围、操作者、清理/回滚方案与 MARKET 状态恢复方案；**未授权即 NOT RUN**，本节点窗口不发起任何 E-01 写请求/负向探测。
- **为什么需要额外授权**：E-01 仅接受 human SSO（mTLS 节点会 `403 HUMAN_ONLY`）；创建 Session 需已有 ACTIVE Grant（及其绑定的 Release/ACTIVE ReleaseManifest、岗位投影、资源归属/attestation、信任库等；如启用订阅检查还需满足订阅）；生产当前 ACTIVE Grant=0 / PUBLISHED Listing=0 / live Session=0，且 `MARKET_*` 关闭时 Listing/Grant/Application 写 API 返回 `403 FEATURE_DISABLED`。因此不调整现网开关/不写生产 DB 就无法产生新测试 Session。
- **若 Owner/A/C 要求生产端到端回显的最小对象范围（建议、待确认）**：
  1. 一个已绑定且 `PUBLISHED` 的 context provider 资产版本（`sourceKind` 按可用引擎/受控夹具；真实引擎不可用时不得把 mock 冒充真实引擎，仅可作为受控夹具并明确标注）；
  2. 一个含 CONTEXT Entry 的 Release/ReleaseManifest（ACTIVE），CONTEXT metadata 含 `verificationDigest`（`sha256:<64hex>`）与非空 `evaluationRunId`（由 context reference closure/评估运行产生），且节点能力声明满足 `context.provider.v1`（冻结目标 `ed05033` 已含三能力，升级后心跳应回显；见 §2.3、§3.1、§6 #3）；
  3. 最小范围 ACTIVE Grant（钉住上述 Release；主体含 human SSO 的 ACTIVE 岗位；`allowedCapabilities` 最小化）；必要时最小 Listing/订阅对象（按现场校验路径确认）；
  4. **操作者/批准人**：由 **Owner 指定并批准的 human SSO 用户**经 E-01 创建测试 Session/Manifest/Lease；B/ops 仅执行节点侧升级/回滚，不持 human SSO 身份代操作/代签；A/C 只读见证；操作者/批准人及权限范围须写入另批授权；随后节点 E-02/E-03 回显。
- **授权要求**：上述任一对象创建/开关调整均超出本节点窗口边界，须 **Owner 单独明确授权**（是否另批 C-A/MARKET 窗口由 Owner 决定）并在获批窗口执行；`AUTHZ_PEP_MODE` 不放开；不得用直接 SQL 写库绕过治理 API/审计；本节点窗口不夹带、不发起 E-01 写探测。
- **清理/回滚方案（随另批窗口一起确认）**：优先使用治理面授权 API 终止测试 Session/Lease、撤销/下线测试 Grant/Listing（若 API 提供）；不直接 SQL `DELETE` 绕过审计；保留审计与证据；如曾调整任何开关，**恢复 MARKET/环境状态为窗口前值**并核对 `.env.prod`/容器 env 与窗口前一致（如逐字节/摘要一致）；若 API 不支持清理，记录残留对象与原因并取得 Owner/A/C 书面接受；清理失败按回滚/停止事件记录。
- **当前状态**：**A/C 倾向默认 NOT RUN，Owner 待决**；本节点窗口默认 **NOT RUN**，不创建、不发起 E-01 写探测；本 DRAFT 不包含任何生产夹具创建/清理执行步骤。

### 2.7 清理/teardown 与保留策略（待 Owner/A/C 确认；当前 NOT RUN）

| 对象 | 位置/动作 | 保留/清理策略（决策） |
|---|---|---|
| 备份目录 `RBK-ITEM117-NODE-<stamp>` | `C:\eaagp\backups\item117-node-<stamp>\`（含 `node-agent/`、`bundles/`、`config.env`、`resident.env`；ACL 默认仅 B/ops 账户可读写，W-2 校验；如需 SYSTEM 访问须窗口前 A/C 确认并记录） | **默认保留**：至少保留至 A/C 复核完成且 Owner 书面确认关闭窗口；期间不删除、不改 ACL、不复制内容到证据/聊天/仓库；关闭后清理或长期保留由 Owner 书面决定并记录（清理前记录清单/sha 与见证） |
| 旧包 p1-25-b1 zip / 发布物 | 既有静态工具目录/本地基线（sha256 `da353ff1…67ccb`，207,318 B） | **不覆盖、不删除**；至少保留至 Owner/A/C 确认关闭窗口，作为回滚点 |
| 解包目录 `C:\eaagp\nodepkg-<frozen-version>` | 窗口内由 `Expand-Archive` 创建（W-1） | 验收通过且 Owner/A/C 确认后可清理；清理前记录路径与文件清单（不含任何配置/密钥内容）；回滚场景保留至回滚完成/确认；不得与备份目录混放 |
| 下载的目标 zip | `$E\eaagp-node-pkg-<frozen-version>.zip` | 保留至验收/回滚确认（复核来源，记录 sha256）；关闭后按 Owner/A/C 确认清理/归档并记录；不删除旧包 zip |
| 脱敏证据目录 `$E` | `C:\eaagp\evidence\item117-node-WINDOW` | 保留并收紧 ACL（**默认仅 B/ops 账户可读写**；P0 用 `icacls /inheritance:r` + `Get-Acl` 校验无其他主体；如需 Administrators/SYSTEM 仅只读或例外，须窗口前 A/C 确认并记录）；生成 `SHA256SUMS.txt`；仅放脱敏文本；原始日志/密钥配置不得进入；如日志脱敏校验失败，不写原文 |
| 临时脚本/临时文件 | 不落生产脚本；任何临时文件不得遗留生产目录或进入证据目录 | 关窗前清点；不遗留凭据副本 |

**清理执行原则**：清理动作仅在 Owner/A/C 确认后由 B/ops 执行并留证；**备份目录与旧包 p1-25-b1 不得在未获确认前清理**；清理前先记录对象清单/sha；清理结果写入 E-10/E-16；如回滚发生，先完成回滚与 E-RBACK 记录，再按同一策略处理临时目录。

**清理命令示例（仅在 Owner/A/C 确认后执行；当前 NOT RUN；先记录清单/sha，再决定是否删除）**：

```powershell
$E = 'C:\eaagp\evidence\item117-node-WINDOW'
$pkgDir = 'C:\eaagp\nodepkg-1.0.0-p1-26-item117'   # §2.3 冻结版本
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
| 节点包身份 | `1.0.0-p1-25-b1`；zip sha `da353ff1…67ccb`；MANIFEST 72/72 文件校验（含 `bundles/`）；`item117_markers=0`；旧两能力 | 冻结目标 `1.0.0-p1-26-item117`；zip sha `3eea21b2…19523`；212,006 B；72 文件；`MANIFEST.package.version=1.0.0-p1-26-item117`；关键文件 hash 与 MANIFEST 一致；`item117_markers≥2`；`b1_markers≥1`；三能力标记齐全；`config.env`/`resident.env` sha 不变 | P0/W-1/W-2 文本 | **NOT RUN** |
| 节点进程/任务 | 唯一活跃任务、resident+agent 进程存在 | 任务 Running；单实例（共享运行锁）；进程存在 | 任务/进程列表 | **NOT RUN** |
| RIT/mTLS 运行 | 日志含 RIT ready（不含 token）；心跳 200；无 `RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE` | 升级后同样正常；无 `401`/`403` 异常、无 `digest mismatch`、无 `MF_*` 装载错误 | 脱敏日志匹配行 | **NOT RUN** |
| 能力声明 | 旧两能力：`["knowledge.reference.v1","ontology.artifact.v1"]`（无 `context.provider.v1`） | **三能力 + 心跳回显**：升级后 `node.capabilities` 应含 `ontology.artifact.v1`、`knowledge.reference.v1`、`context.provider.v1`（顺序以治理面规范化排序为准）；心跳 `POST /api/v1/nodes/:id/heartbeat` 回显三能力；缺 `context.provider.v1` 即失败/回滚 | 只读查询/脱敏日志 | **NOT RUN** |
| attestation | `flt_dsh_resource` `attestation_state=VALID` | 持续续期、无 `SHR_ATTESTATION_INVALID` | 只读查询/脱敏日志 | **NOT RUN** |

> 节点无独立 HTTP `/healthz`；节点“health”以任务/进程 Running + 心跳新鲜 + 日志无错误 + 治理面只读状态共同判定，并如实记录依据。
> 升级后只读采集命令（任务/进程/版本/文件哈希/标记/脱敏日志）见 §5.3；采集结果写入 `post-*` 证据并纳入 E-04/E-14。

### 3.2 CONTEXT metadata 回显与错误码

**前提与阻塞（必须先满足，否则真实节点回显只能 NOT RUN）**：
1. **能力声明（已合入并冻结）**：目标节点包须向治理面声明 `context.provider.v1`，否则治理面 capability gate 会裁掉 CONTEXT（required → 签发 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`；可选 → 裁掉并记 limitations），节点根本看不到 CONTEXT Entry。**PR #178 已合并为 `ed05033` 并已纳入冻结目标包**（三能力 `ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1`，见 §2.3）；升级后必须核对心跳 `node.capabilities` 回显三能力（§3.1）；若冻结包未含/升级后未上报 `context.provider.v1` → 真机 CONTEXT 回显 **BLOCKED/NOT RUN** 并按失败/回滚处理；不得以节点注册/配置声明或直接改生产 DB 绕过（本窗口禁止 DB 写）。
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
| 真实 RAGFlow（CONTEXT `ragflow-index`） | 1) 确认治理面 `RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL` 可达、`RAGFLOW_API_KEY_SECRET` 为 SecretRef（`file:<path>` 或 `env:<NAME>`），`RAGFLOW_PROVIDER_REF` 与 providerRef 一致；2) 确认 context provider 资产版本已绑定且 `PUBLISHED`、使用 `sourceKind=ragflow-index` 且声明 `config.engineDatasetId`、`config.indexBuildId`；3) 确认 context reference closure 的评估运行 `passed`，产生非空 `evaluationRunId` 与 `sha256:<64hex>` `verificationDigest` 写入 CONTEXT metadata；4) 在获批测试 Session 中调用/解析并从节点回显验证（同 §3.2 E-07a/b/c）。 | RAGFlow 端点可达性、SecretRef 路径/引用、数据集/索引构建与 provider 资产版本、评估运行、测试 Session 授权与夹具；由**环境 owner 通过安全渠道提供（A/C 无凭据）**，不进入聊天/证据/仓库 | **NOT RUN**（A/C 无入口/凭据/可用性信息；窗口前未提供或不可用 → NOT RUN，不阻断节点升级/回显验证；启用/修改治理面配置或重启治理面属窗口外变更，需 Owner 扩大授权） |
| 真实 ContextForge | `context-forge@x.y.z` 为可选 Adapter：`CONTEXT_FORGE_ADAPTER_MODE` 默认 `disabled`；配置 `CONTEXT_FORGE_ENDPOINT`/`CONTEXT_FORGE_SECRET_REF` 后仍 fail-closed 返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络）。**当前产品未实现远端 ContextForge**。 | 无（当前不可验收）；若未来实现，需另行选型（O-02/D1）、产品实现、独立授权窗口与凭据 | **NOT RUN / 当前不可验收** |
| 真实 mTLS / 外部 RIT 节点/证书 | 本窗口节点 `node.win.1` 使用生产既有 mTLS 客户端证书与 RIT；**外部独立 RIT 节点/证书**属 item 182 范围，不在本窗口。本窗口**只采集只读/签发/TTL/续期事实**（TLS/证书链、mTLS 终止、`X-Client-Cert-Fingerprint` 映射、RIT 签发/TTL/续期，脱敏，不输出私钥/token）；**不执行 RIT 撤销/撤销验证（移出本窗口，另批或归 item 182）**；不把隔离 LAB 的指纹头替身当作真实 mTLS。 | 生产节点本机 mTLS/RIT 运行日志/只读状态（脱敏）；如要求独立外部 RIT 节点/撤销验证 → 另批或 item 182 | **NOT RUN** |
| 真实外部 QMS/ERP | 属 item 182，不在本窗口。 | — | **NOT RUN** |

> 真实引擎若不可用/未提供入口/未授权：**如实 NOT RUN**，不得用 mock/隔离夹具结果替代；隔离 LAB 的 `verificationDigest`/`evaluationRunId` 为测试夹具，不冒充真实引擎验证结果。按 A/C 回复：真实引擎项 NOT RUN **不阻断节点升级/回显验证**；但节点升级窗口内的真实引擎项仍不得标 PASS。外部独立 RIT 节点/证书与真实 QMS/ERP 仍属 item 182，不在本窗口。

## 4. 回滚步骤

### 4.1 停止/回滚触发条件（任一触发即停）

`healthz ≠ 200`；治理面 5xx/Caddy 502；心跳中断 >2 分钟或任务 crash loop；目标包身份/冻结值/标记不符（含 zip sha/大小/MANIFEST/关键文件 hash/三能力标记）；升级后 `node.capabilities` 未回显三能力（缺 `context.provider.v1`）；`config.env`/`resident.env` sha 与停前值不一致；备份目录 ACL 校验异常；`node.capabilities`/路由异常；出现 `401`/`RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE`/`digest mismatch`/`MF_*` 异常；出现任何未授权的 DB/schema/MARKET/policy/容器变更；A/C 见证人提出停止；窗口超时。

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
| R-1 | 读 P0 固化任务名；**仅当任务 State=Running 时** `Stop-ScheduledTask`，并等待 ≤15 s 确认非 Running（超时抛 `RB_STOP_NOT_CONFIRMED`） | ~5–20 s | 记录 `R1_STOP_BEGIN`/`R1_STOP_CONFIRMED`/T_ROLLBACK_START UTC |
| R-2 | `node stop-resident.mjs`（`RESIDENT_CONFIG` 指向实际配置；supervisor 停止并上报 offline，最多等待 20 s）；残留 `resident.mjs`/`node-agent.mjs` 强制清理并复核 | ≤20 s + ~5 s | 无残留进程；记录 `R2_STOP_SUPERVISOR_OK` |
| R-3 | **先清后拷（copy-over）**：按冻结目标 embedded MANIFEST 的 `files[]` 删除 `C:\eaagp` 下属于目标包的残留文件（`node-agent/`、`bundles/`，不碰配置/artifacts/其他）；再从 `RBK-*` 备份还原 `node-agent/` 与 `bundles/`（**不覆盖配置**） | ~5–15 s | 记录 `R3_RESTORE_PROGRAM_OK`；旧包无目标包残留文件 |
| R-4 | 核对配置 sha：等于停前值 → 通过；不等于 → **配置异常恢复分支**从备份还原 `resident.env`/`config.env` 并复核；仍不等 → 中止升级 Owner/A/C | ~5–15 s | 记录 `R4_CONFIG_OK`/`R4_CONFIG_ANOMALY`；失败抛 `RB_CONFIG_RESTORE_FAILED` |
| R-5 | 复核旧包身份：**不以 `package.json` 区分新旧包**；核对 `item117_markers=0`、`b1_markers≥1`、`context.provider.v1` 标记=0、关键运行时文件与备份 sha 一致（旧包应为旧两能力） | ~5 s | 记录 `R5_PACKAGE_IDENTITY_OK`（`package_json_version` 仅参考） |
| R-6 | `Start-ScheduledTask` 原任务并等待 20 s；检查任务 Running、resident 1 个、agent ≥1 个；只读核对心跳 `node.capabilities` **回到旧两能力**（`ontology.artifact.v1`、`knowledge.reference.v1`；无 `context.provider.v1`） | ~15–30 s | 记录 `T_RESTORE_START_UTC`/`R6_START_OK`；失败抛 `RB_START_FAILED` |
| R-7 | 节点侧只读验证：日志脱敏 tail、任务/进程、旧包日志无 `digest mismatch`/`MF_*`；**仅写 `ROLLBACK_RESULT=PENDING_READONLY_BACKFILL`（不提前写 SUCCEEDED）**；保留备份/旧包/证据 | ~15–60 s | 写 `$E\rollback-<stamp>.txt`、`rollback-log-tail.txt`；不写 DB/不改 schema/MARKET |
| R-7b | **治理面只读回填/核对（先核对再写结果）**：healthz 200、心跳新鲜、attestation VALID、容器/镜像/restart 未变、**能力回到旧两能力**、**PEP/路由/授权不回归**（mTLS 路由响应与窗口前基线一致、policy 未变、`AUTHZ_PEP_MODE` 仍 unset、无异常 `authorization_decisions`/DB 写入）；B/ops 只读采集 + A/C 见证；全部通过后追加 `R7_READONLY_BACKFILL_OK` 与 `ROLLBACK_RESULT=SUCCEEDED` | ~15–60 s | 写 `$E\r7-readonly-backfill.json`；任一缺失/不符抛 `RB_READONLY_BACKFILL_INCOMPLETE_OR_FAIL`，不写 SUCCEEDED；E-RBACK 记录 |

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
  # R-1 停任务（仅当任务为 Running 时停；并等待非 Running 确认）
  Write-RbLog "R1_STOP_BEGIN task=$taskName rollback_point=$(Split-Path -Leaf $backup) started_utc=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))"
  $taskBeforeStop = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  if ($taskBeforeStop.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction Stop
  } else {
    Write-RbLog "R1_TASK_NOT_RUNNING state=$($taskBeforeStop.State) (skip Stop-ScheduledTask)"
  }
  $stopConfirmed = $false
  for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    $st = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    if ($st.State -ne 'Running') { $stopConfirmed = $true; Write-RbLog "R1_STOP_CONFIRMED state=$($st.State) waited=$($i+1)s"; break }
  }
  if (-not $stopConfirmed) { throw "RB_STOP_NOT_CONFIRMED task=$taskName" }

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
  # copy-over 先清目标目录中属于冻结目标包的文件，避免残留新包文件；不触碰配置/artifacts/其他
  $frozenManifestPath = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-26-item117.embedded-manifest.json'
  if (-not (Test-Path -LiteralPath $frozenManifestPath)) { throw 'RB_FROZEN_MANIFEST_MISSING' }
  $frozenManifest = Get-Content -LiteralPath $frozenManifestPath -Raw | ConvertFrom-Json
  foreach ($f in @($frozenManifest.files)) {
    $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
  }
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
  $oldCtxCap = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
  $oldCapOnt = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
  $oldCapKnow = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
  $keyMismatch = @()
  foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
    $src = Join-Path $bkAgent $f; $dst = Join-Path 'C:\eaagp\node-agent' $f
    if (-not (Test-Path -LiteralPath $src) -or -not (Test-Path -LiteralPath $dst)) { $keyMismatch += "$f:MISSING"; continue }
    if ((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash) { $keyMismatch += "$f:SHA_MISMATCH" }
  }
  if ($oldItem117 -ne 0 -or $oldB1 -lt 1 -or $oldCtxCap -ne 0 -or $oldCapOnt -lt 1 -or $oldCapKnow -lt 1 -or $keyMismatch.Count -gt 0) {
    throw "RB_PACKAGE_IDENTITY_FAILED item117=$oldItem117 b1=$oldB1 ctxCap=$oldCtxCap ont=$oldCapOnt know=$oldCapKnow mismatch=$($keyMismatch -join ';')"
  }
  Write-RbLog "R5_PACKAGE_IDENTITY_OK package_json_version=$($pkgNow.version) (reference only) item117_markers=$oldItem117 b1_markers=$oldB1 ctxCap_markers=$oldCtxCap expected_old_capabilities=ontology.artifact.v1,knowledge.reference.v1"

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
  # 治理面只读回填项（由授权只读渠道/见证人补充到 E-RBACK）：healthz 200、心跳新鲜、attestation VALID、容器/镜像/restart 未变；
  # 能力回到旧两能力（ontology.artifact.v1 / knowledge.reference.v1；无 context.provider.v1）；
  # PEP/路由/授权不回归：mTLS 路由响应与窗口前基线一致、policy 未变、AUTHZ_PEP_MODE 仍 unset、无异常 authorization_decisions/DB 写入（只读对比；rollback 本身不写 DB）
  Write-RbLog 'R7_EXPECT capabilities=ontology.artifact.v1,knowledge.reference.v1 (context.provider.v1 absent); PEP/route/policy/AUTHZ_PEP_MODE unchanged (read-only backfill required before final result)'
  # 旧包对 CONTEXT metadata 中 verificationDigest/evaluationRunId 应作为未知键丢弃（不报错/不回显）；materialized=false 语义不变
  # 注意：此处只完成节点侧恢复；治理面只读回填/核对尚未完成，禁止提前写 SUCCEEDED。
  # 必须完成下方 R-7b：审计/见证人按只读渠道核对 healthz/心跳/attestation/容器/能力旧两能力/PEP/路由/policy/AUTHZ_PEP_MODE/无异常 Decision/DB 写入，
  # 全部通过后由 R-7b 追加 R7_READONLY_BACKFILL_OK 与 ROLLBACK_RESULT=SUCCEEDED。
  $rbResult = 'PENDING_READONLY_BACKFILL'
  Write-RbLog 'R7_NODE_VERIFY_OK_PENDING_READONLY_BACKFILL (governance read-only backfill required before final result; see R-7b)'
} catch {
  Write-RbLog "ROLLBACK_RESULT=FAILED reason=$($_.Exception.Message)"
  # 回滚失败/中止（失败判定/联系人/时限/停止范围/证据保留见 §4.4）：不扩大改动、不删除备份；5 分钟内通知 Owner/A/C 与回滚负责人；保留现场与脱敏证据
  throw
} finally {
  Write-RbLog "ROLLBACK_RESULT=$rbResult"
  Write-RbLog "ROLLBACK_NOTES 不写生产 DB/不改 schema/不碰 MARKET；备份保留至 Owner/A/C 确认（§2.7）；回滚点=$(Split-Path -Leaf $backup)"
}
```

**R-7b 治理面只读回填/核对（B/ops 在授权只读渠道采集、A/C 见证；先核对再写最终结果；当前 NOT RUN）**：

```powershell
# 在 R-1..R-7 节点侧恢复完成（ROLLBACK_RESULT=PENDING_READONLY_BACKFILL）后执行；不得提前写 SUCCEEDED
$E = 'C:\eaagp\evidence\item117-node-WINDOW'
$rbFile = Get-ChildItem -LiteralPath $E -Filter 'rollback-*.txt' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $rbFile) { throw 'R7B_ROLLBACK_LOG_MISSING' }
$backfill = [ordered]@{
  healthz_200 = $false; heartbeat_fresh = $false; attestation_valid = $false; containers_unchanged = $false;
  capabilities_old_two_no_context = $false; mtls_route_baseline = $false; policy_unchanged = $false;
  authz_pep_mode_unset = $false; no_abnormal_decisions_or_db_writes = $false
}
# 逐项按授权只读渠道的实际核对结果赋值为 $true，并在证据中附命令/输出摘要/时间戳/见证人；不得照抄占位 true，任一不为 $true 即不得写 SUCCEEDED
# 例：$backfill.healthz_200 = $true   # 仅当实测 200 且输出摘要已落盘
if (@($backfill.Values | Where-Object { $_ -ne $true }).Count -gt 0) {
  $backfill | ConvertTo-Json | Set-Content -LiteralPath "$E\r7-readonly-backfill.json" -Encoding UTF8
  throw 'RB_READONLY_BACKFILL_INCOMPLETE_OR_FAIL'
}
$backfill | ConvertTo-Json | Set-Content -LiteralPath "$E\r7-readonly-backfill.json" -Encoding UTF8
"$( [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') ) R7_READONLY_BACKFILL_OK healthz=200 heartbeat=fresh attestation=VALID capabilities=old-two(no context.provider.v1) PEP/route/policy/AUTHZ_PEP_MODE unchanged" |
  Tee-Object -Append -FilePath $rbFile.FullName
"$( [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') ) ROLLBACK_RESULT=SUCCEEDED" | Tee-Object -Append -FilePath $rbFile.FullName
```

- 总操作时间：正常情况下约 **1–2 分钟**（不含观察）；观察 1–2 分钟后决定恢复窗口或终止。
- 回滚后不修改生产 DB/schema/MARKET/治理面容器；如需回滚窗口前准备阶段发布的静态包文件，由 B/ops 在 Owner 授权范围内按同样证据方式处理（保留旧包不删）。
- 回滚失败/中止时：按 §4.4 失败判定/升级联系人与时限/停止范围/证据保留执行；保留原样与证据，不删除备份、不扩大改动；由 Owner/回滚负责人决定下一步；E-RBACK 记录原因与状态。

### 4.4 失败判定、升级联系人/时限、停止范围与证据保留

| 项 | 明确规定 |
|---|---|
| **失败判定** | 任一情况即判失败：任一 R 步骤抛错/非零退出；`ROLLBACK_RESULT ≠ SUCCEEDED`（含仍为 `PENDING_READONLY_BACKFILL` 未完成 R-7b 只读回填/核对）；配置恢复后 sha ≠ 停前值（`RB_CONFIG_RESTORE_FAILED`）；任务非 Running 或 resident≠1/agent<1（`RB_START_FAILED`）；旧包身份校验失败或存在目标包残留文件；回滚后 `node.capabilities` 未回到旧两能力；`healthz ≠ 200`、心跳 >2 分钟断档/持续 401、`digest mismatch`/`MF_*`/`SHR_ATTESTATION_INVALID`；备份/旧包丢失或 ACL 异常；出现未授权 DB/schema/MARKET/policy/容器变更；A/C 见证人判定异常 |
| **升级联系人** | **Owner**（决策/授权）、**A/C 见证（manager agent 2，只读复核/见证）**、**回滚负责人（B/ops；E-00 已确认，见 §8）**；通过既定安全渠道/Orca 联系；不通过聊天/仓库发送凭据 |
| **时限** | 发现失败起 **10 分钟内**决定并开始回滚；回滚/中止发生后 **5 分钟内**升级通知 Owner/A/C 与回滚负责人；Owner/回滚负责人在 **15 分钟内**决定“重试一次已失败的安全步骤（仅启动/等待）/转人工恢复另批/终止窗口并保持现状”；窗口最晚 **18:00 CST** 停止，不延长 |
| **停止范围** | 立即停止当前步骤与后续所有操作；不扩大改动、不重试升级/发布、不删除备份/旧包、不改目标包/不改配置键值、不碰生产 DB/schema/MARKET/治理面/其他节点/Caddy/policy；仅保留现场、备份、旧包与脱敏证据；等待 Owner/A/C 指示（人工恢复另批处理） |
| **证据保留** | 保留并封存：`$E\rollback-<stamp>.txt`（含 `ROLLBACK_RESULT=FAILED` 与原因）、`rollback-log-tail.txt`（仅脱敏）、当前文件清单/sha、`w2-backup.txt`/`backup-dir.txt`/`w2-backup-acl.txt`、基线 sha 文件、备份目录 `RBK-*` 与旧包 p1-25-b1、`SHA256SUMS.txt`；原始未脱敏日志仅 B/ops 本地留存不发布；**不删除任何证据/备份**；A/C 只读复核并记录 E-RBACK/E-10/E-14 |

## 5. 证据清单与脱敏要求

### 5.1 证据清单（窗口执行项当前全部 **NOT RUN**；隔离 LAB 既有证据另列参考）

| id | 证据项 | 期望/判定 | 当前状态 |
|---|---|---|---|
| E-00 | Owner 书面授权 E-00（**已获**：2026-12-25 event `e2500`；窗口 12-26 14:00–18:00 CST；范围/执行人/回滚负责人/冻结目标包确认/停止条件/联系渠道/真实引擎窗口前交付见 §8）与 A/C 见证确认；**E-00 仅授权记录，不等于执行** | 授权记录明确、范围对齐 §8；A/C 已对 `@cd7d15c` PASS；非阻断更正/E-00 新 head 待 A/C 最终确认 | **PASS（授权记录已获；非执行项；执行项 E-01..E-16 仍 NOT RUN）** |
| E-01 | 升级前 P0 只读基线：node-agent 版本/包/构建 commit/文件校验和、**p1-25-b1 MANIFEST 逐文件期望哈希比对（72 文件 sha256+size，覆盖 `node-agent/` 与 `bundles/` 完整清单；不一致即中止）**、P0 固化实测任务名（`p0-task-name.txt`）、服务单元与运行路径、resident/进程状态；治理面 health/开关/基线（含**采样 UTC/CST 时间戳**）；节点配置键/日志（**先脱敏+扫描**）；旧两能力/attestation | 与文档基线一致；MANIFEST 72/72 匹配（含 bundles/）；无秘密值；记录具体版本/commit/校验和/时间戳 | **NOT RUN** |
| E-02 | 目标包冻结证据（**已执行于隔离构建，见 §2.3；非生产执行**）：目标 commit `ed05033a66843f471a412734c3a085280289a6af`、隔离净源构建来源、包 `1.0.0-p1-26-item117`、zip sha256 `3eea21b2…19523`/212,006 B/72 文件、`payloadDigest` `5e4f42e8…55f4`、兄弟 manifest sha256 `c29b8189…e0d5`、关键文件 SHA256、`node --check` 5/5、受影响单测 46/46、`verify-node-pkg` 15/15、secret scan 0 findings、关键标记（三能力/`verificationDigest`/`evaluationRunId`/B-1）；窗口内按冻结记录复核，不得变更未经 A/C 复核/Owner 授权 | 身份可复算；冻结值已写入 §2.3 与 PR #177；窗口复核一致 | **PASS（冻结证据，2026-12-25 隔离构建；窗口执行复核项仍 NOT RUN）** |
| E-03 | 停/启时间线与备份（`T_STOP`、`T_START_UTC`、`RBK-*`、`backup-dir.txt`、`w2-backup-acl.txt`（默认仅 B/ops 可读；如有例外须 A/C 确认）、`config.env`/`resident.env` sha 前后一致、基线 sha 文件、服务/进程状态、无残留进程） | 时间线完整；备份 ACL 校验通过；备份在本地保留 | **NOT RUN** |
| E-04 | 升级后版本/health/日志（冻结目标版本/包/文件校验和、三能力标记、服务单元与 resident/进程状态、**心跳 `node.capabilities` 回显三能力（含 `context.provider.v1`）**、心跳/RIT、无 401/`digest mismatch`/`MF_*`、healthz 200、采集时间戳） | 全部满足；三能力回显齐全 | **NOT RUN** |
| E-05 | 真实或受控 Manifest+Session 下 CONTEXT 正向回显（`verificationDigest`=`sha256:<64hex>`、非空 `evaluationRunId`、`materialized=false`、`registered=true`、无 `path`/正文、无未知键、`contextRefs[]`/Ready 证据一致） | 节点与治理证据可对账 | **NOT RUN / BLOCKED**（能力阻塞已由 PR #178/冻结包解除；仍受 §6 #4 测试 Session 默认 NOT RUN 限制，未另行授权即 NOT RUN） |
| E-06 | 未知键丢弃与错误码矩阵（unknownKey 丢弃；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；非法 digest → `MF_BAD_DIGEST`；>8KiB → `MF_INVALID_ENTRY`；禁止键 → context code；治理 HTTP 与 node 同码） | 治理与节点同口径；负向不落会话行/不授权 | **NOT RUN** |
| E-06b | 已安装包离线内存自检（§2.5 W-2b） | `ITEM117_LOCAL_CHECK_OK` | **NOT RUN** |
| E-07 | MARKET 关闭下的 Session/Manifest 行为 | 仅只读；未授权不发起写请求/不造夹具；如需验证拒绝行为需另行授权 | **NOT RUN**（默认无写请求） |
| E-08 | 真实 mTLS/外部 RIT 只读/受控采集（按窗口可得范围）：CA/证书链、mTLS 终止路径（Caddy 或直连）、`X-Client-Cert-Fingerprint` 映射、**RIT 签发/TTL/续期事实**；本窗口仅只读采集，RIT 生命周期变更类动作不在本窗口（另批或归 item 182）；节点本机日志/只读状态脱敏 | 真实连接与 RIT 签发/TTL/续期正常；不含 token/私钥/nonce/签名原值；外部独立 RIT 节点/证书及生命周期变更属另批或 item 182 | **NOT RUN** |
| E-09 | 真实引擎 RAGFlow/ContextForge 回显（环境 owner 通过安全渠道提供入口/凭据/可用性并授权；A/C 无凭据；Owner 答「窗口前交付（环境 owner 安全渠道）」） | 窗口前交付为前置；回显通过或未交付/不可用如实 NOT RUN（不阻断节点升级/回显验证，不得写成已通过）；不以 mock 替代 | **NOT RUN** |
| E-10 | 回滚就绪/回滚记录/清理记录（备份 sha、回滚点、备份 ACL、配置异常恢复分支记录（如触发）、`ROLLBACK_RESULT`；如另批测试对象窗口则含清理结果与残留记录；§2.7 teardown 决策） | 回滚点/备份保留；失败即回滚；配置口径统一；清理可追溯 | **NOT RUN** |
| E-11 | 脱敏扫描与封存（证据目录 ACL、SHA256SUMS；无 token/私钥/nonce/签名原值/`resident.env` 全文/Authorization） | 敏感命中 0；A/C 见证 | **NOT RUN** |
| E-12 | A/C 只读见证与 M4-B3 对账（渠道已确认，见 §5.4）：**主渠道** B/ops 按模板即时落盘脱敏证据到约定目录（`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 或约定路径）供 A/C 只读核对；**实时观察可选**，否则按步骤间门控（P0→A/C核对→升级→升级后→A/C核对→判定/回滚）；A/C 记录见证（窗口时间/参与人/冻结 commit+包 SHA256/命令/输出摘要/逐项 PASS/FAIL/NOT RUN/偏差/回滚）；不接受渠道见 §5.4；模板与 E-14 一致 | A/C 独立复核记录，不改证据、不代签、不执生产命令；不称 M4 PASS/准入 | **NOT RUN** |
| E-13 | 前置阻塞解除记录：`context.provider.v1` 已由 PR #178 合并 `ed05033` 并纳入冻结目标包（能力声明阻塞已解除；升级后仍需核对心跳三能力回显）；测试 Session/C-A 不在 E-00 范围（默认 NOT RUN，如需创建须 Owner 另行单独书面授权）；RIT 生命周期变更/撤销不在 E-00 范围 | 明确记录 | **部分已记录（#178 合入冻结；E-00 范围已明确排除 §2.6/RIT 撤销）；测试 Session 授权 NOT RUN** |
| E-14 | 逐项结果+命令+输出摘要+证据路径模板（§5.3；逐项含结果 PASS/FAIL/NOT RUN、实际命令、退出码/输出摘要、证据路径/sha256、时间/参与人、备注；升级后只读采集命令见 §5.3） | 每条 PASS/FAIL/NOT RUN 可复核/可复跑；证据落盘可追溯 | **NOT RUN** |
| E-15 | Owner 授权/变更批准/回滚/清理记录（E-00 书面授权已获见 §8/event `e2500`；窗口内变更批准、回滚/清理决定与执行记录待窗口；如另批测试对象窗口，附清理/残留清单） | 完整、可追溯、与证据一致 | **部分已记录（E-00 已获）；窗口变更/回滚/清理仍 NOT RUN** |
| E-16 | 清理/teardown 记录（nodepkg 解包目录、下载 zip、备份保留/清理决策、证据目录 ACL/SHA256SUMS、遗留清单；§2.7） | 清理仅在 Owner/A/C 确认后执行并留证；备份/旧包未确认前不清理 | **NOT RUN** |

> 既有隔离证据（不属于本窗口执行，仅供对照）：PR #171 `15 PASS / 0 FAIL / 7 NOT RUN`；PR #175 A/C 互核 PASS。**不得将它们改写为本窗口生产的 PASS**。

### 5.2 脱敏与封存要求

1. **禁止进入证据/聊天/仓库**：JWT/SSH/sudo/DB/API Key/token、客户端/CA 私钥内容、证书私钥、`resident.env`/`config.env` 全文、`Authorization` 头、真实 nonce 原值、签名原值、完整证书 PEM、真实用户凭证。
2. **可记录**：sha256/文件指纹、证书指纹（脱敏前缀或明确允许时）、HTTP 状态码、错误码/原因码、`requestId`/`sessionId`/`manifestDigest`（如非敏感，按既有文档口径）、时间戳、任务/进程状态、日志匹配行（已确认不含秘密）。
3. **日志裁剪**：只保留匹配行/脱敏片段；输出前对 token/密钥/Authorization 关键词做扫描，命中即剔除并重做。
4. **目录与权限**：节点证据目录 `$E` 默认**仅 B/ops 账户可读写**（P0 命令：`icacls $E /inheritance:r /grant "${opsAccount}:(OI)(CI)F"` + `Get-Acl` 校验无其他主体；如需 `Administrators`/`SYSTEM` 仅只读或例外，须窗口前 A/C 确认并记录）；仓库脱敏证据主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 由 B/ops 窗口前创建并校验（§2.1），仅放脱敏证据、供 A/C 只读核对；生成 `SHA256SUMS.txt`；治理面证据目录沿用 `700 root:root` / 文件 `600`（如需落盘）。
5. **A/C 见证（渠道已确认，见 §5.4）**：**主渠道** B/ops 执行、窗口内按模板（§5.3）即时落盘脱敏证据到约定目录（`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 或约定路径）供 A/C 只读复核；**实时观察可选**，否则按步骤间门控输出先落盘再 A/C 读；见证记录包含窗口时间、参与人（manager agent 2 + 必要时一名只读复核 worker）、冻结 commit/包 SHA256、命令、输出摘要、版本 hash（E-12）；不代签、不改证据；原始未脱敏日志仅 B/ops 本地留存不发布。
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
| 版本/包 SHA256 | 冻结 commit/包版本/zip sha/关键文件 sha（如适用）；与 §2.3 冻结记录及 E-02 对照 |
| 时间/参与人 | UTC 与 CST 时间、B/ops 执行人、A/C 见证人 |
| 备注 | 偏差/停止点/后续项；NOT RUN 原因与关联待确认项编号 |

> 脱敏证据发布位置（A/C 已确认主渠道，见 §5.4）：`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`（或 PR #177 约定路径）；原始未脱敏日志仅 B/ops 本地留存不发布；发布前脱敏扫描 0 命中。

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
$postCapOnt = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
$postCapKnow = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
$postCapCtx = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
$postB1 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
"item117_markers=$postItem117 (期望 >=2); three_capability_markers=$postCapOnt/$postCapKnow/$postCapCtx (期望 each >=1); b1_markers=$postB1 (期望 >=1)" |
  Tee-Object -Append "$E\post-file-sha256.txt"
# 升级后全量 MANIFEST 比对（可运行命令模板；冻结目标包；含 node-agent/ 与 bundles/ 完整清单；不一致即按 §4 回滚）
$frozenManifestPath = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-26-item117.embedded-manifest.json'
if (-not (Test-Path -LiteralPath $frozenManifestPath)) { throw 'POST_FROZEN_MANIFEST_MISSING' }
$frozenManifest = Get-Content -LiteralPath $frozenManifestPath -Raw | ConvertFrom-Json
if ([int]$frozenManifest.fileCount -ne 72) { throw "POST_FROZEN_MANIFEST_FILECOUNT=$($frozenManifest.fileCount)" }
$postMismatch = @()
foreach ($f in @($frozenManifest.files)) {
  $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { $postMismatch += "$($f.path):MISSING"; continue }
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  $sz = (Get-Item -LiteralPath $p).Length
  if ($h -ne $f.sha256 -or [int64]$sz -ne [int64]$f.size) { $postMismatch += "$($f.path):sha=$h size=$sz" }
}
if ($postMismatch.Count -gt 0) {
  $postMismatch | Tee-Object "$E\post-manifest-mismatch.txt"
  throw "POST_MANIFEST_MISMATCH=$($postMismatch.Count)"
}
"POST_MANIFEST_MATCH files=$($frozenManifest.files.Count)" | Tee-Object "$E\post-manifest-match.txt"
# 并只读核对心跳回显 node.capabilities 三能力（ontology.artifact.v1 / knowledge.reference.v1 / context.provider.v1）；由治理面只读渠道采集并写入 E-04（本脚本不替代）
# 日志脱敏：复用 §2.1 Get-RedactedLogTail 定义（新会话请重贴函数）；原始日志不得直接入证据
# Get-RedactedLogTail -Path '<实测日志路径>' -Tail 80 | Tee-Object "$E\post-log-tail.txt"
```

> 治理面只读回填（healthz 200、节点心跳/`last_seen`、attestation、容器镜像/restart、`node.capabilities`）由 Owner/ops 授权只读渠道采集并写入对应 E-01/E-04/E-08 证据；本文件不执行任何生产采集。

### 5.4 A/C 只读见证渠道与脱敏模板（已确认，2026-12-25 `msg_d0de87905146`）

1. **主渠道（必需）**：窗口内 B/ops 按本文模板执行并**即时落盘脱敏证据**到约定证据目录（主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`，**该路径在 `ed05033`/`e035c6a` 尚不存在，窗口前由 B/ops 创建并校验（§2.1）**；或经 A/C 确认的其他约定路径；脱敏后才提交/发布），A/C 通过该目录/只读链接只读核对；每步记录：**时间戳、操作人（B/ops）、命令、退出码、输出摘要/关键行、版本/包 SHA256、判定**。原始未脱敏日志由 B/ops 本地留存**不发布**；不得含 token/私钥/nonce/签名原值/真实凭据。节点本机 `$E`（`C:\eaagp\evidence\item117-node-WINDOW`）与发布目录之间由 B/ops 人工脱敏复制（发布前扫描 0 命中），不自动同步原始目录。
2. **实时观察（接受但非必需，条件允许更好）**：B/ops 可提供只读共享终端/会话输出供 A/C 实时观看；A/C 只看不写，不需要也不接受生产写权限、SSH 写或凭据。若不能实时，按**步骤间门控**：P0/升级前基线证据 → A/C 只读核对 → 升级 → 升级后 health/回显 → A/C 只读核对 → 判定/回滚；关键步骤（升级前、升级后、回滚）输出**先落盘再由 A/C 读**。
3. **A/C 见证记录**：由 A/C 只读整理（窗口时间、参与人、冻结 commit/包 SHA256、命令/输出摘要、逐项 PASS/FAIL/NOT RUN、偏差/异常、回滚记录），记入 PR #177 证据或 A/C item 202 并回复 B；A/C 仅只读见证，**不执行部署/重启/SSH/DB 写**，不签字背书超范围结论（真实引擎不可用即 NOT RUN、§2.6 默认 NOT RUN、非 M4 PASS/准入）。
4. **不接受的渠道**：把生产凭据/SSH key/明文 secrets 发到聊天或仓库；由 A/C 代执行生产命令/持写权限；从生产环境整目录挂载或导出未脱敏数据。
5. **模板一致性**：E-12 见证模板必须与 E-14/§5.3 逐项结果模板一致；确认后写入 PR #177，A/C 窗口前按新 head 再确认。

## 6. 待确认项（A/C / RUN / Owner）

| # | 待确认项 | 责任方 | 阻塞/影响 |
|---|---|---|---|
| 1 | **Owner E-00 书面授权（已获）**：Owner 于 **2026-12-25** 在 Orca item 190 书面选择「书面授权执行（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`）」（event `e2500`；见 §8）；窗口 **12-26 14:00–18:00 CST**（窗口 ID `ITEM117-WIN-20261226-1400-1800-CST`）；范围含 node.win.1 node-agent 升级+真实引擎回显验证，**不含 §2.6 最小生产测试 Session/Manifest/Lease（默认 NOT RUN，如需创建须 Owner 另行单独书面授权）**、不含 RIT 生命周期变更/撤销、不写生产 DB/不改 schema、`MARKET_*` 关闭、`AUTHZ_PEP_MODE` 不放开；B/ops 执行与回滚负责（§4.4 5-10-15 分钟时限/停止范围/证据保留）；A/C 只读见证（E-12/E-14）；真实引擎 Owner 答「窗口前交付（环境 owner 安全渠道）」 | Owner（已授权）；B/ops + A/C 窗口内执行/见证 | **E-00 已获（仅授权，不等于执行）**；执行仅限窗口内，当前执行项 E-01..E-16 仍 NOT RUN（仅 E-02 冻结证据 PASS） |
| 2 | **目标包冻结（已完成并获 E-00 确认，见 §2.3/§8）**：冻结 commit `ed05033a66843f471a412734c3a085280289a6af`（PR #178 merge，不是 `5efcb35`）；净源构建于隔离临时目录；包 `1.0.0-p1-26-item117`；zip sha256 `3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523`/212,006 B/72 文件；`payloadDigest` `5e4f42e82873701e8a67b512177911b6f3faa776220380e90bae61b83bc455f4`；兄弟 manifest sha256 `c29b81895d749c5d0942d2c8909ec7d5bf4565459f036d25b19ceefff865e0d5`；`verify-node-pkg` 15/15、`node --check` 5/5、受影响单测 46/46；制品本地保留路径见 §2.3（未入库/未发布）；**执行时不得变更目标包未经 A/C 复核/Owner 授权**；`package.json` 仍标 1.0.0-p1-24 属标注差异；受控交付路径由 Owner/A/C 在窗口前确认（E-00 已确认按冻结记录执行） | Owner/A/C/B | 冻结记录已写入 PR #177 并获 E-00 确认；待 A/C 对新 head（含 4 项非阻断更正 + E-00 记录）最终确认（非阻断）；当前 NOT RUN |
| 3 | **`context.provider.v1` 三能力（已合入并冻结）**：PR #178 已合并 `ed05033` 并纳入冻结目标包；冻结包 `NODE_CAPABILITIES = ['ontology.artifact.v1','knowledge.reference.v1','context.provider.v1']`；升级后需核对心跳 `node.capabilities` 回显三能力；若冻结包未含/升级后未回显 `context.provider.v1` → 真机 CONTEXT 回显 **BLOCKED/NOT RUN** 并按失败/回滚处理；不得以节点注册/配置声明或直接改生产 DB 绕过（本窗口禁止 DB 写） | Owner/A/C/B | 已不是未冻结项；窗口升级后心跳三能力回显为必验项 |
| 4 | **测试 Session/Manifest/Lease 与 C-A/MARKET（E-00 明确不包含；默认 NOT RUN）**：E-00 范围不包含 §2.6 最小生产测试 Session/Manifest/Lease；本次节点窗口默认不创建、不发起 E-01 写探测；E-01 仅 human SSO，需 ACTIVE Grant/Release/ReleaseManifest、岗位投影、资源归属/attestation、最小 Release/Context provider 等对象（详见 §2.6）；若必需，须 Owner 另行单独明确授权（是否另批 C-A/MARKET 窗口由 Owner 决定）+ 最小对象范围/操作者（Owner 指定并批准的 human SSO，非 B/ops 代操作）/清理回滚 + MARKET 状态恢复 | Owner/A/C/RUN | 决定 E-05/E-06/E-07 能否执行；**E-00 不含，默认 NOT RUN**；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 不放开；未另行授权即 NOT RUN |
| 5 | **真实引擎交付（窗口前前置）**：Owner 答「**窗口前交付（环境 owner 安全渠道）**」；入口/凭据由**环境 owner 通过安全渠道提供（A/C 无凭据）**，不入库/不进聊天；RAGFlow 端点/SecretRef/dataset/indexBuild/context provider 资产版本/评估运行（`evaluationRunId`/`verificationDigest` 来源）是否可用；是否需要变更/重启治理面 env（属窗口外变更，需扩大授权）；ContextForge 当前未实现远端（NOT RUN）；若窗口前未交付或不可用 → 真实引擎项 NOT RUN、不阻断节点升级/回显验证，**不得写成已通过** | 环境 owner + Owner/A/C/RUN | 窗口前交付为前置；未交付/不可用 → E-09 NOT RUN；不得用 mock 替代；不阻断节点升级/受控回显验证 |
| 6 | **M4-B3 对账口径/RUN 交付物**：本窗口只覆盖 node-agent 会话协议 CONTEXT 回显与节点升级；是否还需 DSH 真实激活/PEP 真机证据、Manifest 验签/DSH 装载/TaskRun 回溯的 Joint Gate 对账（哪些由 RUN/A/C 提供） | A/C/RUN/Owner | 明确本窗口在 M4-B3 中的边界；不把本窗口当作 M4 退出 |
| 7 | **只读见证渠道与脱敏模板（A/C 已确认，见 §5.4）**：主渠道 B/ops 按模板即时落盘脱敏证据到 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`（或约定路径）供 A/C 只读核对，原始未脱敏日志本地留存不发布；实时观察可选，否则按步骤间门控（升级前→A/C核对→升级→升级后→A/C核对→判定/回滚）；A/C 见证记录由 A/C 只读整理并记入 PR #177 证据或 item 202；不接受渠道见 §5.4；是否允许只读 SELECT 仍按只读渠道记录 | A/C/Owner/B | 渠道已确认写入 PR #177；A/C 窗口前按新 head 再确认；不执行生产写命令/不提供凭据 |
| 8 | **回滚点/备份方案（方案已定，见 §2.7/§4.2/§4.3）**：备份目录 `C:\eaagp\backups\item117-node-<stamp>\` 创建与受限 ACL（默认仅 B/ops 账户可读写；W-2 命令 + `Get-Acl` 校验、异常即中止；不暴露密钥配置；如需 SYSTEM 访问须窗口前 A/C 确认并记录）；旧包 `p1-25-b1` 保留位置与 sha；备份/旧包保留至 Owner/A/C 确认，清理/teardown 策略见 §2.7；回滚负责人为 B/ops（E-00 已确认；§8）；是否非生产预演另批 | Owner/B/A/C（窗口前核对目录/空间，非未决方案） | 方案已定，不再作为未决项；窗口前核对目录/空间与回滚负责人即可 |
| 9 | **现网只读复核（P0）**：文档记录节点包为 `1.0.0-p1-25-b1`；如窗口前只读发现现状不同（已被变更/包不同/配置键缺失），需更新计划并重新报批 | B/ops + A/C 见证 | 任一不符 → S0 停止 |
| 10 | **窗口内运行态写入告知**：resident 启动会按既有设计签发短期 enrollment token、心跳与 attestation 续期（非业务写入）；A/C/Owner 确认接受并在证据中写明 | Owner/A/C | 避免把既有运行态写入误判为违规；不进行任何人为 SQL 写 |
| 11 | **A/C 复核与窗口内执行前确认**：A/C 已对 `@cd7d15c` 按行复核 **PASS**（3 项 blocking 与前次 B1-B4/高优先项全部关闭；冻结记录/本地冻结制品逐项核验一致；E-12/E-14 符合口径）；本轮 4 项非阻断更正 + E-00 记录待 A/C 按新 head 最终确认（非阻断）；Owner E-00 已获（event `e2500`）；PR 保持 DRAFT，不自行合并；执行须在 12-26 14:00–18:00 CST 窗口内、由 B/ops 执行、A/C 只读见证；当前不执行、不碰生产 | A/C/Owner/B | **E-00 已获**；A/C 新 head 最终确认（非阻断）+ 窗口前检查（P0/证据目录/ACL/交付路径）完成后按窗口执行；当前执行项 NOT RUN |
| 12 | **PR #178 合并后冻结回填（已完成并获 E-00 确认）**：已按 `ed05033` 目标包完成隔离净源构建并回填 §2.3 冻结记录（commit/制品来源/包 SHA256/大小/文件数/MANIFEST/关键文件 hash/三能力/`node --check`+受影响单测+`verify-node-pkg` 证据/本地制品路径）并 push 更新本文；Owner E-00 已确认按该冻结记录执行（event `e2500`）；待 A/C 按新 head 最终确认（非阻断） | A/C/Coordinator/B | 冻结回填与 E-00 确认已完成；当前仍未执行（NOT RUN） |

## 7. 明确不声称

1. **不声称 M4 PASS**：M4 仍 **NOT PASS**；M4 退出前 item 182 真实外部 LAB 为硬前置；本文件不构成 M4 退出证据。
2. **不声称准入转正**：准入保持 **CONDITIONALLY ADMITTED**；不称正式/无条件准入。
3. **不声称 item 182 已验证**：item 182 保持 **NOT RUN / 残余**；本窗口独立于 item 182，不触碰其隔离栈、不关闭/不降级 item 182。
4. **不声称生产节点已升级、不声称真实引擎已验证**：Owner E-00 仅为执行授权记录，**不表示已执行**；本文件所有执行步骤与验收项当前均为 **NOT RUN**（仅 E-02 隔离冻结证据 PASS）；窗口执行后也只按实际证据逐项记 PASS/FAIL/NOT RUN。
5. **不声称真实 mTLS/外部 RIT/QMS/ERP 已验证**：外部 RIT 节点/证书与外部 QMS/ERP 属 item 182；本窗口即使执行，也只记录节点本机既有真实 mTLS/RIT 运行事实（如采集），不冒充外部 LAB 验收。
6. **不声称隔离 LAB 等于生产验收**：PR #171 的 15 PASS / 0 FAIL / 7 NOT RUN 与 PR #175 A/C 互核 PASS 仅证明隔离 LAB 的 CONTEXT metadata 行为；其中 node 身份为本地代理指纹头替身、引擎为夹具，真实 mTLS/真实引擎/生产节点均 NOT RUN。
7. **不改变门禁/开关**：`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset、不写生产 DB、不改 schema/迁移、不重开 window1、不部署/重启治理面容器。
8. **本文为 DRAFT**：供 A/C 复核与 Owner E-00 授权记录使用；**Owner E-00 已获**（2026-12-25 event `e2500`；按冻结记录 `ed05033` / `1.0.0-p1-26-item117`；窗口 12-26 14:00–18:00 CST；见 §8），但 **E-00 仅是执行授权记录，不表示已执行**；本 PR 不执行任何生产操作、不运行脚本/部署；未执行项一律 **NOT RUN**；PR 保持 DRAFT，不合并；执行须在窗口内由 B/ops 执行、A/C 只读见证（E-12/E-14）并遵守 §4.4 失败判定/回滚/停止/证据保留；不称 M4 PASS/准入/item 182 已验证。

## 8. E-00 Owner 执行授权记录（已获书面授权，2026-12-25；不表示已执行）

> **E-00 仅为执行授权记录，不表示已执行**：当前 PR #177 仍 **DRAFT / NOT RUN**，未运行任何升级/部署/重启/SSH/DB/MARKET 操作；执行项 **E-01..E-16 仍全部 NOT RUN（仅 E-02 隔离冻结证据 PASS）**。执行须在 **2026-12-26 14:00–18:00 CST** 窗口内，由 **B/ops 执行与回滚**、**A/C 只读见证（E-12/E-14）**，按本文冻结记录与 §4.4 执行/回滚；未执行、未称 M4 PASS/准入。

| 项 | E-00 授权记录 |
|---|---|
| 授权来源与时间 | Owner 于 **2026-12-25** 在 Orca **item 190** 书面选择「**书面授权执行（按冻结记录 ed05033 / 1.0.0-p1-26-item117）**」（**event `e2500`**；item 190 记录）。问题：「是否书面授权 12-26 14:00–18:00 CST 按 PR #177 冻结记录执行 item 117 生产 node.win.1 升级窗口（E-00）？」；引擎问题答「**窗口前交付（环境 owner 安全渠道）**」 |
| 窗口 | **12-26 14:00–18:00 CST**；窗口 ID：`ITEM117-WIN-20261226-1400-1800-CST`（按日期时段标识）；不提前/不延长；超时未完成按 §4.4 停止/回滚/中止 |
| 范围 | item 117 生产 **node.win.1** `node-agent` 升级 + **真实引擎回显验证**，按 PR #177 冻结记录执行；**不包含 §2.6 最小生产测试 Session/Manifest/Lease**（默认 NOT RUN；如需创建须 Owner 另行单独书面授权）；**不包含 RIT 生命周期变更/撤销**（另批或归 item 182）；**不写生产 DB/不改 schema**；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 不放开；不碰 item 182 隔离栈；不改配置键值 |
| 执行人/回滚负责人 | **B/ops 执行与回滚负责**：失败判定、升级联系人 **5-10-15 分钟时限**、停止范围、证据保留按本文 **§4.4**；**A/C 只读见证**（E-12/E-14；manager agent 2 + 必要时一名只读复核 worker）；A/C 不执行/不持写权限/不代签 |
| 冻结记录确认 | 目标 commit **`ed05033a66843f471a412734c3a085280289a6af`**（PR #178 merge）；目标版本 **`1.0.0-p1-26-item117`**；zip SHA256 **`3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523`**（212,006 B；72 文件；`payloadDigest` `sha256:5e4f42e82873701e8a67b512177911b6f3faa776220380e90bae61b83bc455f4`；兄弟 manifest sha256 `c29b81895d749c5d0942d2c8909ec7d5bf4565459f036d25b19ceefff865e0d5`）；**W-1 按冻结记录校验**；执行时**不得变更目标包/配置**而未经 A/C 复核与 Owner 授权 |
| 停止条件/回滚 | 按本文 **§4.4** 失败判定即回滚 **R-1..R-7**（含先清后拷 copy-over、配置异常恢复、R-7b 先只读回填/核对再写 `ROLLBACK_RESULT`）；回滚后验证（healthz/心跳/attestation/能力回旧两能力/PEP/路由/授权不回归）并保留备份/旧包/证据；RIT 未获授权项/§2.6 测试对象默认 **NOT RUN** |
| 联系渠道 | **B/ops**（Orca item 190/worker；升级联系人 5-10-15 分钟时限）；**A/C 只读见证**经 **E-12 证据主路径**（`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`，窗口前由 B/ops 创建校验）与步骤间门控；任何凭据只走安全渠道，不入聊天/仓库；不接受的渠道见 §5.4 |
| 真实引擎 | Owner 答「**窗口前交付（环境 owner 安全渠道）**」——记录为**窗口前前置**；若窗口前未交付/不可用，真实引擎项 **NOT RUN**、不阻断节点升级/回显验证，**不得写成已通过**；真实引擎回显仍按 §3.3/§5 证据口径逐项记 PASS/FAIL/NOT RUN |
| 明确边界 | E-00 仅是执行授权记录，**不改变当前执行项 E-01..E-16 仍全部 NOT RUN**（仅 E-02 隔离冻结证据 PASS）；**PR #177 仍 DRAFT、不合并**；执行须在 **12-26 14:00–18:00 CST** 窗口内、按 **E-12** 落盘脱敏证据并由 **A/C 见证**；**未称 M4 PASS/准入/item 182 已验证**；执行前仍需窗口前检查（P0、证据目录创建/ACL、A/C 见证就绪、交付路径确认） |

## 附录：参考文档与源码位置（只读核对）

- 交接与门禁：`docs/ops/handover-20261225.md`、`docs/ops/handover-signoff-20261225.md`、`docs/ops/admission-baseline-20261225.md`、`docs/ops/m4-kickoff-plan-20261225.md`
- item 117：`docs/ops/item117-context-node-metadata-20261225.md`、`docs/ops/item117-m4-b3-evidence-20261225.md`、`docs/ops/item117-m4-b3-crosscheck-20261225.md`、`docs/ops/item117-m4-b3-ac-lab-20261225.md`
- item 182（独立，不在本窗口）：`docs/ops/item182-external-lab-plan-20261225.md`
- 关联项：**item 191**（item 182 外部 LAB / MARKET·M4 硬前置，独立于本窗口）；**PR #168**（已合并基线 `bdbc95793c52b16835eb03fcee88417a2fabf09f`；M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`；A/C 终核 PASS WITH OBSERVATIONS，DRAFT 基线，不称 M4 PASS）；**PR #178**（已合并 `ed05033a66843f471a412734c3a085280289a6af`；item 201 `context.provider.v1` 心跳能力声明，已冻结纳入目标包）
- 节点包/部署/回滚先例：`docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-task-0010-knowledge-entry-support.md`、`docs/ops/node-task-0011-build-content-digest-v2.md`、`docs/ops/node-task-0008-machine-resident-config.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/node-token-hygiene.md`
- 真实引擎：`docs/ops/p1-13-ragflow-remote-runbook.md`、`docs/ops/p1-4-context-provider-runbook.md`、`docs/ops/p1-5-manifest-knowledge-context-runbook.md`、`docs/contracts/phase2-p1-context-implementation-notes.md`、`docs/adr/0019-context-provider-vs-context-forge.md`
- 源码核对点：`node-agent/session-protocol.mjs`（CONTEXT 白名单/校验/错误码）、`node-agent/session-loader.mjs`（REFERENCE 登记、`materialized=false`）、`node-agent/node-agent.mjs:222`（`NODE_CAPABILITIES`；`ed05033`/`e035c6a` 行号；现 tip `6182282` 行号可能后移）、`node-agent/resident.mjs` + `node-agent/stop-resident.mjs`（监督与停止）、`node-agent/transport.mjs`（mTLS 配置）、`node-agent/rit.mjs`（RIT 配置/状态）、`governance/src/delivery/capabilities.ts`（capability gate）、`governance/src/delivery/session-manifest.ts`（CONTEXT metadata 校验）、`governance/src/delivery/session-api.ts`（E-01 human-only/资源门禁）、`governance/src/delivery/session-store.ts`（会话创建）、`governance/src/context/context-ragflow-provider.ts`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-reference-closure.ts`、`governance/src/delivery/knowledge-context-entry.ts`
- 打包/校验：`deploy/pkg/build-node-pkg.mjs`、`deploy/pkg/verify-node-pkg.mjs`
