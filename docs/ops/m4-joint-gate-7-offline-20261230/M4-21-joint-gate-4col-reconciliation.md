# M4-21：B6 Joint Gate 四列同链单一 Release/Digest 纯离线联合对账包（E0 对账闭环）

> **性质与不可外推声明**：本报告为 **100% 纯离线只读跨列联合对账**（证据等级 **E0**），未新开 LAB、未触碰生产/宿主机、未伪造 E2/E3 联合实测。对账结论诚实证实：**现有 A/C/RUN/B 四列既有证据分别跑在不同的合成 Release/Artifact Digest 与不同的镜像/commit 上，Joint Gate“同一冻结 Release/Digest 四列同链”的受控 E2 联合实测仍为 `NOT RUN`**；M4 保持 **NOT PASS（HOLD）**。

## 1. 原盘点条款
- **来源**：`01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` §1 `M4-21`、§2.6.2；`docs/ops/m4-kickoff-plan-20261225.md` §1/§2；`docs/ops/m4-b1b2-matrix-20261225.md` §3 `B2-9`；`.tasks/in-progress/AC-M0-M5-PLAN/m0-m5-production-roadmap.md` §2.5。
- **Joint Gate M4 退出硬条件**：在**同一冻结 AssetRelease + RolePackage Release + `releaseContentDigest` + 单一候选镜像/commit** 上，同时串联：
  - **A 列**：M2 Release 与 Digest 可重算一致；
  - **C 列**：Grant / 消费事实引用同一 Release ID 与 `releaseContentDigest`（不把装载成功写成 BusinessOutcome）；
  - **RUN 列**：Manifest 验签（L1/L2 v2 + L3 Release 签名）+ 真实 DSH `0.2.2-rc.1` 装载与激活回执（`active.json` / `observedDigest` === `releaseContentDigest`）；
  - **B 列**：TaskRun + QMS/ERP Tool Decision 六字段非空 `runtimeActor` + `runtime_audit_event`/`erp_audit_event` 哈希链回放指向同一 Session/Grant/Release。

## 2. 既有四列权威证据逐字段联合对账矩阵（纯离线只读）

| 对账字段 / Join 键 | A 列（M2 资产/Release 重算） | C 列（Grant/消费事实） | RUN 列（`AC-M4-R4-02` PR #179/#182） | B 列（`W4-B` F6 attempt3 `e4399`） | B 列（`B-3` attempt4 `550a3899`） | 当前对齐判定 |
|---|---|---|---|---|---|---|
| **Commit / 基线** | `34d4c515` 等 M2 PRs（`acx-a-type-*`） | `01a6461`（`acx-b-m3` 2026-12-24） | `6182282f` / `4526b932`（PR #179/#182） | 镜像 `611b85aa` + runner `7f4b7b0e` | 镜像 `ad240d5` + runner `86ac1114` | **未合一（FAIL）**：跨 5 个不同 commit |
| **治理镜像 Digest** | 无容器镜像（嵌入式 PG 单测） | 无容器镜像（嵌入式 PG18.4） | 无容器镜像（`127.0.0.1` 内存 stub） | `sha256:0e635180…`（v82） | `sha256:43d4638d…`（v82） | **未合一（FAIL）**：见 M4-20 |
| **DSH 版本锁 & Tarball SHA** | — | — | `@deepseek-ai/dsh@0.2.2-rc.1` / `ad21968a…` | `@deepseek-ai/dsh@0.2.2-rc.1` / `ad21968a…` | `DSH-full-task` NOT RUN | **RUN↔W4-B 已对齐（PASS）** |
| **RolePackage / Release ID** | M2 各类型独立测试 Release | `rel.qms.p116` / M3 lab 夹具 | `ba.r4-02-daemon-lab`（合成 Release） | `rpkg.w4b.001` / `rel.w4b.001` / `rmf.w4b.001` | `wave2-b3-fixtures` 种子夹具 | **未合一（FAIL）**：各列独立合成 ID |
| **`releaseContentDigest`** | 各 M2 单测独立计算 | M3 独立计算 | **`sha256:021b1e2e97d97b36aa6458a73d8b12f98d6f6de110497976fe533a1919f8c5cd`** | **`sha256:b75291afee378ff339762462293880bc6c10145dfd9fdc53dbdce1c7857525da`** | B-3 无 DSH 装载 | **未合一（FAIL）**：`021b1e2e… ≠ b75291af…` |
| **`active.json` / `observedDigest`** | — | — | `sha256:021b1e2e…`（=== 签名工件，Windows `dsh.cmd`） | `sha256:b75291af…`（=== `signedReleaseContentDigest`，Linux DSH） | NOT RUN | **单列内部自洽；跨 RUN↔B 未合一** |
| **Manifest 验签（L1/L2/L3）** | 签名契约单测 PASS | M3 验签 PASS | E-02 7/7 + `deploy()` expectedDigest + `lab-load` 20/20 PASS | E-02/E-03 ACTIVE + Release 验签 PASS（`realAttestationDigest=sha256:265b8367…`） | `N6` 测旧 epoch PASS | **机制全通；待同一 ManifestDigest 合一** |
| **Grant ID / Revocation Epoch** | — | M3 `revokeGrant` 实测不级联（epoch 1→2） | 无真实 DB Grant | `agr.w4b.001`（`ACTIVE`, epoch=1） | B-3 `N4/N5` 撤权/过期 STOP PASS | **未合一（FAIL）**：C 撤权链与 W4-B Grant 分离 |
| **TaskRun / Session / Lease** | — | M3 `task_run` 链 PASS | 无 TaskRun / LLM / 工具 | `taskRunId=run.w4b.1798530786761` `COMPLETED`, `ses.1798530784228.16b8259b`, `lease.1798530784229.f7d0e5c4` (gen=1) | B-3 Step5 15/15 + Step6 6 必选 PASS | **W4-B 单列全链成立（Stub LLM）** |
| **QMS Tool Decision + 6 字段** | — | M3 QMS mock 13/13 PASS | NOT RUN | 真实只读 QMS MySQL，`qmsDecisionWithStrictSixNonNullRuntimeActorCount=1`，`tool_invocations` SUCCEEDED=1 | `P2-qms-runtimeActor-six-fields` PASS (1/1) | **W4-B/B-3 单列 PASS** |
| **ERP Tool Decision + 6 字段 + 哈希链** | — | — | NOT RUN | 真实只读 ERP Oracle，`ad_erp_a02be6e2…` / `pdpDecisionId=dec_013812df-3381-4b60-807c-16fd3c020778 === erp_audit_event.decision_id`，6 字段 1/1 非空，`hash_version=2` 哈希链有效 | `ERP-write-gate-runtimeActor-six-fields` PASS (1/1) | **W4-B（读）/B-3（写）单列 PASS** |
| **QA 独立签认与验收引用** | M2 独立复核 | A/C PR #162 13/13 互核 | **`qaSignoff=false`**（待 M4-18 签认） | A/C `b59e4781`/`1c0279e9` + Owner `e4399` (`PASS_LAB_L2_REAL_RO_STUB`) | A/C `550a3899` WITNESS PASS | **跨四列联合签认尚未发生** |

