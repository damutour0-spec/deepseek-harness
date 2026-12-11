# 真实四眼验收证据（Listing + Grant，tenant-a）

- 复核时间：2026-12-02 11:16–11:26 CST（2026-12-02T03:16–03:26Z）
- 受控窗口：2026-12-02 10:39:17 CST 开（`20261202T023917Z`），11:21:28 CST 关（`20261202T032128Z`）
- 执行：EAAGP 执行 Agent（Human/Manager 授权）；**本 Agent 未创建审批、未投票、未代签**
- 环境：`10.0.6.185`；`deploy-governance-1`（镜像 `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490`）、`deploy-postgres-1`（`mfg_governance`）
- 结论：**两链服务端事实 PASS**（2026-12-02）；关窗按基线完成，Listing 写口 403；**Grant 写口登记 OPEN FINDING G-F1**（见 §9；该 finding 已于 2026-12-03 由 AP-1 部署 + A 真人 SSO 补证关闭，见 §10 第 5 项）；生产准入仍 **NOT ADMITTED**
- 服务器证据：`/opt/eaagp/evidence/four-eye-real-acceptance/20261202T023917Z/`（`SHA256SUMS.final`）
- 本地证据：三人身份截图 [`docs/evidence/four-eye-2026-12-02/`](../evidence/four-eye-2026-12-02/README.md)（E1 截图部分，2026-12-02 入库）

> **证据边界**：本文件 §1–§8 复核的是数据库、审计与 API/容器事实。两票的 `decision_source=API`，与 Console/API 投票一致。
> 三名真人的身份**截图**已于 2026-12-02 补充入库（§1.1）；但 `/auth/me` JSON 未入库，**不同设备/会话互异未被技术性证明**；
> 负向路径与审批 UI 交互仍未复验（§10）。
> 夹具清理由 ops 在容器内用短期 JWT 执行（不打印 token），审计 actor 为 `00002018`（下架）与 `00001509`（撤销）；这是**收尾动作，不是审批或投票**。

## 1. 结论

| 判据 | Listing 链 | Grant 链 |
|---|---|---|
| 审批状态 | `APPROVED` | `APPROVED` |
| 需求票数 / 已收 / 不同主体 | 2 / 2 / **2** | 2 / 2 / **2** |
| 申请人 | `00002018` | `00001509` |
| 两票主体 | `00001509` + `10043051` | `00002018` + `10043051` |
| 申请人是否投票 | 否 | 否 |
| payloadHash | `MATCH` | `MATCH` |
| 业务对象 | `lst_ea9146dd4dfa4900` `PUBLISHED` | `agr.mx5jmjad76099a2bc060` `ACTIVE` |
| 最终夹具处置 | `UNLISTED` | `REVOKED` |
| 审批/决策/审计保留 | 是 | 是 |

## 1.1 E1 三人身份截图（2026-12-02 补充入库）

| 账号 | 姓名（映射来源见下） | 截图文件（sha256） | 截图中 `roles=` | 与配置一致性 |
|---|---|---|---|---|
| `00002018` | 刘国良 | [`e1-auth-me-00002018.webp`](../evidence/four-eye-2026-12-02/e1-auth-me-00002018.webp)（`e530c181088089ba188c079fbfb4d42b60771d0ea1580183a96e2d9bf49baed1`） | `admin, mkt-grant-approver` | 一致 |
| `00001509` | 黄国庆 | [`e1-auth-me-00001509.webp`](../evidence/four-eye-2026-12-02/e1-auth-me-00001509.webp)（`e81ac1b76a79766e93bfa9cd2761e4a617a5d3bd7a623110fb160e2fcce71aaa`） | `admin, mkt-listing-reviewer` | 一致 |
| `10043051` | 郑茂 | [`e1-auth-me-10043051.webp`](../evidence/four-eye-2026-12-02/e1-auth-me-10043051.webp)（`f900180fcc6295874d43925ea439b3e99e088b2d7551de6c0d41ae99157810d3`） | `mkt-listing-reviewer, mkt-grant-approver` | 一致（无 `admin`） |

- **页面**：Console「岗位与发布 → SEC 双票审批」（`SEC FOUR-EYES / APPROVALS`）；三张身份行均为
  「当前身份（只读，来自 `/auth/me`）」，租户 `tenant-a`；身份行全文逐字转录见证据包 README §2。
