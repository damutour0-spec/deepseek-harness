# 0008. DSH 资源注册与 attestation 门禁（平台 ADR-10）

- 状态：accepted
- 日期：2026-11-11
- Human 批准：2026-11-11

## 背景

M-03 规定只有**已注册 DSH 资源**可见企业 Agent 市场；现状只有 `node`/`runtime_instance` + enrollment token + mTLS 证书指纹（`migration-v31-node.sql`/`migration-v31-mtls.sql`），**无资源实体、无 attestation、无市场门禁**。

## 决策

1. 新增 `DSHResource`（resourceId = tenant+node+instance），绑定 tenant、node、runtime instance、fleet tags、runtime 版本/能力、容量；
2. 注册 = mTLS 客户端证书 + 节点 Ed25519 身份密钥挑战响应 + tenant 绑定；设备合规声明作为**附加证据**（默认 informational，是否硬门禁由 SEC/Human 定）；
3. 周期复证（TTL）、暂停/吊销、密钥/证书轮换；吊销级联 Lease/ToolGrant 失效；
4. 门禁：全部 `/api/v1/market/dsh/*` 需 REGISTERED + attestation 有效 + tenant 匹配；未注册列表返回空、动作 403，不泄露目录（PR-28）。

## 备选方案

- B) 仅节点密钥（受限例外，可组合）。
- C) 仅设备合规声明（附加证据）。
- D) 静态 token（不采用）。
- 推荐 A（mTLS + 节点身份 + tenant 绑定）。

## 后果

- 正面：满足 PR-28/DD-28、可审计。
- 负面：证书/密钥生命周期与运维成本；需 SEC 确认合规声明强度（OQ-29 BLOCKER）。
