# 波次2 B-2 离线交付（item 228；NOT RUN）

本文件是 B-2 宿主机构建之前的离线交付说明。它不授权 ssh、镜像构建、容器启动、生产写入或 `node.win.1`。B-2 宿主机操作仍未开始。候选基线是 `38abbeef17d6b88427234990a0e54659a308c911`。窗口绑定的 frozen HEAD 是 `PENDING_THIS_PR_MERGE`，基线是 `ad240d5fbbf9b6ca0e3d93848b4b5629879ab1c1`，绑定镜像是 `sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5`，治理 context archive 前缀是 `7ab03c75`。`00-e00.json` 与 E-00 使用同一组字段。image ref、archive sha256 和 config digest 在合并后由 B 回填，占位是 `PENDING_B_REFILL_AFTER_MERGE`。历史 `b96c18b36b073eb22d7cdac7721e7cb776e0384b` 不是当前 frozen HEAD。窗口状态是 `PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO`。生产镜像 `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` 不替换。

这不是全量验证，不是 M4 PASS，也不是准入。

## 已在本 PR 落地的离线部分

1. N9 的 `expires_at` 查询改成 `to_char(... AT TIME ZONE 'UTC', ...)`。解析器同时接受 PostgreSQL 的 `YYYY-MM-DD HH:MM:SS+00`、微秒和 ISO Z。finally 用解析后的 UTC 字面量恢复。`wave2-preflight.mjs` 用固定样例证明可以还原。
2. D1 与 item220 的 CLI HTTP 使用 `node:https`。信任来自 `caFile`，`servername` 固定 `localhost`，`rejectUnauthorized` 固定 true。请求带 `authorization`、`x-dsh-resource-id`、`x-eaagp-session-id`、`x-eaagp-task-id`、`x-eaagp-resource-id`。RIT 从窗口文件读入内存，不写进证据。
3. `generateLabMaterials` / `provisionRunTree` 按 `compose.lab182.yml` 与 `Caddyfile.lab182` 生成材料，写进 `/tmp/eaagp-wave2-YYYYMMDD-<id>`。证书目录有 `ca.pem`、`server.pem`/`server.key`（serverAuth，SAN `localhost`/`lab-caddy`）、`node.pem` 与 `node.lab.182.pem`（clientAuth，CN/SAN `node.lab.182`，并保留 SAN `node.lab.wave2`）、治理证书。默认节点身份是 `NODE_ID=node.lab.182`、`INSTANCE_ID=dsh.lab182.node.lab.182`，`RIT_RESOURCE_ID` 与 `SESSION_RESOURCE_ID` 为 `dshres.lab182.node.lab.182`，与 `.env.lab182` 的 `LAB_NODE_ID`、`LAB_NODE_INSTANCE_ID`、`LAB_NODE_RESOURCE_ID`、`LAB_SESSION_RESOURCE_ID`、`LAB_NODE_TENANT=tenant-a`、RIT 和 `auth/context.json` 一致。窗口驱动 `loadWindowConfig` 把这四个字段送进 Step4b，不再默认 `node.lab.wave2` 或 `dsh.lab.wave2.node`。`node.lab.wave2` 只保留为证书 SAN，以及测试里显式传入的兼容夹具。CA 私钥在 `keys/ca.key`，不放进 Caddy 挂载目录。`secrets/` 有 Ed25519 PKCS8 `rit-private.pem`、隔离占位 `qms-mysql.json` 与 `erp-oracle.json`。RIT 用与治理 `signRuntimeIdentityToken` 相同的前缀和 EdDSA compact JWS 签发，`typ=EAAGP-RIT/v1`，受众 `eaagp-gateway`，scope 为 `erp.tool.invoke`、`qms.tool.invoke`、`mkt.session.read`。治理 claims 禁止把 `sessionId` 放进 RIT，会话只留在 `auth/context.json` 和 HTTP 头。私钥、口令、RIT 文件是 0600。仓库里没有这些密钥。QMS/ERP 文件是不可路由的隔离占位，不是生产凭证，也不是已接通的只读连接。
4. RUN 树复制 `node-agent/` 里启动所需的运行时文件（含 `package.json`、`rit.mjs`、`session-*.mjs`、`transport.mjs`、`qms-mcp.mjs`、`erp-mcp.mjs`、`context-delivery.mjs`）。排除 `test/`、`*.example`、`*.ps1`、`*.cmd`。`package.json` 没有依赖，仓库里没有 `node-agent/package-lock.json`，所以不复制 `node_modules`，也不在离线步骤里执行 `npm ci`。`node --check`、动态 import 和缺 `NODE_ID` 的启动会停在配置校验；缺证书、占位路径、以及 production 下的 HTTP 控制面都会 fail-closed，并且不留常驻进程。
5. `.env.lab182` 的 `LAB_CERTS_DIR`、`LAB_SECRETS_DIR`、`LAB_DUMP_PATH`、`LAB_ORACLE_INSTANTCLIENT_DIR` 与 compose 挂载一致，`LAB_CADDY_HOST=localhost`。只读样例是 `LAB_QMS_SAMPLE_PRODUCT_NO=3000042352`、`LAB_ERP_SAMPLE_WORK_ORDER=AEMF-21120001`、`LAB_ERP_SAMPLE_MATERIAL_CODE=01-3-001-1157001`，ERP 只读用户名是 `LCCS`，`MARKET_*` 为 false。`LAB_PGDATA` 只是宿主备注：compose 使用命名卷 `eaagp-lab182-pgdata`，不是这个目录的 bind。dump 文件和 Instant Client 都还没有，不能当成已准备。QMS/ERP JSON 只做字段形状检查，口令不进入摘要。禁止 `erp-ssh.json` 和生产私钥。实际 05e 只读副本里，`qms-mysql.json` 是 JSON `{host,port,database,user,password}`，`erp-oracle.json` 是 JSON `{user,password}`，user 为 `LCCS`，没有 connectString。非秘密只读连接依据是 `LAB_ERP_DB_CONNECT_STRING=192.168.1.246:1521/topprod`。`192.168.1.246` 只允许出现在这个值或显式 `erpConnectString`。`10.0.6.179` 只允许出现在 `qms-mysql.json` 的 host 字段，并且 host、port、database、user 必须同时是 `10.0.6.179`、`3306`、`lcmysql`、`eaagp_ro`。env、host-plan 和 compose 文本里的 `10.0.6.179` 仍拒绝。其他位置或其他值中的 `192.168.1.246`、`.invalid` 和占位仍然拒绝。不写真实口令，不打印 secret 值。B-2 prewindow 只读复制这两份文件，不改写只读副本。
6. `wave2-b2-freeze.mjs` 按 LF 字节列出 Wave2 脚本、item 182 的 05e 模板与脚本、相关文档与测试、以及 `node-agent/` 顶层受控文件的 sha256 和大小。候选基线仍是 `38abbeef17d6b88427234990a0e54659a308c911`。`frozenHead` 默认为空；传入全 0 或候选基线会被拒绝。远端 PREP/RUN、closure、`04-prewindow`、`SHA256SUMS`、`FILELIST`、redaction、operator witness 都是 PENDING。imageBuild 保持 `NOT_RUN`，imageId 为 null，不替换 `830ec81c`。
7. `wave2-b2-host-plan.mjs` 的步骤全部是 `NOT_RUN`，`hostStarted` 为 false。Owner 2026-12-27 22:22 已授权稍后的只读运行时准备，预检状态是 `AUTHORIZED_NOT_RUN` 且 `executed=false`：Node、node-rt、tsx、pg、dump sha256、Instant Client、QMS/ERP 只读复制（root:root 0600，只查形状，不打印值，禁止 `erp-ssh.json` 和生产私钥；只读来源恰好是 `/opt/eaagp/.runtime/security/qms-mysql.json` 与 `/opt/eaagp/.runtime/security/erp-oracle.json`，复制后 root:root 0600，绝不挂载该生产目录），以及 A/C PASS 并合并之后宿主上的 `docker compose config`（exit 0，不 up、不 build）。本 PR 不执行这些复制，也不读生产 secret。只读副本不改写；`erp-oracle.json` 没有 connectString，非秘密连接依据 `192.168.1.246:1521/topprod` 只写入 `LAB_ERP_DB_CONNECT_STRING`。离线只做 compose/Caddy 的结构与变量校验。B-2 构建出隔离镜像之后，宿主把同一对新值写入 `.env.lab182` 的 `LAB_GOVERNANCE_IMAGE_TAG`、`LAB_GOVERNANCE_IMAGE_ID`、`WAVE2_EXPECTED_IMAGE_TAG`、`WAVE2_EXPECTED_IMAGE_ID`。两对必须相等。tag 形状是 `deploy-governance:wave2-lab-<head>-<date>`，id 必须是 `sha256` 且不得等于生产 `830ec81c`。`run-wave2-window --image-ref` 与 `--expected-image-digest`、Step1 `docker image inspect`、preflight 和 lab runner 使用这一对。预检验收是 fingerprint `wave2NewImage:true`，`expectedTag` 与 `expectedId` 等于新值，不是 `830ec81c`。本文件不伪造 image id。`compose.lab182.yml` 继续使用 `${LAB_GOVERNANCE_IMAGE_TAG}`。未同时提供这两个 WAVE2 变量时，preflight 仍按旧镜像 `830ec81c` 检查，Step1 不把 `830ec81c` 当成新镜像。

