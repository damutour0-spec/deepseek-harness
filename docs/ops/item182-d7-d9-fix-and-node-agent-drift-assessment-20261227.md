# item 182 D7–D9 离线修复与 node-agent drift 评估（2026-12-27）

- 状态：**OPEN / DRAFT**。只改 PR #173 的 tracked 脚本、测试和文档。
- 范围：离线修复与单测。不重冻结 05e，不连 `10.0.6.185`，不碰 PREP、LAB 容器、生产或 `node.win.1`。
- 镜像仍是 `sha256:830ec81c…3917`（源码 `407bc56`）。13 项可执行矩阵范围不变。扩展项继续 **NOT RUN**。
- 不称 item 182 已验证，不称 M4 PASS，不称准入。

## D7 — redact() 误伤 authorizationDecisions

`run-item182-external-lab.mjs` 的 `redact()` 以前用 `/authorization/i` 判断键名，把整个值换成字符串 `"[REDACTED]"`。`snapshotCase()` 先脱敏再交给断言，所以 `authorizationDecisions.some/find/at` 抛 `TypeError`。P2-qms-real-read、P3、P4、N2、N3、N4、N5、N6、N9 因此 FAIL。

现在的规则：

- 数组和对象继续递归，并复制出新对象，不改原始对象。
- `authorizationDecisions` / `authorizationDecision` / 以 `authorizationDecisionId` 结尾的键保留结构。
- 键名恰好是 `authorization`、`proxy-authorization` 或 `www-authenticate` 且值是字符串时，按 Authorization 头脱敏。
- `token`、`secret`、`password`、`passwd`、`nonce`、`cookie`、`privateKey` 以及同类键整值脱敏。
- 任意字符串里的 `Bearer …` 和 JWT 形状仍由 `redactString()` 处理。

`results.json` 的 `evidenceRedaction.preservedStructures` 写明 `authorizationDecisions` 会保留。落盘对象仍不得含 token、cookie、私钥、口令、真实 nonce 或 Authorization 头的值。

## D8 — P0 对齐镜像 830ec81c 的状态契约

P0 调用的是 `GET /api/v1/integrations/erp/adapter-status` 和 `GET /api/v1/integrations/qms/adapter-status`，不是另一条 `/api/v1/integrations/status`。

`407bc56` 的 ERP 状态处理与当前源码一致：`adapterMode`、`production`、`deploymentEnv`、`mockAllowed` 来自环境解析，不需要先建 runtime。`backend`、`writeBackend`、`sshHostKeyPinned` 只在懒加载的 runtime 对象上。未调用过 ERP MCP 时它们是 null，响应里 `runtime` 为 `not_initialized`。上次窗口的 P0 记录就是这个冷形状，不是环境故障，也不是字段改了名字。

P0 现在同时接受两种合法形状，并且两种都不忽略这三个字段：

- 冷：`runtime` 缺省或 `not_initialized`，且 `backend`、`writeBackend`、`sshHostKeyPinned` 都是 null。
- 热：`runtime=initialized`，且 `backend=oracle-db`、`writeBackend=ssh-program`、`sshHostKeyPinned=false`。

两种形状都必须还有 health 200、ERP HTTP 200、`adapterMode=real`、`production=false`、`deploymentEnv=lab`、`mockAllowed=true`，以及 QMS HTTP 200、`adapterMode=mysql`、`fixture=null`。`adapterMode=mock`、`production=true`、`deploymentEnv` 不是 `lab`、`writeBackend=db-update`、冷热字段混在一起，都是 FAIL。

N7 在 ERP 读调用之后执行，要求热形状。冷形状不能拿来证明写后端已被观察到。写工具仍然不被调用。

这次没有改治理镜像，也没有改 `governance/src` 的状态端点。

## D9 — Step 4 受控预登记

上次窗口里，冻结 runner 的 `ensureLabWorld` 在 Step 6 才写 `node.lab.182`，而 runbook 的 Step 4 已经启动 node-agent。节点因此 401。那次靠 A/C 单次手工 SQL 补登记，不能再当默认流程。

现在的顺序：

