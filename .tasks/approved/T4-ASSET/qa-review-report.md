# T4-ASSET 独立 QA 验收报告

- Task：T4-ASSET（Skill 内容寻址/版本化、ReleaseManifest 生成、评估绑定）
- QA Agent：独立 QA / Reviewer Agent
- 验收日期：2026-11-12
- 基线：`feat/eaagp001-ontology-skill` @ `b65b784`（工作树含未提交改动）
- 验收方式：只读代码 + 独立复跑测试 + 真实 PostgreSQL 约束复现；未修改任何生产代码 / Migration / Task Order，未 commit/push。

## 1. 结论

**PASS_WITH_ISSUES（不阻断 AC-1/AC-3；AC-2 核心通过，但报告声称的「重签 / 旧件 SUPERSEDED」在真实 PostgreSQL 上必然失败，属 P1）。**

- AC-1：通过（canonical digest、内容寻址 bundle、文件级篡改检测均已独立复现；`content_digest` 列未复算等 P3 改进项见下）。
- AC-2：核心通过（类型化 entries、L1 contentDigest、L2 Ed25519 域分隔签名、fail-closed）；**扩展声明「签发后不可变 + 重签产生新行、旧行 SUPERSEDED」不成立（P1）**。
- AC-3：通过（release↔artifact digest 一致、EvalRun 持久化 release 绑定、stale fail-closed）。
- 未发现 P0；发现 **P1×1、P2×3、P3×10**。
- 完成报告的测试计数与 4 份 evidence 日志经独立复跑全部一致，**未发现伪造测试证据**；但报告对「重签」「GET 输出 digest」「12 项覆盖全路径」等表述存在夸大/不准确。

### 是否可进入 Human 最终验收

**不建议立即进入。** 建议先修复 P1-1（及至少 P2-1/P2-2），由 QA 复验后再提交 Human。若 Manager/Human 明确把「重签 ReleaseManifest」降级为已知限制，则必须同步修改 `completion-report.md` 与 `docs/assets/...md` 中的相应声明，并在 Task Order 状态记录中显式登记后才能带条件进入。

## 2. 独立复跑结果（实际命令 + 输出摘要）

### 2.1 环境说明

- 默认 PATH 中的 `node` 是微信开发者工具的 **v16.13.1**，会触发 `assert-node-runtime.mjs` 失败；本次统一前置 `C:\Program Files\nodejs`（**v24.19.0**）。
- `test:mtls` 需要 `openssl`；默认 PATH 无 openssl，本次前置 `C:\Program Files\Git\usr\bin`（OpenSSL 3.5.7）。
- 命令均在 `E:\work\deepseek harness` / `governance` 下执行；PowerShell 环境。

### 2.2 结果汇总

| # | 命令（实际执行） | 结果 | 输出摘要 |
|---|---|---|---|
| 1 | `cd governance && node --import tsx --test test/skill-manifest.test.mjs` | **PASS** | `tests 12 / pass 12 / fail 0`，duration 382.31ms |
| 2 | `cd governance && npm.cmd test` | **PASS** | `tests 55 / pass 55 / fail 0`，duration 3309.37ms |
| 3 | `cd governance && npm.cmd run build` | **PASS** | `tsc -p tsconfig.json`，exit 0 |
| 4 | `cd governance && npm.cmd run test:runtime` | **PASS** | `结果: 19 通过, 0 失败`；`✓ Runtime regression suites passed`，exit 0 |
| 5 | `cd governance && npm.cmd run test:mtls`（前置 openssl） | **PASS** | `ok: true`；10 项 checks 全 true，exit 0 |
| 6 | `cd governance && npm.cmd run test:mtls`（未前置 openssl） | FAIL（环境） | `openssl req failed: undefined`；属 PATH 缺 `openssl`，非代码失败；前置后复跑通过 |
| 7 | 根目录 `npm.cmd run test:core` | **FAIL（基线已知）** | governance build/test 通过；`node-agent` 24 pass / **1 fail**（`artifact-contract.test.mjs:167`，栈在 :193 `listeners.get(...) is not a function`）；`console` build/lint 未执行到。与 Task Order §6「基线已知失败」一致。 |
| 8 | 根目录 `node --import tsx --test governance/test/skill-manifest.test.mjs` | FAIL（命令形式） | `ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'`（根目录无 `node_modules`/`tsx`）；须在 `governance/` 下执行。 |
| 9 | 根目录 `npm.cmd run test:runtime` / `npm.cmd run test:mtls` | FAIL（命令形式） | `npm error Missing script`；Task Order 给出的根目录命令在根 `package.json` 中不存在，须在 `governance/` 下执行。 |
| 10 | 真实 PostgreSQL 约束复现（临时 embedded PG 18.4） | **复现 P1** | `INSERT` 第二个 `ACTIVE` 行返回 `23505`，约束 `release_manifest_active_per_release`；改为先 `UPDATE` 旧行再 `INSERT` 成功。 |

