# 波次2 B-2 离线交付（item 228；NOT RUN）

本文件是 B-2 宿主机构建之前的离线交付说明。它不授权 ssh、镜像构建、容器启动、生产写入或 `node.win.1`。B-2 宿主机操作仍未开始。候选基线是 `38abbeef17d6b88427234990a0e54659a308c911`。冻结 HEAD、镜像 ref、digest、archive sha256 和 config digest 都还空着。生产镜像 `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` 不替换。

这不是全量验证，不是 M4 PASS，也不是准入。

## 已在本 PR 落地的离线部分

1. N9 的 `expires_at` 查询改成 `to_char(... AT TIME ZONE 'UTC', ...)`。解析器同时接受 PostgreSQL 的 `YYYY-MM-DD HH:MM:SS+00`、微秒和 ISO Z。finally 用解析后的 UTC 字面量恢复。`wave2-preflight.mjs` 用固定样例证明可以还原。
2. D1 与 item220 的 CLI HTTP 使用 `node:https`。信任来自 `caFile`，`servername` 固定 `localhost`，`rejectUnauthorized` 固定 true。请求带 `authorization`、`x-dsh-resource-id`、`x-eaagp-session-id`、`x-eaagp-task-id`、`x-eaagp-resource-id`。RIT 从窗口文件读入内存，不写进证据。
3. `generateLabMaterials` / `provisionRunTree` 按 `compose.lab182.yml` 与 `Caddyfile.lab182` 生成材料，写进 `/tmp/eaagp-wave2-YYYYMMDD-<id>`。证书目录有 `ca.pem`、`server.pem`/`server.key`（serverAuth，SAN `localhost`/`lab-caddy`）、`node.pem` 与 `node.lab.182.pem`（clientAuth，SAN `node.lab.wave2`/`node.lab.182`）、治理证书。CA 私钥在 `keys/ca.key`，不放进 Caddy 挂载目录。`secrets/` 有 Ed25519 PKCS8 `rit-private.pem`、隔离占位 `qms-mysql.json` 与 `erp-oracle.json`。RIT 用与治理 `signRuntimeIdentityToken` 相同的前缀和 EdDSA compact JWS 签发，`typ=EAAGP-RIT/v1`，受众 `eaagp-gateway`，scope 为 `erp.tool.invoke`、`qms.tool.invoke`、`mkt.session.read`。治理 claims 禁止把 `sessionId` 放进 RIT，会话只留在 `auth/context.json` 和 HTTP 头。私钥、口令、RIT 文件是 0600。仓库里没有这些密钥。QMS/ERP 文件是不可路由的隔离占位，不是生产凭证，也不是已接通的只读连接。
4. RUN 树复制 `node-agent/` 里启动所需的运行时文件（含 `package.json`、`rit.mjs`、`session-*.mjs`、`transport.mjs`、`qms-mcp.mjs`、`erp-mcp.mjs`、`context-delivery.mjs`）。排除 `test/`、`*.example`、`*.ps1`、`*.cmd`。`package.json` 没有依赖，仓库里没有 `node-agent/package-lock.json`，所以不复制 `node_modules`，也不在离线步骤里执行 `npm ci`。`node --check`、动态 import 和缺 `NODE_ID` 的启动会停在配置校验；缺证书、占位路径、以及 production 下的 HTTP 控制面都会 fail-closed，并且不留常驻进程。
5. `.env.lab182` 的 `LAB_CERTS_DIR`、`LAB_SECRETS_DIR`、`LAB_DUMP_PATH`、`LAB_ORACLE_INSTANTCLIENT_DIR` 与 compose 挂载一致，`LAB_CADDY_HOST=localhost`。`LAB_PGDATA` 只是宿主备注：compose 使用命名卷 `eaagp-lab182-pgdata`，不是这个目录的 bind。dump 文件和 Instant Client 都还没有，不能当成已准备。
6. `wave2-b2-freeze.mjs` 按 LF 字节列出 Wave2 脚本、item 182 的 05e 模板与脚本、相关文档与测试、以及 `node-agent/` 顶层受控文件的 sha256 和大小。候选基线仍是 `38abbeef17d6b88427234990a0e54659a308c911`。`frozenHead` 默认为空；传入全 0 或候选基线会被拒绝。远端 PREP/RUN、closure、`04-prewindow`、`SHA256SUMS`、`FILELIST`、redaction、operator witness 都是 PENDING。imageBuild 保持 `NOT_RUN`，imageId 为 null，不替换 `830ec81c`。
7. `wave2-b2-host-plan.mjs` 的步骤全部是 `NOT_RUN`。宿主预检项是 `NOT_CONFIRMED_OFFLINE`：Node/tsx、postgres 客户端、dump sha256、Instant Client、QMS/ERP 只读来源替换、以及宿主上的 `docker compose config`（exit 0，不 up、不 build）。离线只做 compose/Caddy 的结构与变量校验。

