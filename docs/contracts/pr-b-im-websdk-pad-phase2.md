# PR-B Phase 2 交付层契约、PR #201 五项 QA 观察闭环与完整验证矩阵

> **Owner 书面启动授权**：2026-12-30 23:21 CST 书面批复启动 PR-B Phase 2（Task Order 来源：`任务总控` `msg_5984cba1ecc9`）
> **承接基线**：`origin/feat/eaagp001-ontology-skill` @ `c80f51e5ba8cebc20e3dc372b93b7cff1502889b`（承接 Owner item 289、OQ-08 企微第一优先修订、Owner item 291 QA 门禁澄清及 Phase 1 `6dca49cd`）
> **隔离分支**：`feat/pr-b-im-websdk-pad-phase2`
> **非生产与安全声明**：100% 纯离线开发与纯离线测试；**全部新 Feature Flag 默认 OFF**；`MARKET_*` 保持默认 OFF；`AUTHZ_PEP_MODE` 保持 unset（默认 `shadow`）；**零触碰** `10.0.6.185`、`10.0.3.82`、`node.win.1`、生产 `Caddyfile`、`.github/workflows/*`、生产 compose 或 `ac-od03-ragflow-adopt`（PR #204 冻结分支）；零部署、零建 tag；`CONSOLE_ROLE_GATE_ENABLED=true` 目标环境实测、现场回滚演练与 `eaagp_app` 实机连接级权限验证明确保留为 **Phase 3 部署前硬门禁**，本 Phase 2 绝不越界声称生产/实机已测。

---

## 1. PR #201 5 项 QA 锁定观察逐项闭环对照表

