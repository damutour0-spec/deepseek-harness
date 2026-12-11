# P1-6 Market Application / Subscription API

- 状态：**P1-6 实施 API 说明**（与 `docs/contracts/phase2-p1-mkt-sec-run.md` §6 对齐）
- 日期：2026-11-25
- 实现：`governance/src/market/application-api.ts`、`governance/src/market/subscription-api.ts`
- 错误包络（与 P0 MKT/SEC 一致）：`{ "error": { "code", "message", "requestId", "details?" } }`
- 列表包络：`{ "items": [...], "nextCursor": string | null }`

## 1. 通用约定

| 项 | 规则 |
|---|---|
| 认证 | 同 P0：人类身份（`req.auth.userId`）；服务/节点身份 → `403 HUMAN_ONLY`；缺身份 → `401` |
| 租户 | `body.tenantId` / `?tenantId=`；必须是调用方成员，否则 `403 AUTHZ_DENIED`；跨租户对象一律 `404`（不泄露存在性） |
| 幂等 | 所有**写** API 需要 `Idempotency-Key` 头（或 `body.idempotencyKey`）；两处不一致 → `400 IDEMPOTENCY_KEY_CONFLICT` |
| 幂等重放 | 同 key 同载荷 → 首次结果（`Idempotent-Replay: true`）；同 key 异载荷 → `409 IDEMPOTENT_CONFLICT` |
| 权限动作 | 复用已登记动作：`mkt.grant.request`（申请创建/提交/撤回）、`mkt.grant.read`（读全租户）、`mkt.grant.manage`（订阅命令/代提/投影） |
| 路由安全元数据 | 12 条路由已在 `governance/src/route-security.ts` 登记（`principal=human` / `caller=authenticated` / `global-auth`）；PEP 默认 shadow 记录 Decision，准入仍由 handler `requireAction` 决定（task-94） |
| 审计 | 写 `authz_log`；事件写 `outbox_events`（`market.application.*` / `market.subscription.*`） |
| 状态字段 | 响应同时给 `status`（落库）与 `effectiveStatus`（按 Grant/Approval/窗口实时派生） |

> 权限动作偏差说明见 `docs/contracts/phase2-p1-mkt-application-subscription-impl-notes.md` §4 D-2。

## 2. Application

### 2.1 `POST /api/v1/market/applications` — 创建申请（DRAFT）

```http
POST /api/v1/market/applications
Idempotency-Key: appl-20261125-001
Content-Type: application/json

{
  "tenantId": "tenant-a",
  "listingId": "lst_001",
  "revisionNo": "lrev_002",
  "revisionDigest": "sha256:…",        // 可选：并发断言
  "applicant": { "type": "ORG_POSITION", "orgPositionIds": ["pos.quality.analyst"] },
  "requestedCapabilities": {
    "skills": ["skill.quality.anomaly-analysis@1.4.0"],
    "tools": ["tool.mes.read_workorder@2.1.0"],
    "contexts": ["ctx.quality.workorder@1.0.0"],
    "dataScopes": ["QMS-READ"]
  },
  "environmentConstraints": { "fleetTags": ["plant-shanghai"], "allowedExecutionModes": ["GATEWAY","CONNECTOR"] },
  "purpose": "质量部分析岗日常异常分析",     // 必填，≤512 字符
  "expiresAt": null,                        // 可选；未来时间
  "extend": false                           // 已有 ACTIVE Grant 时是否允许新申请
}
```

`201` → `ApplicationView`（`status=DRAFT`、`effectiveStatus=DRAFT`、`grantId=null`、`authorizationBearing=false`）。

要点：

- `revisionNo` 必须精确（不接受 `latest`）；只有**当前 PUBLISHED revision** 可用（`GRANT_VERSION_NOT_PUBLISHED`）；
- 能力必须是 revision `capabilityManifest` 的**精确子集**：越界 `409 APPLICATION_CAPABILITY_INVALID`（`details.grantCode=GRANT_CAPABILITY_NOT_IN_REVISION`）；
- 申请人只能是 `ORG_POSITION`（岗位须在租户投影里 ACTIVE）：否则 `403 APPLICATION_APPLICANT_INVALID`；
- 同主体同 revision 已有 `ACTIVE`/`PENDING_APPROVAL` Grant → `409 APPLICATION_ALREADY_GRANTED`（`extend=true` 例外）；
- **草稿不创建 Grant，不产生任何授权**。

### 2.2 `POST /api/v1/market/applications/{applicationId}/submit` — 提交

```http
POST /api/v1/market/applications/appl.abc123/submit
Idempotency-Key: appl-submit-20261125-001      # K2：每次提交换新 key
{ "tenantId": "tenant-a" }
```

`202`：

