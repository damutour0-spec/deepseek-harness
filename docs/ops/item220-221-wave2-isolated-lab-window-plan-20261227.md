# 波次2隔离 LAB 窗口方案（item 220 + D1；NOT RUN）

- 授权边界：Owner **2026-12-27 18:10 CST** item **222** event **e3240** 只批准波次1离线准备。item **220** 的 runtimeActor 复验与 item **221** 批①的 D1 并入本窗口方案。新窗口与新 E-00 须待本离线 PR 经 A/C PASS 后，由决策助理提请 Owner **另行书面授权**。本轮**不启动**容器，不构建远端冻结，不执行矩阵。
- 基线：`4c46b0ff410e92254201a975cd42f9afff9176ca`，含 PR #170 / #172 / #174 / #180。窗口镜像是按 `docs/ops/item224-governance-image-offline-build-plan-20261227.md` 将来构建的新镜像。生产镜像 `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` 不替换。历史 05e 在 830ec81c 上的 13 项 PASS WO 仍只属于 `evidence-20261228-05e-window`，不改写成新镜像结果。
- 不称 item 220、221、182、117 已完成，不称全量验证，不称 M4 PASS，不称准入。真实引擎 E-05..E-09 / E-01 继续 NOT RUN。
- 登记：item 222 event e3240；item 220；item 221。新窗口在另行书面授权之前不启动。

## 1. E-00 草案与归档

新 E-00 标识 `E-00-WAVE2-ITEM220-D1`，状态 `PENDING_OWNER_AUTHORIZATION`。它还没有窗口时间、没有镜像 id、没有 Owner 执行授权。

归档只用新目录 `evidence-wave2-item220-d1-YYYYMMDD`。禁止写入或覆盖 `evidence-20261226`、`evidence-20261227`、`evidence-20261228`、`evidence-20261228-05d`、`evidence-20261228-05d-r2`、`evidence-20261228-05d-window`、`evidence-20261228-05e`、`evidence-20261228-05e-window`、`evidence-d1d5-fixes-20261227`、`phase2a-20261227`、`phase2b-20261227`。清理只允许 realpath 精确删除当次 RUN_DIR，禁止 `rm -rf /tmp/eaagp-lab182*`。

既有 13 项可执行矩阵保留，断言不弱化：`P0-lab-stack-isolation`、`P1-rit-mtls-node`、`P2-qms-real-read`、`P3-erp-real-read`、`P4-erp-not-found`、`N1-cross-tenant`、`N2-no-policy`、`N3-non-grant-position`、`N4-grant-revoked-stop`、`N5-grant-expired-stop`、`N6-old-rit-epoch-replay`、`N7-erp-write-failclosed`、`N9-lease-vs-decision`。它们在新窗口里对新镜像重跑，在本 PR 仍是 NOT RUN。旧封存里的 NOT RUN 历史事实不改。

## 2. item 220 runtimeActor 六字段

六字段为 `runtimeIdentity`、`tenantId`、`sessionId`、`taskId`、`grantId`、`delegatedBy`。比较对象是服务端派生值，不接受请求体自报。

| Case | 通过 | 拒绝 |
|---|---|---|
| `P2-qms-runtimeActor-six-fields` | QMS `qms.tool.invoke` 的 PERMIT 行带齐六字段；`runtimeIdentity` / `tenantId` / `sessionId` / `grantId` 非空且等于服务端派生值；`taskId` 与 `delegatedBy` 键存在并等于派生值（派生为 null 时必须是 null） | 缺行、缺键、空身份、空租户、空 session、空 grant、任一字段错值 |
| `ERP-write-gate-runtimeActor-six-fields` | `erp.update_work_order_status` 决策为 DENY，六字段同上；`succeededWriteCount=0`；`sshInvoked=false`；工单状态不变 | 出现 PERMIT、写成功、调用 ssh-program、工单变化、六字段缺失或错值 |

N7 仍要求写允许策略为 0、写 PERMIT 为 0、写审计成功为 0、无 `erp-ssh.json`、无 `ERP_SSH_*`。新写门 case 是额外的 fail-closed 记录，不把写工具变成允许调用。

## 3. D1

### N8 503 / 502

未做故障注入时裁决是 NOT RUN，源码映射不能当 PASS。注入后 TaskRun 不得被改写。Owner 2026-12-28 07:48 CST（item 234 event e3456，选项 A；并参照 item 229 e3362）确认本轮 B-3 实测范围为 **13 项可执行矩阵 + item 220（P2 QMS / ERP write-gate runtimeActor 六字段）+ D1 真实接入 N8-503、N8-502、N9**：