### 2.3 与 evidence 日志的一致性

| Evidence | 报告声称 | QA 复跑 | 判定 |
|---|---|---|---|
| `evidence/unit-tests.log` | 12/12 pass | 12/12 pass | 一致 |
| `evidence/governance-full-test.log` | 55/55 pass | 55/55 pass | 一致 |
| `evidence/runtime-regression.log` | pass，含新 migration | 19/19 pass，迁移全部应用 | 一致 |
| `evidence/mtls-live-check.log` | 10/10 checks true | 10/10 checks true | 一致 |

> 说明：`mtls-live-check.log` 顶部 `enterpriseCaVerified:false`、`externalWeComOAuthVerified:false` 属测试 CA / 模拟 OAuth 的既有限定，不是本任务范围；但 Task Order 状态表中「mtls 全 true」的概括不精确，建议改为「10 项 checks 全 true；企业 CA / 企业微信 OAuth 未验证」。

## 3. A. 交付物真实存在（核对结果）

| 报告声称的交付物 | 存在 | 关键内容核对 |
|---|---|---|
| `governance/src/skill-studio.ts` | ✅ 27,394 B / 646 行 | `buildSkillBundle`(L51)、`freezeSkillBundle`(L88)、`verifySkillBundle`(L105)；bundle 路由 L568-590 |
| `governance/src/skills.ts` | ✅ 5,451 B / 108 行 | POST 计算 canonical digest（L61-66）；PATCH 内容变化必须显式升 version，否则 409 `IMMUTABLE_SKILL_VERSION`（L70-107）；GET 详情返回 `contentDigest`（L47） |
| `governance/src/asset-production.ts` | ✅ 40,584 B / 492 行 | `issueReleaseManifest`(L329)、`verifyReleaseManifest`(L267)、`loadBoundEvaluation`(L277)、`runArtifactEvaluation` 的 releaseId 绑定（L156-164、166-168）、Manifest 路由 L456-491 |
| `governance/db/migration-v31-skill-manifest.sql` | ✅ 55 行 | `skill_bundle`、`release_manifest` + ACTIVE 部分唯一索引、`evaluation_runs` 两列、`skill.content_digest` |
| `governance/db/migrations.mjs` | ✅ 已登记 | 新 migration 追加为最后一项（L27） |
| `governance/test/skill-manifest.test.mjs` | ✅ 23,190 B / 358 行 | 12 个 `test(...)`，覆盖 AC-1/2/3 的主要逻辑分支；使用 mock DB，不接真实 PostgreSQL |
| `docs/assets/skill-content-addressing-and-release-manifest.md` | ✅ 43 行 | 与实现大体一致；「重签产生新行、旧行 SUPERSEDED」与真实 DB 行为不符（见 P1-1） |

结论：**交付物真实存在，非空壳实现**；A 项通过。

## 4. C. Acceptance Criteria 逐项核对

### AC-1 Skill canonical contentDigest（不可变版本 + 内容寻址 bundle + 篡改检测）

