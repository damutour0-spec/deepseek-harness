# P0-7 ERP MCP Adapter 契约（`eaagp.erp-mcp-adapter/v1`）

- 状态：**P0-7（task-67）实施契约 + task-68 前置闭合**（MCP 传输注册 / PDP Decision 落 `authorization_decisions` / dist 资源打包）+ **task-76 Oracle 直连**（`ERP_BACKEND=oracle-db`）+ **task-78 工具名映射/最小权限**（见 §4.7.4）+ **task-80 写门 PDP scope**（见 §6.2）+ **task-81 写门审批强校验/幂等持久化/W4·W5 语义**（见 §4.6/§6.3/§6.4）+ **task-83 写路径改 SSH 程序更新**（`ERP_WRITE_BACKEND=ssh-program`，见 §5.4）；additive，不改变 P0-1..P0-6 已冻结语义，不进入 `TARGET_ERROR_CODES`
- 日期：2026-11-25
- 负责卡：`EAAGP-PHASE2-P0` / P0-7（task-67 库面与写链；task-68 传输/落库/打包；task-76 Oracle DB 后端；task-78 DSH 工具名映射；task-80 写门 PDP scope；task-81 审批强校验与幂等持久化；task-83 SSH 程序写）
- 输入（权威）：
  - [P0-7 真实场景规格 v1.0](../planning/P0-7-ERP齐套检查场景-v1.0.md)（**Q1~Q3 已由 Human 2026-11-25 确认**）
  - [P0-7 ERP 接口准备清单](../planning/P0-7-ERP接口准备清单-2026-11-25.md)
  - [P0-3 Ontology Compiler/Validator 契约](./phase2-ontology-contract.md)（compiled JSON / M1-A 派生属性 / ToolRef 白名单）
  - [P0-4 Ontology 交付契约](./phase2-ontology-artifact-delivery.md)（Manifest `ONTOLOGY` / Agent 可读路径方案 A）
- 实现（全部新增，位于授权目录 `governance/src/integrations/**`）：
  - `erp-types.ts`、`erp-errors.ts`、`erp-config.ts`、`erp-secret.ts`、`erp-mapping.ts`
  - `erp-fixtures.ts`、`erp-transport.ts`、`erp-client.ts`、`erp-kitting.ts`
  - `erp-audit.ts`、`erp-write.ts`、`erp-adapter.ts`、`erp-asset.ts`、`erp-skill.ts`、`erp-index.ts`
  - **task-68**：`erp-decisions.ts`（Decision 落库 + 工具级 PDP 授权）、`erp-mcp-server.ts`（MCP JSON-RPC）、
    `erp-mcp-http.ts`（Fastify 生产路由）、`erp-mcp-stdio.ts`（DSH stdio 入口）；构建脚本 `governance/scripts/copy-erp-assets.mjs`
  - **task-76**：`erp-db-config.ts`（后端选择 + SecretRef 配置）、`erp-db-sql.ts`（SQL/字段映射单一来源）、
    `erp-db-oracle.ts`（thick init + 连接池 + 错误收敛）、`erp-db-source.ts`（`ErpDataSource` 实现）、
    `erp-db-kitting.ts`（`eaagp.check_kitting(workOrderNo)` 库面读取）
  - 资产：`erp-assets/ontology.erp-kitting.yaml`（`ontology.erp-kitting@0.2.0`）、`erp-assets/skill.erp-kitting.md`
- 测试：`governance/test/p07-erp-adapter-mock.test.mjs`、`p07-erp-adapter-negative.test.mjs`、`p07-erp-kitting-skill.test.mjs`、
  **task-68**：`p07-erp-mcp-transport.test.mjs`（传输/工具授权/假决策库）、`p07-erp-mcp-decisions-db.test.mjs`（真实 Postgres 落库 + stdio）、`p07-erp-dist-assets.test.mjs`（构建后 dist 资产）；
  **task-80**：`p07-erp-write-scope.test.mjs`（写门 `scope`/`data_scope` 租户隔离 + 写链回归；假策略库）
- **真实 ERP 联调 NOT RUN**（待 Human 提供测试环境/接口文档/凭证；见 §11）

---

## 1. 范围与非目标

**覆盖**：

1. 5 个 MCP 工具（3 读 + 1 计算 + 1 写）：工具名/输入 schema/输出形状/错误码；
2. GP5.1 字段映射：`sfb_file` / `sfa_file` / `img_file`（Q1~Q3 口径固化）；
3. 齐套判定（M1-A：`availableQty` / `shortQty`）与缺料清单；
4. 写操作安全链：PDP/PEP（复用既有 `evaluateDecision`）+ 审批策略钩子 + 幂等 + 审计 + 失败不报成功；
5. 真实模式基础设施：base URL/认证/超时/重试（只读）/限流/错误映射/SecretRef；
6. Mock 默认模式（诚实标记，不冒充真机）；
7. Ontology Skill 流程（读 Ontology → 调工具 → 输出 JSON）；
8. 与 P0-4/task-64 的 Agent 可读机制集成（BuildArtifact → 节点落盘 → prompt 索引 → 按 path 读取）；
9. **task-68**：MCP 传输与服务注册（生产 Fastify `POST /api/v1/integrations/erp/mcp` + stdio 入口）；
10. **task-68**：读/写工具的工具级 PDP 授权与 PDP Decision 落 `authorization_decisions`（内容寻址 id + `ON CONFLICT`）；
11. **task-68**：`erp-assets/**` 随 dist 打包（build 脚本 + Dockerfile 硬门禁）。

**明确不做**：

- ~~不注册 Fastify 路由、不改 `src/index.ts`~~（**仅 task-67 边界**；task-68 经 Manager 授权，只新增 `integrations/erp-mcp-http.ts` 的注册调用，不改既有路由/入口行为，不动 `src/v1.ts`）；
- 不改 `src/asset-production.ts`、不进 `TARGET_ERROR_CODES`、不改既有 SKILL provider 语义、不改 P0-1..P0-6 冻结契约（含 `action-registry` / `route-security` 冻结表：ERP MCP 路由走 handler 内 PDP，不登记 route-PEP）；
- 不注册 DSH 宿主 `ctx.ontologies` 服务（上游无该注册点，沿用 P0-4 §2.3 的 no-op 诊断）；
- 不调用真实 ERP、不部署、不 push；不实现真实 EAAGP Approval 服务对接（只留钩子）。

---

## 2. 模式：Mock 优先（默认）与 Real（显式）

| 项 | mock（默认） | real |
|---|---|---|
| 触发 | `ERP_ADAPTER_MODE` 未设置或 `=mock` | `ERP_ADAPTER_MODE=real` |
| 后端（task-76） | `ERP_BACKEND=mock`（或未设置） | `ERP_BACKEND=oracle-db`（推荐，Oracle 11g 直连）或 `http`（legacy REST） |
| 写后端（task-83） | mock fixture（绝不打 SSH/DB） | `ERP_WRITE_BACKEND=ssh-program`（默认，SSH 程序更新）或 `db-update`（回滚，旧 Oracle UPDATE） |
| 数据源 | 内置 fixture（内存） | Oracle：`sfb_file/sfa_file/img_file`（thick + Instant Client）；HTTP：`ERP_BASE_URL` |
| 输出标记 | 每个工具输出 `adapterMode:'mock'` + `fixture:'kitted'\|...` | `adapterMode:'real'`、`fixture:null` |
| 网络 | 绝不发起 | 仅访问配置的 Oracle 地址 / base URL |
| 生产守卫 | `NODE_ENV=production` 时拒绝启动，除非显式 `ERP_ALLOW_MOCK_IN_PRODUCTION=true` | 无此限制（需显式配置） |
| 用途 | 开发/测试/演示；**不得作为真机验收** | 真实联调（Oracle 只读已服务器验证；写 NOT RUN） |

- 后端与模式必须自洽：`mock` ↔ mock 模式；`http` / `oracle-db` ↔ real 模式；矛盾 → `ERP_CONFIG_INVALID`（fail-closed）；
- `ERP_BACKEND` 未设置时保持 task-67 兼容：mock 模式 → mock、real 模式 → http（legacy）；
  生产切 Oracle 必须显式 `ERP_BACKEND=oracle-db`；
- 模式拼写错误（非 `mock`/`real`）→ `ERP_CONFIG_INVALID`，不静默降级；
- mock 的写入只改内存 fixture；`erp-fixtures.ts` 的 `writes` 计数用于证据（重复写可见）。

---

## 3. 数据源与字段映射（Q1~Q3）

### 3.1 `sfb_file` 工单头（Q1：生产订单 = 工单）

| 工具字段 | GP5.1 字段 | 说明 |
|---|---|---|
| `workOrderNo` | `sfb01` | 主键；格式校验 `^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$` |
| `type` | `sfb02` | 工单型态（1/5/7/11/13/15） |
| `status` | `sfb04` | 1 确认 / 2 已发放 / 3 已发放已列印 / **4 已发料（旧写后端目标，Q2）** / 5 在制 / 6 完工待FQC / 7 完工入库 / 8 结案；**task-84：ssh-program 的 czzp003=发放，实测 1→2** |
| `productCode` | `sfb05` | 生产料件 |
| `version` | `sfb07` | 版本 |
| `qty` | `sfb08` | 生产数量（必须 > 0 才可齐套检查） |
| `plannedStart` | `sfb13` | 预计生产开始日 |
| `sourceOrderNo` | `sfb22` | 来源订单 |
| `sourceOrderLine` | `sfb221` | 来源订单项次 |
| `materialListGenerated` | `sfb23` | `'Y'` 才视为备料档已产生 |
| `line` | `sfb102` | 生产线 |

资料有效码：`sfbacti`（缺省视为有效；`N/0/false` → `ERP_VALIDITY_INVALID`；未知值 fail-closed）。

### 3.2 `sfa_file` 备料行

| 工具字段 | GP5.1 字段 | 说明 |
|---|---|---|
| `workOrderNo` | `sfa01` | 工单号 |
| `materialCode` | `sfa03` | 子件 |
| `originalQty` | `sfa04` | 原发数量 |
| `requiredQty` | `sfa05` | **应发数量（齐套需求主口径）** |
| `issuedQty` | `sfa06` | 已发数量 |
| `owedQty` | `sfa07` | 欠料数量（task-76 新增映射） |
| `unpreparedQty` | `sfa25` | 未备料量（参考） |
| `warehouse` | `sfa30` | 指定仓库（库存查询过滤；空 = 全部可用仓） |

资料有效码 `sfaacti`：任一行无效 → `ERP_VALIDITY_INVALID`（不静默丢弃，避免缺行导致“假齐套”）。

### 3.3 `img_file` 可用量（Q3）

```text
availableQty(material[, warehouse]) = SUM(img10)
  WHERE img01 = material
    AND img23 = 'Y'                 -- 仅可用仓；不限定 MRP 仓 img24
    [AND img02 = warehouse]         -- 仅当 sfa30 / 调用方指定仓库
-- 不扣安全库存 ima27（Q3）
-- 聚合和 < 0 时按 0 计（负库存不产生可用信用）
```

- 映射：`materialCode←img01`、`warehouse←img02`、`location←img03`、`lot←img04`、`qty←img10`、`availableFlag←img23`；
- 输出 `items[]`：`{materialCode, availableQty, warehouse, rowCount, warehouses[]}`（按料件升序）。

### 3.5 Oracle SQL 映射（task-76，`erp-db-sql.ts` 单一来源）

| 工具 / 用途 | SQL（Oracle 11g，绑定参数） | 绑定 | 列映射 |
|---|---|---|---|
| `erp.query_work_order` | `SELECT sfb01, sfb02, sfb04, sfb05, sfb07, sfb08, sfb13, sfb22, sfb221, sfb23, sfb102, sfbacti FROM sfb_file WHERE sfb01 = :workOrderNo` | `workOrderNo` | §3.1（+`sfb221`/`sfbacti` 供映射与有效性校验） |
| `erp.query_work_order_materials` | `SELECT sfa01, sfa03, sfa04, sfa05, sfa06, sfa07, sfa25, sfa30, sfaacti FROM sfa_file WHERE sfa01 = :workOrderNo ORDER BY sfa03, sfa30` | `workOrderNo` | §3.2（含 `sfa07→owedQty`） |
| `erp.query_inventory_availability` | `SELECT img01, img02, img03, img04, img10, img23 FROM img_file WHERE img01 IN (:material0, ...) AND img23 = 'Y' [AND img02 = :warehouse] ORDER BY img01, img02, img03, img04` | `material0..materialN`、可选 `warehouse` | §3.3 |
| `eaagp.check_kitting(workOrderNo)` | `SELECT s.sfa01, s.sfa03, s.sfa05, s.sfa30, s.sfaacti, NVL((SELECT SUM(i.img10) FROM img_file i WHERE i.img01 = s.sfa03 AND i.img23 = 'Y' AND (s.sfa30 IS NULL OR i.img02 = s.sfa30)), 0) AS available_qty FROM sfa_file s WHERE s.sfa01 = :workOrderNo ORDER BY s.sfa03, s.sfa30` | `workOrderNo` | `materialCode←sfa03`、`requiredQty←sfa05`、`warehouse←sfa30`、`availableQty←available_qty` |
| `erp.update_work_order_status`（**唯一 UPDATE**；仅 `ERP_WRITE_BACKEND=db-update` 回滚路径） | `UPDATE sfb_file SET sfb04 = '4' WHERE sfb01 = :workOrderNo AND sfb04 IN ('1', '2', '3')` | `workOrderNo` | `status←sfb04` |

约束：

- **默认写路径不含 SQL UPDATE**：task-83 起默认 `ERP_WRITE_BACKEND=ssh-program`（§5.4），
  `UPDATE sfb_file` 只在显式回滚 `ERP_WRITE_BACKEND=db-update` 时使用；
- **只允许这一条 UPDATE**：`erp-db-*.ts` 中只有 `erp-db-sql.ts` 出现 `UPDATE sfb_file`（测试 `p07-erp-db-oracle.test.mjs` 源码级断言）；
  目标状态 `'4'` 是 SQL 字面量，`targetStatus` 只做白名单校验、不进入 SQL；
- 所有值走绑定参数（`:workOrderNo` / `:material0..` / `:warehouse`），不接受调用方传入表名/列名；
- `img23='Y'` 是可用量唯一口径；`sfa30` 为空（Oracle 空串即 NULL）时统计全部可用仓，否则只统计指定仓；
- Oracle 11g 用 19.28 Instant Client **thick**（thin 不支持 11.2）；SQL 不使用 12c+ 专有语法（无 `FETCH FIRST`/identity 等）；
- 规范化：NUMBER → JS number（超出安全整数范围保持 string）、DATE → ISO 字符串（`toISOString()`）、结果列名统一小写后再走 `erp-mapping.ts`；
- 连接失败/查询失败/驱动缺失一律 `ERP_DB_*` fail-closed，不返回空数据、不降级 mock。

### 3.4 齐套判定（M1-A）

```text
组 = (materialCode, warehouse)
requiredQty(group)  = SUM(sfa05)                       -- 同组多行求和
availableQty(group) = 按行显式值 | 精确仓库聚合 | 全局聚合 | 0
shortQty(group)     = max(0, requiredQty - availableQty)
kitted = 所有组 shortQty == 0
```

对应 Ontology Rule：

- `kitting_full`：`WorkOrderMaterial.availableQty >= WorkOrderMaterial.requiredQty`
- `no_shortage`：`WorkOrderMaterial.shortQty == 0`

派生属性 `availableQty` / `shortQty` 声明为 `derived:true, derivedBy:eaagp.check_kitting`；
**Ontology 只声明，运行时计算在本 Adapter 的 `eaagp.check_kitting`**（P0-3 §10.6 边界）。

---

## 4. MCP 工具契约

### 4.1 传输与调用面

- 工具面（库面，task-67）：`listTools()` 返回 `name/title/description/inputSchema/annotations/write`；
  `callTool(name, args, { actor, approvalId?, requestId? })` 返回
  `{ isError, content:[{type:'text',text:JSON}], structuredContent }`；
- **MCP 传输（task-68）**：
  - HTTP（生产）：`POST /api/v1/integrations/erp/mcp`，JSON-RPC 2.0，`application/json` 响应；
    `GET`/`DELETE` 返回 405（`allow: POST`；本 server 不推送通知，不提供 SSE 长连接）；
  - stdio（DSH / 本地）：`node governance/dist/integrations/erp-mcp-stdio.js`（newline-delimited JSON-RPC）；
  - 协议子集：`initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`，
    支持 MCP `2025-06-18` / `2025-03-26` / `2024-11-05`（协商见 §4.7）；
  - 传输选择理由：现有依赖只有 Fastify + pg（无 `@modelcontextprotocol/sdk`）；server 不主动推送，
    JSON 响应分支即可被 MCP 客户端发现/调用，避免为 SSE 引入长连接/心跳/背压运维面；
