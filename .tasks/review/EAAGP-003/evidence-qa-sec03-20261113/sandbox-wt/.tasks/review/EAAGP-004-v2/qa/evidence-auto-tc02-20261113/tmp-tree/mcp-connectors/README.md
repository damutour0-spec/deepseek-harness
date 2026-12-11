# MCP 工具连接器

每个业务系统一个 **MCP Server**（Python），一次部署、任意 DSH 实例复用（蓝图 §8.1 / ADR-2）。

## 约定

1. **一系统一连接器**：`mcp-connectors/<system>/`，如 `sap/`、`mes/`、`warehouse/`、`neo4j/`。
2. **只读优先**：写操作工具需标注 `write: true`，走审批（ADR-3 数据访问优先数仓 ADS/DWS）。
3. 从 `_template/` 复制起步，替换 `server.py` 的 tool + 连接逻辑。
4. 工具 id 遵守命名空间 `tool.<system>.<verb>_<noun>`。

## 开发

```bash
cp -r _template sap
cd sap
pip install "mcp[cli]"
mcp run server.py   # 本地调试
```

DSH 侧通过 `dsh-mcp-client` 连接并自动注册工具到 `ctx.tools`。

## 已实现连接器

- `warehouse/` — 数仓 ADS/DWS 只读（指标定义/口径）
- `github/` — GitHub 代码托管与协作（只读 + 写操作审批）
