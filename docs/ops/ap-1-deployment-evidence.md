# AP-1 部署与 G-F1/G-F2 403 探针证据（governance `92f05d7`）

- 状态：**AP-1 EXECUTED — 部署 / v64 迁移 / G-F1 五写 403 / G-F2 submit 403 / B1+R2 PASS；A（真人 SSO）补证 PASS（2026-12-03，见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)），B（TEST FIXTURE）保留为回归证据**；窗口结束即 **STOP**
- 日期：2026-12-02（Asia/Shanghai），执行窗口 **13:59–14:03 +08 / 05:59–06:03Z**
- 候选：`92f05d7`（`revert(ap1): clean candidate dropping G1-B/G1-OL/D1-3-OBS; keep D3 v64 + G-F1 + G-F2`），`governance/` tree `6e359d28de89775e3307791ad6f8f39d528c11db`
- 授权：Human 已批准 AP-1 开窗，固定候选 `92f05d7`；本窗口仅执行 AP-1
- 执行：Agent（Ops 操作）；独立人类见证人：**未参与**（本次为授权 Agent 执行，四眼见证需另行补签）
- 关联：[`ap-1-deploy-package.md`](./ap-1-deploy-package.md)、[`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)、[`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)、[`sec-g-f1-review.md`](./sec-g-f1-review.md)、[`sec-g-f2-review.md`](./sec-g-f2-review.md)、[`d3-change-package.md`](./d3-change-package.md)
- 生产证据目录：`/opt/eaagp/evidence/ap-1-window/20261202T055745Z/`

> **一句话结论：生产 governance 已从 `sha256:1e01f243…` 重建为 `sha256:48684e18…`；v64 已应用（69→70，`tenant_config` 7 列/0 行）；`.env.prod` sha 与 `MARKET_*` 全部未变；G-F1 五写路由 + G-F2 Application 提交在已认证探针下均为 `403 FEATURE_DISABLED`，业务表零写入；B1 备份 + R2 隔离恢复演练通过。A（真人 SSO）已于 2026-12-03 补证 PASS（`00001509`，6/6 403，业务表零写入）；本窗口的 B 为 TEST FIXTURE，不构成真人验收，仅保留为回归证据。**

---

## 0. 结果摘要

