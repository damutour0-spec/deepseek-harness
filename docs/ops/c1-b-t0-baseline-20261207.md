# C1 授权 B — T0 基线采集（2026-12-07）

- 采集人：Ops Agent（只读）
- 采集时刻：T0 = **2026-12-07T10:35:13+08:00 / 02:35:13Z**（补充批次 10:38:48+08）
- 采集对象：治理面 `10.0.6.185`（`deploy-governance-1`、`deploy-postgres-1`，库 `mfg_governance`）
- 观测窗口（24h 基线）：`2026-12-06T02:35:13Z → 2026-12-07T02:35:13Z`
- 边界：**未切 `enforce`、未改 `.env.prod`/compose/`MARKET_*`、未写业务库**；仅 SELECT 与读取容器日志
- 指标口径：[C1 授权 B：24h Shadow 观测指标与 Enforce 签核清单](c1-b-shadow-observation-signoff.md)
- 证据包：服务器 `/opt/eaagp/evidence/c1-b-shadow/T0-20261207/`（含 `SHA256SUMS`）

## 0. 结论摘要

| 项 | 结论 |
|---|---|
| 运行身份模式 | `RUNTIME_IDENTITY_MODE` **未设** → 有效 **shadow**（符合预期） |
| 部署一致性 | 镜像/容器/healthz/迁移/工件 digest 全部一致，无漂移 |
| A 类（节点可用性） | **不通过**：24h 窗口内节点离线 22.77h（P0-1） |
| B 类（shadow 差异） | 1 条待定性：`mkt.session.list` 289 条 DENY 但 HTTP 200（B-1，长期存在，非 T0 回归） |
| C 类（请求质量） | **无法测量（N/A）**：窗口内 0 次业务工具调用、0 个会话、0 次 `/runtime/resolve` |
| D 类（数据完整性） | 通过：0 条 5xx、0 条 401/403、`runtime_audit_event` 无缺口（在线段内）、digest 一致 |
| 是否有 P0 异常 | **有 1 项**：24h 基线不连续，当前 T0 不能作为 enforce 判据起点 |

**结论：T0 基线已归档，但“24h 连续观测”尚未真正开始。** 节点直到 `2026-12-07T01:22:10Z` 才恢复心跳，窗口内仅 1.23h 有效数据。建议以节点在线后的新时刻重新起算观测窗口（见 §8），不要用本快照签核 A/C 类指标。

## 1. 运行身份与部署基线

