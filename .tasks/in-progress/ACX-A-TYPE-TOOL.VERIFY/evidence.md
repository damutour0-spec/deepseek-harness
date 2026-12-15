# ACX-A-TYPE-TOOL.VERIFY 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-TOOL.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 状态 | 实验室验证完成（八行 + 负向 PASS）；独立 QA 尚未执行；PR 待合并（不合并） |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-tool-verify` |
| 基线 | `feat/eaagp001-ontology-skill` @ `6db99f2776fca0087a01ae030f0449dfa73e0da9`（PR #100 合并后，已含 PR #94 `.RELEASE-CLOSURE`） |
| 环境 | Windows lab，Node v24.19.0；一次性 `embedded-postgres`（实际服务端 **PostgreSQL 18.4**，与建议 `postgres:16` 的差异沿用 `ACX-B-M2` / 前序闭包证据披露），测试结束删除数据目录 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED**；未写 `release.CONSUMABLE`（§8 审批边界未决） |
| 边界（item 124） | 2026-12-15 Owner：tools-only `eaagp.tool-build-artifact/v1` **不入**通用 `POST /api/v1/evaluation-runs`；TOOL 评估/Release 走规范 `POST /api/v1/build-artifacts`。不再是待修缺陷，也不是生产准入。见 §5 第 1 项 |

## 1. 改动

只加测试与证据，不改产品代码：

- `governance/test/acx-a-type-tool-verify.test.mjs`：新增隔离库验证测试（9 个用例：八行 + mcp-server 负向）。
  - 一次性 embedded PostgreSQL 跑全量迁移；注册真实路由（`registerV1` / `registerAssetIdentityRoutes` / `registerAssetProduction`）。
  - 测试内建隔离库触发器捕获 `asset_version` INSERT 时的受保护列，并禁止 INSERT 后 UPDATE 这些列（**实验室守卫，不是生产 REVOKE**）。
- `.tasks/in-progress/ACX-A-TYPE-TOOL.VERIFY/evidence.md` 与 `runs/*.out.txt`：八行表、命令、原始输出与缺口。

不做：不改产品代码（`asset-production.ts`、`tool-lifecycle.ts`、`tool-delivery.ts`、迁移、`node-agent/**` 均未改）；不写 `release.CONSUMABLE`；不加迁移；不改旧 Digest；不碰生产。

## 2. 验收命令（实际执行）

Windows 中文用户名下 `embedded-postgres` 的 `initdb` 需要 ASCII 路径；按前序凭证方式用 `subst Z:` 把 `governance/` 映射为 ASCII 盘符：

```powershell
subst Z: "<repo>/governance"
Set-Location Z:\
$env:ACX_TOOL_VERIFY_PGDATA = "Z:\.pgdata-test-acx-tool-verify-<pid>"
node --import tsx test/acx-a-type-tool-verify.test.mjs

# 相关测试
node --import tsx test/acx-a-type-tool-release-closure.test.mjs
node --import tsx test/p1-tool-asset-v2.test.mjs
node --import tsx test/p1-c2-tool-only-manifest.test.mjs
node --import tsx test/skill-manifest.test.mjs
node --import tsx test/skill-manifest-pg.test.mjs
node --import tsx test/p1-10-manifest-wiring.test.mjs
node --import tsx test/gapc-p0-01-release-authority.test.mjs
node --import tsx test/p1-16-qms-mcp-http.test.mjs
node --import tsx test/phase2-ontology-wiring.test.mjs

node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
git diff --cached --check
subst Z: /D
```

### 2.1 测试结果

