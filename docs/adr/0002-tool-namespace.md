# 0002. 工具命名空间：mcp__<server>__<tool> 与 tool.* 并存

- 状态：accepted
- 日期：2026-10-26

## 背景

工具统一注册进 `ctx.tools`，需要统一命名空间以支持「按岗位裁剪 + 数据网关路由 + 来源区分」。

## 决策

| 来源 | 命名空间 | 示例 |
|---|---|---|
| MCP 连接器（dsh-mcp-client 注册） | `mcp__<server>__<tool>` | `mcp__erp__get_order`、`mcp__mes__line_status` |
| 企业原生插件（Cordis，高吞吐/强事务/深度缓存） | `tool.<system>.<verb>_<noun>` | `tool.mes.read_workorder` |
| 数据库直连 | `db__<source>__<query>` | `db__warehouse__query_metric` |

## 后果

- 正面：命名即路由，数据网关可按前缀区分来源；岗位档案的 `toolAllow`/`toolDeny` 可精确到命名空间。
- 负面：与早期 `tool.*` 约定并存，迁移期需兼容（不强制一次性重命名）。
