# P1-6 MKT Application / Subscription 实施注记

- 状态：**P1-6 实施随附注记**（契约条款 → 代码/表/事务的可核对映射）
- 日期：2026-11-25
- 契约：[`phase2-p1-mkt-sec-run.md`](./phase2-p1-mkt-sec-run.md)（§2.2 Application / §2.5 Subscription / §2.6 Session 检查点 / §6 API / §7 错误码）
- ADR：[`0017-mkt-sec-run-authority.md`](../adr/0017-mkt-sec-run-authority.md)
- 迁移：`governance/db/migration-v61-p1-mkt-application-subscription.sql`（expand-only）
- 运行手册：[`../ops/p1-6-mkt-application-subscription-runbook.md`](../ops/p1-6-mkt-application-subscription-runbook.md)
- API：[`../api/p1-6-market-application-subscription.md`](../api/p1-6-market-application-subscription.md)
- UI：[`../ux/p1-6-market-application-subscription-ui.md`](../ux/p1-6-market-application-subscription-ui.md)

> 一句话：Application 是「提出的使用申请」，Grant 是「被批准的使用权」，Subscription 是「持续使用关系」；
> 三者都不替代 PDP，AssetPermission 也不参与运行判定。

## 1. 交付物映射

| 契约条款 | 实现 |
|---|---|
| §2.2 Application 状态机 `DRAFT→SUBMITTED→APPROVED→CONVERTED`，`WITHDRAWN/REJECTED/EXPIRED` | `governance/src/market/application.ts`：`createApplication` / `submitApplication` / `withdrawApplication` / `projectApplicationFromGrant` / `markApplicationConverted` |
| §2.2 字段（application_id、tenant/listing/revision、applicant、requestedCapabilities、environmentConstraints、purpose、status、grant/approval/subscription 投影、payload/idempotency/revision） | 表 `market_application`（v61）；`applicant_digest` 复用 Grant 主体摘要（`assertOrgPositions` 同源），`capability_digest` 复用 `capabilityDigestOf` |
| §2.2 不变量 1（能力只减不增） | 申请创建走 `resolveRequestedCapabilities`；提交前再校验（digest 重算 + 逐维 drift 检查），漂移 → `409 APPLICATION_CAPABILITY_INVALID` |
| §2.2 不变量 2（申请不产生授权） | 不写 `market_session` / `policies` / `asset_permission`；响应含 `authorizationBearing:false` |
| §2.2 不变量 3（已有 ACTIVE Grant → 409，除非 extend） | `findActiveGrantForSubject`（同租户 + 同 listing + 同 revision_digest + 同岗位集合 + ACTIVE/PENDING_APPROVAL） |
| §2.3 复用 `market-agent-grant` 审批、不新增 kind、审批通过不直接 ACTIVE | `submitApplication` 内调用 P0 `submitGrantInTx`（同事务建审批 PENDING）；`activateGrant` 校验收据后才 ACTIVE |
| §2.4 Grant 反向投影 `application_id` / `subscription_id` | v61 给 `market_grant` 加两列可空；创建/订阅时回填，历史行保持 NULL |
| §2.5 Subscription 状态机与字段 | `governance/src/market/subscription.ts` + 表 `market_subscription`（`auto_renew CHECK (auto_renew=false)`，无能力列） |
| §2.5 不变量 3（Grant 撤销/到期 → Subscription 终止） | `market/grant.ts` 的 `revokeGrant`（→ REVOKED）与 `expireGrant`（→ EXPIRED）在**同一事务**内级联写 `market_subscription` |
| §2.6 S2 检查点（`market.subscription.required`，默认 false；生效值 = 租户覆盖 > 全局 env，见 ADR-0022） | `assertSubscriptionForSession`（`resolveSubscriptionRequired`）；在 `delivery/session-store.ts::createSession` 的 Grant/岗位校验之后、Release 校验之前调用 |
| §6 API | `market/application-api.ts`、`market/subscription-api.ts`；由 `governance/src/index.ts::buildGovernanceApp` 显式注册（task-94 收口），测试调用同一对注册函数 |
| §7 错误码 | 见 §3；`APPLICATION_*` / `SUBSCRIPTION_*` / `SESSION_SUBSCRIPTION_*` 全部为域内新码，**不进入** `TARGET_ERROR_CODES` |

