# AC7 — `p1-tool-asset-v2` 7 项既有失败修复报告（A/B 裁定 + 独立复验）

- 日期：2026-12-11（CST）
- 任务卡：`docs/ops/task-card-ac7-governance-asset-v2-failures.md`（该卡提交在 B-1 文档线 `09bbe03`，当前主线 `090f646` 无此文件；A/B 裁定同时记录于本报告与 PR 描述）
- 分支：`damutour0-spec/ac7-tool-asset-v2-r5`（独立 worktree，基线 `origin/feat/eaagp001-ontology-skill` = `090f646`）
- 性质：既有缺陷修复的**独立复验 + 契约守卫补强**；未部署、未改生产环境/DB/Secret/Gate/准入

## 0. 结论摘要（重要事实校正）

1. **A/B 裁定：B** —— `mcp-server` 不是独立 canonical asset kind，而是 Tool 的展示/提供者子类型（`asset_type_code='mcp-server'`，`manifest_type=NULL`，非可消费 Release Entry）。原失败是**测试夹具**以 `kind/canonicalKind=mcp-server` 创建资产，被产品 fail-closed 以 `422 ASSET_KIND_INVALID` 拒绝后产生的 7 项级联失败。
2. **该修复已于 2026-12-10 由 PR #43（commit `ac27415`，merge `7558bda`）合入主线**；`docs/ops/integration-acceptance-20261210.md` §6 第 4 项在合并时已置 **CLOSED**（独立 Kimi QA 终审 PASS，复核对象 `370649aa`）。本次任务开始时，当前工作目录检出在另一条 B-1 文档线（`1cede91`），不含该修复与验收文档，因此本报告以**最新主线 `090f646`** 为基线重新独立验证，而不是重复提交同一修复。
3. **本次独立复验结果（WSL ext4 / Node v24.19.0 / 非 root `c1test` / embedded PostgreSQL 18.4）**：
   - 修前复现：`p1-tool-asset-v2.test.mjs` **11 tests / 4 pass / 7 fail**，首错正是 `422 ASSET_KIND_INVALID canonicalKind: mcp-server`；
   - 修后：**11/11 pass / 0 fail**；
   - 相关回归：**227/227 pass**；
   - governance 全量 `npm test`：**1786 tests / 1786 pass / 0 fail / 0 skipped / 0 todo**；
   - `npm run build`（tsc + copy-erp-assets）：**0 TS error**。
4. 本次实际代码改动仅为 `governance/test/p1-tool-asset-v2.test.mjs` 内**新增** 1 条 fail-closed 守卫断言（不改实现、不删/skip/放宽既有断言）；其余为文档。

## 1. A/B 裁定依据（B）

| 证据 | 内容 | 指向 |
|---|---|---|
| `.tasks/in-progress/AC-M0-M5-PLAN/m0-m5-production-roadmap.md:156` | “`mcp-server` 是相邻类型，不是上表六类资产之一。它给 Tool 提供 MCP 声明，`manifest_type` 为空。补齐 Tool 时不得把它登记成可消费 Release 条目。” | B |
| `governance/src/assets/identity.ts`（主线） | `CANONICAL_ASSET_KINDS = ['skill','tool','ontology','knowledge','preset','agent','dataProduct','schema','context']`，不含 `mcp-server`；`createAssetDefinition` 以 `normalizeCanonicalAssetKind(body.canonicalKind ?? body.kind)` 严格校验，非法即 `422 ASSET_KIND_INVALID` | B（产品 fail-closed 正确） |
| `governance/db/migration-v58-p1-asset-types.sql:24,28` | `mcp-server` 作为 `asset_type` 行追加：`schema_version='eaagp.mcp-server/v1'`、`manifest_type=NULL`、`delivery_channels=[]`；不新增 canonical kind | B |
| `governance/src/tools/tool-lifecycle.ts:79-95` | freeze observer 按内容 `schemaVersion` 投影 `asset_type_code='mcp-server'` 到 `asset_version` 与 `asset_definition`；`canonical_kind` 不被改写 | B（投影而非新类型） |
| `docs/contracts/phase2-p1-tool-model.md:21,30,83` | MCP Server 是 `asset_type_code='mcp-server'` 的 ASSET/提供者声明，Tool 以 `provider(assetId, assetVersionId, mcpServerName)` 引用 | B |
| `docs/ops/integration-acceptance-20261210.md` §6.4 | 合并时已按同一口径 CLOSED | B |

