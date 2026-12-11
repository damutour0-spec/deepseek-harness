# C1-STARTUP-LAB 启动证据

本机 Docker 复现。测试证书、测试口令、测试 JWT、企业微信占位。不是生产验收，不授权重试部署窗口，也没有 SSH 生产或读取 `.env.prod`。

## 结论

候选镜像在 `DEPLOYMENT_ENV=production` 和测试材料下可以通过启动断言，开始监听，并且 HTTPS healthz 返回 200。

生产库对应的路径是迁移已经记满的第二次启动：`applied=0 skipped=70 total=70`。从容器 `StartedAt` 到日志里的 `governance listening on :3000` 是 **441 ms**，到 healthz **200** 完成是 **1004 ms**。空库第一次启动会先应用 70 条迁移，healthz 200 约 **3.0 s**，这个耗时不能用来设定窗口等待。

没有出现 `production security configuration invalid`，也没有出现端点受众注册表断言错误。进程没有自行退出。

## 镜像

| 项 | 值 |
| --- | --- |
| 标签 | `eaagp-governance:c1-56a231b` |
| 镜像 ID | `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb` |
| 平台 | `linux/amd64` |
| 来源 | 本机已有镜像，本次没有重新构建 |
| 入口 | `node scripts/migrate-and-start.mjs` |
| 受众注册表文件 | `/app/dist/runtime-identity/audience-registry.js`，15799 字节 |

这是本机源构建，不是 EAAGP 上那次失败窗口里的主机镜像 `sha256:0e2c72f7…`。

## 测试材料

断言清单来自 `governance/src/production-config.ts`。只有 `DEPLOYMENT_ENV=production` 才启用。

| 变量 | 本实验 |
| --- | --- |
| `DEPLOYMENT_ENV` | `production` |
| `NODE_ENV` | `production`（与 `deploy/docker-compose.prod.yml` 一致） |
| `AUTH_DISABLED` | `false` |
| `AUTH_COOKIE_SECURE` | `true` |
| `MTLS_REQUIRE_CLIENT_CERT` | `true` |
| `JWT_SECRET` | 测试值，长度 52，前缀 `c1-startup-lab-test-`，不在 `change-me` / `dev-secret-change-me` 名单。原文不入库 |
| `WECOM_CORP_ID` | `TEST-CORP-C1-STARTUP-LAB` |
| `WECOM_CORP_SECRET` | 占位，文件里写明不是真实企业微信凭据 |
| `AUTH_REDIRECT_URI` | `https://c1-startup-lab.test.invalid/auth/wecom/callback` |
| TLS | 测试 CA `CN=C1-STARTUP-LAB-TEST-CA-NOT-PRODUCTION`；服务器证书 `CN=localhost`，`OU=C1-STARTUP-LAB-TEST-ONLY`，SAN `DNS:localhost, IP:127.0.0.1` |
| 数据库 | 独立容器 `c1-startup-lab-pg`（`postgres:16`），库 `mfg_governance`，不映射到宿主 5432 |

证书和口令在 `.runtime/`，被 gitignore 排除。没有挂 NATS。没有使用 `deploy-governance-1`、`deploy-postgres-1`、`deploy-nats-1`。测量结束后这两个实验容器和网络 `c1-startup-lab` 已删除。

## 时间线

时钟取容器日志时间戳减去 `docker inspect` 的 `StartedAt`。

### 冷启动（空库，容器 `c1-startup-lab-gov-cold`）

`StartedAt=2026-12-04T01:33:18.218113336Z`

| 事件 | 日志时间 (UTC) | 距启动 |
| --- | --- | --- |
| `[migrate] 完成 applied=70 skipped=0 total=70` | 01:33:20.382392287 | 2164 ms |
| `governance listening on :3000` | 01:33:20.873255255 | 2655 ms |
| `GET /healthz` 完成，`statusCode=200`，`responseTime` 3.2 ms | 01:33:21.200411420 | 2982 ms |

宿主探测在 2910 ms 记录到 HTTP 200。90 秒窗口内成功。这是空库应用全部迁移的耗时，不是生产窗口该用的数字。

### 跳过迁移（同一测试库第二次启动，容器 `c1-startup-lab-gov-skip`）

`StartedAt=2026-12-04T01:33:22.081082614Z`

| 事件 | 日志时间 (UTC) | 距启动 |
| --- | --- | --- |
| `[migrate] 完成 applied=0 skipped=70 total=70` | 01:33:22.242849188 | 162 ms |
| `governance listening on :3000` | 01:33:22.522153790 | 441 ms |
| `GET /healthz` 完成，`statusCode=200`，`responseTime` 3.5 ms | 01:33:23.085228872 | 1004 ms |

宿主探测在 929 ms 记录到 HTTP 200。容器在探测结束时仍是 `running`，`Exit=0`，`OOM=false`。

两次监听日志都是 `https://127.0.0.1:3000` 和容器网桥地址上的 `https://…:3000`。

