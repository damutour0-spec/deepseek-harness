# ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 状态 | 实验室实现、隔离库测试与 tsc 完成；PR 待合并（不合并） |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-schema-release-closure` |
| 基线 | `feat/eaagp001-ontology-skill` @ `2517783`（PR #97 合并后） |
| 环境 | Windows lab，Node v24.19.0；一次性 `embedded-postgres`（实际服务端 **PostgreSQL 18.4**，与建议 `postgres:16` 的差异沿用 `ACX-B-M2` / `ACX-A-TYPE-TOOL.RELEASE-CLOSURE` 披露），测试结束即删除数据目录 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED** |

## 1. 改动

只做 Schema 的 Release 引用闭包、接口与测试；不重做种子迁移

- 新增 `governance/src/schemas/schema-release-closure.ts`：
  - `resolveSchemaSeedRow`：读取 `asset_type.code=schema` 与其 `asset_type_schema`（`eaagp.schema/v1`）种子行，
    固定校验 `x-schema-dialect=json-schema`、`x-schema-dialect-version=2020-12`、
    `manifest_type=NULL`、`delivery_channels=[]`；缺行或漂移 fail-closed。
  - `resolveSchemaReleaseClosure`：从 DB 解析精确 Schema 版本闭包：
    - `exactVersion`：拒绝 `latest/stable`，要求 `assetVersionId=<assetId>@<version>`；
    - `identity`：资产定义租户与调用租户一致；
    - `contentIntegrity`：`asset_version.content_digest` 必须与冻结信封
      `digestContent({schema,deps,acl,source})` 复算一致；
    - `importClosure`：复用 `computeSchemaImportClosure` 取精确 import 闭包，并逐边校验
      `schema_imports.imported_digest === 被导入版本 content_digest`；自导入、环、不完整闭包全部拒绝。
  - `releaseEntryFromClosure` / `assertSchemaReleaseEntry`：产出/校验 `SCHEMA` Release 条目，
    条目的 `digest` = 被引用 Schema 版本的 `content_digest`，`metadata.seed` 指向种子行
    （`code=schema`、`typeSchemaVersion=eaagp.schema/v1`、`dialect=json-schema`、`dialectVersion=2020-12`），
    `metadata.imports` 记录每条导入边的 `schemaVersionId` / `importedVersionId` / `importedDigest` / `contentDigest`；
    条目层对全部导入边做自导入（`schemaVersionId === importedVersionId`）与导入图 DFS 环检测，
    覆盖根版本自导入、A↔B 链式自导入与不经过根版本的环。
  - `collectSchemaReleaseManifestEntries`：从 `role_package_assets.usage_type='schemas'` 与
    Tool 精确版本的 `tool_runtime_bindings.schema_version_id` 采集 Schema Release 条目；
    同一 Schema 资产被多个版本同时引用时 fail-closed。
  - `getSchemaReleaseReference`：`GET /api/v1/schemas/:id/release-reference` 只读返回闭包与 `releaseEntry`。
- `governance/src/schemas/routes.ts`：登记 `GET /api/v1/schemas/:id/release-reference`。
- `governance/src/asset-production.ts`：`collectManifestEntries` 跳过 `usage_type='schemas'` 的
  SessionManifest EntryType 映射，改为在知识/上下文条目之后追加 `collectSchemaReleaseManifestEntries`
  的 `SCHEMA` 条目；Schema 绑定缺失种子或导入摘要不符时 `issueReleaseManifest` fail-closed。
- `governance/src/delivery/knowledge-context-entry.ts`：KNOWLEDGE/CONTEXT 采集器跳过
  `usage_type='schemas'` 行（Schema 由 schema-release-closure 处理，不误报 `MF_ENTRY_TYPE_UNSUPPORTED`）。
- `governance/src/delivery/session-manifest.ts`：`buildSessionManifest` 在规范化 Entry 前排除治理面
  `SCHEMA` 条目（`asset_type.manifest_type=NULL`，不是 SessionManifest 条目，不向节点下发）；
  ReleaseManifest 仍保留并签名覆盖该条目。
- `governance/test/acx-a-type-schema-release-closure.test.mjs`：新增隔离库正/反向用例。
- `governance/test/skill-manifest.test.mjs`：fake DB 夹具的 Schema 采集查询返回空（夹具无 Schema 绑定）。
- 文档：`docs/contracts/phase2-p1-schema-release-closure.md`。

不做：不重做 `migration-v71` / 种子迁移；不改冻结写入顺序；不改 `node-agent/**`；不改旧 Digest；
不新增迁移；不碰生产。

## 2. 验收命令（实际执行）

```powershell
Set-Location governance
node --import tsx test/acx-a-type-schema-release-closure.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
git diff --check
```

### 2.1 测试结果

