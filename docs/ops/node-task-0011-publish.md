# 发布说明：node-task-0011（node-agent 兼容 BuildArtifact contentDigest v2，包 1.0.0-p1-24）

- 任务卡源文件：`docs/ops/node-task-0011-build-content-digest-v2.md`
- 发布文件名（Caddy 静态）：`node-tasks/node-task-0011-build-content-digest-v2.md`
- 服务器路径：`/opt/eaagp/console/dist/tools/node-tasks/node-task-0011-build-content-digest-v2.md`
- 访问 URL：`https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0011-build-content-digest-v2.md`
- `taskId`：`node-task-0011-build-content-digest-v2`
- 报告接口：`POST https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0011-build-content-digest-v2/report`

> **2026-12-26 item 117 阶段 1 同步注记**：任务卡本地版本已加入运维同步注记（唯一规范任务 `MfgDshNodeAgentSystem`、遗留 `MfgDshNodeAgentResident` 备份 XML 后禁用、不新增 Logon 触发等）；本发布说明记录的服务器发布副本与卡片 sha `/ 2026-11-30` 为历史发布版本，保持原样、**未重新发布**；重新发布须另批授权。

## 1. 卡片发布证据（2026-11-30）

| 项 | 值 |
|---|---|
| 卡片 sha256（本地=服务器=HTTP 下载） | `c84dff08cc4bd44d31dc40cdc95dd611ac548262efbca217bb5eed6dfe79f5d5` |
| 字节数 | 13011 |
| HTTP | `200`，`content-type: text/markdown; charset=utf-8`，`size_download: 13011` |
| 服务器路径/权限 | `/opt/eaagp/console/dist/tools/node-tasks/node-task-0011-build-content-digest-v2.md`（`0644`） |

```bash
# 校验命令（Manager 侧可复现）
curl -sS -o /tmp/card0011.md -w '%{http_code} %{content_type} %{size_download}\n' \
  https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0011-build-content-digest-v2.md
sha256sum /tmp/card0011.md   # 期望 c84dff08…
```

**注意（本环境 Caddy 行为）**：不存在的 `*.md` 路径会回落到 SPA `index.html` 并返回 `200`
（`text/html`，491 B）。因此"curl 200"不能单独作为发布成功的证据，必须同时核对
`content-type: text/markdown` + `content-length`/sha256（本次已核对）。

## 2. 配套节点包（已上传静态目录）

| 项 | 值 |
|---|---|
| 包名 | `eaagp-node-pkg-1.0.0-p1-24.zip` |
| sha256 | `9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f` |
| 大小 / 文件数 | 205653 B / 72 files（payload 499672 B，payloadDigest `sha256:984c4703…708d`） |
| 服务器路径 | `/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-24.zip`（+ `.sha256` / `.manifest.json`，`0644`） |
| URL | `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-24.zip` |
| HTTP 复核 | `200`、`content-type: application/zip`、`size_download: 205653`，下载复算 sha 与本地一致 |
| 构建 | `node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-24`（离线、确定性；`deploy/dist/` gitignored） |
| 校验 | `node deploy/pkg/verify-node-pkg.mjs <zip>` → **15/15 PASS**，secret scan 0 findings |
| 源码改动 | `node-agent/node-agent.mjs`（2ff2b67，v2 marker 门控）、`node-agent/test/artifact-contract.test.mjs`（2ff2b67）、`node-agent/package.json`（版本）、`node-agent/README.md`；详见卡片附录 A |
| 测试 | `node --test 'test/*.test.mjs'` → **296/296 pass**（Node 24.19.0，Windows） |

- 包不进入 Git（`deploy/dist/` 被忽略）；发布副本在服务器静态目录。
- 回滚：卡片 §8（还原 `C:\eaagp\backups\node-p1-24-<stamp>`）；包回退到 p1-23（`134be5d3…`）。

## 3. 验收边界

- 本卡验收：节点 1.0.0-p1-24 对
  `eaagp.build-content-digest/v2` 工件按 v1+v2 marker 复算摘要并与治理面一致；历史 v1 工件 payload
  逐字节不变；不出现 `digest mismatch` 误报。
- **未在本次执行**：节点侧升级与 v2 真机激活（需管理员 PowerShell + Human 窗口 + 绑定 v2 Release），
  见卡片 §2–§7 与 `post-p1-execution-evidence.md` §15.5。
- 不构成生产准入：不创建/绕过 Grant、PDP policy、RIT scope，不修改生产配置。
