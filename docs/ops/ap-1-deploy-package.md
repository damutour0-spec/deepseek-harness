# AP-1 部署前置包：governance `4baac7e`（G-F2 + G-F1 + v64 `tenant_config`）

- 状态：**AP-1 部署 STOP（Human 决策，2026-12-02）；前置包 PREPARED；B0 已备份/校验；R1/R2 已于操作端本地 PASS（2026-12-02）；干净候选 `92f05d7` 已本地构建并记录 digest**（本包只做只读核对、构建验证与执行设计；**未部署、未 push 镜像、未迁移生产、未改 `.env.prod`/compose/容器 env、未切任何 gate、未连接生产库**）
- 日期：2026-12-02（Asia/Shanghai）
- 适用 HEAD：`4baac7e`（`fix(market): G-F2 Application 提交接入 Grant 写口 gate（fail-closed）`，branch `feat/eaagp001-ontology-skill`）
- 发布候选：`ap1-clean` `92f05d7`（父 `4baac7e`；`governance/` tree `6e359d28…`；相对生产基线仅 v64+G-F1+G-F2；本地镜像 `sha256:61875d75…`；**未 push/未部署，需重新授权**），见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md)
- 生产基线：`2ff2b67`（部署于 2026-11-30；镜像 `sha256:1e01f243…`），不是 `14e3c9c`；真实 delta 与干净候选见 [`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)
- 变更对象：生产治理面 `deploy-governance-1` 的 governance 镜像（含 G-F1/G-F2/v64 等代码）；容器入口 `migrate-and-start` 会自动应用 v64 `tenant_config`
- 本包**不**授权：写 `tenant-a` 覆盖行（D3 AP-2）、切 C1 enforce、改 PG 口令、改 `.env.prod`、开任何 `MARKET_*`/`RUNTIME_IDENTITY_MODE`/`KNOWLEDGE_RELEVANCE_*`
- 关联：[`sec-g-f2-review.md`](./sec-g-f2-review.md)、[`g-f2-application-submit-grant-gate.md`](./g-f2-application-submit-grant-gate.md)、[`sec-g-f1-review.md`](./sec-g-f1-review.md)、[`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)、[`d3-change-package.md`](./d3-change-package.md)、[`c1-enforce-readiness-package.md`](./c1-enforce-readiness-package.md)、[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md)、[`d1-3-production-review-package.md`](./d1-3-production-review-package.md)

> **一句话结论：源提交、镜像、v64 DDL、备份/恢复与验证脚本都已固定；AP-1 从 `4baac7e` 构建的镜像**不只含 G-F2**，还捆绑 G1-B/G1-OL/D1-3-OBS/D3/G-F1。AP-1 授权必须显式覆盖这组捆绑提交，否则不得开窗。**2026-12-02 Human 已决定 AP-1 STOP**（先确认范围 + 完成 B0）。干净候选 `92f05d7` 已本地构建（镜像 `61875d75…`），B0 副本的 R1/R2 已在操作端本地 PASS（隔离 PG16 恢复 8/8 计数一致）；但生产当前仍是旧镜像 `1e01f243…`、`MARKET_*` UNSET、69 条迁移、无 v64；这些事实在部署前不得改变，候选部署仍需 Human 重新授权。**

---

## 0. 结论与不变量

| # | 结论 |
|---|---|
| 1 | 部署源固定为 `4baac7e`；`governance/` tree `5be72535c86f5007ca7b49ec815b757cdc79c654`；`git archive 4baac7e governance` sha256 `649fb7a0…`（10,168,320 B） |
| 2 | 本地从该源**净源**构建 governance 镜像成功：`eaagp-governance:4baac7e`，ID/digest `sha256:ab7b0cfa…`；**未 push、未部署** |
| 3 | v64 是 **expand-only 只建表**：新增 `tenant_config`（7 列、主键、FK、CHECK、普通索引），不 ALTER 现有表、不写数据；无覆盖行时行为与变更前逐字一致 |
| 4 | 容器入口自动迁移；预期 `applied=1 skipped=69 total=70`，`schema_migrations` 69 → **70**，v64 行 **1**，`tenant_config` **空表** |
| 5 | `.env.prod` 保持 sha256 `044eb636…`、46 行；容器 `MARKET_*` 保持 **UNSET**；compose 保持 sha256 `e9bb19f5…`；**本窗口不写入任何 gate** |
| 6 | 部署后 G-F1 五写路由 + G-F2 Application 提交必须在**已认证真人**探针下返回 `403 FEATURE_DISABLED`；匿名 401 不构成证据 |
| 7 | AP-1 部署会**捆绑** G1-B/G1-OL/D1-3-OBS/D3/G-F1（见 §0.3）；授权必须显式覆盖，G1-B 启动断言/RIT 兼容性纳入停止点；**当前授权只覆盖 G-F1+G-F2+D3 → STOP** |
| 8 | 备份 B0 已完成并校验（`pg_dump -Fc` + 7 表快照 + manifest + SHA-256）；**R1/R2 已于 2026-12-02 在操作端本地对 B0 副本执行并 PASS**（R1：exit 0 / 168 表 / 8 关键表；R2：隔离 PG16 恢复 exit 0、8/8 计数一致，见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md)）；生产主机恢复路径/B1/B2/B3 仍 **NOT RUN** |
| 9 | 回滚 = 回到旧镜像 `sha256:1e01f243…`；v64 表保留（旧代码忽略），**不得**手工 `DROP TABLE`/改 `schema_migrations`；旧代码会恢复 fail-open（§4.6 残余） |
| 10 | 生产当前（2026-12-02 只读核对）：镜像 `1e01f243…`、容器 running/restarts 0、healthz 200、69 迁移、v64=0、`tenant_config` NULL、DB 150 MB、磁盘 169 GB 可用 |
| 11 | 干净候选 `ap1-clean` `92f05d7`（父 `4baac7e`；`governance/` tree `6e359d28…`）已本地净源构建：镜像 ID/清单 `sha256:61875d75…`，linux/amd64；相对 `2ff2b67` 仅 **15 文件**（+1369/−18）；**未 push/未部署**，候选部署需 Human 重新授权 |

### 0.1 本包不改变的事实

- 不创建/写入任何 `tenant_config` 行；不执行 AP-2（`tenant-a / market.subscription.required=true`）。
- 不新增/修改 env；不切 `RUNTIME_IDENTITY_MODE=enforce`、`AUTH_DISABLED`、`MARKET_*`、`KNOWLEDGE_RELEVANCE_*`。
- 不重建本地镜像为“生产镜像”；生产镜像在主机上按现有 compose 构建（§1.3）。

### 0.2 授权与角色

| 角色 | 责任 | 状态 |
|---|---|---|
| Human（业务/生产负责人） | 批准 AP-1 窗口、范围（含捆绑提交）、回滚责任人 | **STOP**（2026-12-02：先确认范围 + B0；未重新授权部署） |
| Ops/发布负责人（操作人） | B0 备份、源同步、构建、部署、探针、证据 | 待指定 |
| 见证人（第二人） | 复核窗口 ID/命令/输出/sha、双人规则 | 待指定 |
| SEC | 复核 G-F2（本包配套 [`sec-g-f2-review.md`](./sec-g-f2-review.md)）与 AP-1 证据 | G-F2 代码 PASS / 部署待验 |
| QA | 独立复核验证脚本输出与无写入证据 | 待执行 |
| Manager | 集成与关窗；不替代 Human 的生产授权 | 待执行 |

### 0.3 AP-1 实际代码 delta（重要）

