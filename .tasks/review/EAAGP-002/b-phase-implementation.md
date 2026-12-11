# EAAGP-002 B 阶段实施记录（RoleDefinition／If-Match／409／编辑器／审计，mock 闭包 E0）

- 文档编号：`EAAGP-002-B-IMPL-v1`
- 状态：**`IMPLEMENTED`（B 阶段代码 + E0/E1 测试；C 阶段闭包冻结未开始）**
- 日期：2026-11-18（Asia/Shanghai）
- 任务依据：[s0-c06-ast-closure.md](./s0-c06-ast-closure.md) §4.3「B. 非闭包增量」、§4.2 S0-I1；[implementation-slices.md](./implementation-slices.md) §3（S0）与 §11.2；[decision-log-2026-11-13.md](../EAAGP-004-v2/decisions/decision-log-2026-11-13.md)「2026-11-17 li 授权下 EAAGP-002 S0 裁定」
- 设计依据：[architecture-design-package.md](./architecture-design-package.md) §4.1／§8.1／§10.1／§10.2／§15.1；[data-structures.md](./data-structures.md) §2.1；[data-contracts.schema.json](./data-contracts.schema.json) `$defs.roleDefinition`

## 0. 结论摘要

1. **B 阶段交付完成**：RoleDefinition `definitionJson`、单调 `revision`、`If-Match` CAS、`409 REVISION_CONFLICT`（含 `currentRevision` 与字段差异）、编辑器读写 API、append-only revision 历史、`authz_log` 审计均已实现，并有真实 PostgreSQL 测试。
2. **C-06 / AST 闭包边界未被突破**：没有创建任何 closure／frozen／packageDigest 列或快照表，没有实现 RolePackage 冻结，没有调用 `resolveRoleClosure`；mock 闭包只存在于 `governance/test/fixtures/rbr-mock-closure.mjs` 与 E0 契约测试，`src/` 不导入它。
3. **`v1.ts`／`assets.ts`／`asset-production.ts` 零改动**（001 S1 并行单写者）。B 阶段用独立模块 `governance/src/role-definitions.ts` 注册，创建入口使用隔离路径 `POST /api/v1/role-definitions`；`POST /api/v1/roles` 仍属于 v1.ts。该路径偏差与并回条件见 §4.2。
4. **权限仅为本地租户 + owner/admin 守卫**，不是 SEC PDP；`authzDecisionId` 明确为 `null`，`data_scope.authorization=LOCAL_TENANT_GUARD`。SEC PDP 接线、Idempotency-Key、Outbox 事件均为 `NOT RUN`。

## 1. 范围与判定（B 阶段）

| 项 | 本阶段 | 证据 |
|---|---|---|
| RoleDefinition `definitionJson`／`revision` 存储 | 已实现：`role_definition.definition_json`／`revision`／`definition_digest`／`role_key`／`updated_at` | `governance/db/migration-v37-rbr-role-definition.sql`；PG 测试 |
| If-Match／409 并发控制 | 已实现：强 ETag（`"<revision>"`）、`If-Match` 接受 `*`／`"n"`／`n`／`W/"n"`／列表；缺失 400、非法 400、陈旧 409 | `test/rbr-role-definition-pg.test.mjs`（含并发双写） |
| 编辑器 API（按设计） | 已实现：`GET/PUT /api/v1/roles/{id}`、`GET /api/v1/roles/{id}/revisions`；创建用隔离入口（§4.2） | 同上 |
| 审计 | 已实现：`rbr.role.read/create/update` 写入 `authz_log`；写路径审计与业务同事务、审计失败 503 fail-closed；revision 历史 append-only | PG 测试（含 `authz_log` 不可用场景） |
| 契约测试（mock 闭包 E0） | 已实现：文档 §5.4 向量逐位复算；mock 闭包字段集／失败关闭／附录 A 映射 | `test/rbr-closure-contract.test.mjs` |
| 明确不做 | `role_package` 闭包列、真实冻结、闭包预览 E1、RolePackage 不可变、AST 生产端调用 | 见 §9 NOT RUN |

## 2. 变更文件（实际修改／新增）

