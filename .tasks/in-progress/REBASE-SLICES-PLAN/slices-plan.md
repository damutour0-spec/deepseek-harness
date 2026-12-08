# REBASE-SLICES-PLAN：剩余实施切片排期

- 日期：2026-12-08。角色：规划师。本文件只排期，不授权改生产代码，不授权生产操作。
- 读过：`.tasks/review/dsh-u01-u12-correction-list.md`；`.tasks/completed/REBASE-001-003/rebase-evidence.md` 与 `task-order.md`；`.tasks/completed/U-11/`、`.tasks/completed/U-12/`；独立 QA `.tasks/review/qa-independent-design-review-2026-12-04.md`（该文件不在 `origin/feat/eaagp001-ontology-skill` 树内，内容以 `eaagp-design-qa` 工作区副本为准，HEAD `1824527`，2026-12-04；其结论已进入修正清单与 rebase 注记）。
- 代码事实核对的主线：`feat/eaagp001-ontology-skill` @ `87d6fe7436d7a22f946e13afa0ec20394ceb92d1`（GitHub 上该分支的当前 tip，PR #13 合并）。其父链上的 `8f5b8e71c26104fb78bc6c649cb7b20cfa205569` 之后还有 13 个提交，全部是 C1 镜像与启动复现文档，不改 `governance/src`、注册表或 rebase 注记。`git fetch` 访问 github.com:443 被连接重置，tip 由 GitHub API 读出，提交对象本机已有。
- B-1 分支：`integration/eaagp-20261207` @ `e8d5e80e4e9033046e8582fdd2bb1102ed3d8957`（与 GitHub 一致）。部署窗口 2026-12-09 14:00。
- 状态机沿用 `OPEN → REBASED → IMPLEMENTED → VERIFIED → ACCEPTED`。REBASED 不是 IMPLEMENTED。测试通过不是 Human 验收。

## 0. 排期结论

剩余工作不是把 U/C/A 再各开一张设计卡。设计基线已由 PR #18 合并。U-11、U-12 已落地，不再派工。剩下的是：先把契约文件收成与代码同一口径，再用回归锁住已经对齐的行为，最后在 B-1 合回主线之后做三块真正会改授权行为的实施。

推荐首片：**RS-0 契约先行**。同一天可并行 **RS-1 幂等与路由锁**（第 2 路）。第 3 路只在有空闲时开 **RS-3 护栏**。RS-4、RS-5、RS-6 必须等 B-1 窗口结束并且 `integration/eaagp-20261207` 合入主线之后再切分支。

A-4（DRAFT-ARC-01～10）本计划不派工、不转正、不补 SEC-03。`origin/feat` 上书面状态仍是 OPEN（`rebase-evidence.md` §4 A-4、`EAAGP-001/implementation-slices.md`、`tc-d3-arc-01-v21-diff-2026-11-13.md`），没有找到归档提交。派工任何切片之前，Human 宜补一条「归档、不作为实施输入」的书面裁定；在此之前，所有切片禁止把 DRAFT-ARC 当输入。

## 1. 已完成，不再派工

| 项 | 事实 | 排期含义 |
|---|---|---|
| REBASE-001-003 | PR #18 已合并（`ae6412e`，措辞 `90ed2f1`）。归档 `644eb0a`。设计注记是实施输入。2026-11-17 FROZEN 原文不改写。 | 不重做设计 rebase。 |
| U-11 | PR #22，实施 `f9f1ba0`，归档提交 `cd47c53`（说明写 Human A4）。`task_run_artifact` 在 `migration-v65-task-run-artifact.sql`。`GET /api/v1/task-runs/:id/artifacts` 使用已登记的 `run.task.read`。请求 ref/bytes 返回 `403 RUN_ARTIFACT_BYTES_FORBIDDEN`。 | 不重建表，不注册 `run.artifact.read`，不把 S8 升到 E2。 |
| U-12 | PR #21，实施 `d72036f`，与 U-11 的合并 `2f5e736`，归档同为 `cd47c53`。注册表由 183 条 / `ast.*` 44 条变为 **188 条 / `ast.*` 49 条**。五条新增：`ast.evaluation.read`、`ast.connector.readendpoint`、`ast.highrisk.approve`、`ast.impact.readruntimereference`、`ast.candidate.attachevidence`。四个短名改指已有 canonical，不入库为别名。 | 不把 `readMetadata` 等短名收成别名。未登记名保持 `403 ACTION_NOT_REGISTERED`。 |
| 幂等模块 | `governance/src/idempotency.ts` 在主线与 B-1 上 blob 同为 `a6f30b03bc62411a979c4a40c2e3b52d1f5cebab`。六段键已是唯一权威。 | 后续切片不得另建幂等表或第二套全局钩子。 |
| ShareGrant 动作枚举 | `share-grant-service.ts` 已拒绝 consume/export/write/execute（422）。schema 枚举已是 `ast.version.read` 与 `ast.content.read`。 | A-1 只剩 UI 文案与 PEP 负向，不扩大枚举。 |

