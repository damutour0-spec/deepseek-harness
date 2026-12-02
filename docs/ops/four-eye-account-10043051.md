# 四眼第三审批人账号变更：00001481（旧）→ 10043051（新）

- 日期：2026-12-02 09:41–09:57 CST（01:41–01:57Z）
- 执行：EAAGP 执行 Agent
- 授权：**Human（2026-12-02）——四眼第三审批人账号由 `00001481`（曾宇）改为 `10043051`（郑茂）；其他参数不变。**
- 环境：治理面 `10.0.6.185`；`deploy-governance-1`（image `sha256:1e01f243…`）、`deploy-postgres-1`（PostgreSQL，`mfg_governance`）
- 仓库基线：`8ee7a39`（`feat/eaagp001-ontology-skill`）
- 结论：**新账号 `10043051` 已在 DB 建立（active、tenant-a 默认、两个审批角色、无 admin）；旧账号 `00001481` 已置 `left` 并撤销两个审批角色（users 行、租户成员、审计历史保留）；上游企业微信 `10043051` 存在且 active、部门在应用可见范围；未创建审批、未投票。**
- 边界：未改 `.env.prod` / gate / enforce；未改代码/镜像；未删除任何审批、决策或审计；未代替真人登录或投票。

## 1. 结论摘要

| 项 | 结果 | 证据 |
|---|---|---|
| 执行前 `10043051` 是否已有身份 | **否**（users / user_tenants / role_assignment / approval_decisions 均 0 行） | §3 执行前快照 |
| `users(10043051)` | **已创建**：`10043051 / 郑茂 / dept=778 / active` | §4 执行后状态 |
| `user_tenants(10043051)` | **已创建**：`tenant-a`，`is_default=true` | §4 |
| `role_assignment(10043051)` | **已创建**：`mkt-listing-reviewer`、`mkt-grant-approver`，均 `tenant-a` | §4 |
| 是否授予 `admin` | **否**（0 行） | §4 |
| `00001481` 处置 | `status='left'`（数据模型的非 active 态）；两个审批角色已删除；`users` 行与 `user_tenants` 保留；历史审计保留 | §4、§5 |
| `00001481` 是否仍有审批能力 | **否**：认证投影 `roles=[]`，`status=left` 会被登录钩子拒绝 | §4 |
| 上游企业微信 `10043051` | **存在且 active**：`userid=10043051`、`name=郑茂`、`status=1`、`enable=1`、`department=[778]`；部门链命中应用可见部门 `192` | §6 |
| 是否新增审批 / 投票 | **0**：`approvals=31`、`approval_decisions=30`、`PENDING=1` 均与执行前一致；两目标账号决策行 0 | §5 |
| 遗留审批 `apr.mx41brqz…` | **已过期（TTL）**：`expires_at=2026-12-02T01:45:20.696Z`（09:45:20 CST），检查时已超期 4m58s；**DB 行仍为 `PENDING`**（未跑 sweep），读投影按 EXPIRED 处理 | §7 |
| 实际 SSO 登录 / 真实投票 | **NOT RUN**（必须由郑茂本人完成；本卡未代登、未造 token） | §9 |

## 2. 变更前后（关键差异）

| 项 | 变更前 | 变更后 |
|---|---|---|
| `users` 行数 | 3（全部 active） | 4（3 active + 1 left） |
| 第三审批人 | `00001481 / 曾宇 / 3515 / active` | `10043051 / 郑茂 / 778 / active` |
| 旧账号 | active，2 个审批角色 | `left`，0 个审批角色（users 行保留） |
| 新账号租户/角色 | 不存在 | `tenant-a` default；`mkt-listing-reviewer` + `mkt-grant-approver`；无 admin |
| 审批 / 决策 / PENDING | 31 / 30 / 1 | 31 / 30 / 1（未变） |
| `authz_log` | 1497 行 | 1499 行（新增 id 1498、1499） |

> 说明：`users.status` 的数据模型只使用 `active` / `left`（见 `governance/src/auth.ts`：上游 `status!=1` → `left`；`/auth/revoke` → `left`）。本卡按数据模型把“inactive”落为 `left`，未自造新状态值。

## 3. 执行前只读基线（2026-12-02T01:49:42.663607Z / 09:49:42 CST）

