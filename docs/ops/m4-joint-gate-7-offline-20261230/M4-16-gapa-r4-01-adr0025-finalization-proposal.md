# M4-16：`GAPA-R4-01` ADR-0025 定稿/冻结审批提案、`manifest-field-list` v2 定稿提案与 `ACX-XREG-01/02` M3 影响分析（E0/E1 闭环）

> **权限与红线声明**：依据 `AGENTS.md`（L2 冻结架构/ADR 变更与架构冻结由 Owner 审批）及 `docs/adr/0025-manifest-signedat-binding.md` 原文“Worker 不代签”，**本交付包绝不擅自将 `ADR-0025` 状态改为 `accepted`/`frozen`**。`docs/adr/0025-manifest-signedat-binding.md` 当前维持 `proposed`，本文件作为可直接提请 Owner / L1-L2 批准的 **Finalization Proposal**，供 A/C 复核后由 Owner 书面裁决冻结。

## 1. 原盘点条款
- **来源**：`01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` §1 `M4-16`、§2.5；`.tasks/in-progress/R4-01-SIGNEDAT/signedat-integrity-plan.md`；`.tasks/in-progress/GAPA-R4-01/manifest-field-list-draft.md`；`.tasks/in-progress/AC-M0-M5-PLAN/m0-m5-production-roadmap.md` §1。
- **原缺口**：
  1. `docs/adr/0025-manifest-signedat-binding.md` 仍停留在 `proposed`；
  2. `manifest-field-list-draft.md` 仍停留在 2026-12-12 v1 草案态（当时 §11 四项整改尚未实现，如今四项均已落地并合入主线）；
  3. 路线图 §1 要求 Manifest 签名契约变更必须登记 `ACX-XREG-01/02` 对 M3 旧证据的影响分析及是否触发重跑的明确结论。

## 2. `GAPA-R4-01` §11 四项整改落地核对（截至 `c80f51e5`）

| §11 整改项 | 优先级 | 仓内实现与验证位置（`c80f51e5` 实查） | 状态 |
|---|---|---|---|
| **1. `signingKeyId === signature.keyId` 一致性** | P0 | `governance/src/asset-production.ts:843-845`（`MF_SIGNING_KEY_MISMATCH`）；`governance/src/delivery/schema.ts` & `node-agent/session-protocol.mjs`（`SM_SIGNING_KEY_MISMATCH`）；兼容报告 `.tasks/in-progress/R4-01-SIGNING-KEY-CONSISTENCY/compatibility.md` | 代码+单测已合入（祖先 `34d4c515`） |
| **2. `dependency_manifest.ontologies[]` 摘要/一致性保护** | P0 | `node-agent/session-loader.mjs`、`node-agent/ontology-provider.mjs`、`node-agent/test/ontology-failclosed.test.mjs`、`node-agent/test/ontology-consume.test.mjs` | 代码+单测已合入（祖先 `34d4c515`） |
| **3. `signedAt` 完整性绑定（ADR-0025 v2）** | P1 | `eaagp.release-manifest/v2`、`eaagp.session-manifest/v2`；三处字节完全一致：`governance/src/delivery/schema.ts`（`signatureMaterial`）、`governance/src/asset-production.ts:819-826`（`manifestSignatureInput`）、`node-agent/session-protocol.mjs:185-192`（`signatureInput`）；`governance/test/signedat-integrity.test.mjs`、`node-agent/test/session-manifest.test.mjs` | 代码+单测已合入（祖先 `34d4c515`），ADR 维持 `proposed` 待 Owner 冻结 |
| **4. E-02 外层 `session`/`lease` 副本隔离** | P1 | `node-agent/session-client.mjs`（`assertOuterCopyConsistent` 7 字段门）；`node-agent/node-agent.mjs`（`verifySignedLeaseBinding`）；`node-agent/test/e02-copy-isolation.test.mjs`（9 例）、`node-agent/test/e02-overlap-fields.test.mjs`（16 例，7/7 正负向全覆盖） | 代码+单测已合入（祖先 `34d4c515` + PR #179 `bfe87d30`） |

