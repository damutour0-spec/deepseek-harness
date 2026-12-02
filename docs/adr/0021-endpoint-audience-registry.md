# 0021. 端点受众注册表（G1-B：路由专用受众门）

- 状态：accepted（实现与测试完成；**生产部署未授权、NOT ADMITTED**）；SEC 独立评审（2026-12-01）结论 CONDITIONAL（代码与测试 SIGNED），C2/C3/C5 已整改，C1/C4 属部署窗口
- 日期：2026-11-30
- 决策者：Human（G1 评审决策 = 方案 B）；Architect / SEC 评审输入见 G1 评审卡
- 关联：ADR-0018（Runtime Identity 与委派）、P1-7b（纯 Bearer RIT）、G1 评审卡
  [`docs/ops/g1-runtime-resolve-bearer-gate-review.md`](../ops/g1-runtime-resolve-bearer-gate-review.md)
- 实现说明：[`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md)

## 背景

G1 评审确认：全局 `onRequest` 纯 Bearer RIT 门固定只接受 `aud=eaagp-gateway`，而
`POST /api/v1/runtime/resolve` 路由要求 `aud=eaagp-runtime-resolve`，两步互斥，纯 Bearer
（无客户端证书）无法使用 HTTP resolve。

评审给出三个方案：

- **A**：全局门接受所有已登记受众（白名单）——改动最小，但把 resolve 受众 token 暴露给
  所有只依赖全局门的端点，稀释受众边界，破坏 RI-03 的跨端点重放保护；
- **B**：路由专用受众门（显式「端点 → 受众」注册表，默认 gateway）——保留逐端点隔离，
  默认不放宽；
- **C**：维持仅 mTLS（零代码）——与 P1-7b「纯 Bearer RIT」设计意图冲突，把令牌准入变成
  证书准入。

Human 决策：**方案 B**。

## 决策

1. 建立**显式端点受众注册表**（`governance/src/runtime-identity/audience-registry.ts`）：
   `{ id, method, path, audience, module, registrar }`；`path` 为 Fastify 路由模板，逐字匹配。
2. 每个消费 RIT 的路由在**注册时**声明自己的受众（`declareEndpointAudience`）；声明与注册表
   不一致属于启动期缺陷。
3. 全局纯 Bearer RIT 门对每个请求只选择**一个**受众（`resolveEndpointAudience`），以
   **路由模板**为权威键；绝不把 `RUNTIME_IDENTITY_AUDIENCES` 允许集交给校验器。
   - `POST /api/v1/runtime/resolve` → `eaagp-runtime-resolve`；
   - gateway / ERP / QMS / 两个心跳 → `eaagp-gateway`；
   - **未登记端点 → `eaagp-gateway`（默认策略；与修复前行为逐字一致，新增端点不会自动变宽）**。
4. `buildGovernanceApp()` 在全部路由注册后执行启动断言：注册表 ↔ 路由声明 ↔ 实际 Fastify 路由
   必须逐条一致；缺失、多余、受众不一致、路由未注册、无任何非默认受众 → **启动失败**。
5. `POST /api/v1/runtime/resolve` 的**路由级**受众校验、session binding（required）、租户、
   scope、PDP 全部保留；全局门不是该端点的唯一认证。
6. RI-03（resolve 受众 token 打 gateway 必 401）语义不变，并扩展到 ERP/QMS 工具门。
7. G2：受众拒绝必须写**可辨识** DENY 审计，即使响应被 shadow 折叠：
   `reason_code=RUNTIME_IDENTITY_AUDIENCE_MISMATCH`，`details.audienceGate` 区分
   `endpoint-registry` / `route-pep`，`details.shadowFolded` 标记折叠。
8. SEC C3：受众拒绝审计的输入必须有界——`resource` 只存 `METHOD + 路由模板`（未路由/非规范
   路径 → 常量 `METHOD unrouted`），`details.routeTemplate` 在这些路径上为 `null`，
   `details.requestUrl` 截断到固定上限；**不改变**拒绝语义。
9. SEC C5：启动断言在 `hasRoute` 不可用时 **fail-closed**（启动失败），不得静默跳过
   「路由是否真的注册」。

## 威胁模型边界（SEC 评审 C2：受众 ≠ 权限边界）

本 ADR 的受众隔离只解决「这个令牌是为哪个端点签发的」，**不是权限边界**，也不承诺
「隔离在所有流量形态下强制」。以下四条边界与决策同等有效（详见契约 §11.6）：

| 编号 | 边界 | 影响 |
|---|---|---|
| **L1** | 受众由签发端选择 | `POST /api/v1/runtime/identity/token` 在 `RUNTIME_IDENTITY_AUDIENCES` 允许集内接受调用方 `audience`（缺省 gateway）；任何已登记节点/服务都能为自己取得 resolve 或 gateway 受众。受众选择不构成权限授予，RI-03 只防跨端点重放。 |
| **L2** | gateway 受众被 5 个端点共用 | gateway / ERP / QMS / 两个心跳同为 `eaagp-gateway`，彼此**无**受众隔离；ERP↔QMS 由 `erp.tool.invoke`/`qms.tool.invoke` scope + PDP 区分。shadow 下 scope 拒绝折叠为放行但**不写** `runtime_audit_event`（RIT scope 预检场景下审计记录不保证不折叠；`shadowFolded` 只覆盖受众拒绝）。 |
| **M1** | mTLS 分支 + shadow 下隔离不强制 | mTLS 分支在 RIT 分支之前 `return`，携带已登记节点证书的流量不经过全局受众门；路由级校验在默认 `shadow` 下折叠为放行（审计仍写 `shadowFolded=true`）。**受众隔离的强制前提是 `RUNTIME_IDENTITY_MODE=enforce`**，属部署前置（SEC C1）；`MTLS_REQUIRE_CLIENT_CERT` 不等于传输层强制（`requestCert:true, rejectUnauthorized:false`）。 |
| **L3** | 受众拒绝审计的会话关联（**G1-OL 已补齐**，2026-12-01） | 受众校验早于会话绑定，`sessionId/taskId/grantId/delegatedBy` 默认仍为 null；G1-OL 起仅当「已验签 token + 请求声明 `sessionId` + SessionManifest 全量复核通过」时补齐（`grantId`/`delegatedBy` 由 Manifest 派生），未通过则 actor 保持 null 且**不落库**声明值（只写 `correlationVerified=false` + `correlationReason`）。`aud` 越界时 `tokenAudience` 取自已验签 payload 并标 `tokenAudienceRegistered=false`。会话关联不参与授权。 | **已关闭**（G1-OL）：契约 §11.7.1、证据 `docs/ops/g1-b-endpoint-audience-registry.md` §12.1。 |

因此引用本 ADR 时必须写清：真正的授权边界是 **scope + session binding + PDP**；
受众只做端点—令牌绑定。AC2 的隔离结论只在纯 Bearer 全局门或 `enforce` 下成立。

## 备选方案（未采用）

| 方案 | 未采用原因 |
|---|---|
| A 全局白名单 | 需要证明每个端点都自行校验受众，否则 resolve token 可跨端点重放；默认放宽，新端点漂移风险高 |
| C 仅 mTLS | 与 P1-7b 设计意图冲突；把证书生命周期变成 HTTP resolve 的硬依赖；需改契约宣称「纯 Bearer 不可用」 |
| 把 resolve 路径从全局门豁免、路由全权认证 | 失去全局门的统一 fail-closed 与节点租户一致性防御纵深；且豁免规则同样需要路径匹配，仍要做注册表与漂移断言 |

## 后果

**正面**

- 纯 Bearer（无 mTLS）resolve 打通，同时保留按端点的受众隔离（RI-03 不变）。
- 默认策略保守：未登记端点不获得任何新受众；新增端点必须显式登记并被启动断言约束。
- 路径匹配以路由器模板为权威，编码变体（`%72esolve`）不会绕过/漏判；尾斜杠/前缀/方法不匹配
  一律落默认 gateway（fail-closed 方向）。
- 受众拒绝在 shadow 下也可审计（G2），排障可区分「没带 token / 受众错 / scope 错」。

**负面 / 约束**

- 全局门出现路径分支，依赖 Fastify `onRequest` 在路由之后执行且 `routeOptions.url` 可用
  （Fastify 5 已验证；升主版本需回归 `g1b-endpoint-audience-registry`）。
- 新增消费 RIT 的端点必须同时改注册表与路由声明，否则启动失败——这是有意的摩擦。
- 未登记端点默认 gateway 仍是「不改行为」而非理论最严；需要别的受众必须登记。
- 生产部署与 AC7/AC8（`.env.prod` sha、healthz、回滚演练）属 D2/部署窗口，本 ADR 不构成生产准入。

## SEC 评审整改（2026-12-01，C2 / C3 / C5）

触发：SEC 独立评审 [`docs/ops/sec-g1-b-endpoint-audience-registry.md`](../ops/sec-g1-b-endpoint-audience-registry.md)
（CONDITIONAL；代码与测试 SIGNED、生产 NOT ADMITTED）。本次只做前置项，不部署、不切
`RUNTIME_IDENTITY_MODE`、不改生产 gate：

- **C2**：新增「威胁模型边界」一节（L1/L2/M1/L3），修正「受众隔离 = 权限隔离」的误读；
- **C3**：受众拒绝审计输入边界（`audit-input.ts`；`resource` 只存模板/常量 `unrouted`，
  `requestUrl` ≤512、`resource` ≤256），拒绝语义不变；
- **C5**：`assertEndpointAudienceRegistry` 的 `hasRoute` 检查 fail-closed（启动失败）。

未整改：**C1**（`RUNTIME_IDENTITY_MODE=enforce`）与 **C4**（AC7/AC8 部署窗口）仍属部署授权；
证据与复跑记录见 [`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md) §11。