归档提交 `cd47c53` 只移动了目录，U-11 正文仍写「IMPLEMENTED，不是 ACCEPTED」，U-12 正文仍写「待 Kimi QA 与 Human 接受」。提交说明与正文不一致。这是一行状态回写，不构成新实施片。若要改字，单独做文档订正，不要借机改代码。

U-11 残留保持为残留：没有产物字节接口；`run.artifact.read` 未登记；S8 证据级别保持 E0；`REVOKED_TASK_RUN_STATUSES` 在 `source-verification.ts` 与 `task-run-artifact.ts` 各有一份，不去重。U-12 残留保持为残留：九个短名故意未登记；`sec.secret.resolve` 仍不接到 Connector 读接口。

## 2. 切片清单

每片独立演示、独立回归、独立回滚。回滚单位是该片自己的提交，不回滚 U-11、U-12 或 B-1。证据一律写到 `.tasks/in-progress/<片号>/task-order.md` 与 `fix-evidence.md`。测试用 Node 24.19.0（`C:\Program Files\nodejs`）。Windows 账户名会导致 embedded-postgres `initdb` 失败时，改用 Docker Postgres 16 或 WSL 用户 `c1test`，不要改服务器。

### RS-0 契约先行（推荐首片）

- 目标：把仍与代码不一致的契约文件改成 rebase 注记已经确定的口径，并让新写入遵守该口径。覆盖 C-1、C-2、C-3、C-4、C-5、C-6、C-7，以及 A-2 的子集校验。
- 具体收口：
  - C-1：新 id 为 `${assetId}@${version}`。`^av_` 退出新写入。旧 `av_` 只做兼容读。
  - C-2：`version` 从 schema integer 改为 TEXT。新写入匹配 `^\d+\.\d+\.\d+$`。已存非 semver 文本保持可读，不改历史行，不加第二列。`asset-production.ts` 今天只拒绝空串和 `latest`/`stable`，本片把新写入收紧到 semver，非 semver 新请求 400。
  - C-3：API/schema canonical 为 `ACTIVE`/`DEPRECATED`。`asset_definition.status` 继续小写，`asset_version` 路径继续大写。缺映射就补映射，不把两张表改成同一种存储大小写。
  - C-4：不放宽 `^tenant_` / `^asset_`。夹具与 Demo 从 `tenant-A` / `asset-A` 改为下划线前缀。
  - C-5：`canonicalKind` 改为 `skill`、`tool`、`ontology`、`knowledge`、`preset`、`agent`、`dataProduct`、`schema`、`context`。`prompt` 只留在 `variant.kind`。
  - C-6：`variant.kind` 保持 `skill`/`prompt`。要求 Tool 派生的一期用例改标二期，不扩大枚举。
  - C-7：架构文第 295 行的 `aliases-v1` 已有追加注记，但注记仍写 `ast.*` 44 条。本片改为以注册表现数为准：**188 条动作，其中 `ast.*` 49 条**。加一条机读断言，比较文档引用与 `action-registry.json`，禁止再写死 44。
  - A-2：002 的审批必填集必须是 003 的子集。不删除 002 的冻结 JSON，不给 002 增加 003 没有的字段。