- 未注册的工具 → `ERP_TOOL_NOT_FOUND`（MCP error 结果，不抛传输层）；
- `actor` 必须由服务端认证上下文注入（HTTP：`onRequest` 的 JWT/mTLS `req.auth`；
  stdio：受信 supervisor 通过进程环境注入）；**不接受请求体自报 actor/tenant**。

### 4.2 `erp.query_work_order`（读）

```json
// input
{ "workOrderNo": "WO20261124001" }
// output
{
  "adapterMode": "mock",
  "fixture": "kitted",
  "workOrder": { "workOrderNo": "...", "type": "1", "status": "2", "productCode": "...", "version": "A",
                 "qty": 100, "plannedStart": "...", "sourceOrderNo": "...", "sourceOrderLine": "1",
                 "materialListGenerated": true, "line": "L1" }
}
```

错误：`ERP_INVALID_ARGUMENT`、`ERP_NOT_FOUND`、`ERP_VALIDITY_INVALID`、`ERP_INVALID_RESPONSE`、`ERP_TIMEOUT`、`ERP_AUTH_FAILED`、`ERP_UNAVAILABLE`、`ERP_RATE_LIMITED`、`ERP_UPSTREAM_ERROR`、`ERP_SECRET_UNRESOLVED`、`ERP_AUDIT_UNAVAILABLE`。

### 4.3 `erp.query_work_order_materials`（读）

```json
// input
{ "workOrderNo": "WO20261124001" }
// output
{ "adapterMode": "mock", "fixture": "kitted", "workOrderNo": "...", "lines": [ /* 3.2 */ ] }
```

### 4.4 `erp.query_inventory_availability`（读）

```json
// input
{ "materialCodes": ["M-1001", "M-1003"], "warehouse": "W1" }
// output
{ "adapterMode": "mock", "fixture": "kitted",
  "items": [{ "materialCode": "M-1001", "availableQty": 60, "warehouse": "W1", "rowCount": 1, "warehouses": ["W1"] }] }
```

`materialCodes` 必填非空（≤200）；`warehouse` 可选（≤64）。

### 4.5 `eaagp.check_kitting`（内部计算，不写 ERP）

```json
// input
{
  "workOrderNo": "WO20261124001",
  "lines": [{ "materialCode": "M-1001", "requiredQty": 50, "warehouse": "W1" }],
  "availability": [{ "materialCode": "M-1001", "availableQty": 60, "warehouse": "W1" }]
}
// output
{
  "workOrderNo": "WO20261124001",
  "kitted": true,
  "shortages": [],
  "lines": [{ "materialCode": "M-1001", "warehouse": "W1", "requiredQty": 50, "availableQty": 60, "shortQty": 0, "covered": true }],
  "totals": { "requiredQty": 50, "availableQty": 60, "shortQty": 0 },
  "derivedBy": "eaagp.check_kitting",
  "rules": [{ "id": "kitting_full", "passed": true, "expression": "..." }, { "id": "no_shortage", "passed": true, "expression": "..." }],
  "adapterMode": "mock",
  "fixture": null
}
```

- `availability` 缺省时，工具**内部**按 `lines[].materialCode` 查询库存（仍只读）；显式传入时纯计算；
- 输入非法（空 lines / 负数量 / 缺料件号）→ `ERP_KITTING_INPUT_INVALID`；
- 该工具不判断工单状态/`sfb23`（属于 Skill/调用方的工单前置，见 §9）。

### 4.6 `erp.update_work_order_status`（写；两阶段 + 强制 Human 确认门）

**强制 Human 确认门（task-85，业务前提，写入工具描述与本契约）**：发放/发料是**高风险写操作**，
**必须由 Human 在对话中明确回复“发放/确认发放”后，才可调用本工具**；齐套结论、缺料清单、PDP/审批通过、
系统建议均**不构成**发放授权。该门是调用前置条件，**不替代** PDP/PEP + 非自审审批（task-81）+ 幂等 + 审计，
也不提供任何“跳过确认”的参数或旁路。

```json
// input（task-85：两阶段 target；release 为默认）
{ "workOrderNo": "AEMF-21120002", "target": "release",
  "idempotencyKey": "eaagp-release:AEMF-21120002:1", "approvalId": "appr-..." }
{ "workOrderNo": "AEMF-21120002", "target": "issue4",
  "idempotencyKey": "eaagp-issue4:AEMF-21120002:1", "approvalId": "appr-..." }
// 旧调用方兼容：targetStatus='4' 仍接受但被忽略；省略 target 等价 release
{ "workOrderNo": "AEMF-21120002", "targetStatus": "4", "idempotencyKey": "...", "approvalId": "..." }
// output（release 实测语义：发放 sfb04 1→2；Manager 2026-11-25）
{ "adapterMode": "real", "fixture": null, "workOrderNo": "AEMF-21120002",
  "target": "release", "changed": true, "fromStatus": "1", "toStatus": "2", "reason": "...",
  "idempotencyKey": "...", "replayed": false, "reasonCode": "STATUS_CHANGED",
  "writeMode": "ssh-program",
  "program": { "exitCode": 0, "code": "E000", "target": "release", "expectedTo": "2",
               "statusFrom": "1", "statusTo": "2", "alreadyReleased": false,
               "stdout": "E000|发放成功 sfb04 1->2, sfb24=N", "stderr": "", "truncated": false, "durationMs": 2660 },
  "requestedTargetStatus": "4", "notice": "TARGET_STATUS_IGNORED_PROGRAM_DECIDES",
  "decision": { "effect": "PERMIT", "reasonCode": "EXPLICIT_ALLOW", "decisionId": "dec_...", "policyVersion": "pol_...", "policyDigest": "sha256:..." },
  "auditEventIds": ["audit_...", "audit_..."] }
```

**两阶段 target（task-85；程序 `czzp003.42r <工单号> <target>`，Manager 已读源码 `c_asf_release.4gl`）**

| target | 程序 argv | 允许写前 `sfb04` | 成功输出（`E000`） | 成功后 `sfb04` | `already_released` |
|---|---|---|---|---|---|
| `release`（默认） | `release` | 1/2/3/4 | `E000\|发放成功 sfb04 <from>->2, ...` | 2 | 报告 `sfb04=2/3/4` |
| `issue4` | `issue4` | 2/3/4 | `E000\|标记成功 sfb04 <from>->4` | 4 | 报告 `sfb04=4` |

- **成功判定** = 程序 `E000` **且** Oracle 回读 `sfb04` 等于程序报告的目标状态（release→2；issue4→4）；
- **`already_released` = 幂等成功**：`changed=false` + `reasonCode="ALREADY_AT_TARGET_STATUS"`（审计 `UNCHANGED`），不是错误；
- **两阶段是不同操作**：幂等载荷哈希与 PDP requestHash 均纳入 `target`；同键跨 target → `ERP_IDEMPOTENCY_KEY_REUSED`（409）；
  同键同 target → 重放首次结果（`replayed=true`）；
- 失败不报成功（输出码映射见 §5.4 / §7）；`ATTEMPTED` 审计的 `toStatus` 保持 `null`（不伪造目标），
  成功/失败审计写**实际** `fromStatus/toStatus` + `detail.target`/`detail.programCode`/`statusTransition`。

状态语义（task-83/84/85 起按写后端与 target 区分；审计 `fromStatus`/`toStatus` 使用**实际值**）：

| 写后端 | 当前 `sfb04` | 行为 |
|---|---|---|
| `ssh-program` release | `1` | 授权+审批后执行程序；`changed:true`、`reasonCode:"STATUS_CHANGED"`、`toStatus:"2"` |
| `ssh-program` release | `2` / `3` / `4` | 程序返回 `already_released` → 成功包络 `changed:false` + `ALREADY_AT_TARGET_STATUS`（审计 UNCHANGED；`toStatus` 为当前状态） |
| `ssh-program` issue4 | `2` / `3` | 授权+审批后执行程序；`changed:true`、`toStatus:"4"` |
| `ssh-program` issue4 | `4` | 程序返回 `already_released` → `changed:false` + `ALREADY_AT_TARGET_STATUS` |
| `ssh-program` 任一 target | 不在该 target 允许前置（release 5+；issue4 1/5+） | `ERP_STATUS_TRANSITION_DENIED`（409），不执行程序 |
| `ssh-program` | 程序 `E003` 状态不允许 / `E004` 无备料（仅 release） / `E009` SQL 错误 | 见 §5.4 映射（不报成功） |
| `ssh-program` | 其他/缺失 | `ERP_INVALID_RESPONSE` 或 `ERP_PROGRAM_VERIFY_FAILED`（fail-closed） |
| `db-update` / HTTP / mock（旧） | `1` / `2` / `3` | 授权+审批通过后写为 `4`，`changed:true`、`reasonCode:"STATUS_CHANGED"` |
| `db-update` / HTTP / mock（旧） | `4` | **成功包络** `changed:false` + `reasonCode:"ALREADY_AT_TARGET_STATUS"`（**不是错误**）：不写 ERP、不要求授权/审批，审计 `UNCHANGED / ALREADY_AT_TARGET_STATUS`；同键重放见 §6.4 |
| `db-update` / HTTP / mock（旧） | `5` / `6` / `7` / `8` | `ERP_STATUS_TRANSITION_DENIED`（409），不改状态 |
| `db-update` / HTTP / mock（旧） | 其他/缺失 | `ERP_INVALID_RESPONSE`（fail-closed） |

**`targetStatus` 语义（task-84 决策 A：可选/忽略；task-85 保持不变）**：

- ssh-program 下 `targetStatus` **可选且被忽略**：本次操作由两阶段 `target` 决定（`release` / `issue4`）。
- **既有调用方传 `'4'` 不再被拒绝、也不再作为期望**：值被忽略，输出 `requestedTargetStatus` + `notice='TARGET_STATUS_IGNORED_PROGRAM_DECIDES'`；
  传 `'2'` 或任意其它值同样忽略（不返回 422）。理由：历史调用方（Skill、runbook、E2E 脚本、已部署客户端）都传 `'4'`，
  拒绝只会破坏兼容且没有安全收益；防重复写入仍由幂等键 + 两阶段 target 前置 + 审批负责。
- 旧后端（`db-update` / HTTP / mock）仍只允许 `'4'`；其他值 → `ERP_TARGET_STATUS_INVALID`（422）。
- **W5（task-81）**：旧后端非法 target 是入参拒绝，但**必须先留审计**（`erp.work_order.status_change`，`outcome=DENIED`，
  `reasonCode=ERP_TARGET_STATUS_INVALID`，`detail.validation="targetStatus"`）；审计不可用 → `ERP_AUDIT_UNAVAILABLE`（fail-closed）。
- **task-85 `target` 非法**（非 `release`/`issue4`）：同样先留审计（`outcome=DENIED`，`detail.validation="target"`，
  `detail.target` 为原文），再返回 `ERP_TARGET_STATUS_INVALID`（422），不触达 ERP；键未进入幂等 begin，可用同键修正重试。
- actor/工单号本身非法时无法归属审计（无租户/无工单）——这是唯一“无审计行”的入参拒绝口径。

幂等键必填：`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`；缺失 → `ERP_IDEMPOTENCY_KEY_REQUIRED`。
写门审批：默认 join `approval` 表强校验（存在/approved/tool/SoD），见 §6.3；失败码 `ERP_WRITE_APPROVAL_INVALID`。
**写实现（task-83 / task-84 / task-85）**：授权/审批/幂等/写前审计通过后，默认在 ERP 主机执行 Tiptop 程序
`fglrun /u1/topprod/topcust/czz/42r/czzp003.42r <工单号> <target>`（`ERP_WRITE_BACKEND=ssh-program`）。
程序 `E000` 后适配器解析目标状态并**回读 Oracle `sfb04` 必须等于该值**（release→2；issue4→4；`already_released`→当前状态）；
程序/SSH/回读失败不报成功（§5.4 / §7）。`db-update` 为显式回滚开关（保留 task-76 的 Oracle UPDATE，目标仍为 `'4'`）。

### 4.7 MCP 传输与工具级授权（task-68）

#### 4.7.1 端点与协议

| 项 | HTTP（生产） | stdio（DSH/本地） |
|---|---|---|
| 入口 | `POST /api/v1/integrations/erp/mcp` | `node dist/integrations/erp-mcp-stdio.js`（或 `node --import tsx src/integrations/erp-mcp-stdio.ts`） |
| 帧 | JSON-RPC 2.0（单条或 batch），`application/json` 响应 | newline-delimited JSON-RPC（stdout 只写协议帧，日志走 stderr） |
| SSE | 不提供：`GET`/`DELETE` → 405 `allow: POST` | 不适用 |
| 注册 | `src/index.ts` → `buildGovernanceApp()` → `registerErpMcpRoutes(app, pool)` | 独立进程入口（不随治理面启动） |
| 身份 | `onRequest` 的 JWT/mTLS `req.auth` → `ErpActor`（tenant 必填） | 进程环境 `ERP_MCP_ACTOR_KIND/SUBJECT/TENANT/ROLES`（受信 supervisor 注入） |
| 决策库 | 治理面 `pool`（`DATABASE_URL`） | `DATABASE_URL`；缺失 → 工具调用 fail-closed |

- 协议版本协商：客户端版本 ∈ `2025-06-18` / `2025-03-26` / `2024-11-05` → 回显；否则返回 server 最新版本；
- `initialize.capabilities.tools.listChanged=false`（不推送工具变更）；
- 通知（`notifications/initialized` 等）不产生响应；HTTP 纯通知请求 → 202 空体；
- 错误：非法请求 `-32600`、未知方法 `-32601`、缺工具名 `-32602`、内部错误 `-32603`；
  未认证/无租户 → HTTP 401（`-32001`）；runtime 配置不可用 → HTTP 503（`-32002`，如生产默认 mock 被拦截）；
- runtime **懒构造**：生产默认 mock（未显式 `ERP_ALLOW_MOCK_IN_PRODUCTION=true`）不会阻断治理面启动，
  只让 MCP 调用返回 `ERP_CONFIG_INVALID` / `ERP_MOCK_FORBIDDEN_IN_PRODUCTION`（fail-closed，不静默降级）。

#### 4.7.2 每个工具调用都先过工具门 PDP

```text
tools/call
  → 工具存在性（未知 → ERP_TOOL_NOT_FOUND）
  → 服务端 actor 存在（HTTP 已由 onRequest 认证；stdio 无 actor → AUTHORIZATION_UNAVAILABLE）
  → PDP 工具门 evaluateDecision：
      action   = erp.tool.invoke
      resource = erp-tool:<toolName>
      （读/写工具一致；Ontology ToolRef/注入≠授权）
  → Decision 写 authorization_decisions（内容寻址 id + ON CONFLICT DO NOTHING）
      · 写失败 → fail-closed（AUTHORIZATION_UNAVAILABLE，工具不执行）
  → DENY → ERP_TOOL_DENIED（403；PDP 不可用/未认证 → ERP_AUTHORIZATION_UNAVAILABLE 503）
  → PERMIT → Adapter.callTool(...)
      · 工具门 decisionId/policyVersion/policyDigest 作为调用上下文透传；
        读/计算工具把它们写入自己的 ERP 审计事件（task-72/F-03）
      · 写工具再走写门：action=erp.update_work_order_status、resource=erp.work-order:<workOrderNo>
        （task-67 既有链：PDP + 审批 + 幂等 + 审计；写门 Decision 同样落库）
```

- 一次写调用最多产生 **两行** Decision（工具门 + 写门，`request_id` 相同）；
- 读工具没有写门行（不写 ERP），但同样有工具门行与 ERP 审计事件；
- 工具门拒绝时不触达 Adapter（无 ERP 读/写、无 ERP 审计事件）——决策行即证据。
- **策略基线（task-69）**：工具门 action `erp.tool.invoke` 已在 `pdp.ts` 登记 policy-as-code 显式 allow
  （`BUILTIN_ERP_TOOL_POLICY_ROWS`：`admin` / `tenant-gateway-admin` / `tenant-admin` → `erp-tool:*`），
  生产不再“默认全拒”；普通成员/其他角色仍需 DB `policy` 显式 allow，未命中仍 DENY（默认拒绝不放宽）；