| 编号 | PR #201 QA 锁定观察 | Phase 2 代码闭环实现 | 离线自动化实证（精确文件 & 用例） | 状态 |
|---|---|---|---|---|
| **Obs #1** | `Secure` Cookie 生产判定兼看 `NODE_ENV` 与 console/auth cookie 口径统一 | 在 `governance/src/auth-tokens.ts` 抽离统一 `isProductionCookieEnv(env)` 与 `cookieSecureSuffix(env, req?)`：同时判定 `NODE_ENV === 'production' \|\| DEPLOYMENT_ENV === 'production'` 及 HTTPS / `x-forwarded-proto: https`，非生产默认 `; Secure`（仅显式 `AUTH_COOKIE_SECURE=false` 且纯 HTTP 时省略）。`governance/src/auth.ts`（`mfg_oauth_nonce`、`mfg_token`）、`governance/src/pad/routes.ts`（`padCookieSecureSuffix`）与 `governance/src/embed/routes.ts`（`embedCookieSecureSuffix`）全部统一复用，消除两处口径分叉。 | `governance/test/prb-pad-station-console-gate.test.mjs`（`Phase 2 QA Obs #1`）+ `governance/test/prb-embed-websdk.test.mjs`（`Phase 2 QA Obs #1 & #3`）+ `governance/test/auth-flow.test.mjs` | `PASS` |
| **Obs #2** | `/admin` 与 `PUBLIC_PREFIXES` / 路由对齐 | 在 `governance/src/global-runtime-auth.ts` 将历史残留 `'/admin'` 从 `PUBLIC_PREFIXES` 移除，并将公开路径匹配从 `req.url.startsWith(p)` 收紧为精确路径匹配 `isPublicAuthPath(urlPath)`（仅放行 `/healthz`、`/auth/wecom/login`、`/auth/wecom/callback`，杜绝 `/admin` 或 `/healthz/evil` 绕过全局鉴权）；同步对齐 `governance/src/console-role-gate.ts` 精确豁免清单。 | `governance/test/prb-pad-station-console-gate.test.mjs`（`Phase 2 QA Obs #2`：验证 `PUBLIC_PREFIXES` 无 `/admin`、未认证 `/admin` 返回 `401`、开启门禁后非白名单人类访问 `/admin` 返回 `403 CONSOLE_ACCESS_DENIED`） | `PASS` |
| **Obs #3** | Widget GET Origin 收紧 + 补齐 `UI-B-05..07` 与真实双 Origin 浏览器 `test:ui` 合并门禁 | 1) `governance/src/embed/routes.ts` 收紧 `validateActiveEmbedSessionAndOrigin`：所有 Widget `GET`（`kitting-summary`/`quality-records`/`my-approval-badge`/`task-result-card`）强制要求有效 HTTPS `Origin` 请求头，取消 `reqOrigin ?? boundOrigin` 回退（缺 `Origin`/`Origin: null`/HTTP 一律 `403 EMBED_ORIGIN_REQUIRED`；非绑定/非租户白名单 `Origin` 一律 `403 EMBED_ORIGIN_NOT_ALLOWED`）；`OPTIONS` 与跨源响应严格精确回显已验租户 Origin（严禁 `'*'`）；`/embed/v1/t/:tenantId/:widgetType` 显式带非法 `Origin` 同样 403 fail-closed。<br>2) 新增 `governance/scripts/test-prb-dual-origin-ui.mjs` 并接入 `governance/scripts/test-ui-runtime.mjs`（`npm run test:ui`），以 4 个真实本地 HTTPS Origin（`eaagp.test`、`embed.eaagp.test`、`oa.eaagp.test`、`evil.eaagp.test`）+ 真实无头 Chrome 端到端闭环 `UI-B-05`、`UI-B-06`、`UI-B-07`。 | `governance/test/prb-embed-websdk.test.mjs`（`Phase 2 QA Obs #1 & #3`）+ `governance/scripts/test-prb-dual-origin-ui.mjs`（15/15 PASS，输出 `console/ui-validation/prb-dual-origin/validation-result.json`）+ `npm run test:ui` | `PASS` |
| **Obs #4** | `eaagp_app` 连接级权限测试边界保持清晰 | 全部 Phase 2 测试保持 100% 纯离线可跑；在 `governance/test/prb-im-approval-zero-bypass.test.mjs`（`P1-4`）及本文档 §4 明确区分「Phase 2 离线角色级 DDL 契约测试（EmbeddedPostgres `SET LOCAL ROLE eaagp_app`）」与「Phase 3 目标库实机连接级 `eaagp_app` 权限验证门禁」，绝不混同或虚报实机验证。 | `governance/test/prb-im-approval-zero-bypass.test.mjs`（`P1-4` 离线角色级 DDL 契约 PASS）+ 本文档 §4 显式边界声明 | `PASS`（边界清晰，实机留 Phase 3） |
| **Obs #5** | 留存清晰验证矩阵 | 本文档 §3 与 §5 完整记录 5 项 QA 观察 + Phase 2 全能力 + `UI-B-05..07` + 真实双 Origin `test:ui` + Kill-Switch 开关测试的精确文件路径、测试命令、用例编号与通过实证，供独立 QA 总审一键重跑核验。 | `docs/contracts/pr-b-im-websdk-pad-phase2.md` | `PASS` |

---

## 2. Phase 2 主体能力与默认 OFF / Kill-Switch 清单

