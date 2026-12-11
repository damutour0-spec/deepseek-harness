# C1-STARTUP-LAB 任务单

本机用候选镜像的生产配置复现启动。这不是生产验收，也不授权重试部署窗口。

## 问题

候选镜像（tag `c1-56a231b` 的源构建，本机 `linux/amd64` 镜像 `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`）在 `DEPLOYMENT_ENV=production` 下能否通过启动断言、开始监听并让 healthz 返回 200？从容器启动到 healthz 200 需要多久？

## 背景

C1 授权 A 在 EAAGP 上首次 healthz 得到 502（Caddy 上游尚未监听）。新容器跑了约 28.6 秒后被 R4 杀掉，日志随 `--force-recreate` 丢失，无法区分启动慢和启动失败。

## 允许

- 本机 Docker 与明确标注的测试材料：测试 TLS 证书/私钥、测试 mTLS CA、长度至少 32 且不在禁用名单里的测试 JWT、测试企业微信 CorpID/Secret 占位、HTTPS 回调、`AUTH_COOKIE_SECURE=true`、隔离测试 Postgres。
- 证据写在本目录。启动日志用 `.txt`，避免被仓库 `.gitignore` 的 `*.log` 排除。
- 证书、私钥、测试口令和测试 JWT 只放在本目录 `.runtime/`（被 `.runtime/` 忽略），不进入提交。

## 禁止

- SSH 生产、真实生产证书、真实密钥、真实企业微信凭据。
- 把本机结果写成生产验收。
- 修改产品代码。
- 碰本机已有的 `deploy-governance-1`、`deploy-postgres-1`、`deploy-nats-1` 或它们占用的 3000/5432/4222。

## 断言清单（`governance/src/production-config.ts`）

仅当 `DEPLOYMENT_ENV=production` 时 fail-closed：

- `AUTH_DISABLED` 不得为 `true`
- `DATABASE_URL` 必填
- `TLS_CERT_FILE` 与 `TLS_KEY_FILE` 必填（`tls.ts` 还会读取文件内容）
- `MTLS_REQUIRE_CLIENT_CERT` 必须为 `true`
- `MTLS_CA_FILE` 必填
- `AUTH_COOKIE_SECURE` 必须为 `true`
- `JWT_SECRET` 至少 32 字符，且不是 `change-me` 或 `dev-secret-change-me`
- `WECOM_CORP_ID`、`WECOM_CORP_SECRET`、`AUTH_REDIRECT_URI` 必填
- `AUTH_REDIRECT_URI` 必须是合法 HTTPS URL

启动后还会执行端点受众注册表断言（`assertEndpointAudienceRegistry`）。迁移日志的生产预期是 `applied=0 skipped=70 total=70`（清单共 70 个文件，末项 `migration-v64-p1-tenant-config.sql`）。空库第一次启动会先应用迁移，不能把那次耗时当成窗口等待时长。

## 测量

1. 空库冷启动：记录断言是否失败、迁移计数、90 秒内 healthz 是否 200。
2. 同一测试库第二次启动：预期 `applied=0 skipped=70 total=70`，记录从容器 `StartedAt` 到监听和 healthz 200 的耗时。这一次才对应生产库已经有 70 条迁移记录的窗口。
