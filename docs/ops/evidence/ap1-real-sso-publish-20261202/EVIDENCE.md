# AP-1 真实 SSO 探针发布证据（2026-12-02）

> **2026-12-03 更新**：本目录描述的 `/opt/eaagp/console/dist/tools/ap1/` 已于 `2026-12-03T01:50:35Z` 整体删除（html + 2 个 ps1 + README）；四个 URL 现仅回退 `index.html`（491 B，sha 与 `dist/index.html` 一致）。原发布记录保留为历史证据，删除核验见 [`ap-1-real-sso-evidence.md`](../../ap-1-real-sso-evidence.md) §7。

## 来源

| 项 | 值 |
| --- | --- |
| 本地仓库 | `E:\work\deepseek harness` |
| 本地 HEAD | `722b08be58428abad6a5d5dc9ef5ad97156e38e7`（722b08b） |
| 源文件 | `deploy/ap1-real-sso-probe.ps1`（tracked，未修改） |
| 源文件 sha256 | `293a3c4b853ac64bf0a191077845248702b308a8209042c5ea5ecaae32d7c2bb` |
| 源文件大小 | 43281 字节 |

## 目标

| 项 | 值 |
| --- | --- |
| 主机 | `cocomao@10.0.6.185` |
| 安装路径 | `/opt/eaagp/console/dist/tools/ap1/` |
| 容器可见路径 | `/srv/console/tools/ap1/`（Caddy 只读挂载 `/opt/eaagp/console/dist`） |
| 目录权限 | 0755 root:root |
| 文件权限 | 0644 root:root |

## 发布文件

| 文件 | 大小 | SHA-256 |
| --- | --- | --- |
| `ap1-real-sso-probe.ps1` | 43281 | `293a3c4b853ac64bf0a191077845248702b308a8209042c5ea5ecaae32d7c2bb` |
| `ap1-real-sso-probe-README.md` | 7670 | `4ea20ccf4b3513c03759c7ebd3db1171d6b031f5792ef6d57d6825976120c91e` |

README 源：`deploy/ap1-real-sso-probe-README.md`（UTF-8 无 BOM，LF，140 行）；本地副本 `执行步骤.md` 同目录。

## HTTP 校验（`https://eaagp.lcetron.com:4433/`）

| 检查项 | .ps1 | README.md |
| --- | --- | --- |
| URL | `/tools/ap1/ap1-real-sso-probe.ps1` | `/tools/ap1/ap1-real-sso-probe-README.md` |
| HTTP 状态 | 200 | 200 |
| Content-Type | `text/plain; charset=utf-8` | `text/markdown; charset=utf-8` |
| Content-Length | 43281 | 7670 |
| 实际下载字节 | 43281 | 7670 |
| 下载 sha256 = 本地 | 是 | 是 |
| Server | Caddy | Caddy |

SPA 回退核对：不存在路径 `/tools/ap1/nonexistent-probe-xyz` 返回 `200 text/html 491`（index.html）。
本次两个探针 URL 均返回 **非 text/html** 的真实文件且字节级 sha 与本地一致，排除 SPA 回退误判。

## 边界确认

- 仅在 `tools/` 下新增 `ap1/` 目录及 2 个文件；`dist/` 根目录、`tools/` 其他文件 mtime 与 sha 未变。
- 未修改 Caddy 配置、未 reload、未改动其他静态文件、未执行 AP-2/C1 enforce/部署。
- 服务器临时文件保留：`/tmp/ap1-real-sso-probe.ps1`、`/tmp/ap1-real-sso-probe-README.md`（便于审计，可随时删除）。

## 证据文件

- `remote-probe.txt` / `remote-probe2.txt`：发布前环境探测
- `scp-upload.txt`：脚本上传
- `remote-install-script.txt`：脚本安装与三方 sha 比对（/tmp、dist、容器）
- `remote-dir-verify.txt`：目录名/权限精确核验（无 CR 污染）
- `http-headers-script.txt`：.ps1 HTTP 响应头
- `remote-install-readme.txt`：README 安装与 sha
- `final-server-snapshot.txt`：最终目录快照与 sha
- `执行步骤.md`：README 本地副本
