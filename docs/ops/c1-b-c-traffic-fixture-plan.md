# C1 授权 B — C 类请求质量 LAB 夹具与受控测试方案

- 日期：2026-12-07
- 状态：**PREPARED / NOT RUN**（方案与缺口清单；未创建夹具、未启动生产流量、未改配置）
- 依据：[C1 授权 B：24h Shadow 观测指标与 Enforce 签核清单](c1-b-shadow-observation-signoff.md)、[C1 授权 B — T0 基线采集](c1-b-t0-baseline-20261207.md)
- Human 决策（2026-12-07）：**C 类先做 LAB 夹具，不启动生产流量；B-1 独立立项**（见 [b-1-get-sessions-pdp-issue.md](b-1-get-sessions-pdp-issue.md)）
- 边界：只读生产；本文不授权任何生产写入、不启用 `RUNTIME_IDENTITY_MODE=enforce`、不启用 `AUTHZ_PEP_MODE=enforce`、不改 `.env.prod`/compose/`MARKET_*`

## 0. 结论摘要

| 项 | 结论 |
|---|---|
| C 类（请求质量）当前状态 | **N/A（无法测量）**：24h 内 0 次业务工具调用、0 个会话、0 次 `/api/v1/runtime/resolve`，C 类各比率的分子/分母均为空 |
| C 类是否可当 PASS | **不可以。N/A ≠ PASS，0 错误 ≠ 通过。** C1 B enforce 放行门禁第 3 项（C 类）不能以“无异常”关闭 |
| LAB 夹具 | **PREPARED / NOT RUN**：本文给出专用身份、节点登记、QMS 只读场景、Session/Grant 夹具、审计与验证步骤，尚未执行 |
| 本机可核查 LAB 是否就绪 | **NOT READY**：当前本机 `deploy` 栈是 2026-11-13 旧镜像、43 条迁移、无 QMS MCP 端点、无 QMS 工具资产、无专用节点测试身份、无 Grant/Session 夹具（详见 §2） |
| 生产流量 | **NOT STARTED / NOT APPROVED**：本任务未产生任何生产业务流量 |
| C1 B enforce | **NOT RUN**：未切 `RUNTIME_IDENTITY_MODE`，未改 `AUTHZ_PEP_MODE`；T0 基线 A1（心跳连续性）仍不通过，24h 连续窗口尚未真正开始 |
| 建议 | **建议暂缓 C1 B（至少其 C 类与生产窗口）**，先关闭 §2.3 的 LAB 缺口；A/B/D 的只读观测可独立继续，但不得替代 C 类，也不得据此签核 enforce |

> **一句话：C 类当前是 N/A，不是 PASS；LAB 夹具尚未就绪；在缺口关闭前不建议启动 C1 B 的生产窗口或任何 C 类生产流量。**

## 1. 为什么 C 类当前是 N/A

C1 B 的 C 类指标定义见[签核清单](c1-b-shadow-observation-signoff.md) §2.C。它们都是**比率**，必须有可归属的成功/失败样本：

| 指标 | 需要的分母 | T0 观测（2026-12-06T02:35:13Z → 2026-12-07T02:35:13Z） | 当前可算？ |
|---|---|---|---|
| `/api/v1/runtime/resolve` 401/403 率 | resolve 请求数 | **0** | 否（0/0） |
| 会话创建/续租失败率 | 创建/续租请求数 | `market_session` 24h **0**、`market_lease` 24h **0** | 否（0/0） |
| 工具调用成功率（QMS/ERP） | `tool_invocations` 数 | 24h **0** | 否（0/0） |
| authz 决策延迟 p95 | 决策延迟样本 | 表无时延列；HTTP p95 只能作代理 | 否（无 authz 样本） |
| 审计写失败/503 | 审计写请求 | 0 条失败 | 只能说明“未观察到失败”，不能说明“质量通过” |

T0 基线还明确：24h 窗口内节点离线 22.77h（A1 FAIL），因此即使有零星流量，也不能把该窗口当作连续基线。**C 类的正确状态是“未测量/N/A”，不是“0 失败所以通过”。**

## 2. LAB 就绪核查（只读）

### 2.1 核查范围与方法

