# 节点任务卡 0009：节点心跳 capability 增加 `knowledge.reference.v1`

- `taskId`：`node-task-0009-knowledge-capability`
- 适用：测试节点 `node.win.1`（Windows，`C:\eaagp`，**管理员 PowerShell**）
- 目标：升级节点包到 **1.0.0-p1-22**，使节点心跳 `capabilities` 上报 `knowledge.reference.v1`，
  解除 SessionManifest 的 KNOWLEDGE 能力门（`409 SM_REQUIRED_ENTRY_UNAVAILABLE`），同时保持心跳正常、
  `flt_dsh_resource.attestation_state=VALID`。
- 前置：卡 0005（RIT）/0006（QMS MCP）/0007（包 1.0.0-p1-21）已执行；卡 0008（Machine 级 `RESIDENT_CONFIG`）
  按现场状态核对（未完成时 resident 由用户会话拉起，本卡第 2/4 步按实际启动方式执行）；
  `resident.env` 在 `C:\eaagp\secrets\resident.env`。
- 上游阻断记录：`docs/ops/post-p1-execution-evidence.md` §3.2 / §B1（A3 会话签发被节点能力门阻断）。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-11-27 历史包/记录）**：唯一规范任务为 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除），**不新增 Logon 触发**；启停请用规范任务并显式过滤 Disabled 遗留任务（避免 MATCH_COUNT=2）；PR #183 `deploy/node/install-resident-task.cmd`（tombstone 拒绝注册/运行）与 `install-system-task.cmd`（按导出 XML、需 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）均未执行。本卡历史包 `1.0.0-p1-22`/`60f3b923…` 保留历史；item 117 阶段 1 新 C1 LF 目标/基线身份见 PR #177 §2.3；S0-4 配置收敛在Owner 2A-2 独立节点维护窗口，升级窗口维持零配置变更；阶段 1 零节点/零生产写入、全部 NOT RUN。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

## 0. 能力语义（先读，避免把"声明"当"权限"）

- `knowledge.reference.v1` 表示**节点具备按 REFERENCE 语义装载 KNOWLEDGE Entry 的代码路径**：
  只登记 `entryRef/version/digest/indexBuildId` 元数据，**不下载正文**；正文检索在任务期走
  `POST /api/v1/runtime/resolve`（RIT + Session Entry + PDP + 审计）。
