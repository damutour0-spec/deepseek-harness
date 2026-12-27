# PR #174 A/C 只读复核报告（task_b082c29cee16）

- 归档：本文件是 PR #174 的完整只读复核记录。矩阵 `docs/ops/m4-b1b2-matrix-20261225.md`（`9626626`，PR #168）已引用同一结论与 3 条非阻断观察；此处补本地复跑、CI 与 diff 范围证据。
- 复核对象：damutour0-spec/deepseek-harness PR #174 `fix(pep): persist non-Grant enforce DENY decisions (M4-B2)`
- 分支：`fix/route-pep-non-grant-deny-decision-20261225`
- 复核 head：`4087637576436dcce1ecedf665eb532a2259d912`（复核前后 `gh pr view 174` 均为该 SHA，未变化）
- base：`feat/eaagp001-ontology-skill`（fetch 后为 `12212f924cf94ae8ca7bc26e6a561f3d60bea2c4`；PR merge-base 为 `f24ab2987746ff8b184bdeb35bb9fc87cc2bfd08`）
- 本地方式：在会话工作区创建 detached worktree `.review-head` 于 4087637，`governance/node_modules` 以 junction 指向已有 PR worktree 的依赖安装；未改动 PR 分支、未 push、未合并、未发 GitHub 评论。

## Verdict：PASS WITH OBSERVATIONS（无 blocking 问题；仅非阻塞观察）

## 1. diff 范围核对（仅声明文件，无越界改动）

`git diff 12212f9...4087637`（等价 PR diff）仅 4 个文件、78+/12-：

- `M governance/src/pep.ts`
- `M governance/test/route-pep.test.mjs`
- `M governance/test/b-1-node-session-discovery.test.mjs`
- `M governance/test/p11-b-human-read.test.mjs`

`gh pr diff 174 --name-only` 与本地 git diff 完全一致，无其他文件。
未触及：migration / schema / error codes / HTTP 语义 / policy / decisionId 推导 / 缓存 / 会话 / Grant / 生产开关。`pep.ts` 仅改动 enforce DENY 分支的内层条件（`if (result.decision && result.decision.grantId)` → `if (result.decision)`）及失败日志文案（`grant denial` → `denial`）。

## 2. 行为核对（源码逐项）

- 非 Grant enforce DENY 落库：`registerRoutePep` 在 `result.failure || result.decision?.effect !== 'PERMIT'` 分支内 `if (result.decision)` 调用 `recordRouteDecision`。对已认证但无匹配策略的 DENY（decision 存在、grantId 为 null）确实插入 `authorization_decisions` 行。
- environment 形状：`recordRouteDecision` 未改动；仍统一构造 `pepMode/routeId/enforced/legacy/diff/cacheHit/cacheKey/requestId/runtimeActor/grantId/revocationEpoch/grantStatus/grantRevision/policyId`。非 Grant 时 `pdp.ts` 的 `grantFields` 由 `requestedGrantId ?? null` 生成，四个 grant 字段为 null，不伪造 grantId；`policyId` 按既有 PDP 匹配结果推导（NO_MATCHING_POLICY 为 null，显式 deny 时为对应 policy id）。
- failure／无 decision 路径：`evaluateRoutePep` 的失败分支（principal 缺失、resource 无法解析、PDP 存储异常）均返回 `decision: null`，`registerRoutePep` 兜底 catch 也返回 `decision: null`，因此不写 Decision 行；本次新增测试覆盖 PDP 存储不可用（503）与未认证（401）两条路径均 0 Decision 行。
- denyRoute authz_log：`writeRouteAudit` 仍 try/catch 返回 false，`denyRoute` 仍先写 best-effort 拒绝审计再发送 403；dataScope 仍携带 reasonCode/diff/policyId/decisionId/grantId/revocationEpoch，现在 decisionId 对应已落库的 DENY Decision 行。
- recordRouteDecision 写失败 fail-closed：DENY 与 PERMIT 两条分支均在 catch 返回 503 `AUTHORIZATION_UNAVAILABLE`；新增测试覆盖非 Grant DENY 写失败 → 503 且未进入 denyRoute（auditRows=false 为 0）。
- 未发现策略、decisionId 生成（`dec_${randomUUID()}`）、DB schema、错误码、HTTP 语义、缓存、时序、Grant 逻辑变更。

## 3. 既有测试断言与新增覆盖

- 未被弱化：`route-pep.test.mjs` 中 PDP 存储不可用测试仍断言 0 Decision 行；`b-1` 从“0 Decision”改为“1 条 DENY Decision + enforced=true + grantId=null”，并保留拒绝审计断言；`p11` 从 1 条 PERMIT 改为 2 条（PERMIT + DENY），新增 DENY reasonCode/enforced/grantId=null 断言；`route-pep` 的 OBS-7 enforce DENY 从 0 改为 1 条 DENY Decision 断言。均为增强，无删除或放宽。
- 新增覆盖：非 Grant enforce DENY 落 Decision（route-pep roles.read / OBS-7 mkt.tenant.session.list / b-1 节点发现 / p11 human 列表），断言 subject/resource/action/effect/reasonCode、environment 字段及 grant 字段 null、requestId 与响应一致、dataScope.decisionId 对齐、handler 未执行；新增 failure/无 decision 不写行；新增非 Grant DENY Decision 写失败 503。
- 测试辅助函数 `decisionRows/auditRows/decisionEnvironment`（b-1、p11 为 `decisionCalls/auditCalls/decisionEnvironment`）在 base 已存在，本次仅用于新增断言。