### 2.1 IM 适配器扩展（企微 P1 基线 + 钉钉 P2 + 飞书 P3）
- **优先级与基线保持**：`IM_PROVIDER_PRIORITY = ['wecom', 'dingtalk', 'feishu']`；企业微信（`WeComImAdapter`、`phase1-full`）完整无回归。
- **钉钉（`DingTalkImAdapter`、`priority=2`、`phase2-full`）**：离线可注入两步 Mode A 通道（`/gettoken` -> `/topapi/message/corpconversation/asyncsend_v2`），仅发送白名单 `action_card` 摘要 + 内网受认证链接；`signedInteractiveCallback: false`；出口 SSRF/Egress 与响应脱敏全覆盖。
- **飞书（`FeishuImAdapter`、`priority=3`、`phase2-full`）**：离线可注入两步 Mode A 通道（`/open-apis/auth/v3/tenant_access_token/internal` -> `/open-apis/im/v1/messages?receive_id_type=user_id`），仅发送 Schema 2.0 `interactive` 摘要卡 + 内网受认证链接按钮；`signedInteractiveCallback: false`；出口 SSRF/Egress 与响应脱敏全覆盖。
- **回调验签 / 时间戳防重放 / Mode A 零旁路守卫（`governance/src/im/callback-guard.ts`）**：
  - 仍不挂载任何 `/api/v1/im/webhooks/*` 公网路由（返回 404，严守 OQ-01=A）；
  - 钉钉按官方回调规范计算 `Base64(HMAC-SHA256(appSecret, "${timestamp}\n${appSecret}"))` 常量时间验签（`timingSafeEqual`），不强依赖 `nonce` 头，重放键基于 `dingtalk:${timestamp}:${sha256(rawBody)}`（同一回调重放 fail-closed 拒绝、同毫秒不同事件体不误杀）；飞书保持官方 `Hex(SHA-256("${timestamp}${nonce}${encryptKey}${rawBody}"))` + `feishu:${timestamp}:${nonce}` 重放防线；双平台均校验时间戳漂移窗（过去 ≤ 300s、未来 ≤ 60s）；
  - 即使验签与防重放全部通过，恒返回 `directApprovalPermitted: false`、`requiresEaagpSecPdp: true` 与 `redirectPath: /approve/<id>`，强制所有审批决策回流 EAAGP SEC v2 + PDP/PEP + Human SSO + 四眼 SoD + 一次性 Nonce。

### 2.2 嵌入式 WebSDK 宿主集成（OA / MES / BI）与 `/pad` 工位交互增强
- **WebSDK 门户宿主封装（`packages/embed-sdk/src/portal-host.ts`）**：
  - 预置 `PORTAL_EMBED_PRESETS`（`oa` 默认 `my-approval-badge`、`mes` 默认 `kitting-summary`、`bi` 默认 `quality-records`，支持 `task-result-card`）；
  - 强守独立嵌入子域 `embed.eaagp.<corp>`（拒绝同源、HTTP、通配符 `'*'`），严禁继承宿主 `document.cookie`/`localStorage`/`sessionStorage`；
  - `enabled` 默认 `false`（零 iframe 挂载，渲染安全停用占位）；支持 `mount`/`updateContext`/`refresh`/`unmount`/`destroyAll`/可见性刷新/超时降级（`EMBED_LOAD_TIMEOUT`）与 `activateKillSwitch()` 一键停用清理；
  - 后端补齐 `GET /embed/v1/runtime.js`（严格遵循 `CSP: script-src 'self'`，零 `unsafe-inline`，零硬编码测试夹具按钮，与 `EMBED_SDK_VERSION = '0.1.0'` 版本一致）与 `GET /api/v1/embed/v1/widgets/task-result-card`；两者均受服务端双开关分层保护（必须 `EMBED_ENABLED=true && EMBED_KILL_SWITCH!='true' && EMBED_PORTAL_HOST_ENABLED=true`，默认 OFF 返回 `503 EMBED_PORTAL_HOST_DISABLED`，且 `/embed/v1/t/:tenantId/:widgetType` 公共壳 HTML 不在 DOM 属性中暴露租户白名单 Origin，仅在 `EMBED_PORTAL_HOST_ENABLED=true` 时注入 `runtime.js`）。
- **`/pad` 工位交互增强（`console/src/components/prb/PadStationPage.tsx` + `governance/src/pad/config.ts` / `routes.ts`）**：
  - 受服务端独立开关 `PAD_WORKSTATION_ENHANCED_ENABLED`（默认 `false`）控制，经 `/api/v1/pad/session` 返回 `enhancedUxEnabled`；
  - 开启时提供触控大按钮模式切换（≥48px 触控靶区）、仅内存最近扫码快捷重查条（严禁入 `localStorage`，登出/空闲超时即清）、会话到期与 30m 空闲超时提示、以及结构化错误/降级修复指引与重试按钮；关闭即刻一键回滚至 Phase 1 基础工位态。

