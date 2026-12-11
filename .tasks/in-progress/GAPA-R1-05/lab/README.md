# GAPA-R1-05 集成验证 LAB（可复现）

本目录是 GAPA-R1-05 的验证脚本与运行说明。它只做验证，不改产品代码。

## 环境

- 主机：Windows（DSH workspace），Node `v24.19.0`。
- 数据库：一次性 `postgres:16` 容器 `r105-lab-pg`，`127.0.0.1:15450`，库 `mfg_r105`，用户 `mfg`（LAB-only 密码）。
- 治理服务：从当前 commit 构建的 `governance/dist/index.js`，`https://127.0.0.1:18085`。
- 认证：`AUTH_DISABLED=false`，`JWT_SECRET` 为本次随机 LAB 测试密钥；人类请求走服务端真实 HMAC 验签中间件。
- 服务身份：LAB 自建 CA 签发的 `sec-client` 客户端证书，经 `SERVICE_PRINCIPALS` 指纹映射为 `sec`，走真实 mTLS。
- PDP/PEP：真实 PostgreSQL `policy` 表 + `evaluateDecision`；`AUTHZ_PEP_MODE=shadow`（默认）。资产子资源路由自身直接强制 Decision。
- 额外 LAB 开关：`SEC_APPROVAL_WITHDRAW_ENABLED=true`，仅用于执行“撤销后消费被拒”的真实负向；生产默认关闭。
- 端口隔离：未使用 `15432`/`15433`/`15439`/`15446`/`3000`/`5432`，未连接 B-1/C1 观测容器或生产库。

## 目录

| 文件 | 作用 |
| --- | --- |
| `start-lab.ps1` | 创建 postgres 容器、跑真实迁移、生成 LAB 证书并启动治理进程；设置 `SEC_APPROVAL_WITHDRAW_ENABLED=true`，写入仓库证据前脱敏 `jwtSecret`/DB 口令 |
| `start-gov.mjs` | 以固定、可复现的 env 启动已构建的治理进程；写脱敏后的证据 `lab-env.json` |
| `stop-lab.ps1` | 停止自建进程并删除自建容器 |
| `seed.mjs` | 基础 LAB 数据：两租户、人类 Actor、角色、PDP 策略 |
| `lib.mjs` | 真实 HTTPS 客户端（Bearer / mTLS）、PostgreSQL、证据收集 |
| `scenarios.mjs` | 场景 1–8 的实际 API 操作与数据库核对；s8 按 `RUN_STARTED_AT` 统计单次 Decision 增量 |
| `pdp-down-probe.mjs` | 限定 PDP 断库范围：子资源读/Studio 写 503，`GET /assets/:id` 仍 200 |
| `m1-inputs.mjs` | 采集 commit/PR 顺序、契约 Digest、PDP 快照、身份快照 |

## 复现

```powershell
# 1) 依赖与构建（仓库根）
cd governance
npm ci
npm run build
cd ..

# 2) 启动一次性 PostgreSQL 16 与治理进程；进程/容器名与端口均独立
#    脚本生成随机 LAB DB 口令，运行时只写入 %LOCALAPPDATA%\Temp\r105-lab\lab-env.json
powershell -NoProfile -ExecutionPolicy Bypass -File .tasks/in-progress/GAPA-R1-05/lab/start-lab.ps1
# 若容器已在运行、只需重启进程，从运行时 temp 文件带出连接串：
# $env:R105_RUNTIME="$env:LOCALAPPDATA\Temp\r105-lab"
# $env:R105_DATABASE_URL=(Get-Content "$env:R105_RUNTIME\lab-env.json" -Raw | ConvertFrom-Json).dbUrl
# node .tasks/in-progress/GAPA-R1-05/lab/start-gov.mjs governance 15450 18085

# 3) 基础数据
node .tasks/in-progress/GAPA-R1-05/lab/seed.mjs

# 4) 全部场景（单 commit / 单环境 / 单身份集 / 单策略）
#    全新空库时 s8 的单次增量应为 92 PERMIT / 60 DENY = 152
node .tasks/in-progress/GAPA-R1-05/lab/scenarios.mjs all m1-full-run

# 5) PDP 断库范围探针（不计入 250）
node .tasks/in-progress/GAPA-R1-05/lab/pdp-down-probe.mjs

# 6) M1 输入
node .tasks/in-progress/GAPA-R1-05/lab/m1-inputs.mjs

# 7) 清理
powershell -NoProfile -ExecutionPolicy Bypass -File .tasks/in-progress/GAPA-R1-05/lab/stop-lab.ps1
```

`start-lab.ps1` / `start-gov.mjs` 只把 `JWT_SECRET`、DB 口令等运行时 Secret 写到 `%LOCALAPPDATA%\Temp\r105-lab\lab-env.json`（本机临时目录，不进入仓库）。写入仓库 `evidence/lab-env.json` 的是脱敏副本：`jwtSecret` 固定为 `<redacted: LAB runtime only>`，`dbUrl` 口令为 `<redacted>`。

## 结果

`evidence/m1-full-run/`：8 个场景组，250 项检查，245 PASS / 1 FAIL / 4 NOT RUN。唯一失败是 `GET /api/v1/assets/:id`：跨租户 404 比不存在 404 多一个 `decisionId` 字段，构成存在性侧信道（见 `delivery.md` 的产品发现）。4 项 NOT RUN 是 schema/ontology/knowledge/connector 的“固定夹具测试”，代码只对 Tool/Skill 提供该端点，工具执行会返回 422 `FIXTURE_NOT_SUPPORTED`。

Decision 单次增量：152 = 92 PERMIT / 60 DENY；资产子资源强制路径 92/2，shadow 路由 58 DENY。`s8-evidence-index.json` 同时保留全表累计与 run-scoped 两个口径。独立 QA 报告与复跑证据见 `qa-independent-witness-report.md` 和 `evidence/qa-independent-run/`。