| 文件 | 类型 | 说明 |
|---|---|---|
| `governance/db/migration-v37-rbr-role-definition.sql` | 新增 | additive expand：RoleDefinition 定义/revision/历史表；**无 closure/frozen 列** |
| `governance/db/migrations.mjs` | 修改（追加 1 行） | 登记 v37（原计划 v36 已被 001 S1 `migration-v36-asset-identity-s1.sql` 占用，改用 v37 避免并行冲突） |
| `governance/src/role-definitions.ts` | 新增 | canonical JSON／digest、definition 校验、If-Match/ETag、编辑器路由、revision 历史、审计 |
| `governance/src/index.ts` | 修改（2 行） | 导入并注册 `registerRoleDefinitions`（v1.ts 不动） |
| `governance/test/fixtures/rbr-mock-closure.mjs` | 新增 | **E0 mock 闭包夹具**（测试专用，生产不导入） |
| `governance/test/rbr-closure-contract.test.mjs` | 新增 | E0 契约测试（无数据库） |
| `governance/test/rbr-role-definition.test.mjs` | 新增 | 纯函数测试（digest／If-Match／校验／diff／投影） |
| `governance/test/rbr-role-definition-pg.test.mjs` | 新增 | 真实 embedded PostgreSQL + Fastify inject（E1） |
| `.tasks/review/EAAGP-002/b-phase-implementation.md` | 新增 | 本文件 |

未修改：`governance/src/v1.ts`、`governance/src/assets.ts`、`governance/src/asset-production.ts`、`governance/src/sec-approvals.ts`、`governance/src/sec-approval-kinds.ts`、`governance/src/approvals.ts`、`governance/src/fleet-v1.ts`、`console/**`、003 契约／Action 注册表。

## 3. 数据模型

`role_definition` expand（全部 `IF NOT EXISTS`，可重复执行）：

| 列 | 语义 |
|---|---|
| `definition_json JSONB NOT NULL DEFAULT '{}'` | 客户端可编辑定义的 canonical 快照（不含服务端字段） |
| `revision INTEGER NOT NULL DEFAULT 1` | 单调递增 CAS 版本；历史行缺省 1 |
| `definition_digest TEXT` | `sha256:` + canonical JSON（＝`definition_json`）的 SHA-256 |
| `role_key TEXT` | 业务唯一键；`(tenant_id, role_key)` 部分唯一索引（历史空值不参与） |
| `created_by`／`updated_by TEXT` | 服务端主体（`user`／`service:<id>`／`node:<id>`），不接收客户端自报 |
| `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()` | 服务端时间 |

`role_definition_revision`（append-only 历史）：

`(role_definition_id, revision)` 主键；`definition_json`、`definition_digest`、`change_summary`（CREATE／UPDATE + `fromRevision`／`toRevision`／`fieldDiff`）、`actor`、`request_id`、`created_at`。应用层只 INSERT，不发出 UPDATE／DELETE。

**digest 口径**：`definitionDigest = SHA-256(canonical(definition_json))`，只覆盖客户端可编辑定义（name／description／roleKey／ownerPrincipalId／responsibility／各 policy／assetRequirements／status）；服务端字段（id／tenantId／revision／createdAt／createdBy／updatedAt／updatedBy）由列投影，不进入 digest。canonical 规则与 C-06 §2.3 一致：UTF-8、对象 key 按 Unicode code point 升序、无空格、数组保持顺序。

**历史回填口径**：历史 `role_definition` 行由列默认值获得 `revision=1`／`definition_json='{}'`，**不伪造 revision 1 历史快照**；首次编辑产生 revision 2 历史行。该限制在 §9 保留。

## 4. 编辑器 API

### 4.1 已实现路由

| 方法与路径 | 语义 |
|---|---|
| `POST /api/v1/role-definitions` | B 阶段创建入口：`{ id, tenantId?, definitionJson }` → 201、`revision=1`、ETag；写 revision 1 历史与审计 |
| `GET /api/v1/roles/{id}` | 返回 RoleDefinition 投影（含 `definitionJson`／`definitionDigest`／`revision`／`status`／服务端主体）；`ETag: "<revision>"`；`If-None-Match` 命中返回 304 |
| `PUT /api/v1/roles/{id}` | 全量编辑；必需 `If-Match`（或 `expectedRevision`/`definitionJson.revision` 之一）；成功后 revision+1、返回新 ETag |
| `GET /api/v1/roles/{id}/revisions?limit=` | revision 历史（默认 50，上限 200，按 revision 降序）；读路径审计 |

