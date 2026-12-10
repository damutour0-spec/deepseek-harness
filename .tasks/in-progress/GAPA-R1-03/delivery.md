# GAPA-R1-03 交付记录

日期：2026-12-10。基线：主线 `f66c66fed464ee262a2fe3380d47cc0c97e9ff71`（PR #44 已合并）。
分支：`damutour0-spec/r1-03-action-pdp`。PR：[#46](https://github.com/damutour0-spec/deepseek-harness/pull/46)，base `feat/eaagp001-ontology-skill`。
首次实现提交：`269f750`；首批交付记录：`5683a96`；写门修订：`5c0587c` / `870e6d3`；
本轮 R-1/R-2 修订实现提交：`c4fcac5`（交付记录最终提交见 PR HEAD）。
本记录不是 M1 验收，也不把历史 PASS 当作本切片证据。**生产 NOT ADMITTED。**

## 结论

- **R1-03 首批最小集 + QA 写授权缺口：本轮完成 B-1/B-2/B-3 修复并提交 Kimi 复验。** 两个读动作已通过既有 Registry 生成路径登记；
  资产草稿列表、Studio 读/校验/测试、变体列表已接入现有 `authorizeSubresource` → `evaluateDecision`，允许与拒绝都产生真实
  Decision 并写 `authorization_decisions` + `asset_audit_event`。
- **QA 复验 B-1/B-2/B-3 已关闭。** 六个模块文件内 59 条草稿绑定写子路径均接 `ast.draft.update`（EDIT）；
  本轮补齐 `domain-studios.ts` 的 `POST /api/v1/knowledge-studio/documents` 与 `POST /api/v1/knowledge-studio/snapshots`
  写门，并封堵无 `draftId` 旧 `POST /api/v1/connectors` 对 `draft_id IS NOT NULL` 同名行的 upsert 覆盖（409 拒绝）。
  VIEW-only 在业务前置/写入之前 403，跨租户仍 404，拒绝无有效副作用。
- **基线既有问题如实披露、不在本卡修复：** 未绑定 draft 的 legacy connector 行当前无认证/租户/PDP 校验；
  `/api/v1/modeling/sessions*`（含 materialize）无授权门即可创建资产草稿。两者列入后续 SEC 切片，不在本卡宣称
  “没有其他无 Decision 写路径”。
- **Studio 写/评审/冻结复用已登记动作。** 评审用 `ast.draft.update`，冻结用 `ast.version.freeze`；validate/tests 保持读语义。
- **没有新增并行动作名单，也没有手改快照。** `governance/src/action-registry.data.ts` 由
  `node governance/scripts/gen-action-registry-snapshot.mjs` 从 `.tasks/review/EAAGP-003/action-registry.json` 生成（188 → 190 actions）。
- **`POST /api/v1/assets` 的显式 `owner` 不再是授权。** 认证开启时普通用户只能以自身为 owner；只有 `admin` 角色可委托他人。
  租户仍只来自 Principal，owner 相等不替代租户或 PDP。
- **M1 仍未通过。** R1-04、R1-05、ACX-B-M1 与 M2 仍按各自依赖；本 PR 不合并，等待 Kimi 复验。

## 已登记 Action

在 canonical 源 `.tasks/review/EAAGP-003/action-registry.json` 按现有条目结构登记两个动作，随后重生成快照：

| Action | domain | resource | risk | alias | status |
| --- | --- | --- | --- | --- | --- |
| `ast.draft.read` | ast | AssetDraft | R0 | `asset.draft.read` | active |
| `ast.variant.read` | ast | AssetVariant | R0 | `asset.variant.read` | active |

生成结果：`wrote .../governance/src/action-registry.data.ts (190 actions)`；注册表从 188 条增至 190 条，`ast.*` 从 49 条增至 51 条。
同步更新 `.tasks/review/EAAGP-001/architecture-design-package.md` 的 `rs0-registry-citation`（`actionCount: 190`、`astActionCount: 51`），
以保持 C-7 静态校验与注册表一致。

## 实际接入路径

认证开启（`AUTH_DISABLED!=='true'`）时，下列路径先由服务端 `req.auth` 构建 Principal，再调用现有
`evaluateDecision` 取得 Decision，并把同一条 Decision 写入 `authorization_decisions`；允许和拒绝都写 `asset_audit_event`。
`AUTH_DISABLED=true` 的开发直读行为保持不变（生产配置禁止该模式）。

| 路径 | Action | 结果 |
| --- | --- | --- |
| `GET /api/v1/assets/:id/drafts` | `ast.draft.read` | 同租户且有 VIEW → 200 并返回草稿；无策略/无权限 → 403 带真实 `decisionId`；跨租户 → 404 `ASSET_NOT_FOUND`，与不存在正文相同。 |
| Studio `loadDraft` / `loadDraftForUpdate`（`governance/src/studio-helpers.ts`） | `ast.draft.read` | 各 Studio 子路径的草稿加载统一先取 Decision；缺失与跨租户都是 404 `DRAFT_NOT_FOUND`。 |
| `GET /api/v1/studio/drafts/:draftId` | `ast.draft.read` | 读草稿与校验/测试历史。 |
| `POST /api/v1/studio/drafts/:draftId/validate` | `ast.draft.read` | 校验属于读/校验路径，按本卡要求复用读动作。 |
| `POST /api/v1/studio/drafts/:draftId/tests` | `ast.draft.read` | 固定夹具测试属于读/校验路径。 |
| `PUT /api/v1/studio/drafts/:draftId/reviews/:reviewKey` | `ast.draft.update` | 评审是写动作，复用已登记 `ast.draft.update`（EDIT）。 |
| `POST /api/v1/studio/drafts/:draftId/freeze` | `ast.version.freeze` | 冻结复用已登记 `ast.version.freeze`（MAINTAIN）；授权在事务外完成，Decision/审计不随业务前置失败回滚。 |
| `GET /api/v1/variants` | `ast.variant.read` | 同租户 → 200；列表按 Principal 租户通过 `asset_definition.tenant_id` 下推到 SQL，不返回他租户变体；无策略 → 403 带真实 `decisionId`。 |

### 模块级 Studio 写门（本轮关闭 QA C-1）

`governance/src/studio-helpers.ts` 导出统一的 `authorizeDraftWrite`：复用评审路径已有的
`ast.draft.update` / `effect='write'` / `EDIT` 模式，在 `loadDraft` 的 `ast.draft.read` 读门之后追加；
同租户需要 EDIT，跨租户仍投影 404 `DRAFT_NOT_FOUND`，VIEW-only 在业务写入之前 403。
Decision 与审计先于业务写持久化，拒绝不会留下草稿内容、评审、版本或其他有效副作用。

实际覆盖的写子路径（每个 handler 都先 `loadDraft(ast.draft.read)`，再 `authorizeDraftWrite`）：

| 模块 | 已接 `ast.draft.update` 写门的子路径 |
| --- | --- |
| schema | `PUT /api/v1/schema-studio/drafts/:draftId/content`；`POST .../import-from-connector`、`.../import-file`、`.../apply-conversion`、`.../ai-generate` |
| skill | `PUT /api/v1/skill-studio/drafts/:draftId/content`；`POST .../ai-generate`；trigger-scenarios `POST/PUT/DELETE`；dependencies `POST/DELETE`；regression-fixtures `POST/DELETE`；mutex-rules `POST/DELETE` |
| tool | `PUT /api/v1/tool-studio/drafts/:draftId/contract`、`.../io-schema`；`POST .../ai-generate-schema`；bindings `POST/PUT/DELETE`；fixtures `POST/PUT/DELETE`；dependencies `POST/DELETE` |
| ontology | object-types `POST/PUT/DELETE`；properties `POST/PUT/DELETE`；relations `POST/DELETE`；term-mappings `POST`、`.../reviews POST`、`DELETE`；`POST .../import-schema-fields` |
| knowledge | `POST .../upload-document`、`.../import-url`、`.../batch-import`；parser-configs `POST/PUT/DELETE`；snapshots `POST`；rollback `POST`；acl-rules `POST/PUT/DELETE`；documents `DELETE`、document acl `PUT`、reparse `POST` |
| domain-studios Knowledge | `POST /api/v1/knowledge-studio/documents`、`POST /api/v1/knowledge-studio/snapshots`（body.draftId；本轮 R-1 补齐，写门在文档字段/快照 revision 前置之前） |
| connector | 绑定 draft 的 `POST /api/v1/connectors`（body.draftId）；`PUT/DELETE /api/v1/connectors/:id`；`POST .../metadata-sync`；change-proposals `approve/reject`（均先按 connector.draft_id 取读门再取写门） |

保持读/测试语义（不加写门）：各模块 `validate` / `validate-syntax`、`run-regression`、
`run-fixture`、`test-connection`、`test-parser`、`test-permission`、`search`、`ai-diagnose`、`ai-match`、`ai-optimize`、
`ai/tool-schema-generate`、`mapping-preview` 等查询/校验/测试路径。connector 的 `test-connection` / `health-check`
在绑定 draft 时只取 `ast.draft.read` 读门。

未绑定 draft 的旧 connector 注册/演示路径（`POST /api/v1/connectors` 无 `draftId`）不再允许覆盖
`draft_id IS NOT NULL` 的同名行：`ON CONFLICT (name) DO UPDATE ... WHERE connector.draft_id IS NULL`
使绑定行保持原样并以 409 `CONNECTOR_NAME_BOUND` 拒绝，避免 VIEW-only 绕过 `ast.draft.update` 改写
endpoint/database_config/type/description；无冲突的全新 connector 创建保持原 upsert 语义。
**但该旧路径本身对未绑定 draft 的行仍无认证/租户/PDP 校验（基线既有，见未覆盖项，不在本卡修复）。**

### 与既有失败关闭语义的衔接

- 未注册动作仍在读取对象和 PDP 求值之前失败关闭：`assertRegisteredSubresourceAction` 返回 403 `ACTION_NOT_REGISTERED`，
  不写 `authorization_decisions`。测试用未登记的探测动作（如 `ast.draft.validate` / `ast.variant.review`）锁定该行为。
- PDP 不可达时，读路径与写路径都返回 503 `AUTHORIZATION_UNAVAILABLE`，且不新增 `authorization_decisions`、不写业务行。
- 跨租户仍按不可见对象投影 404；拒绝在目标租户审计链写 `DENY`。
- 认证开启后，允许与拒绝的错误响应都带回真实 Decision 的 `decisionId`（`dec_` 前缀）；不再使用本地 guard 的
  `unregistered:<action>` 冒充 PDP Decision。

## Decision / 审计证据

测试在真实 PostgreSQL（embedded-postgres，全量迁移）上执行，断言的是实际表行，不是 mock：

- `authorization_decisions`：
  - `action='ast.draft.read'` 同时存在 `decision='PERMIT'` 与 `decision='DENY'`；
  - `action='ast.variant.read'` 同时存在 `decision='PERMIT'` 与 `decision='DENY'`；
  - `action='ast.draft.update'` 在 schema/skill/tool/ontology/knowledge/connector 六个资产作用域上都有 `PERMIT` 与 `DENY`；
  - `action='ast.draft.update'` 在 `asset-draft:asset.m1.kdocs` / `asset-draft:asset.m1.ksnap`（domain-studios Knowledge 两条路由）也有 `PERMIT` 与 `DENY`；
  - `action='ast.version.freeze'` 存在 `PERMIT`（冻结路径；事务外授权）。
- `asset_audit_event`：
  - 两个读动作都有 `outcome='SUCCEEDED'` 与 `outcome='DENY'`；
  - 六个模块写门与 domain-studios Knowledge 两条路由都有 `action='ast.draft.update'` 的 `SUCCEEDED` 与 `DENY`；
  - 跨租户读写入 `safe_reason_code='CROSS_TENANT_READ_DENIED'`；
  - AssetPermission 拒绝写入 `safe_reason_code='ASSET_PERMISSION_DENIED'`；
  - PDP 拒绝写入 `outcome='DENY'` 且带真实 `decision_id`。
- 跨租户与不存在的正文逐字节相等（`assert.deepEqual`），且不含 `decisionId`。
- 拒绝/允许不会产生新的有效业务对象：草稿 revision、草稿内容、知识文档、知识快照、connector 行（bound 的 endpoint/
  database_config/type/description/draft_id）、评审/夹具/解析配置/术语映射行在拒绝路径上都不变化；PDP 故障时也没有新
  Decision 或业务副作用。

## `POST /api/v1/assets` 的 owner 收紧

`governance/src/assets/catalog-service.ts` 新增 `resolveCreatedAssetOwner`：

- 认证开启且正文未给 `owner`：仍写成当前 actor（创建者获得 MAINTAIN 所需的 owner 关系）；
- 认证开启且显式 `owner`：普通用户只能写自身（`Principal.subjectId`），否则 403 `ASSET_OWNER_FORBIDDEN`；
  `admin` 角色可按现有 MAINTAIN 语义委托给其他 owner；
- 空白/非字符串显式 `owner`：422 `ASSET_OWNER_INVALID`；
- `AUTH_DISABLED=true`：保留原有开发用法（显式字符串或 null）。

没有发明新的委托表或新模型；租户仍由 `resolveWriteTenant` / `assetTenantScope` 从 Principal 成员集合决定，
owner 相等不替代租户检查，也不替代 PDP。若后续需要更完整的委托规则，属于独立设计任务，不在本卡扩大。

## 测试与证据

### 环境

本机 Windows 用户名为非 ASCII，`embedded-postgres` 的 `initdb` 在 post-bootstrap 阶段报
`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`，host 无法运行数据库测试。本轮按任务要求在
WSL2 `SUSE-Linux-Enterprise-15-SP6`、ext4 `/home/c1test`、用户 `c1test`（合法 UTF-8）、
Node `v24.19.0`、`LANG/LC_ALL=en_US.UTF-8` 的独立工作副本 `/home/c1test/r103-wg` 中执行；
数据库测试使用 `embedded-postgres`，全量套件的 `DATABASE_URL` 指向本卡自有的独立一次性 `postgres:16`
（`r103-wg-pg`，`127.0.0.1:15441`，未触碰 B-1 lab、QA 或其它既有容器），测试后删除。

### 命令与结果

```sh
# 1) 快照与注册表
node governance/scripts/gen-action-registry-snapshot.mjs        # 190 actions

# 2) 构建
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --pretty false   # 0 error

# 3) 核心切片（m1：上一版 16 + 本轮 R-1/R-2 2 个用例）
node --import tsx --test test/m1-r1-tenant-subresource.test.mjs  # 18/18 pass

# 4) 相关回归（11 个文件）
node --import tsx --test \
  test/sec-action-registry.test.mjs \
  test/u12-action-registry-alignment.test.mjs \
  test/asset-routes-s1.test.mjs \
  test/asset-v2-permission.test.mjs \
  test/asset-version-lifecycle.test.mjs \
  test/sec-pdp-idempotency.test.mjs \
  test/asset-v2-lifecycle.test.mjs \
  test/asset-variant-s6.test.mjs \
  test/rs1-idempotency-route-lock.test.mjs \
  test/require-kind-case.test.mjs \
  test/connector-studio-draft-binding.test.mjs                  # 101/101 pass

# 5) 全量（DATABASE_URL 指向本卡一次性 postgres:16，仅 task-run-artifact-u11 使用）
DATABASE_URL=postgres://mfg:mfg@127.0.0.1:15441/mfg \
  node --import tsx --test test/*.test.mjs                      # 1759/1759/0
```

全量汇总（实测）：

| 树 | 文件 | 测 | 通过 | 失败 |
| --- | --- | ---: | ---: | ---: |
| 基线 `f66c66f`（任务给定） | 178 | 1747 | 1747 | 0 |
| 上轮 `870e6d3` | 178 | 1757 | 1757 | 0 |
| 本次修订 | 178 | 1759 | 1759 | 0 |

本修订在 m1 中新增 2 个用例（`m1-r1-tenant-subresource.test.mjs` 16 → 18）：domain-studios Knowledge
documents/snapshots 写门与旧 connector upsert 保护，全部通过；相对基线净增 12 个通过用例。
没有删除或放宽既有断言，没有 `skip`/`todo`，没有新增失败。失败项清单为空。

`git diff --check`：退出码 0；无禁止文件、无生产 env/DB/Secret/`AUTHZ_PEP_MODE`/deploy 配置改动；
仓库根未跟踪的 `package-lock.json` 未纳入提交。

### GitHub regression

- 本轮 R-1/R-2 实现 HEAD `c4fcac5`：push `48586904419` / pull_request `48586920370`，`steps: []`、`runner_id: 0`；
  交付记录 docs-only 提交的 run 同为 0 步骤（见 PR HEAD / worker_done）。
- 上轮 `870e6d3`：push `48576974439` / pull_request `48576994793`，`steps: []`、`runner_id: 0`。
- 写门修订 `5c0587c`：push `48576677557` / pull_request `48576693738`，同样 0 步骤。
- 首批 `5683a96`：push `48564586966` / pull_request `48564602516`，同样 0 步骤。
- 首版 `269f750`：`48563672102` / `48564232764`，同样 0 步骤。

以上均为计费/额度导致的 **0 步骤 NOT RUN**：不写成代码失败，也不写成通过。代码验证以本地 WSL 隔离实测为准。

## 未覆盖项 / 边界

- **模块级 Studio 写门：本轮已关闭**（schema/skill/tool/ontology/knowledge/connector 六个模块文件内的 59 条草稿绑定
  写子路径，以及 `domain-studios.ts` 的 `POST /knowledge-studio/documents`、`POST /knowledge-studio/snapshots`；
  路径清单见上表）。旧无 `draftId` 的 `POST /api/v1/connectors` 对 `draft_id IS NOT NULL` 同名行的覆盖已被
  409 `CONNECTOR_NAME_BOUND` 封堵，不再是绕过。
- **基线既有、本卡不修复（必须披露，列入后续 SEC 切片）：**
  - 未绑定 draft（`draft_id IS NULL`）的 legacy connector 行当前**没有任何认证/租户/PDP 校验**：
    同租户 VIEW 与跨租户主体都可以 `PUT`/`DELETE`/`metadata-sync`/change-proposal 等改写旧 connector；
    本卡只封堵了它们对草稿绑定行的同名覆盖，没有为 legacy 行新建 connector 权限模型。
  - `/api/v1/modeling/sessions*`（含 `generate`、`validate`、`materialize`）**没有任何授权门**：
    `materialize` 可直接创建 `asset_definition` / `asset_drafts`（硬编码 `tenant_id='default'`）。
    这是 `domain-studios.ts` 内真实的“无 Decision 创建草稿”入口，不在本批六模块清单内。
  - 因此本记录**不宣称**“没有其他无 Decision 写路径”；以上两项需单独 SEC 任务跟踪，不能当作本批已闭合。
- **本批未登记 ReleaseManifest 或 lifecycle 迁移动作。** 相关路径保持既有租户门，不接本批新动作。
- **未实现 `grantId` / `revocationEpoch`**，未改 `GAPC-P0-05.SHAPE` 的 Decision 字段，未新增 canonical kind，
  未改 `CANONICAL_ASSET_KINDS`。
- 未执行 RS-4/5/6、R1-04、R1-05、M2；未接 B 线在跑任务；未执行 node-agent、真实 QMS/ERP、生产部署、B-1 新 24h 观测。
- 本卡未部署；B-1 新 24h 观测结果仍未知，本记录不据此判断生产准入。

## 回滚

- 停止调用新登记动作或新写门即可回滚到“未接读/写路径”的行为；**不得把默认拒绝改成默认允许**。
- 误拒合法流量时向前修复策略/AssetPermission 或用普通 revert 撤回本提交；不改写历史 Decision/审计。
- 不 force-push / rebase 已推历史；本卡不是生产发布，回滚不涉及生产配置、数据库迁移或 B-1 观测。

## 后续依赖

- **R1-04：** SEC 消费这些 Decision 与审计。
- **R1-05：** 同租户允许与跨租户拒绝的联合证据（integration/lab 环境标签）。
- **ACX-B-M1：** 包装与验收；本 PR 不替代。
- **R1-03 完成 ≠ M1 通过；生产 NOT ADMITTED。**

## 改动文件

- `.tasks/review/EAAGP-003/action-registry.json`（登记 2 个 Action）
- `.tasks/review/EAAGP-001/architecture-design-package.md`（C-7 引用块计数同步）
- `governance/src/action-registry.data.ts`（脚本生成）
- `governance/src/assets/identity.ts`（`ASSET_ACTIONS.draftRead` / `variantRead`）
- `governance/src/assets/subresource-boundary.ts`（`routeTemplateOf` 稳定模板）
- `governance/src/assets/catalog-service.ts`（owner 信任收紧）
- `governance/src/asset-production.ts`（draft 列表读接线）
- `governance/src/v1.ts`（variant 列表读接线 + 租户下推）
- `governance/src/studio-helpers.ts`（`loadDraft` / `loadDraftForUpdate` 读门；导出共享 `authorizeDraftWrite`；错误回填 `decisionId`）
- `governance/src/domain-studios.ts`（Studio 读/校验/测试/评审/冻结接线；复用共享写门；
  `POST /knowledge-studio/documents`、`POST /knowledge-studio/snapshots` 追加 `ast.draft.update` 写门；错误回填 `decisionId`）
- `governance/src/schema-studio.ts`、`skill-studio.ts`、`tool-studio.ts`、`ontology-studio.ts`、
  `knowledge-studio.ts`（模块级写子路径追加 `ast.draft.update` 写门；调用 `loadDraft` 传入 `req`）
- `governance/src/connector-studio.ts`（模块级写门；旧无 `draftId` upsert 加 `WHERE connector.draft_id IS NULL`
  与 409 `CONNECTOR_NAME_BOUND`，禁止覆盖草稿绑定行）
- `governance/test/m1-r1-tenant-subresource.test.mjs`（新增 allow+deny、跨租户、无权限、未注册、PDP 失败、owner 伪造、
  六模块写门、原未接写门子路径、domain-studios Knowledge documents/snapshots、旧 connector upsert 保护用例）
- `.tasks/in-progress/GAPA-R1-03/delivery.md`（本记录）
