# 0021. 端点受众注册表（G1-B：路由专用受众门）

- 状态：accepted（实现与测试完成；**生产部署未授权、NOT ADMITTED**）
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

## 验收

AC1–AC8 映射与测试证据见
[`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md) §6–§7。