- 涉及文件：`.tasks/review/EAAGP-001/data-contracts.schema.json`；`.tasks/review/EAAGP-001/architecture-design-package.md`（只追加，不改写第 295 行原文）；`.tasks/review/EAAGP-002/data-contracts.schema.json`（只做子集校验，不删定义）；`governance/src/asset-production.ts`（semver 收紧与状态映射，若映射尚不存在）；对应 `governance/test/*.test.mjs`；实施改完 schema 后，契约脚本会改写各包 `scenario-validation-report.md` 与 `.tasks/review/validation/results/`。
- 依赖：U-12 已完成。不依赖 B-1。不依赖 RS-1。
- 验收命令：见 §5。负向：新写入 `av_` 作为唯一 id 失败；非 semver 新版本 400；`prompt` 作为资产 kind 被拒绝；`tenant-A` 不通过 `^tenant_`。
- 禁止范围：不改 `action-registry.json`，不改 PEP enforce 开关，不改写 2026-11-17 FROZEN 原文，不跑生产，不实施 A-3/A-4，不注册 `run.artifact.read`，不新建表。契约脚本只允许在本片改写场景报告。

### RS-1 幂等与路由锁（可与 RS-0 并行）

- 目标：用测试锁住已经对齐的行为，防止后续切片再引入第二套协议。覆盖 U-01、U-02、U-05 的 L1、U-07。本片默认不改产品行为；若测试发现与 rebase §3.3 / §4 不符，停在该断言，另开修复，不在本片里「顺便」改钩子。
- 具体收口：
  - U-02：同键同体回放并带 `x-idempotency-replayed`；异体 `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`；`IN_PROGRESS` 为 409；他租户同键读不到本租户响应；旧 `request_idempotency` 键不回放；资产前缀以外的 POST 仍走旧全局钩子。
  - U-01：现有 `/assets` 与 `/api/v1/assets*`、`/api/v1/asset-shares`、`/api/v1/asset-audit-events` 同时就绪。无共享权限创建 share 为 403。
  - U-05 L1：对已冻结版本改写内容返回 `409 ASSET_VERSION_ALREADY_EXISTS`。文档不得写成「数据库层不可变」。
  - U-07：SEC 写入仍只在 `sec-approvals.ts` 与 `sec-approval-kinds.ts`。非审批人 decide 为 403。
- 涉及文件：`governance/test/` 下新的或扩展的 `*.test.mjs`。预期不改 `idempotency.ts`、`v1.ts`、`approvals.ts`。
- 依赖：无。与 RS-0 并行的条件是本片不改 schema、不改 `asset-production.ts`。
- 验收命令：见 §5。负向：他租户同键；无共享权限；非审批人 decide；非属主改冻结内容。
- 禁止范围：禁止第二张幂等表；禁止替换 `v1.ts` 对非资产 POST 的旧钩子；禁止在 `v1.ts` 再注册无前缀 `/assets`；禁止把 legacy `/assets` 的 deprecate/410 并进本片；禁止改 `approvals.ts`（410 卡另开，本设计不授权）；禁止 L2 触发器、函数、RLS、GRANT；禁止改 runner 以支持 `DO $$`。

### RS-2 ShareGrant 三层（A-1）

- 目标：UI、API、PEP 三层同时成立。UI 文案与已落地的只读枚举一致。UI 隐藏不是安全措施。
- 具体收口：`ui-preview.md` 第 91、119、121 行的「四动作」和 `asset.<noun>.<verb>` 改为 `ast.version.read` / `ast.content.read`。API 对枚举外动作保持拒绝。补 PEP 负向：即使 UI 不展示，直接调用 consume/export 或旧 `asset.*` 名仍然 403。
- 涉及文件：`.tasks/review/EAAGP-001/ui-preview.md`；`governance/test/` 中共享与 PEP 用例。schema 枚举已正确，本片不放宽。
- 依赖：RS-0。夹具使用 `tenant_` / `asset_` 与 `assetId@version`。
- 验收命令：见 §5。负向：consume、export、未登记短名均为拒绝；拒绝来自 schema 或 PEP，不来自「按钮没画」。
- 禁止范围：不扩大 Grant 动作；不把 consume 放进 ShareGrant；不改 `share_grant` 的唯一写入点 `assets/share-grant-service.ts` 以外的插入。

### RS-3 护栏（U-03、U-04、U-06）