### 2.3 独立默认 OFF Feature Flags 与 Kill-Switch 一键回滚矩阵

| 开关环境变量 | 默认值 | 独立 Kill-Switch / 一键回滚行为 |
|---|---|---|
| `IM_ADAPTER_ENABLED` | `false` | 全局关闭 IM 路由（`503 IM_ADAPTER_DISABLED`）与消费者 |
| `IM_OUTBOX_NOTIFIER_ENABLED` | `false` | 独立于 `OUTBOX_DELIVERY_ENABLED`，关闭不启动 IM Outbox 消费者 |
| `IM_PROVIDERS_ENABLED` | `""` | 默认空集 fail-closed |
| `IM_WECOM_ENABLED` / `IM_WECOM_KILL_SWITCH` | `false` / `false` | 企微独立默认 OFF；全层 fail-closed（含直调 `WeComImAdapter` 构造层），须同时 `IM_ADAPTER_ENABLED=true && IM_WECOM_ENABLED=true && IM_WECOM_KILL_SWITCH!=true` 才激活，否则 0 fetch 返回 `IM_PROVIDER_DISABLED` |
| `IM_DINGTALK_ENABLED` / `IM_DINGTALK_KILL_SWITCH` | `false` / `false` | 钉钉独立默认 OFF；全层 fail-closed（含直调 `DingTalkImAdapter` 构造层），须同时 `IM_ADAPTER_ENABLED=true && IM_DINGTALK_ENABLED=true && IM_DINGTALK_KILL_SWITCH!=true` 才激活；置 `KILL_SWITCH=true` 或回退 `false` 瞬时阻断钉钉且不影响企微 |
| `IM_FEISHU_ENABLED` / `IM_FEISHU_KILL_SWITCH` | `false` / `false` | 飞书独立默认 OFF；全层 fail-closed（含直调 `FeishuImAdapter` 构造层），须同时 `IM_ADAPTER_ENABLED=true && IM_FEISHU_ENABLED=true && IM_FEISHU_KILL_SWITCH!=true` 才激活；置 `KILL_SWITCH=true` 或回退 `false` 瞬时阻断飞书且不影响企微 |
| `EMBED_ENABLED` / `EMBED_KILL_SWITCH` | `false` / `false` | 关闭或置 `EMBED_KILL_SWITCH=true` 瞬时返回 `503 EMBED_DISABLED` 且 `CSP: frame-ancestors 'none'`（同时阻断基础嵌入面与门户宿主面） |
| `EMBED_PORTAL_HOST_ENABLED` | `false` | OA/MES/BI 门户宿主集成双层默认 OFF 开关：服务端默认 OFF 时 `GET /embed/v1/runtime.js` 与 `GET /api/v1/embed/v1/widgets/task-result-card` 均 fail-closed 返回 `503 EMBED_PORTAL_HOST_DISABLED`，且壳页不加载 `runtime.js`（不影响 Phase 1 `EMBED_ENABLED` 基础契约）；前端 `createPortalEmbedHost` `enabled` 亦默认 `false` |
| `PAD_ENABLED` | `false` | `/pad` 总开关，关闭即刻 `503 PAD_DISABLED` |
| `PAD_WORKSTATION_ENHANCED_ENABLED` | `false` | `/pad` Phase 2 工位交互增强开关，关闭即刻回落 Phase 1 基础工位态 |
| `CONSOLE_ROLE_GATE_ENABLED` | `false` | Phase 3 部署前硬门禁项；离线已验开启 403 + `true -> false` 回滚 |

---

## 3. Phase 2 离线验证命令与独立 QA 重跑指引

> 所有命令均为 **100% 纯离线** 执行，不依赖外部网络、企业微信/钉钉/飞书真实服务或任何生产主机。

