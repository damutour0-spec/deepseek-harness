# P1-8a：Legacy Approval 迁移 Runbook（`/approvals*` → `/api/v1/approvals/legacy*`）

- 状态：**DRAFT（代码与本地测试已交付；生产未部署、开关未切换）**
- 日期：2026-11-25
- 适用：governance 服务（`deploy` 目录下的 `governance` 容器）、移动审批调用方、控制台
- 接口契约：[`../contracts/phase2-p1-legacy-approval-api.md`](../contracts/phase2-p1-legacy-approval-api.md)
- 关联：`docs/ops/p0-7-deploy-runbook.md` §11（Caddy `/approvals*` 路由）、`docs/contracts/phase2-p1-mkt-sec-run.md`

> **一句话**：先把调用方从 `/approvals*` 迁到 `/api/v1/approvals/legacy*`（按日志验证无遗漏），
> 再把 `LEGACY_WRITE_GUARD_MODE` 由 `warn` 切到 `enforce`，legacy 写口即返回
> `410 LEGACY_APPROVAL_WRITE_DISABLED`。**数据不迁移、不删行**（同一张 `approval` 表）。

## 1. 影响面与前置事实

| 项 | 事实 |
|---|---|
| 数据 | 新旧 API **同一张 `approval` 表**；迁移期间两侧读写互见；迁移完成也不删除历史行 |
| legacy 写口 | `POST /approvals`、`POST /approvals/:id/decide` |
| legacy 读口 | `GET /approvals?status=`（**enforce 不禁读**） |
| 新写入口 | `POST /api/v1/approvals/legacy`、`POST /api/v1/approvals/legacy/:id/{decide|approve|reject}` |
| 新读入口 | `GET /api/v1/approvals/legacy[?status=&limit=]`、`GET /api/v1/approvals/legacy/:id` |
| 开关 | `LEGACY_WRITE_GUARD_MODE`：`off` / `warn`（默认）/ `enforce`；非法值回退 `warn` |
| 租户开关 | `LEGACY_APPROVAL_TENANT_ID`：整表绑定租户，默认 `default`。**切换前必须确认生产实际值**（见 §1.1） |
| ERP 写门 | `integrations/erp-write.ts` 按 `approval.id` join，本迁移**不改**其判定；审批单对写门仍兼容 |

### 1.1 切换前必须确认（否则会全量 403）

1. 生产 `LEGACY_APPROVAL_TENANT_ID` 的值与移动端用户实际所属租户一致：

```bash
# 容器内（路径以现场为准）
docker exec -it deploy-governance-1 sh -lc 'echo "mode=${LEGACY_WRITE_GUARD_MODE:-<unset>} tenant=${LEGACY_APPROVAL_TENANT_ID:-<unset:default>}"'
```

2. 审批人角色：新 API 决策要求 `admin` / `tenant-admin` / `tenant-gateway-admin`；
   可用 `SELECT user_id, role FROM role_assignment WHERE role IN ('admin','tenant-admin','tenant-gateway-admin') LIMIT 20;` 核对。
3. 若生产 `AUTH_DISABLED=true`（**禁止**，仅开发），租户校验被跳过——不要把该状态当验收结论。

## 2. 迁移步骤

### 步骤 0：基线证据（切换前）

```bash
BASE=https://eaagp.lcetron.com:4433
read -r -s -p 'JWT: ' TOKEN; echo

# 新 API 可达（只读，最小副作用）
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/approvals/legacy?limit=5" | head -c 1000
# legacy 读口仍可用且带弃用头
curl -sk -D - -o /dev/null -H "Authorization: Bearer $TOKEN" "$BASE/approvals?status=pending" \
  | grep -iE '^(HTTP/|deprecation|warning|link)'
#   期望：200 + Deprecation: true + Warning: 299 ... + Link: ... rel="successor-version"
```

记录：时间、`mode`/`tenant` 实际值、上述响应码。

### 步骤 1：观察 warn 期的调用方（不切换）

`warn`（默认）下 legacy 写口放行，但会打两类日志，作为「还有谁在用」的清单：

| 日志 event | 含义 | 处理 |
|---|---|---|
| `legacy_approval_api_deprecated` | legacy 读或写被调用 | 按 `path`/`host`/客户端定位 |
| `legacy_approval_write_hit` | legacy **写**被调用（含 `mode`/`replacement`） | **迁移完成前不得切 enforce** |
| `legacy_approval_decider_missing` | legacy 决策未带 `decidedBy` | 该单会被 ERP 写门拒绝；通知调用方补 `decidedBy` |
| `legacy_approval_client_decided_by_ignored` | 新 API 请求体里带了与身份不符的 `decidedBy` | 客户端应停止自报决策人 |

```bash
# 现场示例（容器名/路径以实际为准）
docker logs --since 24h deploy-governance-1 2>&1 | grep -o 'legacy_approval_[a-z_]*' | sort | uniq -c
docker logs --since 24h deploy-governance-1 2>&1 | grep 'legacy_approval_write_hit' | tail -20
```

