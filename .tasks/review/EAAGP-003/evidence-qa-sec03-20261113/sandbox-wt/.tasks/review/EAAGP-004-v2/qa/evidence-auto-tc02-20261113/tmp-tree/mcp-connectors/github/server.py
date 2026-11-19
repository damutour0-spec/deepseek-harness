"""GitHub MCP 连接器（只读优先 + 写操作审批）。

通过 GitHub REST API（api.github.com）封装代码托管与协作工具，遵循
ADR-2（工具边界 = MCP）/ ADR-3（只读优先、写操作走审批）约定：
- 只读工具：仓库/议题/PR/提交/文件内容/用户自检查询，默认开启。
- 写操作工具：create_issue / add_issue_comment / create_pull_request 等，
  名称带 create_/add_ 前缀，docstring 以 [write] 标注；DSH 侧按岗位档案
  的 toolAllow 裁剪 + approval 强制人审。

依赖（仅 MCP SDK，用 stdlib urllib 调 GitHub，避免额外 HTTP 依赖）：
    pip install "mcp[cli]"
运行：
    $env:GITHUB_TOKEN = "ghp_xxxxxxxx"   # PowerShell
    mcp run server.py                    # 或 python server.py
"""
import base64
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("github")

API_BASE = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
TOKEN = os.environ.get("GITHUB_TOKEN", "")

WRITE_TOOLS = {
    "create_issue",
    "add_issue_comment",
    "create_pull_request",
    "add_pull_request_comment",
}


def _request(method: str, path: str, body: Optional[dict] = None) -> dict:
    url = f"{API_BASE}{path}"
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "dsh-mcp-github-connector",
    }
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        return {"error": f"{e.code} {e.reason}", "detail": detail[:2000]}
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)}


def _qs(**params) -> str:
    parts = []
    for k, v in params.items():
        if v is None or v == "":
            continue
        parts.append(f"{urllib.parse.quote(str(k))}={urllib.parse.quote(str(v))}")
    return ("?" + "&".join(parts)) if parts else ""

@mcp.tool()
def search_repositories(query: str, per_page: int = 10) -> dict:
    """搜索 GitHub 仓库。

    query 支持 GitHub 搜索语法，如 `org:deepseek-ai mcp`、`user:octocat`、
    `language:python stars:>1000`。
    """
    return _request("GET", f"/search/repositories{_qs(q=query, per_page=per_page)}")


@mcp.tool()
def search_issues(query: str, per_page: int = 20) -> dict:
    """全局搜索 issue 与 PR（query 支持 `repo:owner/repo`、`is:open` 等语法）。"""
    return _request("GET", f"/search/issues{_qs(q=query, per_page=per_page)}")


@mcp.tool()
def get_repository(owner: str, repo: str) -> dict:
    """获取单个仓库信息（名称/描述/stars/默认分支/语言/开源协议等）。"""
    return _request("GET", f"/repos/{owner}/{repo}")


@mcp.tool()
def get_file_content(owner: str, repo: str, path: str, ref: str = "") -> dict:
    """读取仓库内单个文件内容。

    path 为仓库内相对路径（如 `README.md`、`src/app.py`）；
    ref 可指定分支/标签/commit（默认分支）。文本文件结果附 `decoded` 字段，
    二进制文件仅返回 base64 的 `content`。
    """
    safe_path = urllib.parse.quote(path, safe="/")
    result = _request("GET", f"/repos/{owner}/{repo}/contents/{safe_path}{_qs(ref=ref)}")
    if isinstance(result, dict) and result.get("content"):
        try:
            result["decoded"] = base64.b64decode(result["content"]).decode("utf-8", errors="replace")
        except Exception:  # noqa: BLE001
            result["decoded"] = None
    return result

@mcp.tool()
def list_issues(owner: str, repo: str, state: str = "open", per_page: int = 30) -> dict:
    """列出仓库 issue（state=open/closed/all）。"""
    return _request("GET", f"/repos/{owner}/{repo}/issues{_qs(state=state, per_page=per_page)}")


@mcp.tool()
def get_issue(owner: str, repo: str, issue_number: int) -> dict:
    """获取单个 issue 详情。"""
    return _request("GET", f"/repos/{owner}/{repo}/issues/{issue_number}")


@mcp.tool()
def list_pull_requests(owner: str, repo: str, state: str = "open", per_page: int = 30) -> dict:
    """列出仓库 Pull Request（state=open/closed/all）。"""
    return _request("GET", f"/repos/{owner}/{repo}/pulls{_qs(state=state, per_page=per_page)}")


@mcp.tool()
def get_pull_request(owner: str, repo: str, pull_number: int) -> dict:
    """获取单个 PR 详情。"""
    return _request("GET", f"/repos/{owner}/{repo}/pulls/{pull_number}")


@mcp.tool()
def list_commits(owner: str, repo: str, per_page: int = 30) -> dict:
    """列出仓库提交历史。"""
    return _request("GET", f"/repos/{owner}/{repo}/commits{_qs(per_page=per_page)}")


@mcp.tool()
def list_branches(owner: str, repo: str, per_page: int = 30) -> dict:
    """列出仓库分支。"""
    return _request("GET", f"/repos/{owner}/{repo}/branches{_qs(per_page=per_page)}")


@mcp.tool()
def get_authenticated_user() -> dict:
    """返回当前 GITHUB_TOKEN 对应的用户信息（连通性/权限自检）。"""
    return _request("GET", "/user")

@mcp.tool()
def create_issue(owner: str, repo: str, title: str, body: str = "") -> dict:
    """[write] 在仓库新建 issue。"""
    return _request("POST", f"/repos/{owner}/{repo}/issues", {"title": title, "body": body})


@mcp.tool()
def add_issue_comment(owner: str, repo: str, issue_number: int, body: str) -> dict:
    """[write] 给 issue 添加评论。"""
    return _request("POST", f"/repos/{owner}/{repo}/issues/{issue_number}/comments", {"body": body})


@mcp.tool()
def create_pull_request(owner: str, repo: str, title: str, head: str, base: str, body: str = "") -> dict:
    """[write] 新建 Pull Request。

    head=源分支（含 fork 时为 `user:branch`），base=目标分支。
    """
    return _request(
        "POST",
        f"/repos/{owner}/{repo}/pulls",
        {"title": title, "head": head, "base": base, "body": body},
    )


@mcp.tool()
def add_pull_request_comment(owner: str, repo: str, pull_number: int, body: str) -> dict:
    """[write] 给 PR 添加评论（issue-comment 端点，兼容 PR 编号）。"""
    return _request("POST", f"/repos/{owner}/{repo}/issues/{pull_number}/comments", {"body": body})


if __name__ == "__main__":
    mcp.run()