生产镜像 `1e01f243…` 的只读指纹显示：four-eye（`2218c1b`）与 D1-3 relevance（`8107fa3`）已在，但 **G1-B/G1-OL/D1-3-OBS/D3/G-F1/G-F2 均未部署**（`audience-registry.js`、`tenant-config.js`、G-F2 gate 文案均不存在；`isMarketGrantEnabled` 仍为空值→true）。生产部署基线为 **`2ff2b67`**；`14e3c9c` 及之后的 HEAD 都已包含 G1-B/G1-OL/D1-3-OBS/D3，因此不能用 `14e3c9c..HEAD` 作为 AP-1 范围（逐提交见 [`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)）。从 `4baac7e` 构建意味着：

| 提交 | 内容 | 本包是否捆绑 | 备注 |
|---|---|---|---|
| `4baac7e` | G-F2 Application submit Grant gate | **是（目标）** | 本包主目标 |
| `c46e174` | G-F1 Grant 写口默认 fail-closed | 是 | 与 G-F2 同一窗口 |
| `54fb132` | D3 v64 `tenant_config` | 是（自动迁移） | 本包 §2 |
| `2c73c65` | G1-OL 受众拒绝审计整改 | 是 | 需 G1-B 部署证据 |
| `3cf7b0b` | D1-3-OBS invalidConfig 可观测性 | 是 | 默认 off，无 env 变更 |
| `443e6d3` | G1-B C2/C3/C5 整改 | 是 | 启动断言 fail-closed |
| `b3a3b5d` | G1-B 端点受众注册表 | 是 | **RIT 兼容性风险，见 §4.1** |

**硬约束**：AP-1 变更单必须逐条列出上表；若 Human 的 AP-1 授权只覆盖「G-F2 + v64」，则 **STOP**，先补 G1-B/G1-OL/D1-3-OBS 的部署授权或书面接受。不能从 `4baac7e` 单独摘出 G-F2 而不带这些提交（除非另建分支/cherry-pick，会产生新 SHA，本包不支持）。

### 0.4 执行前置状态（本包完成时）

| 前置 | 状态 | 说明 |
|---|---|---|
| AP-1 授权覆盖 §0.3 捆绑提交 | **STOP** | Human 决策 AP-1 暂 STOP；授权只覆盖 G-F1+G-F2+D3，未覆盖 G1-B/G1-OL/D1-3-OBS |
| 候选 `92f05d7` 重新授权 | **PENDING** | 候选已构建并完成 R1/R2；Human 尚未把干净候选作为 AP-1 发布物重新授权 |
| B0 备份 + R1/R2 恢复验证 | **B0 DONE；R1/R2 PASS（本地）** | B0：`/opt/eaagp/backups/ap1-b0-20261202T045549Z`（dump + 7 表快照 + manifest + SHA-256 全部校验 OK）；R1/R2 已在操作端本地对 B0 副本执行（R1 exit 0 / 168 表；R2 隔离 PG16 8/8 计数一致）；**生产主机路径仍 NOT RUN** |
| 源同步/构建 | **候选本地构建 DONE / 生产 NOT RUN** | 生产主机构建未执行；本地 `ap1-clean` `92f05d7` 已 tsc + 测试 + 净源构建镜像（`61875d75…`，未 push） |
| 探针 token | **NOT PROVIDED** | 方案 A 真人 SSO；方案 B 受控 admin 夹具（§6.3） |
| 生产 G-F1/F2 403 探针 | **NOT RUN** | 必须部署后执行；旧镜像不得做带 body 的探针 |
| B1 备份 + R2（迁移后） | **NOT RUN** | AP-1 PASS 后执行 |
| `.env.prod`/compose 变更 | **禁止** | 本窗口保持 `044eb636…`/`e9bb19f5…` |

### 0.5 AP-1 STOP 与版本范围复核（2026-12-02）

Human 决策：**AP-1 暂 STOP**——先确认版本范围并完成 B0 备份；**不部署、不开窗、不改 `.env.prod`/compose/gate**。本次复核结论：

| # | 结论 |
|---|---|
| 1 | `14e3c9c..HEAD` **只有 5 个提交**（G-F1、G-F2 + 3 个 docs），**不是** AP-1 的真实范围；G1-B/G1-OL/D1-3-OBS/D3 都在 `14e3c9c` 之前，已包含在该基线中。 |
| 2 | 生产真实基线为 **`2ff2b67`**（`p1-four-eye-deploy-2026-11-30.md` §1/§2），到 HEAD 共 **42 个提交**、**7 个 governance 代码提交**；获批仅 `54fb132` + `c46e174` + `4baac7e`，未获批 4 个（G1-B×2、G1-OL、D1-3-OBS）。 |
| 3 | 从 `4baac7e` 直接构建**必然捆绑**上述 4 个未批准提交；要么显式授权捆绑，要么使用干净候选。 |
| 4 | **干净候选可行**：本地 `ap1-clean` = `92f05d7`（父 `4baac7e`），`governance/` tree `6e359d28…`；相对生产基线仅剩 v64 + G-F1 + G-F2（15 文件，+1369/−18）。`tsc` 0；目标回归 82/82、受影响 runtime 回归 76/76。 |
| 5 | 干净候选是**新 SHA**：已按 `92f05d7` 净源构建并记录 digest（本地，未 push）；仍需 Human 重新授权，本包不自动把它作为 AP-1 发布物。 |
| 6 | **B0 已完成**：`/opt/eaagp/backups/ap1-b0-20261202T045549Z`；全库 dump `9,621,215 B` + 7 表快照 + manifest + SHA-256（全部校验 OK）。**R1/R2 已于 2026-12-02 在操作端本地对 B0 副本执行并 PASS**（R1 exit 0；R2 隔离 PG16 8/8 计数一致），B0 恢复可用性已证明；但 R1/R2 非生产主机路径，仍不构成开窗授权。 |

> 详细逐提交分析、依赖图、干净候选的冲突处理与复现命令见 [`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)。

---

## 1. 源与镜像（固定 SHA + digest）

### 1.1 源指纹（本地，2026-12-02）

| 项 | 值 |
|---|---|
| commit | `4baac7e71108c3d0923da837276cfe173b40d4d4` |
| branch | `feat/eaagp001-ontology-skill` |
| `governance/` tree | `5be72535c86f5007ca7b49ec815b757cdc79c654` |
| `git archive --format=tar -o governance-4baac7e.tar 4baac7e governance` | sha256 `649FB7A04B2AFCA57905859354B24AD3A9BCFE9C69C962D986AE7061064FB115`，10,168,320 B |
| 用途 | 生产源同步的**唯一权威指纹**；主机解包后必须校验 sha256 与 tree（若主机有 git） |

### 1.2 本地构建（不 push / 不部署）

> **构建上下文必须是 `git archive` 净源**，不能直接用工作区：本次首次以工作区 `governance/` 构建时混入了未跟踪文件（`src/delivery/session-access-evaluator.ts`），该镜像已丢弃；下表的 digest 来自净源重建。

```bash
# 1) 净源解包
git archive --format=tar -o governance-4baac7e.tar 4baac7e governance
rm -rf /tmp/clean-governance && mkdir -p /tmp/clean-governance
tar -xf governance-4baac7e.tar -C /tmp/clean-governance
test -s /tmp/clean-governance/governance/Dockerfile
# 2) 构建（不 push / 不部署）
docker build -t eaagp-governance:4baac7e \
  -f /tmp/clean-governance/governance/Dockerfile /tmp/clean-governance/governance
# 3) 证据：确认净源（不含未跟踪文件）
test ! -e /tmp/clean-governance/governance/src/delivery/session-access-evaluator.ts && echo CLEAN_SOURCE
```

| 项 | 值 |
|---|---|
| Image ID / manifest list digest | `sha256:ab7b0cfad35ab2e28657891ee72270f7f6f7048f703dde3735558678c6603319` |
| linux/amd64 manifest | `sha256:12d26e8e938084798cc7036e41ae2d6dc26c44188287c0b1912724db57e2d8e5` |
| Image config digest | `sha256:bf5fd58d4ad143ccb7dc4d92a6bdd264ed420e48a9314e10e9f1c1bb261a051a` |
| Attestation manifest | `sha256:3372e6c9551a051ea002a29c2a6b9cac875288f2cdd351df6a0ec5d55d2cc6d9` |
| 架构/OS | `amd64/linux` |
| Created | `2026-12-02T04:46:30.15219496Z` |
| Size | 390,561,304 B（391 MB） |
| Base | `node:22-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da` |
| Labels | `null`（镜像无 OCI revision label；见 §1.4） |
| 推送 | **未 push**（本地 `docker build`，无 registry） |
| 净源校验 | 镜像内 `dist/delivery/session-access-evaluator.js` **不存在**（证明未混入工作区未跟踪文件） |