| 项 | 结果 |
|---|---|
| 部署 | **PASS** — governance 容器重建，`running`、`RestartCount=0`、healthz 200（连续 3 次） |
| 镜像 | 旧 `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490` → 新 `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| v64 | **PASS** — `applied=1 skipped=69 total=70`；`schema_migrations` 69→**70**；v64 行 **1**；`tenant_config` **7 列 / PK / FK / `tenant_config_key_idx` / 0 行** |
| `.env.prod` | **未变** — sha256 `044eb636…`、46 行；compose sha `e9bb19f5…`；容器 `MARKET_*` = **0**、`RUNTIME_IDENTITY_MODE` 未设置 |
| G-F1（5 写路由） | **PASS** — create/submit/revoke/expire/activate 均 `403 FEATURE_DISABLED`（B 夹具） |
| G-F2（submit） | **PASS** — `403 FEATURE_DISABLED` + `details.gate=market.grant.enabled` / `details.operation=market.application.submit` |
| A（真人 SSO，2026-12-03 补证） | **PASS** — 黄国庆 `00001509` 本人企业微信 SSO；5 写 + submit **6/6** `403 FEATURE_DISABLED`；业务表零写入；详见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) |
| 无写入 | **PASS** — `market_grant` 19→19、`approvals` 33→33；探针 Grant/Application 行 0 |
| 读路径 | **PASS** — GET grants 200、GET 不存在 grant 404 `GRANT_NOT_FOUND`、GET applications 200（未被写 gate 拦截） |
| B1 备份 | **PASS** — `9,686,971 B`，sha256 `50109b21…`，magic `PGDMP` |
| R2 恢复演练 | **PASS** — `pg_restore` rc=0、0 warning/0 error；演练库 70 / v64=1 / 空表 / 计数 2·33·19·72 一致；演练容器已删除 |
| 验证脚本 | **PASS（40/40，WARN=2 为 G1-B SKIP）**；首轮 `RESULT=FAIL` 系脚本缺陷，已保留并修复复跑（§8.2） |
| 回滚 | **未触发**；旧镜像已打 `deploy-governance:pre-ap1` |

---

## 1. 授权范围与本次边界

| 项 | 内容 |
|---|---|
| 授权动作 | 仅 AP-1：源同步、生产重建 governance 镜像、重建容器、v64 自动迁移、部署后只读验证、G-F1/G-F2 403 探针、B1/R2 |
| 候选 | `92f05d7`（干净候选：相对生产基线 `2ff2b67` 仅 v64 + G-F1 + G-F2） |
| 明确未做 | AP-2（`tenant-a` 覆盖行）、C1 enforce、开任何 `MARKET_*`/`RUNTIME_IDENTITY_MODE`/`KNOWLEDGE_RELEVANCE_*`、改 `.env.prod`/compose、`DROP TABLE`、手工改 `schema_migrations`、`npm`/生产源码运行、镜像 push |
| 迁移范围 | 仅 v64 `tenant_config`（expand-only，建表 + 索引，无数据写入） |
| 窗口后 | **STOP**；不进入 AP-2/C1 |

---

## 2. 前置状态（部署前，只读）

采集于 `2026-12-02T05:59:09Z`（`preflight.txt`）：

| 项 | 实测 | 期望 | 判定 |
|---|---|---|---|
| `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | `044eb636…` | PASS |
| `.env.prod` 行数 | 46 | 46 | PASS |
| `.env.prod` `MARKET_` 键 | 0 | 0 | PASS |
| `RUNTIME_IDENTITY_MODE` / `KNOWLEDGE_RELEVANCE_` 键 | 0 / 0 | 0 | PASS |
| compose sha256 | `e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38` | `e9bb19f5…` | PASS |
| healthz | 200 | 200 | PASS |
| 容器 | `running`、`RestartCount=0`、started `2026-12-02T03:21:39Z` | running/0 | PASS |
| 镜像 | `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490` | 旧基线 | PASS |
| `schema_migrations` | 69 | 69 | PASS |
| v64 行 | 0 | 0 | PASS |
| `tenant_config` | `to_regclass` = NULL | NULL | PASS |
| 关键计数 | tenants 2 / approvals 33 / market_grant 19 / market_session 72 / schema_migrations 69 | 与 B0 一致 | PASS |
| advisory lock 101031 | 0 | 0 | PASS |
| 磁盘可用 | 172,263 MiB | ≥ 512 MiB | PASS |

---

## 3. 源与构建指纹

| 项 | 值 |
|---|---|
| commit | `92f05d7` |
| `governance/` tree | `6e359d28de89775e3307791ad6f8f39d528c11db` |
| 归档命令 | `git archive --format=tar.gz -o p1-governance.tar.gz 92f05d7:governance` |
| 归档 sha256 | `44de782be749626c21b96702a7d56cf98f47660f8e53fa7551a38f9218fd4f98` |
| 归档大小 | `2,163,684 B`；656 条目 |
| 归档内容校验 | 无 `.env`、无 `node_modules`、无工作区未跟踪文件 `session-access-evaluator`；G-F2 gate 文案 1 处；`migrations.mjs` 含 v64 |
| 主机解包 sha 校验 | `44de782b…` **一致**（`/tmp/p1-governance.tar.gz`） |
| 构建命令 | `docker compose --env-file .env.prod -f docker-compose.prod.yml build governance` |
| 构建耗时 | 22 s（`05:59:11Z`→`05:59:33Z`，rc=0） |
| 新镜像 ID | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| 新镜像 Created / Size | `2026-12-02T13:59:32+08:00` / inspect `.Size` `92,781,687 B`（`docker images` 显示 390 MB；旧镜像 inspect `.Size` `92,775,954 B`，同基线） |
| 产物预检（一次性容器） | `tenant-config.js` 存在、G-F2 gate 文案存在、`audience-registry.js` **不存在（candidate 预期）**、无工作区泄漏文件 → `ARTIFACTS_OK` |
| 源备份 | `/opt/eaagp/governance.bak-ap1-20261202T055745Z`（`root:root 755`，331 MB，含原 `.pgdata*` 等全部旧内容） |
| 旧镜像回滚 tag | `deploy-governance:pre-ap1` → `sha256:1e01f243…` |

> 生产镜像 digest 与本地构建 digest 不同属预期（主机构建缓存/环境差异）；生产以主机实际 `sha256:48684e18…` 为准。

---

## 4. 部署与迁移

