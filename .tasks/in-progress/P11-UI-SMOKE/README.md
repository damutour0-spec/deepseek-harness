# P11-UI-SMOKE（P11-139 联调证据目录模板）

状态：**NOT RUN（等待 Owner/环境 owner 提供 lab/integration 环境与夹具）**。身份口径已按 B 线 2026-12-15 确认写入计划，联调本身尚未执行。

- 计划与用例清单：`docs/ops/p11-backend-smoke-plan-20261216.md`（身份修订以该文件为准）
- 本目录只放 12-16 联调证据/模板/只读预检骨架；**不存放 cookie/token/nonce 真值/私钥/客户端证书/生产数据**。
- 环境标签只允许 `lab` / `integration`；**不是生产验收，不改变 P11 准入状态**。
- 禁止用 mock/单元测试结果冒充真实后端联调；不把夹具页当验收入口。
- 只读：所有 smoke/E2E 仅 GET；不在 UI 上创建/装载/终止/重试会话。
- **身份**：UI-B 用 lab human admin 做真实浏览器 E2E（Observability 拒绝节点/服务身份）。UI-A 会话列表 API smoke 用节点 mTLS 或服务身份（`auth.nodeId` / `auth.serviceId`）。UI-A 浏览器 human E2E 为 **BLOCKED**（B 线 P11-B-HUMAN-READ）；139 不阻塞于该任务。
- **`AUTH_DISABLED` 不是 139 验收。** 只有 Owner 批准的页面渲染可以使用，记录必须写「绕过认证、非 E2E 验收」。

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
# 不要设置 AUTH_DISABLED 来让下面的 UI-A 列表变成 200。那不是 139 验收。

node .tasks/in-progress/P11-UI-SMOKE/preflight.mjs `
  --base $env:LAB_GOVERNANCE_URL `
  --tenant "tenant-a" `
  --resource "<F-01 resourceId>" `
  --out ".tasks/in-progress/P11-UI-SMOKE/runs/preflight.json"
```

注意：
- `preflight.mjs` 走 human cookie。认证开启时，其中的 `GET /api/v1/market/sessions` 预期 403 `NODE_IDENTITY_REQUIRED`（计划 A-08）。这不是环境故障。UI-A 列表 smoke 另用节点或服务身份，只 GET 列表，不 GET Manifest。
- 脚本在非 human 身份下不调用 `GET …/manifest`，避免非 humanRead 路径把会话打成 `LOADING`。
- 输出会把键名含 `nonce` 的值改成 `[REDACTED_NONCE]`，并且不写请求头/cookie。归档前仍要人工看一遍。
- UI-B 的 console dev：在 `console/` 设置 `$env:GOVERNANCE_API_URL = $env:LAB_GOVERNANCE_URL` 后 `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`，浏览器用 human admin。`vite preview` 没有 proxy，不能直接指向 lab。
