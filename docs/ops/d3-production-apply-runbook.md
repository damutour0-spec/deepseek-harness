# D3 生产应用 Runbook：tenant-a 租户级配置覆盖

- 状态：**PREPARED / NOT RUN**（脚本、dry-run、回滚与证据模板已就绪；生产未迁移、未写覆盖行、未改 `.env.prod`）
- 日期：2026-12-01
- 适用 HEAD：`67ff0fcd35977228240c0fb7cddc0b2aaf4b3f6c`；D3 提交 `54fb132`
- 变更对象：`tenant_config` 一行 —— `tenant-a / market.subscription.required = true`
- 目标：**只让 tenant-a 的“新 Session 创建”强制 ACTIVE Subscription**；`default` 与其他租户、既有 Session、全局 env 均不变
- 脚本：
  - [`deploy/d3-apply-tenant-config.mjs`](../../deploy/d3-apply-tenant-config.mjs)（操作端 SSH 包装器，默认 dry-run）
  - [`deploy/d3-apply-tenant-config.sh`](../../deploy/d3-apply-tenant-config.sh)（治理主机端执行器，默认 dry-run）
- 只读基线：[2026-12-01-d3-pg-readonly-baseline.md](2026-12-01-d3-pg-readonly-baseline.md)
- 设计/实现：[ADR-0022](../adr/0022-tenant-config-override.md)、[d3-tenant-config-implementation.md](d3-tenant-config-implementation.md)

> **本 runbook 不授权、也没有执行任何生产变更。**
> 当前实测：v64 未应用、`tenant_config` 不存在、D3 代码未部署，因此 `preflight` 为 `BLOCKED`。
> 任何 `--apply` 都必须先取得本文 §3 的授权点，且由两人执行/见证。

## 1. 变更内容与不变量

### 1.1 唯一写操作

```sql
INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
VALUES ('tenant-a', 'market.subscription.required', 'true'::jsonb,
        '<operator>', 'D3 acceptance window=<window-id> operator=<operator>')
ON CONFLICT (tenant_id, config_key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_by = EXCLUDED.updated_by,
  note = EXCLUDED.note,
  revision = tenant_config.revision + 1,
  updated_at = now();
```

- 表：`tenant_config`（v64，`PRIMARY KEY (tenant_id, config_key)`）。
- 语义优先级：**租户覆盖 > 全局 env > 内置默认 `false`**。
- 第一次应用 `revision=1`；重复执行会 `+1`，脚本在“已是 true”时直接跳过，不制造 revision 噪音。

### 1.2 不变量（必须逐条验证）

| # | 不变量 | 期望 |
|---|---|---|
| I1 | 全局 gate 不变 | 容器 `MARKET_SUBSCRIPTION_REQUIRED` 仍未设置；`.env.prod` 无该键；sha256 前后一致 |
| I2 | 仅 tenant-a 有覆盖 | `tenant_config` 总行数 = 1，且 `tenant_id='tenant-a'`、`value=true` |
| I3 | 对照租户不生效 | `default` 的运行时解析仍 `required=false source=global` |
| I4 | 其他租户不受影响 | 无其他覆盖行；不会因 tenant-a 被拒 |
| I5 | 既有 Session 不回溯 | 覆盖只影响**新** Session 创建检查点；历史 72 条 tenant-a Session 不变 |
| I6 | 不改 schema | `schema_migrations` 行数不变；不执行迁移 |
| I7 | 不重启服务 | 覆盖读取是每次决策一次主键查询，无缓存；**不需要**重启 governance |
| I8 | 可回滚 | 删除该行即回落全局 `false`，无需重启 |

### 1.3 影响面

- **tenant-a 新 Session**：若对应 Grant 没有 ACTIVE Subscription，创建返回
  `403 SESSION_SUBSCRIPTION_REQUIRED`（`configSource='tenant'`、`configGlobalRequired=false`）。
- **tenant-a 有 ACTIVE Subscription**：订阅门通过，继续 Release/PDP。
- **default / 其他租户**：行为与变更前一致。
- **既有 Session/TaskRun**：不回溯、不终止。
- **当前生产**：tenant-a 只有 18 条 `REVOKED` Grant，**没有 ACTIVE Grant**，所以短期实际影响面接近零；
  一旦新建 ACTIVE Grant，就会按新规则要求订阅。

