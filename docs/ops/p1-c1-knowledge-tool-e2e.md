# P1-C1：Knowledge + Tool 同任务真机验收（tenant-a 测试资产）

- 日期：2026-11-30（CST 13:13–13:20 / UTC 05:13–05:20）
- 授权：Human 授权 EAAGP 执行 Agent 在 **tenant-a 验收环境**新建含 TOOLS Entry 的测试 RolePackage/Release，
  完成 Knowledge + Tool 同任务真机验收；**不含生产发布/准入**。
- 治理面：`10.0.6.185`，容器 `deploy-governance-1`（Node 22.23.5）、`deploy-postgres-1`（`mfg_governance`）
- 节点：`node.win.1`（包 `1.0.0-p1-23`，`knowledge.reference.v1`）
- 仓库基线：`d22d4e8`（本轮新增脚本/文档；未 push）
- 结果：**PASS**（唯一保留项：知识上下文为任务前治理面检索后注入，见 §8）

## 0. 结论摘要

| 验收项 | 结果 | 关键证据 |
|---|---|---|
| Tool Asset 固定 | **PASS** | `tool.qms.search_quality_records@1.0.1`，`passed`/`PUBLISHED`，digest `sha256:80039f36…bebb4` |
| Knowledge 固定 | **PASS** | `knowledge.mfg-quality@1.0.0`，`passed`/`PUBLISHED`，digest `sha256:c9f343cb…39b61` |
| 新测试 RolePackage（knowledge + tools 精确引用） | **PASS** | `role.qms-e2e@2.0.0`；assets 同时含两个精确 `versionId`；digest `sha256:7a8e8a79…61abc` |
| BuildArtifact `dependency_manifest` knowledge+tools | **PASS** | `ba.1796015493177`；`tools[0]` 与 `knowledge[0]` digest 均与固定版本一致 |
| 工件评估 `passed` | **PASS** | `evr.1796015493193`；5 项 checks 全 passed；closure 含 knowledge+tools；`closureDigest=sha256:9ee4e1b0…beed9` |
| Release `ACTIVE` | **PASS** | `rel.1796015493206`；approve/ed25519 + canary/online-evaluate/rollout/activate |
| ReleaseManifest KNOWLEDGE + TOOLS Entry | **PASS** | `rmf.1796015493296.85ada0c5`；`entryTypes=ROLE,TOOL,KNOWLEDGE,POLICY,RUNTIME`；`verify` → `digestBound=true`、`signatureValid=true` |
| 受控窗口 | **PASS** | 开窗 sha `d70f5644…`（48 行）；关窗恢复 `044eb636…`（46 行、`BYTE_IDENTICAL=true`、容器开关 `UNSET`、写口 `403 FEATURE_DISABLED`） |
| Listing（knowledge 五维 + tool） | **PASS** | `lst_a3ca54dfd20a469e` / `lrev_002`；capabilityManifest 含 tool + knowledge + `dataScopes=["qms.quality.read"]` |
| Grant（五维 + tool） | **PASS** | `agr.mx2tdj5i205cb8b3a9fc`；`allowedCapabilities` 含 tool/knowledge/dataScope；`capabilityDigest=sha256:a21e542f…c653` |
| Session `READY` | **PASS** | `ses.1796015699924.459469b8`；`MANIFEST_READY` → `READY`（约 2s）；`sman.1796015699924.41fe2e00` |
| SessionManifest 含 TOOL + KNOWLEDGE | **PASS** | `entryTypes=ROLE,TOOL,KNOWLEDGE,POLICY,RUNTIME`；TOOL 精确 `qms.search_quality_records@1.0.1` + digest；KNOWLEDGE REFERENCE 完整 |
| 知识检索（真实 RAGFlow） | **PASS** | RIT + `resolveRuntimeReference` → 2 条真实 items，含 sourceRef/sourceVersion/contentDigest；PDP `PERMIT` + 审计 |
| TaskRun 走节点 + 模型调用工具成功 | **PASS** | `run.1796015774579`；`tool_invocations` `SUCCEEDED`；`qms.tool.invoke` `PERMIT`；真实 3 条记录 `29274/29273/29272` |
| 模型使用 KNOWLEDGE 上下文 | **PASS（有方法边界）** | 模型回答逐条引用 sourceRef/sourceVersion/assetVersionId/contentDigest，并用流程/SIP 内容解释处置要求；见 §8.2 |
| 清理 | **PASS** | Listing `UNLISTED`、Grant `REVOKED`、Session `TERMINATED`；测试 policy 已删除；审批/审计保留 |
| 最终窗口关闭态 | **PASS** | 05:20:41Z 复核：sha `044eb636…`、46 行、0 个 `MARKET_*`、`BYTE_IDENTICAL=true`、容器 `LISTING/GRANT/RELEVANCE=UNSET`、写口 `403` |
| 全局数据完整性 | **PASS** | `PUBLISHED=0`、`ACTIVE grant=0`、未终结 Session=0、`policy=1`（仅既有 #13）；`check-market-integrity: OK` |

