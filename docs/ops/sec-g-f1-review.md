# SEC 独立复评：G-F1 Grant 写口默认 fail-closed（`c46e174`）

- 复评类型：Security Engineering Review（Human 授权的**修复后独立复评**，只读；不部署、不改代码/配置）
- 复评对象：commit `c46e174`（`fix(market): G-F1 Grant 写口默认 fail-closed（MARKET_GRANT_ENABLED 空值关闭）`，HEAD）
- 上一轮/关联：四眼真实验收 OPEN FINDING G-F1（[`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §9/§10）；修复卡 [`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)；未完成项 [`post-p1-open-items.md`](./post-p1-open-items.md) §4.3
- 复评日期：2026-12-02（Asia/Shanghai）
- 授权：Human 2026-12-02 指定「G-F1 修复后 SEC 复评；只审查，不部署、不改代码/配置」；本报告提交单独 commit（允许 fast-forward push）
- 复评方法：`git show` 差异审阅 → 生产装配逐行读码（门序、调用点、读路径）→ 测试与 `tsc` 独立复跑 → 用父提交 `c46e174^` 副本复跑对照（验证 pre-existing 失败）→ 文档声明与代码/测试逐条比对
- 环境：Windows / pwsh 7；Node `C:\Program Files\nodejs\node.exe` v24.19.0；`tsx` 与测试夹具（`embedded-postgres` 18.4）取自 `governance/node_modules`；工作目录 `governance/`
- 证据边界：本报告只证明**仓库代码与本地测试**；生产镜像、容器 env、`/app/dist` 均**未复核**（§2.3、§9 R-2）。本地测试使用 `embedded-postgres` 夹具，**不是生产验收**。

## 1. 结论

| 层面 | 结论 |
|---|---|
| **代码修复（`c46e174`）** | **PASS**：`isMarketGrantEnabled()` 判定矩阵与声明一致（未设置/空/空白/非法 → `false`；显式 `true\|1\|on\|yes` → `true`）；五个 Grant 写路由均在 handler 首行 gate、先于路由级授权/租户/请求体字段校验返回 `403 FEATURE_DISABLED`；GET 读路径与 Listing gate 行为不变；无迁移、无 schema、无装配变更 |
| **本地测试证据** | **PASS（独立复跑一致）**：`market-grant` 16/16、`market-listing` 11/11、`p1-mkt-subscription` 15/15、`tsc` exit 0；`p1-mkt-application` 9/11 的 2 项失败在父提交 `c46e174^` 上**同样复现**（同错误码、同断言），系四眼单票夹具未更新，**非本改动引入** |
| **G-F1 生产状态** | **CONDITIONAL / 未闭合**：修复**未部署**；已部署镜像仍为旧 `isMarketGrantEnabled()`（fail-open，据四眼证据 §11 镜像 `1e01f243…`，本次未独立复核），生产环境在 `MARKET_GRANT_ENABLED` UNSET 时 Grant 写口仍开放；无生产 `403` 证据 |
| **允许进入部署验证** | **YES（附 §10 条件）**：允许按修复卡 §4.2 进入部署验证窗口；**需单独 Human 授权**，不得在验证中扩大为改 gate/改 `.env.prod` 语义 |
| **Enforce 前置** | **NO**：本复评**不构成** `RUNTIME_IDENTITY_MODE=enforce`（G1B-C1）或生产准入的放行依据；Enforce 仍取决于 G1B-C1/C4 的独立批准与证据 |
| **G-F1 关闭** | **不允许（现在）**：需 ①部署 + 生产 403 探针、②G-F2 裁决（§6）、③证据归档；三项完成前 `post-p1-open-items.md` 应保持 `FIXED / PENDING SEC REVIEW` |
| **总体** | **CONDITIONAL / NOT ADMITTED（不变）** |

> 一句话：**代码修得对、测得实，可以进入部署验证；但这不等于 G-F1 关闭，更不等于可以上生产或切 Enforce——生产仍是旧行为，且 Application 提交这条间接写 Grant 的门（G-F2）还开着。**