- **时间**：截图内**无系统时间戳**；附件入库 mtime 为 `2026-12-02 10:25:33`（`00002018`）与
  `10:30:43`（`10043051`、`00001509`）CST，均早于开窗 `10:39:17`。截图时间只能以该 mtime 与服务器审计/窗口记录为锚。
- **三重核对**：截图 `roles` ↔ `users`/角色表 ↔ [`four-eye-sso-readiness.md`](./four-eye-sso-readiness.md) §2 配置，
  三方一致；**姓名不由截图证明**——截图只显示账号 ID，姓名来自 `users` 表与企业微信 `user/get` 只读核对
  （[`four-eye-account-10043051.md`](./four-eye-account-10043051.md)、
  [`four-eye-identity-00001481-2026-12-01.md`](./four-eye-identity-00001481-2026-12-01.md)）。
- **边界（不得过度声明）**：三张截图的计数卡与列表均为 `0` /「没有匹配的审批」，**无审批或投票痕迹**，
  因此本包**不是** E2–E9 的证据；`/auth/me` JSON 未入库，「不同设备/会话」未被技术性证明。
  E1 结论记为 **截图部分 PASS / JSON 与设备独立性 `NOT VERIFIED`**。

## 2. Listing 链

| 项 | 值 |
|---|---|
| 审批 ID | `apr.mx5ixx4b.48a8f17292e649b6` |
| 类型 | `market-listing-review` |
| 状态 / 票数 | `APPROVED`；`required=2`、`received=2`、`distinct=2` |
| 申请人 | `00002018` |
| 审批 `activationState` | `ACTIVATION_PENDING`（审批事实；业务流程由 MKT 发布） |
| `payloadHash` | `sha256:c33fb303bdcd2879c7d338c57b5e64dc7852393ea692b31873be7280c08b9bdc` |
| 创建 / 决策 | `2026-12-02T02:46:13.737Z` / `2026-12-02T02:51:05.194Z` |
| 决策 1 | `00001509` `APPROVE` `API` `2026-12-02T02:49:30.798Z` |
| 决策 2 | `10043051` `APPROVE` `API` `2026-12-02T02:51:05.194Z` |

| Listing | 值 |
|---|---|
| ID / 标题 | `lst_ea9146dd4dfa4900` / `TEST_FIXTURE_FOUR_EYE_20261201` |
| 最终状态 | `PUBLISHED`（`2026-12-02T02:54:46.995Z`，publisher `00002018`） |
| 发布 revision | `lrev_002`，`revision_digest=sha256:4e99b480a29beadc62f127ff0af37a30f0eba8e548e93c5a104180a9754c1734` |
| release | `rel.1796089372559`，`release_content_digest=sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538` |
| evaluation | `evr.1796089372536`，digest 同上 |
| revision `payload_hash` | `sha256:c33fb303…`（与审批逐字一致） |

## 3. Grant 链

| 项 | 值 |
|---|---|
| 审批 ID | `apr.mx5jmjan.3504407abfb94405` |
| 类型 | `market-agent-grant` |
| 状态 / 票数 | `APPROVED`；`required=2`、`received=2`、`distinct=2` |
| 申请人 | `00001509` |
| 审批 `activationState` | `ACTIVATION_PENDING`（Grant 已由 MKT 激活为 `ACTIVE`，审批行不追写） |
| `payloadHash` | `sha256:ff4bb5de68054fb9f1bd2715ed8ef521c3e868191238e6b5b99bc9b7bf8a2a3e` |
| 创建 / 决策 | `2026-12-02T03:05:22.222Z` / `2026-12-02T03:12:32.901Z` |
| 决策 1 | `00002018` `APPROVE` `API` `2026-12-02T03:08:44.652Z` |
| 决策 2 | `10043051` `APPROVE` `API` `2026-12-02T03:12:32.901Z` |

