# TC-D3-FLT-01：`dsh.resource.*` 与 FLT 实现对账

- 任务：`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md`「TC-D3-FLT-01」（0.3 人日）
- 日期：2026-11-13（Asia/Shanghai）
- 作者：FLT 模块
- 依据：ADR-0008（`docs/adr/0008-dsh-resource-registration.md`，accepted，平台 ADR-10）；T4-FLT（`.tasks/approved/T4-FLT/task-order.md`，清单均未勾选）；TC-FLT-02（取消请求记录发起人与原因，mTLS 服务身份，已有实现与测试）；注册表 `.tasks/review/EAAGP-003/action-registry.json`；权限矩阵 `.tasks/review/EAAGP-003/permission-matrix.md`；建议契约 `architect/execution-pool-and-dsh-registration.md` §6 R-01～R-05。
- 范围：对账，**不改代码**（审计文档未要求本卡改实现）。
- 企业 CA / D-15：见同目录 `enterprise-ca-mtls-onboarding.md`，对应项目计划 **M4 实环境验证**。本表只引用，不重复接入步骤与实测用例。

---

## 1. 结论摘要

注册表里的三条 `dsh.resource.*` **均未实现对应路由和 `DSHResource` 实体**。权限矩阵对这三条的登记是「**无路由** → Registration PEP / Attestation verifier / Pool 状态机」（`permission-matrix.md` 约 L178–180）。T4-FLT 验收项 AC-1/AC-2/AC-3 因此都还不能在 `dsh.resource.*` 路径上取证。

已经落地、且容易被误认为「已经实现了资源注册/心跳/证明」的，是 **node / runtime_instance 级** 的 enrollment + 证书指纹 + 心跳。它们满足「节点入场」的一部分，但 **不等于** ADR-0008 的 `DSHResource` 注册、周期 attestation，也不等于契约中的心跳 v2。

本卡建议转出的后续卡（供 Manager 排期，本卡不新建代码）：

| 建议卡 | 内容 |
|---|---|
| FLT：DSHResource 表 + R-01/R-02/R-03 | 实现 `dsh.resource.register/attest/heartbeat` 与资源实体 |
| FLT：市场门禁接到资源状态 | `/api/v1/market/dsh/*` 按 AC-1/PR-28 鉴权（当前该前缀下几乎没有资源 API） |
| SEC+FLT：`NODE_IDENTITY` + 证明 TTL | ADR-0008 方案 A 的挑战响应；与 D-15 传输层 mTLS 分开验收 |
| D-15/M4 | 企业 CA 实环境测试，见接入说明 |

---

## 2. 账目表

状态取值：**已实现** / **部分实现（邻近能力）** / **缺口**。

### 2.1 注册表动作

| 注册的动作名 | 风险 | 建议路由（契约 R-0x） | 实现位置 | 状态 | 与审计/契约的差距 |
|---|---|---|---|---|---|
| `dsh.resource.register` | R2 | `POST /api/v1/market/dsh/resources/register`（R-01）认证：mTLS + enrollment token + Ed25519 挑战签名 | **无此路由。** 邻近：`POST /api/v1/nodes`（`governance/src/fleet-v1.ts`，enrollment token + 对端证书指纹 → `node` 表）；`POST /api/v1/runtime-instances`（同文件，登记 DSH 进程，无资源身份证明） | 缺口 | 无 `DSHResource` 行、无 `resourceId=tenant+node+instance`、无节点公钥挑战、无 `attestationDigest`/TTL、无 fleetTags/容量在资源对象上的登记。`idempotency-vector-mkt-draft.json` 已为该路径起草幂等向量，但实现未跟上。 |
| `dsh.resource.attest` | R2 | `POST /api/v1/market/dsh/resources/{id}/attest`（R-02）认证：mTLS + 挑战签名 | **无此路由。** 无 attestation 表、无 nonce/epoch 校验 | 缺口 | ADR-0008 / T4-FLT AC-2（证明过期 fail-closed）无法在该动作上验收。架构包还要求撤权时推进密钥版本使 attest 失效——没有 attest 实现可失效。权限矩阵预期「重放/过期 401」。 |
| `dsh.resource.heartbeat` | R1 | `POST /api/v1/market/dsh/resources/{id}/heartbeat`（R-03）认证：mTLS（Registered） | **无此路由。** 邻近：`POST /api/v1/nodes/:id/heartbeat`（只更新 `node.last_seen`）；`POST /api/v1/runtime-instances/:id/heartbeat`（更新 observed artifact/digest、status、`accept_new_tasks`、`last_heartbeat`，`fleet-v1.ts`） | 缺口（心跳 v2 未实现） | 契约心跳 v2 载荷含 `resourceId`、`attestationDigest`、`runtimeVersion`、容量（`maxConcurrentRuns/activeRuns/queueDepth`）、assignments、sessionLeases、`observedAt`（`execution-pool-and-dsh-registration.md` §5）。现有两条心跳都不携带证明摘要或中心侧容量口径，也不能按「超 3× 心跳 → UNREACHABLE」做资源门禁。 |

