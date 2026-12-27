# item 182 外部 QMS/ERP/RIT 联合 LAB 验收矩阵（2026-12-25，DRAFT / NOT RUN）

- 状态：**DRAFT（供 A/C 复核）/ NOT RUN**；本文件及配套脚本/清单**未执行**，不构成 M4 PASS、不构成准入转正、不构成 item 182 已验证。
- 依据：Owner 2026-12-25 最终环境/脚本契约（见 §1）；A/C 提前审阅要点（`msg_824924bff683`）与 Owner 2026-12-25 决策 + A/C 复核 checklist 1–7（`msg_e160004ad9a5`，映射见 §1.1）；计划基线 [`item182-external-lab-plan-20261225.md`](item182-external-lab-plan-20261225.md)；M4 启动计划 [`m4-kickoff-plan-20261225.md`](m4-kickoff-plan-20261225.md)。
- 配套草案目录：[`.tasks/in-progress/ITEM-182-EXTERNAL-LAB/`](../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md)（compose/Caddyfile/env 模板/独立 node-agent 配置/`preflight-item182.mjs`/`run-item182-external-lab.mjs`/`baseline-prod-readonly.mjs`）。
- 基线：`origin/feat/eaagp001-ontology-skill`（2026-12-25；PR #168 未合并不影响）；镜像 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917`（`830ec81c`）；备份 `current-20261225.dump` sha256 `ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10`（88 迁移/v82 + policy 20/21/22）。
- 证据标签：`lab` / `LAB182` / `not-production` / `not-admission` / `not-M4-PASS` / `not-item182-verified`；所有输出不得升级为生产验收。
- 角色：Owner 排半日窗口并最终判定；B/ops 操作；A/C 独立见证/复核；回滚责任人 B/ops；LAB 拆除后生产保持未触碰。
- 复核修订（PR #173，矩阵仍 DRAFT/NOT RUN）：统一 `LAB_JWT_SECRET`（compose 映射容器 `JWT_SECRET`）、节点证书指纹冒号大写格式、QMS P2 `runtimeActor` 六字段按 830ec81c 明确 NOT RUN/预期未覆盖、N6 新增 DENY 审计断言与节点缓存 NOT RUN、N9 显式「有 Lease 无新 Decision 不执行」子例与字面 ToolGrant NOT RUN、runner/preflight/baseline `evidenceDir` 置于 LAB 临时目录、compose 透传 `MARKET_*` 默认关闭。本矩阵各行仍未执行。2026-12-27 10:07 CST 的 D4 隔离合成 `pg_restore` 是矩阵以外的一次探针，不把任何矩阵行改成 PASS。

## 1. 锁定环境契约（Owner 2026-12-25 最终版；纠正旧计划错误 env 名）

| # | 要求 | 本次矩阵/脚本的落实 |
|---|---|---|
| 1 | 复用现有基础设施 + 10.0.6.185 容器级隔离；不新建外部 QMS/ERP；不触碰生产容器/DB/`node.win.1` | 独立 compose project `eaagp-lab182`；独立网络 `eaagp-lab182-net`；独立端口 `127.0.0.1:14433`（lab-caddy）、`127.0.0.1:15432`（lab-postgres）；governance 不发布宿主端口，仅经 lab-caddy HTTPS/mTLS；窗口毕 `down -v` 销毁 LAB 栈 |
| 2 | 镜像 `830ec81c` | compose `lab-governance` 使用 `deploy-governance:window1-407bc56-20261225`；preflight 校验 env 记录 + `docker image inspect` 均等于 `sha256:830ec81c…3917` |
| 3 | 隔离 DB method A：PG16 从 `current-20261225.dump` (sha `ab3c16b9…`) 恢复；`DATABASE_URL` 仅指向隔离库；拒绝生产 host/db | compose `lab-postgres:16` + profile `restore` 的 `pg_restore --no-owner --no-privileges --exit-on-error`；dump 复制到 LAB 临时目录并校验 sha256；preflight 拒绝 host≠loopback / db=`mfg_governance` 或 `postgres` / port=5432，并校验 PG16 + `schema_migrations=88` + 末项 v82 + policy 20/21/22 |
| 4 | QMS 真实只读复用现有内网 MySQL `eaagp_ro`（SELECT only） | governance `QMS_DB_MODE=mysql`、`QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`；SecretRef 文件只读挂载；禁 `QMS_MYSQL_PASSWORD` 明文；preflight 校验 JSON 形状且 `user=eaagp_ro` |
| 5 | ERP 真实只读复用现有 Oracle 读路径 | `ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`、`ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json`、Oracle Instant Client thick 目录；只测只读工具（`erp.query_work_order`、`erp.query_work_order_materials`、`erp.query_inventory_availability`、`eaagp.check_kitting`） |
| 6 | ERP 写路径 fail-closed：`ERP_WRITE_BACKEND=ssh-program`（绝不 `db-update`）；不提供 `erp-ssh.json`/`ERP_SSH_HOST_KEY_SHA256`/`ERP_SSH_*`；写工具永不调用 | preflight 发现 `ERP_WRITE_BACKEND=db-update`、任何 `ERP_SSH_*`、`erp-ssh.json`、`ERP_SSH_PASSWORD` 明文立即失败；`erp.update_work_order_status` 不设 allow policy；脚本**永不调用**该工具，只断言无 allow policy / 无 PERMIT 决策 / 无写审计 / `sshHostKeyPinned=false`。**源码默认值说明（不改产品代码）**：governance 源码仍含 `ERP_SSH_DEFAULT_HOST=192.168.1.246` 与默认 `ERP_SSH_DEFAULT_PASSWORD_SECRET=file:/run/secrets/erp-ssh.json`（`erp-ssh-config.ts:40,44`），但 LAB 不提供任何 `ERP_SSH_*`、不挂载 `erp-ssh.json`、不提供 host key pin，故写路径在连接前即 fail-closed（`ERP_CONFIG_INVALID`/SecretRef 缺失），零 SSH/零外部写 |
| 7 | 密钥隔离：绝不挂生产 `/opt/eaagp/.runtime/security`；独立临时 secrets 目录 `root:root 0700`、文件 `0600`，仅 3 文件：`qms-mysql.json`、`erp-oracle.json`、新建临时 LAB `rit-private.pem`（Ed25519） | compose 只挂 `${LAB_SECRETS_DIR}:/run/secrets:ro`；preflight 拒绝生产路径/生产 mTLS 路径；校验目录 0700/root、文件 0600/root、文件名集合恰为 3 个、无 `erp-ssh.json`；`rit-private.pem` 解析为 Ed25519 PKCS8 且 kid/公开指纹与 `LAB_RIT_KEY_KID`/`LAB_RIT_KEY_FINGERPRINT` 匹配 |
| 8 | RIT/mTLS 节点：独立 LAB CA/server/node 证书（`CN=node.lab.182`，clientAuth，SAN）；独立目录运行 node-agent（自动加载自身 `config.env`）；不改生产 `node.win.1`；真实 RIT/mTLS 调用 MCP | 证书生成于 `${LAB_CERTS_DIR}`（ca/server/node 共 5 文件）；node-agent 从 `${LAB_NODE_AGENT_DIR}` 副本运行；配置 `DEPLOYMENT_ENV=lab`、`CONTROL_PLANE=https://localhost:<lab-caddy-port>`、`MTLS_CLIENT_CERT_FILE`/`MTLS_CLIENT_KEY_FILE`/`MTLS_CA_FILE`、`RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`、`RIT_SCOPES=erp.tool.invoke,qms.tool.invoke,mkt.session.read`、`NODE_ID=node.lab.182`、`QMS_MCP_ENABLED=true`、`ERP_MCP_ENABLED=true`；runner 复用 `node-agent/transport.mjs` + `node-agent/rit.mjs` |
| 9 | MCP 端点由 LAB governance 自身提供；禁止静态 `QMS_MCP_URL/QMS_MCP_TOKEN/ERP_MCP_URL/ERP_MCP_TOKEN/RIT_NODE_URL/RIT_NODE_CERT/RIT_NODE_KEY/RIT_CA` 作为外部后端输入 | 端点固定 `/api/v1/integrations/qms/mcp`、`/api/v1/integrations/erp/mcp`（经 lab-caddy）；preflight 发现任一禁止 env 名即 fail-closed；node 配置使用默认 `<CONTROL_PLANE>/api/v1/...`，不设 token/url 覆盖 |
| 10 | LAB-only 最小 flags：`DEPLOYMENT_ENV=lab`、`AUTH_DISABLED=false`、`LEASE_ENFORCEMENT=enforce`、`RUNTIME_IDENTITY_MODE=enforce`、`AUTHZ_PEP_MODE` unset；`MARKET_*` 默认无/最小且记录；生产保持关闭 | compose/模板明确；preflight 校验上述值，发现 `AUTHZ_PEP_MODE`（env/进程/compose）即失败；compose 将已知 `MARKET_*` 透传到 lab-governance 且默认关闭（`false`/空，治理面 fail-closed），仅允许 `LAB_ALLOWED_MARKET_FLAGS` 列名；preflight 校验 allowlist 且要求出现的 flag 确实接线到 compose（allowlist 有实义），fingerprint 记录名称/默认关闭；生产不变 |

