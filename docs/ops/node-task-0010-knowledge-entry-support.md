# 节点任务卡 0010：node-agent 支持 Manifest KNOWLEDGE Entry（升级到 1.0.0-p1-23）

- `taskId`：`node-task-0010-knowledge-entry-support`
- 适用：测试节点 `node.win.1`（Windows，`C:\eaagp`，**管理员 PowerShell**）
- 目标：升级节点包到 **1.0.0-p1-23**，修复日志
  `entries[1].type KNOWLEDGE is not a typed delivery type (INV-01)`。
- 前置：卡 0009（包 1.0.0-p1-22，能力 `knowledge.reference.v1`）已执行 `SUCCESS`；
  卡 0008（Machine 级 `RESIDENT_CONFIG`）遗留项按现场状态处理（不阻塞本卡）。
- 上游阻断记录：`docs/ops/post-p1-execution-evidence.md` §10。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-11-30 历史包/记录）**：唯一规范任务为 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除），**不新增 Logon 触发**；启停请用规范任务并显式过滤 Disabled 遗留任务（避免 MATCH_COUNT=2）；PR #183 `install-resident-task.cmd`（tombstone）与 `install-system-task.cmd`（按导出 XML、需 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）均未执行。本卡历史包 `1.0.0-p1-23`/`134be5d3…` 保留历史；item 117 阶段 1 新 C1 LF 身份见 PR #177 §2.3；S0-4 配置收敛在Owner 2A-2 独立节点维护窗口，升级窗口维持零配置变更；阶段 1 零节点/零生产写入、全部 NOT RUN。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

## 0. 故障语义（先读，避免误判为治理面回归）

- **现象**：节点 1.0.0-p1-22 已把 `knowledge.reference.v1` 写进心跳 `capabilities`，治理面因此在
  SessionManifest 中下发 `KNOWLEDGE` Entry；但 p1-22 的 `node-agent/session-protocol.mjs`
  `ENTRY_TYPES` 白名单只到 `…/RUNTIME/ONTOLOGY`，于是验签阶段直接
  `MF_ENTRY_TYPE_UNSUPPORTED: entries[1].type KNOWLEDGE is not a typed delivery type (INV-01)`，
  Manifest 被整体拒绝（fail-closed），会话无法进入 Ready。
- **根因**：节点侧白名单缺 `KNOWLEDGE`（P1-5 契约
  [`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md) §2.1 早已冻结该类型），
  不是治理面签发错误，**不是** KNOWLEDGE 能力门回归。
- **p1-23 修的是声明与实现的一致性**：节点既能声明 `knowledge.reference.v1`，就必须能按 REFERENCE
  语义接受 KNOWLEDGE Entry。**能力名不是授权**：只登记引用，不下载正文、不放宽 PDP。
- 契约：[`../contracts/phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md) §1/§2/§6；
  运行手册：[`p1-5-manifest-knowledge-context-runbook.md`](p1-5-manifest-knowledge-context-runbook.md) §1.2。
- **不在本卡范围**：场景 A（P1-9）端到端、真实 RAGFlow/ContextForge、Grant `knowledge` 维度（MKT）、
  PDP `knowledge.retrieve` policy、RIT `knowledge.retrieve` scope、`CONTEXT` 下发（治理面
  `context.provider.v1` 能力门默认关闭，节点虽有同口径代码路径但本卡不验收）。

## 1. 下载并校验（包由 Manager 构建/发布，已上传静态目录）

```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-1.0.0-p1-23.zip" -OutFile "$env:TEMP\eaagp-node-pkg-1.0.0-p1-23.zip" -UseBasicParsing
(Get-FileHash "$env:TEMP\eaagp-node-pkg-1.0.0-p1-23.zip" -Algorithm SHA256).Hash.ToLower()
# 期望 134be5d3c5ce911db2e25dcc7d93663bb6612ab5877b8c768ee7b464e0ce5c4d（204939 B，72 files）
```

- 服务器路径：`/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-23.zip`（`0644`；同目录 `.sha256`/`.manifest.json`）。
- **sha256 不符**：停止并回传实际 sha；不得继续解包。
- 构建/校验记录（Manager，2026-11-30）：`node deploy/pkg/build-node-pkg.mjs` →
  `deploy/dist/eaagp-node-pkg-1.0.0-p1-23.zip`；`node deploy/pkg/verify-node-pkg.mjs <zip>` **15/15 PASS**，
  secret scan 0 findings；`payloadDigest=sha256:2c0981b5…e660`。

## 2. 备份 + 停 resident（管理员）