```json
{
  "applicationId": "appl.abc123",
  "status": "SUBMITTED",
  "effectiveStatus": "SUBMITTED",
  "grantId": "agr.xyz789",
  "approvalId": "apr.def456",
  "payloadHash": "sha256:…",
  "application": { "...": "ApplicationView" },
  "grant": { "...": "GrantView（PENDING_APPROVAL）" }
}
```

语义（契约 §2.2/§2.3）：

- **同一事务**：Application → `SUBMITTED` + Grant `DRAFT→PENDING_APPROVAL` + SEC 审批 `PENDING`（kind `market-agent-grant`）；
- 审批通过**不会**自动 ACTIVE：必须 `POST /api/v1/market/agent-grants/{grantId}/activate`（校验收据：审批 APPROVED + payloadHash 重算一致 + 岗位仍 ACTIVE）；
- 同 key 重放返回同一 `approvalId`；换 key 再提交 → `409 APPLICATION_STATE_INVALID`。

### 2.3 `POST /api/v1/market/applications/{applicationId}/withdraw` — 撤回

```http
POST /api/v1/market/applications/appl.abc123/withdraw
{ "reason": "需求变更，撤回申请" }
```

`200` → `ApplicationView`（`status=WITHDRAWN`）。

同事务：未激活 Grant → `REJECTED`；SEC 审批 → `STALE`（不再可作为激活依据）。已 `ACTIVE`/`CONVERTED` → `409 APPLICATION_STATE_INVALID`（请撤销 Grant）。重复撤回幂等（`Idempotent-Replay: true`）。

### 2.4 `GET /api/v1/market/applications` / `GET .../{applicationId}` — 读取

查询参数：`tenantId`、`status`、`listingId`、`applicant`（岗位 id）、`submittedBy`、`cursor`、`limit`（1..200）。

- 持 `mkt.grant.read`/`mkt.grant.manage`：可读本租户全部；
- 否则只返回本人（`requestedBy.userId`）申请；详情无权 → `404 APPLICATION_NOT_FOUND`。

### 2.5 `POST /api/v1/market/applications/{applicationId}/project` — 投影补偿（运维/测试）

需要 `mkt.grant.manage`。按 Grant/Approval 事实把 `SUBMITTED` 幂等推进到 `APPROVED/REJECTED/EXPIRED`：

```json
{ "applicationId": "appl.abc123", "changed": true, "status": "APPROVED", "application": { "...": "ApplicationView" } }
```

重复调用 `changed=false`。

## 3. Subscription

### 3.1 `POST /api/v1/market/subscriptions` — 创建（管理员，基于 ACTIVE Grant）

```http
POST /api/v1/market/subscriptions
Idempotency-Key: sub-20261125-001
{
  "tenantId": "tenant-a",
  "grantId": "agr.xyz789",
  "applicationId": "appl.abc123",     // 可选：绑定派生该 Grant 的申请（APPROVED → CONVERTED）
  "effectiveAt": null,                // 可选；未来时间 → PENDING
  "expiresAt": null                   // 可选；缺省跟随 Grant.expiresAt
}
```

`201` → `SubscriptionView`（`status=ACTIVE` 或 `PENDING`、`capabilitiesBearing=false`、`autoRenew=false`）。

约束：

- Grant 必须 `ACTIVE` 且在窗口内，否则 `409 SUBSCRIPTION_GRANT_NOT_ACTIVE`（Grant 不存在 `404`）；
- Grant 固定的 Listing 必须仍 `PUBLISHED` 且 revision 是当前 revision，否则 `409 SUBSCRIPTION_GRANT_MISMATCH`；
- 窗口已关闭 → `403 SUBSCRIPTION_EXPIRED`；`expiresAt <= effectiveAt` → `400 SUBSCRIPTION_STATE_INVALID`；
- 同 `(tenant, grant, subject_digest)` 已有 ACTIVE 订阅 → `409 SUBSCRIPTION_STATE_INVALID`（`details.reason=ALREADY_ACTIVE`）；
- 成功时**同事务**：Application `APPROVED→CONVERTED`（回填 `subscriptionId`）+ `market_grant.subscription_id` 反向投影；
- **Subscription 不携带能力清单**：能力/时效始终以 Grant 为准。

### 3.2 状态命令（管理员）

| 方法/路径 | 迁移 | 失败 |
|---|---|---|
| `POST .../{id}/suspend` `{reason}` | `ACTIVE → SUSPENDED` | 非 ACTIVE → `409 SUBSCRIPTION_STATE_INVALID`；重复 suspend 幂等 |
| `POST .../{id}/resume` | `SUSPENDED → ACTIVE` | Grant 已非 ACTIVE → `409 SUBSCRIPTION_GRANT_NOT_ACTIVE`；窗口已过 → `403 SUBSCRIPTION_EXPIRED` |
| `POST .../{id}/cancel` `{reason}` | `PENDING/ACTIVE/SUSPENDED → CANCELLED` | 终态 → `409`；重复 cancel 幂等 |