| 项 | 值 | 来源 |
|---|---|---|
| `RUNTIME_IDENTITY_MODE`（`.env.prod`） | 未设（`grep -c '^RUNTIME_IDENTITY_MODE='` = **0**） | `meta/identity.txt` |
| `RUNTIME_IDENTITY_MODE`（容器 env） | `<unset>` | `docker exec … env` |
| 生效模式 | **shadow**（代码默认：`governance/src/runtime-identity/pep.ts:65`，非法值也回落 shadow） | 源码 |
| `AUTHZ_PEP_MODE` | 未设 → 有效 **shadow**（`governance/src/pep.ts:74`）；`AUTHZ_PEP_ENFORCE_ROUTES` 未设 | 容器 env / 源码 |
| `.env.prod` sha256 | `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` | `sha256sum` |
| `.env.prod` 元数据 | `2026-12-04 12:01:54 +08`，`-rw-------`（600），2885 B | `stat` |
| 镜像 id | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` | `docker inspect` |
| 镜像 repo digest | `deploy-governance@sha256:055be0b3…`（同上，一致） | `docker image inspect` |
| 镜像构建时间 | `2026-12-04T01:51:04+08:00` | 同上 |
| 容器状态 | `running`，启动 `2026-12-04T04:02:04Z`，**重启 0 次** | `docker inspect` |
| healthz | `HTTP 200`，`{"status":"ok"}`，5.1 ms | `curl :8080/healthz` |
| 迁移 | **70** 条；最新 `migration-v64-p1-tenant-config.sql` @ `2026-12-02T05:59:46Z` | `schema_migrations` |
| 运行身份密钥 | `RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem`（值不回显） | 容器 env |

> 说明：`.env.prod` 的 mtime（12-04 12:01）晚于镜像构建（12-04 01:51），但镜像自 12-04T04:02Z 起未重启、sha 当前值稳定；本任务只记录，不追溯该次变更。

## 2. 节点与运行时实例

| 表 | 记录 | 观察值 |
|---|---|---|
| `node` | `node.win.1` | `status=registered`、`enrollment_status=enrolled`、`last_seen=2026-12-07T02:35:26Z`、`revocation_epoch=1`、`tenant_id=tenant-a` |
| `node.capabilities` | — | `["knowledge.reference.v1","ontology.artifact.v1"]` |
| `runtime_instance` | `dsh.win.1` | `node_id=node.win.1`、`runtime_type=dsh`、`runtime_version=0.2.2-rc.1`、`status=ready`、`accept_new_tasks=true` |
| | `last_heartbeat` | `2026-12-07T02:35:26Z`（随采集推移，与 `node.last_seen` 同秒） |
| | `observed_digest` | `sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c` |
| | `observed_artifact_id` | `ba.1795746714004` |
| | `desired_release_id` | `NULL`（未下发 desired release，服务端 drift 计算为空） |
| 另一实例 | `dsh-ui-verify-01` | `status=building`、无心跳（历史 UI 验证残留，未参与 C1） |

**工件 digest 一致性（D 类）**：`runtime_instance.observed_digest` = `build_artifact.ba.1795746714004.content_digest` = `package_release(artifact_id=ba.1795746714004).content_digest`，两条 join 均为 `t`（`sql/T0-queries-2.txt` S9）。

## 3. 心跳与 RIT

### 3.1 心跳连续性（A 类，P0）

| 指标 | 值 |
|---|---|
| 24h 内 `runtime.node.heartbeat` 事件 | **437**（`runtime.instance.heartbeat` 437，一一对应） |
| 在线段首/末 | `2026-12-07T01:22:10Z` → `2026-12-07T02:35:56Z` |
| 在线段平均/最大间隔 | **10.1 s / 53.6 s**（在线段内 >300 s 断档 **0** 次） |
| 离线段 | `2026-12-05T22:11:25Z` → `2026-12-07T01:22:10Z`，**97 845 s = 27.18 h** |
| 24h 窗口覆盖率 | **1.23 h / 24 h（缺 22.77 h）** |

**判定：A1 心跳连续性不通过。** 24h 窗口内有 22.77h 无任何节点心跳；窗口内唯一一次“断档”实际上跨越了窗口起点。签核清单前置条件（“节点在线”）在 T0 时刻成立（`registered`+`ready`+秒级心跳），但**不覆盖整段基线**。

> 与 [签核清单](c1-b-shadow-observation-signoff.md) 第 5 行“2026-12-07 02:01Z 心跳恢复”的记录不一致：可查证据显示首个心跳为 **01:22:10Z**，02:01Z 无对应事件。请以数据库/审计为准修正该前置描述。

### 3.2 RIT 日志（最近 30 分钟）

RIT 签发记录来自治理面 `runtime_audit_event`（动作 `runtime.identity.issue`，节点侧日志不可从本机读取，见 §10）。

| 项 | 值 |
|---|---|
| 最近 30 分钟内签发 | **1 次** @ `2026-12-07T02:25:25Z`（`exp=02:55:25Z`） |
| 24h 签发总数 | 5：`01:22:10`、`01:51:15`、`01:56:24`、`01:56:24`（重复）、`02:25:25` |
| TTL | **1800 s**（观测值 1799–1800） |
| 受众 / 类型 | `audience=eaagp-gateway`、`kind=node` |
| scope | `["qms.tool.invoke","mkt.session.read"]`（与预期一致） |
| resourceId | `dshres.tenant-a.node.win.1.dsh.win.1` |
| 签发失败 / refresh 失败 | **0**（无 4xx/5xx，无 `RUNTIME_IDENTITY_*` 拒绝码） |
| 异常 | `01:56:24` 同秒两条不同 `jti` 的签发（疑似重试/并发刷新），需 Architect 判定是否计入“refresh 失败 0” |

RIT 续期节奏约为每 30 分钟一次（01:22 → 01:51 → 02:25），与 TTL 一致；02:55 前后应有下一次续期，观测期需盯住。

## 4. Shadow 指标基线（过去 24h）

### 4.1 `authorization_decisions`

> 注意：实际列名为 `decision` / `reason`（非清单示例中的 `outcome` / `reason_code`）。

| decision | reason | 24h 计数 |
|---|---|---|
| DENY | `NO_ROLE_ASSIGNMENT` | **289** |
| PERMIT | — | **0** |

- 维度：全部为 `subject=node.win.1`、`subject_kind=node`、`resource=market:*`、`action=mkt.session.read`、`routeId=mkt.session.list`、`tenant_id=tenant-a`。
- 逐小时：`2026-12-07 01:00Z` 148 条、`02:00Z` 141 条（≈240/h，对应节点 15 s 轮询）。
- `environment`：`diff=MATCH`、`pepMode=shadow`、`enforced=false`、`legacy={allowed:false, code:ACTION_DENIED, status:403}`、`runtimeActor=null`（295/295 全为 null，即该路由**未挂 RIT 身份**）。
- 历史对照：`mkt.session.read` 自 2026-11-19 起累计 DENY **48 325** 条，PERMIT 269 条（最后 PERMIT `2026-12-04T02:56:33Z`）→ **长期既有状态，非 T0 回归**。
- 审计写失败/503：**0**。

### 4.2 `runtime_audit_event` 差异计数

| 指标 | 24h 计数 |
|---|---|
| 总事件 | **877** |
| `PERMIT / HEARTBEAT_ACCEPTED` | 872 |
| `PERMIT / RUNTIME_IDENTITY_ISSUED` | 5 |
| `DENY`（任意 reason） | **0** |
| `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | **0**（全库历史从未出现） |
| `RUNTIME_IDENTITY_REQUIRED` | **0**（全库历史从未出现） |
| scope / tenant / session 绑定差异 | **0** |
| `NO_MATCHING_POLICY` | **0**（全库 7 条，均为 11-27～11-30 的 `qms.tool.invoke`） |
| `RUNTIME_LEGACY_JWT_FORBIDDEN` | **0**（全库 3 条，11-30） |
| 数据完整性 | 在线段内逐小时连续，无缺口；0 条 5xx |

