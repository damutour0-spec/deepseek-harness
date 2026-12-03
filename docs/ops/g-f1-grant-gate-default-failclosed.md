# G-F1：Grant 写口默认 fail-closed（`MARKET_GRANT_ENABLED` 空值关闭）

- 日期：2026-12-02（Asia/Shanghai）
- 状态：**CLOSED (real SSO verified)**（2026-12-03：已随 AP-1 部署 `92f05d7`；SEC 代码复评 PASS；黄国庆 `00001509` 真人 SSO 五写 5/5 `403 FEATURE_DISABLED`、G-F2 submit 亦 403，业务表零写入；SEC/QA 复核 D-1/D-2/D-4 修正后关闭，见 §8）
- 验证证据：部署 [`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md)；真人 SSO [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)；复核 [`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md)、[`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md)
- 授权：Human 2026-12-02 授权 G-F1 代码修复（只代码+测试+评审，不含部署）
- 修复提交：本文件与 `governance/src/market/grant.ts`、`governance/test/market-grant.test.mjs` 同一提交
- 关联：`four-eye-real-acceptance-evidence.md` §9/§10、`four-eye-real-acceptance-card.md`、`post-p1-open-items.md` §4.3

## 1. 背景（G-F1）

2026-12-02 四眼验收关窗后，`MARKET_GRANT_ENABLED` 已为 `UNSET`，但两次探针
`POST /api/v1/market/agent-grants` 分别返回 `400 IDEMPOTENCY_KEY_REQUIRED`、`400 GRANT_VERSION_REQUIRED`，
**越过写门**，未返回 `403 FEATURE_DISABLED`（证据：`four-eye-real-acceptance-evidence.md` §9；
服务器证据 `08-write-probe.txt`、`09-window-close-assessment.md`）。

根因：`governance/src/market/grant.ts::isMarketGrantEnabled()` 旧实现对空值返回 `true`（fail-open），
与 `isMarketListingEnabled()` 的 fail-closed 口径不一致。关窗后 Grant 写口仍开放，授权真人可继续产生
Grant 草稿（无 SEC `APPROVED` 时 Grant 不生效，但写口未冻结）。

定性：**既有 fail-open 默认，非四眼窗口引入**；本次按 G-F1 代码修复卡处理。

## 2. 改动

| 文件 | 改动 |
|---|---|
| `governance/src/market/grant.ts` | `isMarketGrantEnabled()` 空值/空串/空白 → `false`；仅 `true|1|on|yes` 返回 `true`；注释补 G-F1 根因、旧行为兼容说明与读路径/Listing 边界 |
| `governance/test/market-grant.test.mjs` | 新增 G-F1 用例（纯函数矩阵 + 五写路由 403 + 读路径 200/404 + 显式 true 正常校验/写入 + 显式 false 403） |
| `governance/.env.example` | `MARKET_GRANT_ENABLED` 注释改为默认关闭、显式 true 才开放 |
| `governance/README.md` | UsageGrant API 段由「默认开启」改为「默认关闭（fail-closed，G-F1）」 |
| `docs/ops/post-p1-open-items.md` | G-F1 登记 `FIXED / PENDING SEC REVIEW` 并加 §4.3 |
| `docs/ops/four-eye-real-acceptance-evidence.md` | §9 补修复状态；§10 第 5 项同步 |
| `docs/ops/four-eye-real-acceptance-card.md` | 顶部 G-F1 注记补修复状态（未部署） |

### 2.1 判定矩阵（`isMarketGrantEnabled`）

| env 值（`MARKET_GRANT_ENABLED` 或别名 `market.grant.enabled`） | 旧行为 | 新行为 |
|---|---|---|
| 未设置 / `''` / 空白 | **开启**（fail-open） | **关闭** |
| `true` / `1` / `on` / `yes`（大小写不敏感） | 开启 | 开启（显式语义保留） |
| `false` / `0` / `off` / `no` | 关闭 | 关闭（显式语义保留） |
| 其它任意不可识别值（如 `enabled`、拼写错误） | 关闭 | 关闭（不因拼写错误意外开启） |

规范化：`trim()` + `toLowerCase()`，与 Listing gate 同口径。

## 3. 调用点审查（grant API / 服务 / 路由）

| 位置 | 类型 | 是否受 gate | 结论 |
|---|---|---|---|
| `POST /api/v1/market/agent-grants`（`grant-api.ts`） | 写 | 是 | 首行 `assertWritesEnabled(enabled)`，先于 `requireAction` / 身份 / 租户 / 请求体校验 → 默认 `403 FEATURE_DISABLED` |
| `POST /api/v1/market/agent-grants/:grantId/submit` | 写 | 是 | 同上（提交审批，K2 每次换 key） |
| `POST /api/v1/market/agent-grants/:grantId/revoke` | 写 | 是 | 同上 |
| `POST /api/v1/market/agent-grants/:grantId/expire` | 写 | 是 | 同上 |
| `POST /api/v1/market/agent-grants/:grantId/activate` | 写（过渡入口） | 是 | 同上 |
| `GET /api/v1/market/agent-grants` / `GET /:grantId` | 读 | **否** | 读路径不受影响；详情仍走 `mkt.grant.read` 或申请人本人判定 |
| `grant.ts` 服务函数（`createGrant` / `submitGrant` / `revokeGrant` / `expireGrant` / `activateGrant`） | 服务 | 否（由 HTTP 层统一 gate） | 仅被上述已 gate 的路由与本行下方 Application 路径调用；本次不改服务签名/语义 |
| `application.ts` 提交（`createGrantInTx` + `submitGrantInTx`） | 写（间接创建 Grant） | **是（G-F2，2026-12-02）** | 已修复：HTTP submit 路由 + `submitApplication` 双层检查 `MARKET_GRANT_ENABLED`，关闭时 `403 FEATURE_DISABLED`；见 [`g-f2-application-submit-grant-gate.md`](./g-f2-application-submit-grant-gate.md)（未部署） |
| `index.ts::buildGovernanceApp` | 装配 | — | `registerGrantApi` / `registerListingApi` 各自显式注册；本次未改装配 |
| `isMarketListingEnabled()`（`listing.ts`） | — | — | **行为不变**（空值仍 `false`，仅显式 true 开启） |

边界说明：`isMarketGrantEnabled()` 只控制写 API；`grantSnapshotForSession`（DELIV 上游读投影）与 GET 读路径不读取该开关。

## 4. 兼容性与部署

### 4.1 兼容性

- 显式 `true` / `false` 语义**不变**；受控窗口脚本与 `.env.prod` 中已显式写入 `MARKET_GRANT_ENABLED=true` 的流程不受影响。
- **旧行为差异**：2026-12-02 之前「未设置 = 开启」；升级后「未设置/空值 = 关闭」。未显式配置的环境，Grant 写口会自动关闭——这正是 G-F1 的修复目标，不是回归。
- 回滚注意：回滚本提交会恢复 fail-open。若回滚且不重新部署修复，必须显式设置 `MARKET_GRANT_ENABLED=false` 才能冻结 Grant 写口。
- 无数据库迁移、无 schema 变更；Listing gate 与读路径均不变。

### 4.2 部署步骤（**NOT RUN**，需单独授权窗口）

1. 备份 `.env.prod` 并记录 sha256/行数（不改配置；本节仅说明如何安全部署代码）。
2. 重建 governance 镜像（`tsc` 产物包含新 `dist/market/grant.js`）并 `docker compose ... up -d --no-deps governance`。
3. 断言容器 env：`MARKET_GRANT_ENABLED` 为 `UNSET` 或显式值，与部署前一致（部署不改 env）。
4. 关窗态探针：`POST /api/v1/market/agent-grants`（不带 Idempotency-Key）应返回 **`403 FEATURE_DISABLED`**（旧版本此探针返回 `400 IDEMPOTENCY_KEY_REQUIRED`，即 G-F1 现象）；`GET /api/v1/market/agent-grants` 应返回 200。
5. 受控窗口回归：显式 `MARKET_GRANT_ENABLED=true` 后创建/提交 Grant 正常；关闭后写口 403、读口 200。
6. Listing 写口探针保持 403 `FEATURE_DISABLED`（行为不变）。

### 4.3 回滚

- 代码回滚：revert 本提交并重建镜像；无迁移回滚。
- 回滚后写口恢复 fail-open（历史行为）；若目的是冻结写口，保持修复版本并显式 `MARKET_GRANT_ENABLED=false`，或回滚同时显式设置 `false`。

## 5. 测试与证据（本地，Windows，Node `C:\Program Files\nodejs\node.exe` v24.19.0）

| 命令（workdir `governance/`） | 结果 |
|---|---|
| `& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0**（tsc=0） |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-grant.test.mjs` | **16/16 pass**（新增 G-F1 用例；共 16 项） |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-listing.test.mjs` | **11/11 pass**（Listing gate 行为不变） |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-subscription.test.mjs` | **15/15 pass** |
| `& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-application.test.mjs` | **9/11 pass，2 fail（pre-existing，与 G-F1 无关）**：`MK-02/04` 与 `APPLICATION_ALREADY_GRANTED` 在 `activate` 处 `409 GRANT_CONCURRENT_STATE: approval status PENDING`。原因：four-eye 提交 `2218c1b`（2026-11-30，Grant 审批 requiredApproverCount=2）晚于该套件最后更新 `6414dd7`（2026-11-25），套件 `approve()` 仍只投单票，两票前审批保持 `PENDING`。本次改动只影响 `isMarketGrantEnabled()` 空值默认，且该套件在 `before()` 显式设 `MARKET_GRANT_ENABLED=true`，故不构成回归；已登记为剩余项 |

本地测试使用 `embedded-postgres`（测试夹具，不是生产验收）；所有 HTTP 断言为真实 Fastify 注入。

G-F1 关键断言（`test/market-grant.test.mjs`）：

- `MARKET_GRANT_ENABLED` UNSET：`isMarketGrantEnabled()` → `false`；`POST /agent-grants`（含缺 Idempotency-Key、缺 action、合法草稿）一律 `403 FEATURE_DISABLED`；五个写路由一致。
- 读路径：`GET /agent-grants` → 200；`GET /agent-grants/{不存在}` → 404 `GRANT_NOT_FOUND`（不是 403，证明未被写门拦截）。
- 显式 `true`：缺 `Idempotency-Key` → `400 IDEMPOTENCY_KEY_REQUIRED`（进入正常校验）；合法草稿 → 201。
- 显式 `false`：`403 FEATURE_DISABLED`。
- 纯函数矩阵：`''` / 空白 / 未设置 → false；`true|TRUE|1|on|yes` → true（含别名）；`false|0|off|no|enabled|garbage` → false。

## 6. NOT RUN / 未覆盖

1. **部署**：未重建镜像、未重启容器、未做生产探针（`403 FEATURE_DISABLED` 仅本地验证）。（2026-12-03 已由 AP-1 部署 + A 真人 SSO 补证，见 §8）
2. **配置**：未改 `.env.prod`、未改 compose、未开/关任何 gate。
3. **SEC 评审**：G-F1 修复未提交 SEC 评审；Application 间接写 Grant 已由 **G-F2** 修复（2026-12-02，代码/测试/文档完成，**未部署**，待复评）。（SEC 复评与 G-F2 复评已于 2026-12-02 完成，见 §8）
4. **生产回归**：未在生产 Postgres/真实 SSO 环境回归；本地使用 embedded-postgres 夹具。
5. **`p1-mkt-application` 2 项 pre-existing 失败**：未修复（超出 G-F1 范围），需另卡更新单票夹具为双人四眼。
6. 真实四眼窗口未重跑；G-F1 的生产“关窗态 403”证据原待部署后补——**2026-12-03 已补**（A 真人 SSO 五写 5/5 403，见 §8）。

## 7. 剩余项（2026-12-02 历史记录；2026-12-03 已关闭，见 §8）

- **PENDING SEC REVIEW**（历史）：本次 fail-closed 语义；Application 间接写 Grant 已按 G-F2-a 修复（`submitApplication` 检查 Grant gate，见 [`g-f2-application-submit-grant-gate.md`](./g-f2-application-submit-grant-gate.md)），待 SEC 复评。
- 部署窗口与生产 403 探针（需 Human 授权）。
- `p1-mkt-application` 套件四眼夹具更新（2 项 pre-existing 失败）。
- 可选运维改进：关窗脚本同时断言 Listing 与 Grant 两个写口均 `403`（原建议 3）。

## 8. 关闭记录（2026-12-03）

- **原状态**：`FIXED / VERIFIED (real SSO)`；SEC 代码复评 PASS，SEC/QA 复核 `CONDITIONAL PASS`。
- **关闭依据**：
  1. 已随 AP-1 部署到生产（`92f05d7`，生产镜像 `sha256:48684e18…`；容器 `StartedAt=2026-12-02T05:59:46Z`、`RestartCount=0`）；
  2. 真人 `00001509`（`human`/`tenant-a`，本人企微 SSO）五写 create/submit/revoke/expire/activate **5/5 `403 FEATURE_DISABLED`**，G-F2 submit 亦 `403`；服务端日志与 `authorization_decisions` 同一 requestId 可对账；
  3. 业务表零写入（`market_grant` 19 / `market_listing` 17 / `approvals` 33 / `approval_decisions` 34 不变，探针 ID 0 行）；`authz_log` +2 为节点 attest；
  4. 证据归档：[`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md)、[`sec-qa-ap-1-real-sso-review.md`](./sec-qa-ap-1-real-sso-review.md)、[`qa-ap-1-real-sso-countersign.md`](./qa-ap-1-real-sso-countersign.md)。
- **状态**：**G-F1 → `CLOSED (real SSO verified)`**。
- **边界**：关闭仅表示“Grant 写口在关窗态被真实主体验证为 403 且零业务写入”，**不构成** C1 enforce、四眼、AP-2 或生产准入（仍 `NOT ADMITTED`）；QA 签署为单 Agent，第二人签字仍 PENDING（如需双签）。

## 9. 关联文档

- [`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §6/§9/§10
- [`four-eye-real-acceptance-card.md`](./four-eye-real-acceptance-card.md)
- [`post-p1-open-items.md`](./post-p1-open-items.md) §4.3
- [`post-p1-execution-evidence.md`](./post-p1-execution-evidence.md)（受控窗口证据）
- [`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §10/§11