| 步骤 | 时间（UTC） | 结果 |
|---|---|---|
| 构建 | 05:59:11–05:59:33 | rc=0 |
| 源切换 | 05:59:33 | 旧源 → `governance.bak-ap1-20261202T055745Z`；新源解包（629 文件） |
| 容器重建 | 05:59:34 | `up -d --no-deps governance`；healthz 05:59:46 起 200 |
| 迁移日志 | — | `[migrate] 已应用 migration-v64-p1-tenant-config.sql`；`[migrate] 完成 applied=1 skipped=69 total=70` |
| 部署后核验 | 05:59:53 | 全部通过（见 §5） |

**未触发回滚/停止点**：构建成功、镜像产物齐全、healthz 连续 200、迁移计数与对象全部符合预期。

---

## 5. 部署后状态（只读核验）

采集于 `2026-12-02T05:59:53Z`（`post-state.txt`）与 `06:02:55Z`（`final-state.txt`）：

| 项 | 实测 | 期望 | 判定 |
|---|---|---|---|
| 容器 | `running`、`RestartCount=0`、started `2026-12-02T05:59:46Z` | running/0 | PASS |
| 镜像 | `sha256:48684e18…` | = 构建新镜像 | PASS |
| healthz | 200 / 200 / 200（间隔 2s） | 200 | PASS |
| `.env.prod` sha256 / 行数 | `044eb636…` / 46 | 不变 | PASS |
| compose sha256 | `e9bb19f5…` | 不变 | PASS |
| 容器 `MARKET_*` 计数 | 0 | 0 | PASS |
| 容器 `RUNTIME_IDENTITY_MODE` | 空（unset） | unset | PASS |
| `AUTH_DISABLED` | `false` | ≠ true | PASS |
| `schema_migrations` | 70 | 70 | PASS |
| v64 行 | 1 | 1 | PASS |
| `tenant_config` | 存在 | 存在 | PASS |
| 列数 / PK / FK / 索引 | 7 / 1 / 1 / 1（`tenant_config_key_idx`） | 7/1/1/1 | PASS |
| `tenant_config` 行数 | 0 | 0 | PASS |
| 业务计数 | tenants 2 / approvals 33 / market_grant 19 / market_session 72 | 与部署前一致 | PASS |

`tenant_config` 结构：`tenant_id text NOT NULL`、`config_key text NOT NULL`、`value jsonb NOT NULL`、`revision integer NOT NULL`、`updated_at timestamptz NOT NULL`、`updated_by text NULL`、`note text NULL`。

---

## 6. G-F1 / G-F2 403 探针

### 6.1 认证方案

| 方案 | 状态 | 说明 |
|---|---|---|
| **A：真实 SSO 真人 token** | **本窗口 NOT RUN / 2026-12-03 补证 PASS** | 本窗口无交互式登录条件，未伪造/代登/复用会话；2026-12-03 由黄国庆本人完成企业微信 SSO 补证，6/6 `403 FEATURE_DISABLED`，见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) |
| **B：受控测试 JWT（TEST FIXTURE）** | **已执行** | 容器内用 `JWT_SECRET` 签发，`sub=00002018`、`TTL=300s`、`iss/aud` 取默认值；token 仅在内存/环境变量，未落盘、未写日志；**`TEST FIXTURE — 不构成真人验收`** |

- `00002018`（刘国良）在 `users` 中 `status=active`、`tenant-a` 默认租户、角色 `admin` + `mkt-grant-approver`（只读核对）。因 G-F1/G-F2 gate 位于 `requireAction`/租户解析之前，任何 active 主体均可验证 403；选择该主体仅为满足全局认证。
- Token TTL 300s 已自然过期；未执行 JWT 撤销以外的任何账号操作。

### 6.2 探针无副作用设计

- **不带 `Idempotency-Key`**；
- body 为**空 JSON 对象 `{}`**（真正空 body 会被 Fastify JSON 解析器在 handler 之前拒绝，无法到达 gate；`{}` 是最小可解析空体）；
- G-F1 gate 是各写路由 handler 的**第一条语句**，G-F2 gate 是 submit 路由 handler 的**第一条语句**，先于 `requireAction`、租户解析、字段校验、幂等与开事务；
- 若 gate 意外缺失，请求会因缺 `Idempotency-Key`/字段而 400，仍不写入。

### 6.3 逐路由结果（第二轮，`probe-responses.txt`）

