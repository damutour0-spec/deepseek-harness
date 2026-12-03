# G-F2：Application 提交接入 Grant 写口 gate（`MARKET_GRANT_ENABLED` fail-closed）

- 日期：2026-12-02（Asia/Shanghai）
- 状态：**CLOSED (A verified 403+code; B verified details)**（2026-12-03：已随 AP-1 部署 `92f05d7`；A 真人 `00001509` 验证 submit `403` + `code=FEATURE_DISABLED`，业务表零写入；`details.gate/operation` 由同镜像 B 夹具验证，**不是 A 的断言**；见 §7）
- 验证证据：部署 [`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md)；真人 SSO [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)（A 只验证 403+code；details 由本文档/B 夹具覆盖）；复核 [`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md)
- 授权：Human 2026-12-02 授权 G-F2 方案 a（`submitApplication` 创建 Grant 前检查 `isMarketGrantEnabled()`；只代码+测试+文档，不部署）
- 修复提交：本文件与 `governance/src/market/application.ts`、`governance/src/market/application-api.ts`、`governance/src/market/api-common.ts`、`governance/test/p1-mkt-application.test.mjs` 同一提交
- 关联：`sec-g-f1-review.md` §6（G-F2 建议 a）、`g-f1-grant-gate-default-failclosed.md`、`post-p1-open-items.md` §4.4

## 1. 背景（G-F2 = G-F1 残余 R-1）

G-F1（`c46e174`）把 `/api/v1/market/agent-grants` 的 create/submit/revoke/expire/activate 五个写路由改为
`MARKET_GRANT_ENABLED` 未设置/空值即关闭（`403 FEATURE_DISABLED`）。但 P1-6 的
`POST /api/v1/market/applications/{applicationId}/submit` 在**同一事务**内调用
`createGrantInTx` + `submitGrantInTx`，直接写入 `market_grant` 与 SEC 审批，只受独立的
`MARKET_APPLICATION_ENABLED`（未设置即开启）约束，**不经过** Grant 写口 gate。

触发条件：`MARKET_GRANT_ENABLED` 为 UNSET/空（四眼关窗后的真实状态）+ `MARKET_APPLICATION_ENABLED`
未显式关闭 + 已认证真人 + 已存在的 Application DRAFT。后果是关窗后仍能产生 `PENDING_APPROVAL`
Grant 行、SEC 审批、outbox 与审计（**不产生 ACTIVE Grant**，不是提权），但「关窗后 Grant 写口冻结」
的声明与实际不一致。SEC 独立复评定为 **R-1 / Medium**，并给出 G-F2-a（最小耦合）方案。

## 2. 改动

| 文件 | 改动 |
|---|---|
| `governance/src/market/application.ts` | 新增 `isMarketGrantEnabled` 导入；`submitApplication` 在**任何写入/开事务之前**检查 Grant gate，关闭时抛 `403 FEATURE_DISABLED`（`details.gate=market.grant.enabled`、`details.operation=market.application.submit`）；注释补 G-F2 边界（草稿创建不写 Grant，不受影响） |
| `governance/src/market/application-api.ts` | submit 路由在 `market.application.enabled` / `requireAction` / `requireHumanActor` / 租户解析 / `Idempotency-Key` 解析**之前**先检查 Grant gate；`ApplicationApiOptions` 增加可注入 `grantEnabled`（默认 `isMarketGrantEnabled`，测试/装配可替换） |
| `governance/src/market/api-common.ts` | `assertWritesEnabled(enabled, flag, details?)` 增加可选 `details`（仅为 403 诊断字段；既有调用行为不变） |
| `governance/test/p1-mkt-application.test.mjs` | 新增 G-F2 三态用例；修复 four-eye 双票夹具（原单票夹具导致 2 项 pre-existing 失败，见 §6.2） |
| `docs/ops/g-f2-application-submit-grant-gate.md` | 本修复卡 |
| `docs/ops/post-p1-open-items.md` | G-F2 登记 `FIXED / PENDING DEPLOY`；G-F1 §4.3 残余项指向本卡 |
| `docs/ops/README.md` | Ops 索引登记本卡 |
| `docs/ops/g-f1-grant-gate-default-failclosed.md` | §3/§6/§7 的 Application 残余项更新为「G-F2 已修复（未部署）」 |

