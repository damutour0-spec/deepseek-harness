# PR-B Phase 1 交付层最后一公里（IM / WebSDK / `/pad`）实现契约与治理说明

> **Owner 书面解锁 Ref**：`Owner-2026-12-29T20:49CST-DA-item289-PR-A-PR-B-Stage3-Phase1-Unlock`
> **Owner OQ-08 修订 Ref**：`Owner-2026-12-29T20:58CST-DA-item289-OQ08-Amendment`
> **A/C Stage 2 G-S2 PASS WO**：`AC-PR-B-IM-WEBSDK-PAD-STAGE2-G-S2-PASS-WO-20261229-b9027f38`
> **基线主线**：`feat/eaagp001-ontology-skill` @ `7f4b7b0e59c50b8c20ba5f09db5708b5dff889d1`
> **交付状态**：独立 feature 分支纯离线开发与离线测试完成；**未合并、未部署、未启用生产、所有新 Feature Flag 默认 OFF、未触碰生产/宿主机 `10.0.6.185`/`node.win1`/`Caddyfile`/W3-C/PR #1/PR-A**；不宣称 M4 PASS/正式准入/D1/真实 LLM/已部署。

---

## 1. Owner OQ-01..08 决策落实总表（含 20:58 CST OQ-08 修订）

| 编号 | Owner 裁决 | Phase 1 代码与测试落实 |
|---|---|---|
| **OQ-01 = A** | 全阶段仅模式 A（非涉密摘要 + 内网受认证深链），零公网回调路由；Mode B 仅未来 ADR | `governance/src/im/routes.ts` 仅挂载 `/api/v1/im/deep-links/verify` 与 `/:jti/revoke`，**不挂载任何 `/api/v1/im/webhooks/*` 路由**（返回 404）；所有适配器 `capabilities.signedInteractiveCallback = false`（`prb-im-approval-zero-bypass.test.mjs` `E1-APR-05`）。 |
| **OQ-02 = A** | console 四类治理角色精确白名单；Phase 1 排除 `automation-operator`/`asset-owner`/`role-maintainer`；服务端强制鉴权 + 试点启用 `CONSOLE_ROLE_GATE_ENABLED=true` 为强制退出门禁 | `governance/src/console-role-gate.ts` 精确定义 `it`/`asset_admin`/`approver`/`auditor` 四类白名单并显式排除三类角色；默认 `CONSOLE_ROLE_GATE_ENABLED=false` 保持存量 CI 零回归，开启 `true` 时服务端直拒非白名单人类调 console API（`403 CONSOLE_ACCESS_DENIED` + `authz_log`），且豁免 mTLS/RIT/自动化 sweep/`/auth/me`/`/auth/tenants`/`/api/v1/pad/*`/`/api/v1/embed/*`/`/api/v1/im/*`；`console/src/App.tsx` + `ConsoleRoleGateNotice.tsx` 实现前端引导页（`prb-pad-station-console-gate.test.mjs` `E1-PAD-01..02`、`prb-websdk-and-surfaces.test.tsx` `UI-B-01`）。 |
| **OQ-03 = A** | 优先 B2B 一次性 Ticket（E-1），兼容同主域 SSO 降权（E-2），两者均校验租户 `hostOrigin/Origin` | `governance/src/embed/routes.ts` 实现 `POST /api/v1/embed/tickets`（mTLS 服务租户白名单 + 30s 一次性 `sha256` 存储）、`POST /api/v1/embed/session/exchange`（原子消费）、`POST /api/v1/embed/session/from-sso`（同主域 SSO 降权 + 租户 Origin 校验）（`prb-embed-websdk.test.mjs` `E1-EMB-04..05`）。 |
| **OQ-04 = A** | Phase 1 仅真人企微 SSO + `mfg-pad-ro`（独立受众/Cookie/Path/权限）；工位设备绑定留至 Phase 2 | `governance/src/auth-tokens.ts` + `global-runtime-auth.ts` + `pad/routes.ts` 实现三受众物理隔离（`mfg-console`/`mfg-embed-ro`/`mfg-pad-ro`），`POST /api/v1/pad/session` 换发 `mfg_pad_ro`（`Path=/api/v1/pad; SameSite=Strict`）并主动清理 `mfg_token`（`prb-pad-station-console-gate.test.mjs` `E1-PAD-03`）。 |
| **OQ-05** | 保守正则（扫码/工位载荷）并强制绑定已登记 `stationId` | `governance/src/pad/qr.ts` 实现保守正则校验与 `pad_station` 登记校验；`pad_session.stationId` 强制绑定（不匹配返回 `403 PAD_STATION_MISMATCH`）（`E1-PAD-04`）。 |
| **OQ-06 = A** | 强制独立内网子域 `embed.eaagp.<corp>`（独立 Origin）；单域名 B fail-closed 禁止；iframe `sandbox="allow-scripts allow-same-origin"`（无 `allow-forms`）；`postMessage` 精确 `targetOrigin` 禁 `'*'`；CSPRNG `channelNonce`；per-tenant CSP/Origin | `governance/src/embed/config.ts` `assertEmbedOriginIsolation()` 拒绝同源配置；`buildTenantEmbedCsp()` 按单一租户动态下发 HTTPS `frame-ancestors`（空/含 `*`/含 `http://` fail-closed `'none'`）；`packages/embed-sdk/` 强制独立 Origin、最小化 sandbox、精确 `targetOrigin`、CSPRNG `channelNonce`、`payload.hostOrigin === event.origin` 与内网 `targetUrl` 白名单（`prb-embed-websdk.test.mjs` `E1-EMB-02..03`、`prb-websdk-and-surfaces.test.tsx` `E1-EMB-09..10`）。 |
| **OQ-07 = B** | Phase 1 仅支持 SEC v2（不含 legacy 移动审批）；不做 Mode B | `governance/src/im/projection.ts` 与 `routes.ts` 仅对接 SEC v2 精确 6 类 Outbox 事件（订阅 5 类、排除 `approval.consumed.v1`），不接入 `/api/v1/approvals/legacy*`（`prb-im-adapter.test.mjs` `E1-IM-03`、`prb-im-approval-zero-bypass.test.mjs`）。 |
| **OQ-08（20:58 修订）** | **企业微信最优先（第一优先，Phase 1 完整落地）；Phase 2 暂定钉钉第二、飞书第三**（与 OQ-04 企微 SSO 一致；不真实外呼） | `governance/src/im/adapters.ts` 实现统一外挂 `ImAdapter` 抽象与 `IM_PROVIDER_PRIORITY = ['wecom', 'dingtalk', 'feishu']`：`WeComImAdapter`（`phase1-full`）完整落地；`DingTalkImAdapter`（priority 2）与 `FeishuImAdapter`（priority 3）提供统一契约骨架（`phase2-contract-skeleton`，离线可注入 stub 单测，未配置/生产默认 fail-closed）。 |