| 路由 | HTTP | code | requestId |
|---|---|---|---|
| `POST /api/v1/market/agent-grants`（create） | 403 | `FEATURE_DISABLED` | `19e661e6-75c0-4ce0-acda-41869b531280` |
| `POST /api/v1/market/agent-grants/agr.ap1-probe/submit` | 403 | `FEATURE_DISABLED` | `f27a5ee6-c3b9-4563-af61-9ae9bcf9fc30` |
| `POST /api/v1/market/agent-grants/agr.ap1-probe/revoke` | 403 | `FEATURE_DISABLED` | `d2418f92-781d-4d34-a28e-2fae1a117e58` |
| `POST /api/v1/market/agent-grants/agr.ap1-probe/expire` | 403 | `FEATURE_DISABLED` | `4be90950-1ee9-442d-a5ff-40bb6d1c170e` |
| `POST /api/v1/market/agent-grants/agr.ap1-probe/activate` | 403 | `FEATURE_DISABLED` | `1b56ab01-f1af-4d8b-aa30-73ea0cad8675` |
| `POST /api/v1/market/applications/appl.ap1-probe/submit` | 403 | `FEATURE_DISABLED` | `6f584e48-93aa-4b1d-b467-6813f8ab6bcf` |

G-F1 响应体（示例）：

```json
{"error":{"code":"FEATURE_DISABLED","message":"market.grant.enabled is off; write APIs are unavailable","requestId":"19e661e6-75c0-4ce0-acda-41869b531280"}}
```

G-F2 响应体：

```json
{"error":{"code":"FEATURE_DISABLED","message":"market.grant.enabled is off; write APIs are unavailable","requestId":"6f584e48-93aa-4b1d-b467-6813f8ab6bcf","details":{"gate":"market.grant.enabled","operation":"market.application.submit"}}}
```

### 6.4 读路径（未被写 gate 拦截）

| 请求 | 结果 |
|---|---|
| 匿名 `GET /api/v1/market/agent-grants` | 401（预期；不构成 gate 证据） |
| 已认证 `GET /api/v1/market/agent-grants?tenantId=tenant-a` | 200 |
| 已认证 `GET /api/v1/market/agent-grants/agr.ap1-probe?tenantId=tenant-a` | 404 `GRANT_NOT_FOUND` |
| 已认证 `GET /api/v1/market/applications?tenantId=tenant-a` | 200 |

### 6.5 无写入

| 项 | 探针前 | 探针后 | 判定 |
|---|---|---|---|
| `market_grant` | 19 | 19 | 不变 |
| `approvals` | 33 | 33 | 不变 |
| `authz_log` | 1518（B0 基线） | 1518 | 不变（探针未写审计） |
| `market_grant` where `grant_id='agr.ap1-probe'` | — | 0 | 无探针行 |
| `market_application` where `application_id='appl.ap1-probe'` | — | 0 | 无探针行 |
| `tenant_config` | 0 | 0 | 仍空表 |

> 唯一写入是迁移 runner 的预期写：`schema_migrations` 新增 v64 一行（69→70）。
> 窗口末独立复核（`06:05Z`，`post-window-recheck.txt`）：healthz 200、镜像仍为 `48684e18…`、`.env.prod` 仍 `044eb636…`/46、`MARKET_*`=0、计数 `19,33,0,70,1518`。

### 6.6 A 真人 SSO 补证（2026-12-03）

2026-12-03T01:43:12Z，黄国庆 `00001509` 本人完成企业微信 SSO 后，对同 6 个入口各发送一次 `POST {}`（无 `Idempotency-Key`），**6/6 `403 FEATURE_DISABLED`**。独立只读复核：

- `market_grant` 19→**19**、`market_listing` 17→**17**、`approvals` 33→**33**、`approval_decisions` 34→**34**、`tenant_config` 0→**0**；`agr.ap1-probe`/`appl.ap1-probe` **0** 行；
- `authz_log` 1518→**1520**：新增 2 行均为 `node.node.win.1` `dsh.resource.attest`（`12:34Z`/`22:34Z`），与探针无关；探针时点后 `authz_log` **0** 行；
- 审计新增为 `authorization_decisions` 的 shadow 决策审计（**业务表零写入**，非业务数据）：归档轮次 7 条（6 个入口 + 1 次 `/auth/me`，`subject=00001509`、`tenant-a`、`DENY/NO_MATCHING_POLICY`）；同一 SSO 窗口合计 **14 条 human DENY**（归档 7 + `01:41` 轮 7），另有节点 `mkt.session.read` 背景 DENY 行；B 夹具 **32 条**（详见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) §4.3）；
- 一次性 `ap1/` 页面与工具已删除，4 个 URL 仅回退 `index.html`（491 B）。

