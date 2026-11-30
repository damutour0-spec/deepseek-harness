# G1 安全评审卡：Runtime Resolve 纯 Bearer 入口的受众门冲突

- 卡号：G1（`RUNTIME_RESOLVE_BEARER_GATE_AUDIENCE`）
- 日期：2026-11-30（Asia/Shanghai）
- 状态：**DECIDED（方案 B，Human 已决策）→ 实现与测试完成；生产部署 NOT AUTHORIZED / NOT ADMITTED**
  - 决策与实现证据：[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md)、ADR-0021、契约 §11
  - 本卡余下内容保留为**评审输入**（历史）；任何生产变更（部署、切 `enforce`）仍须另行授权（D2/部署窗口）
- 级别：**BLOCKER（仅纯 Bearer 调用方）**；节点 mTLS + RIT 路径已 PASS，生产入口整体仍为 **NOT ADMITTED**
- 责任人：**Architect（方案与契约）+ SEC（安全评审与签署）**
- 参与：QA（验证矩阵）、Manager（集成与窗口）、Human（变更授权）
- 代码基线：`2ff2b67`（含 `2218c1b` 四眼、`f84c1b4` HTTP resolve 测试；2026-11-30 已部署 `deploy-governance:latest`）
- G1-B 实现基线：`992e64d` + 本卡提交（`governance/src/runtime-identity/audience-registry.ts`、`global-runtime-auth.ts` 等）
- 事实来源：[`p1-http-runtime-resolve-shadow.md`](./p1-http-runtime-resolve-shadow.md) §7（G1/G2/G3/G4）、[`post-p1-http-enforce-deferred.md`](./post-p1-http-enforce-deferred.md)
- 结论前置：本卡是**评审输入**，不是修复方案、不是批准记录；任何代码/配置变更须在 Architect + SEC 评审、Human 授权后另开变更窗口。

## 1. 结论摘要

| 项 | 结果 |
|---|---|
| 问题 | 全局 Bearer RIT 门固定只接受 `aud=eaagp-gateway`；`POST /api/v1/runtime/resolve` 路由要求 `aud=eaagp-runtime-resolve`。两步校验互斥，纯 Bearer 无法同时满足 |
| 现状可用路径 | **节点 mTLS + resolve 受众 RIT**（全局门在 mTLS 分支提前 return，路由再按 resolve 受众验 RIT） |
| 被阻断路径 | **纯 Bearer RIT**（无客户端证书）→ 全局门 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`，请求不得到达路由 |
| 是否权限提升 | **否**（当前 fail-closed）；但修复若放宽全局门而不保留路由级逐字受众校验，可能破坏 `eaagp-gateway` / `eaagp-runtime-resolve` 的隔离（见 §5 风险 R1） |
| 是否影响已部署四眼 | 无关；四眼（`requiredApproverCount=2`）不依赖本入口，本轮部署已验证生效 |
| 需要的决策 | 在 §5 的 A/B/C 中选定方案；若选 A/B，授权代码修复窗口 + QA 矩阵 + SEC 签署 |

## 2. 问题描述

### 2.1 触发顺序（同一请求经过两道受众校验）

1. **全局 `onRequest` Bearer RIT 门**（`governance/src/index.ts:121-180`）
   - 非公开路径、无客户端证书、`Authorization` 形状为三段 `EAAGP-RIT/v1` 时进入；
   - 固定以 `RUNTIME_IDENTITY_AUDIENCE = 'eaagp-gateway'` 调 `authenticateRuntimeIdentity`（`index.ts:103`、`index.ts:148-153`）；
   - 受众不匹配立即 `401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH`（`index.ts:176-179`），**先于路由 handler**。
2. **路由级 RIT 校验**（`governance/src/delivery/runtime-resolve.ts:675-689`）
   - `authorizeRuntimeOperation(..., audience: RUNTIME_RESOLVE_AUDIENCE, requireIdentity: true, sessionBinding: 'required')`；
   - 端点受众常量为 `eaagp-runtime-resolve`（`runtime-resolve.ts:51`）；
   - 身份为空（包括 shadow 下的受众/scope/租户失败折叠）→ `401 RUNTIME_IDENTITY_REQUIRED`（`runtime-resolve.ts:712-717`）。

### 2.2 冲突

- 携带 `aud=eaagp-runtime-resolve` 的合法 RIT：**全局门拒绝**（期望 gateway）。
- 携带 `aud=eaagp-gateway` 的合法 RIT：**全局门通过，但路由拒绝**（期望 resolve；shadow 折叠为 `RUNTIME_IDENTITY_REQUIRED`，enforce 口径为 `AUDIENCE_MISMATCH`）。
- 因此“纯 Bearer RIT”没有一条能同时满足两道路径；只有 **mTLS 让全局门提前 return** 后，路由才能按 resolve 受众完成验签。

### 2.3 设计事实（不是实现疏漏的借口，而是评审必须同时保留的约束）

- 两个受众均已登记：`RUNTIME_IDENTITY_AUDIENCES = ['eaagp-gateway','eaagp-runtime-resolve']`（`runtime-identity/claims.ts:24-27`）。
- **受众隔离是被测试保护的既有安全语义**：`p17-rit-pep.test.mjs:409-431`（RI-03）明确断言“resolve 受众 token 重放到 `/gateway/mcp/check` 必须 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`”。修复不得把该测试改宽松。
- 全局门不是唯一认证：resolve 路由自身重新验签并做会话绑定/租户/PDP；但全局门承担了“统一 fail-closed + 节点租户一致性”的防御纵深（`index.ts:154-165`）。
- 纯 Bearer RIT 的注释意图见 `index.ts:83-103`（P1-7b）；当前 G1 与该意图冲突。

