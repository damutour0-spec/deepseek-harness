# PR-B Phase 1 交付层最后一公里（IM / WebSDK / `/pad`）实现契约、安全闭环与 59 项 QA 映射

> **Owner 书面解锁 Ref**：`Owner-2026-12-29T20:49CST-DA-item289-PR-A-PR-B-Stage3-Phase1-Unlock`
> **Owner OQ-08 修订 Ref**：`Owner-2026-12-29T20:58CST-DA-item289-OQ08-Amendment`
> **Owner Item 291 QA 门禁澄清 Ref**：`Owner-2026-12-29T22:04CST-DA-item291-e4670-PRB-Phase1-QAGate-Clarification`
> **A/C Stage 2 G-S2 PASS WO**：`AC-PR-B-IM-WEBSDK-PAD-STAGE2-G-S2-PASS-WO-20261229-b9027f38`
> **A/C PR #201 复核整改 Ref**：`AC-PR-B-PHASE1-PR201-QA-AC-REVIEW-NEEDS-FIX-20261229-c87e54f6`
> **基线主线**：`feat/eaagp001-ontology-skill` @ `7f4b7b0e59c50b8c20ba5f09db5708b5dff889d1`
> **交付状态**：独立 feature 分支纯离线开发与离线测试完成；**PR #201 保持 OPEN、未合并、未部署、未启用生产、所有新 Feature Flag 默认 OFF、未触碰生产/宿主机 `10.0.6.185`/`node.win1`/`Caddyfile`/W3-C/PR #1/PR-A**；不宣称 M4 PASS / 正式准入 / D1 / 真实 LLM / 已部署；**不宣称 Phase 1 已含 `UI-B-05..07` 真实双 Origin `test:ui` 或三平台全量落地**。

---

## 1. Owner OQ-01..08 决策与 Item 291 澄清落实总表

