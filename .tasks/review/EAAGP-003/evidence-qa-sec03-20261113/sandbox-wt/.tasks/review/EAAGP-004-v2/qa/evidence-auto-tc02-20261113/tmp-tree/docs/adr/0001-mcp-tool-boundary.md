# 0001. 工具边界采用 MCP、数据访问走数仓 ADS/DWS

- 状态：accepted
- 日期：2026-10-23

## 背景

业务系统（SAP/MES/PLM/QMS/SRM/WMS/EAM/LIMS）与数据资产（数仓/Neo4j/知识库）需要被数字员工编排的 Agent 调用。需确定工具的统一接入边界与数据访问路径。

## 决策

1. **工具边界 = MCP**：每个业务系统封装为一个 MCP Server（Python），由 DSH `dsh-mcp-client` 连接并注册到 `ctx.tools`；仅贴近 DSH 内核的能力（文件/会话/审批）写成 DSH Host Bundle。
2. **数据访问走数仓 ADS/DWS**：Agent 读指标/分析数据优先走数仓 ADS/DWS（指标服务），不直连生产库。

## 备选方案

- 全部工具写成 DSH 插件（放弃 MCP）：失去语言无关性与跨运行时复用，被否。
- 直连生产库读数据：合规与解耦风险高，被否。

## 后果

- 正面：工具可复用、可 Python 写、可被未来非 DSH agent 复用；口径一致、解耦。
- 负面：需维护 MCP Server 的生命周期与版本；数仓 ADS/DWS 需具备所需指标服务能力。
