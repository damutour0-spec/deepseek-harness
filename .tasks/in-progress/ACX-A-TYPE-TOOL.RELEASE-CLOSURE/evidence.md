# ACX-A-TYPE-TOOL.RELEASE-CLOSURE 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-TOOL.RELEASE-CLOSURE`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 状态 | 实验室实现、隔离库测试与 tsc 完成；PR 待合并（不合并） |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-tool-release-closure` |
| 基线 | `feat/eaagp001-ontology-skill` @ `c119c4c1edc5a3ee8cc33fcfcef28b3520e8dd4d` |
| 环境 | Windows lab，Node v24.19.0；一次性 `embedded-postgres`（实际服务端 **PostgreSQL 18.4**，与建议 `postgres:16` 的差异沿用 `ACX-B-M2` 披露），测试结束即删除数据目录 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED** |

## 1. 改动

只做 Tool 的 Release / Manifest 绑定与测试：

- `governance/src/asset-production.ts`：`collectManifestEntries` 读取 `asset_type.manifest_type`（按版本/定义类型码回退解析）。
  - `TOOL` Entry 仅在 `asset_type.manifest_type = 'TOOL'` 时产出；`mcp-server` 的 `manifest_type` 为空，
    以 `422 MF_ENTRY_TYPE_UNSUPPORTED` fail-closed，不写 `release_manifest` 行。
  - 产出前要求精确 `version`（拒绝 `latest/stable`）与非空 `digest`；Entry 仍写
    `assetVersionId = asset_version.id`、`version`、`digest = asset_version.content_digest`、`metadata.schemaDigest = digest`。
- `governance/test/acx-a-type-tool-release-closure.test.mjs`：新增隔离库正向/反向测试。
- `governance/test/skill-manifest.test.mjs`：fake DB fixture 补齐 `asset_type_manifest_type`（模拟新查询列）。
- `docs/contracts/phase2-p1-tool-implementation-notes.md`：补充 §2.4 Release 闭包与 `manifest_type` 拒绝规则。

不做：不改 `node-agent/**`；不改 `tool-lifecycle.ts` 的 INSERT 顺序；不重做内容列 UPDATE 权限；
不新增迁移；不改旧 Digest；不碰生产。

## 2. 验收命令（实际执行）

Windows 中文用户名下 `embedded-postgres` 的 `initdb` 需要 ASCII 路径；按 `ACX-B-M2` 的方式用
`subst Z:` 把 `governance/` 映射为 ASCII 盘符，并通过 `ACX_TOOL_RELEASE_PGDATA` 指定临时数据目录
（新测试同时传 `initdbFlags: ['--locale=C', '--encoding=UTF8']`）：

```powershell
subst Z: "<repo>/governance"
Set-Location Z:\
$env:ACX_TOOL_RELEASE_PGDATA = "Z:\.pgdata-acx-tool-release-<pid>"
node --import tsx "Z:\test\acx-a-type-tool-release-closure.test.mjs"
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
subst Z: /D
```

### 2.1 测试结果

| 命令 | 结果 |
|---|---|
| `node --import tsx test/acx-a-type-tool-release-closure.test.mjs` | **PASS**（3 tests / 3 pass / 0 fail） |
| `node --import tsx test/skill-manifest.test.mjs` | **PASS**（31 / 31） |
| `node --import tsx test/skill-manifest-pg.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/p1-tool-asset-v2.test.mjs` | **PASS**（11 / 11） |
| `node --import tsx test/p1-10-manifest-wiring.test.mjs` | **PASS**（13 / 13） |
| `node --import tsx test/phase2-ontology-wiring.test.mjs` | **PASS**（4 / 4） |
| `node --import tsx test/p1-manifest-knowledge-context.test.mjs` | **PASS**（18 / 18） |
| `node --import tsx test/phase2-ontology-delivery.test.mjs` | **PASS**（9 / 9） |
| `node --import tsx test/p1-c2-tool-only-manifest.test.mjs` | **PASS**（2 / 2） |
| `node --import tsx test/gapc-p0-01-release-authority.test.mjs` | **PASS**（5 / 5） |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS**（无输出） |
| `git diff --check` | **PASS**（无输出） |

## 3. 新测试验收点

`governance/test/acx-a-type-tool-release-closure.test.mjs`（真实迁移 + 隔离库 + Fastify 路由）：

1. **正向**：`tool.qms.search_quality_records@1.0.0` 冻结并发布 → RolePackage（精确版本）→
   `POST /api/v1/tool-build-artifacts` → `dependency_manifest.tools[0]` 带 `assetVersionId`/`version`/`digest`
   → `issueReleaseManifest` 的 `TOOL` Entry 带 `assetVersionId`、`version`、`digest`（等于 DB `asset_version.content_digest`）
   → `getActiveReleaseManifest` 回读一致 → `buildSessionManifest` 后 SessionManifest 的 `TOOL` Entry 仍能指出
   `version` 与 `digest`，验签通过；Release 签发前后 `content_digest` / `compiled_digest` 不变。
2. **反向 A（BuildArtifact）**：把 `mcp-server-qms@1.0.0`（`asset_type.manifest_type IS NULL`）绑定到
   RolePackage `tools`；`buildToolOnlyDependencyManifest` 与 `POST /api/v1/tool-build-artifacts` 以
   `422 ONT_DEPENDENCY_INVALID` 拒绝，`POST /api/v1/build-artifacts` 也 422 拒绝，`build_artifact` 行数不增加。
3. **反向 B（ReleaseManifest）**：即使直接把 `mcp-server` 版本写进 `role_package_assets(usage_type='tools')`，
   `issueReleaseManifest` 仍以 `422 MF_ENTRY_TYPE_UNSUPPORTED` 拒绝（`details.manifestType = null`、
   `assetTypeCode = 'mcp-server'`），该 release 的 `release_manifest` 计数为 0；既有可消费条目中不含 `mcp-server`。

## 4. 未覆盖 / 残余

- `requiresApproval=false` 的内置 Tool 种子与进入 `release.CONSUMABLE` 的审批边界仍按 M2 计划 §8 保持未决；
  本卡不把 Tool 写成已经“可消费准入”。
- 独立 QA `.VERIFY` 未在本卡执行；生产环境、真实 QMS/ERP、生产数据库/迁移均 **NOT RUN**。
- 未重跑全量 `npm test`（Windows `embedded-postgres` 环境限制）；已运行上列与 ReleaseManifest /
  Tool 链直接相关的 10 个测试文件、共 102 个用例。
- `ACX-A-REL-03` 暂存/发布指针、`GAPA-R3-01.TXN` 事务与 `GAPA-R2-02` DB 权限仍是独立任务，不在本单变更。

## 5. 回滚

- `git revert <本 PR 提交>` 即可回退代码与测试；无数据库迁移、无 schema 变更、无生产数据变更。
- 业务回滚口径：停止把新的 Tool 放进可消费 Release；不改旧 Digest。
