# RS-3 证据

- 日期：2026-12-09
- 基线 SHA：`dd7c83059f0b57a96aba7428c6a113fed10630b6`（`feat/eaagp001-ontology-skill`）
- 本片提交：`dc4f1e1cb50881452c1997444a2aaa5474f72cf6`
- 分支：`damutour0-spec/rs-3-static-guard`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/37
- 状态：IMPLEMENTED。不是 VERIFIED，不是 ACCEPTED。
- 产品行为：未改。没有改 schema、`asset-production.ts`、`action-registry.json`、迁移、PEP enforce 或 `ui-preview.md`。

## 检查规则

测试文件：`governance/test/rs3-static-guard.test.mjs`。`implementation-slices.md` §15.3 已有 U-03、U-04、U-06 的禁止句，本片不追加。

| 规则 | 通过条件 | 失败时点名 |
|---|---|---|
| U-03 登记 | `governance/db` 下每个 `.sql` 都在 `migrations.mjs` 出现一次，清单里的文件都在磁盘上 | `unregistered sql <文件>`、`missing file <文件>`、`duplicate registration <文件>` |
| U-03 形状 | 去掉行注释 `--` 之后，没有 `DO $$`、`$$`、`CREATE FUNCTION`、`CREATE PROCEDURE`、`CREATE TRIGGER`。注释里的 `DO $$` 不算 | `<文件>: DO $$` 或 `<文件>: function body` |
| U-04 收集 | `package.json` 的 `test` 是 `node --import tsx --test test/*.test.mjs`，`test:ui` 是 `node scripts/test-ui-runtime.mjs`，`tsconfig.json` 的 `include` 是 `["src"]`，`governance/src` 下没有 `__tests__` 或 `*.test.ts` | `src/**/__tests__`，以及实际的 script / include |
| U-06 表 | 下列语义的 `CREATE TABLE` 只能是既有表，且每张表只出现一次。再出现同名表，或出现同前缀的新表，都失败 | `duplicate CREATE TABLE <表>` 或 `<文件> CREATE TABLE <表>` |
| U-06 写入 | `governance/src` 里 `INSERT INTO share_grant` 只允许 `src/assets/share-grant-service.ts` | `<文件> INSERT INTO share_grant` |
| Action 调用根 | `src/assets`、`src/tools`、`src/candidates`、`src/dependencies`、`src/slices` 里引号括起的三段 Action 或九个短名，必须是注册表里的 canonical 或唯一别名。短名一律算未登记 | `<文件> <动作名>` |
| Action 字段 | `governance/src` 里 `action:` / `action=` 的字面量同样必须已登记。已存在、且注释写明不进注册表的两处冻成基线，多出来的名字失败 | 同上，断言信息以 `unregistered actions:` 列出每一条 |
| C-7 条数 | `architecture-design-package.md` 的 `rs0-registry-citation` 与 `action-registry.json` 的 `aliasVersion`、动作条数、`ast.*` 条数相等。引用块不得含 `44`。测试源码不把 188 或 49 写进 `assert.equal` | 断言不相等 |

U-06 允许的既有表：

- 本体术语：`ontology_term_mappings`、`ontology_terms`
- schema 导入：`schema_import_runs`、`schema_imports`
- tool 绑定：`tool_connector_bindings`、`tool_runtime_bindings`
- skill 回归夹具：`skill_regression_fixtures`
- 共享：`share_grant`
- v45：`variant_revisions`、`variant_conflicts`、`variant_materializations`
- v46：`dependency_closures`、`impact_analyses`、`impact_analysis_items`
- v47：`asset_candidates`、`candidate_transformations`、`candidate_reviews`、`candidate_regression_evidence`、`candidate_handoffs`

Action 基线（本片不改这些调用）：

- `src/asset-permission.ts ast.permission.read`
- `src/ontology-delivery.ts ast.version.evaluate`

这两处是既有审计/权限事件名。`asset-permission.ts` 写明 P0-2 的事件名不改 `action-registry` 语义。路由 id（例如 `kcx.draft.upload`）不是 `action:` 字段，不进这条扫描；同条路由上的 `security.action` 仍要已登记。

当前注册表读数（观察值，不是断言里的常数）：`aliasVersion=aliases-v2`，动作 188 条，其中 `ast.*` 49 条。`governance/db` 有 71 个 `.sql`，与 `migrations.mjs` 一一对应。已登记 SQL 里没有函数体或 `DO $$`。

## 阴性注入

样例都在测试进程里，没有写入 `governance/db`。另外对工作区做了一次真实注入，跑完已从 `governance/src/assets/identity.ts` 移除。

测试内样例：

- SQL `DO $$ ... PERFORM 1; ... END $$` 加上 `CREATE FUNCTION`：点名 `rs3-negative.sql: DO $$` 和 `rs3-negative.sql: function body`。仅出现在 `--` 注释里的 `DO $$` 通过。
- 收集路径 `src/**/__tests__`：点名 `src/**/__tests__`，并点名改写后的 `npm test` script 和 `tsconfig` include。
- 在现有清单之外再 `CREATE TABLE share_grant` 和 `CREATE TABLE ontology_terms_v2`：点名 `duplicate CREATE TABLE share_grant` 和 `rs3-negative.sql CREATE TABLE ontology_terms_v2`。
- 未登记文件 `migration-v99-rs3-unregistered.sql`：点名 `unregistered sql migration-v99-rs3-unregistered.sql`。
- 源码字面量 `action: 'ast.rs3.unregistered'` 与 `action: 'readMetadata'`：点名 `src/assets/injected.ts ast.rs3.unregistered` 和 `src/assets/injected.ts readMetadata`。`ast.asset.read` 留在通过名单里。

工作区注入：在 `governance/src/assets/identity.ts` 末尾临时加上

```text
export const RS3_INJECTED = { action: 'ast.rs3.unregistered' };
export const RS3_SHORT = { action: 'readMetadata' };
```

Node v24.19.0，命令：

```text
node --test --test-reporter=spec --test-name-pattern "Action|阴性注入" test/rs3-static-guard.test.mjs
```

退出码 1。两条检查失败，点名的就是这两条：

```text
src/assets/identity.ts ast.rs3.unregistered
src/assets/identity.ts readMetadata
```

`git checkout -- governance/src/assets/identity.ts` 移除之后，同一文件 12 条全部通过。工作区里不再有 `RS3_INJECTED`。

## 命令与结果

Node `v24.19.0`（`C:\Program Files\nodejs`）。在 `governance/`：

```text
node --test --test-reporter=spec test/rs3-static-guard.test.mjs
```

移除注入后的结果：12 pass，0 fail，0 skipped。`duration_ms` 208.9705。

本文件是纯 ESM，不 import TypeScript。本工作区的 `governance/node_modules` 未安装，所以没有用 `node --import tsx`。`package.json` 的 `test` 脚本仍是带 tsx 的那条，U-04 锁的是脚本原文。

## 明确未跑

- 契约脚本 `run_validation.py` 与 `cross-domain-joint-review-check.py`：NOT RUN。
- `governance` 全量 `npm test`：NOT RUN。本片只跑上面这一文件。
- 生产、窗口 SQL、真实节点：未碰。
- 全量 `npm test` 需要的数据库：未建。
