# D3 变更包：v64 `tenant_config` + tenant-a 订阅门（P1-C4a）

- 状态：**PREPARED / NOT RUN**（本包只做只读核对与执行设计；生产未迁移、未写覆盖行、未改 `.env.prod`）
- 日期：2026-12-02（Asia/Shanghai）
- 适用 HEAD：`c46e174`（本包编写时）；D3 提交 `54fb132`
- 变更对象：`tenant_config` 表（v64，只建表）+ 一行 `tenant-a / market.subscription.required = true`
- 目标：**只让 `tenant-a` 的新 Session 创建强制 ACTIVE Subscription**；`default`/其他租户、既有 Session、全局 env 均不变
- 安全边界：**不执行生产变更、不部署、不迁移、不写库、不改 `.env.prod`**；生产仍 **NOT RUN**
- 关联：[`d3-production-apply-runbook.md`](d3-production-apply-runbook.md)、[`2026-12-01-d3-pg-readonly-baseline.md`](2026-12-01-d3-pg-readonly-baseline.md)、[`d3-tenant-config-implementation.md`](d3-tenant-config-implementation.md)、[`d3-acceptance-tenant-config-plan.md`](d3-acceptance-tenant-config-plan.md)、ADR-0022、[`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md)

> **一句话结论：v64 是 expand-only 的「只建表」迁移，代码先部署或迁移先应用都兼容。**
> 真正改变业务行为的是 **AP-2 写入 `tenant-a` 覆盖行**，必须与 **AP-1 部署含 v64 的镜像**分开授权、分开验证。

---

## 0. 结论与不变量

| # | 结论 |
|---|---|
| 1 | v64 只新增 `tenant_config`（7 列、主键、1 个普通索引、1 个外键），不 ALTER 任何现有表、不写数据 |
| 2 | 无覆盖行时所有租户回落到全局层，行为与变更前逐字一致；默认 `required=false` |
| 3 | 覆盖优先级：**租户行 > 全局 env > 内置默认 `false`**；全局 false 不能覆盖租户 true |
| 4 | 旧代码 + v64 表：旧代码不读表，表闲置；新代码 + 无表：读失败被捕获，回落全局层（`TENANT_CONFIG_UNAVAILABLE`） |
| 5 | 迁移 runner 每文件一个事务、全局 advisory lock `101031`、已记录文件跳过；v64 的 `IF NOT EXISTS` 可重放 |
| 6 | 写入 SQL 用 `ON CONFLICT (tenant_id, config_key) DO UPDATE`；**最终状态幂等，但重复手工执行会 `revision + 1`**；脚本在已是 true 时走 `ALREADY_APPLIED`，不增加 revision |
| 7 | 唯一约束 = 主键 `(tenant_id, config_key)`；`tenant_id` 外键 → `tenants(id) ON DELETE CASCADE`；`revision >= 1` |
| 8 | 回滚分三层：删单行（首选，无需重启）→ 回滚代码（保留表）→ `DROP TABLE`（AP-5，最后手段） |
| 9 | v64 与 C1 无功能依赖；但按当前 HEAD 构建镜像部署会**顺带应用 v64**（部署耦合），见 [`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md) §7 |
| 10 | 当前生产基线（2026-12-01）：69 条迁移、v64=0、表不存在、代码未部署、全局 gate off；执行前必须重新只读核对 |

---

## 1. v64 迁移内容

### 1.1 DDL（唯一权威）

`governance/db/migration-v64-p1-tenant-config.sql`：

```sql
CREATE TABLE IF NOT EXISTS tenant_config (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  config_key  TEXT NOT NULL,
  value       JSONB NOT NULL,
  revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT,
  note        TEXT,
  PRIMARY KEY (tenant_id, config_key)
);

CREATE INDEX IF NOT EXISTS tenant_config_key_idx ON tenant_config (config_key);
```

### 1.2 对象与约束

| 对象 | 定义 | 作用 |
|---|---|---|
| 表 `tenant_config` | 7 列 | 租户级配置覆盖（当前唯一键 `market.subscription.required`） |
| 主键 `(tenant_id, config_key)` | 唯一 | 每个租户每个键至多一行；`ON CONFLICT` 的冲突目标 |
| 外键 `tenant_id → tenants(id) ON DELETE CASCADE` | 引用完整性 | 防止孤儿租户；删租户会级联删覆盖（生产无租户删除操作） |
| `CHECK (revision >= 1)` | 值域 | 版本从 1 开始，更新 +1 |
| 索引 `tenant_config_key_idx (config_key)` | 普通索引 | 跨租户排查「哪些租户覆盖了某键」；判定路径只用主键 |
| `value JSONB NOT NULL` | 类型 | 当前只写布尔 `true`；应用层严格解析，非法值忽略并回落 |

### 1.3 迁移 runner 行为

`governance/scripts/migrate-and-start.mjs` → `governance/scripts/migrate-up.mjs`：

1. 容器启动先跑 `runMigrations()`，失败则不启动 API（fail-closed）；
2. 连接 PG（最多重试 30 次 × 1s）；
3. `pg_advisory_lock(101031)` 全局串行化迁移；
4. 读 `schema_migrations` 已应用集合，未记录的文件按 `db/migrations.mjs` 顺序执行；
5. 每个文件 `BEGIN … COMMIT`；失败 `ROLLBACK` 并抛错；
6. 先剥离 `--` 行注释，再按 `;` 切分（v64 不使用 PL/pgSQL/DO 块，兼容该规则）；
7. 成功后写入 `schema_migrations(filename)`。