- **跨租户（task-69 工具门 / task-80 写门）**：两道门都把主体租户作为 PDP `scope`，`data_scope` 限定的 DB allow 只在同租户命中，
  异租户 → `NO_MATCHING_POLICY`；`data_scope IS NULL/'*'` 的部署行与基线行行为不变；主体租户缺失 → 写门 fail-closed
  （DENY `NO_TENANT_SELECTED`，不读策略、不写 ERP）。

#### 4.7.3 stdio 配置（DSH 侧接入）

```text
DATABASE_URL=postgres://...                       # 必填：policy + authorization_decisions
ERP_MCP_ACTOR_KIND=service                        # human|node|service|runtime（默认 service）
ERP_MCP_ACTOR_SUBJECT=<服务主体 id>               # 必填（否则工具调用 fail-closed）
ERP_MCP_ACTOR_TENANT=<tenant id>                  # 必填
ERP_MCP_ACTOR_ROLES=erp-operator                  # F-04 工具门基线角色（human/service）；其他角色需 DB allow
ERP_ADAPTER_MODE=mock                             # 默认 mock；mock 输出 adapterMode='mock'
```

- F-04：`erp-operator` 已由 `pdp.ts` 基线登记为工具门 allow（human/service），E2E 无需 DB 种子；
  写门仍按 §14.3 登记；node/runtime 身份仍需具体主体的 DB allow。

- DSH/客户端以 MCP stdio server 配置项启动上述命令；`initialize`→`tools/list` 可在无 actor/无数据库时用于发现，
  但 `tools/call` 必须满足 actor + 决策库，否则 fail-closed；
- **真实 DSH GUI 内 MCP server 注册 NOT RUN**（需要修改用户 profile/宿主配置，不在本卡授权目录）；
  协议级发现/调用已由 `p07-erp-mcp-decisions-db.test.mjs` 的子进程测试证明。

#### 4.7.4 DSH 工具名映射与最小权限（task-78，P0-7 B2）

岗位 preset 的 `permission-pep.config.toolAllow` 是**逻辑名**（`erp.query_work_order`），DSH 实际注册名是
`mcp__erp__erp_query_work_order_0a27ca4f842a`。`permission-pep` 在 activation 时按公共名规则把逻辑名
解析为 DSH 注册名，再从可见性中 deny 掉未授权的 `mcp__*`，并在调用期用 guard 动态拒绝（fail-closed）；
基础工具（`read`/`write`/…）保持可见，写工具授权语义不变。完整规则、证据字段与 fail-closed 策略见
[DSH MCP 工具名映射与最小权限契约](./dsh-tool-name-mapping.md)。
验收证据：`plugin:mfg/permission-pep/activated.data.toolAllowResolved / visibleTools`（runbook §4.6.1）；
**真机 E2E 复跑 NOT RUN**（本地真实 DSH + mock MCP 已覆盖）。

### 4.8 工具结果统一模式标注（task-72 / QA F-02）

所有 `tools/call` 结果（成功、ERP 工具错误、工具门拒绝、未知工具）都带模式标识，additive：

```json
{
  "isError": true,
  "structuredContent": {
    "error": { "domain": "erp", "code": "ERP_NOT_FOUND", "message": "...", "status": 404, "retryable": false,
               "details": { "workOrderNo": "WO-...", "adapterMode": "mock" } },
    "_meta": { "adapterMode": "mock", "fixture": null }
  },
  "content": [{ "type": "text", "text": "{...与 structuredContent 相同...}" }]
}
```

- `_meta.adapterMode` 恒为 `mock` / `real`（取自 Adapter 实际模式，不是配置猜测）；
- `_meta.fixture`：成功结果取顶层 `fixture`（如 `kitted`）；错误结果只在错误 `details` 已有字符串 fixture 时回填；
  未命中任何 fixture，或未触达 Adapter（授权拒绝/未知工具）时为 `null` —— **不伪造 fixture**；
- 错误结果另在 `error.details.adapterMode` 标注；`details` 其余字段与既有形状兼容；
- 直接调用库面 `adapter.callTool()` 也返回同样 `_meta`（MCP/嵌入方同一形状）；
- 该字段用于可观测性，不参与授权/审计判定；审计事实仍以 `erp_audit_event.adapter_mode` 为准。

---

## 5. 真实模式基础设施

### 5.1 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `ERP_ADAPTER_MODE` | `mock` | `mock` / `real` |
| `ERP_BACKEND` | 未设置 → mock↔mock / real↔http | `mock` / `http`（legacy REST） / `oracle-db`（task-76，推荐真机）；显式值时与 mode 必须自洽 |
| `ERP_BASE_URL` | 无 | http 后端 real 必填；绝对 http(s) URL |
| `ERP_AUTH_TYPE` | 无 | `apikey` / `basic` / `oauth2`（OAuth2 只支持静态 token；refresh NOT RUN） |
| `ERP_API_KEY_SECRET` | 无 | 真实 key 的 SecretRef，如 `env:ERP_API_KEY_VALUE` / `file:/etc/eaagp/erp.key`（值变量名不要用 `ERP_API_KEY`，见下） |
| `ERP_API_KEY_HEADER` | `x-api-key` | API Key 请求头**名**（普通字符串，非 SecretRef；须为合法 HTTP token） |
| `ERP_BASIC_USERNAME` / `ERP_BASIC_PASSWORD_SECRET` | 无 | Basic 认证 |
| `ERP_OAUTH_TOKEN_SECRET` | 无 | Bearer token |
| `ERP_TIMEOUT_MS` | `15000` | 100..120000 |
| `ERP_MAX_RETRIES` | `2` | 0..5；**只对只读请求生效** |
| `ERP_RETRY_BASE_DELAY_MS` | `200` | 线性退避 |
| `ERP_RATE_LIMIT_MAX` / `_WINDOW_MS` | `20` / `1000` | 令牌窗口限流 |
| `ERP_REQUIRE_WRITE_APPROVAL` | `true` | 写操作默认要求审批（P0-7 场景 §8） |
| `ERP_ALLOW_MOCK_IN_PRODUCTION` | `false` | 生产显式允许 mock 的例外开关 |
| `ERP_TENANT_ID` | 空 | 可选默认租户（调用者 tenant 优先） |
| `ERP_WORK_ORDER_PATH` 等 4 个 | `/api/erp/...` | 端点模板（含 `{workOrderNo}`），**真实接口形态待 ERP 文档确认（NOT RUN）** |
| `ERP_DB_CONNECT_STRING` | 无 | oracle-db 必填；EZConnect/TNS（如 `192.168.1.246:1521/topprod`），禁止内嵌 user/password |
| `ERP_DB_USER` | 无 | oracle-db 必填（`LCCS`）；SecretRef 文件若也含 user 必须一致 |
| `ERP_DB_PASSWORD_SECRET` | 无 | oracle-db 必填；`env:<NAME>` / `file:<path>`；文件可为纯口令或 `{"user":"...","password":"..."}` |
| `ERP_DB_CLIENT_LIB_DIR` | `/opt/oracle/instantclient_19_28` | Instant Client 目录（thick init；thin 不支持 11.2） |
| `ERP_DB_POOL_MIN` / `ERP_DB_POOL_MAX` | `1` / `4` | 连接池大小 |
| `ERP_DB_POOL_TIMEOUT_S` | `60` | 池内空闲连接回收秒数 |
| `ERP_DB_QUEUE_TIMEOUT_MS` | `15000` | 获取连接排队超时 |
| `ERP_DB_QUERY_TIMEOUT_MS` | `15000` | 单次查询 OCI callTimeout |
| `ERP_DB_PASSWORD` | 禁止 | **明文哨兵**：出现即 `ERP_DB_CONFIG_INVALID`（不区分后端） |
| `ERP_WRITE_BACKEND` | `ssh-program` | **task-83**：`ssh-program`（默认，SSH 程序更新） / `db-update`（回滚，旧 Oracle UPDATE）；拼写错误 → `ERP_CONFIG_INVALID` |
| `ERP_SSH_HOST` / `ERP_SSH_PORT` | `192.168.1.246` / `22` | 程序写目标主机/端口 |
| `ERP_SSH_USER` | `tiptop` | SSH 用户（`/bin/ksh`） |
| `ERP_SSH_PASSWORD_SECRET` | `file:/run/secrets/erp-ssh.json` | 口令 SecretRef（`env:<NAME>` / `file:<path>`）；文件可为纯口令或 `{"user":"...","password":"..."}` |
| `ERP_SSH_HOST_KEY_SHA256` | 无（未配置 → 首次写 fail-closed） | **必须 pin** 的 OpenSSH SHA256 主机密钥指纹（`SHA256:<base64>` 或 64 hex）；不匹配即拒绝 |
| `ERP_SSH_READY_TIMEOUT_MS` / `ERP_SSH_EXEC_TIMEOUT_MS` | `60000` / `60000` | 连接就绪/单次程序执行超时（1000..300000） |
| `ERP_SSH_PASSWORD` | 禁止 | **明文哨兵**：出现即 `ERP_CONFIG_INVALID` |

**凭证明文拒绝**：`ERP_API_KEY` / `ERP_PASSWORD` / `ERP_OAUTH_TOKEN` 直接出现 → `ERP_CONFIG_INVALID`；
配置对象只保存 `SecretRef`（`env:<NAME>` / `file:<path>`），解析值只在请求头构造时短暂存在。

**API Key 认证（task-74 修正）**：`ERP_AUTH_TYPE=apikey` 时，

- `ERP_API_KEY_HEADER` 是请求头**名**（默认 `x-api-key`；可设 `X-ERP-Api-Key` 等），由 env 以普通字符串提供，
  **不是**凭证、**不**接受 SecretRef；写成 `env:...` 会 `ERP_CONFIG_INVALID`（避免把引用名当头发送）；
- 真实 key 值仍只经 `ERP_API_KEY_SECRET`（`env:<NAME>` / `file:<path>`）引用；
  承载值的环境变量**不要**命名为 `ERP_API_KEY`（该名字是“明文凭证”哨兵，出现即拒绝），
  例如 `ERP_API_KEY_SECRET=env:ERP_API_KEY_VALUE` + `ERP_API_KEY_VALUE=<真实 key>`；
- `basic` / `oauth2` 的 `*_SECRET` 语义不变。

### 5.2 HTTP 语义

- 响应信封兼容 `{data:[...]}` / `{data:{...}}` / 数组 / 直接对象；非 JSON/缺字段 → `ERP_INVALID_RESPONSE`；
- **重试**：仅 `idempotent:true`（GET）且错误可重试（超时/不可用/407? 5xx/429）时线性退避；
  **写请求（POST）永不自动重试**（写失败人工介入，P0-7 场景 §5）；
- **超时**：每次尝试独立 `AbortController`；
- **限流**：窗口内最多 `maxRequests`，超出等待窗口释放（可注入时钟/睡眠，测试可验证）；
- **错误映射**：401/403→`ERP_AUTH_FAILED`；404→`ERP_NOT_FOUND`；409→`ERP_WRITE_CONFLICT`；
  429→`ERP_RATE_LIMITED`；5xx→`ERP_UPSTREAM_ERROR`；非 JSON→`ERP_INVALID_RESPONSE`；网络/中止→`ERP_UNAVAILABLE`/`ERP_TIMEOUT`；
- **信息最小化**：错误 message 只含操作名/上游状态码，不含凭证/URL/响应正文；配置视图只含引用名。

---

### 5.3 Oracle 直连后端（task-76，`ERP_BACKEND=oracle-db`）

**目标环境（Manager 实测确认）**

| 项 | 值 |
|---|---|
| 数据库 | Oracle **11g 11.2.0.3**，`192.168.1.246:1521`，`SERVICE_NAME=topprod` |
| 账号 / schema | `LCCS`（密码只经 SecretRef；不复述明文） |
| 客户端 | 服务器 `/opt/oracle/instantclient_19_28`（sqlplus 实测可连）；**thin 不支持 11.2 → 必须 thick** |
| 驱动 | `governance/package.json` dependencies `oracledb@^6.9.0`（容器 `npm ci --omit=dev` 安装，镜像含 `libaio1`） |
| 凭证 | 服务器 SecretRef 文件 `/opt/eaagp/.runtime/security/erp-oracle.json`（root 600，`{"user":"LCCS","password":"..."}`），容器只读挂载为 `/run/secrets/erp-oracle.json` |

**实现分层**

```text
erp-db-config.ts   后端选择（mock/http/oracle-db）+ SecretRef/池参数解析（明文拒绝）
  → erp-db-oracle.ts   lazy thick init(initOracleClient({libDir})) + createPool + execute 错误收敛
    → erp-db-source.ts   ErpDataSource（selectWorkOrder/selectMaterials/selectInventory/updateWorkOrderStatus/selectKitting）
      → erp-client.ts / erp-adapter.ts   与 mock/http 同一映射/工具/写链（PDP+审批+幂等+审计不变）
erp-db-sql.ts      SQL + 列映射单一来源（契约 §3.5）
```

- 连接池懒创建：adapter 构造只校验配置；首次工具调用解析 SecretRef → thick init → `createPool`
  （`poolMin/poolMax/poolTimeout/queueTimeout`），任意失败 → `ERP_DB_*` fail-closed；
- 每次操作 `getConnection()` → 设置 `callTimeout` → `execute(bindParams, {outFormat:OUT_FORMAT_OBJECT})` → `close()`；
- **只读工具只有 SELECT**；写工具只有 §3.5 一条 UPDATE，`autoCommit=true`（单语句原子），写后复核 `sfb04='4'`；
- 连接失败/驱动缺失/Instant Client 初始化失败/查询失败都不会静默返回空数据或 mock。

**写工具 rowcount 分支（不把“没改到”报成功）**

| UPDATE 结果 | 再查当前 `sfb04` | 返回 |
|---|---|---|
| `rowsAffected=1` 且复核为 `'4'` | — | `{row, changed:true}`（写链再记审计/幂等） |
| `rowsAffected=0` | 无行 | `ERP_NOT_FOUND`（`details.reasonCode='NOT_FOUND'`） |
| `rowsAffected=0` | `'4'` | `ERP_WRITE_CONFLICT`（`ALREADY_AT_TARGET`，并发已变更；不报成功） |
| `rowsAffected=0` | `'1'/'2'/'3'` | `ERP_WRITE_CONFLICT`（`STATUS_NOT_CHANGED`） |
| `rowsAffected=0` | 其他（`5+`/空） | `ERP_STATUS_TRANSITION_DENIED`（`STATUS_TRANSITION_DENIED`） |
| `rowsAffected>1` | — | `ERP_DB_WRITE_ROWCOUNT_ANOMALY` |
| `targetStatus != '4'` | — | `ERP_TARGET_STATUS_INVALID`（不执行 UPDATE） |

**SecretRef 放置 / 权限 / 轮换（部署侧，见 runbook §10）**

```text
/opt/eaagp/.runtime/security/erp-oracle.json   root:root 0600（不得进仓库/镜像/.env.prod）
compose: ../.runtime/security:/run/secrets:ro
env: ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json
```

- 轮换：替换文件内容（保持 0600）→ 滚动重建 governance 容器（连接池在进程内，旧连接需重建才使用新口令）；
- 错误/审计/配置视图只出现 `file:/run/secrets/erp-oracle.json` 引用名，永不出现口令；
- 配置视图 `adapter.configView.db` 只含 connectString/user/passwordRef/libDir/池参数，`thick:true`。

**验证边界**

- 服务器 `sqlplus` **只读**验证已执行（工单/备料/库存/齐套 SQL；AEMF-21120001 全齐、AEMF-21120022 缺 4）；
- **真实 UPDATE NOT RUN**（开发不直接改生产 ERP 数据；由 Manager 在变更窗口协调 A4 测试工单执行）；
- 容器构建/部署 NOT RUN（需 Manager 窗口；Dockerfile 已加 `libaio1` + Instant Client 挂载/env）。

---

### 5.4 SSH 程序写后端（task-83 / task-84 / task-85，`ERP_WRITE_BACKEND=ssh-program`，默认）