完整证据、requestId 对照与删除核验见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)。

---

## 7. B1 备份 + R2 隔离恢复演练

| 项 | 实测 |
|---|---|
| B1 目录 | `/opt/eaagp/backups/ap1-b1-20261202T055745Z`（`cocomao:cocomao 700`；文件 600） |
| B1 dump | `mfg_governance.post-ap1.dump`，`-Fc`，**9,686,971 B**，magic `PGDMP` |
| B1 sha256 | `50109b21a52f9111586a61a9dcd5049e332820cf38658e363752e2948982bdb3` |
| R2 目标 | 一次性 `postgres:16` 容器（`ap1-restore-drill-20261202T055745Z`，无端口、trust 本地认证） |
| R2 恢复 | `pg_restore --no-owner --no-privileges` **rc=0**；restore 日志 **0 warning / 0 error** |
| R2 校验 | migrations **70**、v64 **1**、`tenant_config` **存在/0 行**、tenants 2、approvals 33、market_grant 19、market_session 72 |
| 清理 | 演练容器已删除（`r2_drill_removed=yes`） |
| R2 边界 | **未以生产库为恢复目标**；未改生产数据 |

---

## 8. 偏差、发现与处置

### 8.1 G1-B/G1-OL/D1-3-OBS 不在本候选内（预期）

`92f05d7` 为干净候选，**有意丢弃** G1-B/G1-OL/D1-3-OBS（`audience-registry.ts` 等已删除）。因此：

- AP1-08（G1-B artifact/启动断言）**N/A**；镜像内 `audience-registry.js` **不存在**已作为候选一致性证据记录；
- 验证脚本对应两项以 `SKIP` 记录（计入 `WARN=2`，不计 `FAIL`）；
- 受众注册表相关 RIT 兼容性风险不适用于本候选。

### 8.2 验证脚本缺陷（首轮 `RESULT=FAIL` 的原因）

`deploy/ap1-verify-gf2.sh` 的 `probe_403` 第 4 个参数是 **`details` grep 字符串**，但脚本对 5 个 G-F1 路由传入了 `'{}'`。G-F1 的 403 响应**没有 `details` 字段**，因此 `grep '{}'` 必然失败，产生 5 个**假 FAIL**。

- **首轮原始脚本**（未修改）：`PASS=35 WARN=2 FAIL=5 RESULT=FAIL`，证据保留于 `verify-run1-script-bug.log`；
- **处置**：在候选专用副本 `/opt/eaagp/deploy/ap1-verify-gf2-92f05d7.sh`（sha256 `7b11232c6adea400052c03022699ddff72d842948aaa98cebeaf1750a89b63d7`）中：
  1. G-F1 调用不再传 `'{}'`（G-F1 契约 = 403 + `FEATURE_DISABLED`，无 `details`）；
  2. G1-B 两项改为 `SKIP`（候选已丢弃，见 §8.1）；
- **复跑**：`PASS=40 WARN=2 FAIL=0 RESULT=PASS`（`verify.log`）。
- **建议**：上游 `deploy/ap1-verify-gf2.sh` 修正 G-F1 的 details 参数（G-F2 仍保留 `gate`/`operation` 校验）。

### 8.3 首次 sudo 调用未生效（无副作用）

首轮以 `sudo -S bash /tmp/deploy-p1.sh` 运行时，sudo `env_reset` 丢弃了 `STAMP`/`EXPECTED_ARCHIVE_SHA`，脚本在**参数校验处**退出，**未做任何变更**（未切换源、未构建、未重建容器）。改为 root wrapper 固定参数后重跑成功。

### 8.4 其他记录

- 生产镜像 digest 与本地构建 digest 不同（预期，主机重建）；
- 镜像无 OCI revision label（历史缺口，未在本窗口修改 Dockerfile）；
- `deploy-output.log` 为第二轮部署完整输出；首轮错误输出已被同一日志覆盖，但事实记录于本节。

---

## 9. 回滚就绪与残余风险