| 命令 | 结果 | 原始输出 |
|---|---|---|
| `node --import tsx test/acx-a-type-tool-verify.test.mjs` | **PASS**（9 tests / 9 pass / 0 fail；PostgreSQL 18.4） | `runs/acx-a-type-tool-verify.out.txt` |
| `node --import tsx test/acx-a-type-tool-release-closure.test.mjs` | **PASS**（3 / 3） | `runs/acx-a-type-tool-release-closure.out.txt` |
| `node --import tsx test/p1-tool-asset-v2.test.mjs` | **PASS**（11 / 11） | `runs/p1-tool-asset-v2.out.txt` |
| `node --import tsx test/p1-c2-tool-only-manifest.test.mjs` | **PASS**（2 / 2） | `runs/p1-c2-tool-only-manifest.out.txt` |
| `node --import tsx test/skill-manifest.test.mjs` | **PASS**（32 / 32） | `runs/skill-manifest.out.txt` |
| `node --import tsx test/skill-manifest-pg.test.mjs` | **PASS**（6 / 6） | `runs/skill-manifest-pg.out.txt` |
| `node --import tsx test/p1-10-manifest-wiring.test.mjs` | **PASS**（13 / 13） | `runs/p1-10-manifest-wiring.out.txt` |
| `node --import tsx test/gapc-p0-01-release-authority.test.mjs` | **PASS**（5 / 5） | `runs/gapc-p0-01-release-authority.out.txt` |
| `node --import tsx test/p1-16-qms-mcp-http.test.mjs` | **PASS**（19 / 19） | `runs/p1-16-qms-mcp-http.out.txt` |
| `node --import tsx test/phase2-ontology-wiring.test.mjs` | **PASS**（4 / 4） | `runs/phase2-ontology-wiring.out.txt` |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS**（exit 0，无诊断输出） | `runs/tsc-noemit.out.txt`（含命令与退出码） |
| `git diff --cached --check` | **PASS**（无输出） | 见提交记录 |

以上 10 个测试文件共 104 个用例全部通过。

## 3. 矩阵八行（实跑证据）