| Grant | 值 |
|---|---|
| ID | `agr.mx5jmjad76099a2bc060` |
| 最终状态 | `ACTIVE`（`2026-12-02T03:15:33.479Z`） |
| 绑定 Listing | `lst_ea9146dd4dfa4900` / `lrev_002` / `sha256:4e99b480…` |
| release | `rel.1796089372559` / `sha256:704f7be9…` |
| role package | `role.qms-e2e@2.0.0` / `sha256:7a8e8a79…` |
| evaluation | `evr.1796089372536` / `sha256:704f7be9…` |
| `capability_digest` | `sha256:7e8f43729037903461c78cc62603a06c05f71427f9870ee5d781f212f766f2a0` |
| `subject_digest` | `sha256:1d2a21dc4b618cb3af25642d2daea61fb0e909b0c0fde769bc6884eaa8a9a741` |
| `approval_payload_hash` | `sha256:ff4bb5de…`（与审批逐字一致） |

## 4. payloadHash 对照

| 对象 | approval `payload_hash` | 业务对象落库 | 审计 `payloadHashResult` |
|---|---|---|---|
| Listing | `sha256:c33fb303bdcd2879c7d338c57b5e64dc7852393ea692b31873be7280c08b9bdc` | revision `payload_hash` 同值 | 1502 / 1504 = `MATCH` |
| Grant | `sha256:ff4bb5de68054fb9f1bd2715ed8ef521c3e868191238e6b5b99bc9b7bf8a2a3e` | `approval_payload_hash` 同值 | 1512 / 1514 = `MATCH` |

## 5. 审计

`authz_log` 相关行 **1500–1518**（连续，`allowed=t`）：

| ID | actor | action | 说明 |
|---|---|---|---|
| 1500 | `00002018` | `sec.approval.request` | Listing 审批创建，payloadHash `c33fb303…` |
| 1501 / 1502 | `00001509` | `sec.approval.decide` | nonce 签发；第 1 票 `1/2`、`PAYLOAD_HASH MATCH`、`pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED` |
| 1503 / 1504 | `10043051` | `sec.approval.decide` | nonce 签发；第 2 票 `2/2`、`APPROVED`、`distinctApprovers=2` |
| 1505 | `00002018` | `mkt.listing.publish` | `LISTING_PUBLISHED`，`lrev_002` |
| 1506–1510 | `00001509` | `mkt.grant.request` | Application/Grant 草稿、提交、审批创建，payloadHash `ff4bb5de…` |
| 1511 / 1512 | `00002018` | `sec.approval.decide` | nonce；第 1 票 `1/2`、`MATCH` |
| 1513 / 1514 | `10043051` | `sec.approval.decide` | nonce；第 2 票 `2/2`、`APPROVED`、`distinctApprovers=2` |
| 1515 | `00001509` | `mkt.grant.manage` | `GRANT_ACTIVATED`，capability/subject digest 记录 |
| 1516 | `00001509` | `mkt.grant.manage` | Application 投影 `SUBMITTED→APPROVED` |
| 1517 | `00002018` | `mkt.listing.unlist` | 清理，reason `TEST_FIXTURE_FOUR_EYE_20261201` |
| 1518 | `00001509` | `mkt.grant.revoke` | 清理，reason `TEST_FIXTURE_SCOPE`，epoch=1 |

- `runtime_audit_event`：按 Listing/Grant/审批 ID 检索 **0 行**；本链是治理写 API，不以运行时资产访问事件记录。
- 无第三人投票、无同一人两票、无申请人自批的 `allowed` 行。

## 6. 关窗