| 验证维度 | 精确执行命令 | 覆盖范围 |
|---|---|---|
| Governance 编译 | `npm run build --prefix governance` | TypeScript 严格编译 + ERP 资产拷贝 |
| Console 编译 | `npm run build --prefix console` | TypeScript + Vite 生产打包（含 `packages/embed-sdk`） |
| Console Lint | `npm run lint --prefix console` | ESLint 0 errors 门禁 |
| Console 单元测试 | `npm test --prefix console -- --run` | Vitest 全量 27 文件 / 318 用例（含 `UI-B-01..04`、WebSDK 门户宿主与 `/pad` 增强） |
| PR-B Phase 2 + 核心安全回归 | `node --import tsx --test --test-concurrency=4 test/prb-im-adapter.test.mjs test/prb-phase2-im-dingtalk-feishu.test.mjs test/prb-im-approval-zero-bypass.test.mjs test/prb-embed-websdk.test.mjs test/prb-pad-station-console-gate.test.mjs test/auth-flow.test.mjs test/auth-security.test.mjs test/route-security-registry.test.mjs test/sec-approvals-boundary.test.mjs test/rs1-idempotency-route-lock.test.mjs test/p07-erp-mcp-transport.test.mjs test/route-pep.test.mjs test/sec-approvals.test.mjs`（cwd: `governance`） | 13 套件 / 104 用例（5 项 QA 观察 + 钉钉/飞书 Mode A + 验签防重放 + Kill-Switch + 零旁路） |
| 真实双 Origin Chrome E2E（独立跑） | `node --import tsx scripts/test-prb-dual-origin-ui.mjs`（cwd: `governance`） | 4 个真实本地 HTTPS Origin + 无头 Chrome CDP + 真实 `esbuild` 打包的 `packages/embed-sdk` ESM 产物，`UI-B-05..07` 全量校验，产物落 `console/ui-validation/prb-dual-origin/validation-result.json` |
| 全量隔离浏览器 `test:ui` | `npm run test:ui`（cwd: repo root） | 存量 7 套 console UI 浏览器校验 + `UI 5b/5` PR-B 真实双 Origin Chrome 校验 |
| DSH 版本锁 & 节点包冻结校验 | `npm run test:dsh-version --prefix governance`；`node --test deploy/test/node-pkg-builder.test.mjs deploy/test/node-scripts.test.mjs` | 对齐 CI `regression` 与 `node-pkg-lf-refreeze` |

---

## 4. Phase 2 离线边界 vs Phase 3 部署前硬门禁（严禁混同）

| 验证项 | Phase 2 当前范围（已完成·纯离线） | Phase 3 部署前硬门禁（明确留置·未宣称完成） |
|---|---|---|
| **`eaagp_app` 权限校验** | EmbeddedPostgres 事务内 `SET LOCAL ROLE eaagp_app` 验证 `v83` DDL `GRANT`/`REVOKE` 契约（`prb-im-approval-zero-bypass.test.mjs` `P1-4`） | 目标 PostgreSQL 主机以非 owner 账号 `eaagp_app` 真实 `DATABASE_URL` 连接级读写/拒绝实测 |
| **`CONSOLE_ROLE_GATE_ENABLED=true`** | 离线 `buildGovernanceApp` 实测非白名单/被排除角色（含 `/admin`、`/api/v1/automation/*`）返回 403 + `true -> false` 切回恢复 | 试点/目标环境启用 `CONSOLE_ROLE_GATE_ENABLED=true` 实测与现场回滚演练 |
| **独立子域与生产反代** | 4 个真实本地 HTTPS Origin（`eaagp.test`/`embed.eaagp.test`/`oa.eaagp.test`/`evil.eaagp.test`）+ 真实 Chrome CDP 离线闭环 | 审批并更新目标环境 `Caddyfile` 独立子域配置 + 真实企业 CA/TLS 实测 |
| **真实外部 IM / ERP / QMS** | 100% 离线 `fetchLike` 桩与 mock 夹具（全局 `fetch` tripwire 保证零外呼） | 真实企业微信/钉钉/飞书与真实只读 ERP/QMS 环境联调 |