| 行 | 隔离库实跑证据（`governance/test/acx-a-type-tool-verify.test.mjs`） | 结果 |
|---|---|---|
| 创建 | `POST /api/v1/assets` 创建 `tool.qms.search_quality_records`（`canonical_kind=tool`，`asset_definition.status=draft`，`tenant_id=tenant-a`）与提供者 `mcp-server-qms`（`kind=mcp-server`，`canonical_kind=tool`）；种子 `asset_type.tool.manifest_type='TOOL'`、`mcp-server.manifest_type=NULL`；仅用 `kind=mcp-server` 创建以 `422 ASSET_KIND_INVALID` 拒绝且不落定义行 | PASS |
| 类型化配置 | `asset_type_schema(tool, eaagp.tool/v2)` 存在，`validator_id=eaagp.tool-validation/v2`、`x-p02-skeleton=false`；`POST /api/v1/asset-types/tool/validate` 返回 `valid=true`、`skeleton=false`、`inputDigest/outputDigest` 与 schema 子树复算一致、PDP 映射 `{action: qms.tool.invoke, resource: qms-tool:qms.search_quality_records}`；5 个非法形态全部 422 且不落版本行：输入摘要不符 `TOOL_SCHEMA_DIGEST_MISMATCH`、秘密原文 `TOOL_SECRET_MATERIAL_FORBIDDEN`、权限点非法 `TOOL_PERMISSION_REF_INVALID`、WRITE 未声明 `requiresApproval=true`、名称不一致 `TOOL_NAME_MISMATCH` | PASS |
| 版本冻结 | `POST /api/v1/assets/tool.qms.search_quality_records/versions`（version=`1.0.0`）→ 200；INSERT 捕获确认同一条 `INSERT` 已写齐 `asset_type_code=tool`、`type_schema_version=eaagp.tool/v2`、`lifecycle_state=FROZEN` 与全部受保护列；重复冻结 `409 ASSET_VERSION_ALREADY_EXISTS`；`latest` 非精确版本 `400 IMMUTABLE_VERSION_REQUIRED` 且不落行 | PASS |
| Digest | `content_digest = digestContent({schema, deps: [], acl: {}, source: {}})` = `sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4`；`compiled_digest = digestContent(toolContent)` = `sha256:6980daa2345c71f46b95689265d5368e2df3a8b4515ef500b68d56a781940a2b`；`GET /api/v1/tool-assets/:id/versions/1.0.0` 返回的 `assetVersionContentDigest/toolContractDigest/inputDigest/outputDigest/lifecycleState/pdp` 一致；尝试 `UPDATE asset_version SET content_digest=...` 被隔离库守卫拒绝，旧值不变 | PASS |
| 依赖 | Tool 内容 `provider` 固定为 `mcp-server-qms@1.0.0`（`asset_type=mcp-server`、`manifest_type=NULL`、`lifecycle_state=FROZEN`，`canonical_kind=tool`）；引用未冻结 provider 版本以 `409 TOOL_PROVIDER_VERSION_NOT_FOUND` 拒绝且不落 `1.0.1` 版本行；RolePackage 引用未评估/未发布的 Tool 版本以 `409 ASSET_VERSION_NOT_PUBLISHED` 拒绝且不落 `role_package`；发布后 RolePackage 绑定 `role_package_assets(usage_type=tools, asset_version_id=tool...@1.0.0)`，并在 BuildArtifact `dependency_manifest.tools` 固定版本与 Digest（见第 7 行） | PASS |
| 验证 | 种子 evaluator `tool.input-output-schema`、`tool.secret-scan`、`tool.risk-param-constraints`、`tool.permission-ref` 均 `active`；未评估前 publish 以 `409 ASSET_EVALUATION_REQUIRED` 拒绝；真实 `POST /api/v1/asset-evaluation-runs`（`aer.acx.tool.verify`）返回 `passed`，`content_digest` 等于冻结 Digest，`contentDigest`/`plaintextSecretScan`/`dependencyClosure` 检查通过；publish 后 `asset_version.lifecycle_state=PUBLISHED`、`asset_definition.status=active` | PASS |
| BuildArtifact 或等价产物 | `POST /api/v1/tool-build-artifacts` 产出 `build_artifact`，`dependency_manifest.schemaVersion=eaagp.tool-dependency-manifest/v1`，`tools[0]` 固定 `assetId/assetVersionId/version=1.0.0/digest=content_digest/executionMode=gateway/runtimeToolName/permissionRef/namespace/protocol`（`content_digest=sha256:bcb284...`）；通用 `POST /api/v1/build-artifacts` 产出 `ba.acx.tool.verify.general`，`dependency_manifest.tools` 按 P1-C2 形状固定同一精确版本与 Digest（`content_digest=sha256:700add...`）；两行均落 `build_artifact` 且不含 `mcp-server`（tools-only 独立 digest 不入通用评估链，见 §5 第 1 项） | PASS |
| Release | `rel.acx.tool.verify` 创建为 `PENDING_APPROVAL` → 真实 artifact 评估 `evr.acx.tool.verify` 通过（`reproducibleBuild`/`dependencyManifest`/`assetEvaluationClosure`/`plaintextSecretScan` 通过，闭包仅有 `tool.qms.search_quality_records@1.0.0` 且指向 `aer.acx.tool.verify`）→ 本地 `AUTH_DISABLED` 审批到 `APPROVED`（不写 `release.CONSUMABLE`）→ `POST /api/v1/releases/rel.acx.tool.verify/release-manifests` 签发 `rmf.acx.tool.verify`（ACTIVE）；TOOL Entry：`ref=tool.qms.search_quality_records`、`assetVersionId=tool.qms.search_quality_records@1.0.0`、`version=1.0.0`、`digest=sha256:80039f...bebb4`、`delivery=GATEWAY`、`mandatory=true`，`metadata.schemaDigest=runtimeToolName/executionMode=gateway/riskClass=READ/namespace=qms`；`verifyReleaseManifest` 返回 `{digestBound:true, signatureValid:true}`；DB 行、`getActiveReleaseManifest`、HTTP GET 回读一致；Entry 列表无 `mcp-server`；Release 签发前后 AssetVersion Digest 不变且受保护列仍等于 INSERT 捕获；`SessionManifest` 签名的 TOOL Entry 仍为同一 `version=1.0.0` 与 `digest`，验签通过 | PASS |

