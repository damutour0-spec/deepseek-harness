# Task Completion Report — T4-ASSET

- Developer：AST/RBR/EVA Full-stack Developer Agent
- 日期：2026-11-11
- 基线：`feat/eaagp001-ontology-skill` @ `b65b784`（未 commit，全部改动留在工作树，由 Manager 集成）
- Human 指令：OQ 门禁已关闭、按任务书本体执行；bundles/permission-pep 他任务未提交改动仅记录不处理；AC 证据用 governance 包内测试。

## 1. 完成项

| AC | 交付 | 实现位置 |
|---|---|---|
| AC-1 Skill canonical contentDigest（不可变 skillVersion + 内容寻址 bundle） | `buildSkillBundle`（SKILL.md + canonical skill.json，逐文件 sha256，digest 语义=契约 §2.1/INV-09）；`freezeSkillBundle` 随 skill 冻结同事务入库、同版本重写幂等、内容漂移 `409 IMMUTABLE_SKILL_VERSION`；`verifySkillBundle` 按存储 bytes 重算双重比对；旧 `/skills` 注册表 POST/PATCH/GET 输出 canonical digest 且内容变化必须显式升 version | `governance/src/skill-studio.ts`、`governance/src/skills.ts`、freeze 挂钩在 `governance/src/asset-production.ts::freezeAssetVersion` |
| AC-2 ReleaseManifest 生成（两级 digest 绑定） | `issueReleaseManifest`：`eaagp.release-manifest/v1`，类型化 entries（ROLE/SKILL/TOOL/KB/POLICY/RUNTIME/MEMORY，INV-01），引用 RolePackage/Release/Artifact/Evaluation digest；L1=contentDigest 覆盖条目摘要，L2=Ed25519 域分隔签名（`EAAGP/<schemaVersion>/release-manifest\n<contentDigest>`，§2.2）；签发后不可变，重签新行 + 旧行 SUPERSEDED；512 条目/256KiB 上限；fail-closed 状态机门禁 | `governance/src/asset-production.ts` |
| AC-3 评估绑定（EvalRun ↔ release） | `runArtifactEvaluation` 支持 `releaseId`：校验 release↔artifact 一致且 content_digest 精确匹配（INV-02），EvalRun 持久化 `release_id/release_content_digest`；`loadBoundEvaluation`（兼容审批链 `evaluation_run_id`）产出 bound/stale/failed/unevaluated；Manifest 签发强制绑定评估（INV-06） | `governance/src/asset-production.ts` |
| 测试 | 12 项新单测覆盖 AC-1/2/3 全路径含 fail-closed 与篡改检测 | `governance/test/skill-manifest.test.mjs` |

新 API：`GET/POST /api/v1/skill-studio/versions/:versionId[/bundle|/verify-bundle]`、`POST /api/v1/releases/:releaseId/release-manifests`、`GET /api/v1/releases/:releaseId/release-manifest`、`GET /api/v1/release-manifests/:id`、`POST /api/v1/release-manifests/:id/verify`、`GET /api/v1/releases/:releaseId/evaluation`。文档同步：`docs/assets/skill-content-addressing-and-release-manifest.md`。

Schema（纯增量、幂等）：`governance/db/migration-v31-skill-manifest.sql`（`skill_bundle`、`release_manifest` + ACTIVE 部分唯一索引、`evaluation_runs.release_id/release_content_digest`、`skill.content_digest`），登记于 `governance/db/migrations.mjs`。

## 2. 测试结果与证据

| 验证 | 结果 | 证据 |
|---|---|---|
| `node --import tsx --test test/skill-manifest.test.mjs` | 12/12 pass | `.tasks/approved/T4-ASSET/evidence/unit-tests.log` |
| `npm.cmd run build`（governance tsc） | pass | 会话执行记录 |
| `npm.cmd test`（governance 全量单测） | 55/55 pass | `.tasks/approved/T4-ASSET/evidence/governance-full-test.log` |
| `npm.cmd run test:runtime`（embedded PG 全迁移+smoke，含新 migration） | pass，exit 0 | `.tasks/approved/T4-ASSET/evidence/runtime-regression.log` |
| `npm.cmd run test:mtls`（清理残留 postgres PID 后复跑） | pass，10/10 检查项 true | `.tasks/approved/T4-ASSET/evidence/mtls-live-check.log` |
| 验收命令 `npm test -- --filter asset` | 命令可运行但 `--filter` 不被 `scripts/regression.mjs` 支持（实为全量回归）；首轮失败于 node-agent（见 §3） | 会话执行记录 + §3 |

## 3. 基线已知失败（不属于本任务，Human 指示仅记录）

