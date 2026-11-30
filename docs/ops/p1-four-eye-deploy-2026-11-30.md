# P1 四眼审批生产部署与只读验证（2026-11-30）

- 执行：EAAGP 执行 Agent；授权：Human（部署四眼审批代码 + 安排 G1 评审）
- 环境：`10.0.6.185`；`deploy-governance-1`（Node 22）、`deploy-postgres-1`（PostgreSQL 16，`mfg_governance`）
- 仓库基线：`2ff2b67`（含 `2218c1b` 四眼、`f84c1b4` HTTP resolve 测试）
- 时间：`2026-11-30T06:58–07:00Z`（CST 14:58–15:00）
- 范围：仅治理面源码镜像重建；**不改 `.env.prod`、不改 compose、不切 enforce、不开任何 gate、不创建审批**
- 关联：[`p1-four-eye-approval.md`](./p1-four-eye-approval.md)（实现/测试）、[`g1-runtime-resolve-bearer-gate-review.md`](./g1-runtime-resolve-bearer-gate-review.md)（G1 评审卡）、[`post-p1-execution-evidence.md`](./post-p1-execution-evidence.md) §14

## 1. 结论

| 项 | 结果 |
|---|---|
| 部署 | `docker compose up -d --build governance`，compose exit 0 |
| 备份 | `/opt/eaagp/backups/p1-four-eye-20261130T065842Z`（governance + `.env.prod` + compose，331M） |
| 镜像 | 前 `sha256:37513fe7…` → 后 `sha256:1e01f243…`（`deploy-governance:latest`） |
| 容器 | running，`RestartCount=0`，StartedAt `2026-11-30T06:59:22Z` |
| healthz | **200**（启动瞬时 502，第 2 次探测 200） |
| 迁移 | 前 **69** → 后 **69**；最新 `migration-v63-p1-knowledge-context-schema-tighten.sql`（2026-11-26）→ **无新增迁移** |
| 四眼生效 | 容器内 `SEC_APPROVAL_FOUR_EYES_COUNT=2`；grant=**2**、listing=**2**、subscribe=1 |
| 历史数据 | 现网 `approvals` 30 行全部 `required_approver_count=1`（不追溯） |
| 测试重跑 | `sec-approvals-four-eye.test.mjs` **10/10 pass** |
| 生产未改变 | `.env.prod` sha `044eb636…`、46 行；`MARKET_*` / `RUNTIME_IDENTITY_MODE` / `KNOWLEDGE_RELEVANCE_*` 未设置 |
| 真实双人四眼 | **NOT RUN**（未创建模拟审批、未代替真人） |

## 2. 部署输入与备份

| 项 | 值 |
|---|---|
| 归档 | `git archive --format=tar.gz HEAD:governance`；2,144,526 bytes、651 条目 |
| 归档 sha256 | `68c1f9579b7df62e806e788dc040aeaca909b9bf960618429c542dacb5b5f4bb`（本地/服务器一致） |
| 服务器 | `/tmp/p1-governance.tar.gz`、`/tmp/deploy-p1.sh` |
| 源码备份 | `/opt/eaagp/backups/p1-four-eye-20261130T065842Z/governance` |
| 环境备份 | 同目录 `.env.prod`（sha `044eb636…`）、`docker-compose.prod.yml` |

部署脚本流程：备份 → `tar -xzf` 到 `/tmp/gov-p1` → `cp -a` 同步到 `/opt/eaagp/governance` → compose 重建 governance（容器入口自动跑迁移）→ healthz 轮询 → 记录镜像/迁移/容器 env。

## 3. 镜像 / 容器 / 健康

```text
before imageID=sha256:37513fe7462fcaa3911a3a766ac5085b8d7a12c168ebe43fd7903cc0db632d51
after  imageID=sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490
after  created=2026-11-30T06:59:10Z started=2026-11-30T06:59:22Z restart=0 status=running
healthz=200
```

## 4. 迁移状态

