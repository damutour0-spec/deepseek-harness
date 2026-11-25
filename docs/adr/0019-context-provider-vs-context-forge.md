# 0019. Context Provider 是治理契约，ContextForge 是可选实现（不作为硬依赖）

- 状态：proposed（P1-1 契约评审后转 accepted）
- 日期：2026-11-25
- 决策者：Architect
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C3/§4 P1-4（FROZEN）；ADR-0003 第 8 条（知识设施复用优先 + ContextProvider 运行时注入）；REQ-KCX-005；P0 实现 `governance/src/{context-studio,context-service,context-composition,context-delivery}.ts`
- 关联契约：[`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md)、[`phase2-p1-asset-unified-contract.md`](../contracts/phase2-p1-asset-unified-contract.md)

## 背景

方向上要验证 ContextForge（上下文网关/组装引擎）。但 P0 已经存在一套**可运行**的 Context 能力：

- `context_provider_definitions`（provider 注册：`source_kind ∈ {request-facts, knowledge-snapshot}`、`supported_scopes`、`freshness_seconds`、`auth_requirements`）；
- `GET /context-providers/:id/describe`、`POST /:id/check-access`、`POST /:id/resolve`；
- `composeGovernedContext`（stable/work/realtime 分节、token 预算、`contextHash`、`deniedCount`、`sourceRefs`）；
- `context-delivery.ts`（X25519 + HKDF + AES-256-GCM 的受控下发，AAD 绑定 task/assignment/snapshot/hash/expiry）。

若把 ContextForge 部署作为 G3 的验收前提，会把「治理契约是否可用」与「某产品是否部署」绑死，且引入新的数据边界与 HA 风险。

## 决策

1. **P1 必做的是治理契约，不是产品**：Provider 必须支持
   `describe` / `checkAccess` / `resolve` 三个动作，并且：
   - `describe` 不返回秘密、不触达外部系统（`externalSystemCalled:false`）；
   - `checkAccess` 只回答「该主体在该 provider/资源上是否可解析」，不返回内容；
   - `resolve` 必须带 `sessionId/taskId` 上下文，先过 PDP，再返回 `contextItems + sourceRefs + contextHash + observedAt/expiresAt`。
2. **Provider 声明资产化**（ADR-0014）：`context` 类型资产 + `eaagp.context/v1` 版本；`context_provider_definitions` 增加 `asset_id/asset_version_id`，**降级为运行时注册投影**，不再拥有独立身份。未绑定资产的 provider 在新 Session 中 fail-closed（`CONTEXT_PROVIDER_ASSET_UNBOUND`）。
3. **ContextForge 只做可选 PoC**：允许以 Adapter 方式接入（`providerRef=context-forge@x.y.z`），但：
   - 不得成为 P1 核心验收依赖（P1-9 场景 A 不依赖它）；
   - 不得绕过 PDP/PEP，不得把 ContextForge 的 ACL 当作 EAAGP 授权；
   - 未完成选型门槛（版本固定、数据边界、退出机制）前，只能写「候选/待 PoC」。
4. **Provider 与 Gateway-Federation 分层**：Provider 负责「按主体解析上下文」；Gateway 负责外发/网络/秘密（`/gateway/egress/check`）；Composer（现有 `composeGovernedContext`）负责分节、预算、冲突与 hash。ContextForge 如果引入，只能替换/增强 Composer 或 Provider 实现，三者边界不变。
5. **实时上下文不生成资产版本**：`work`/`realtime` 的解析结果写入 `context_snapshots`（含 `contextHash/observedAt/expiresAt/provider_ids/source_refs`），不新增 AssetVersion；只有 Provider 声明变化才产生新版本。
6. **P0 的 studio resolve 路由不是运行路径**：`POST /api/v1/context-providers/:id/resolve` 保留为 Studio/调试入口；Agent 运行必须走带 `sessionId/taskId` 的 Runtime Resolve（P1-5），其拒绝/审计语义不同。

## 备选方案

- **A（否决）** 以 ContextForge 作为 P1 上下文能力的唯一实现：部署/选型未定，且会把治理契约与产品耦合。
- **B（否决）** 只保留 P0 的 Studio 路由，不做 Runtime 会话绑定：无法满足「每次检索检查 PDP + 来源/版本/Digest」的 G2/G3。
- **C（采纳）** 治理契约优先、Provider 资产化、ContextForge 仅 Adapter 可选（本 ADR）。

## 后果

- 正面：G3 可在不部署 ContextForge 的情况下 PASS；ContextForge 未来接入有明确边界与退出路径。
- 正面：现有 `context-service.ts` 的 `principalAllowed` 与 `context-studio.ts` 中的重复实现可合并为一处（P1-4 清理点），减少 ACL 语义漂移。
- 负面：Provider 资产化需要回填与 fail-closed 开关，历史 provider 在回填前不可用于新 Session。
- 负面：Runtime Resolve 与 Studio Resolve 两条路径必须明确区分，测试需覆盖「Studio 路由不得被 Agent 用来绕过会话授权」。