- 核查时刻：2026-12-07 10:45–10:55 +08（只读；未启动/停止容器，未写库，未改配置）
- 可核查对象：本机 `E:\work\deepseek harness` 的 `deploy/docker-compose.yml` 栈、`http://localhost:3000`、容器 `deploy-governance-1` / `deploy-postgres-1`、`node-agent/config.env` / `resident.env`
- **未核查/未验证**：其他 LAB 主机、生产 `10.0.6.185`、生产节点 `node.win.1`、生产 QMS `10.0.6.179`。没有这些环境的访问凭据，结论不外推；标 `NOT VERIFIED`
- 生产侧仅引用 T0 只读证据，不把生产既有 QMS 能力当作 LAB 就绪

### 2.2 事实

| 项 | 观测 | 判定 |
|---|---|---|
| 治理面健康 | `GET http://localhost:3000/healthz` → `200 {"status":"ok"}` | 进程在跑 |
| 治理面镜像 | 构建 `2026-11-13T15:26:13Z`；容器启动 `2026-12-02T04:23:40Z`，`RestartCount=1` | **旧镜像**，与当前 HEAD 代码不一致的风险高 |
| 数据库迁移 | 本地 `schema_migrations` **43** 条；按 `applied_at` 最新可见为 v37 系列；生产 T0 为 **70** 条 | **旧 schema**，不具备当前 C1/QMS 路线的完整表结构 |
| QMS MCP 端点 | `GET /api/v1/integrations/qms/mcp` → **404** | 当前 LAB 未挂载 QMS MCP 路由 |
| QMS 适配器 | 容器 env 无 `QMS_DB_MODE`；无 `qms-mysql.json` / QMS SecretRef 文件 | 默认 mock；无真实 QMS 只读后端 |
| QMS 工具资产 | `asset` 表 `kind='tool'` 仅 MES/测试工具；无 `tool.qms.search_quality_records` | **无 QMS Tool Asset/Version** |
| 业务流量表 | `tool_invocations=0`、`market_grant=0`、`market_session=0`；`authorization_decisions=9`（旧数据） | 无可用夹具/流量 |
| 节点登记（`node-dsh-02`） | `status=registered`、`enrollment_status=enrolled`、`tenant_id=default`、`certificate_fingerprint IS NULL`；`last_seen=2026-12-04T11:30:38Z` | 有历史节点行，但**无 mTLS 证书指纹、租户为 default、心跳已停** |
| 另一节点（`node.demo.1`） | `tenant-a`、`enrolled`、无证书指纹 | 演示残留，不是专用测试身份 |
| 节点常驻进程 | 无 `node-agent` 进程；计划任务 `MfgDshNodeAgentResident` 为 `Ready`（未运行） | 未在线 |
| 节点配置 | `CONTROL_PLANE=http://localhost:3000`、`NODE_ID=node-dsh-02`；无 `QMS_MCP_ENABLED`、无 mTLS cert/key 配置 | 未启用 QMS，未配置 mTLS |
| 测试 CA/证书 | `.tmp/mtls-live-*` 有测试 CA 与 node-a/node-b 证书 | 仅为测试脚本使用；**未注册到 LAB 节点/租户，不是可用测试身份** |
| 证据目录 | 未见 `c1-b-c-lab` 证据包/SHA256SUMS | 无 LAB 证据基线 |

> 本机旧栈的 `GET /qms/mcp` 404 与当前源码中 QMS MCP 路由的存在并不矛盾：**代码能力存在，LAB 运行态未部署**。C 类要测的是运行态 HTTP 指标，不能用在进程内 mock 测试替代。

### 2.3 缺口清单

