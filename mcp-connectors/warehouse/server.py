"""数仓 ADS/DWS MCP 连接器（真实实现，替代 stub）。

读取指标定义/口径：默认从治理面语义注册表读取（可作为数仓 ADS/DWS 的替身），
生产环境把 WAREHOUSE_ENDPOINT 指向真实数仓指标服务即可，无需改代码。

依赖（仅 MCP SDK，用 stdlib urllib 查数仓，避免额外 HTTP/DB 依赖）：
    pip install "mcp[cli]"
运行：
    mcp run server.py     # 或 python server.py
"""
import json
import os
import urllib.request

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("warehouse-ads-dws")

WAREHOUSE_ENDPOINT = os.environ.get("WAREHOUSE_ENDPOINT", "http://localhost:3000").rstrip("/")


def _get(path: str):
    """GET 数仓指标服务并解析 JSON。"""
    with urllib.request.urlopen(f"{WAREHOUSE_ENDPOINT}{path}", timeout=5) as r:
        return json.loads(r.read().decode("utf-8"))


@mcp.tool()
def query_metric(metric_id: str) -> dict:
    """查询指标定义与口径。

    指标 id 形如 metric.<domain>.<metric>（如 metric.production.oee）。
    返回该指标在语义注册表中的元数据（id/名称/版本/schema）。
    查询指标「值」需把 WAREHOUSE_ENDPOINT 指向真实数仓 ADS/DWS 指标服务。
    """
    try:
        return _get(f"/assets/{metric_id}")
    except Exception as e:  # noqa: BLE001
        return {"error": str(e), "metric": metric_id}


@mcp.tool()
def list_metrics() -> list[dict]:
    """列出可用指标（语义注册表 metric.* / dataProduct）。"""
    try:
        return _get("/semantics")
    except Exception as e:  # noqa: BLE001
        return [{"error": str(e)}]


if __name__ == "__main__":
    mcp.run()