## G1-OL 整改（2026-12-01，L3 / O-1 / O-5 / O-6 / O-7）

SEC 观察项与 L3 的处置（只改代码/测试/文档，**拒绝语义与错误码不变**，不部署、不切 enforce）：

- **L3**：受众拒绝审计的会话关联只采信「已验签 token + SessionManifest 复核」，未验证声明不落库；
  越界 `aud` 仍记录 `tokenAudience`（`tokenAudienceRegistered=false`）。enforce 与 shadow 共用同一
  审计入口（enforce 审计失败仍 503）。
- **O-1**：`details` 先展开调用方字段、服务端事实最后展开；`requestId` 以确定性非明文
  `requestIdTag` 落库（明文不落库）。
- **O-5**：未路由 / 非规范路径的拒绝按 `(tenant, identity, resource)` 窗口限速（20 行/60s），
  超限只累加并在下一窗口首行写 `denialAggregation`；**401 不变**。2026-12-02 起键中的
  `resource` 维度**不含 METHOD**（R-1），20 行/60s 为真实每主体上限。
- **O-6**：`details.requestUrl` 先 query 脱敏/逐项截断再整体截断（≤512），标记齐全；`resource`
  永不含 query。
- **O-2 / R-2（2026-12-02 补遗）**：新增 `details.requestUrlOriginalLength`（仅长度事实）；
  L3 会话关联复核移到限速准入之后，被抑制行不再读会话 DB；401/审计语义不变。
- **O-7**：`maxParamLength` 414 在路由器层发生、应用层钩子不执行 → **应用层审计 NOT POSSIBLE**
  （`frameworkErrors` 会接管全部框架错误并需改变装配方式，未采用）；414 仍照常拒绝。

口径：契约 §11.7；证据：
[`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md) §12。

## 验收

AC1–AC8 映射与测试证据见
[`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md) §6–§7。