判定口径说明：SEC 结论区分「代码修复正确性」与「安全目标达成」。本次前者 **PASS**；后者（关窗后 Grant 写口默认冻结）因生产未部署 + G-F2 未裁决而未达成，故总体 **CONDITIONAL**。

## 2. 审查范围与证据边界

### 2.1 提交范围（与声明一致）

`git show --stat c46e174`：9 文件、+250/−10。唯一生产代码改动为 `governance/src/market/grant.ts`（+11/−3，仅 `isMarketGrantEnabled()` 及其注释）；其余为 `market-grant.test.mjs` 新增用例（+88）与文档/`.env.example`/README。**未改** `listing.ts`、`grant-api.ts`、`application.ts`、`index.ts`、迁移、compose、`.env.prod`。

### 2.2 本次实际执行

- 读码：`grant.ts`、`grant-api.ts`（全 5 写 + 2 读路由）、`index.ts`（装配与全局门序）、`global-runtime-auth.ts`（401 前置）、`listing.ts`、`application.ts`/`application-api.ts`（G-F2 路径）、`subscription.ts`（Grant 表其它写入）。
- 复跑：`market-grant`、`market-listing`、`p1-mkt-subscription`、`p1-mkt-application`、`tsc --noEmit`（§7）。
- 对照：父提交 `c46e174^` 的 `governance/` 副本（工作区内临时目录 + `node_modules` junction，运行后已删除、未纳入提交）复跑 `p1-mkt-application`。

### 2.3 本次未执行（NOT RUN）

1. **部署**：未重建镜像、未重启容器、未做生产探针；生产镜像/容器 env/`dist` 未复核。
2. **配置**：未改 `.env.prod`、未开关任何 gate；未验证生产 `MARKET_GRANT_ENABLED` 当前值。
3. **全量回归**：未跑 `npm test`；仅复跑任务指定的四套件。
4. **四眼窗口重跑**：未重跑真实双人四眼；无生产「关窗态 403」证据。
5. **G-F2 修复**：未改 Application 语义（超出本卡范围）。

## 3. 判定矩阵逐项核对（`grant.ts:85-88`）

实现：

```ts
const raw = (env.MARKET_GRANT_ENABLED ?? env['market.grant.enabled'] ?? '').trim().toLowerCase();
return raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
```

| # | 输入（`MARKET_GRANT_ENABLED`，或别名 `market.grant.enabled`） | 要求 | 实测/读码 | 结论 |
|---|---|---|---|---|
| M-1 | 未设置（UNSET） | `false`（G-F1 根因：旧实现 `true`） | `''` → 不匹配 → `false`；新用例 `delete process.env.MARKET_GRANT_ENABLED` 后断言 `false` | `[x]` |
| M-2 | `''`（空串） | `false` | 同上 | `[x]` |
| M-3 | `'   '`（纯空白） | `false` | `trim()` → `''` → `false` | `[x]` |
| M-4 | `'false'/'0'/'off'/'no'` | `false` | 不匹配 → `false`（与旧实现一致） | `[x]` |
| M-5 | `'true'/'1'/'on'/'yes'`（含大小写） | `true` | `toLowerCase()` 后匹配；用例覆盖 `true/TRUE/1/on/yes` 与别名 `market.grant.enabled:on` | `[x]` |
| M-6 | 任意不可识别值（`'enabled'`/`'garbage'`/拼写错误） | `false`（不得意外开启） | 不匹配 → `false`；用例覆盖 | `[x]` |
| M-7 | 别名 `market.grant.enabled` | 与主变量同口径 | 仅在主变量 `undefined` 时回退；`??` 语义。若主变量为空串且别名 `true` → **关闭**（fail-closed 保守取值，与 Listing gate 同模式） | `[x]`（口径说明见 O-4） |
| M-8 | 与 Listing gate 同口径 | 一致 | `listing.ts:69-72` 的实现逐字同构（`trim/toLowerCase` + 四个真值） | `[x]` |
| M-9 | 只影响写 API | 读路径不读该开关 | 全仓库 `isMarketGrantEnabled` 调用点仅 `grant-api.ts:134`（默认 `() => isMarketGrantEnabled()`）+ 定义；`grantSnapshotForSession` 等读投影不引用 | `[x]` |