## 2. 事务边界（关键设计）

### 2.1 提交：三件事一个事务

`submitApplication` 在一个事务内完成：

```text
market_application 行锁 (FOR UPDATE, status=DRAFT)
  → 重读 fixed revision（loadPinnedRevision）+ 岗位 ACTIVE + 能力未漂移
  → createGrantInTx(...)            -- market_grant: DRAFT + application_id
  → submitGrantInTx(...)            -- SEC approval: PENDING（kind=market-agent-grant）+ market_grant: PENDING_APPROVAL
  → market_application: SUBMITTED + grant_id + approval_id + submit_idempotency_key
  → authz_log + outbox_events（market.application.submitted.v1）
```

为此把 P0 的两个入口拆出事务内版本（**外部行为不变**）：

- `market/grant.ts`：`createGrant` → `createGrantInTx` + 包装；`submitGrant` → `submitGrantInTx` + 包装。
- 新增 `market/tx.ts`：`withMarketTransaction` / `marketAudit` / `newMarketId` / 失败包络，仅供 MKT 新模块复用。

### 2.2 激活后的 Application 投影：幂等补偿，不是授权来源

`activateGrant` 成功后 API 调用 `projectApplicationFromGrant`（`market/grant-api.ts`）把 `SUBMITTED` 推进到 `APPROVED/REJECTED/EXPIRED`。

- 该投影**不是**授权依据：读模型 `effectiveApplicationStatus(stored, grant, approval)` 始终按 Grant/Approval 事实现算；
- 投影失败只记 `warn`（不改变已提交的 Grant 命令结果），下一次写命令或 `POST /applications/:id/project` 可补齐；
- 投影只对 `status='SUBMITTED'` 做 CAS，重复执行返回 `changed:false`。

### 2.3 撤回：同事务撤掉未激活 Grant 与待决审批

`withdrawApplication`（`DRAFT`/`SUBMITTED`）：

- Grant `PENDING_APPROVAL` → `REJECTED`（P0 Grant 状态机不提供 `PENDING_APPROVAL→REVOKED`，契约 §2.2 允许的 REJECTED 语义）；
- SEC 审批作废经 `sec-approvals.ts::invalidateApproval(tx, ...)` → 状态 `STALE`（D-02 词表；MKT **不写** `approvals*` 表）；
- `APPROVED`/`CONVERTED` 不允许撤回 → `409 APPLICATION_STATE_INVALID`，提示改用 Grant 撤销（撤销即终止）。

## 3. 错误码对照（实现已测）

