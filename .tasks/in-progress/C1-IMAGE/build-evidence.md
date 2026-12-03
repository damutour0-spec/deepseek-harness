# C1-IMAGE 构建与最小验证证据：`c1-56a231b`（未部署）

- 状态：**候选镜像已在本机从 tag 净源构建；实验库最小验证 PASS；未部署、未 push 镜像、未 SSH 生产、未读未写 `.env.prod`、未打新 tag**
- 日期：2026-12-03（Asia/Shanghai）
- 部署包：准备中的步骤是 [deploy-package-v3.md](./deploy-package-v3.md)。[deploy-package.md](./deploy-package.md) 保留为 v2 历史候选，[deploy-package-v1.md](./deploy-package-v1.md) 已废止。v1 的 `applied=1 skipped=69` 与 `tenant_config` 0 行不能当生产通过标准。v3 文档写完不等于授权 A。
- AP-1 做法来自提交 `a2102be` 的 `docs/ops/ap-1-candidate-release.md`（本候选分支没有该文件）
- 任务单：[task-order.md](./task-order.md)

> 本地镜像 ID / 清单 digest：`sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`。实验库上 healthz 四次均为 200，运行中容器 `G1B_CODE=yes`，注册表断言错误 0 次，进程打出 `governance listening on :3000`。这不是生产部署，也不是 `RUNTIME_IDENTITY_MODE=enforce`。

---

## 1. 源身份

| 项 | 值 |
|---|---|
| tag | `c1-56a231b`（附注 tag 对象 `135de82749aa7e415035266d0065ea65b0f36186`） |
| commit | `56a231b2433bf97aed28130d4c292811149a3532` |
| 说明 | `docs(tasks): C1-CANDIDATE 交叉 QA 报告归档（Kimi QA，PASS）` |
| commit tree | `f101cd37600a514f3694c07c3b22fda6e09ec3d4` |
| 父提交 | `f59e60c2b9908675cc0063c68d0919c7a2f4cda8` |
| `governance/` tree | `8641bfde755747f33858f7eab226c98b10a0f092` |
| 远端候选 | `origin/feat/c1-clean-candidate` = 同一 commit |
| 相对 ap1-clean `92f05d7` | `governance/` **23 个文件**，+2957 / −144（G1-B / G1-OL） |

父提交 `f59e60c` 的 `governance/` tree 与 tag **相同**（`8641bfde`）。tag 只在 `governance/` 之外多了 QA 报告。构建用的是 tag 的 `git archive`，不是工作区。工作区根上未跟踪的 `package-lock.json` 没有进归档。

`governance/` 内没有 `.git`。`session-access-evaluator.ts` 不在归档里（LEAK=no，镜像内对应 js 也不存在）。

原始记录：[`logs/archive-identity.txt`](./logs/archive-identity.txt)。

---

## 2. 净源归档

```powershell
git archive --format=tar -o $env:TEMP\eaagp-c1-image\governance-56a231b.tar c1-56a231b governance
```

解包目录在仓库外：`%TEMP%\eaagp-c1-candidate-56a231b`（避免 BuildKit 把工作区 HEAD 写成 VCS revision）。

| 项 | 值 |
|---|---|
| archive sha256 | `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36` |
| 大小 | **10,158,080 B** |
| `git ls-tree -r` | **638** |
| 解包文件数 | **638** |
| `.git` | 不存在 |
| Dockerfile / package-lock.json | 都在 |

---

## 3. 构建

与 AP-1 相同：仓库外上下文、`docker buildx build --platform linux/amd64 --load`、不 push。既有 AP-1 流程**不要求** push registry；生产是在主机上从同一归档重建（见部署包）。本次没有 push。

```powershell
docker buildx build --platform linux/amd64 --load --progress=plain `
  --metadata-file .tasks/in-progress/C1-IMAGE/logs/metadata.json `
  --iidfile .tasks/in-progress/C1-IMAGE/logs/iid.txt `
  -t eaagp-governance:c1-56a231b `
  -f $env:TEMP\eaagp-c1-candidate-56a231b\governance\Dockerfile `
  $env:TEMP\eaagp-c1-candidate-56a231b\governance