补充：旧实现唯一差异是「`''` → `true`」；非法值在旧实现中已为 `false`，因此本次**没有**改变 `true/false/0/1/on/off/yes/no` 及非法值的语义，升级差异面被精确限制在「未设置/空值」——与修复目标一致。

## 4. 五个写路由的门序核对

| # | 路由（`grant-api.ts`） | handler 首行 gate | 后续 | 门后行为 |
|---|---|---|---|---|
| W-1 | `POST /api/v1/market/agent-grants` | `:158` | `requireAction(:159)` → body 取值 → `requireHumanActor` → `resolveTenant` → `idempotencyKeyOf` → `createGrant` | 403 `FEATURE_DISABLED` |
| W-2 | `POST .../:grantId/submit` | `:227` | `requireAction(:228)` → … → `submitGrant` | 同上 |
| W-3 | `POST .../:grantId/revoke` | `:253` | `requireAction(:254)` → … → `revokeGrant` | 同上 |
| W-4 | `POST .../:grantId/expire` | `:272` | `requireAction(:273)` → … → `expireGrant` | 同上 |
| W-5 | `POST .../:grantId/activate` | `:289` | `requireAction(:290)` → … → `activateGrant` | 同上 |
| R-1 | `GET /api/v1/market/agent-grants` | **无 gate**（`:188`） | `requireAction(read)` → 租户 → `listGrants` | 503 不影响；未开时 200 |
| R-2 | `GET /api/v1/market/agent-grants/:grantId` | **无 gate**（`:208`） | 租户 → `getGrant` → 无权限/跨租户 404 | 未开时 404 `GRANT_NOT_FOUND` |

核对要点：

1. **门在 handler 内第一条语句**，且在 `try` 内、经 `respondFailure` 映射为 `403`，错误体形状与其它 Grant 错误一致（`error.code/message/requestId`）。
2. **先于路由级授权**：新用例 `noAction`（`x-actions: ''`）断言 `403 FEATURE_DISABLED` 而不是 `AUTHZ_DENIED`，证明 gate 早于 `requireAction`；`noKey` 用例断言不是 `400 IDEMPOTENCY_KEY_REQUIRED`，证明早于幂等键校验；合法草稿同样 403。
3. **生产装配门序（读码，O-1）**：`index.ts:118` 全局 `onRequest` 身份门 → `index.ts:124` route-PEP `preHandler` → 路由 handler。因此**未认证请求会先得到 401**（`global-runtime-auth.ts:132-135`），非法 JSON 会在 Fastify 解析阶段得到 400；这两者都**不写 Grant、不绕过 gate**。对「已认证的授权真人」——即 G-F1 的实际风险主体——handler 的第一个判定就是 `403 FEATURE_DISABLED`。修复卡「先于鉴权/请求体校验」应读作「先于路由级授权与字段校验」，建议在关闭卡中把措辞写全（O-1，非缺陷）。
4. **无 schema/preValidation**：5 个写路由均未注册 Fastify `schema`，handler 之前不存在业务字段校验，门序成立。
5. **服务层无独立 gate**：`createGrant`/`submitGrant`/… 不读开关，由 HTTP 层统一 gate；这是设计声明（修复卡 §3）且被代码证实——也正因如此，Application 直接调 `createGrantInTx` 会绕过（§6）。

## 5. 读路径与 Listing gate