请求体支持两种形态：

1. `{ "definitionJson": {...}, "expectedRevision"?: n, "definitionDigest"?: "sha256:…" }`（推荐）；
2. 直接提交 RoleDefinition 对象（设计 §10.2「全量编辑」）；`expectedRevision`／`expectedDefinitionRevision` 被剥离为控制字段。

### 4.2 为什么创建入口不是 `POST /api/v1/roles`

- 设计 §10.2 的 `POST /api/v1/roles` 已存在于 `governance/src/v1.ts`；本阶段任务边界明确**不改 v1.ts**（001 S1 并行单写者）。
- 若在独立模块重复注册同一 `METHOD + path`，Fastify 会 `FST_ERR_DUPLICATED_ROUTE` 启动失败；因此 B 阶段使用隔离路径 `POST /api/v1/role-definitions`，并在 `index.ts` 与 v1 同进程注册（测试已验证无重复路由）。
- `POST /api/v1/roles` 仍可创建基础行（`revision=1`、`definition_json='{}'`）；随后用 B 阶段 `PUT` 完成首次编辑。该组合已在 PG 测试「composition with registerV1」中覆盖。
- **并回条件**：001 S1 单写者窗口结束后，由 Manager 指定一次集成改动，把创建语义并回 `POST /api/v1/roles`（保留本模块 handler 或薄转发），再删除隔离别名。B 阶段不改契约方向，只记录实现路径差异。

### 4.3 校验（B 阶段最小集）

- 顶层字段必须属于 Schema `$defs.roleDefinition`；未知字段 422（Schema `additionalProperties:false`）。
- `name`、`roleKey` 必填；`roleKey` 1..200 字符且不含空白；`status ∈ DRAFT/ACTIVE/ARCHIVED`（历史小写值归一化）。
- `id`／`tenantId` 与当前值不同 → 422 `ROLE_DEFINITION_IMMUTABLE_FIELD`；`definitionJson.revision` 与当前 revision 不同 → 409 `REVISION_CONFLICT`。
- 服务端字段 `createdAt`／`createdBy`／`updatedAt`／`updatedBy` 忽略并由列投影。
- **完整 JSON Schema（嵌套 required/pattern）不在 B 阶段**；C 阶段冻结前必须按 `$defs.roleDefinition` 全量校验（NOT RUN）。

## 5. If-Match／409 语义

| 场景 | HTTP | 错误码 | 行为 |
|---|---|---|---|
| 缺 If-Match | 400 | `IF_MATCH_REQUIRED` | 不读取、不写入 |
| If-Match 非法（非 ETag/revision） | 400 | `IF_MATCH_INVALID` | 不写入 |
| If-Match 与当前 revision 不符 | 409 | `REVISION_CONFLICT` | 返回 `error.currentRevision`、`error.submittedRevision`、`error.details.fieldDiff[]`；不写入 |
| `definitionJson.revision`／`expectedRevision` 不符 | 409 | `REVISION_CONFLICT` | 同上 |
| `definitionDigest` 与 canonical 结果不符 | 422 | `DEFINITION_DIGEST_MISMATCH` | 不写入 |
| 并发双写同一 revision | 200 / 409 | `REVISION_CONFLICT` | `SELECT … FOR UPDATE` + `WHERE id AND revision=current` 条件 UPDATE；PG 测试证明恰好一个成功 |
| roleKey 同租户重复 | 409 | `ROLE_KEY_CONFLICT` | 唯一索引；不创建／不更新 |

ETag 为强 ETag `"<revision>"`；不引入第二版本语义。成功响应同时返回 body 内的 `revision`。

## 6. 审计