| 编号 | Owner 裁决 | Phase 1 代码与测试落实 |
|---|---|---|
| **OQ-01 = A** | 全阶段仅模式 A（非涉密摘要 + 内网受认证深链），零公网回调路由；Mode B 仅未来 ADR | `governance/src/im/routes.ts` 仅挂载 `/api/v1/im/deep-links/verify` 与 `/:jti/revoke`，**不挂载任何 `/api/v1/im/webhooks/*` 路由**（返回 404）；所有适配器 `capabilities.signedInteractiveCallback = false`（`prb-im-approval-zero-bypass.test.mjs` `E1-APR-05`）。 |
| **OQ-02 = A** | console 四类治理角色精确白名单；Phase 1 排除 `automation-operator`/`asset-owner`/`role-maintainer`；服务端强制鉴权；试点启用 `CONSOLE_ROLE_GATE_ENABLED=true` 与现场回滚演练按 Item 291 调整为 Phase 3 退出/部署前硬门禁 | `governance/src/console-role-gate.ts` 精确定义 `it`/`asset_admin`/`approver`/`auditor` 四类白名单并显式排除三类角色；默认 `CONSOLE_ROLE_GATE_ENABLED=false` 保持存量回归零影响；开启 `true` 时服务端直拒非白名单人类调 console 与 `/api/v1/automation/*` 写/控路由及 `/admin`（`403 CONSOLE_ACCESS_DENIED` + `authz_log`），且仅豁免精确内部路径与 mTLS/RIT 非人类主体；`true -> false` 切回立即恢复访问（`prb-pad-station-console-gate.test.mjs` `E1-PAD-01..02`、`P1-2`、`Obs #6`、`prb-websdk-and-surfaces.test.tsx` `UI-B-01`）。 |
| **OQ-03 = A** | 优先 B2B 一次性 Ticket（E-1），兼容同主域 SSO 降权（E-2），两者均校验租户 `hostOrigin/Origin` | `governance/src/embed/routes.ts` 实现 `POST /api/v1/embed/tickets`（mTLS 服务租户白名单 + 30s 一次性 `sha256` 存储）、`POST /api/v1/embed/session/exchange` 与 `POST /api/v1/embed/session/from-sso`：均强制有效 HTTPS `Origin` 请求头（**不回退 `body.hostOrigin`**），且 `exchange` **先验 `Origin` 与租户白名单，再原子消费一次性 ticket**（`prb-embed-websdk.test.mjs` `E1-EMB-04..05`、`P1-3`）。 |
| **OQ-04 = A** | Phase 1 仅真人企微 SSO + `mfg-pad-ro`（独立受众/Cookie/Path/权限）；工位设备绑定留至 Phase 2 | `governance/src/auth-tokens.ts` + `auth.ts` + `global-runtime-auth.ts` + `pad/routes.ts` 实现三受众物理隔离（`mfg-console`/`mfg-embed-ro`/`mfg-pad-ro`）；企微 OAuth 回调签发 `authMethod='wecom-sso'`，`/api/v1/pad/session` 在 `DEPLOYMENT_ENV=production` 或 `PAD_REQUIRE_WECOM_SSO=true` 下强制校验 `authMethod==='wecom-sso'` 与 `tokenIssuer`（`403 PAD_WECOM_SSO_REQUIRED`），换发 `mfg_pad_ro`（`Path=/api/v1/pad; SameSite=Strict`；默认 `Secure`）并清理 `mfg_token`（`P1-1`、`Obs #9`）。 |
| **OQ-05** | 保守正则（扫码/工位载荷）并强制绑定已登记 `stationId` | `governance/src/pad/qr.ts` 实现保守正则校验与 `pad_station` 登记校验；`pad_session.stationId` 强制绑定（不匹配返回 `403 PAD_STATION_MISMATCH`）（`E1-PAD-04`）。 |
| **OQ-06 = A** | 强制独立内网子域 `embed.eaagp.<corp>`（独立 Origin）；单域名 B fail-closed 禁止；iframe `sandbox="allow-scripts allow-same-origin"`（无 `allow-forms`）；`postMessage` 精确 `targetOrigin` 禁 `'*'`；CSPRNG `channelNonce`；per-tenant CSP/Origin | `governance/src/embed/config.ts` `assertEmbedOriginIsolation()` 拒绝同源配置；`buildTenantEmbedCsp()` 按单一租户动态下发 HTTPS `frame-ancestors`（空/含 `*`/含 `http://` fail-closed `'none'`）；`packages/embed-sdk/` 强制独立 Origin、最小化 sandbox、精确 `targetOrigin`、CSPRNG `channelNonce`、`payload.hostOrigin === event.origin` 与内网 `targetUrl` 白名单（`prb-embed-websdk.test.mjs` `E1-EMB-02..03`、`prb-websdk-and-surfaces.test.tsx` `E1-EMB-09..10`）。 |
| **OQ-07 = B** | Phase 1 仅支持 SEC v2（不含 legacy 移动审批）；不做 Mode B | `governance/src/im/projection.ts` 与 `routes.ts` 仅对接 SEC v2 精确 6 类 Outbox 事件（订阅 5 类、排除 `approval.consumed.v1`），不接入 `/api/v1/approvals/legacy*`（`prb-im-adapter.test.mjs` `E1-IM-03`、`prb-im-approval-zero-bypass.test.mjs`）。 |
| **OQ-08（20:58 修订）** | **企业微信最优先（第一优先，Phase 1 完整落地）；Phase 2 暂定钉钉第二、飞书第三**（不真实外呼） | `governance/src/im/adapters.ts` 实现统一外挂 `ImAdapter` 抽象与 `IM_PROVIDER_PRIORITY = ['wecom', 'dingtalk', 'feishu']`：`WeComImAdapter`（`phase1-full`）完整落地；`DingTalkImAdapter`（priority 2）与 `FeishuImAdapter`（priority 3）仅提供 Phase 2 契约骨架（`phase2-contract-skeleton`，生产/默认 `sendSummary` fail-closed）；`IM_PROVIDERS_ENABLED` 默认空 fail-closed，显式配置 `wecom` 不自动启用钉钉/飞书（`Obs #7`）。 |
| **Item 291 澄清（22:04）** | (1) `UI-B-05..07` 与真实浏览器 `test:ui` 移入 Phase 2 合并门禁，Phase 1 采方案 B（组件级 `UI-B-01..04` + 全量服务端/API 安全测试）；(2) `CONSOLE_ROLE_GATE_ENABLED=true` 试点实测与现场回滚演练移入 Phase 3 退出/部署前硬门禁，Phase 1 以离线开启态 403 + `true -> false` 切回 E1 闭环 | 已同步更新本契约、仓外 `01-IM-WEBSDK-PAD-QA-ACCEPTANCE-MATRIX.md` 与 PR #201 描述；`UI-B-05..07` 如实标为 `NOT RUN（移入 Phase 2 合并门禁）`。 |