| 码 | HTTP | 触发点 |
|---|---|---|
| `APPLICATION_NOT_FOUND` | 404 | 不存在 / 跨租户 / 无权（同一码，不泄露存在性） |
| `APPLICATION_STATE_INVALID` | 409 | 非当前状态允许的动作；并发 CAS 失败 |
| `APPLICATION_FIELDS_REQUIRED` | 422 | 缺 listingId/revisionNo/purpose/申请人岗位；purpose > 512 |
| `APPLICATION_CAPABILITY_INVALID` | 409 | 能力非 revision 精确子集（`details.grantCode=GRANT_CAPABILITY_NOT_IN_REVISION`）或提交时漂移 |
| `APPLICATION_ALREADY_GRANTED` | 409 | 同主体同 revision 已有 ACTIVE/PENDING Grant（`extend=true` 例外） |
| `APPLICATION_APPLICANT_INVALID` | 403 | 岗位不存在/非 ACTIVE；`type` 非 `ORG_POSITION` |
| `SUBSCRIPTION_NOT_FOUND` | 404 | 不存在 / 跨租户 / 无权 |
| `SUBSCRIPTION_STATE_INVALID` | 409 | 非法迁移；重复 ACTIVE 订阅（`details.reason=ALREADY_ACTIVE`）；窗口参数非法 |
| `SUBSCRIPTION_GRANT_MISMATCH` | 409 | Grant 固定 revision 已不是当前 PUBLISHED revision / application 与 grant 不一致 |
| `SUBSCRIPTION_GRANT_NOT_ACTIVE` | 409 | 引用 Grant 不存在(404)/非 ACTIVE；resume 时 Grant 已非 ACTIVE |
| `SUBSCRIPTION_EXPIRED` | 403 | 创建时窗口已关闭；resume 时窗口已关闭 |
| `SESSION_SUBSCRIPTION_REQUIRED` | 403 | required=true 且 Grant 无订阅 |
| `SESSION_SUBSCRIPTION_INACTIVE` | 403 | required=true 且订阅非 ACTIVE（含窗口派生 EXPIRED / SUSPENDED / CANCELLED / REVOKED） |
| `FEATURE_DISABLED` | 403 | `MARKET_APPLICATION_ENABLED` / `MARKET_SUBSCRIPTION_ENABLED` 关闭 |

复用既有：`GRANT_*`（含 `GRANT_NOT_FOUND/EXPIRED/REVOKED/CONCURRENT_STATE`）、`LISTING_NOT_FOUND`、`IDEMPOTENT_*`、`AUTHZ_DENIED`、`HUMAN_ONLY`、`HUMAN_IDENTITY_REQUIRED`。

## 4. 偏差登记（与契约/约束的显式差异）

| # | 偏差 | 原因 | 影响/后续 |
|---|---|---|---|
| D-1 | **route 装配位置**（task-94 已收口）：`registerApplicationApi` / `registerSubscriptionApi` 在 `governance/src/index.ts::buildGovernanceApp` 内显式两行注册；原 `registerGrantApi` 末尾的 `market/lifecycle-api.ts` 幂等链式挂载已删除 | P1-6 当时禁止改 `index.ts`，故以链式挂载保持生产/测试同点；task-94 授权在 `buildGovernanceApp` 内注册 | 生产装配与测试装配同源：`test/p1-mkt-application.test.mjs` 用 `buildGovernanceApp` 断言 12 条路由存在，并反证只调 `registerGrantApi` 不再挂载生命周期路由 |
| D-2 | **审计动作复用 `mkt.grant.request/read/manage`**（task-94 决议确认），P2 前不新增 `mkt.application.*` / `mkt.subscription.*` kind | Action 注册表是 SEC 设计包 `.tasks/review/EAAGP-003/action-registry.json` 的生成快照（`sec-action-registry.test.mjs` 逐项校验）；新增 kind 属跨模块安全边界变更，需先经 SEC 评审并改契约 | 12 条路由已在 `route-security.ts` 登记（`enforcement=global-auth`，PEP 默认 shadow 记录 Decision，准入仍由 handler `requireAction` 决定）；`sec-action-registry.test.mjs` 锁定「无新 kind + 路由映射指向已注册 Action」；P2 若新增 kind，须先改注册表 → 重生成快照 → 迁移授权/审计调用点与 route-security 映射 |
| D-3 | **申请人只支持 `ORG_POSITION`**（契约 §2.2 允许 `USER`） | P1 Grant 主体固定 `ORG_POSITION`（`market_grant_subject_type_chk`），个人申请无法派生可用 Grant | 以 `403 APPLICATION_APPLICANT_INVALID`（`reason=P1_APPLICANT_TYPE_ORG_POSITION_ONLY`）显式拒绝；个人授权待 Grant 主体扩展 |
| D-4 | **撤回把审批置 `STALE`（不是 `REVOKED`）**，Grant 置 `REJECTED`（不是 `REVOKED`） | SEC 仅导出事务内 `invalidateApproval`（PENDING/ACTIVATION_PENDING→STALE）；P0 Grant 撤销只允许 `ACTIVE→REVOKED` | 语义等价（两者都不能再激活）；`activateGrant` 对 REJECTED 幂等返回 REJECTED，不会 ACTIVE |
| D-5 | **Application 投影非原子**（Grant 命令事务先提交，投影为随后幂等补偿） | `activateGrant` 位于 P0 `grant.ts`，未让 Grant 依赖 Application（避免循环依赖） | 读模型实时派生，无越权窗口；`POST /applications/:id/project` 可补偿；一致性测试覆盖 |
| D-6 | **`knowledge` 能力维度未在本卡追加**（契约 §2.4 提到 P1 追加 knowledge） | 属 `grant.ts` 能力模型扩展 + 历史 digest 兼容锁定，与 P1-6 订阅/申请边界无关，且需独立测试锁定 | 保留为 P1 后续切片；本卡能力四维与 P0 完全一致 |
| D-7 | **Resolve 时（E-02）不重复订阅门** | 只改了 `createSession`（契约 §2.6 的签入检查点）；E-02 已有 Grant 实时校验 | required=true 的「已有会话 Resolve」二次门列入 P1-9 场景验收（见 §6 NOT RUN） |