| # | 缺口 | 影响 | 阻断级别 | 关闭建议 |
|---|---|---|---|---|
| G1 | LAB governance 镜像/迁移落后（v37 旧栈，无 QMS MCP 路由） | 无法在 LAB 走 QMS 工具门与真实 HTTP 指标 | **P0 / 阻断** | 用当前提交重建 LAB 镜像；隔离 PG 跑迁移到当前版本；先 healthz + `GET /qms/mcp` 405/路由探测通过 |
| G2 | 无 QMS 只读后端（无 `QMS_DB_MODE=mysql`/SecretRef；默认 mock） | 只能做 mock；不能验证真实 QMS 延迟/错误/只读边界 | **P0 / 阻断（若要求真实 QMS）** | LAB 接 QMS 只读副本或只读账号；若 Human 接受 mock，必须在证据中逐条标 `adapterMode=mock` 且不得称 QMS 验收 |
| G3 | 无专用测试租户/节点/mTLS 身份 | 无法把夹具流量与生产/演示数据隔离 | **P0 / 阻断** | 新建 `tenant-lab-c1` + `node.lab.c1` + 测试 CA 证书；不要复用 `node.win.1`/`tenant-a`/生产证书 |
| G4 | 无 QMS Tool Asset/Version | 工具门、SessionManifest TOOL Entry 无对象 | **P0 / 阻断** | 冻结 `tool.qms.search_quality_records@<ver>` + `mcp-server-qms` 资产；记录 digest |
| G5 | 无 Grant/Session/Lease 夹具与种子脚本 | 无法产生合法工具调用 | **P0 / 阻断** | 按 §3.4 建立 Listing/Grant/Session/Manifest/Lease；单事务、可回滚 |
| G6 | 无 LAB 证据包/采集脚本 | 无法 QA 复算、无法留证 | **P0 / 阻断** | 固定证据根目录、SHA256SUMS、每小时快照、脱敏规则 |
| G7 | 节点未运行/QMS 未启用/无 RIT | 无心跳、无会话发现、无工具注册 | **P0 / 阻断** | 配 `RUNTIME_IDENTITY_ENABLED=true`、`RIT_SCOPES=qms.tool.invoke,mkt.session.read`、`QMS_MCP_ENABLED=true`、`SESSION_RESOURCE_ID` |
| G8 | 本地 DB 与演示/旧数据混用 | 夹具可能污染旧数据，指标不可复现 | **P1 / 高** | 为 C1 建独立 LAB 数据库/租户；不要复用本机 demo 库 |
| G9 | 无 24h 采样/指标计算与告警 | 只能做一次性 smoke，不能形成观测 | **P1 / 高** | 每小时快照 + 失败即停；QA 独立复算 |
| G10 | 无生产受控测试审批 | 任何生产流量都属未授权 | **P0 / 阻断（生产）** | 见 §5；当前状态 NOT APPROVED |

### 2.4 结论与建议

- **本机可核查的 LAB 不具备 QMS 只读工具的运行态，也不具备专用节点测试身份。** 代码/单测层面的 QMS mock 链路存在（`governance/test/p1-16-qms-mcp-http.test.mjs` 等），但那是进程内夹具，不能替代 LAB HTTP 观测。
- **建议暂缓 C1 B（至少暂缓其 C 类与任何生产流量）。** 理由不是“C1 B 一定不能做”，而是：C 类没有分母、LAB 夹具未就绪、生产无有机流量；此时启动生产窗口只会得到 N/A 或不可解释的样本。
- A/B/D 的只读观测可以独立继续，但必须写明“不覆盖 C 类”；C1 B 的 enforce 门禁第 3 项仍不满足，除非 Human/SEC 明确接受“C 类 N/A”的书面豁免（该豁免也不等于 C 类 PASS）。
- 若 Human 仍要求推进 C1 B，最低要求：先完成 G1/G3/G4/G5/G6/G7；C 类仍只能标 `N/A — 未取得生产流量`，不得写成 PASS。

### 2.5 核查命令摘要（只读）

```powershell
# 容器/镜像/健康
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"
docker inspect deploy-governance-1 --format '{{.Created}} {{.State.StartedAt}} {{.RestartCount}}'
docker image inspect deploy-governance --format '{{.Created}} {{.Id}}'
Invoke-WebRequest http://localhost:3000/healthz -UseBasicParsing

# QMS 路由是否存在（GET 只读探测；404/405 均需记录）
Invoke-WebRequest http://localhost:3000/api/v1/integrations/qms/mcp -Method Get -UseBasicParsing

# LAB DB 只读核查（密码用本地受控值，不写入文档/证据）
docker exec -e PGPASSWORD=*** deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT count(*) FROM schema_migrations;"
docker exec -e PGPASSWORD=*** deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT kind,count(*) FROM asset GROUP BY kind;"
docker exec -e PGPASSWORD=*** deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT count(*) FROM tool_invocations;"
docker exec -e PGPASSWORD=*** deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT count(*) FROM market_grant;"
docker exec -e PGPASSWORD=*** deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT count(*) FROM market_session;"

# 节点身份/进程（只读）
Get-ScheduledTask -TaskName 'MfgDshNodeAgent*' | Select-Object TaskName,State
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*node-agent*' }
Get-Content node-agent\config.env | Select-String '^(NODE_ID|INSTANCE_ID|CONTROL_PLANE|QMS_MCP_ENABLED|MTLS_)'
```

> 上述命令只读；未执行任何 `INSERT/UPDATE/DELETE`、未启停容器、未改节点配置。

## 3. 夹具总体设计