## 3. 影响

### 3.1 功能与集成

1. **任何不能提供客户端证书的调用方无法使用 HTTP resolve**：上游 TLS 由非 mTLS 代理终止、跨云运行体、无法安装节点证书的 runtime、以及按 P1-7b 设计只领 RIT 的 agent。
2. 节点 `node.win.1` 之外的新节点若只配置 RIT，需先补 mTLS 证书生命周期（签发/轮换/吊销）才能用该入口——把“令牌准入”变成“证书准入”，扩大运维面。
3. `post-p1-http-enforce-deferred.md` 的 HTTP 入口验收无法对纯 Bearer 客户给出通过结论；只能标注“mTLS 路径 PASS、Bearer 路径 BLOCKED”。
4. 存在被“开绕过开关/临时放宽受众”推动的风险；本卡明确禁止以 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED` 或降低受众校验作为绕行。

### 3.2 安全

1. **当前不是权限提升**：冲突结果是拒绝，内容侧未泄露。
2. **修复的主要安全风险是受众边界被稀释**：若全局门改为“接受所有已登记受众”，则所有依赖全局门、但不在路由内二次校验受众的端点都会开始接受 resolve 受众 token；必须逐一盘点并保持 RI-03 语义。
3. **可观测性缺口（G2）放大误判**：shadow 下受众不匹配被折叠成 `RUNTIME_IDENTITY_REQUIRED` 且不写 DENY 审计（`runtime-identity/pep.ts:253-255`），排障时难以区分“没带 token”“受众错”“scope 错”。本卡的验收要求包含受众不匹配的 DENY 审计（见 AC4），但不要求本轮切 enforce。

### 3.3 交付与验收

- 阻塞 G1 关闭；不阻塞四眼部署与 D1-3。
- 生产准入仍为 **NOT ADMITTED**；HTTP 入口的 enforce 验收（D2）继续 **DEFERRED**。

## 4. 非目标

- 不在本卡内修改 `RUNTIME_IDENTITY_MODE`（保持未设置/shadow）、不开 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、不改 `MARKET_*` 或任何生产 gate。
- 不新增迁移、不改变 RIT claims/scope 模型、不改变 resolve 的 10 个检查点语义。
- 不把“mTLS+RIT 已 PASS”升级为“HTTP 入口整体通过”。

## 5. 可选方案

### 方案 A：全局门受众白名单（接受 `eaagp-gateway` + `eaagp-runtime-resolve`）

- 做法：`index.ts` 全局门改为按已登记受众集合校验（`allowedAudiences` 或等价），路由仍保留逐字受众检查。
- 优点：改动最小、单点维护；纯 Bearer resolve 立即打通；mTLS 路径不变。
- 缺点/风险：
  - 全局门的信任边界从“只服务 gateway”扩展到“所有已登记受众”；需要证明**每个**消费 `req.runtimeIdentity` 的端点都自行校验受众或本身与受众无关。
  - 若某端点只依赖全局门，resolve 受众 token 可跨端点重放（RI-03 语义被破坏）。
  - 需要在启动期断言/清单化端点-受众矩阵，否则未来新端点会静默继承放宽后的门。
- 适用条件：完成端点盘点，确认所有敏感端点均有路由级受众校验，且增加回归测试。

### 方案 B：路由专用门（按精确路径选择受众；默认 gateway，fail-closed）

- 做法：全局门不再对 `/api/v1/runtime/resolve` 施加 `eaagp-gateway` 受众，而是按路径映射到 `eaagp-runtime-resolve`，或将该精确路径从全局 RIT 门豁免、由路由完成完整认证；未登记路径一律默认 `eaagp-gateway`。
- 优点：
  - 保留按端点的受众隔离，最贴合 RI-03；
  - 默认 fail-closed，新增路径不会自动放宽；
  - 与“路由自己最清楚需要什么受众”的现有结构一致（resolve 已经完整重验）。
- 缺点/风险：
  - 全局门出现路径分支，需防路径匹配漂移（前缀/编码/尾斜杠）；
  - resolve 路径失去全局门的“节点租户一致性”防御纵深（路由已有租户校验，但需在评审中确认等价）；
  - 需要启动期注册表 + 漂移测试，避免“代码改了、映射没改”。
- 适用条件：接受一个显式“路径 → 受众”注册表，并在启动期与路由注册对齐校验。

### 方案 C：维持仅 mTLS（现状，不改代码）

- 做法：不改代码；在契约/运维文档中明确 `POST /api/v1/runtime/resolve` 需要“节点 mTLS + resolve 受众 RIT”双凭据。
- 优点：零代码风险；传输层绑定最强；当前生产已按此路径 PASS。
- 缺点/风险：
  - 与 P1-7b“纯 Bearer RIT”设计意图冲突；
  - 排除合法纯 Bearer 调用方，节点证书生命周期成为硬依赖；
  - HTTP 入口无法对纯 Bearer 客户验收，后续每个新运行体都要先解决证书；
  - 可能长期积累“绕过开关”的运维压力。
- 适用条件：Human/Architect 明确接受“resolve 仅 mTLS”，并同步修订契约与 P1-7b 表述（不能继续宣称纯 Bearer 可用）。

### 5.1 方案比较（供评审，不代替决策）

| 维度 | A 全局白名单 | B 路由专用门 | C 仅 mTLS |
|---|---|---|---|
| 纯 Bearer resolve | 打通 | 打通 | 仍阻断 |
| 受众隔离（RI-03） | 依赖端点盘点，风险中 | 显式保留，风险低 | 不变 |
| 代码改动量 | 小 | 中（注册表+断言） | 零 |
| 新端点漂移风险 | 高（默认放宽） | 低（默认 gateway） | 无 |
| 运维/证书负担 | 低 | 低 | 高 |
| 与 P1-7b 设计一致 | 是 | 是 | 否（需改契约） |
| 建议 | 备选 | **倾向（待评审）** | 兜底 |

> 说明：倾向 B 的理由是“默认拒绝 + 逐端点受众”同时满足可用性与 RI-03；最终以 Architect + SEC 评审结论为准。

## 6. 风险与控制（无论选哪个方案）

| ID | 风险 | 控制 |
|---|---|---|
| R1 | 受众边界被稀释，resolve token 可打到其他端点 | 保留/新增逐端点受众校验；RI-03 及 ERP/QMS/gateway 受众回归必须绿 |
| R2 | 路径匹配漂移导致错误豁免或错误拒绝 | 精确路径匹配（方法+路径），启动期注册表断言，负向测试覆盖前缀/尾斜杠/编码 |
| R3 | shadow 折叠掩盖拒绝原因（G2） | 至少为受众不匹配写 DENY 审计（actor 取自已验签 token），响应码在 shadow 下可保持折叠但审计必须可辨 |
| R4 | 修复顺带放宽其他安全开关 | 变更 diff 只允许受众门相关文件；部署前对比 `.env.prod` sha 与容器 env |
| R5 | 纯 Bearer 打通后 token 泄露面增大 | 缩短 TTL、绑定 session/resource、jti 撤销、审计 `RUNTIME_IDENTITY_ISSUED` 已有；评审确认无需新增机制 |
| R6 | 回滚不彻底 | 仅代码变更、无迁移；回滚 = revert + 重建镜像；验收含 healthz 与 RI-03 |

## 7. 验收标准（修复实施后，另行授权）

- **AC1 正向**：无 mTLS、仅 `Authorization: Bearer <RIT aud=eaagp-runtime-resolve>`，在合法 session/scope/租户下 `POST /api/v1/runtime/resolve` 返回 **200**，响应 schema/decisionId/auditId 完整。
- **AC2 隔离**：同一 resolve 受众 token 打 `/gateway/mcp/check`（及 ERP/QMS 工具门）→ **401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`**（RI-03 不变）；`aud=eaagp-gateway` token 打 resolve → 401（enforce 口径 `AUDIENCE_MISMATCH`）。
- **AC3 失败路径**：无 Bearer 且无 mTLS → 401；human JWT → 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`；错误 scope → 403 `SCOPE_DENIED`；跨租户 → 403 `TENANT_MISMATCH`。
- **AC4 审计**：受众不匹配的 DENY 事件落 `runtime_audit_event`，actor 六字段来自已验签 token（不得再用 `legacy-human-jwt` 占位）；shadow/enforce 行为在文档中写明。
- **AC5 回归**：`p1-runtime-resolve.test.mjs`（≥31 用例）、`p17-rit-pep.test.mjs`、`p17-rit-token.test.mjs`、ERP/QMS 受众相关套件全绿；`tsc -p tsconfig.json --noEmit` = 0。
- **AC6 契约**：更新 runtime-identity / resolve 契约中的受众矩阵与“端点-受众”注册表说明；启动期断言与注册表一致。
- **AC7 生产边界**：部署前后 `.env.prod` sha 均为 `044eb636…`（46 行、`MARKET_*` 为空、`RUNTIME_IDENTITY_MODE` 未设置）；`healthz=200`；未开任何绕过开关；`RUNTIME_IDENTITY_MODE=enforce` 属 D2 另行授权。
- **AC8 回滚**：revert 代码提交 → 重建镜像 → `healthz=200` → RI-03 绿；无迁移回退。

## 8. 责任与流程

| 角色 | 职责 |
|---|---|
| Architect | 选定 A/B/C；产出受众矩阵/注册表设计；更新契约/ADR；确认与 P1-7b 表述一致 |
| SEC | 安全评审与签署：受众隔离、重放、审计归属、shadow/enforce 失败语义 |
| QA | 按 AC1–AC8 出验证矩阵与真实请求/响应、审计行证据 |
| Manager | 集成排期、变更窗口、回滚演练 |
| Human | 代码修复与生产变更授权（本卡不构成授权） |

流程建议：本卡评审 → 方案冻结（ADR/契约）→ 代码 + 测试 → QA 独立验证 → SEC 签署 → Human 授权部署 → 生产窗口与回滚演练。

## 9. 本轮未做（明确边界）

> 本节是**评审轮次**的历史边界；G1-B 实现轮次（方案 B）的改动范围、测试与剩余风险见
> [`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md)。实现轮次同样
> **未部署、未改 `.env.prod`、未切 `RUNTIME_IDENTITY_MODE`、未开任何绕过开关**。