- 该代码路径 P1-5 已存在于 `node-agent/session-loader.mjs`（REFERENCE 分支）；本卡只是把**声明**补齐。
- 能力名不是授权：不授予任何工具/数据权限，不放宽 PDP；`required=true` 的 Entry 由治理面按能力门判定。
- 契约：[`../contracts/phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md) §5/§6；
  运行手册：[`p1-5-manifest-knowledge-context-runbook.md`](p1-5-manifest-knowledge-context-runbook.md) §1.2。
- **不在本卡范围**：真实 RAGFlow/ContextForge、场景 A 端到端（P1-9）、RIT `knowledge.retrieve` scope 扩权、
  Grant `knowledge` 维度（MKT 所有权）。本卡只解除"节点能力门"。

## 1. 下载并校验（包由 Manager 构建/发布）

```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-1.0.0-p1-22.zip" -OutFile "$env:TEMP\eaagp-node-pkg-1.0.0-p1-22.zip" -UseBasicParsing
Get-FileHash "$env:TEMP\eaagp-node-pkg-1.0.0-p1-22.zip" -Algorithm SHA256
# 期望 60f3b9233137909e1c3a7fcae46a2c24e7d5b231c4253a90cc8209fc7dcba730（200251 B，72 files）
```

- **包未在静态目录时（404）**：停止，确认 Manager 已在 Human 窗口前发布本包；节点侧不得自行构建/改名。
  卡发布时（2026-11-27）状态：**包已在 Manager 侧构建并通过校验，但尚未上传静态目录**；上传属 Manager 动作，
  节点侧只做 sha 校验后使用。
- **sha256 不符**：停止并回传实际 sha；不得继续解包。
- 构建/校验记录：`deploy/build-node-pkg.ps1` → `deploy/dist/eaagp-node-pkg-1.0.0-p1-22.zip`，
  `node deploy/pkg/verify-node-pkg.mjs <zip>` **15/15 PASS**（2026-11-27）；同源可比对：用未改动的
  1.0.0-p1-21 源码重建得 `0537316a…`，与线上 p1-21 包逐字节一致（构建确定性已验证）。

## 2. 备份 + 停 resident（管理员）

```powershell
$stamp = Get-Date -Format yyyyMMdd-HHmmss
$backup = "C:\eaagp\backups\node-p1-22-$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item "C:\eaagp\node-agent" $backup -Recurse -Force
Copy-Item "C:\eaagp\secrets\resident.env" "$backup\resident.env" -Force
"BACKUP=$backup"

cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*' } | Select-Object ProcessId
# 期望无输出
```

- 若 resident 由计划任务托管（当前唯一规范任务 `MfgDshNodeAgentSystem`，见卡 0008 同步注记；遗留 `MfgDshNodeAgentResident` 已禁用、不得启动），先 `Stop-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'`（并记录遗留任务 Disabled），避免停掉后又被任务拉起导致文件占用。
- 本卡**不修改** `resident.env`；`config.env`/`resident.env` 不得被包覆盖。

## 3. 解包并复制 payload（保留 config/resident.env）

```powershell
$tmp = "$env:TEMP\p1-22-pkg"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive "$env:TEMP\eaagp-node-pkg-1.0.0-p1-22.zip" -DestinationPath $tmp -Force
Get-ChildItem $tmp | Select-Object Name
if (Test-Path "$tmp\payload") { $payload = "$tmp\payload" } else { $payload = $tmp }

Copy-Item "$payload\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force -Exclude "config.env","resident.env"
if (Test-Path "$payload\bundles") { Copy-Item "$payload\bundles\*" "C:\eaagp\bundles\" -Recurse -Force }

(Get-Content "C:\eaagp\node-agent\package.json" -Raw | ConvertFrom-Json).version
# 期望 1.0.0-p1-22
Select-String -Path "C:\eaagp\node-agent\node-agent.mjs" -Pattern "knowledge\.reference\.v1"
# 期望命中 NODE_CAPABILITIES 行（两处：注释 + 常量）
```

## 4. 启动并验证（节点侧）

```powershell
cd C:\eaagp\node-agent
$env:RESIDENT_CONFIG = 'C:\eaagp\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 30
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 60
```

若 resident 由计划任务托管，改回 `Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'` 启动（遗留 `MfgDshNodeAgentResident` 保持 Disabled，不得启动），不重复拉进程。

期望：
- 启动正常、心跳持续（无 401 / `RUNTIME_LEGACY_JWT_FORBIDDEN` / `RUNTIME_AUDIT_UNAVAILABLE`）
- RIT 正常（日志含 `source=rit`，**无 token 明文**）
- 无 `SHR_ATTESTATION_INVALID`；会话清单拉取 200（有任务时）
- **不得**出现因 KNOWLEDGE Entry 导致的 `READY_LOADED_INVALID` / `READY_LOADED_UNKNOWN_ENTRY`

## 5. 治理面验证（Manager / 服务器侧，只读）

节点执行人无法读库，本节由 Manager 在 Human 窗口内执行并回传证据。

```bash
# 心跳 capability（治理面按 normalizeNodeCapabilities 过滤并排序，故数组顺序固定）
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -F ' | ' -c \
  "SELECT id, capabilities, last_seen FROM node WHERE id='node.win.1';"
# 期望：["knowledge.reference.v1", "ontology.artifact.v1"]，last_seen 在最近 1 分钟内

# 资源 attestation
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -F ' | ' -c \
  "SELECT resource_id, attestation_state, attestation_expires_at FROM flt_dsh_resource
    WHERE resource_id='dshres.tenant-a.node.win.1.dsh.win.1';"
# 期望：attestation_state=VALID，attestation_expires_at 在未来
```

可选（解除能力门的回归）：重建 TaskRun 后 `POST /api/v1/market/sessions` **不再**返回
`409 SM_REQUIRED_ENTRY_UNAVAILABLE`；若返回 `SM_KNOWLEDGE_NOT_GRANTED`，属 Grant 维度（MKT/P1-9），不是本卡失败。

基线（本卡发布时实测，2026-11-27）：
- `node.win.1.capabilities = ["ontology.artifact.v1"]`（缺 `knowledge.reference.v1`）
- `dshres.tenant-a.node.win.1.dsh.win.1.attestation_state = VALID`（expires `2026-11-27 23:26:03+00`）

## 6. 回传报告

```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0009-knowledge-capability'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='download-verify';status='SUCCESS';detail='p1-22 sha256 60f3b923...'},
    @{name='backup';status='SUCCESS';detail=$backup},
    @{name='stop-resident';status='SUCCESS';detail='stopped'},
    @{name='copy-payload';status='SUCCESS';detail='1.0.0-p1-22'},
    @{name='start-verify';status='SUCCESS';detail='resident started, heartbeat ok'}
  );
  summary='node capability knowledge.reference.v1 declared (pkg 1.0.0-p1-22)';
  evidence=@{ backupDir=$backup; version='1.0.0-p1-22'; zipSha256='60f3b9233137909e1c3a7fcae46a2c24e7d5b231c4253a90cc8209fc7dcba730';
              capabilitiesExpect='knowledge.reference.v1,ontology.artifact.v1'; logTail='<see report note>' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0009-knowledge-capability/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

- token 由 Manager 经安全通道单独下发，**不写进卡片、不进日志**。
- 治理面证据（capabilities/attestation 查询结果）由 Manager 追加为同 `taskId` 的第二份报告或证据目录条目。

## 7. 回滚

```powershell
cd C:\eaagp\node-agent
npm run resident:stop
# 还原代码与环境（备份目录来自第 2 步）
Copy-Item "$backup\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force
Copy-Item "$backup\resident.env" "C:\eaagp\secrets\resident.env" -Force
npm run resident
```

- 回滚后节点会回到 `capabilities=["ontology.artifact.v1"]`：KNOWLEDGE Entry 再次被能力门裁掉
  （`required=true` 的会话签发恢复 409）——这是**预期**的 fail-closed 行为，不是新故障。
- 不影响 ONTOLOGY（`ontology.artifact.v1` 未改动）、RIT、QMS MCP。
- 回滚后需再次确认心跳写入（治理面 `capabilities` 重新变回单项）与 attestation VALID。
- 失败最多重试 2 次；持续失败回传日志 tail + 治理面查询结果后停止，不删备份、不改 secrets。

## 8. 权限与红线

- **管理员权限**：`C:\eaagp`（程序目录/计划任务）写入、`npm run resident:stop` 停 SYSTEM/计划任务托管的
  resident、查看 `C:\eaagp\runtime\*.log` 均需**提升的 PowerShell**；普通用户可能因文件占用/ACL 失败。
  治理面 `sudo` 密码仅 Manager 在服务器侧使用，**不下发到节点**。
- 不打印/回传 token、私钥、证书内容；不上传 `C:\eaagp\secrets` 内容。
- 不删除备份；不改 `resident.env`（本卡无配置项变更）；不发布未经 sha 校验的包。
- 每次心跳都写运行侧审计（`runtime.node.heartbeat`）；不要用脚本高频手动打心跳。

## 附录 A：最小代码改动（1.0.0-p1-21 → 1.0.0-p1-22）

`node-agent` 的 capability 列表是**硬编码常量**（非配置项），因此必须出新包；改动仅 3 个文件：

| 文件 | 改动 |
|---|---|
| `node-agent/node-agent.mjs` | `NODE_CAPABILITIES`：`['ontology.artifact.v1']` → `['ontology.artifact.v1', 'knowledge.reference.v1']`（`Object.freeze` 保留；心跳 `nodeHeartbeatPayload()` 自动带出） |
| `node-agent/package.json` | `version`：`1.0.0-p1-21` → `1.0.0-p1-22`（构建器按它命名包） |
| `node-agent/test/ontology-node-capabilities.test.mjs` | 断言改为两项能力（含不可变/不泄漏共享数组） |

- 不新增/修改任何运行路径（REFERENCE 装载分支已存在）；不需要改 `config.env`/`resident.env`。
- 验证证据：`node --test 'test/*.test.mjs'` **287/287 pass**；包 `verify-node-pkg` 15/15 PASS；
  构建确定性用 p1-21 重建复现 `0537316a…`。
- 唯一"生效点"是治理面 `normalizeNodeCapabilities` → `node.capabilities` → `buildSessionManifest` 能力门；
  旧节点（不发该字段）语义不变。

## 附录 B：完成后（Manager 执行）

- 治理面记录 A3 能力门解除的证据；`node.win.1` 能力事实更新为两项。
- **已知后续（已由卡 0010 修复）**：p1-22 只补齐了能力**声明**，节点 `session-protocol.mjs` 的
  `ENTRY_TYPES` 尚未包含 `KNOWLEDGE`，因此收到含 KNOWLEDGE 的 SessionManifest 会在验签阶段
  `MF_ENTRY_TYPE_UNSUPPORTED … (INV-01)`。修复包 **1.0.0-p1-23** 见
  [`node-task-0010-knowledge-entry-support.md`](node-task-0010-knowledge-entry-support.md)。
- 场景 A 端到端（P1-9）仍需：Grant `knowledge` 维度（MKT）、PDP `knowledge.retrieve` policy、
  RIT scope `knowledge.retrieve`、真实 RAGFlow（O-02）；**本卡不构成场景 A 验收**。
- 回滚入口：本卡第 7 步；节点包历史：`p1-21 0537316a…`、`p1-19 8a67c428…`。