---

## 5. 全量 59 项 QA 验收矩阵（Phase 2 更新态）

| 用例范围 | Phase 2 状态 | 实证映射 |
|---|---|---|
| **E0-01..08**（8 项） | `8/8 PASS` | LF/BOM/diff 检查、`sec-approvals-boundary`、`route-security-registry`、`rs3-static-guard`、`gapc-p0-06-migrations`、`gapa-r2-02-audit-revoke`、`P1-4`（离线角色级 DDL 契约） |
| **E1-IM-01..10**（10 项，含 **E1-IM-08**） | `10/10 PASS` | `prb-im-adapter.test.mjs` + `prb-phase2-im-dingtalk-feishu.test.mjs`（含 `E1-IM-08` 企微→钉钉→飞书三平台离线 Outbox 扇出与外部身份映射、敏感阻断、回调验签/防重放、Kill-Switch、零外网调用） |
| **E1-APR-01..05, 10**（6 项） | `6/6 PASS` | `prb-im-approval-zero-bypass.test.mjs` + `callback-guard.ts`（Mode A 零旁路回流 EAAGP SEC v2/PDP，`/api/v1/im/webhooks/*` 恒 404） |
| **E1-APR-06..09**（4 项） | `4 NOT RUN（未来 Mode B ADR）` | 按 OQ-01=A 不纳入 Phase 1/2 门槛 |
| **E1-EMB-01..12**（12 项） | `12/12 PASS` | `prb-embed-websdk.test.mjs`（含 Phase 2 Widget GET 严格 Origin 收紧、`OPTIONS` 精确 CORS、`task-result-card`、`EMBED_KILL_SWITCH`）+ `prb-websdk-and-surfaces.test.tsx`（含 OA/MES/BI 宿主集成与 Kill-Switch） |
| **E1-PAD-01..11**（11 项） | `11/11 PASS` | `prb-pad-station-console-gate.test.mjs`（含 Obs #1 统一 `Secure` Cookie、Obs #2 `/admin` 对齐、Phase 2 `PAD_WORKSTATION_ENHANCED_ENABLED` 默认 OFF 与回滚） |
| **E1-PAD-12**（1 项） | `1 NOT RUN（依赖 PR-A 正式 DAG Runner 合并）` | 仍保持 `PAD_DAG_ENGINE=builtin` 进程内只读 Facade |
| **UI-B-01..04**（4 项） | `4/4 PASS` | `console/src/components/prb/__tests__/prb-websdk-and-surfaces.test.tsx`（Vitest/jsdom，含 Phase 2 增强态与默认 OFF 回滚） |
| **UI-B-05..07**（3 项） | `3/3 PASS` | `governance/scripts/test-prb-dual-origin-ui.mjs`（真实 4 HTTPS Origin + 无头 Chrome CDP 15/15 PASS，已接入 `npm run test:ui`） |

**59 项统计汇总**：`PASS = 54 / 54`（Phase 1 + Phase 2 全部应跑项 100% 闭环：较 Phase 1 新增闭环 `E1-IM-08`、`UI-B-05`、`UI-B-06`、`UI-B-07` 共 4 项及 PR #201 全部 5 项 QA 观察）；`NOT RUN = 5`（`E1-PAD-12` 依赖 PR-A 合并；`E1-APR-06..09` 归属未来 Mode B ADR）。

---

## 6. Phase 2.5 启用前硬门禁加固闭环矩阵（Owner `Owner-2026-12-31T11:52CST-DA-item330-e5370-PR208-Merge`）

承接独立 QA 总审 PR #208 复核意见（`AC-PR208-PRB-PHASE2-IM-WEBSDK-PAD-REVIEW-PASS-WITH-OBSERVATIONS-20261230-3e3a9339`），在独立隔离分支 `feat/pr-b-phase2-5-pre-enablement-hardening` 逐项闭环 5 项加固与 3 项一致性 nit（仍 100% 纯离线、全 Flag 默认 OFF、Phase 3 继续挂起）：