```

### 3.1 两次调用

| 次序 | UTC | 结果 |
|---|---|---|
| 1 | `2026-12-03T14:40:15Z` 起 | PowerShell 把 BuildKit 写到 stderr 的进度当成终止错误，客户端日志只留下首行。守护进程仍把镜像做完：`Created=2026-12-03T14:40:24.241508682Z` |
| 2 | `2026-12-03T14:40:49Z`–`14:40:49.881Z` | 同一命令，exit **0**，步骤全部 CACHED。[`logs/docker-build.txt`](./logs/docker-build.txt) 是这一次，digest 与 `docker image inspect` 一致 |

### 3.2 digest 全集

| 项 | 值 |
|---|---|
| tag | `eaagp-governance:c1-56a231b` |
| **Image ID / manifest list** | `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb` |
| linux/amd64 manifest | `sha256:300120b9c16ee2dcc5a812bffaff29da024be662ec0065e4e90ba41fd0384d20` |
| Image config | `sha256:c52b14952256b818c56a9d01644c495253202c38c5f448d44e57d8d0a87cd24b` |
| Attestation manifest | `sha256:4ace58150264b249ffba31dd00ebfe2843d0263a3c44fe9011265a757fdfd71d` |
| 平台 | `linux/amd64` |
| Created | `2026-12-03T14:40:24.241508682Z` |
| Size | **390,561,003 B** |
| Base | `node:22-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da` |
| 镜像内 Node | `v22.23.4` |
| Labels | `null`（无 OCI revision；与 AP-1 已知缺口相同，本次不改 Dockerfile） |
| RepoDigests | `eaagp-governance@sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`（本地存储，**无 registry push**） |
| provenance 材料 | 只有 `pkg:docker/node@22-slim` 上述 digest；**没有 VCS revision** |

层时间（`docker history`）：最终阶段的 `COPY dist` / `db` / `public` / `config` / `scripts` 创建于 `2026-12-03T22:40:24+08:00`。`npm ci --omit=dev` 与 `libaio` 命中 2026-12-02 的内容寻址缓存（`package-lock.json` 未变）。

镜像内抽查（[`logs/artifact-grep.txt`](./logs/artifact-grep.txt)）：

| 检查 | 结果 |
|---|---|
| `/app/dist/runtime-identity/audience-registry.js` | **15799 B**，`G1B_CODE=yes` |
| `assertEndpointAudienceRegistry` | 第 267 行 |
| 断言失败字符串 | 第 327 行：`endpoint audience registry is not consistent with registered routes` |
| `/app/dist/global-runtime-auth.js` | 存在 |
| `/app/dist/runtime-identity/audit-throttle.js` | 含 G1-OL 注释「不含 METHOD」 |
| `session-access-evaluator.js` | **不存在** |

---

## 4. 最小验证（实验 PG，非生产）

一次用完即删的 Postgres 16。口令为进程内随机 48 hex，只经 `docker run -e` 传入；证据里已替换为 `<redacted>`，文件中搜不到口令（`SECRET_LEAK=no`）。

| 项 | 值 |
|---|---|
| 时间 | `2026-12-03T14:43:41Z` → `14:44:06Z` |
| PG 镜像 | `postgres:16` = `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97` |
| 网络 | `c1img-net-20261203T144342Z`，bridge `172.19.0.0/16` |
| 端点 | PG `172.19.0.2`，governance `172.19.0.3`；只有这两个容器 |
| PG 端口 | **不发布**（`Ports={}`） |
| governance 端口 | `127.0.0.1:18787 → 3000` |
| 卷 | `c1img-pgdata-20261203T144342Z`（验证后删除） |
| 模式 | `DEPLOYMENT_ENV=development`，`PORT=3000` |
| 未设置 | 生产 TLS / mTLS / 企业微信 / `JWT_SECRET` / `AUTH_DISABLED` / `RUNTIME_IDENTITY_MODE` |

`DEPLOYMENT_ENV=development` 是故意的：生产模式会要求 TLS 与企业微信配置（`assertProductionConfig`）。这里不使用、也不伪造生产密钥。因此 **生产配置断言本次 NOT RUN**。G1-B 注册表断言不看这个开关，启动路径仍会执行它。

空库迁移：

```text
[migrate] 已应用 migration-v64-p1-tenant-config.sql
[migrate] 完成 applied=70 skipped=0 total=70
```

这是空库从零应用 70 个文件的实验输出，不是生产通过标准。生产库在 2026-12-03 基线上已经有 70 条迁移，部署包 v2 §4.1 要求的日志是 `applied=0 skipped=70 total=70`，`tenant_config` 保持 1 行。

随后进程监听并完成健康检查。注册表断言失败会在 `listen` 之前抛出；日志里该错误 **0 次**，且有 `governance listening on :3000`。

| 检查 | 结果 |
|---|---|
| 首次 healthz | 约 3s，`HTTP 200`，`{"status":"ok","ts":1796309029553}` |
| 间隔 5s 再测 3 次 | 三次都是 `HTTP 200`，`status=ok` |
| 运行中 `test -s .../audience-registry.js` | `G1B_CODE=yes` |
| `REGISTRY_ASSERT_ERROR_COUNT` | **0** |
| `LISTEN_LOG_COUNT` | **1** |
| 容器 | `running`，`RestartCount=0`，镜像 ID 同上 |
| 清理 | 容器、卷、网络已删除；`docker ps/volume/network` 过滤 `c1img-` 为空；**镜像仍在** |

日志里有一行 `[lease] TaskRun SessionLease enforcement mode: enforce`（`LEASE_ENFORCEMENT` 未配置时的租约默认值）。这不是 `RUNTIME_IDENTITY_MODE`。同一次启动还打印 `production:false`。

完整输出：[`logs/verify-run.txt`](./logs/verify-run.txt)、[`logs/gov-container-log.txt`](./logs/gov-container-log.txt)。

---

## 5. NOT RUN

- 镜像 push / registry、`docker save`、scp 到生产主机：**NOT RUN**（AP-1 流程也不采用本地镜像灌生产）
- 生产主机 `docker compose build`、容器替换：**NOT RUN**
- SSH 生产、读或写 `.env.prod`、生产库、C1 §9 preflight：**NOT RUN**
- AC7 生产边界（授权单、env diff、mTLS、审计、四眼只读）：**NOT RUN**
- `RUNTIME_IDENTITY_MODE=enforce`：**NOT RUN**（与镜像部署是两个授权点）
- 生产模式启动（TLS/mTLS/企业微信断言）：**NOT RUN**
- 对生产 B0 dump 重做 R1/R2：**NOT RUN**（不在本单；AP-1 已有 2026-12-02 的本地 R1/R2）
- 新 git tag、改 `ap1-clean` / `ap1-92f05d7`：**未做**
- NATS：实验容器未接 NATS；outbox 失败被代码吞掉，不作为本单验收项

---

## 6. 日志文件

| 文件 | 内容 |
|---|---|
| [`logs/archive-identity.txt`](./logs/archive-identity.txt) | commit / tree / archive sha / 638 文件 |
| [`logs/build-command.txt`](./logs/build-command.txt) | 第二次构建的起止时间与 exit 0 |
| [`logs/docker-build.txt`](./logs/docker-build.txt) | 第二次 buildx plain 日志（含 manifest/config/attestation） |
| [`logs/metadata.json`](./logs/metadata.json) | buildx metadata（provenance 无 VCS revision） |
| [`logs/iid.txt`](./logs/iid.txt) | manifest list digest |
| [`logs/artifact-grep.txt`](./logs/artifact-grep.txt) | 镜像内注册表断言字符串与 G1-OL 注释 |
| [`logs/verify-run.txt`](./logs/verify-run.txt) | 实验库验证与清理 |
| [`logs/gov-container-log.txt`](./logs/gov-container-log.txt) | governance 容器日志（口令已脱敏） |

---

## 7. v3 包（2026-12-04，仍未部署）

v3 只补部署执行和回滚的失败路径。候选 tag、commit、本地镜像 digest、归档 sha256 仍是上面第 1–3 节的值，没有重打镜像，也没有 push。

| 项 | 位置 |
|---|---|
| 变更单 | [deploy-package-v3.md](./deploy-package-v3.md) |
| 两阶段切换 | [switch-source-two-phase.sh](./switch-source-two-phase.sh) |
| 部署编排 | [deploy-governance-v3.sh](./deploy-governance-v3.sh) |
| R4 | [rollback-r4.sh](./rollback-r4.sh) |
| 与 v2 的差异 | [v2-v3-diff.md](./v2-v3-diff.md) |
| 本机沙箱故障注入 | [failure-injection-test-report.md](./failure-injection-test-report.md) |

沙箱使用 `c1v3lab-*` 名称和临时目录，没有 SSH，没有读写生产 `.env.prod`，也没有对本机已有的 `deploy-governance-1`、`deploy-postgres-1`、`deploy-nats-1`、`deploy-governance:latest`、`eaagp-governance:c1-56a231b` 做 stop、rm、tag 或 build。生产部署、授权 A、授权 B、AC7、enforce 仍是 **NOT RUN**。当前决策仍是 **HOLD**。QA 与 SEC 对 v3 的审查不在本文件里。