## 2. 当前基线（只读，2026-12-01T04:44:54Z）

| 项 | 实测 | 对应用户动作 |
|---|---|---|
| `schema_migrations` | 69 条；最新 `migration-v63-...` | 未满足 |
| v64 行数 | **0** | 未满足 |
| `tenant_config` | `to_regclass` = NULL | 未满足 |
| governance 镜像 | `sha256:1e01f243…`，`2026-12-01T01:45:22Z` | 早于 D3 提交，未满足 |
| `tenant-config.js` / `resolveSubscriptionRequired` | 不存在 / 0 | 未满足 |
| 全局 gate env | `MARKET_SUBSCRIPTION_REQUIRED` 未设置 | 已满足 |
| `.env.prod` gate 行 | 0 | 已满足 |
| `tenant-a` / `default` | 均存在且 active | 已满足 |
| ACTIVE Grant | 无（18 条均 REVOKED） | HTTP 验收夹具不足 |
| healthz | 200（静态） | 仅参考，不证明 DB |

完整证据见 [只读基线](2026-12-01-d3-pg-readonly-baseline.md)。**禁止**在 v64/代码未就绪时写覆盖行：
行虽可写，但不会被旧代码读取，只会制造“已开启”的假象。

## 3. 授权点（缺一不可）

| 授权点 | 谁批准 | 授权内容 | 证据 |
|---|---|---|---|
| **AP-0** | Human（业务/生产负责人） | 批准 D3 生产应用、窗口、仅 `tenant-a` 范围、操作人 + 见证人 + 回滚责任人 | 授权记录/工单（含窗口 ID） |
| **AP-1** | Human + Ops/发布负责人 | **单独**批准部署含 v64 的 governance 镜像（会触发自动迁移） | 部署记录、镜像 digest、`schema_migrations` v64 |
| **AP-2** | Human | 在 AP-1 验证通过、preflight 为 `READY_TO_APPLY` 后，批准写入 tenant-a 覆盖行 | preflight 日志 + 双人确认 |
| **AP-3** | Manager/QA（业务验收） | 接受验证证据并关闭窗口 | §6 证据包 |
| **AP-4** | Human（可授权值班 Ops 执行） | 批准回滚/中止 | 回滚记录 |
| **AP-5** | Human + DBA + SEC（仅紧急） | 批准 `DROP TABLE tenant_config` 等整层操作 | 事故记录 + 双人复核 |

约束：

- **AP-1 与 AP-2 不得合并为一次操作**：代码部署（含自动迁移）与配置行写入的影响面不同，必须分两步验证。
- 没有 AP-2，不得运行任何 `--apply`；脚本的 `--confirm APPLY-TENANT-A` 只是防误触，不替代授权。
- 没有 AP-4，不得在验证失败时“先删了再说”；失败时保留现场并升级。
- PG 口令轮换是**另一个变更**（见 [PG runbook](pg-password-rotation-runbook.md)），不得与本窗口合并。

## 4. 执行步骤

> 下列命令假设操作端为 Windows PowerShell；Linux/macOS 把 `$env:` 换成 `export` 即可。
> 所有 `EAAGP_SUDO_PW` 从密码库注入，**不得**写进命令历史、脚本、工单或本文。

### Step 0：只读 preflight（当前会 BLOCKED）

```powershell
$env:EAAGP_SUDO_PW = '<从密码库注入>'
node deploy/d3-apply-tenant-config.mjs `
  --host 10.0.6.185 `
  --mode preflight `
  --out .tmp\d3-preflight-<window>.log

Remove-Item Env:EAAGP_SUDO_PW
```

- 期望（AP-1 完成后）：`status=READY_TO_APPLY`、退出码 0。
- 当前实测：`status=BLOCKED`，原因 `v64_migration` / `tenant_config_table` / `deployed_code`。
- **BLOCKED 时停止**；不要用 SQL 手工建表或手工写行绕过。
- 如已在治理主机，也可直接运行：

```bash
EAAGP_SUDO_PW='<从密码库注入>' \
  bash /opt/eaagp/deploy/d3-apply-tenant-config.sh --mode preflight