## 4. 负向：「mcp-server 不是可消费条目」

实跑用例：`反向：mcp-server（manifest_type NULL）不得进入 BuildArtifact 或 ReleaseManifest 可消费条目`（PASS）。

- 先把 `mcp-server-qms@1.0.0` 真实评估并发布到 `PUBLISHED`，证明拒绝不是生命周期未就绪；其 `asset_type.manifest_type` 仍为 `NULL`。
- RolePackage（`assets.tools=[mcp-server-qms@1.0.0]`）可以存在（历史/坏绑定），绑定行 `usage_type=tools, asset_type_code=mcp-server, manifest_type=NULL`。
- BuildArtifact 路径 fail-closed（三条入口实际错误码不同）：
  - `buildToolOnlyDependencyManifest` 拒绝 `422 ONT_DEPENDENCY_INVALID`；
  - `POST /api/v1/tool-build-artifacts` → `422 ONT_DEPENDENCY_INVALID`；
  - `POST /api/v1/build-artifacts` → `422 TOOL_RUNTIME_BINDING_REQUIRED`（`compileDshPackage` 先于 tools 闭包执行，`mcp-server` 内容没有 `runtimeToolName`；本夹具下不是 `ONT_DEPENDENCY_INVALID`）；
  - `build_artifact` 行数前后不变。
- 即使把 `mcp-server` 版本直接写进既有正例岗位包的 `role_package_assets(usage_type='tools')`，并让另一条 release 已 `APPROVED`：
  - `POST /api/v1/releases/rel.acx.tool.verify.mcp/release-manifests` → `422 MF_ENTRY_TYPE_UNSUPPORTED`；
  - 直接调用 `issueReleaseManifest` 抛出 `422 MF_ENTRY_TYPE_UNSUPPORTED`，`details = { assetVersionId: 'mcp-server-qms@1.0.0', manifestType: null, assetTypeCode: 'mcp-server' }`；
  - 该 release 的 `release_manifest` 计数为 0；既有正例 ReleaseManifest 的条目中不含 `mcp-server`；既有 BuildArtifact 的 `dependency_manifest.tools` 不含 `mcp-server`。

原始输出：`runs/acx-a-type-tool-verify.out.txt` 的 `[evidence][negative]` 行。

## 5. 缺口 / 未覆盖（如实保留）

第 1 项已于 2026-12-15（item 124）由 owner 定为边界，不再是待修缺陷。其余项仍按原记录保留。

1. **tools-only BuildArtifact 独立 digest：已由 owner 定为边界（不入通用评估链）**（2026-12-15，item 124；不再是待修缺陷）
   - `POST /api/v1/tool-build-artifacts` 使用独立 `eaagp.tool-build-artifact/v1` digest（ADR-0020 §负面已声明不在统一范围）。Owner 决定：该独立 digest **不进入**通用 `POST /api/v1/evaluation-runs` 评估链。对同一 `tool-build-artifact` 调用通用评估会 `reproducibleBuild` 失败；探针 `evr.acx.tool.verify.toolsonly.gap` 的既有记录（HTTP 200、`status=failed`，唯一失败检查是 `reproducibleBuild`，其余 `runtimePinned/dependencyManifest/ontologyProjectionBound/assetEvaluationClosure/plaintextSecretScan` 均 passed）即该边界的观察，不是缺陷。探针输出见 `runs/acx-a-type-tool-verify.out.txt` 的 `[evidence][row-7][gap-probe]` 行。本次只改文档，未重跑该探针。
   - TOOL 评估与 Release 走规范 `POST /api/v1/build-artifacts`（本卡“验证 / BuildArtifact / Release”真评估链路即用此等价 BuildArtifact）。本卡**不声称** tools-only artifact 通过通用技术评估，也不把该边界写成生产准入（生产准入仍 **NOT ADMITTED**）。既有 PR #94 测试（`acx-a-type-tool-release-closure.test.mjs`，3/3 PASS）仍用夹具评估覆盖 tools-only artifact → ReleaseManifest 的绑定。若未来要让 tools-only digest 进入通用评估门，需另开设计/ADR 变更（不在 M2）。