| 项 | 状态 |
|---|---|
| 回滚镜像 | `deploy-governance:pre-ap1` = `sha256:1e01f243…`（已打 tag） |
| 旧源码 | `/opt/eaagp/governance.bak-ap1-20261202T055745Z` |
| 回滚命令（未执行） | `docker tag deploy-governance:pre-ap1 deploy-governance:latest` → `docker compose ... up -d --no-deps --no-build --force-recreate governance` |
| 是否触发 | **否**（无停止点命中） |
| v64 表处置 | 保留；**不得**为“回到 69 条”而 `DROP TABLE`/改 `schema_migrations` |
| 回滚残余 | 旧镜像 `isMarketGrantEnabled()` 空值→`true`，G-F1/G-F2 保护消失（fail-open）；回滚后如需继续冻结须另行授权改 env（本窗口禁止） |

---

## 10. AP-1 验收对照

| ID | 检查 | 结果 |
|---|---|---|
| AP1-01 | 容器 running / restarts 0 | PASS |
| AP1-02 | healthz 200 ×3 | PASS |
| AP1-03 | 迁移日志 `applied=1 skipped=69 total=70` | PASS |
| AP1-04 | 70 条迁移；v64 恰 1 行 | PASS |
| AP1-05 | 7 列 / PK / FK / index | PASS |
| AP1-06 | `tenant_config` 0 行 | PASS |
| AP1-07 | G-F2 gate 文案 + `tenant-config.js` | PASS |
| AP1-08 | G1-B artifact / 启动断言 | **N/A**（候选 92f05d7 已丢弃 G1-B；absence 已验证） |
| AP1-09 | `MARKET_*`=0；`RUNTIME_IDENTITY_MODE` unset | PASS |
| AP1-10 | `.env.prod` `044eb636…`/46；compose `e9bb19f5…` | PASS |
| AP1-11 | 镜像非旧 digest 且等于构建记录 | PASS |
| AP1-12 | G-F1 五写 403 `FEATURE_DISABLED` | PASS（A 真人 SSO 2026-12-03；B 夹具亦 PASS） |
| AP1-13 | G-F2 submit 403 + gate/operation | PASS（B 夹具验证 403 + `details`；A 真人 SSO 2026-12-03 验证 403 + code，页面报告未单独导出 `details`） |
| AP1-14 | 读路径不被写 gate 拦截 | PASS |
| AP1-15 | 无写入 | PASS |
| AP1-16 | B1 + R2 | PASS |

> **AP-1 部署/迁移/探针/备份恢复：PASS（AP1-08 N/A）。** A 真人 SSO 已于 2026-12-03 补证 PASS（6/6 403、业务表零写入，见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)）；本窗口的 B 为 TEST FIXTURE，仅作回归证据。两份证据共同支持 G-F1/G-F2 的“已部署 + 真实主体 403”口径，但仍不等同生产准入或 QA/SEC 对本次 A 的独立复核。

---

## 11. 明确 NOT RUN / 未改变

- AP-2（写 `tenant-a` 覆盖行）、B2/B3：**NOT RUN**；
- C1 `RUNTIME_IDENTITY_MODE=enforce`：**NOT RUN**；
- 开启任何 `MARKET_*` / `KNOWLEDGE_RELEVANCE_*` / legacy write guard：**NOT RUN**；
- 修改 `.env.prod` / compose / 容器 env / Secret：**NOT RUN**；
- `DROP TABLE` / 手工改 `schema_migrations`：**NOT RUN**；
- 真实 SSO 登录：本窗口 **NOT RUN**；2026-12-03 补证 **PASS**（见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)）；真实四眼投票仍 **NOT RUN**；
- 镜像 push / 离线镜像：**NOT RUN**；
- 全量 `npm test`：**NOT RUN**（本窗口仅部署与只读验证）。

---

## 12. 证据清单

服务器：`/opt/eaagp/evidence/ap-1-window/20261202T055745Z/`

A 真人 SSO 补证（2026-12-03）服务器证据：`/opt/eaagp/evidence/ap1-real-sso-20261203/`（root:root，700/600；`governance-probe-window.log`、`probe-requests.txt`、`authorization-decisions.txt`、`db-counts.txt`、`env-healthz.txt`、`pre-delete.txt`、`post-delete.txt`；sha256 见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) §8.1）。