- **读路径不受影响（实测）**：UNSET 时 `GET /agent-grants` → **200**；`GET /agent-grants/agr.g-f1-probe` → **404 `GRANT_NOT_FOUND`**（不是 403，证明未被写门拦截）。详情读的权限判定（`mkt.grant.read` 或申请人本人）未改（`grant-api.ts:208-223`）。
- **DELIV 上游投影不读开关**：`grantSnapshotForSession` 及会话/租约读取链路均不引用 `isMarketGrantEnabled`（全仓库仅 `grant-api.ts` 引用）。
- **Listing gate 未变**：`listing.ts:69-72` 未在提交中修改；`isMarketListingEnabled` 仍为空值 `false`、显式真值 `true`；`market-listing` 11/11 复跑通过；Listing 的 6 个写路由（create/revise/scheme-a-draft/submit/publish/unlist）仍各自在 handler 首行 gate（`listing-api.ts:120-121, 192-194, 247-249, 271-273, 294-296, 318-320, 338-340`）。
- 因此不存在「修 Grant 顺带改变 Listing」的回归面；两者现在真正同口径。

## 6. Application 间接写 Grant（残余风险 R-1 / G-F2 候选）

### 6.1 事实（读码 + 测试）

| 事实 | 证据 |
|---|---|
| Application 写门是**独立开关**，且**默认开启（fail-open）**：仅显式 `false/0/off/no` 关闭，未设置/空值/非法值均为开启 | `application.ts:73-82`（注释仍写「与 Grant 同口径默认开启」） |
| `POST /api/v1/market/applications/:applicationId/submit` 只检查 `market.application.enabled`，随后调用 `submitApplication` | `application-api.ts:127-136`（gate 在 `:129`） |
| `submitApplication` 在同一事务内 **`createGrantInTx` + `submitGrantInTx`**，直接写 `market_grant` 与 SEC 审批，**不经过** `MARKET_GRANT_ENABLED` | `application.ts:576-582` |
| Application 还能在同路径把 Grant 置 `REJECTED`（withdraw/REJECT 投影） | `application.ts:686` |
| 测试把「Application/Subscription 默认开启」当作**契约断言**（当前通过） | `p1-mkt-application.test.mjs`「P1-6 开关默认值」用例 |

### 6.2 影响评估

- **触发条件**：`MARKET_GRANT_ENABLED` UNSET/空（即四眼关窗后的真实状态）+ `MARKET_APPLICATION_ENABLED` 未显式关闭 + 拥有 Application 提交动作的已认证真人 + 已存在的 APPLICATION DRAFT。
- **可写入**：`market_grant` 行（`PENDING_APPROVAL`）、`sec` 审批行、outbox `market.application.submitted.v1`、审计。**不产生** ACTIVE Grant。
- **为何不是提权**：Grant 生效仍需 SEC `APPROVED` 两票 + MKT `activate`；而 `activate` 路由本身受本门控制（§4 W-5），`approval.decided.v1` 自动消费者 **NOT RUN**。所以 G-F2 的后果是**「写口冻结」目标被绕过 + 审批队列/状态噪声 + 关窗后仍产生业务行**，不是「无审批拿到授权」。
- **严重度**：**Medium**（安全目标不完整；对账/审计污染；需与 G-F1 一并裁决）。若「关窗」被外部审计理解为「Grant 写口全部冻结」，则属于**声明与事实不一致**的风险。

### 6.3 SEC 建议

1. **立 G-F2 卡**，二选一：
   - **G-F2-a（推荐，最小耦合）**：`submitApplication` 在创建 Grant 前显式检查 `isMarketGrantEnabled()`（或由调用方传入），关闭时返回 `403 FEATURE_DISABLED`/`409 APPLICATION_GRANT_WRITE_DISABLED`；Application 草稿创建等不写 Grant 的路径不受影响。
   - **G-F2-b（口径统一）**：`isMarketApplicationEnabled()` 改成与 Grant/Listing 相同的 fail-closed 语义（未设置=关闭），并同步更新 `p1-mkt-application.test.mjs` 的「默认开启」断言与 README/`.env.example`。
2. **过渡补偿（无需改代码，需授权）**：关窗脚本把 `MARKET_APPLICATION_ENABLED=false` 一并显式写入基线/关窗断言，使三条写链（Listing/Grant/Application）在关窗后均为 403；并在关窗检查清单加入该断言。
3. **G-F2 关闭前，G-F1 不得宣称「关窗后 Grant 写口全部冻结」**；只能宣称「`/api/v1/market/agent-grants` 五个写路由 403」。
4. **附带说明（非 G-F2 主体）**：`subscription.ts:422` 会 `UPDATE market_grant SET subscription_id=...`（订阅反向投影）。该写发生在订阅创建成功后、要求 Grant 已 ACTIVE，不产生新授权；不需纳入 G-F2，但「Grant 表写入者清单」应包含它，避免后续误判「只有 grant.ts 写 Grant」。