| 子项 | 结果 | 证据 / 说明 |
|---|---|---|
| canonical contentDigest（键排序、数组保序、UTF-8、`sha256:` 前缀） | **PASS** | `skill-studio.ts:51-76` 使用 `canonicalJson/digestContent`；单测「key order and array position decide」L27-39；QA 独立 12/12 |
| bundle 逐文件 digest + `filesDigest` + 对象存储寻址 | **PASS** | `SKILL.md` + canonical `skill.json`，key=`skill-bundle.<filesDigest>`；单测 L44-53、L72-83 |
| 不可变 skillVersion（内容漂移 409） | **PASS（Studio 路径）** | `freezeSkillBundle` 已存在且 digest 不一致时 409 `IMMUTABLE_SKILL_VERSION`（L88-102）；通过 `freezeAssetVersion`（`asset-production.ts:88-90`）同事务写入。注意：legacy `/skills` PATCH 升 version 是原地覆盖，旧内容不保留（P3-5）。 |
| 篡改检测 | **PASS（文件内容/对象存储）** | `verifySkillBundle` 按存储 bytes 重算 files digest，并与 `files_digest`、对象存储 blob 双重比对（L105-113）；单测 L85-94 覆盖篡改 `bundle.files[0].content`。**未复算 `content_digest` 列**（P3-1）。 |

**AC-1 判定：PASS（带 P3 改进项）。**

### AC-2 ReleaseManifest 生成（两级 digest + 签名 + 不可变 + fail-closed）

| 子项 | 结果 | 证据 / 说明 |
|---|---|---|
| `eaagp.release-manifest/v1`、类型化 entries、引用 RolePackage/Release/Artifact/Evaluation digest | **PASS** | `asset-production.ts:285-327`；单测 L237-259 校验 entry 类型序列 `ROLE/SKILL/TOOL/KB/POLICY/RUNTIME` 与 digest 前缀 |
| L1：contentDigest 覆盖条目/双绑定 digest | **PASS** | `computeManifestContentDigest`（L262-265）剔除 `contentDigest/signature`；单测 L250-251、L261-267 |
| L2：Ed25519 域分隔签名 `EAAGP/<schemaVersion>/release-manifest\n<contentDigest>` | **PASS** | `manifestSignatureInput`（L250-252）、`signManifestBody`（L254-258）；单测 L252-258、L269；格式与契约 §2.2 一致 |
| 签发后不可变、重签新行 + 旧行 `SUPERSEDED` | **FAIL（P1-1）** | 代码先 `INSERT` 新 `ACTIVE` 行（L374-382）再 `UPDATE` 旧行为 `SUPERSEDED`（L383）；与 migration 的部分唯一索引 `release_manifest_active_per_release`（`migration-v31-skill-manifest.sql:44-45`）冲突。真实 PG 复现：第二次签发必然 `23505 duplicate key ... release_manifest_active_per_release`。单测 L272-284 之所以通过，是因为 mock DB 不实现该索引。 |
| fail-closed：不可发布 / 无评估 / 评估 stale / entry 不可解析 | **PASS（主要路径）** | `asset-production.ts:333-343`、L307-309；单测 L286-302 覆盖 4 类。**空 digest 的绑定判断不够干净**（P3-10）；verify 接口返回两个布尔而非 fail-closed 错误码（P3-2）。 |
| entries ≤512、序列化 ≤256KiB | **已实现，未测试** | L325、L371；单测未覆盖 `MF_TOO_MANY_ENTRIES`/`MF_TOO_LARGE`（P2-3）。 |

**AC-2 判定：核心生成与双 digest/签名 PASS；「不可变 + 重签 SUPERSEDED」子项 FAIL（P1-1），故 AC-2 不能整体判定通过。**

### AC-3 评估绑定（release ↔ artifact digest 一致 + stale fail-closed）

| 子项 | 结果 | 证据 / 说明 |
|---|---|---|
| `runArtifactEvaluation` 支持 `releaseId`，校验 release 指向同一 artifact 且 digest 精确一致 | **PASS** | `asset-production.ts:156-164`；不一致分别 409 `RELEASE_ARTIFACT_MISMATCH` / `RELEASE_DIGEST_MISMATCH` |
| EvalRun 持久化 `release_id`/`release_content_digest` | **PASS** | L165-169；单测 L314-325 |
| `loadBoundEvaluation` 兼容审批链 `evaluation_run_id`，bound/stale/failed/unevaluated | **PASS** | L277-283、L479-491；单测 L327-358 |
| Manifest 签发强制绑定评估（INV-06） | **PASS** | L341-343；单测 L286-297 |
| stale fail-closed | **PASS** | digest 漂移 → `bound=false` → 签发 409 `EVALUATION_STALE`；单测 L327-344 |

