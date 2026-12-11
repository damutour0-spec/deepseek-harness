# QA 只读复验：SEC F1–F3 可拆分性 + pd-flt/tc-flt 文档核对（2026-11-13）

- 执行：QA 模块（只读；未改仓库任何已有文件，未改 .git，未 stage / commit）
- 环境：li 的 Windows 电脑，Node v24.19.0，仓库 `E:\work\deepseek harness`
- HEAD：`d6004710fef50ad1264b4fa4ac6321e740b1d62d`（`d600471`），其下依次为 `da4123a`、`7f475c7`、`0b5624f`（`git log --oneline` 已核对）
- 时间（Asia/Shanghai）：开始 17:26，临时树实证 17:28–17:41，报告 17:41
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-sec-split-20261113/`

## 结论

| 任务 | 结论 | 一句话 |
|---|---|---|
| A：SEC F1–F3 能否不带 skill-manifest 单独提交 | **可单独提交** | `index.ts` 两个 hunk 纯 SEC；`migrations.mjs` 唯一 hunk 混有 skill-manifest 一行，需用 `git apply --cached` 或 `git add -p` 的 `e` 拆出；SEC 迁移不依赖任何未提交迁移；HEAD + SEC-only 的临时树 tsc 0、SEC 15/15、迁移链全部跑通 |
| B：`pd-flt/tc-flt-2026-11-13.md` 与已提交代码 | **部分过时** | §5 关于接线/映射/死信/路由/取消的说法与 HEAD 一致；未反映 15:42 的 `shouldSyncDerivedState` 过滤、回退审计、同步失败标记迁移与 `flt-auto-toolstate` 测试；测试计数、"未提交"、§2 引用行号过时。文档 14:14 的改动本身**未提交** |

## 0. 前置确认：SEC 两个文件自上次复验后未变

| 文件 | 当前 SHA256 | 与上次 PASS 时一致 |
|---|---|---|
| `governance/src/sec-resource-revocation.ts` | `983637D1AC83A8C731496DAD0C565FC65EC41269AE2DCD705FC31661BC7B1E26` | 是 |
| `governance/test/sec-resource-revocation.test.mjs` | `83D29113719E2CCC3F17AC41F309332BD9F9C15286BFD46E1B99C3BA98034691` | 是 |

迁移 SQL 路径经 `rg --files` 确认：`governance/db/migration-v31-sec-resource-revocation.sql`（未跟踪）。

## 任务 A：可拆分性

### A.1 `git diff HEAD` hunk 清单

**`governance/src/index.ts`**（2 个 hunk，全部属于 SEC）

| hunk | 新文件行号 | 内容 | 归属 |
|---|---|---|---|
| `@@ -42,6 +42,7 @@` | 第 45 行 | `import { registerSecResourceRevocation } from './sec-resource-revocation.js';` | SEC |
| `@@ -137,6 +138,7 @@` | 第 141 行 | `registerSecResourceRevocation(app, pool); // TC-SEC-02 资源吊销双人复核/R-05 202` | SEC |

- 没有混入 skill-manifest/AST、MKT 或其他模块的接线。
- 实证：在 HEAD 版 `index.ts` 上只插入这两行得到的文件，SHA256 与工作区 `index.ts` 完全相同（`8D7ECE08…B488`），即工作区 `index.ts` = HEAD + SEC 两行，可整文件 stage。

**`governance/db/migrations.mjs`**（1 个 hunk，SEC 与 skill-manifest **混在同一 hunk**）

| hunk | 新文件行号 | 内容 | 归属 |
|---|---|---|---|
| `@@ -24,6 +24,8 @@` | 第 27 行 | `'migration-v31-skill-manifest.sql',` | skill-manifest/AST（**不随 SEC 提交**） |
| 同上 | 第 28 行 | `'migration-v31-sec-resource-revocation.sql',` | SEC |