## 3. ADR-0025 与 `manifest-field-list` v2 定稿/冻结审批提案

### 3.1 ADR-0025 冻结提案摘要（建议 Owner 审批选项）
- **提议冻结版本**：`docs/adr/0025-manifest-signedat-binding.md`（签名字节布局：`EAAGP/<schemaVersion>/<purpose>\n<contentDigest>\n<signedAt>`，v2 强制 UTC 毫秒正则 `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`，缺/非法报 `422 SIG_SIGNED_AT_INVALID`，禁止 v2 失败回退 v1；已存 v1 不迁移、继续按旧字节验签）。
- **需 Owner 一并明示处置的 3 条既有后续项（见 ADR-0025 末节，截至 `c80f51e5` 现状核实未变）**：
  1. `verifyReleaseManifest`（`governance/src/asset-production.ts:839-850`）目前仅对精确 `eaagp.release-manifest/v2` 追加 `signedAt`，对未知 `schemaVersion` 未预先拒绝（`SessionManifest` 已对非 v1/v2 报 `MF_UNSUPPORTED_VERSION`）；
  2. `withKnowledgeContextEntries` 仅在 base 为 v2 时用 v2 重签，其它 schema 走默认 v1；
  3. `signManifestBody(digest, env)` 缺省参数仍为 v1（兼容旧手写夹具）。
- **Owner 二选一决策建议**：
  - **选项 A（推荐，L1/L2 合批）**：批准冻结 ADR-0025（状态升 `accepted/frozen`）并升级 `manifest-field-list` 至 v2 定稿，同时将上述 3 条后续项正式登记为 M4 后置/非阻断加固卡（并保持 `session-lease`/`ready-evidence`/`tool-grant` 的 `signedAt` 残余显式披露）；
  - **选项 B**：要求先补齐上述 3 条（尤其 `verifyReleaseManifest` 拒绝未知 schema）的小 PR，再冻结 ADR-0025。

### 3.2 `manifest-field-list` 从 `DRAFT` 升级为 v2 定稿的增量对照
相对 `.tasks/in-progress/GAPA-R4-01/manifest-field-list-draft.md`（2026-12-12 草案）：
1. L1 `ReleaseManifest` 新签发 `schemaVersion` 更新为 `eaagp.release-manifest/v2`（兼容只读旧 `v1`），`signature.signedAt` 纳入 v2 Ed25519 签名输入；
2. L2 `SessionManifest` 新签发 `schemaVersion` 更新为 `eaagp.session-manifest/v2`（兼容只读旧 `v1`），`signature.signedAt` 纳入 v2 Ed25519 签名输入；
3. §1.4 / §2 / §4 / §11 标注的 4 项整改已全部由代码+单测落地（见 §2 表），不再标“不在本卡/未实现”；
4. `CONTEXT` Entry `metadata` 白名单自 PR #164 (`8e6f339d`) / PR #166 (`cd4ee0ea`) 新增 `verificationDigest` 与 `evaluationRunId`（空值统一 `MF_INVALID_CONTEXT_ENTRY`）；
5. 仍保留未变边界：已存 v1 的 `signedAt`、`session-lease`/`ready-evidence`/`tool-grant` 的 `signedAt` 仍在签名外；本机追加 7 项安全关闭项与 ERP/QMS MCP 注册行保持未签名且禁止遮蔽已签行。

## 4. `ACX-XREG-01/02` 对 M3 旧证据影响分析与重跑结论（代码与 Git 祖先实证）

