# Warehouse ADS/DWS MCP 连接器

数仓只读 MCP 工具（ADR-3：读指标优先走数仓 ADS/DWS，不直连生产库）。

## 工具

- `query_metric(metric_id)` — 查询指标定义/口径（`metric.<domain>.<metric>`）
- `list_metrics()` — 列出可用指标

## 运行

```bash
pip install "mcp[cli]"
mcp run server.py            # 或 python server.py
```

环境变量：

- `WAREHOUSE_ENDPOINT`：数仓指标服务地址，默认 `http://localhost:3000`（治理面，作为演示替身）；生产指向真实数仓 ADS/DWS。

## DSH 接入

DSH 侧用 `dsh-mcp-client` 连接本 server，工具自动注册进 `ctx.tools`，然后按岗位档案（preset）的 `toolAllow` 裁剪。