---

## 2. A/C PR #201 NEEDS FIX（P1-1..4 与 Obs #6..9）逐项闭环

### 2.1 P1 代码安全缺陷闭环

1. **P1-1 — Pad 与 Embed Cookie 默认 `Secure`**：
   - `governance/src/pad/routes.ts` 导出 `padCookieSecureSuffix(env)`，默认返回 `'; Secure'`；仅在 `DEPLOYMENT_ENV !== 'production' && AUTH_COOKIE_SECURE === 'false'` 时允许省略，统一覆盖 `mfg_pad_ro` 签发、清除 `mfg_token` 与 `/api/v1/pad/logout`。
   - `governance/src/embed/routes.ts` `embedCookieHeader()` 同口径，生产态恒强制 `'; Secure'`。
   - 测试证据：`prb-pad-station-console-gate.test.mjs` `P1-1`（验证默认环境带 `Secure`、显式 dev `false` 不带、生产强制带 `Secure`）。
2. **P1-2 & Obs #6 — 收窄 `console-role-gate` 豁免边界**：
   - `governance/src/console-role-gate.ts` 移除 `/api/v1/automation/` 整前缀与 `/admin` 前缀豁免，改为显式导出精确豁免清单：
     - **非人类豁免**：mTLS 节点/服务（`nodeId`/`serviceId`/`nodeEnrollment`）、RIT 运行时主体（`runtimeBinding`/`runtimeIdentity`）无条件豁免。
     - **精确路径豁免 (`CONSOLE_ROLE_GATE_EXEMPT_EXACT_PATHS`)**：`/healthz`、`/auth/me`、`/auth/tenants`、`/api/v1/approvals/expiry/sweep`、`/api/v1/leases/sweep`、`/api/v1/task-runs/offline-sweep`、`/api/v1/automation/dispatches/ttl-sweep`。
     - **精确前缀豁免 (`CONSOLE_ROLE_GATE_EXEMPT_PREFIXES`)**：`/auth/wecom/`、`/api/v1/pad/`、`/api/v1/embed/`、`/embed/`、`/api/v1/im/`。
   - 人类调用 `/api/v1/automation/dispatches` 及 `/dispatch|retry|replay|tool-state|dead-letter/close` 与 `/admin` 均纳入 `CONSOLE_ROLE_GATE_ENABLED=true` 门禁，`automation-operator`/`asset-owner`/`role-maintainer` 与普通用户全部返回 `403 CONSOLE_ACCESS_DENIED` 并落 `authz_log`。
   - 测试证据：`prb-pad-station-console-gate.test.mjs` `P1-2 & Obs #6`（含 `CONSOLE_ROLE_GATE_ENABLED` `true -> false` Kill-Switch 回滚验证）。
3. **P1-3 — Embed Exchange / From-SSO 强制 HTTPS `Origin` 头与先验后消费**：
   - `governance/src/embed/routes.ts` 的 `POST /api/v1/embed/session/exchange` 与 `POST /api/v1/embed/session/from-sso` 均强制校验 HTTP `Origin` 请求头（缺失、`Origin: null` 或非 HTTPS 直接返回 `403 EMBED_ORIGIN_REQUIRED`，绝不回退 `body.hostOrigin`；若同时传 `body.hostOrigin` 且不一致直接 `403 EMBED_ORIGIN_MISMATCH`）。
   - `exchange` 先只读核对 ticket 关联的 `host_origin` 与租户白名单，校验通过后才执行条件原子 `UPDATE ... WHERE ticket_hash=$1 AND consumed_at IS NULL AND expires_at > $2 AND host_origin=$3`，确保错误 `Origin` 不会烧毁 30s 一次性票据。
   - 测试证据：`prb-embed-websdk.test.mjs` `P1-3`。