- 路径：`authz_log`（现有平台审计表），`data_scope` 为 JSON 字符串，含 `requestId`、`reason`、`authorization: "LOCAL_TENANT_GUARD"`、`authzDecisionId: null`、`dataScope`。
- 动作：`rbr.role.read`（含 revisions 列表）、`rbr.role.create`、`rbr.role.update`。
- 写路径（create／update 成功与拒绝）与业务同事务写审计；**审计写失败 → 回滚 + 503 `AUTHZ_AUDIT_UNAVAILABLE`**。PG 测试通过临时重命名 `authz_log` 验证 revision 不变。
- 读路径审计 best-effort：审计不可用不阻断读取（与写路径 fail-closed 区分）。
- `rbr.role.update` 成功审计携带 `fromRevision`／`toRevision`／`definitionDigest`／`fieldPaths`；冲突审计携带 `currentRevision`／`submittedRevision`／`fieldDiff`。
- **不是 SEC Decision**：`authzDecisionId` 为 null，未伪造 Decision 或 ActionExecution。

## 7. 权限（B 阶段本地守卫）

| 场景 | 行为 |
|---|---|
| 未认证 | 401 `AUTHENTICATION_REQUIRED` |
| node 身份 | 403 `NODE_IDENTITY_NOT_ALLOWED`（RoleDefinition 不向节点开放） |
| service 身份 | 同租户可读；写操作 403 `ROLE_WRITE_DENIED` |
| 用户跨租户读取／编辑 | **404 `ROLE_NOT_FOUND`**（不泄露对象存在性） |
| 创建时选择非成员租户 | 403 `TENANT_ACCESS_DENIED`（`singleTenant`） |
| 编辑 | platform-admin／tenant-admin／RoleDefinition owner；否则 403 `ROLE_EDIT_DENIED` |
| `AUTH_DISABLED=true` | 跳过身份/角色/租户成员检查（与 `fleet-auth.ts`、`sec-approvals.ts` 口径一致）；对象校验、If-Match、审计与 fail-closed 仍生效 |

**明确不是** SEC PDP：目标态需改成 `rbr.role.read/update` Action 的权威 Decision，并把 `authzDecisionId` 写入审计。SEC PDP 接线为 `NOT RUN`。

## 8. 契约测试（mock 闭包，E0）

文件：`governance/test/fixtures/rbr-mock-closure.mjs`（测试专用）+ `governance/test/rbr-closure-contract.test.mjs`。

覆盖：

1. **文档 §5.4 可复算向量**：`dependencyDigest=sha256:ceb68ebd…3517`、`closureSnapshotId=dcs_ceb68ebd9992ca4b`、`closureDigest=sha256:1108e54b…ce05` 逐位一致（canonical／排序／截断规则）。
2. **mock 闭包字段集**：`closureSnapshotId/closureSchemaVersion/resolvedAt/dependencyDigest/ownerVersionId/closureDigest/nodes/edges/knowledgeSnapshots/compatibilityResults/aclDecisions/evaluationEvidence/algorithmVersion/partial/truncated/consumeDecisions/allowed`；确定性；versionId 按 D-S0-03 使用 `assetId@version`。
3. **失败关闭**：`partial/truncated`、deprecated 节点、`incompatible/unknown`、consume DENY、read DENY、未知 schema/algorithm、digest 篡改、consume 缺失均被阻断。
4. **D-S0-05 评估证据**：独立 `evaluationDigest`（不改变 `dependencyDigest` 六输入）；证据状态非 `VALID` 阻断 `EVALUATION_INVALID`，digest 篡改阻断 `EVALUATION_DIGEST_MISMATCH`。该字段是 E0 提案向量，当前 AST 响应契约尚未包含，未冒充生产字段。
5. **附录 A 映射**：`nodes→assets`，`usageType/sequence` 只来自 RoleDefinition `assetRequirements`（缺失为 null，不从请求体补）；返回对象**不含** `packageDigest/frozen/frozenPayload/closureSnapshotId` 等冻结字段。
6. **canonical JSON**：key 按 Unicode code point 排序（含非 BMP 字符对照），数组顺序保持。
7. **测试隔离**：静态断言 `src/role-definitions.ts` 不导入 mock 夹具、不调用 `resolveRoleClosure`／`batch-consume-check`、不写 closure/frozen 列。

