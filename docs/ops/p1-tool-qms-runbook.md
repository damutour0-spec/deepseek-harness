# Runbook：P1 QMS Tool（mock → 真实 MySQL 8.0 只读）

- 状态：**P1-14（2026-11-26）**：真实后端已实现（代码 + fake-pool 单测）；
  真实 QMS **联调/部署 NOT RUN**（由 Manager 部署后执行）
- 适用范围：`qms.search_quality_records`（只读）MCP Tool 的部署/验证/切换/轮换/回滚
- 关联：
  [`phase2-p1-tool-model.md`](../contracts/phase2-p1-tool-model.md)、
  [`phase2-p1-tool-implementation-notes.md`](../contracts/phase2-p1-tool-implementation-notes.md) §10、
  [`phase2-p1-scenario-b-qms-quality-records.md`](../contracts/phase2-p1-scenario-b-qms-quality-records.md)

> 切换的真实边界：mock Adapter 通过 ≠ 真实 QMS 验收。真实 MySQL 连通/授权/数据正确性
> 必须由运维窗口按下文逐项留证；未执行项保持 **NOT RUN**。

## 1. 组件与已验证事实

| 组件 | 位置 | 说明 |
|---|---|---|
| Tool 契约/Adapter 工厂 | `governance/src/integrations/qms-tool-adapter.ts` | `eaagp.tool/v2` 内容、mock（确定性 fixture）、`QMS_DB_MODE` 选择 |
| MySQL 只读 Adapter | `governance/src/integrations/qms-mysql-adapter.ts` | SecretRef、懒建池、参数化 SELECT、超时、行映射、错误收敛 |
| 共享错误/结果版本 | `governance/src/integrations/qms-core.ts` | 域内错误码 + `QmsAdapterError` |
| MCP 运行时 | `governance/src/integrations/qms-mcp-server.ts` | JSON-RPC 子集 + Session/Grant/PDP/tool_invocations（本卡零改动） |
| 单测 | `governance/test/p1-14-qms-mysql-adapter.test.mjs` | fake pool，19 用例 |
| 依赖 | `governance/package.json` | `mysql2@^3.24.6`（`npm ci` 安装） |

已验证事实（Manager，2026-11-26）：

- MySQL 8.0：`10.0.6.179:3306`，库 `lcmysql`；
- 只读账号 `eaagp_ro`：**仅 SELECT**；
- SecretRef：`/opt/eaagp/.runtime/security/qms-mysql.json`（宿主，root 0600）
  → 容器 `/run/secrets/qms-mysql.json`（只读挂载，`../.runtime/security:/run/secrets:ro`）；
- 主表 `qpm_incoming_material_problem`（29,263 行）；
- 治理容器到 MySQL TCP 可达（已验证）。

## 2. 配置

| 变量 | 默认 | 说明 |
|---|---|---|
| `QMS_DB_MODE` | `mock` | 测试默认 `mock`；**生产设 `mysql`**（未知值 fail-closed） |
| `QMS_MYSQL_SECRET` | `file:/run/secrets/qms-mysql.json` | 只允许 SecretRef：`env:<NAME>` / `file:<path>` |
| `QMS_MYSQL_HOST` / `QMS_MYSQL_PORT` / `QMS_MYSQL_DATABASE` | 未设 | 非敏感覆盖（如指向只读副本）；不设则用 SecretRef payload |
| `QMS_DB_POOL_MAX` | 4 | 池上限（1..10） |
| `QMS_DB_CONNECT_TIMEOUT_MS` | 5000 | 建连超时（100..10000） |
| `QMS_DB_QUERY_TIMEOUT_MS` | 8000 | 单次查询（含取连接）预算（100..10000，**硬上限 10s**） |
| `QMS_MYSQL_PASSWORD` | — | **明文哨兵**：出现即 `QMS_DB_CONFIG_INVALID`；不得设置 |
| `QMS_ADAPTER_MODE` | `mock` | 历史开关；`qms` 已退役 → fail-closed |

> `deploy/docker-compose.prod.yml` 已显式写入生产默认（`QMS_DB_MODE=mysql`、
> `QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`、池/超时），`governance/.env.example`
> 已补 P1-14 示例段；服务器仍可用 `.env.prod` 覆盖（compose `env_file: .env.prod`）。
> compose 变更**未部署**（NOT RUN）。