4. **P1-4 — `v83` 新表 `eaagp_app` 最小权限与不可变表 REVOKE**：
   - `governance/db/migration-v83-prb-im-websdk-pad-phase1.sql` 显式对非 owner 角色 `eaagp_app` 执行：
     - `im_link_revocation`（深链撤销审计）：`GRANT SELECT, INSERT` + `REVOKE UPDATE, DELETE, TRUNCATE`（严格 append-only，与 `v75` 审计表同级）。
     - `pad_qr_consumption`：`GRANT SELECT, INSERT, DELETE`（保留 `expires_at + 24h` 清理所需 `DELETE`）+ `REVOKE UPDATE, TRUNCATE`。
     - `user_external_identities`、`embed_ticket`、`embed_session`、`pad_station`、`pad_session`、`pad_query_replay_cache`：`GRANT SELECT, INSERT, UPDATE, DELETE` + `REVOKE TRUNCATE`。
   - `governance/db/migrations.mjs` 将 `migration-v83-prb-im-websdk-pad-phase1.sql` 加入 `EAAGP_APP_ROLE_MIGRATIONS`，并将 `/pad` 30s 查询重放缓存表命名为 `pad_query_replay_cache`，不触碰 `rs1` 幂等表唯一权威（`idempotency_record`/`request_idempotency`/`erp_write_idempotency`）。
   - 测试证据：`prb-im-approval-zero-bypass.test.mjs` `P1-4` 在真实 EmbeddedPostgres 中通过 `SET LOCAL ROLE eaagp_app`（非 superuser）直接验证 `42501 permission denied`。

### 2.2 A/C Stage 2 Obs（B-01..B-09）与 PR #201 Obs #7..9 核对

- **B-01..B-08**：全部保持并通过离线 E1/Vitest 回归验证（无回归破坏）。
- **B-09（源码行号核校）**：`createPdpErpToolAuthorizer`（`governance/src/integrations/erp-decisions.ts:285`）、`createDbErpDecisionRecorder`（`governance/src/integrations/erp-decisions.ts:407`）、`createDbErpAuditSink`（`governance/src/integrations/erp-audit.ts:498`）。
- **Obs #7（OQ-08 口径）**：WeCom 为 Phase 1 完整优先；DingTalk/Feishu 为 Phase 2 契约骨架且生产默认 fail-closed；`IM_PROVIDERS_ENABLED` 默认空，显式 `wecom` 不自动加载钉钉/飞书（`prb-im-adapter.test.mjs` `Obs #7`）。
- **Obs #8（`readonly-facade` 生产禁 mock）**：`governance/src/readonly-facade.ts` 在 `NODE_ENV==='production' || DEPLOYMENT_ENV==='production'` 时同时拒绝 ERP mock（`503 ERP_MOCK_FORBIDDEN_IN_PRODUCTION`）与 QMS mock（`503 QMS_MOCK_FORBIDDEN_IN_PRODUCTION`）；结果显式携带 `sources.*.adapterMode`（`prb-pad-station-console-gate.test.mjs` `Obs #8`）。
- **Obs #9（OQ-04 企微 SSO 约束）**：WeCom OAuth 回调签发 `claims.authMethod = 'wecom-sso'`；`global-runtime-auth.ts` 透传 `tokenIssuer`/`authMethod`；`/api/v1/pad/session` 在生产或 `PAD_REQUIRE_WECOM_SSO=true` 下拒绝非 `wecom-sso` token（`403 PAD_WECOM_SSO_REQUIRED`）（`prb-pad-station-console-gate.test.mjs` `Obs #9`）。

---

## 3. Feature Flags、Kill-Switch、迁移（`v83`）与回滚说明

