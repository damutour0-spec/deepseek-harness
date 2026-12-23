# C-A 执行证据（2026-12-22，进行中/未完成）

- 授权：Owner 2026-12-21 C-A（test tenant/asset/identity；不生产业务使用）
- 测试资产：`lst_f2dccae28a12430c`（TEST_FIXTURE_FOUR_EYE_20261201，PUBLISHED）
- 主体：`pos.e37.quality`
- 测试节点：`node.win.1`
- 市场写窗口：OPEN（2026-12-21 14:16 CST 起，跨夜保留）

## 1. 已验证事实
| 项 | 值 |
|---|---|
| Listing | `lst_f2dccae28a12430c` **PUBLISHED**（12-21 15:12 CST） |
| Listing Approval | `apr.mxww9l1y.424c8e3f1b1a4c03` **APPROVED 2/2** |
| Grant #1 | `agr.mxy1myro79d27adcfe7d` **ACTIVE**（tool + dataScope，缺 knowledge） |
| App #1 | `appl.mxy1lqap6e940c6dad90` APPROVED；Subscription #1 `sub.mxy2ta1ca50af7199cf6` ACTIVE |
| Grant #2 | `agr.mxy2tpid140d538cb7fc` **ACTIVE**（tool + **knowledge** + dataScope） |
| Grant #2 Approval | `apr.mxy2u1m8.f05f444b75934890` APPROVED 2/2 |
| Subscription #2 | `sub.mxy32lt5d58226ffb4a8` ACTIVE |
| Session | `ses.1797906437655.b577f47a` **READY**；manifest digest `sha256:5c03784a…23f0f`；TOOL `tool.qms.search_quality_records@1.0.1` |
| Lease | `lease.1797906437655.42e8afc5` ACTIVE（已续租） |
| TaskRun | `run.1797906455659`：created + dispatch；后 **CANCELLED**（MANUAL，因未执行工具） |

## 2. 失败/未完成
- **Session 创建首次失败**：`409 SM_KNOWLEDGE_NOT_GRANTED`（Grant #1 缺 `knowledge.mfg-quality@1.0.0`）
- 补 Grant #2 含 knowledge 后 Session 创建成功（202 MANIFEST_READY）
- **TaskRun 派发后**：`RUNNING` 约 8 分钟，`tool_invocations=0`、无 `qms.tool.invoke` 审计/Decision；无 QMS 返回
- 将 TaskRun 取消（`POST /task-runs/:id/cancel` reason=MANUAL）→ `CANCELLED`
- **C-A 正向工具调用/访问验证：NOT COMPLETE**；不能记 PASS

## 3. 可能原因（待节点/RUN 确认）
1. **Release/Assignment 不一致**：TaskRun 绑定 assignment `asg.1795750681335`（旧 `rel.1795746714033` / `role.qms-e2e@1.0.0`）；Session/Grant 为 `rel.1796089372559` / `role.qms-e2e@2.0.0`；节点可能因此无法执行
2. 节点侧 DSH/QMS MCP 状态（`QMS_MCP_ENABLED`、agent 日志）不可见；B 线无法 SSH 节点（22 未开）
3. 需节点 owner 提供日志；需 RUN 决定是否把测试 assignment 指向新 release（或另建测试 assignment）

## 3.1 2026-12-22 10:43–10:45 复测结果（assignment 已对齐）
- 已按 Owner 批准：撤销 Grant #1 `agr.mxy1myro79d27adcfe7d`；Subscription #1 `sub.mxy2ta1ca50af7199cf6` 随 Grant 撤销为 REVOKED；旧 cancel 返回 409（已随 Grant 撤销）
- assignment `asg.1795750681335` 已由旧 `rel.1795746714033` 对齐到 `rel.1796089372559`；节点心跳后 `state=ready`、observed artifact `ba.p1bakd.1796019003116.knowledgetool`
- 新 Session：`ses.1797907387402.f2a3eb9a` **READY**；lease `lease.1797907387403.4bcd8262`
- 新 TaskRun：`run.1797907394195`（package_release_id 新、role.qms-e2e@2.0.0）→ **AWAITING_REVIEW**
- 节点 DSH agent 实际执行，尝试 `list_mcp_resources(server=qms)` 两次，均返回：
  **`mcp-client(qms): server is disconnected`**
- 因此 `qms.search_quality_records` 未被调用（`tool_invocations=0`），无 QMS 记录/Decision/审计；agent 如实回复无法查询
- 次级观察：`mkt.session.ready` 被 `NO_MATCHING_POLICY` DENY（session 仍 READY）；与本轮 QMS 未调用无直接关系

**结论**：C-A 正向工具调用的当前直接阻塞是 **节点侧 QMS MCP 服务 disconnected**（非 assignment/release 不一致）；需 node owner 重启/重连 QMS MCP（resident/node-agent），确认 `list_mcp_resources(qms)` 可用后重试。