## 断言

| 检查 | 结果 |
| --- | --- |
| `assertProductionConfig` | 通过。失败时会抛 `production security configuration invalid`，日志里没有这句，并且进程随后开始监听 |
| 端点受众注册表 | 通过。失败时会抛 `endpoint audience registry is not consistent with registered routes`，日志里没有这句 |
| 冷启动迁移 | `applied=70 skipped=0 total=70`。符合空库，不符合生产预期 |
| 第二次启动迁移 | `applied=0 skipped=70 total=70`。与生产预期一致 |
| `schema_migrations` | 70 行。其中 `filename LIKE 'migration-%'` 为 69 行，最大文件名 `migration-v64-p1-tenant-config.sql`。另一行是清单首项 `schema.sql` |
| `tenant_config` | 表已建，行数 **0**。生产基线是 1 行。本实验不能拿来核对这一项 |
| healthz | HTTPS 200，正文 `{"status":"ok",...}` |

Windows 自带 curl 走 schannel。测试证书没有 CRL，`--cacert` 会得到 curl 60（`the revocation status is unknown`）。启动探测因此退回 `curl -k`，TSV 里记成 `200-insecure`。服务器日志仍是 `statusCode=200`。事后用 `--ssl-no-revoke` 加上同一张测试 CA 再请求，HTTP 200，说明证书就是这张测试证书。见 `logs/tls-probe-after-start.txt`。

启动日志里有一条 ERP 警告：`erpAdapterMode=mock`，`guardState=mock_forbidden`，`runtime=lazy`，`productionSource=NODE_ENV`。这是懒检查，进程没有因此退出。它不在本次要回答的启动断言清单里。没有配置真实 ERP。

## 和 Caddy 502 的关系

上次窗口的 502 原文是 Caddy `dial tcp …:3000: connection refused`，大约在启动后 1 秒，容器约 28.6 秒后被 R4 杀掉。本机这张镜像在生产配置、迁移已记满时，441 ms 已经监听，约 1.0 s healthz 200。就这张镜像而言，28.6 秒足够它完成启动。连接拒绝更像探测时端口还没开，而不是断言失败退出。

只把等待加长仍可能不够。`deploy/Caddyfile.4433` 的 `reverse_proxy governance:3000` 没有 `https://` 上游，Caddy 会发明文 HTTP。本实验按生产断言挂上了 TLS，进程听的是 HTTPS。对同一端口发 `http://127.0.0.1:13000/healthz` 可以建连，然后 `curl: (52) Empty reply from server`。这种空响应在 Caddy 上仍会变成 502，而且发生在端口已经打开之后。上次现场错误是 connection refused，不能证明主机上的协议已经匹配。本次没有读主机 `.env.prod`，不知道那边是否设置了 `TLS_CERT_FILE`。`docker-compose.prod.yml` 本身不写 `DEPLOYMENT_ENV` 和 `TLS_CERT_FILE`；只有环境文件把 `DEPLOYMENT_ENV` 设为 `production` 时，缺 TLS 才会在启动期失败。

## 对重试窗口的建议

本结果不授权重试。

如果 Human 决定再开窗口，健康检查不要在第一次 502 或连接拒绝时立刻失败。把这两种情况都当成未就绪，连续重试 **15 秒**。15 秒大约是这次跳过迁移路径实测 1.0 秒的 15 倍，也短于上次容器被杀掉前已经运行的 28.6 秒。空库应用 70 条迁移大约 3 秒；生产预期是 `applied=0 skipped=70`，不该按空库耗时来等。

重试前先确认主机治理面到底听 HTTP 还是 HTTPS，并让 Caddy 上游使用同一协议。本实验的生产配置听 HTTPS，仓库里的 Caddyfile 仍按明文 HTTP 反代。协议不一致时，加长等待也不能让经 Caddy 的 healthz 变成 200。

迁移日志若不是 `applied=0 skipped=70 total=70`，按既有包的约定应停止，而不是补迁移。本实验的第二次启动符合这一行。`tenant_config` 在这个空测试库里是 0 行，不能当成生产的 1 行基线。

## 日志

- `logs/c1-startup-lab-gov-cold-docker-log.txt`
- `logs/c1-startup-lab-gov-skip-docker-log.txt`
- `logs/c1-startup-lab-gov-cold-healthz.tsv`
- `logs/c1-startup-lab-gov-skip-healthz.tsv`
- `logs/c1-startup-lab-gov-cold-meta.txt`
- `logs/c1-startup-lab-gov-skip-meta.txt`
- `logs/schema-after-cold.txt`（第三行是表是否存在，不是行数，见 `logs/schema-counts-note.txt`）
- `logs/schema-after-skip.txt`
- `logs/schema-counts-note.txt`
- `logs/tls-probe-after-start.txt`
- `logs/image-id.txt`
- `logs/RESULT.txt`