## 1. 固定资产（只读核对）

| 资产 | 版本 | eval / lifecycle | contentDigest |
|---|---|---|---|
| `tool.qms.search_quality_records` | `1.0.1` | `passed` / `PUBLISHED` | `sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4` |
| `knowledge.mfg-quality` | `1.0.0` | `passed` / `PUBLISHED` | `sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61` |

Tool 契约：`runtimeToolName=qms.search_quality_records`、`namespace=qms`、`security.permissionRef=qms.tool.invoke`、
`security.dataScopes=["qms.quality.read"]`、`executionMode=gateway`。

## 2. 测试 RolePackage → BuildArtifact → 评估 → Release → Manifest

脚本：`deploy/p1-c1-knowledge-tool-prepare.mjs`（容器内执行；无 SQL 写、无门禁绕过）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/roles`（`role.qms-e2e` 已存在） | `409` | 复用既有 RoleDefinition |
| `POST /api/v1/roles/role.qms-e2e/packages`（`versionLabel=2.0.0`，assets=`tools:[tool@1.0.1]` + `knowledge:[knowledge@1.0.0]`） | `200` | `role.qms-e2e@2.0.0`；digest `sha256:7a8e8a79…61abc` |
| `POST /api/v1/build-artifacts` | `200` | `ba.1796015493177`；`dependency_manifest` 键：`patch,tools,knowledge,ontologies,closureDigest,rolePackageId,schemaVersion` |
| `POST /api/v1/evaluation-runs` | `200` | `evr.1796015493193` / `passed`；closure assets：knowledge（`aer.6254fe71…`）+ tools（`aer.1795745618920`）均 `passed`；`closureDigest=sha256:9ee4e1b0…beed9` |
| `POST /api/v1/package-releases` → `approve` | `200` | `rel.1796015493206`；`approved_by=00002018`；`ed25519` / `key.00b0ae8b8f0946d0` |
| `canary` → `online-evaluate` → `rollout` → `activate` | `200` ×4 | `ACTIVE`（revision 6） |
| `POST /api/v1/releases/{id}/release-manifests` | `200` | `rmf.1796015493296.85ada0c5`；manifest digest `sha256:b7f6f98b…b7c29`；`releaseContentDigest=sha256:2bbf8084…53a3c` |
| `POST /api/v1/release-manifests/{id}/verify` | `200` | **`digestBound=true`、`signatureValid=true`** |

ReleaseManifest entries（逐项核对）：

| Entry | 关键字段 |
|---|---|
| `ROLE` | `role.qms-e2e@2.0.0`，digest `sha256:7a8e8a79…61abc` |
| `TOOL` | `ref=tool.qms.search_quality_records`、`version=1.0.1`、`digest=sha256:80039f36…bebb4`、`delivery=GATEWAY`、`metadata.executionMode=gateway`、`runtimeToolName=qms.search_quality_records` |
| `KNOWLEDGE` | `assetVersionId=knowledge.mfg-quality@1.0.0`、`indexBuildId=kib.24a4b086-8128-45da-ab2e-fc59588d75e5`、`providerRef=ragflow-provider@1.0.0`、`delivery=REFERENCE`、`digest=sha256:c9f343cb…39b61`、`required/mandatory=true`、`accessScope=tenant:tenant-a` |
| `POLICY` | `policy.role.qms-e2e@1.0.0` |
| `RUNTIME` | `dsh@0.2.1-rc.2` |

> 预飞说明：另有一次同结构的 `role.quality-tool@1.0.0` 链（`ba.1796015458353` / `evr.1796015458371` /
> `rel.1796015458386` / `rmf.1796015458467.ba4bf6d1`）用于验证“knowledge+tool 同时进 BuildArtifact/Manifest”，
> 但未绑定 runtime、未用于 TaskRun；保留为测试 Release（非生产准入）。

## 3. 运行时 Assignment（测试切换与恢复）

为让 TaskRun 真正执行新 Release，把既有 assignment `asg.1795750681335`（`dsh.win.1` / `role.qms-e2e`）
原地切到 `rel.1796015493206`，节点约 6s 内下载并激活新 Artifact：

| 阶段 | 结果 |
|---|---|
| switch | `desired=rel.1796015493206` → `observed=ba.1796015493177`，`state=ready`、`observed_accept_new_tasks=true` |
| TaskRun | `package_release_id=rel.1796015493206`、`role_package_id=role.qms-e2e@2.0.0` |
| restore | 切回 `rel.1795746714033` / `ba.1795746714004`，最终 `state=ready` |

> 只使用 `POST /api/v1/runtime-assignments`，未直接改表；`role_id` 保持 `role.qms-e2e` 以命中既有 assignment 行。

## 4. 受控窗口

| 阶段 | 值 |
|---|---|
| 基线 | `.env.prod` sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 备份 | `/opt/eaagp/backups/env.prod.p1-c1-kt-20261130T051317Z` |
| 开窗 | 追加 `MARKET_LISTING_ENABLED=true` / `MARKET_GRANT_ENABLED=true` → sha `d70f5644…`，48 行；重建 `governance`；`healthz=200`；容器内两开关 `true` |
| 我们关窗 | 恢复备份 → sha `044eb636…`、46 行、`MARKET_*`=0、`BYTE_IDENTICAL=true`；随后重建（见 §7 并发事件） |
| 最终关窗复核（05:20:41Z） | sha `044eb636…`、46 行、0 个 `MARKET_*`、`BYTE_IDENTICAL=true`；容器 `LISTING=UNSET GRANT=UNSET RELEVANCE=UNSET`；`healthz=200`；写口 `403 FEATURE_DISABLED`、读口 `200` |

## 5. Listing / Grant / Session

脚本：`deploy/p1-c1-knowledge-tool-e2e.mjs`（容器内 `/tmp`；无 SQL 写）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings`（`TEST_FIXTURE_P1_C1_KNOWLEDGE_TOOL_E2E`） | `201` | `lst_a3ca54dfd20a469e` / `lrev_001` / digest `sha256:2bc1f896…d8375`；capabilityManifest 含 tool + knowledge + `dataScopes=["qms.quality.read"]` |
| `…/revisions/lrev_001/submit` | `202` | `apr.mx2tdj1b.2f9e74e26b874540`，payloadHash `sha256:dc3594e8…3859a` |
| `decision-nonce` + `decide`（`00001509` ≠ 提交人 `00002018`） | `200` | `APPROVED` / `ACTIVATION_PENDING`（SoD） |
| `…/publish` | `200` | `PUBLISHED`（`lrev_002`，digest 不变） |
| `POST /api/v1/market/agent-grants`（tools+knowledge 精确 refs，dataScope `qms.quality.read`） | `201` | `agr.mx2tdj5i205cb8b3a9fc` / `DRAFT`；返回与落库均保留五维 + tool；`capabilityDigest=sha256:a21e542f…c653` |
| `…/submit` + `decide`（`00002018`） | `202` / `200` | `apr.mx2tdj6l.761670d9f5b04f5c`；payloadHash `sha256:9c7ee18d…1cf78f` → `APPROVED` |
| `…/activate` | `200` | `ACTIVE`；`releaseId=rel.1796015493206` |
| **`POST /api/v1/market/sessions`** | **`202`** | **`ses.1796015699924.459469b8` / `MANIFEST_READY` → `READY`**；lease `lease.1796015699925.b334b1e6` |
| SessionManifest | — | `sman.1796015699924.41fe2e00`；digest `sha256:5892db73…5c486`；`entryTypes=ROLE,TOOL,KNOWLEDGE,POLICY,RUNTIME` |