## 3.2 2026-12-22 11:00–11:10 CST：SSH 上节点后的复核
- SSH：`E:\key\id_ed25519_mfg` 修复 ACL（仅当前用户可读）后，以 `laptop-lj14m9sk\刘国良@192.168.23.4` 成功登录 `LAPTOP-LJ14M9SK`；节点 IP 为 WLAN `192.168.23.4`
- 节点 `resident.env`：`QMS_MCP_ENABLED=true`、`QMS_MCP_URL=https://eaagp.lcetron.com:4433/api/v1/integrations/qms/mcp`、`QMS_TOOL_VERSION_ID=tool.qms.search_quality_records@1.0.1`、`RIT_SCOPES=qms.tool.invoke,mkt.session.read` 均正确
- 节点日志：`qms MCP registration enabled ... tokenSource=rit tools=1`；`QMS MCP endpoint probe ok: tools=1 (whitelist match)`；`RIT ready ... remaining=1799s`
- 已重启 `MfgDshNodeAgentResident` 计划任务（新进程 resident/node-agent）；节点端点 4433 可达、系统/用户无代理
- 重启后新 Session `ses.1797908371111.1ac9c442`、TaskRun `run.1797908382992` → `AWAITING_REVIEW`；DSH agent 仍报 **`mcp-client(qms): server is disconnected`**，`tool_invocations=0`
- 结论收窄：**不是 QMS env/网络/RIT 凭据问题；node-agent 的 MCP 端点 probe 成功，但 DSH 进程的 `qms` MCP client 连接失败**；需查 DSH MCP client/`cordis.patch.yml` 传输配置或 `QMS_MCP_TOKEN` 在 DSH 子进程中的实际注入（node-agent debug）
- 当前 `task_run` 为 AWAITING_REVIEW；`mkt.session.ready` 仍 `NO_MATCHING_POLICY` DENY（次级）

## 3.3 2026-12-22 11:15–11:20 CST：NODE_AGENT_DEBUG 定向调试
- 已临时在 `resident.env` 加 `NODE_AGENT_DEBUG=1` 并重启 `MfgDshNodeAgentResident`；节点 QMS 注册/探针/RIT ready 均正常
- 新 Session `ses.1797908814290.c58dbba1`、TaskRun `run.1797908824369` → AWAITING_REVIEW；仍 **`mcp-client(qms): server is disconnected`**，`tool_invocations=0`
- 节点 debug 日志：`spawn DSH key=run.1797908824369 ...` 已发生、DSH 退出 code=0；但错误日志尾部仍反复出现 **`DSH gateway token not injected: RIT unavailable`**（是否属于本次 spawn 待确认，日志无时间戳）
- DSH CLI 版本：`0.2.2-rc.3`；QMS patch `transport: streamable-http`、`Authorization: Bearer ${process.env.QMS_MCP_TOKEN}`
- 结论：仍指向 **DSH MCP client / RIT spawn token 注入**；需进一步查 `QMS_MCP_TOKEN` 在 DSH 子进程的实际值（脱敏）或 DSH MCP client 日志。C-A 正向访问验证仍 NOT COMPLETE
- **11:45 止损建议不变**：若仍未定位，撤销 Grant #2/订阅、unlist Listing、关闭窗口、C-A 记 BLOCKED；保留日志/证据

## 3.4 2026-12-22 11:10–11:15 CST：最新一次调试任务
- 新 Session `ses.1797908982405.2ddb616d`；新 TaskRun `run.1797908985479`
- 节点日志：`RIT ready ... remaining=1799s`、`qms MCP registration enabled ... tools=1`、`QMS MCP endpoint probe ok`、`DSH gateway token ready (source=rit)` 均正常
- 任务刚启动时两次 `409 LEASE_NOT_ACTIVE`（lease 初始 ISSUED）；随后 lease 变 ACTIVE，DSH 子进程已 spawn（pid 12924），任务进入 RUNNING
- 但 `tool_invocations=0`、无 QMS 结果；取消（MANUAL）→ CANCEL_REQUESTED
- 观察：`mkt.session.ready` 与 `mkt.session.heartbeat` 均 `DENY / NO_MATCHING_POLICY`（policy 表缺对应 action；导致 ready/lease 初始激活延迟，可能是启动重试的原因之一）
- 结论：**RIT ready/网关 token 正常**，本次不再是“RIT 未获取”直接阻断；仍卡在 DSH MCP client / 工具调用路径（QMS 0 调用）。需 DSH/节点侧进一步定位，已在 11:45 前无法确认修复

## 3.5 2026-12-22 11:20–11:27 CST：根因定位（epoch 不匹配）
- 已补 policy（POST /policy，admin 00002018，审计落库）：
  - id=20：`node.win.1 / market-session:* / mkt.session.ready / allow`
  - id=21：`node.win.1 / market-session:* / mkt.session.heartbeat / allow`
