# item 182 外部 QMS/ERP/RIT 联合 LAB（LAB182）— DRAFT / NOT RUN

- 状态：**DRAFT / NOT RUN**；本目录仅交付给 **A/C 复核**的脚本与清单草案，**不授权执行** item 182 窗口；等待 Owner 排半日窗口。PR #173 复核修订：统一 `LAB_JWT_SECRET`（compose 映射容器 `JWT_SECRET`）、节点证书指纹冒号大写格式、QMS P2 `runtimeActor` 六字段 NOT RUN/预期未覆盖、N6 新 DENY 审计断言与节点缓存 NOT RUN、N9 显式「有 Lease 无新 Decision 不执行」子例、字面 ToolGrant NOT RUN、`evidenceDir` 置于 LAB 临时目录、`MARKET_*` 透传默认关闭。LAB 栈、G1、runner、preflight 与 `current-20261225.dump` 恢复仍未执行。唯一已执行的远端步骤是 D4 隔离合成探针，不是本草案授权，也不是 item 182 验证。
- 标签：`lab` / `LAB182` / **not production** / **not admission** / **not M4 PASS** / **not item182 verified**。
- 基线：`origin/feat/eaagp001-ontology-skill`（2026-12-25，PR #168 未合并）；分支 `docs/item182-external-lab-script-draft-20261225`。
- 本草案的 LAB 栈、G1、runner、preflight 与 `current-20261225.dump` 恢复**未**在 10.0.6.185 / 生产执行。D1–D5 单测与 `node --check` 只覆盖本地脚本与文档。对修订后的 `compose.lab182.yml` 重跑 `docker compose config --quiet` 仍 **NOT RUN**（WO-6；留到 05c/04 新冻结或新窗口 Step1/preflight，对仓库里的 compose 重跑并留痕）。详见「NOT RUN」。
- 2026-12-27 离线修复 D6（LAB 仍 **DRAFT / NOT RUN**）：Caddy `client_auth { mode request }` 会打开 strict SNI-Host。控制面、healthz、node-agent `CONTROL_PLANE` 与 runner 一律使用证书 SAN 匹配的 `https://localhost:<port>`。IP 字面 URL 不发送 SNI，Caddy 返回 HTTP 421。宿主端口绑定仍是 loopback `127.0.0.1`，数据库连接 host 仍是 `127.0.0.1`。不关闭 `client_auth`，不加 `strict_sni_host off`，不跳过证书校验。D2 条件 b、D3 nats、D5 mounts 口径不变。05d 重冻结与新窗口不在本次修订内，须等 A/C PASS。旧 evidence 目录与封存哈希不改。
- 2026-12-27 离线修复 D1–D5（LAB 仍 **DRAFT / NOT RUN**）：`lab-pg-restore` 增加 `-d "$PGDATABASE"`；baseline 纳入 `deploy-nats-1` 且 mounts 按集合比较；runner 在完成矩阵出现 FAIL 或其他非 PASS/NOT RUN 裁决时退出码为 1；归档命名以 05c 模板取代历史 04/05/05b 冲突句。离线提交当时未跑 LAB 栈、未跑 G1、未做 pg_restore 测量；该「未测量」是当时时点。其后于 **2026-12-27 10:07:34–10:07:48 CST**，B/ops 在 10.0.6.185 对严格隔离的合成 fixture 实测 **PASS**（`ISOLATED_PROBE_PASS`；`docker compose -p eaagp-pgrestore-test-20261227 --profile restore run --rm --no-deps lab-pg-restore`；`negativeExitNonZero=true`，`restoreExitCode=0`，`restoredRowCount=2`）。证据不入库：`evidence-d1d5-fixes-20261227/REPORT.md` sha256 `47a081cb91ea61f2cd7eaddf17810951abd7a96f43d5650d50d9199ea203c62d`；该目录 `SHA256SUMS.txt` sha256 `798b9aa2b180609cbf8394524e1ef8fef5a60f176192c32f4b013d43b84ed66a`（内容 8/8）；stdout JSON 321 B sha256 `4a17257ee4da6f842e172cc340574c8fe6e1f79f3581d37999ef2d493688b466`；cleanup 残留 0；生产 4 容器未变；无生产写入。**仅隔离合成 fixture，不是生产 dump 恢复，不是 item 182 验证，不是 M4 PASS/准入。** 封存 REPORT 的 §6「未执行」与 §4「两路 regression pending」是实测前或查询当时的历史时点，该文件不改。终局 CI 以 PR #173 最新 head 的 3 checks 为准（见 §7.2）。
- 相关文档：
  - 验收矩阵：[`docs/ops/item182-external-lab-acceptance-matrix-20261225.md`](../../../docs/ops/item182-external-lab-acceptance-matrix-20261225.md)
  - 计划基线：[`docs/ops/item182-external-lab-plan-20261225.md`](../../../docs/ops/item182-external-lab-plan-20261225.md)
  - 归档命名 05c 模板：[`docs/ops/item182-05c-archive-naming-freeze-template-20261227.md`](../../../docs/ops/item182-05c-archive-naming-freeze-template-20261227.md)
  - D4 隔离探针（2026-12-27 隔离合成实测 PASS；不是生产 dump、不是 item 182 验证）：[`docs/ops/item182-d4-isolated-pg-restore-probe-plan-20261227.md`](../../../docs/ops/item182-d4-isolated-pg-restore-probe-plan-20261227.md)
  - D7–D9 离线修复与 node-agent drift 评估：[`docs/ops/item182-d7-d9-fix-and-node-agent-drift-assessment-20261227.md`](../../../docs/ops/item182-d7-d9-fix-and-node-agent-drift-assessment-20261227.md)
  - M4 启动计划：[`docs/ops/m4-kickoff-plan-20261225.md`](../../../docs/ops/m4-kickoff-plan-20261225.md)

## 1. 文件清单

| 文件 | 作用 |
|---|---|
| `compose.lab182.yml` | 独立 compose manifest（project `eaagp-lab182`、独立网络/卷/端口；PG16 + governance `830ec81c` + Caddy；无生产卷/容器/网络） |
| `Caddyfile.lab182` | LAB HTTPS/mTLS 终止与 `X-Client-Cert-Fingerprint` 注入；只反代 `lab-governance:3000` |
| `env.lab182.example` | LAB 环境模板（占位符；生成 LAB-only 临时密码/密钥；无真实凭据/密钥内容；窗口复制为 `.env.lab182`，后者被 `.gitignore` 忽略） |
| `node-agent.config.env.example` | 独立 node-agent 目录 `config.env` 模板（`node.lab.182`、真实 RIT/mTLS、无 legacy token） |
| `preflight-item182.mjs` | fail-closed 预检；只读校验配置/证书/密钥/隔离；写脱敏环境指纹到 evidence 目录；默认只做预检 |
| `run-item182-external-lab.mjs` | 验收矩阵 runner（DRAFT）；默认 preflight-only/NOT RUN；需 `--i-understand-lab-only` **且** `LAB182_CONFIRM=LAB-ONLY-182` 且 preflight 通过才执行；永不调用 ERP 写工具 |
| `baseline-prod-readonly.mjs` | DRAFT/NOT RUN 只读生产基线 + LAB 隔离证明；默认 dry-run（不执行任何 docker/http/DB 命令）；`--capture --phase pre|mid|post` 需 `LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE`；检查生产 4 容器（含 `deploy-nats-1`）；mounts 按归一化集合比较；仅允许 docker ps/inspect/network ls|inspect/volume ls|inspect、固定 SELECT-only psql、loopback HTTP GET |
| `isolated-pg-restore-probe.mjs` | D4 本地 dry-run。不启动容器，默认 `NOT RUN` / `measured=false`。远端脚本 `isolated-pg-restore-remote-probe.sh` 在未设 `LAB182_D4_AC_GO` 时退出 2。2026-12-27 10:07 CST 在 A/C Go 之后对隔离合成 fixture 实测 PASS 一次；不是生产 dump 恢复 |
| `preregister-lab182-node.mjs` | Step 4 受控前置：只在隔离库 `127.0.0.1:15432` / `mfg_governance_lab` upsert `node`、`runtime_instance`、`flt_dsh_resource`。需 `LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG`。不使用 `ENROLLMENT_TOKEN`。node-agent 仅在该命令退出 0 后启动。runner Step 6 再做同一组幂等 upsert |
| `lab182-node-prereg.mjs` | 上述三表 SQL 与门禁的单一实现，runner 与预登记脚本共用 |
| `item182-matrix-assertions.mjs` | 13 项可执行矩阵的离线裁决函数。runner 与单测共用。不连网络、不启动容器 |
| `item182-d1-d5.test.mjs` | D1–D9 单测（退出码、nats、mounts 顺序、compose `-d`、归档文档、localhost 控制面与 strict SNI-Host、redact、P0 契约、13 项裁决、预登记三表）。不启动 LAB 栈、不连生产 |