| 命令 | 结果 |
|---|---|
| `node --import tsx test/acx-a-type-schema-release-closure.test.mjs` | **PASS**（7 tests / 7 pass / 0 fail） |
| `node --import tsx test/asset-schema-s4.test.mjs` | **PASS**（7 / 7） |
| `node --import tsx test/schema-studio-content-get.test.mjs` | **PASS**（1 / 1） |
| `node --import tsx test/skill-manifest.test.mjs` | **PASS**（32 / 32） |
| `node --import tsx test/skill-manifest-pg.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/p1-10-manifest-wiring.test.mjs` | **PASS**（13 / 13） |
| `node --import tsx test/p1-tool-asset-v2.test.mjs` | **PASS**（11 / 11） |
| `node --import tsx test/acx-a-type-tool-release-closure.test.mjs` | **PASS**（3 / 3） |
| `node --import tsx test/acx-a-type-context-reference-closure.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/p1-manifest-knowledge-context.test.mjs` | **PASS**（18 / 18） |
| `node --import tsx test/gapc-p0-01-release-authority.test.mjs` | **PASS**（5 / 5） |
| `node --import tsx test/route-security-registry.test.mjs` | **PASS**（8 / 8） |
| `node --import tsx test/route-pep.test.mjs` | **PASS**（18 / 18） |
| `node --import tsx test/asset-v2-type-registry.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/legacy-asset-version-map.test.mjs` | **PASS**（9 / 9） |
| `node --import tsx test/acx-a-rel-02-five-failures.test.mjs` | **PASS**（7 / 7） |
| `node --import tsx test/acx-a-rel-03-artifact-release.test.mjs` | **PASS**（2 / 2） |
| `node --import tsx test/asset-dependency-s7.test.mjs` | **PASS**（5 / 5） |
| `node --import tsx test/deliv-session-manifest.test.mjs` | **PASS**（10 / 10） |
| `node --import tsx test/p1-runtime-resolve.test.mjs` | **PASS**（35 / 35） |
| `node --import tsx test/asset-role-closure.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/asset-routes-s1.test.mjs` | **PASS**（7 / 7） |
| `node --import tsx test/phase2-ontology-wiring.test.mjs` | **PASS**（4 / 4） |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS**（无输出） |
| `git diff --check` | **PASS**（无输出） |

（共 23 个测试文件、226 个用例，全部 PASS；新增 1 个测试文件 7 个用例。）

## 3. 新测试验收点

`governance/test/acx-a-type-schema-release-closure.test.mjs`（真实迁移 + 隔离库 + Fastify 路由）：

1. **夹具 / 种子行**：迁移后 `asset_type.code=schema` 与 `asset_type_schema`（`eaagp.schema/v1`）存在，
   `dialect=json-schema`、`dialectVersion=2020-12`、`manifest_type=NULL`、`delivery_channels=[]`；
   `resolveSchemaSeedRow` 与 `GET /api/v1/schemas/:id/release-reference` 都能指出该种子行；
   Schema 版本由 `POST /api/v1/schemas` 创建，`schema_imports.imported_digest` 等于被导入版本的
   `content_digest`，闭包的 `contentIntegrity` 复算一致。
2. **正向（隔离库）**：Tool→Schema 精确绑定（`tool_runtime_bindings.schema_version_id`）与
   `role_package_assets.usage_type='schemas'` 两条引用来源（共存时不重复条目）→ RolePackage →
   `tool-build-artifacts` → `issueReleaseManifest` 的 `SCHEMA` 条目带：
   `assetVersionId`、`version`、`digest`（= DB `asset_version.content_digest`）、
   `metadata.seed`（种子行）、`metadata.contentDigest`、`metadata.imports[]`（导入版本 + 双方 Digest）、
   `metadata.importClosureDigest`；ReleaseManifest 验签通过，`getActiveReleaseManifest` 回读一致；
   签发前后 Schema `content_digest` / `compiled_digest` / `source_digest` 不变；
   `buildSessionManifest` 仍可签发且不带 `SCHEMA` 条目（不是 SessionManifest 条目）。
3. **反向（自导入 / 链式自导入）**：`POST /api/v1/schemas/:id/imports` 与 `POST /api/v1/schemas` 均以
   `422 SCHEMA_IMPORT_SELF` 拒绝；直接插入 `schema_imports` 被数据库 CHECK 拒绝；
   `assertSchemaReleaseEntry` 拒绝含自导入的 SCHEMA 条目。另覆盖链式自导入（A 导入 B、B 导入 A）：
   `POST /api/v1/schemas/schema.acx.imported/imports` 以 `400 SCHEMA_IMPORT_CYCLE` 拒绝且不落边；
   Entry 层 `metadata.imports` 同时携带 A→B 与 B→A 时以 `400 SCHEMA_IMPORT_CYCLE` 拒绝；
   绕过 API 直接写入 B→A 存储行后，`resolveSchemaReleaseClosure` 与 `issueReleaseManifest` 均以
   `400 SCHEMA_IMPORT_CYCLE` 拒绝且 `release_manifest` 行数为 0；删除该行后闭包恢复。