## Owner 2026-12-27 22:22 接受的三项 NOT RUN

Owner item 229 选项 1 书面接受恰好下列三项保持 verdict `NOT RUN`。接受时间是 `2026-12-27T22:22:00+08:00`。它们带 `ownerAcceptedNotRun`，父层可以记录，但不得改成 PASS。`nodeAgentCache` 保持 false，N8-502 的记录来源不是 fault proxy，DSH 的 `taskCompleted` 保持 false。其余 NOT RUN 以及 D3/D2 仍 fail-closed。这不表示 D1 已经全部完成。

| Case | 为什么现在不能判 PASS | item 221 后续，不再作为 B-2 冻结前置 |
|---|---|---|
| `N6-node-cached-old-allow-replay` | node-agent 没有本地 Decision 缓存。`wave2-decision-replay.mjs` 不是治理消费方。进程内重放不能当拒绝旧 ALLOW 的证据。`nodeAgentCache` 保持 false | 真实消费方持有旧 PERMIT 并经治理或工具门拒绝；成功计数不增；旧 PERMIT 仍在；没有新 Decision。这不是本轮 B-2 冻结前置 |
| `N8-502-b-run-helper` | 已移出 Owner-accepted NOT RUN。真实路径是 session 与 lease 提交之后，`task_run` 上的可逆 CHECK 让同进程 `runSubmitter` 失败。HTTP 502 的 code 是 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`，`responseSource` 必须是 governance。fault proxy 的 502 不是 PASS。`N6-old-epoch` 与 N8-503 的最终范围仍待 Owner item 234 | 隔离 LAB 预窗必须看到真实 502、session 终止、lease 撤销、审计 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`，并在去掉 CHECK 后用同一 decisionId 重试不再返回 502 |
| `DSH-full-task` | 模板里的 DSH CLI 仍是 `unused`。没有真实任务运行时、release 签名和完成证据。禁止请求 `/api/v1/task-runs/dsh.lab`。`taskCompleted` 保持 false | 真实 DSH CLI、trusted session/release keys、开启中的 audience、`REQUIRE_RELEASE_SIGNATURE` 和 epoch，以及 `09-step6-dsh.json` 里的真实完成记录。这不是本轮 B-2 冻结前置 |