## 2. Owner 2026-12-25 最终契约（已体现在草案中）

1. **环境**：复用现有基础设施 + 10.0.6.185 上容器级隔离；**不新建**外部 QMS/ERP 系统；**不触碰**生产容器 / 生产 DB / 生产 `node.win.1`。
   - 独立 compose project：`eaagp-lab182`；独立网络 `eaagp-lab182-net`；独立端口：lab-caddy `127.0.0.1:${LAB_CADDY_PORT:-14433}:14433`、lab-postgres `127.0.0.1:${LAB_PG_PORT:-15432}:5432`；**governance 不发布宿主端口**，仅经 lab-caddy HTTPS/mTLS 访问（保留 `X-Client-Cert-Fingerprint` 注入）。
   - 镜像：`deploy-governance:window1-407bc56-20261225` = `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917`（`830ec81c`）；preflight 同时校验 env 记录与 `docker image inspect`。
   - 窗口结束销毁 LAB 栈（compose down -v + 删除临时目录）。
2. **隔离库（method A）**：独立 `postgres:16` 容器，从 `current-20261225.dump`（sha256 `ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10`，已 88 迁移/v82 + policy 20/21/22）恢复；`DATABASE_URL` 仅指向 LAB 容器；拒绝生产 host/db。
3. **QMS**：真实只读复用现有内网 MySQL 只读账号 `eaagp_ro`（仅 SELECT）：governance `QMS_DB_MODE=mysql` + `QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`（只读挂载的 SecretRef 文件）；无明文凭据 env；不打印密钥/密码。
4. **ERP**：真实只读复用现有 Oracle 读路径：`ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`、`ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json`（只读挂载）、Oracle Instant Client thick 目录；只测试只读工具（`erp.query_work_order`、`erp.query_work_order_materials`、`erp.query_inventory_availability`、`eaagp.check_kitting`）。
   - 写路径 fail-closed：`ERP_WRITE_BACKEND=ssh-program`（**绝不** `db-update`），**不提供** `erp-ssh.json` / `ERP_SSH_HOST_KEY_SHA256` / 任何 `ERP_SSH_*`；`erp.update_work_order_status` 不设 allow policy、**脚本永不调用**；只做静态/策略/审计断言（zero external write）。
5. **密钥隔离（critical）**：**绝不**挂载生产 `/opt/eaagp/.runtime/security`；LAB 使用独立临时 secrets 目录（`root:root 0700`；文件 `0600`），**只含 3 个文件**：
   - `qms-mysql.json`（从现有生产 SecretRef 文件复制；`eaagp_ro` SELECT-only）
   - `erp-oracle.json`（从现有生产 SecretRef 文件复制；Oracle 只读）
   - `rit-private.pem`（**新建临时 LAB Ed25519 PKCS8** RIT 签发密钥；与生产 RIT 密钥隔离）
   - **无 `erp-ssh.json`**；**无生产 RIT 密钥**；不复制/不包含任何其他文件。
6. **RIT/mTLS 节点**：新建独立临时 LAB CA、server 证书、node 客户端证书（`CN=node.lab.182`、`clientAuth`、SAN）；独立目录运行 node-agent 进程（`node-agent.mjs` 自动加载自身目录 `config.env`）；**不改**生产 `node.win.1` 配置/密钥。
   - 节点/客户端真实契约：`MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`、`RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`、`RIT_SCOPES=erp.tool.invoke,qms.tool.invoke,mkt.session.read`、`CONTROL_PLANE=https://localhost:<lab-caddy-port>`、`DEPLOYMENT_ENV=lab`、`NODE_ID=node.lab.182`、`QMS_MCP_ENABLED=true`、`ERP_MCP_ENABLED=true`。
   - runner 复用 `node-agent/transport.mjs` + `node-agent/rit.mjs` 获取真实 RIT（真实 mTLS）并调用 MCP。
7. **MCP 端点**：QMS/ERP MCP HTTP 由 LAB governance 自身提供（`/api/v1/integrations/qms/mcp`、`/api/v1/integrations/erp/mcp`，经 lab-caddy HTTPS/mTLS），**不是**外部第三方 MCP。**禁止**把不存在的静态 `QMS_MCP_URL` / `QMS_MCP_TOKEN` / `ERP_MCP_URL` / `ERP_MCP_TOKEN` / `RIT_NODE_URL` / `RIT_NODE_CERT` / `RIT_NODE_KEY` / `RIT_CA` 作为外部后端输入；preflight 发现即 fail-closed。
8. **LAB-only 最小开关**：governance 隔离环境为 `DEPLOYMENT_ENV=lab`、`AUTH_DISABLED=false`、`LEASE_ENFORCEMENT=enforce`、`RUNTIME_IDENTITY_MODE=enforce`、`AUTHZ_PEP_MODE` **unset**、`LAB_JWT_SECRET`（compose 映射容器 `JWT_SECRET`；`.env.lab182` 不直接使用 `JWT_SECRET`）；compose 将已知 `MARKET_*`（`MARKET_LISTING_ENABLED`/`MARKET_GRANT_ENABLED`/`MARKET_APPLICATION_ENABLED`/`MARKET_SUBSCRIPTION_ENABLED`/`MARKET_SUBSCRIPTION_REQUIRED`/`MARKET_SUBSCRIPTION_REQUIRED_TENANTS`）透传到 lab-governance 且默认关闭（`false`/空，治理面 fail-closed；生产保持关闭）；若隔离 LAB 确需最小开关，必须在 `.env.lab182` 设置并在 `LAB_ALLOWED_MARKET_FLAGS` 逐项列出，preflight 校验 allowlist 且要求该 flag 确实接线到 compose（allowlist 有实义）、记录名称，不得继承宿主环境。
9. **ERP 写路径源码默认值与 fail-closed 说明（不改产品代码）**：governance 源码 `erp-ssh-config.ts:40,44` 仍含 `ERP_SSH_DEFAULT_HOST=192.168.1.246` 与默认 `ERP_SSH_DEFAULT_PASSWORD_SECRET=file:/run/secrets/erp-ssh.json`；LAB compose **不提供任何 `ERP_SSH_*`**、secrets 目录**不含 `erp-ssh.json`**、**不提供 `ERP_SSH_HOST_KEY_SHA256`**，因此 `loadErpSshSettings`/`assertErpSshConfiguration` 在建立 SSH 连接前即 fail-closed（`ERP_CONFIG_INVALID` / SecretRef 缺失 / host key 未 pin），无外部写/无 SSH；`erp.update_work_order_status` 无 allow policy 且脚本永不调用。本草案不修改产品代码。

> 与旧计划差异：旧计划中的 `QMS_MCP_URL/QMS_MCP_TOKEN/ERP_MCP_URL/ERP_MCP_TOKEN/RIT_NODE_*` 等错误/不存在的外部输入已全部移除；本草案以 Owner 最终契约为准。

## 2.1 A/C 提前审阅要点逐条映射（msg_824924bff683 + msg_e160004ad9a5 checklist 1–7）

> 来源：A/C 提前审阅要点（`msg_824924bff683`）与 Owner 2026-12-25 决策 + A/C 复核 checklist 1–7（`msg_e160004ad9a5`）。全部覆盖于本目录与 [`docs/ops/item182-external-lab-acceptance-matrix-20261225.md`](../../../docs/ops/item182-external-lab-acceptance-matrix-20261225.md)；仍为 **DRAFT / NOT RUN**。