## 3. 确定性四列联合对账校验器（本次新增 E0 工程产出）
- 文件：`governance/test/m4-21-joint-gate-reconciliation.test.mjs`（导出 `evaluateJointGateFourColumnAlignment(bundle)`）：
  1. **正例（统一单一 Release 联合包）**：当 A/C/RUN/B 四列共享同一 `commitSha`、`governanceImageId`、`releaseId`、`releaseContentDigest`（且 === `activeJsonObservedDigest`）、`sessionManifestDigest`、`grantId`、`revocationEpoch`，且 B 列 QMS/ERP 6 字段与 `erp_audit_event.decision_id === erpPdpDecisionId` 哈希链均成立、RUN 列验签且 DSH 锁定 `0.2.2-rc.1` → 返回 **`aligned: true`**；
  2. **真实当前态负例（把上述表中的真实观测值输入校验器）**：输入 `AC-M4-R4-02`（`021b1e2e…`）+ `W4-B attempt3`（`b75291af…`, `0e635180…`）+ M2/M3 既有记录 → 校验器严格 fail-closed 返回 **`aligned: false`**，精确列出 `release-digest-mismatch:A-vs-RUN`、`release-digest-mismatch:A-vs-B`、`session-manifest-digest-mismatch:RUN-vs-B`、`governance-image-mismatch:RUN-vs-B` 等失配原因；
  3. **单字段漂移负例**：将 `erpAuditDecisionId` 篡改为旧 `ad_erp_*` 前缀 → 严格 fail-closed（`colB-erp-audit-pdp-decision-mismatch`）。

## 4. 离线可闭环 vs 后续受控联合实测清晰边界

| 分类 | 具体条目 | 证据等级 | 当前状态 |
|---|---|---|---|
| **本包已纯离线闭环（E0）** | 跨列 join 键语义统一核对（`releaseId`/`releaseContentDigest`/`manifestDigest`/`grantId`/`revocationEpoch`/`ad_tool_*`/`dec_*`）、跨线漂移实证、四列对齐确定性校验器、联合 LAB 执行前置清单 | **E0** | **已闭环** |
| **需后续受控单一 Release 联合 LAB 实测（待批准）** | 基于 M4-20 统一冻结 commit + 单一候选镜像 + 单一冻结 AR/RolePackage Release，在隔离 PG16 + 真实只读 QMS/ERP + 锁定 DSH `0.2.2-rc.1` 中一次性跑通 A（重算）+ C（真实 Grant 签发与撤权）+ RUN（Manifest 验签 + DSH `loadReport` + `active.json` + SkillProvider 对账）+ B（TaskRun + QMS/ERP Tool Decision 6 字段 + 撤权 STOP + 审计回放），并由 A/C 独立见证签认 | **E2-LAB（受控）** | **NOT RUN（待单窗审批）** |
| **仍属 `[3]` 外部阻塞 / Owner 保留项** | D2 真实引擎（M4-08）、N6 两项（M4-11）、真实商业 LLM（M4-13）、企业 CA CRL/OCSP（M4-22）、生产观察窗（M4-23）、item 182 终局关闭 / `MARKET_*` / 正式准入裁决（M4-24） | **E3 / Owner 门** | **外部阻塞 / NOT RUN** |

## 5. 执行命令与验证结果
- `cd governance && node --import tsx --test test/m4-21-joint-gate-reconciliation.test.mjs` → **4/4 PASS**（覆盖 M4-16、M4-18、M4-20、M4-21 全部静态与四列对齐校验断言）。