**背景（Human 2026-11-25 决策 + Manager 2026-11-25 实测）**：齐套检查后的工单状态更新改为 **ERP 程序更新**，不再用 Oracle `UPDATE sfb_file`；
读工具（工单/备料/库存/齐套）仍走 Oracle DB（§5.3 不变）。写链（PDP + 审批 + 幂等 + 审计）不变，
仅把“执行层”从 DB UPDATE 换成 ERP 主机上的 Tiptop 程序。
**task-84 语义修正**：`czzp003` 是**发放**程序（`E000|发放成功 sfb04 1->2, sfb24=N`，rc=0），
Oracle `sfb04` 实测 **1→2**；旧实现把 `E000` 当未知码 → `ERP_PROGRAM_FAILED`（实际已写成功、幂等误记 FAILED），本卡修正。
**task-85 两阶段**（Manager 已读源码 `c_asf_release.4gl`；生产模块 `/u1/topprod/topcust/czz/42m/czzp003.42m` 同逻辑）：
程序第二个 argv = `target`，`release`（默认）`sfb04 '1'→'2'`，`issue4` `sfb04 '2'/'3'→'4'`；
程序对已发放状态返回 `E000|already_released sfb04=<2|3|4>`（幂等成功，`changed=false`）。
**Human 确认门（强制）**：发放/发料是高风险写，必须 Human 明确回复“发放/确认发放”后才可调用；齐套结论不构成授权（§4.6）。

**目标环境（Manager 实测确认）**

| 项 | 值 |
|---|---|
| ERP 主机 | `192.168.1.246:22`，用户 **`tiptop`**，shell `/bin/ksh`，生产环境 **topprod** |
| 算法 | **必须允许旧 `ssh-rsa`**（`algorithms.serverHostKey` 显式含 `ssh-rsa`；KEX 含 group14-sha1/group1-sha1） |
| 运行环境 | `. /u1/usr/profile/profile.topprod >/dev/null 2>&1`；`fglrun` = `/u1/genero/fgl/bin/fglrun`（Genero DVM 2.40.03） |
| 程序 | `/u1/topprod/topcust/czz/42r/czzp003.42r`（等价 `fglrun c czz czzp003`）；两阶段 target=`release`/`issue4` |
| 成功输出（实测） | `E000\|发放成功 sfb04 1->2, sfb24=N`；exitCode=0；durationMs≈2660 |
| 口令 | SecretRef 文件 `/opt/eaagp/.runtime/security/erp-ssh.json`（root 0600，`{"user":"tiptop","password":"..."}`），容器只读挂载 `/run/secrets/erp-ssh.json` |
| 主机密钥 pin | `SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE`（2026-11-25 `ssh-keyscan -t rsa` 实测） |

**固定命令模板（外部不可拼接 shell；task-85 显式第二 argv）**

```text
. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./czzp003.42r '<WO>' '<target>'
```

- 工单号白名单 `^[A-Za-z0-9_-]{1,32}$`（Manager 指定）；`target` 只允许 `release` / `issue4`（大小写/空白归一）；
  两者均作为**单引号独立 argv**传入；profile/工作目录/程序路径均为常量，
  命令中没有任何其它调用方片段（防命令注入；不经过 `sh -c` 的额外拼接）；
- ssh2 密码认证；`readyTimeout` 与单次 exec 超时默认 60s；连接失败/认证失败/主机密钥不匹配/超时均 fail-closed；
- `hostVerifier` 计算主机密钥 SHA256 并**精确比对 pin**；未配置 pin 或指纹不匹配 → 拒绝连接（不盲目 accept）。

**实现分层**

```text
erp-ssh-config.ts    ERP_WRITE_BACKEND + ERP_SSH_* 解析/SecretRef/明文拒绝/pin 规范（不触达网络）
  → erp-ssh-program.ts  固定模板（两阶段 target）+ ssh2 客户端 + 输出解析/脱敏
                        （E000 成功码、already_released、E001/E002/E003/E004/E009、sfb04 from->to 解析）
    → erp-ssh-write.ts   数据源装饰器：只覆盖 updateWorkOrderStatus；按 target 调程序后
                         **解析报告状态 + 回读 Oracle** 校验（release→2；issue4→4；already_released→当前状态）
      → erp-client.ts / erp-adapter.ts   写链（PDP+审批+幂等+审计）不变，审计增加 writeMode/target/programCode/实际 from-to
```

**结果映射（失败不得报成功）**

| 程序结果 | 返回 |
|---|---|
| `E000\|发放成功 sfb04 <from>->2`（release）或 `E000\|标记成功 sfb04 <from>->4`（issue4），回读 `sfb04 == to` | `changed:true`、`reasonCode='STATUS_CHANGED'`、`writeMode='ssh-program'`、`target`/`fromStatus`/`toStatus` 为实际值（release 1→2；issue4 2/3→4）、`program.statusFrom/statusTo` 摘要 |
| `E000\|already_released sfb04=<x>`（release 2/3/4；issue4 4），回读 `sfb04 == x` | 幂等成功包络：`changed:false`、`reasonCode='ALREADY_AT_TARGET_STATUS'`、`program.alreadyReleased=true`、审计 `UNCHANGED`（`statusTransition='x->x'`） |
| `E000\|...` 但输出没有可解析的目标状态 | `ERP_PROGRAM_VERIFY_FAILED`（`details.reasonCode=TRANSITION_UNPARSEABLE`；不猜目标） |
| `E000\|...` 报告状态与该 target 契约不符（release 非 2 / issue4 非 4；already_released 超出对应集合） | `ERP_PROGRAM_VERIFY_FAILED`（`details.reasonCode=TARGET_MISMATCH`；带 `target`/`expected`/`actual`） |
| `E000\|...`，回读缺失/读失败/`sfb04 != 报告状态` | `ERP_PROGRAM_VERIFY_FAILED`（`details.reasonCode=READBACK_MISSING/READBACK_FAILED/STATUS_MISMATCH`；带 `expected`/`actual`/`programFrom`/`programTo`） |
| `E001\|...`（无论 rc） | `ERP_NOT_FOUND` |
| `E002\|...`（无论 rc，工单已作废） | `ERP_STATUS_TRANSITION_DENIED` |
| `E003\|...`（状态不允许或 target 非法；无论 rc） | `ERP_STATUS_TRANSITION_DENIED`（`details.reasonCode=PROGRAM_E003_STATUS_TRANSITION_DENIED`；`message` 保留程序中文） |
| `E004\|...`（无备料；仅 release） | `ERP_MATERIAL_LIST_NOT_GENERATED`（`details.reasonCode=PROGRAM_E004_MATERIAL_LIST_NOT_GENERATED`；`message` 保留程序中文） |
| `E009\|...`（SQL 错误） | `ERP_PROGRAM_FAILED`（`details.reasonCode=SQL_ERROR`） |
| 其它 `Exxx\|...` | `ERP_PROGRAM_FAILED`（`details.reasonCode=UNKNOWN_PROGRAM_CODE`） |
| `rc=0` 但没有成功码 `E000` | `ERP_PROGRAM_FAILED`（`details.reasonCode=MISSING_SUCCESS_CODE`；不猜程序是否已写） |
| 非零退出且无成功输出码 | `ERP_PROGRAM_FAILED`（`details.reasonCode=NONZERO_EXIT`） |
| 连接/认证/主机密钥/超时/执行失败 | `ERP_PROGRAM_FAILED`（`details.reasonCode` 为稳定原因；含 pin 观测值，供运维比对；带 `target`） |

- **`E000` 是已确认成功码**：release/issue4 的目标状态由 `target` + 程序输出决定（release→2；issue4→4），
  `already_released` 表示幂等未变更；适配器**必须回读 Oracle 校验**；未知输出码与无成功码一律 fail-closed；
- **`E000` 与 rc≠0 同时出现（异常）**：以程序输出 + Oracle 回读为准，`program.exitCode` 保留在摘要供审计/对账；
  这是刻意避免 task-83 “实际已写却报 FAILED”的缺陷（真实程序实测 rc=0）；
- **`targetStatus` 被忽略**（§4.6 决策 A）：旧调用方传 `'4'` 时输出 `notice='TARGET_STATUS_IGNORED_PROGRAM_DECIDES'`，
  不返回 422；本次操作由 `target` 决定；非法 `target` → `ERP_TARGET_STATUS_INVALID`（422，不触达 SSH）；
- stdout/stderr 只保留脱敏后的单行摘要（每路上限 16 KiB、超出标记 truncated；`password=` 类赋值脱敏），
  写入错误 `details.program` 与审计 `detail.program`；**永不包含 SSH 口令**；
- 审计 `erp.work_order.status_change`（ATTEMPTED/SUCCEEDED/FAILED/DENIED/UNCHANGED）均增加
  `detail.writeMode=ssh-program` 与 `detail.target`（`release`/`issue4`）；程序相关事件另带 `detail.program` 摘要；
  - **ATTEMPTED**：`fromStatus`=写前实际状态、`toStatus=null`（程序运行前目标未知，**不伪造**），
    `detail.targetStatus='program-decided'`、`detail.target=<release|issue4>`；
  - **SUCCEEDED**：`fromStatus/toStatus`=实际（release 1→2；issue4 2/3→4），
    `detail.statusTransition`、`detail.programCode`（`E000`）；
  - **UNCHANGED（already_released）**：`fromStatus/toStatus`=当前状态、`detail.statusTransition='x->x'`、
    `detail.alreadyReleased=true`、`detail.programCode='E000'`；
  - **FAILED（回读不一致/契约不符）**：`fromStatus`=写前实际、`toStatus`=回读实际，
    `detail.expected/actual/verifyReason`（`verifyReason` 可为 `TARGET_MISMATCH`）；
- 读工具不经过本层；SSH 配置缺失**不在 adapter 构造期抛错**，首次写才返回 `ERP_CONFIG_INVALID`（读保持可用）；
- mock 模式绝不触达 SSH（写仍只改 fixture；两阶段 target 被忽略）。

**SecretRef 放置 / 权限 / 轮换（部署侧，见 runbook §12）**

```text
/opt/eaagp/.runtime/security/erp-ssh.json   root:root 0600（不得进仓库/镜像/.env.prod）
compose: ../.runtime/security:/run/secrets:ro（task-76 已有挂载，无需新增）
env: ERP_SSH_PASSWORD_SECRET=file:/run/secrets/erp-ssh.json
```

- 轮换：替换文件内容（保持 0600）→ 重建 governance 容器（每次程序写新建 SSH 连接，无需重启连接池）；
- 错误/审计/配置视图只出现 `file:/run/secrets/erp-ssh.json` 引用名与 pin 指纹，永不出现口令；
- 配置视图 `adapter.configView.ssh`（仅 real + ssh-program）只含 host/port/user/passwordRef/pin/超时/程序路径。

**验证边界**

- 真实 **只读** SSH 探测已执行（`hostname` / `command -v fglrun`，见 task-83 报告）；
- **真实程序写（czzp003）已由 Manager 2026-11-25 在授权窗口执行**：`AEMF-21120002` → `E000|发放成功 sfb04 1->2, sfb24=N`，
  exit=0，Oracle `sfb04` 1→2；证据见 `docs/planning/P0-7-E2E-3-执行记录-2026-11-25.md`；
- **修复后的适配器真实写复验 NOT RUN**：由 Manager 在授权窗口复验；开发不直接改生产 ERP 状态。

---

## 6. 安全边界

### 6.1 写操作安全链（顺序固定，任一失败即止）

```text
参数/actor/target 校验（target 非法 → ERP_TARGET_STATUS_INVALID + DENIED 审计，不触达 ERP）
  → 幂等 begin（同键异载荷 → 409；进行中 → 409；已成功 → REPLAY 首结果；已失败 → 409；VERIFY_FAILED → 409 需人工对账）
     载荷哈希含 {workOrderNo,targetStatus,target,reason} —— release 与 issue4 是不同操作
  → 读工单当前状态（不存在/无效 → 错误；无写）
  → [旧后端] 已是 4 → unchanged（不写、不要求授权）
  → [ssh-program] 写前状态不在 target 允许集合（release 1/2/3/4；issue4 2/3/4）→ STATUS_TRANSITION_DENIED
  → [旧后端] 1/2/3 之外 → STATUS_TRANSITION_DENIED
  → PDP/PEP 授权（复用 evaluateDecision；requestHash 含 target；DENY/不可用 → 不写）
  → 审批策略（要求而未通过 → 不写；非自审）
  → 写前审计（失败 → 不写；ssh-program 的 toStatus=null，目标由 target 决定）
  → ERP 写（默认 SSH 程序 czzp003 <工单号> <target>；`db-update` 回滚时 Oracle UPDATE；均不自动重试，失败 → 不报成功）
  → 复核写入结果（ssh-program：程序 E000 + 报告状态符合 target 契约 + 回读 Oracle == 报告状态，
     否则 ERP_PROGRAM_VERIFY_FAILED；already_released → unchanged；db-update：复核 from→4）
  → 写后审计 + 幂等 SUCCEEDED（实际 fromStatus/toStatus、target、programCode）
```

> Human 确认门（§4.6）是**调用前**的业务前提：没有 Human 明确“发放/确认发放”就不应发起本链；
> 系统侧仍以 PDP + 非自审审批 + 幂等 + 审计 fail-closed 兜底，且不提供免确认旁路。

### 6.2 PDP/PEP 复用（不新增授权语义）

- **工具门（读+写，task-68/task-69）**：`createPdpErpToolAuthorizer({db})` 调用既有 `buildPrincipal` + `evaluateDecision`：
  action=`erp.tool.invoke`，resource=`erp-tool:<toolName>`；显式 deny 优先、无匹配默认拒绝、策略摘要参与 Decision；
  **管理员（`admin`/`tenant-gateway-admin`/`tenant-admin`）由 `BUILTIN_ERP_TOOL_POLICY_ROWS` 基线 allow**，
  普通角色仍需 DB allow；PDP `scope` = actor 租户（跨租户不继承 `data_scope` 限定的 allow）；
  任何 PDP 异常 → DENY `AUTHORIZATION_UNAVAILABLE`（fail-closed）；未注入授权器/决策库 → 一律 fail-closed；
- **写门（task-67 保留；task-80 补 `scope`）**：`createPdpErpWriteAuthorizer({db})`：action=`erp.update_work_order_status`，
  resource=`erp.work-order:<workOrderNo>`；写门 Decision 由 `createRecordingErpWriteAuthorizer` 落到 `authorization_decisions`；
  PDP `scope` = `principal.selectedTenantId`（即服务端认证得到的 actor 租户），与工具门同口径：
  `data_scope=<tenant>` 的 DB allow 仅对该租户主体命中，异租户 → `NO_MATCHING_POLICY`（表现为 `ERP_WRITE_DENIED` 403、不写 ERP）；
  `data_scope IS NULL/'*'` 行保持既有“部署级/全租户”兼容语义（task-80 **未收紧**，收窄需另立契约/决策）；
  主体租户为空 → DENY `NO_TENANT_SELECTED`（fail-closed，不读策略、不写 ERP）；
- **M4-B2（2026-12-25）写门 `runtimeActor` 证据**：写服务把服务端派生的 RIT actor 六字段
  （`runtimeIdentity/tenantId/sessionId/taskId/grantId/delegatedBy`）经 `ErpWriteAuthorizationRequest.runtimeActor`
  透传到写门 Decision 记录；写门 `ad_erp_*` 行 `environment.runtimeActor` 与顶层 `sessionId`/`taskRunId`
  与同请求工具门行、`erp_audit_event` 同源一致（不接受请求体/参数自报）；legacy/human 未接 RIT 路径保持 null
  （仅在既有规则允许处为 null，不伪造代办）。写门 Decision id 推导、策略语义与
  `erp_audit_event.decision_id` join 写门行的语义不变；
- 两类 Decision 都参与内容寻址 id（tenant/subject/action/resource/decision/reason + idempotencyKey|requestId）；
- `toolRefs`/Ontology 注入**不是授权**：每次工具调用都重新求值（读工具同样要授权）；
- 既有路由 PEP/PDP 语义不变；ERP MCP 路由不登记 `route-security` 白名单，授权在 handler 内按工具调用求值。

### 6.3 审批策略钩子（task-81 强校验）