```text
users: 00001481 曾宇 3515 active / 00001509 黄国庆 active / 00002018 刘国良 active
10043051: users / user_tenants / role_assignment / approval_decisions 均 0 行
00001481: user_tenants = tenant-a, is_default=true
00001481: role_assignment = mkt-grant-approver, mkt-listing-reviewer（tenant-a）
decisions_00001481 = 0    decisions_10043051 = 0
approvals_total=31  decisions_total=30  approvals_pending=1
legacy: apr.mx41brqz.6d4616746a5343db / market-listing-review / PENDING / requester=00002018 / 1 of 2
        expires_at=2026-12-02T01:45:20.696Z（09:45:20 CST）→ 检查时 expired=true，超期 4m58s
```

执行前状态未被修改；以上仅为 `SELECT` 只读查询。

## 4. 执行的 SQL 与精确哈希

- 仓库文件：[`deploy/four-eye-provision-10043051.sql`](../../deploy/four-eye-provision-10043051.sql)
- 文件 SHA-256：`3262d8c02fbb734c990bf763c752ca4d9c2f72bd3657be287dcee8fb87c6ccec`
- 服务器执行拷贝：`/tmp/four-eye-provision-10043051.sql`（`sha256sum` 与仓库文件一致）
- 事务性：单文件 `BEGIN; … COMMIT;`，`SET LOCAL statement_timeout='15s'`；任一步失败整体回滚。

执行命令（治理面宿主机）：

```bash
sha256sum /tmp/four-eye-provision-10043051.sql
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance \
  -v ON_ERROR_STOP=1 -v sql_sha=3262d8c02fbb734c990bf763c752ca4d9c2f72bd3657be287dcee8fb87c6ccec \
  -f - < /tmp/four-eye-provision-10043051.sql
```

执行结果（同一事务，2026-12-02T01:50:04Z）：

```text
BEGIN
SET
INSERT 0 1     -- users 10043051
UPDATE 0       -- 无其它 default tenant 需要清理
INSERT 0 1     -- user_tenants 10043051 / tenant-a / true
INSERT 0 2     -- role_assignment 10043051（两个角色）
UPDATE 1       -- users 00001481 → left
DELETE 2       -- role_assignment 00001481（两个角色）
INSERT 0 1     -- authz_log sec.identity.provision
INSERT 0 1     -- authz_log sec.identity.reassign
COMMIT
```

SQL 要点：

1. 新账号字段来自 **2026-12-02 企业微信只读 `user/get`**（`郑茂` / `778`），没有沿用旧账号的姓名/部门，避免把 `曾宇/3515` 错挂到 `10043051`。
2. `user_tenants` 先清理该用户其它 `is_default`，再写 `tenant-a/is_default=true`；满足 `idx_user_tenants_default`。
3. `role_assignment` 只写两个审批角色（`tenant-a`），**不写 `admin`**。
4. 旧账号只做 `status='left'` + 删除两个审批角色；`users`/`user_tenants` 行保留，审批/决策/审计不删除。
5. 审计写 `authz_log`（actor=`ops.eaagp-exec-agent`），不使用 `00001481`/`10043051`/其他真人作为 actor。

> 历史文件 [`deploy/four-eye-provision-00001481.sql`](../../deploy/four-eye-provision-00001481.sql) 保持逐字节不变（sha `8e94b567…`），它是 2026-12-01 身份供给的**历史证据**，不在本卡改写；`00001481` 自本卡起为**旧账号**。

## 5. 执行后权威状态（2026-12-02T01:50:19.627086Z / 09:50:19 CST）

```text
    id    |  name  | dept | status |           synced_at
----------+--------+------+--------+-------------------------------
 00001481 | 曾宇   | 3515 | left   | 2026-12-02 01:50:04.353843+00
 00001509 | 黄国庆 |      | active | 2026-11-18 06:11:27.624876+00
 00002018 | 刘国良 |      | active | 2026-11-30 01:33:30.967523+00
 10043051 | 郑茂   | 778  | active | 2026-12-02 01:50:04.353843+00

 user_id  | tenant_id | is_default
----------+-----------+------------
 00001481 | tenant-a  | t            -- 成员保留（可追溯）；角色已删
 10043051 | tenant-a  | t

 user_id  |         role         | tenant_id
----------+----------------------+-----------
 10043051 | mkt-grant-approver   | tenant-a
 10043051 | mkt-listing-reviewer | tenant-a

admin_rows(00001481,10043051) = 0
auth_projection:
 00001481 | tenant-a | t | （空 roles）
 10043051 | tenant-a | t | mkt-grant-approver,mkt-listing-reviewer

decisions_00001481 = 0    decisions_10043051 = 0
approvals_total=31  decisions_total=30  approvals_pending=1   （与执行前一致）
```

