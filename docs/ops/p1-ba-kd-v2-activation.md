# P1-BA-KD v2：knowledge 绑定工件 → Release → 真机激活（tenant-a 受控验证）

- 日期：2026-12-01（CST 09:42–09:52 / UTC 01:42–01:52）
- 授权：Human 授权 EAAGP 执行 Agent 安排 v2 工件 Release + tenant-a 受控真机激活；**不涉及生产准入**。
- 环境：治理面 `10.0.6.185`，容器 `deploy-governance-1`（Node 22.23.5，image `1e01f243…`）、`deploy-postgres-1`（`mfg_governance`）
- 节点：`node.win.1`（节点包 **1.0.0-p1-24**，runtime `0.2.2-rc.1`，能力 `["knowledge.reference.v1","ontology.artifact.v1"]`）
- 仓库基线：`2f3fb5d`（`feat/eaagp001-ontology-skill`）
- 结果：**PASS（Release 链 + v2 真机激活）**；**BLOCKED（tenant-a Listing/Grant/Session：四眼人数不足）**；
  Session/TaskRun/知识 LOADED/QMS 工具调用 **NOT RUN**（同一阻断，未绕过、未伪造）

## 0. 结论摘要

| 验收项 | 结果 | 关键证据 |
|---|---|---|
| v2 工件固定（knowledge 进 contentDigest） | **PASS** | `ba.p1bakd.1796019003116.knowledgetool`；`sha256:704f7be9…abf538`；marker `eaagp.build-content-digest/v2` |
| 工件评估 | **PASS** | `evr.1796089372536` / `passed`；closure 含 knowledge（`aer.6254fe71…`）+ tools（`aer.1795745618920`）均 `passed`；`closureDigest=sha256:ac6062d8…2a59` |
| PackageRelease + 审批/状态机 | **PASS** | `rel.1796089372559`；`PENDING_APPROVAL→APPROVED→CANARY→ONLINE_EVALUATING→ROLLOUT→ACTIVE`（revision 6）；`ed25519` / `key.00b0ae8b8f0946d0`；`approved_by=00002018` |
| ReleaseManifest（五类 Entry） | **PASS** | `rmf.1796089372663.43375049`；`entryTypes=ROLE,TOOL,KNOWLEDGE,POLICY,RUNTIME`；`releaseContentDigest=sha256:704f7be9…`；manifest digest `sha256:dcf95e85…` |
| Manifest 验签/摘要绑定 | **PASS** | `POST /api/v1/release-manifests/{id}/verify` → `digestBound=true`、`signatureValid=true` |
| 受控窗口（双开关） | **PASS** | 基线 `044eb636…`（46 行）→ 开窗 `d70f5644…`（48 行，两开关 `true`）→ 关窗 `044eb636…`、`BYTE_IDENTICAL=true`、容器开关 `UNSET`、写口 `403 FEATURE_DISABLED` |
| Listing（v2 绑定） | **BLOCKED** | `lst_0a10a613a61b4420`（`IN_REVIEW`）；审批 `apr.mx41brqz.6d4616746a5343db` 需 2 名不同审批人，仅 2 个 active 身份且申请人不可自批 → 最多 1 票 |
| Grant / Session | **NOT RUN** | `POST /agent-grants` → `409 GRANT_VERSION_NOT_PUBLISHED`（Listing 未 PUBLISHED）；无 Session |
| TaskRun 走 node + 工具调用 | **NOT RUN** | `LEASE_ENFORCEMENT=enforce`：无 Session/Lease 不能建 TaskRun；未绕过 lease/审批 |
| **节点激活 v2 工件 digest** | **PASS** | assignment `asg.1795750681335` → `observed_artifact=ba.p1bakd.1796019003116.knowledgetool`、**`observed_digest=sha256:704f7be9…abf538`**、`state=ready`、`accept_new_tasks=true`（21.0s） |
| 同节点 v1 工件对照 | **PASS** | 切回 `rel.1795746714033` → `observed_artifact=ba.1795746714004`、`observed_digest=sha256:2bbf8084…3a3c`、`ready`（27.1s）；历史 v1 工件摘要与历史任务行为未变 |
| 关窗/清理 | **PASS（有保留项）** | `.env.prod` 逐字节恢复；`PUBLISHED listing=0`、`ACTIVE grant=0`、未终结 Session=0、`policy=1`；保留：1 个 `IN_REVIEW` 测试 Listing + 1 条 `PENDING` 审批（API 不允许 unlist 非 PUBLISHED，见 §4.4） |