| A/C 要点 | 覆盖位置 | 状态 |
|---|---|---|
| 1) 隔离证明与基线：操作前后生产只读基线（`830ec81c` / migrations 88 / health 200 / `MARKET_*` absent / `node.win.1` 未动/未注册；docker ps/inspect 脱敏），LAB 容器/网络/端口/卷与生产完全分离 | `baseline-prod-readonly.mjs`（`pre` 基线、`mid` 窗口内分离证明、`post` 关窗后对比+LAB 清理证明；只读白名单+脱敏+`LAB182_BASELINE_CONFIRM` 门）；矩阵 §2.1/§3.0 G1–G3；`preflight-item182.mjs` compose/网络/端口/挂载检查；README §4/§5/§6 | DRAFT / NOT RUN（脚本未执行；仅 `node --check`） |
| 2) 凭据/证书：isolated secrets 仅只读 `qms-mysql.json`、`erp-oracle.json` + 临时 LAB `rit-private.pem`；无生产目录/`erp-ssh.json`/生产私钥；临时独立 LAB CA（非生产 CA）；脱敏不打印；演练后清理/轮换 | compose 仅 `LAB_SECRETS_DIR:/run/secrets:ro` 与 `LAB_CERTS_DIR:/etc/caddy/certs:ro`；`preflight` 校验 3 文件集合/权限/Ed25519/CA `EAAGP LAB 182 CA`/`node.lab.182` clientAuth；`baseline` 校验挂载只读/文件名集合/无 `erp-ssh.json`；README §3/§4.1/§4.2/§6.1 清理/轮换 | DRAFT / NOT RUN |
| 3) env 口径：列 env 变量名（值脱敏）；无静态 `QMS_MCP_TOKEN`/`ERP_MCP_TOKEN`/`RIT_NODE_URL` | 本 README §2.2（变量名清单+显式 ABSENT/UNSET）；`env.lab182.example` / `node-agent.config.env.example` 仅占位符+ABSENT/UNSET 段；`preflight` `envPresence` 直出（值脱敏）与 `FORBIDDEN_ENV_NAMES` fail-closed | DRAFT / NOT RUN；模板 grep 扫描无真实凭据/PEM |
| 4) LAB DB：`current-20261225.dump`（sha `ab3c16b9…`）恢复；migrations 88/v82；计数/orphans/policy 20/21/22；`eaagp_app` 运行角色无 42501（与 item 94 ① 合并考虑，可做前置校验）；lab 内可写、生产后端只读 | `compose` `lab-postgres:16` + `lab-pg-restore`；`preflight` 校验 dump sha、PG16、migrations 88/v82、恢复基线计数（默认 raw 模式精确校验 listing 19/grant 22/session 80/lease 80/manifest 80/task_run 50/policy 5；仅在 Step5 `fixtures-seed` 之后通过进程 env `LAB_FIXTURES_SEEDED=1` 或 `--fixtures-seeded` 显式传入 seeded 模式时，精确校验 listing 19/grant 29/session 87/lease 87/manifest 87/task_run 57/policy 12 并核验 7 组确定性 `wave2-b3-*` fixture 行、6 条 fixture allow policy + 1 条 `qms-tool:qms.search_quality_records` allow policy 与 0 条 `erp.update_work_order_status` policy，无额外/缺失行，且拒绝在 `.env.lab182` 中设置 `LAB_FIXTURES_SEEDED`，模式判定写入脱敏 preflight fingerprint）、4 项 orphans=0、policy 20/21/22、`transaction_read_only=off`、运行角色 SELECT 权限无 42501 预检 + `eaagp_app` 角色记录（`--no-privileges` 不恢复角色时记 observation，不称已验证）；矩阵 §2/§3.0/§3.1 | DRAFT / NOT RUN |
| 5) ERP：`ssh-program` 写路径 fail-closed 负向证据 + 只读查询正向（`erp.query_work_order` 等）；QMS 只读查询正向；真实 HTTP 经 lab governance（真实路由/PDP） | 矩阵 P2/P3/P4/N7；runner 经 lab-caddy HTTPS/mTLS 调 `/api/v1/integrations/qms/mcp`、`/api/v1/integrations/erp/mcp`（真实 route/PDP/RIT）；N7 断言无写 allow policy/无写 PERMIT/无写审计/无 `erp-ssh.json`/无 `ERP_SSH_*`/`sshHostKeyPinned=false`，永不调用写工具 | DRAFT / NOT RUN |
| 6) 用例：QMS/ERP 只读真实 HTTP、Grant revoke/expired/旧 ALLOW 不重放/旧 epoch 409、Lease≠Decision、503 映射（RUN vs B）、跨租户/无权限、Decision/审计/outbox/历史不改写；逐项 PASS/FAIL/NOT RUN；字面 ToolGrant 已剥离 | 矩阵 §3.1 P0–P4、§3.2 N1–N9；`run-item182-external-lab.mjs` 记录 `PASS/FAIL/NOT RUN`（N6 增加旧 epoch 401/403/409、新 `runtime_audit_event` DENY 审计、旧 PERMIT 保留、`task_run` 历史不可变断言，节点缓存旧 ALLOW 重放/旧 epoch 409 注入记 **NOT RUN**；N9 显式「有 Lease 无新 Decision 不执行」子例 + N-2/N-3 lease 故障注入 **NOT RUN**；N8 503 映射故障注入 **NOT RUN**；字面 ToolGrant 按 Owner 剥离记 **NOT RUN**，不伪造）；不改写历史行；`public.tool_grant` 不在范围 | DRAFT / NOT RUN |
| 7) 证据：脱敏请求响应/DB 行/命令/可复现脚本 + A/C 独立复跑/抽查；闭环 + A/C 复核 PASS + Owner/A/C 记录前 item 182 保持 NOT RUN、不关闭不降级；`MARKET_` 关闭、M4 退出 HOLD | 矩阵 §3.3/§4 脱敏规则与标签；runner 写 `results.json`/`report.md`（脱敏、label）；模板/脚本本身可复现；A/C 可复核 diff/脚本、在自有权衡环境或窗口见证复跑/抽查；§6/§7 保留 NOT RUN/HOLD/MARKET 关闭 | DRAFT / NOT RUN；LAB 独立复跑尚未发生。D1–D5 文档复核不把本行改成 PASS |
| 8) 模板要求：后续所有窗口脚本模板补齐「脱敏变量存在性直出」（explicit absent/unset） | `preflight-item182.mjs` summary + fingerprint `envPresence`/`explicitAbsentUnset`；`baseline-prod-readonly.mjs` `[production]` 文本与 JSON `envPresence`/`envFlags`；`env.lab182.example` 与 `node-agent.config.env.example` 的 `EXPLICIT ABSENT/UNSET` 段；runbook 下方 §4.5 | IMPLEMENTED（静态）；脚本未执行 |

## 2.2 env 变量名清单（值脱敏；explicit present/absent(unset)）

> 只列变量名与非敏感 contract 值；所有 secret/口令/私钥值不落文档/日志/证据。`preflight-item182.mjs` 与 `baseline-prod-readonly.mjs` 均直出 `envPresence`（值脱敏）与 `explicitAbsentUnset`。

