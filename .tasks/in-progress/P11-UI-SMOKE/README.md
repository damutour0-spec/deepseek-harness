# P11-UI-SMOKE（P11-139 联调证据目录模板）

状态：**NOT RUN（等待 Owner/环境 owner 提供 lab/integration 环境与夹具；等待 B 线确认夹具字段说明）**。

- 计划与用例清单：`docs/ops/p11-backend-smoke-plan-20261216.md`
- 本目录只放 12-16 联调证据/模板/只读预检骨架；**不存放 cookie/token/nonce 真值/私钥/生产数据**。
- 环境标签只允许 `lab` / `integration`；**不是生产验收，不改变 P11 准入状态**。
- 禁止用 mock/单元测试结果冒充真实后端联调；不把夹具页当验收入口。
- 只读：所有 smoke/E2E 仅 GET；不在 UI 上创建/装载/终止/重试会话。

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
# 真实 SSO：$env:LAB_COOKIE = "<session-cookie>"（仅当前 shell，不落盘/不入库）
# AUTH_DISABLED=true lab：无需 cookie

node .tasks/in-progress/P11-UI-SMOKE/preflight.mjs `
  --base $env:LAB_GOVERNANCE_URL `
  --tenant "tenant-a" `
  --resource "<F-01 resourceId>" `
  --out ".tasks/in-progress/P11-UI-SMOKE/runs/preflight.json"
```

注意：
- `preflight.mjs` 仅在 `/auth/me` 200（或 `AUTH_DISABLED=true` dev 身份）时继续会话/Manifest 探针；未认证/非 human 身份不调用 `GET …/manifest`（避免非 humanRead 路径触发 `LOADING` 写副作用）。
- 输出已递归脱敏键名含 `nonce` 的字段（值 → `[REDACTED_NONCE]`），并拒绝输出请求头/cookie；仍请人工复核后再归档。
- console dev 指向 lab 后端：在 `console/` 设置 `$env:GOVERNANCE_API_URL = $env:LAB_GOVERNANCE_URL` 后 `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`；`vite preview` 无 proxy，不能直接指向 lab。