认证钩子同口径（`global-runtime-auth.ts` / `auth.ts`：`users.status='active'` + 默认租户 + 该租户角色）：

- `10043051`：`userId=10043051`、`tenantIds=["tenant-a"]`、`defaultTenantId="tenant-a"`、`roles=["mkt-grant-approver","mkt-listing-reviewer"]`（预期值；真实 `/auth/me` 需本人 SSO 后验证，见 §9）。
- `00001481`：`status='left'` → 登录钩子拒绝；即使忽略 status，默认租户角色也为空。

### 5.1 审计行

```text
id=1498 | user_id=ops.eaagp-exec-agent | resource=user:10043051
action=sec.identity.provision | allowed=t | when_ts=2026-12-02 01:50:04.353843+00
data_scope.reason=FOUR_EYE_THIRD_APPROVER_ACCOUNT_CHANGE
data_scope.targetUserId=10043051   data_scope.replacesUserId=00001481
data_scope.tenantId=tenant-a        data_scope.adminGranted=false
data_scope.roles=["mkt-listing-reviewer","mkt-grant-approver"]
data_scope.upstream=wecom user/get 2026-12-02: name=郑茂 status=1 department=[778] (visible via 192 subtree)
data_scope.sqlSha256=3262d8c02…ccec

id=1499 | user_id=ops.eaagp-exec-agent | resource=user:00001481
action=sec.identity.reassign | allowed=t | when_ts=2026-12-02 01:50:04.353843+00
data_scope.reason=FOUR_EYE_THIRD_APPROVER_ACCOUNT_CHANGE
data_scope.statusBefore=active      data_scope.statusAfter=left
data_scope.rolesRevoked=["mkt-listing-reviewer","mkt-grant-approver"]
data_scope.replacedByUserId=10043051   data_scope.approvalDecisions=0
data_scope.tenantRetained=tenant-a (membership retained for traceability; roles revoked)
data_scope.sqlSha256=3262d8c02…ccec
```

边界：`authz_log` 是授权/运维动作日志，不是哈希链 `audit_event`；生产没有“身份供给/账号改派”写 API，也未伪造链式事件。

### 5.2 未创建审批 / 未投票

```text
approvals_total 31 → 31
approval_decisions_total 30 → 30
approvals_pending 1 → 1（仅 apr.mx41brqz…，本卡未触碰）
decisions_00001481 = 0（执行前后）
decisions_10043051 = 0
```

本卡只写 `users` / `user_tenants` / `role_assignment` / `authz_log`；未调用 `decision-nonce`/`decide`，未创建 Listing/Grant，未开 gate。

## 6. 上游企业微信只读核对（2026-12-02 09:41–09:43 CST）

在 `deploy-governance-1` 内用容器既有凭据调用只读接口；**未打印 corpsecret / access_token**。

`user/get`：

```json
{"errcode":0,"errmsg":"ok","userid":"10043051","name":"郑茂","status":1,"department":[778],"isleader":0,"enable":1}
{"errcode":0,"errmsg":"ok","userid":"00001481","name":"曾宇","status":1,"department":[3515],"isleader":0,"enable":1}
```

`agent/get`（应用 `1000149`）：

```json
{"errcode":0,"agentid":1000149,"name":"EAAGP","close":0,
 "allow_partys":{"partyid":[1,192,3578]},"allow_userinfos":{"user":[]},
 "redirect_domain":"eaagp.lcetron.com:4433"}
```

部门链（`department/list` 共 1863 个部门）：

```text
10043051: 778 → 777 信息化部 → 766 运营管理中心 → 7 总部直属 → 192 联创电子科技股份有限公司 → 1 联创电子科技股份
```

判定：

- `10043051` 上游 `status=1`（已激活）、`enable=1`（启用），不是禁用/未激活/退出。
- 部门 `778` 是应用可见部门 `192` 的子树成员；`allow_userinfos` 为空（按部门授权），因此在应用可见范围内。
- `10043051` 与 `00001509` 同部门 `778`；这不影响 SoD/四眼（审批去重按 `approver_id`，申请人/审批人不同即可）。
- `redirect_domain` 与生产 `AUTH_REDIRECT_URI` 域名一致（`eaagp.lcetron.com:4433`）。
- **`00001481` 上游仍 active**（本卡只读，未改上游）；这是 §8 残留风险的原因。