- 端口 `ErpApprovalPolicy`；默认 `createObligationApprovalPolicy({ requireApproval })`；
- required = 部署策略（`ERP_REQUIRE_WRITE_APPROVAL`，默认 true）∨ PDP `obligations.approvalRequired`；
- 未提供 `approvalId` → `ERP_WRITE_APPROVAL_REQUIRED`（403）；
- **默认校验器 join `approval` 表**（legacy，migration-p2；字段见 `governance/src/approvals.ts`）：
  | 校验 | 规则 | 失败 `details.reasonCode` |
  |---|---|---|
  | 存在 | `approval.id::text = approvalId` 命中一行 | `APPROVAL_NOT_FOUND` |
  | 状态 | `status='approved'`（trim/大小写归一）；`pending/rejected/revoked/expired/...` 全拒绝 | `APPROVAL_NOT_APPROVED`（`details.status`） |
  | 工具 | `approval.tool` 必须等于 `erp.update_work_order_status` | `APPROVAL_TOOL_MISMATCH` |
  | 申请人 | `requester` 非空 | `APPROVAL_REQUESTER_MISSING` |
  | 决策人 | `decided_by` 非空 | `APPROVAL_DECIDER_MISSING` |
  | SoD | `lower(trim(decided_by)) ≠ lower(trim(requester))`（**不能自审**） | `APPROVAL_SOD_VIOLATION` |
  | 存储 | 必须有可查询的治理 DB；无 DB/查询失败 → fail-closed | `APPROVAL_STORE_UNAVAILABLE` |
- 任一失败 → `ERP_WRITE_APPROVAL_INVALID`（403，`details.reasonCode` 为上表稳定原因，另带 `approvalId`）；不写 ERP、幂等键释放、审计 `DENIED`；
- **撤销/过期字段**：legacy `approval` 表没有 `revoked_at`/`expires_at`，撤销只能通过 `status` 变更表达；
  因此实现按现有字段判定（非 `approved` 一律拒绝），**不实现 TTL**。如后续需要显式撤销/过期列，按 expand-only 迁移扩展；
- 审批 DB 复用 `ErpDbAuditSink.db`（同一连接池）；`approvalPolicy` 仍可注入 `validator` / `validateApprovalId`
  （测试或接入真实 EAAGP Approval 服务时替换；注入 `validateApprovalId` 的布尔实现仅用于 mock/测试，生产不得用它替代 DB 校验）；
- **真实 EAAGP Approval 服务对接（新 `/api/v1/approvals` 审批单作为写门凭据）NOT RUN**：本卡只解析 legacy `approval` 表。
  注意 E2E-2 的 `approval id=1` 是 `requester=decided_by=00002018` 的**自审**，按本卡规则会被 `APPROVAL_SOD_VIOLATION` 拒绝；
  生产写操作必须由第二人审批（该测试单已不再可用，sfb04 保持 '4'）。

### 6.4 幂等（task-81：DB 持久化）

- 载荷哈希覆盖 `{workOrderNo,targetStatus,reason}`；`idempotencyKey` 必填（格式见 §4.6）；
  - task-84：ssh-program 下 `targetStatus` 归一为 `'program-decided'`（目标由程序执行、不由该旧字段决定），
    因此旧调用方传 `'4'` 与省略 targetStatus 得到**相同**载荷哈希（不会因语义升级产生异载荷 409）；
  - task-85：ssh-program 的载荷哈希**额外纳入两阶段 `target`**（`release` / `issue4`）——同键跨 target 视为异载荷（409），
    同键同 target 才重放首结果。幂等表无 `target` 列（未新增 migration），`target_status` 仍记 `program-decided`，
    实际 `target` 记录在 `result_json.target` 与审计 `detail.target`（可对账、不伪造 DB 列）；
- **持久化表 `erp_write_idempotency`**（expand-only migration-v57）：
  `idempotency_key TEXT PRIMARY KEY / tenant_id / work_order_no / target_status / payload_hash / state / result_json / error_code / created_at / expires_at`；
  - 写服务在治理 DB 可用时默认使用 `createDbErpIdempotencyStore(db)`（`db` 来自 `ErpDbAuditSink`），
    **跨进程/重启/多实例**保持一致；内存实现 `createMemoryErpIdempotencyStore()` 仅作为无 DB 时的降级
    （单实例、重启失效；`durability:'memory'` 标记）；
  - 同键同载荷、`state=SUCCEEDED` → `REPLAY`：返回首次 `result_json` 且 `replayed:true`，**不再次调用 ERP、不重复审计**；
  - 同键异载荷（租户/工单/目标状态/理由任一不同）→ `ERP_IDEMPOTENCY_KEY_REUSED`（409）；DB 主键是**全局** `idempotency_key`
    （内存实现按 `tenant|workOrder|target|key` 分键；跨工单复用同键在 DB 实现下属异载荷，拒绝）；
  - 进行中 → `ERP_IDEMPOTENCY_IN_PROGRESS`（409）；过期键由 `begin` 清理（`expires_at <= now`，默认 TTL 24h）；
- 失败语义：
  - **已尝试 ERP 写但确定失败**（超时/网络失败/程序错误码/写后校验不通过且未发生状态变更）→ `state=FAILED`，
    同键重放返回 `ERP_IDEMPOTENCY_FAILED`（人工对账后换新键）；
  - **程序可能已写、但 Oracle 回读无法确认（task-84 `ERP_PROGRAM_VERIFY_FAILED`）** → `state=VERIFY_FAILED`，
    同键重放返回 `ERP_PROGRAM_VERIFY_FAILED`（`details.previousErrorCode`），**不得标成普通 FAILED**、也不重复执行程序；
  - **未尝试写**（读失败/授权拒绝/审批拒绝/状态前置拒绝/旧后端非法 target）→ 释放键（DB 删除 `IN_PROGRESS` 行），允许修正后同键重试；
  - **DB encoding 限制（task-84，本卡未改 `governance/db/`）**：migration-v57 的 `state` CHECK 只允许
    `IN_PROGRESS/SUCCEEDED/FAILED`，因此 DB 行以 `state='FAILED' + error_code='ERP_PROGRAM_VERIFY_FAILED'` 落库，
    读取时还原为 `VERIFY_FAILED`；内存实现直接保存 `VERIFY_FAILED`。如需 DB 字面量 `VERIFY_FAILED`，
    需追加 expand-only migration（`ALTER ... DROP/ADD CONSTRAINT`），见 E2E-3 记录 §6；
- `succeed/fail/release` 是状态清理：DB 写失败不覆盖业务结论；残留 `IN_PROGRESS` → 重试 409（fail-closed，不致重复写）。

### 6.5 审计

- `ErpAuditSink` 端口（append）；事件：`erp.query_work_order` / `erp.query_work_order_materials` /
  `erp.query_inventory_availability` / `eaagp.check_kitting` / `erp.work_order.status_change`；
- outcome：`SUCCEEDED` / `DENIED` / `FAILED` / `UNCHANGED` / `ATTEMPTED`（映射到既有 `AUDIT_OUTCOMES` 的词表）；
- `payloadHash=sha256(canonicalJson({type,adapterMode,workOrderNo,idempotencyKey,detail}))`；detail 只含安全事实；
- **写前审计失败 → 不调用 ERP**；写后审计失败 → 返回 `ERP_AUDIT_UNAVAILABLE`（不报成功；ERP 状态可能已变，需对账）；
  - **写后端事实（task-83 / task-84 / task-85）**：`erp.work_order.status_change` 的 `detail` 恒带 `writeMode`（`ssh-program` 默认 / `db-update` / mock），
  SSH 程序写另带 `detail.target`（`release`/`issue4`）、`detail.programCode`（`E000` 等）与 `detail.program`
  （exitCode / 已识别错误码 / 解析出的 `statusFrom`·`statusTo` / 单行脱敏 stdout·stderr / truncated / durationMs）；
  - task-84/85：审计 `fromStatus`/`toStatus` 使用**实际值**（release 1→2；issue4 2/3→4）——ATTEMPTED 时程序未运行，
    `toStatus=null` 且 `detail.targetStatus='program-decided'`、`detail.target=<target>`；
    SUCCEEDED 带 `detail.statusTransition='<from>-><to>'`；`already_released` 的 UNCHANGED 带 `'<x>-><x>'` 与 `detail.alreadyReleased=true`；
    回读不一致/契约不符的 FAILED 审计带 `detail.expected/actual/verifyReason`（actual 为 Oracle 回读值，verifyReason 可为 `TARGET_MISMATCH`）；
  `detail` 只含安全事实，**永不包含 SSH 口令**；结果包络同样带 `writeMode`、`program` 与 `requestedTargetStatus/notice`（additive）。
- Decision 事实写入审计事件（task-68 起同时写 `authorization_decisions`，二者用 `decisionId` / `request_id` 交叉可追溯）：

  | 工具 | 审计 `decision_id` 来源 | 可 join 的决策行 |
  |---|---|---|
  | 3 个读工具 + `eaagp.check_kitting` | 工具门 `erp.tool.invoke` Decision（task-72/F-03 透传） | `authorization_decisions.environment->>'pdpDecisionId'`，join=1 |
  | `erp.update_work_order_status` | 写门 `erp.update_work_order_status` Decision（task-67 既有） | 写门决策行；`ATTEMPTED`/`SUCCEEDED` 两条共享同一 decisionId |

  - 读/计算工具一次调用 = 1 条工具门决策行 + 1 条 ERP 审计事件（`decision_id` 非空）；
  - 工具门拒绝不触达 Adapter → 只有决策行、无 ERP 审计事件；未知工具/前置参数错误同样无决策行/审计；
  - 直接调用 Adapter（无工具门）时 `decision_id=''`，**不伪造** Decision。
- **持久化（task-69）**：两个实现共用同一端口与 `payloadHash` 公式：
  | 实现 | 适用 | 事实存放 |
  |---|---|---|
  | `createMemoryErpAuditSink` / `createAuditChainErpSink` | mock、单进程嵌入、测试 | `audit-chain.ts` 内存链（重启即丢） |
  | `createDbErpAuditSink(db)` | 生产（`DATABASE_URL` 存在时由 runtime 注入） | `erp_audit_event`（migration-v56） |
  - `erp_audit_event` 只追加：`sequence` 连续 + `prev_chain_hash → chain_hash` 哈希链，`verifyErpAuditChain()` 可定位断点；
  - append 幂等：`event_id` 覆盖 tenant/actor/type/outcome/reason/workOrder/decisionId/requestId/幂等键/payloadHash
    **+ sink 实例 nonce**；同进程重放命中 `ON CONFLICT (event_id) DO NOTHING`（不重复行、不占新序号），
    进程重启后 requestId 复用不会被旧 id 静默吞掉（审计是执行事实，跨实例各自落行）；
  - 查询：`listErpAuditEvents({tenantId, workOrderNo, eventType, decisionId, limit})`（按 `sequence` 升序，最多 1000 条）；
  - 与授权事实关联：`erp_audit_event.decision_id` = PDP `dec_*`，可与
    `authorization_decisions.environment->>'pdpDecisionId'` join；两条写事件（ATTEMPTED/SUCCEEDED）共享同一写门 decisionId；
  - 并发：Pool 注入时用事务 + `pg_advisory_xact_lock(hashtext(chainId))` 串行化同链 append（避免抢同一 sequence）。

### 6.6 SecretRef

```text
env:<NAME>     → 进程环境变量
file:<path>    → 受控凭证文件（读取后去掉一个尾换行）
vault:/kms:    → 预留：替换 SecretResolver 端口（本卡不实现、不引依赖）
```

- 配置/审计/错误/日志**永不**出现解析后的凭证值；
- 非凭证字段不按 SecretRef 校验：`apiKeyHeader` 是请求头名（`x-api-key` 等普通字符串），
  只有真实密钥（`apiKey`/`password`/`token`）必须是 SecretRef（task-74）；
- SecretRef 解析失败 → `ERP_SECRET_UNRESOLVED`（503），不重试、不外泄。

### 6.7 Mock 诚实性

- 工具输出（含错误结果）恒带 `adapterMode`，并在 `structuredContent._meta` 统一给出（§4.8）；
  mock 另带 `fixture`（可确定时；错误路径未命中 fixture 时为 `null`，不伪造）；
- 生产默认禁止 mock（`ERP_MOCK_FORBIDDEN_IN_PRODUCTION`）；
- 测试文件/报告明确标注 mock；**mock 结果不作为真实 ERP 验收**。

### 6.8 PDP Decision 落 `authorization_decisions`（task-68）

复用 task-42（`session-authz-decision.ts`）机制：内容寻址 id + `ON CONFLICT (id) DO NOTHING`，不新增列/迁移。

| 列 | 工具门（读+写） | 写门（仅写） |
|---|---|---|
| `id` | `ad_erp_<32hex>`（sha256 前 32 位） | 同左（不同 action/resource → 不同 id） |
| `subject` / `subject_kind` | actor.subjectId / actor.kind | 同左 |
| `tenant_id` | actor.tenantId | 同左 |
| `resource` | `erp-tool:<toolName>` | `erp.work-order:<workOrderNo>` |
| `action` | `erp.tool.invoke` | `erp.update_work_order_status` |
| `decision` | `PERMIT` / `DENY`（PDP effect，与 route-PEP 行同口径） | 同左 |
| `reason` | PDP reasonCode（如 `EXPLICIT_ALLOW` / `EXPLICIT_DENY` / `NO_MATCHING_POLICY` / `AUTHORIZATION_UNAVAILABLE`） | 同左 |
| `policy_version` / `policy_digest` | PDP Decision 的策略快照；PDP 不可用时 NULL | 同左 |
| `request_id` | HTTP：Fastify request id；stdio：`mcp-stdio:<n>` | 与工具门同一 request_id |
| `request_hash` | `sha256` 覆盖 toolName/toolKind/action/resource/requestId | 同左（写门覆盖工单资源） |
| `environment` | `{source:'p07.erp.mcp', routeId, toolName, toolKind, decisionSource:'tool'\|'write', adapterMode, workOrderNo, reasonCode, pdpDecisionId, requestId}` | 同左 |
| `obligations` | `{approvalRequired}`（JSONB） | 同左 |
| `filter_scope` | NULL | NULL |

- 幂等：id 覆盖 `tenant+subject+action+resource+decision+reason+scope`，`scope = idem:<idempotencyKey>`（写工具）或 `request:<requestId>`；
  同一请求重放（同 requestId / 同幂等键）→ 同一 id → `ON CONFLICT DO NOTHING`（测试验证 `rowCount=0`）；
- fail-closed：决策行写入失败 → 工具不执行（`ERP_AUTHORIZATION_UNAVAILABLE`，details.reasonCode=`DECISION_STORE_UNAVAILABLE`）；
  写门记录失败 → 写服务按未授权处理（不写 ERP）；
- 部署必须为工具门登记策略（否则所有工具默认拒绝，见 §14.3）。

---

## 7. 域内错误码（新增；不进入 `TARGET_ERROR_CODES`）

