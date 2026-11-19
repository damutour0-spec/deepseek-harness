# 0010. Tool Gateway / ToolGrant / 本地执行（平台 ADR-12）

- 状态：accepted
- 日期：2026-11-11
- Human 批准：2026-11-11

## 背景

现状工具统一走 MCP（ADR-0001），但缺少执行模式、ToolGrant、本地 PEP、参数约束与证据；DD-26 要求统一 Gateway 引用并支持本地执行。

## 决策

1. **三种执行模式**：
   - `GATEWAY`：远程/SaaS/内部 API/数据库/远程 MCP，调用经 Gateway，PEP/DLP/审计集中；
   - `LOCAL`：shell/文件/本地 IDE/设备/本地模型，在 DSH 资源上执行，凭 Gateway 签发的短期 `ToolGrant` + 本地 PEP + 签名证据；
   - `CONNECTOR`：企业侧 connector/agent，仍由 Gateway 授权与审计。
2. **GateWay 做控制面**：工具注册、schema/版本、PDP 授权、ToolGrant 签发、审计、撤销下发；**不强制所有 payload 过网关**。
3. **打包 MCP Server**：不作为 DSH 产物下发；如需，另立 ADR 并走 Release 内可执行资产（签名/内容寻址/验签）。
4. 本地工具必须声明参数约束（路径/命令/域名/设备）、数据外发策略、证据策略。

## 备选方案

- A) 所有工具强制过 Gateway 代理：本地工具（shell/设备）不可行，被否。
- B) 工具全部直连 MCP、无 Gateway：无法统一授权/审计/撤销，被否。

## 后果

- 正面：三模式统一语义、可审计、可离线。
- 负面：需 DSH overlay/PEP 扩展（TG-11）与 ToolRegistry 迁移；嵌入式 Server 需另立 ADR。
- 待决：OQ-37（本地工具范围）、OQ-38（离线）、OQ-40（证据粒度）。