**当前待应用集合**：v63 之后只有 v64（`migrations.mjs:168-173`）。因此从当前 HEAD 部署，预期 `applied=1 skipped=69 total=70`。

### 1.4 影响对象

| 对象 | 影响 |
|---|---|
| `tenant_config` | 新增空表（0 行） |
| 现有表/列/索引/数据 | **零改动**（expand-only） |
| 所有租户的订阅门 | 迁移本身**不改变行为**；无覆盖行 → 全局层 |
| Session 创建 | 迁移后仅多一次主键查询；未命中覆盖时结果不变 |
| 旧代码 | 不读该表；表闲置 |
| 迁移时间 | 空表 + 空索引，秒级；受 advisory lock 与容器重启影响 |
| 回滚 | 删表或保留表均不影响旧代码；数据回滚=删覆盖行 |

### 1.5 兼容矩阵

| 场景 | 行为 | 证据/依据 |
|---|---|---|
| 未应用 v64（表缺失）就部署新代码 | 读覆盖表失败被捕获 → 回落全局层；Session 创建不受影响（`TENANT_CONFIG_UNAVAILABLE`） | `tenant-config.ts:189-200`；`p1-d3-tenant-config-gate`「表缺失降级」 |
| 先应用 v64、未写任何覆盖行 | 所有租户 → 全局层；与变更前逐字一致 | `tenant-config.ts:178-201`；D3-AC1 |
| 旧代码 + 已存在的 v64 表 | 旧代码不读该表；表闲置，无副作用 | ADR-0022 §7；D3 runbook §5.3 |
| 回滚代码但保留表/覆盖行 | 旧代码忽略表；行为回到全局层（与删除覆盖一致） | ADR-0022 §10 |
| 覆盖行被误写坏值 | 严格解析失败 → 忽略该行、回落全局层（`TENANT_CONFIG_INVALID`），不把门打挂/误开 | `tenant-config.ts:203-211`；D3-AC6 |
| 覆盖行写 `false`、全局 `true` | 租户层优先 → 该租户 false | `tenant-config.ts:212`；D3-AC4 |
| 同一租户同键重复写入 | 主键冲突 → `ON CONFLICT DO UPDATE`，`revision+1`、`updated_at=now()` | SQL；`putTenantConfigOverride` |

---

## 2. 当前基线（只读，2026-12-01）

> 来源 [`2026-12-01-d3-pg-readonly-baseline.md`](2026-12-01-d3-pg-readonly-baseline.md)。**执行前必须重测，不能复用本表**。

| 项 | 实测（2026-12-01T04:44:54Z） | 对 AP-1/AP-2 的含义 |
|---|---|---|
| `schema_migrations` | 69 条；最新 v63 | AP-1 后应 70、最新 v64 |
| v64 行数 | 0 | 未应用 |
| `tenant_config` | `to_regclass` = NULL | 表不存在 |
| governance 镜像 | `sha256:1e01f243…`，`2026-12-01T01:45:22Z` | 早于 D3 提交；代码未部署 |
| `tenant-config.js` | 不存在 | 代码未部署 |
| `resolveSubscriptionRequired` | 0 | 代码未部署 |
| 全局 gate | `MARKET_SUBSCRIPTION_REQUIRED` 未设置；`.env.prod` 无该键 | AP-2 不依赖全局 gate |
| `.env.prod` | `044eb636…`，46 行，2,869 B | 变更前后应逐字节一致 |
| 租户 | `default:active`、`tenant-a:active` | 主键/外键目标存在 |
| ACTIVE Grant | 无（tenant-a 18 条均 `REVOKED`） | HTTP 验收夹具不足；H1–H3 当前 **NOT RUN** |
| 数据库 | 141 MB；PG 16.16；`mfg` superuser | 备份/恢复容量参考 |
| healthz | 200（静态端点） | 不证明 DB 可用 |
| D3 dry-run | `preflight=BLOCKED`（v64/表/代码） | AP-1 前的预期状态 |

---

## 3. 生产备份与恢复验证

> 原则：**任何写操作前先有可验证的备份**；恢复验证在**非生产/一次性 PG16** 上做，不拿生产库试恢复；
> 备份文件权限 600、目录 700；不在文档/日志写口令或 `.env.prod` 内容。

### 3.1 备份层级

| 层级 | 时点 | 内容 | 目的 |
|---|---|---|---|
| **B0** | AP-1 部署前 | 全库 `pg_dump -Fc` + manifest（迁移数/最新文件/关键表计数/`.env.prod` sha/compose sha/镜像 digest） | 迁移前回滚点；灾难恢复 |
| **B1** | AP-1 验证通过后 | 全库 `pg_dump -Fc` + `tenant_config` 结构/空表证据 | 迁移后基线；恢复演练 |
| **B2** | AP-2 写入前（脚本自动） | `tenant_config` data-only dump + 全库 dump + manifest | 单行回滚点 |
| **B3** | 回滚前（脚本自动） | 当前 `tenant_config` 行快照 | 回滚留证 |

### 3.2 B0：AP-1 前备份（操作人 + 见证人）