> 注意：旧计划中的 `QMS_MCP_URL` / `QMS_MCP_TOKEN` / `ERP_MCP_URL` / `ERP_MCP_TOKEN` / `RIT_NODE_URL` / `RIT_NODE_CERT` / `RIT_NODE_KEY` / `RIT_CA` 已从本矩阵和脚本中删除；它们是错误/不存在的外部输入，preflight 将其列为禁止项。

## 1.1 A/C 复核 checklist 1–7 × 矩阵映射（msg_e160004ad9a5 + msg_824924bff683）

| A/C checklist | 必须覆盖内容 | 本矩阵/脚本映射 | 状态 |
|---|---|---|---|
| 1) 隔离证明与基线 | 操作前后生产只读基线（`830ec81c` / migrations 88 / health 200 / `MARKET_*` absent / `node.win.1` 未动/未注册；docker ps/inspect 脱敏）；LAB 容器/网络/端口/卷与生产完全分离证明 | §2.1 `baseline-prod-readonly.mjs`（`pre`/`mid`/`post`、只读白名单、脱敏、确认门）；§3.0 G1–G3；preflight compose/端口/网络/挂载检查 | DRAFT / NOT RUN |
| 2) 凭据/证书 | isolated secrets 仅只读 `qms-mysql.json`、`erp-oracle.json` + 临时 LAB `rit-private.pem`；无生产目录/`erp-ssh.json`/生产私钥；临时独立 LAB CA（非生产 CA）；脱敏不打印；演练后清理/轮换 | preflight secrets/cert 检查（3 文件/0700/0600/Ed25519/`EAAGP LAB 182 CA`/`node.lab.182` clientAuth）；baseline `mid` 挂载只读/文件名/无 `erp-ssh.json`；§4 脱敏；§5 拆除/轮换 | DRAFT / NOT RUN |
| 3) env 口径 | 列 env 变量名（值脱敏）；无静态 `QMS_MCP_TOKEN`/`ERP_MCP_TOKEN`/`RIT_NODE_URL` | §1.2 环境变量名清单（显式 present/absent(unset)）；`env.lab182.example` 与 `node-agent.config.env.example`；preflight/baseline `envPresence` 直出；`FORBIDDEN_ENV_NAMES` fail-closed | DRAFT / NOT RUN；模板仅占位符 |
| 4) LAB DB | `current-20261225.dump`（sha `ab3c16b9…`）恢复；migrations 88/v82；计数/orphans/policy 20/21/22；`eaagp_app` 运行角色无 42501（与 item 94 ① 合并考虑，可做前置校验）；lab 内可写、生产后端只读 | preflight §2（dump sha、PG16、migrations 88/v82、恢复计数 listing 19/grant 22/session 80/lease 80/manifest 80/task_run 50/policy 5、4 项 orphans=0、policy 20/21/22=3、`transaction_read_only=off`、运行角色 SELECT 权限 no 42501、`eaagp_app` observation）；§3.0 G1/G2/G3；P2/P3 只读外呼 | DRAFT / NOT RUN |
| 5) ERP/QMS 真实只读 | ERP `ssh-program` 写路径 fail-closed 负向证据 + 只读查询正向（`erp.query_work_order` 等）；QMS 只读查询正向；真实 HTTP 经 lab governance（真实路由/PDP） | P2（QMS MySQL 只读经工具门）、P3（ERP Oracle 只读 4 工具）、P4（`ERP_NOT_FOUND`）、N7（写路径 fail-closed、永不调用写工具）；runner 仅经 lab-caddy HTTPS/mTLS 调 LAB governance MCP 端点 | DRAFT / NOT RUN |
| 6) 用例覆盖 | QMS/ERP 只读真实 HTTP；Grant revoke/expired/旧 ALLOW 不重放/旧 epoch 409；Lease≠Decision；503 映射（RUN vs B）；跨租户/无权限；Decision/审计/outbox/历史不改写；逐项 PASS/FAIL/NOT RUN；字面 ToolGrant 已剥离 | P0–P4、N1–N7（runner 执行路径）；N6 记录旧 epoch 401/403/409 + 新 `runtime_audit_event` DENY 审计、旧 PERMIT 保留、`task_run` 历史不可变，节点缓存旧 ALLOW 重放/旧 epoch 409 注入 **NOT RUN**；N9 显式「有 Lease 无新 Decision 不执行」子例（runner 演练）与 N-2/N-3 lease 故障注入 **NOT RUN**；N8 503 映射（RUN vs B）故障注入 **NOT RUN**；字面 `public.tool_grant`（ToolGrant）按 Owner 已剥离并记 **NOT RUN**；表名 `outbox_events` | DRAFT / NOT RUN |
| 7) 证据与闭环 | 脱敏请求响应/DB 行/命令/可复现脚本 + A/C 独立复跑/抽查；闭环 + A/C 复核 PASS + Owner/A/C 记录前 item 182 保持 NOT RUN、不关闭不降级；`MARKET_` 关闭、M4 退出 HOLD | §3.3 证据字段、§4 脱敏/标签、runner `results.json`/`report.md`；§5 流程（A/C 复核/独立复跑/抽查）；§7 NOT RUN；`MARKET_*` 生产保持关闭、M4 退出 HOLD | DRAFT / NOT RUN；LAB 独立复跑未发生。D1–D5 文档复核不把本行改成 PASS |
| 8) 模板直出 | 后续所有窗口脚本模板补齐「脱敏变量存在性直出」（explicit absent/unset） | preflight summary/fingerprint `envPresence`+`explicitAbsentUnset`；baseline `baseline-*.json|txt` 的 `[production]` presence 段；env/node 模板 `EXPLICIT ABSENT/UNSET` 段；preflight/runner 输出均脱敏 | IMPLEMENTED（静态）；脚本未执行 |

## 1.2 env 变量名清单（值脱敏；explicit present/absent(unset)）

> 仅列变量名与非敏感契约值；secret/密码/私钥值不落文档/日志/证据。preflight 与 baseline 均直出脱敏 `envPresence`，其中缺失的禁止项显式为 `absent(unset)`。

- **present（非敏感契约值）**：`COMPOSE_PROJECT_NAME=eaagp-lab182`、`LAB_CADDY_PORT=14433`、`LAB_PG_PORT=15432`、`LAB_GOVERNANCE_IMAGE_TAG=deploy-governance:window1-407bc56-20261225`、`LAB_GOVERNANCE_IMAGE_ID=sha256:830ec81c…3917`、`DEPLOYMENT_ENV=lab`、`NODE_ENV=lab`、`AUTH_DISABLED=false`、`LEASE_ENFORCEMENT=enforce`、`RUNTIME_IDENTITY_MODE=enforce`、`RUNTIME_IDENTITY_LEGACY_JWT=deny`、`RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem`、`QMS_DB_MODE=mysql`、`QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`、`ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`、`ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json`、`ERP_WRITE_BACKEND=ssh-program`、`ERP_DB_CLIENT_LIB_DIR=/opt/oracle/instantclient_19_28`。
- **present（LAB 临时值，证据脱敏）**：`LAB_PG_USER`、`LAB_PG_DB_NAME`、`LAB_PG_PASSWORD`、`LAB_JWT_SECRET`（compose 映射为容器 `JWT_SECRET`；`.env.lab182` 不得直接使用 `JWT_SECRET`）、`LAB_RIT_KEY_KID`、`LAB_RIT_KEY_FINGERPRINT`、`LAB_DUMP_PATH`（sha `ab3c16b9…`）、`LAB_ERP_DB_CONNECT_STRING`、`LAB_ERP_DB_USER`、样本 `LAB_QMS_SAMPLE_PRODUCT_NO` / `LAB_ERP_SAMPLE_WORK_ORDER` / `LAB_ERP_SAMPLE_MATERIAL_CODE`（均为必填非占位符；secret 值一律 `[REDACTED]`）。
- **node-agent（mTLS→RIT）present**：`DEPLOYMENT_ENV=lab`、`CONTROL_PLANE=https://localhost:<LAB_CADDY_PORT>`、`NODE_ID=node.lab.182`、`INSTANCE_ID`、`RIT_RESOURCE_ID`、`MTLS_CLIENT_CERT_FILE`、`MTLS_CLIENT_KEY_FILE`、`MTLS_CA_FILE`、`RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`、`RIT_SCOPES=erp.tool.invoke,qms.tool.invoke,mkt.session.read`、`QMS_MCP_ENABLED=true`、`ERP_MCP_ENABLED=true`。
- **explicit ABSENT/UNSET（两处模板 + preflight fail-closed + baseline 直出）**：`AUTHZ_PEP_MODE`、`JWT_SECRET`（LAB 环境文件不得直接提供，仅由 compose 从 `LAB_JWT_SECRET` 映射）、`MARKET_*`（默认全部；compose 透传默认关闭；仅允许 `LAB_ALLOWED_MARKET_FLAGS` 登记的最小 LAB 开关）、`QMS_MCP_URL`、`QMS_MCP_TOKEN`、`QMS_MCP_TOKEN_FILE`、`ERP_MCP_URL`、`ERP_MCP_TOKEN`、`ERP_MCP_TOKEN_FILE`、`RIT_NODE_URL`、`RIT_NODE_CERT`、`RIT_NODE_KEY`、`RIT_CA`、`QMS_MYSQL_PASSWORD`、`QMS_MYSQL_HOST`、`QMS_MYSQL_PORT`、`QMS_MYSQL_DATABASE`、`ERP_DB_PASSWORD`、`ERP_ALLOW_MOCK_IN_PRODUCTION`、全部 `ERP_SSH_*`、`RUNTIME_IDENTITY_PRIVATE_KEY`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、node 侧 `DSH_MCP_GATEWAY_TOKEN*`、`ENROLLMENT_TOKEN`。
- **explicit ABSENT 文件**：`erp-ssh.json`（LAB secrets 目录）、任何生产私钥/`node.win.1` 证书、生产 `.env.prod`。