**AC-3 判定：PASS（带 P3 改进项：最近一次 failed 评估会遮蔽更早 passed 评估；tenant 硬编码 `default`，见 P3-8）。**

## 5. D. 质量与安全检查

### 5.1 Migration

- **纯增量**：仅新建 `skill_bundle`、`release_manifest` 两表、两个索引，新增 `evaluation_runs.release_*` 与 `skill.content_digest` 可空列；未修改/删除既有列。✅
- **幂等**：全部 `CREATE TABLE/INDEX IF NOT EXISTS`、`ADD COLUMN IF NOT EXISTS`；重复执行安全。✅（静态核对；runtime 回归已实际应用全量迁移并启动服务）
- **可回滚**：仅文档写明 `DROP TABLE/COLUMN`，仓库无 down migration/脚本；与既有 migration 约定一致，但不可一键回滚（P3-3）。⚠️
- **依赖顺序**：`migrations.mjs` 追加在最后；引用的 `asset_version/package_release/evaluation_runs/skill` 均由更早迁移创建，runtime 全量迁移通过。✅
- **部署路径风险**：`npm run migrate` 只执行 `db/schema.sql`，`migrations.mjs` 目前只被隔离测试脚本消费；生产/本地按 README 迁移会漏掉本 migration（及所有 `migration-v31-*.sql`）。属既有体系问题，但本任务应在交付说明中提示（P3-3）。

### 5.2 权限 / 审计 / Secret

- **鉴权**：新路由挂在全局 `onRequest` 鉴权之后（`governance/src/index.ts:63-89`），未登录会被 401。但新路由**没有角色/租户校验**：任意已认证主体（用户 token 或已登记节点证书）可签发/重签 ReleaseManifest、按 ID 读取任意租户 manifest、查询评估绑定；`tenantId` 仅从 `role_definition` 推导，未校验调用者是否属于该租户（P2-2）。
- **审计**：`release_manifest` 行内保留 `created_by/created_at`，但签发/替代没有写 `run_ledger`、`authz_log` 或 outbox（对比发布审批 `v1.ts:302` 会写 `releases.approved`）→ 审计链不完整（P3-7）。
- **Secret**：Manifest entries 的 KB 只携带 `secretRef`，未发现明文密钥；`secretFindings` 在资产冻结时执行，但 Manifest 生成路径未再次扫描（可接受，因 entries 只含引用）。未发现 secret 落盘。✅
- **密钥分离**：manifest 复用发布签名密钥、purpose 域分隔，符合当前 OQ-42 未冻结的现状；但历史密钥轮换后无法验证旧 manifest（P3-9，报告已列为 NOT RUN）。

### 5.3 未授权改动检查

- T4 实际改动与 Task Order 主责目录一致：`governance/src/{skills,skill-studio,asset-production}.ts`、`db/migrations.mjs`、新 migration、新测试、新文档。`compiler.ts`、`release-signing.ts`、SEC 注册表、FLT/RUN 主责目录均未改动。✅
- `bundles/permission-pep/*`、`bundles/preset-pmc-planning/*` 的未提交改动时间戳为 **2026-11-09**（早于 T4 的 2026-11-11 15:2x），与「他任务未提交改动 / 基线已知失败」说法一致，不能归因 T4。✅
- 工作树同时存在大量其他任务/并行 Agent 的改动（`.tasks/review/*`、`docs/*` 等，部分时间戳为 QA 期间的 09:35-09:40），无法也不应归因 T4；T4 交付文件时间戳稳定在 2026-11-11 15:24-15:37。✅
- QA 未 commit/push、未改生产代码；复跑副作用：`governance/storage/skill-bundle.<hash>`（未被 `.gitignore` 覆盖，见 P3-4）、临时 PG 数据目录（已清理）。