- 目标：把迁移格式、测试路径、禁止同语义第三张表写成会失败的检查，而不是写在文档里等人记住。
- 具体收口：新 SQL 必须出现在 `governance/db/migrations.mjs`，且按 `;` 切分时不含函数体或 `DO $$`。`npm test` 只收集 `governance/test/*.test.mjs`。`tsconfig` 的 `include` 保持 `src`。已知语义（本体术语、schema 导入、tool 绑定、skill 回归夹具、`share_grant`、v45–v47 依赖/影响/变体/候选）不得再 `CREATE TABLE`。
- 涉及文件：`governance/test/` 中一条静态检查；必要时只追加 `implementation-slices.md` 的禁止句。不新增迁移，不新建表。
- 依赖：无。可作第 3 路，与 RS-0、RS-1 并行，条件是不改它们正在改的 schema 与 `asset-production.ts`。
- 验收命令：该静态测试失败于一个故意含 `DO $$` 的样例字符串（样例放在测试内，不写入 `governance/db/`），通过于当前 `migrations.mjs` 清单。
- 禁止范围：不改 `migrate-up.mjs` 去支持 `DO $$`；不建兼容视图；不搬历史行；不把测试放进 `src/**/__tests__`。

### RS-4 闭包与许可分离（U-08、C-9、C-10）

- 目标：`resolveRoleClosure` 只解析闭包。消费许可只由 SEC PEP/PDP 对 `ast.version.consume` 按跳决定。五字段投影不能当成授权请求。
- 具体收口：`role-closure-service.ts` 头注释里的「S7 本地授权（不接 003 PDP）」不再被调用方写成许可。002 仍只调用已存在的 `POST /api/v1/asset-versions/batch-consume-check`。服务端从认证上下文派生 12 字段 Principal。缺 `obligations` 等必填的对象不得进入 PEP。`aclDecision` 与 `decisionSummary` 都不得提交给 PEP。
- 涉及文件：`governance/src/dependencies/role-closure-service.ts`；调用 PEP 的闭包路径；`governance/test/asset-role-closure.test.mjs` 及新的负向用例。可能碰到 `pdp.ts`、`route-security.ts`。
- 依赖：RS-0。并且 **B-1 已合入主线**。B-1 正在改 `pdp.ts` 与 `route-security.ts`，本片若提前从主线切开，会和会话发现路由冲突。
- 验收命令：见 §5。负向：无 `ast.version.consume` 时组包失败，且失败来自 PEP，不来自解析器本地过滤；自报 5 字段主体 403；伪造 `decisionId` 或把 `aclDecision` 当完整 Decision 提交时失败。
- 禁止范围：不把解析与许可合成一个服务；不新建闭包表；不改 `share_grant` 写入点；不在本片做 U-09 主键切换；不重做 B-1 的 `mkt.session.read` 路由。

### RS-5 市场 PEP 补齐（U-10）

- 目标：MKT 已有路由。本片只给尚未接入 PEP 的市场路径补 PEP、租户回填与双租户夹具。「默认拒绝」只用于未接 PEP 的旧路径和未登记动作。
- 具体收口：列出已接 PEP 与未接 PEP 的市场路由。B-1 的节点会话发现（`session-api.ts` 的专用路由，handler 内 `mkt.session.read`）算已接，本片不重写。未接的路径补上与注册表一致的 `mkt.*`。无对应动作时 403。
- 涉及文件：市场路由与 `route-security.ts`、`pdp.ts` 中尚未覆盖的路径；`governance/test/` 双租户夹具。不新增一套 Listing/Grant API（`registerListingApi` / `registerGrantApi` 已在 `index.ts`）。
- 依赖：B-1 已合入主线。排在 RS-4 之后，避免两片同时改 `route-security.ts` 与 `pdp.ts`。
- 验收命令：见 §5。负向：无对应 `mkt.*` 时 403；他租户会话或列表不可见。
- 禁止范围：不把文档改回「MKT 无路由」；不把 policy 放宽到 `market:*` 或 `*`；不执行 `deploy/b-1-apply-policy.sql`（那是 12-09 窗口的部署包，不是本片）；不完成 004-v2 市场产品链（2026-12-01 决策仍是暂不完成）。

### RS-6 角色租户化（U-09）

