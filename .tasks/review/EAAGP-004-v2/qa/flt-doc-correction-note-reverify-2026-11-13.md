# QA 只读复验：pd-flt/tc-flt-2026-11-13.md 更正注（2026-11-13）

- 执行：QA 模块（只读；未改被审文件与备份，未 stage / commit，未用 worktree / stash；未删非 QA 的 `.pgdata-test-*`）
- 被审：`.tasks/review/EAAGP-004-v2/pd-flt/tc-flt-2026-11-13.md` 文末「## 更正注（2026-11-13，Asia/Shanghai）」（第 176–218 行）；备份 `tc-flt-2026-11-13.md.bak-20261113-1800`
- HEAD（git log 实测，Asia/Shanghai）：复验开始时 `3c1ed6f`（17:45:17）；18:04:19 出现 `390e113`（TC-RUN-09b）；报告时为 `bec2b40`（18:27:08，其间还有 `611a0b8`、`21591e0`）。`git diff --stat 3c1ed6f bec2b40` 对 `flt-tool-events.ts`、`automation/dispatch.ts`、`fleet-v1.ts`、`migrations.mjs`、`flt-auto-toolstate.test.mjs`、`automation-dispatch.test.mjs` 为空；`390e113..bec2b40` 对 `governance node-agent bundles presets package.json` 为空。所以更正注的行号在当前 HEAD 依然有效，147 的基线也适用于 `bec2b40`。
- 证据：`.tasks/review/EAAGP-004-v2/qa/evidence-flt-doc-20261113/`
- 时间：18:02 开始，18:33 出报告

## 结论：**有条件 PASS**

更正注是只追加的，5 处更正与 HEAD 代码一致，提交号也都对得上。L173 的 146/146 我在 `3c1ed6f` 上复现了（146/146）。FLT 不按 174 更正是对的：174 是当时脏工作区的数，HEAD 上复现不出来。

**条件（只需 FLT 再追加一条短注，不改原文）**：
1. 第 196 行把"脏工作区同命令探测为 254 tests / 241 pass / 13 fail"当事实写进了文档，但没说这是默认并发下的结果。另一 QA 在 18:03–18:06 用 `--test-concurrency=1` 串行跑同一工作区全量，得到 **254/254 pass**（`.tasks/review/EAAGP-003/evidence-qa-sec03-20261113/gov-full-serial.tap.log`，SHA256 `D121E37AFFB93C173D9EB830D104AA9F29ABD06BF431C14CDB970E4F688A850C`）。应注明：13 fail 是默认并发下的环境波动，不是代码缺陷。
2. 146/146 绑定的是 `3c1ed6f`。HEAD 已前进到 `390e113` 及之后，已跟踪测试变成 22 个文件，串行实测 **147/147**。建议在注里补一句"计数随 HEAD 变化，以注明的提交与命令为准"，或者直接更新为 `390e113`/`bec2b40` 的 147/147。另外 FLT 说的"仓库内 HEAD 快照目录"和日志，我在仓库里没找到，建议注明日志路径，或者引用本报告的复现日志。

## 1. 只追加核对

| 项 | 结果 |
|---|---|
| 备份 `.bak-20261113-1800` | 14658 字节，SHA256 `AF34533970258D44FFCC9E17C40C07EC25B8102881376A3BF908042B8EF18517`（= 上轮报告中的哈希） |
| 现文件 | 21087 字节，SHA256 `59A7EFB19A4026F54DA4116B020ECCAC40D6BF3E82D16188277C911CFAA9C2FC` |
| 现文件前 14658 字节的 SHA256 | `AF34533970258D44FFCC9E17C40C07EC25B8102881376A3BF908042B8EF18517`，与备份逐字节一致 |
| `git diff --no-index --numstat 备份 现文件` | `44	0` |
| 编码 / 换行 | 无 BOM，CR 计数 0，以 LF 结尾（备份同样如此） |
| 提交状态 | 文档仍是 `M`（最后入库在 `6a7b208` 13:26:22），14:14 的改动和本次追加都没有提交；备份未跟踪 |

## 2. 5 处更正逐条核对（HEAD `3c1ed6f`，在 `bec2b40` 上同样有效）