## 6. 问题清单

### P1（阻断，必须在 Human 验收前处理）

**P1-1 ReleaseManifest 重签/替代在真实 PostgreSQL 上必然失败（23505）**

- 证据：
  - `governance/db/migration-v31-skill-manifest.sql:44-45`：`CREATE UNIQUE INDEX ... ON release_manifest (tenant_id, release_id) WHERE status = 'ACTIVE'`（非延迟唯一索引）。
  - `governance/src/asset-production.ts:372-383`：先 `INSERT ... 'ACTIVE'` 新行，后 `UPDATE` 旧 ACTIVE → SUPERSEDED；且不包事务。
  - `asset-production.ts:346-370`：`contentDigest` 含 `releaseManifestId`（`nowId` 随机）与 `createdAt`（毫秒时间），因此 L373 的 `active.content_digest === contentDigest` 幂等分支实际上不可达；同一 Release 的第二次签发必定尝试插入第二个 ACTIVE 行。
  - QA 真实 PostgreSQL 18.4 复现：同一 `(tenant-a, rel.1)` 已有一条 ACTIVE 时，按代码顺序插入第二条 → `ERROR 23505 duplicate key value violates unique constraint "release_manifest_active_per_release"`；改为先 `UPDATE` 旧行再 `INSERT` 后成功（结果 `rmf.1=SUPERSEDED`、`rmf.2=ACTIVE`）。
  - 单测 L272-284「reissue supersedes ...」使用 mock DB，不实现唯一索引，故错误地通过。
- 影响：契约 INV-03（重签必须保留历史并替代旧件）无法实现；重新评估/重建/重新签名后再次签发会返回 500，旧 ACTIVE 永远不失效；并发首次签发也可能 500。
- 建议：在事务中 `SELECT ... FOR UPDATE` / 更新旧 ACTIVE 为 SUPERSEDED 后再插入新 ACTIVE（或采用可延迟约束/唯一 upsert 方案）；补一个接真实 PG 的迁移+签发集成测试，覆盖「首次签发 → 重签 → 旧件 SUPERSEDED」。

### P2（应在进入 Human 验收前修复或明确接受）

**P2-1 `GET` 返回的 ACTIVE manifest 被注入未签名的 `status` 字段，复算 digest 必不一致**

- 证据：`asset-production.ts:387-389` `manifestRow` 返回 `{ ...stored.manifest, status: stored.status }`；`getActiveReleaseManifest`（L391-394）使用它。`computeManifestContentDigest` 会把这枚额外 `status` 计入 canonical JSON。
- 影响：下游（T4-DELIV/SessionManifest）若按契约对 `GET /api/v1/releases/:releaseId/release-manifest` 的响应复算 `contentDigest`，会得到 mismatch；同一 manifest 在 POST（纯 manifest）与 GET（含 status）两种形态下 digest 语义不一致。
- 建议：GET 返回纯签名对象，`status` 放到独立 envelope 字段（如 `{ manifest, status }`），或明确文档化「验证时必须使用 `row.manifest`」。

**P2-2 新路由缺少角色/租户授权，可按 ID 跨租户读取/签发**

- 证据：`governance/src/index.ts:63-89` 只设置 `auth.roles/tenantIds`；`asset-production.ts:458-491` 全部路由未使用这些字段；`GET /api/v1/release-manifests/:id` 仅按 id 查询，`GET /releases/:releaseId/evaluation` 仅按 releaseId 查询；`issueReleaseManifest` 的 tenantId 来自 `role_definition`，不校验调用者成员关系。
- 影响：任意已认证主体（Bearer 用户 token 或已登记节点证书）可读取他租户 manifest/评估结果，或触发他租户 Release 的 Manifest 签发/替代（写入 `created_by` 为当前主体）；违反 ADR-0009 的租户/授权约束精神。
- 建议：签发要求发布管理角色；读接口按 `req.auth.tenantIds` 过滤（或统一走现有 tenantScope 中间件）；补跨租户 403/404 测试。

**P2-3 单测全为 mock DB，未覆盖真实 schema 约束与路由，造成 P1 漏检**