## 1. v2 工件（固定输入，只读核对）

| 项 | 值 |
|---|---|
| artifactId | `ba.p1bakd.1796019003116.knowledgetool` |
| rolePackage | `role.qms-e2e@2.0.0`（digest `sha256:7a8e8a79…61abc`） |
| contentDigest | **`sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538`** |
| marker | `eaagp.build-content-digest/v2` |
| `dependency_manifest.knowledge` | `assetId=knowledge.mfg-quality`、`assetVersionId=knowledge.mfg-quality@1.0.0`、`version=1.0.0`、`digest=sha256:c9f343cb…39b61` |
| 对照（历史 v1） | `ba.1795746714004` / `ba.1796015493177` 均为 `sha256:2bbf8084…3a3c`、无 marker（未重算、未重写） |

> 本轮**未重建**工件，直接使用 2026-11-30 受控构建产出的 v2 工件；治理面/节点均按工件自身 marker 复算。

## 2. 评估 → Release → Manifest（真实 API）

脚本：`deploy/p1-ba-kd-v2-release.mjs`（容器内执行；JWT 只在内存，不打印；无 SQL 写、无门禁绕过）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `GET /api/v1/build-artifacts/{id}` | `200` | digest/marker/knowledge 三项核对通过 |
| `POST /api/v1/evaluation-runs`（`datasetId=p1-ba-kd-v2-activation`） | `200` | `evr.1796089372536` / `passed`；5 项 checks 全 passed；closure knowledge+tools 均 passed |
| `POST /api/v1/package-releases` | `200` | `rel.1796089372559` / `PENDING_APPROVAL`；digest 继承 `704f…` |
| `POST …/approve` | `200` | `APPROVED`；`approved_by=00002018`；`ed25519` / `key.00b0ae8b8f0946d0`；`evaluation_run_id=evr.1796089372536` |
| `canary → online-evaluate → rollout → activate` | `200` ×4 | `ACTIVE`（revision 6） |
| `POST /api/v1/releases/{id}/release-manifests` | `200` | `rmf.1796089372663.43375049`；manifest `contentDigest=sha256:dcf95e859dfd6064e5eb2fbb080c6c749c8ab4de8f6c9a941e3e0cd0f7ace454` |
| `POST /api/v1/release-manifests/{id}/verify` | `200` | **`digestBound=true`、`signatureValid=true`** |

ReleaseManifest Entry（逐项）：

| Entry | 关键字段 |
|---|---|
| `ROLE` | `role.qms-e2e@2.0.0`、digest `sha256:7a8e8a79…61abc` |
| `TOOL` | `ref=tool.qms.search_quality_records`、`version=1.0.1`、digest `sha256:80039f36…bebb4`、`delivery=GATEWAY`、`metadata.executionMode=gateway`、`runtimeToolName=qms.search_quality_records` |
| `KNOWLEDGE` | `assetVersionId=knowledge.mfg-quality@1.0.0`、`indexBuildId=kib.24a4b086-…`、`providerRef=ragflow-provider@1.0.0`、`delivery=REFERENCE`、digest `sha256:c9f343cb…39b61`、`required/mandatory=true`、`accessScope=tenant:tenant-a` |
| `POLICY` | `policy.role.qms-e2e@1.0.0` |
| `RUNTIME` | `dsh@0.2.1-rc.2` |

- v2 与 v1（`rmf.1796015493296.85ada0c5`）的 KNOWLEDGE/TOOL Entry **逐字段相同**：v2 的差异只在
  BuildArtifact/Release 的 `contentDigest` 覆盖 knowledge（`704f…` vs `2bbf…`），Manifest 绑定关系不变。
- 该 Release 为 **tenant-a 验收用测试 Release**，未用于生产准入。

## 3. 受控窗口