SessionManifest 关键事实：

| 项 | 值 |
|---|---|
| TOOL Entry | `ref=tool.qms.search_quality_records`、`version=1.0.1`、`digest=sha256:80039f36…bebb4`、`delivery=GATEWAY`、`metadata.executionMode=gateway`、`runtimeToolName=qms.search_quality_records` |
| KNOWLEDGE Entry | `assetVersionId=knowledge.mfg-quality@1.0.0`、`indexBuildId=kib.24a4b086-…`、`providerRef=ragflow-provider@1.0.0`、`digest=sha256:c9f343cb…39b61`、`required/mandatory=true`、`accessScope=tenant:tenant-a` |
| `authorization.allowedCapabilities` | `tools=["tool.qms.search_quality_records@1.0.1"]`、`knowledge=["knowledge.mfg-quality@1.0.0"]`、`dataScopes=["qms.quality.read"]` |
| Ready 证据 | `evidence_summary.status=READY`、`computedResult=READY`、`declaredResult=READY`、`clientEvidenceId=rev.1796015701133.f71253b3` |

> 观察：SessionManifest 的 TOOL Entry 经 `normalizeEntry` 后**不含 `assetVersionId`**（保留 `ref/version/digest`）。
> QMS 工具门按 `ref+version+digest` 校验，功能不受影响；但消费者不应假设 Session TOOL Entry 带 `assetVersionId`。