未找到“`mcp-server` 必须成为独立 canonical kind”的已批准 ADR/契约更新；因此 **A 会扩大已冻结的资产类型枚举与 Release/Manifest 语义，属未经批准的契约变更，不采纳**。

## 2. 根因与失败链

测试夹具执行：

```js
POST /api/v1/assets
{ id: 'mcp-server-qms', kind: 'mcp-server', name: 'QMS MCP Server', tenantId: 'tenant-a' }
```

`createAssetDefinition` 取 `canonicalKind = body.canonicalKind ?? body.kind = 'mcp-server'`，`normalizeCanonicalAssetKind` 拒绝 → `422 ASSET_KIND_INVALID`。Provider 版本不存在，后续 6 项全部级联失败（Tool v2 provider 引用 / validate / 全链 / 运行时 / 权限负向 / ERP / `tool_invocations`）。

**结论：产品行为正确，缺陷在夹具。** 修复方式为显式 `canonicalKind: 'tool'`，MCP Server 语义由 `eaagp.mcp-server/v1` 内容承载并在 freeze 后投影为 `asset_type_code='mcp-server'`。

## 3. 本次改动

### 3.1 代码（1 个文件，纯新增守卫）

`governance/test/p1-tool-asset-v2.test.mjs` 的 MCP Server/Tool 用例内新增：

```js
// fail-closed 守卫（锁定 B 裁定）：只用 kind=mcp-server 创建必须被 422 拒绝，
// 防止后续以“把 mcp-server 补进 CANONICAL_ASSET_KINDS”的方式修绿夹具或放宽契约。
const invalidKind = await callJson('POST', '/api/v1/assets', {
  id: 'mcp-server-kind-probe', kind: 'mcp-server', name: 'mcp-server kind probe', tenantId: TENANT,
});
assert.equal(invalidKind.status, 422, JSON.stringify(invalidKind.body));
assert.equal(invalidKind.body.error?.code, 'ASSET_KIND_INVALID', 'mcp-server must stay outside CANONICAL_ASSET_KINDS');
```

- 未删除、未 skip、未 `.only`、未放宽任何既有断言；
- 未改业务代码、未新增 canonical kind、未改契约/投影/digest/PDP/Manifest；
- 未触碰 B-1 节点/session 路由、`node-agent`、生产 env/DB/Secret/Gate/准入。

### 3.2 文档

- 本报告：`docs/ops/ac7-tool-asset-v2-fix-report.md`。
- `docs/ops/integration-acceptance-20261210.md` §6 第 4 项：状态保持 **CLOSED**，追加 2026-12-11 独立复验记录与证据链接（仅在验证后追加，未改写原结论与边界）。

## 4. 验证（真实执行）

环境：SUSE Linux Enterprise 15 SP6（WSL2，ext4）；Node **v24.19.0**（`/tmp/node-v24.19.0-linux-x64/bin`）；非 root `c1test`（uid 1000）；embedded PostgreSQL **18.4.0-beta.17**；U-11 使用隔离库 `postgres://mfg:mfg@127.0.0.1:55439/mfg_p1_u11`（临时实例，仅本次运行）。

| 步骤 | 命令 | 结果 |
|---|---|---|
| 修前复现 | 临时用 `d309588:governance/test/p1-tool-asset-v2.test.mjs`（与 `090f646` 仅差 2026-12-10 修复的 13 行）替换后运行 `node --import tsx --test test/p1-tool-asset-v2.test.mjs` | **11 / 4 pass / 7 fail**；首错 `422 ASSET_KIND_INVALID`，body 明列允许的 canonical kinds |
| 修后单文件 | `node --import tsx --test test/p1-tool-asset-v2.test.mjs` | **11 / 11 / 0**（含新增守卫） |
| 相关回归 | `node --import tsx --test`（asset-type-validate-ontology、asset-v2-type-registry、asset-tool-connector-s3、asset-routes-s1、asset-v2-lifecycle、asset-version-freeze-conflict、p1-buildartifact-knowledge-digest、p1-c2-tool-only-manifest、p1-manifest-knowledge-context、p1-10-manifest-wiring、deliv-session-manifest、release-signing、artifact-closure、sec-pdp-idempotency、s3-data-permission、asset-v2-permission、p07-erp-tool-policy、p07-erp-adapter-mock、p07-erp-mcp-decisions-db、p07-erp-mcp-transport、p1-16-qms-mcp-http、p1-14-qms-mysql-adapter） | **227 / 227 / 0** |
| governance 全量 | `DATABASE_URL=... npm test`（`node scripts/regression.mjs` → governance `node --import tsx --test test/*.test.mjs`） | **1786 / 1786 / 0 fail / 0 skipped / 0 todo** |
| 构建 | `npm run build`（tsc + copy-erp-assets） | **exit 0，0 TS error**，copied 2 ERP assets |
| 空白检查 | `git diff --check` | PASS（无输出） |