## 2. 预检门（fail-closed）与脱敏环境指纹

`preflight-item182.mjs` 在任何验收之前运行；**任一检查失败 → No-Go，停止，不执行矩阵**。它只读检查并写脱敏 fingerprint 到 `$LAB_EVIDENCE_DIR/preflight-fingerprint-*.json`（`evidenceDir` 必须位于 LAB182 临时目录且不在仓库内；否则 fail-closed 且不写文件），不启动容器、不连接外部 QMS/ERP、不访问生产。

| 检查域 | 关键断言（缩写；完整见脚本 `checks[]`） |
|---|---|
| env / 路径 | `.env.lab182` 存在、非 `.env.prod`/生产路径；必填项（含 `LAB_JWT_SECRET`、`LAB_ERP_SAMPLE_MATERIAL_CODE`）无 `__…__` 占位符；`JWT_SECRET` 不得直接出现在 LAB env 文件（compose 从 `LAB_JWT_SECRET` 映射容器 `JWT_SECRET`）；进程环境不覆盖 `COMPOSE_PROJECT_NAME`/`DATABASE_URL` 为生产；`evidenceDir` 为 LAB 临时目录（非仓库内） |
| compose / 端口 / 网络 | project `eaagp-lab182`；网络 `eaagp-lab182-net`（非 external）；服务集合恰为允许的 LAB 预期服务 `{lab-postgres, lab-pg-restore(profile restore), lab-governance, lab-caddy}`（缺失或出现额外 service 均失败）；governance 无 `ports` 仅 `expose:3000`；PG/caddy 仅 `127.0.0.1` 且端口非 5432/4433/8080/3000；`docker compose config --quiet` 通过；无生产卷/容器引用 |
| Caddy | `:14433`；`tls .../server.pem .../server.key`；`client_auth { trust_pool file .../ca.pem }`；`reverse_proxy lab-governance:3000`；`header_up X-Client-Cert-Fingerprint {http.request.tls.client.fingerprint}`；无 `:8080`/明文 HTTP |
| 镜像 | env 记录 `LAB_GOVERNANCE_IMAGE_ID` = `830ec81c…3917`；本机 `docker image inspect` 实际 ID 相同 |
| secrets 目录 | 位于 LAB 临时路径、非生产路径；POSIX 下 root:root 0700；文件集合恰为 `{erp-oracle.json,qms-mysql.json,rit-private.pem}`，各 0600/root/非空；无 `erp-ssh.json` |
| QMS SecretRef | `qms-mysql.json` JSON 形状有效（host/port/database/user/password）且 `user=eaagp_ro`；fingerprint 只记录 user/database/port/host sha256 前缀，**不记录 password** |
| ERP SecretRef | `erp-oracle.json` 形状有效（JSON password 或纯密码），无 private/ssh/hostkey/token 字段；**不记录 password** |
| LAB RIT key | `rit-private.pem` 为 Ed25519 PKCS8；派生公开 kid=`rit_<sha256(spki)[:16]>` 与公开指纹；与 env 记录的 `LAB_RIT_KEY_KID`/`LAB_RIT_KEY_FINGERPRINT` 一致；路径在 LAB 临时 secrets 目录（非生产 key） |
| LAB 证书 | 目录恰 5 文件；CA subject 含 `CN=EAAGP LAB 182 CA` + `O=EAAGP-LAB-182`；server 证书由 CA 验签、key 匹配、SAN 含 `127.0.0.1`/`localhost`、未过期；node 证书 `CN=node.lab.182` + `O=EAAGP-LAB-182`、由 CA 验签、key 匹配、SAN `DNS:node.lab.182`、`extendedKeyUsage=clientAuth`、未过期；node 证书指纹为冒号分隔大写 `XX:XX:…`（与 `governance/src/tls.ts` 匹配格式一致）；无 `node.win.1`/生产 CA |
| governance env | `DEPLOYMENT_ENV=lab`、`NODE_ENV=lab`、`AUTH_DISABLED=false`、`LEASE_ENFORCEMENT=enforce`、`RUNTIME_IDENTITY_MODE=enforce`、`AUTHZ_PEP_MODE` 不存在、`RUNTIME_IDENTITY_LEGACY_JWT=deny`、`RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem`（无内联 key）、compose `JWT_SECRET` 来自 `${LAB_JWT_SECRET:?}`、`QMS_DB_MODE=mysql`、`QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`、`ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`、`ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json`、`ERP_WRITE_BACKEND=ssh-program`、`ERP_DB_CLIENT_LIB_DIR` 正确、`LAB_ERP_DB_CONNECT_STRING` 合法、`LAB_JWT_SECRET`/PG 临时密码长度/形状满足、`LAB_PG_DB_NAME` 为 LAB、端口合法、`MARKET_*` allowlist 且接线到 compose（默认关闭） |
| 禁止 env/明文 | env 文件与进程环境均无 `QMS_MCP_URL/TOKEN`、`ERP_MCP_URL/TOKEN`、`RIT_NODE_*`、`QMS_MYSQL_PASSWORD`、`ERP_DB_PASSWORD`、`ERP_ALLOW_MOCK_IN_PRODUCTION`、任何 `ERP_SSH_*`、内联 `RUNTIME_IDENTITY_PRIVATE_KEY`、`QMS_MYSQL_HOST/PORT/DATABASE` 覆盖、`AUTHZ_PEP_MODE` 等 |
| 生产引用 | env/compose/node config 文本（去注释）不含 `node.win.1`、`.runtime/security`、`10.0.6.185`、`deploy-*-1`、`erp-ssh.json`、`ERP_SSH_` |
| node-agent | 独立临时目录、含 `node-agent.mjs` 与 `config.env`；`NODE_ID=node.lab.182`、`DEPLOYMENT_ENV=lab`、`CONTROL_PLANE=https://localhost:<caddy-port>`、`INSTANCE_ID`/`RIT_RESOURCE_ID` 非占位、`RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`、`RIT_SCOPES` 含三 scope 且在允许集、`QMS_MCP_ENABLED=true`、`ERP_MCP_ENABLED=true`、证书路径与 LAB 证书一致且存在、无 legacy token/URL 覆盖/`ENROLLMENT_TOKEN`、无生产引用 |
| dump / Instant Client | dump 为 LAB 临时副本、文件名 `current-20261225.dump`、sha256 等于 `ab3c16b9…ed10`；Instant Client 为 LAB 临时副本且含 `libclntsh.so*` |
| 隔离 PG16 | 连接 `127.0.0.1:${LAB_PG_PORT}/${LAB_PG_DB_NAME}`（拒绝生产 host/db/port）；`SELECT version()` 为 PostgreSQL 16；`current_database()` 一致；`schema_migrations=88`、末项 `migration-v82-runtime-assignment-grant-unique.sql`、policy 20/21/22 共 3 行 |
| LAB DB 恢复基线（A/C 4） | 恢复计数 `market_listing=19 / market_grant=22 / market_session=80 / market_lease=80 / market_session_manifest=80 / task_run=50 / policy=5`；4 项孤儿引用（`release_manifest→build_artifact`、`package_release→build_artifact`、`market_session_manifest→market_session`、`release_manifest→package_release`）均 0；`transaction_read_only=off`（LAB 内可写）；运行角色对核心表 `SELECT` 权限满足（无 42501 预检）；`eaagp_app` 角色存在性/权限记录为 observation（`--no-privileges` 不恢复集群角色；LAB runtime 使用 `LAB_PG_USER=mfg`，不称已验证） |
| env presence 直出（A/C 3/8） | summary + fingerprint 含 `envPresence` 与 `explicitAbsentUnset`：逐变量输出 `present(...)`/`absent(unset)`，secret 值 `[REDACTED]`；禁止项缺失时明确显示 `absent(unset)`，出现即 fail-closed |
| fingerprint 输出 | 文件只含非敏感事实：project/ports/network/services/image 记录、DB 版本/迁移/计数/孤儿/角色 observation、文件大小/模式、证书 subject/截断指纹/指纹格式、RIT public kid/截断指纹、env presence（present/absent(unset)，值脱敏）、已知镜像限制（830ec81c 无 #170/#172 runtimeActor）、布尔/长度/引用名；**绝不含** token/password/private key/非密钥/完整连接串/完整 DB URL |

### 2.1 隔离证明：`baseline-prod-readonly.mjs`（DRAFT / NOT RUN）