| 阶段 | 值 |
|---|---|
| 基线 | `.env.prod` sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 备份 | `/opt/eaagp/evidence/p1-ba-kd-v2/env.prod.baseline-20261201T014504Z`（与基线逐字节一致） |
| 开窗 | 追加 `MARKET_LISTING_ENABLED=true`、`MARKET_GRANT_ENABLED=true` → sha `d70f5644…`，48 行；重建 `governance`；`healthz=200`；容器内两开关 `true`、`RUNTIME_IDENTITY_MODE` 空、`AUTH_DISABLED=false` |
| 关窗 | 恢复备份 → sha `044eb636…`、46 行、`MARKET_*`=0、`BYTE_IDENTICAL=true`；容器开关 `LISTING/GRANT=UNSET`；`healthz=200` |
| 关窗写口探针 | `POST /api/v1/market/listings` → **`403 FEATURE_DISABLED`**；读口 `200` |

> 未修改 `RUNTIME_IDENTITY_MODE`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED`、任何 PDP/RIT/能力声明。

## 4. Listing → Grant → Session：四眼阻断（BLOCKED，未绕过）

### 4.1 尝试结果（真实 API，tenant-a）

脚本：`deploy/p1-ba-kd-v2-fixture-probe.mjs`（容器内；无 SQL 写）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings`（`TEST_FIXTURE_P1_BA_KD_V2_ACTIVATION`） | `201` | `lst_0a10a613a61b4420` / `lrev_001` / `DRAFT`；source 固定 `rel.1796089372559` + `704f…`；capabilityManifest 含 tool + knowledge + `dataScopes=["qms.quality.read"]` |
| `…/revisions/lrev_001/submit` | `202` | `apr.mx41brqz.6d4616746a5343db`；`type=market-listing-review`；**`requiredApproverCount=2`**；requester `00002018`；expires `2026-12-02T01:45:20Z` |
| 申请人 `00002018` decide | **`403`** | **`APPROVAL_SOD_VIOLATION`**（requester cannot decide） |
| 审批人 `00001509` decide | `200` | `PENDING`；`approvalsReceived=1`、`requiredApproverCount=2`、`distinctApprovers=1`、`pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED` |
| 同一审批人再次 decide | **`409`** | **`APPROVAL_SECOND_APPROVER_REQUIRED`**（`details.reason=SAME_APPROVER`） |
| `POST /api/v1/market/agent-grants` | **`409`** | **`GRANT_VERSION_NOT_PUBLISHED`**（Listing `IN_REVIEW`，Grant 必须 pin `PUBLISHED`） |
| `POST …/listings/{id}/unlist` | **`409`** | **`LISTING_NOT_UNLISTABLE`**（本切片只允许 unlist `PUBLISHED`） |

### 4.2 阻断根因（环境容量，不是代码缺陷，也不是被绕过）

| 事实 | 值 |
|---|---|
| 部署版本 | image `1e01f243…`（2026-11-30T06:59Z 起）；容器内 `SEC_APPROVAL_FOUR_EYES_COUNT = 2`，`APPROVAL_SECOND_APPROVER_REQUIRED` 存在 |
| 四眼范围 | `market-listing-review`、`market-agent-grant` 均 `requiredApproverCount=2`（历史行仍为 1，兼容） |
| active 人类身份 | **仅 2 个**：`00002018`（刘国良，admin + mkt-grant-approver）、`00001509`（黄国庆，admin + mkt-listing-reviewer） |
| SoD | 申请人不能自批（admin 同样受限，`403`） |
| 结论 | 申请人 = A 时只剩 B 可投 → 最多 `distinctApprovers=1 < 2`；**不存在第二名可投的不同真实主体** |
| 未做的事 | 未创建第三个“人”、未伪造 JWT sub、未改 `required_approver_count`、未改四眼配置、未绕过审批/lease |

### 4.3 影响链