**构建产物验证（镜像内 `dist`，非源码）**：

| 检查 | 命令（容器内） | 结果 |
|---|---|---|
| G-F2 gate 文案 | `grep -c 'Application submit creates a UsageGrant' /app/dist/market/application.js` | **1** |
| gate 函数引用 | `grep -c isMarketGrantEnabled /app/dist/market/application.js` | **4** |
| 矩阵 | 镜像内 `import('/app/dist/market/grant.js')` 逐值调用 | UNSET/`''`/空白/`false`/`0`/`garbage` → **false**；`true`/`on`/`YES` → **true** |
| 服务层 gate | 镜像内 `submitApplication(null, …)`（UNSET） | **403 `FEATURE_DISABLED`**，`details={"gate":"market.grant.enabled","operation":"market.application.submit"}`，未触库 |
| D3 代码 | `test -f /app/dist/config/tenant-config.js` | 存在 |
| v64 清单 | `grep -c tenant_config /app/db/migrations.mjs` | **1** |
| G1-B 代码 | `test -f /app/dist/runtime-identity/audience-registry.js` | 存在（AP-1 后由验证脚本再查运行容器） |

> 候选 `92f05d7` 的净源构建命令、digest、产物检查与 provenance 说明见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) §3（候选镜像 `sha256:61875d75…`）；本表仍为 `4baac7e` 原始固定源，二者源不同，不可混用 digest。

### 1.3 生产镜像构建（主机，非本地镜像）

生产 compose 使用 `build: ../governance`，因此**不会**使用本地镜像；生产必须在主机上从同一源重建。由于构建时间/缓存/apt 索引差异，**生产镜像 digest 不会等于本地 digest**，这是预期行为：

1. 同步源归档（§4.2 步骤 1）并校验 sha256；
2. `docker compose --env-file .env.prod -f docker-compose.prod.yml build governance`；
3. 记录新镜像：`docker inspect -f '{{.Image}}' deploy-governance-1`（部署后）或构建后 `docker image inspect deploy-governance --format '{{.Id}}'`；
4. 把**生产镜像 digest** 写入 B0/AP-1 证据；本地 digest 只作为「同一源可构建出含修复 artifact」的参考。

**不得**把本地镜像 `docker save`/`scp` 到生产替代主机构建（除非 Human 另行批准离线镜像方案；本包不采用）。

### 1.4 构建可追溯性缺口（记录，不阻断）

- 镜像无 `org.opencontainers.image.revision` label；生产容器内无 `.git`，无法从镜像独立证明源提交。
- 补偿证据：源归档 sha256 + `governance/` tree + 构建日志 + `/app/dist/market/application.js` 的 G-F2 gate 文案 + `dist/config/tenant-config.js` 存在 + v64 迁移文件存在。
- 后续改进（非本窗口）：在 `governance/Dockerfile` 增加 `ARG GIT_REVISION` + `LABEL org.opencontainers.image.revision=$GIT_REVISION`，compose build args 传入；本包不改代码。

---

## 2. v64 迁移评审（`governance/db/migration-v64-p1-tenant-config.sql`）

### 2.1 DDL（唯一权威）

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

### 2.2 对象与约束

| 对象 | 定义 | 作用/影响 |
|---|---|---|
| 表 `tenant_config` | 7 列 | 租户级配置覆盖；当前唯一键 `market.subscription.required` |
| 主键 `(tenant_id, config_key)` | 唯一 | 每租户每键至多一行；`ON CONFLICT` 冲突目标 |
| FK `tenant_id → tenants(id) ON DELETE CASCADE` | 引用完整性 | 防孤儿；删租户级联删覆盖（生产无租户删除操作） |
| `CHECK (revision >= 1)` | 值域 | 版本从 1 开始 |
| 索引 `tenant_config_key_idx (config_key)` | 普通索引 | 跨租户排查；判定路径只用主键 |
| `value JSONB NOT NULL` | 类型 | 应用层严格解析；非法值忽略并回落（fail-safe） |

### 2.3 expand-only 判定

| 判定项 | 结论 |
|---|---|
| 是否 ALTER 现有表/列/索引/约束 | **否** |
| 是否写数据/回填 | **否**（建表后 0 行） |
| 是否新增列到既有表 | **否** |
| 是否改变现有查询/权限 | **否**；旧代码不读该表；新代码读不到覆盖时回落全局层 |
| 是否影响 `tenants` 数据 | **否**；仅 FK 引用/校验；建表事务对新表与引用关系加锁，属短时 DDL |
| 是否可重放 | `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`，可重放；runner 还会以 `schema_migrations` 记录跳过 |

### 2.4 迁移 runner（`migrate-and-start.mjs` → `migrate-up.mjs`）

1. 容器启动先 `runMigrations()`；失败则不启动 API（fail-closed）。
2. `pg_advisory_lock(101031)` 全局串行化；连接重试 30 × 1s。
3. 读 `schema_migrations` 已应用集合；未记录文件按 `db/migrations.mjs` 顺序执行。
4. 每文件 `BEGIN … COMMIT`；失败 `ROLLBACK` 并抛错。
5. 先剥离 `--` 行注释，再按 `;` 切分；v64 不使用 PL/pgSQL/DO 块，兼容该规则。
6. 成功后 `INSERT INTO schema_migrations(filename)`；日志 `[migrate] 完成 applied=… skipped=… total=…`。

**当前待应用集合**：v63 之后只有 v64（`migrations.mjs:168-173`）。从 `4baac7e` 部署预期 **`applied=1 skipped=69 total=70`**。

### 2.5 影响对象

| 对象 | 影响 |
|---|---|
| `tenant_config` | 新增空表（0 行） |
| 现有表/列/索引/数据 | **零改动** |
| 所有租户的订阅门 | 迁移本身不改变行为；无覆盖行 → 全局层 |
| Session 创建 | 多一次主键查询；未命中覆盖时结果不变 |
| 旧代码 | 不读表；表闲置 |
| 迁移时长 | 空表 + 空索引，秒级；受 advisory lock 与容器重启影响 |
| 回滚 | 删表或保留表均不影响旧代码；数据回滚=删覆盖行（AP-2 范围） |

### 2.6 兼容矩阵

| 场景 | 行为 | 依据 |
|---|---|---|
| 未应用 v64（表缺失）就部署新代码 | 读覆盖表失败被捕获 → 回落全局层；Session 创建不受影响（`TENANT_CONFIG_UNAVAILABLE`） | `tenant-config.ts`；D3 测试「表缺失降级」 |
| 先应用 v64、未写覆盖行 | 所有租户 → 全局层；与变更前逐字一致 | `tenant-config.ts`；D3-AC1 |
| 旧代码 + 已存在 v64 表 | 旧代码不读表；表闲置，无副作用 | ADR-0022 §7；D3 runbook §5.3 |
| 回滚代码但保留表/覆盖行 | 旧代码忽略表；行为回到全局层 | ADR-0022 §10 |
| 覆盖行写坏值 | 严格解析失败 → 忽略该行、回落全局层（`TENANT_CONFIG_INVALID`） | `tenant-config.ts`；D3-AC6 |

### 2.7 回滚

| 层级 | 操作 | 效果 | 授权 |
|---|---|---|---|
| R1 单行删除 | `DELETE FROM tenant_config WHERE tenant_id=… AND config_key=…` | 该租户回落全局层 | AP-4（AP-2 后） |
| R2 代码回滚 | 回到旧镜像 `1e01f243…` | 旧代码忽略表；行为回到全局层 | AP-4 |
| R3 `DROP TABLE tenant_config` | 最后手段 | 所有租户回落全局层 | **AP-5**（Human+DBA+SEC） |
| R4 全库恢复 | 从 B0/B1 dump | 灾难恢复；丢失备份后写入 | AP-5/事故流程 |

**本包禁止**：为“回到 69 条迁移”手工删表/改 `schema_migrations`。expand-only 表可以保留；旧代码忽略。

### 2.8 预期生产状态迁移（只读基线 → AP-1 后）