### 4.1 7 项逐条状态

| # | 用例 | 修前 | 修后 |
|---|---|---|---|
| 1 | MCP Server / Tool 资产：freeze 前契约校验 + freeze 后类型投影 + digest 复算 | FAIL | PASS |
| 2 | `asset-types/:code/validate`：Tool v2 / MCP Server v1 真校验（skeleton=false） | FAIL | PASS |
| 3 | mock 全链：RolePackage 精确版本 → BuildArtifact → ReleaseManifest/SessionManifest TOOL Entry | FAIL | PASS |
| 4 | QMS mock 运行时：tools/list + tools/call 经 PDP 放行 + 审计/调用落行 | FAIL | PASS |
| 5 | 权限负向：无 Grant / 无 permissionRef / 跨租户 / PDP 显式 DENY / Manifest 无 Entry 全部 DENY | FAIL | PASS |
| 6 | ERP 兼容：permissionRef→PDP 映射逐字不变；qms 不与 erp 串台 | FAIL | PASS |
| 7 | `tool_invocations` 缺口：P0 0 行 → P1 全链后至少 1 行 SUCCEEDED | FAIL | PASS |

**7 项清零；全量 0 fail（无新增失败）。**

## 5. Requirement 映射

| Requirement ID | 相关性 |
|---|---|
| REQ-AST-002 | AssetVersion 冻结不可变、contentDigest 复算 |
| REQ-AST-003 | 生产引用固定精确 versionId、重复 freeze 409 |
| REQ-AST-004 | Tool/Connector 的 Schema、风险、数据范围、secretRef-only |
| REQ-RBR-002 | RolePackage 固定资产精确版本、依赖闭包 |
| REQ-RBR-003 | PackageCompiler / BuildArtifact 确定性 |
| REQ-RBR-004 | BuildArtifact dependency_manifest、ReleaseManifest |
| REQ-SEC-002 | PDP action/resource 与跨租户拒绝 |
| REQ-SEC-006 | 仅存 secretRef、秘密扫描失败关闭 |
| REQ-SEC-008 | `authorization_decisions` / `tool_invocations` 审计事实 |
| REQ-RUN-006 | 任务台账中的工具调用事实 |

## 6. 未覆盖 / NOT RUN

- 真实 QMS / 真实 ERP 联调：**NOT RUN**（本套件为 mock fixture）。
- 独立 QA 复核本次新增守卫：**PENDING**（本次为开发者自测；不代签 QA）。
- `node-agent` `TC-RUN-09` 进程树既有失败：**不在本卡范围、未修复/未运行**；本报告的“全量”仅指 governance 包。
- 生产部署、生产 DB、Secret、Gate、准入：**未触碰**。
- GitHub Actions：未触发/未验证，不写成 CI 通过。

## 7. 回滚点

| 项 | 值 / 做法 |
|---|---|
| 本次基线 | `090f646`（`origin/feat/eaagp001-ontology-skill`） |
| 本次改动 | 1 个测试文件的新增断言 + 2 个文档文件；无迁移、无 schema、无生产变更 |
| 回滚方式 | 普通 `git revert <本次 commit>`；或仅回退 `governance/test/p1-tool-asset-v2.test.mjs` 中新增的守卫块 |
| 修复前历史回滚点（2026-12-10） | `e23276f`；PR #43 修复 commit `ac27415`，merge `7558bda` |

## 8. 证据

- 本报告与 PR 描述（A/B 裁定、测试命令与结果、未覆盖项、回滚）。
- 历史证据（PR #43）：`docs/ops/evidence/p1-tool-asset-v2-fix-20261210/README.md`、`kimi-qa-final-370649aa.md`。
- 本次运行日志（WSL 临时目录，未入库）：`p1-prefix.log`（修前 7 fail）、`p1-guard.log`（修后 11/11）、`related.log`（227/227）、`full.log`（1786/1786/0）、`build.log`（tsc 0）。