| 文件 | 内容 |
|---|---|
| `preflight.txt` | 部署前只读基线 |
| `archive.txt` / `source.txt` | 归档 sha/大小、源备份、源码校验 |
| `build.log` / `up.log` | 构建与容器重建 |
| `artifacts.txt` | 镜像产物预检（`ARTIFACTS_OK`） |
| `image.txt` / `old-image.txt` | 旧/新镜像 ID |
| `post-state.txt` / `final-state.txt` | 部署后与最终状态 |
| `migrate-lines.txt` / `container.log` | 迁移与启动日志 |
| `probe-auth.txt` | A=NOT RUN、B=TEST FIXTURE（不含 token） |
| `probe-responses.txt` | 六路由 403 + requestId + 响应体 |
| `probe-responses-run1.txt` | 首轮探针响应（保留） |
| `verify.log` | 第二轮验证 `RESULT=PASS`（40/0/2） |
| `verify-run1-script-bug.log` | 首轮原始脚本 `RESULT=FAIL`（脚本缺陷证据） |
| `b1-r2.txt` / `b1-r2-output.log` / `r2-restore.log` | B1 与 R2 |
| `deploy-output.log` | 部署完整输出 |
| `post-window-recheck.txt` | 窗口末独立复核（镜像/env/MARKET/计数） |
| `evidence-inventory.txt` | 本目录文件与 sha256 |

关键 sha256（目录内 `sha256sum *` 全量见 `evidence-inventory.txt`）：

- `archive.txt` `516cbf79644aa186a5e285ea4b7f91a57b2495398ed34abe97979ad9a6a0ae70`
- `verify.log` `da82b28c7588c606a3b95331eeb2191726d278b489e96cd87e2b2a0ad9441c53`
- `probe-responses.txt` `b2eeb769f6af1c3858e492024b67bb4ccf45e8df526d9f5c706d6b8c30a16942`
- `b1-r2.txt` `29ca2de749df312b136a54e0e04de398245553302f228680483d7ecde2760fb1`
- `final-state.txt` `0f7b65f7163acd7e7be66a260780ae33cc85828391881e0e0a05a86f0ba57b28`

---

## 13. 窗口结束声明

AP-1 已完成并 **STOP**。未执行 AP-2、C1、未开启任何 gate/env、未改 `.env.prod`/compose、未 DROP 表、未做迁移以外变更。后续（真人 SSO 补证、AP-2、C1、G-F1/G-F2 关闭）需另行授权。

> 2026-12-03 补记：A 真人 SSO 补证已在独立窗口完成（`00001509`，6/6 403，业务表零写入；一次性工具已删除），窗口停止点与 AP-2/C1 边界不变；见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)。

---

## 14. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：AP-1 执行完成（候选 `92f05d7`）；部署/迁移/G-F1 五写 403/G-F2 submit 403/B1+R2 PASS；A=NOT RUN、B=TEST FIXTURE；记录验证脚本缺陷与修复复跑；窗口 STOP |
| 2026-12-03 | A 真人 SSO 补证 PASS：`00001509` 本人 SSO、6/6 `403 FEATURE_DISABLED`、业务表零写入；`authz_log` +2 为节点 attest、`authorization_decisions` +7 为 shadow 审计；一次性工具删除并验证 SPA 回退。详见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) |

## 15. 基线固定（tag）

| 项 | 值 |
|---|---|
| annotated tag | `ap1-92f05d7`（本地 + `origin`；tag 对象 `b66555cc…`，peeled `92f05d7`） |
| 提交 | `92f05d7`（`ap1-clean`） |
| `governance/` tree | `6e359d28de89775e3307791ad6f8f39d528c11db` |
| 生产镜像 | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| 迁移 | v64 `tenant_config` → `schema_migrations` **70** |
| 证据 | 本文件（`docs/ops/ap-1-deployment-evidence.md`） |
| 合并 | 文档已合入 `feat/eaagp001-ontology-skill`（`faefb02`）；记录见 [`eaagp001-merge-20261202.md`](./eaagp001-merge-20261202.md) |

> tag 只固定“提交 ↔ 生产镜像 ↔ 迁移 70 ↔ 证据”映射，不改变 A（真人 SSO）`NOT RUN` 与 G-F1 `OPEN` 的结论（2026-12-02 时点），也不构成再次部署授权。2026-12-03 起 A 已补证 PASS、G-F1/G-F2 已 CLOSED，见 §14 变更记录 2026-12-03 行。