| 项 | 当前（2026-12-02 只读） | AP-1 后期望 |
|---|---|---|
| `schema_migrations` | **69** | **70** |
| v64 行 | **0** | **1** |
| `tenant_config` | **NULL**（不存在） | 存在；7 列；PK/FK/index；**0 行** |
| 迁移日志 | 无 v64 | `applied=1 skipped=69 total=70` |
| governance 镜像 | `sha256:1e01f243…` | 新 digest（主机构建；记录） |
| `MARKET_*` | UNSET | **UNSET（不变）** |
| `.env.prod`/compose sha | `044eb636…` / `e9bb19f5…` | **不变** |

### 2.9 迁移评审结论

**PASS（设计）**：expand-only、对象明确、runner 事务/锁/跳过语义清晰、旧/新代码双向兼容、回滚不依赖删表。**执行状态 NOT RUN**；实际应用必须在 B0 备份与 R1/R2 验证通过后，由 AP-1 窗口执行。

---

## 3. 生产备份/恢复方案核验（B0–B3）

> 权威设计见 [`d3-change-package.md`](./d3-change-package.md) §3。本节只做**生产适配与核验**；不重复整套脚本。原则：**任何写操作前先有可验证的备份**；恢复演练在**一次性 PG16**，不拿生产库试恢复；备份文件 600、目录 700；不在文档/日志写口令或 `.env.prod` 内容。

### 3.1 备份层级

| 层级 | 时点 | 内容 | 目的 | 本包状态 |
|---|---|---|---|---|
| **B0** | AP-1 部署前 | 全库 `pg_dump -Fc` + 7 表 data-only 快照/CSV + manifest（迁移数/关键表计数/`.env.prod` sha/compose sha/镜像 digest）+ SHA-256 | 迁移前回滚点；灾难恢复 | **DONE / CHECKSUM VERIFIED**；**R1/R2 PASS（2026-12-02 操作端本地 B0 副本，见 candidate release）** |
| **B1** | AP-1 验证通过后 | 全库 dump + `tenant_config` 结构/空表证据 | 迁移后基线；恢复演练 | **NOT RUN** |
| **B2** | AP-2 写入前 | `tenant_config` data-only dump + 全库 dump + manifest | 单行回滚点 | AP-2 范围，不在本包 |
| **B3** | AP-2 回滚前 | 当前 `tenant_config` 行快照 | 回滚留证 | AP-2 范围 |

### 3.2 B0：AP-1 前备份（操作人 + 见证人）

> 生产 `/opt/eaagp/backups` 当前为 `root:root 755`，`cocomao` **不可写**；必须用 `sudo install -d`（`EAAGP_SUDO_PW` 只经密码库注入），或在变更单记录改用 `cocomao` 可写的 `/opt/eaagp/evidence/ap1-backups-<stamp>`。本包推荐前者，保持与 D3 一致。

**B0 执行记录（2026-12-02T04:55:49Z–04:56:01Z，Human 已授权 sudo；B0 仅备份，R1/R2 随后在操作端本地对副本执行）**

| 项 | 实测 |
|---|---|
| 目录 | `/opt/eaagp/backups/ap1-b0-20261202T045549Z`（`cocomao:cocomao 700`；文件 600） |
| 全库 dump | `mfg_governance.pre-ap1.dump`，`-Fc`，**9,621,215 B**，magic `PGDMP` |
| dump sha256 | `362ad573f3ff6ef543bc8b90033fe1c3a65bc9abdb3bdff60aaf5f1888d3b005` |
| SHA256SUMS | 16 个文件（dump + 7 表 data-only dump + 7 表 CSV + `schema_migrations.list`）；`sha256sum -c` 全部 **OK**；汇总 sha256 `e6b042cd92e3c37a95e64342f1ec70a4f72b58fcf514ba3df6e074eaa7bdb669` |
| 目录大小 | **17,920,758 B**（约 17.1 MiB） |
| 表计数 | tenants **2**、approvals **33**、approval_decisions **34**、market_listing **17**、market_grant **19**、task_run **42**、authz_log **1518**、schema_migrations **69** |
| 迁移/表 | 69；v64 **0**；`tenant_config` **NULL** |
| 指纹 | `.env.prod` `044eb636…`/46 行/`MARKET_*` 0；compose `e9bb19f5…`；镜像 `1e01f243…`；healthz 200；restarts 0 |
| R1/R2 | **PASS（2026-12-02，操作端本地 B0 副本）**：R1 `pg_restore -l` exit 0 / 971 entries / 168 表 / 8 关键表；R2 隔离 PG16 恢复 exit 0、8/8 计数一致；详见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) §4–§5。生产主机路径仍 NOT RUN |
| 历史备份 | **未删除/未覆盖** |

> 结论：B0 为 **CAPTURED / CHECKSUM VERIFIED**；**R1/R2 已对 B0 副本执行并 PASS**，恢复可用性已证明。但 R1/R2 是操作端本地路径（非生产主机 `docker cp`/`pg_restore`），且 B1 未执行，仍不构成开窗授权。

```bash
cd /opt/eaagp/deploy
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DIR=/opt/eaagp/backups/ap1-$STAMP
sudo install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$DIR"

# 1) 迁移/镜像/env 指纹（不打印 env 内容）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' \
  -c "SELECT count(*), max(filename) FROM schema_migrations;" | tee "$DIR/migrations.txt"
docker inspect -f '{{.Image}} {{.Created}}' deploy-governance-1 | tee "$DIR/image.txt"
sha256sum .env.prod docker-compose.prod.yml | tee "$DIR/fingerprints.txt"
wc -l < .env.prod | tee -a "$DIR/fingerprints.txt"

# 2) 关键表计数（恢复比对）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'tenants',count(*) FROM tenants
UNION ALL SELECT 'approvals',count(*) FROM approvals
UNION ALL SELECT 'market_grant',count(*) FROM market_grant
UNION ALL SELECT 'market_session',count(*) FROM market_session
UNION ALL SELECT 'schema_migrations',count(*) FROM schema_migrations;" | tee "$DIR/counts-before.txt"

# 3) 全库 dump
docker exec -i deploy-postgres-1 pg_dump -U mfg -d mfg_governance -Fc > "$DIR/mfg_governance.pre-ap1.dump"
ls -l "$DIR/mfg_governance.pre-ap1.dump"
sha256sum "$DIR/mfg_governance.pre-ap1.dump" | tee "$DIR/dump.sha256"
head -c 5 "$DIR/mfg_governance.pre-ap1.dump"; echo   # 期望 PGDMP
chmod 600 "$DIR"/* 2>/dev/null || true
ls -la "$DIR"
```

**B0 验收（全部满足才继续）**：

- dump 大小 ≥ 1 KiB 且以 `PGDMP` 开头；sha256 记录；
- `migrations.txt` = **69**（当前）；`counts-before.txt` 记录当前值（本次 B0：tenants 2 / approvals 33 / approval_decisions 34 / market_listing 17 / market_grant 19 / task_run 42 / authz_log 1518 / schema_migrations 69）；
- 备份目录/文件权限 700/600；磁盘余量 ≥ 512 MiB（当前 **169 GB 可用**，DB **150 MB**，充足）；
- `.env.prod` sha 记录为 `044eb636…`、46 行；compose sha 记录为 `e9bb19f5…`；镜像记录为 `sha256:1e01f243…`。

### 3.3 R1：只读 TOC 验证（不连/不写生产库）

> **2026-12-02 已在操作端本地对 B0 副本执行（PASS）**：`postgres:16 pg_restore -l` 退出 0、stderr 空、TOC 971 entries、168 表、8/8 关键表；证据见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) §4。下方 `docker cp` 到**生产** `deploy-postgres-1` 的命令仍 **NOT RUN**（生产主机路径，需 AP-1 窗口授权）。

```bash
docker cp "$DIR/mfg_governance.pre-ap1.dump" deploy-postgres-1:/tmp/pre-ap1.dump
docker exec deploy-postgres-1 pg_restore -l /tmp/pre-ap1.dump > "$DIR/toc.txt"
docker exec deploy-postgres-1 rm -f /tmp/pre-ap1.dump
wc -l < "$DIR/toc.txt"
grep -E '(tenants|approvals|market_grant|market_session|schema_migrations)' "$DIR/toc.txt" | head -20
```