```powershell
$stamp = Get-Date -Format yyyyMMdd-HHmmss
$backup = "C:\eaagp\backups\node-p1-23-$stamp"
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
- 本卡**不修改** `resident.env` / `config.env`；包不覆盖这两个文件。

## 3. 解包并复制 payload（保留 config/resident.env）

```powershell
$tmp = "$env:TEMP\p1-23-pkg"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive "$env:TEMP\eaagp-node-pkg-1.0.0-p1-23.zip" -DestinationPath $tmp -Force
if (Test-Path "$tmp\payload") { $payload = "$tmp\payload" } else { $payload = $tmp }

Copy-Item "$payload\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force -Exclude "config.env","resident.env"
if (Test-Path "$payload\bundles") { Copy-Item "$payload\bundles\*" "C:\eaagp\bundles\" -Recurse -Force }

(Get-Content "C:\eaagp\node-agent\package.json" -Raw | ConvertFrom-Json).version
# 期望 1.0.0-p1-23
Select-String -Path "C:\eaagp\node-agent\session-protocol.mjs" -Pattern "'KNOWLEDGE', 'CONTEXT',"
# 期望命中 ENTRY_TYPES 行
```

## 4. 启动并验证（节点侧）

```powershell
cd C:\eaagp\node-agent
# 只读自检：白名单含 KNOWLEDGE（不建会话、不写文件）
node -e "import('file:///C:/eaagp/node-agent/session-protocol.mjs').then(m=>{ if(!m.ENTRY_TYPES.includes('KNOWLEDGE')) { console.error('KNOWLEDGE_NOT_SUPPORTED'); process.exit(1); } console.log('KNOWLEDGE_OK', m.ENTRY_TYPES.join(',')); })"
# 期望输出 KNOWLEDGE_OK ROLE,SKILL,TOOL,KB,POLICY,MODEL,MEMORY,RUNTIME,ONTOLOGY,KNOWLEDGE,CONTEXT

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
- **不得**再出现 `KNOWLEDGE is not a typed delivery type (INV-01)` / `MF_ENTRY_TYPE_UNSUPPORTED`
- **不得**出现 `LOAD_ARTIFACT_*`（KNOWLEDGE 无正文下载）；Ready 证据 `loaded[]` 的 KNOWLEDGE 记录
  `status=LOADED`、`materialized=false`，含 `assetVersionId/indexBuildId/providerRef/accessScope/required`

> 说明：节点侧只做「验签 + 登记引用 + 出 Ready 证据」。真实 KNOWLEDGE 检索发生在任务期经治理面
> `POST /api/v1/runtime/resolve`（RIT + PDP + 审计），不在本卡验收范围。

## 5. 治理面验证（Manager / 服务器侧，只读）

```bash
# 心跳与能力（应与 p1-22 一致，本卡不改能力声明）
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -F ' | ' -c \
  "SELECT id, capabilities, last_seen FROM node WHERE id='node.win.1';"
# 期望：["knowledge.reference.v1", "ontology.artifact.v1"]，last_seen 在最近 1 分钟内

# 资源 attestation
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -F ' | ' -c \
  "SELECT resource_id, attestation_state, attestation_expires_at FROM flt_dsh_resource
    WHERE resource_id='dshres.tenant-a.node.win.1.dsh.win.1';"
# 期望：attestation_state=VALID，attestation_expires_at 在未来
```

可选（解除 INV-01 的直接证据，需 Human 窗口授权新 Session）：新建 TaskRun 后
`POST /api/v1/market/sessions` → `202`，随后节点 E-02 拉取同一 `sessionManifestDigest` 的 Manifest 并
`POST …/ready` 成功；若返回 `SM_REQUIRED_ENTRY_UNAVAILABLE` / `SM_KNOWLEDGE_NOT_GRANTED`，
属 Grant/MKT 维度（P1-9），不是本卡失败。

## 6. 回传报告

```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0010-knowledge-entry-support'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='download-verify';status='SUCCESS';detail='p1-23 sha256 134be5d3...'},
    @{name='backup';status='SUCCESS';detail=$backup},
    @{name='stop-resident';status='SUCCESS';detail='stopped'},
    @{name='copy-payload';status='SUCCESS';detail='1.0.0-p1-23'},
    @{name='knowledge-entry-check';status='SUCCESS';detail='ENTRY_TYPES contains KNOWLEDGE'},
    @{name='start-verify';status='SUCCESS';detail='resident started, heartbeat ok, no INV-01'}
  );
  summary='node-agent accepts Manifest KNOWLEDGE (REFERENCE) entries; package 1.0.0-p1-23';
  evidence=@{ backupDir=$backup; version='1.0.0-p1-23'; zipSha256='134be5d3c5ce911db2e25dcc7d93663bb6612ab5877b8c768ee7b464e0ce5c4d';
              knowledgeEntryCheck='KNOWLEDGE_OK'; logTail='<see report note>' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0010-knowledge-entry-support/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

- token 由 Manager 经安全通道单独下发，**不写进卡片、不进日志**。

## 7. 回滚

```powershell
cd C:\eaagp\node-agent
npm run resident:stop
Copy-Item "$backup\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force
Copy-Item "$backup\resident.env" "C:\eaagp\secrets\resident.env" -Force
npm run resident
```

- 回滚后节点回到 p1-22：再次收到 KNOWLEDGE Entry 会 FAIL-CLOSED
  （`MF_ENTRY_TYPE_UNSUPPORTED … INV-01`，会话无法 Ready）——这是**已知的旧行为**，不是新故障。
- 不影响 ONTOLOGY（p1-22 已支持）、RIT、QMS/ERP MCP、能力声明、attestation。
- 失败最多重试 2 次；持续失败回传日志 tail + 治理面查询结果后停止，不删备份、不改 secrets。

## 8. 权限与红线

- **管理员权限**：`C:\eaagp`（程序目录/计划任务）写入、`npm run resident:stop` 停 SYSTEM/计划任务托管的
  resident、查看 `C:\eaagp\runtime\*.log` 均需**提升的 PowerShell**。
- 不打印/回传 token、私钥、证书内容；不上传 `C:\eaagp\secrets` 内容。
- 不删除备份；不改 `resident.env`（本卡无配置项变更）；不发布未经 sha 校验的包。
- 不在本卡内创建/绕过 Grant、PDP policy、RIT scope。

## 附录 A：最小代码改动（1.0.0-p1-22 → 1.0.0-p1-23）

| 文件 | 改动 |
|---|---|
| `node-agent/session-protocol.mjs` | `ENTRY_TYPES` 追加 `KNOWLEDGE`/`CONTEXT`；`DELIVERY_BY_TYPE`/`DEFAULT_MANDATORY` 增加 REFERENCE 映射；新增 `normalizeReferenceEntry`（assetId=ref / assetVersionId=ref@version / indexBuildId / providerRef / accessScope / required=mandatory / metadata 白名单+8 KiB），未知类型仍 `MF_ENTRY_TYPE_UNSUPPORTED` |
| `node-agent/session-loader.mjs` | REFERENCE 通道对 KNOWLEDGE/CONTEXT **只登记引用**（不调用内容路由、不落盘），字段写入 `loaded[]` 并汇总 `knowledgeRefs[]`/`contextRefs[]` |
| `node-agent/package.json` | `version`：`1.0.0-p1-22` → `1.0.0-p1-23` |
| `node-agent/test/knowledge-reference.test.mjs` | 新增 8 项回归（KNOWLEDGE accepted / 未知类型拒绝 / 字段传递 / 结构 fail-closed / CONTEXT 同口径 / 可选降级 / KB·MEMORY 兼容） |
| `node-agent/test/ontology-compat.test.mjs` | `ENTRY_TYPES` 兼容矩阵断言更新（含 KNOWLEDGE/CONTEXT） |
| `node-agent/README.md` | delivery 语义表 + 「Knowledge / Context 引用登记（P1-5）」小节 + 能力上报说明 |

- 运行路径边界未变：MANIFEST 验签、Ready 11 步、ONTOLOGY/SKILL/TOOL/CONNECTOR 装载全部沿用原逻辑。
- 验证证据（Manager 侧，2026-11-30）：`node --test 'test/*.test.mjs'` **295/295 pass**；
  `verify-node-pkg` **15/15 PASS**；跨层脚本「治理面签发（含 KNOWLEDGE）→ 节点验签/装载/Ready → 治理面
  `validateReadyEvidence` 11 步 → `READY`/`ACTIVE`」通过（详见 `post-p1-execution-evidence.md` §10）。

## 附录 B：完成后（Manager 执行）

- 治理面记录 INV-01 关闭：KNOWLEDGE Entry 不再被节点白名单拒绝；节点报告 0010 归档到
  `/opt/eaagp/evidence/node-tasks/node-task-0010-knowledge-entry-support/`。
- 场景 A（P1-9）仍缺：Grant `knowledge` 维度（MKT）、PDP `knowledge.retrieve` policy、RIT scope、
  真实 RAGFlow/ContextForge；**本卡不构成场景 A 验收**。
- 回滚入口：本卡第 7 步；节点包历史：`p1-22 60f3b923…`、`p1-21 0537316a…`、`p1-19 8a67c428…`。