### 2.1 判定矩阵（与 `isMarketGrantEnabled` 完全同口径）

| `MARKET_GRANT_ENABLED`（别名 `market.grant.enabled`） | `submitApplication` / submit 路由 |
|---|---|
| 未设置 / `''` / 空白 | **403 `FEATURE_DISABLED`**（fail-closed） |
| `true` / `1` / `on` / `yes`（大小写不敏感） | 放行，进入既有 Application 提交校验与写入 |
| `false` / `0` / `off` / `no` | **403 `FEATURE_DISABLED`** |
| 其它任意不可识别值（如 `enabled`、拼写错误） | **403 `FEATURE_DISABLED`**（解析失败不得意外开启） |

无新增 env、无新错误码：沿用既有 `FEATURE_DISABLED`，错误包络仍为
`{error:{code,message,requestId,details?}}`，API 契约不变。

### 2.2 门序（fail-closed）

1. HTTP 层：`assertWritesEnabled(grantEnabled, 'market.grant.enabled', {gate,operation})` 是 submit handler 的**第一行**，
   先于 Application gate、动作校验、人类身份、租户、`Idempotency-Key` 与请求体校验；缺 key/缺 action 也先得到
   `403 FEATURE_DISABLED`（与 G-F1 五写路由同一门序）。
2. 服务层：`submitApplication` 再检查一次（覆盖非 HTTP 调用方 / 未来内部调用），且先于
   `Idempotency-Key` 校验与 `withMarketTransaction`，失败不落库、不产生 Grant/审批。
3. `createApplication`（DRAFT）、GET 读路径、`withdraw`、`project` 等不创建/激活 Grant 的路径不受 Grant gate 影响。

## 3. 调用点审查（谁能创建/提交/修改/激活 Grant）

| 路径 | 对 `market_grant` 的写 | 是否受 Grant gate | 结论 |
|---|---|---|---|
| `POST /api/v1/market/agent-grants`（create） | INSERT DRAFT | 是（G-F1） | 403 先于鉴权/字段校验 |
| `POST /api/v1/market/agent-grants/:id/submit` | DRAFT→PENDING_APPROVAL + SEC 审批 | 是（G-F1） | 同上 |
| `POST /api/v1/market/agent-grants/:id/revoke` | ACTIVE→REVOKED | 是（G-F1） | 同上 |
| `POST /api/v1/market/agent-grants/:id/expire` | ACTIVE→EXPIRED | 是（G-F1） | 同上 |
| `POST /api/v1/market/agent-grants/:id/activate` | PENDING→ACTIVE（校验收据后） | 是（G-F1） | 同上；`approval.decided.v1` 自动消费者 **NOT RUN** |
| **`POST /api/v1/market/applications/:id/submit`** | **INSERT DRAFT + 提交审批（同事务）** | **是（本卡 G-F2）** | **HTTP + 服务双层 403；失败无 Grant/审批/outbox** |
| `POST /api/v1/market/applications/:id/withdraw` | PENDING_APPROVAL→REJECTED（仅终止） | 否（仅 Application gate） | **有意不纳入**：方向是撤销未生效授权，不创建/激活；关窗期允许清理。若要「写口全冻结」，按 SEC §6.3 同时设 `MARKET_APPLICATION_ENABLED=false` |
| `POST /api/v1/market/applications/:id/project` | 无（只写 `market_application` 状态） | 否 | 幂等投影补偿，不涉及 Grant 写 |
| `POST /api/v1/market/subscriptions` | `UPDATE market_grant SET subscription_id` | 否（独立 `MARKET_SUBSCRIPTION_ENABLED`） | 要求 Grant 已 ACTIVE，仅反向投影，不产生新授权（SEC §6.4） |
| `createGrantInTx` / `submitGrantInTx`（`grant.ts` 导出） | 事务内写 Grant/审批 | 由调用方 gate | 生产调用方只有：已 gate 的 grant 路由 + 本卡已 gate 的 `submitApplication`；测试直调除外 |
| `createGrant` / `submitGrant` / `revokeGrant` / `expireGrant` / `activateGrant`（服务函数） | 同上 | 由 HTTP 层 gate | 仅被上述已 gate 路由调用；本卡不改服务签名 |
| bulk revoke / 到期扫描器 / `approval.decided.v1` 消费者 | — | — | **NOT IMPLEMENTED / NOT RUN**，当前无绕行路径 |