2. **审批与可消费状态未覆盖**：`release.CONSUMABLE` 未写入；`tool` 种子 `lifecycle_policy.requiresApproval=false` 的 §8 审批边界仍未决，生产准入 **NOT ADMITTED**。本卡 Release 行只经 `AUTH_DISABLED=true` 本地开发模式 `POST /api/v1/package-releases/:id/approve` 到 `APPROVED`，`approved_by=dev`，不经过生产审批/四眼/灰度/激活，不代表生产受控审批，也不证明可消费状态。
3. **版本不可改写是隔离库测试守卫，不是生产 REVOKE**：`asset_version` 的 `schema/deps/acl/source/content_digest/compiled_digest/source_digest/asset_type_code/type_schema_version` 在 INSERT 后的 UPDATE 被本测试自装的 `acx_tool_verify_forbid_protected_update` BEFORE UPDATE 触发器拒绝（`ACX_VERIFY_PROTECTED_COLUMN_UPDATED`）；这是实验室守卫，**不是生产 REVOKE**。`GAPA-R2-02.DB-IMMUTABLE` 的 `eaagp_app` 权限收口不在本卡执行；本测试用表 owner（`mfg`）连接。
4. **PostgreSQL 版本差异**：隔离库为一次性 `embedded-postgres`（实际服务端 **PostgreSQL 18.4**），不是建议的 `postgres:16`；沿用 `ACX-B-M2` / 前序闭包披露。`gapa-r2-00-app-write.test.mjs` 与 `gapa-r2-02-negative.test.mjs` 需要 Docker `postgres:16`，本会话 Docker daemon 不可用，**NOT RUN**。
5. **SessionManifest 覆盖边界**：`buildSessionManifest` / `verifySessionManifest` 是同一进程内签名与验签，未经过外部节点/加载器的真实消费；SessionManifest 的 `TOOL` 条目只携带 `ref/version/digest`，**不携带 `assetVersionId`**（`ReleaseManifest` 的 `TOOL` 条目携带 `assetVersionId`）。真实节点装载与运行时 `tools/call` **NOT RUN**。
6. 全量 `npm test` **NOT RUN**（本卡只要求相关测试 + tsc）；已运行上列 10 个测试文件共 104 用例 + tsc。
7. 生产环境、真实 QMS/ERP、真实节点装载与运行时 `tools/call`、生产数据库/迁移均 **NOT RUN**；未连接生产。
8. 观察（非缺口）：`/api/v1/build-artifacts` 的 `dependency_manifest.tools` 是 P1-C2 六字段形状，`/api/v1/tool-build-artifacts` 额外带 `permissionRef/namespace/protocol`；两者都固定精确 `version` 与 `digest`。通用 `/api/v1/build-artifacts` 对 mcp-server 绑定返回 `TOOL_RUNTIME_BINDING_REQUIRED`（先于 tools 闭包），不是 `ONT_DEPENDENCY_INVALID`。

## 6. 回滚

- `git revert <本 PR 提交>` 即可回退新增测试与证据；无数据库迁移、无 schema 变更、无生产数据变更、无产品代码变更。
- 业务回滚口径：停止把新的 Tool 放进可消费 Release；不改旧 Digest。