| 码 | 建议 HTTP | 触发 |
|---|---|---|
| `ERP_CONFIG_INVALID` | 500 | 配置/枚举/端点非法；凭证明文 |
| `ERP_MOCK_FORBIDDEN_IN_PRODUCTION` | 500 | 生产未显式允许 mock |
| `ERP_SECRET_UNRESOLVED` | 503 | SecretRef 解析失败 |
| `ERP_INVALID_ARGUMENT` | 422 | 参数/工单号/actor 非法 |
| `ERP_TOOL_NOT_FOUND` | 404 | 未知 MCP 工具 |
| `ERP_NOT_FOUND` | 404 | 工单不存在 |
| `ERP_VALIDITY_INVALID` | 422 | `sfbacti`/`sfaacti` 无效 |
| `ERP_MATERIAL_LIST_NOT_GENERATED` | 409 | `sfb23` 未产生备料档 / 无备料行；**task-85**：程序 `E004`（无备料，仅 release） |
| `ERP_QUANTITY_INVALID` | 422 | `sfb08 <= 0` |
| `ERP_WORK_ORDER_STATUS_NOT_CHECKABLE` | 409 | 状态 5+，不做“可开工”齐套判定 |
| `ERP_AUTH_FAILED` | 502 | 上游 401/403（不可重试） |
| `ERP_TIMEOUT` | 504 | 上游超时（只读可重试） |
| `ERP_UNAVAILABLE` | 503 | 网络不可达 |
| `ERP_RATE_LIMITED` | 429 | 上游 429 |
| `ERP_UPSTREAM_ERROR` | 502 | 其他上游错误/5xx |
| `ERP_INVALID_RESPONSE` | 502 | 响应非 JSON/缺字段/状态未达目标 |
| `ERP_WRITE_CONFLICT` | 409 | 上游 409/并发状态变化 |
| `ERP_WRITE_FAILED` | 502 | 上游写失败 |
| `ERP_WRITE_DENIED` | 403 | 写门 PDP DENY/无授权器 |
| `ERP_TOOL_DENIED` | 403 | **task-68**：工具门 PDP DENY（读/写工具共用） |
| `ERP_WRITE_APPROVAL_REQUIRED` | 403 | 审批要求未满足（未提供 `approvalId`） |
| `ERP_WRITE_APPROVAL_INVALID` | 403 | **task-81**：审批单存在但未通过写门校验（不存在/非 approved/tool 不符/自审/decider 缺失/无审批存储）；`details.reasonCode` 给出稳定原因 |
| `ERP_AUTHORIZATION_UNAVAILABLE` | 503 | PDP 不可用/未认证（fail-closed） |
| `ERP_TARGET_STATUS_INVALID` | 422 | 目标状态不在白名单（旧后端仅 `'4'`）；**task-85**：ssh-program 的 `target` 不是 `release`/`issue4`（`detail.validation="target"`，DENIED 审计） |
| `ERP_STATUS_TRANSITION_DENIED` | 409 | 当前状态不在允许前置（旧后端 5+；ssh-program release 5+ / issue4 1/5+）；**task-85**：程序 `E002`（已作废）/`E003`（状态不允许或 target 非法） |
| `ERP_IDEMPOTENCY_KEY_REQUIRED` | 422 | 写操作缺幂等键 |
| `ERP_IDEMPOTENCY_KEY_REUSED` | 409 | 同键异载荷 |
| `ERP_IDEMPOTENCY_IN_PROGRESS` | 409 | 同键写进行中 |
| `ERP_IDEMPOTENCY_FAILED` | 409 | 同键绑定失败写（人工介入） |
| `ERP_AUDIT_UNAVAILABLE` | 503 | 审计写入失败（写前不写 ERP） |
| `ERP_ONTOLOGY_MISMATCH` | 422 | Ontology 语义/工具绑定不匹配 |
| `ERP_KITTING_INPUT_INVALID` | 422 | check_kitting 输入非法 |
| `ERP_DB_CONFIG_INVALID` | 500 | **task-76**：Oracle 后端配置非法（connectString/user/SecretRef/pool），或明文 `ERP_DB_PASSWORD`；后端与 mode 矛盾仍用 `ERP_CONFIG_INVALID` |
| `ERP_DB_DRIVER_UNAVAILABLE` | 500 | `oracledb` 模块不可用/形状不符 |
| `ERP_DB_CLIENT_UNAVAILABLE` | 500 | thick 模式 Instant Client 初始化失败（缺失/架构不符/libaio 缺） |
| `ERP_DB_CONNECT_FAILED` | 503 | 建池/取连接失败（含 ORA-01017 等；只保留稳定码） |
| `ERP_DB_QUERY_FAILED` | 502 | 只读 SQL 执行失败（如 ORA-00942） |
| `ERP_DB_WRITE_FAILED` | 502 | UPDATE 执行失败 / 写后复核未达目标状态 |
| `ERP_DB_WRITE_ROWCOUNT_ANOMALY` | 502 | UPDATE rowcount > 1（主键异常，fail-closed） |
| `ERP_PROGRAM_FAILED` | 502 | **task-83/84/85**：SSH 程序（czzp003）错误码（E001/E002/E003/E004 以外的 `Exxx`）、**E009 SQL 错误（`details.reasonCode=SQL_ERROR`）** / 无成功码 `E000` / 非零退出 / 超时 / 连接·认证·主机密钥失败；`details.reasonCode` 给出稳定原因，`details.program` 为脱敏输出摘要，`details.target` 为 `release`/`issue4` |
| `ERP_PROGRAM_VERIFY_FAILED` | 502 | **task-83/84/85**：程序报告成功（`E000`）但输出无法解析目标状态、报告状态与 target 契约不符（`TARGET_MISMATCH`）、或回读 Oracle 缺失/读失败/`sfb04 != 报告状态`（不报成功；`details.expected/actual` 记录差异；幂等状态 `VERIFY_FAILED`，需人工对账） |

错误 JSON 形状（MCP `structuredContent.error`）：

```json
{ "domain": "erp", "code": "ERP_STATUS_TRANSITION_DENIED", "message": "...", "status": 409, "retryable": false, "details": { "workOrderNo": "...", "fromStatus": "5", "targetStatus": "4", "adapterMode": "mock" } }
```

- `retryable` 仅表示“只读请求可以自动重试”；写操作不自动重试；
- `details` 只放安全事实（工单号/状态/操作名/上游状态码 + `adapterMode`），不含凭证或响应正文；
- 错误结果另带 `structuredContent._meta = { adapterMode, fixture }`（task-72/F-02；fixture 不可确定时为 `null`，见 §4.8）。

---

## 8. Ontology 资产 `ontology.erp-kitting@0.2.0`

文件：`governance/src/integrations/erp-assets/ontology.erp-kitting.yaml`

| 项 | 值 |
|---|---|
| schemaVersion | `eaagp.ontology/v1` |
| 对象 | `WorkOrder`、`WorkOrderMaterial`、`Material`、`Inventory`、`Warehouse` |
| 关系 | `wo_has_materials`(has_many)、`wom_belongs_to_wo`(belongs_to)、`wom_refers_to_material`(refers_to)、`material_stocked_in_inventory`(stocked_in)、`inventory_in_warehouse`(in) |
| Action（toolRef） | `query_work_order`→`erp.query_work_order`；`query_work_order_materials`→`erp.query_work_order_materials`；`query_inventory_availability`→`erp.query_inventory_availability`；`check_kitting`→`eaagp.check_kitting`；`release_work_order`→`erp.update_work_order_status` |
| Rule | `kitting_full`（`availableQty >= requiredQty`）、`no_shortage`（`shortQty == 0`）；均引用 M1-A 派生属性 |
| 计数 | objects 5 / properties 32 / relations 5 / actions 5 / rules 2 |

- 依赖 `dependencies.tools` 使用精确 `assetv..._20261125` 版本，L3 校验通过；
- 测试向量（本卡实测）：`compiledDigest=sha256:6b90eccc8b1e220a17737c18d370ced9734850eaea1f419dc37f1133385526d5`，
  `size=7982`，`readyForBuild=true`；替换 YAML 必须同步更新 §12 证据；
- 与 P0-3 冻结 fixture（`p0-7-kitting.positive.yaml`，v0.1.0，digest `e7c617d9…`）**互不影响**：本卡新增资产，不改旧 fixture/测试向量。

---

## 9. Ontology Skill（齐套检查流程）

实现：`runErpKittingSkill({adapter, ontology, ontologyCompiledDigest?}, input)`
说明资产：`erp-assets/skill.erp-kitting.md`

流程：

1. 读 Ontology（compiled JSON）：断言 5 对象/5 Action toolRef/2 Rule/派生属性；adapter 必须暴露全部 toolRef；
2. 用 Ontology 的 `Action.toolRef` 依次调用：`query_work_order` → `query_work_order_materials`
   → `query_inventory_availability`（按 `sfa30` 分组）→ `check_kitting`；
3. 前置：工单存在/有效/`sfb23='Y'`/`sfb08>0`/`sfb04 ∈ 1..4`；
4. 不齐套 → 输出缺料 JSON，`statusChanged:false`，不调用写工具；
5. 齐套且状态 1/2/3 → 调写工具（PDP/PEP + 审批 + 幂等 + 审计）；
   已是 4 → `ALREADY_AT_TARGET_STATUS`（不再写）；
   **task-84**：Skill 不再强传 `targetStatus`，也不硬编码 `toStatus='4'`——ssh-program 下由 ERP 发放程序决定目标
   （实测 1→2），Skill 校验“报告 changed 则状态必须实际变化”，并输出实际 `toStatus`（旧后端仍为 '4'）；
6. 输出（示例为 ssh-program 实测语义；旧后端 `toStatus` 仍为 '4'）：

```json
{ "workOrderNo": "...", "kitted": true, "shortages": [], "statusChanged": true,
  "fromStatus": "1", "toStatus": "2",
  "adapterMode": "real", "idempotencyKey": "eaagp-kitting:<no>:4",
  "ontology": { "assetId": "ontology.erp-kitting", "version": "0.2.0", "schemaVersion": "eaagp.ontology/v1",
                "compiledDigest": "sha256:...", "derivedBy": "eaagp.check_kitting" },
  "auditEventIds": ["..."], "toolCalls": ["..."] }
```

- 前 6 个字段是验收必需字段；其余为 additive 证据；
- 失败语义：工具错误/授权拒绝/审批缺失/状态非法/写失败/审计不可用 → 抛 `ErpError`，**不返回成功 JSON**，状态不变（写失败在 mock 层于变更前抛出）；
- Ontology 语义不匹配 → 在调用任何工具前拒绝（fail-closed）。

---

## 10. 与 P0-4/task-64 的集成（复用，不重造）

```text
RolePackage.assets.ontologies
  → BuildArtifact dependency_manifest.ontologies + patch 追加 @mfg/ontology-provider（P0-7/task-64 §6.2）
  → 节点签名 Manifest ONTOLOGY Entry 校验 + 内容寻址落盘（P0-5）
  → mission prompt 只读索引块（node-agent/ontology-agent-index.mjs）
  → Agent 用文件工具按 path 读取 ontology.json（digest 自证）
  → runErpKittingSkill({ ontology: 解析后的 compiled JSON, adapter })
```

证据（`p07-erp-kitting-skill.test.mjs`）：`compiledDigest=sha256:6b90…26d5`，
prompt `path` = loadReport `path`，`digestOfBytes(bytes)` 与声明一致，Skill 读取同一份语义执行成功。
**真实 DSH 会话内 Agent 读取 NOT RUN**（需节点窗口）。

---

## 11. NOT RUN / 边界

- **真实 ERP（鼎捷 GP5.1）读写联调：**
  - **Oracle 11g 只读 SQL：服务器 sqlplus 已执行**（工单/备料/库存/齐套；AEMF-21120001 全齐、AEMF-21120022 缺 4，见 runbook §10/task-76 报告）；
  - **真实 UPDATE / 生产写入：NOT RUN**（开发不得直接改生产 ERP 数据；由 Manager 在变更窗口协调 A4 测试工单与审批单）；
  - **task-83 真实 SSH 只读探测：已执行**（`hostname` / `command -v fglrun`；pin 指纹已核对）；
  - **task-83 真实程序写（`fglrun czzp003`）：已由 Manager 2026-11-25 授权窗口执行一次**
    （`AEMF-21120002` → `E000|发放成功 sfb04 1->2, sfb24=N`，exit=0，Oracle 1→2）；
  - **task-84 修复后的适配器真实写复验：NOT RUN**（由 Manager 在授权窗口执行；开发不直接改生产状态）；
  - HTTP real 后端（legacy）联调仍 NOT RUN（缺接口文档/凭证）；
- **真实 DSH 会话内 Agent 按 path 读取 Ontology 并驱动 Skill：NOT RUN**（需节点窗口）；
- **SSE 长连接传输：未实现**（task-68 只提供 MCP HTTP JSON 响应分支 + stdio；server 不推送通知，`GET`→405）；
- **真实 DSH GUI/profile 内 MCP server 注册：NOT RUN**（需修改用户 DSH profile，不在本卡授权目录）；
  协议级发现/调用（stdio 子进程 + 真 DB 决策落库）已由 `p07-erp-mcp-decisions-db.test.mjs` 证明；
- **真实 EAAGP Approval 服务对接：NOT RUN**（task-81 已实现 legacy `approval` 表强校验：存在/approved/tool/SoD；
  新 `/api/v1/approvals`（SEC v2）审批单作为写门凭据、撤销/过期列扩展仍 NOT RUN）；
- **真实 DB/Redis 幂等存储：** task-81 已实现治理 PG 表 `erp_write_idempotency`（embedded PG 验证）；
  **生产库/多实例实网验证 NOT RUN**；Redis 实现未做；无 DB 时仍降级内存（单实例、重启失效）。
- **OAuth2 refresh/authorization-code 流程：未实现**（仅静态 bearer token）；
- **容器构建/部署：NOT RUN**（Dockerfile 已加硬门禁；本地 `npm run build` + dist 资产已验证，容器需部署窗口）；
- 未改 `src/asset-production.ts` / `src/v1.ts` / `TARGET_ERROR_CODES` / 既有 SKILL provider 语义 / P0-1..P0-6 契约；
  `src/index.ts` 仅按 Manager 授权新增 `registerErpMcpRoutes(app, pool)`（入口判定不变，`index-entrypoint` 回归通过）。
- task-69 仅在这些文件做增量：`governance/src/pdp.ts`（仅 `BUILTIN_POLICY_ROWS` 基线）、`erp-audit.ts`（DB sink）、
  `erp-decisions.ts`（工具门 PDP `scope`）、`erp-types.ts`（如类型需要）、`erp-mcp-http.ts`（`ErpMcpRuntimeOptions.auditSink`
  可选参数 + 默认 DB sink 接线，纯 additive）、`governance/db/migration-v56*`、`governance/db/migrations.mjs`、测试与文档；
  P0-1..P0-6 冻结语义与本卡 P0-7 既有写链不变。
- task-81 仅在这些文件做增量：`governance/src/integrations/erp-write.ts`（审批强校验 / DB 幂等 / W4/W5 语义）、
  `erp-types.ts`（审批/幂等/W4 类型）、`erp-audit.ts`（`ErpDbAuditSink.db` 暴露，additive）、`erp-errors.ts`
  （`ERP_WRITE_APPROVAL_INVALID`，不进 `TARGET_ERROR_CODES`）、`governance/db/migration-v57*` + `migrations.mjs`、测试与文档；
  `asset-production.ts` / `v1.ts` / `index.ts` / `TARGET_ERROR_CODES` 未改。
- task-83 仅在这些文件做增量：`governance/src/integrations/erp-ssh-config.ts`、`erp-ssh-program.ts`、
  `erp-ssh-write.ts`（新增）、`erp-client.ts` / `erp-adapter.ts` / `erp-write.ts` / `erp-types.ts` / `erp-errors.ts`
  （additive：写后端选择、审计 `writeMode`/`program`、`ERP_PROGRAM_FAILED`/`ERP_PROGRAM_VERIFY_FAILED`，不进 `TARGET_ERROR_CODES`）、
  `erp-index.ts`（导出）、`governance/package.json` + lock（`ssh2`）、测试、契约、runbook、`.env.prod.example` / compose 注释；
  `asset-production.ts` / `v1.ts` / `src/index.ts` / `TARGET_ERROR_CODES` 未改。

### 11.1 已知偏差

1. **PDP Decision 落库已闭合（task-68）**：原“未写 `authorization_decisions`”偏差关闭；决策 id 用 `ad_erp_*`（内容寻址），
   `decision` 采用 PDP effect `PERMIT`/`DENY`（与 route-PEP 行同口径，区别于 E-01 的 `ALLOW`/`DENY`）。
2. **工具门策略基线已登记（task-69 / task-72）**：新增工具门 action `erp.tool.invoke`（不在 canonical action-registry，领域内 action 字符串）。
   `pdp.ts` 的 `BUILTIN_ERP_TOOL_POLICY_ROWS` 为 `admin`/`tenant-gateway-admin`/`tenant-admin`（human）以及
   `erp-operator`（human/service，task-72/F-04 E2E 身份）登记 `erp-tool:*` 显式 allow
   （policy-as-code，随代码发布生效）；**普通角色仍默认拒绝**，需按 §14.3 在 DB 登记 allow；显式 deny 仍优先。
   `erp-operator` 不进入会话只读基线，node/runtime 身份仍不命中基线。
   写门 `erp.update_work_order_status` **不**在该基线内（保持 task-67 语义：DB policy + 审批钩子）。
3. **ERP 审计 sink 持久化（task-69）**：`createDbErpAuditSink(db)` 写 `erp_audit_event`（migration-v56，哈希链 + 幂等），
   由 `createErpMcpRuntime` 在 `db` 存在时默认为 Adapter 注入；内存 sink 仅保留 mock/测试用途（偏差 #5 关闭）。
   真实外部审计系统/WORM 锚点对接仍 NOT RUN（当前是治理面库内只追加表，未接 `audit_checkpoint` 外部锚点）。
4. **`eaagp.check_kitting` 的便利查询**：未传 `availability` 时工具内部查库存（只读）；显式传入时纯计算。
   两者语义等价（同一聚合函数），契约 §4.5 已写明。
