# 一键回归测试与 CI

> 本文是当前测试入口。目标是在干净本机或 CI 中重现治理面、节点 Agent、真实 TLS／mTLS 和浏览器回归，不依赖已有数据库、3000 服务、正式 TaskRun 或真实模型账号。

## 一、环境要求

- Node.js 22 LTS（最低 20，且必须支持 `diagnostics_channel.tracingChannel`）。
- 本机测试需要 Chrome 和 OpenSSL；CI 使用非管理员的 `ubuntu-latest`，避免 Windows 管理员账户被 PostgreSQL 拒绝启动。
- 浏览器默认使用 Windows Chrome 路径，可通过 `CHROME_PATH` 覆盖；CI 使用 `/usr/bin/google-chrome`。
- 首次启动嵌入式 PostgreSQL 可能需要联网下载二进制。
- 安装两个子项目的锁定依赖：

```powershell
npm ci --prefix governance
npm ci --prefix console
```

`node-agent` 没有第三方 npm 依赖，根目录也不需要安装额外依赖。

## 二、一键命令

在仓库根目录执行：

```powershell
npm test              # 完整回归：核心测试 + 隔离浏览器测试
npm run test:core     # 构建、单元测试、后端全链路、mTLS、Web lint
npm run test:ui       # 隔离 PostgreSQL + 治理 API + 全部浏览器测试
```

完整回归当前基线为 **283 项检查**：

| 范围 | 当前基线 |
|---|---:|
| 治理面单元测试 | 43 |
| 节点 Agent 单元测试 | 25 |
| 五套隔离后端运行时回归 | 101 |
| 真实 TLS／mTLS | 10 |
| 七套浏览器回归 | 104 |
| 合计 | 283 |

这些数字是当前验收基线，不是脚本中硬编码的通过条件；每个套件会根据自己的断言决定成败。

## 三、隔离与端口

测试结束后，治理进程、浏览器、Vite 和嵌入式 PostgreSQL 都会清理。默认端口如下：

| 用途 | 默认端口 | 覆盖变量 |
|---|---:|---|
| 后端运行时 PostgreSQL / 治理面 | 55432 / 3100 | `TEST_PG_PORT` / `TEST_GOV_PORT` |
| mTLS PostgreSQL / 治理面 | 55433 / 34443 | `TEST_MTLS_PG_PORT` / `TEST_MTLS_GOV_PORT` |
| 浏览器回归 PostgreSQL | 55434 | `TEST_UI_PG_PORT` |
| 浏览器回归治理面 | 3000 | `TEST_UI_GOV_PORT` |
| 浏览器回归 Vite | 7173 | `UI_TEST_PORT` |

本机已有开发治理面占用 3000 时，在 PowerShell 中执行：

```powershell
$env:TEST_UI_GOV_PORT = "3001"
$env:TEST_UI_PG_PORT = "55435"
$env:UI_TEST_PORT = "7174"
npm test
```

浏览器测试会拒绝复用已经在 `TEST_UI_GOV_PORT` 提供 HTTP 的服务，避免误把现有开发环境当作隔离环境。

## 四、浏览器测试数据边界

`governance/scripts/test-ui-runtime.mjs` 会：

1. 创建独立 PostgreSQL 并执行全部迁移。
2. 启动 `AUTH_DISABLED=true` 的隔离治理面。
3. 通过真实治理 API 创建 Schema、Tool、Draft、AssetVersion、RolePackage、BuildArtifact、PackageRelease、Assignment、TaskRun 和 ContextSnapshot。
4. 依次运行七个浏览器套件并清理环境。

`governance/scripts/ui-fixture.mjs` 只负责建立 UI 测试数据。TaskRun 的完成结果明确标记为夹具结果，**不代表真实 DSH／模型执行，也不代表生产验收**。真实资产生产实机流程仍使用 `governance/scripts/asset-production-formal.mjs` 单独执行。

## 五、CI

工作流位于 `.github/workflows/regression.yml`，在以下事件运行：

- `push`
- `pull_request`
- `workflow_dispatch`

CI 使用 Ubuntu、Node.js 22 和两个 `package-lock.json` 的 `npm ci`，随后执行根目录 `npm test`。Windows 专用节点启动参数由单元测试覆盖，完整 PostgreSQL／mTLS／浏览器集成测试在非管理员 Linux 环境执行。成功或失败都会上传浏览器验证结果和结构化验收报告，保留 14 天；证据文件缺失会使工作流失败，不再静默忽略。

本地证据位置：

- `.runtime/mtls-live-verification.json`
- `.runtime/ui-asset-production-fixture.json`
- `console/ui-validation/**/validation-result.json`
- `console/ui-validation/` 下的页面截图

## 六、不在自动 CI 中的外部验收

以下项目需要真实企业材料、外部账号或专门实机，不会被上述结果替代：

- 企业 CA 签发链与企业证书策略联调。
- 企业微信外部 OAuth 回调和组织同步。
- 真实 DSH 模型任务、长期在线、物理断网与故障演练。
- 多节点分批发布、HA、灾备和生产容量验收。