`Listing 需要 2 票 → 无法 APPROVED → 无法 PUBLISHED → Grant 拒绝（GRANT_VERSION_NOT_PUBLISHED）
→ 无 ACTIVE Grant → 无 Session（READY）→ LEASE_ENFORCEMENT=enforce 下无 leaseId/marketSessionId → 无法创建 TaskRun`。
因此本轮 **Session/Ready Evidence/KNOWLEDGE LOADED/模型工具调用/QMS 真实记录均未产生**，按事实记为 **NOT RUN**，未用模拟数据替代。

### 4.4 保留项（清理边界）

- `lst_0a10a613a61b4420` 保持 `IN_REVIEW`，审批 `apr.mx41brqz.6d4616746a5343db` 保持 `PENDING`（`1/2`，`expires_at=2026-12-02T01:45:20Z`，到期按懒过期转终态）。
- **API 无 DRAFT/IN_REVIEW 删除或 unlist 路径**（`LISTING_NOT_UNLISTABLE`；产品明确无 relist / unlist 后新修订，OQ-11）。
  未用 SQL 删除或改写审批以“做干净”，保留真实审计事实。
- 审批/审计按约定保留：`approvals`、`approval_decisions`（`00001509` `APPROVE`，`decision_source=API`）、`authz_log`/审计事件均未删除。

## 5. 真机激活（核心 PASS）

脚本：`deploy/p1-c1-knowledge-tool-assign.mjs`（通用 assignment 切换；仅 `POST /api/v1/runtime-assignments`，无直接改表）。

| 阶段 | desired | observed artifact / digest | state | 耗时 |
|---|---|---|---|---|
| 切到 v2 `rel.1796089372559` | `rel.1796089372559` | `ba.p1bakd.1796019003116.knowledgetool` / **`sha256:704f7be9…abf538`** | `pending` → **`ready`**（`accept_new_tasks=true`，`last_error` 空） | **21.0s**（01:45:50→01:46:11Z） |
| 切回 v1 `rel.1795746714033` | `rel.1795746714033` | `ba.1795746714004` / `sha256:2bbf8084…3a3c` | `pending` → **`ready`**（`accept_new_tasks=true`，`last_error` 空） | **27.1s**（01:46:18→01:46:45Z） |

- 节点 `deploy()` 对 v2 工件按 marker 复算的摘要与治理面 `content_digest` 一致 → 激活成功；
  **不是** `2bbf…`：观察值与 `rel.1796089372559` / `rmf.…43375049` 的 `releaseContentDigest` 完全相同。
- 节点包证据：`node-task-0011-build-content-digest-v2` 报告 `SUCCESS`（`2026-12-01T01:34:40Z`，
  包 `1.0.0-p1-24`，`zip sha256 9ba1b281…2b38f`，`V2_GATE_OK`），节点能力与 `knowledge.reference.v1` 未变。
- 说明：`runtime_instance.desired_release_id` 为空、`runtime_assignments.desired_release_id` 为权威；
  `dsh.win.1` 最终 `observed_artifact=ba.1795746714004`、`observed_digest=2bbf…`、`status=ready`。
- 未修改节点包、节点配置、能力声明、PDP、RIT scope；未在节点执行任何清理/绕过命令。

## 6. 对照：同节点历史 v1 工件/任务行为不变

| 项 | 证据 |
|---|---|
| v1 工件摘要未变 | `ba.1795746714004`、`ba.1796015493177` 仍为 `sha256:2bbf8084…3a3c`，无 v2 marker；读取按 v1 口径 |
| v1 Release 仍 ACTIVE | `rel.1795746714033` 未改；节点切回后 `ready` |
| 历史 v1 任务行未变 | 最近 TaskRun 仍为 2026-11-30 的 `run.1796013791165`（`rel.1795746714033` / `ba.1795746714004`）等，状态 `AWAITING_REVIEW` / `output_status=GATED`；本轮未新增 TaskRun |
| 历史工具调用未变 | `tinv_1634d0e0306a5fbbdd728d4f4fbb4062`（`SUCCEEDED`，`qms.search_quality_records@1.0.1`）等历史行时间戳未变；本轮未新增 `tool_invocations` |
| 节点能力 | `["knowledge.reference.v1","ontology.artifact.v1"]` 未变；`last_seen` 持续更新 |