| 检查 | 结果 |
|---|---|
| `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| 行数 / `MARKET_*` | 46 / 0 |
| `cmp` 备份 | `BYTE_IDENTICAL=true` |
| governance | `compose_rc=0`；容器 `6b3a06378bb2d740903a6e1d4773ed82d10ebb4a9f47622cce389b2b0bc8b8eb`，`running restarts=0`，镜像未变 |
| healthz 8080 / 4433 SNI | 200 / 200 |
| 容器 `MARKET_LISTING_ENABLED` | `UNSET` |
| 容器 `MARKET_GRANT_ENABLED` | `UNSET` |
| Listing 写口探针 | **403 `FEATURE_DISABLED`**（requestId `658362d3-b6d7-4fe0-a0c6-4484cb574f67`） |
| 探针落库 | `WINDOW_CLOSED_PROBE` 计数 0 |

备份：`/opt/eaagp/deploy/.env.prod.bak-four-eye-window-20261202T023917Z`（同 sha）。
开窗时 sha 为 `59f92bec…`（49 行、`MARKET_*`=2，容器重建于 `02:42:25Z`）。
`2026-12-02T03:26:01Z` 最终复核：sha 仍 `044eb636…`、`BYTE_IDENTICAL=true`、healthz 8080/4433=200、容器 env 仍 UNSET、审批/决策/夹具终态不变（`10-final-verification.txt`）。

## 7. 夹具清理

| 对象 | 处置 | 证据 |
|---|---|---|
| Listing `lst_ea9146dd4dfa4900` | `UNLISTED`（`2026-12-02T03:21:05.342Z`），reason `TEST_FIXTURE_FOUR_EYE_20261201` | 审计 1517；`06-post-cleanup.txt` |
| Grant `agr.mx5jmjad76099a2bc060` | `REVOKED`（`2026-12-02T03:21:05.372Z`），reason `TEST_FIXTURE_SCOPE`，revoked_by `00001509`，epoch=1 | 审计 1518；`06-post-cleanup.txt` |
| 关联 Session | **0 行**（`market_session` 按 listing/grant/resource 查询） | `04-sessions.txt` |
| 关联 Subscription | 0 行 | `06-post-cleanup.txt` |
| 审批 / 决策 / 审计 | 全部保留：两审批仍 `APPROVED`，4 条决策不变 | `06-post-cleanup.txt` |

清理必须在关窗前执行（写 API 需要 gate）；本次顺序为「清理 → 关窗」。

## 8. 证据文件

服务器目录：`/opt/eaagp/evidence/four-eye-real-acceptance/20261202T023917Z/`

| 文件 | 内容 |
|---|---|
| `01-approvals.txt` | 两审批、4 条决策、distinct=2 |
| `02-listing-grant.txt` | Listing/Revision/Grant 全字段（含 release/digest/payload） |
| `03-audit-authz.txt` | `authz_log` 1500–1518、`runtime_audit_event`（0 行） |
| `04-sessions.txt` | 关联 Session 0 行 |
| `05-cleanup.txt` | 清理 API 请求/响应 JSON |
| `06-post-cleanup.txt` | 清理后审批/决策/Listing/Grant/审计复核 |
| `07-window-close.txt` | 关窗 sha、cmp、重建、healthz、容器 env |
| `08-write-probe.txt` | Listing 403；Grant 探针 400（见 G-F1） |
| `09-window-close-assessment.md` | 关窗评估与 G-F1 |
| `10-final-verification.txt` | 关窗后最终复核（sha/env/health/DB 终态） |
| `window-open/` | 开窗日志、sha 账本、容器启动日志 |
| `SHA256SUMS.final` | 以上文件逐文件 sha256 |

**本地补充证据（不在服务器目录内）**：三人身份截图
[`docs/evidence/four-eye-2026-12-02/`](../evidence/four-eye-2026-12-02/README.md)，
含 3 个 `.webp`（逐字节复制自聊天附件对象库，未重编码）+ `SHA256SUMS.txt` + README，对应 §1.1（E1）。

## 9. 历史 OPEN FINDING G-F1：Grant 写口 UNSET 时默认开启（已于 2026-12-03 关闭）

已部署 `/app/dist/market/grant.js` 的 `isMarketGrantEnabled()` 对空值返回 `true`（注释明示“默认开启写作”）；`isMarketListingEnabled()` 对空值返回 `false`。

- 关窗后 `MARKET_GRANT_ENABLED` 已 UNSET，但 `POST /api/v1/market/agent-grants` 两次探针分别为 `400 IDEMPOTENCY_KEY_REQUIRED`、`400 GRANT_VERSION_REQUIRED`，均**越过 gate**，未返回 `403 FEATURE_DISABLED`。
- 定性：既有 fail-open 默认，**非本次窗口引入**；无 SEC `APPROVED` 时 Grant 不生效，但授权真人仍可产生 Grant 草稿。
- 决策（2026-12-02，Human/Manager）：**保留基线 `044eb636…`，不改为显式 false**；登记为 OPEN FINDING。
- **2026-12-02 时点状态：`OPEN`**（代码 `FIXED` / SEC 独立复评 `CONDITIONAL` / 当时未部署）。当时生产旧镜像 `sha256:1e01f243…`
  仍为 fail-open，故当时不可关闭；关闭条件 = 部署修复镜像 + 生产双写口 403 探针 + 无写入证据
  （[`sec-g-f1-review.md`](./sec-g-f1-review.md) §10）。该条件已于 2026-12-03 满足并关闭，见下方 2026-12-03 关闭条。
- **2026-12-02 代码修复（未部署）**：`isMarketGrantEnabled()` 空值改 fail-closed（仅显式 `true|1|on|yes` 开启），
  五个 Grant 写路由在默认状态下返回 `403 FEATURE_DISABLED`，读路径与 Listing gate 不变；单测/tsc 证据见
  [`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)。状态 `FIXED / PENDING SEC REVIEW`
  （`post-p1-open-items.md` §4.3）；部署与生产探针 **NOT RUN**。