### 2.2 同域相关动作与对象（一并核对，避免漏项）

| 名称 | 建议路由 / 说明 | 实现位置 | 状态 | 差距 |
|---|---|---|---|---|
| `DSHResource` 实体 | ADR-0008 决策 1；T4-FLT 清单第一项 | 库中 **无** `dsh_resource` / `flt_dsh_resource` 表（`trust-root-contract.md` 规划表名 `flt_dsh_resource`，未建） | 缺口 | 资源状态机 REGISTERED/SUSPENDED/REVOKED 不存在；门禁没有事实来源。 |
| `mkt.resource.read` | R-04 `GET /api/v1/market/dsh/resources/{id}/attestation` | **无此路由。** 权限矩阵登记为「无路由」 | 缺口 | 管理面无法查询证明。 |
| `mkt.resource.manage` | R-05 `POST .../suspend`、`POST .../revoke` | **suspend：无路由。** revoke：工作区未提交的 `governance/src/sec-resource-revocation.ts` 提供 `POST /api/v1/market/dsh/resources/:resourceId/revoke`（SEC 主责，R-05 202 REQUESTED + 双人复核 + 安全事件号）。该实现按 `resource_id` 建 `sec_resource_revocation` 记录，**并不更新不存在的 DSHResource 状态**，也不能使 attest 失效。 | 部分实现（SEC 审批流，资源对象仍缺） | 吊销链路的「请求/审批」与「资源事实/门禁」尚未接上。基线回归中 `sec-resource-revocation.test.mjs` 7 条失败，属 SEC 工作区状态，本卡未改。 |
| 市场门禁 AC-1 / PR-28 | 全部 `/api/v1/market/dsh/*`：REGISTERED + 证明有效 + tenant 匹配；列表 200 空、动作 403 | 当前该前缀下已挂载的是：`POST/GET /api/v1/market/dsh/tool-events`（`flt-tool-events.ts`，节点工具事件，**没有**资源证明门禁）；以及上述未提交的 revoke。契约 R-07/R-08 的 `/api/v1/market/dsh/listings`、`/agents` **不存在**。存在的是另一套 `/api/v1/market/listings`（`governance/src/market/listing-api.ts`），目前只在 `governance/test/market-listing.test.mjs` 中挂载，主进程 `src/index.ts` 未见引入。 | 缺口 | T4-FLT AC-1「未注册资源不返回目录」无法按契约路径取证。tool-events 虽在 `/market/dsh/*` 下，鉴权是 `authorizeInstance`（已登记 node/instance），不是 DSHResource attestation。 |
| 心跳 v2 | 见 §2.1 `dsh.resource.heartbeat` | 仅有 node / runtime_instance 心跳 | 缺口 | 同上。 |
| mTLS 证明 | ADR-0008：mTLS 证书 + Ed25519 挑战 + tenant 绑定 | **部分实现（传输层与指纹登记）**：`governance/src/tls.ts`、`index.ts` 指纹映射；`migration-v31-mtls.sql`（`enrollment_tokens`、`node.certificate_fingerprint`、`enrollment_status`）；`fleet-v1.ts` 注册；node-agent `transport.mjs`。隔离测试：`governance/scripts/mtls-live-check.mjs`（**测试 CA**，`enterpriseCaVerified: false`）。 | 部分实现 | 缺挑战响应、证明 TTL、吊销/CRL、企业 CA 实环境（D-15，见接入说明）。Ed25519 在仓库里用于 **PackageRelease 验签**，不是节点身份。 |
| TC-FLT-02 服务身份 | 取消请求记录发起人与原因；服务身份只来自已验证 mTLS | `fleet-v1.ts` 取消路径；`flt-tool-cancel.test.mjs`；`index.ts` 的 `SERVICE_PRINCIPALS` | 已实现（取消/服务身份，不是 resource attest） | 与 `dsh.resource.attest` 不是同一条能力，不要算作 attest 已完成。 |
| 企业 CA 前置（D-15） | M4 实环境测试 | 文档：`enterprise-ca-mtls-onboarding.md`。代码仍是单文件 `MTLS_CA_FILE`。 | 文档已落盘；实环境 NOT RUN | 按审计要求不在本表展开。 |