| 类别 | 变量名（模板/契约） | 期望 |
|---|---|---|
| LAB identity / compose | `COMPOSE_PROJECT_NAME`、`LAB182_LABEL`、`LAB_DEPLOYMENT_ENV`、`LAB_NETWORK`、`LAB_CADDY_PORT`、`LAB_PG_PORT`、`LAB_GOVERNANCE_IMAGE_TAG`、`LAB_GOVERNANCE_IMAGE_ID` | present；`COMPOSE_PROJECT_NAME=eaagp-lab182`、image `830ec81c…` |
| LAB temp paths | `LAB182_RUN_DIR`、`LAB_SECRETS_DIR`、`LAB_CERTS_DIR`、`LAB_EVIDENCE_DIR`、`LAB_NODE_AGENT_DIR`、`LAB_ORACLE_INSTANTCLIENT_DIR`、`LAB_DUMP_PATH`、`LAB_DUMP_SHA256` | present；仅 `/tmp/eaagp-lab182-…`；dump sha `ab3c16b9…` |
| LAB temp secrets (window only) | `LAB_PG_USER`、`LAB_PG_DB_NAME`、`LAB_PG_PASSWORD`、`LAB_JWT_SECRET`、`LAB_RIT_KEY_KID`、`LAB_RIT_KEY_FINGERPRINT` | present；密码/JWT 值 `[REDACTED]`，仅窗口生成；compose 将 `LAB_JWT_SECRET` 映射为容器 `JWT_SECRET`，`.env.lab182` 不直接使用 `JWT_SECRET` |
| Governance flags | `DEPLOYMENT_ENV=lab`、`NODE_ENV=lab`、`AUTH_DISABLED=false`、`LEASE_ENFORCEMENT=enforce`、`RUNTIME_IDENTITY_MODE=enforce`、`RUNTIME_IDENTITY_LEGACY_JWT=deny`、`AUTHZ_PEP_MODE` **ABSENT/UNSET** | present / explicit absent(unset) |
| SecretRef | `QMS_DB_MODE=mysql`、`QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`、`ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`、`ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json`、`ERP_WRITE_BACKEND=ssh-program`、`RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem` | present（值非 secret） |
| ERP read path | `LAB_ERP_DB_CONNECT_STRING`、`LAB_ERP_DB_USER`（窗口填写；值在 evidence 只记录 present/redacted）、`ERP_DB_CLIENT_LIB_DIR=/opt/oracle/instantclient_19_28` | present；连接串/用户值脱敏 |
| Node / mTLS→RIT | `DEPLOYMENT_ENV=lab`、`CONTROL_PLANE=https://localhost:<LAB_CADDY_PORT>`、`NODE_ID=node.lab.182`、`INSTANCE_ID`、`RIT_RESOURCE_ID`、`MTLS_CLIENT_CERT_FILE`、`MTLS_CLIENT_KEY_FILE`、`MTLS_CA_FILE`、`RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`、`RIT_SCOPES=erp.tool.invoke,qms.tool.invoke,mkt.session.read`、`QMS_MCP_ENABLED=true`、`ERP_MCP_ENABLED=true` | present；无 legacy token/URL 覆盖 |
| Explicit ABSENT/UNSET（两处模板+preflight fail-closed） | `AUTHZ_PEP_MODE`、`JWT_SECRET`（LAB env 文件不得直接提供，仅 compose 由 `LAB_JWT_SECRET` 映射）、`MARKET_*`（默认全部；compose 透传默认关闭）、`QMS_MCP_URL`、`QMS_MCP_TOKEN`、`QMS_MCP_TOKEN_FILE`、`ERP_MCP_URL`、`ERP_MCP_TOKEN`、`ERP_MCP_TOKEN_FILE`、`RIT_NODE_URL`、`RIT_NODE_CERT`、`RIT_NODE_KEY`、`RIT_CA`、`QMS_MYSQL_PASSWORD`、`QMS_MYSQL_HOST`、`QMS_MYSQL_PORT`、`QMS_MYSQL_DATABASE`、`ERP_DB_PASSWORD`、`ERP_ALLOW_MOCK_IN_PRODUCTION`、全部 `ERP_SSH_*`、`RUNTIME_IDENTITY_PRIVATE_KEY`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、node 侧 `DSH_MCP_GATEWAY_TOKEN*`、`ENROLLMENT_TOKEN` | explicit absent(unset)；出现即 preflight fail-closed |
| 禁止文件 | `erp-ssh.json`（LAB secrets 目录）、任何生产私钥/`node.win.1` 证书、生产 `.env.prod` | explicit absent；secrets 目录恰 3 文件 |

**模板卫生**：`env.lab182.example` 与 `node-agent.config.env.example` 均仅含 `__…__` 占位符/注释，无真实凭据、无私钥 PEM 块、无生产主机密钥/生产主机名或 IP；本草案已完成静态扫描（见 §8）。

## 2.3 隔离证明：生产只读基线脚本（`baseline-prod-readonly.mjs`，DRAFT / NOT RUN）

- 默认执行（无参数）为 **dry-run/NOT RUN**：不调用任何 docker/http/DB 命令，输出 NOT RUN 说明后退出 0。
- 真实捕获需 **`--capture` + `LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE` + `--phase pre|mid|post` + `--evidence-dir`**（`mid`/`post` 另需 `--baseline .../baseline-pre.json`）。
- 只读白名单：`docker ps`、`docker inspect`、`docker network ls|inspect`、`docker volume ls|inspect`、`docker image inspect`、以及**固定 SELECT-only** `docker exec -i deploy-postgres-1 psql ... -c "SELECT ..."`；任何其他 docker 参数被拒绝。health 检查仅允许 **loopback** URL（默认 `http://127.0.0.1:8080/healthz`），拒绝远端生产主机；不回显/不落盘任何环境变量值中的 secret。
- `pre`：核对生产 `deploy-governance-1` 镜像 `sha256:830ec81c…3917`、running/restart 0、`schema_migrations=88` 末项 v82、policy 20/21/22=3、health 200、`MARKET_*` absent、`AUTHZ_PEP_MODE` absent/unset、`AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`、`node.win.1`（epoch=2/enrolled/status 存在）、`node.lab.182` 在生产 `node` 表 **0 行**；并输出生产 `envPresence`（显式 present/absent(unset)，secret 值 `[REDACTED]`）。写入 `baseline-pre.json` + `baseline-pre.txt`。
- `mid`：在 `pre` 基础上验证 LAB 隔离：LAB 容器仅 `eaagp-lab182-postgres`/`-governance`/`-caddy`；LAB 网络 `eaagp-lab182-net` 与卷 `eaagp-lab182-*` 独立；LAB 宿主端口仅 loopback 且不占用生产端口（4433/8080/5432/3000）且不重叠；governance 不发布宿主端口；LAB 容器不在生产网络、生产容器不在 LAB 网络；挂载无重叠且不含生产目录/`erp-ssh.json`/`node.win.1`；`/run/secrets:ro` 仅 3 个 LAB 临时文件（`erp-ssh.json` absent）；`/etc/caddy/certs:ro` 恰 5 个 LAB 证书；LAB node 证书指纹为冒号大写 `XX:XX:…` 格式（与 governance 匹配逻辑/preflight/runner 一致）。写入 `baseline-mid.json`。
- `post`：验证生产基线相对 `pre` 未变（容器/镜像/启动时间/重启数、migrations、policy、flags、health、`node.win.1`、`node.lab.182` 0 行）且所有 `eaagp-lab182` 容器/网络/卷均已销毁（teardown 证明）。写入 `baseline-post.json`。
- 本草案阶段 **NOT RUN**；仅在 Owner 批准窗口由 B/ops 在宿主（如 10.0.6.185）以只读 Docker 权限运行；A/C 见证/复核输出。

## 3. 临时目录与 secrets 布局（窗口创建，不入库）

```text
$LAB182_RUN_DIR/                         # root:root 0700
├── secrets/                             # root:root 0700；仅 3 个文件；挂载到 lab-governance:/run/secrets:ro
│   ├── qms-mysql.json                   # 0600 root:root；复制自现有 QMS SecretRef（eaagp_ro 只读）
│   ├── erp-oracle.json                  # 0600 root:root；复制自现有 Oracle SecretRef（只读）
│   └── rit-private.pem                  # 0600 root:root；窗口新生成 Ed25519 PKCS8（非生产 RIT key）
│   # 不得出现 erp-ssh.json、ragflow.json、node.win.1.*、生产 key 等
├── certs/                               # root:root 0700；仅 5 个文件；挂载到 lab-caddy:/etc/caddy/certs:ro
│   ├── ca.pem                           # CN=EAAGP LAB 182 CA / O=EAAGP-LAB-182
│   ├── server.pem / server.key          # CN=lab-caddy.lab182 / O=EAAGP-LAB-182；SAN DNS:localhost,IP:127.0.0.1,DNS:lab-caddy
│   └── node.lab.182.pem / node.lab.182.key  # CN=node.lab.182 / O=EAAGP-LAB-182；EKU clientAuth；SAN DNS:node.lab.182
├── node-agent/                          # 独立副本：node-agent/* + config.env + artifacts（非生产 node 目录）
├── bundles/                             # DSH bundle 副本（node-agent DSH_BUNDLE_ROOT=../bundles）
├── instantclient/                       # 从只读主机路径复制到 LAB 临时目录的 Oracle Instant Client
├── current-20261225.dump                # 从 R4-CURRENT-20261225 复制；sha256 必须为 ab3c16b9...ed10
└── evidence/                            # 脱敏 baseline-pre/mid/post.json|txt / preflight fingerprint / results.json / report.md
                                         # 必须位于 LAB182 临时目录且不在仓库内；preflight/runner/baseline 均校验
```