**R1 验收**：`pg_restore -l` 退出码 0；TOC 含 `schema_migrations`、`tenants`、`approvals`、`market_grant`、`market_session`；行数记录在 manifest。**本地实测已满足**（B0 的 8 张关键表全部命中；R1 退出 0）。

### 3.4 R2：一次性 PG16 恢复演练（非生产）

> **2026-12-02 已在操作端本地隔离 PG16 执行（PASS）**：独立 bridge 网络 + 独立 named volume + 仅回环端口，`pg_restore` 退出 0、0 输出、8/8 计数一致（2/33/34/17/19/42/1518/69）、168 表、v64=0、`tenant_config`=NULL；演练后容器/卷/网络已删除；见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) §5。**生产主机**上的同名流程仍 **NOT RUN**。

> 独立容器 + 独立 volume + 不发布端口；演练后删除。**不得**以生产库为恢复目标。口令从密码库注入临时 env 文件（600），不出现在命令行/日志。

```bash
install -m 600 /dev/null /tmp/ap1-drill.env
printf 'POSTGRES_PASSWORD=%s\n' "$DRILL_PG_PW" > /tmp/ap1-drill.env   # DRILL_PG_PW 来自密码库
docker run -d --rm --name ap1-restore-drill --env-file /tmp/ap1-drill.env \
  -e POSTGRES_DB=mfg_governance postgres:16
rm -f /tmp/ap1-drill.env
until docker exec ap1-restore-drill pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done

docker cp "$DIR/mfg_governance.pre-ap1.dump" ap1-restore-drill:/tmp/pre-ap1.dump
docker exec ap1-restore-drill chmod 644 /tmp/pre-ap1.dump
docker exec ap1-restore-drill pg_restore -U postgres -d mfg_governance \
  --no-owner --no-privileges /tmp/pre-ap1.dump
echo "RESTORE_EXIT=$?"

docker exec ap1-restore-drill psql -U postgres -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'tenants',count(*) FROM tenants
UNION ALL SELECT 'approvals',count(*) FROM approvals
UNION ALL SELECT 'market_grant',count(*) FROM market_grant
UNION ALL SELECT 'market_session',count(*) FROM market_session
UNION ALL SELECT 'schema_migrations',count(*) FROM schema_migrations;"
docker exec ap1-restore-drill psql -U postgres -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';"
docker exec ap1-restore-drill psql -U postgres -d mfg_governance -X -q -t -A \
  -c "SELECT COALESCE(to_regclass('public.tenant_config')::text,'NULL');"

docker rm -f ap1-restore-drill 2>/dev/null || true
```

**R2 验收（针对 B0）**：`pg_restore` 退出码 0（非致命 warning 逐条解释）；计数与 B0 一致（本次 8 表：tenants 2 / approvals 33 / approval_decisions 34 / market_listing 17 / market_grant 19 / task_run 42 / authz_log 1518 / schema_migrations 69，**8/8 MATCH**）；v64=0、`tenant_config`=NULL；演练容器已删除、卷/网络已清理。**操作端本地演练已满足；生产主机路径仍 NOT RUN。**

### 3.5 B1：AP-1 验证通过后

- 同 B0 再全库 dump；manifest 记录 **70** 迁移、v64=1、`tenant_config` 7 列/0 行；`.env.prod`/compose sha **不变**；新镜像 digest。
- 用 B1 再做一次 R2：预期 70 / v64=1 / `tenant_config` 空表。**这是“迁移后的备份也可恢复”的关键证据**，不能省略。
- B1 完成前，AP-1 不得标记 PASS/关窗。

### 3.6 B2/B3 与边界（AP-2 范围）

- B2/B3 属 AP-2（写 `tenant-a` 覆盖行），由 [`d3-change-package.md`](./d3-change-package.md) §3.5 的脚本自动执行；**本包不执行**。
- 单行问题**不要**用全库 dump 恢复；会丢备份后的审批/Session/Grant 写入。
- 备份保留至少至 D3 窗口关闭 + 30 天；到期处置需审批。
- 本包**不包含**任何备份文件内容；`NOT RUN` 表示尚未产生 B0/B1 证据。

---

## 4. 应用/DB 兼容性、停止点、回滚

### 4.1 兼容性矩阵

| 维度 | 结论 |
|---|---|
| 迁移类型 | expand-only；新增表/索引；无 ALTER 现有表、无数据回填 |
| 新镜像 + 旧 schema | 容器入口先迁移；迁移失败 **不启动 API**（fail-closed），旧容器可能已被替换 → 按 §4.5 回滚 |
| 旧镜像 + 新 schema（v64 已应用） | 安全；旧代码忽略表 |
| 新镜像 + v64 已应用 | 目标状态；tenant_config 空表，行为与变更前一致 |
| 迁移时长 | 空表 + 空索引，秒级；advisory lock 101031 串行化 |
| 锁 | 若其他迁移持锁，启动等待；部署前确认无 `pg_locks` advisory 101031 |
| 失败模式 | 单文件事务；失败回滚，容器不启动；不会留下半张表 |
| 业务影响 | governance 重启期间短暂 502；无 schema 变更导致的读写中断 |
| API 契约 | 无变化；G-F1/G-F2 只改写门；错误包络不变 |
| env | 无新增/修改；`MARKET_*` 保持 UNSET |
| D3 代码 | 表缺失时读失败被捕获，回落全局层（`TENANT_CONFIG_UNAVAILABLE`） |
| **G1-B（捆绑）** | 全局门按端点注册表选唯一受众；未登记端点默认 `eaagp-gateway`。按代码，fleet 的 RIT 以 `eaagp-gateway` 签发；`/api/v1/runtime/resolve` 现在要求 `eaagp-runtime-resolve`。**若生产仍有客户端用 gateway 受众 token 调 resolve，会 401 AUDIENCE_MISMATCH**；部署前必须确认无此类客户端/流量（不接触 token 值），部署后监控 401 与 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 审计 |
| **G1-OL（捆绑）** | 受众拒绝写可辨 DENY 审计；不改变放行语义 |
| **D1-3-OBS（捆绑）** | 仅可观测性；`KNOWLEDGE_RELEVANCE_*` 仍为空 → gate off；不改变行为 |
| **four-eye（已在生产）** | 不改；G-F2 的测试夹具已适配双票 |

### 4.2 部署步骤（**NOT RUN**，需 AP-1 授权）

> 先按现有部署流程把源码归档同步到 `/opt/eaagp/governance`。当前 `/opt/eaagp/governance` 为 `root:root 755`，`cocomao` 不可写，源同步与备份目录创建需要 `sudo`（`EAAGP_SUDO_PW` 只经密码库注入）。

