# q3-non-grantee-position：基线对照

结论：这个缺口在 PR-B 之前就存在。PR-B #151 没有引入它。

## 同一探针

基线是 `af8459b`（Merge PR #147，P0-07 RUN 已合入，不含 PR-B 的 `session-grant-decision.ts`）。认证 `AUTH_DISABLED=false`。QMS 走该树的 `buildGovernanceApp`。库是一次性 Docker PostgreSQL 18.7。Grant 岗位是 `pos.only-grantee`，调用者是同租户节点 `node-nopolicy`，它自己有 `qms.tool.invoke` allow policy，会话资源登记在 `node-a`。

结果与 `fb8c226` 上的观察相同：HTTP 200，`isError=false`，工具被执行。Decision `ad_tool_bcc81cd4ed6c174dc5c51d930ae77f8a` 为 PERMIT，reason `EXPLICIT_ALLOW`，policyId `policy:2`，grant `agr.lab.nongrantee`，epoch 1，grant status ACTIVE。会话保持 READY。

## 为什么不是 PR-B 引入的

`af8459b..fb8c226` 中，`pdp.ts`、`grant-authority.ts`、`tools/tool-invocation.ts` 没有差异。`qms-mcp-server.ts` 的差异只在 `effect !== PERMIT` 时调用 STOP hook。这条探针走的是 PERMIT，不会进入该 hook。`route-security.ts` 只登记 Grant 的 HTTP 路由，不比较 Grant 主体。

Grant 权威判定来自 P0-05 `6c3b955`。`evaluateGrantAuthority` 只看租户、状态、撤权、过期和生效时间。它不接收、也不比较 `subject_type`、`subject_id`、`subject_digest` 或 `subject_json.orgPositionIds`。`evaluateToolDecision` 用调用节点构造 principal（`runtime:node:<id>`），再按该节点的 policy 行做 allow/deny。QMS 在此之前只检查会话上的工具能力版本和 dataScopes。

会话创建路径 `session-store.ts` 会拒绝不在 Grant 岗位集合里的 `orgPositionId`（`SES_POSITION_NOT_IN_GRANT`）。本探针是直接写入会话行，所以没有走过创建校验。工具门随后也没有补上这道校验。RIT 绑定只核对 token 的 `resourceId` 与会话资源相同，不要求 token 的 node 等于资源登记的 node，也不读 Grant 岗位。

## 最小修复建议（未改代码）

把主体约束放进 `evaluateGrantAuthority`，让 QMS、ERP 和其它带 `grantId` 的 PDP 调用共用。调用方传入会话的 `orgPositionId`，以及资源登记的 node。任一不满足就 fail-closed：新写一条 DENY Decision，reason 用新的 `GRANT_SUBJECT_MISMATCH`，policy 用 DENY_ONLY 目录项，不执行工具，不把会话打成 TERMINATED。已有 STOP 撤权路径保持不变。

只改 `qms-mcp-server.ts` 可以挡住这条 QMS 探针，但 ERP 和 `fleet-v1.ts` 的同一函数仍会放行。那不是完整修复。

需要补的测试：

- 本探针：有 allow policy 的其它节点调用岗位不匹配的 Grant 会话，期望 DENY、保留 Decision、无成功 tool invocation、会话仍为 READY。
- 正例：资源所属节点，且会话岗位属于 Grant 岗位集合，仍然 PERMIT。
- 回归：Grant REVOKED 仍走现有 STOP，不因新的主体 DENY 漏掉终止。

现有 `gapc-p0-07-b-session-decision.test.mjs` 的 11 项不含这条探针。不构成 M3 或生产准入。