| Case | 期望 |
|---|---|
| `N8-503-run-grant-store` | HTTP 503 `AUTHORIZATION_DECISION_UNAVAILABLE`，detail `reason=GRANT_STORE_UNAVAILABLE`；捕获真实 QMS STOP DENY 时使用隔离 LAB `market_session` 会话级可逆 stop-defer CHECK `wave2_defer_stop_consume`（仅白名单 3 个夹具会话：`wave2-b3-d1-n8-session`、`wave2-b3-d1-n502-session`、`wave2-b3-d1-n502c-session`，防止 QMS grant-stop hook 在同一次调用事务里提前消费，hook cleanly rollback 使 session 保持 READY、`market_lease` 保持 ACTIVE、`task_run` 保持 RUNNING 直至显式 `authorization-decision` POST；finally 必 drop 并校验前后 snapshot/约束/行数；`market_lease` 未改名/未隐藏），随后隔离 LAB `mfg` owner-safe 可逆表重命名（`market_grant__wave2_n8_fault`），finally 必恢复并校验前后快照/目录/ACL，非 proxy/mock |
| `N8-503-b-grant-store` | HTTP 503 `AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`，detail `reason=GRANT_STORE_UNAVAILABLE`；同上 stop-defer CHECK `wave2_defer_stop_consume` 独立捕获真实 STOP DENY（子用例间精确 scoped 清理自身历史决策，不删 N7/runner/其他夹具）+ 隔离 LAB `mfg` owner-safe 可逆表重命名（`market_grant__wave2_n8_fault`），finally 必恢复并校验前后快照/目录/ACL，非 proxy/mock |
| `N8-503-b-decision-store` | HTTP 503 `AUTHORIZATION_DECISION_UNAVAILABLE`，detail `reason=DECISION_STORE_UNAVAILABLE`；同上 stop-defer CHECK `wave2_defer_stop_consume` 独立捕获真实 STOP DENY + 隔离 LAB `mfg` owner-safe 可逆表重命名（`authorization_decisions__wave2_n8_fault`），finally 必恢复并校验前后快照/目录/ACL，非 proxy/mock |
| `N8-502-b-run-helper` | 已按 item 229 e3362 与 item 234 e3456 移出 NOT RUN 白名单；真实治理 502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`，`retryable=true`。捕获真实 STOP DENY 时对隔离 LAB `market_session` 临时施加会话级 stop-defer CHECK `wave2_defer_stop_consume`（`session_id <> 目标 OR status <> 'TERMINATED'`，仅白名单 `wave2-b3-d1-n8-session`/`wave2-b3-d1-n502-session`/`wave2-b3-d1-n502c-session`，防止 QMS grant-stop hook 同调用提前消费，hook cleanly rollback 后 session 保持 READY、`market_lease` 保持 ACTIVE 直至显式 POST；finally 必 drop 并核对前后 snapshot/约束/行数；**`market_lease` 未改名/未隐藏**；历史提案中 capture 期间临时隐藏/改名 `market_lease` 的方案已标记 **superseded / 历史方案**，最终实现改为 stop-defer CHECK，A/C 已结合最终代码与宿主真实 PASS 证据复核接受为 owner-safe 可逆等价并同步 Owner/DA 知悉，如 Owner/DA 有异议按决策流程处理）。真实 502 故障是隔离 LAB 可逆 `task_run` CHECK `wave2_n8502_block_termination`（仅作用于 `wave2-b3-d1-n502-task`，触发同进程 `in_process_helper` `runSubmitter` 失败），对照夹具 `wave2-b3-d1-n502c` 走同一 stop-defer 捕获且无 `task_run` CHECK 时返回 200 正常消费终止，审计 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED` 恰好一条、outbox `market.session.terminated.v1` 恰好一条，去掉 CHECK 后同一 `decisionId` 重试返回 200 并使 `task_run` 进入 `TERMINATION_REQUESTED`；不能真实触发则立即停止上报，绝不用 proxy/mock 冒充 |

### N6

`N6-old-rit-epoch-replay` 保持原断言。以下两项连同 `DSH-full-task` 共精确 3 项，经 Owner 2026-12-28 07:48 CST（item 234 event e3456，选项 A）书面定案为本轮 B-3 的 Owner-accepted NOT RUN 白名单项（均 `verdict=NOT RUN`、`ownerAccepted=true`、`passForbidden=true`，绝不计 PASS、留 item 221、不称 D1 全部完成）：