- 证据：`governance/test/skill-manifest.test.mjs:157-221` 为手写 fake DB；「reissue」L272-284 不校验唯一索引；测试未覆盖 `MF_TOO_MANY_ENTRIES`、`MF_TOO_LARGE`、`MF_ENTRY_TYPE_UNSUPPORTED`、`MF_SIGNATURE_MISSING`、`MF_KEY_UNTRUSTED`、bundle/release-manifest 路由与 migration。
- 影响：12/12 通过不代表持久化/路由/迁移正确；P1-1 正是因此漏检。
- 建议：增加一个基于 embedded PG 的集成测试（迁移 + 首次签发 + 重签 + verify + 篡改），并把「limits / 未解析 / 无签名」纳入单测。

### P3（改进项，不阻断）

1. **P3-1 `verifySkillBundle` 未复算 `content_digest` 列**，仅校验 `files_digest` 与对象存储 blob；篡改 `skill_bundle.content_digest` 列无法被检测。且 Manifest 的 SKILL entry digest 从 `asset_version.schema` 重算（`asset-production.ts:311-312`），并未读取/校验已冻结的 `skill_bundle`，schema 与 bundle 漂移无检测。建议 verify 同时由 `SKILL.md + skill.json` 复算 contentDigest 并比对两处。
2. **P3-2 verify 接口不是 fail-closed**：`verifyReleaseManifest` 返回 `{digestBound, signatureValid}` 两个布尔，路由 L472-478 即使 `digestBound=false` 也返回 200；契约期望 `MF_DIGEST_MISMATCH`/`MF_SIGNATURE_INVALID` 级错误。建议返回总体 `ok` 或直接 4xx，并校验 `schemaVersion` 受支持。
3. **P3-3 Migration 回滚/部署**：无 down 脚本（仅注释说明）；`npm run migrate` 只跑 `schema.sql`，`migrations.mjs` 仅测试脚本使用。建议提供可执行 rollback 说明并在部署 runbook 中明确迁移应用方式。
4. **P3-4 `governance/storage/` 未被 `.gitignore` 覆盖**：QA 跑 runtime 后生成 `governance/storage/skill-bundle.<hash>`（untracked），与完成报告风险④一致但仍未修复；建议加 `.gitignore` 条目。
5. **P3-5 legacy `/skills` 表述夸大 / 无历史**：`GET /skills` 列表不返回 `contentDigest`（仅详情返回，`skills.ts:18-33` vs L47）；PATCH 升 version 是原地覆盖单行，旧版本内容不可再按 digest 取回。完成报告「POST/PATCH/GET 输出 canonical digest」与文档「GET 返回 contentDigest」应限定为详情接口，并说明 legacy 无历史。
6. **P3-6 MODEL/MEMORY 覆盖与 NOT RUN 表述不符**：`USAGE_TYPE_TO_ENTRY` 无 `models → MODEL`，遇到模型资产会 422 `MF_ENTRY_TYPE_UNSUPPORTED`；报告 NOT RUN 写成「MODEL metadata 缺省为 null」不准确。当前角色包只创建 skills/tools/knowledge/contexts，影响有限，但应如实登记为「MODEL 未支持」。
7. **P3-7 无审计/outbox**：Manifest 签发/替代未写 `run_ledger`/outbox，仅行内 `created_by`；建议发出 `release-manifest.issued/superseded` 审计事件。
8. **P3-8 其他绑定/顺序细节**：`loadBoundEvaluation` 取「最近一次」评估（不筛选 passed），新的 failed 会遮蔽旧的 passed 并报 `EVALUATION_STALE`，错误码/消息不够精确；`runArtifactEvaluation` 硬编码 `tenant_id='default'`；`collectManifestEntries` 的 `role_package_assets` 无 `ORDER BY`，条目顺序依赖 DB 行序，影响可复现 digest。
9. **P3-9 签名密钥轮换 / 历史验证**：verify 仅用当前配置公钥，轮换后旧 manifest 无法验签；报告已列为 OQ-42 NOT RUN，属已知限制，但应在 T4-DELIV 消费前明确信任库方案。
10. **P3-10 digest 可空时的绑定判断不干净**：`build_artifact/package_release/role_package.content_digest` 在 schema 中可为 NULL；`loadBoundEvaluation` 用 `run.content_digest === release.content_digest`（`asset-production.ts:281`），两侧同为 `null` 时 `bound=true`，随后 `release_manifest.release_content_digest/role_package_digest NOT NULL` 会以 500 失败（不会持久化错误 Manifest，但不是契约要求的 422/fail-closed）。建议签发与绑定前显式校验 digest 非空且形如 `sha256:[0-9a-f]{64}`，不满足返回 422。