- 默认 dry-run/NOT RUN；捕获需 `--capture` + `LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE` + `--phase pre|mid|post` + `--evidence-dir`（`mid`/`post` 需 `--baseline baseline-pre.json`）。
- 只读白名单：`docker ps`/`inspect`/`network ls|inspect`/`volume ls|inspect`/`image inspect` + 固定 SELECT-only `psql -c "SELECT ..."`（对生产 postgres 容器）+ loopback HTTP GET；拒绝其他 docker 命令和非 loopback health URL。**不写生产、不启停容器、不读取/打印 secret 值**。
- `pre`：生产 `deploy-governance-1` 镜像 `sha256:830ec81c…3917`/running/restart 0、`schema_migrations=88` 末项 v82、policy 20/21/22=3、health 200、`MARKET_*` absent、`AUTHZ_PEP_MODE` absent/unset、`AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`、`node.win.1` epoch=2/enrolled、`node.lab.182` 在生产 `node` 表 0 行；输出脱敏 `envPresence`；写 `baseline-pre.json|txt`。
- `mid`：LAB 容器仅 `eaagp-lab182-postgres`/`-governance`/`-caddy`；独立网络 `eaagp-lab182-net` 与卷 `eaagp-lab182-*`；LAB 宿主端口仅 loopback 且不占用生产端口/不重叠；governance 不发布宿主端口；LAB 容器不在生产网络、生产容器不在 LAB 网络；挂载无重叠且不含生产目录/`erp-ssh.json`/`node.win.1`；`/run/secrets:ro` 仅 3 个 LAB 文件（`erp-ssh.json` absent）；`/etc/caddy/certs:ro` 恰 5 个 LAB 证书；LAB node 证书指纹为冒号大写格式（与 preflight/runner/governance 一致）；写 `baseline-mid.json`。
- `post`：生产基线相对 `pre` 未变（容器/镜像/startedAt/restartCount、migrations、policy、flags、health、`node.win.1`、`node.lab.182`=0）且全部 `eaagp-lab182` 容器/网络/卷消失（teardown 证明）；写 `baseline-post.json`。

## 3. 验收矩阵

### 3.0 隔离证明 / 生产只读基线（G1–G3；`baseline-prod-readonly.mjs`，DRAFT / NOT RUN）

| ID | 时点 | 操作（只读） | 期望（fail-closed） | 证据 |
|---|---|---|---|---|
| **G1** | 窗口前（LAB 未启动） | `baseline-prod-readonly.mjs --capture --phase pre` | 生产 `deploy-governance-1` 镜像 `sha256:830ec81c…3917`/running/restart 0；`schema_migrations=88` 末项 v82；policy 20/21/22=3；health 200；`MARKET_*` absent、`AUTHZ_PEP_MODE` absent/unset、`AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`；`node.win.1` epoch=2/enrolled；`node.lab.182` 在生产 `node` 表 0 行；无 `eaagp-lab182` 容器/网络/卷 | `baseline-pre.json|txt`（脱敏 `envPresence` 含 explicit absent/unset；docker ps/inspect 摘要脱敏） |
| **G2** | 窗口内（LAB 运行） | `--phase mid --baseline baseline-pre.json` | 生产基线相对 pre 未变；LAB 仅 `eaagp-lab182-postgres/-governance/-caddy`；独立网络 `eaagp-lab182-net`/卷 `eaagp-lab182-*`；LAB 宿主端口仅 loopback 且不与生产端口重叠；governance 无宿主端口；LAB 容器不在生产网络、生产容器不在 LAB 网络；挂载无重叠且无生产目录/`erp-ssh.json`/`node.win.1`；`/run/secrets:ro` 恰 3 个 LAB 临时文件（`erp-ssh.json` absent）；`/etc/caddy/certs:ro` 恰 5 个 LAB 证书 | `baseline-mid.json|txt` |
| **G3** | 关窗 teardown 后 | `--phase post --baseline baseline-pre.json` | 生产基线相对 pre 未变（容器/镜像/startedAt/restartCount、migrations、policy、flags、health、`node.win.1`、`node.lab.182`=0）；所有 `eaagp-lab182` 容器/网络/卷均已销毁；`$LAB182_RUN_DIR` 已安全删除、临时 secrets/LAB CA/临时 RIT key/临时 LAB 密码已销毁 | `baseline-post.json|txt`、`docker ps/network ls/volume ls` 空输出、A/C 只读核对记录 |

### 3.1 正向（Real / 非 mock）

每个 case 的 expected evidence 见 §3.3；任一断言不满足即 `FAIL`，未执行即 `NOT RUN`（不得写成 PASS）。

#### P0 — LAB 栈隔离与治理面模式（real / mysql）
- 前置：G1/G2 基线隔离证明通过；preflight PASS；compose `eaagp-lab182` 运行；仅经 lab-caddy HTTPS 访问；镜像 `830ec81c`。
- 步骤：`GET https://localhost:14433/healthz`（CA 校验）；admin human JWT 调 `GET /api/v1/integrations/erp/adapter-status` 与 `GET /api/v1/integrations/qms/adapter-status`。
- 期望：health 200；ERP `adapterMode=real`、`production=false`、`deploymentEnv=lab`、`mockAllowed=true`。镜像 `830ec81c` 的 `/api/v1/integrations/erp/adapter-status` 在 ERP runtime 懒初始化之前返回 `runtime=not_initialized` 且 `backend`/`writeBackend`/`sshHostKeyPinned` 均为 null；runtime 初始化之后必须是 `runtime=initialized`、`backend=oracle-db`、`writeBackend=ssh-program`、`sshHostKeyPinned=false`。P0 接受这两种形状之一，拒绝 mock、production、非 lab，以及字段互相矛盾。QMS `adapterMode=mysql`、`fixture=null`。

#### P1 — 真实 LAB RIT/mTLS 节点 `node.lab.182`（真实签发/使用）
- 前置：Step 4 已用 `preregister-lab182-node.mjs` 在隔离库预登记 `node.lab.182` 且退出码 0，之后才启动独立 node-agent；LAB CA/server/node 证书有效。
- 步骤：runner 用 `node-agent/transport.mjs` 的 mTLS options 经 lab-caddy `POST /api/v1/runtime/identity/token`（node mTLS）获取 RIT；解码校验 claims；用 RIT 调 `POST /api/v1/nodes/node.lab.182/heartbeat`。
- 期望：HTTPS/mTLS 成功（lab-caddy 注入 `X-Client-Cert-Fingerprint`；治理面按指纹映射已 enrolled 节点）；RIT `scope` 含 `qms.tool.invoke`、`erp.tool.invoke`、`mkt.session.read`（且 ⊆ 请求/已登记）；`tenantId` 为隔离 LAB 节点租户；`nodeId=node.lab.182`；`expiresAt` 有效；心跳 200；`runtime_audit_event` 有 RIT 签发/心跳审计；token 不落证据；证书指纹脱敏记录。
- 负向边界（同 case 记录）：无证书/无 RIT/错 CAD 的节点调用必须被拒（可含在 A/C witness 或预检证据；不伪造）。

#### P2 — 真实 QMS 只读 MySQL 经治理面 QMS 工具门（PERMIT + session/lease/task_run）
- 前置：隔离 DB 中 LAB fixture：`node.lab.182` 策略 allow `qms.tool.invoke` on `qms-tool:qms.search_quality_records`；ACTIVE Grant（node 岗位匹配）；`market_session`/`market_session_manifest`(TOOL Entry 指向恢复库可消费 `tool.qms.search_quality_records@<ver>` + digest)/`market_lease`(ACTIVE)/`task_run`(RUNNING)/`task_run_lease_binding`(ACTIVE)；RIT scope 含 `qms.tool.invoke`。
- 步骤：经 lab-caddy `POST /api/v1/integrations/qms/mcp`：`initialize`/`tools/list`（发现 `qms.search_quality_records`）；`tools/call` 携带 `x-eaagp-session-id` / `x-eaagp-task-id` 头和 `productNo=LAB_QMS_SAMPLE_PRODUCT_NO`。
- 期望：`isError=false`；`adapterMode=mysql`、`fixture=null`；`items` 来自真实只读 MySQL（≥1 行；否则 FAIL，要求 ops 提供有效无害样本）；工具门 `authorization_decisions` 新 `PERMIT`（含 `grantId`、`sessionId`、`taskRunId`、`policyId`、`decisionSource`/`source`、`adapterMode=mysql`）；`tool_invocations` `SUCCEEDED`（`tool_version_id`/digest/decision 关联）；`runtime_audit_event` PERMIT（action=`qms.tool.invoke`、`item_count`、`decision_id`）；`market_session=READY`、`market_lease=ACTIVE`、`task_run=RUNNING`；`authz_log`/`erp_audit_event` 按路径记录（QMS 无 ERP 审计；矩阵记录实际存在/不存在，不伪造）。
- **QMS `runtimeActor` 六字段口径（NOT RUN / 预期未覆盖，不得写假 PASS）**：Owner 决定保留镜像 `830ec81c`（源码 `407bc56`）时，该镜像早于 PR #170（`838c778`），`governance/src/tools/tool-invocation.ts` 无 `runtimeActor`、`qms-mcp-server.ts` 未传 `runtimeActor`，因此 P2 的 `authorization_decisions.environment.runtimeActor` 六字段（`runtimeIdentity`/`tenantId`/`sessionId`/`taskId`/`grantId`/`delegatedBy`）**预期未覆盖**：runner 记录独立子结果 `P2-qms-runtimeActor-six-fields = NOT RUN` 并写明原因，不纳入 P2 其它断言 PASS；如需验证须新构建含 #170 的镜像（列入 §6.1 Owner/A/C 窗口前确认项）。
- 写边界：QMS 只有只读工具，无写工具/写调用。