### 4.3 请求质量（C 类，P1）

来源：`docker logs --since 25h deploy-governance-1`（4948 条已完成请求，`logs/log-aggregate.txt`）。

| 指标 | 值 | 与基线对比 |
|---|---|---|
| 状态码 | 200×4942、202×2、302×2、405×2 | **401=0、403=0、5xx=0** |
| `/api/v1/runtime/resolve` 调用 | **0** | 401/403 率 **N/A（无流量）** |
| 工具调用成功率 | `tool_invocations` 24h **0** 条；QMS MCP `POST /api/v1/integrations/qms/mcp` 12 次全部 2xx | **N/A（无业务调用）** |
| 会话创建/续租 | `market_session` 24h **0**、`market_lease` 24h **0**、无 lease/renew 请求 | **N/A** |
| 响应时延 p50/p95/p99 | 3.8 / **14.4** / 40.0 ms（max 659.9 ms，为 `/auth/wecom/callback`） | 无 authz 时延列，p95 用 HTTP 代理 |
| 心跳端点 p95 | 16.0 ms | — |
| `task-runs` 轮询 p95 | 5.0 ms | — |
| 审计写失败 | 0 | — |

`authorization_decisions` / `runtime_audit_event` 均无时延列，**authz 决策 p95 无法查表**，本基线只能给 HTTP 端到端 p95（14.4 ms）作为上限代理。清单 C 类的“不高于基线 2 倍”需在 T0+ 时段用同一代理口径比较。

### 4.4 仅有两处非 2xx

- `GET /api/v1/integrations/qms/mcp` → **405** ×2：客户端探测错误方法，非服务故障。
- `GET /auth/wecom/login`、`GET /auth/wecom/callback` → 302 ×2：SSO 跳转正常。

## 5. B 类差异清单（逐条）

| # | 差异 | 计数（24h） | 证据 | 分类 | 结论 |
|---|---|---|---|---|---|
| B-1 | PDP `DENY / NO_ROLE_ASSIGNMENT`（`mkt.session.list`，node 主体）→ 同请求 **HTTP 200** | **289** | `sql/T0-queries.txt` Q1/Q4；`sql/T0-queries-2.txt` S1–S3；`logs/log-aggregate.txt`（`GET /api/v1/market/sessions` 289×200） | 特定主体缺 policy 行 + PEP shadow 不执行 | **需定性（非合法放行）**：`environment.enforced=false`，PDP 结论未生效；`legacy.allowed=false` 也未真正拦截（该 GET handler 只做 `assertResourceGate`，未调用 `mkt.session.read` 的 `requireAction`）。当前返回空列表，泄露面有限；但一旦 `AUTHZ_PEP_MODE=enforce`，节点每 15 s 的会话轮询将变成 403。**属既有状态（自 11-19），非 T0 回归**，但必须在任何 PEP enforce 前修复或显式加白。 |
| B-2 | `node.win.1` 主体在 `report` 中“无法匹配任何 policy” | 289 | 同上 | 差分类别：缺角色分配 | 与 B-1 同源，不单独计数 |
| B-3 | 无凭据 / 错 audience / 错 scope / 错租户 / session 绑定 / 撤销过期 | **0** | §4.2 | 无差异 | 无 |

