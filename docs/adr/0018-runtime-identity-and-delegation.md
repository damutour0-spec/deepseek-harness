# 0018. Runtime Identity + Delegation Context（节点/服务短期身份，禁用 admin JWT 作节点身份）

- 状态：proposed（P1-1 契约评审后转 accepted）
- 日期：2026-11-25
- 决策者：Architect
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C5/§3.5/§6 D4（FROZEN）；`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md` §3（gateway token=admin JWT、过期、明文暴露）；`governance/src/pdp.ts`（PrincipalKind 已含 `node|service|runtime`，`runtimeBinding:null`）
- 关联契约：[`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md)

## 背景

P0 节点用 **人类 admin JWT**（`erp-mcp.jwt`）访问 PEP `/gateway/mcp/check`，后果已在 P0 验收报告登记：

1. 审计 actor 变成人类 `00002018`，无法区分「人发起」与「节点代办」；
2. token 失效即整条 MCP 链路 401，且无法按节点撤销（只能改全局 secret）；
3. token 出现在可读目录 / task events 中，无轮换粒度；
4. 无法表达 `tenant/node/audience/scope` 绑定，跨租户只能靠业务代码判断。

P1 必须把「节点身份」从人类会话身份中剥离，并让每次工具/知识/上下文访问都带实时委托与审计。

## 决策

1. **Runtime Identity Token（RIT）** 采用 compact JWS（`typ=EAAGP-RIT/v1`，`alg=EdDSA`，Ed25519，`kid` 必填），与会话 JWT（`auth-tokens.ts`，HMAC 两段式）**不同格式、不同密钥用途、不同校验路径**。签名密钥用途域为 `runtime-identity`，与 `release-manifest` / `session-lease` 隔离。
2. **必填 claims**：
   `iss`（固定 `eaagp-governance`）、`sub`（`runtime:<kind>:<id>`）、`aud`（PEP/网关受众，必须逐字校验）、`iat/nbf/exp`、`jti`、`tenantId`、`nodeId`（service 身份为 `null`）、`kind`（`node`|`service`）、`scope[]`（粗粒度动作允许集）、`revocationEpoch`。
   **禁止** claims：`sessionId` 非空（P1 只做 node-level，任务级留 P2）、`role:admin` 之类的通用管理员语义、任意用户身份字段。
3. **TTL 与新鲜度硬限**：`exp - iat ≤ 3600s`（推荐 300s）；`nbf - iat ≤ 30s`；PEP 允许 60s 时钟偏移。超限 token 一律 `RUNTIME_IDENTITY_INVALID`。
4. **轮换**：密钥以 `kid` 版本化，`GET /api/v1/runtime/identity/keys` 暴露公钥（无秘密）；旧 `kid` 在过渡窗（建议 2×TTL）内仍可验签，窗口后移除。节点在 `exp - 60s` 前刷新；刷新失败时 fail-closed 而不是续用过期 token。
5. **撤销**：两级——
   - 单 token：`jti` 进入 `runtime_identity_revocation`（含原因、到期、撤销人），PEP 每次校验；
   - 整节点：`node.revocation_epoch` +1，所有旧 epoch token 立即失效。
   撤销检查失败/存储不可用 → fail-closed（`AUTHORIZATION_UNAVAILABLE`）。
6. **Delegation 不由 token 自称**：`delegatedBy` 从**已验签的 SessionManifest.principal** 服务端派生；若 token 携带 `delegatedBy` 且与 SessionManifest 不一致 → `RUNTIME_DELEGATION_MISMATCH`（409）。无会话调用时 `delegatedBy=null`。
7. **审计 actor 六字段冻结**：`runtimeIdentity / tenantId / sessionId / taskId / grantId / delegatedBy`。所有 P1 新增/接线的运行侧审计（工具调用、知识检索、上下文解析、PEP 拒绝）都必须写这 6 个字段；P0 的 `erp_audit_event` 通过 expand-only 迁移补列，新增通用表 `runtime_audit_event` 承载知识/上下文/QMS。
8. **过渡（P0 → P1）**：
   - 引入 `RUNTIME_IDENTITY_LEGACY_JWT`（默认 `deny`）；`allow` 时接受 P0 的人类 JWT，但 principal 标记 `authn.method='sso'`、`legacyIdentity=true`，审计额外记 `delegatedBy=token.sub` 且 **禁止**签发新 Session；
   - P1-7 完成 + P1-9 验收前，生产必须切到 RIT；切换判据：连续 24h `legacy_identity_used=0` 且工具/知识调用 PASS；
   - `C:\eaagp\secrets` 迁移与轮换流程归 P1-8b，P1-7 只要求 token 不再进入 task events / 可读目录。
9. **PDP 复用不新造授权**：RIT 只解决「你是谁、能到哪个租户/受众、粗粒度范围」；每次操作仍由 PDP 按 Session/Task/Grant/Policy 实时求值，`AuthzPrincipal.runtimeBinding` 由 P1-7 填 `{nodeId, resourceId, sessionId, manifestDigest, revocationEpoch}`。

## 备选方案

- **A（否决）** 继续用 admin JWT + 命名约定：无法撤销、无法区分代办、审计污染，且与 C5 直接冲突。
- **B（否决）** mTLS 客户端证书作为唯一身份：P0 已有 mTLS 骨架，但证书轮换/租户绑定/作用域表达仍不足，且本地 DSH 部署成本高；P1 保留为 `authn.method='mtls'` 的加强路径，RIT 仍是主路径。
- **C（否决）** task-level token：P2 范围，P1 用 node-level + 审计委托字段（冻结）。
- **D（采纳）** 独立 Ed25519 RIT + 短 TTL + kid 轮换 + jti/epoch 双撤销 + 服务端派生 delegation（本 ADR）。

## 后果

- 正面：审计可按 runtime identity 聚合；节点失陷可单点撤销；租户/受众在密码学层绑定。
- 正面：与既有 PDP 的 `PrincipalKind=node|service`、`AuthnMethod` 完全对齐，不需要改决策模型。
- 负面：新增密钥管理、撤销表、刷新端点、PEP 校验路径与节点侧刷新逻辑；P1-9 必须验证「旧 admin JWT 被拒」。
- 负面：`release-signing.ts` 的密钥加载需抽象为按用途加载（`runtime-identity`），否则复制配置逻辑会漂移。
- 负面：短期内两套 token 并存，必须用开关 + 指标（`legacy_identity_used`）约束过渡期。