## 7. 测试与复跑证据

命令均在 `governance/`，Node `C:\Program Files\nodejs\node.exe` v24.19.0；三套 PG 套件并行执行（各自 `embedded-postgres` 实例/端口），互不干扰。

| # | 命令 | 结果 | 与修复卡声明 |
|---|---|---|---|
| T-1 | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0** | 一致（tsc=0） |
| T-2 | `node --import tsx --test test/market-grant.test.mjs` | **16 pass / 0 fail**（duration 20.4s） | 一致（16/16） |
| T-3 | `node --import tsx --test test/market-listing.test.mjs` | **11 pass / 0 fail**（42.8s） | 一致（11/11） |
| T-4 | `node --import tsx --test test/p1-mkt-subscription.test.mjs` | **15 pass / 0 fail**（44.4s） | 一致（15/15） |
| T-5 | `node --import tsx --test test/p1-mkt-application.test.mjs`（HEAD） | **9 pass / 2 fail**（11 项） | 一致（声明 9/11） |
| T-6 | 同上，**父提交 `c46e174^` 副本** | **9 pass / 2 fail**，失败用例/错误码/断言**完全相同** | 证明 pre-existing |

### 7.1 G-F1 新用例覆盖核对（`market-grant.test.mjs:734-819`）

- 纯函数矩阵：UNSET / `''` / 空白 / 别名空值 → `false`；`true|TRUE|1|on|yes` 与别名 → `true`；`false|0|off|no|enabled|garbage` → `false`。
- HTTP：UNSET 时 create（缺 key、缺 action、合法草稿）均 `403 FEATURE_DISABLED`；**五写路由**逐一 403；列表 200；详情 404 `GRANT_NOT_FOUND`。
- 显式 `true`：缺 key → `400 IDEMPOTENCY_KEY_REQUIRED`（证明进入正常校验）、合法草稿 → `201`。
- 显式 `false`：`403 FEATURE_DISABLED`。
- 用例在 `finally` 恢复 `process.env`，且该文件测试串行执行，未见污染后续 DELIV 用例。

### 7.2 2 项 pre-existing 失败归因（T-5/T-6）

- 失败：`MK-02/04`（`p1-mkt-application.test.mjs:393`）与 `APPLICATION_ALREADY_GRANTED`（`:532`），均 `409 GRANT_CONCURRENT_STATE: approval status PENDING does not allow activation`。
- 机制：four-eye 提交 `2218c1b`（2026-11-30）为 Grant/Listing 审批引入 `requiredApproverCount=2`；该套件最后更新 `6414dd7`（2026-11-25）早于四眼提交，`approve()` 仍只投一票，`activate` 时审批仍 `PENDING`。
- 排除本改动：该套件 `before()` 显式 `MARKET_GRANT_ENABLED='true'`（`:255`），且 Application 路径不读 Grant gate；**父提交副本复跑得到完全相同的 2 项失败**（T-6），是直接证据。
- 结论：**pre-existing，非 `c46e174` 引入**；需独立卡把套件夹具改为双人四眼（同时修「单票即可激活」的夹具假设）。该失败不影响 G-F1 结论，但会削弱该套件作为未来窗口回归证据的可信度（R-3）。

## 8. 文档一致性核查