- `N6-node-cached-old-allow-replay`：Owner-accepted NOT RUN（`nodeAgentCache=false`，留 item 221）。目标验收：节点持有缓存旧 ALLOW 且没有新 Decision 时，重放不得执行，成功计数不增加，不新建 Decision。
- `N6-old-epoch-decision-409`：Owner 2026-12-28 07:48 CST（item 234 event e3456，选项 A）追加为 Owner-accepted NOT RUN（`injected=false`、`execution=NOT_RUN`、`blockedByFrozenProduct=true`，留 item 221；冻结源码 `fleet-v1.ts:1419-1440`、`task-run-revocation.ts:360-395`、`qms-mcp-server.ts:479-492`、`grant.ts:1329-1331` 无法合法复现 409，禁止直插决策或伪造 409）。目标契约（留 item 221）：旧 epoch Decision 返回 HTTP 409，码为 `AUTHORIZATION_DECISION_EPOCH_STALE` 或 `AUTHORIZATION_DECISION_EPOCH_MISMATCH`，旧 PERMIT 保留，TaskRun 不变。

### N9

`N9-lease-vs-decision` 保持「有 Lease 无新 Decision 不执行」。新增故障注入，且授权链必须已经通过；授权没通过不能拿来充当 lease 故障 PASS。

- `N9-lease-expiry-while-authorized`：`LEASE_EXPIRED`，终态不是 COMPLETED。
- `N9-lease-stale-generation-while-authorized`：`LEASE_GENERATION_STALE`，终态不是 COMPLETED。

### 完整 DSH task

LAB 配置 `SESSION_RESOURCE_ID`，值与 `RIT_RESOURCE_ID` 以及隔离库 `flt_dsh_resource.resource_id` 相同。同时提供 LAB 自己的 session trusted keys 与 release trusted keys，路径用占位符，不写真实 secret。

安全不弱化：

- `REQUIRE_RELEASE_SIGNATURE` 保持开启。禁止 `REQUIRE_RELEASE_SIGNATURE=false`。
- manifest audience 保持校验。禁止用跳过 audience 的开关换通过。
- `SESSION_RESOURCE_ID` 缺省时，lease 发现必须继续 fail-closed（`SESSION_RESOURCE_ID is required`）。这是配置项，不是放宽。
- release signature 缺失时，收敛继续失败并 `acceptNewTasks=false`。波次2用可信 LAB 签名发布物消除 drift，不关闭签名要求。
- runner 期间心跳 `EPOCH_STALE`（05e 观察：撤销/epoch 变化后旧 token 401）继续按 epoch 门失败关闭。不关闭 epoch 检查。

`DSH-full-task` 在配置未就绪或未执行时是 NOT RUN。只有 audience 已校验、release 签名已验证、epoch 检查仍开启、并且任务真正完成时，执行证据才能是 PASS。本 PR 没有这种证据。

模板：`.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/node-agent.config.env.example`。

## 4. 排除

- D3 字面 ToolGrant 保持剥离，暂不立项。`NOTRUN-literal-toolgrant` 不进入波次2执行集。把它标成 PASS 是 FAIL。
- D2 真实引擎 RAGFlow / ContextForge，以及 E-05..E-09 / E-01，凭据驱动 NOT RUN。本 PR 不执行，不得写成通过。
- 旧 PR #24、PR #25、PR #35 由 A/C 关闭。本方案不动它们。
- 方向 C / item 71 不在本 PR。

## 5. 机器可读记录

```json
{
  "schema": "wave2-offline-lab-window-plan-20261227",
  "windowStarted": false,
  "e00": "PENDING_OWNER_AUTHORIZATION",
  "archiveDirPattern": "evidence-wave2-item220-d1-YYYYMMDD",
  "d3ToolGrant": "EXCLUDED",
  "d2Engines": "NOT_RUN",
  "requireReleaseSignature": "must-stay-enabled",
  "audienceCheck": "must-stay-enforced",
  "base": "4c46b0ff410e92254201a975cd42f9afff9176ca",
  "replacesProductionImage830ec81c": false,
  "productionWrite": false,
  "remoteLab": false
}
```

离线检查：`node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/check-wave2-offline-plan.mjs`。该脚本拒绝 `--build`、`--push`、`--up`，并且不调用 Docker。