## 7. 证据一致性与报告偏差

| 完成报告 / Task Order 表述 | 实际情况 | 偏差级别 |
|---|---|---|
| 「12 项新单测覆盖 AC-1/2/3 全路径含 fail-closed 与篡改检测」 | 覆盖主要逻辑，但 limits、路由、签名缺失、migration 未覆盖；且 mock DB 掩盖真实唯一索引 | P3（表述夸大）+ P2-3 |
| 「签发后不可变，重签新行 + 旧行 SUPERSEDED」 | 真实 PG 下重签必 23505，无法 SUPERSEDED | **P1-1** |
| 「旧 `/skills` 注册表 ... GET 输出 canonical digest」 | 仅 `GET /skills/:name` 详情；列表不含 digest | P3-5 |
| 「npm.cmd run test:runtime / test:mtls」可在根目录执行 | 根 `package.json` 无这两个 script；须在 `governance/` 下执行 | Task Order 命令偏差（非代码） |
| 「mtls 全 true」 | 10 项 checks 全 true，但 `enterpriseCaVerified:false`、`externalWeComOAuthVerified:false`（测试 CA/模拟 OAuth） | P3（表述精确性） |
| NOT RUN 清单 | 基本如实；但 MODEL 应记「未支持」而非「metadata 缺省 null」；需补「真实 PG 重签/路由/migration 集成测试」未测 | P3-6 |
| 测试证据 4 份日志 | 计数与独立复跑一致，未发现伪造 | 无偏差 |

## 8. NOT RUN 清单（QA 侧）

1. `console` build/lint、`governance test:ui` 浏览器回归——根 `test:core` 在 node-agent 基线失败处中止，未执行到；本任务无 UI 改动。
2. E2：真实 DSH 装载 ReleaseManifest 并回传 Ready——属 T4-DELIV，不在 T4-ASSET。
3. 真实企业 CA / 企业微信 OAuth——mtls 使用临时测试 CA，日志明确 `enterpriseCaVerified:false`、`externalWeComOAuthVerified:false`。
4. 真实 PostgreSQL 下的 HTTP 路由级集成（首次签发→重签→GET/verify→篡改）——仓库无此测试；**P1-1 仅在 SQL 约束层复现，未走完整 HTTP 路由**。
5. Manifest/Lease 专用密钥分离、密钥轮换、历史密钥验签（OQ-42）。
6. KB/MODEL/MEMORY metadata 完整必填集；MODEL entry 未实现。
7. 性能/负载/并发压测——未执行；签发并发竞态仅静态识别（与 P1-1 同源）。
8. 生产部署运行 `npm run migrate` 后新表是否存在——未执行生产迁移演练；仅验证 `migrations.mjs` 测试路径。

## 9. 最终建议

1. **先修复 P1-1**（事务化「先替代后插入」+ 真实 PG 集成测试），再处理 P2-1（manifestRow 污染签名对象）、P2-2（租户/角色授权）以及 P3-10（digest 非空校验）。
2. 更新 `completion-report.md` 和 `docs/assets/skill-content-addressing-and-release-manifest.md`：在修复前删去/降级「重签 SUPERSEDED」、`GET /skills` 列表 digest、mtls 全 true 等表述。
3. 修复后 QA 复验命令：`cd governance && node --import tsx --test test/skill-manifest.test.mjs && npm.cmd test && npm.cmd run test:runtime && npm.cmd run test:mtls`，并新增真实 PG 重签用例。
4. 在 P1/P2 闭环前，**不建议**把 T4-ASSET 提交 Human 最终业务验收。