- 目标：补上 rebase 已点名、代码尚未做的增量。当前只有可空 `tenant_id` 与部分回填。`fleet-v1.ts` 约第 859 行仍是 `SELECT role FROM role_assignment WHERE user_id=$1`，没有租户条件。
- 分两步，第二步不跟第一步同一张派工单：
  - RS-6a：`environment` 与 `data_scope` 先可空；`'global'` 哨兵进入可复核的 quarantine 清单；未带租户的读取失败关闭。带租户条件的现有查询保持为兼容读。不建第二张角色表。
  - RS-6b：主键切到 `(tenant_id, user_id, role)` 并允许多租户多行。只有 6a 被 Human 接受之后才开。本排期不把 6b 放进首批。
- 涉及文件：新的 `governance/db/migration-vNN-*.sql`（登记进 `migrations.mjs`，无函数体、无 `DO $$`）；`governance/src/fleet-v1.ts` 的无租户读取；`policy.ts` / `auth.ts` 只在必须失败关闭时改。证据写明列 diff 与 quarantine 报告。
- 依赖：RS-0、RS-4。单路执行，不与 RS-5 并行。窗口 2026-12-09 期间不动。
- 验收命令：见 §5。负向：未选定租户的角色读取失败关闭；跨租户读角色为 403 或空，不得返回其他租户角色。
- 禁止范围：不建第二张 `role_assignment`；不把 B-1 policy 行的 `data_scope = NULL`（`mkt.session.read` 那一行）当成角色表的 `data_scope`；不扩大现有 Grant；旧 Agent 省略租户时不得被默默放行。

## 3. 依赖顺序与并行

当前并行上限 5 路。本排期同时最多 3 路，给窗口和复核留余量。

```text
已完成，不再派工：PR #18 设计基线、U-11、U-12

波次 1（现在可派，不碰 B-1 正在改的文件）
  RS-0 契约先行          ─┐
  RS-1 幂等与路由锁      ─┼─ 最多 3 路
  RS-3 护栏（有空闲才开）─┘

波次 2（RS-0 合并之后）
  RS-2 ShareGrant 三层

门禁：2026-12-09 14:00 B-1 窗口结束，且 integration/eaagp-20261207 合入 feat/eaagp001-ontology-skill
  RS-4 闭包与许可分离
       │
       ├─ RS-5 市场 PEP 补齐（串行，同一组 PEP 文件）
       └─ RS-6a 角色租户列与失败关闭（单路；不与 RS-5 并行）
  RS-6b 主键切换：不在本批
```

必须先于业务切片的原则：

1. **契约先行**：RS-0 在 RS-2、RS-4、RS-6 之前。否则新夹具会把 `av_`、integer 版本、`tenant-A` 再次写进测试。
2. **幂等唯一权威**：RS-1 与 RS-0 同时开，是为了在任何人新增 POST 之前锁住 `idempotency.ts`。Action Registry 先行已经由 U-12 完成，不另开注册表片。
3. **Action Registry 先行**：新动作先登记再调用。本批没有新动作。`run.artifact.read` 未登记，所以没有字节接口。
4. **闭包先于发布域继续组包**：002 在 RS-4 之前不得把本地过滤写成 SEC Decision。
5. **B-1 门禁**：RS-4、RS-5、RS-6 改授权与 `route-security.ts` / `pdp.ts` / `fleet-v1.ts`。窗口当天不派。

可并行的只有波次 1 的两到三路。RS-4 与 RS-5 看起来分属闭包和市场，实际都会碰到 `route-security.ts` 与 `pdp.ts`，所以串行。RS-6 改变无租户读取的失败语义，单独做。

## 4. B-1 分支对齐

主线与 `integration/eaagp-20261207` **不同构**。

| 项 | 值 |
|---|---|
| 主线 | `87d6fe7436d7a22f946e13afa0ec20394ceb92d1` |
| B-1 | `e8d5e80e4e9033046e8582fdd2bb1102ed3d8957` |
| 共同祖先 | `8bc095af9b2c13817b48002ee602495ec37dc12f`（`chore(tasks): GOV-ORCA-001 验收通过`，2026-12-03） |
| 分叉 | 主线侧 112 个提交，B-1 侧 32 个提交。其中主线相对 `8f5b8e7` 多出的 13 个提交只碰 C1 文档，不改变下面的代码差异。 |
| 设计基线 PR #18、U-11、U-12 | 在主线上，不在 B-1 上 |
| `idempotency.ts` | 两边 blob 相同 `a6f30b03` |
| Action Registry | 主线 188 / ast 49（`012ff048`）；B-1 183 / ast 44（`69141581`） |
| `task-run-artifact.ts` 与 `migration-v65-task-run-artifact.sql` | 只在主线 |