1. `LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preregister-lab182-node.mjs --env-file … --evidence-dir "$LAB182_RUN_DIR/evidence"`
2. 退出码 0 且写出 `node-prereg.json` 之后，才 `cd "$LAB182_RUN_DIR/node-agent" && node node-agent.mjs`
3. 然后才是 Step 5 preflight 和 Step 6 runner。

脚本只连接 `127.0.0.1:15432` 的 `mfg_governance_lab`。租户来自只读发现的可消费 QMS tool asset。指纹是证书的大写冒号 SHA-256。只 upsert `node`、`runtime_instance`、`flt_dsh_resource`，`ON CONFLICT` 与 runner 相同。不使用 `ENROLLMENT_TOKEN`。不写 policy、role、tenant、user，也不 DELETE。policy 与 listing/grant/session/lease/manifest/task_run 计数必须保持不变。确认短语缺失时退出码 2，不连接数据库。runner Step 6 调用同一组 `preregStatements()`，所以后一次 upsert 仍然幂等。

新增受控文件：`preregister-lab182-node.mjs`、`lab182-node-prereg.mjs`、`item182-matrix-assertions.mjs`。后续 05e 冻结要把这三份和本次改过的 runner、README、矩阵、计划和 05c 一起纳入。

## node-agent drift（只读评估，未改 node-agent）

上次窗口的 node-agent 在 runner 创建多个 session 之后打出：

- `Lease 发现失败: SESSION_RESOURCE_ID is required: cannot verify E-02 manifest audience for lease discovery`
- `收敛失败: release signature is required`
- 心跳 `observed=无 · drift`

初始 RIT ready、mTLS enrolled、心跳 ready 仍然成立，所以 P1 可以 PASS。完整 DSH task 继续 **NOT RUN**。

`SESSION_RESOURCE_ID` 缺失的原因：LAB 模板 `node-agent.config.env.example` 设置了 `RIT_RESOURCE_ID=dshres.lab182.node.lab.182`。`node-agent/rit.mjs` 签发 RIT 时会回退到 `SESSION_RESOURCE_ID`，但 lease 发现不会。`node-agent.mjs` 里 lease 发现只读 `process.env.SESSION_RESOURCE_ID`。没有它，audience 校验无法做，代码按设计 fail-closed，不发发现请求。预登记行里的 `resource_id` 不会自动变成进程环境变量。

`release signature is required` 来自 `verifyReleaseSignature(..., required=true)`。`REQUIRE_RELEASE_SIGNATURE` 只有显式设成 `false` 才放宽，LAB 模板没有关它。收敛拿到的 release 没有签名时抛这句，把 `observed.status` 设为 `drift`，`acceptNewTasks=false`，然后心跳打印 `observed=<artifact id 或 无> · drift`。LAB 没有配置 release trusted key 的签名发布物时，这个 drift 是当前契约下的预期失败，不是 P1 RIT 失败。

对既有 13 项矩阵：P0–P4 和 N1–N7、N9 走的是 governance HTTP、RIT 和工具门，不依赖 node-agent 的 lease 发现或 release 收敛。这些项不被这两条日志单独打成 FAIL。完整 DSH task、会话装载和“节点侧缓存旧 ALLOW”仍然做不到，继续 NOT RUN。

建议，供 A/C 与 Owner 决定，本次没有改 node-agent：

- 若下一窗口要做会话 lease 发现，在 LAB `config.env` 增加 `SESSION_RESOURCE_ID`，值与 `RIT_RESOURCE_ID` / `flt_dsh_resource.resource_id` 相同，并确认 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 存在。不要把缺省改成跳过 audience 校验。
- 若下一窗口要做 release 收敛或完整 DSH task，为 LAB 发布物提供受信任的 release 签名。不要把 `REQUIRE_RELEASE_SIGNATURE=false` 写成默认来掩盖 drift。
- 在那之前，把上述日志记为观察，不把完整 DSH task 或 E-05..E-09/E-01 写成 PASS。

## 边界

未换镜像，未扩大 13 项矩阵，未降低 Caddy `client_auth` / strict SNI-Host / trust pool，未改生产范围，未改旧 evidence，未读或提交 secret。PR #173 保持 OPEN/DRAFT，不合并。