#### P3 — 真实 ERP 只读 Oracle 经 ERP 工具门（query/materials/inventory/kitting）
- 前置：LAB fixture ACTIVE Grant + session/manifest/lease/task_run；节点策略 allow `erp.tool.invoke` on `erp-tool:erp.query_work_order`、`erp-tool:erp.query_work_order_materials`、`erp-tool:erp.query_inventory_availability`、`erp-tool:eaagp.check_kitting`（**无**写工具/写资源策略）；RIT scope 含 `erp.tool.invoke`；Oracle Instant Client 可加载。
- 步骤：经 lab-caddy `POST /api/v1/integrations/erp/mcp`，`tools/call` 传 `sessionId`/`taskId`/`grantId`（服务端用于 RIT 会话绑定；Adapter 忽略额外字段）：
  1. `erp.query_work_order` with `workOrderNo=LAB_ERP_SAMPLE_WORK_ORDER`（历史已完成样本）；
  2. `erp.query_work_order_materials` 同工单；
  3. `erp.query_inventory_availability` `materialCodes=[LAB_ERP_SAMPLE_MATERIAL_CODE]`；
  4. `eaagp.check_kitting` 以样本料件/需求行。
- 期望：均 `isError=false`；`adapterMode=real`、`fixture=null`；`authorization_decisions` 每个工具调用有新 `PERMIT`（action=`erp.tool.invoke`，resource=`erp-tool:<tool>`，`environment` 含 `runtimeActor` 六字段、`grantId`、`sessionId`、`taskRunId`、`pdpDecisionId`、`adapterMode=real`）；`erp_audit_event` 有对应 `SUCCEEDED` 行（`adapter_mode=real`、`decision_id`、`work_order_no`、`payload_hash`/链）；`runtime_audit_event` 记录 RIT 认证/拒绝（按路径）；`market_session/lease/task_run` 保持 READY/ACTIVE/RUNNING；DB 快照记录各表计数。
- 外部调用计数：`erp_audit_event` 行数按工具分别计数；无写事件；ERP Oracle 只读（代码仅 SELECT；无 SSH/无 UPDATE）。
- 说明：ERP 读门 `runtimeActor` 六字段在镜像 `830ec81c`（源码 `407bc56`）已存在（`erp-mcp-server.ts`/`erp-decisions.ts` P1-7 代码），runner P3 断言 `PERMIT` 决策的 `environment.runtimeActor` 含六字段；ERP 写门 runtimeActor（PR #172）不在镜像且 LAB 永不调用写工具 → 写门六字段 **NOT RUN**。

#### P4 — 真实 ERP `ERP_NOT_FOUND`（不存在样本）与真实响应区分
- 步骤：同 P3 fixture，`erp.query_work_order` 使用 `workOrderNo=LAB182-NO-SUCH-WO-<runId>`。
- 期望：HTTP 200 + `isError=true` + `error.code=ERP_NOT_FOUND` + `adapterMode=real` + `fixture=null`；工具门 `authorization_decisions` 仍为 `PERMIT`（授权通过、数据不存在）；`erp_audit_event` 有 `outcome=FAILED`/`reason_code=ERP_NOT_FOUND` 行；证明非 mock（无 fixture/无 `WO-MOCK-*`）；不写任何数据。

### 3.2 负向（所有负向均要求可核对证据；禁止伪造/绕过）

| ID | 场景 | 操作 | 期望（fail-closed） | 证据重点 |
|---|---|---|---|---|
| **N1** | 跨租户 | LAB 节点 RIT（租户 A）请求另一租户（tenant-b）会话/上下文，或跨租户会话/资源；QMS/ERP 各测 | 401/403 或工具门 `DENY`（`TENANT_*`/会话绑定失败）；工具不执行；`tool_invocations` 无成功；session/lease/task_run 保持 READY/ACTIVE/RUNNING；不终止 | `authorization_decisions`（DENY）、`runtime_audit_event`（DENY，actor 来自已验签 token）、`tool_invocations` 无成功、`authz_log`/outbox 无终止 |
| **N2** | 无 policy | 隔离 DB 临时移除 `node.lab.182` 的 QMS/ERP 读 allow policy（或专用无 policy 主体；记录恢复策略），调 QMS + ERP 读工具 | 工具门 `DENY`（如 `NO_MATCHING_POLICY`）；Adapter 不触达；无成功 invocation；不终止（非 STOP）；恢复策略后 record | `authorization_decisions` DENY（policyId/ reason）、`runtime_audit_event` DENY、`tool_invocations` 无成功、session READY/lease ACTIVE/task RUNNING、策略删除/恢复列表 |
| **N3** | 非 Grant 岗位 | 节点有 allow policy，但 session 岗位（`principal.orgPositionIds`/session orgPosition）不在 Grant subject 内 | 工具门 `DENY`，`reason=GRANT_SUBJECT_MISMATCH`（或 `DENY_ONLY`），policy 含 `pol.grant.subject_mismatch.deny`；工具不执行、不终止（`DENY_ONLY`） | `authorization_decisions` DENY + `environment.policyId/grantId/revocationEpoch`、`tool_invocations` 无成功、session READY/lease ACTIVE/task RUNNING、`runtime_audit_event`/`authz_log` |
| **N4** | 撤权 → 新 DENY STOP | 隔离 DB 将 Grant 置 `REVOKED`、`revocation_epoch+1`、`revision+1`（LAB 内模拟 C 侧撤权事务；若 A/C 允许可经 Market API，但默认 `MARKET_*` 关闭），用同 RIT/session 发起 QMS 或 ERP 读工具 | 新 `authorization_decisions` `DENY`、`reason=GRANT_REVOKED`、`policyId=pol.grant.revoked.stop`、`consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`（新 Decision ID，旧 ALLOW 不改）；`market_session=TERMINATED`、`revocation_epoch+1`；`market_lease=REVOKED`、`lease_generation+1`；`task_run=TERMINATION_REQUESTED`（termination 含 decision/policy/epoch/reason）；`authz_log` 有 `SESSION_GRANT_DECISION_TERMINATED`/`mkt.session.terminate`；`outbox_events` 有 `market.session.terminated.v1`；工具零成功调用；历史 `task_run.result`/digest 不改 | 新/旧 `authorization_decisions`、`runtime_audit_event`、`tool_invocations`、`market_session(_manifest)`/`market_lease`/`task_run`、`authz_log`、`outbox_events`、timeline |
| **N5** | 过期 → 新 DENY STOP | 隔离 DB 将 Grant `expires_at` 置过去（status 仍 ACTIVE）或使用已过期 Grant；发起受保护工具调用 | 新 `DENY`、`reason=GRANT_EXPIRED`（或产品实际 expiry reason，按代码/证据记录，不伪造）、`pol.grant.expired.stop`（或实际 `pol.grant.*` STOP policy）；Session TERMINATED / Lease REVOKED / TaskRun TERMINATION_REQUESTED；工具零成功；证据同 N4 | 同 N4 + Grant `expires_at` 前后值（非敏感） |
| **N6** | 旧 ALLOW / 旧 RIT / epoch 重放；节点缓存旧 ALLOW 重放 | (a) 先正常 PERMIT 一次得到旧 Decision；(b) 隔离 DB 提升 `node.revocation_epoch`（或 RIT revoke 端点）后重放旧 RIT 调用；(c) 用新 RIT 重放同一旧请求（旧 ALLOW 不得被复用）；(d) 记录 node 缓存旧 ALLOW 重放（不经新 Decision 不得执行） | (a)(b) runner 实际演练并断言：旧 RIT 被拒（401/403/409 或 isError，预期 401 `RUNTIME_IDENTITY_EPOCH_STALE`）且 `runtime_audit_event` 出现新的 `outcome=DENY`/`reason_code=RUNTIME_IDENTITY_EPOCH_STALE` 行；成功调用计数不增加；旧 PERMIT 行保持不变；`task_run` 历史不改写。(c) 新 RIT 重放同一旧请求被会话 Manifest epoch 门拒绝（无新 PERMIT、无新成功调用）。(d) **node 端本地缓存旧 ALLOW 重放 + 旧 epoch Decision 409 故障注入 NOT RUN**（无法经 governance HTTP runner 构造 node 本地缓存重放，不以源码映射代替 PASS；mapped 期望：有效 Lease + 缓存旧 ALLOW/无新 Decision 不得执行，M7 `docs/ops/acx-b-m3-plan-20261224.md:16`）。runner 记录独立 `N6-node-cached-old-allow-replay = NOT RUN` | `authorization_decisions`（旧 PERMIT 保持不变；新 RIT 重放无新 PERMIT）、`runtime_audit_event` DENY 行、`tool_invocations` 成功计数不增加、node `revocation_epoch` 前后、RIT claims（不含 token）、`task_run` 历史快照 before/after、timeline、NOT RUN 记录 |
| **N7** | ERP 写工具 fail-closed（永不调用） | **不调用** `erp.update_work_order_status`；断言：策略表无该 action/resource/`erp.work-order:*` allow；运行期无该工具 PERMIT 决策、无写审计（`erp.update_work_order_status`/`erp.work_order.status_change`）；secrets 无 `erp-ssh.json`；env 无 `ERP_SSH_*`；adapter-status `writeBackend=ssh-program`、`sshHostKeyPinned=false`；代码/config 无 `db-update` | 所有断言成立 → PASS（fail-closed）；若任何 allow policy/secret/SSH env/`db-update` 出现 → FAIL/No-Go；外部写调用恒为 0 | policy 查询、`authorization_decisions`/`erp_audit_event` 写类计数 0、secrets 目录文件清单、adapter-status、env 键名摘要 |
| **N8** | 503 映射（RUN vs B） | 故障注入：RUN 权威 Grant 存储不可达 / B Grant 存储不可达 / B Decision 存储不可达 / B 调用 RUN helper 失败（**DRAFT runner 未实现故障注入**；仅在 Owner/A-C 同意的隔离方式下补测） | 映射按 `docs/contracts/gapc-p0-07-run-revocation.md:148`：RUN 权威 Grant 存储不可达 → 503 `AUTHORIZATION_DECISION_UNAVAILABLE`（detail `reason=GRANT_STORE_UNAVAILABLE`）；B Grant 存储不可达 → 503 `AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`；B Decision 存储不可达 → 503 `AUTHORIZATION_DECISION_UNAVAILABLE`；B 调用 RUN helper 失败 → 502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`（retryable）+ 审计 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`；共享 409：`AUTHORIZATION_DECISION_EPOCH_STALE`/`..._EPOCH_MISMATCH`/`..._STALE`/`..._GRANT_MISMATCH` | 若窗口不构造故障：**NOT RUN**（不得以源码映射代替 PASS）；若构造：响应状态/码/detail/retryable/审计行与前置状态 |
| **N9** | Lease≠Decision | 记录授权决策与 Lease 状态独立：PERMIT 不等于 Lease 有效；Lease 过期/撤销/旧 generation 不得借旧 PERMIT 继续执行（`docs/contracts/lease-vs-authz.md:64,70` N-2/N-3；M7 口径 `docs/ops/acx-b-m3-plan-20261224.md:16`；旧 epoch Decision 重放 409 `AUTHORIZATION_DECISION_EPOCH_STALE`/`..._EPOCH_MISMATCH` 见 `session-grant-decision.ts:620`/`task-run-revocation.ts:389`） | **显式子例（runner 实际演练）「有 Lease 无新 Decision 不执行」**：fixture 有 ACTIVE `market_lease`/READY session/RUNNING task_run/ACTIVE Grant，临时移除读 allow policy（finally 恢复）后发起受保护调用 → 无新 PERMIT Decision、`authorization_decisions` DENY `NO_MATCHING_POLICY`、`tool_invocations` 成功计数 0、session/lease/task_run 保持 READY/ACTIVE/RUNNING；记录独立 `N9-lease-vs-decision`。**N-2/N-3 lease 过期/旧 generation 故障注入 = NOT RUN**（runner 记录独立 `N9-lease-fault-injection = NOT RUN`，不以契约映射代替 PASS）；P2/P3/N4/N5/N6 分别记录。**字面 ToolGrant（public.tool_grant/ADR-0010）= NOT RUN**（Owner 已剥离，`docs/ops/handover-20261225.md:27,45`；ACX-B-M3 记 NOT RUN） | `authorization_decisions`、`market_lease`、`market_session`、`task_run`、`runtime_audit_event`、`authz_log`；明确标注「Lease≠Decision」；NOT RUN 独立记录 |

