# Skill 内容寻址与 ReleaseManifest 实现说明（T4-ASSET）

- Requirement IDs：REQ-AST-002/007、REQ-EVA-*、TG-12
- 契约依据：`.tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md` §2.1/§2.2/§3、ADR-0009（会话资源下发）、ADR-0011
- 实施日期：2026-11-11；QA 修订轮（P1-1/P2-1/P2-2/P2-3）：2026-11-12　Developer：AST/RBR/EVA Full-stack Developer Agent
- 状态：已实现并通过 governance 包内自动化测试；待 Manager 集成验收

## 1. Skill 内容寻址（AC-1）

- `governance/src/skill-studio.ts::buildSkillBundle`：Skill 内容冻结为两文件 bundle（`SKILL.md` + canonical `skill.json`），逐文件 `sha256:` 摘要；`contentDigest = digestContent({description, whenToUse, skillMarkdown, outputSchema})`、`filesDigest = digestContent(files)`，语义与契约 §2.1/INV-09 一致（键排序、UTF-8、排除 volatile 字段）。
- `stageVerifiedSkillBundle`：必须在冻结事务 `BEGIN` 之前调用。bundle 文件先写入 `storage.ts` 的一次性暂存键（`staging.<random>`，不按 `filesDigest` 覆盖已有对象），再回读核对 Digest 与大小；核对失败不留下可引用的 uri。
- `freezeSkillBundle`：不写对象存储。缺少已回读对象时直接 `409 ARTIFACT_VERIFY_FAILED`。核对通过后只在同一事务写入 `skill_bundle`（`migration-v31-skill-manifest.sql`），把 `object_uri` 指到已回读对象。同一版本仅当 digest 完全一致时幂等返回，否则 `409 IMMUTABLE_SKILL_VERSION`（INV-03）；暂存内容与本次冻结内容不一致同样是 `409 ARTIFACT_VERIFY_FAILED`。
- `verifySkillBundle`：按存储 bytes 重算 digest 并与 `files_digest`/对象存储双重比对。
- 旧注册表（`/skills`，M1-5）：POST 即计算 canonical `content_digest` 入库；PATCH 内容变化必须显式提升 `version`，否则 `409 IMMUTABLE_SKILL_VERSION`；GET 返回 `contentDigest`。
- 路由：`GET /api/v1/skill-studio/versions/:versionId/bundle`、`POST /api/v1/skill-studio/versions/:versionId/verify-bundle`。

## 2. ReleaseManifest 生成（AC-2）

- `governance/src/asset-production.ts::issueReleaseManifest`：Release 进入可发布状态（APPROVED/CANARY/ROLLOUT/ACTIVE）时签发 `eaagp.release-manifest/v1`；类型化 entries（ROLE/SKILL/TOOL/KB/POLICY/RUNTIME/MEMORY，禁止整包——INV-01），SKILL 条目携带 §3.3 metadata（contentDigest/entry/filesDigest/mediaType/size）。
- 两级 digest 绑定：
  1. `contentDigest = digestContent(对象去掉 contentDigest/signature)`，覆盖 entries 摘要列表及 `rolePackageDigest`/`releaseContentDigest`/`evaluationDigest`；
  2. Ed25519 签名按域分隔覆盖 contentDigest：`EAAGP/<schemaVersion>/release-manifest\n<contentDigest>`（复用发布签名密钥体系，`release-signing.ts` 未修改，仅导入）。
- 不可变与替代：签发后整对象存 `release_manifest`（JSONB `manifest` 列保证按签发语义可重算）；同一 `(tenantId, releaseId)` 仅一个 ACTIVE（部分唯一索引 `release_manifest_active_per_release`）。重签在事务内先 `UPDATE` 旧 ACTIVE→`SUPERSEDED + superseded_by`，再 `INSERT` 新 ACTIVE（顺序颠倒会在真实 PG 触发 23505，QA 回归已覆盖）。
- 幂等：随机 `releaseManifestId/createdAt` 不再破坏幂等分支——重签前先复用现存 ACTIVE 的身份字段（manifestId/createdAt/createdBy/signingKeyId）重建 body 比对 digest，语义等价则原样返回 `{ unchanged: true }`，不写新行。
- 返回结构（P2-1）：签发/读取接口返回信封 `{ manifest, contentDigest, status, supersededBy, createdAt, createdBy }`；签名的 `manifest` 对象保持 v1 严格模式纯净（无注入 `status` 等未签名字段），下游对 `manifest` 复算 `computeManifestContentDigest` 恒等于信封 `contentDigest`。
- 鉴权（P2-2）：`requireReleaseManagementAccess` 守护全部 manifest/评估绑定路由——未认证 `401 AUTH_REQUIRED`；节点证书主体 `403 NODE_PRINCIPAL_FORBIDDEN`（节点侧 manifest 消费路径属 T4-DELIV，需另行设计作用域限定读取）；非 admin 且非 manifest 归属租户成员 `403 TENANT_FORBIDDEN`；`AUTH_DISABLED=true` 仅限隔离开发环境放行。
- 约束：entries≤512、序列化≤256KiB（`MF_TOO_MANY_ENTRIES`/`MF_TOO_LARGE`）。
- fail-closed（INV-06）：状态不可发布 `409 RELEASE_NOT_PUBLISHABLE`；无绑定评估 `409 EVALUATION_NOT_BOUND`；评估 digest 漂移 `409 EVALUATION_STALE`；条目不可解析 `422 MF_ENTRY_UNRESOLVED`；验签缺签名 `422 MF_SIGNATURE_MISSING`、密钥不受信 `401 MF_KEY_UNTRUSTED`。
- 路由：`POST /api/v1/releases/:releaseId/release-manifests`、`GET /api/v1/releases/:releaseId/release-manifest`、`GET /api/v1/release-manifests/:id`、`POST /api/v1/release-manifests/:id/verify`。