## 6. 知识检索（真实 RIT + RAGFlow）与 TaskRun

### 6.1 知识检索

在容器内用部署包的 `issueRuntimeIdentity` 签发真实 RIT（`sub=runtime:node:node.win.1`、`aud=eaagp-runtime-resolve`、
`scope=["knowledge.retrieve"]`、`tenant=tenant-a`），调用 `resolveRuntimeReference`（`RAGFLOW_MODE=remote`）：

| 项 | 结果 |
|---|---|
| 请求 | `KNOWLEDGE_SEARCH`，`entryRef=knowledge.mfg-quality`、`assetVersionId=knowledge.mfg-quality@1.0.0`、`indexBuildId=kib.24a4b086…` |
| 结果 | 2 条真实 items，`dataComplete=true`、`limitations=[]` |
| item 1 | `sourceRef=sip-3000031742-1604I-A2-barrel1.pdf`、`sourceVersion=ds-8201d59d73d7`、`contentDigest=sha256:48a98dc3…ad6b` |
| item 2 | `sourceRef=lc257a-0200-process-flow.xlsx`、`sourceVersion=ds-8201d59d73d7`、`contentDigest=sha256:dc8bdbf6…2a68` |
| PDP / 审计 | `runtime_audit_event` `knowledge.retrieve` `PERMIT`（`ra_830c2683…`），`item_count=2`、`data_complete=true` |
| 既有 policy | 仅 `policy#13`：`node.win.1` / `knowledge:knowledge.mfg-quality@1.0.0` / `knowledge.retrieve` / `tenant-a` |