```bash
# 在治理主机；备份目录按窗口命名
cd /opt/eaagp/deploy
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DIR=/opt/eaagp/backups/d3-pre-ap1-$STAMP
# 目录归当前操作用户（700），否则后续 shell 重定向无法写入
sudo install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$DIR"

# 1) 迁移/镜像/env 指纹（不打印 env 内容）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' \
  -c "SELECT count(*), max(filename) FROM schema_migrations;" | tee "$DIR/migrations.txt"
sudo docker inspect -f '{{.Image}} {{.Created}}' deploy-governance-1 | tee "$DIR/image.txt"
sha256sum .env.prod docker-compose.prod.yml | tee "$DIR/fingerprints.txt"
wc -l < .env.prod | tee -a "$DIR/fingerprints.txt"

# 2) 关键表计数（用于恢复比对；按实际表名调整）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'tenants', count(*) FROM tenants
UNION ALL SELECT 'approvals', count(*) FROM approvals
UNION ALL SELECT 'market_grant', count(*) FROM market_grant
UNION ALL SELECT 'market_session', count(*) FROM market_session
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations;" | tee "$DIR/counts-before.txt"

# 3) 全库 dump（自定义格式，可并行恢复/选择性恢复）
sudo docker exec -i deploy-postgres-1 pg_dump -U mfg -d mfg_governance -Fc > "$DIR/mfg_governance.pre-ap1.dump"
ls -l "$DIR/mfg_governance.pre-ap1.dump"
sha256sum "$DIR/mfg_governance.pre-ap1.dump" | tee "$DIR/dump.sha256"
head -c 5 "$DIR/mfg_governance.pre-ap1.dump"; echo
chmod 600 "$DIR"/* 2>/dev/null || true
ls -la "$DIR"
```

**B0 验收**：
- dump 大小 ≥ 1 KiB 且以 `PGDMP` 开头；
- sha256 已记录；
- 关键表计数已记录（用于恢复比对）；
- 备份目录/文件权限符合 700/600；
- 磁盘余量 ≥ 512 MiB（脚本默认阈值）。

### 3.3 恢复验证（R1：只读 TOC）

```bash
# 把 dump 临时放进 PG 容器做 pg_restore -l（或直接在操作端用匹配版本的 pg_restore）
sudo docker cp "$DIR/mfg_governance.pre-ap1.dump" deploy-postgres-1:/tmp/pre-ap1.dump
sudo docker exec deploy-postgres-1 pg_restore -l /tmp/pre-ap1.dump > "$DIR/toc.txt"
sudo docker exec deploy-postgres-1 rm -f /tmp/pre-ap1.dump
wc -l < "$DIR/toc.txt"
grep -E '(tenants|approvals|market_grant|market_session|schema_migrations)' "$DIR/toc.txt" | head -20
```

**R1 验收**：`pg_restore -l` 退出码 0；TOC 含 `schema_migrations`、`tenants`、`approvals`、`market_grant`、`market_session` 等关键表；行数记录在 manifest。此步**不连接/不写生产库**。

### 3.4 恢复演练（R2：一次性 PG16，非生产）

> 优先在**独立主机/一次性容器**；若必须在治理主机，使用独立容器 + 独立 volume + 不发布端口，演练后删除。
> 不得把生产库作为恢复目标；不得覆盖生产 `mfg_governance`。

```bash
# 沿用 §3.2 的 DIR（同一操作会话）；若另开会话，先重新指定：
# DIR=/opt/eaagp/backups/d3-pre-ap1-<STAMP>

# 1) 起一次性 PG16。口令从密码库注入临时 env 文件（600），不出现在命令行/日志；
#    仅本地网络，不发布端口。
install -m 600 /dev/null /tmp/d3-drill.env
printf 'POSTGRES_PASSWORD=%s\n' "$DRILL_PG_PW" > /tmp/d3-drill.env   # DRILL_PG_PW 来自密码库
docker run -d --rm --name d3-restore-drill \
  --env-file /tmp/d3-drill.env \
  -e POSTGRES_DB=mfg_governance \
  postgres:16
rm -f /tmp/d3-drill.env

# 2) 等就绪
until docker exec d3-restore-drill pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done

# 3) 把 dump 拷进容器（避免 host 600 文件被容器内 postgres 用户拒绝读取），再恢复
docker cp "$DIR/mfg_governance.pre-ap1.dump" d3-restore-drill:/tmp/pre-ap1.dump
docker exec d3-restore-drill chmod 644 /tmp/pre-ap1.dump
docker exec d3-restore-drill pg_restore -l /tmp/pre-ap1.dump | wc -l
docker exec d3-restore-drill pg_restore -U postgres -d mfg_governance \
  --no-owner --no-privileges /tmp/pre-ap1.dump
echo "RESTORE_EXIT=$?"

# 4) 比对（与 B0 counts-before.txt 一致）
docker exec d3-restore-drill psql -U postgres -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'tenants', count(*) FROM tenants
UNION ALL SELECT 'approvals', count(*) FROM approvals
UNION ALL SELECT 'market_grant', count(*) FROM market_grant
UNION ALL SELECT 'market_session', count(*) FROM market_session
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations;"
docker exec d3-restore-drill psql -U postgres -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';"
docker exec d3-restore-drill psql -U postgres -d mfg_governance -X -q -t -A \
  -c "SELECT COALESCE(to_regclass('public.tenant_config')::text,'NULL');"

# 5) 清理（演练容器与临时数据；--rm 会随 stop 删除容器）
docker rm -f d3-restore-drill 2>/dev/null || true
```

**R2 验收**：
- `pg_restore` 退出码 0（允许非致命 warning，需逐条解释）；
- 关键表计数与 B0 一致；
- 迁移数 = 69、v64=0、`tenant_config` = NULL（B0 是 pre-v64 状态）；
- 恢复库中无生产连接、无生产写入；
- 演练容器已停止/删除，临时 dump 已清理。