判定：`legacy_approval_write_hit` 连续 **24h 为 0**（或剩余调用方均已确认不可迁移并书面接受 410）才进入步骤 2。

### 步骤 2：调用方切换到新 API

```bash
BASE=https://eaagp.lcetron.com:4433
# 创建
curl -sk -X POST "$BASE/api/v1/approvals/legacy" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"requester":"<工号>","tool":"erp.update_work_order_status","reason":"<工单/变更号>"}'

# 审批（第二人；decision 人取 JWT 身份，不要传 decidedBy）
curl -sk -X POST "$BASE/api/v1/approvals/legacy/<id>/approve" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}'
```

迁移对照（请求体/响应差异）：

| legacy | 新 API | 差异 |
|---|---|---|
| `POST /approvals` | `POST /api/v1/approvals/legacy` | 响应为 camelCase 投影（`id/requester/tool/reason/status/decidedBy/createdAt/decidedAt/tenantId`） |
| `GET /approvals?status=` | `GET /api/v1/approvals/legacy?status=&limit=` | 返回 `{items,total,tenantId}`；`limit` 上限 200 |
| `POST /approvals/:id/decide` `{decision,decidedBy}` | `POST /api/v1/approvals/legacy/:id/{decide\|approve\|reject}` | `decidedBy` 不再接受（取 JWT 身份）；自审 403 |
| — | `GET /api/v1/approvals/legacy/:id` | 新增详情 |

错误码见契约 §7；常见：`TENANT_ACCESS_DENIED`（租户不匹配）、`ACTION_DENIED`（无审批角色）、
`APPROVAL_SOD_VIOLATION`（自审/创建人自审）、`APPROVAL_STATE_INVALID`（重复决策）。

### 步骤 3：切换 enforce（legacy 写停用）

1. 在部署环境变量中设置（**灰度/生产都先备份当前值**）：

```bash
# deploy/.env（或等价 SecretRef）中追加/修改
LEGACY_WRITE_GUARD_MODE=enforce
# 未显式设置过 LEGACY_APPROVAL_TENANT_ID 时，先按 §1.1 确认是否为 default
```

2. 重建/重启 governance（配置来自环境变量，必须让进程重启）：

```bash
cd /opt/eaagp/deploy            # 路径以现场为准
sudo docker compose -f docker-compose.prod.yml up -d --force-recreate governance
sleep 3
sudo docker logs --since 2m deploy-governance-1 2>&1 | tail -20
```

3. 验证（**只读 + 一个受控写探针**；不要在业务高峰做写入探针）：

```bash
BASE=https://eaagp.lcetron.com:4433
read -r -s -p 'JWT: ' TOKEN; echo

# 3.1 legacy 写 → 410 专用码（handler 不执行、不落库）
curl -sk -o - -w '\n%{http_code}\n' -X POST "$BASE/approvals" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"requester":"probe","tool":"erp.update_work_order_status"}'
#   期望 410，body.error.code = LEGACY_APPROVAL_WRITE_DISABLED，
#   body.error.family = approvals，body.error.replacement = /api/v1/approvals/legacy

# 3.2 legacy 读 → 200（只禁写）
curl -sk -o /dev/null -w 'GET /approvals = %{http_code}\n' -H "Authorization: Bearer $TOKEN" "$BASE/approvals?status=pending"

# 3.3 新 API 写 → 200（不受开关影响）
curl -sk -X POST "$BASE/api/v1/approvals/legacy" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"requester":"probe","tool":"erp.update_work_order_status","reason":"P1-8a enforce probe"}'

# 3.4 未认证 legacy 写 → 401（认证先于 410；不因 enforce 改变认证语义）
curl -sk -o /dev/null -w 'POST /approvals unauth = %{http_code}\n' \
  -X POST "$BASE/approvals" -H 'content-type: application/json' -d '{}'
```

4. 数据侧核对（不删不改）：

```bash
# enforce 后不应出现新的 legacy 写；approval 表行数与时间戳可作为证据
docker exec -i deploy-postgres-1 psql -U mfg -d mfg -c \
  "SELECT count(*) AS total, max(created_at) AS latest_created FROM approval;"
docker exec -i deploy-postgres-1 psql -U mfg -d mfg -c \
  "SELECT resource, action, allowed, when_ts FROM authz_log
     WHERE action IN ('sec.approval.request','sec.approval.decide')
       AND data_scope LIKE '%\"source\":\"LEGACY\"%' ORDER BY id DESC LIMIT 10;"
```

记录：切换时间、`mode`/`tenant`、3.1～3.4 实测码、`approval` 计数、日志摘录。

### 步骤 4：Caddy / 公网口（可选，独立决定）

`/approvals*` 的 Caddy 路由（`p0-7-deploy-runbook.md` §11）与开关**正交**：enforce 后 legacy 写是 410，
是否继续对公网暴露 `/approvals*` 由 Manager/Human 决定（可只保留内网/控制台）。本 runbook 不改 Caddyfile。