> 上游前提满足 ≠ 已登录。实际 SSO 仍需郑茂本人在企业微信客户端内完成；本卡未代登、未签发 `mfg_token`、未调用 `/auth/me`。

## 7. 遗留审批 `apr.mx41brqz…` 过期状态

检查时间：2026-12-02T01:50:19Z（09:50:19 CST）。

```text
approval:      apr.mx41brqz.6d4616746a5343db
type:          market-listing-review
requester:     00002018
progress:      1 / 2
expires_at:    2026-12-02T01:45:20.696Z（09:45:20 CST）
expired:       true（检查时已超期 00:04:58.942067）
DB status:     PENDING（未跑 sweep，未改状态）
```

结论：**已过期（EXPIRED by TTL），但 DB 行状态仍为 `PENDING`（未持久化）**。

> 09:57:17 CST 复核：`expired=t`，`overdue_by=00:11:56`；DB 行仍为 `PENDING`（仍未跑 sweep）。

读投影/决策口径（`governance/src/sec-approvals.ts` 只读核对）：

- `GET /api/v1/approvals?status=PENDING` 只返回 `status='PENDING' AND expires_at > now()`（第 979 行），因此该行**不会**出现在 PENDING 列表；
- `status=EXPIRED` 过滤包含 `status='PENDING' AND expires_at <= now()`（第 980 行），该行会以 EXPIRED 出现在该过滤下；
- 若对其 `decide`，走 `projectedStatus=EXPIRED` 的惰性路径：`UPDATE approvals SET status='EXPIRED'` 后返回 `409 APPROVAL_EXPIRED`（第 582–586 行）。

未执行过期 sweep：sweep 会改 `approvals.status` 并写审计/outbox，属独立运维动作，本卡未获授权，故只记录事实。窗口前建议仍按“禁止对 `apr.mx41brqz…` 投票”执行；它已不在 PENDING 列表，且 `canDecide=false`。

## 8. 残留风险 / 边界

1. **全量组织同步可能把 `00001481` 状态改回 active**：`POST /auth/sync` 全量模式会按企业微信 `user/get` 逐个 upsert `users.status`（`auth.ts` 第 208–224 行）；`00001481` 上游仍 active，因此下一次全量同步会把它从 `left` 改回 `active`。**但角色不会自动恢复**（同步只删除非 active 用户的角色，不新增角色），所以不会恢复审批能力。若要彻底停用，应先停上游 `00001481` 或其应用可见范围。
2. **`10043051` 的角色不会因登录改变**：登录回调只 upsert `synced_at`；角色来自 `role_assignment`。
3. **默认租户**：`10043051` 的唯一默认租户是 `tenant-a`；若被改动，认证投影 `roles` 会变空。
4. **Console 夹具/测试中的 `00001481` 字样**：`console/src/components/platform/fixture-listing.ts`、`console/scripts/validate-four-eye-ui.mjs` 等是 stub/e2e 夹具字符串，不是生产身份；本卡未改（改它需要重建/部署 Console，超出本卡授权）。真实审批的 `approver_id` 以服务端会话为准。
5. **历史文档**：`four-eye-identity-00001481-2026-12-01.md` 保留为 2026-12-01 历史证据，已加“旧账号”标注；其中 DB/上游数字是当时事实，不是当前状态。

## 9. NOT RUN / 未覆盖

1. **`10043051` 本人真实 SSO 登录**：NOT RUN；未以郑茂身份换 code、未签发/读取 `mfg_token`。
2. **真实 `/auth/me`**：NOT RUN；§5 的投影是按认证钩子口径推导的期望值。
3. **真实四眼投票 / Listing / Grant 写**：NOT RUN；0 新审批、0 新决策。
4. **受控窗口**：NOT RUN；`MARKET_*` 未开，`.env.prod`/gate 未改。
5. **过期 sweep**：NOT RUN（未授权；见 §7）。

## 10. 文档更新