**证据级别**：E0 契约测试；不能替代 E1／真实 AST 生产端。mock 闭包不创建快照、不落库、不参与 API。

## 9. 验证证据

执行环境：项目 Node `C:\Program Files\nodejs\node.exe` = **v24.19.0**；工作目录 `governance/`。

| # | 命令 | 结果 |
|---|---|---|
| V-1 | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS（0 error）**（2026-11-18；期间发现并等待 001 S1 的 `src/assets/identity.ts` 类型错误修复后复跑） |
| V-2 | `node --import tsx --test test/rbr-role-definition.test.mjs` | **7/7 PASS** |
| V-3 | `node --import tsx --test test/rbr-closure-contract.test.mjs` | **7/7 PASS** |
| V-4 | `node --import tsx --test test/rbr-role-definition-pg.test.mjs` | **13/13 PASS**（embedded PostgreSQL 18.4 + 全量迁移） |
| V-5 | 全量 `governance` test（`node --import tsx --test --test-concurrency=1 test/*.test.mjs`，显式文件列表） | **PASS：623 tests／623 pass／0 fail／0 cancelled**，`duration_ms=1605439`（约 26.8 min，串行） |
| V-6 | 根 `npm test`／`npm run test:core`／`test:ui` | **NOT RUN**（见 §10） |
| V-7 | console 构建／lint／浏览器编辑器 | **NOT RUN**（本阶段未改 console） |
| V-8 | 真实 AST `resolveRoleClosure`／闭包快照／RolePackage 冻结 | **NOT RUN**（G2 未就绪，属 C 阶段） |

### 9.1 全量回归

`governance` 全量测试在**项目 Node** 下执行（注意：直接 `npm.cmd` 会因 PATH 中先命中微信开发者工具 Node v16 而失败；必须显式使用 `C:\Program Files\nodejs\node.exe` 或先修正 PATH）：

```powershell
cd governance
$files = Get-ChildItem test -Filter *.test.mjs | ForEach-Object { "test/$($_.Name)" }
& 'C:\Program Files\nodejs\node.exe' --import tsx --test --test-concurrency=1 @files
```

**结果（2026-11-18）**：

```text
test files: 63
ℹ tests 623
ℹ pass 623
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1605439.1379
```

日志：`.tmp/rbr-full-test-serial.log`（本机运行产物，未提交）。

**环境说明（不是代码失败）**：默认并发执行时，本机 embedded-postgres 的 `initdb` 在大量并发簇启动下会卡在 `syncing data to disk`（CPU 近 0，等待磁盘/句柄）；本次还叠加了一个非本卡发起的并发 full-suite runner。清理卡住的 **test-only** PG 进程后，用 `--test-concurrency=1` 串行重跑得到上述 623/623 PASS。该限制属于本机测试环境，记录在此供 QA／集成复现时参考。

## 10. NOT RUN（明确保留）

1. 根 `npm test`／`npm run test:core`／`npm run test:ui`：**NOT RUN**；本卡只跑到 `governance` 包级全量。
2. console（Role Studio 编辑器 UI、冲突对比、闭包预览）：**NOT RUN**；本阶段未改 `console/**`。
3. 真实 AST 生产端 `POST /api/v1/asset-versions/batch-consume-check`（`resolveRoleClosure`）、闭包快照持久化／回查：**NOT RUN**（G2 未就绪；001 S1 负责）。
4. RolePackage 冻结、`packageDigest`、`frozenPayload`、不可变约束、闭包预览 E1：**NOT RUN／未实现**（C 阶段）。
5. SEC PDP、`rbr.role.*` Action 的权威 Decision、`authzDecisionId` 写入：**NOT RUN**（B 阶段仅本地租户/owner 守卫）。
6. Idempotency-Key 六段键、Outbox 事件、跨服务审计：**NOT RUN**。
7. 数据库层 revision 历史不可变 trigger：**未实现**（迁移 runner 按 `;` 切分 PL/pgSQL body；应用层保证只 INSERT）。直接 SQL UPDATE／DELETE 历史行仍可执行，属已知限制。
8. 完整 JSON Schema（嵌套 required/pattern）校验、secret 扫描：**NOT RUN**；B 阶段只做顶层最小校验。
9. 真实浏览器／无权限／加载失败／异步冲突 UI：**NOT RUN**。
10. Human／QA／Manager 验收：**未发生**。