```

### Step 1：部署含 v64 的 governance（AP-1，单独授权；本卡不执行）

按现有 governance 部署流程构建/上线包含 D3 提交的镜像。容器入口
`scripts/migrate-and-start.mjs` 会在启动时按 `db/migrations.mjs` 自动应用尚未记录的迁移，
因此 **v64 会随代码部署自动应用**；**不要**在宿主机手工跑 `npm run migrate`
（生产宿主机没有 Node；且迁移应由唯一入口执行）。

部署后只读核对：

```bash
# 1) v64 记录 + 总迁移数（应 +1，最新为 v64）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations;"
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 2;"

# 2) 表结构（7 列、主键、config_key 索引）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema='public' AND table_name='tenant_config'
 ORDER BY ordinal_position;"
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='tenant_config' AND indexname='tenant_config_key_idx';"

# 3) 空表（必须 0 行）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM tenant_config;"

# 4) 代码：D3 模块与导出存在
sudo docker exec deploy-governance-1 test -s /app/dist/config/tenant-config.js && echo CODE_TENANT_CONFIG=yes
sudo docker exec deploy-governance-1 grep -c resolveSubscriptionRequired /app/dist/market/subscription.js
```

验收：v64 恰好 1 行、表存在且 0 行、代码检查通过、容器 `running`、healthz 200。
失败处理：迁移失败时容器不会启动（`migrate-and-start.mjs` fail-closed）；回滚到上一镜像，
不要手工改 `schema_migrations`。

> **D3 代码部署本身是生产变更**，必须单独取得 AP-1；本文只描述验证，不构成部署授权。

### Step 2：再跑 preflight（AP-2 的前置证据）

重复 Step 0。期望 `READY_TO_APPLY`。把完整输出保存为证据 E1（见 §6）。

此时脚本还会检查：

- `tenant_config` 空表、tenant-a 无覆盖；
- 全局 gate 为 off、`.env.prod` 无 gate 行；
- tenant-a 没有“ACTIVE Grant 但无 ACTIVE Subscription”的存量（当前为 0）；
- 无迁移 advisory lock、磁盘 ≥ 512 MiB、healthz 200、`.env.prod` 指纹。

### Step 3：dry-run 查看写入计划（不写库）

```powershell
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply
```

期望：`status=READY_TO_APPLY`，打印备份路径、SQL、验证步骤，退出码 0；**未创建目录、未备份、未写库**。
如果仍 `BLOCKED`，回到 Step 1/2。

### Step 4：正式应用（AP-2；双人）

操作人执行，见证人记录窗口 ID、命令、输出与时间：

```powershell
$env:EAAGP_SUDO_PW = '<从密码库注入>'
node deploy/d3-apply-tenant-config.mjs `
  --host 10.0.6.185 `
  --mode apply --apply `
  --window-id D3-YYYYMMDD-01 `
  --operator <操作人标识> `
  --confirm APPLY-TENANT-A `
  --out .tmp\d3-apply-<window>.log

Remove-Item Env:EAAGP_SUDO_PW
```

脚本行为（按顺序）：

1. 重新跑 preflight；BLOCKED 直接退出 3，**零写入**；
2. 已是 `true` → `ALREADY_APPLIED`，只做 verify，不增加 revision；
3. 备份到 `/opt/eaagp/backups/d3-tenant-config/<UTC 时间>-<window>/`：
   - `manifest.txt`（镜像/迁移/`.env.prod` sha256/tenant-a 当前行）；
   - `tenant_config.before.sql`（表级 data-only 备份）；
   - `mfg_governance.dump`（默认全库 `pg_dump -Fc`，可 `--no-full-backup` 关闭，不推荐）；
   - 备份目录 700，文件 600；
4. 事务内写一行（`BEGIN ... COMMIT`），失败自动回滚；
5. 立即 verify；失败返回 5 并打印回滚命令，**不自动删除**（保留现场）。

成功输出：`status=APPLIED_AND_VERIFIED`、`D3_APPLY_OK`、退出码 0。
证据目录：`/opt/eaagp/evidence/d3-tenant-config/<UTC 时间>-<window>/evidence.json`。

参数说明：

- `--replace`：仅当 tenant-a 已存在 `false`/其他值、经 AP-2 复核后使用；默认遇到冲突会阻断。
- `--allow-active-grants-without-sub`：仅当 AP-2 明确接受“这些 Grant 的新 Session 将被拒”时使用；当前不需要。
- `--no-full-backup`：仅在已由 DBA 另行完成全库备份并记录 sha256 时使用。

### Step 5：验证（脚本 + 手工）

#### 5.1 脚本自动验证

```powershell
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode verify
```

期望 `status=VERIFIED`，退出码 0。脚本检查：

| 检查 | 期望 |
|---|---|
| 行 | `tenant-a / market.subscription.required / true` |
| 隔离 | 总行数 1；其他租户/键 0 |
| 运行时解析 | `tenant-a required=true source=tenant global=false`；`default required=false source=global` |
| `.env.prod` | sha256 与 apply 前一致 |
| `schema_migrations` | 行数不变 |
| healthz | 200（仅参考） |

> 运行时解析检查通过 `docker exec ... node` 直接调用已部署的
> `resolveSubscriptionRequired`（只读 SELECT），是“仅 tenant-a 生效”的**权威代码级证据**。
> 该检查在代码部署后才可执行；本次（代码未部署）**NOT RUN**。

#### 5.2 DB 证据

```sql
SELECT tenant_id, config_key, value, revision, updated_at, updated_by, note
  FROM tenant_config ORDER BY tenant_id, config_key;