> 该检索证明 Session KNOWLEDGE Entry 的 provider/index/digest 可用、RIT 会话绑定与 PDP 生效；检索结果随后作为
> **任务前上下文**注入 TaskRun（见 §8.2 方法边界）。

### 6.2 TaskRun

`POST /api/v1/task-runs`（`assignmentId=asg.1795750681335`、`marketSessionId=ses.1796015699924.459469b8`、
`leaseId=lease.1796015699925.b334b1e6`）→ `run.1796015774579`；dispatch 后节点约 18s 完成：

| 项 | 值 |
|---|---|
| 状态 | `AWAITING_REVIEW` / `output_status=GATED`（输出投递闸门，非执行失败） |
| 执行身份 | `runtime_instance_id=dsh.win.1`、`package_release_id=rel.1796015493206`、`role_package_id=role.qms-e2e@2.0.0` |
| 模型工具调用 | `mcp__qms__qms_search_quality_records_*`，参数 `productNo=3000042352`、`batch=26092204`、`limit=3` |
| `tool_invocations` | `tinv_1634d0e0306a5fbbdd728d4f4fbb4062` / **`SUCCEEDED`**；`tool_version_id=tool.qms.search_quality_records@1.0.1`；`tool_content_digest=sha256:80039f36…bebb4`；`session_manifest_id=sman.1796015699924.41fe2e00` |
| `authorization_decisions` | `ad_tool_bc9342f6d7fde60a99d60249317736ab`：`subject=node.win.1`、`resource=qms-tool:qms.search_quality_records`、`action=qms.tool.invoke`、**`PERMIT / EXPLICIT_ALLOW`** |
| `runtime_audit_event` | `ra_d387eab61a7c56bca8a6649a0a8d0161`：`qms.tool.invoke` / **`PERMIT`** / `item_count=3` |
| 真实返回 | `total=3`：`29274 宽度不良/宽度偏小`、`29273 划伤`、`29272 位置度偏大`（产品 `3000042352` / 批次 `26092204`，`inspectionResult=不合格`） |

负向对照（同一 Session，策略修正前）：

| 项 | 值 |
|---|---|
| TaskRun | `run.1796015726812` |
| 工具门 | **`DENY / NO_MATCHING_POLICY`**，`tool_invocations` `DENIED`，QMS 未执行 |
| 原因 | 测试 policy 误用 `qms-tool:tool.qms.search_quality_records`，而工具 PDP 资源是 `qms-tool:<runtimeToolName>` = `qms-tool:qms.search_quality_records` |

该负向失败是真实门禁生效的证据；修正资源名后重跑得到上表 `SUCCEEDED`，**未改工具实现、未绕过 PDP**。

### 6.3 模型对 KNOWLEDGE 的使用

模型最终回答（`task_run.result.events` 最后一条 `assistant/message`）明确：

1. 报告 `total=3` 及三条 `recordId/defectType/description`；
2. 引用知识片段 2 的 `Inspect/Rework/Scrap` 流程，说明不合格记录应进入受控返工/报废等处置分支；
3. 引用知识片段 1 的 IQC SIP（抽样方案/AQL/判定基准），同时**明确指出**该 SIP 对应 `LC35710199/3000031742`，
   与查询物料 `3000042352` 不是同一料号，因此不能直接套用具体判定基准（体现“不越界编造”）；
4. 末尾逐条列出：
   - `sourceRef=sip-3000031742-1604I-A2-barrel1.pdf`、`sourceVersion=ds-8201d59d73d7`、`assetVersionId=knowledge.mfg-quality@1.0.0`、`contentDigest=sha256:48a98dc3…ad6b`
   - `sourceRef=lc257a-0200-process-flow.xlsx`、`sourceVersion=ds-8201d59d73d7`、`assetVersionId=knowledge.mfg-quality@1.0.0`、`contentDigest=sha256:dc8bdbf6…2a68`