| 注 | 说法 | HEAD 原文 | 判定 |
|---|---|---|---|
| 1.1（185） | 仅当 `b.taskRunId && shouldSyncDerivedState(state)` 时才调用；`flt-tool-events.ts` L44–48、L110 | L43 注释，L44–48 函数（推导为 `NOT_INVOKED` 且有 `lastEvent` 时返回 false），L110 条件 | 一致 |
| 1.2（186） | `toolStateTransition` L158–165，单调可跳级 | L158 注释，L159–166 函数（ADVANCE/NO_CHANGE/REGRESSION） | 一致（函数实际到 L166 的 `}`，可忽略） |
| 1.2 | 回退返回 `TOOL_STATE_REGRESSION`，写审计 `tool_state_synced`/`REJECTED_REGRESSION`，L465–467、L492–494 | `dispatch.ts:465–467`、`:492–494` | 一致 |
| 1.2 | HTTP `/tool-state` 回退仍为 409 | `dispatch.ts:648`、`:662` `DomainError(409,'TOOL_STATE_REGRESSION')` | 一致 |
| 1.2 | FLT 遇到回退只记日志，不标失败，L113–116 | `flt-tool-events.ts:113–116`（console.info） | 一致 |
| 1.3（187） | `markToolStateSyncFailed` L50–62、L120；写 `tool_state_sync_failed_at` / `tool_state_sync_error` | `flt-tool-events.ts:50–62`、`:120` | 一致 |
| 1.3 | 迁移 `migration-v31-flt-tool-state-sync-failed.sql` 在 HEAD `migrations.mjs` L32 | `3c1ed6f` 插入 SEC 行后为 L32 | 一致 |
| 1.3 | AUTO 写 `tool_state_sync_failed`，抛 `TOOL_STATE_SYNC_FAILED` / `TOOL_STATE_SYNC_AUDIT_FAILED`，L430–431、L516–524 | `dispatch.ts:430–431`（注释）、`:516`（outbox）、`:520`、`:524` | 一致 |
| 1.4（188） | 租户只取已认证实例的 `tenant_id`，L78–87、L112；传 `{ eventId }` | `flt-tool-events.ts:78–88`、`:112` | 一致。备注：L79 在 `AUTH_DISABLED=true` 时 `instanceTenantId` 为 undefined（之前报告已列为部署检查项），注里没提，不算条件 |
| 1.5（189） | 落点补 SQL 和 `flt-auto-toolstate.test.mjs`（8 项，L166–317，随 `da4123a` 提交） | HEAD 中 8 个 `test(`，首个在 L166、末个在 L317；`da4123a --stat` 包含这两个文件 | 一致 |
| 2（196） | G2 断言为整行不变 + 恰好两条 APPLIED，`automation-dispatch.test.mjs` L443–462 | L443 用例开始，L457 `deepEqual` 整行，L459–462 两条 APPLIED | 一致 |
| 2 | 按 `3c1ed6f` 已跟踪的 21 个测试文件跑得 146/146 | 实测 21 个文件；本 QA 在 `3c1ed6f` 导出树上复现 **146/146** | 一致（见第 3 节） |
| 3（203） | `da4123a` 17:23:36 +08:00，完整哈希 `da4123a7f629748e26990215481fe405c12d76be`；另有 `7f475c7`、`d600471`；`git log -3` 为 `3c1ed6f`/`d600471`/`da4123a`；未推送；本文件未提交 | 完整哈希、时间、说明均对；`git branch -vv`：`[origin/feat/eaagp001-ontology-skill: ahead 7]`（复验时） | 一致（追加时点的快照；HEAD 现已前进） |
| 4（210） | L3 保留不改；实现已由 QA 复验 PASS（`qa/flt-three-cards-reverify-2026-11-13.md`）、本地已提交 `da4123a`，未写成 Human 已确认 | 报告在 `da4123a` 中（`git cat-file -e` 通过） | 一致 |
| 5（217） | `fleet-v1.ts` L68–69 是 context-snapshot 授权；L70–74 是任务动作授权分派；L449–461 是 snapshot 读取；L463–465 是状态机入口；cancel 在 L521–563；`req.auth.serviceId`；MANUAL/SAFETY_POLICY；服务身份不得 MANUAL；写 `task_cancel_request` + `authz_log`；403 `CANCEL_FORBIDDEN` | HEAD 逐行核对相符（L521 路由，L522–523 注释，L532–536 `CANCEL_FORBIDDEN`，L539–543，L553–561，L563 return，L564 `}));`） | 一致 |

## 3. 计数口径

### 3.1 实测（临时树：git archive 导出 `governance node-agent bundles presets package.json`；node_modules 用 junction；嵌入式 PG 数据目录在临时树内；`TEST_PG_PORT_RUN_REVIEW/RUN_TENANT` 改为空闲端口）

| 树 | 已跟踪 `governance/test/*.test.mjs` | 命令 | 时间（Asia/Shanghai） | 结果 | 日志 |
|---|---|---|---|---|---|
| `3c1ed6f`（18:03 导出，在 `390e113` 之前） | 21 | `node --import tsx --test test/*.test.mjs`（默认并发） | 18:06:58–18:08:46 | **146/146**，exit 0 | `head-baseline-full.log`（`158345BD…E52F`）；meta 中 `HEAD=` 字段取的是跑测时的 rev-parse（390e113），已在 `head-baseline-meta-correction.txt` 更正 |
| `390e113d315cb63a751977a0bd8fd67e859df064` | 22（新增 `run-legacy-resume.test.mjs`，1 项） | `node --import tsx --test --test-concurrency=1 test/*.test.mjs` | 18:27:36–18:32:06 | **147/147**，exit 0 | `head-390e113-serial-full.log`（`454D1A61…3B13`）、`head-390e113-serial-meta.txt` |