- **绝不**将 `/opt/eaagp/.runtime/security` 挂载到任何 LAB 容器；只把其中两个 JSON 文件**复制**到 `$LAB_SECRETS_DIR`（`install -m 600`），不复制 `erp-ssh.json`、不复制生产 `rit` key。
- 入库模板 `env.lab182.example` 与 `node-agent.config.env.example` 只含占位符；窗口生成的实际 `.env.lab182`、`node-agent/config.env` 与临时值**不入库、不打印**（`.env.*` 已被 `.gitignore` 忽略）。
- **evidenceDir 防误提交**：runner 默认写入系统临时目录 `eaagp-lab182-evidence-*`（不再默认写仓库内）；preflight/runner/baseline 均拒绝非 LAB182 临时目录或在仓库内的 `evidenceDir`；`.gitignore` 同时忽略 `.tasks/in-progress/ITEM-182-EXTERNAL-LAB/evidence/` 作为防误提交兜底。
- **ERP 写路径源码默认值**：见 §2 第 9 条（`ERP_SSH_DEFAULT_HOST=192.168.1.246` / 默认 `file:/run/secrets/erp-ssh.json` 仍在产品代码中，但 LAB 无 `ERP_SSH_*`/无 `erp-ssh.json`/无 host key pin → 写路径连接前 fail-closed，不改产品代码）。

## 4. 窗口前准备（仅 Owner 批准后；以下命令为未来执行参考，本任务未运行）

设 `LAB182_RUN_DIR=/tmp/eaagp-lab182-<window-id>`；先 `cp env.lab182.example .env.lab182`（`.env.lab182` 不入库），再在 `repo/.tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182` 填写非密钥配置/占位符。

### 4.1 创建目录与临时 secrets（root）

```bash
install -d -m 700 -o root -g root "$LAB182_RUN_DIR" "$LAB182_RUN_DIR/secrets" "$LAB182_RUN_DIR/certs" "$LAB182_RUN_DIR/evidence"
install -d -m 700 -o root -g root "$LAB182_RUN_DIR/node-agent" "$LAB182_RUN_DIR/bundles" "$LAB182_RUN_DIR/instantclient"
# 只复制两个 JSON SecretRef 文件（不复制 erp-ssh.json；不挂载生产目录）：
install -m 600 -o root -g root "$SRC_QMS_MYSQL_JSON" "$LAB182_RUN_DIR/secrets/qms-mysql.json"
install -m 600 -o root -g root "$SRC_ERP_ORACLE_JSON" "$LAB182_RUN_DIR/secrets/erp-oracle.json"
# 生成新的临时 LAB Ed25519 RIT 签发密钥（绝不使用生产 RIT key）：
openssl genpkey -algorithm Ed25519 -out "$LAB182_RUN_DIR/secrets/rit-private.pem"
chmod 600 "$LAB182_RUN_DIR/secrets/rit-private.pem"
# 校验 secrets 目录恰好 3 个文件、权限 0700/0600：
find "$LAB182_RUN_DIR/secrets" -maxdepth 1 -printf '%f %m %u:%g\n' | sort
```

由临时 `rit-private.pem` 导出公开身份（只记录公开指纹，不记录私钥）：

```bash
node -e '
const {createPrivateKey,createPublicKey,createHash}=require("node:crypto");
const {readFileSync}=require("node:fs");
const k=createPrivateKey(readFileSync(process.argv[1],"utf8"));
const d=createPublicKey(k).export({type:"spki",format:"der"});
const fp=createHash("sha256").update(d).digest("hex");
console.log("LAB_RIT_KEY_KID=rit_"+fp.slice(0,16));
console.log("LAB_RIT_KEY_FINGERPRINT="+fp);
' "$LAB182_RUN_DIR/secrets/rit-private.pem"
```

### 4.2 生成独立 LAB CA / server / node 证书

```bash
cd "$LAB182_RUN_DIR/certs"
# CA
openssl genrsa -out ca.key 2048 && chmod 600 ca.key
openssl req -x509 -new -nodes -key ca.key -sha256 -days 3 \
  -subj "/CN=EAAGP LAB 182 CA/O=EAAGP-LAB-182" -out ca.pem
# server cert (lab-caddy)
openssl genrsa -out server.key 2048 && chmod 600 server.key
openssl req -new -key server.key -subj "/CN=lab-caddy.lab182/O=EAAGP-LAB-182" -out server.csr
cat > server.ext <<'EOF'
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,DNS:lab-caddy,IP:127.0.0.1
EOF
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 3 -sha256 -extfile server.ext -out server.pem
# node client cert (node.lab.182)
openssl genrsa -out node.lab.182.key 2048 && chmod 600 node.lab.182.key
openssl req -new -key node.lab.182.key -subj "/CN=node.lab.182/O=EAAGP-LAB-182" -out node.lab.182.csr
cat > node.lab.182.ext <<'EOF'
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=clientAuth
subjectAltName=DNS:node.lab.182
EOF
openssl x509 -req -in node.lab.182.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 3 -sha256 -extfile node.lab.182.ext -out node.lab.182.pem
openssl verify -CAfile ca.pem server.pem node.lab.182.pem
# 清理 csr/ext/ca.key/srl，使 certs 目录只保留 preflight 期望的 5 个文件；
# ca.key 另行安全保管或窗口结束删除（不放入 certs 目录）。
mkdir -p "$LAB182_RUN_DIR/ca-backup" && mv ca.key ca.srl server.csr server.ext node.lab.182.csr node.lab.182.ext "$LAB182_RUN_DIR/ca-backup/"
```

### 4.3 复制 dump 与 Instant Client 到 LAB 临时目录

```bash
install -m 600 -o root -g root "$SRC_CURRENT_DUMP" "$LAB182_RUN_DIR/current-20261225.dump"
sha256sum "$LAB182_RUN_DIR/current-20261225.dump"   # 期望 ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10
cp -a "$SRC_ORACLE_INSTANTCLIENT_DIR"/. "$LAB182_RUN_DIR/instantclient/"
```

### 4.4 准备独立 node-agent 目录

```bash
cp -a node-agent/. "$LAB182_RUN_DIR/node-agent/"
cp -a bundles/. "$LAB182_RUN_DIR/bundles/"
# 按 node-agent.config.env.example 生成 $LAB182_RUN_DIR/node-agent/config.env（UTF-8 无 BOM）
# 填入实际 __WINDOW_ID__ / __LAB_CADDY_PORT__；不写 legacy token、不写 ENROLLMENT_TOKEN。
chmod 600 "$LAB182_RUN_DIR/node-agent/config.env"
```

- `node-agent.mjs` 会自动加载自身目录的 `config.env`；`CONTROL_PLANE=https://localhost:<LAB_CADDY_PORT>`。
- `node.lab.182` 必须在 node-agent 启动前，由 Step 4 受控脚本写入隔离库（见 §5）。指纹统一为冒号分隔大写 `XX:XX:…`，与 `governance/src/tls.ts` 的 `X-Client-Cert-Fingerprint` 归一化及 `node WHERE certificate_fingerprint=$1` 匹配逻辑一致。不消费生产 enrollment token、不改生产 `node.win.1`。`ENROLLMENT_TOKEN` 故意不配置。runner 在 Step 6 对同一三行做幂等 upsert，不再作为第一次预登记。
- 该进程只从 LAB 目录运行；**不得**修改/重启生产节点或复制生产节点密钥/配置。