| 文件 | 更新 |
|---|---|
| [`four-eye-real-acceptance-card.md`](./four-eye-real-acceptance-card.md) | 第三审批人改为 `10043051`（郑茂）；矩阵、前置、证据命名、A6 探针同步 |
| [`four-eye-sso-readiness.md`](./four-eye-sso-readiness.md) | 增加 2026-12-02 账号变更公告；当前态/登录名单/首登注意/复现命令改为 `10043051`；§3/§4 保留 2026-12-01 历史证据并标注旧账号 |
| [`four-eye-window-plan-a-2026-12-02.md`](./four-eye-window-plan-a-2026-12-02.md) | 人员名单与执行顺序改为 `10043051`；补遗留审批过期事实 |
| [`p1-four-eye-approval.md`](./p1-four-eye-approval.md) | 2026-12-01 更新段落改为 `10043051`，指向本文件 |
| [`post-p1-open-items.md`](./post-p1-open-items.md) | FOUR-EYE 条目人员/依赖改为 `10043051`，旧账号标注 |
| [`README.md`](./README.md) | 新增本文件索引；旧身份证据条目标注“旧账号” |
| [`four-eye-identity-00001481-2026-12-01.md`](./four-eye-identity-00001481-2026-12-01.md) | 顶部加“历史证据 / 旧账号”标注（正文不改写） |
| [`deploy/four-eye-provision-10043051.sql`](../../deploy/four-eye-provision-10043051.sql) | 本次实际执行 SQL（新增） |
| `deploy/four-eye-provision-00001481.sql` | **不改**（历史证据，sha `8e94b567…` 保持） |

## 11. 回滚（未执行）

如 Human 取消改派，可整体回退到 2026-12-01 状态（需另行授权）：

```sql
BEGIN;
-- 恢复旧账号审批角色与 active
UPDATE users SET status='active', synced_at=now() WHERE id='00001481';
INSERT INTO role_assignment (user_id, role, tenant_id)
VALUES ('00001481','mkt-listing-reviewer','tenant-a'),
       ('00001481','mkt-grant-approver','tenant-a')
ON CONFLICT (user_id, role) DO UPDATE SET tenant_id=EXCLUDED.tenant_id;
-- 撤销新账号审批角色（保留 users 行与审计）
DELETE FROM role_assignment
 WHERE user_id='10043051' AND role IN ('mkt-listing-reviewer','mkt-grant-approver');
UPDATE users SET status='left', synced_at=now() WHERE id='10043051';
COMMIT;
```

`users` 行、`authz_log` 1498/1499、审批/决策均不删除；回滚应另写一条 `authz_log` 说明原因。

## 12. 证据路径

治理面（`10.0.6.185`）：

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/four-eye-account-change-20261202T015004Z/` | 证据目录：执行 SQL 副本（sha 一致）、`04-precheck.sql`、`05-postcheck.sql`、`06-final-check.sql`、`post-check.log`（09:57 CST 复核）、`sha256.txt`、`README.txt` |
| `/opt/eaagp/evidence/four-eye-account-change-20261202T015004Z/four-eye-provision-10043051.sql` | 实际执行 SQL（sha `3262d8c0…`，与仓库文件一致） |

仓库（本提交）：

| 路径 | 内容 |
|---|---|
| `deploy/four-eye-provision-10043051.sql` | 实际执行 SQL（sha `3262d8c0…`） |
| `docs/ops/four-eye-account-10043051.md` | 本证据 |

## 13. 复现 / 复核命令（只读）

```bash
# 身份与角色
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT id,name,dept,status FROM users WHERE id IN ('00001481','10043051');" \
  -c "SELECT user_id,tenant_id,is_default FROM user_tenants WHERE user_id IN ('00001481','10043051');" \
  -c "SELECT user_id,role,tenant_id FROM role_assignment WHERE user_id IN ('00001481','10043051') ORDER BY user_id,role;"

# 认证投影
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT ut.user_id,ut.tenant_id,ut.is_default,coalesce(string_agg(ra.role,',' ORDER BY ra.role),'') AS roles
        FROM user_tenants ut LEFT JOIN role_assignment ra
          ON ra.user_id=ut.user_id AND ra.tenant_id=ut.tenant_id
       WHERE ut.user_id IN ('00001481','10043051') AND ut.is_default
       GROUP BY ut.user_id,ut.tenant_id,ut.is_default ORDER BY ut.user_id;"

# 审计
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT id,user_id,resource,action,allowed,when_ts FROM authz_log WHERE id IN (1498,1499);"

# 未新增审批/投票
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -tA \
  -c "SELECT count(*) FROM approvals;" -c "SELECT count(*) FROM approval_decisions;" \
  -c "SELECT count(*) FROM approval_decisions WHERE approver_id IN ('00001481','10043051');"

# 遗留审批过期
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT id,status,expires_at,(expires_at<=now()) AS expired FROM approvals WHERE id='apr.mx41brqz.6d4616746a5343db';"
```
