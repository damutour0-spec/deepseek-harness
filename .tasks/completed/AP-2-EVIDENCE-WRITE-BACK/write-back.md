# AP-2 服务器证据副本回写说明

- 日期：2026-12-04 00:19:55 +08（`2026-12-03T16:19:55Z`）
- 执行人：Grok worker / Manager 集成
- 仓库基线：`feat/eaagp001-ontology-skill` @ `fdc84d8`（GitHub API 复核仍是该 SHA；`git fetch` 到 `github.com:443` 被连接重置）
- 写入位置：`docs/ops/ap-2-execution-evidence.md` §15.4（append-only）。§0–§15.3 未改。

## 读了什么

宿主 `cocomao@10.0.6.185`：

- `ls -ld /opt/eaagp/evidence/ap-2-apply` 成功：`drwxr-x--- 2 root root 4096 Dec  3 11:45`，即 `750 root:root`。目录 mtime 仍是 2026-12-03 11:45 +08。
- `ls` 列目录内容被拒绝（rc=2）。`sudo -n` 需要口令，没有使用口令。

文件名、大小、数字 uid 和 sha256 走 [`sec-qa-ap-2-review.md`](../../../docs/ops/sec-qa-ap-2-review.md) §10 的既有入口：`docker exec -u 0 -w /data/node-task-evidence/ap-2-apply deploy-governance-1`。挂载是 `/opt/eaagp/evidence` → `/data/node-task-evidence`。容器内实际命令是 `ls -la`、`find -printf`、`sha256sum *`、`sha256sum -c 00-MANIFEST.txt`。没有把输出重定向进该目录，没有 `chmod`/`chown`/`tee`/编辑。

原始输出：[`logs/prod-readonly-20261204.txt`](logs/prod-readonly-20261204.txt)。

## 核对结果

| 项 | 结果 |
|---|---|
| 文件数 | 34 |
| 目录权限 | `750 root:root`，与 §15.2 加固后相同 |
| 文件模式 | 全部 `640`。21 个 uid 0（`root:root`）：manifest、服务器副本、19 个 `ap4-*`。13 个 uid 1000：AP-2 期文件。宿主 `id` 为 `uid=1000(cocomao)`，容器把 uid 1000 显示为 `node` |
| manifest | `78196ba44dbb6f4c48dd4ac69afe042a322c044cadbdd3fbbe0dd4e24e4aa9d3`，5538 B |
| 服务器 `ap-2-execution-evidence.md` | `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd`，39930 B |
| `sha256sum -c 00-MANIFEST.txt` | 34 条记录，**33 OK / 1 FAILED**。AP-4 段 20/20 OK。唯一 FAILED 是 `## sha256` 段里 AP-2 时代的历史记录。`28 lines are improperly formatted`，`1 computed checksum did NOT match` |
| §14.9 的 19 个 `ap4-*` | 与本次 sha256 逐条相同 |

服务器副本没有更新。§15.3 的「服务器副本未变」仍然成立。本次回写的是仓库里的清单，不是把新正文拷回 `/opt/eaagp/evidence/ap-2-apply/`。

## 仓库文件哈希

追加 §15.4 之后，按 LF 入库的 `docs/ops/ap-2-execution-evidence.md` 为 **670 行 / 55494 B**，sha256：

`125815733bf3c31e8a2411d30bb05183386f8d99a8ff49638e7e84ac4cf50e17`

本机 `core.autocrlf=true`，工作区是 CRLF（56164 B，sha256 `c93b3948131b75aec5393dc15508727851abc875bb33061860a9fd7270082674`）。上面的 LF 哈希对应该次提交进 git 的字节。

## 没有做的事

生产目录、`tenant_config`、env、gate、容器和数据库都没有写。没有读取证据正文，也没有读取 secret 正文。T3/T4 仍是 `NOT RUN`。AP-2 关闭口径和生产准入 `NOT ADMITTED` 都没有改。