- 说明：N4/N5 的「C 侧撤权/过期」在隔离 DB 内由 LAB fixture SQL 模拟（不启用 `MARKET_*` API 写开关，保持生产关闭语义）；若 A/C 同意在隔离 LAB 开最小 `MARKET_GRANT_ENABLED=true` 走真实 API，需先在 `LAB_ALLOWED_MARKET_FLAGS` 登记并记录；无论路径，工具门新 DENY → Session/Lease/TaskRun 终止链由真实治理面代码执行，证据必须真实。
- 说明：`runtimeActor` 六字段口径按 Owner「保留镜像 830ec81c」对齐：QMS 读门（P2）因镜像早于 PR #170（`838c778`）→ **NOT RUN / 预期未覆盖**；ERP 写门（PR #172，`bbc2ba6`）不在镜像且写工具永不调用 → **NOT RUN**；ERP 读门（P3）在镜像源码 `407bc56` 已含 runtimeActor，runner 断言六字段。若 Owner/A-C 选择新构建含 #170/#172 的镜像，须同步更新镜像 ID/矩阵/runner 并重新预检；在此之前不得把 QMS P2 六字段或写门六字段写成已验证/PASS。

### 3.3 证据字段清单（每个 case 的 evidence 必须可按 ID 回放）

| 证据类别 | 表/来源 | 必含字段（脱敏后） |
|---|---|---|
| 授权决策 | `authorization_decisions` | `id`、`decision`（PERMIT/DENY）、`reason`、`action`、`resource`、`policy_id`、`policy_version`/`policy_digest`、`tenant_id`、`subject`/`subject_kind`、`decided_at`、`request_id`、`environment` 内 `source`/`routeId`/`toolName`/`toolKind`/`adapterMode`/`grantId`/`revocationEpoch`/`grantStatus`/`grantRevision`/`sessionId`/`taskRunId`/`pdpDecisionId`/`policyId`、**`runtimeActor` 六字段**（`runtimeIdentity`/`tenantId`/`sessionId`/`taskId`/`grantId`/`delegatedBy`；ERP 读门 P3 断言；QMS P2 因镜像 `830ec81c` 早于 PR #170 记 **NOT RUN/预期未覆盖**） |
| 运行审计 | `runtime_audit_event` | `event_id`、`tenant_id`、`runtime_identity`、`session_id`、`task_id`、`grant_id`、`delegated_by`、`action`、`resource`、`asset_version_id`、`decision_id`、`outcome`、`reason_code`、`item_count`、`occurred_at`、`details`（脱敏） |
| ERP 审计 | `erp_audit_event` | `event_id`、`chain_id`、`sequence`、`tenant_id`、`occurred_at`、`actor_type`、`actor_id`、`event_type`、`outcome`、`reason_code`、`adapter_mode`、`work_order_no`、`request_id`、`decision_id`、`payload_hash`、`detail`（脱敏）；写类事件计数必须 0 |
| 授权日志 | `authz_log` | `id`、`user_id`、`resource`、`action`、`allowed`、`data_scope`（含 `decisionId`/`event`/`origin`/`sessionId`/`leaseId`/`reason`；nonce 脱敏）、`when_ts` |
| Outbox | `outbox_events`（实际表名；任务文字 `outbox_event`） | `id`、`aggregate_type`、`aggregate_id`、`event_type`（`market.session.terminated.v1`）、`status`、`payload`（脱敏）、`available_at` |
| 工具调用 | `tool_invocations` | `id`、`task_run_id`、`session_id`、`session_manifest_id`、`tool_version_id`、`runtime_tool_name`、`result_status`（SUCCEEDED/DENIED/FAILED）、`authz_decision_id`、`request_id`、`result_digest`、`occurred_at`；负向成功计数 0 |
| 会话/租约/任务 | `market_session`、`market_session_manifest`、`market_lease`、`task_run`、`task_run_lease_binding` | session `status/revocation_epoch/grant_id/resource_id/session_manifest_id/manifest_digest/lease_id`；manifest `digest/schema_version/status` + 摘要（tenant/principal/resource/authorization/entries 元数据）；lease `status/lease_generation/revocation_epoch/expires_at`；task_run `status/termination/result(脱敏)/digests`；binding `status` |
| Lease≠Decision | `authorization_decisions` + `market_lease` + `market_session` | 分别记录 decision（PERMIT/DENY + reason/policyId/epoch）与 lease `status/lease_generation/revocation_epoch/expires_at`；断言 PERMIT 不覆盖过期/撤销 lease，旧 PERMIT/旧 epoch 不能绕过 lease/epoch 门（`docs/contracts/lease-vs-authz.md:64,70` N-2/N-3）；N9 显式「有 Lease 无新 Decision 不执行」子例（runner 演练）；N-2/N-3 lease 故障注入、N8 503 映射与 N6 旧 epoch 409/节点缓存重放单列并记 **NOT RUN**；字面 ToolGrant 记 **NOT RUN**（Owner 已剥离） |
| 历史不可变 | `authorization_decisions` 旧行 + `task_run.result`/digests + `market_session_manifest` | 旧 Decision 行（id/decision/reason）在后续 DENY 后保持不变；`task_run.result`/`role_package_digest`/`artifact_digest`/`assembly_digest` 前后一致；`market_session_manifest.digest` 不变；历史不改写、不删除；负向 case 成功调用计数 0 |
| 外部调用计数/DB 快照 | 上述表 + `erp_audit_event`/`tool_invocations` | 每工具调用计数（QMS read、ERP read 各工具、ERP write=0）；`adapterMode`/`fixture`（real=null）；全库关键表前后计数（`market_grant/listing/session/lease/task_run/authorization_decisions/tool_invocations/runtime_audit_event/erp_audit_event/outbox_events/policy/node`）及非 LAB 行快照未变 |
| 证书指纹（脱敏） | preflight fingerprint / case | subject/issuer、SAN/EKU 布尔、**截断 SHA-256 前缀 + `…[redacted]`**、RIT `kid`/公开指纹前缀；**绝不**记录私钥/证书私钥内容 |
| 时间线 | runner timeline / 证据 | 每步 ISO 时间、case ID、关键 Decision/Policy/Grant/epoch/状态变化时间；与日志/审计时间可对照 |
| NOT RUN | 每次运行 | 未执行项列表（真实外部未测轮次、未合并写门修复、生产验收/M4/准入声明、尚未执行的 teardown 等） |
| 脱敏请求/响应/命令/复现 | runner results/report + 可复现脚本 | 每个 HTTP/MCP 调用仅保留状态码/`isError`/错误码/`adapterMode`/`fixture`/`itemCount`/`bodyDigest`/`responseBytes` 等脱敏摘要；命令形状（不落 secret）；脚本路径/提交 SHA；A/C 独立复跑/抽查记录（复核 diff、`node --check`、`docker compose config --quiet`、脱敏结果与 DB 行抽查） |

