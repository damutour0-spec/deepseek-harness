"""MCP 工具连接器模板（M0-4）。

复制本目录为 mcp-connectors/<system>，替换工具与连接逻辑。
依赖：pip install "mcp[cli]"
运行：python server.py（或 mcp run server.py）
"""
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("mcp-connector-template")


@mcp.tool()
def ping() -> str:
    """连通性测试工具：返回 pong。"""
    return "pong"


@mcp.resource("config://info")
def info() -> str:
    """连接器说明资源。"""
    return "制造平台 MCP 工具连接器模板"


if __name__ == "__main__":
    mcp.run()