### 4.1 精确 Git 祖先链实证
通过只读 `git log` 与 `git merge-base --is-ancestor` 核对：
- **R4-01 四项整改（含 ADR-0025 `signedAt` v2）合入点**：不晚于 `34d4c515`（2026-12-14，PR #101）；
- **M3 `ACX-B-M3` 验收基线**：`01a6461`（2026-12-24，`docs/ops/acx-b-m3-verification-20261224.md`，13/13 PASS）；
- **祖先判定**：`git merge-base --is-ancestor 34d4c515 01a6461` = **`True`**（`26b0124` 同样为 `01a6461` 祖先）；
- **`01a6461..c80f51e5` 期间 Manifest 签名/校验文件变更清单**（`governance/src/delivery/schema.ts`、`session-manifest.ts`、`asset-production.ts`、`node-agent/session-protocol.mjs`、`session-client.mjs`）：
  - `governance/src/delivery/schema.ts`：**0 改动**；
  - `governance/src/delivery/session-manifest.ts`：**0 改动**；
  - `node-agent/session-client.mjs`：**0 改动**；
  - `node-agent/session-protocol.mjs`：仅 PR #164 (`8e6f339d`) / PR #166 (`cd4ee0ea`) 的 CONTEXT entry metadata 白名单 (`verificationDigest`/`evaluationRunId`) 与空值错误码 `MF_INVALID_CONTEXT_ENTRY`；
  - `governance/src/asset-production.ts`：仅 PR #180 (`869b66aa`) 的 admin `tenantIds:[]` fail-closed（不改 Manifest 签名输入字节或 schema）。

### 4.2 明确影响结论（是否需重跑 M3）
1. **就 ADR-0025 状态从 `proposed` 冻结为 `accepted` 而言：不触发 M3 证据失效，无需因 ADR-0025 冻结单独重跑 M3**。原因：ADR-0025 的 v2 签名输入与验签实现早在 2026-12-14（`34d4c515`）已合入并生效，2026-12-24 M3（`01a6461`）是在 v2 已生效基线上执行的；将 ADR 状态冻结为 `accepted` 不改变任何一字节签名逻辑。
2. **就 `ACX-XREG-01`（同 commit 门禁规则）与 `01a6461..c80f51e5` 增量而言：仍须随 M4 Joint Gate（B6 / M4-21）在统一冻结 commit 上执行一次跨 A/C/RUN/B 同链复验**。原因：`01a6461` 之后合入了 PR #164/#166（CONTEXT metadata 白名单）、PR #170/#172/#174/#180/#198（QMS/ERP 6 字段与路由 PEP/租户门禁）及 PR #200/#201（DAG runner / IM WebSDK / v83 迁移）；M3 历史 13/13 记录有效但属于旧 commit，**不可直接冒充统一 commit 下的 M4 Joint Gate B6 实测**。

## 5. 执行命令与验证结果
- `cd governance && node --import tsx --test test/signedat-integrity.test.mjs test/m4-21-joint-gate-reconciliation.test.mjs` → **6/6 PASS**（`logs/m4-16-21-unit.log`）。
- `cd governance && node --import tsx --test test/release-signing.test.mjs test/deliv-session-manifest.test.mjs` → **16/16 PASS**（`logs/m4-16-release-session-unit.log`）。
- `node --test --test-reporter=spec node-agent/test/e02-overlap-fields.test.mjs node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs node-agent/test/e02-copy-isolation.test.mjs node-agent/test/session-manifest.test.mjs` → **45/45 PASS**（`logs/m4-18-node-r402.log`）。
- 嵌入式 PG 集成套件（`deliv-node-agent-protocol` / `deliv-session-e2` / `skill-manifest`）：本机 Windows `initdb` 因权限/locale 报 `Permission denied`（`logs/m4-16-governance-manifest.log`），由本 PR GitHub CI **`governance-node24`** 作业（Linux `ubuntu-latest` + Node 24）实跑 E1 全绿验证。

## 6. 证据等级、未覆盖边界与残余事项
- **证据等级**：**E0 / E1（离线/嵌入式 PG18.4）**。
- **残余事项**：
  - `docs/adr/0025-manifest-signedat-binding.md` 仍处于 `proposed`，等待 Owner 书面批准冻结（Worker 绝不代签）；
  - `GAPA-R4-01` 父任务关闭须待 Owner 批准本提案 + A/C 独立 QA 签认；
  - `verifyReleaseManifest` 未知 schema 预拒等 3 条后续项待 Owner 在选项 A/B 中定夺。