---

## 2. A/C Stage 2 Observations 落实核对

| Obs | 落实详情 |
|---|---|
| **B-01** | 强制 `EMBED_PUBLIC_ORIGIN !== CONSOLE_PUBLIC_ORIGIN`；per-tenant 动态 CSP `frame-ancestors` + 每请求 Origin 校验；E-2 SSO 同样校验租户 Origin；移除 `allow-forms`；禁 `'*'`；校验 `payload.hostOrigin === event.origin` 与宿主 `targetUrl` 白名单。 |
| **B-02** | `governance/src/readonly-facade.ts` 纯进程内受治理只读 Facade：物理排除 `erp.update_work_order_status`，绝不调用 MCP HTTP 或伪造 `x-eaagp-session-id`/`runtimeActor`。E1 测试在真实隔离 EmbeddedPostgres 上直接断言：`authorization_decisions.environment->>'runtimeActor' IS NULL`、`subject_kind='human'`、4 个只读 ERP 工具逐一 PDP 落库 + `erp_audit_event.actor_type='human'` 满足 DB CHECK，并与响应 `auditTrace.toolDecisions[]` 1:1 匹配。 |
| **B-03** | `governance/src/im/deep-link.ts` 使用独立密钥环 `uidMac = HMAC-SHA256(uidKey, userId)` + `crypto.timingSafeEqual` 双重常量时间比对 + `jti` 审计/撤销；`governance/src/auth-redirect.ts` + `auth.ts` + `migration-v83` 实现 `oauth_login_state.redirect_path` 单次绑定与登录/回跳双重净化。 |
| **B-05** | 锁定 `sec-approvals.ts` 精确 6 类 Outbox 事件；白名单投影禁止透传 `subjectRef`/`requester`/`payloadHash`/`approver`/`actor`/`onBehalfOf`/`reason`/`payload`；`IM_OUTBOX_NOTIFIER_ENABLED` 与 `OUTBOX_DELIVERY_ENABLED` 完全解耦。 |
| **B-06** | `POST /api/v1/pad/qr-tokens` 仅允许 `mfg-console`（`admin`/`tenant-admin`/`line-supervisor`）或登记 mTLS MES 签发（严禁 `mfg-pad-ro`）；Ed25519 独立域前缀 + `kid` 轮换/即时撤销 + 强制 `oneTime===true` + `<=1024B` + 并发原子消费（下游失败不回退 `jti`）+ `expires_at + 24h` 清理 + CSRF 三重防线 + `Idempotency-Key` + 8h/30m/登出/离职撤销。 |
| **B-07** | `CONSOLE_ROLE_GATE_ENABLED` 默认 `false` 兼容 CI，试点启用 `true` 为强制退出门禁；服务端 403 + 拒绝审计；mTLS/RIT/自动化 sweep/`/auth/me`/`/auth/tenants`/`/api/v1/pad/*`/`/api/v1/embed/*`/`/api/v1/im/*` 回归不受影响。 |
| **B-08** | 三受众互斥（`mfg-console` / `mfg-embed-ro` / `mfg-pad-ro`），host-only Cookie，`/pad` 换票清理 `mfg_token`，任意跨受众调用一律 401。 |
| **B-09** | 源码核校行号：`createPdpErpToolAuthorizer`（`governance/src/integrations/erp-decisions.ts:285`）、`createDbErpDecisionRecorder`（`governance/src/integrations/erp-decisions.ts:407`）、`createDbErpAuditSink`（`governance/src/integrations/erp-audit.ts:498`）。 |

