# 发布说明：node-task-0009（节点 capability `knowledge.reference.v1`）

- 任务卡源文件：`docs/ops/node-task-0009-knowledge-capability.md`
- 发布文件名（Caddy 静态）：`node-tasks/node-task-0009-knowledge-capability.md`
- 服务器路径：`/opt/eaagp/console/dist/tools/node-tasks/node-task-0009-knowledge-capability.md`
- 访问 URL：`https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0009-knowledge-capability.md`
- `taskId`：`node-task-0009-knowledge-capability`
- 报告接口：`POST https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0009-knowledge-capability/report`

> **2026-12-26 item 117 阶段 1 同步注记**：任务卡本地版本已加入运维同步注记（唯一规范任务 `MfgDshNodeAgentSystem`、遗留 `MfgDshNodeAgentResident` 备份 XML 后禁用、不新增 Logon 触发等）；本发布说明记录的服务器发布副本与卡片 sha `/ 2026-11-27` 为历史发布版本，保持原样、**未重新发布**；重新发布须另批授权。

## 1. 卡片发布证据（2026-11-27）

| 项 | 值 |
|---|---|
| 卡片 sha256（本地=服务器=HTTP 下载） | `91a5afa6706165c8049cab4439d1f10cde3b5ffc9290f68d247ac0e00736ddbd` |
| 字节数 | 11549 |
| HTTP | `200`，`content-type: text/markdown; charset=utf-8`，`content-length: 11549` |
| 权限 | `0644`（`install -m 0644`） |

```bash
# 校验命令（Manager 侧可复现）
curl -sS -o /tmp/card0009.md -w '%{http_code} %{content_type} %{size_download}\n' \
  https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0009-knowledge-capability.md
sha256sum /tmp/card0009.md   # 期望 91a5afa6…
```

**注意（本环境 Caddy 行为）**：不存在的 `*.md` 路径会回落到 SPA `index.html` 并返回 `200`
（`text/html`，491 B）。因此"curl 200"不能单独作为发布成功的证据，必须同时核对
`content-type: text/markdown` + `content-length`/sha256（本次已核对）。

## 2. 配套节点包（未上传静态目录）

| 项 | 值 |
|---|---|
| 包名 | `eaagp-node-pkg-1.0.0-p1-22.zip` |
| sha256 | `60f3b9233137909e1c3a7fcae46a2c24e7d5b231c4253a90cc8209fc7dcba730` |
| 大小 / 文件数 | 200251 B / 72 files（payload 483224 B，payloadDigest `sha256:c905b1a7…`） |
| 构建 | `node deploy/pkg/build-node-pkg.mjs`（离线、确定性；`deploy/dist/` gitignored） |
| 校验 | `node deploy/pkg/verify-node-pkg.mjs <zip>` → **15/15 PASS**，secret scan 0 findings |
| 源码改动 | `node-agent/node-agent.mjs`（capability 常量）、`node-agent/package.json`（1.0.0-p1-22）、`node-agent/test/ontology-node-capabilities.test.mjs`；详见卡片附录 A |
| 测试 | `node --test 'test/*.test.mjs'` → 287/287 pass |
| 确定性对照 | 用同一构建器、未改动源码重建 1.0.0-p1-21 → `0537316a…`（与线上 p1-21 包逐字节一致） |

- **未上传**：包仅在 Manager 工作区（`deploy/dist/`）。Human 窗口前由 Manager 上传到
  `/opt/eaagp/console/dist/tools/` 并再次核对 sha；节点侧按卡片 §1 校验后使用。
- 源码改动当前**未提交**，待 Human 批准能力声明后再随实现提交；包不进入 Git。
- 回滚：卡片 §7（还原 `C:\eaagp\backups\node-p1-22-<stamp>`）。

## 3. 验收边界

- 本卡验收：心跳 `node.capabilities` 含 `knowledge.reference.v1` + `attestation_state=VALID`（治理面只读查询，见卡片 §5）。
- 不构成场景 A（P1-9）验收：真实 RAGFlow、Grant `knowledge` 维度、PDP `knowledge.retrieve`、RIT scope 均不在本卡范围。
