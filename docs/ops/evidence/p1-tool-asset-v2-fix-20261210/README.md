# P1 Tool Asset v2 既有 7 项 governance 失败修复（证据）

- 日期：2026-12-10（CST）
- Task：修复 Governance `p1-tool-asset-v2` 7 项既有失败（owner 任务卡；本文件对应修复 PR）
- 分支：`damutour0-spec/p1-tool-asset-v2-fix`（从主线 `e23276f56f7951045ef19a2e7ce817251fd1b581` 新建独立 worktree）
- 修复提交：见本分支/PR 的 `fix(governance): align p1 tool asset v2 fixture with MCP Server subtype`
- 状态：**独立 Kimi QA CONDITIONAL PASS（2026-12-10，复核对象 `ac27415`）→ 终审 PASS（复核对象 `370649aa`）**；唯一放行条件（本文档 §7 的 CI 表述）已在提交 `370649aa` 修正，`docs/ops/integration-acceptance-20261210.md` §6.4 保持 CLOSED。QA 报告（稳定归档）：[`kimi-qa-final-370649aa.md`](kimi-qa-final-370649aa.md)（临时原件 `p1-tool-asset-v2-pr43-qa-final-370649aa-20261210.md`；前序 CONDITIONAL PASS 报告 `p1-tool-asset-v2-pr43-qa-report-20261210.md` 与 WSL 原始日志为临时文件、未入库）。

## 1. 根因

`governance/test/p1-tool-asset-v2.test.mjs` 在创建 QMS MCP Server 资产时把 `mcp-server` 当作资产 kind：

```js
POST /api/v1/assets
{ id: 'mcp-server-qms', kind: 'mcp-server', name: 'QMS MCP Server', tenantId: 'tenant-a' }
```

`createAssetDefinition` 以 `body.canonicalKind ?? body.kind` 归一 canonical kind；`CANONICAL_ASSET_KINDS` 只含
`skill/tool/ontology/knowledge/preset/agent/dataProduct/schema/context`，因此返回
`422 ASSET_KIND_INVALID`。后续 6 项用例依赖该 Provider 版本，级联出现 404/422 与空夹具：

- freeze Provider 失败 → Tool v2 的 `provider.assetVersionId` 不存在（`TOOL_PROVIDER_VERSION_NOT_FOUND`）；
- Tool 未冻结 → RolePackage/BuildArtifact/ReleaseManifest/SessionManifest、QMS mock 运行时、权限负向、
  ERP 兼容、`tool_invocations` 断言全部连锁失败。

**这是测试夹具与已冻结类型口径不一致，不是产品缺陷。** 产品对非法 canonical kind fail-closed 是正确行为，
不得通过新增 canonical kind 或修改契约来“修绿”。

## 2. 契约依据（Owner 已接受）

- `.tasks/in-progress/AC-M0-M5-PLAN/m0-m5-production-roadmap.md`（`AC-M0-DECISION-2026-12-10` 已接受）
  §3 第 156 行：**`mcp-server` 是相邻类型，不是六类资产之一；给 Tool 提供 MCP 声明，`manifest_type` 为空；
  补齐 Tool 时不得把它登记成可消费 Release 条目。** Connector 是交付通道。
- `governance/db/migration-v58-p1-asset-types.sql`：`asset_type` 追加 `mcp-server`，`manifest_type = NULL`、
  `delivery_channels = []`；只追加类型/版本/评估器/适配器，不新增 canonical kind。
- `governance/src/assets/identity.ts`：`CANONICAL_ASSET_KINDS` 冻结，不含 `mcp-server`。
- `governance/src/tools/tool-lifecycle.ts`：freeze observer 按内容 `schemaVersion` 把
  `asset_version.asset_type_code` 投影为 `mcp-server`，Tool 契约据此识别 provider 子类型。
- `docs/contracts/phase2-p1-tool-model.md` §1/§2：MCP Server 语义由 `eaagp.mcp-server/v1` 内容承载
  （`serverName/transport/endpointRef/secretRef/protocolVersion/toolAllowlist`），Tool 通过
  `provider(assetId, assetVersionId, mcpServerName)` 引用它。

未发现“mcp-server 必须成为独立 canonical kind”的更新且已批准 ADR；因此按 Owner 选择 B 修夹具，
不新增资产类型、不改已冻结契约。

## 3. 改动

仅改 `governance/test/p1-tool-asset-v2.test.mjs`（测试夹具 + 2 条语义断言）：

1. 创建 Provider Definition 时显式 `canonicalKind: 'tool'`，保留 `kind: 'mcp-server'` 作为展示/提供者子类型；
   断言响应 `canonicalKind === 'tool'`。
2. freeze 后断言 `asset_definition.canonical_kind === 'tool'` 且 `asset_definition.asset_type_code === 'mcp-server'`，
   锁定“MCP Server 是 Tool 子类型、由 `eaagp.mcp-server/v1` 内容投影，不是 canonical kind”的语义。
3. 保留原有全部 provider/protocol/security/permissionRef/digest、BuildArtifact tools、
   ReleaseManifest/SessionManifest TOOL Entry、PDP/QMS/ERP 断言；没有删除、skip、`.only`、放宽断言，
   没有把 `skeleton=false` 改 true，没有绕过负向用例。