## 3. 回滚

> 回滚只回**开关/代码**，不回**数据**：`approval` 行不删不改，审计行是追加证据，不清理。

### 3.1 最快回滚（推荐）：enforce → warn

```bash
# 1) 备份当前值，便于再次前进
cp -a .env ".env.bak-$(date +%Y%m%d-%H%M%S)"

# 2) 改回 warn（或 off：off 完全不参与、不告警）
sed -i 's/^LEGACY_WRITE_GUARD_MODE=.*/LEGACY_WRITE_GUARD_MODE=warn/' .env

# 3) 必须重启 governance 才生效
sudo docker compose -f docker-compose.prod.yml up -d --force-recreate governance
sleep 3

# 4) 验证 legacy 写恢复（仍带弃用头）
BASE=https://eaagp.lcetron.com:4433
read -r -s -p 'JWT: ' TOKEN; echo
curl -sk -D - -o /dev/null -w '\n%{http_code}\n' -X POST "$BASE/approvals" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"requester":"probe","tool":"erp.update_work_order_status","reason":"rollback probe"}'
#   期望 200（warn）或 410（若仍是 enforce → 回滚未生效，检查容器环境变量）
```

### 3.2 代码级回滚

| 项 | 回滚方式 | 影响 |
|---|---|---|
| legacy 写 410 | `LEGACY_WRITE_GUARD_MODE=warn`（无需回代码） | 立即可写；仍带弃用头/日志 |
| 新 API 异常 | 回退本卡 commit `-- governance/src/approvals*.ts governance/src/route-security.ts` | 新 API 消失 → 调用方需回 legacy（若已 enforce 会 410，需同时回 warn） |
| 租户校验导致 403 | 修正 `LEGACY_APPROVAL_TENANT_ID` 为实际租户（**不要**改成关闭校验的代码） | 恢复访问 |
| 审计不落库 | 检查 `authz_log` 表/权限；新 API 会 503（fail-closed），legacy 仍 best-effort | 新 API 暂不可用，legacy 可写 |
| ERP 写门 | 不需回滚（本卡未改写门） | — |

回滚后记录：时间、操作人、备份文件名、回滚原因、3.1 实测码；**备份不删除**，待下次变更覆盖后清理。

## 4. 验收与 NOT RUN

**本卡已执行（仓库内，未部署）**：

- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（类型）；
- `node --import tsx --test test/p1-8a-legacy-approvals.test.mjs`（真实 embedded PostgreSQL）：
  新 API 全链路、双写一致、租户、角色、SoD（申请人/创建人）、客户端 decidedBy 忽略、审计、
  enforce 410 + 读口/新 API 不受影响、warn 放行与弃用头、ERP 写门兼容、SEC v2 共存；
- 回归：`route-security-registry` / `route-pep` / `route-security-high-risk` /
  `route-security-tenant-scope` / `sec-approvals-boundary` / `p07-erp-write-approval-idempotency`
  （结果见交付报告；未跑到的项按 NOT RUN 标注）。

**NOT RUN（需部署方执行）**：

- 生产 `.env` 的 `LEGACY_WRITE_GUARD_MODE` / `LEGACY_APPROVAL_TENANT_ID` 读取与切换；
- 容器重建、`docker logs` 观察、410/401/200 的生产实测；
- Caddy 层 `/approvals*` 策略调整；
- 真实移动端/控制台客户端的迁移联调（本卡只有仓库内 inject 测试）。

**不允许**把本卡的本地测试夹具、embedded PostgreSQL 或模拟身份当作生产验收结论。

## 5. 附录：判定速查

| 现象 | 最可能原因 | 处理 |
|---|---|---|
| 全部 403 `TENANT_ACCESS_DENIED` | `LEGACY_APPROVAL_TENANT_ID` 与用户租户不一致 | §1.1 核对后修正 env；不要改代码关闭校验 |
| 403 `ACTION_DENIED` | 调用者无 `admin`/`tenant-admin`/`tenant-gateway-admin` | 走角色授予（`POST /roles/assign`，需平台管理员+审批） |
| 403 `APPROVAL_SOD_VIOLATION` | 决策人 = 申请人或创建人 | 换第二人审批；这是预期行为 |
| 409 `APPROVAL_STATE_INVALID` | 重复决策/并发 | 刷新详情后停止重复提交 |
| 410 `LEGACY_APPROVAL_WRITE_DISABLED` | 已切 enforce | 调用方改 `/api/v1/approvals/legacy*`，或临时回 warn |
| 410 `LEGACY_WRITE_DISABLED` | 命中了**通用** legacy guard（非 approvals 专用） | 确认请求路径；approvals 写口应返回专用码，若返回通用码说明路由级 onRequest 未生效，检查部署版本 |
| 503 `AUTHZ_AUDIT_UNAVAILABLE` | `authz_log` 不可写 | 修审计存储；新 API fail-closed 属预期 |
