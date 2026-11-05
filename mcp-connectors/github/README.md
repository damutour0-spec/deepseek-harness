# GitHub MCP 连接器

GitHub 代码托管与协作工具连接器（只读优先 + 写操作审批），遵循 ADR-2（工具边界 = MCP）、
ADR-3（只读优先、写操作走审批）。用 stdlib `urllib` 调 GitHub REST API，除 MCP SDK 外零额外依赖。

## 工具

只读（默认可用）：

| 工具 | 说明 |
|---|---|
| `search_repositories(query, per_page)` | 搜索仓库（`org:...`、`language:...`、`stars:>...`） |
| `search_issues(query, per_page)` | 全局搜索 issue / PR |
| `get_repository(owner, repo)` | 仓库信息 |
| `get_file_content(owner, repo, path, ref)` | 读文件内容（文本附 `decoded` 字段） |
| `list_issues(owner, repo, state, per_page)` | 列 issue |
| `get_issue(owner, repo, issue_number)` | issue 详情 |
| `list_pull_requests(owner, repo, state, per_page)` | 列 PR |
| `get_pull_request(owner, repo, pull_number)` | PR 详情 |
| `list_commits(owner, repo, per_page)` | 提交历史 |
| `list_branches(owner, repo, per_page)` | 分支列表 |
| `get_authenticated_user()` | 当前 token 用户（连通性自检） |

写操作（`[write]`，需 DSH 侧审批 / 岗位档案裁剪）：

| 工具 | 说明 |
|---|---|
| `create_issue(owner, repo, title, body)` | 新建 issue |
| `add_issue_comment(owner, repo, issue_number, body)` | issue 评论 |
| `create_pull_request(owner, repo, title, head, base, body)` | 新建 PR |
| `add_pull_request_comment(owner, repo, pull_number, body)` | PR 评论 |

在 DSH 中工具名按 `mcp__github__<tool>` 命名空间注册（ADR-2）。

## 运行

```powershell
# 1) 安装依赖（仅 MCP SDK）
pip install "mcp[cli]<2"

# 2) 配置 GitHub Personal Access Token（只读：public_repo / read:org；写操作：repo）
$env:GITHUB_TOKEN = "ghp_xxxxxxxx"

# 3) 本地调试
cd "E:\work\deepseek harness\mcp-connectors\github"
mcp run server.py            # 或 python server.py
```

环境变量：

| 变量 | 说明 | 默认 |
|---|---|---|
| `GITHUB_TOKEN` | GitHub PAT（建议必填，避免未认证限流） | 空 |
| `GITHUB_API_URL` | GitHub API 根地址（GHE 改为 `https://git.example.com/api/v3`） | `https://api.github.com` |

## DSH 接入

在 DSH profile 的 `cordis.patch.yml` 追加 `dsh-mcp-client` 行，把本连接器作为 stdio MCP server 挂载：

```yaml
- insert:
    - id: mcp-github
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: github
        transport: stdio
        command: python
        args: ["E:/work/deepseek harness/mcp-connectors/github/server.py"]
        env:
          GITHUB_TOKEN: "ghp_xxxxxxxx"
```

挂载后模型工具目录出现 `mcp__github__*`；按岗位档案（preset）的 `toolAllow` 裁剪，
写工具（`create_issue` / `add_*` / `create_pull_request`）经 `approval` 强制人审（蓝图 §9.4）。

## 安全注意

- 只读工具给 `public_repo` / `read:org` 最小权限；写工具按需 `repo` 权限。
- 不要把 token 硬编码进仓库，用环境变量 / 凭据注入。
- GitHub 未认证 API 限流 60 次/小时，带 token 为 5000 次/小时。