```bash
cd /opt/eaagp/deploy

# 0) 前置：AP-1 授权（含 §0.3 捆绑提交）、B0 + R1/R2 通过、无迁移锁、磁盘 ≥512 MiB、
#    .env.prod/compose sha 与 §5 基线一致、上一镜像已记录/可回滚

# 1) 源同步（操作端先 git archive，scp 到主机；主机校验 sha256 后解包）
#    操作端：git archive --format=tar -o governance-4baac7e.tar 4baac7e governance
#            scp governance-4baac7e.tar cocomao@10.0.6.185:/tmp/
#            scp deploy/ap1-verify-gf2.sh cocomao@10.0.6.185:/opt/eaagp/deploy/ap1-verify-gf2.sh
#    主机：
sha256sum /tmp/governance-4baac7e.tar   # 期望 649fb7a0...
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
sudo mv /opt/eaagp/governance "/opt/eaagp/governance.bak-ap1-$STAMP"
sudo tar -xf /tmp/governance-4baac7e.tar -C /opt/eaagp
# archive 顶层是 governance/，解包后即 /opt/eaagp/governance；
# 若解包路径不符，停止并按现有 runbook 调整；不得把源码解到错误目录。
test -s /opt/eaagp/governance/Dockerfile
test -s /opt/eaagp/governance/db/migration-v64-p1-tenant-config.sql
grep -c "Application submit creates a UsageGrant" /opt/eaagp/governance/src/market/application.ts  # 1
chmod +x /opt/eaagp/deploy/ap1-verify-gf2.sh
# 若 tar 解包失败：把 governance.bak-ap1-$STAMP 移回 /opt/eaagp/governance，停止并保留现场。

# 2) 记录旧镜像并打回滚 tag（B0 已记录 OLD_ID；此处确保可回滚）
OLD_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
docker tag "$OLD_ID" deploy-governance:pre-ap1

# 构建（不 up）。构建失败时旧容器仍在运行，v64 不会应用。
docker compose --env-file .env.prod -f docker-compose.prod.yml build governance
# 记录新镜像（构建后 tag）
docker image inspect deploy-governance --format '{{.Id}}' | tee /tmp/ap1-new-image.txt

# 3) 上线（自动迁移）
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance

# 4) 观察
docker compose --env-file .env.prod -f docker-compose.prod.yml ps governance
docker logs --since 10m deploy-governance-1 2>&1 | grep -E '\[migrate\]|endpoint audience registry' | tail -30

# 5) 验证（§6）
EVID=$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "/opt/eaagp/evidence/ap1-$EVID"
EAAGP_PROBE_TOKEN=... EAAGP_EXPECTED_IMAGE_SHA="$(cat /tmp/ap1-new-image.txt)" \
  bash /opt/eaagp/deploy/ap1-verify-gf2.sh | tee "/opt/eaagp/evidence/ap1-$EVID/verify.log"

# 6) B1 备份 + R2（§3.5）
```

> **不要**在宿主机手工跑 `npm run migrate`（生产宿主机无 Node；迁移由容器入口执行）。
> **不要**修改 `.env.prod`/compose 来“打开” G-F1/F2；本窗口目标是 **UNSET 下 403**。

### 4.3 AP-1 验收清单

| ID | 检查 | 期望 | 证据 |
|---|---|---|---|
| AP1-01 | 容器状态 | `running`、`RestartCount=0` | `docker inspect` |
| AP1-02 | healthz | 200（连续 3 次，间隔 5s） | 脚本 |
| AP1-03 | 迁移日志 | `applied=1 skipped=69 total=70` | `docker logs` |
| AP1-04 | `schema_migrations` | 总数 **70**；v64 恰好 **1** 行 | SQL |
| AP1-05 | 表结构 | 7 列；PK；FK；`tenant_config_key_idx` | SQL |
| AP1-06 | 空表 | `SELECT count(*) FROM tenant_config` = **0** | SQL |
| AP1-07 | G-F2 代码 | `/app/dist/market/application.js` 含 gate 文案；`dist/config/tenant-config.js` 存在 | 脚本 |
| AP1-08 | G1-B 代码 | `/app/dist/runtime-identity/audience-registry.js` 存在；启动无 registry 断言失败 | 脚本 |
| AP1-09 | 全局 gate | 容器 `MARKET_*` 计数 **0**；`RUNTIME_IDENTITY_MODE` 未设置 | 脚本 |
| AP1-10 | env/compose 指纹 | `.env.prod` sha `044eb636…`/46 行；compose sha `e9bb19f5…` | 脚本 |
| AP1-11 | 镜像 | 不是 `1e01f243…`；等于构建记录的新 digest | 脚本 |
| AP1-12 | **G-F1 403** | 5 写路由均 `403 FEATURE_DISABLED` | 脚本（需 token） |
| AP1-13 | **G-F2 403** | submit 探针 `403 FEATURE_DISABLED` + `details.gate/operation` | 脚本（需 token） |
| AP1-14 | 读路径 | GET grants/applications 不被写 gate 拦截 | 脚本 |
| AP1-15 | 无写入 | `market_grant`/`approvals` 行数不变；探针无 Grant/Application 行 | 脚本 |
| AP1-16 | B1 备份 | 全库 dump + R2 演练（70/v64=1/空表） | §3.5 |

**AP-1 PASS**：AP1-01…16 全部满足；脚本 `RESULT=PASS`；B1/R2 完成。
**注意**：AP-1 PASS **不等于** D3 生效（未写覆盖行），也不等于 G-F1/G-F2 自动关闭（需 §6.7 证据复核）。

### 4.4 停止点（任一即停）

| 停止点 | 处置 |
|---|---|
| AP-1 授权未覆盖 §0.3 捆绑提交 | **不部署**；补授权/书面接受 |
| B0 未验证 / R1/R2 未通过 | 不部署 |
| 迁移 advisory lock 101031 被占用 | 等待/排查；不得并行迁移 |
| 磁盘 < 512 MiB | 清理/扩容后再部署（当前 169 GB） |
| 源归档 sha 不符 / 源不含 G-F2/v64 | 停止；核对 commit/archive |
| 构建失败 / 镜像不含 G-F2 gate 或 tenant-config.js | 停止；旧容器继续运行，v64 不应用 |
| 迁移日志 `applied≠1` / `skipped≠69` / `total≠70` | 停止；核对 pending/漂移 |
| v64 行缺失/重复、`tenant_config` 不存在 | 部署失败；回滚镜像；保留日志 |
| 表结构/列/PK/FK/index 不符 | 停止；不得写覆盖行；回滚/修复 |
| `tenant_config` 非空（意外数据） | 停止；调查来源 |
| 容器重启循环 / healthz ≠200 | 回滚上一镜像；保留现场 |
| G1-B 启动断言失败（registry 不一致） | 回滚镜像；核对源/构建 |
| RIT/`runtime.resolve` 出现 401 AUDIENCE_MISMATCH 激增 | 停止/回滚；核对客户端受众 |
| `.env.prod`/compose sha 变化 | 视为并发变更；停止并重新评审 |
| G-F1/F2 探针非 403 | 停止；不得进入正向开窗；核对镜像/装配 |
| 探针产生任何 Grant/审批/Application 写入 | 停止；按事故处理并回滚 |
| 出现非预期 5xx/认证失败激增 | 停止；评估回滚 |

### 4.5 回滚步骤（代码/镜像）

> 无迁移回滚；v64 表保留。回滚后旧代码忽略表，但 G-F1/G-F2 保护消失（fail-open）——见 §4.6。

```bash
# 0) 部署前已执行：OLD_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
#    docker tag "$OLD_ID" deploy-governance:pre-ap1
#    建议同时 docker save "$OLD_ID" -o /opt/eaagp/backups/ap1/governance-pre-ap1.tar

# 1) 记录现场（不要先删任何东西）
docker inspect -f '{{.Image}} {{.Created}}' deploy-governance-1
docker logs --since 30m deploy-governance-1 > /tmp/ap1-failure.log 2>&1
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*), max(filename) FROM schema_migrations;"

# 2) 把旧镜像重新打回 compose 使用的 tag，然后不 --build 重建容器
docker tag deploy-governance:pre-ap1 deploy-governance:latest
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build --force-recreate governance

# 3) 验证
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
docker inspect -f '{{.Image}}' deploy-governance-1   # 期望 OLD_ID
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';"
```

**按实际状态记录**：

- 若 v64 事务已回滚 → v64=0、表不存在；旧镜像正常。
- 若 v64 已成功但应用健康失败 → v64=1、`tenant_config` 空表；**保留表**（expand-only，旧代码忽略），不要为“回到 0”而 `DROP TABLE`；是否重试由 AP-1/AP-4 决定。
- 回滚后 `.env.prod`/compose 必须仍为原 sha；旧代码的 `MARKET_*` 仍 UNSET。

### 4.6 回滚残余（必须写进证据）

- **旧镜像 fail-open**：回滚后 `isMarketGrantEnabled()` 对空值返回 `true`，G-F1/G-F2 gate 消失；Grant/Application 写口重新开放。若回滚后仍需冻结，必须另行授权修改 `.env.prod`（例如显式 `MARKET_APPLICATION_ENABLED=false`）并重启；本包不允许在回滚中顺手改 env。
- 旧镜像忽略 v64 表；D3 代码不存在，`tenant_config` 无效果。
- G1-B/G1-OL 代码消失；受众注册表断言不复存在，RIT 行为回到旧版。
- 回滚不恢复探测/审批数据；只恢复镜像。