| 开关 | 默认值 | 关闭语义（Kill-Switch / 即时回滚） |
|---|---|---|
| `IM_ADAPTER_ENABLED` | `false` | `/api/v1/im/*` 立即返回 `503 IM_ADAPTER_DISABLED`，不加载密钥、不发起外部请求。 |
| `IM_OUTBOX_NOTIFIER_ENABLED` | `false` | 不启动 IM Outbox 消费者；与 `OUTBOX_DELIVERY_ENABLED` 完全解耦。 |
| `IM_PROVIDERS_ENABLED` | `""`（空） | 未在白名单内的 provider fail-closed 拒绝；Phase 1 试点仅启用 `wecom`。 |
| `EMBED_ENABLED` | `false` | `/api/v1/embed/*` 立即返回 `503 EMBED_DISABLED`，`/embed/*` 强制下发 `CSP: frame-ancestors 'none'`。 |
| `PAD_ENABLED` | `false` | `/api/v1/pad/*` 立即返回 `503 PAD_DISABLED`。 |
| `CONSOLE_ROLE_GATE_ENABLED` | `false`（Phase 3 试点前强制 `true`） | 切回 `false` 立即恢复存量控制台访问模式（离线 E1 已验证 `true -> false`）。 |
| `PAD_DAG_ENGINE` | `builtin` | Phase 2 接入 PR-A 后可瞬时切回 `builtin` 进程内只读 Facade。 |

- **迁移基线（E0-08）**：当前最新迁移由 `v82` 连续递增至 **`v83`**（`governance/db/migration-v83-prb-im-websdk-pad-phase1.sql`），纯 `expand-only`，不修改历史表数据，不弱化 `v72`/`v75`/`v77` 权限语义。
- **零触碰红线**：`MARKET_*` 写开关、`AUTHZ_PEP_MODE`（默认 `shadow`）、`AUTH_DISABLED`、`deploy/Caddyfile*`、`node-agent/`、W3-C、PR #1、PR-A 均未改动。

---

## 4. Phase 2 / Phase 3 遗留项（本 Phase 1 PR 明确不做）

1. **Phase 2**：钉钉（第二优先）/ 飞书（第三优先）完整 OAuth 登录、组织同步与凭证联调；WebSDK 4 类业务 Widget 宿主真集成与 `<eaagp-widget>`；`UI-B-05..07` 与真实双 Origin 浏览器 `test:ui`（按 Owner Item 291 移入 Phase 2 合并门禁）；`/pad` 对接 PR-A 正式 DAG Runner（`PAD_DAG_ENGINE=pr-a`）；工位设备绑定/工牌短会话（另立安全评审）。
2. **Phase 3（部署前/试点硬门禁）**：试点/目标环境启用 `CONSOLE_ROLE_GATE_ENABLED=true` 实测与现场默认 OFF 回滚演练（按 Owner Item 291）；独立子域 `embed.eaagp.<corp>` 反代 `Caddyfile` 审批与双域名响应头实测；真实企业微信/ERP/QMS 只读联调。
3. **未来 ADR**：Mode B IM 卡片交互回调（`E1-APR-06..09`，不在 Phase 1/2 门槛内）。

---

## 5. 全量 59 项 QA 验收矩阵实跑映射（严格区分 `PASS` 与 `NOT RUN`）

> 所有 `PASS` 均对应实际执行的离线自动化测试与零退出码；凡未实跑或按 Owner Item 291 / OQ-01 / OQ-08 划归 Phase 2 / 未来 ADR 的用例均诚实标注 `NOT RUN`。