- 两个 `+` 行相邻，`git add -p` 的 `s` 无法再切；需选 `e` 手工编辑，删掉 `+  'migration-v31-skill-manifest.sql',` 这一行后保存。
- 更省事的做法（推荐）：直接用证据目录里的 SEC-only patch 写入暂存区：
  `git -c core.autocrlf=false apply --cached .tasks/review/EAAGP-004-v2/qa/evidence-sec-split-20261113/sec-only-index-migrations.patch`
  已对当前暂存区做 `git apply --cached --check`：两文件均通过（exit 0；当前暂存区为空，未写入）。
- MKT：工作区 `migrations.mjs` 里**没有** `migration-v31-market-listing.sql` 这一行（MKT 的 SQL 未登记），本 hunk 与 MKT 无关。

### A.2 迁移顺序与依赖

- SEC 行在 SEC-only patch 中位于 HEAD `migrations.mjs` 第 26 行 `migration-p2-tool-dependencies.sql` 之后、`migration-v31-review-hold.sql` 之前（新第 27 行），与工作区最终顺序一致；之后 skill-manifest 提交再在其上方插入自己的一行，即可还原工作区顺序。
- 纯插入、0 删除：没有替换 AUTO（`automation-dispatch*`）或 FLT（`flt-tool-state-sync-failed`）已登记的槽位；`v31` 仅为文件名前缀，文件名不冲突。
- 不依赖 skill-manifest：SQL（78 行）只建 4 张 `sec_*` 表 + 2 个索引，唯一外键是 `sec_resource_revocation_decision.revocation_id → sec_resource_revocation(id)`（SQL 第 71 行，同文件内）；没有引用 `tenants`、`authz_log` 或 skill-manifest/market 的任何表。三份 SEC 文件里检索不到 `skill_manifest` / `market_listing`。
- 代码写入的 `authz_log(user_id,resource,action,data_scope,allowed)`（`sec-resource-revocation.ts:391`）在 HEAD `db/schema.sql:176–185` 中已建，列齐全。
- 全部语句为 `CREATE … IF NOT EXISTS`，重复执行安全；放在列表中间不影响已迁移库（测试和脚本均按列表全量重放）。
- `sec_*` 表名在 HEAD 迁移、skill-manifest SQL、market-listing SQL 中均无重名。

### A.3 import 依赖

- `sec-resource-revocation.ts:11–14` 只 import `node:crypto`、`fastify`（type）、`pg`（type）和 `./fleet-auth.js` 的 `singleTenant` / `tenantScope`；HEAD `src/fleet-auth.ts:32`（`tenantScope`）、`:55`（`singleTenant`）均已导出，且 `fleet-auth.ts` 相对 HEAD 无改动。
- 测试 `sec-resource-revocation.test.mjs:3–16, 72` 只 import node 内置模块、`fastify`、`embedded-postgres`、`pg`、`../src/sec-resource-revocation.ts`、`../db/migrations.mjs`，没有依赖工作区其他未提交文件。
- 路由冲突：HEAD `src/` 中没有 `/api/v1/sec/*`、`security-incidents`、`dsh/resources` 路由；未跟踪的 `src/market/` 中也检索不到同名路由。

### A.4 临时树实证（未碰仓库）

步骤（全部在证据目录内）：
1. `git -c core.autocrlf=false archive HEAD governance` 导出并解包到 `tree/`。
2. 用 SEC-only patch 在临时树上 `git -c core.autocrlf=false apply`（设置 `GIT_CEILING_DIRECTORIES` 使其不识别外层仓库），两文件 cleanly applied；拷入 SEC 的 `.ts`、测试、迁移 SQL（拷入后 SHA256 与仓库一致）。
3. `tree/governance/node_modules` 用目录联接指向仓库 `governance/node_modules`；根目录不需要。