SELECT count(*) AS total FROM tenant_config;
SELECT count(*) AS other FROM tenant_config
 WHERE NOT (tenant_id='tenant-a' AND config_key='market.subscription.required');
```

#### 5.3 HTTP 行为验收（需要 Grant 夹具）

前置：tenant-a 存在一个 **ACTIVE Grant 且无 ACTIVE Subscription**；以及一个**有 ACTIVE Subscription**的 Grant。
当前生产只有 18 条 REVOKED Grant，**没有 ACTIVE Grant**，因此本项当前 **NOT RUN / 夹具不足**。

在取得真实、合法的 Grant 与管理员/SSO 身份后（不得伪造 JWT、审批或 Grant）：

```bash
# 模板：不要把 token/secret 写进日志
curl -sk -X POST "https://eaagp.lcetron.com:4433/api/v1/market/sessions" \
  -H "Authorization: Bearer <ADMIN_OR_SSO_TOKEN>" \
  -H 'content-type: application/json' \
  -H "Idempotency-Key: d3-accept-$(date +%s)" \
  -d '{"tenantId":"tenant-a","orgPositionId":"<pos>","grantId":"<grant>","purpose":"D3 acceptance","resourceId":"<resource>","dataScopeRequests":[]}' \
  -w '\nstatus=%{http_code}\n'
```

| # | 对象 | 期望 |
|---|---|---|
| H1 | tenant-a，无 ACTIVE Subscription | `403 SESSION_SUBSCRIPTION_REQUIRED`；`details.configSource='tenant'`、`configGlobalRequired=false` |
| H2 | tenant-a，有 ACTIVE Subscription | 通过订阅门，继续 Release/PDP（不因本次覆盖被额外拒绝） |
| H3 | `default`，同等条件 | 行为与变更前一致（不因 tenant-a 覆盖被拒） |
| H4 | 历史 Session/TaskRun | 不回溯、不误伤；抽样状态不变 |

H1/H2/H3 的响应体与审计查询结果保存为证据 E8；如果夹具不具备，明确写 `NOT RUN`，
**不得**用 SQL 直接造 ACTIVE Grant/Subscription 冒充验收。

#### 5.4 审计抽查

```sql
SELECT decision, reason, count(*)
  FROM authorization_decisions
 WHERE action='mkt.session.create'
   AND decided_at >= '<窗口开始时间>'
 GROUP BY decision, reason
 ORDER BY 2;
