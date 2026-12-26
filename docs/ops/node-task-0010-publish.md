# 发布说明：node-task-0010（node-agent 支持 Manifest KNOWLEDGE Entry，包 1.0.0-p1-23）

- 任务卡源文件：`docs/ops/node-task-0010-knowledge-entry-support.md`
- 发布文件名（Caddy 静态）：`node-tasks/node-task-0010-knowledge-entry-support.md`
- 服务器路径：`/opt/eaagp/console/dist/tools/node-tasks/node-task-0010-knowledge-entry-support.md`
- 访问 URL：`https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0010-knowledge-entry-support.md`
- `taskId`：`node-task-0010-knowledge-entry-support`
- 报告接口：`POST https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0010-knowledge-entry-support/report`

> **2026-12-26 item 117 阶段 1 同步注记**：任务卡本地版本已加入运维同步注记（唯一规范任务 `MfgDshNodeAgentSystem`、遗留 `MfgDshNodeAgentResident` 备份 XML 后禁用、不新增 Logon 触发等）；本发布说明记录的服务器发布副本与卡片 sha `/ 2026-11-30` 为历史发布版本，保持原样、**未重新发布**；重新发布须另批授权。

## 1. 卡片发布证据（2026-11-30）

| 项 | 值 |
|---|---|
| 卡片 sha256（本地=服务器=HTTP 下载） | `242f16be25f77cb781ae9fdb8df23286090fd3174905ea0af53e9bcecd3e0719` |
| 字节数 | 12341 |
| HTTP | `200`，`content-type: text/markdown; charset=utf-8`，`content-length: 12341` |
| 服务器路径/权限 | `/opt/eaagp/console/dist/tools/node-tasks/`（`rw-rw-r--`） |

```bash
# 校验命令（Manager 侧可复现）
curl -sS -o /tmp/card0010.md -w '%{http_code} %{content_type} %{size_download}\n' \
  https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0010-knowledge-entry-support.md
sha256sum /tmp/card0010.md   # 期望 242f16be…
```

**注意（本环境 Caddy 行为）**：不存在的 `*.md` 路径会回落到 SPA `index.html` 并返回 `200`
（`text/html`，491 B）。因此"curl 200"不能单独作为发布成功的证据，必须同时核对
`content-type: text/markdown` + `content-length`/sha256（本次已核对）。

## 2. 配套节点包（已上传静态目录）

| 项 | 值 |
|---|---|
| 包名 | `eaagp-node-pkg-1.0.0-p1-23.zip` |
| sha256 | `134be5d3c5ce911db2e25dcc7d93663bb6612ab5877b8c768ee7b464e0ce5c4d` |
| 大小 / 文件数 | 204939 B / 72 files（payload 497611 B，payloadDigest `sha256:2c0981b5…e660`） |
| 服务器路径 | `/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-23.zip`（+ `.sha256` / `.manifest.json`，`0644`） |
| URL | `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-23.zip` |
| HTTP 复核 | `200`、`content-type: application/zip`、下载复算 sha 与本地一致 |
| 构建 | `node deploy/pkg/build-node-pkg.mjs`（离线、确定性；`deploy/dist/` gitignored） |
| 校验 | `node deploy/pkg/verify-node-pkg.mjs <zip>` → **15/15 PASS**，secret scan 0 findings |
| 源码改动 | `node-agent/session-protocol.mjs`、`node-agent/session-loader.mjs`、`node-agent/package.json`、`node-agent/test/knowledge-reference.test.mjs`（新增）、`node-agent/test/ontology-compat.test.mjs`、`node-agent/README.md`；详见卡片附录 A |
| 测试 | `node --test 'test/*.test.mjs'` → **295/295 pass** |

- 包不进入 Git（`deploy/dist/` 被忽略）；发布副本在服务器静态目录。
- 回滚：卡片 §7（还原 `C:\eaagp\backups\node-p1-23-<stamp>`）；包回退到 p1-22（`60f3b923…`）。

## 3. 验收边界

- 本卡验收：节点升级后**不再**出现 `KNOWLEDGE is not a typed delivery type (INV-01)`；
  含 KNOWLEDGE 的 SessionManifest 能通过验签与装载登记；心跳能力/attestation 不变。
- **未在本次执行**：节点侧升级与真机会话（需管理员 PowerShell + Human 窗口），见卡片 §2–§6 与
  `post-p1-execution-evidence.md` §10.5。
- 不构成场景 A（P1-9）验收：真实 RAGFlow、Grant `knowledge` 维度、PDP `knowledge.retrieve`、
  RIT `knowledge.retrieve` scope 均不在本卡范围。