`REVOKED` 不提供旁路 API：由 `POST /api/v1/market/agent-grants/{grantId}/revoke` **同事务级联**写入（撤销即终止）；
`EXPIRED` 由 Grant 到期级联落库，读路径即使未落库也按窗口派生 `effectiveStatus=EXPIRED`。

### 3.3 `GET /api/v1/market/subscriptions` / `GET .../{subscriptionId}`

查询参数：`tenantId`、`status`（含 `EXPIRED` 派生匹配）、`grantId`、`listingId`、`subject`（岗位 id）、`requestedBy`、`cursor`、`limit`。

- 持 `mkt.grant.read`/`mkt.grant.manage`：本租户全部；
- 否则仅本人（按 `market_grant.requested_by.userId` 过滤）；详情无权 → `404 SUBSCRIPTION_NOT_FOUND`。

## 4. 与 Session / PDP 的关系

```text
POST /api/v1/market/sessions （P0，扩展检查点）
  S1 Grant ACTIVE/未过期/未撤销/tenant+subject 匹配        → GRANT_*            （P0 既有）
  S2 [market.subscription.required=true] Subscription ACTIVE → SESSION_SUBSCRIPTION_*  （P1-6）
  S3..S5 Manifest/节点能力/required Entry                    → SM_*/MF_*          （P0 既有）
  之后每次工具/知识/上下文调用仍由 PDP 实时判定                → *_DENIED           （P0 既有）
```

- `required=false`（默认）：S2 不查库，P0 会话行为完全不变；
- `required=true`：无订阅 → `403 SESSION_SUBSCRIPTION_REQUIRED`；订阅非 ACTIVE → `403 SESSION_SUBSCRIPTION_INACTIVE`（`details.effectiveStatus` 给出派生状态）；
- Grant 撤销/过期**先**被判（`GRANT_REVOKED`/`GRANT_EXPIRED`），订阅状态不能挽救已撤销的 Grant；
- `AssetPermission` 不参与上述任何一步。

## 5. 示例：全链（curl 形态，便于联调）

```bash
# 1) 申请草稿
curl -sX POST $GW/api/v1/market/applications -H "Authorization: Bearer $TOKEN" \
  -H 'Idempotency-Key: k-appl-1' -H 'Content-Type: application/json' \
  -d '{"listingId":"lst_001","revisionNo":"lrev_002",
       "applicant":{"type":"ORG_POSITION","orgPositionIds":["pos.quality.analyst"]},
       "requestedCapabilities":{"skills":["skill.quality.anomaly-analysis@1.4.0"]},
       "purpose":"日常异常分析"}'
# → 201 {"applicationId":"appl.…","status":"DRAFT",...}

# 2) 提交（同事务建 Grant + 审批）
curl -sX POST $GW/api/v1/market/applications/appl.…/submit -H "Authorization: Bearer $TOKEN" \
  -H 'Idempotency-Key: k-appl-1-submit' -d '{}'
# → 202 {"status":"SUBMITTED","grantId":"agr.…","approvalId":"apr.…","payloadHash":"sha256:…"}

# 3) 审批人决策（P0 SEC 接口）
curl -sX POST $GW/api/v1/approvals/apr.…/decision-nonce -H "Authorization: Bearer $APPROVER"
curl -sX POST $GW/api/v1/approvals/apr.…/decide -H "Authorization: Bearer $APPROVER" \
  -d '{"decision":"APPROVE","expectedPayloadHash":"sha256:…","nonce":"…"}'

# 4) 激活 Grant（MKT 校验收据后才 ACTIVE）
curl -sX POST $GW/api/v1/market/agent-grants/agr.…/activate -H "Authorization: Bearer $MGR" -d '{}'
# → 200 {"status":"ACTIVE","applicationId":"appl.…"}

# 5) 基于 ACTIVE Grant 建订阅（管理员）
curl -sX POST $GW/api/v1/market/subscriptions -H "Authorization: Bearer $MGR" \
  -H 'Idempotency-Key: k-sub-1' -d '{"grantId":"agr.…","applicationId":"appl.…"}'
# → 201 {"subscriptionId":"sub.…","status":"ACTIVE","capabilitiesBearing":false}

# 6) 撤销 Grant（订阅级联 REVOKED、会话终止、租约撤销）
curl -sX POST $GW/api/v1/market/agent-grants/agr.…/revoke -H "Authorization: Bearer $MGR" \
  -d '{"reason":"岗位调整"}'
```

## 6. 错误码

见 `docs/contracts/phase2-p1-mkt-application-subscription-impl-notes.md` §3 的完整对照表（含 HTTP 状态与触发条件）。
