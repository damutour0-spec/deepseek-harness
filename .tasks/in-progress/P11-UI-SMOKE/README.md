# P11-UI-SMOKE（P11-139 联调证据目录模板）

> 修订 2026-12-23（item 160 / PR #144 已合入 `555bcad` 之后）：下文和 `evidence.md` 里的 A-08 human / E2E-A **BLOCKED** 是 P11-139 当次原始记录，没有改写。该阻塞已由后续 lab 复跑解除，结果在 `.tasks/in-progress/P11-144-HUMAN-E2E/evidence.md`。这不是生产验收，不改变 P11 准入状态。`lab/api-smoke.mjs` 仍按 12-16 的历史预期断言 human 列表 403，不要把它当作当前口径的通过条件。

状态：**本地 lab 已执行（2026-12-23）**。证据见 `evidence.md`。这是本机 disposable lab 和合成 human admin 会话，不是企业微信 SSO，不是生产验收，不改变 P11 准入状态。UI-A human 浏览器 E2E 仍是 BLOCKED。

- 计划与用例清单：`docs/ops/p11-backend-smoke-plan-20261216.md`（身份修订以该文件为准）
- 本目录只放 12-16 联调证据/模板/只读预检骨架；**不存放 cookie/token/nonce 真值/私钥/客户端证书/生产数据**。
- 环境标签只允许 `lab` / `integration`；**不是生产验收，不改变 P11 准入状态**。
- 禁止用 mock/单元测试结果冒充真实后端联调；不把夹具页当验收入口。
- 只读：所有 smoke/E2E 仅 GET；不在 UI 上创建/装载/终止/重试会话。
- **身份（Owner A）**：UI-B 用 lab human admin 做真实浏览器 E2E（Observability 拒绝节点/服务身份）。UI-A API smoke 用节点 mTLS。UI-A 浏览器 human E2E 为 **BLOCKED**（B 线 P11-B-HUMAN-READ）；139 不阻塞于该任务。human 列表 403 `NODE_IDENTITY_REQUIRED` 是这条 BLOCKED，不是环境故障，也不是新缺陷。
- **139 不用 `AUTH_DISABLED`，也不做渲染 smoke。**
- 节点 mTLS 可以 `GET …/manifest`，但只能打非 `MANIFEST_READY` 会话。F-03 的 Manifest 走 humanRead，否则 NOT RUN。不得为 smoke 把 `MANIFEST_READY` 改成 `LOADING`。

## 文件约定

| 文件/目录 | 用途 |
|---|---|
| `evidence-template.md` | 执行后复制为 `evidence.md` 并填写（环境、对象 ID、API 脱敏样例、截图、PASS/FAIL/NOT RUN、缺陷/观察项） |
| `preflight.mjs` | 只读预检骨架（Node ≥20，无第三方依赖；仅 GET；自动脱敏 nonce；不写后端） |
| `runs/` | 预检结果、网络请求清单、状态前后快照 |
| `screenshots/` | `YYYYMMDD-<env>-<case>-<step>[-pass\|fail].png` |
| `api/` | 脱敏 API 样例（`*.sanitized.json`） |
| `videos/` | 可选录屏（环境支持时） |

## 快速开始

```powershell
$env:LAB_GOVERNANCE_URL = "https://<lab-host>:<port>"   # 禁止生产
# UI-B human admin：$env:LAB_COOKIE = "<session-cookie>"（仅当前 shell，不落盘/不入库）
# 不要设置 AUTH_DISABLED。139 不用它。

node .tasks/in-progress/P11-UI-SMOKE/preflight.mjs `
  --base $env:LAB_GOVERNANCE_URL `
  --tenant "tenant-a" `
  --resource "<F-01 resourceId>" `
  --out ".tasks/in-progress/P11-UI-SMOKE/runs/preflight.json"
```

注意：
- `preflight.mjs` 走 human cookie。认证开启时，其中的 `GET /api/v1/market/sessions` 预期 403 `NODE_IDENTITY_REQUIRED`（计划 A-08，已知 BLOCKED）。这不是环境故障，也不是新缺陷。UI-A 另用节点 mTLS：列表可以打，Manifest 只打非 `MANIFEST_READY`。
- 脚本在非 human 身份下不调用 `GET …/manifest`，避免非 humanRead 路径把会话打成 `LOADING`。
- 输出会把键名含 `nonce` 的值改成 `[REDACTED_NONCE]`，并且不写请求头/cookie。归档前仍要人工看一遍。
- UI-B 的 console dev：在 `console/` 设置 `$env:GOVERNANCE_API_URL = $env:LAB_GOVERNANCE_URL` 后 `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`，浏览器用 human admin。`vite preview` 没有 proxy，不能直接指向 lab。