### 4.5 窗口前生产只读基线（B/ops 在宿主执行；DRAFT 未运行）

> 必须由 Owner 批准窗口并在宿主（如 10.0.6.185）以只读 Docker 权限运行；默认无参数为 dry-run/NOT RUN，不执行任何命令。**本任务未执行**。

```bash
# 默认 dry-run（无副作用；输出 NOT RUN）
node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs

# 窗口前基线（LAB 栈尚未启动）：
LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE \
  node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs \
  --capture --phase pre \
  --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
  --evidence-dir "$LAB182_RUN_DIR/evidence"
```

- 任何 preflight/基线检查失败 → **No-Go**，不开 LAB 窗口。
- `baseline-prod-readonly.mjs` 只做只读检查并输出脱敏 `envPresence`（`MARKET_*`/`AUTHZ_PEP_MODE`/静态 token 等 explicit absent/unset）；**不**改生产、不读取/打印 secret 值。

## 5. 窗口执行步骤（Owner 批准 + A/C 见证；本任务未执行）

0. 运行 §4.5 `baseline-prod-readonly.mjs --capture --phase pre` 并保存 `evidence/baseline-pre.json|txt`；核对生产 `830ec81c`/migrations 88/health 200/`MARKET_*` absent/`node.win.1` epoch=2/`node.lab.182` 不在生产库；同时核对 `deploy-nats-1` 镜像 `sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f`、tag `nats:2.10`、StartedAt `2026-11-24T07:55:08.264819863Z`、RestartCount 0、status running；任一不符 → No-Go。
1. 核对 `.env.lab182`、临时目录、2 个复制的 SecretRef、临时 `rit-private.pem`、LAB 证书、dump sha、Instant Client；确认无生产路径/密钥。
2. 启动隔离 PG16 并恢复 dump（method A）：
   ```bash
   cd .tasks/in-progress/ITEM-182-EXTERNAL-LAB
   docker compose -p eaagp-lab182 -f compose.lab182.yml --env-file .env.lab182 up -d lab-postgres
   docker compose -p eaagp-lab182 --profile restore -f compose.lab182.yml --env-file .env.lab182 run --rm lab-pg-restore
   ```
   `lab-pg-restore` 在容器内执行 `pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" /backup/current-20261225.dump`。数据库名来自 libpq `PGDATABASE`，口令只在 `PGPASSWORD`，不写入口令值。记录 restore exit 0 / 耗时；核对 `schema_migrations=88`、末项 v82、policy 20/21/22、表计数基线（listing 19/grant 22/session 80/lease 80/manifest 80/task_run 50/policy 5）、4 项 orphans=0、`transaction_read_only=off`；由 preflight 一并校验（与 `docs/ops/r4-current-restore-20261225.md` 对照）；同时记录 `eaagp_app` 角色预检 observation（`--no-privileges` 不恢复角色/LAB 运行角色为 `mfg`，不称已验证）。D4 探针已在隔离合成 fixture 上实测 PASS（见文首与 D4 方案）；该结果不是 `current-20261225.dump` 恢复，也不是本步骤的 PASS。窗口里对生产 dump 的恢复在留下 exit、计数与 orphans 之前保持 NOT RUN。不得把 `docker compose config` 或合成探针写成生产 dump 的 pg_restore PASS。
3. 启动隔离 governance + lab-caddy：
   ```bash
   docker compose -p eaagp-lab182 -f compose.lab182.yml --env-file .env.lab182 up -d lab-governance lab-caddy
   curl --cacert "$LAB182_RUN_DIR/certs/ca.pem" https://localhost:14433/healthz   # 期望 200
   ```
   - 核对运行镜像 ID 为 `sha256:830ec81c...`；`DEPLOYMENT_ENV=lab`；`AUTH_DISABLED=false`；`LEASE_ENFORCEMENT=enforce`；`RUNTIME_IDENTITY_MODE=enforce`；`AUTHZ_PEP_MODE` 未设置；无 `ERP_SSH_*`/明文凭据 env。
   - 运行 `baseline-prod-readonly.mjs --capture --phase mid --baseline "$LAB182_RUN_DIR/evidence/baseline-pre.json" --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 --evidence-dir "$LAB182_RUN_DIR/evidence"`，证明 LAB 容器/网络/端口/卷/挂载与生产完全分离、secrets 仅 3 文件只读、`erp-ssh.json` absent、LAB 证书目录只读且 node 证书指纹为冒号大写格式；失败 → 停止/No-Go。
4. 受控预登记，然后才启动独立 node-agent。预登记失败则停，不启动 node-agent，也不再依赖一次性手工 SQL。
   ```bash
   LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG \
     node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preregister-lab182-node.mjs \
     --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
     --evidence-dir "$LAB182_RUN_DIR/evidence"
   ```
   期望退出码 0，并在 `$LAB182_RUN_DIR/evidence/node-prereg.json` 看到 `node` / `runtime_instance` / `flt_dsh_resource`、`baselineCountsUnchanged: true`、`enrollmentTokenUsed: false`。只连 `127.0.0.1:15432` 的 `mfg_governance_lab`。不打印数据库口令。policy 与 listing/grant/session/lease/manifest/task_run 计数不变。失败即 fail-closed。
   ```bash
   cd "$LAB182_RUN_DIR/node-agent" && node node-agent.mjs
   ```
   观察日志出现 LAB mTLS 已登记节点恢复 / RIT ready（不含 token）；不要改生产节点。
5. 运行 fail-closed 预检（写脱敏 fingerprint 到 `$LAB182_RUN_DIR/evidence`）：
   ```bash
   node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs \
     --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
     --evidence-dir "$LAB182_RUN_DIR/evidence"
    ```
   任一检查失败 → 停止（No-Go），修复/回滚，不执行矩阵；summary/fingerprint 直出 `envPresence` 与 `explicitAbsentUnset`（值脱敏）。
   - preflight 校验 `--evidence-dir` 必须位于 LAB182 临时目录且不在仓库内；否则 fail-closed 且不写 fingerprint。
6. A/C 见证下运行验收矩阵（需显式确认）：
   ```bash
   LAB182_CONFIRM=LAB-ONLY-182 node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/run-item182-external-lab.mjs \
     --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
     --evidence-dir "$LAB182_RUN_DIR/evidence" \
     --i-understand-lab-only
   ```
   - 未带 `--i-understand-lab-only` 或未设 `LAB182_CONFIRM=LAB-ONLY-182` → 仅 preflight-only/dry-run，`runStatus=NOT RUN`（不是矩阵 PASS）。preflight 通过时退出码 0，否则 1。缺确认短语退出码 2。
   - 矩阵完成：至少一条 `PASS` 且每条裁决都是 `PASS` 或显式 `NOT RUN` 时退出码 0，`runStatus=EXECUTED_LAB_ONLY`。任一 `FAIL`、`ABORTED` 或其他裁决退出码 1，`runStatus=EXECUTED_LAB_ONLY_FAIL`。显式 `NOT RUN` 保持 NOT RUN，不改写成 PASS。只有 NOT RUN、没有 PASS 时退出码 1。异常中止 `runStatus=ABORTED` 退出码 1。退出码 0 仍不是 item 182 已验证。
   - 矩阵 ID 与字段见验收矩阵文档；结果写 `$LAB182_RUN_DIR/evidence/results.json` + `report.md`（脱敏）。
   - **禁止**调用 `erp.update_work_order_status`；脚本只断言无 allow policy / 无写审计 / 写后端 fail-closed。
   - runner 默认 `evidenceDir` 为系统临时目录 `eaagp-lab182-evidence-*`（不在仓库内）；显式 `--evidence-dir "$LAB182_RUN_DIR/evidence"` 时必须为 LAB182 临时目录，否则拒绝执行。
   - **QMS P2 `runtimeActor` 六字段**：保留镜像 `830ec81c` 时该镜像早于 PR #170（`838c778`），P2 六字段记录为独立 **NOT RUN/预期未覆盖** 子结果（`P2-qms-runtimeActor-six-fields`），不得当作 PASS；如需验证需新构建镜像（见 §7 确认项）。ERP 读门 runtimeActor 六字段在 830ec81c 中存在并由 P3 断言；ERP 写门 runtimeActor（PR #172）不在镜像且写工具永不调用 → NOT RUN。