## 4. 本地复跑（Node v24.19.0，工作目录 `.review-head/governance`）

- `git diff --check 12212f9...HEAD`：exit 0（无空白/冲突标记问题）。
- `node .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit`：exit 0。
- `node --import tsx --test <file>`（逐文件运行，均 exit 0）：

| 测试文件 | pass | fail |
|---|---|---|
| test/route-pep.test.mjs | 20 | 0 |
| test/b-1-node-session-discovery.test.mjs | 9 | 0 |
| test/p11-b-human-read.test.mjs | 12 | 0 |
| test/decision-cache.test.mjs | 10 | 0 |
| test/gapc-p0-05-grant-decisions-db.test.mjs | 6 | 0 |
| test/gapc-p0-06-assignment-grant-snapshot.test.mjs | 9 | 0 |
| test/gapc-p0-06-migrations.test.mjs | 3 | 0 |
| test/gapc-p0-07-b-session-decision.test.mjs | 11 | 0 |
| test/gapc-p0-07-c-grant-revocation.test.mjs | 7 | 0 |
| test/gapc-p0-07-run-revocation.test.mjs | 7 | 0 |
| test/p17-rit-pep.test.mjs | 15 | 0 |
| test/authz-decision-index.test.mjs | 4 | 0 |
| test/session-authz-decision.test.mjs | 11 | 0 |
| test/rs4-closure-pep-guards.test.mjs | 7 | 0 |
| test/p07-erp-mcp-decisions-db.test.mjs | 8 | 0 |

合计 15 个测试文件、139 tests pass、0 fail；另 `route-pep`/`b-1`/`p11` 为 PR 直接触及测试。
（说明：为满足测试运行器管道 spawn 子进程，shell 使用升级权限执行；`.review-head` 内未提交任何文件，本地 PR 分支 ref 仍为 4087637。）

## 5. GitHub CI 核对

- `gh pr view 174` 复核前后 headRefOid 均为 `4087637576436dcce1ecedf665eb532a2259d912`，`mergeable=MERGEABLE`、`mergeStateStatus=CLEAN`。
- `gh api repos/damutour0-spec/deepseek-harness/commits/4087637.../check-runs`：两条 `regression` 均 `conclusion=success`、`head_sha=4087637576436dcce1ecedf665eb532a2259d912`：
  - https://github.com/damutour0-spec/deepseek-harness/actions/runs/51733055230/job/159926303118（10m33s，pass）
  - https://github.com/damutour0-spec/deepseek-harness/actions/runs/51733152680/job/159926612653（10m9s，pass）

## 6. 观察（均非阻塞）

1. **Decision 写失败时无 authz_log 行**：非 Grant enforce DENY 在 `recordRouteDecision` 写失败时返回 503 并直接 return，早于 `denyRoute`，因此该次请求不会落 authz_log 拒绝审计（新增测试明确断言此点）。这是 PR body 声明的 DENY fail-closed 语义延伸（此前仅 Grant DENY 会尝试写 Decision），行为一致且 fail-closed，但意味着 Decision 审计存储故障时 DENY 请求的持久化证据只剩应用错误日志与 503 响应。
2. **`if (result.decision)` 依赖当前不变量**：代码假设 `result.failure` 与 `result.decision` 不会同时非空；当前 `evaluateRoutePep` 与兜底 catch 均保证失败时 `decision=null`。若未来引入 failure+decision 共存，`if (result.decision)` 会写入 Decision；可考虑写成 `if (!result.failure && result.decision)` 作为防御性加固（非当前缺陷）。
3. **测试断言文案/场景细节**：`route-pep.test.mjs` 对 NO_MATCHING_POLICY 场景循环断言 `policyId` 也为 null，文案写为“must be null for a non-Grant DENY”；该断言对当前场景正确，但显式 DB deny 的非 Grant enforce DENY 的 `policyId` 会是具体 policy id（非 null）。本次新增测试覆盖了 NO_MATCHING_POLICY 非 Grant DENY，未单独覆盖“有匹配策略的显式 DENY”走 enforce 落库（PDP 逻辑同一路径，风险低）。

## 7. 边界声明

- production / MARKET / 真实 LAB / 真实节点 / 真实引擎：**NOT RUN**。
- 本次仅为 A/C 只读代码复核与本地内存池/嵌入式 PostgreSQL（embedded-postgres 测试夹具）复跑；不构成 M4 PASS、生产验收或准入结论。
- 复核当时未修改 PR 分支、未 push、未由本复核执行合并、未发 GitHub 评论。
- 复核记录写完后核对：PR #174 已于 2026-12-25 06:53:36Z（14:53 CST）合并，merge commit `25375c6d5d345d696af9c78729819bcbf8476ea8`；`reviews` 与 `comments` 均为空。合并发生在本报告落盘之后，不改变上述只读结论。