> **AP-1 之后**用 B1 再做一次 R2（预期 70 条迁移、v64=1、`tenant_config` 空表）。这是验证「迁移后的备份也可恢复」的关键证据。

### 3.5 B2/B3：AP-2 前的脚本备份（自动）

`deploy/d3-apply-tenant-config.sh` 在 `--apply` 时自动：

1. 建 `/opt/eaagp/backups/d3-tenant-config/<UTC>-<window>/`（700）；
2. 写 `manifest.txt`（600）：镜像/迁移/`.env.prod` sha/compose sha/tenant-a 当前行/表行数；
3. `tenant_config.before.sql`（`pg_dump --data-only --table=public.tenant_config --inserts`）+ sha256；
4. 默认全库 `pg_dump -Fc`（`--no-full-backup` 可关，不推荐）；校验 ≥1 KiB、`PGDMP` 魔数、`pg_restore -l` TOC；
5. 证据 JSON `/opt/eaagp/evidence/d3-tenant-config/<UTC>-<window>/evidence.json`。

**B2 验收**：备份目录存在且非空；manifest 含 sha；dump `PGDMP`；TOC 行数 > 0；表级 dump 可读；失败则脚本退出 4，**零写入**。

### 3.6 恢复边界（必须写进证据）

- **不要**用全库 dump 恢复单行（会丢失备份后的其他写入）；单行回滚用 `DELETE`。
- 全库 dump 只用于**灾难恢复**（表损坏、误删大量数据），且需 AP-5/Human+DBA+SEC。
- 恢复演练**不得**连接生产库；不得把生产口令写入演练脚本。
- 备份保留：至少至 D3 窗口关闭 + 30 天（或按组织策略）；到期处置需审批。

---

## 4. AP-1：部署含 v64 的 governance（独立授权）

> AP-1 **只**授权部署/迁移，不授权写 tenant-a 覆盖行，也不授权切 C1 enforce。

### 4.1 兼容性

| 维度 | 结论 |
|---|---|
| 迁移类型 | expand-only；新增表/索引；无 ALTER 现有表、无数据回填 |
| 滚动兼容 | 旧代码 + 新表 = 安全；新代码 + 无表 = 安全降级；可先代码后迁移（同一入口自动完成） |
| 迁移时长 | 空表 + 空索引，秒级；受 advisory lock 与容器启动影响 |
| 锁 | `pg_advisory_lock(101031)`；若其他迁移持锁，启动会等待 → 部署前必须确认无锁 |
| 失败模式 | 单文件事务；失败回滚，容器不启动（fail-closed）；不会留下半张表 |
| 回滚 | 回滚镜像即可；表可保留（旧代码忽略）；不手工改 `schema_migrations` |
| 业务影响 | 部署期间 governance 重启（短暂 502）；无 schema 变更导致的读写中断 |
| 与其他变更 | 不得与 PG 口令轮换、四眼窗口、C1 enforce 混在同一无隔离窗口（可同窗口但必须分步/分授权） |

### 4.2 部署步骤（示意，按现有 runbook）

> 先按现有部署流程把含 v64 的 governance 源归档同步到 `/opt/eaagp/governance`（`git archive HEAD:governance`
> + 服务器解包/覆盖）；`docker compose --build` 本身不会从仓库拉取源码。构建细节见现有部署 runbook，本包不重复。

```bash
cd /opt/eaagp/deploy

# 0) B0 备份与 R1/R2 恢复验证已通过；无迁移锁；磁盘 ≥512 MiB
# 1) 源归档已同步；构建/上线含 v64 的 governance（容器入口自动迁移）
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance

# 2) 等待并观察
docker compose --env-file .env.prod -f docker-compose.prod.yml ps governance
docker logs --since 10m deploy-governance-1 2>&1 | grep -E '\[migrate\]|endpoint audience registry' | tail -30
```

> 不要在宿主机手工跑 `npm run migrate`（生产宿主机无 Node；迁移应由唯一容器入口执行）。
> 若镜像构建失败，旧容器继续运行，v64 不会应用；记录构建错误并停止。

### 4.3 健康检查与 AP-1 验收

| ID | 检查 | 期望 | 命令/证据 |
|---|---|---|---|
| D3-AP1-01 | 容器状态 | `running`、`RestartCount=0` | `docker inspect -f '{{.State.Status}} {{.RestartCount}}' deploy-governance-1` |
| D3-AP1-02 | healthz | 200（连续 3 次，间隔 5s） | `curl` |
| D3-AP1-03 | 迁移日志 | `[migrate] 已应用 migration-v64-p1-tenant-config.sql`；`applied=1 skipped=69 total=70` | `docker logs` |
| D3-AP1-04 | `schema_migrations` | 总数 70；v64 恰好 1 行；最新为 v64 | SQL |
| D3-AP1-05 | 表结构 | 7 列；主键存在；`tenant_config_key_idx` 存在 | `information_schema` / `pg_constraint` / `pg_indexes` |
| D3-AP1-06 | 空表 | `SELECT count(*) FROM tenant_config` = 0 | SQL |
| D3-AP1-07 | 代码 | `/app/dist/config/tenant-config.js` 存在；`resolveSubscriptionRequired` 导出计数 ≥1 | `docker exec test -s`；`grep -c` |
| D3-AP1-08 | 全局 gate | 容器 `MARKET_SUBSCRIPTION_REQUIRED` 未设置；`.env.prod` 无该键 | `printenv`；`grep -c` |
| D3-AP1-09 | env 指纹 | `.env.prod` sha 与 B0 一致 | `sha256sum`；`cmp` |
| D3-AP1-10 | 无额外迁移 | 只新增 v64，无其他 pending 文件被应用 | 日志 + `schema_migrations` diff |
| D3-AP1-11 | G1-B 启动断言（若镜像含） | 无 `endpoint audience registry is not consistent` 错误 | logs |
| D3-AP1-12 | 业务冒烟 | healthz、只读查询、既有 Session/TaskRun 抽样不变；无 5xx 增长 | 抽样 SQL/指标 |