目标：在**隔离 LAB**中产生可重复、可审计、只读的业务流量，用于验证 C 类指标采集与计算链路；**不用于生产验收，不冒充真实 QMS/企业 CA**。

```text
LAB 测试人（fixture）
  → Listing / Approval / Grant（限定 QMS 只读工具与 dataScope）
  → Session + SessionManifest(TOOL) + Lease（绑定 lab 节点资源）
  → LAB 节点（mTLS + RIT）轮询 GET /market/sessions
  → 取 Manifest → READY
  → QMS MCP tools/call（只读）
  → authorization_decisions + tool_invocations + runtime_audit_event + 日志
```

### 3.1 专用测试身份

| 对象 | 建议 ID | 说明 |
|---|---|---|
| 租户 | `tenant-lab-c1` | 专用 LAB 租户；不复用 `tenant-a`/`default` |
| 节点 | `node.lab.c1` | 专用测试节点；**不得复用 `node.win.1`** |
| 运行时实例 | `dsh.lab.c1` | 与节点同租户；`NODE_ID`/`INSTANCE_ID` 分开记录 |
| 资源 | `dshres.tenant-lab-c1.node.lab.c1.dsh.lab.c1` | 遵循 `dshres.<tenant>.<node>.<instance>` 形状；以实际注册值为准 |
| 节点证书 | LAB 测试 CA 签发 | 独立私钥；指纹入库；不复制生产证书 |
| RIT | `audience=eaagp-gateway`、`kind=node` | scope：`qms.tool.invoke,mkt.session.read`；TTL 1800s；不得用 human JWT |
| 测试发起人 | `lab.c1.requester` | 仅 LAB 用户；租户成员；用于 Listing/Grant/Session 的正常 API 路径；**不是真实员工** |
| 测试审批人 | `lab.c1.approver` | 与发起人分离，验证 SoD；若用 SQL seed，标记 `TEST FIXTURE` |
| 组织岗位 | `orgpos.lab.c1` | Grant 的 `ORG_POSITION` 主体；仅 LAB |
| QMS 只读账号 | LAB `eaagp_ro`（或 mock） | 只读；不把生产 QMS 凭据放入 LAB；不提交 Secret |

身份规则：
1. 所有对象 ID/用途带 `lab.c1` / `tenant-lab-c1` 可识别前缀；证据中逐条标注 **TEST FIXTURE**。
2. 不重用生产 `node.win.1` 的证书、RIT、租户或资源；不把生产 human 会话用于夹具。
3. 测试人/审批人不得是生产审批链上的真人；不得用真实企业 CA 冒充 LAB 测试 CA。
4. 夹具 token/私钥只放受控 env/SecretRef，不落仓库、不写日志、不进证据包。

### 3.2 节点登记（LAB）

前置：LAB governance 已用当前提交重建、迁移到当前版本、healthz=200；LAB PG 与生产隔离。

步骤：
1. 创建 `tenant-lab-c1`、`lab.c1.requester`/`lab.c1.approver`、`orgpos.lab.c1`（优先 API；否则在 LAB DB 事务内 seed，标记 TEST FIXTURE）。
2. 生成一次性 enrollment token（TTL 1h；记录 ID/过期时间，不记录明文到证据）。
3. 用 LAB 测试 CA 签发 `node.lab.c1` 客户端证书/私钥；记录 SHA-256 指纹；私钥只放受控目录。
4. 配置 LAB 节点：

```dotenv
CONTROL_PLANE=http://localhost:3000
NODE_ID=node.lab.c1
INSTANCE_ID=dsh.lab.c1
TENANT_ID=tenant-lab-c1
SESSION_RESOURCE_ID=dshres.tenant-lab-c1.node.lab.c1.dsh.lab.c1
RUNTIME_IDENTITY_ENABLED=true
RIT_SCOPES=qms.tool.invoke,mkt.session.read
QMS_MCP_ENABLED=true
QMS_MCP_URL=http://localhost:3000/api/v1/integrations/qms/mcp
QMS_TOOL_VERSION_ID=tool.qms.search_quality_records@<ver>
SESSION_POLL_MS=15000
MTLS_CLIENT_CERT_FILE=<lab-cert>
MTLS_CLIENT_KEY_FILE=<lab-key>
MTLS_CA_FILE=<lab-ca>
```

5. 启动常驻进程；验证：
   - `node.status=registered`、`enrollment_status=enrolled`、证书指纹匹配；
   - `runtime_instance.status=ready`、心跳秒级、`last_heartbeat` 前进；
   - `runtime_audit_event` 有 `runtime.identity.issue`（PERMIT）；RIT scope 正确、refresh 0 失败；
   - 节点日志出现 QMS MCP 注册与工具可见（无 token 明文）。