4. 未改业务代码，未触碰 B-1 节点/session 路由、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs`、
   生产 env/DB/Secret/Gate/准入。

`git diff --stat`：1 file changed（测试文件）。

## 4. 执行环境与命令（真实执行）

- 环境：SUSE Linux Enterprise 15 SP6（WSL2），ext4；Node **v24.19.0**（`/tmp/node-v24.19.0-linux-x64/bin`）；
  非 root 用户 `c1test`（`id` = uid 1000）；`LC_* = en_US.UTF-8`；PostgreSQL 18.4（embedded-postgres）。
- 代码副本：仓库完整复制到 WSL ext4 `/home/c1test/p1-tool-asset-v2-fix`（非 `/mnt/c` 绑载卷），
  避免 Windows 中文用户名/绑载卷 initdb 与 IO 问题。
- 依赖：`npm ci` + `npm rebuild`（embedded-postgres/esbuild 等安装脚本）。

| 步骤 | 命令 | 结果 |
|---|---|---|
| 修复前复现 | `node --import tsx --test test/p1-tool-asset-v2.test.mjs` | **FAIL**：11 tests / 4 pass / **7 fail**；首错 `422 ASSET_KIND_INVALID canonicalKind: mcp-server` |
| 修复后单文件 | 同上 | **PASS**：11 / 11 / 0 fail |
| governance build | `npm run build`（tsc + copy-erp-assets） | **PASS**（0 TS error；copied 2 ERP assets） |
| 相关回归 | `node --import tsx --test`（asset-type-validate-ontology、asset-v2-type-registry、asset-tool-connector-s3、asset-routes-s1、asset-v2-lifecycle、asset-version-freeze-conflict、p1-buildartifact-knowledge-digest、p1-c2-tool-only-manifest、p1-manifest-knowledge-context、p1-10-manifest-wiring、deliv-session-manifest、release-signing、artifact-closure、sec-pdp-idempotency、s3-data-permission、asset-v2-permission、p07-erp-tool-policy、p07-erp-adapter-mock、p07-erp-mcp-decisions-db、p07-erp-mcp-transport、p1-16-qms-mcp-http、p1-14-qms-mysql-adapter） | **PASS**：227 tests / 227 pass / 0 fail |
| governance 全量 | `npm test`（隔离 `DATABASE_URL` 供 U-11 使用） | **PASS**：**1747 tests / 1747 pass / 0 fail / 0 skipped / 0 todo**（155.8 s） |
| 空白/错误检查 | `git diff --check` | **PASS**（无输出） |

基线对照：`docs/ops/integration-acceptance-20261210.md` §5.2/§5.3 记录同一套件在合并树 `e712b02` 与
基线 `c367105` 均为 **1747/1740/7 fail**（单文件 4 pass / 7 fail）；自 `e712b02` 到本修复基线 `e23276f`
仅有 4 个 docs 提交（`docs/ops/**`），governance 代码与测试未变。本修复把同一 7 项清零，
全量由 **1747/1740/7** → **1747/1747/0**，**无新增失败**。

> 环境说明：首次全量复跑曾出现 7 项 `asset-ontology-s5` 失败（日志为 `undefined`），原因是 WSL 测试副本
> 残留上一次中断的 `.pgdata-test-asset-s5-<pid>` 目录（initdb 目标目录冲突），不是产品失败。清理残留后
> 同一全量命令得到 1747/1747/0。该环境痕迹未计入验收。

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

未覆盖/未映射项：`REQ-RUN-007`（NormalizedRunEvent）未被本测试覆盖，PENDING；真实 QMS/ERP 联调 NOT RUN。

## 6. 回滚

- 回滚点：本修复前的分支提交即主线 `e23276f56f7951045ef19a2e7ce817251fd1b581`。
- 方式：`git revert <fix-commit>`（普通 revert，不 force/rebase）；或仅回退
  `governance/test/p1-tool-asset-v2.test.mjs` 一个文件。
- 无数据迁移、无 schema 变更、无生产环境操作，回滚无数据影响。

## 7. 未覆盖 / NOT RUN

- 独立 Kimi QA：**CONDITIONAL PASS（2026-12-10，复核对象 `ac27415`）→ 终审 PASS（复核对象 `370649aa`）**；唯一放行条件（本文档 §7 的 CI 表述）已修正。稳定归档报告：[`kimi-qa-final-370649aa.md`](kimi-qa-final-370649aa.md)；前序 CONDITIONAL PASS 报告与 WSL 原始日志为临时文件，未入库。
- GitHub regression/CI：**已触发两次；两次均在 0 步骤执行下被标记 FAILURE，原因是 GitHub 账户计费/额度限制；这不是代码测试失败，也不是 CI 通过。** PR #43 head `ac27415` 关联两次 `regression`：run `48538175324`（push 事件，2026-12-10T11:42:57Z）与 run `48538237007`（pull_request 事件，2026-12-10T11:43:19Z）；两次 job 的 `steps` 均为 0，annotation 为 “The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings”。功能回归以 §4 的独立 WSL 全量实测为准；CI 状态单列，不与功能通过混写。
- `node-agent` `test/process-tree.test.mjs:56`（`TC-RUN-09` 进程树）既有 1 项失败：**不在本卡范围**，
  未运行/未修复；若根 `npm run test:core` 因其失败，应如实说明，不能宣称整个仓库全绿。
- 真实 QMS Adapter / 真实 ERP 联调：**NOT RUN**（本测试为 mock fixture；真实环境验收另立）。
- 生产部署、生产 DB、`.env.prod`、Secret、Gate、准入：**未触碰**。