- 第一次在 `390e113` 上用默认并发跑，18:09 被中断（`head2-390e113-*`，只有部分日志），不作为结论依据。
- 并发规则：每次开跑前都用 `Win32_Process` 检查 node 进程，18:02–18:27 期间一直有其他 `--test` 在跑（另一 QA 的串行全量和 AUTO TC-02 等），每 60s 复查；`390e113` 那次在 18:27 无人占用后才开跑。
- 清理：每次都先用 `cmd /c rmdir` 单独拆 junction，确认仓库 `governance/node_modules/typescript` 仍在，再删临时树和 tar（Windows 句柄延迟释放，第二次重试后删掉了）。

### 3.2 HEAD 已跟踪文件逐个计数（`3c1ed6f`，静态 `test(` 计数，合计 146）

auth-flow 2、auth-security 5、automation-dispatch 27、compiler 3、context-composition 4、context-delivery 4、dsh-sdk-adapter 4、dsh-version-lock 6、fleet-auth 11、flt-auto-toolstate 8、flt-tool-cancel 5、gateway-enforcement 12、gateway-policy 7、outbox 2、release-signing 2、run-tenant-termination 11、sec-resource-revocation 15、studio-validation 4、task-pause-409 1、task-run-review 11、tenant-admin-auth 2；`390e113` 起加 run-legacy-resume 1，合计 147。

### 3.3 各个数字的来源

| 数字 | 来源 | 能否作为 L173 口径 |
|---|---|---|
| 121 | FLT 14:14 时的工作区 | 已过时 |
| 174 | QA 在 SEC F1–F3 / AUTO G2+S4 复验时跑的**工作区全量**：HEAD `0b5624f` 加上当时未跟踪或未提交的测试（如 SEC 15 项、FLT/AUTO 未提交用例、market-listing、skill-manifest、gateway-rules-authz 等）；未跟踪文件不断增加，所以这个数会变（后来有 175、254、255） | 不能，HEAD 上复现不出来 |
| 144 | 上轮 QA 临时树（`d600471` + SEC-only）只导出了 `governance/`，`compiler.test.mjs` 因缺 `../node-agent` 只算成 1 个文件级失败（实有 3 项），另有 2 项因缺 `node-agent`/`bundles` 失败；补齐兄弟目录后等价于 146 | 不能（环境不全） |
| 146 | `3c1ed6f` 已跟踪 21 个文件 | 可以（对应 `3c1ed6f`） |
| 147 | `390e113`/`bec2b40` 已跟踪 22 个文件，串行 | **建议作为当前口径** |
| 254 | `3c1ed6f` + 未提交改动的工作区，28 个测试文件（21 已跟踪 + 7 未跟踪：gateway-rules-authz、gateway-tenant-isolation、gw02-egress-proxy、market-listing、run-legacy-resume〔当时未跟踪〕、skill-manifest、skill-manifest-pg） | 不能（含未提交用例），只能作为工作区参考 |

**建议口径**：L173 一律写"HEAD 已跟踪测试"，并注明提交号和命令，例如：`HEAD 390e113（governance 与 bec2b40 相同）已跟踪 22 个 governance/test/*.test.mjs，node --import tsx --test --test-concurrency=1 test/*.test.mjs → 147/147（QA 18:27–18:32 实测）`。工作区数字只作为附注。

## 4. FLT 自述的脏工作区 13 fail

- 我没有在仓库里重跑全量；FLT 也没有留下可查的日志（在 `.tasks`、`governance` 下按 17:40 之后修改的 `*.log/*.txt` 查找，没找到 254/241/13 的记录）。
- 判断为**默认并发下的环境波动**，依据：
  1. 同一工作区（`3c1ed6f` + 未提交改动，28 个文件）用 `--test-concurrency=1` 串行跑得 254/254（另一 QA，18:03:14–18:06:27，见上方 TAP SHA）。
  2. 17:49–17:54 另一 QA 用默认并发跑工作区全量得 255/254/1 fail，失败点是 `sec-resource-revocation.test.mjs` 收尾时删 `.pgdata` 报 `EPERM rm`，是典型的并发或文件句柄问题（`qa/evidence-gw-p1-01-20261113/logs/08-full-suite.txt`）。
  3. 17:48–18:06 同机至少有 3 组 QA 测试同时跑（gw-p1-01、auto-tc02、sec03），嵌入式 PG 的 initdb 和清理会互相抢资源。
- 只能算推断：FLT 那次运行的确切时间和失败用例都没有日志，无法逐条核对。

## 备注

- 本次运行没有在仓库 `governance/` 下产生任何 `.pgdata-test-*`；临时树内的数据目录随树删除。
- 证据目录保留：`head-baseline-full.log`、`head-baseline-meta.txt`、`head-baseline-meta-correction.txt`、`head2-390e113-full.log` / `-meta.txt`（中断的那次）、`head-390e113-serial-full.log` / `-meta.txt`。