5. **写后审计失败**：ERP 状态可能已变更但返回 `ERP_AUDIT_UNAVAILABLE`（不报成功）；需对账，符合“失败不得报成功”，无法保证“失败不改状态”的原子性（跨系统无 2PC）。
6. **幂等失败键**：已尝试写的失败键不可复用（人工介入后换新键），避免超时后自动重放造成重复写；未尝试写的失败键会释放。
7. **HTTP 端点/字段形态是占位**：真实接口（REST/SOAP/DB 视图）未定；`rowsFromEnvelope` 兼容常见信封，实际映射以 ERP 文档为准（NOT RUN）。
8. **Mock fixture 为测试数据**：4 个主 fixture（齐套/缺料/已是4/5+）+ 1 个未产生备料档；不代表真实业务数据。
9. **stdio actor 来自受信环境变量**：stdio 进程由 supervisor（DSH）拉起，actor 只能由进程环境注入；
   不额外做进程内签名校验（受信边界 = 本机进程启动权限），部署时应由 supervisor 控制 env 与可执行路径。
10. **读/计算工具审计 `decision_id`（task-72/F-03）**：工具门 Decision 经 MCP server 透传到 Adapter 上下文并写入
    `erp_audit_event.decision_id`；契约 §6.5/§14.4 的 join 对 5 个工具均成立（4 个读/计算工具 join=1；写工具 join 到写门行）。
    无工具门的直接 Adapter 调用仍为空（不伪造 Decision）。
11. **E2E 身份（task-72/F-04）**：`erp-operator` 是 E2E/Agent 专用**工具门**角色（human/service 均可），不是通用管理员；
    node/runtime 仍需 DB `policy` 显式 allow；会话只读基线不变；租户隔离沿用 actor 租户 + `data_scope` 语义。
12. **写门审批强校验（task-81 / E2E-2 D9）**：原默认只校验审批单号非空 → 现 join `approval` 表校验
    status/tool/SoD；**伪造任意非空 approvalId 的路径关闭**。副作用（已评估、可接受）：E2E-2 创建的 `approval id=1`
    （`requester=decided_by=00002018` 自审）会被 `APPROVAL_SOD_VIOLATION` 拒绝，后续生产写需第二人审批单；
    无治理 DB 的部署写门 fail-closed（审批无法验证，不写）。测试中用 `validateApprovalId: () => true` 显式注入的用例
    仅验证钩子形状，不代表生产审批语义。
13. **W4 语义**：已是目标状态仍返回**成功包络**（`changed:false`）而非错误码，这是幂等语义的明确选择：
    `reasonCode=ALREADY_AT_TARGET_STATUS` + 审计 `UNCHANGED` 提供机器可读判定；契约 §4.6 已写明并测试
    （`p07-erp-write-approval-idempotency.test.mjs`）。

---

## 12. 测试与证据

```bash
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/p07-erp-adapter-mock.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-adapter-negative.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-kitting-skill.test.mjs
# task-68（传输/落库/打包）
node --import tsx --test --test-concurrency=1 test/p07-erp-mcp-transport.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-mcp-decisions-db.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-dist-assets.test.mjs
# task-69（工具门策略基线 / 审计持久化）
node --import tsx --test --test-concurrency=1 test/p07-erp-tool-policy.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-audit-db.test.mjs
# task-74（apikey env header 非凭证）
node --import tsx --test --test-concurrency=1 test/p07-erp-auth-config.test.mjs
# task-76（Oracle 直连后端：fake oracledb 单测；真实 SQL 见 runbook §10）
node --import tsx --test --test-concurrency=1 test/p07-erp-db-oracle.test.mjs
# task-80（写门 PDP scope / data_scope 租户隔离；假策略库 + mock 写链）
node --import tsx --test --test-concurrency=1 test/p07-erp-write-scope.test.mjs
# task-81（写门审批强校验 + 幂等持久化 + W4/W5；真实 embedded PG + 真实迁移）
node --import tsx --test --test-concurrency=1 test/p07-erp-write-approval-idempotency.test.mjs
# task-83（SSH 程序写：fake ssh2 + fake 回读；真实只读探测见 runbook §12，真实程序写 NOT RUN）
node --import tsx --test --test-concurrency=1 test/p07-erp-ssh-program.test.mjs
node --import tsx --test --test-concurrency=1 test/phase2-ontology-delivery.test.mjs test/p07-ontology-agent-read.test.mjs
```

| 套件 | 覆盖 |
|---|---|
| `p07-erp-adapter-mock.test.mjs`（12） | 工具面/字段映射/img23 过滤/仓库过滤/齐套/缺料/不存在/未产生备料档/5+ 拒绝/已是4 unchanged/写越权（无授权器/显式 deny/无策略）/审批/幂等重放与冲突/审计链自校验/纯计算；F-02 mock 错误结果 `_meta.adapterMode`+fixture 标注 |
| `p07-erp-adapter-negative.test.mjs`（11） | 配置安全（真机缺参/明文凭证/生产 mock 守卫）/SecretRef 与凭证不泄漏/超时/401/读重试/写不重试/写假成功/写失败不改状态/审计 fail-closed（写前/写后）/限流/非 JSON |
| `p07-erp-kitting-skill.test.mjs`（7） | Ontology 资产 READY/确定性 digest/P0-4 全链（BuildArtifact→落盘→prompt→读取→Skill）/齐套输出/缺料不改状态/5+·未备料·审批·越权负向/Ontology 不匹配 fail-closed |
| `p07-erp-mcp-transport.test.mjs`（14） | MCP protocol（initialize/tools-list/call/ping/未知/非法/batch）/读工具 allow·deny/写工具工具门+写门+审批/决策 id 内容寻址与 ON CONFLICT/生产装配路由与 401/HTTP inject/GET 405/stdio 发现与无 actor fail-closed；F-02 成功·错误·拒绝·未知工具统一模式标注 |
| `p07-erp-mcp-decisions-db.test.mjs`（8） | 真实 Postgres：读 allow/deny 落行、写工具两行 PERMIT 且与 ERP 审计 decisionId 交叉、审批缺失不写、`ON CONFLICT` inserted=false、stdio 真入口 + 真 DB 发现/调用/落行；F-03 4 个读/计算工具审计 `decision_id` join=1；F-04 `service/erp-operator` stdio 身份基线 PERMIT |
| `p07-erp-dist-assets.test.mjs`（2） | 真实构建后 dist 资产字节一致、dist 模块定位并编译相同 digest、Dockerfile/package.json 构建契约 |
| `p07-erp-tool-policy.test.mjs`（9，task-69 + task-72/F-04） | 基线行形状与 action 防漂移、管理员读/写工具 allow（空 DB）、写门保持 DB-only、无角色/普通成员/管理员角色 service·node deny、`data_scope` 跨租户 deny、显式 deny 优先、基线进入 policyDigest；F-04 `erp-operator`（human/service）工具门 allow、node/无角色 deny |
| `p07-erp-audit-db.test.mjs`（7，task-69） | 真实 Postgres + migration-v56：迁移可重入、哈希链/`payloadHash` 同公式、append 幂等、sink 实例隔离（进程重启）、按租户/工单查询、写工具审计与 `authorization_decisions` decisionId 交叉、篡改检测 |
| `p07-erp-auth-config.test.mjs`（7，task-74） | apikey env header（默认/自定义/空）配置通过且请求头正确、配置视图不含 key、真实 key 明文仍拒绝、header 写成 SecretRef/非法 token 拒绝、SecretRef 守卫单元、basic/oauth2 回归 |
| `p07-erp-db-oracle.test.mjs`（11，task-76） | fake oracledb：后端/mode 自洽与显式选择、明文 `ERP_DB_PASSWORD`/非 SecretRef 拒绝、SecretRef JSON user/password 与 user 一致性、SQL 中央映射（唯一 UPDATE/只读 SELECT/绑定参数/源码级无第二处 UPDATE）、thick init+连接池只建一次、NUMBER/DATE 规范化、库存 `img23='Y'` 与仓库绑定、按工单号齐套（全齐/4 缺料/无效行）、写工具 rowcount=1/0/>1 分支、写链 2→4 成功（`adapterMode=real`）、连接/驱动/查询/SecretRef 失败 fail-closed 且不泄凭证 |
| `p07-erp-write-scope.test.mjs`（6，task-80） | 写门 `scope`=主体租户（`data_scope=tenant-a` 对 tenant-a PERMIT 且 PDP 绑定参数为 tenant-a）；tenant-b → `NO_MATCHING_POLICY` + 写链 403/不写/状态不变/幂等键释放/拒绝审计；NULL 与 `*` 部署级行兼容；无租户 `NO_TENANT_SELECTED` fail-closed、PDP 异常 `AUTHORIZATION_UNAVAILABLE`；写链 PDP+审批+幂等重放/同键异载荷+审计 ATTEMPTED/SUCCEEDED 共享 decisionId |
| `p07-erp-write-approval-idempotency.test.mjs`（8，task-81） | 真实 embedded PostgreSQL + 全量迁移：审批矩阵（不存在/非 approved/tool 不符/自审 SoD/撤销/decider 缺失/非法 id）→ `ERP_WRITE_APPROVAL_INVALID` + DENIED 审计 + 不写 + 幂等键释放；缺 approvalId → `REQUIRED`；无治理 DB → `APPROVAL_STORE_UNAVAILABLE` fail-closed；approved 且 requester≠decider → 写成功；W4 已是目标状态成功包络 `changed=false`/`ALREADY_AT_TARGET_STATUS` + UNCHANGED 审计；W5 非法 target → `ERP_TARGET_STATUS_INVALID` + DENIED 审计行；幂等跨实例重放（模拟重启）/异载荷 409/失败键 FAILED→`IDEMPOTENCY_FAILED`/换新键重试；`erp_write_idempotency` 行可查 |
| `p07-erp-ssh-program.test.mjs`（23，task-83 + task-84 + task-85） | fake ssh2：默认 ssh-program/显式 db-update/拼写错误；明文 `ERP_SSH_PASSWORD` 拒绝、SecretRef、pin 规范化/缺失 fail-closed、SecretRef JSON user 一致性；工单号注入字符（引号/分号/`$()`/反引号/空格/超长/`/`）全部拒绝且不触达 SSH；固定模板 + 独立 argv（含 target 第二 argv）；**task-84**：`E000` 成功码 + `sfb04 1->2` 解析（含容错格式/不可解析）、E000+rc≠0 异常、E001/E002/未知码/无成功码/非零退出/超时/认证/连接失败映射；**task-85**：两阶段 `release`（1→2）/`issue4`（2→4）、`already_released`（release 2/3/4、issue4 4 → changed=false + ALREADY_AT_TARGET_STATUS/UNCHANGED）、E003/E004/E009 映射（message 保留程序中文）、`TARGET_MISMATCH`（契约不符）、target 非法（`ERP_TARGET_STATUS_INVALID`，不触达 SSH）、幂等 hash 区分 target（同键同 target 重放 / 跨 target 409）、审计 `target`/`programCode`/`statusTransition`/`alreadyReleased`、MCP 工具描述含强制 Human 确认门；输出单行/控制符/截断/`password=` 脱敏；wrapper 解析目标 + 回读校验、回读不一致/迁移不可解析/行缺失/读失败 → `ERP_PROGRAM_VERIFY_FAILED`；全链 `targetStatus='4'` 被忽略 + `notice`；回读不一致 → 幂等 `VERIFY_FAILED`（内存 + DB 编码还原）+ 同键不重试程序；失败审计 FAILED/DENIED；PDP 拒绝/前置拒绝（release 5+、issue4 1）/程序幂等 2->2；db-update 回滚不调用 SSH 且忽略 target |

> 以上 ERP 数据均为 **mock/fake transport/fake oracledb/假策略库** 证据；决策落库用例使用真实 Postgres + 真实迁移。
> **Oracle 真实只读 SQL 由服务器 sqlplus 验证（runbook §10）；真实 UPDATE、真实 DSH GUI 内 MCP 注册、容器构建/部署 NOT RUN。**

---

## 13. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P0-7（task-67）首次落地：5 工具 + mock 默认 + real 基础设施 + PDP/审批/幂等/审计写链 + `ontology.erp-kitting@0.2.0` + 齐套 Skill + 契约/测试/证据；真实 ERP 联调 NOT RUN |
| 2026-11-25 | task-68 前置闭合：MCP HTTP（`POST /api/v1/integrations/erp/mcp`）与 stdio 传输 + 生产注册；读/写工具统一工具门 PDP（`erp.tool.invoke` / `erp-tool:<tool>`）+ 写门 Decision 落 `authorization_decisions`（`ad_erp_*` + `ON CONFLICT`）；`erp-assets/**` 随 dist 打包（build 脚本 + Dockerfile 硬门禁）；新增 `ERP_TOOL_DENIED`；新增 3 个测试套件（21 用例） |
| 2026-11-25 | task-69 前置闭合：①工具门策略基线 `BUILTIN_ERP_TOOL_POLICY_ROWS`（admin/tenant-gateway-admin/tenant-admin → `erp.tool.invoke`/`erp-tool:*` allow，默认拒绝与写门语义不变；工具门 `scope`=actor 租户以支持跨租户 `data_scope`）；②ERP 审计持久化 `erp_audit_event`（migration-v56，哈希链 + 幂等 + 按租户/工单查询 + 整链 verify）+ runtime 默认注入 DB sink；③契约 §14.3/§14.4/§14.5 与 `docs/ops/p0-7-deploy-runbook.md`；新增 2 个测试套件（14 用例）；真实 ERP/外部 WORM 锚点 NOT RUN |
| 2026-11-25 | task-72（QA P0-7 前置）：F-02 所有工具结果（成功/错误/工具门拒绝/未知工具）统一 `_meta.adapterMode`+`fixture`、错误 `details.adapterMode`；F-03 工具门 Decision 透传读/计算工具审计，5 工具 `decision_id ↔ pdpDecisionId` join 成立（读/计算 join=1，写工具 join 写门行）；F-04 新增 `erp-operator` 工具门基线（human/service，node/runtime 不放宽，会话只读基线不变）与 stdio E2E 身份 env；新增 5 个测试用例；空表 policyVersion 变为 `pol_9b4b303d0e2887cd` |
| 2026-11-25 | task-74：修正 apikey env header 被误判为明文凭证 —— `apiKeyHeader` 是请求头名，允许普通字符串并校验为合法 HTTP token；真实 key（`apiKey`/`password`/`token`）仍必须 SecretRef，basic/oauth2 语义不变；契约/runbook 给出正确 env 配置（值变量不命名为 `ERP_API_KEY`）；新增 `p07-erp-auth-config.test.mjs`（7 用例）；真实 ERP 联调 NOT RUN |
| 2026-11-25 | task-76：新增 Oracle 直连后端 `ERP_BACKEND=oracle-db`（thick + Instant Client 19.28，目标 Oracle 11g 11.2.0.3/SERVICE_NAME=topprod）：`erp-db-config/sql/oracle/source/kitting`；4 读工具 + `eaagp.check_kitting(workOrderNo)` 绑定参数 SQL、NUMBER/DATE 规范化、唯一 UPDATE（目标白名单 '4'）+ rowcount 分支；SecretRef JSON（user/password）与明文拒绝；新增 `ERP_DB_*` 错误码；Dockerfile `libaio1`、compose Instant Client 挂载/env、runbook §10；新增 `p07-erp-db-oracle.test.mjs`（11 用例）；服务器 sqlplus 只读验证（齐套/缺料/读工具各一次）；**真实 UPDATE/容器部署 NOT RUN** |
| 2026-11-25 | task-78（P0-7 B2）：`permission-pep` 在 activation 把治理面逻辑名（`schema.runtimeToolName`）解析为 DSH 公共名（`mcp__erp__<normalized>_<hash12>`），纯 MCP `toolAllow` 改用 deny 收窄（保留 `read` 等基础工具，避免 allow 掩码隐藏 Ontology 读取路径）+ 调用期 `toolAllow` guard（fail-closed）；未解析/歧义名字 → `toolallow-unresolved` warn（不再静默 skip）；新增 §4.7.4 与独立契约 `dsh-tool-name-mapping.md`；新增映射/最小权限单测（8 用例）与真实 DSH e2e 用例（第 6 个 ERP 工具不可见）；**真机 E2E 复跑 NOT RUN**（写授权语义未改） |
| 2026-11-25 | task-80（E2E-2 修复）：写门 `createPdpErpWriteAuthorizer` 调用 `evaluateDecision` 时补 `scope=principal.selectedTenantId`（与工具门同口径），`data_scope=<tenant>` 的写门 allow 恢复按租户命中、跨租户 `NO_MATCHING_POLICY`；主体租户为空 → DENY `NO_TENANT_SELECTED`（fail-closed，不读策略）；`data_scope IS NULL/'*'` 保持部署级兼容语义（未收紧）；新增 `p07-erp-write-scope.test.mjs`（6 用例，假策略库 + mock 写链）；**真实 ERP 写 NOT RUN** |
| 2026-11-25 | task-81（E2E-2 加固）：写门审批默认 join `approval` 表强校验（存在/`approved`/tool=`erp.update_work_order_status`/requester≠decided_by SoD；无撤销/过期列按 status 判定），失败 `ERP_WRITE_APPROVAL_INVALID`（appended，不进 `TARGET_ERROR_CODES`），无 DB fail-closed；新增 `erp_write_idempotency`（migration-v57，expand-only）持久化幂等（跨重启/实例重放原结果、异载荷 409、失败键 FAILED），内存实现降级为无 DB 兜底；W4 明确成功包络 `changed=false`+`reasonCode=ALREADY_AT_TARGET_STATUS`，W5 非法 target 补 DENIED 审计行；新增 `p07-erp-write-approval-idempotency.test.mjs`（8 用例，真实 embedded PG）；**生产库/真实 ERP 写 NOT RUN** |
| 2026-11-25 | task-83（Human 决策：写路径改程序更新）：新增 `ERP_WRITE_BACKEND=ssh-program\|db-update`（默认 `ssh-program`）；SSH 密码认证（`ssh2`，旧 `ssh-rsa`、ksh、profile.topprod、固定 `czzp003.42r` 模板、工单号白名单独立 argv）；`hostVerifier` SHA256 pin（未配置/不匹配 fail-closed）；结果映射 E001→`ERP_NOT_FOUND`、E002→`ERP_STATUS_TRANSITION_DENIED`、未知码/非零退出/超时/SSH 失败→`ERP_PROGRAM_FAILED`，rc=0 必须回读 Oracle `sfb04='4'` 否则 `ERP_PROGRAM_VERIFY_FAILED`；写链 PDP/审批/幂等/审计不变，审计新增 `writeMode` 与 `program` 脱敏摘要；新增 §5.4、runbook §12、`p07-erp-ssh-program.test.mjs`（13 用例，fake ssh2）；真实 SSH 只读探测 PASS（hostname/command -v fglrun，pin 核对），**真实程序写 NOT RUN**（后由 Manager 于 2026-11-25 执行，见 task-84） |
| 2026-11-25 | task-84（E2E-3 修复，按 czzp003 真实语义）：`czzp003`=**发放**（实测 `E000\|发放成功 sfb04 1->2, sfb24=N`，rc=0，Oracle 1→2）；`E000` 为成功码，解析 `sfb04 <from>-><to>` 并回读 Oracle 必须等于 `<to>`（否则 `ERP_PROGRAM_VERIFY_FAILED`，带 expected/actual/TRANSITION_UNPARSEABLE）；`rc=0` 无 `E000` → `MISSING_SUCCESS_CODE`；`targetStatus` 决策 A **可选/忽略**（旧调用方传 '4' 不报错，结果带 `notice='TARGET_STATUS_IGNORED_PROGRAM_DECIDES'`），旧后端仍只允许 '4'；审计 ATTEMPTED `toStatus=null`/`detail.targetStatus='program-decided'`，SUCCEEDED 使用实际 `fromStatus/toStatus`（1→2）+ `statusTransition`；幂等新增 `VERIFY_FAILED`（内存直接保存；DB 受 migration-v57 CHECK 限制以 `FAILED + error_code` 落库并在读取时还原），同键重放 `ERP_PROGRAM_VERIFY_FAILED`（不重试程序）；Skill 不再硬编码 `toStatus='4'`；`p07-erp-ssh-program.test.mjs` 扩到 16 用例；**修复后真实程序写复验 NOT RUN**（Manager 授权窗口）；对账见 `docs/planning/P0-7-E2E-3-执行记录-2026-11-25.md` |
| 2026-11-25 | task-85（两阶段 + Human 确认门）：MCP 写工具新增 `target: "release"\\|"issue4"`（默认 `release`），映射程序第二 argv；release `sfb04 1→2`、issue4 `2/3→4`；成功判定 = `E000` + 回读 `sfb04` 等于程序报告状态（already_released → `changed=false` + `ALREADY_AT_TARGET_STATUS`）；错误映射补 `E003`→`ERP_STATUS_TRANSITION_DENIED`（message 保留程序中文）、`E004`→`ERP_MATERIAL_LIST_NOT_GENERATED`、`E009`→`ERP_PROGRAM_FAILED`（`SQL_ERROR`），E001/E002 不变；新增 `TARGET_MISMATCH` 校验；幂等载荷哈希与 PDP requestHash 纳入 `target`（跨 target 409，同键同 target 重放）；审计 `target`/`programCode`/实际 `statusTransition`，ATTEMPTED `toStatus` 仍为 null；**强制 Human 确认门**写入工具描述/契约/runbook（“发放/确认发放”，齐套结论不构成授权，无绕过路径）；`p07-erp-ssh-program.test.mjs` 扩到 23 用例、`p07` 全量回归；**真实 release/issue4 写 NOT RUN**（Manager 在 Human 确认 + 审批后执行） |