---

## 3. Feature Flags、Kill-Switch 与回滚说明（全部默认 OFF）

| 开关 | 默认值 | 关闭语义（Kill-Switch / 即时回滚） |
|---|---|---|
| `IM_ADAPTER_ENABLED` | `false` | `/api/v1/im/*` 立即返回 `503 IM_ADAPTER_DISABLED`，不加载密钥、不发起外部请求。 |
| `IM_OUTBOX_NOTIFIER_ENABLED` | `false` | 不启动 IM Outbox 消费者；与 `OUTBOX_DELIVERY_ENABLED` 互不影响。 |
| `EMBED_ENABLED` | `false` | `/api/v1/embed/*` 立即返回 `503 EMBED_DISABLED`，`/embed/*` 强制下发 `CSP: frame-ancestors 'none'`。 |
| `PAD_ENABLED` | `false` | `/api/v1/pad/*` 立即返回 `503 PAD_DISABLED`。 |
| `CONSOLE_ROLE_GATE_ENABLED` | `false`（试点启用 `true` 为退出门禁） | 切回 `false` 立即恢复存量控制台访问模式。 |
| `PAD_DAG_ENGINE` | `builtin` | Phase 2 接入 PR-A 后可瞬时切回 `builtin` 进程内只读 Facade。 |

- **不触碰红线**：`MARKET_*` 写开关、`AUTHZ_PEP_MODE`（默认 `shadow`）、`AUTH_DISABLED`、`deploy/Caddyfile*` 均未修改。
- **迁移回滚**：`migration-v83-prb-im-websdk-pad-phase1.sql` 为纯 `expand-only`（仅新增列与新表，不改历史数据及 `v72`–`v82` 权限约束）；关闭上述开关即可零停机回滚应用行为。

---

## 4. Phase 2 / Phase 3 遗留项（本 Phase 1 PR 明确不做）

1. 钉钉（第二优先）/ 飞书（第三优先）完整 OAuth 登录、组织同步与生产凭证联调（按企业实际 IM 覆盖率核验最终顺序）；
2. WebSDK 完整 4 类业务 Widget 宿主真集成与 `<eaagp-widget>` Web Component 封装；
3. `/pad` 对接 PR-A 正式 DAG Runner（待 PR-A 合并后切换 `PAD_DAG_ENGINE=pr-a`）；
4. 工位共享平板设备证书绑定 / 工牌短会话（需另立安全评审）；
5. Mode B IM 卡片交互回调（需另立 ADR + 专项安全评审/渗透测试）；
6. 独立子域反向代理配置（`embed.eaagp.<corp>` Caddyfile 变更须另行 Owner 审批部署，本 PR 不修改任何 `Caddyfile`）。