---

## 5. `MARKET_*` 当前状态核对（生产只读，2026-12-02）

> 采集时间：2026-12-02 12:2x–12:35（Asia/Shanghai）/ 04:2x–04:35Z。只读命令；未写任何配置/数据。生产主机 `10.0.6.185`（`cocomao` + docker group）。

### 5.1 证据

| 项 | 实测 | 命令/来源 |
|---|---|---|
| `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | `sha256sum /opt/eaagp/deploy/.env.prod` |
| `.env.prod` 行数 | **46** | `wc -l` |
| `.env.prod` `MARKET_` 键数 | **0** | `grep -c '^MARKET_'` |
| `.env.prod` `RUNTIME_IDENTITY_MODE` | **0 行（无该键）** | `grep -c '^RUNTIME_IDENTITY_MODE='` |
| `.env.prod` `KNOWLEDGE_RELEVANCE_*` | **0 行（无该类键）** | `grep -c '^KNOWLEDGE_RELEVANCE_'` |
| `.env.prod` `AUTH_DISABLED` | 1 行（值 `false`；未打印内容） | `grep -c '^AUTH_DISABLED='` |
| compose sha256 | `e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38` | `sha256sum docker-compose.prod.yml` |
| compose `MARKET_`/`RUNTIME_IDENTITY` 行 | **0** | `grep` |
| 容器 `MARKET_*` 计数 | **0（UNSET）** | `docker exec … printenv | grep -c '^MARKET_'` |
| 容器 `RUNTIME_IDENTITY_MODE` | **未设置（shadow）** | `printenv` |
| 容器 `AUTH_DISABLED` | `false` | `printenv` |
| 容器 `NODE_ENV` | `production` | `printenv` |
| 容器 `SERVICE_TENANT_ID` | `default` | `printenv` |
| governance 镜像 | `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490` | `docker inspect -f '{{.Image}}'` |
| 容器状态 | `running`、`RestartCount=0`、started `2026-12-02T03:21:39Z` | `docker inspect` |
| healthz | **200**，`{"status":"ok","ts":…}` | `curl http://127.0.0.1:8080/healthz` |
| `schema_migrations` | **69** 行；v64=**0** | SQL |
| `tenant_config` | `to_regclass` = **NULL** | SQL |
| DB 大小 / PG | **149 MB** / PostgreSQL **16.16** | SQL / `pg_dump --version` |
| 磁盘 | **169 GB** 可用（`/`） | `df -h /opt` |
| 关键表计数 | tenants **2**、approvals **33**、market_grant **19**、market_session **72**、schema_migrations **69** | SQL |
| 备份目录 | `/opt/eaagp/backups` `root:root 755` → **cocomao 不可写** | `test -w` |
| 源目录 | `/opt/eaagp/governance` `root:root 755` → **cocomao 不可写** | `test -w` |
| 证据目录 | `/opt/eaagp/evidence` `cocomao` 可写 | `test -w` |

### 5.2 旧镜像仍 fail-open（部署前负面证据）

容器内 `dist/market/grant.js` 的 `isMarketGrantEnabled` 为：

```js
if (raw === '' || raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes') return true;
```

即 `MARKET_GRANT_ENABLED` UNSET → **true**；容器内 `dist/market/application.js` **不含** G-F2 gate 文案。**因此部署前 Grant/Application 写口仍开放**；这正好证明 AP-1 的必要性，也意味着：

- **不得**用带合法 `Idempotency-Key` + 合法 body 的 POST 去“测试旧镜像”——可能真的写入 Grant/Application。
- 本包的 G-F1/F2 探针只能在**部署新镜像后**执行；且只发不带 key/body 的请求，预期停在 403（新镜像）或 400（旧镜像）。

### 5.3 AP-1 后必须保持

| 项 | AP-1 后期望 |
|---|---|
| `.env.prod` sha / 行数 | `044eb636…` / 46（逐字节不变） |
| compose sha | `e9bb19f5…`（不变） |
| 容器 `MARKET_*` | **0（UNSET）** |
| `RUNTIME_IDENTITY_MODE` | 未设置（shadow） |
| `AUTH_DISABLED` | 非 true |
| G-F1/F2 行为 | 已认证真人 → `403 FEATURE_DISABLED` |
| v64 | 70 / v64=1 / 空表 |
| healthz | 200 |

---

## 6. 部署后验证脚本

### 6.1 文件与用法

脚本：[`deploy/ap1-verify-gf2.sh`](../../deploy/ap1-verify-gf2.sh)（bash；主机上运行；只读探针；无 jq 依赖）。

```bash
# 推荐：真人 SSO token（方案 A）
read -rs EAAGP_PROBE_TOKEN && export EAAGP_PROBE_TOKEN

EAAGP_BASE_URL=http://127.0.0.1:8080 \
EAAGP_PROBE_TENANT=tenant-a \
EAAGP_EXPECTED_IMAGE_SHA="$(cat /tmp/ap1-new-image.txt)" \
bash /opt/eaagp/deploy/ap1-verify-gf2.sh \
  | tee "/opt/eaagp/evidence/ap1-$(date -u +%Y%m%dT%H%M%SZ)/verify.log"
```

退出码：`0` PASS、`1` FAIL、`3` INCOMPLETE（缺 token / token 401）。只有 `RESULT=PASS` 才能进入 B1/关窗。

> `EAAGP_PROBE_TENANT` 默认 `tenant-a`；若操作人的真人会话默认租户不是 `tenant-a`，请改成其成员租户。**G-F1/F2 的 403 探针在 `requireAction`/租户解析之前，与租户无关**；该项只影响读路径检查。

### 6.2 检查项

| 段 | 检查 | 期望 |
|---|---|---|
| healthz | 3 次 | 200 + `status=ok` |
| container | 状态/重启/镜像 | running、0、非 `1e01f243…`（若给 `EAAGP_EXPECTED_IMAGE_SHA` 则精确匹配） |
| config | `.env.prod` sha/46 行、compose sha、`MARKET_*`=0、`RUNTIME_IDENTITY_MODE` 空、`AUTH_DISABLED≠true` | 全部满足 |
| v64 | 70 / v64=1 / 表存在 / 7 列 / PK / FK / index / 0 行 | 全部满足 |
| logs | `[migrate] 完成 applied=1 skipped=69 total=70`；无 registry 断言失败 | 满足 |
| artifacts | `audience-registry.js`、G-F2 文案、`tenant-config.js` | 全部存在 |
| auth | 匿名 GET → 401（仅记录）；token GET → 非 401 | token 有效 |
| G-F1 | 5 写路由（create/submit/revoke/expire/activate），不带 key/body | `403 FEATURE_DISABLED` |
| G-F2 | `POST /applications/appl.ap1-probe/submit`，不带 key | `403 FEATURE_DISABLED` + `details.gate/operation` |
| reads | GET grants（200 或 403 AUTHZ_DENIED）、GET 不存在 grant（404 GRANT_NOT_FOUND）、GET applications（200 或 403 AUTHZ_DENIED） | **不是** `FEATURE_DISABLED` |
| no-write | `market_grant`/`approvals` 前后一致；无 `agr.ap1-probe`/`appl.ap1-probe` 行 | 满足 |

### 6.3 探针认证方案（A/B）

**方案 A（推荐）：真人 SSO token**

- 操作人使用自己的真实 SSO 会话，从 Console 请求的 `Authorization: Bearer …` 或 Cookie `mfg_token` 取值（2 段 HMAC；不是标准 JWT）。
- 优点：真实主体、无 secret 派生、无账号冒用；G-F1/F2 的 gate 在 `requireAction` 之前，因此**普通真人 token 也能验证 403**；读路径若返回 403 `AUTHZ_DENIED`，脚本按“非写 gate”接受。
- 约束：token TTL 有限；不得写入脚本/日志/证据；过期后重新取。

**方案 B（备选）：受控 admin JWT（测试夹具）**