回答中未出现知识资产级 digest `sha256:c9f343cb…`，但出现了 `assetVersionId` 与逐条 `contentDigest`；
资产级 digest 由 SessionManifest/Resolve 证据绑定（§5/§6.1），不要求模型复述。

## 7. 清理与最终状态

| 动作 | 结果 |
|---|---|
| `POST …/listings/{id}/unlist`（`TEST_FIXTURE_P1_C1_CLEANUP`） | `lst_a3ca54dfd20a469e`、`lst_8860e06110d74206` 均 `UNLISTED` |
| `POST …/agent-grants/{id}/revoke`（同 reason） | `agr.mx2tdj5i205cb8b3a9fc` `REVOKED`（`revocation_epoch=1`） |
| Session | 随 Grant 撤销 `TERMINATED`（`revocation_epoch=2`） |
| 测试 policy | `id=17`（`qms-tool:qms.search_quality_records`）删除；删除后工具门探针 **`DENY / NO_MATCHING_POLICY`** |
| 保留 | 2 条审批（`apr.mx2tdj1b…` / `apr.mx2tdj6l…`，`APPROVED`）、`policy#13`、全部 `runtime_audit_event` / `authorization_decisions` / `authz_log` |
| 最终（05:20:41Z） | `PUBLISHED=0`、`ACTIVE grant=0`、未终结 Session=0、`policy=1`（仅 #13）、`check-market-integrity: OK` |
| Assignment | `asg.1795750681335` 已回 `rel.1795746714033` / `ba.1795746714004` / `ready` |
| 节点能力 | 未变：`["knowledge.reference.v1","ontology.artifact.v1"]` |

### 7.1 窗口并发事件（必须随结论保留）

本轮清理后（05:16:44Z），我们的关窗脚本已把 `.env.prod` 恢复到 `044eb636…` 且 `BYTE_IDENTICAL=true`；
但 **05:17:49Z 另一个执行体重新开窗**（追加 `MARKET_*`），05:18:15Z 新建
`TEST_FIXTURE_P1_3C_KNOWLEDGE_GRANT` / `lst_e91e496323064670` / `agr.mx2thq7hde6c28ac11c9` /
`ses.1796015895939.690bb6f3`，导致：

1. 我们的关窗 `docker compose up` 与对方并发重建竞争，出现一次容器命名冲突；
   我们仅删除残留的 `Created` 容器并完成恢复（未动对方数据），详见 `close-window.log`。
2. 该并发执行体随后完成自己的清理与关窗；05:19:51Z 只读复核时 `.env.prod` 已恢复，但运行容器仍是开窗 env
   （文件恢复后未重建），已上报 Manager/窗口归属 Agent。
3. 05:20:41Z 窗口归属 Agent 完成重建后，最终复核：容器 `LISTING/GRANT/RELEVANCE=UNSET`、写口 `403 FEATURE_DISABLED`、
   `sha=044eb636…`（46 行、`BYTE_IDENTICAL=true`）、全局 `PUBLISHED=0 / ACTIVE=0 / open Session=0`。

## 8. 发现、边界与未覆盖

### 8.1 BuildArtifact 的 contentDigest 不绑定 knowledge 依赖（GAP，需后续设计确认）

`ba.1796015493177`（knowledge+tool）的 `content_digest` 为 `sha256:2bbf8084…53a3c`，与既有 **tools-only**
`ba.1795746714004` **完全相同**；`role.quality-tool` 与 `role.qms-e2e@2.0.0` 的 RolePackage digest 也相同
（assets 相同）。即：

- `dependency_manifest.knowledge` 已冻结、工件评估 closure 已包含 knowledge（`closureDigest` 不同）；
- 但 **BuildArtifact/Release 的 `content_digest` 不覆盖 knowledge**，知识绑定仅由 ReleaseManifest 的
  `KNOWLEDGE` Entry digest + manifest `contentDigest` 承担。

