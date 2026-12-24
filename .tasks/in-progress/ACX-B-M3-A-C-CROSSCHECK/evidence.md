# ACX-B-M3 A/C 交叉核对（2026-12-24）

行为交叉核对 **PASS**。独立复跑 13 PASS / 0 FAIL。未改产品代码、迁移、开关，未合并，未连接生产。本记录不是 M3 准入，也不是生产准入。

PR #161 的书面报告有两处与脚本和复跑结果不一致。它们是证据表述问题，复跑没有看到产品行为回退。

## 1. 审阅范围

- PR：https://github.com/damutour0-spec/deepseek-harness/pull/161
- Head：`docs/acx-b-m3-20261224` @ `0559323e77c9a326c7ba948c47f0c14ab2037bd0`
- 父提交：`01a6461cd525ec5e27e373db3a6f5f3feb7ac4c1`
- `git diff --stat 01a6461 0559323` 只有 4 个路径：
  - `docs/ops/acx-b-m3-verification-20261224.md`（新增）
  - `.tasks/in-progress/P0-07-B-LAB/run-lab.mjs`（q4 断言改为 PR-C 后语义）
  - `.tasks/in-progress/P0-07-B-LAB/report.md`
  - `.tasks/in-progress/P0-07-B-LAB/evidence/results.json`
- 无产品源码、迁移、特性开关、生产配置、凭据。`results.json` 中未见 Bearer、JWT、私钥或未脱敏 nonce。
- B 线工作树 `E:/work/deepseek harness/.wt-acx-b-m3` 未检出、未提交。
- 复跑时 `origin/feat/eaagp001-ontology-skill` 已到 `74d127c`（PR #160 的合并）。相对 `01a6461` 只增加 A/C 证据和契约 §9 的确认句，没有产品差异。复跑按任务停在 `0559323`。

## 2. 独立复跑

工作区：`F:/orca-workspaces/deepseek harness/deepseek harness/lanternfish`，临时分支，提交 `0559323`。

```text
node --import tsx .tasks/in-progress/P0-07-B-LAB/run-lab.mjs
```

- Node v24.19.0。`tsx` 来自 `governance` 的 `npm ci`（105 packages）。根目录 `node_modules` 是指向该安装的 junction，未提交。
- 脚本自己把 `AUTH_DISABLED` 设为 `false`。复跑摘要里 `authDisabled` 为 `"false"`。
- 数据库：embedded PostgreSQL 18.4（`x86_64-windows`，msvc-19.44.35226）。`databaseMode=embedded-postgres`，`embeddedError=null`。initdb locale `C`。未使用 Docker。Docker Desktop 引擎当时未启动，embedded 已成功，所以没有改走 `postgres:18`。
- 迁移 88 个文件，末项 `migration-v82-runtime-assignment-grant-unique.sql`。
- QMS 路由 `/api/v1/integrations/qms/mcp` registered=true。QMS adapter=mock。
- 退出码 0。计数 `{"pass":13,"fail":0,"notRun":0}`。
- 数据目录已由脚本删除。稳定字段见 `rerun-brief.json`，全文见 `rerun/results.json`，脚本当场写出的报告见 `rerun/report.md`，控制台见 `rerun-stdout.txt`。stdout 与 report 只去掉了行尾空格和文件末尾多余空行，以便 `git diff --check`；initdb 文本和报告句子没有改。

与 PR #161 已提交的 `results.json` 对比：13 个 verdict 相同；q3/q4 的状态、epoch、generation、policy、历史 `result`/`assembly_digest` 相同。`dec_*` 与时间戳不同，属新一次运行。若干 `ad_tool_*` 由输入哈希决定，与 PR #161 相同（例如 q1-stop `ad_tool_0752cfd49854c726078e3723def86c7d`，q3 `ad_tool_71fb27f2293bf73397e240ef9636bd69`）。

## 3. 逐项