`grantSnapshotForSession`、GET 读路径、DELIV 会话链路均不读取 Grant 写口开关。

## 4. 兼容性与部署

### 4.1 兼容性

- **行为变化（预期）**：Application 提交现在要求 `MARKET_GRANT_ENABLED` **显式开启**。未显式配置该 env 的环境，
  申请草稿仍可创建/读取，但提交返回 `403 FEATURE_DISABLED`——这是 G-F2 的修复目标。
- 已显式写 `MARKET_GRANT_ENABLED=true` 的受控窗口/`.env.prod` 不受影响；显式 `true` 语义不变。
- `MARKET_APPLICATION_ENABLED` 语义**不变**（默认开启、显式 false 关闭）；本卡不新增独立 Application gate。
- 无数据库迁移、无 schema 变更；`createApplication`/`withdraw`/读路径/Subscription 行为不变。

### 4.2 部署步骤（**NOT RUN**，需单独授权窗口）

1. 备份 `.env.prod` 并记录 sha256/行数（本卡不改配置）。
2. 重建 governance 镜像（`tsc` 产物包含 `dist/market/application.js` / `application-api.js` / `api-common.js`），
   `docker compose ... up -d --no-deps governance`。
3. 关窗态探针（无需真实 Application）：`POST /api/v1/market/applications/appl.probe/submit`（不带 Idempotency-Key）
   应返回 **`403 FEATURE_DISABLED`**；旧版本返回 `400 IDEMPOTENCY_KEY_REQUIRED`（即 G-F2 现象）。
4. 受控窗口回归：显式 `MARKET_GRANT_ENABLED=true` 后，同一探针应返回 `400/404`（进入既有校验）；
   真实 DRAFT 提交仍 `202`，Grant 仍 `PENDING_APPROVAL`。
5. 五条 Grant 写路由维持 G-F1 的 403 断言；`GET /agent-grants` 与 `GET /applications` 仍 200。
6. 若窗口要求 Application 写口也全冻结，按 SEC §6.3 同时显式设置 `MARKET_APPLICATION_ENABLED=false`。

### 4.3 回滚

- 代码回滚：revert 本提交并重建镜像；无迁移回滚。
- 回滚后 Application 提交恢复为只受 `MARKET_APPLICATION_ENABLED` 约束（即可绕过 Grant gate，回到 G-F2 风险态）。
  若必须保持冻结，回滚同时显式设置 `MARKET_APPLICATION_ENABLED=false`。

## 5. 测试与证据（本地，Windows，Node `C:\Program Files\nodejs\node.exe` v24.19.0）