## 如实 NOT RUN，需 Owner 书面决定

下列三项父层测量矩阵会当成步骤失败。本 PR 不把它们写成 PASS，也不宣称 Owner 已书面接受：

| Case | 为什么现在不能判 PASS | B-2 若要接通还缺什么 |
|---|---|---|
| `N6-node-cached-old-allow-replay` | node-agent 没有本地 Decision 缓存。`wave2-decision-replay.mjs` 不是治理消费方。进程内重放不能当拒绝旧 ALLOW 的证据。`nodeAgentCache` 保持 false | 真实消费方持有旧 PERMIT 并经治理或工具门拒绝；成功计数不增；旧 PERMIT 仍在；没有新 Decision |
| `N8-502-b-run-helper` | 治理 502 来自 `session-api` 的同进程 `runSubmitter` 失败，transport 是 `in_process_helper`。fault proxy 不转发，治理也不会调用它。代理自己的 502 不能当治理 502 | 隔离 LAB 里让治理进程自己返回 502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`，库里出现 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`，并且 task_run 未变 |
| `DSH-full-task` | 模板里的 DSH CLI 仍是 `unused`。没有真实任务运行时、release 签名和完成证据。禁止请求 `/api/v1/task-runs/dsh.lab` | 真实 DSH CLI、trusted session/release keys、开启中的 audience、`REQUIRE_RELEASE_SIGNATURE` 和 epoch，以及 `09-step6-dsh.json` 里的真实完成记录 |

## 宿主机构建时才做的步骤

这些命令不由本 PR 执行。

1. 在隔离主机的 RUN_DIR 生成材料并装配完整 node-agent 运行时、`.env.lab182` 和 compose 文件副本。窗口授权与 lab marker 只在另行书面授权后放入。
2. 宿主预检确认 Node、需要时的 tsx、本机已有的 `postgres:16` 与 `node:22-slim`（不 pull）、dump 的 sha256 `ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10`、Instant Client 19.28，以及用授权的只读来源替换 QMS/ERP 占位文件。不要读取生产 secret 或 `.env.prod`。
3. 在干净环境执行 `docker compose -f compose.lab182.yml --env-file .env.lab182 config`，记录 exit 0。不执行 up、build 或 pull。
4. 生成完整 LF 冻结清单。PR 合并之后才能把真实 HEAD 写入 `frozenHead`。然后归档新证据目录，回填 archive sha256、config digest 和 image id。这些值现在都是空的。
5. 远端冻结要带上 PREP/RUN 树、closure、`04-prewindow`、`SHA256SUMS`、`FILELIST`、redaction scan 和 PENDING 的 operator witness。禁止覆盖 `evidence-20261226`、`evidence-20261227`、`evidence-20261228`。清理只删除当次 RUN_DIR 的 realpath。不接触 `node.win.1`，不替换 `830ec81c`。

离线入口：

```
node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs
node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs
node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs
```

`--build`、`--push`、`--up`、`--ssh`、`--docker` 都会拒绝。