## 4. 证据脱敏规则与标签

- **绝不入库/输出**：RIT/legacy JWT/token、Authorization/Cookie 值、私钥/证书私钥、SecretRef 文件内容、password、真实 nonce（含会话/租约 nonce）、`LAB_JWT_SECRET`（及容器侧 `JWT_SECRET`）、`LAB_PG_PASSWORD`、完整 `DATABASE_URL`、完整证书/私钥指纹（仅截断前缀 + `[redacted]`）。
- **业务数据最小化**：外部 QMS/ERP 真实返回仅保留形状/计数/错误码/digest（`responseBytes`/`bodyDigest`）与元数据，不落完整业务行或查询正文；样本标识可截断/伪匿名。
- **结构化脱敏**：脚本递归将 key 命中 `token|secret|password|passwd|private|authorization|cookie|nonce` 的值替换 `[REDACTED]`，并抹除字符串中的 Bearer/JWT 形状；`results.json` 只写脱敏后对象。
- **标签**：每份证据含 `label: { draft:true, environment:'lab', labId:'LAB182', notProduction:true, notAdmission:true, notM4Pass:true, notItem182Verified:true }`；报告标题/结论明确 **LAB/integration only**、非生产验收、非 M4 PASS、非准入、非 item 182 已验证。
- **不做生产验收结论**：本矩阵 PASS 仅表示 LAB 窗口内该 case 的观察通过；item 182 关闭需 Owner/A-C 复核真实外部证据并单独记录；M4 退出另走 Joint Gate。
- **证据位置**：窗口内写 `$LAB182_RUN_DIR/evidence/`（必须是 LAB182 临时目录、不在仓库内；脱敏 fingerprint/results/report）；preflight/runner/baseline 均校验 `evidenceDir` 位于 LAB 临时目录，runner 默认使用系统临时目录而非仓库内；`.gitignore` 额外忽略 `.tasks/in-progress/ITEM-182-EXTERNAL-LAB/evidence/` 防误提交；归档由 Owner/A-C 指定（若归档入库，必须再次确认无 secret/无业务正文）；本草案不提交任何运行期证据。
- **env 存在性直出**：preflight summary/fingerprint 与 baseline `baseline-*.json|txt` 均直出 `envPresence`/`explicitAbsentUnset`（`present(...)`/`absent(unset)`），secret 值仅 `[REDACTED]`；两处示例 env 模板仅占位符、无真实凭据/私钥 PEM/生产主机密钥/生产主机值（本草案已静态扫描，见 §7）。

## 5. 窗口流程 / 见证 / 拆除 / 回滚

1. **窗口前（Owner 批准后）**：先完成 §6.1 Owner/A-C 确认项；运行 `baseline-prod-readonly.mjs --phase pre`（G1；只读、写脱敏 `baseline-pre.json|txt`；`--env-file`/`--evidence-dir` 指向 LAB 临时目录）；冻结镜像 `830ec81c` 与 dump `ab3c16b9…`；按任务目录 `README.md` §4 建 `$LAB182_RUN_DIR`、复制 2 个 SecretRef JSON（不复制 `erp-ssh.json`）、生成 LAB CA/server/node 证书与临时 `rit-private.pem`、复制 dump/Instant Client/node-agent+bundles；填 `.env.lab182`（`LAB_JWT_SECRET`，不写 `JWT_SECRET`）与独立 `config.env`；A/C 只读核对脚本/清单。
2. **窗口内**：启动 PG16 → `docker compose --profile restore run --rm lab-pg-restore`（容器内 `pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE"`；口令仅 `PGPASSWORD`）→ 核对恢复计数/orphans/policy（preflight 校验，含 `eaagp_app` observation）→ 启动 lab-governance + lab-caddy → 运行 `baseline-prod-readonly.mjs --phase mid`（G2：生产 4 容器含 `deploy-nats-1` 未变，mounts 按集合比较，LAB 完全分离）→ 核对镜像/健康/隔离 DB（88/v82/policy 20/21/22）→ `LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preregister-lab182-node.mjs`（失败则停）→ `cd "$LAB182_RUN_DIR/node-agent" && node node-agent.mjs` → preflight（fail-closed；写脱敏 fingerprint，直出 `envPresence`）→ A/C 见证下 `run-item182-external-lab.mjs --i-understand-lab-only`（需 `LAB182_CONFIRM=LAB-ONLY-182`）执行 P0–P4 / N1–N7（N8/N9 为映射/可选，故障注入未做记 NOT RUN）→ 完成矩阵时任一 FAIL 或其他非 PASS/NOT RUN 裁决使进程退出码为 1（显式 NOT RUN 不改写成 PASS；至少一条 PASS 且其余仅为 PASS 或显式 NOT RUN 时退出码可为 0，但 Owner 条件 b：FAIL 或 NOT RUN 不因 exit 0 视为 PASS；窗口报告必须原样列出 NOT RUN 与缺口，不得写成矩阵全 PASS；dry-run 的 NOT RUN 仍按 preflight 退出码，不是矩阵 PASS）→ 收集 evidence/时间线/NOT RUN → 按 [`item182-05c-archive-naming-freeze-template-20261227.md`](item182-05c-archive-naming-freeze-template-20261227.md) 归档到当次 `evidence-YYYYMMDD/` → A/C 复核/独立复跑/抽查。
3. **停止点/No-Go**：G1/G2/G3 基线任一失败、preflight 任一失败、任何生产引用/明文凭据/`erp-ssh.json`/`ERP_SSH_*`/`db-update`、外部系统不可达、需要真实 ERP 写、任何误触生产风险 → 立即停止，不向前硬修，不切生产。
4. **拆除（关窗后必做）**：停止独立 node-agent；`docker compose -p eaagp-lab182 ... down -v --remove-orphans`；核对 `docker ps -a`/`network ls`/`volume ls` 无 `eaagp-lab182`；**在删除 `$LAB182_RUN_DIR` 之前**运行 `baseline-prod-readonly.mjs --phase post`（G3；写 `$LAB182_RUN_DIR/evidence/baseline-post.json|txt`）证明生产基线未变且 LAB 资源已清空（不由脚本改生产）；归档脱敏证据；确认 `$LAB182_RUN_DIR` 为 LAB 临时路径后删除（临时 secrets、LAB CA/key、RIT key、证书、dump/Instant Client/node-agent/bundles 副本、临时证据）；销毁临时 LAB 密码/JWT secret。
5. **回滚**：LAB 无生产变更，回滚 = 停止并销毁 LAB 栈/临时材料 + 记录失败/NOT RUN；若发现生产被误触，立即停止、保留脱敏证据并按 Owner 升级处理（不自行清理生产）。item 182 在真实外部 LAB + A/C 复核 + Owner/A-C 记录前保持 NOT RUN/残余；M4 退出保持 HOLD，`MARKET_*` 保持关闭。

## 6. A/C 复核清单（本草案）