SecretRef 文件（root 0600；容器只读）：

```json
{"host":"10.0.6.179","port":3306,"database":"lcmysql","user":"eaagp_ro","password":"<secret>"}
```

替换/创建（在服务器上，示例）：

```bash
sudo install -m 0600 -o root -g root /dev/stdin \
  /opt/eaagp/.runtime/security/qms-mysql.json <<'JSON'
{"host":"10.0.6.179","port":3306,"database":"lcmysql","user":"eaagp_ro","password":"<secret>"}
JSON
```

`QMS_DB_MODE=mysql` 时构造 adapter **不读盘、不联网**；首次查询才解析 SecretRef 并建池。
SecretRef 读取/字段错误 → `QMS_DB_CONFIG_INVALID`（fail-closed，不降级 mock）。

## 3. 只读账号核对（部署前）

以 DBA/只读账号执行（不要用超级账号）：

```sql
SHOW GRANTS FOR 'eaagp_ro'@'%';
-- 期望：仅 GRANT SELECT ON `lcmysql`.* TO 'eaagp_ro'@'%'（或等价只读角色）
SHOW CREATE TABLE lcmysql.qpm_incoming_material_problem;
SELECT COUNT(*) FROM lcmysql.qpm_incoming_material_problem;   -- 约 29263
SELECT ID, PART_NO, BATCH, FAILURE_MODE, INSPECTION_RESULT, CREATED_TIME
FROM lcmysql.qpm_incoming_material_problem
WHERE PART_NO = '3000042352' AND BATCH = '26092204'
ORDER BY CREATED_TIME DESC LIMIT 5;
```

必须确认：

1. `eaagp_ro` 对目标库**只有 SELECT**（无 INSERT/UPDATE/DELETE/DDL）；
2. 表名/列名与 `qms-mysql-adapter.ts` §SQL 映射一致；
3. 账号来源主机与治理容器出口一致（否则 1045 `ER_ACCESS_DENIED_ERROR`）；
4. 记录数/样例与 Manager 提供的已知值一致（防止连错库/错表）。

## 4. mock 基线（切换前）

```powershell
cd governance
node --import tsx --test test/p1-14-qms-mysql-adapter.test.mjs
node --import tsx --test test/p1-tool-asset-v2.test.mjs
```

必须全绿（当前：19 + 11 pass），并保留 `p1-tool` 的四段 `[evidence]` 输出。

## 5. mock → mysql 切换

前置（缺一不可）：

1. 只读账号/权限核对（§3）通过；
2. SecretRef 文件已按 §2 放置，权限 root 0600；
3. 治理容器可解析并读取 `/run/secrets/qms-mysql.json`；
4. 已完成新 Tool 版本 freeze（见 §5.1），RolePackage/ReleaseManifest/SessionManifest 已重签；
5. 有变更窗口与回滚计划（§8）。

### 5.1 Tool 版本（P1-14 schema 增量）

P1-14 的输入 schema 新增 `productNo`/`batch`、输出 item 字段按真实 QMS 定稿，
`buildQmsToolV2Content()` 的 input/output digest **已变化**。因此：

1. freeze 新 `tool.qms.search_quality_records@<new>`（`eaagp.tool/v2`，permissionRef 仍
   `qms.tool.invoke`，dataScopes 仍 `qms.quality.read`）；
2. RolePackage 引用新精确版本 → `POST /api/v1/tool-build-artifacts`；
3. 重签 ReleaseManifest/SessionManifest（TOOL Entry digest = 新 `content_digest`）；
4. 旧版本保留只读，不删除、不改历史 Manifest。

> 本卡**未执行** freeze/发布/部署（任务硬约束）；由 Manager 在部署窗口完成并留证。

### 5.2 步骤

1. 在服务器 `.env.prod` 设置 `QMS_DB_MODE=mysql`、`QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`
   （及可选超时/池参数，见 §2）。
2. `docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d governance`
   （按现有发布流程；不单独重启无关服务）。