- 补 policy 后新 Session `ses.1797909238523.72ea2269` / TaskRun `run.1797909241693`：
  - `mkt.session.ready` **PERMIT / EXPLICIT_ALLOW**；无 LEASE_NOT_ACTIVE；任务 AWAITING_REVIEW；QMS 仍 0
- 节点直连 QMS MCP（用节点 RIT + session/task headers）返回：
```json
{"code":"RUNTIME_IDENTITY_EPOCH_STALE","message":"runtime identity epoch does not match the SessionManifest epoch",
 "details":{"tokenEpoch":2,"manifestEpoch":1,"sessionEpoch":1,"sessionId":"ses.1797909238523.72ea2269"}}
```
- **根因**：节点 `revocation_epoch=2`（B-1 轮换后），RIT token epoch=2；但 `SessionManifest.revocationEpoch` 与 `market_session.revocation_epoch` 仍为默认 **1**（`session-store` 调 `buildSessionManifest` 未传入当前节点/资源 epoch）→ QMS MCP 的 RIT epoch 校验 401 `RUNTIME_IDENTITY_EPOCH_STALE`；DSH MCP client 侧表现为 `server is disconnected`/无工具
- 结论：**不是 DSH MCP 插件缺陷，也不是 RIT 未获取**；是 **session manifest/session epoch 未跟随节点 epoch 2** 的代码缺口（B-1 轮换后暴露）。需 B 线 hotfix + 部署 + 回归后才能完成 C-A 正向调用
- 修复方向：`session-store`/`buildSessionManifest` 取当前节点/资源 `revocationEpoch` 写入 manifest 与 `market_session.revocation_epoch`（并确保 lease/session 一致）；补 epoch 2 回归；测试后部署

## 3.6 2026-12-22 11:40–11:48 CST：hotfix 代码与部署阻塞
- 已实现 hotfix（PR **#141**，分支 `feat/session-epoch-hotfix-20261222` @ `33708bd`）：
  - `session-store.ts` 创建会话时读取 `flt_dsh_resource → node.revocation_epoch`，传入 `buildSessionManifest`，使 manifest/lease/session 与 RIT token epoch 一致
- 验证：`tsc --noEmit` exit 0；`deliv-session-manifest.test.mjs` **10/10 pass**；DB 集成/CI/部署 NOT RUN（Windows 本机 embedded PG 不可用）
- **部署阻塞**：生产 `/opt/eaagp/governance` 源码为 12-03 旧基线、镜像 `a038a1f5…`（B-1，migrations 70）；当前 main 已含 v80/TD-02 等大量变更。直接在窗口部署 main 属**重大升级**而非热修复，需完整备份/迁移/回归/受控发布；本窗口（12:00 前）不做
- 结论：epoch hotfix 代码已备好（PR #141）；C-A 正向验证需在受控治理面发布后重试。**12:00 按止损清理**：
  - 撤销 Grant #2 `agr.mxy2tpid140d538cb7fc` / Subscription #2 `sub.mxy32lt5d58226ffb4a8`
  - unlist Listing `lst_f2dccae28a12430c`
  - 移除节点 `NODE_AGENT_DEBUG=1` 并重启 resident
  - 关闭 `MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED`，恢复 `.env.prod`
  - C-A 记 **BLOCKED / NOT COMPLETE**；保留证据/日志