4. **反向（Digest 不符）**：写路径 `POST /api/v1/schemas/:id/imports` / `POST /api/v1/schemas` 以
   `409 SCHEMA_IMPORT_DIGEST_MISMATCH` 拒绝且不留行；把 `schema_imports.imported_digest` 直接改成错值后，
   `resolveSchemaReleaseClosure` 与 `issueReleaseManifest` 仍以 `SCHEMA_IMPORT_DIGEST_MISMATCH` 拒绝
   （`details` 给出 expected/actual），该 Release 的 `release_manifest` 行数为 0；
   恢复正确 Digest 后同一 Release 可正常签发。
5. **反向（认证开启，跨租户/非成员）**：`AUTH_DISABLED=false` 下，
   `GET /api/v1/schemas/schema.acx.root/release-reference` 对同租户拥有者返回 200 完整闭包；
   对 tenant-b 成员（不选租户）返回隐藏 `404 ASSET_NOT_FOUND`；对 tenant-b 成员选择 `tenantId=tenant-a`
   返回 `403 TENANT_ACCESS_DENIED`；对无租户 membership 用户返回 `403 TENANT_MEMBERSHIP_REQUIRED`；
   所有拒绝响应均不包含 root/imported Digest、Schema 正文键（`properties`）、`contentIntegrity`、
   `releaseEntry`、`importClosure` 或导入资产 id。
6. **反向（缺种子 / 方言漂移）**：事务内删除种子行或把 `x-schema-dialect-version` 改成 `2019-09`，
   `resolveSchemaSeedRow` 与 `resolveSchemaReleaseClosure` 分别以 `SCHEMA_SEED_MISSING` /
   `SCHEMA_SEED_DIALECT_MISMATCH` fail-closed；回滚后种子行恢复可用。

## 4. 未覆盖 / 残余

- `requiresApproval=false` 的内置 Schema 种子与进入 `release.CONSUMABLE` 的审批边界仍按 M2 计划 §8 保持未决；
  本卡不把 Schema 写成已经"可消费准入"。ReleaseManifest 的 `SCHEMA` 条目是治理面引用闭包，不向节点下发。
- RolePackage 创建路由（`POST /api/v1/roles/:id/packages`）仍未开放 `assets.schemas` 显式数组；
  本卡的 Schema 引用来源是 Tool→Schema 的 `tool_runtime_bindings.schema_version_id` 与
  `role_package_assets.usage_type='schemas'`（两者均已验证）。若要让岗位包直接声明 Schema，
  需另开任务扩展 RolePackage 契约/编译器，不在本卡边界。
- `POST /api/v1/schemas` 仍不写 `asset_type_code` / `type_schema_version`（SEED 卡已披露的边界）；
  Release 闭包按 `asset_definition.kind/canonical_kind` 与 `content_digest` 解析，未改冻结写入。
- 独立 QA `.VERIFY` 未在本卡执行；生产环境、生产数据库/迁移均 **NOT RUN**。
- 未重跑全量 `npm test`（Windows `embedded-postgres` 环境限制）；已运行上列 23 个直接相关测试文件。

## 5. Grok 复核补强（PR #100）

- 补 `GET /api/v1/schemas/:id/release-reference` 跨租户/非成员用例（认证开启）：同租户拥有者 200；
  跨租户成员隐藏 404、选择他租户 403 `TENANT_ACCESS_DENIED`、无 membership 403 `TENANT_MEMBERSHIP_REQUIRED`；
  拒绝响应不包含 Schema 正文键与任何 Digest/闭包字段。
- 补导入链自导入（A 导入 B、B 导入 A）用例：API 400 `SCHEMA_IMPORT_CYCLE` 不落边；Entry 层
  `metadata.imports` 全边 DFS 环检测拒绝；直接写存储行后 Release 闭包与 `issueReleaseManifest`
  均 400 `SCHEMA_IMPORT_CYCLE` 且不留 `release_manifest` 行。文档写明条目层不只比对根版本。
- 重跑：新增测试 **7/7 PASS**；相关回归 23 个文件 **226/226 PASS**；`tsc --noEmit` PASS；
  `git diff --check` PASS。push 后回归状态见 PR #100。

## 6. 回滚

- `git revert <本 PR 提交>` 即可回退代码、测试与文档；无数据库迁移、无 schema 变更、无生产数据变更。
- 业务回滚口径：停止把新的 Schema 放进可消费 Release；不改旧 Digest。