**AP-1 PASS**：D3-AP1-01…12 全部满足；v64 恰好 1 行、表空、代码就位、env 未变。
**注意**：AP-1 PASS **不等于** D3 生效——还没有写任何覆盖行。

### 4.4 AP-1 停止点（任一即停）

| 停止点 | 处置 |
|---|---|
| B0 备份未验证 / 恢复演练未通过 | 不部署 |
| 迁移 advisory lock 被占用 | 等待/排查；不得并行迁移 |
| 磁盘 < 512 MiB | 清理/扩容后再部署 |
| 镜像不含 v64 源或版本不符 | 停止；核对 source archive/commit |
| 迁移日志 `applied≠1` / `skipped≠69` / `total≠70` | 停止；核对是否有其他 pending/已应用漂移 |
| v64 行缺失、重复或 `tenant_config` 不存在 | 视为部署失败；回滚镜像；保留日志 |
| 表结构/主键/索引不符 | 停止；不得写覆盖行；回滚/修复 |
| `tenant_config` 非空（意外数据） | 停止；调查来源；不得继续 |
| 容器重启循环 / healthz ≠200 | 回滚上一镜像；保留现场 |
| `.env.prod`/compose sha 变化 | 视为并发变更；停止并重新评审 |
| 出现非预期 5xx/认证失败 | 停止；评估回滚 |
| 启动断言失败（注册表不一致） | 回滚镜像；核对源与构建 |

---

## 5. AP-2：写入 tenant-a 覆盖行（独立授权）

> AP-2 在 AP-1 验证通过、preflight 为 `READY_TO_APPLY` 后**单独**批准；AP-1 与 AP-2 **不得合并为一次操作**。

### 5.1 写入 SQL（唯一写操作）

```sql
BEGIN;
INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
VALUES ('tenant-a', 'market.subscription.required', 'true'::jsonb,
        '<operator>', 'D3 acceptance window=<window-id> operator=<operator>')
ON CONFLICT (tenant_id, config_key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_by = EXCLUDED.updated_by,
  note = EXCLUDED.note,
  revision = tenant_config.revision + 1,
  updated_at = now()
RETURNING tenant_id, config_key, value, revision, updated_at;
COMMIT;
```

> 生产**不要**手工执行上面的 SQL（除非脚本不可用且 AP-2/AP-4 双人批准）；
> 首选 `deploy/d3-apply-tenant-config.sh --mode apply --apply`，它会先 preflight、备份、事务写入、立即 verify。

### 5.2 幂等性与唯一约束

| 问题 | 结论 |
|---|---|
| 重复执行会不会插入两行？ | 不会。主键 `(tenant_id, config_key)` 冲突 → `ON CONFLICT DO UPDATE`，始终一行 |
| 重复执行会不会改 `revision`？ | **会**（每次手工 SQL `revision+1`）。脚本在已是 `true` 时返回 `ALREADY_APPLIED`，只做 verify，不增加 revision |
| 重复执行会不会改 `updated_at`/`updated_by`/`note`？ | 手工 SQL 会；脚本 `ALREADY_APPLIED` 不会 |
| 并发写入？ | 主键保证一行；后提交者覆盖值/元数据；生产窗口应串行、双人 |
| 值类型？ | SQL 写 JSONB 布尔 `true`；应用 `parseBooleanConfigValue` 接受 boolean/`true|1|on|yes`；手工写 `{"required":true}` 会被判非法并忽略（fail-safe） |
| 非法值会不会报错？ | 手工 SQL 可写入任意 JSONB（表不校验语义）；应用读侧忽略并回落（`TENANT_CONFIG_INVALID`）。`putTenantConfigOverride` 写入前 422，脚本只写 `true` |
| 租户不存在？ | 外键失败，事务回滚；preflight 已检查 tenant-a/default 存在 |
| 删租户？ | `ON DELETE CASCADE` 删除覆盖；生产无租户删除操作 |
| `revision` 边界？ | `CHECK (revision >= 1)`；脚本只 +1，不会 0/负 |

### 5.3 写入前核对（preflight）

`bash deploy/d3-apply-tenant-config.sh --mode preflight`（或 `--mode apply` 的 dry-run）应显示 `READY_TO_APPLY`：