| 项 | 时间（Asia/Shanghai） | 结果 | 日志 |
|---|---|---|---|
| `tsc --noEmit -p tsconfig.json` | 17:29 | exit 0，0 错误 | `tsc.log` |
| `sec-resource-revocation.test.mjs` | 17:29–17:33 | **15/15 PASS**（迁移链 = HEAD 列表 + SEC 一行，全部执行） | `sec-test.log` |
| 临时树全量 `test/*.test.mjs`（`TEST_PG_PORT_RUN_REVIEW/RUN_TENANT` 改为空闲端口，避免与 RUN 09b 撞 55461） | 17:33–17:38 | 144 项中 141 PASS，3 FAIL；3 个失败全因临时树只导出了 `governance/`，缺 `../node-agent`、`../bundles`（ENOENT / ERR_MODULE_NOT_FOUND） | `full-suite-tree.log` |
| 补导出 HEAD 的 `node-agent`、`bundles`、`presets`、根 `package.json` 后重跑那 3 个文件 | 17:40 | **13/13 PASS** | `rerun-3-with-siblings.log` |
| 启动注册检查：按临时树 `index.ts` 的 39 个 `register*` 挂到 Fastify（假 pool）并 `ready()` | 17:39 | ready 成功，无重复路由；SEC 路由在列 | `boot-check.mts`、`boot-check.log` |

使用全部迁移的测试（`automation-dispatch`、`flt-auto-toolstate`、`run-tenant-termination`、`task-run-review`、`sec-resource-revocation`）在临时树里都通过，说明 HEAD + SEC 的迁移链能完整跑完。

清理：先 `cmd /c rmdir` 删联接本身（删除后确认仓库 `governance/node_modules/typescript` 仍在），再删 `tree/`、`patchwork/` 和两个 tar；临时树里的 `.pgdata-test-*` 随树一并删除。只保留日志、patch 和 `boot-check.mts`。

### A.5 SHA256

| 文件 | SHA256 |
|---|---|
| `governance/src/index.ts`（工作区，= HEAD + SEC） | `8D7ECE08BD20576AE9F9FC3AA60A21B6F0F9F3D8C0A853A9F9C67820244AB488` |
| `governance/src/index.ts`（HEAD，LF） | `6102C99707490C8FBB910BED7E9A0BADB02034A5F6E48A84DC07A079DD2A87FC` |
| `governance/db/migrations.mjs`（工作区，含 skill-manifest 行） | `B733A26F894F68BE76E64EB7228B2C91D80640CB84C5E0466D15AFB82287F463` |
| `governance/db/migrations.mjs`（HEAD，LF） | `C180ECD582FA4D15EFDCFC5EC6FAD0CB087F2A66683E62D398EDD63D4169F7F3` |
| `migrations.mjs`（HEAD + 仅 SEC 一行，即 SEC 提交后的内容） | `78B441D0A1E56AD701E59872CDDB5EC7A77E0509ED86B6713A5662C8B6D7F8B5` |
| `governance/db/migration-v31-sec-resource-revocation.sql` | `8B78579C6B3511F053AA57CBE40D299034CF021E85EBD429A485A756B63CAEE5` |
| `governance/src/sec-resource-revocation.ts` | `983637D1AC83A8C731496DAD0C565FC65EC41269AE2DCD705FC31661BC7B1E26` |
| `governance/test/sec-resource-revocation.test.mjs` | `83D29113719E2CCC3F17AC41F309332BD9F9C15286BFD46E1B99C3BA98034691` |
| `evidence-sec-split-20261113/sec-only-index-migrations.patch` | `E346325C881C126881FB16A9A6C48F67A5B384581E394DA21A91871F175435C1` |

### A.6 建议的 SEC 提交内容

1. `git -c core.autocrlf=false apply --cached <证据目录>/sec-only-index-migrations.patch`（或 `git add governance/src/index.ts` + `git add -p governance/db/migrations.mjs` 用 `e` 删掉 skill-manifest 行）
2. `git add governance/src/sec-resource-revocation.ts governance/test/sec-resource-revocation.test.mjs governance/db/migration-v31-sec-resource-revocation.sql`
3. 不要带 `*.bak-20261113-1644`。提交前用 `git diff --cached --stat` 核对：5 个文件，`migrations.mjs` 为 `1 +`。

（上次 SEC F1–F3 复验列出的跟进项不变，不影响本结论。）

## 任务 B：`pd-flt/tc-flt-2026-11-13.md` 核对

### B.1 提交范围与文档自身状态