B-1 侧 32 个提交里，生产代码只有两处，其余是 ops 文档：

- `9cdcdf0`：`governance/src/delivery/session-api.ts`（新的节点会话发现路由）、`pdp.ts`、`route-security.ts`，handler 内执行 `mkt.session.read`。另有 node-agent 会话客户端与 `governance/test/b-1-node-session-discovery.test.mjs`。
- `c96a532`：`governance/src/runtime-identity/pep.ts` 的 mTLS+RIT 跨租户与 enforce 审计字段（C1 AC7 F1–F3）。
- `1e686df`：`deploy/b-1-apply-policy.sql` 与部署包。这里的「幂等」是 **同一条 PDP allow 行重复执行不插第二行**，目标是 `subject=node.win.1`、`resource=market-session:*`、`action=mkt.session.read`、`data_scope=NULL`。它不是 SEC-ADR-09 六段键，不得并进 `idempotency.ts`，也不得在本排期的切片里执行。

主线在共同祖先之后也改过 `route-security.ts`（U-11 的 `run.task.read` 路由，`f9f1ba0`）和 `runtime-identity/pep.ts`（G1-OL，`3abd76f`）。这是同一文件上的不同改动，不是同一功能的两份实现。合并时两边都保留。`session-api.ts` 与 B-1 对 `pdp.ts` 的节点主体改动只存在于 B-1，主线没有平行副本，不要在主线上重写一遍。

合并方向：

1. 窗口 2026-12-09 14:00 期间，实施切片从 **主线** 切出。不要从 `integration/eaagp-20261207` 切 RS-0～RS-3，那个分支没有 U-12 注册表，也没有 `task_run_artifact`。
2. 不要在窗口期间把主线合并进 integration 分支，也不要把 U-11/U-12 手工抄到 integration 上。窗口只带它已经准备的部署包。
3. 窗口证据落盘之后，把 `integration/eaagp-20261207` **合入** `feat/eaagp001-ontology-skill`。冲突应限在 `route-security.ts` 与 `runtime-identity/pep.ts`。保留 U-11 的产物元数据路由，也保留 B-1 的会话发现路由和 F1–F3。
4. RS-4 及之后的分支从这次合并的新主线再切。

防止重复实现的清单：

- 不在 B-1 上再做一份 Action Registry 增补或 `task_run_artifact`。
- 不把 `b-1-apply-policy.sql` 做成第二套请求幂等。
- 不在 RS-5 重写 `session-api.ts` 的专用路由。
- 不在 RS-6 里解释或改写 B-1 policy 行的 `data_scope`。

## 5. 每片验收与证据

通用：

- 证据目录：`.tasks/in-progress/RS-<n>-<短名>/task-order.md` 与 `fix-evidence.md`。记录基线 SHA、测试命令、通过数、负向用例的状态码与错误码、明确未跑的项。
- Node：`C:\Program Files\nodejs` 的 v24.19.0 放在 PATH 前面。PowerShell 不用 `&&`。
- 治理测试从 `governance/` 执行：`node --import tsx --test test/<文件>.test.mjs`。全量入口是 `npm test`，即 `node --import tsx --test test/*.test.mjs`。
- 数据库用本机 Docker Postgres 16 或 WSL，连接串指向 `127.0.0.1` 的临时端口。不连生产库，不跑生产迁移。
- 契约脚本会改写冻结场景报告。**只有 RS-0 在改完 schema 之后运行**，并把 diff 写入证据。其他片写明 NOT RUN。PASS 只说明设计自洽，不是实施授权，也不是 ACCEPTED。

RS-0 额外命令：

```text
python .tasks/review/validation/run_validation.py --domain EAAGP-001
python .tasks/review/validation/run_validation.py --domain EAAGP-002
python .tasks/review/validation/run_validation.py --domain EAAGP-003
python .tasks/review/cross-domain-joint-review-check.py
```

负向权限（对应片必须有一条失败用例，不能只测成功路径）：

