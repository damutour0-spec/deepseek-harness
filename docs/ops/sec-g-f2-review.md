# SEC 独立复评：G-F2 Application 提交接入 Grant 写口 gate（`4baac7e`）

- 复评类型：Security Engineering Review（Human 授权的**修复后独立复评**；只读审查 + 本地复跑 + 本地镜像构建验证；**不部署、不改代码/配置/`.env.prod`、不 push 镜像**）
- 复评对象：commit `4baac7e`（`fix(market): G-F2 Application 提交接入 Grant 写口 gate（fail-closed）`，复评时 HEAD；branch `feat/eaagp001-ontology-skill`）
- 上一轮/关联：G-F1 复评 [`sec-g-f1-review.md`](./sec-g-f1-review.md) §6（R-1 / G-F2 建议 a）；修复卡 [`g-f2-application-submit-grant-gate.md`](./g-f2-application-submit-grant-gate.md)；G-F1 修复卡 [`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)；未完成项 [`post-p1-open-items.md`](./post-p1-open-items.md) §4.3/§4.4
- 复评日期：2026-12-02（Asia/Shanghai）
- 授权：Human 已条件批准 AP-1；本卡在 AP-1 部署**之前**做 G-F2 独立复评，只做准备，不执行生产变更。本报告单独提交（允许 fast-forward push）
- 复评方法：`git show 4baac7e` 差异审阅 → 生产装配逐行读码（门序/调用点/异常映射）→ 四条测试套件与 `tsc` 独立复跑 → **服务层 null-pool 直调探针**（绕过 HTTP，验证第二层 gate 先于任何数据库访问）→ **从 HEAD 本地构建 governance 镜像并在镜像内验证 `dist` 产物**（证明可部署 artifact 含修复，不是只改源码）→ 文档声明逐条比对
- 环境：Windows / pwsh 7；Node `C:\Program Files\nodejs\node.exe` v24.19.0；Docker Desktop（linux/amd64）用于本地镜像构建；测试夹具 `embedded-postgres` 18.4（**不是生产验收**）
- 证据边界：本报告只证明**仓库源码、测试、本地构建产物**。生产镜像 `sha256:1e01f243…` 仍为旧代码（§6.4 实测），生产容器 env/`dist` 未部署新版本；**没有生产 403 证据**。生产验收必须由 AP-1 部署后按 [`ap-1-deploy-package.md`](./ap-1-deploy-package.md) §6 执行。

## 1. 结论

| 层面 | 结论 |
|---|---|
| **代码修复（`4baac7e`）** | **PASS**：HTTP submit 路由与 `submitApplication` 服务层均调用同一 `isMarketGrantEnabled()`；未设置/空/空白/非法/显式 false → `403 FEATURE_DISABLED`；显式 `true\|1\|on\|yes` 才放行；草稿创建/读/撤回/投影/订阅回填的边界与修复卡一致 |
| **双层 fail-closed** | **PASS**：路由层是 submit handler 第一条语句；服务层在 `Idempotency-Key` 校验与 `withMarketTransaction` 之前。null-pool 直调证明服务层在**不触库**的情况下即 403 |
| **Grant 写路径覆盖** | **PASS（含边界）**：5 条 Grant 写路由（G-F1）+ Application submit（G-F2）全部受 gate；`withdraw` 仅终止方向（PENDING→REJECTED），`subscription` 仅回填已 ACTIVE Grant 的 `subscription_id`，均不产生新授权；`approval.decided.v1` 自动消费者 / bulk revoke / 到期扫描器**未实现**，无绕行路径 |
| **未新增 Application gate** | **PASS**：`isMarketApplicationEnabled()` 语义未变（默认开启、显式 false 关闭）；UNSET Grant gate 时草稿创建仍 `201`；无新 env / 新错误码 / 新 schema |
| **测试三态** | **PASS（独立复跑）**：`p1-mkt-application` **12/12**、`market-grant` **16/16**、`p1-mkt-subscription` **15/15**、`market-listing` **11/11**、`tsc` **exit 0**；G-F2 用例覆盖 UNSET/空/非法/false/true、门序（缺 key/缺 action 仍 403）、失败不落库、显式 true 正常 202 |
| **构建产物** | **PASS（本地）**：从 `4baac7e` 构建的 `eaagp-governance:4baac7e` 内 `dist/market/application.js` 含 G-F2 gate 文案，`isMarketGrantEnabled()` 矩阵在镜像内实测为 fail-closed；`dist/config/tenant-config.js` 与 v64 迁移文件存在 |
| **生产状态** | **CONDITIONAL / 未部署**：生产镜像仍为旧 `isMarketGrantEnabled()`（`raw === '' → true`），且无 G-F2 gate 文案；`MARKET_*` 当前 UNSET → 生产 Grant/Application 写口仍 fail-open。真实生产探针 **NOT RUN** |
| **总体** | **CONDITIONAL**：代码与测试 **PASS**；因未部署，安全目标（关窗后 Grant 写口默认冻结）尚未在生产达成 |
| **G-F2 关闭** | **部署并完成 §9 证据前不允许关闭**；现在可登记为 `SEC PASS (code) / PENDING DEPLOY` |
| **G-F1 关闭** | **仍不允许**：仍需部署 + 生产 G-F1 五写路由 403 探针 + G-F2 生产探针 + 证据归档；本报告不改变 G-F1 的 `CONDITIONAL` 结论 |
| **Enforce / 生产准入** | **NO**：本复评不构成 `RUNTIME_IDENTITY_MODE=enforce`（G1B-C1）或生产准入依据；生产准入维持 `NOT ADMITTED` |

> 一句话：**G-F2 修得对、双层门序成立、所有“创建/提交/激活授权”的路径都已闭环；但生产仍是旧镜像、`MARKET_*` 仍是 UNSET，写口仍然 fail-open——代码 PASS 不等于生产已冻结。**

判定口径：SEC 把「代码修复正确性」与「生产安全目标达成」分开。前者 **PASS**；后者因未部署而 **CONDITIONAL**。

## 2. 审查范围与证据边界

### 2.1 提交范围（与声明一致）

`git show --stat 4baac7e`：8 文件、+305/−14。

| 文件 | 性质 | 本次核对 |
|---|---|---|
| `governance/src/market/application.ts` | 生产代码 | `submitApplication` 前置 Grant gate；注释更新；原 `isMarketApplicationEnabled` 语义未变 |
| `governance/src/market/application-api.ts` | 生产代码 | submit 路由首行 Grant gate；`ApplicationApiOptions` 增加可注入 `grantEnabled` |
| `governance/src/market/api-common.ts` | 生产代码 | `assertWritesEnabled()` 增加可选 `details`（仅诊断字段） |
| `governance/test/p1-mkt-application.test.mjs` | 测试 | 新增 G-F2 用例；four-eye 双票夹具修复（+107 行） |
| `docs/ops/g-f2-application-submit-grant-gate.md` 等 4 份文档 | 文档 | 与代码/测试逐条比对（§7） |

**未改**：`grant.ts`（`isMarketGrantEnabled` 本体）、`grant-api.ts`、`listing.ts`、`subscription.ts`、`index.ts`、迁移、compose、`.env.prod`。

### 2.2 本次实际执行

- 读码：`application.ts`（提交/撤回/投影）、`application-api.ts`（全部 6 路由）、`grant-api.ts`（5 写 + 2 读）、`grant.ts`（gate 与事务写入口）、`api-common.ts`（鉴权/错误包络）、`index.ts`（生产装配）、`global-runtime-auth.ts`（全局认证门）、`subscription.ts`（Grant 表其它写入）、`migrate-*.mjs`（迁移 runner）。
- 复跑：`p1-mkt-application`、`market-grant`、`p1-mkt-subscription`、`market-listing`、`tsc --noEmit`。
- 独立探针：服务层 `submitApplication(null, …)` 在 UNSET/空/空白/非法/false 下均为 `403 FEATURE_DISABLED`，且 `pool=null` 未被触碰；别名 `market.grant.enabled=on` 可越过 gate（证明与主变量同口径）。
- 本地构建：从 `git archive 4baac7e governance` 解包净源，`docker build -t eaagp-governance:4baac7e -f clean/governance/Dockerfile clean/governance`（首次工作区构建混入未跟踪文件，已丢弃）；在镜像内直接 import `dist/market/grant.js` / `dist/market/application.js` 复验矩阵与服务层 gate。
- 全仓库调用点检索：`createGrantInTx|submitGrantInTx|createGrant|submitGrant|revokeGrant|expireGrant|activateGrant` 与 `INSERT/UPDATE market_grant`（§3）。

### 2.3 本次未执行（NOT RUN）

1. **部署**：未重建/重启生产容器，未执行生产 403 探针；未改 `.env.prod`、compose、任何 gate。
2. **生产镜像**：生产仍是 `sha256:1e01f243…`；未验证生产 `dist` 为 `4baac7e`（§6.4 只验证了“不是新代码”）。
3. **全量回归**：未跑 `npm test`；只跑任务指定的四套件 + `tsc`。
4. **真实四眼窗口**：未重跑真实双人四眼；无生产 Approval/Grant 写入证据。
5. **正向开窗**：未显式设置 `MARKET_GRANT_ENABLED=true` 做生产正向回归（属受控窗口，需另授权）。
6. **其它写路径**：bulk revoke / 到期扫描器 / `approval.decided.v1` 消费者未实现，无运行路径可测。

## 3. 判定矩阵（`isMarketGrantEnabled`，`grant.ts:85-88`）

实现：

```ts
const raw = (env.MARKET_GRANT_ENABLED ?? env['market.grant.enabled'] ?? '').trim().toLowerCase();
return raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
```

| # | 输入 | 要求 | 源码/测试 | 本地镜像 `dist` 实测 | 结论 |
|---|---|---|---|---|---|
| M-1 | 未设置（UNSET） | `false` | `'' → false`；G-F2 用例先 `delete process.env.MARKET_GRANT_ENABLED` | `undefined -> false` | `[x]` |
| M-2 | `''` | `false` | `trim → ''` | `"" -> false` | `[x]` |
| M-3 | `'   '`（纯空白） | `false` | `trim → ''` | `"  " -> false` | `[x]` |
| M-4 | `'false'/'0'/'off'/'no'` | `false` | 不匹配四个真值 | `"false"/"0" -> false` | `[x]` |
| M-5 | `'true'/'1'/'on'/'yes'`（大小写不敏感） | `true` | `toLowerCase` 后匹配 | `"true"/"on"/"YES" -> true` | `[x]` |
| M-6 | 任意不可识别值（`garbage`/`enabled`/拼写错误） | `false`（不得意外开启） | 不匹配 → `false` | `"garbage" -> false` | `[x]` |
| M-7 | 别名 `market.grant.enabled`（主变量 UNSET） | 同口径 | `??` 回退；服务层 null-pool 探针 `ALIAS_ON` 越过 gate | — | `[x]` |
| M-8 | 主变量为空串、别名为 `true` | 关闭（fail-closed 保守） | `??` 不回退空串；与 G-F1 复评 O-4 一致 | — | `[x]`（文档可注明） |
| M-9 | 只影响写 API | 读路径不读该开关 | 全仓库调用点仅 `grant-api.ts:134`、`application-api.ts:62`、`application.ts:484` | — | `[x]` |

> 本地镜像构建时间：2026-12-02T04:46Z（从 `git archive 4baac7e` 净源构建）；镜像内 Node 22（base `node:22-slim@sha256:4b150b48…`）。镜像内 `grep -c 'Application submit creates a UsageGrant' /app/dist/market/application.js` = **1**；`grep -c isMarketGrantEnabled` = **4**；`/app/dist/config/tenant-config.js` 存在；`/app/db/migrations.mjs` 含 v64。

## 4. 双层门序核对

### 4.1 HTTP 层（`application-api.ts:134-148`）

```ts
app.post('/api/v1/market/applications/:applicationId/submit', async (req, reply) => {
  try {
    assertWritesEnabled(grantEnabled, 'market.grant.enabled', {
      gate: 'market.grant.enabled',
      operation: 'market.application.submit',
    });                                                    // ① G-F2 gate（handler 第一条语句）
    assertWritesEnabled(enabled, 'market.application.enabled'); // ② 既有 Application gate
    requireAction(req, APPLICATION_AUDIT_ACTIONS.request);      // ③ 路由级授权
    requireHumanActor(req);                                     // ④ 人类身份
    const { applicationId } = req.params ...
    const body = ...
    const tenantId = resolveTenant(...);                        // ⑤ 租户
    const idempotencyKey = idempotencyKeyOf(req, body, true)!;  // ⑥ Idempotency-Key
    const result = await submitApplication(...);                // ⑦ 服务层
```

| 断言 | 证明 | 证据 |
|---|---|---|
| ① 早于 ②③④⑤⑥ | UNSET 时缺 `Idempotency-Key`、缺 action 仍为 `403 FEATURE_DISABLED`（不是 400 / AUTHZ_DENIED） | 新用例 `noKeyWhileClosed` / `noActionWhileClosed` |
| ① 早于 ⑦ | 路由层先拒绝，服务层根本不会执行 | 读码 + 新用例 |
| 错误包络 | `403 {error:{code:'FEATURE_DISABLED',message,requestId,details:{gate,operation}}}` | 新用例断言 `details.gate/operation` |
| 未新增错误码/env | 复用 `FEATURE_DISABLED`；无新 env | `git show` + 全仓库检索 |

**门序措辞（O-1）**：这里的「先于鉴权」应读作**先于路由级授权/租户/字段校验**。Fastify 的全局 `onRequest` 认证仍在 handler 之前（未认证请求先得 `401`），JSON 解析错误也仍在 handler 之前（先得 `400`）；两者都不写 Grant、不绕过 gate。对实际风险主体（已认证真人）而言，handler 的第一个业务判定就是 `403 FEATURE_DISABLED`。G-F2 修复卡 §2.2 的措辞是准确的；提交说明与 `application-api.ts:136` 注释的「先于鉴权」略宽，建议在关闭卡改写（非缺陷，R-6）。

### 4.2 服务层（`application.ts:474-494`）

```ts
if (!isMarketGrantEnabled()) {
  throw fail(403, 'FEATURE_DISABLED',
    'market.grant.enabled is off; Application submit creates a UsageGrant and is unavailable',
    { gate: 'market.grant.enabled', operation: 'market.application.submit' });
}
if (!nonEmpty(input.idempotencyKey)) { ... }        // 400 IDEMPOTENCY_KEY_REQUIRED
return withMarketTransaction(pool, async (tx) => { ... }); // 真正开事务
```

- gate 在 `Idempotency-Key` 校验**之前**、在 `withMarketTransaction` **之前**；失败不落库、不产生 Grant/审批/outbox。
- **null-pool 直调证据**（绕过 HTTP，`pool=null`）：

| 输入 | 结果 | 是否触库 |
|---|---|---|
| UNSET | `403 FEATURE_DISABLED`，`details={"gate":"market.grant.enabled","operation":"market.application.submit"}` | 否（`poolTouched=false`） |
| `''` / `'   '` / `'garbage'` / `'false'` | 同上 | 否 |
| 别名 `market.grant.enabled=on`（主变量 UNSET） | 越过 gate，进入后续（null pool 报错） | 是（证明矩阵同口径） |

- **双层是 AND 关系**，不是可互相替代：路由层注入 `grantEnabled` 只影响第一层；服务层始终用 `isMarketGrantEnabled()`。即使未来装配误传 `grantEnabled: () => true`，env 未开启时服务层仍 403；反之路由层也会先拒绝。没有「env 未开启却写 Grant」的路径。

## 5. Grant 写路径覆盖（调用点全审查）

检索方法：全仓库 `createGrantInTx|submitGrantInTx|createGrant|submitGrant|revokeGrant|expireGrant|activateGrant` 与 `INSERT INTO market_grant|UPDATE market_grant`，逐条判定「是否新增/激活授权」「是否受 Grant gate」。

| # | 路径 | 对 `market_grant` 的写 | 受 Grant gate | 结论 |
|---|---|---|---|---|
| 1 | `POST /api/v1/market/agent-grants`（create） | `INSERT` DRAFT | 是（G-F1，handler 首行） | 403 先于授权/字段校验 |
| 2 | `POST .../agent-grants/:id/submit` | DRAFT→PENDING_APPROVAL + SEC 审批 | 是（G-F1） | 同上 |
| 3 | `POST .../agent-grants/:id/revoke` | ACTIVE→REVOKED | 是（G-F1） | 同上 |
| 4 | `POST .../agent-grants/:id/expire` | ACTIVE→EXPIRED | 是（G-F1） | 同上 |
| 5 | `POST .../agent-grants/:id/activate` | PENDING→ACTIVE（校验收据） | 是（G-F1） | 同上；自动消费者未实现 |
| 6 | **`POST /api/v1/market/applications/:id/submit`** | `INSERT` DRAFT + 提交审批（同事务） | **是（G-F2，本卡）** | **HTTP + 服务双层 403；失败无 Grant/审批/outbox** |
| 7 | `POST .../applications/:id/withdraw` | PENDING_APPROVAL→REJECTED（仅终止）；PENDING 审批→STALE | 否（仅 Application gate） | **有意保留**：终止方向，不创建/激活授权；见 §5.1 |
| 8 | `POST .../applications/:id/project` | 无（只写 `market_application`） | 否 | 幂等投影补偿，不写 Grant |
| 9 | `POST /api/v1/market/subscriptions` | `UPDATE market_grant SET subscription_id` | 否（独立 `MARKET_SUBSCRIPTION_ENABLED`） | 要求 Grant 已 ACTIVE；仅反向回填，不产生新授权；见 §5.2 |
| 10 | `createGrantInTx` / `submitGrantInTx`（`grant.ts` 导出） | 事务内写 Grant/审批 | 由调用方 gate | 生产调用方只有：已 gate 的 5 条路由 + 本卡已 gate 的 `submitApplication`；测试直调除外 |
| 11 | `createGrant` / `submitGrant` / `revokeGrant` / `expireGrant` / `activateGrant`（服务函数） | 同上 | 由 HTTP 层 gate | 仅被 #1–#5 调用；服务函数本身不读开关（与 G-F1 设计一致） |
| 12 | bulk revoke / 到期扫描器 / `approval.decided.v1` 消费者 | — | — | **NOT IMPLEMENTED / NOT RUN**；当前无绕行路径 |

### 5.1 withdraw 终止方向为什么可以保留（合理性）

`withdrawApplication` 在 `SUBMITTED` 且 Grant 为 `PENDING_APPROVAL` 时：

1. `UPDATE market_grant SET status='REJECTED'`（CAS：`status='PENDING_APPROVAL' AND revision=$3`）；
2. 写 outbox `market.grant.rejected.v1`；
3. 经 SEC 权威函数 `invalidateApproval()` 把待决审批置 `STALE`（`APPROVAL_NOT_PENDING` 时忽略）；
4. `UPDATE market_application SET status='WITHDRAWN'`。

**结论：可保留，但必须把边界写清楚。**

- **方向是「减」不是「增」**：不创建 Grant、不提交审批、不激活、不延长有效期/能力；只把尚未生效的 PENDING 申请终止。即使 gate 关闭，也不会因此获得任何可用授权。
- **不是任意人可做**：仍需 `MARKET_APPLICATION_ENABLED` 开启 + `mkt.grant.request` + 真人 + 租户成员 + 申请人本人或 `mkt.grant.manage`；`ACTIVE` 状态直接 409，要求走 revoke。
- **为什么不应纳入 Grant gate**：若把 withdraw 也 gate 掉，关窗期将无法清理误提交的 PENDING 申请/审批，反而扩大攻击面（待决审批滞留）；终止类操作在安全上属于「降低风险」。
- **残余（R-1，Info/Low）**：严格说，关窗后 `market_grant` 仍可被 withdraw 改写（PENDING→REJECTED），因此「Grant 写口全部冻结」的表述不准确。关闭卡/对外声明应写成「**创建/提交/激活 Grant 的入口全部冻结；终止方向（withdraw）与订阅回填仍可用**」。若窗口要求连终止也冻结，按 SEC G-F1 §6.3 显式设 `MARKET_APPLICATION_ENABLED=false`（Application 全部写路由 403）。
- **审计**：withdraw 写 `market_audit`（`APPLICATION_WITHDRAWN`）+ outbox + SEC 审批失效；可追溯。

### 5.2 subscription 回填为什么不需要 Grant gate（边界）

`subscription.ts:422` 的 `UPDATE market_grant SET subscription_id=$3`：

- 只在订阅创建成功后、且 **Grant 必须已 ACTIVE**（`SUBSCRIPTION_GRANT_NOT_ACTIVE`）时执行；是「ACTIVE Grant ↔ Subscription」关系的反向投影。
- 不改变 Grant 状态、能力、有效期、主体；不产生新授权。
- 受独立 `MARKET_SUBSCRIPTION_ENABLED` 约束（默认开启写 API）；关窗期即使 Grant gate 关闭，也只能给**已存在的 ACTIVE Grant**挂订阅，不能凭此获得 Grant。
- 残余（R-2，Info）：「Grant 表写入者清单」应包含 subscription（G-F1 复评 §6.3 已提示），避免后续误判「只有 grant.ts 写 Grant」。

### 5.3 未新增 Application gate（实测）

- `isMarketApplicationEnabled()`（`application.ts:83-87`）**未改**：`false/0/off/no` 关闭，其余（含 UNSET）开启。
- G-F2 用例：Grant gate UNSET 时 **创建草稿仍 201**，只有 submit 403；显式 `MARKET_APPLICATION_ENABLED=false` 的既有用例仍 403（行为不变）。
- 无新 env、无新错误码、无新迁移/表。

## 6. 测试三态与复跑证据

### 6.1 独立复跑（2026-12-02，workdir `governance/`）

| # | 命令 | 结果 |
|---|---|---|
| T-1 | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0**（tsc=0） |
| T-2 | `node --import tsx --test test/p1-mkt-application.test.mjs` | **12 pass / 0 fail**（52.1s） |
| T-3 | `node --import tsx --test test/market-grant.test.mjs` | **16 pass / 0 fail**（46.2s） |
| T-4 | `node --import tsx --test test/p1-mkt-subscription.test.mjs` | **15 pass / 0 fail**（48.4s） |
| T-5 | `node --import tsx --test test/market-listing.test.mjs` | **11 pass / 0 fail**（37.5s） |

与修复卡 §5 声明逐项一致。四套 PG 套件并行执行（各自 `embedded-postgres` 实例/端口），互不干扰；测试为真实 Fastify 注入 + 真实 SEC 审批接口 + 真实迁移，但**仍是测试夹具，不是生产验收**。

### 6.2 G-F2 用例覆盖（`p1-mkt-application.test.mjs`）

| 场景 | 断言 | 证明 |
|---|---|---|
| UNSET：`isMarketGrantEnabled()=false` | 创建草稿 **201** | 未新增 Application gate |
| UNSET：带合法 key 提交 | **403 `FEATURE_DISABLED`**；`details.gate=market.grant.enabled`、`details.operation=market.application.submit` | 服务层 gate 生效 |
| UNSET：缺 `Idempotency-Key` | **403 `FEATURE_DISABLED`**（不是 400） | 路由门序先于 key 校验 |
| UNSET：缺 action（`x-actions: ''`） | **403 `FEATURE_DISABLED`**（不是 AUTHZ_DENIED） | 路由门序先于路由级授权 |
| UNSET/`''`/`garbage`/`false`/`0` 全部提交 | 均 403；`market_grant` / `approvals` 仍 **0 行**；Application 仍 DRAFT | 失败不落库 |
| 显式 `true`：缺 key | **400 `IDEMPOTENCY_KEY_REQUIRED`** | 已越过 gate，进入既有校验 |
| 显式 `true`：合法提交 | **202**、Application `SUBMITTED`、Grant `PENDING_APPROVAL`；恰好 **1 Grant + 1 SEC 审批** | 既有行为不回归 |

> 未覆盖（R-3，Low）：G-F2 用例未逐一覆盖 `'   '` / `'off'` / `'no'` / 别名 `market.grant.enabled`；这些由 `isMarketGrantEnabled()` 的既有 `market-grant` 矩阵用例覆盖（16/16），共享同一函数。G-F2 用例也未直接调用服务层（本次用 null-pool 探针补证）；建议后续把该探针固化为一条单测。

### 6.3 four-eye 双票夹具修复（原 2 项 pre-existing 失败）

- 基线（`4baac7e^` = `ff8b781`）：`p1-mkt-application` **9/11**，失败为 `MK-02/04` 与 `APPLICATION_ALREADY_GRANTED`，均在 activate 处 `409 GRANT_CONCURRENT_STATE: approval status PENDING`。
- 根因：four-eye `2218c1b` 起 Grant 审批 `requiredApproverCount=2`，而该套件 `approve()` 只投一票；第一票后审批仍 PENDING。
- 修复：`approve()` 改为两名不同主体（`u.approver` + `u.approver2`，同 `mkt-grant-approver` 角色）各投一票；断言第一票 `PENDING + APPROVAL_SECOND_APPROVER_REQUIRED`、第二票 `APPROVED + ACTIVATION_PENDING`；`REJECT` 仍单票终态。
- 结果：12/12。G-F2 用例不依赖审批，与 four-eye 修复互不掩盖（独立复跑确认）。

### 6.4 本地构建镜像的产物验证（新增证据）

- 构建：从 `git archive 4baac7e governance` 解包净源，`docker build -t eaagp-governance:4baac7e -f clean/governance/Dockerfile clean/governance`，成功；镜像 ID `sha256:ab7b0cfa…`（详见 AP-1 包 §1.2）。**不得**直接以工作区为构建上下文（本次首次工作区构建混入未跟踪文件，已丢弃）。
- 镜像内 `dist/market/application.js` 含 G-F2 文案 **1** 处、`isMarketGrantEnabled` **4** 处；`dist/config/tenant-config.js` 存在；`db/migrations.mjs` 含 v64。
- 镜像内直接 import `dist/market/grant.js` 的矩阵：UNSET/空/空白/false/0/garbage → `false`；true/on/YES → `true`。
- 镜像内直接 import `dist/market/application.js` 调 `submitApplication(null, …)`（UNSET）→ **403 `FEATURE_DISABLED`**，`details` 正确，未触库。
- **结论**：修复进入可部署 artifact，不只是源码/测试层。

## 7. 文档一致性核查

| # | 声明 | 核对 | 结论 |
|---|---|---|---|
| D-1 | 修复卡 §2 改动文件表 | 与 `git show --stat` 一致（8 文件） | `[x]` |
| D-2 | 修复卡 §2.1 判定矩阵 | 与代码/用例/镜像实测逐项一致 | `[x]` |
| D-3 | 修复卡 §2.2 门序 | 路由/服务两层与代码一致；「先于鉴权」措辞见 O-1 | `[x]`（补注） |
| D-4 | 修复卡 §3 调用点审查 | 5 写 + Application + withdraw/project/subscription 与代码一致；无遗漏生产调用方 | `[x]` |
| D-5 | 修复卡 §4.1 兼容性 | 「未显式配置 → 提交 403」准确；无迁移/schema | `[x]` |
| D-6 | 修复卡 §4.2 部署步骤 | 方向正确；**探针必须带已认证真人**，匿名 401 不能证明 gate（O-3）；已纳入 AP-1 验证脚本 | `[x]`（补条件） |
| D-7 | 修复卡 §5 测试表 | 与本次复跑逐项一致（12/16/15/11、tsc=0） | `[x]` |
| D-8 | 修复卡 §6 NOT RUN | 与本次边界一致；生产未部署、未开窗 | `[x]` |
| D-9 | `post-p1-open-items.md` G-F2 `FIXED / PENDING DEPLOY` | 与事实一致；本报告建议改为 `SEC PASS (code) / PENDING DEPLOY` | `[x]` |

### 7.1 观察项（O-1…O-4，不构成阻断）

| 编号 | 观察项 | 位置 | 建议 |
|---|---|---|---|
| **O-1** | 「先于鉴权」措辞：handler 内成立，但全局认证（401）与 Fastify JSON 解析（400）仍在其前 | 提交说明、`application-api.ts:136` 注释 | 关闭卡改写为「先于路由级授权/租户/字段校验」 |
| **O-2** | G-F2 修复卡 §4.2 探针未写明「必须已认证真人」；匿名请求先 401 | 修复卡 §4.2 步骤 3 | AP-1 验证脚本已强制该前置；证据模板记录 token 主体类型（真人/受控夹具） |
| **O-3** | G-F2 用例未覆盖空白/别名/`off`/`no`，也未直接调用服务层 | `p1-mkt-application.test.mjs` | 共享函数已由 `market-grant` 覆盖；建议补一条服务层直调单测（R-3） |
| **O-4** | `ApplicationApiOptions.grantEnabled` 可注入：若未来装配误传 `() => true`，路由层会放行但服务层仍 403 | `application-api.ts:42-46,62` | 这是 fail-closed 的 AND 设计，无需改；在装配注释中说明「注入仅用于测试，生产不得覆盖」 |

## 8. 残余风险与处置

| 编号 | 风险 | 等级 | 现状 | 处置/责任 |
|---|---|---|---|---|
| **R-1** | withdraw 在 Grant gate 关闭时仍可把 PENDING Grant 置 REJECTED（终止方向） | **Info / Low** | 存在；不产生新授权；需申请人/管理者 + Application gate | 接受；关闭卡把「Grant 写口冻结」范围写准；如需全冻结设 `MARKET_APPLICATION_ENABLED=false` |
| **R-2** | subscription 回填 `market_grant.subscription_id` 不受 Grant gate 约束 | **Info** | 存在；要求 Grant 已 ACTIVE；不产生新授权 | 接受；「Grant 表写入者清单」纳入 subscription |
| **R-3** | 服务层第二层 gate 无 committed 单测；G-F2 套件未覆盖空白/别名/off/no | **Low（测试债）** | 本次用 null-pool 探针补证 | 建议独立小卡补单测；不阻塞部署 |
| **R-4** | **生产未部署**：旧镜像 `1e01f243…` 的 `isMarketGrantEnabled` 仍是 `raw === '' → true`，无 G-F2 gate；`MARKET_*` UNSET → 写口 fail-open | **High（关窗态）** | `NOT DEPLOYED`；本次已用生产只读检查证实（§6.4/AP-1 §5） | AP-1 部署窗口 + 生产 403 探针 + 证据归档；SEC 无法从仓库证明生产已冻结 |
| **R-5** | AP-1 部署 `4baac7e` 会**捆绑** G1-B/G1-OL/D1-3-OBS/D3/G-F1（不仅是 G-F2） | **Medium（部署风险）** | 生产镜像无 G1-B/G1-OL/D3/D1-3-OBS/G-F1/F2 代码 | AP-1 授权必须显式覆盖捆绑提交；按 [`ap-1-deploy-package.md`](./ap-1-deploy-package.md) §0.3/§4 执行；G1-B 启动断言/RIT 兼容性纳入停止点 |
| **R-6** | 「先于鉴权」措辞（见 O-1） | **Info** | 实际顺序：Fastify 解析 → 全局 401 → route-PEP → handler 403 | 关闭卡改写措辞 |

## 9. G-F2 关闭条件（部署后必须全部满足）

> 本节是「G-F2 可关闭」的条件；任何一条未满足，不得把 G-F2 写成 `CLOSED`，也不得据此关闭 G-F1。

1. **部署可追溯**：从 `4baac7e` 构建/部署 governance 镜像；记录生产镜像 digest、源归档 sha、构建时间；确认 `/app/dist/market/application.js` 含 G-F2 gate 文案、`/app/dist/market/grant.js` 的 `isMarketGrantEnabled` 为 fail-closed。
2. **配置未变**：`.env.prod` sha/行数、compose sha 与部署前一致；容器 `MARKET_*` 仍 **UNSET**（本窗口不得开 gate）。
3. **探针主体**：使用**已认证真人**（或受控 admin JWT，明确标注测试夹具）；匿名 401 不作为 gate 证据。
4. **G-F2 关窗探针**：`POST /api/v1/market/applications/appl.probe/submit`（不带 `Idempotency-Key`）→ **403 `FEATURE_DISABLED`**，`details.gate=market.grant.enabled`、`details.operation=market.application.submit`；旧镜像该探针为 `400 IDEMPOTENCY_KEY_REQUIRED`（G-F2 现象）。
5. **G-F1 五写探针**：create/submit/revoke/expire/activate（任意 id）均 **403 `FEATURE_DISABLED`**；GET 列表 200、GET 不存在 404 `GRANT_NOT_FOUND`。
6. **无写入证据**：探针前后 `market_grant` / `approvals` 行数不变；Application 仍 DRAFT / 不存在；无 outbox 新行。
7. **读路径**：Application/Grant 读接口不被写 gate 拦截（200 或授权层 403，但**不是** `FEATURE_DISABLED`）。
8. **证据归档**：命令、请求/响应、镜像 digest、`.env.prod` sha/行数、容器 env 断言、迁移计数落 `docs/ops/` 或 `.tasks/review/`；由 SEC/QA 复核。
9. **范围声明**：证据中明确「Grant 写口冻结」只覆盖创建/提交/激活入口；withdraw/订阅回填边界（§5.1/§5.2）已记录。

完成后：G-F2 → `CLOSED`；G-F1 仍需其自身的部署探针与证据，方可从 `CONDITIONAL` 转 `CLOSED`。

## 10. 结论摘要（给 Human / Manager）

1. **代码：PASS。** 双层 gate、矩阵、门序、错误包络、未新增 Application gate、调用点覆盖全部核对通过。
2. **测试：PASS。** 12/12、16/16、15/15、11/11、tsc=0；服务层 null-pool 探针与本地镜像 `dist` 实测补强了「不只是源码改对」。
3. **总体：CONDITIONAL。** 生产仍是旧镜像，`MARKET_*` UNSET 时 Grant/Application 写口仍 fail-open；G-F1/G-F2 均未在生产冻结。
4. **G-F2 可登记为 `SEC PASS (code) / PENDING DEPLOY`**；G-F1 仍 `CONDITIONAL`，不得关闭。
5. **部署建议顺序**：AP-1 前置包（B0/R1/R2 + 源/镜像/迁移评审）→ AP-1 部署（含 v64 自动应用）→ 生产 G-F1/F2 403 探针 + 无写入证据 → G-F2 关闭 → G-F1 关闭。
6. **不构成 Enforce/生产准入依据。** C1（`RUNTIME_IDENTITY_MODE=enforce`）与生产准入仍需各自授权与证据。

## 11. 关联文档

- 修复卡：[`g-f2-application-submit-grant-gate.md`](./g-f2-application-submit-grant-gate.md)
- G-F1 复评：[`sec-g-f1-review.md`](./sec-g-f1-review.md) §6/§10
- G-F1 修复卡：[`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)
- AP-1 前置包：[`ap-1-deploy-package.md`](./ap-1-deploy-package.md)
- D3 变更包：[`d3-change-package.md`](./d3-change-package.md)
- 未完成项：[`post-p1-open-items.md`](./post-p1-open-items.md) §4.3/§4.4
- 四眼证据：[`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §9/§10