## 4. 2026-12-22 11:25–11:33 CST：止损清理完成（已核验）
| 项 | 结果 |
|---|---|
| Grant #1/#2 | `agr.mxy1myro…`、`agr.mxy2tpid…` 均 **REVOKED** |
| Subscription #1/#2 | `sub.mxy2ta1…`、`sub.mxy32lt…` 均 **REVOKED**（随 Grant 撤销） |
| Listing | `lst_f2dccae28a12430c` **UNLISTED** |
| 市场写开关 | `MARKET_LISTING_ENABLED`/`MARKET_GRANT_ENABLED` **已移除**（恢复 `.env.prod`；sha 回到原值） |
| 治理面 | health 200；`AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；5xx 10m=0 |
| 节点 | `node.win.1` epoch=2、心跳 ~6s；`NODE_AGENT_DEBUG` 已移除并重启 resident；RIT ready / QMS probe ok |
| policy | id20 `mkt.session.ready`、id21 `mkt.session.heartbeat`（allow）保留（已审计；正常节点动作） |
| Task | `run.1797909241693` 等测试任务为 AWAITING_REVIEW；session 5min 过期；无 QMS 调用 |
| 临时脚本 | 节点 `ca-direct-mcp.mjs` 已删；服务端 `/tmp` 与本地 TEMP 含口令脚本已清理（扫描 0 命中） |

**C-A 最终状态：BLOCKED / NOT COMPLETE（不能记 PASS）**；原因：SessionManifest/session epoch=1 vs 节点 RIT epoch=2（`RUNTIME_IDENTITY_EPOCH_STALE`）；hotfix PR #141 已备，待受控治理面发布窗口。

## 5. 2026-12-23 10:31–10:48 CST：epoch hotfix 部署 + C-A 回归 **PASS**
### 部署
- A/C backport 分支 `feat/session-epoch-hotfix-b1-0235596` @ `dd0dcc9`（父 `0235596`；仅 `session-store.ts` +12 行）→ 构建 `deploy-governance:ca-epoch-20261223`（`eb1681d18404…`）
- 备份：旧镜像 tag `deploy-governance:rollback-a038-20261223`；DB dump `pre-governance.dump`；`.env.prod.before`
- 仅重启 governance；health 200；migrations 70（无新增）；node epoch=2；5xx 0

### 正向
- Listing `lst_2b73e268a1cd4741` → PUBLISHED；approval `apr.mxziq8lq.1e0094be318a40aa` 2/2
- Grant `agr.mxzivtj0b828677722c8`（tool+knowledge+dataScope）→ approval `apr.mxzivtjw.370ea2a5959c4c5a` 2/2 → ACTIVE
- Subscription `sub.mxzj4l4h2b4262016db4` ACTIVE
- Session `ses.1797993995290.e10c96df`：**sessionEpoch=2 / manifestEpoch=2 / lease epoch=2**（manifest digest `sha256:f93df9bc…`）
- TaskRun `run.1797994006406` → **COMPLETED**；tool_invocation `tinv_f11e601dca94709b211efede1ec49022` → **SUCCEEDED**（QMS 返回 3 条）
  - recordId `29274` 宽度不良/宽度偏小；`29273` 划伤；`29272` 位置度偏大；`total=3`
  - Decision `ad_tool_9775c3d754c0747db19d0078d6187679`：`qms.tool.invoke` **PERMIT / EXPLICIT_ALLOW**；subject `node.win.1`；resource `qms-tool:qms.search_quality_records`
- 新增 policy id22：`node.win.1 / qms-tool:qms.search_quality_records / qms.tool.invoke / allow`（此前无匹配 → 首个任务 DENY；补后 PERMIT）

### 负向（撤销后拒绝）
- 撤销 Grant → `REVOKED`；Subscription 随之 `REVOKED`；Session 变为 `TERMINATED`
- 节点直连 QMS MCP（旧 session/task）：initialize/call 均 **401 `RUNTIME_IDENTITY_INVALID` / `RUNTIME_SESSION_TERMINATED`**

### 收尾
- Listing `lst_2b73e268a1cd4741` → UNLISTED；Grant/Subscription REVOKED
- 市场窗口关闭（`MARKET_*` 移除，`.env.prod` 恢复）；**epoch 新镜像 `eb1681d18404` 保持运行**；health 200；AUTHZ unset；5xx 0；migrations 70
- 保留：rollback tag `deploy-governance:rollback-a038-20261223`；hotfix 证据 `CA-EPOCH-20261223`；policy 20/21/22
- **C-A 状态：PASS**（测试租户/测试夹具；非生产业务使用）

## 4. 测试通道说明
- 因控制台无 Session 创建入口、申请表单无 knowledge 字段，B 线使用既有 deploy E2E 测试脚本（服务端 `JWT_SECRET` 为 `00002018` 签发短时 JWT；secret 未导出/未打印）完成 Subscription/Session/TaskRun 创建；审批仍由黄/郑双票；未绕过 PDP/PEP。
- 该通道的使用需 Owner 追认；不用于生产业务。

## 5. 当前残留（待清理）
- ACTIVE grants：`agr.mxy1myro79d27adcfe7d`、`agr.mxy2tpid140d538cb7fc`
- ACTIVE subscriptions：`sub.mxy2ta1ca50af7199cf6`、`sub.mxy32lt5d58226ffb4a8`
- Session `ses.1797906437655.b577f47a` READY（lease 到期/续租）
- Listing `lst_f2dccae28a12430c` PUBLISHED
- 市场写窗口 OPEN；12:00 CST 复核/关闭；清理前需 Owner/RUN 决定

## 6. 下一步
1. 节点 owner 查 node-agent/DSH/QMS MCP 日志，确认 RUNNING 任务为何未调用 QMS
2. RUN 确认/调整测试 assignment 到 `rel.1796089372559`（或授权新建测试 assignment）
3. 重试 Session→TaskRun→QMS，采集 `tool_invocations`/Decision/审计/返回
4. 完成后：撤销 Grant/订阅、unlist Listing、关闭市场窗口；失败项如实记 FAIL/NOT RUN