| id | PR #161 | 本次复跑 | 与 A/C PR #160 |
|---|---|---|---|
| q1-permit | PASS | PASS | 对齐 M1：有效 Grant + 岗位匹配则执行，会话保持 READY |
| q1-stop | PASS | PASS | 对齐 M2 的工具门 STOP：DENY `GRANT_REVOKED` / `pol.grant.revoked.stop`，Session TERMINATED epoch 2，Lease REVOKED generation 2，TaskRun `TERMINATION_REQUESTED`。撤权用的是 `revokeGrantFixture`，不是 C `revokeGrant` |
| q1-deny-only | PASS | PASS | 对齐 M4 `GRANT_NOT_FOUND`：`pol.grant.not_found.deny`，会话保持 READY，工具 0 次 |
| q1-non-terminating | PASS | PASS | 对齐 M2 的旧 ALLOW：`DECISION_NOT_DENY`；策略不匹配 `POLICY_NOT_TERMINATING`；无 Decision 为 400。不是四条 409 |
| q2-no-session-target | PASS | PASS | A/C 矩阵没有同名用例。动作 `NO_SESSION_TARGET`，不终止 |
| q2-hook-failure | PASS | PASS | 见第 5 节。实际是注入 `connect` 失败，不是 B→RUN 502 |
| q2-skipped-task-runs | PASS | PASS | A/C 未单列。grant 不匹配的在途 TaskRun 进入 skipped，不提交终止 |
| q2-human-read | PASS | PASS | 对齐 M6 的人类读：admin 200，未认证 401，viewer / 跨租户拒绝 |
| q3-cross-tenant-qms | PASS | PASS | 对齐 M6：跨租户或未认证 QMS 401/403，无成功 invocation，会话不变 |
| q3-no-policy-subject | PASS | PASS | 对齐 M6：无 policy 则拒绝，不执行，不终止 |
| q3-cross-tenant-session | PASS | PASS | 对齐 M6：跨租户 Manifest 404，无 `mkt.session.read` 的 viewer 拒绝 |
| q3-non-grantee-position | PASS | PASS | 对齐 M5（item 179）：`GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny`，Session 仍 READY，成功 0 / 拒绝 1 |
| q4-c-cascade | PASS | PASS | 对齐 M10 + M2/M9 的后半段。差异见第 4 节：q4 的 DENY 行是 `recordToolDecision` 写入的 |

## 4. q4（真实 `revokeGrant`，DENY 行是种入的）

脚本 `caseCascade` 调用的是 `governance/src/market/grant.ts` 的 `revokeGrant`，不是 `revokeGrantFixture`。复跑：

- Grant：`REVOKED`，`revocation_epoch=2`，`revision=2`。
- `afterCascade`：Session `READY` epoch 1，Lease `ACTIVE` generation 1，TaskRun 仍 `RUNNING`。C 没有级联写 session/lease。
- 随后 `recordToolDecision` 写入 DENY（`pol.grant.revoked.stop` / `GRANT_REVOKED`），再由 session API 消费。消费体 `origin=session-api`，`pdpDecisionId=null`，`cascadeCompatibility=false`。
- 消费后：Session `TERMINATED`（epoch 1→2），Lease `REVOKED`（generation 1→2），TaskRun `RUNNING→TERMINATION_REQUESTED`，`auditWritten=true`，`outboxEventWritten=true`。
- 重放：`idempotentReplay=true`，`cascadeCompatibility=true`，epoch 仍为 2，第二次 `outboxEventWritten=false`。
- 历史 `result` 仍为 `{fixture:historical, digestMarker:do-not-touch}`，`assembly_digest` 仍为 `sha256:` + 64 个 `f`。

这与 PR #161 证据和 `docs/ops/acx-b-m3-verification-20261224.md` 的 q4 状态机一致。