> 与 C1 B 开关的关系：`RUNTIME_IDENTITY_MODE` 只作用于调用 `authorizeRuntimeOperation` 的运行侧端点（心跳、网关 MCP、ERP MCP、resolve、知识检索）。`GET /api/v1/market/sessions` **不经过**该 PEP（`session-api.ts` 仅 `assertResourceGate`），因此切 `RUNTIME_IDENTITY_MODE=enforce` 不会改变 B-1 的 200/403 行为；B-1 是 `AUTHZ_PEP_MODE` 轴上的问题，不要混为 C1 B 的阻断项，但必须登记。

## 6. P0 判定

| 项 | 判定 | 依据 |
|---|---|---|
| P0-1 心跳连续性（A1） | **FAIL** | 24h 窗口缺失 22.77h（离线 27.18h） |
| P0-2 节点状态（A2） | PASS（当前时刻） | `registered` + `ready`，心跳 10 s 级 |
| P0-3 RIT 获取/scope（A3/A4） | PASS（在线段） | 24h 5 次签发、TTL 1800 s、0 失败、scope 符合预期 |
| P0-4 shadow 放行差异（B） | **1 条待定性** | B-1（289 条） |
| P0-5 数据完整性（D） | PASS | 0 5xx、0 审计写失败、digest 一致、在线段无缺口 |
| 令牌/审计 5xx、`LEASE_*`/`SESSION_*` 异常簇 | 无 | — |

## 7. 对签核清单的影响

- 第 1 项“24h 观测数据完整”：**不满足**（本快照只有 1.23h 节点在线数据）。
- 第 2 项“P0 指标全通过”：**不满足**（A1 FAIL）。
- 第 3 项“Shadow 差异逐条分类”：本快照已给 B-1 分类草案，待 Architect+SEC 确认。
- 第 4–7 项（回滚演练、SEC、Human 授权 C、变更单）：**NOT RUN**（本次只读采集，未做任何演练或签核）。

## 8. 观测起点建议（需 Manager/Human 决定）

1. **不要**把 `2026-12-07T02:35:13Z` 当作 24h 观测起点——它落在窗口尾部，前 22.77h 为空。
2. 建议以「节点恢复在线 + RIT 续期正常」的整点为起点，例如 **`2026-12-07T03:00:00Z`（11:00+08）**，连续观测至 `2026-12-08T03:00:00Z`；起点前 24h 无有效基线，C 类只能做“观测期内自比”。
3. 观测期内需每分钟级盯：`node.last_seen` 间隔（阈值 300 s）、RIT 下次续期（约 02:55Z / 03:25Z…）、`authorization_decisions` 是否出现 PERMIT 业务流量。
4. 若要在观测期拿到有意义的 B 类样本，需有真实业务调用（当前 24h 工具调用 0）；否则 enforce 判据只有心跳/RIT 一项，样本不足。

## 9. 证据与复现

服务器 `/opt/eaagp/evidence/c1-b-shadow/T0-20261207/`（`cocomao` 可读，含 `SHA256SUMS`）：

| 文件 | 内容 |
|---|---|
| `meta/identity.txt` | 模式/镜像/`.env.prod` sha/healthz/DB now |
| `meta/image.txt` | 镜像 id、repo digest、启动时间、重启次数 |
| `snapshot/T0-snapshot.json` | 机器可读 T0 快照 |
| `sql/T0-queries.txt` | 批次 1（Q1–Q16） |
| `sql/T0-queries-2.txt` | 批次 2（S1–S11） |
| `logs/governance-25h.jsonl` | 25h 原始日志（2.5 MB，4948 请求） |
| `logs/log-aggregate.txt` | 状态码/路由/p95/逐小时聚合 |
| `README.md` + `SHA256SUMS` | 说明与校验和 |

校验和（节选）：`snapshot/T0-snapshot.json` = `44f24662271b2477396a21013900751460a03dad950c2fab73554ece69502845`。

复现命令见证据包 `README.md`；全部为 `SELECT` 与 `docker logs`，无写入。

## 10. 明确未做 / 限制

- **未切 `enforce`**、未改 `.env.prod`/compose/`MARKET_*`/业务数据、未重建容器。
- **节点侧日志未取到**：`node.win.1` 的 `resident.log` / RIT 客户端日志不在可访问主机上（本机 `C:\Users\…\.dsh` 无对应运行日志），RIT 侧证据仅来自治理面 `runtime_audit_event`。节点侧 `RIT ready` 行 **NOT AVAILABLE**，需节点归属方补采。
- **authz 决策时延 p95 无法查表**（表无时延列），以 HTTP p95 代理。
- **C 类指标 N/A**：窗口内无业务调用、无会话、无 resolve 流量，不能据此声明“请求质量通过”。
- 计数在采集期间持续增长（约 4 条/分钟），批次 1 与批次 2 的累计值不同属正常；以每份文件的 `collected_at` 为准。
- 未做回滚演练、未做 SEC 评审、未取得 Human 授权 C。