- `node-agent test/artifact-contract.test.mjs:167`「PEP emits actual activation evidence…」fail：工作树未提交改动 `bundles/permission-pep/index.js`（删除 `agent/status` 兜底监听）与该测试断言未同步。主责在 SEC/GW 侧，T4-ASSET 未触碰 `bundles/`、`node-agent/`。
- 环境注意：Git Bash 下裸 `npm` 报 `'""' 不是内部或外部命令`，须用 `npm.cmd`。

## 4. NOT RUN / 未覆盖

- `console` build/lint、`governance test:ui`（浏览器回归）：本任务无 UI/前端改动，且首轮全量回归在 node-agent 阶段中止未到该步；由 Manager 集成验收时统一执行。
- E2（真实 DSH 装载 Manifest 并回传 Ready）：属 T4-DELIV；本任务交付生成侧与 verify 接口。
- KB/MODEL/MEMORY 的 metadata 完整必填集依赖角色声明数据，当前按 schema 可得字段填充，缺省为 null（OQ-36 强制清单未冻结，未擅自扩权）。
- Manifest/Lease 专用密钥分离（OQ-42 归属 SEC）：当前复用发布签名密钥体系且 purpose 已域分隔，密钥轮换周期未落地。

## 5. 风险与回滚

- 风险① 内容存储选型：bundle 落本地对象存储抽象（`storage.ts`），生产切 MinIO/S3 时接口不变；`release_manifest.manifest` JSONB 整存保证重算一致性。
- 风险② 旧 `/skills` PATCH 语义收紧（内容变化需升 version）：仓库内无既有调用方（console/flywheel 均不经过该 PATCH），若下游脚本依赖旧行为会收到 409。
- 风险③ Manifest 签发新增评估绑定强门禁：存量 release 若无 passed 且 digest 匹配的评估将被 409 拒绝（符合 INV-06，但与旧"先签发后补"习惯冲突）。
- 风险④（环境既有缺口）：`governance/storage/` 未被 `.gitignore` 覆盖，smoke/运行会写入 bundle blob 造成未跟踪噪音；本次已清理，建议 Manager 集成时补 ignore 规则。
- 回滚：本任务全部为增量（新文件 + 新表/新列 + 新导出函数与新路由挂载）；回滚 = revert 工作树中上述文件改动、`DROP TABLE skill_bundle, release_manifest` 并移除 evaluation_runs/skill 新列，旧 skill 存储与既有发布链路不受影响。

## 6. 接口影响（供 Manager 集成）

- 生产者：`governance/src/asset-production.ts`（评估绑定列、Manifest 路由）、`skill-studio.ts`（bundle）、`skills.ts`（digest/不可变 PATCH）。
- 消费者预期：T4-DELIV（SessionManifest 裁剪自 ReleaseManifest entries + digest 校验复用 `verifyReleaseManifest`）、MKT（发布链路引用 releaseManifestId）、AST Studio UI（bundle 预览/verify）。
- 未修改：SEC 注册表、FLT/RUN 主责目录、共享契约、`release-signing.ts`（仅导入）。

## 7. QA 评审修订轮（2026-11-12）

- **P1-1（阻断）已修**：`issueReleaseManifest` 重签在事务内先 `UPDATE` 旧 ACTIVE→SUPERSEDED（`WHERE id=$1 AND status='ACTIVE'`）再 `INSERT` 新 ACTIVE，消除真实 PG 部分唯一索引 `release_manifest_active_per_release` 上的 23505；幂等分支改为复用现存 ACTIVE 的 `releaseManifestId/createdAt/createdBy/signingKeyId` 重建 body 比对 digest（随机 id/时间戳不再使其不可达），语义等价返回 `{ unchanged: true }` 且不写新行。证据：`evidence/pg-regression-r2.log`（embedded PG 18.4：schema 守护双插必 23505、端到端重签通过）、单测以 mock 模拟该索引并断言 BEGIN→UPDATE→INSERT→COMMIT 语句序。
- **P2-1 已修**：签发/读取返回信封 `{ manifest, contentDigest, status, supersededBy, createdAt, createdBy, (unchanged|supersededManifestId) }`；签名 manifest 对象保持 v1 严格模式纯净，信封 `contentDigest` 恒可对流出的 `manifest` 复算（单测 + 真实 PG JSONB 往返均断言）。⚠ 接口影响：消费方需改读 `envelope.manifest.*`。
- **P2-2 已修**：新增 `requireReleaseManagementAccess` 守护 POST 签发 / GET ACTIVE / GET by-id / POST verify / GET evaluation 五条路由及 `runArtifactEvaluation` 的 release 绑定路径——`401 AUTH_REQUIRED`、节点证书 `403 NODE_PRINCIPAL_FORBIDDEN`、跨租户非 admin `403 TENANT_FORBIDDEN`；`AUTH_DISABLED=true` 仅隔离开发环境放行。路由级测试覆盖全部主体组合。
- **P2-3 已修**：新增 limits（513 entries→`MF_TOO_MANY_ENTRIES`、>256KiB→`MF_TOO_LARGE`）、`MF_SIGNATURE_MISSING`/`MF_KEY_UNTRUSTED`、路由级鉴权与信封复算测试；新增真实 PostgreSQL 迁移/回归文件 `governance/test/skill-manifest-pg.test.mjs`。
- 回归结果：`npm.cmd --prefix governance run build` 零错误；单测 16/16；PG 回归 2/2；governance 全量 61/61；`test:runtime` smoke 19/0；`test:mtls` 10/10。node-agent `--filter` 忽略与 permission-pep 基线失败维持"仅记录，不处理"。
- 附带修复：`release_manifest` INSERT 的 `entries/manifest/signature` JSONB 参数改为显式 `JSON.stringify`（node-pg 对数组参数生成 PG array literal 而非 JSON，真实 PG 上报 22P02——又一 mock 掩盖类缺陷，现由 PG 回归测试守护）。
- 已知限制更新：节点侧读取 ReleaseManifest 当前被 403 拒绝；若 T4-DELIV 需要节点拉取，应设计作用域限定的节点读取路径（不放宽签发/重签为管理动作的事实）。