```

期望出现 `SESSION_SUBSCRIPTION_REQUIRED`（仅 tenant-a 的无订阅尝试），且其他租户无异常增长。
注意：配置解析结果目前只进入 gate/拒绝详情，**不写入 `authorization_decisions`**；
审计证据需结合响应 `details` 与会话记录，不能声称审计表已记录 `configSource`。

### Step 6：证据归档与关窗（AP-3）

| 证据 | 内容 | 位置 |
|---|---|---|
| E1 | preflight 输出（READY）与脚本 sha256 | 操作端 `.tmp/d3-preflight-*.log` |
| E2 | AP-1 部署记录、镜像 digest、v64/表/代码核对 | 部署记录 + SQL 输出 |
| E3 | 备份 manifest、dump sha256、`pg_restore -l` 行数 | `/opt/eaagp/backups/d3-tenant-config/<stamp>/` |
| E4 | apply 输出、SQL 返回行、`APPLIED_AND_VERIFIED` | `.tmp/d3-apply-*.log` + evidence.json |
| E5 | verify 输出（含运行时解析） | 操作端 `--out` 日志；apply 的 evidence.json 可交叉引用 |
| E6 | `.env.prod` sha256 前后一致（脚本记录） | evidence.json |
| E7 | DB 行/隔离查询 | §5.2 SQL 输出 |
| E8 | H1–H3 HTTP 响应/审计（或 `NOT RUN` 原因） | 请求/响应副本（脱敏） |
| E9 | 双人签名、窗口起止、回滚命令 | 工单/关窗记录 |

关窗条件：E1–E9 齐全；`--mode verify` 为 `VERIFIED`；无未解释的 5xx/拒绝增长；AP-3 签署。

## 5. 回滚

### 5.1 触发条件（任一）

- `--mode verify` 非 `VERIFIED`；
- tenant-a 出现**非预期**的 `SESSION_SUBSCRIPTION_REQUIRED` 增长或业务报障；
- 发现全局 gate 被意外开启/其他租户被影响；
- 覆盖行值/租户/键不正确，或 `.env.prod` 指纹变化；
- AP-2/AP-3 决定中止。

### 5.2 首选回滚：删除单行（无需重启）

```powershell
$env:EAAGP_SUDO_PW = '<从密码库注入>'
node deploy/d3-apply-tenant-config.mjs `
  --host 10.0.6.185 `
  --mode rollback --apply `
  --window-id D3-YYYYMMDD-02 `
  --operator <操作人标识> `
  --confirm ROLLBACK-TENANT-A `
  --out .tmp\d3-rollback-<window>.log
```

脚本会先备份当前行（表级快照），再：

```sql
DELETE FROM tenant_config
 WHERE tenant_id='tenant-a'
   AND config_key='market.subscription.required'
RETURNING tenant_id, config_key, value, revision;
```

期望：`status=ROLLED_BACK`；`tenant-a required=false source=global`；`default` 不变；
`.env.prod` sha256 不变；`schema_migrations` 不变。**不需要重启服务。**

手工等价 SQL（仅在脚本不可用时，需 AP-4 + 双人）：

```sql
BEGIN;
DELETE FROM tenant_config
 WHERE tenant_id='tenant-a'
   AND config_key='market.subscription.required'