## 5. 权责边界（实现位置)

| 判定 | 权威 | 代码 | 不做什么 |
|---|---|---|---|
| 谁能运行（能用什么） | Grant | `market/grant.ts` + `grantSnapshotForSession` | 不读 `asset_permission`；不看 Application/Subscription |
| 是否持续使用 | Subscription | `market/subscription.ts` | 不携带能力；不扩大/缩小 Grant 能力 |
| 这一次操作能否执行 | PDP | `pdp.ts` / `pep.ts` | 不由 MKT 写决策 |
| 能否查看/修改资产内容 | AssetPermission | `asset-permission.ts` | 不参与运行判定（MK-09 已测） |

## 6. NOT RUN（明确未执行/未覆盖）

1. **`approval.decided.v1` / `approval.invalidated.v1` 事件消费者**：Application 投影仍是 API 同步调用 + 运维补偿端点。
2. **Application/Subscription 独立到期扫描器**：读路径派生 `EXPIRED`；落库由 Grant 到期级联或显式命令触发。
3. **E-02/Resolve 时的订阅二次门**（D-7）：`createSession` 已覆盖，Resolve 路径未加。
4. **`mkt.application.*` / `mkt.subscription.*` 新 Action kind**：task-94 决议 P2 前不新增（复用 `mkt.grant.*`；12 条路由已在 route-security 登记，见 D-2）。P2 新增 kind 的注册表/快照/授权迁移 NOT RUN。
5. **个人（USER）申请**（D-3）；**knowledge 能力维度**（D-6）。
6. **真实浏览器截图**：UI 仅有 vitest + jsdom 渲染证据（见 UI 文档 §5）。
7. **生产部署与迁移执行**：未在任何真实环境执行 v61；仅在隔离 embedded PostgreSQL 上验证。
8. **计费/结算/续费**：`auto_renew` 由 DB CHECK 固定 false，无相关代码。

## 7. 验证命令（本机实测）

```powershell
# 在 governance/
& "C:\Program Files\nodejs\node.exe" .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit      # tsc=0
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/index-entrypoint.test.mjs                  # task-94：生产入口/装配
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-application.test.mjs            # 11/11 pass（含生产装配路由断言）
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-subscription.test.mjs           # 15/15 pass
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-action-registry.test.mjs           # task-94：Action 决议 + 路由登记
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-grant.test.mjs                  # 回归
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-listing.test.mjs                # 回归
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-approvals-boundary.test.mjs        # MKT 不写 approvals*
# 在 console/
& "C:\Program Files\nodejs\node.exe" node_modules/vitest/vitest.mjs run src/components/platform/__tests__/market-lifecycle.test.tsx
node scripts/build.mjs
```