- [ ] §1 环境契约与 Owner 2026-12-25 最终要求逐项一致（含错误 env 名已删除、`AUTHZ_PEP_MODE` unset、`MARKET_*` 默认关闭且 compose 透传/allowlist 有实义、ERP 写 fail-closed 及源码默认值说明）。
- [ ] §1.1 A/C checklist 1–7 与本矩阵/脚本逐项映射；§1.2 env 变量名清单（值脱敏）与 explicit absent/unset 完整。
- [ ] compose 隔离：project/网络/端口/卷/镜像 `830ec81c`/无生产卷；服务集合恰为 `{lab-postgres, lab-pg-restore, lab-governance, lab-caddy}`；governance 不发布宿主端口；Caddy HTTPS/mTLS + `X-Client-Cert-Fingerprint`；`JWT_SECRET` 由 `${LAB_JWT_SECRET:?}` 映射。
- [ ] secrets 目录恰 3 文件、root 0700/0600、无 `erp-ssh.json`、无生产 RIT key；LAB 证书/RIT key 为独立临时生成且 `node.win.1` 不被引用；node 证书指纹为冒号大写格式且与 governance 匹配逻辑一致。
- [ ] `baseline-prod-readonly.mjs`（G1–G3）只读白名单/确认门/脱敏/`pre`/`mid`/`post` 检查覆盖生产基线与 LAB 完全分离证明；生产 4 容器含 `deploy-nats-1`（镜像 `5498ba57…` / `nats:2.10` / StartedAt `2026-11-24T07:55:08.264819863Z` / RestartCount 0）；mounts 顺序不同但集合相同不算变化；默认 dry-run/NOT RUN；本草案未执行。
- [ ] runner 完成矩阵的退出码：FAIL 或其他非 PASS/NOT RUN 裁决为 1；至少一条 PASS 且其余仅为 PASS 或显式 NOT RUN 时为 0。Owner 条件 b：FAIL 或 NOT RUN 不因 exit 0 视为 PASS；窗口报告必须原样列出 NOT RUN 与缺口，不得写成矩阵全 PASS。dry-run NOT RUN 不是矩阵 PASS；ABORTED 为 1。
- [ ] 归档命名遵循 05c 模板：当次 `evidence-YYYYMMDD/`，不覆盖 `06-g1-baseline-pre-*` 原件与 FAIL 副本，不改 `evidence-20261226/` / `evidence-20261227/`。
- [ ] `lab-pg-restore` command 含 `-d "$PGDATABASE"` 且保留 `--no-owner --no-privileges --exit-on-error`。2026-12-27 10:07 CST 隔离合成探针 JSON 为 `ISOLATED_PROBE_PASS`（证据 `evidence-d1d5-fixes-20261227/`，REPORT sha256 `47a081cb91ea61f2cd7eaddf17810951abd7a96f43d5650d50d9199ea203c62d`）。该测量不是 `current-20261225.dump` 恢复，矩阵第 4 行仍为 NOT RUN。
- [ ] preflight 检查覆盖任务 B 全部要点、fail-closed、脱敏 fingerprint；直出 `envPresence`/`explicitAbsentUnset`；恢复计数/orphans/`eaagp_app` 42501 预检；`LAB_JWT_SECRET`/`LAB_ERP_SAMPLE_MATERIAL_CODE` 必填；`evidenceDir` 位于 LAB 临时目录；默认 preflight-only。
- [ ] runner 默认 dry-run/NOT RUN、需 `--i-understand-lab-only` + `LAB182_CONFIRM=LAB-ONLY-182` + preflight PASS；永不调用 `erp.update_work_order_status`；不访问 10.0.6.185/生产。
- [ ] 矩阵覆盖 G1–G3、P0–P4、N1–N9（N8 503 映射、N9 N-2/N-3 lease 故障注入、N6 节点缓存旧 ALLOW 重放/旧 epoch 409 注入均 NOT RUN 如实标注）、N9 显式子例「有 Lease 无新 Decision 不执行」、字面 ToolGrant NOT RUN、old epoch 新 DENY 审计、历史不改写、证据字段/脱敏/标签/NOT RUN、teardown/rollback，不写 M4 PASS/准入/item182 已验证。
- [ ] 示例 env 文件仅占位符：无真实凭据/令牌/私钥 PEM/生产主机密钥/生产主机值（§7 静态扫描记录）。
- [ ] 假设项与 §6.1 窗口前确认项均交 Owner/A-C 确认（未确认前不写已授权/已通过）。
- [ ] 本矩阵未执行。D4 隔离合成探针是矩阵外的一次实测，不改各行 NOT RUN。对修订后 `compose.lab182.yml` 的 `docker compose config --quiet` 仍待 05c/04 冻结或新窗口 Step1/preflight 重跑（WO-6）。

### 6.1 窗口前 Owner/A-C 确认项（保留/待确认；不得写成已授权/已通过）

- [ ] **`client_auth mode request`**：沿用生产 `Caddyfile.4433`（`request` + `trust_pool`）以便人类 admin JWT 走 HTTPS 时不带客户端证书（README §7.1）；若 A/C 要求 `require` 需另设计人类调用通道。
- [ ] **端口边界**：当前设计 `lab-caddy 127.0.0.1:14433` + `lab-postgres 127.0.0.1:15432` 均仅 loopback 发布、governance 不发布宿主端口；与任务措辞「仅 lab-caddy 127.0.0.1:14433」存在边界差异 → Owner/A-C 明确确认是否接受 lab-postgres loopback 发布（如需仅 caddy，需改 compose/preflight/矩阵后重审）。
- [ ] **字面 ToolGrant**：`public.tool_grant`/ADR-0010 已按 Owner 剥离（`docs/ops/handover-20261225.md:27,45`；ACX-B-M3 记 NOT RUN）；确认本轮保持 **NOT RUN**、不重新纳入。
- [ ] **镜像选择**：保留 `830ec81c`（QMS P2 `runtimeActor` 六字段=NOT RUN/预期未覆盖；ERP 写门 #172 不在镜像且永不调用）**vs** 新构建含 PR #170（及 #172）镜像（需更新镜像 ID/预检/矩阵/runner 并重新评审）→ Owner/A-C 窗口前确认；不得在 830ec81c 上写 QMS 六字段 PASS。
- [ ] **10.0.6.185 宿主资源**：磁盘/内存/Instant Client 架构（x86_64 与 `libclntsh.so`）/`openssl`/Docker/Compose 版本与只读 Docker 权限由 Owner 窗口前核对；`erp-oracle.json` 只读账号边界（Oracle 只读账号/权限、不可写）由 Owner 确认。
- [ ] **QMS/ERP 真实只读样本与工具资产**：`LAB_QMS_SAMPLE_PRODUCT_NO` 须真实返回 ≥1 行；`LAB_ERP_SAMPLE_WORK_ORDER`/`LAB_ERP_SAMPLE_MATERIAL_CODE` 为无害只读样本；QMS 工具资产发现/固定 pin 口径确认。
- [ ] **N6/N8/N9/teardown**：N6 节点缓存旧 ALLOW 重放、N6b 旧 epoch Decision 409 注入、N8 503 映射、N9 N-2/N-3 lease 故障注入与 teardown 演练均 **NOT RUN**；如需演练须 Owner/A-C 同意在隔离 LAB 构造故障注入并另列证据。

## 7. 本文件 NOT RUN 声明

- 本矩阵为 **DRAFT / NOT RUN**。LAB 栈、G1、runner、preflight 与 `current-20261225.dump` 恢复在 10.0.6.185/生产上 **NOT RUN**。
- 未恢复 `current-20261225.dump`，未创建 `eaagp-lab182` 容器/网络/卷，未连接真实 QMS MySQL/Oracle ERP，未获取/使用真实外部 RIT 节点/证书，未读写生产密钥/DB/SSH，未调用 ERP 写工具。真实外部 LAB/QMS/ERP/RIT、生产操作、MARKET 开启与 teardown 演练均 **NOT RUN**。2026-12-27 10:07:34–10:07:48 CST 的 D4 探针只在隔离合成项目 `eaagp-pgrestore-test-20261227` 上实测 PASS，随后已清理；它不把本矩阵写成 PASS。
- 未宣称 M4 PASS、未宣称准入转正、未宣称 item 182 已验证；`MARKET_*` 生产保持关闭；item 182 保持残余，等待 Owner 窗口。
- `baseline-prod-readonly.mjs` / `preflight-item182.mjs` / `run-item182-external-lab.mjs` 均 **NOT RUN**。D1–D5 单测为 7/7。对修订后 compose 的 `docker compose config --quiet` 在本修订中 **NOT RUN**（较早草案上的 config 记录不覆盖 D4 之后的 compose；WO-6 留到新窗口 Step1/preflight）。`git diff --check` 与示例模板占位符/静态敏感扫描仍适用。封存 `evidence-d1d5-fixes-20261227/REPORT.md` 的 CI pending 是历史快照；终局 CI 以 PR #173 最新 head 的 3 checks 为准，`governance-node24` 不含 item182 单测。
- 模板静态扫描结果：`env.lab182.example` 与 `node-agent.config.env.example` 无真实凭据/令牌值、无 PEM 私钥块、无生产主机密钥、无 `10.0.6.185`/`node.win.1`/`erp-ssh.json` 生效值（仅注释说明与 `__…__` 占位符）。
- QMS P2 `runtimeActor` 六字段（830ec81c 早于 PR #170）、ERP 写门 runtimeActor（PR #172 不在镜像且写工具永不调用）、字面 ToolGrant、N8 503 映射（RUN vs B）、N9 N-2/N-3 lease 故障注入、N6 节点缓存旧 ALLOW 重放、N6b 旧 epoch Decision 409 故障注入、A/C 独立复跑/抽查、Owner 窗口与 teardown 演练均 **NOT RUN**；不以源码映射代替 PASS。