> v1 的**任务级**重跑（再发一次 TaskRun）与 v2 一样受 Session 阻断，**NOT RUN**；上面是只读对照 +
> 同一节点 v1 工件重新激活成功，不构成“任务行为不变”的完整端到端证明。

## 7. 最终状态（关窗后复核，01:47Z）

| 项 | 值 |
|---|---|
| `.env.prod` | sha `044eb636…`，46 行，`MARKET_*`=0，与备份 `BYTE_IDENTICAL=true` |
| 容器开关 | `MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` = `UNSET` |
| 写口 | `403 FEATURE_DISABLED`；读口 `200` |
| Listing | `PUBLISHED=0`；新增测试 Listing 1 条 `IN_REVIEW`（§4.4） |
| Grant | `ACTIVE=0` |
| Session | 未终结 `0` |
| Policy | `1`（仅既有 `#13`，未新增/删除） |
| Release | `ACTIVE=5`（4 个历史 + 新 v2 `rel.1796089372559`） |
| 审批/审计 | 新增 1 条 `PENDING` 审批（`1/2`）+ 1 条 APPROVE 决策；审计未删 |

## 8. 发现与边界

1. **四眼容量缺口（本轮主阻断）**：生产已启用 listing/grant 四眼（2 名不同审批人 + SoD），但环境只有 2 个
   active 人类身份，**任何 listing/grant 都无法凑齐 2 票**。这不是本轮引入；`p1-four-eye-approval.md` 亦记录
   “真实双人四眼验收 NOT RUN”。要完成 Listing/Grant/Session/TaskRun，需要 Human 提供第三名真实 active 审批人
   或明确的生产外例外；本轮未创建模拟审批、未以替代真人绕过。
2. **v2 摘要口径已被真机证实**：同一节点 `704f…`（v2）与 `2bbf…`（v1）均可激活，证明 p1-24 的 marker 门控
   与治理面同口径；回滚到 p1-23 后 v2 工件会 `digest mismatch`（已知旧行为）。
3. **Manifest 绑定未变**：v2 与 v1 的 KNOWLEDGE/TOOL Entry 相同，`digestBound`/`signatureValid` 均为 true；
   v2 的增量只在 BuildArtifact/Release `contentDigest` 覆盖 knowledge。
4. **清理 API 缺口**：Listing 只有 `PUBLISHED → UNLISTED`；DRAFT/IN_REVIEW 无删除/unlist 路径，
   测试夹具在四眼阻断下会残留 `IN_REVIEW` 行（本轮如实保留，未用 SQL 清理）。
5. 节点 `mkt.session.read` 的周期性 `DENY / NO_ROLE_ASSIGNMENT` 为长期既有行为（2026-11-19 起 3.4 万条），
   与本轮无关，未处理。

## 9. NOT RUN / 未覆盖

1. **Listing APPROVED/PUBLISHED、Grant ACTIVE、Session READY、SessionManifest 下发、Ready Evidence**：被四眼阻断，NOT RUN。
2. **KNOWLEDGE Entry `LOADED`（v2 Session）**：无 Session，NOT RUN；v1 时代同 Entry 的 `LOADED` 证据仅作机制参考
   （`mrev.1796015700676.7b07536f` / `ses.1796015699924.459469b8` 的 `evidence.loaded[]`，2026-11-30）。
3. **TaskRun 走 node、QMS 工具 `PERMIT`/真实记录、模型知识上下文**：NOT RUN。
4. 浏览器 UI、`npm test` 全量 / `tsc`：NOT RUN（本轮只做运行时验证 + 脚本）。
5. 生产准入/正式四眼审批：未发起；本轮 `00002018`/`00001509` API 代签不构成生产准入结论。