- **2026-12-03 关闭**：AP-1 部署（镜像 `sha256:48684e18…`）+ A 真人 SSO（`00001509`）五写 5/5 `403`、业务表零写入；G-F1 → `CLOSED (real SSO verified)`，G-F2 → `CLOSED (A verified 403+code; B verified details)`。见 [`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §10、[`qa-ap-1-real-sso-countersign.md`](./qa-ap-1-real-sso-countersign.md)。
- 建议（需单独授权，不在本次执行）：
  1. 代码修复卡：`isMarketGrantEnabled()` 空值改 fail-closed，补单测，重建镜像；修复前任何“Grant 写口冻结”必须显式 `MARKET_GRANT_ENABLED=false` 并接受 sha 变更。（2026-12-02 已修复，**未部署**）
  2. 或基线显式化卡：`.env.prod` 增加 `MARKET_GRANT_ENABLED=false`，生成新基线并重取证。
  3. 关窗脚本增加“两写口 403”断言，避免只测 Listing。

## 10. NOT RUN / 未覆盖

1. 负向未执行：同一人第二票 `409 APPROVAL_SECOND_APPROVER_REQUIRED`、申请人自批 `403 APPROVAL_SOD_VIOLATION`、nonce 复用拒绝——**NOT RUN**；本次审计无 `allowed=f` 的 DENY 行。
2. `REJECT` 真实后端路径、审批列表分页、withdraw：**NOT RUN**。
3. 三名真人身份截图已入库（§1.1）；但 `/auth/me` JSON、独立设备/会话互异、审批 UI 交互仍 **NOT VERIFIED / NOT RUN**。
4. 生产准入：**NOT ADMITTED**，未改变。
5. G-F1 修复：代码/测试/文档完成（2026-12-02）；**2026-12-03 已由 AP-1 部署 + A 真人 SSO 补证关闭**（五写 5/5 `403`、业务表零写入；G-F1 → `CLOSED (real SSO verified)`，G-F2 → `CLOSED (A verified 403+code; B verified details)`），见 [`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §10。原“部署与生产 403 探针 NOT RUN”为 2026-12-02 历史状态。

## 11. 回滚与后续

- 窗口回滚已执行（§6）；备份文件保留，可按 [`four-eye-window-plan-a-2026-12-02.md`](./four-eye-window-plan-a-2026-12-02.md) §4.2 重新开窗。
- 本次不改代码、不重建镜像，无代码回滚项；镜像仍为 `sha256:1e01f243…`。
- 夹具处置为单向：Listing 无 relist、Grant 已 `REVOKED`，不重开；审批/决策/审计按证据保留。
- 后续卡（2026-12-02 时点）：G-F1 部署验证（优先，代码已修复待部署）——已于 2026-12-03 由 AP-1 部署 + A 真人 SSO 补证完成并关闭（§9）；可选“关窗双写口断言 + 夹具清理 CLI”运维改进卡。

## 12. 关联文档

- 任务卡：[`four-eye-real-acceptance-card.md`](./four-eye-real-acceptance-card.md)
- E1 身份截图包：[`docs/evidence/four-eye-2026-12-02/README.md`](../evidence/four-eye-2026-12-02/README.md)
- SSO 身份就绪：[`four-eye-sso-readiness.md`](./four-eye-sso-readiness.md)
- 保留资产登记：[`p1-retained-test-assets-registry.md`](./p1-retained-test-assets-registry.md)
- 窗口计划：[`four-eye-window-plan-a-2026-12-02.md`](./four-eye-window-plan-a-2026-12-02.md)
- 第三审批人账号：[`four-eye-account-10043051.md`](./four-eye-account-10043051.md)
- B-full Console 交付：[`b-full-console-four-eye.md`](./b-full-console-four-eye.md)