| # | 检查 | 期望 |
|---|---|---|
| 1 | v64 已应用 | `schema_migrations` 中 v64 = 1 |
| 2 | `tenant_config` 结构 | 7 列、主键、`tenant_config_key_idx` |
| 3 | 表为空 | `count(*) = 0` |
| 4 | tenant-a 无覆盖 | 无该行 |
| 5 | 其他租户无覆盖 | `other = 0` |
| 6 | 全局 gate off | 容器 env 未设置；`.env.prod` 无 `MARKET_SUBSCRIPTION_REQUIRED*` |
| 7 | 租户存在 | `tenant-a`、`default` 均 active |
| 8 | ACTIVE Grant 无订阅 | 默认必须 `0`；`>0` 时默认阻断（需 AP-2 明确接受才可 `--allow-active-grants-without-sub`） |
| 9 | 迁移锁 | 无 `pg_locks` advisory 101031 |
| 10 | 磁盘 | ≥ 512 MiB |
| 11 | healthz | 200 |
| 12 | `.env.prod`/compose 指纹 | 与 B0/AP-1 一致 |
| 13 | 运行时解析（AP-1 后） | tenant-a `required=false source=global`；default 同 |
| 14 | D3 代码 | `tenant-config.js` + `resolveSubscriptionRequired` 存在 |

任一项不满足 → 脚本 `BLOCKED`（退出 3），**零写入**；不得用 SQL 手工建表/写行绕过。

### 5.4 写入后核对

| # | 检查 | 期望 | 证据 |
|---|---|---|---|
| 1 | 行 | `tenant-a / market.subscription.required / true` | `SELECT ...` |
| 2 | 总量 | `total=1`；`other=0` | SQL |
| 3 | revision | 首次 =1；`updated_at` 为窗口时间；`updated_by`/`note` 为操作人/窗口 | SQL |
| 4 | 运行时解析 | tenant-a `required=true source=tenant global=false`；default `required=false source=global` | 脚本 `runtime_check`（调用已部署 `resolveSubscriptionRequired`，只读 SELECT） |
| 5 | `.env.prod` | sha 与 apply 前一致 | `sha256sum`；脚本 evidence |
| 6 | `schema_migrations` | 总数不变（70） | SQL |
| 7 | healthz | 200 | curl |
| 8 | 历史 Session/TaskRun | 不回溯、不误伤（抽样状态不变） | SQL |
| 9 | HTTP 行为（夹具具备时） | tenant-a 无订阅 → 403 `SESSION_SUBSCRIPTION_REQUIRED`，`details.configSource='tenant'`、`configGlobalRequired=false`；tenant-a 有订阅 → 通过；default 不变 | 请求/响应 + 审计 |
| 10 | 审计 | `authorization_decisions` 出现 `SESSION_SUBSCRIPTION_REQUIRED`（仅 tenant-a 尝试）；注意 `configSource` 不进该表 | SQL + 响应 details |
| 11 | 无额外副作用 | 无 ACTIVE Grant/Session 被创建；无审批/Listing 变化 | SQL |

> HTTP H1–H3 当前**夹具不足**（无 ACTIVE Grant）：明确写 `NOT RUN`，**不得**用 SQL 伪造 ACTIVE Grant/Subscription 冒充验收。

### 5.5 AP-2 停止点（任一即停）

| 停止点 | 处置 |
|---|---|
| preflight `BLOCKED` | 按项修复并重跑；不得绕过 |
| 表非空 / 已有 tenant-a 行（非预期） | 停止；核对是否重复应用；只有 AP-2 复核后才可 `--replace` |
| 其他租户/键有覆盖 | 停止；调查来源 |
| ACTIVE Grant 无订阅 >0 | 默认停止；只有 AP-2 明确接受影响才可 `--allow-active-grants-without-sub` |
| 备份失败 / dump 不可读 | 停止（脚本退出 4），**未写库** |
| apply SQL 失败 | 事务回滚，表不变；保留输出，退出 4；重跑 preflight 后再决定 |
| verify 失败 | **不自动回滚**；保留现场，AP-4 决定人工回滚（§7） |
| 运行时检查不可用 | 只能 DB-only 验证；**不得**声称「仅 tenant-a 生效」已证明 |
| 并发迁移锁 / 他人改 `.env.prod` | 停止；等锁/重新评审 |
| healthz 失败 / 窗口超时 | 停止；未写库则无回滚动作 |

---

## 6. AP-1 / AP-2 独立授权点

| 授权点 | 谁批准 | 授权内容 | 前置 | 证据 |
|---|---|---|---|---|
| **AP-0** | Human（业务/生产负责人） | 批准 D3 生产应用、窗口、仅 `tenant-a` 范围、操作人/见证人/回滚责任人 | 本包 + §2 基线复核 | 变更单（含窗口 ID） |
| **AP-1** | Human **+** Ops/发布负责人 | **单独**批准部署含 v64 的 governance 镜像（会触发自动迁移） | B0 备份 + R1/R2 恢复验证 | 部署记录、镜像 digest、迁移日志、v64/表/代码核对（§4.3） |
| **AP-2** | Human | 在 AP-1 PASS、preflight `READY_TO_APPLY` 后，批准写入 tenant-a 覆盖行 | AP-1 证据 + §5.3 preflight + B2 备份 | preflight 日志、双人确认、apply/verify 证据（§5.4） |
| **AP-3** | Manager/QA（业务验收） | 接受验证证据并关闭窗口 | AP-2 PASS + §8 证据包 | 关窗记录 |
| **AP-4** | Human（可授权值班 Ops） | 批准回滚/中止 | verify 失败/业务异常/并发变更 | 回滚记录 |
| **AP-5** | Human **+** DBA **+** SEC（仅紧急） | 批准 `DROP TABLE tenant_config` 等整层操作 | 表损坏/单行删除不可用/灾难恢复 | 事故记录 + 双人复核 |

**硬约束**：