6. 证据：节点注册/心跳/RIT/证书指纹/tools list 摘要，全部脱敏。

### 3.3 只读 QMS 场景

前置：QMS Tool Asset/Version 已冻结并 PUBLISHED；MCP Server 资产存在；Grant 含精确工具版本与 `qms.quality.read`；PDP 有显式 allow（测试夹具，结束后删除）。

| # | 场景 | 输入/条件 | 期望 | 审计断言 |
|---|---|---|---|---|
| C-QMS-P1 | 正向有结果 | 已知 `productNo`/`batch`/`from`/`to`/`limit` | MCP 200；`items` 非空；`adapterMode` 如实（`mock`/`mysql`） | `tool_invocations=SUCCEEDED`；`authorization_decisions=PERMIT`；`runtime_audit_event` PERMIT |
| C-QMS-P2 | 正向空结果 | 合法但无匹配的 `productNo`/时间窗 | 200；`items=[]`、`total=0`；不报错 | SUCCEEDED；PERMIT |
| C-QMS-P3 | 分页/上限 | `limit` 到上限 | 200；返回条数 ≤ 上限；不返回全量 | SUCCEEDED；PERMIT |
| C-QMS-N1 | 参数非法 | 缺 `productNo`/非法字段/`limit` 超限 | 400 `QMS_QUERY_INVALID` | 不触达 QMS；审计保留 |
| C-QMS-N2 | 无授权 | 移除测试 policy 或换无 policy 主体 | 403 `TOOL_DENIED`/`QMS_TOOL_DENIED` | `tool_invocations=DENIED`；未触达 QMS |
| C-QMS-N3 | Grant 不含工具/已撤销/过期 | 改 Grant 能力或撤销 | 403 `GRANT_*`/`GRANT_CAPABILITY_NOT_IN_REVISION` | DENY；未触达 QMS |
| C-QMS-N4 | QMS 不可达/超时 | LAB 断网或注入超时 | 503（`QMS_ADAPTER_FAILED`/`QMS_DB_QUERY_TIMEOUT` 等，按实际错误码） | 不伪造 items；ERROR 审计 |
| C-QMS-N5 | 写语义 | 调不存在的写工具/伪造写参数 | 404/405 `QMS_WRITE_NOT_SUPPORTED` | 不写 QMS |

只读约束：
- LAB QMS 账号仅 `SELECT`；任何写语义必须被 404/405 拒绝；
- mock 只允许 LAB/CI，且在每条结果/证据中标注 `adapterMode=mock`；**不得用 mock 结果声称真实 QMS 验收**；
- 若接真实 QMS 只读副本，记录源系统版本、查询耗时、返回条数；不把生产敏感字段写入证据。

### 3.4 Session/Grant 夹具

建议对象（ID 为提案，执行时以实际注册为准）：

| 对象 | 表 | 关键字段/要求 |
|---|---|---|
| Listing | `market_listing` / revision | `PUBLISHED`；tenant `tenant-lab-c1`；capabilityManifest.tools 含 QMS 工具；dataScopes 含 `qms.quality.read` |
| Approval | `approvals` / `approval_decisions` | 测试审批人；只用于 LAB；`TEST FIXTURE`；不得作为生产审批 |
| Grant | `market_grant` | `ACTIVE`；`subject_type=ORG_POSITION`；`allowed_capabilities.tools=[tool.qms.search_quality_records@<ver>]`；`dataScopes=[qms.quality.read]`；`expires_at` 在未来；`revocation_epoch=0` |
| Session | `market_session` | `MANIFEST_READY`；tenant/resource 绑定 `dshres.tenant-lab-c1.node.lab.c1.dsh.lab.c1`；`grant_id`/`listing_id`/`release_id` 一致；`expires_at` 在未来 |
| Manifest | `market_session_manifest` | `ACTIVE`；schema `eaagp.session-manifest/v1`；TOOL Entry `ref/version/digest` 与 Tool 资产一致；签名 key 为 LAB 测试 key |
| Lease | `market_lease` | `ACTIVE`；`sequence`/`nonce` 有效；`resource_id` 与 Session 一致；TTL 覆盖测试 |
| 资源/复证 | `flt_dsh_resource` / attestation | 节点/租户/资源一致；attestation 未过期；指纹匹配 |
| PDP 策略 | `policy` | 仅测试用显式 allow：`subject` 为节点主体（`node.lab.c1` 或 `runtime:node:node.lab.c1`）；`resource='qms-tool:qms.search_quality_records'`；`action='qms.tool.invoke'`；`data_scope='qms.quality.read'`；**结束后删除** |