| # | 声明 | 核对 | 结论 |
|---|---|---|---|
| D-1 | 修复卡 §2 改动文件表 | 与 `git show --stat` 一致（9 文件） | `[x]` |
| D-2 | 修复卡 §2.1 判定矩阵 | 与代码/用例逐项一致（§3） | `[x]` |
| D-3 | 修复卡 §3 调用点审查 | 5 写/2 读/服务层/装配/Listing 均与代码一致；Application 残余如实登记 | `[x]` |
| D-4 | 修复卡 §4 兼容性/回滚 | 「未设置=关闭」差异面准确；回滚注意（恢复 fail-open、需显式 false）正确 | `[x]` |
| D-5 | 修复卡 §4.2 部署步骤 | 方向正确；**探针必须带已认证真人身份**，否则 401 而非 403，不能作为 gate 生效证据（O-3） | `[x]`（补条件） |
| D-6 | 修复卡 §5 测试表 | 与本次复跑逐项一致（16/11/15/9-2、tsc=0） | `[x]` |
| D-7 | `governance/README.md` 测试计数 | `market-grant` 已改 16；同句 `market-listing`（10 项）实际为 **11** | `[!]` O-2（轻微，非本次引入） |
| D-8 | `.env.example` / README「默认关闭、显式 true 才开放」 | 与代码一致 | `[x]` |
| D-9 | `post-p1-open-items.md` G-F1 状态 `FIXED / PENDING SEC REVIEW` | 与「未部署」事实一致；**本报告不改变该状态** | `[x]` |
| D-10 | 四眼证据 §9/§10、验收卡注记 | 已如实补「未部署」与残余项 | `[x]` |

### 8.1 观察项汇总（O-1…O-4，不构成阻断）

| 编号 | 观察项 | 位置 | SEC 建议 |
|---|---|---|---|
| **O-1** | 「五个写路由在鉴权/请求体校验前 403」措辞：在 handler 内成立，但全局认证（401）与 Fastify JSON 解析仍在 handler 之前 | 修复卡 §3、commit message；`index.ts:118`、`global-runtime-auth.ts:132-135` | 关闭卡改写为「先于路由级授权/租户/字段校验」；不影响 fail-closed |
| **O-2** | `governance/README.md:122` 同句仍写 `market-listing.test.mjs`（10 项），实际 11 项 | `governance/README.md:122` | 顺手改为 11（非 G-F1 阻塞，非本次引入） |
| **O-3** | 修复卡 §4.2 关窗探针未写明「必须已认证真人」；匿名请求会先得 401，不能证明 gate 生效 | 修复卡 §4.2 步骤 4 | 部署/关窗脚本与证据模板补该前置；本报告 §10.3 已列为准入条件 |
| **O-4** | 别名优先级：`MARKET_GRANT_ENABLED` 为空串时 `??` 不回退别名 `market.grant.enabled`，结果按关闭处理 | `grant.ts:86` | 与 Listing 同模式、fail-closed 合理；文档注明即可 |

## 9. 残余风险与处置

| 编号 | 风险 | 等级 | 现状 | 处置/责任 |
|---|---|---|---|---|
| **R-1** | **G-F2**：Application 提交绕过 `MARKET_GRANT_ENABLED` 间接创建 Grant（写口冻结不完整） | **Medium** | 存在，代码/测试均证实；非提权 | 立 G-F2 卡（§6.3）；G-F1 关闭前裁决 |
| **R-2** | **生产仍为 fail-open**：修复未部署，生产 UNSET 时 Grant 写口仍开放；无生产 403 证据 | **High（关窗态）/ 部署前** | `NOT DEPLOYED`；镜像仍 `1e01f243…`（四眼证据 §11） | 单独授权部署窗口 + 生产探针（§10）；SEC 无法从仓库独立证明生产未变 |
| **R-3** | `p1-mkt-application` 2 项 pre-existing 失败（四眼单票夹具） | Low（测试债） | 9/11；父提交同样 9/11 | 独立卡更新夹具为双人四眼；修好后该套件才能作为窗口回归证据 |
| **R-4** | G-F1 新用例在**裸 Fastify**（仅 `registerGrantApi`）上验证，未走 `buildGovernanceApp` 全局门序 | Low | 门在 handler 内，生产装配同一函数；全局门不改变 403 语义 | 建议后续在 `buildGovernanceApp` 级补一条「UNSET → 认证真人 → 403」集成用例 |
| **R-5** | 「先于鉴权」措辞易被读成「先于认证」（见 O-1） | Info | 实际顺序：Fastify 解析 → 全局 401 → route-PEP → handler 403 | 关闭卡改写为「先于路由级授权/租户/字段校验」 |
| **R-6** | 别名优先级：主变量为空串时忽略别名 `true`（见 O-4） | Info | 结果为关闭（fail-closed），与 Listing 同模式 | 无需改；文档可注明 |