3. 确认进程内 QMS MCP 运行时以新绑定启动（`tools/list` 的 `_meta.contentDigest` 与新版本一致）。
4. 按 §6 验证；任何一项失败按 §8 回滚。
5. 切回：`QMS_DB_MODE=mock` + 重启治理进程即可；已产生的决策/调用台账保留。

## 6. 切换后验证（逐项留证）

1. `tools/list`：只暴露 `qms.search_quality_records`，`_meta.permissionRef='qms.tool.invoke'`、
   `namespace='qms'`、`contentDigest` 与新 Tool 版本一致；inputSchema 含 `productNo`/`batch`。
2. 一次只读调用（样例参数）：

   ```json
   {"productNo":"3000042352","batch":"26092204","limit":5}
   ```

   期望：`isError=false`、`adapterMode='mysql'`、`fixture=null`、`items.length<=5`；
   每条记录字段齐全（`recordId/defectType/description/productNo/batch/inspectionResult/
   supplier/eightDFormNo/redressFormNo/badAmount/createdAt`）。
3. 空结果（不存在的 productNo）：`isError=false`、`items=[]`、`total=0`（空不是错误）。
4. 时间范围：`from`/`to` 闭区间生效；`from > to` → `QMS_QUERY_INVALID`。
5. 审计：`authorization_decisions` 有 PERMIT 行（`action=qms.tool.invoke`、
   `resource=qms-tool:qms.search_quality_records`）；`tool_invocations` 有 SUCCEEDED 行且
   `result_digest = digestContent(result_json)`；`status/duration_ms` 可复核。
6. 负向：无 Grant / 无 dataScope / Manifest 无 Entry / 跨租户 / PDP DENY → 均 DENY 且
   **不触达 MySQL**（`tool_invocations.status='DENIED'`，无对应连接）。
7. 错误注入（可选，变更窗口内）：停 MySQL/改错密码，确认返回
   `QMS_DB_CONNECT_FAILED` / `QMS_SOURCE_AUTH_FAILED`（`isError=true`），
   `tool_invocations.status='FAILED'`，**无伪造 items**。
8. 脱敏：`authorization_decisions` / `tool_invocations` / 进程日志中 grep 不到密码、
   SecretRef 内容、连接串；`adapterMode` 与实际一致（mock 不得冒充真实）。

## 7. 排障

| 现象/错误码 | 可能原因 | 处理 |
|---|---|---|
| `QMS_DB_CONFIG_INVALID`（`QMS_MYSQL_PASSWORD`） | 设置了明文密码 env | 删除 `QMS_MYSQL_PASSWORD`，改用 `QMS_MYSQL_SECRET` |
| `QMS_DB_CONFIG_INVALID`（SecretRef） | 非 `env:`/`file:`、文件缺失/为空、JSON 缺字段、端口/库名非法 | 按 §2 修正；错误信息只报字段名/引用名，不报值 |
| `QMS_DB_DRIVER_UNAVAILABLE` | `mysql2` 未安装（镜像未 `npm ci`） | 重新构建镜像/安装依赖；确认 `node_modules/mysql2` 存在 |
| `QMS_DB_CONNECT_FAILED (ECONNREFUSED/ETIMEDOUT)` | 网络/防火墙/端口/主机错 | 从治理容器 `nc -vz 10.0.6.179 3306`；核对 host/port |
| `QMS_SOURCE_AUTH_FAILED (ER_ACCESS_DENIED_ERROR)` | 账号/密码错、来源主机未授权、账号过期 | DBA 核对 `eaagp_ro` 与来源主机；轮换密码（§8） |
| `QMS_SOURCE_AUTH_FAILED (ER_TABLEACCESS_DENIED_ERROR)` | 只读账号缺 SELECT | DBA 补 `GRANT SELECT`（不得给写权限） |
| `QMS_DB_QUERY_FAILED (ER_NO_SUCH_TABLE)` | 连错库/表名漂移 | 核对 `database=lcmysql` 与表名 |
| `QMS_DB_QUERY_TIMEOUT` | 慢查询/锁/网络 | 查看 `SHOW PROCESSLIST`；确认 `PART_NO`/`CREATED_TIME` 有索引；必要时调低 `QMS_DB_QUERY_TIMEOUT_MS`（≤10s） |
| `QMS_RESPONSE_INVALID` | 行缺 `ID`/返回形状异常 | 核对表结构与 Adapter 版本；整批拒绝属预期 fail-closed |
| `QMS_ADAPTER_NOT_CONFIGURED` | `QMS_ADAPTER_MODE=qms` 未退役配置；`QMS_DB_MODE` 拼错 | 改 `QMS_DB_MODE=mysql`；模式未知 fail-closed 属预期 |
| `TOOL_DENIED`/`TOOL_NOT_IN_ROLE_PACKAGE` | PDP/Grant/Manifest 未放行 | 先查 `authorization_decisions` 该 request_id，再查 SessionManifest Entry/Grant |