| 片 | 负向 | 证据里要看到的结果 |
|---|---|---|
| RS-0 | 新 id 使用 `av_`；非 semver；`prompt` 当资产 kind；`tenant-A` | 拒绝，且已存行仍可读 |
| RS-1 | 他租户同键；无共享权限创建 share；非审批人 decide；非属主改冻结内容 | 403 或规定的 409，且非资产 POST 仍走旧表 |
| RS-2 | 直接提交 consume、export、旧 `asset.*` | schema 或 PEP 拒绝，不是 UI 隐藏 |
| RS-3 | 测试内的 `DO $$` 样例；`src/**/__tests__` 路径 | 静态检查失败；正式清单通过 |
| RS-4 | 无 `ast.version.consume`；5 字段主体冒充 Principal；`aclDecision` 提交给 PEP | 失败来自 PEP；解析器不签发许可 |
| RS-5 | 无对应 `mkt.*`；跨租户读市场资源 | 403。会话发现路由仍是 B-1 那一条 |
| RS-6a | 未选租户读角色；跨租户读角色 | 失败关闭或空，不返回他租户角色 |

每片 PR 的目标分支是 `feat/eaagp001-ontology-skill`。不部署。

## 6. 风险与暂缓

暂缓或不做：

| 项 | 决定 |
|---|---|
| A-4 DRAFT-ARC-01～10 | 不实施。仓库书面状态仍是 OPEN，本计划不把它当输入。03T、05、10 的 S3 部分在没有 SEC-03 字段定义之前也不能转正。 |
| A-3 离线 sweep 与 H-SEC-04 的六项差异 | 不改 `task-run-offline-sweep.ts`。数值相同不是语义一致。等 Human/Manager 另决后再开卡。 |
| U-05 L2 | 触发器、函数、RLS、最小权限 GRANT 是 DBA 专项。当前 runner 的 `;` 切分做不了。文档不得写成已经不可变。 |
| `run.artifact.read` 与 S8 E2 | 不在本批。U-11 故意没有字节接口。 |
| `approvals.ts` 410 | 另开卡。本批不改这个文件。 |
| legacy `/assets` deprecate/410 | 另开卡。不并入 RS-1。 |
| RS-6b 主键切换 | 等 RS-6a 被接受。 |
| EAAGP-004 v1 | 已有 `.tasks/review/EAAGP-004/SUPERSEDED.md`（2026-12-04）。本批不再归档，也不把它当实施依据。 |
| EAAGP-004-v2 市场产品链 | 2026-12-01 决策为暂不完成。RS-5 只补 PEP，不继续做产品功能。 |
| 契约脚本在非 RS-0 片运行 | 会改写场景报告。其他片不跑。 |
| 生产、窗口 SQL、真实节点 | 本排期全部不碰。 |

风险：

- C-2 收紧后，非 semver 的新冻结请求从被接受变成 400。已存行必须仍可读。RS-0 的证据要同时给出这两边。
- RS-6a 会让省略租户的旧调用失败关闭。兼容表已经写明这一点。不要在 B-1 窗口同一天合入。
- `route-security.ts` 与 `runtime-identity/pep.ts` 是主线与 B-1 的实际冲突面。窗口热修如果再改这两个文件，RS-4/RS-5 的基线要改到新的合并点，不能沿用本文件记录的 `87d6fe7`。
- U-11/U-12 正文状态与归档提交说明不一致。不要把「文件里写着不是 ACCEPTED」理解成可以重做这两张卡。
- Windows 上 embedded-postgres 可能因账户名不是合法 UTF-8 而 `initdb` 失败。这是环境限制，不是切片失败。换 Docker 或 WSL 后把命令和通过数写入证据。

## 7. 派工顺序（给 Manager）

1. 现在派 RS-0，并行派 RS-1。有第三名空闲再派 RS-3。
2. RS-0 合并后派 RS-2。
3. 2026-12-09 窗口只执行 B-1 已有部署包。不从本排期夹带代码。
4. 窗口后把 integration 合入主线，冲突按 §4 两边保留。
5. 从新主线依次派 RS-4、RS-5，RS-6a 单独派。RS-6b、A-3、A-4、字节产物、`approvals.ts` 410、legacy `/assets` 410 都不在这一轮。