本轮的 `digestBound=true` 是 ReleaseManifest 级别的绑定；若产品要求“工件 digest 唯一代表 knowledge+tool 闭包”，
需单独变更构建 digest 口径（本轮未改代码，未伪造）。

> **勘误（2026-11-30，技术项 1 / ADR-0020）**：该 GAP 已由 BuildArtifact contentDigest v2 修复。
> 新构建在 `dependency_manifest.knowledge` 非空时把精确 `assetId/assetVersionId/version/digest`
> 纳入 `content_digest`，并写 `contentDigestSchema=eaagp.build-content-digest/v2`；无 knowledge 的
> 构建保持 v1 摘要。历史工件（含 `ba.1796015493177`、`ba.1795746714004`）**不重算、不重写**，
> 仍按各自 marker 以 v1 口径验证。受控验证与证据见
> [`p1-buildartifact-knowledge-digest.md`](./p1-buildartifact-knowledge-digest.md)。

### 8.2 知识上下文的使用方式（方法边界）

节点 `session-loader` 对 KNOWLEDGE 只登记引用（不下载正文）；当前没有面向模型的“知识检索工具”。
本轮由治理面在任务前以真实 RIT + PDP 调用 `resolveRuntimeReference` 取得 2 条真实片段，再作为**任务输入上下文**
注入 TaskRun；模型据此回答并引用来源。因此：

- **已验证**：KNOWLEDGE Entry 下发/装载、Provider/索引/digest 可用、RIT/PDP/审计、模型对真实片段的使用与引用；
- **未验证**：模型在任务回合内自行发起知识检索的闭环（产品当前无此工具）；
- HTTP `POST /api/v1/runtime/resolve` 入口仍未验收（同 §9.6/§11.5 的方法边界），本轮使用部署包进程内调用。

### 8.3 工具 PDP 资源命名

工具门资源为 `qms-tool:<runtimeToolName>`（`qms-tool:qms.search_quality_records`），不是 asset id。
本轮第一次用 asset id 建 policy 导致真实 `DENY / NO_MATCHING_POLICY`；修正后 `PERMIT`。后续策略/审计应按 runtime 名登记。

### 8.4 NOT RUN

1. 浏览器 UI 验证、`npm test` 全量 / `tsc`：**NOT RUN**。
2. `git push` / PR / 合并：**NOT RUN**（按授权仅本地 commit）。
3. `RUNTIME_IDENTITY_MODE=enforce` 投影、HTTP resolve 入口：**NOT RUN**。
4. 生产准入/正式四眼审批：**未发起**；本轮 tenant-a 测试夹具（真实账号 `00002018`/`00001509` API 代签）不得作为生产准入结论。
5. D1-3“未知不编造”阈值/拒答信号：**未在本轮复验**（既有 GAP 保留）。

## 9. 证据路径（治理面 `10.0.6.185`）

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/backups/env.prod.p1-c1-kt-20261130T051317Z` | 开窗前 `.env.prod` 基线（sha `044eb636…`） |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/prepare.log` | 预飞 `role.quality-tool@1.0.0` 全链（含 manifest verify） |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/assignment-switch.log` | assignment 切到新 Release 并 ready |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/open-window.log` | 基线/备份/开窗/healthz/容器开关 |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/e2e.log` | 首次窗口链（Listing→Grant；因 revision 取错在 grant 处失败，保留负面过程） |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/e2e-resume.log` | 策略资源名错误的负向工具门（`NO_MATCHING_POLICY`） |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/e2e-resume2.log` | **最终有效运行**：Session READY、Manifest、RIT/Resolve、TaskRun、`SUCCEEDED`、模型回答 |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/cleanup.log` | unlist / revoke / session TERMINATED / policy 删除 / 默认拒绝探针 |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/chain-facts.log` | DB 权威事实：RolePackage、BuildArtifact、Release、Manifest entries、Listing/Grant/Session/TaskRun/ToolInvocation/Decision/Audit/Approvals |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/close-window.log` | 关窗恢复、`BYTE_IDENTICAL=true`、并发重建冲突与恢复过程 |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/assignment-restore.log` | assignment 回退（DB 终态见 final-verify） |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/final-close-check.log` | 05:19:51Z 中间复核（文件已恢复、容器仍开窗的并发发现） |
| `/opt/eaagp/evidence/p1-c1-knowledge-tool/final-verify.log` | **05:20:41Z 最终复核**：sha/行数/`BYTE_IDENTICAL`、容器开关 UNSET、写口 403、全局计数、`check-market-integrity: OK` |