## 宿主机构建时才做的步骤

这些命令不由本 PR 执行。

1. 在隔离主机的 RUN_DIR 生成材料并装配完整 node-agent 运行时、`.env.lab182` 和 compose 文件副本。窗口授权与 lab marker 只在另行书面授权后放入。
2. A/C PASS 并且本 PR 合并之后，宿主才做 Owner 22:22 授权的只读准备：只读复制恰好 `/opt/eaagp/.runtime/security/qms-mysql.json` 与 `/opt/eaagp/.runtime/security/erp-oracle.json`（Owner 22:22 授权；root:root，0600，只查形状，不打印值，不改写只读副本）。绝不把 `/opt/eaagp/.runtime/security` 挂进 LAB 或 compose。`/opt/eaagp/.runtime/security/erp-ssh.json`、ragflow.json、rit-private.pem、release-signing 私钥、任何其他文件、生产私钥和 `.env.prod` 仍拒绝。`erp-oracle.json` 没有 connectString。helper 从显式 `erpConnectString` 或已校验的非秘密 env 值写入 `LAB_ERP_DB_CONNECT_STRING=192.168.1.246:1521/topprod`，`LAB_ERP_DB_USER` 必须是 `LCCS` 且与 secret.user 一致。不写真实口令，不打印 secret 值。冻结 HEAD 用本 PR 合并后的新 merge HEAD，不用 `5b3f443`。生成树里的 `lab-oracle.invalid:1521/LAB` 和 `qms.lab.invalid` 只是占位，prewindow 必须确认 `.env.lab182` 与 secrets 都不再含 `.invalid`。同时只读复制 `current-20261225.dump` 并核对 sha256 `ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10`（不写生产库）、检查 Node、node-rt、tsx、pg 与 Instant Client，并生成新的隔离 LAB CA、Ed25519 RIT 和 `.env.lab182`（随机 `LAB_PG`/`JWT`，样例 `3000042352`、`AEMF-21120001`、`01-3-001-1157001`，`MARKET_*` 关闭）。第一次签发的 `auth/rit.token` TTL 是 300 秒。B-3 prewindow 前、窗口内 Step5 前、Step6 前、以及超过 TTL 前，用既有 `secrets/rit-private.pem` 刷新 token。TTL 不超过 3600 秒，kid、aud、scope 不变。A/C 预检 Go 核对 token 未过期且覆盖该步骤。冻结只记录 RIT kid、公钥和元数据，token 不入证、不打印。prewindow 的治理鉴权 smoke 只在隔离 LAB，不触生产。隔离治理镜像只供 LAB，不 push 生产，不替换 `830ec81c`。这些步骤现在都是 `NOT_RUN`。B-3 仍要等 A/C 完整冻结 PASS 和开窗预检 Go。波次3生产未授权。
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