创建顺序与不变量：
1. Tool Asset/Version + MCP Server 资产 → 冻结 digest；
2. RolePackage/Release/BuildArtifact → TOOL Entry；
3. Listing + Approval → `PUBLISHED`；
4. Grant → `ACTIVE`，能力精确版本、dataScope 子集；
5. Session + Manifest + Lease → 资源绑定、manifest digest、nonce/sequence；
6. 测试 policy allow → 只针对 QMS 工具，禁止 `market:*` 通配；
7. 验证节点 `GET /market/sessions?status=MANIFEST_READY&resourceId=...` 返回且仅返回该 Session。

实现方式：
- **优先**：走正常 API（Listing/Grant/Session）以覆盖 SoD、审批、幂等、资源门禁；
- **允许**：LAB DB 单事务 seed（更快、可重复），但必须在 ID/用途/证据中标记 `TEST FIXTURE`，且不能作为生产审批/验收；
- 建议新增 `deploy/scripts/lab-c1-fixture.mjs`（本任务不写代码）：支持 `--dry-run` / `--apply` / `--teardown` / `--evidence`；启动时校验目标 DB 是 LAB（host/db/tenant 白名单），拒绝生产；`AUTHZ_PEP_MODE=enforce` 时因 B-1 需先修复或明确阻断；输出 fixture manifest 与 SHA256SUMS。

清理：
- 撤销 Grant/Session/Lease；节点上报 offline；
- 删除测试 policy 行（或标记失效），保留决策/审计；
- 证书/令牌/Tenant 按 LAB 规则清理；不删除审计证据。

### 3.5 审计证据

最低证据集（LAB）：

| 证据 | 来源 | 断言 |
|---|---|---|
| 路由决策 | `authorization_decisions`（`environment->>'routeId'`） | `mkt.session.list` 对 LAB 节点为 PERMIT；`enforced=false`（shadow）；`runtimeActor` 六字段；无未解释 DENY |
| 工具决策 | `authorization_decisions` | QMS `qms.tool.invoke` PERMIT/DENY 与响应一致；`tool_invocations.authz_decision_id` 可 join |
| 工具调用 | `tool_invocations` | 正向 SUCCEEDED；负向 DENIED/FAILED；有 duration/decision id |
| 运行时审计 | `runtime_audit_event` | 心跳、RIT 签发、QMS 工具事件；六字段 actor；无缺口 |
| 路由审计 | `authz_log` | 路由/主体/资源一致；不重复、不缺失 |
| HTTP 指标 | governance 访问日志 | 按路由统计 status、p50/p95/p99；0 未解释 5xx |
| 节点日志 | `resident.log`/QMS 注册行 | RIT ready、tools list、无 token 明文、无 403 轮询风暴 |

证据包建议：
- LAB 主机：`<LAB_EVIDENCE_ROOT>/c1-b-c-lab/<run-id>/`（原始日志 + SQL 输出 + SHA256SUMS；权限收紧）
- 仓库：`docs/ops/evidence/c1-b-c-lab/<run-id>/`（仅脱敏摘要/JSON/命令输出；不得提交 token、私钥、QMS 敏感数据）
- 必含：`meta/env.txt`、`sql/preflight.sql`、`sql/decisions.sql`、`logs/`、`fixtures/`、`metrics/`、`README.md`、`SHA256SUMS`
- QA 独立复算：从原始表重算 C 类计数；对 p95 用同一日志口径；签署 `TEST FIXTURE / LAB` 边界

## 4. LAB 验证步骤

### Phase 0 — 预检（只读 + LAB 变更前记录）

1. 记录 LAB 治理面镜像 digest、容器启动时间、healthz、迁移数、`QMS_DB_MODE`、`RUNTIME_IDENTITY_MODE`、`AUTHZ_PEP_MODE`（LAB 中显式写 `shadow`，不写 `enforce`）。
2. 确认目标 DB 是 LAB（host/db/tenant 白名单），不是生产；确认无生产证书/令牌。
3. 确认 `GET /api/v1/integrations/qms/mcp` 路由存在（GET 405/明确 404 路由差异需记录）。
4. 记录基线计数：`authorization_decisions`、`tool_invocations`、`market_session`、`market_grant` 的当前值。