仓库（本 commit）：

| 路径 | 内容 |
|---|---|
| `deploy/p1-c1-knowledge-tool-prepare.mjs` | RolePackage→BuildArtifact→评估→Release→Manifest→verify |
| `deploy/p1-c1-knowledge-tool-assign.mjs` | assignment 切换/恢复并等待节点 ready |
| `deploy/p1-c1-knowledge-tool-e2e.mjs` | 窗口内 Listing→Grant→Session→RIT/Resolve→TaskRun→证据校验；`MODE=cleanup/resume` |
| `deploy/p1-c1-window-probe.mjs` | 关窗后写口 `403 FEATURE_DISABLED` 回归探针 |
| `docs/ops/p1-c1-knowledge-tool-e2e.md` | 本文 |

## 10. 复现命令（脱敏）

```bash
# 1) 准备（容器内，无需窗口）
docker cp deploy/p1-c1-knowledge-tool-prepare.mjs deploy-governance-1:/tmp/
docker exec -e ROLE_ID=role.qms-e2e -e ROLE_VERSION=2.0.0 \
  deploy-governance-1 node /tmp/p1-c1-knowledge-tool-prepare.mjs

# 2) 切 assignment（容器内）
docker cp deploy/p1-c1-knowledge-tool-assign.mjs deploy-governance-1:/tmp/
docker exec -e TARGET_ROLE_ID=role.qms-e2e \
  -e TARGET_RELEASE_ID=<releaseId> -e TARGET_ARTIFACT_ID=<artifactId> -e TARGET_DIGEST=<digest> \
  deploy-governance-1 node /tmp/p1-c1-knowledge-tool-assign.mjs

# 3) 开窗（宿主机；备份 + 两开关 + 仅重建 governance）
bash open-window.sh

# 4) 窗口内执行 + 清理
docker cp deploy/p1-c1-knowledge-tool-e2e.mjs deploy-governance-1:/tmp/
docker exec deploy-governance-1 node /tmp/p1-c1-knowledge-tool-e2e.mjs
docker exec -e MODE=cleanup deploy-governance-1 node /tmp/p1-c1-knowledge-tool-e2e.mjs

# 5) 关窗（恢复备份 + 重建 + 403 探针）
bash close-window.sh /opt/eaagp/backups/env.prod.p1-c1-kt-20261130T051317Z
```

## 11. 回滚

- 窗口：`cp -p /opt/eaagp/backups/env.prod.p1-c1-kt-20261130T051317Z /opt/eaagp/deploy/.env.prod`，
  `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance`。
- Assignment：已恢复到 `rel.1795746714033`；如需再次回退，使用 `deploy/p1-c1-knowledge-tool-assign.mjs` 指向旧 release。
- 测试 Release：`rel.1796015493206` / `rel.1796015458386` 为 ACTIVE 测试 Release，未绑定 runtime；如需下线按既有发布状态机处理，
  不删除审批/审计。
- 测试 RolePackage/Artifact/Evaluation：保留为审计事实；不参与生产准入。
- 无 schema 变更，无数据迁移。