| QA 编号 | 级别 | 闭环实现 | 实证测试 |
|---|---|---|---|
| **I-a** | 硬门禁 | `governance/src/im/config.ts` 新增 `IM_WECOM_ENABLED` 统一三通道显式开启契约；`governance/src/im/adapters.ts` 中 `WeComImAdapter` / `DingTalkImAdapter` / `FeishuImAdapter` 构造与发送层统一通过 `isImProviderEnabled` 执行严格默认 OFF（`env: {}`、仅开总开关、仅开通道开关、或 Kill-Switch 均返回 `IM_PROVIDER_DISABLED` 且 `fetchCalls === 0`） | `prb-im-adapter.test.mjs`、`prb-phase2-im-dingtalk-feishu.test.mjs` |
| **I-b** | 硬门禁 | `governance/src/im/callback-guard.ts` 将钉钉回调签名修正为官方规范 `base64(HMAC-SHA256(appSecret, "${timestamp}\n${appSecret}"))`（恒时比对 `timingSafeEqual`）；钉钉回调不再强制要求 `nonce` 头，重放键改为 `dingtalk:${timestamp}:${sha256(rawBody)}`（重放拒绝、同毫秒不同事件体不误杀）；飞书与 Mode A 零旁路契约保持不变 | `prb-phase2-im-dingtalk-feishu.test.mjs`（原生 `node:crypto` 独立计算官方测试向量，非自证） |
| **O3-a** | 硬门禁 | 彻底移除 `governance/src/embed/routes.ts` 生产 `/embed/v1/runtime.js` 中全部硬编码测试夹具按钮与 `javascript:alert(1)` / `evil.example.test` / `apr.ui-b-06` 字面量；`UI-B-06` 改由 `test-prb-dual-origin-ui.mjs` 经真实跨 Origin iframe `postMessage` 端到端验证 | `prb-embed-websdk.test.mjs`、`test-prb-dual-origin-ui.mjs` |
| **W-a** | 接线对齐 | `governance/src/embed/routes.ts` 在 `GET /embed/v1/runtime.js`、`/embed/v1/t/:tenantId/:widgetType` 壳脚本注入及 `GET /api/v1/embed/v1/widgets/task-result-card` 接入 `isEmbedPortalHostEnabled()` 双层默认 OFF 守卫（默认 OFF 返回 `503 EMBED_PORTAL_HOST_DISABLED`，不破坏 Phase 1 `EMBED_ENABLED` 契约），并与本文档 §2.2/§2.3 100% 对齐 | `prb-embed-websdk.test.mjs` |
| **T-a** | 测试真实性 | `governance/scripts/test-prb-dual-origin-ui.mjs` 运行期调用仓库既有 `esbuild` 将真实 `packages/embed-sdk/src/index.ts` 打包为 `/eaagp-embed-sdk.js` ESM 产物并由宿主 HTTPS Origin 直接 `import { createPortalEmbedHost } from '/eaagp-embed-sdk.js'` 驱动完成 `UI-B-05..07` 全量验证 | `test-prb-dual-origin-ui.mjs`、`npm run test:ui` |
| **Nits (3)** | 一致性收敛 | 1) 统一 `runtime.js` `SDK_VERSION = '0.1.0'` 与 `EMBED_SDK_VERSION`；2) 修复 `packages/embed-sdk/src/portal-host.ts` `destroyAll()` 后再次 `mount()` 时的 `visibilitychange` 监听恢复；3) 从 `/embed/v1/t/:tenantId/:widgetType` 公共壳 HTML 移除不必要的 `data-embed-allowed-origins` 与 `data-console-origin` | `prb-embed-websdk.test.mjs`、`prb-websdk-and-surfaces.test.tsx` |