### Phase 1 — 身份与节点

1. 按 §3.1/§3.2 创建身份并登记节点。
2. 验证心跳连续 ≥10 分钟（间隔阈值 300s）、RIT 签发/续期、scope、证书指纹。
3. 验证节点 `runtime_instance.status=ready`、`accept_new_tasks` 符合预期。
4. 保存节点注册/心跳/RIT/tools list 证据。

### Phase 2 — Session/Grant 夹具

1. 按 §3.4 建立资产/Listing/Grant/Session/Manifest/Lease。
2. 用 SQL 断言：Grant ACTIVE、能力精确、dataScope 子集、Session 资源绑定、Manifest digest、Lease nonce。
3. 节点 `GET /market/sessions?status=MANIFEST_READY&resourceId=...` 应 200 且仅返回目标 Session（若为 shadow；enforce 路径见 B-1 边界）。
4. 取 Manifest → 本地预检 → Ready 回传 200/202；记录 Lease 状态。

### Phase 3 — QMS 只读正/负向

1. 跑 C-QMS-P1/P2/P3；每条记录 HTTP/JSON-RPC、`adapterMode`、`tool_invocations`、决策 ID、耗时。
2. 跑 C-QMS-N1…N5；确认错误码、未触达 QMS、审计行。
3. 确认无 QMS 写操作；检查 QMS 只读账号权限/日志（若可读）。
4. 记录所有请求的 `requestId` 以便与审计 join。

### Phase 4 — 2h smoke → 24h 观测

1. 先跑 2h smoke：验证采集脚本、指标计算、证据落盘；失败即停。
2. 通过后连续 24h（不可拼接）：每小时快照；关键事件实时；节点/治理面断档 >5 分钟即停止并记录。
3. 每轮记录：resolve 401/403、session create/renew、QMS 成功率、HTTP p95、审计写失败、5xx。
4. QA 独立复算；Ops/QA 分离签署。

### Phase 5 — 判定

LAB 验收标准：

| # | 标准 | 判定 |
|---|---|---|
| L1 | 夹具可重复创建/清理；无生产数据/证书/密钥 | 必须 |
| L2 | 节点心跳/RIT 连续；无 403 轮询风暴；`mkt.session.list` 对合法节点 PERMIT | 必须 |
| L3 | QMS 正向 200、空结果 200、负向错误码符合；无写操作 | 必须 |
| L4 | `authorization_decisions`/`tool_invocations`/`runtime_audit_event` 可按 requestId/decisionId join；0 审计写失败 | 必须 |
| L5 | C 类指标可计算（不是“已通过”）；0 未解释 5xx；0 未解释 DENY | 必须 |
| L6 | 证据包完整、脱敏、SHA256SUMS 可复核 | 必须 |
| L7 | 清理完成；测试 policy/Grant/Session 不残留 | 必须 |

> L1–L7 通过只证明“LAB 夹具与采集链路可用”，**不证明生产 C 类通过**。生产 C 类仍需 §5 的受控测试或明确 N/A 豁免。

## 5. 生产受控测试前置审批

以下全部满足前，**不得**在生产产生 C 类测试流量：

| # | 前置 | 当前状态 | 批准人/证据 |
|---|---|---|---|
| P1 | Human 书面授权“生产 C 类受控测试”（窗口、租户、节点、QMS 只读范围、调用上限） | **NOT OBTAINED** | Human |
| P2 | SEC 书面结论（只读、无写、身份/租户/数据边界、日志脱敏） | **NOT OBTAINED** | SEC |
| P3 | 变更单（窗口、执行人、复核人、停止点、回滚批准人） | **NOT OPENED** | Manager/Ops |
| P4 | 专用生产测试身份/节点/证书（不得复用 `node.win.1` 生产身份） | **NOT CREATED** | Ops |
| P5 | QMS 只读账号/SecretRef 审批；确认无写权限 | **NOT APPROVED** | QMS owner/SEC |
| P6 | 流量上限/采样/停止条件（如最多 N 次调用、异常即停） | **NOT APPROVED** | Ops/QA |
| P7 | 回滚/停止：关闭测试节点、撤销 Grant、恢复环境；不删审计 | **NOT APPROVED** | Ops/QA |
| P8 | 数据脱敏/证据范围（不落敏感 QMS 字段、不落 token） | **NOT APPROVED** | SEC/QA |
| P9 | QA 独立验收与证据路径 | **NOT ASSIGNED** | QA |