- 仅当方案 A 无法取得时使用；必须由 Human/SEC 在变更单中明确接受，并在证据中标注 **`TEST FIXTURE — 不构成真人验收`**。
- 主体：`00001509`（生产 `users.status=active`、`role_assignment.role=admin`、tenant-a；2026-12-02 只读核对）。**这是真实管理员账号，不得用于任何写操作**。
- 在 governance 容器内用 `JWT_SECRET` 签发，TTL 600s；secret 不出容器、不打印；token 只在环境变量中存在，过期即失效。

```bash
# 方案 B：容器内签发（只打印 token；不要 tee 到文件，不要 echo 到日志）
EAAGP_PROBE_TOKEN=$(docker exec -i \
  -e PROBE_SUB=00001509 -e PROBE_TTL=600 deploy-governance-1 \
  node --input-type=module - <<'NODE'
import { createHmac } from 'node:crypto';
const now = Math.floor(Date.now() / 1000);
const payload = {
  sub: process.env.PROBE_SUB,
  iat: now, nbf: now, exp: now + Number(process.env.PROBE_TTL || '600'),
  iss: process.env.AUTH_TOKEN_ISSUER || 'mfg-governance',
  aud: process.env.AUTH_TOKEN_AUDIENCE || 'mfg-console',
};
const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
const sig = createHmac('sha256', process.env.JWT_SECRET).update(body).digest('base64url');
process.stdout.write(`${body}.${sig}`);
NODE
)
export EAAGP_PROBE_TOKEN
```

- 证据中只记录「方案 B / 主体 00001509 / TTL 600 / fixture」；**不记录 token 值**。
- 探针结束后 `unset EAAGP_PROBE_TOKEN`；等待 TTL 过期或按 JWT 撤销机制处理。
- 若容器内 `JWT_SECRET` 缺失或 `AUTH_TOKEN_ISSUER/AUDIENCE` 非默认，先只读核对再签发；不得改 env。

**选择建议**：本窗口采用 **A**。B 只作为 A 不可用时的降级，且必须在关窗记录里说明原因。

### 6.4 证据与脱敏

- `tee` 到 `/opt/eaagp/evidence/ap1-<UTC>/verify.log`（`cocomao` 可写）。
- 证据必须含：脚本完整输出、镜像 digest、`.env.prod`/compose sha、容器 `MARKET_*` 计数、v64/表 SQL 输出、G-F1/F2 请求与响应（**脱敏 token**）、无写入计数。
- **不得**记录：`JWT_SECRET`、`POSTGRES_PASSWORD`、完整 bearer token、`.env.prod` 内容。
- 证据目录权限建议 700；文件 600；保留至关窗 + 30 天。

### 6.5 脚本预演（AP-1 前，安全）

本包在**未部署**的生产上以**无 token**方式跑过一次脚本（只读；不执行 G-F1/F2 探针；不写 DB），用于验证脚本 plumbing：

- 结果：`PASS=13 WARN=0 FAIL=14`，`RESULT=INCOMPLETE`。
- 预期失败项：旧镜像 `1e01f243…`、迁移 69（非 70）、v64=0、`tenant_config` NULL、G1-B/G-F2/D3 artifact 缺失、无 token。
- 这证明：脚本可运行、SQL/健康检查/配置检查正确；**这些 FAIL 是 AP-1 尚未执行的预期状态，不是 AP-1 验证结论**。
- AP-1 后必须重新运行并得到 `RESULT=PASS`；不得复用本次预演输出作为验收证据。

### 6.6 PASS 判定

- 脚本 `RESULT=PASS`（PASS 计数 >0、FAIL=0、非 INCOMPLETE）；
- AP1-01…16 全部满足；
- B1 备份 + R2 恢复演练（70/v64=1/空表）完成；
- 证据归档并经 QA/SEC 复核。

任何 FAIL → 按 §4.4 停止/回滚；不得把“部分 PASS”写成 AP-1 PASS。

### 6.7 与 G-F1/G-F2 关闭的关系

- AP-1 验证 PASS 后，G-F2 可登记 `CLOSED`（SEC 复评 [`sec-g-f2-review.md`](./sec-g-f2-review.md) §9）。
- G-F1 仍需其自身的生产五写路由 403 证据 + 无写入证据 + 证据归档；AP-1 脚本同时覆盖 G-F1 五写，可作为其证据的一部分。
- AP-1 PASS 不等于 C1 enforce、不等于生产准入、不等于 D3 生效（无覆盖行）。

---

## 7. NOT RUN 声明

- 生产 AP-1 部署 / 镜像重建 / 容器重启：**NOT RUN**；
- v64 生产迁移 / `tenant_config` 创建：**NOT RUN**；
- AP-2 覆盖行写入、B2/B3：**NOT RUN**；
- B0 生产备份：**DONE / CHECKSUM VERIFIED**（`/opt/eaagp/backups/ap1-b0-20261202T045549Z`；全库 dump + 7 表快照 + manifest + SHA-256）；R1/R2 已在操作端本地对 B0 副本 **PASS**；B1 备份与生产主机恢复演练：**NOT RUN**；
- 生产 G-F1/F2 403 探针：**NOT RUN**（无 token；旧镜像也不应做带 body 的探针）；
- `.env.prod`/compose/容器 env 修改、任何 gate 切换：**NOT RUN 且本包禁止**；
- 本地镜像 push：**NOT RUN**（无 registry，未 push）；
- 全量 `npm test`、真实四眼窗口重跑：**NOT RUN**（不在本包范围）。

---

## 8. 关联文档

- **AP-1 范围/依赖/干净候选/B0 证据**：[`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)
- **候选发布记录（`92f05d7` 构建 + R1/R2 证据 + 未部署声明）**：[`ap-1-candidate-release.md`](./ap-1-candidate-release.md)
- G-F2 SEC 复评：[`sec-g-f2-review.md`](./sec-g-f2-review.md)
- G-F2 修复卡：[`g-f2-application-submit-grant-gate.md`](./g-f2-application-submit-grant-gate.md)
- G-F1 复评：[`sec-g-f1-review.md`](./sec-g-f1-review.md)
- G-F1 修复卡：[`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)
- D3 变更包（B0–B3/AP-1/AP-2/回滚权威）：[`d3-change-package.md`](./d3-change-package.md)
- C1 Enforce 变更包：[`c1-enforce-readiness-package.md`](./c1-enforce-readiness-package.md)
- G1-B 端点受众注册表：[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md)
- D1-3 生产评审包：[`d1-3-production-review-package.md`](./d1-3-production-review-package.md)
- 未完成项：[`post-p1-open-items.md`](./post-p1-open-items.md)
- 验证脚本：[`deploy/ap1-verify-gf2.sh`](../../deploy/ap1-verify-gf2.sh)

---

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：固定 `4baac7e` 源/本地镜像 digest、v64 迁移评审、B0–B3 与 R1/R2 核验、应用/DB 兼容/停止点/回滚、`MARKET_*` 生产只读基线、部署后验证脚本（A/B 认证方案）；全部 **NOT RUN**，未部署、未改 `.env.prod` |
| 2026-12-02 | **AP-1 STOP**：范围复核（生产基线 `2ff2b67`，`2ff2b67..HEAD` = 42 提交/7 个 governance 代码提交；`14e3c9c..HEAD` 仅 5 提交，不是真实范围）；干净候选 `ap1-clean` = `92f05d7`（`governance/` tree `6e359d28…`；tsc 0；目标 82/82、runtime 76/76）；B0 备份完成并校验（`ap1-b0-20261202T045549Z`；R1/R2 NOT RUN）；**未部署、未改 `.env.prod`/compose/gate、未 push** |
| 2026-12-02 | **候选发布 + R1/R2 PASS（本地）**：`92f05d7` 净源构建（archive `092adb02…`；镜像 `61875d75…`；base `4b150b48…`；未 push）；B0 副本 R1（exit 0/971 entries/168 表/8 关键表）与 R2（隔离 PG16、exit 0、8/8 计数一致、168 表、v64=0、`tenant_config` NULL、已清理）通过；docs 分支与 `ap1-clean` 已 push；**仍未部署、未连生产库、未改 env/compose/gate**；详见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) |