## 10. 证据路径（治理面 `10.0.6.185`）

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/p1-ba-kd-v2/release-20261201T014252Z.log` | 评估→Release→状态机→Manifest→verify 全链 |
| `/opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014504Z.log` | 备份/开窗/关窗/`BYTE_IDENTICAL`/容器开关 |
| `/opt/eaagp/evidence/p1-ba-kd-v2/env.prod.baseline-20261201T014504Z` | 开窗前 `.env.prod` 基线（sha `044eb636…`） |
| `/opt/eaagp/evidence/p1-ba-kd-v2/fixture-probe-20261201T014504Z.log` | Listing 创建/提交、四眼 403/409、Grant 409、unlist 409 |
| `/opt/eaagp/evidence/p1-ba-kd-v2/fixture-state-20261201T014504Z.json` | 阻断判定状态文件 |
| `/opt/eaagp/evidence/p1-ba-kd-v2/window-closed-probe-20261201T014504Z.log` | 关窗写口 `403 FEATURE_DISABLED` |
| `/opt/eaagp/evidence/p1-ba-kd-v2/assign-v2-20261201T014550Z.log` | 切 v2 Release、`observed_digest=704f…`、ready 21.0s |
| `/opt/eaagp/evidence/p1-ba-kd-v2/assign-v1-restore-20261201T014618Z.log` | 切回 v1、`observed_digest=2bbf…`、ready 27.1s |
| `/opt/eaagp/evidence/p1-ba-kd-v2/final-facts-20261201T014656Z.log` | DB 权威事实（工件/Release/Manifest/审批/Assignment/计数） |
| `/opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014434Z.log` | 首次开窗失败（`/opt/eaagp/backups` 仅 root 可写），未改 `.env.prod` |
| `/opt/eaagp/evidence/node-tasks/node-task-0011-build-content-digest-v2/…json` | 节点包 p1-24 升级报告 `SUCCESS` |

仓库（本 commit）：

| 路径 | 内容 |
|---|---|
| `deploy/p1-ba-kd-v2-release.mjs` | v2 工件 → 评估 → Release → 状态机 → Manifest → verify |
| `deploy/p1-ba-kd-v2-window.sh` | 双开关受控窗口（备份/开窗/探针/关窗/403 复核） |
| `deploy/p1-ba-kd-v2-fixture-probe.mjs` | Listing/审批四眼阻断码取证（无 SQL 写） |
| `docs/ops/p1-ba-kd-v2-activation.md` | 本文 |

## 11. 复现命令（脱敏）

```bash
# 1) v2 Release 链（容器内，无需窗口）
docker cp deploy/p1-ba-kd-v2-release.mjs deploy-governance-1:/tmp/
docker exec deploy-governance-1 node /tmp/p1-ba-kd-v2-release.mjs

# 2) 受控窗口 + 四眼阻断取证（宿主机；脚本内自动关窗）
scp deploy/p1-ba-kd-v2-window.sh deploy/p1-ba-kd-v2-fixture-probe.mjs deploy/p1-c1-window-probe.mjs cocomao@10.0.6.185:/tmp/
ssh cocomao@10.0.6.185 'bash /tmp/p1-ba-kd-v2-window.sh'

# 3) 切 v2 / 切回 v1（容器内）
docker cp deploy/p1-c1-knowledge-tool-assign.mjs deploy-governance-1:/tmp/
docker exec -e TARGET_ROLE_ID=role.qms-e2e -e TARGET_RELEASE_ID=<rel> \
  -e TARGET_ARTIFACT_ID=<ba> -e TARGET_DIGEST=<sha256> deploy-governance-1 \
  node /tmp/p1-c1-knowledge-tool-assign.mjs
```

## 12. 回滚

- Assignment：已恢复 `rel.1795746714033` / `ba.1795746714004` / `ready`；如需再次切 v2 用同一脚本指向 `rel.1796089372559`。
- 测试 Release：`rel.1796089372559` 为 ACTIVE 测试 Release；如需下线按既有状态机 `pause/supersede`，不删除审批/审计。
- 窗口：`cp /opt/eaagp/evidence/p1-ba-kd-v2/env.prod.baseline-20261201T014504Z /opt/eaagp/deploy/.env.prod`，
  `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance`；
  当前已恢复，无需操作。
- 测试夹具：Listing `lst_0a10a613a61b4420` / 审批 `apr.mx41brqz.6d4616746a5343db` 按 §4.4 保留，
  待 Human 决定第三名审批人后完成 `APPROVED → PUBLISHED → Grant → Session → UNLIST`，或按治理面人工流程处理。
- 无 schema 变更、无迁移、无历史行重写。