RETURNING tenant_id, config_key, value, revision;
COMMIT;
```

### 5.3 代码回滚

回滚到部署前镜像（保留 `tenant_config` 表）。旧代码不读取该表，覆盖行变为惰性；
为恢复“无覆盖”事实，仍应按 §5.2 删除该行。表可保留（无副作用），无需 `DROP`。

### 5.4 紧急整层回滚（AP-5，最后手段）

仅在表损坏/单行删除无法执行、且 Human + DBA + SEC 批准时：

```sql
DROP TABLE IF EXISTS tenant_config;
```

效果：**所有租户**回落全局层；代码在表缺失时捕获并降级为
`TENANT_CONFIG_UNAVAILABLE`（fail-safe，不误开/误关）。不要把它当作常规回滚。
**不要**用全库 dump 恢复单行——那会丢失备份后的其他写入；全库 dump 只用于灾难恢复。

## 6. 失败处理与中止条件

| 情形 | 处理 |
|---|---|
| preflight `BLOCKED`（v64/表/代码/全局 gate/磁盘/迁移锁） | 停止；按对应项修复并重新 preflight；不得绕过 |
| 备份失败 / dump 太小 / 非 PGDMP / `pg_restore -l` 失败 | 在写库前中止（退出 4）；排查磁盘/权限/容器后重试 |
| apply SQL 失败 | 事务回滚，表不变；保留输出，退出 4；重新 preflight 后再决定 |
| apply 后 verify 失败 | **不自动回滚**；保留现场，按 §5.2 人工回滚并升级 AP-4 |
| 发现 ACTIVE Grant 无订阅 >0 | 默认阻断；只有 AP-2 明确接受影响时才加 `--allow-active-grants-without-sub` |
| 并发迁移（advisory lock） | 停止；等迁移完成；不得同时执行 |
| 他人同时改 `.env.prod`/compose | 停止；指纹变化即视为并发变更，重新评审 |
| 窗口超时/人员不齐 | 中止；未写库则无回滚动作 |

## 7. 安全与证据规则

- 不读/不打印 `.env.prod` 内容；脚本只记录 sha256/大小/权限。
- 不运行未限定格式的 `docker inspect`（会输出容器 env，含 `POSTGRES_PASSWORD`/JWT 等）；
  不运行 `docker compose config`（会展开 secret）。脚本只用
  `docker inspect -f '{{.Image}}' / '{{.Created}}'` 取镜像元数据，不输出 env。
- sudo 口令只经 `EAAGP_SUDO_PW` 环境变量；SSH 用 `~/.ssh/eaagp_deploy`；不把口令写入命令行参数。
- 备份/证据目录 700/750；日志脱敏；HTTP 证据不得含 Bearer token。
- 双人规则：操作人 + 见证人；窗口 ID 与命令输出可追溯。
- 不得伪造 ACTIVE Grant/Subscription、审批、JWT 或审计记录来“补齐”验收。

## 8. 演练计划（不触碰生产）

### 8.1 桌面演练（可立即做，已做只读部分）

1. 用当前生产跑 `--mode preflight` / `--mode apply`（无 `--apply`）/ `--mode rollback`（无 `--apply`），
   确认阻断原因、退出码、JSON 证据格式；**已在本基线执行**。
2. 复核 §3 授权点、§4 命令、§5 证据清单、§5.2 回滚 SQL；
3. 指定操作人/见证人/回滚责任人，确认窗口和密码库取用方式；
4. 产出：演练记录（命令、输出、发现）。

### 8.2 非生产全链路演练（建议在 staging / 一次性 PG）

目标：真实验证 `apply → verify → rollback → verify`，**不连生产**。

1. 起一次性 PG16（独立容器/网络），按 `governance/db/migrations.mjs` 应用全量迁移（含 v64）；
2. 建 `tenants` 的 `tenant-a` 与 `default` 两行；
3. 准备临时 `DEPLOY_DIR`（含一份**假的** `.env.prod`，不含真实 secret），用脚本 env 覆盖指向测试容器：
   `D3_PG_CONTAINER` / `D3_GOV_CONTAINER` / `D3_DEPLOY_DIR` / `D3_BACKUP_ROOT` / `D3_EVIDENCE_ROOT`；
4. 运行 `--mode apply --apply --window-id DRILL-... --operator drill --confirm APPLY-TENANT-A`；
5. 运行 `--mode verify`，期望 `VERIFIED`（若测试容器无 D3 代码，用 `--skip-runtime-check`，并明确记录仅 DB 验证）；
6. 运行 `--mode rollback --apply ... --confirm ROLLBACK-TENANT-A`；再 `--mode verify` 期望 `NOT_APPLIED`；
7. 检查备份可读、证据 JSON、无 `.env.prod` 改动、无生产地址；
8. 产出：演练日志、截图/JSON、问题清单。**本项 NOT RUN**。

### 8.3 回滚演练（生产）

不建议为了演练而在生产反复 apply/delete；优先 §8.2。生产回滚演练只在真实回滚时执行，
记录到同一证据包。

## 9. 当前 NOT RUN 声明

- 生产 v64 迁移：**NOT RUN**（代码未部署）；
- `tenant_config` 写入：**NOT RUN**；
- `--mode verify` / `--mode apply --apply` / `--mode rollback --apply`：**NOT RUN**；
- HTTP 订阅门 H1–H3：**NOT RUN**（无 ACTIVE Grant 夹具）；
- `.env.prod` / compose / 服务重启：**NOT RUN 且本卡禁止**。

## 10. 命令速查

```powershell
# 只读
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode preflight
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode verify

# dry-run
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback

# 正式（需 AP-2/AP-4，双人）
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply --apply `
  --window-id D3-YYYYMMDD-01 --operator <op> --confirm APPLY-TENANT-A
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback --apply `
  --window-id D3-YYYYMMDD-02 --operator <op> --confirm ROLLBACK-TENANT-A
```

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-01 | 首版：脚本 + dry-run + 只读基线 + 授权点/证据/回滚/演练；生产 NOT RUN |