---

## 14. dist 打包与部署（task-68 / task-69）

> 部署/回滚的逐步操作与 smoke 命令见 `docs/ops/p0-7-deploy-runbook.md`；本节是契约级约束。

### 14.1 构建

- `package.json`：`build = tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs`；
  复制 `src/integrations/erp-assets/**` → `dist/integrations/erp-assets/**`（非 TS 资源 tsc 不处理）；
- `scripts/copy-erp-assets.mjs` 逐文件硬校验（缺失/空文件 → exit 1），不会静默产出缺资产 dist；
- 生产资产定位：`erp-asset.ts` 的 `ERP_KITTING_ONTOLOGY_SOURCE_PATH` 基于 `import.meta.url`，dist 下即
  `dist/integrations/erp-assets/ontology.erp-kitting.yaml`；缺资产 → `ERP_CONFIG_INVALID`（fail-closed）；
- Dockerfile：`RUN npm run build` 后硬门禁 `dist/integrations/erp-assets/*.yaml|*.md` 与 `dist/integrations/erp-mcp-stdio.js` 存在；
- **task-76 运行镜像**：`node:22-slim` runtime 阶段安装 `libaio1`（thick 必需）并清理 apt 缓存；`npm ci --omit=dev` 后
  硬门禁 `test -d node_modules/oracledb`；`ENV LD_LIBRARY_PATH=/opt/oracle/instantclient_19_28`；
- 验证：`p07-erp-dist-assets.test.mjs` 执行真实构建后断言字节一致、并 `import dist/integrations/erp-asset.js`
  编译出与源码树相同的 `compiledDigest`。

### 14.2 生产注册与启动顺序

- `buildGovernanceApp()` 在模块挂载区新增 `registerErpMcpRoutes(app, pool)`：注册 `POST/GET/DELETE /api/v1/integrations/erp/mcp`；
- runtime **懒构造**（首次请求）：生产 `NODE_ENV=production` 且未 `ERP_ALLOW_MOCK_IN_PRODUCTION=true` 时，
  MCP 调用返回 `ERP_CONFIG_INVALID`/`ERP_MOCK_FORBIDDEN_IN_PRODUCTION`，**不会阻断治理面启动/既有路由**；
- **Oracle 后端（task-76）**：`ERP_BACKEND=oracle-db` + `ERP_ADAPTER_MODE=real`；Oracle 连接池同样懒创建（首次工具调用），
  thick init/建池失败只影响 MCP 调用（`ERP_DB_*` fail-closed），治理面启动/既有路由不受影响；
  compose 只读挂载 `/opt/oracle/instantclient_19_28` 与 `../.runtime/security:/run/secrets:ro`；
- **SSH 程序写（task-83）**：`ERP_WRITE_BACKEND=ssh-program`（默认）+ `ERP_SSH_*`；SSH 配置缺失/未 pin 只在
  **首次写**失败（`ERP_CONFIG_INVALID`），读工具与治理面启动不受影响；每次写新建 SSH 连接并回读 Oracle 校验，
  **不回落** DB UPDATE / mock；`db-update` 是显式回滚开关。启动日志/`adapter-status` 增加 `writeBackend`/`writeMode`/
  `sshHostKeyPinned`（只暴露模式与 pin 是否配置，不含 host/user/凭证）；
- **启动顺序（task-69）**：先执行 DB 迁移（含 `migration-v56`），再发布/启动应用。`db` 为 Pool（有 `connect`）时
  runtime 默认注入 `createDbErpAuditSink(db)`，ERP 审计写治理面库 `erp_audit_event`；**迁移缺失 → 审计 append 失败 →
  工具调用 `ERP_AUDIT_UNAVAILABLE`（fail-closed，不静默降级为内存）**；
- 审计与授权决策同库（`DATABASE_URL`）：`authorization_decisions` + `erp_audit_event` 共享租户/请求 id，便于 join 追溯；
- 路由不登记 `route-security` registry：授权由 handler 内按工具调用求值（不修改冻结的 action-registry/route-security）；
- `AUTH_DISABLED=true` 的 dev 身份无租户 → MCP 请求 401（不猜租户）；本地联调请用真实 JWT/mTLS 身份；
- MCP 端点未内置限流/配额：生产建议由网关/反代做请求限流与网络访问控制（`/api/v1/integrations/erp/mcp` 只对受信客户端开放），
  并以最小权限角色登记 §14.3 策略；单次请求体默认受 Fastify 1MB bodyLimit 约束。

### 14.3 策略基线（policy-as-code）与部署登记

**管理员基线（task-69，随代码发布生效，不需要 DB 种子）**：`pdp.ts` 的 `BUILTIN_ERP_TOOL_POLICY_ROWS` 为
`admin` / `tenant-gateway-admin` / `tenant-admin` 登记 `erp.tool.invoke` + `erp-tool:*` 的显式 allow；
仍只对 `kind=human` 且带 JWT 租户成员的主体生效，普通成员/其他角色/node/service 不继承。

**E2E 服务身份（task-72/F-04，随代码发布生效）**：同一基线为 `erp-operator` 登记 `erp.tool.invoke` + `erp-tool:*` allow，
对 **human 与 service** 生效；`erp-operator` **不**进入会话只读基线，node/runtime 仍不继承。
E2E stdio（DSH/本地）按以下 env 指定身份（actor 只来自进程环境，不接受 MCP 请求体自报）：

```text
DATABASE_URL=postgres://...                       # 必填：policy + authorization_decisions + erp_audit_event
ERP_MCP_ACTOR_KIND=service
ERP_MCP_ACTOR_SUBJECT=erp-service
ERP_MCP_ACTOR_TENANT=tenant-a
ERP_MCP_ACTOR_ROLES=erp-operator
ERP_ADAPTER_MODE=mock                             # mock 窗口；真机窗口改 real + ERP_BASE_URL/SecretRef
```

- 该身份只解决**工具门** allow；写工具仍需 §14.3 的写门 DB allow（`erp.work-order:*`）+ 审批；
- 租户隔离保持：决策/审计的租户取 actor 租户，`data_scope` 限定的 DB allow 只在同租户命中；
- E2E 若改用 node mTLS 身份，仍需按下方 SQL 为**具体主体**登记 DB allow（基线不放宽 node）。

**普通角色仍需 DB 登记（示例 SQL，需按真实角色/租户评审后执行）**：

```sql
-- 工具门：允许角色执行 5 个 ERP 工具（读+写；resource 为 erp-tool:<toolName>）
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('kitting-operator', 'erp-tool:*', 'erp.tool.invoke', NULL, 'allow');

-- 写门：允许同一角色把工单变更为 4（task-67 既有 action/resource；不在基线内）
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('kitting-operator', 'erp.work-order:*', 'erp.update_work_order_status', NULL, 'allow');

-- 租户限定（可选）：data_scope=租户 id 时只对该租户的 actor 生效（工具门/写门 PDP scope=actor 租户，task-69/task-80）
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('kitting-operator', 'erp-tool:*', 'erp.tool.invoke', 'tenant-a', 'allow');

-- 写门同样支持租户限定（task-80）：仅 tenant-a 的 actor 可放行写门；tenant-b → NO_MATCHING_POLICY
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('kitting-operator', 'erp.work-order:*', 'erp.update_work_order_status', 'tenant-a', 'allow');

-- 如需显式拒绝（deny 优先于基线 allow）：
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('contractor', 'erp-tool:*', 'erp.tool.invoke', NULL, 'deny');
```

- 非管理员未登记工具门 allow → 所有工具默认拒绝（含读，`NO_MATCHING_POLICY`）；
  `eaagp.check_kitting` 也是工具（同样需要 `erp-tool:eaagp.check_kitting` 或通配）；
- 写门 `erp.update_work_order_status` **不在**基线内：DB policy + 审批钩子仍是唯一来源（task-67 语义不变）；
- **policyDigest 变化（task-69 / task-72）**：基线行按 `builtin:<subject>:<action>:<resource>` 进入 `policyDigest/policyVersion`。
  同一份 DB `policy` 内容下，空表摘要由 task-68 时代的 `sha256:9b7af5…`（`pol_9b7af5593095eb7f`）
  变为 `sha256:3bf27f1124c14219d761297b7c3334e3031ace6808797584a8ceeaae1358da27`（`pol_3bf27f1124c14219`，task-69）；
  task-72 新增 `erp-operator` 行后为 `sha256:9b4b303d0e2887cd8a2acbad6d77478f43a4d08313b32984fb314eb390b39832`
  （`pol_9b4b303d0e2887cd`）。
  影响：Decision 缓存按 digest 失效（自然 miss，无需手工清理）；新写入的 `authorization_decisions.policy_version/policy_digest`
  使用新值；历史决策行**不回填**（追加表，保持当时策略快照）；
- 决策行落 `authorization_decisions`（治理面库）；ERP 审计落 `erp_audit_event`（§14.4）。

### 14.4 审计持久化（task-69）

- 表：`erp_audit_event`（`migration-v56-p07-erp-audit-persistence.sql`，expand-only、可重入）；
  关键列 `event_id / chain_id / sequence / tenant_id / occurred_at / actor_type / actor_id / event_type /
  outcome / reason_code / adapter_mode / work_order_no / idempotency_key / request_id / decision_id /
  policy_version / policy_digest / payload_hash / prev_chain_hash / chain_hash / detail / created_at`；
- 只追加哈希链：`chain_hash = sha256(canonicalJson(整行事实))`，`prev_chain_hash` 指向前一条；
  `sequence` 从 1 连续，DB 唯一索引 `(chain_id, sequence)` 与 `(chain_id, chain_hash)` 双保险；
- 幂等：`event_id` 内容寻址（含 sink 实例 nonce），`ON CONFLICT (event_id) DO NOTHING`；
  同进程重放不重复；进程重启后同 requestId 各自落行（不吞新执行事实）；
- 查询/验证 API：`listErpAuditEvents(db, {tenantId, workOrderNo, eventType, decisionId, limit})`、
  `verifyErpAuditChain(db)`；sink 上对应 `read()` / `verifyChain()`；
- 与授权事实关联：`erp_audit_event.decision_id`（PDP `dec_*`）↔ `authorization_decisions.environment->>'pdpDecisionId'`；
  读/计算 4 个工具的 `decision_id` 来自**工具门** Decision（task-72/F-03），写工具来自**写门** Decision；
- 应用角色只需 INSERT/SELECT（本迁移不授予 UPDATE/DELETE）；**外部审计系统 / WORM 锚点对接 NOT RUN**
  （未写 `audit_checkpoint` 外部锚点，链验证在本库内完成）。

### 14.5 回滚

- **应用回滚（推荐）**：回退到 task-68 版本即停用工具门基线（管理员工具回到默认拒绝）与 DB 审计 sink；
  `erp_audit_event` / `authorization_decisions` 都是追加表，**不要删表/删行**（保留证据）；
- **迁移回滚**：v56 为 expand-only；紧急情况下可让应用先回到内存 sink（回退代码）再评估是否停用表，
  不提供 DROP TABLE 迁移；`migrations.mjs` 的已应用记录保留；
- **策略回滚**：基线随代码回退；DB 登记的普通角色 allow 需按 `DELETE FROM policy WHERE ...`（需审批）单独处理；
- **dist 资产回滚**：回退构建产物（`dist/integrations/erp-assets/**`、`dist/integrations/erp-mcp-stdio.js`），
  或按旧提交重新 `npm run build`；
- **注意顺序**：若应用先于 v56 迁移上线，工具调用会因审计 append 失败而 `ERP_AUDIT_UNAVAILABLE`（fail-closed）；
  回滚同样按“先应用/后数据”的原则执行，避免链写入中断。