排查顺序（与契约 §6 一致）：

1. `authorization_decisions` 是否有该 `request_id` 行（无 → 未进工具门/PDP 故障）；
2. `tool_invocations` 是否有 SUCCEEDED/FAILED/DENIED 行（无 → 上下文缺失或台账写失败）；
3. SessionManifest TOOL Entry 的 `ref/version/digest` 与资产版本是否一致；
4. PDP 策略 `qms-tool:*` + `qms.tool.invoke` 是否命中；
5. 真实 MySQL 只看 Adapter 错误码/超时，不打印 SecretRef 内容。

## 8. 轮换与回滚

### 8.1 账号密码轮换（建议 90 天或泄露时立即）

1. DBA 创建/更新只读账号密码（保留仅 SELECT 权限；不得临时提权）；
2. 以新内容**原子替换**宿主 SecretRef 文件：

   ```bash
   sudo install -m 0600 -o root -g root /dev/stdin \
     /opt/eaagp/.runtime/security/qms-mysql.json <<'JSON'
   {"host":"10.0.6.179","port":3306,"database":"lcmysql","user":"eaagp_ro","password":"<new>"}
   JSON
   ```

3. 重启承载 QMS MCP 的进程（池由 SecretRef 懒建；进程内旧池不会自动换密码）：
   `docker compose ... up -d --force-recreate governance`（按现有发布流程）。
4. 验证：一次真实查询成功；`tool_invocations` 记 SUCCEEDED；日志无密码；
5. DBA 撤销旧密码（确认无其它调用方依赖后）；
6. 失败即回滚：恢复旧 SecretRef 内容 + 重启（旧密码在撤销前仍可用）。

> 轮换期间不要并发改 `QMS_DB_MODE`；两个变更分开执行，便于定位。

### 8.2 回滚

- 运行时：`.env.prod` 改 `QMS_DB_MODE=mock` → 重启治理进程（mock fixture 恢复，
  明确标记 `adapterMode=mock`）；已产生的决策/调用台账保留；
- 资产：RolePackage 引用回旧精确版本 → 重建/重签；不删除旧版本、不改历史 Manifest；
- 密码：恢复旧 SecretRef → 重启；确认新密码未撤销；
- 不执行生产 DB 迁移回滚（本卡无新迁移）。

## 9. 已知限制 / NOT RUN

- 真实 QMS 连接、授权、数据正确性、错误注入、轮换演练：**NOT RUN**（需 Manager 部署窗口）；
- 新 Tool 版本 freeze/发布、RolePackage 重签、SessionManifest 重签：**NOT RUN**（部署动作）；
- `.env.example` / `docker-compose.prod.yml` 的 QMS 段**已更新**（P1-14），但 compose 变更
  **未部署/未在服务器验证**；服务器以 `.env.prod` 实际生效值留证为准；
- 节点侧 `mcp__qms__*` 映射与 `permission-pep` QMS 白名单（T-04/T-05）；
- `runtime_audit_event` 6 字段运行审计（P1-7）；当前证据为 `authorization_decisions` +
  `tool_invocations`；
- 真实容器的 `mysql2` 安装/`npm ci --omit=dev` 验证（本卡仅本地安装 + tsc/单测）；
- `mysql2` 对 `DATETIME` 的 `timezone:'Z'` 解释：若 QMS 实际按 Asia/Shanghai 写入，
  `createdAt` 会显示为 UTC 偏移；联调时用样例记录核对（如需 wall-clock 字符串可改
  `dateStrings:true`，属 P1-15 选项）。