## 3. 评估绑定 EvalRun ↔ release（AC-3）

- `runArtifactEvaluation` 支持 `body.releaseId`：校验 release 指向同一 artifact 且 `release.content_digest === artifact.content_digest`（INV-02 版本固定，不符 `409 RELEASE_DIGEST_MISMATCH`），EvalRun 持久化 `release_id`/`release_content_digest`；release 绑定路径同样经 `requireReleaseManagementAccess` 按租户鉴权（P2-2），防止跨租户写入绑定评估。
- `loadBoundEvaluation`：优先按 `evaluation_runs.release_id` 取最近一次；兼容审批链路已写入的 `package_release.evaluation_run_id`。`status='passed'` 且 digest 精确一致才视为 bound。
- 路由：`GET /api/v1/releases/:releaseId/evaluation` → `binding: bound | stale | failed | unevaluated`。
- SessionManifest/Loader/Ready 属 T4-DELIV 范围，本任务只交付生成侧。

## 4. 数据模型（migration-v31-skill-manifest.sql，纯增量、幂等）

- 新表 `skill_bundle`、`release_manifest`（含 ACTIVE 部分唯一索引）；
- `evaluation_runs` 增列 `release_id`、`release_content_digest`；`skill` 增列 `content_digest`。
- 回滚：停用新表/新列即可，旧 Skill 存储与既有发布链路不受影响。

## 5. 测试证据（2026-11-12 QA 修订轮）

- 单测：`governance/test/skill-manifest.test.mjs` 16 项通过——AC-1/2/3 全路径 fail-closed、幂等 + UPDATE-before-INSERT 语句序断言（mock 模拟部分唯一索引，23505 即失败）、512 entries/256KiB limits、缺签名/不受信密钥、路由级 401/403（节点主体/跨租户/admin）与信封 digest 复算。
- 真实 PostgreSQL：`governance/test/skill-manifest-pg.test.mjs` 2 项通过（embedded PG 18.4 + 全量迁移）——schema 守护（手工双插 ACTIVE 必 23505）与签发/幂等重签/漂移重签端到端（QA 回归点）。
- 全量：`npm.cmd --prefix governance test`（61/61 通过）、`npm.cmd --prefix governance run build` 通过、`test:runtime`（smoke 19/0）、`test:mtls`（10/10 checks）通过；证据见 `.tasks/approved/T4-ASSET/evidence/*-r2.log`。

## 6. TC-P1-IMPL-RBR-03：evaluationBindingDigest / applicability（2026-11-16 追加）

本节只追加；与 §3 第 33–34 行冲突时以本节为准（§3 描述的是 RBR-00 修订前的行为）。

- **迁移（W01B，纯增量）**：`governance/db/migration-v32-rbr-evaluation-binding.sql`——`evaluation_runs` 增列 `evaluation_binding_digest`、`runtime_version` 与 `(artifact_id, evaluation_binding_digest)` 索引；登记于 `governance/db/migrations.mjs`。
- **可签发状态（R-1，已在 RBR-00 修正）**：§2 第 18 行列举的状态集合应含 `ONLINE_EVALUATING`，实现为 `APPROVED/CANARY/ONLINE_EVALUATING/ROLLOUT/ACTIVE`。
- **绑定 digest**：`computeEvaluationBindingDigest` 用 canonical JSON 覆盖 Artifact/Dataset/Gate/Runtime/Baseline，不覆盖执行时间和结果（002 `architecture-design-package.md:185-187`）。评估创建时写入；迁移前历史行没有该列，读取侧 `evaluationBindingDigestForRun` 按现有字段回算、不改写历史。
- **applicability**：`evaluateEvaluationApplicability` 查询时计算 `CURRENT/STALE/UNRESOLVED` 与 `staleReasons`，不落列、不改写历史 Run。原因码：`ARTIFACT_MISMATCH`、`CONTENT_DIGEST_MISMATCH`、`RELEASE_MISMATCH`、`BINDING_CHANGED`、`NEWER_FAILED_EVALUATION`、`BINDING_INCOMPLETE`。
- **pin 选择**：`loadBoundEvaluation` 仍只认 `package_release.evaluation_run_id`；签发要求 `applicability=CURRENT` 且评估 `status='passed'`。`assertArtifactApprovedEvaluation` 在审批时固定“最新且 CURRENT”的通过评估；若同 artifact 最新一条评估绑定变化或同绑定补跑失败，旧证据 fail-closed（`409 EVALUATION_STALE`），不再固定过期证据。
- **ARC-03 过渡期缺口**：审批后同绑定的补跑失败通过 `NEWER_FAILED_EVALUATION` 重新挡住签发，且不替换审批 pin（R-2 A+ 的固定语义保留）。
- **QA-RBR00 N1**：`GET /api/v1/releases/:releaseId/evaluation` 返回 `binding: bound | stale | unresolved | failed | unevaluated` 与 `applicability`、`staleReasons`、`evaluationBindingDigest`；artifact/release 不符归 `stale`，只有“绑定 CURRENT 但门禁未通过”才是 `failed`。
- **QA-RBR00 N6**：`governance/test/skill-manifest-pg.test.mjs` 新增真实 PG 负向用例（未固定、固定到别的 release、固定到别的 artifact）与创建路径落库断言。
- **诚实边界**：未回填开发库历史行（无写库授权）；历史 pin 在出现新评估后可能因 `runtime_version` 未记录而判 `BINDING_CHANGED`，属 fail-closed，需重新评估/审批。真实部署与浏览器未验证。