| 用例 ID | 所属阶段（含 Item 291） | 状态 | 实跑证据（测试文件 / 命令） |
|---|---|---|---|
| **E0-01** | Phase 1–3 | `PASS` | `check-e0-hygiene.mjs`（全改动文件 LF `CR=0`, `BOM=0`, `secretFindings=0`, `caddyTouched=false`） |
| **E0-02** | Phase 1–3 | `PASS` | `check-e0-hygiene.mjs` + `prb-im-adapter.test.mjs` (`E1-IM-04`, `E1-IM-10`) 零秘密入 argv/日志 |
| **E0-03** | Phase 1–3 | `PASS` | `governance/test/sec-approvals-boundary.test.mjs`（E-8 边界守卫全绿） |
| **E0-04** | Phase 1–3 | `PASS` | `governance/test/route-security-registry.test.mjs` + `sec-action-registry.test.mjs` 全绿 |
| **E0-05** | Phase 1–3 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` + `governance` 端点受众测试全绿 |
| **E0-06** | Phase 1–3 | `PASS` | 默认 OFF 下 `governance build/test/test:dsh-version/test:runtime/test:mtls` + `console build/lint/vitest` + CI `regression` |
| **E0-07** | Phase 1–3 | `PASS` | `prb-im-approval-zero-bypass.test.mjs`（断言 `AUTHZ_PEP_MODE='shadow'`, `MARKET_*` 未改, 无 `/api/v1/im/webhooks/*`） |
| **E0-08** | Phase 1–2 | `PASS` | `migration-v83` 连续递增（`v82 -> v83`）+ `rs3-static-guard.test.mjs` + `gapc-p0-06-migrations.test.mjs` + `gapa-r2-02-audit-revoke.test.mjs` + `P1-4`（`eaagp_app` 权限断言） |
| **E1-IM-01** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-01`) |
| **E1-IM-02** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-02`) |
| **E1-IM-03** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-03 & B-05`) |
| **E1-IM-04** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-04`) |
| **E1-IM-05** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-05 & E1-IM-09`) |
| **E1-IM-06** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-06 & B-03`) |
| **E1-IM-07** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-07 & OQ-08 Amendment`) |
| **E1-IM-08** | Phase 2 | `NOT RUN` | Phase 2 三平台完整联调与 `user_external_identities` 同步（Phase 1 仅完成 WeCom 完整离线契约 + DingTalk/Feishu 骨架与白名单测试 `Obs #7`） |
| **E1-IM-09** | Phase 1 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-05 & E1-IM-09`) + `prb-im-approval-zero-bypass.test.mjs` |
| **E1-IM-10** | Phase 1–2 | `PASS` | `governance/test/prb-im-adapter.test.mjs` (`E1-IM-10`：SSRF/IPv4-mapped IPv6/响应脱敏/超时重试) |
| **E1-APR-01** | Phase 1 | `PASS` | `governance/test/prb-im-approval-zero-bypass.test.mjs` (`E1-APR-01..03`) |
| **E1-APR-02** | Phase 1 | `PASS` | `governance/test/prb-im-approval-zero-bypass.test.mjs` (`E1-APR-01..03`：SoD 403 / 同人二票 409) |
| **E1-APR-03** | Phase 1 | `PASS` | `governance/test/prb-im-approval-zero-bypass.test.mjs` (`E1-APR-01..03`：DB 篡改 STALE / 错 hash 409) |
| **E1-APR-04** | Phase 1 | `PASS` | `governance/test/prb-im-approval-zero-bypass.test.mjs` (`E1-APR-04`：`authz_log` 写入失败 503 + 事务回滚) |
| **E1-APR-05** | Phase 1–2 | `PASS` | `governance/test/prb-im-approval-zero-bypass.test.mjs` (`E1-APR-05`：`/api/v1/im/webhooks/*` 返回 404) |
| **E1-APR-06** | 未来 ADR | `NOT RUN` | Mode B 回调签名/raw body 门禁（OQ-01=A，不计入 Phase 1/2 门槛） |
| **E1-APR-07** | 未来 ADR | `NOT RUN` | Mode B `im_card_action_binding` 门禁（OQ-01=A，不计入 Phase 1/2 门槛） |
| **E1-APR-08** | 未来 ADR | `NOT RUN` | Mode B `APPROVAL_DECISION_SOURCE` 门禁（OQ-01=A，不计入 Phase 1/2 门槛） |
| **E1-APR-09** | 未来 ADR | `NOT RUN` | Mode B 回调重放/跨租户/离职门禁（OQ-01=A，不计入 Phase 1/2 门槛） |
| **E1-APR-10** | Phase 1–2 | `PASS` | `governance/test/prb-im-approval-zero-bypass.test.mjs` (`E1-APR-10`：真实 PG `market_grant.revocation_epoch` + `market_lease.lease_generation` + 6 字段 `runtimeActor`) |
| **E1-EMB-01** | Phase 1 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-01`) |
| **E1-EMB-02** | Phase 1 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-02`) |
| **E1-EMB-03** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-03` + `P1-3` 每请求严格 Origin) |
| **E1-EMB-04** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-04..08` + `P1-3` 先验 Origin 后消费 ticket) |
| **E1-EMB-05** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-04..08` + `P1-3` `from-sso` 严格 Origin 无 body 回退) |
| **E1-EMB-06** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-04..08`：跨受众 401/403) |
| **E1-EMB-07** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-04..08`：`mfg-console` 调 Widget 401) |
| **E1-EMB-08** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-04..08`：`EMBED_TENANT_MISMATCH` 403) |
| **E1-EMB-09** | Phase 1–2 | `PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx` (`E1-EMB-09`：sandbox/targetOrigin/CSPRNG/nonce/seq) |
| **E1-EMB-10** | Phase 1–2 | `PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx` (`E1-EMB-10`：`targetUrl` 白名单拦截) |
| **E1-EMB-11** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-04..08 & E1-EMB-11`：真实 PG B-02 断言) |
| **E1-EMB-12** | Phase 1–2 | `PASS` | `governance/test/prb-embed-websdk.test.mjs` (`E1-EMB-12`：`PARTIAL_DEGRADED` 且 `rework=null`) |
| **E1-PAD-01** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-01 & E1-PAD-02`) |
| **E1-PAD-02** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-01 & E1-PAD-02`, `P1-2 & Obs #6` 含 `true->false` 回滚) |
| **E1-PAD-03** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-03 & E1-PAD-04`, `P1-1` 默认 `Secure`, `Obs #9` WeCom SSO) |
| **E1-PAD-04** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-03 & E1-PAD-04`) |
| **E1-PAD-05** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-05..08`) |
| **E1-PAD-06** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-05..08`) |
| **E1-PAD-07** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-05..08`) |
| **E1-PAD-08** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-05..08`) |
| **E1-PAD-09** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-09, E1-PAD-10 & E1-PAD-11`) |
| **E1-PAD-10** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-09, E1-PAD-10 & E1-PAD-11`：4 ERP + 1 QMS 逐工具 DB 断言) |
| **E1-PAD-11** | Phase 1 | `PASS` | `governance/test/prb-pad-station-console-gate.test.mjs` (`E1-PAD-09..11`, `Obs #8` 生产禁 mock) |
| **E1-PAD-12** | Phase 2 | `NOT RUN` | Phase 2 对接 PR-A 正式 DAG Runner（`PAD_DAG_ENGINE=pr-a` 切换/回退，依赖 PR-A 合并） |
| **UI-B-01** | Phase 1（组件级） | `PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx` (`UI-B-01` Vitest/jsdom 组件级) |
| **UI-B-02** | Phase 1（组件级） | `PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx` (`UI-B-02` Vitest/jsdom 组件级) |
| **UI-B-03** | Phase 1（组件级） | `PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx` (`UI-B-03 & UI-B-04` Vitest/jsdom 组件级) |
| **UI-B-04** | Phase 1（组件级） | `PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx` (`UI-B-03 & UI-B-04` Vitest/jsdom 组件级) |
| **UI-B-05** | Phase 2（Item 291） | `NOT RUN` | 真实双 Origin Chrome `test:ui` 宿主嵌入握手（按 Owner Item 291 移入 Phase 2 合并门禁；Phase 1 由 `E1-EMB-01..12` + `P1-3` 服务端/SDK 协议测试覆盖） |
| **UI-B-06** | Phase 2（Item 291） | `NOT RUN` | 真实浏览器 `embed:open_internal_link` 拦截（按 Owner Item 291 移入 Phase 2 合并门禁；Phase 1 由 `E1-EMB-10` Vitest 覆盖） |
| **UI-B-07** | Phase 2（Item 291） | `NOT RUN` | 真实跨源 DOM/Cookie 隔离浏览器实测（按 Owner Item 291 移入 Phase 2 合并门禁；Phase 1 由 `E1-EMB-02..07` + `P1-1`/`P1-3` 服务端/Cookie 测试覆盖） |

**59 项统计汇总**：`PASS = 50`（Phase 1 全部应跑项 100% 闭环：E0 8/8 + E1-IM 9/9 + E1-APR 6/6 + E1-EMB 12/12 + E1-PAD 11/11 + UI-B 组件级 4/4），`NOT RUN = 9`（Phase 2 移入 5 项：`E1-IM-08`、`E1-PAD-12`、`UI-B-05`、`UI-B-06`、`UI-B-07`；未来 Mode B ADR 4 项：`E1-APR-06..09`）。