| 命令（workdir `governance/`） | 结果 |
|---|---|
| `& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0**（tsc=0） |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-application.test.mjs` | **12/12 pass**（新增 G-F2 用例；four-eye 夹具修复后原 2 项失败转绿） |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-grant.test.mjs` | **16/16 pass**（G-F1 五写路由/读路径/纯函数矩阵不回归） |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-subscription.test.mjs` | **15/15 pass** |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-listing.test.mjs` | **11/11 pass**（Listing gate 与 MKT 链路不回归） |

本地测试使用 `embedded-postgres`（测试夹具，不是生产验收）；所有 HTTP 断言为真实 Fastify 注入 + 真实 SEC 审批接口。

### 5.1 G-F2 用例覆盖（`p1-mkt-application.test.mjs`）

- `MARKET_GRANT_ENABLED` **UNSET**：`isMarketGrantEnabled()`→false；Application **草稿创建仍 201**（证明未新增 Application gate）；
  提交（带合法 key）→ `403 FEATURE_DISABLED`，`details.gate/operation` 正确；**不产生** `market_grant` / `approval` 行，Application 仍 DRAFT。
- **空串 / `garbage` / `false` / `0`**：与 UNSET 同一出口 403，且都不落库。
- **路由门序**：UNSET 时缺 `Idempotency-Key`、缺 action 也是 `403 FEATURE_DISABLED`（不是 400 / AUTHZ_DENIED）。
- 显式 **`true`**：缺 `Idempotency-Key` → `400 IDEMPOTENCY_KEY_REQUIRED`（证明已越过 gate、进入既有校验）；
  合法提交 → `202`、Application `SUBMITTED`、Grant `PENDING_APPROVAL`，恰好 1 条 Grant + 1 条 SEC 审批。

### 5.2 four-eye 双票夹具修复（原 2 项 pre-existing 失败）

- 基线（本提交前，HEAD `ff8b781`）：`p1-mkt-application` **9/11**，失败为 `MK-02/04` 与 `APPLICATION_ALREADY_GRANTED`，
  均在 `activate` 处 `409 GRANT_CONCURRENT_STATE: approval status PENDING`。
- 根因：four-eye `2218c1b`（2026-11-30）起 Grant 审批 `requiredApproverCount=2`，而该套件 `approve()` 仍只投一票；
  第一票后审批保持 PENDING，激活被拒。属夹具滞后，不是产品缺陷（SEC G-F1 复评已用父提交复证）。
- 修复：`approve()` 改为两名不同主体（`u.approver` + `u.approver2`，同 `mkt-grant-approver` 角色）各投一票，
  断言第一票 `PENDING + APPROVAL_SECOND_APPROVER_REQUIRED`、第二票 `APPROVED + ACTIVATION_PENDING`；
  `REJECT` 仍单票即终态（SEC 语义）。
- 结果：12/12 通过；G-F2 与 four-eye 修复互不掩盖（G-F2 用例不依赖审批）。

## 6. NOT RUN / 未覆盖

1. **部署**：未重建镜像、未重启容器、未做生产探针（`403 FEATURE_DISABLED` 仅本地验证）。（2026-12-03 已由 AP-1 部署 + A 真人 SSO 补证，见 §7）
2. **配置**：未改 `.env.prod`、未改 compose、未开/关任何 gate。
3. **SEC 评审**：G-F2 修复未提交 SEC 复评；本卡不关闭 G-F1（G-F1 仍需部署探针 + 证据归档）。（SEC 复评 2026-12-02 完成；G-F1 已于 2026-12-03 关闭，见 §7）
4. **生产回归**：未在生产 Postgres/真实 SSO/受控窗口回归；本地使用 embedded-postgres 夹具。
5. **其它写路径**：bulk revoke / 到期扫描器 / `approval.decided.v1` 消费者均未实现，无对应运行路径可测。
6. `npm test` 全量未跑（按任务范围只跑列出的套件；`market-listing` 11/11 已复跑，Listing 代码未改）。

## 7. 关闭记录（2026-12-03）

- **状态**：**G-F2 → `CLOSED (A verified 403+code; B verified details)`**。
- **A（真人，`00001509`，`human`/`tenant-a`，本人企微 SSO）验证**：`POST /api/v1/market/applications/appl.ap1-probe/submit`（`{}`、无 `Idempotency-Key`）→ **`403` + `code=FEATURE_DISABLED`**，requestId `e3c10e21-9415-4b6f-b1ff-f064aecf2bb4`；服务端日志 `statusCode=403`、`authorization_decisions` 同 requestId 记录 `subject=00001509`/`human`/`tenant-a`；业务表零写入。
- **B（TEST FIXTURE，`00002018`，同镜像/同部署）验证**：同路由响应体含 `details.gate=market.grant.enabled`、`details.operation=market.application.submit`（`ap-1-deployment-evidence.md` §6.3、`probe-responses.txt`）；部署 `dist/market/application-api.js` submit handler 首行即 Grant gate（行 92）。
- **严格边界**：A **没有**断言 `details.gate/operation`；关闭记录不得表述为“A 已断言 details”，也不得表述为“A 单次运行满足 runbook §7.1 全部 PASS 判据”。`details` 的验证主体是 B 夹具；A 的验证范围是 `403` + `code`。
- **证据**：[`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §10、[`sec-g-f2-review.md`](./sec-g-f2-review.md) §9、[`qa-ap-1-real-sso-countersign.md`](./qa-ap-1-real-sso-countersign.md)。
- **边界**：关闭不等于 C1/四眼/AP-2/生产准入（仍 `NOT ADMITTED`）；QA 签署为单 Agent，第二人签字仍 PENDING（如需双签）。

## 8. 关联文档

- [`sec-g-f1-review.md`](./sec-g-f1-review.md) §6（R-1 / G-F2 建议）
- [`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)
- [`post-p1-open-items.md`](./post-p1-open-items.md) §4.3/§4.4
- [`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §9/§10