7. A/C 复核证据、记录时间线、NOT RUN 列表与偏差；A/C 独立复跑/抽查（脚本 diff、`node --check`、`docker compose config --quiet`、脱敏结果与 DB 行抽查；如需独立 LAB 复跑须另行隔离且不碰生产）；证据归档由 Owner/A-C 指定（仓外/脱敏）。
8. 关窗后按 §6 拆除：先 `compose down -v --remove-orphans` 并核对 `eaagp-lab182` 容器/网络/卷为空，**在删除 `$LAB182_RUN_DIR` 之前**运行 `baseline-prod-readonly.mjs --capture --phase post --baseline "$LAB182_RUN_DIR/evidence/baseline-pre.json" --evidence-dir "$LAB182_RUN_DIR/evidence"`，证明生产基线未变且 LAB 资源全部销毁（`baseline-post.json|txt`）；归档脱敏证据后再删除 `$LAB182_RUN_DIR`。

## 6. 清理/拆除/回滚

### 6.1 正常拆除（窗口结束必做）

```bash
# 先停止独立 node-agent 进程（其终端/pid；不要触碰生产节点任务）
docker compose -p eaagp-lab182 -f .tasks/in-progress/ITEM-182-EXTERNAL-LAB/compose.lab182.yml --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 down -v --remove-orphans
docker ps -a --filter 'name=eaagp-lab182'      # 期望空
docker network ls --filter 'name=eaagp-lab182' # 期望空
docker volume ls --filter 'name=eaagp-lab182'  # 期望空
# 在删除 $LAB182_RUN_DIR 之前运行 post 基线（写 $LAB182_RUN_DIR/evidence/baseline-post.json|txt）：
LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE \
  node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs \
  --capture --phase post --baseline "$LAB182_RUN_DIR/evidence/baseline-pre.json" \
  --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
  --evidence-dir "$LAB182_RUN_DIR/evidence"
# 核对目标路径确为 LAB 临时目录后再删除（绝不对生产路径/计算路径执行 rm -rf）：
realpath "$LAB182_RUN_DIR"                     # 确认在 /tmp/eaagp-lab182-... 下
rm -rf -- "$LAB182_RUN_DIR"
```

- 销毁内容：LAB 容器（含恢复的隔离 PG 卷）、LAB 网络、LAB 卷、临时 secrets、LAB CA/证书、临时 RIT key、node-agent/bundles/instantclient 副本、dump 副本、临时证据（先归档后删除）。
- 生产容器/DB/网络/卷/`node.win.1` 自始至终不被脚本触碰；关窗后由 `baseline-prod-readonly.mjs --phase post`（见 §5 第 8 步）与 Owner/A-C 只读核对生产未变。
- 临时 LAB JWT/PG 密码、临时 RIT key、LAB CA key 全部使用一次窗口后销毁；不得带回生产。

### 6.2 失败/异常回滚

- 任何预检失败、矩阵失败或外部依赖异常：**立即停止**，不向前硬修，不切生产；执行 §6.1 拆除 LAB 栈并删除临时目录；记录失败证据与 NOT RUN/FAIL。
- 若发现/怀疑误触生产（禁止项）：立即停止全部后续动作，保留日志（脱敏），按 Owner/escalation 处理；不自行清理/修改生产。
- 不需要生产回滚（LAB 无生产变更）；回滚即销毁 LAB 栈与临时材料。item 182 在真实外部 LAB + A/C 复核 + Owner/A-C 记录前保持 **NOT RUN/残余**；不得宣称 M4 PASS、准入转正或 item 182 已验证。

## 7. 已知假设 / 窗口前 Owner/A/C 确认项（未确认前不得写成已授权/已通过）

1. **`client_auth mode request`**：沿用生产 `Caddyfile.4433`（`request` + `trust_pool`），以便人类 admin JWT 走 HTTPS 时不携带客户端证书；节点 mTLS 路径仍由全局身份门强制校验节点证书。该配置会启用 strict SNI-Host，所以 healthz、`CONTROL_PLANE` 与 runner 必须使用 `https://localhost:<LAB_CADDY_PORT>`（SAN `DNS:localhost`；容器内名字 `lab-caddy` 仅当该名字可解析且证书 SAN 含它）。不要改成 IP 字面 URL，不要加 `strict_sni_host off`，不要跳过证书校验。若 A/C 要求 `require`，需为人类调用单独监听/路径方案（保留为窗口前确认项）。
2. **端口边界（governance 不发布宿主端口；caddy + pg loopback）**：当前设计 lab-caddy `127.0.0.1:14433` 与 lab-postgres `127.0.0.1:15432` 均仅 loopback 发布，governance 不发布宿主端口，runner 的 admin/node/MCP 调用都经 lab-caddy HTTPS（CA 校验；节点调用带客户端证书 + RIT）。任务措辞「仅 lab-caddy 127.0.0.1:14433」与当前 caddy+pg loopback 设计存在边界差异 → **Owner/A-C 窗口前确认**是否接受 lab-postgres loopback 发布（如不接受须改 compose/preflight/矩阵后重审）。
3. **Oracle Instant Client / 10.0.6.185 资源**：按「无生产卷」约束复制到 `$LAB182_RUN_DIR/instantclient` 再只读挂载到容器 `/opt/oracle/instantclient_19_28`；非直接挂载 `/opt/oracle`。**Owner 窗口前核对 10.0.6.185 磁盘/内存/Instant Client 架构（x86_64 与 `libclntsh.so`）/`openssl`/Docker/Compose/只读 Docker 权限**，并确认 `erp-oracle.json` 只读账号边界（Oracle 只读账号/权限、不可写）。
4. **node 预登记**：Step 4 在 node-agent 之前运行 `preregister-lab182-node.mjs`（`LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG`），只 upsert 隔离库三表。指纹为冒号分隔大写 `XX:XX:…`。无 enrollment token、无生产节点。runner Step 6 重复同一 upsert，幂等。生产 `node.win.1` 行仅作为隔离 dump 历史数据存在于只读副本中，不被 LAB 使用或修改。runner/preflight/baseline 均校验指纹格式。
5. **QMS 工具资产**：runner 从隔离恢复库发现 `tool.qms.search_quality_records` 可消费版本（FROZEN/EVALUATED/APPROVED/PUBLISHED）并以其 digest 构造 LAB SessionManifest TOOL Entry；若恢复库无可用版本则 fail-closed 中止（不伪造工具）。若 A/C 要求仓库固定 pin，可在 `.env.lab182` 设 `QMS_TOOL_VERSION_ID`。
6. **样本**：`LAB_QMS_SAMPLE_PRODUCT_NO`（要求真实只读 MySQL 返回 ≥1 行才 PASS）与 `LAB_ERP_SAMPLE_WORK_ORDER`、`LAB_ERP_SAMPLE_MATERIAL_CODE` 均为 preflight 必填非占位符（runner 无 `LAB182-MAT-01` 缺省回落），由 ops 在窗口提供无害只读样本；P4 另用不存在工单验证 `ERP_NOT_FOUND`。
7. **`MARKET_*`**：compose 将已知 `MARKET_*` 透传且默认关闭（`false`/空）；若 LAB 窗口确需最小开关，须在 Owner/A-C 同意后写入 `.env.lab182` 并在 `LAB_ALLOWED_MARKET_FLAGS` 登记；preflight 校验 allowlist 且要求出现的 flag 确实接线到 compose、记录名称；生产保持关闭。
8. **runtimeActor / 镜像选择（830ec81c vs 新构建）**：Owner 决定保留镜像 `830ec81c`（源码 `407bc56`）时，该镜像早于 PR #170（`838c778`，`fix/qms-tool-decision-runtime-actor-20261225`）与 PR #172（`bbc2ba6`，`fix/erp-write-decision-runtime-actor-20261225`）：QMS P2 `runtimeActor` 六字段 **NOT RUN/预期未覆盖**（runner 独立子结果，不得写 PASS）；ERP 写门六字段 **NOT RUN**（写工具永不调用）；ERP 读门 runtimeActor 在 830ec81c 中已存在并由 P3 断言。**如需验证 QMS 六字段/写门六字段，须新构建含 #170（及 #172）的镜像并更新镜像 ID/预检/矩阵/runner；列入 Owner/A/C 窗口前确认项。**
9. **字面 ToolGrant**：`public.tool_grant`/ADR-0010 已按 Owner 剥离（`docs/ops/handover-20261225.md:27,45`；ACX-B-M3 记 NOT RUN），本轮 **NOT RUN**，不重新纳入；列入 Owner/A/C 窗口前再确认项。
10. **表名**：任务文字中的 `outbox_event` 实际表名为 `outbox_events`（迁移/代码一致）；脚本按真实表名查询。
11. **node-agent 任务执行**：`run` 脚本验证真实 RIT/mTLS 与 MCP 工具门；完整 DSH 任务（`DSH_CLI`）执行不在本次草案矩阵内（除非窗口另行配置并扩展）。
12. **MCP 调用传输**：RIT 签发直接复用 `node-agent/transport.mjs` 的 `transportRequest`（10s 控制面超时）；由于首次 Oracle thick 连接池建立可能超过 10s，runner 对 MCP 调用复用同一 `nodeMtlsOptions`（证书/私钥/CA 完全一致）并以 90s 超时发起 HTTPS 请求（不改变 mTLS/证书/RIT 契约）。若 A/C 要求全部调用严格走 `transportRequest`，可在预热 Oracle 池后统一切换。
13. **`eaagp_app` / item 94 ①**：`pg_restore --no-owner --no-privileges` 不恢复 cluster 级 `eaagp_app` 角色与 ACL；LAB governance 以 `LAB_PG_USER=mfg`（owner）连接，preflight 校验运行角色对核心表 SELECT 无 42501（`has_table_privilege`）并记录 `eaagp_app` 角色 observation（不存在时记 NOT APPLICABLE，不称已验证）。若 A/C 要求 LAB runtime 切换 `eaagp_app`，须在窗口前合并授权迁移并单列验证。
14. **ERP SSH 源码默认值**：`erp-ssh-config.ts:40,44` 的 `ERP_SSH_DEFAULT_HOST=192.168.1.246` / 默认 `file:/run/secrets/erp-ssh.json` 仍在产品代码；LAB 不提供 `ERP_SSH_*`/`erp-ssh.json`/host key pin → 写路径连接前 fail-closed（`ERP_CONFIG_INVALID`/SecretRef 缺失），不改产品代码。