## 11. 风险、限制与回滚

### 11.1 已知限制

- **创建路径偏差**：`POST /api/v1/role-definitions` 与设计 §10.2 的 `POST /api/v1/roles` 不同；并回条件见 §4.2。在此之前，调用方需知道两个创建入口的区别。
- **历史 revision 1 快照缺失**：历史行首次编辑前没有 revision 1 历史行；不伪造。历史行 `created_by` 为 NULL，API 返回 `createdBy: null`；首次编辑后 `updatedBy` 为真实 actor。
- **digest 不含服务端字段**：若 C 阶段 `definitionSnapshotDigest` 要求覆盖完整 RoleDefinition 对象，需要扩展算法版本并在冻结契约中固定；当前 digest 口径已在本文件 §3 冻结为「可编辑定义」。
- **status 列归一化**：编辑写回大写 DRAFT/ACTIVE/ARCHIVED；历史行小写值在读取时归一化，列本身不被后台批量改写。
- **本阶段无 Idempotency-Key**：PUT 依赖 If-Match；同 revision 重放必然 409，这是 HTTP CAS 语义，不是幂等重放。
- **RoleKey 唯一索引仅对新值生效**：历史行 role_key 为空，不参与冲突；首次编辑时写入。

### 11.2 回滚

- 关闭新编辑器写入口（停止注册／停用 `registerRoleDefinitions`），保留 `role_definition` 新列、`role_definition_revision` 与 `authz_log` 审计；旧 `POST /api/v1/roles`、`GET /api/v1/roles`、v1 冻结路径继续可用。
- 代码回退到 v1.ts 兼容读写；**不 DROP 新表/新列**，不删除已写 revision 或审计。
- 若必须收缩 schema，需独立批准与 Migration review；本阶段不提供自动反向迁移。

## 12. 需求与完成判据映射

| 判据 | 状态 |
|---|---|
| S0-I1 RoleDefinition revision／If-Match／409、编辑器、审计（E0＋E1） | **B 阶段范围内 DONE**；E1 证据为 PG 测试；浏览器编辑器 NOT RUN |
| S0-I2 冻结绑定／packageDigest／不可变 | **NOT STARTED**（C 阶段，等 G2） |
| S0-I3 失败关闭（闭包） | **NOT STARTED**（C 阶段）；B 阶段仅 mock E0 契约测试 |
| S0-I4 构建复核 `CLOSURE_STALE` | **NOT STARTED**（D 阶段） |
| S0-I5 浏览器闭包预览／冻结只读 | **NOT STARTED** |
| S0-I6 RBR-001／002 E0／E1 全量 | **部分**：RoleDefinition 相关 E0／E1 完成；闭包冻结部分 NOT RUN |
| S0-I7 报告分「本轮新增／复用已验证」 | **DONE**（§2 新增；§9 复用现有 authz_log／fleet-auth／migration runner；§10 NOT RUN） |

## 13. 复用已验证（非本轮新增）

- `governance/db/migrations.mjs` 顺序迁移机制（新增 v37 追加；未改机制）。
- `governance/src/fleet-auth.ts` 的 `singleTenant`／`tenantScope` 租户口径（只读复用，零修改）。
- `authz_log` 审计表与现存 `AUTHZ_LOG_INSERT` 形态（只写，不改 schema）。
- `governance/src/v1.ts` 的 `POST/GET /api/v1/roles`（保持原行为；仅被新模块读取同一 `role_definition` 表）。
- Fastify 5 路由／inject、embedded-postgres 测试夹具模式。

## 14. 变更记录

| 日期 | 版本 | 变更 | 状态 |
|---|---|---|---|
| 2026-11-18 | v1 | B 阶段实施：migration v37、role-definitions 模块、index 注册、E0 mock 闭包契约测试、E1 PG 测试、审计与权限守卫 | `IMPLEMENTED` |