## 10. 部署验证准入条件（允许进入，但必须满足）

> 本节是「允许进入部署验证」的附条件；**任何一条未满足，验证结论不得写成 PASS，G-F1 不得关闭**。部署本身仍需 Human 单独授权。

1. **授权与基线**：单独部署窗口授权；备份 `.env.prod` 并记录 `sha256`/行数；部署**不得改变** env（修复卡 §4.2 步骤 1）。
2. **构建可追溯**：从 `c46e174` 重建 governance 镜像，记录新镜像 digest；确认运行镜像内 `dist/market/grant.js` 来自该提交（可对照 `/app/dist/market/grant.js` 的 `isMarketGrantEnabled` 行为或镜像 label）。
3. **探针主体正确**：使用**已认证的真人**会话/令牌（不是匿名请求）。匿名请求得到 401 **不能**证明 gate 生效。
4. **关窗态断言（核心）**：
   - `POST /api/v1/market/agent-grants`（不带 `Idempotency-Key`）→ **403 `FEATURE_DISABLED`**（旧镜像此探针为 400，即 G-F1 现象）；
   - 另外四个写路由（submit/revoke/expire/activate，任意 id）→ **403 `FEATURE_DISABLED`**；
   - `GET /api/v1/market/agent-grants` → 200；`GET /api/v1/market/agent-grants/<不存在>` → 404 `GRANT_NOT_FOUND`；
   - Listing 写口 → 403 `FEATURE_DISABLED`（行为不变）。
5. **受控开窗回归（需另授权）**：显式 `MARKET_GRANT_ENABLED=true`（容器 env 需重建/重启生效）后 create/submit 正常（201/202）；恢复 UNSET 并重启后再次 403。
6. **G-F2 处置**：关闭前必须完成 §6.3 的裁决（修复或书面接受 + 关窗补偿 `MARKET_APPLICATION_ENABLED=false`），并在证据中说明「Grant 写口」范围只覆盖 `/agent-grants` 五个路由。
7. **证据与状态**：证据落 `.tasks/review/` 或 `docs/ops/`（含命令、请求/响应、镜像 digest、`.env.prod` sha/行数、容器 env 断言）；仅在此后把 G-F1 改为 `CLOSED` 并同步 `post-p1-open-items.md` 与四眼证据 §10。

## 11. 结论摘要（给 Human / Manager）

1. **代码：PASS。** 矩阵正确、五写路由门序正确、读路径与 Listing 不变、测试独立复跑一致、2 项 application 失败已用父提交对照证明 pre-existing。
2. **可以进入部署验证（YES），但只是部署验证。** 生产当前仍是旧行为（R-2），G-F1 在证据上仍是 OPEN。
3. **G-F1 关闭需三件事**：部署后生产 403 探针、G-F2 裁决、证据归档。
4. **不构成 Enforce/生产准入依据。** `RUNTIME_IDENTITY_MODE=enforce`（G1B-C1）与 G1B-C4 仍需各自授权与证据；生产准入维持 `NOT ADMITTED`。
5. **建议顺序**：G-F2 卡（可与部署并行）→ 部署验证窗口（§10）→ 关窗双写口/三写口断言 → G-F1 关闭。

## 12. 关联文档

- 修复卡：[`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)
- 四眼证据：[`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §9/§10/§11
- 四眼验收卡：[`four-eye-real-acceptance-card.md`](./four-eye-real-acceptance-card.md)
- 未完成项：[`post-p1-open-items.md`](./post-p1-open-items.md) §4.3
- 上一轮 SEC 复评体例：[`sec-g1-b-remediation-review.md`](./sec-g1-b-remediation-review.md)、[`sec-g1-ol-review.md`](./sec-g1-ol-review.md)