和 A/C M2/M10 的差别：A/C 的新 DENY 来自撤权后的下一次受保护 `tools/call`（真实 PDP，`dec_*` 非空）。B 的 q4 在真实撤权之后用 `recordToolDecision` 种入 DENY，再走 session API。工具门自己发出 `GRANT_REVOKED` 的路径在 q1-stop，那里的撤权是 fixture。两段合在一起覆盖了「真实撤权不级联」和「工具门 STOP 会终止」，但没有在同一次调用里把真实 `revokeGrant` 和 QMS 工具门连起来。A/C M10 已经把这两段连在 ERP 工具门上。没有发现产品分歧。

## 5. 503 / 409

`docs/ops/acx-b-m3-verification-20261224.md` §2 与已合并的 PR #160、`docs/contracts/gapc-p0-07-run-revocation.md` §9 的文字一致：

- RUN Grant 存储不可达：`503 AUTHORIZATION_DECISION_UNAVAILABLE`，detail `reason=GRANT_STORE_UNAVAILABLE`
- B Grant 存储不可达：`503 AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`
- B Decision 存储不可达：`503 AUTHORIZATION_DECISION_UNAVAILABLE`
- B→RUN 失败：`502 AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`，审计 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`
- 共享 409：`AUTHORIZATION_DECISION_EPOCH_STALE` / `AUTHORIZATION_DECISION_EPOCH_MISMATCH` / `AUTHORIZATION_DECISION_STALE` / `AUTHORIZATION_DECISION_GRANT_MISMATCH`

B 的 `run-lab.mjs` 没有断言上述 502、RUN 503 或四条 409。`q2-hook-failure` 注入 `pool.connect` 失败，复跑得到 `503 AUTHORIZATION_DECISION_UNAVAILABLE`，审计 `SESSION_GRANT_DECISION_CONSUME_FAILED`，动作为 `CONSUME_FAILED`。验证文档把这条写成「覆盖 B→RUN 失败」是过满的。502 和四条 409 的可构造结果在 A/C M2/M8，不在这次 B lab。

## 6. 书面证据里的两处不一致

1. `run-lab.mjs` 的 `renderReport()` 仍写执行树 `fb8c226` / 主线 `4f9d9b3`，并且在 q3 已经 PASS 时仍输出旧观察：「持 policy 但不在 Grant 岗位的节点可以执行 QMS」。PR #161 提交的 `report.md` 把头两行改成了 `01a6461`，表格也改成了 PASS，但「产品观察」那一段没有改。本次复跑当场生成的 `rerun/report.md` 又回到旧标题，观察段仍与表格矛盾。`results.json` 的 `tree` / `mainlineFetched` 同样是脚本里的常量，不是 `0559323` / `01a6461`。`fb8c226` 是 `0559323` 的祖先，产品代码比这个常量新。
2. 第 5 节的 q2 过满表述。

这两处都不改变复跑看到的 DENY 和撤权行为。本 PR 不修改 B 的脚本或报告。

## 7. NOT RUN

与 B 验证文档第 3 节一致，本次也没有跑：

- 真实外部 QMS HTTP（adapter=mock）
- 真实外部 ERP HTTP（ERP 未进入这个 lab）
- 外部 RIT 节点 / mTLS（本地 `issueRuntimeIdentity` 签发并做真实校验）
- 字面 `tool_grant` / `TOOL_GRANT_INVALID`（A/C 同样 NOT RUN：`public.tool_grant` 不存在）
- PG16、Docker Postgres、UI、完整 `npm test` / `test:ui`、生产

item 183 可以按 A/C 规则关闭：可构造链与 PR #160 一致，复跑 13/13。item 182 仍留下真实外部 QMS/ERP HTTP，以及外部 RIT 节点。

## 8. 产物

- `rerun-stdout.txt`：命令输出
- `rerun-brief.json`：稳定字段
- `rerun/results.json`：脚本写出的脱敏全文
- `rerun/report.md`：脚本当场渲染的报告（含过时观察段）