```text
schema_migrations count = 69（部署前 69）
max(applied_at) = 2026-11-26 03:21:00.036248+00
latest filename = migration-v63-p1-knowledge-context-schema-tighten.sql
```

本次提交（四眼、HTTP 测试）不新增/修改 SQL 迁移；容器启动未应用新迁移。

## 5. 四眼生效（只读，未创建审批）

主机源码 `/opt/eaagp/governance/src/sec-approval-kinds.ts`：

```text
317:export const SEC_APPROVAL_FOUR_EYES_COUNT = 2;
355: market-agent-grant  … requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT
369: market-listing-review … requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT
```

容器已部署产物（导入 `/app/dist/sec-approval-kinds.js`）：

| kind | status | requiredApproverCount |
|---|---|---|
| market-agent-grant | REGISTERED | **2** |
| market-listing-review | REGISTERED | **2** |
| market-automation-subscribe | REGISTERED | 1（本期范围外） |
| market-grant-bulk-revoke | PROPOSED_NOT_REGISTERED | 2 |
| market-install | DEPRECATED | 1 |

现网 `approvals`：`required_approver_count=1` 共 30 行（历史行不追溯；新审批按 2 票）。

## 6. 测试重跑（本机，非生产验收）

```powershell
cd 'E:\work\deepseek harness\governance'
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-approvals-four-eye.test.mjs
```

结果：`tests 10 / pass 10 / fail 0`（embedded PostgreSQL 18.4，23.5s）。
日志中的 23505 `approval_decisions_approver_uq` 是唯一索引兜底用例的预期报错。
测试身份为 `u.approver.a/b`、`u.reviewer.a/b`，**不构成生产验收**。

## 7. 生产未改变（部署后 06:59:57Z 复核）

| 检查 | 结果 |
|---|---|
| `.env.prod` sha | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`（46 行） |
| `MARKET_*` | 0 条（listing gate 默认 off） |
| `RUNTIME_IDENTITY_MODE` | 未设置 |
| `RUNTIME_IDENTITY_RELEVANCE` / `KNOWLEDGE_RELEVANCE_*` | 未设置（相关性门默认 off） |
| 容器 env | 仅 `AUTH_DISABLED=false`（既有 RIT key 配置未改） |
| 写口 gate | `POST /api/v1/market/listings`（admin JWT 空 body）→ **403 `FEATURE_DISABLED`** |
| resolve 无凭据 | `POST /api/v1/runtime/resolve` → **401 `{"error":"unauthorized"}`**（全局门，先于路由；G1 仍在） |

## 8. G1 评审卡

- 文件：[`g1-runtime-resolve-bearer-gate-review.md`](./g1-runtime-resolve-bearer-gate-review.md)
- 状态 **OPEN**；责任人 **Architect + SEC**
- 本轮**未改代码**；已部署产物仍含冲突常量（`dist/index.js` `eaagp-gateway`；`dist/delivery/runtime-resolve.js` `eaagp-runtime-resolve`）

## 9. 证据路径

治理面 `/opt/eaagp/evidence/p1-four-eye-deploy/20261130T065842Z/`：

| 文件 | 内容 |
|---|---|
| `baseline.log` | 部署前镜像/容器/env sha/四眼注册表/迁移 |
| `deploy.log` | 备份、归档校验、同步、构建启动、healthz、post 状态 |
| `compose-build.log` | 完整 compose 构建日志 |
| `verify.log` | 部署后只读复核（sha/gate/四眼/迁移/写口 403/resolve 401） |

## 10. NOT RUN / 回滚

1. **真实双人四眼验收 NOT RUN**：未用两名真实生产账号完成 listing/grant 全链路审批；未创建模拟审批、未代替真人。
2. `RUNTIME_IDENTITY_MODE=enforce`：未切换（D2 另授权）。
3. 全量 `npm test` / `test:core`、浏览器 UI：未执行。
4. G1 修复：未实施（评审后授权）。
5. 回滚：恢复备份 governance → `cd /opt/eaagp/deploy && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance` → healthz 200；无迁移回退。