1. 未修改 `governance/src/index.ts`、`runtime-resolve.ts` 或任何受众校验代码。
2. 未修改 `.env.prod`、compose、容器 env 或生产 gate。
3. 未创建模拟审批、未代替真人审批、未做真实双人四眼验收（见部署证据的 NOT RUN）。
4. 未切 `RUNTIME_IDENTITY_MODE=enforce`，未开 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`。
5. 未改变 `post-p1-http-enforce-deferred.md` 的 DEFERRED 状态。

## 10. 参考

| 类别 | 位置 |
|---|---|
| 全局门 | `governance/src/index.ts:103`、`:121-180`（受众校验 `:148-153`，失败 `:176-179`） |
| Resolve 路由 | `governance/src/delivery/runtime-resolve.ts:47`、`:51`、`:675-689`、`:712-717`；装配 `delivery/session-api.ts:780` |
| 受众登记 | `governance/src/runtime-identity/claims.ts:24-27` |
| 受众隔离测试 | `governance/test/p17-rit-pep.test.mjs:409-431`（RI-03） |
| Shadow 折叠 | `governance/src/runtime-identity/pep.ts:253-255` |
| RIT 签发 | `governance/src/runtime-identity/routes.ts:168-200`（`audience` 请求字段，默认 `eaagp-gateway`） |
| 现场证据 | [`p1-http-runtime-resolve-shadow.md`](./p1-http-runtime-resolve-shadow.md) §3（用例 2）、§7（G1–G4） |
| 后续验收边界 | [`post-p1-http-enforce-deferred.md`](./post-p1-http-enforce-deferred.md) |
| 部署证据 | [`p1-four-eye-deploy-2026-11-30.md`](./p1-four-eye-deploy-2026-11-30.md)、[`post-p1-execution-evidence.md`](./post-p1-execution-evidence.md) §14 |