## 8. 更正追加（2026-11-14，AST模块，依据 QA 复验 `.tasks/review/EAAGP-004-v2/qa/skill-manifest-reverify-2026-11-14.md` §2.3）

本节只追加，不改写上文原记录；上文与本节冲突时以本节为准。

- 测试计数过时：:15「12 项新单测」、:25「12/12 pass」、:27「全量 55/55 pass」是首轮数字，已过时。以 §7 :64（单测 16/16、PG 回归 2/2、2026-11-12 口径全量 61/61）为准；QA 2026-11-14 在 HEAD `1fa4a3f` + 7 个文件的隔离树实测：两个 manifest 测试 18/18（16 + 2），串行全量 373/373（仓库测试已增长，与 61/61 口径不可直接比较），tsc 0 错误。
- 基线过时：:5 的基线 `b65b784` 已过时；QA 复验所用 HEAD 为 `1fa4a3f`。
- 迁移登记：:19「登记于 `governance/db/migrations.mjs`」仅在工作区成立，HEAD `1fa4a3f` 尚未登记；该 +1 行（`'migration-v31-skill-manifest.sql'`）随 TC-P1-CLOSE-AST-01 与 SQL 文件同批入库。
- 文档措辞差异 1：`docs/assets/skill-content-addressing-and-release-manifest.md`:11 写对象存储 key=`skill-bundle.<filesDigest>`，实际 key 是去掉 `sha256:` 前缀的 hex，即 `skill-bundle.<filesDigest.slice(7)>`，见 `governance/src/skill-studio.ts`:95。
- 文档措辞差异 2：同一文档 :27 的 fail-closed 错误码未列全，实现中另有 `MF_ENTRY_TYPE_UNSUPPORTED`、`RELEASE_ARTIFACT_MISMATCH` 等（另见 `MF_ARTIFACT_UNRESOLVED`、`MF_ROLE_PACKAGE_UNRESOLVED`、`RELEASE_DIGEST_MISMATCH`、`RELEASE_MANIFEST_NOT_FOUND`、`RELEASE_NOT_FOUND`，以 `governance/src/*.ts` 为准）。本文档未改动，仅在此记录。

## 9. 勘误追加（2026-11-14，AST模块，TC-P1-IMPL-RBR-00 R-2，依据架构口径 TC-P1-IMPL-ARC-03 A+）

本节只追加，不改写上文原记录；上文与本节冲突时以本节为准。

- :14 的 AC-3 语义描述「`loadBoundEvaluation`（兼容审批链 `evaluation_run_id`）」已过时。R-2 修正后，`loadBoundEvaluation` 只认 `package_release.evaluation_run_id`；为空或取不到该评估时，签发返回 409 `EVALUATION_NOT_BOUND`。
- 审批前跑的带 release 评估在审批时被固定；审批后补跑的不替换签发引用。补跑评估仍照常写入 `evaluation_runs.release_id/release_content_digest`，只作记录，不参与绑定。
- 被固定的评估另须满足：`artifact_id` 与 release 一致，`release_id` 为空或等于本 release；否则 `bound=false`，签发返回 409 `EVALUATION_STALE`。
- `evaluationBindingDigest` 与 `applicability` 尚未实现，归后续迁移卡 TC-P1-IMPL-RBR-03。