## 7.1 归档命名（D1；取代历史 04/05/05b 冲突，不改历史文件）

每个窗口单独使用 `evidence-YYYYMMDD/`。不要把新的 PASS 写到 `06-g1-baseline-pre-*`，也不要覆盖 `06-g1-baseline-pre-FAIL-20261226.*` 或任何旧日期目录。G3 归档名为 `10-baseline-post-YYYYMMDD.*`。清理不用 `rm -rf /tmp/eaagp-lab182*`。完整规则见 [`docs/ops/item182-05c-archive-naming-freeze-template-20261227.md`](../../../docs/ops/item182-05c-archive-naming-freeze-template-20261227.md)。`evidence-20261226/` 与 `evidence-20261227/` 保持不动。

## 7.2 本地单测（不是窗口执行）

```bash
node --test .tasks/in-progress/ITEM-182-EXTERNAL-LAB/item182-d1-d5.test.mjs
node --check .tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs
node --check .tasks/in-progress/ITEM-182-EXTERNAL-LAB/run-item182-external-lab.mjs
node --check .tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-probe.mjs
node --check .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preregister-lab182-node.mjs
node --check .tasks/in-progress/ITEM-182-EXTERNAL-LAB/lab182-node-prereg.mjs
node --check .tasks/in-progress/ITEM-182-EXTERNAL-LAB/item182-matrix-assertions.mjs
```

D7–D9 是离线修复：`redact()` 保留 `authorizationDecisions` 结构；P0 按镜像 `830ec81c` 的懒初始化状态契约断言；Step 4 预登记提前到 node-agent 之前。不是窗口执行，不换镜像，不把 NOT RUN 项改成 PASS。说明见 [`docs/ops/item182-d7-d9-fix-and-node-agent-drift-assessment-20261227.md`](../../../docs/ops/item182-d7-d9-fix-and-node-agent-drift-assessment-20261227.md)。

governance CI 通过 `governance/test/item182-d1-d5.test.mjs` 引入同一套单测。单测不连接 Docker、不读生产。

上一 head `16cc5d1a8e1f11aa0d44b24b7e4205f33bc610bb` 的检查已结束且 3 项全绿：`governance-node24` 是 pull_request workflow `regression` 的 run `52041532177` / job `160911139875`（Node 24，不含 item182 单测）；pull_request `regression` 是同一 run 的 job `160911139646`（Node 22，item182 7/7，日志 `ok 749–755`）；push `regression` 是 run `52041527353` / job `160911123503`（item182 7/7，日志 `ok 748–754`）。封存 `evidence-d1d5-fixes-20261227/REPORT.md` §4 里「两路 regression pending」是该 head 推送后的查询快照，文件不改。本段文档同步之后，终局 CI 以 PR #173 上这个新 head 的 3 checks 为准，run/job id 记在 PR body；`governance-node24` 仍然不含 item182 单测。

## 8. 本草案 NOT RUN（如实声明）

- 未对生产做 SSH 写、生产 DB 写、生产密钥/证书读取或真实 QMS/ERP 调用；`baseline-prod-readonly.mjs` 未执行（无 docker/http/DB 调用）。2026-12-27 10:07:34–10:07:48 CST 的 D4 探针是在 10.0.6.185 上的唯一远端步骤：只创建并删除隔离合成项目 `eaagp-pgrestore-test-20261227`，生产 4 容器未变，无生产写入。
- 未恢复 `current-20261225.dump`；未创建 `eaagp-lab182` 容器、网络或卷；未生成真实 LAB 证书/密钥/临时 secrets；未写入生产数据库或外部系统。D4 探针曾短时创建并已删除自己的合成 postgres 容器、网络与卷。
- `preflight-item182.mjs`、`run-item182-external-lab.mjs`、`baseline-prod-readonly.mjs` **均未对 LAB/生产执行**。已跑 D1–D5 单测与 `node --check`。对修订后 compose 的 `docker compose config --quiet` 仍 **NOT RUN**（WO-6）。隔离合成 `pg_restore` 已实测 PASS，边界与哈希见文首；该 PASS 不是生产 dump 恢复。模板占位符/静态敏感扫描与 `git diff --check` 仍适用。
- 未调用（将来也禁止调用）`erp.update_work_order_status`；无任何外部写。
- 未合并 PR；未修改产品代码/迁移/生产配置；未提交任何真实 secret（模板仅占位符；无 PEM/主机密钥/真实凭据）。
- 验收矩阵全部条目仍逐条 **NOT RUN**，不因 D4 合成探针或退出码 0 改写。QMS P2 `runtimeActor` 六字段（830ec81c 早于 #170）、ERP 写门 runtimeActor（#172 不在镜像且写工具永不调用）、字面 ToolGrant、N8 503 映射故障注入、N9 N-2/N-3 lease 故障注入、N6 节点缓存旧 ALLOW 重放与 N6b 旧 epoch Decision 409 故障注入、生产/MARKET/外部 LAB/真实 QMS/ERP/RIT、teardown 演练、A/C 对 LAB 的独立复跑、Owner 窗口与 Owner/A-C 窗口前确认项均 **NOT RUN**（不以源码映射代替 PASS）。窗口报告必须原样列出 NOT RUN 与缺口；FAIL 或 NOT RUN 不因 exit 0 视为 PASS（Owner 条件 b）。不得把矩阵写成全 PASS，不得称 item 182 已验证、M4 PASS 或准入。