生产测试规则（若未来获批）：
- 只读 QMS，**禁止任何写**；不得用生产 QMS 做写/压力测试；
- 只使用专用测试身份/租户；若必须用 `tenant-a`，需 Human/SEC 逐项批准并限定资源；
- 不改 `.env.prod`/compose/`MARKET_*`；不切 `RUNTIME_IDENTITY_MODE`/`AUTHZ_PEP_MODE`；
- 明确停止点：任何 5xx、审计写失败、未解释 DENY、跨租户、QMS 写语义 → 立即停止；
- 结束后清理测试身份/Grant/Session，保留审计；输出“生产受控测试”报告，不等于生产准入。

**C 类 N/A 的处理**：C1 B enforce 放行门禁第 3 项（签核清单 §4）要求“C 类无未解释的 2 倍恶化”。在无生产流量时该项不能自动满足。Human/SEC 要么批准 §5 的生产受控测试，要么书面接受“C 类 N/A”的豁免；**豁免不等于 PASS**。

## 6. 明确未做 / 限制

- 未创建任何 LAB 夹具、未注册节点、未调用 QMS、未产生生产流量。
- 未改 `.env.prod`、compose、`MARKET_*`、`RUNTIME_IDENTITY_MODE`、`AUTHZ_PEP_MODE`；未重建/重启生产容器。
- 未修 B-1 代码；B-1 独立立项（见 [b-1-get-sessions-pdp-issue.md](b-1-get-sessions-pdp-issue.md)）。
- 本机 LAB 只做了只读核查；其他 LAB/生产环境 `NOT VERIFIED`。
- 本文的 ID/路径/步骤是方案，不是已执行事实；执行时以实际注册值与证据为准。

## 7. 风险与开放问题

| 风险/问题 | 说明 | 处置 |
|---|---|---|
| mock ≠ 真实 QMS | mock 的延迟/错误/数据分布不代表真实 QMS | 证据逐条标 `adapterMode`；真实 QMS 验收另立；C 类 LAB 仅验证采集链路 |
| 旧 LAB 误导 | 本机 v37 旧栈无 QMS 路由 | 不要用旧栈跑夹具；先重建/迁移；记录镜像 digest |
| 夹具漂移 | 资产/Manifest/Grant 版本与生产不一致 | 固定 commit/镜像/迁移；夹具 manifest 记录 digest；QA 复算 |
| policy 残留 | 测试 allow 可能被误当生产放行 | 只用测试 tenant/资源；结束后删除；`check-market-integrity` 复核 |
| B-1 阻断 | `AUTHZ_PEP_MODE=enforce` 时节点轮询 403 | 夹具默认 shadow；enforce 前先修 B-1 或明确阻断 |
| C 类 N/A 被误写 PASS | 无分母时容易把“0 错误”当通过 | 本文/签核模板强制写 `N/A`；Human/SEC 豁免单独记录 |
| 生产审批缺失 | 任何生产流量都未授权 | §5 全部门禁；当前 NOT APPROVED |

开放问题（需 Manager/Human 决定）：
1. 是否有可用的当前 LAB 主机/凭据？本机旧栈是否允许重建？
2. LAB QMS 用 mock 还是真实只读副本？若 mock，C 类证据的接受边界是什么？
3. 是否允许在 LAB governance 建 `tenant-lab-c1` 与测试 human/approver？由谁执行？
4. C1 B enforce 是否接受“C 类 N/A”豁免？若不接受，生产受控测试由谁批准、何时窗口？
5. B-1 的修复排期是否与 C1 B 并行？若 `AUTHZ_PEP_MODE=enforce` 先到，是否先停节点 DELIV 轮询？

## 8. 参考

- [C1 授权 B：24h Shadow 观测指标与 Enforce 签核清单](c1-b-shadow-observation-signoff.md)
- [C1 授权 B — T0 基线采集（2026-12-07）](c1-b-t0-baseline-20261207.md)
- [B-1：GET /api/v1/market/sessions 的 PDP DENY 与 HTTP 200 不一致](b-1-get-sessions-pdp-issue.md)
- [C1 Enforce 变更包（PREPARED / NOT RUN）](c1-enforce-readiness-package.md)
- [QMS 场景 B 规格](../contracts/phase2-p1-scenario-b-qms-quality-records.md)
- [QMS 工具实施注记](../contracts/phase2-p1-tool-implementation-notes.md)
- [QMS 运行手册](p1-tool-qms-runbook.md)
- [节点恢复任务卡](node-restore-node-win-1-card.md)