### 2.3 邻近实现清单（避免重复建设时找错入口）

| 能力 | 文件 | 说明 |
|---|---|---|
| enrollment token 签发 | `governance/src/fleet-v1.ts` `POST /api/v1/enrollment-tokens` | 一次性、可绑 nodeId、租户来自认证上下文 |
| 节点注册 / 换证 | 同文件 `POST /api/v1/nodes` | 指纹只从 TLS socket 取 |
| 节点心跳 | `POST /api/v1/nodes/:id/heartbeat` | 只碰 `last_seen` |
| 实例登记 / 心跳 | `POST /api/v1/runtime-instances`、`.../:id/heartbeat` | 部署事实（ADR-0005 ready），不是资源门禁事实 |
| 节点侧入场 | `node-agent/node-agent.mjs`（`ENROLLMENT_TOKEN`、`POST /nodes`）、`transport.mjs` | 控制面请求共用 mTLS |
| 资源吊销审批（SEC，未提交） | `governance/src/sec-resource-revocation.ts`、`db/migration-v31-sec-resource-revocation.sql` | R-05 请求面 |
| 工具事件 | `governance/src/flt-tool-events.ts` | `/api/v1/market/dsh/tool-events`，非资源注册 |

---

## 3. 与 T4-FLT 验收的对照

| AC | 条件 | 当前 | 备注 |
|---|---|---|---|
| AC-1 | 未注册资源不返回目录 | 缺口 | 没有 DSH 市场目录路由，也没有资源状态可判定「未注册」 |
| AC-2 | attestation 过期 fail-closed | 缺口 | 没有 attest TTL |
| AC-3 | 池容量/标签可查询 | 缺口（本卡未展开池 API） | 不属于三条 `dsh.resource.*`，但同在 T4-FLT 清单；池归属与容量口径见既有 FLT 评审/决策，不在本卡改代码 |

T4-FLT 清单：DSHResource 表与 API、attestation、复证/轮换/吊销、ExecutionPool、市场门禁、测试——**均未勾选**，与本账一致。

---

## 4. 建议的缺口转卡（供 Manager）

1. **实现 `DSHResource` + `dsh.resource.register/attest/heartbeat`**，路由按 R-01～R-03；表结构按 ADR-0008 / 执行池契约 §4.1；心跳载荷按 §5。验收至少覆盖：注册幂等、挑战防重放、证明过期 fail-closed、心跳携带 digest 与容量。
2. **把 `/api/v1/market/dsh/*` 接到资源门禁**（含已有的 tool-events，避免该前缀成为门禁例外）。列表 200 空、动作 403，服务端解析资源身份。
3. **与 SEC 对齐**：`NODE_IDENTITY` 验签、R-05 吊销如何改资源状态与证明；企业 CA 实环境按 D-15/M4、接入说明执行，不在本卡重复。

本卡完成标准：对账表落盘。上述转卡需 Manager 立项后另排。