| 提交（Asia/Shanghai） | 文件 |
|---|---|
| `7f475c7` 17:23:03 feat(auto) | `qa/auto-d14-reverify-2026-11-13.md`、`governance/README.md`、`TC-AUTO-01-completion.md`、`migration-v31-automation-dispatch-tenant-key.sql`、`migrations.mjs`(+1)、`src/automation/dispatch.ts` |
| `da4123a` 17:23:36 feat(flt) | `pd-flt/dsh-resource-actions-ledger.md`、`pd-flt/enterprise-ca-mtls-onboarding.md`、`qa/flt-three-cards-reverify-2026-11-13.md`、`governance/README.md`、`migration-v31-flt-tool-state-sync-failed.sql`、`migrations.mjs`(+1)、`src/flt-tool-events.ts`、`test/flt-auto-toolstate.test.mjs` |
| `d600471` 17:24:00 test(auto) | `qa/auto-g2-s4-reverify-2026-11-13.md`、`qa/evidence-auto-g2-s4-20261113/*`、`test/automation-dispatch.test.mjs` |

- 文档是已跟踪文件，最后一次入库是 `6a7b208`（13:26:22）；14:14:38 的修改（第 167、173 行两处，`2 +/2 -`）**未提交**，也不在上述三个提交里。当前 SHA256 `AF34533970258D44FFCC9E17C40C07EC25B8102881376A3BF908042B8EF18517`。

### B.2 一致

| 文档 | 说法 | HEAD 依据 |
|---|---|---|
| 167 | 代码落点含 `node-agent/tool-events.mjs`、`node-agent/node-agent.mjs`、`flt-tool-events.ts`、`automation/dispatch.ts`、`migration-v31-resource-tool-events.sql` | 五个文件在 HEAD 均存在 |
| 167 | 事件入库后按 `taskRunId` 调 `syncToolStateForTaskRun` 更新 `market_trigger_dispatch.tool_state` | `flt-tool-events.ts:6`（import）、`:108–112` |
| 167 | COMPLETED/FAILED → `INVOKED` | `dispatch.ts:410–414` `mapFltToolState` |
| 167 | UNKNOWN 仅在 REJECTED 时补死信 | `dispatch.ts:429`、`:475–480` |
| 167 | 重试分类因此生效 | `dispatch.ts:56–62` `classifyRetry` |
| 167 | 三态推导、gap 检测、幂等 | `flt-tool-events.ts:25–41` `deriveToolState`、`:89–95` gap、`:101` `ON CONFLICT (event_id) DO NOTHING` |
| 167 | 路径 `/api/v1/market/dsh/tool-events`，body 带 `runtimeInstanceId`；无 `flt_dsh_resource` 表 | `flt-tool-events.ts:71`、`:73`、`:130`；HEAD 中检索不到 `flt_dsh_resource` |
| 168 | `POST /task-runs/:id/cancel`；原因白名单 MANUAL/SAFETY_POLICY；服务身份不得 MANUAL；`requestedBy` 不匹配 403；写 `task_cancel_request` + `authz_log` | `fleet-v1.ts:521`、`:532–536`（`CANCEL_FORBIDDEN`）、`:539–543`、`:553–561` |
| 168 | `SERVICE_PRINCIPALS` 指纹 → sec/flt；`SERVICE_TENANT_ID` | `index.ts:71–74`；`fleet-auth.ts:38`、`:68` |
| 169 | `CAND_NODE_MEMORY_INSUFFICIENT` 生产代码未实现 | HEAD 中检索不到 |
| 172 | node-agent 新增 `test/tool-events.test.mjs` 6 项 | HEAD 文件中 6 个 `test(`（51/51 总数本次未复跑） |
| 173 | `flt-tool-cancel.test.mjs` 5 项；`automation-dispatch` 3 项 AUTO 接线（STARTED→UNKNOWN 重试 409/死信、FINISHED→INVOKED 重试 409、无事件→NOT_INVOKED 可重试） | `flt-tool-cancel.test.mjs:92,107,120,129,149`；`automation-dispatch.test.mjs:264,285,303` |