1. **AP-1 与 AP-2 不得合并为一次操作**：部署含自动迁移，与写配置行的影响面/回滚方式不同，必须分两步验证。
2. 没有 AP-2，不得运行任何 `--apply`；`--confirm APPLY-TENANT-A` 只是防误触，不替代授权。
3. 没有 AP-4，不得在验证失败时「先删了再说」；失败时保留现场并升级。
4. `DROP TABLE` 属 AP-5，不是常规回滚；常规回滚是删除单行。
5. PG 口令轮换是另一个变更（[`pg-password-rotation-runbook.md`](pg-password-rotation-runbook.md)），不得与本窗口合并。
6. **与 C1 的关系**：若 AP-1 镜像同时用于 C1 enforce，AP-1 只授权「部署/迁移」，C1 的 env 切换仍需 C1 变更包的另一授权；AP-2 与 C1 无依赖（见 [`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md) §7）。

---

## 7. 失败恢复与回滚

### 7.1 迁移失败（AP-1）

| 情形 | 现象 | 处置 |
|---|---|---|
| v64 DDL 失败 | 容器不启动/重启循环；日志 `迁移失败：migration-v64...` | 单文件事务已回滚；**回滚上一镜像**；不得手工 `CREATE TABLE`/改 `schema_migrations`；保留日志 |
| advisory lock 等待 | 容器启动挂起；无 migration 日志 | 停止；查 `pg_locks`；等锁释放后重试；不得并行迁移 |
| 镜像/源不含 v64 | 迁移 `applied=0`、表不存在 | 核对 source archive；重新构建；不要手工建表 |
| 迁移成功但 healthz 失败 | 容器 running 但 502/断言失败 | 回滚镜像；保留现场；表可保留（空表无副作用） |
| 迁移后出现额外迁移 | `applied>1` 或 latest ≠ v64 | 停止；核对 `migrations.mjs`/源；评估是否回滚 |

**迁移失败回滚步骤**：

```bash
# 1) 记录当前镜像/日志/schema_migrations
docker inspect -f '{{.Image}} {{.Created}}' deploy-governance-1
docker logs --since 30m deploy-governance-1 > /tmp/d3-ap1-failure.log 2>&1

# 2) 回滚到 B0 记录的上一镜像（按现有部署 runbook；不要手工删表）
# docker compose ... up -d --no-deps governance（使用上一版本 source/image）

# 3) 验证
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';"
```

预期：healthz 200；业务恢复。**按实际状态记录**：
- 若 v64 事务已回滚 → v64=0、`tenant_config` 不存在；
- 若 v64 已成功但只是应用健康失败 → v64=1、`tenant_config` 空表；**保留表**（expand-only，旧代码忽略），不要为了「回到 0」而 `DROP TABLE`；是否重试部署由 AP-1/AP-4 决定。

### 7.2 AP-2 写入失败 / verify 失败

| 情形 | 处置 |
|---|---|
| apply SQL 失败 | 事务回滚；表不变；无行；保留输出；重跑 preflight 后再决定 |
| apply 成功但 verify 失败 | **不自动回滚**；保留现场；AP-4 批准后按 §7.3 删行；升级 |
| 运行时检查失败 | 视为 verify 失败（DB-only 不足以证明租户效果）；保留行/证据，排查代码/DB |
| healthz 失败 | 先确认是否与本次写入相关；相关则 AP-4 回滚；不相关则单独处理，不掩盖 |

### 7.3 回滚层级

| 层级 | 操作 | 效果 | 是否需要重启 | 授权 |
|---|---|---|---|---|
| R1 单行删除（首选） | `DELETE FROM tenant_config WHERE tenant_id='tenant-a' AND config_key='market.subscription.required';` | tenant-a 立即回落全局 `false`；default 不变 | **否** | AP-4 |
| R2 代码回滚 | 回滚到不含 v64 的镜像 | 旧代码忽略表/行；行为回到全局层 | 是 | AP-4 |
| R3 数据整层 | `DROP TABLE tenant_config;` | 所有租户回落全局层；代码表缺失时降级 | 否（代码会捕获） | **AP-5**（Human+DBA+SEC） |
| R4 全库恢复 | 从 B0/B1 dump 恢复 | 灾难恢复；会丢失备份后写入 | 是 | AP-5/事故流程 |

**R1 命令（脚本）**：

```bash
bash /opt/eaagp/deploy/d3-apply-tenant-config.sh --mode rollback            # dry-run
bash /opt/eaagp/deploy/d3-apply-tenant-config.sh --mode rollback --apply \
  --window-id D3-YYYYMMDD-02 --operator <op> --confirm ROLLBACK-TENANT-A
```

脚本会先备份当前行（表级快照），再事务删除；期望 `status=ROLLED_BACK`、`D3_ROLLBACK_OK`、tenant-a `required=false source=global`、default 不变、`.env.prod` sha 不变、`schema_migrations` 不变。

**手工等价 SQL（仅脚本不可用 + AP-4 + 双人）**：

```sql
BEGIN;
DELETE FROM tenant_config
 WHERE tenant_id='tenant-a'
   AND config_key='market.subscription.required'
RETURNING tenant_id, config_key, value, revision;
COMMIT;
```

### 7.4 回滚后验证

| # | 验证 | 期望 |
|---|---|---|
| 1 | tenant-a 行 | 不存在 |
| 2 | 运行时解析 | tenant-a `required=false source=global`；default 同 |
| 3 | 其他覆盖 | `other=0` |
| 4 | `.env.prod` | sha 与变更前一致 |
| 5 | `schema_migrations` | 不变（70） |
| 6 | healthz | 200 |
| 7 | 历史 Session/TaskRun | 不回溯、不误伤 |
| 8 | 审计 | 回滚动作/删除留证（脚本 evidence） |

### 7.5 恢复边界

- 单行问题**不要**用全库 dump 恢复；会丢备份后的审批/Session/Grant 写入。
- `DROP TABLE` 后代码会降级 `TENANT_CONFIG_UNAVAILABLE`，但**不要**把它当常规回滚；需 AP-5。
- 迁移失败**不要**手工改 `schema_migrations`（会造成「已应用但表不存在」的假象）。
- 任何回滚先留证（日志、SQL 输出、备份 sha），再操作。

---

## 8. 证据包（关窗条件）

| 证据 | 内容 | 位置 |
|---|---|---|
| E1 | preflight 输出（READY）与脚本 sha256 | 操作端 `.tmp/d3-preflight-*.log` |
| E2 | AP-1 部署记录、镜像 digest、迁移日志、v64/表/代码核对 | 部署记录 + §4.3 SQL 输出 |
| E3 | B0/B1/B2 备份 manifest、dump sha256、`pg_restore -l` 行数；R2 恢复演练日志/计数 | `/opt/eaagp/backups/d3-tenant-config/<stamp>/` + 演练记录 |
| E4 | apply 输出、SQL 返回行、`APPLIED_AND_VERIFIED` | `.tmp/d3-apply-*.log` + evidence.json |
| E5 | verify 输出（含运行时解析） | 操作端日志/evidence.json |
| E6 | `.env.prod` sha 前后一致 | evidence.json |
| E7 | DB 行/隔离查询 | §5.4 SQL 输出 |
| E8 | H1–H3 HTTP 响应/审计（或 `NOT RUN` 原因） | 脱敏请求/响应副本 |
| E9 | 双人签名、窗口起止、回滚命令/演练 | 工单/关窗记录 |

**关窗条件**：E1–E9 齐全；AP-2 `--mode verify` = `VERIFIED`；无未解释的 5xx/拒绝增长；AP-3 签署。
若 HTTP 夹具不足，E8 明确 `NOT RUN` + 原因，**不得**用伪造数据补齐。

---

## 9. 非生产全链路演练（建议先做）

> 目的：真实验证 `migrate → apply → verify → rollback → verify`，不连生产。

1. 起一次性 PG16（独立容器/网络），按 `governance/db/migrations.mjs` 应用全量迁移（含 v64）；
2. 建 `tenants` 的 `tenant-a` 与 `default` 两行；
3. 准备临时 `DEPLOY_DIR`（含**假的** `.env.prod`，不含真实 secret），用脚本 env 覆盖：
   `D3_PG_CONTAINER` / `D3_GOV_CONTAINER` / `D3_DEPLOY_DIR` / `D3_BACKUP_ROOT` / `D3_EVIDENCE_ROOT`；
4. 跑 `--mode apply --apply --window-id DRILL-... --operator drill --confirm APPLY-TENANT-A`；
5. 跑 `--mode verify`，期望 `VERIFIED`（若测试容器无 D3 代码，用 `--skip-runtime-check` 并明确记录仅 DB 验证）；
6. 再跑一次 `--mode apply --apply --window-id DRILL-02 --operator drill --confirm APPLY-TENANT-A`（验证幂等：`ALREADY_APPLIED`，revision 不增）；
7. 跑 `--mode rollback --apply ... --confirm ROLLBACK-TENANT-A`；再 `--mode verify` 期望 `NOT_APPLIED`；
8. 检查备份可读、evidence JSON、无 `.env.prod` 改动、无生产地址；
9. 产出：演练日志、JSON、问题清单。

**本项当前 NOT RUN**；建议在 AP-1 前完成（至少 DB 层）。

---

## 10. NOT RUN 声明

- 生产 v64 迁移 / 部署含 v64 的镜像：**NOT RUN**；
- `tenant_config` 写入 / tenant-a 覆盖行：**NOT RUN**；
- `--mode verify` / `--mode apply --apply` / `--mode rollback --apply`：**NOT RUN**；
- HTTP 订阅门 H1–H3：**NOT RUN**（无 ACTIVE Grant 夹具）；
- 生产备份/R2 恢复演练：**NOT RUN**（仅设计；2026-12-01 只做了 dry-run）；
- `.env.prod` / compose / 服务重启：**NOT RUN 且本包禁止**。

---

## 11. 复跑证据（2026-12-02，HEAD `c46e174`，工作目录 `governance/`）

| 套件 | 结果 |
|---|---|
| `tenant-config.test.mjs` | **16/16 pass** |
| `p1-d3-tenant-config-gate.test.mjs` | **12/12 pass**（真实 PostgreSQL） |
| `p1-mkt-subscription.test.mjs` | **15/15 pass** |
| `deliv-session-e2.test.mjs` | **10/10 pass** |
| `tsc -p tsconfig.json --noEmit` | **exit 0** |

真实性边界：测试使用 embedded PostgreSQL 18.4 + 全量真实迁移（含 v64），不使用手写建表 SQL 代替迁移；未连接生产。

---

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：v64 内容/影响/兼容、B0–B3 备份与 R1/R2 恢复验证、AP-1 部署兼容/健康/停止点、AP-2 SQL 幂等/唯一约束/前后核对/停止点、失败恢复与回滚、AP-1/AP-2 独立授权；全部 NOT RUN |