### B.3 过时（写于 14:14，早于 FLT 15:42 改动和 AUTO G2 改断言）

| 文档 | 问题 | HEAD 现状 |
|---|---|---|
| 167 | 写成"事件入库后自动调"，没写过滤条件 | 需 `b.taskRunId && shouldSyncDerivedState(state)`（`flt-tool-events.ts:43–48`、`:110`）：本次运行已有事件但推导为 NOT_INVOKED 时不传给 AUTO |
| 167 | 没写单调与回退 | `dispatch.ts:153–161` 单调 NOT_INVOKED→INVOKED_RESULT_UNKNOWN→INVOKED；回退返回 `TOOL_STATE_REGRESSION` 并写审计 `tool_state_synced`/`REJECTED_REGRESSION`（`:465–467`、`:490–494`）；FLT 侧只记日志不标失败（`flt-tool-events.ts:113–116`） |
| 167 | 没写同步失败处理与迁移 | `markToolStateSyncFailed`（`flt-tool-events.ts:50–61`、`:119–120`）+ `migration-v31-flt-tool-state-sync-failed.sql`（HEAD `migrations.mjs:31`）；AUTO 侧 `tool_state_sync_failed` / `TOOL_STATE_SYNC_FAILED` / `TOOL_STATE_SYNC_AUDIT_FAILED`（`dispatch.ts:430–431`、`:516–524`） |
| 167 | 没写租户来源 | 租户只取已认证实例的 `tenant_id`（`flt-tool-events.ts:78–88`、`:109`、`:112`） |
| 167 代码落点 | 缺 `migration-v31-flt-tool-state-sync-failed.sql`、`test/flt-auto-toolstate.test.mjs`（8 项，`:166–317`） | 均在 `da4123a` 提交 |
| 173 | `121/121 PASS` | 之后的 AUTO/SEC 复验全量为 174/174；数字已过时 |
| 173 | 未提 G2 | `automation-dispatch.test.mjs:443` 的 G2 断言已改为整行不变 + 恰好两条 APPLIED；文档没有描述 G2，不冲突，只是未更新 |
| 163 | "未提交、未推送" | 相关代码已在 `7f475c7`/`da4123a`/`d600471` 本地提交（未推送仍成立） |
| 3 | 文档状态 `proposed`、"不声称已实现" | 与 §5 实现落点并存，状态未更新 |
| 102 | "依据 `fleet-v1.ts` L68–71、L455–465"（现状缺口：无服务身份、无 reason） | 属设计期基线；HEAD 该行号已是授权分派 / context-snapshot 代码，缺口已由 `fleet-v1.ts:521–563` 实现 |

### B.4 不一致

未发现与 HEAD 代码直接矛盾的说法；问题都是遗漏或过时。

## 异常 / 备注

1. **工作区在三个提交之后又有改动**：`governance/src/automation/dispatch.ts`（17:26:14）和 `governance/test/automation-dispatch.test.mjs`（17:27:28）相对 HEAD 有未提交改动（`+28/-3`、`+179`），并出现新备份 `*.bak-20261113-auto-tc02`，应是 AUTO 后续卡在进行中。本报告 B 部分一律以 HEAD 为准；SEC 不 import `dispatch.ts`，不影响 A。
2. Windows 全局 `core.autocrlf=true`：临时树第一次 `git apply` 把文件写成了 CRLF，已改用 `-c core.autocrlf=false` 重做；仓库工作区这几份文件本身是 LF。stage 时建议同样带 `-c core.autocrlf=false`。
3. 临时树全量里，`flt-tool-cancel.test.mjs` 会打印 `relation "market_trigger_dispatch" does not exist` 等 PG ERROR（该测试只建部分表），用例全部通过；这是 HEAD 既有现象，与 SEC 无关。
4. 仓库 `governance/` 下有大量他人留下的 `.pgdata-test-*` 目录（含 17:31、17:39 的 `sec-revocation-*`，不是本次产生的；本次所有测试都在临时树内运行）。未删除。
5. 没有在主工作区跑测试；没有动 docker、`resident.mjs`、`skill-studio.ts`。
