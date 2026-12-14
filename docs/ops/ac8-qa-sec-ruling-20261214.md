# AC8 生产回滚演练 QA/SEC 独立判定（2026-12-14）

- 复核对象：[ac8-production-drill-20261214.md](ac8-production-drill-20261214.md)（演练记录，`a6217ac`）+ [AC7-08/09 + AC8 生产窗口任务卡](ac7-ac8-production-window-card-20261215.md)（`257cc03`）+ [B-1 AC7/AC8 签认与 AC8 回滚计划](b-1-ac7-ac8-signoff-20261211.md) §4（R1–R4 判据）
- 复核范围：**仅 AC8（R1–R3 + 恢复目标态）**；**AC7 NOT RUN 不在本文判定范围**（记录未跑，本文不改变 `AC7 CONDITIONAL`）
- 演练窗口：2026-12-14 **02:40–02:58Z**（CST 10:40–10:58）；复核时点：**2026-12-14 03:02–03:07Z（CST 11:02–11:07）**，即演练结束后 **≈5–10 min**
- 复核性质：**QA/SEC 代理独立复核（只读 / 文档）**。**未部署、未重启、未改 DB/env/compose/policy、未发生产请求、未删除任何文件**；仅 `psql SELECT`、`docker logs/inspect`、`curl /healthz`、`sha256sum`。不替代具名人类 QA/SEC，不构成生产准入。
- 独立性：本会话未参与演练执行、未使用执行人身份；与执行侧仅共享**只读** SSH 通道（`cocomao@10.0.6.185`）与仓库读权限。**本文全部数值为本会话对源系统（PostgreSQL `authorization_decisions` / `runtime_audit_event`、治理面应用日志、容器 inspect、healthz）的独立复算，不是复述执行侧结论。**
- 证据：本文全部只读命令与原始输出归档于 [`evidence/ac8-qa-20261214/`](evidence/ac8-qa-20261214/README.md)（`01` 治理面窗口证据、`02` 目标态快照）。
- **一句话结论：AC8 整体 `CONDITIONAL`（未通过完整验收，不得表述为 PASS）。R1 缺口不接受 config-level 接受，判定为“需补做行为证据（最小重跑 R1）”。** 治理面只读证据显示：R1 期间节点**在线**（心跳 10 s 连续、02:43:05 / 02:45:27 两次重启 RIT 签发），但**未发出任何 session 发现请求**——legacy `GET /api/v1/market/sessions` **0 条**、`mkt.session.list` 决策 **0 条**（02:43–02:57 全路由决策 **0 条**）。因此记录 D-16 所述“无活跃 session”**不是有效理由**：legacy 轮询与业务 session 无关（2026-12-10 切 B-1 前 `mkt.session.list` 累计 **DENY/NO_ROLE_ASSIGNMENT 30,584 条**，`items=[]` 时同样每 15 s 写一行）。更严重的是**恢复目标态的行为未恢复（新增 D-19，P1）**：`mkt.session.node.list` 最后决策 **02:58:17.932Z（3 条均为 02:58:17 的 Phase B 手工探针 V4/V6/V7）**，节点自 02:55:08 重启后**未再轮询**（复核时点 03:07:24Z 仍无），而节点心跳与 task 轮询正常。**R2/R3/镜像与 policy 恢复在机械/状态层面 PASS**（镜像 `a038a1f5…`、`rollback-b1=055be0b3…`、healthz 200、restart 0、migrations 70、policy `#13+#19`、5xx=0、env/compose sha 未漂移）。

> **边界（必须随本文引用）**：`CONDITIONAL` **不是** `PASS`；本文**不关闭** AC8、**不改变** `AC7 CONDITIONAL / 生产准入 NOT ADMITTED`；不构成业务可用性结论（窗口内无业务会话，C 类仍 `N/A`，`N/A ≠ PASS`）；不替代具名人类 QA/SEC 签署；D-19 为**现场运行态问题**，本会话只读，未代 Ops 处置。

---

## 0. 结论摘要

| # | 项 | 结论 | 依据 |
|---|---|---|---|
| 1 | **R1 缺口判定** | **`NOT ACCEPTED (config-level)` → 需补做行为证据（最小重跑 R1）** | 行为判据未满足；治理面正面证据显示“行为未发生”而非“未留存”；记录理由不成立（§3） |
| 2 | **AC8 整体判定** | **`CONDITIONAL`**（不得写 `PASS`） | R2/R3/镜像与 policy 恢复机械 PASS；R1 行为缺口 + D-19 目标态行为未恢复（§6/§7） |
| 3 | **是否需重跑 R1** | **是（仅 R1，最小重跑）** | R2/R3 已有机械证据，重跑 R2/R3 无必要且扩大风险；R1 需真实行为证据（§8） |
| 4 | **D-16（R1 无行为证据）** | **`CONFIRMED` + 理由更正**：事实成立，但原因不是“无活跃 session”，而是“节点未发出 session 发现请求”（§3.3） | 12-10 前 legacy 轮询累计 30,584 条 DENY |
| 5 | **D-17（恢复 policy 新 id=19）** | **`CONFIRMED`，语义等价、可接受**；但窗口卡仍写 `WHERE id=18`，须改谓词式（§4.3） | 当前 `policy` 仅 `#13`、`#19`；`deploy/b-1-apply-policy.sql` 本就用谓词 |
| 6 | **D-18（恢复后 nodes 决策未立即出现）** | **升级为 D-19（P1）**：不是“未立即”，而是 **≥9 min 仍未恢复**（复核时点 03:07:24Z） | `mkt.session.node.list` 最后决策 02:58:17.932Z（3 条探针） |
| 7 | **D-19（新，P1）恢复目标态行为未恢复** | **`OPEN`**，阻塞“恢复目标态 PASS” | 节点在线但 session 发现轮询缺失（§5.2） |
| 8 | **D-20（新）证据归档缺失（AC8-02 / R1）** | **`OPEN`** | 记录“证据”节只有表格，无命令输出/证据目录/`SHA256SUMS`；旧容器日志随 recreate 丢失（§11） |
| 9 | **AC7 / 生产准入** | **不变** | 本次 `AC7 NOT RUN`；准入仍 `NOT ADMITTED` |

---

## 1. 复核输入与本会话实际执行的只读动作

### 1.1 输入

| 输入 | 用途 |
|---|---|
| [ac8-production-drill-20261214.md](ac8-production-drill-20261214.md) | 演练时间线、判定、偏差 D-15…D-18 |
| [ac7-ac8-production-window-card-20261215.md](ac7-ac8-production-window-card-20261215.md) §0/§3/§5/§7 | 窗口前置、R1–R3 步骤与验证、停止条件、证据要求 |
| [b-1-ac7-ac8-signoff-20261211.md](b-1-ac7-ac8-signoff-20261211.md) §4.3/§4.9/§4.10/§4.11 | R1 **判据**（行为级）、证据目录约定、AC8-01…08 映射 |
| [b-1-get-sessions-pdp-issue.md](b-1-get-sessions-pdp-issue.md) | legacy 路由的既有 PDP 行为基线（DENY/NO_ROLE_ASSIGNMENT、HTTP 200 是 shadow 不执行） |

### 1.2 本会话实际执行的只读动作（可复算）

| # | 动作 | 结果 |
|---|---|---|
| 1 | `authorization_decisions` 逐分钟聚合（02:30–03:12Z，全部 routeId） | 02:42 后 `mkt.session.node.list` 归零；**仅 02:58 出现 3 条（间隔 0.3 s，手工探针特征）** |
| 2 | 02:43:00–02:57:00Z 全路由决策 | **0 行**（节点在线期间的“零请求”区间） |
| 3 | `mkt.session.list` 历史基线（2026-11-30 起） | DENY/NO_ROLE_ASSIGNMENT **30,584**；DENY/NO_MATCHING_POLICY **211**；PERMIT/EXPLICIT_ALLOW **9**；**最后一行 2026-12-10T07:27:39Z**（B-1 切换前）；今日 0 行 |
| 4 | `runtime.identity.issue`（02:40–03:12Z） | **02:43:05.99/.22、02:45:26.98/.21、02:55:08.39/.55** 共 6 次（= R1 两次重启 + 恢复重启） |
| 5 | `runtime.node.heartbeat` 连续性（lag > 30 s） | **无断档**；02:30 起 218 次，最后 03:06:23Z → 节点全程在线 |
| 6 | 治理面应用日志（当前容器 02:53:20Z 起） | legacy `/api/v1/market/sessions` **0 条**；`/api/v1/nodes/*/sessions` **3 条（02:58:17.631/.793/.928，V4/V6/V7 探针）**；节点心跳/task 轮询持续；状态码 **625×200 + 2×403**；**5xx=0** |
| 7 | 容器/镜像/healthz/migrations | `state=running restart=0 started=02:53:20Z`；image=`a038a1f5…e4a3c2`；`rollback-b1`=`055be0b3…5e04ac46`；healthz **200**；migrations **70** |
| 8 | `policy` / `node` / `flt_dsh_resource` | `policy` 2 行（`#13` 基线未动、`#19` 目标行 target=1）；node.win.1 `registered`、`revocation_epoch=2`、指纹 `E0:57:…:54:CA`（node=flt）；attestation `VALID` |
| 9 | 边界开关与基线文件 | `AUTHZ_PEP_MODE=<unset>`；`MARKET_*=<unset>`；`RUNTIME_IDENTITY_MODE=enforce`；`.env.prod` `b64e2353…efb688`、`docker-compose.prod.yml` `e9bb19f5…9a6e38`（与 B-1 基线一致，未漂移） |
| 10 | 恢复后节点 session 轮询（40 min 滚动） | 最后决策 **02:58:17.932Z**；02:55 起仅 3 条（探针）；复核时点 03:07:24Z 仍无新增 |

原始输出：[`evidence/ac8-qa-20261214/01-governance-window-evidence.txt`](evidence/ac8-qa-20261214/01-governance-window-evidence.txt)、[`02-target-state-now.txt`](evidence/ac8-qa-20261214/02-target-state-now.txt)。

---

## 2. 判据（R1 是行为判据，不是配置判据）

[B-1 签认](b-1-ac7-ac8-signoff-20261211.md) §4.3 R1「验证（全部满足）」原文要求：

1. 任务 `Running`、无残留 node 进程；
2. `SESSION_PENDING_ROUTE` 在所有候选文件中 **absent**；
3. `resident.log` 出现 legacy `/market/sessions` **200**；
4. **DB 出现新的 `mkt.session.list` 行（shadow 200），且 `mkt.session.node.list` 不再新增**；
5. 心跳恢复、无 403 循环。

[窗口卡](ac7-ac8-production-window-card-20261215.md) §3 R1 第 3 条同样要求「**验证 legacy `mkt.session.list` 恢复、nodes 路由不再新增**」。

→ **判据 3/4 是行为判据**。仅“删了配置行 + 任务 Running + 新 PID”（记录实际取得的证据）**不满足** R1 验收；配置级只能证明“文件改了、进程起来了”，不能证明“节点真的回到 legacy 发现路径”。

---

## 3. R1 缺口判定（核心）

### 3.1 记录声称

| 记录项 | 内容 |
|---|---|
| 时间线 | R1 `02:42:39–02:45`；**`SESSION_PENDING_ROUTE` 已删、任务 Running**；**legacy 决策未观测到（无活跃 session）** |
| D-16 | R1 期间治理面无 legacy 决策（无活跃 session），行为证据缺失；仅配置级验证 |
| 判定表 | R1 = **CONDITIONAL** |

### 3.2 治理面只读事实（本会话复算）

| # | 事实 | 值 |
|---|---|---|
| F1 | `mkt.session.node.list` 逐分钟（15 s 轮询稳态） | 02:41 前 4/min；**02:42 = 3 条，最后一条 `02:42:39.599Z`**；此后直到 **02:58:17** 才有 3 条 |
| F2 | 02:43:00–02:57:00Z **任意路由**决策行 | **0 行** |
| F3 | 02:58 的 3 条决策 | 时间 `02:58:17.642/.797/.932`（**0.3 s 内 3 条 = 手工探针**，与记录 Phase B「V4 200、V6 403、V7 403」02:58:17 一致） |
| F4 | 节点是否在线 | **在线**：`runtime.node.heartbeat` 02:30 起 218 次、**无 >30 s 断档**、最后 03:06:23Z |
| F5 | 节点是否重启 | **是**：RIT 02:43:05.99/.22、02:45:26.98/.21（= D-15 重做的两次启动）、恢复 02:55:08.39/.55 |
| F6 | legacy 请求 | 治理面应用日志 **0 条** `GET /api/v1/market/sessions`；`mkt.session.list` 决策 **0 条**（今日 0，最后一行 12-10 07:27:39Z） |
| F7 | nodes 路由请求 | 02:42:39 后无节点侧请求；02:58:17 的 3 条是**探针**（含 `node.lab.c1`、`tenant-b`），不是节点轮询 |

### 3.3 为什么“无活跃 session”不是有效理由

legacy 发现路由是**固定 15 s 轮询**（`SESSION_POLL_MS=15000`，`node-agent/node-agent.mjs`），请求 `GET /api/v1/market/sessions?status=MANIFEST_READY&resourceId=…`；**结果为空也照常发请求**。治理面按 `principal: human` 登记该路由、节点被 legacy 门禁拒绝、PDP 无节点 policy → 每轮写一条 `DENY / NO_ROLE_ASSIGNMENT`；`AUTHZ_PEP_MODE=shadow` 下 HTTP 仍是 200（[b-1-get-sessions-pdp-issue.md](b-1-get-sessions-pdp-issue.md) §0/§1，2026-12-07 生产实测 289 条/h、`items=[]`）。

历史基线直接量化：2026-11-30 → 2026-12-10（B-1 切换前）`mkt.session.list` **DENY/NO_ROLE_ASSIGNMENT 30,584 条**（≈ 240/h），全部发生在**没有业务 session** 的情况下。因此“无活跃 session”不可能解释“零 legacy 决策”。

### 3.4 事实链与归因

1. 02:42:39 最后一次 nodes 轮询后，节点进入 R1 操作；
2. 02:43:05、02:45:27 两次 RIT 签发（节点进程启动，与 D-15「强制杀 + 重做」时间线一致）；
3. 02:45:27 → 02:55:08（**≈9 min 41 s**）节点**在线**（心跳连续），按配置应为 legacy 轮询 → 应产生 ≈38 次 legacy 请求 / 38 行 `mkt.session.list` 决策；
4. 实际：legacy 请求 **0**、决策 **0**（F6），02:43–02:57 全路由决策 0（F2）；
5. 结论：**R1 的“回 legacy”行为没有发生**。这不是“证据未留存”，而是**行为未出现**；可能原因（需节点侧证据才能定位）：实际加载配置中 `SESSION_PROTOCOL_ENABLED != 'true'`、`observed.status != 'ready'`（drift/enrollment 分支跳过轮询）、或 session 协议客户端初始化失败——三者都会表现为“进程在跑、心跳正常、但 session 发现零请求”。

### 3.5 判定

- **`CONFIG-LEVEL NOT ACCEPTED`**：配置/进程证据 ≠ R1 验收；判据 3/4 未满足，且**有正面证据表明行为未发生**。
- **归类：需补做行为证据（最小重跑 R1）**，而非“失败”——回滚**能力**未被证伪（无法从本次零请求推断 legacy 路径不可用），但 R1 这一层在本窗口**未被证明可用**。
- **D-16 更正**：事实（R1 无 legacy 决策）成立，但**原因**应记为“**节点未发出 session 发现请求（行为未发生）**”，不是“无活跃 session”。

---

## 4. 其余偏差复核

### 4.1 D-15（`stop-resident.mjs` 20 s 超时、`Stop-Process` 强杀、任务曾保持 Running）

- 时间线可交叉印证：02:43:05 与 02:45:27 两次 RIT 签发 = 两次节点启动；心跳无 >30 s 断档。与「首次停止超时、强杀后重做」一致。
- **`CONFIRMED`（时间线相符）**；但节点侧 stop 日志/任务状态本会话不可达（§11），**无法独立复核“任务曾保持 Running”**。D-15 本身不构成 AC8 判据失败（B-1 计划 §4.3 允许强杀残留进程），但它是 R1 未按基线执行、进而触发 D-19 的**过程信号**。

### 4.2 D-16

见 §3.3 / §3.5：**`CONFIRMED` + 理由更正**。

### 4.3 D-17（恢复 policy 生成新 `id=19`）

- 复算：`policy` 当前 **2 行** = `#13`（基线，逐字段未动）+ `#19`（`node.win.1 / market-session:* / mkt.session.read / data_scope NULL / allow`）→ **语义等价，可接受**。
- **残余操作风险**：[窗口卡](ac7-ac8-production-window-card-20261215.md) §0 前置第 3 条与 §3 R2 仍写 `id=18` / `DELETE FROM policy WHERE id=18`。原 `#18` 已不存在，**若未来按卡机械执行，`DELETE 0` 会静默不达预期，或（若复用 id）误删他行**。`deploy/b-1-apply-policy.sql` 本就用谓词式 DELETE/INSERT（`subject/resource/action/data_scope`），**不受 id 变化影响**。
- **要求**：窗口卡与后续 runbook 统一改为**谓词式**（幂等），删除裸 `id=18` 引用。**本文只提出更正要求，未改卡**（审批件变更属 Owner/Manager）。

### 4.4 D-18 → D-19（升级）

- 记录称「恢复后节点轮询 `mkt.session.node.list` 决策**未立即出现**；Phase B 直接验证 V4 200」。
- 复算：02:58:17 的 3 条是**探针**（F3/F7），节点自身轮询**自 02:42:39 起再未出现**；复核时点 03:07:24Z（恢复后 **≈12 min**）仍无 → **不是“延迟”，是“未恢复”**。升级为 **D-19（P1）**，见 §5.2。

---

## 5. 恢复目标态复核

### 5.1 机械/状态层面：PASS

| 项 | 判据（窗口卡 §3 恢复） | 实测（03:05–03:07Z） | 结果 |
|---|---|---|---|
| 镜像 | 回 `a038a1f5…` | `latest=sha256:a038a1f5…e4a3c2`；容器 `image` 同 | **PASS** |
| 回滚点 | `rollback-b1=055be0b3…` 可用 | `rollback-b1=sha256:055be0b3…5e04ac46` | **PASS** |
| 容器 | running / restart 0 / health 200 | running、restart **0**、started 02:53:20Z、healthz **200** | **PASS** |
| migrations | 70 | **70** | **PASS** |
| policy | target=1、`#13` 未动 | 2 行（`#13`+`#19`）、目标行恰 1 | **PASS** |
| 节点身份 | epoch=2、指纹 | `revocation_epoch=2`、`E0:57:…:54:CA`（node=flt）、attestation `VALID` | **PASS** |
| 负向探针 | V4 200 / V6 403 / V7 403 | 日志 02:58:17：3 请求、2×403；决策 3 条 PERMIT | **PASS（探针级）** |
| 边界 | `AUTHZ_PEP_MODE` unset、`MARKET_*` 未开、env/compose 未漂移 | 均符合（`.env.prod` `b64e2353…`、compose `e9bb19f5…`） | **PASS** |
| 5xx | 无激增 | 02:53Z 起 **5xx=0**（200×625、403×2） | **PASS** |

### 5.2 行为层面：**未恢复（D-19，P1）**

- B-1 目标态的行为定义是：节点每 **15 s** 轮询 `/api/v1/nodes/node.win.1/sessions` 并产生 `mkt.session.node.list` **PERMIT**（24h 基线：`PERMIT=5763`、max gap 15.091 s）。恢复后该行为**不存在**：最后一条决策 `02:58:17.932Z`（且为探针），复核时点 `03:07:24Z` 仍无新增（02:55 起仅 3 条）。
- 同时节点**在线**：`runtime.node.heartbeat` 10 s 连续 PERMIT、`/api/v1/task-runs` 5 s、RIT 02:55:08 重签、healthz 200。→ **进程活着，session 发现轮询没在跑**。
- 影响：期间分配给 `node.win.1` 的会话不会被节点发现/装载 → DELIV/C2 链路对 `node.win.1` **不可用**；当前无业务会话（C 类 `N/A`），故**实际业务影响有限**，但这是**相对 12-10 起稳态的真实降级**，且直接否定记录的“恢复目标态 **PASS**”。
- 处置建议（Ops，非本文执行）：先只读核对节点实际 `RESIDENT_CONFIG`（`C:\eaagp\secrets\resident.env`）中 `SESSION_PROTOCOL_ENABLED=true`、`SESSION_PENDING_ROUTE=nodes` 是否恰 1 行（UTF-8 no BOM）、`resident.log` 是否有 `会话协议初始化失败` / `会话清单拉取失败`、任务与进程是否单实例；修复后以**治理面 `mkt.session.node.list` PERMIT 恢复 4/min 且连续 ≥2 min** 为闭合判据。**修好前不要重跑 R1**（否则落在坏基线上，见 §8.1）。

---

## 6. 对照 C1 AC8-01…08（B-1 口径）

| AC8 项 | 本次实测/记录 | 判定 |
|---|---|---|
| **01 触发条件 + 批准人** | 计划 §4.2 已定义；本次为「临时提前（Owner 批准）」的**演练**（非真实触发） | **PARTIAL**：演练性质与批准属记录陈述，**未附批准书面凭证**；不按真实回滚触发验收 |
| **02 回滚前留证** | 记录称 S0 有 health/epoch/policy/rollback tag；**无证据目录、无命令输出、无 `SHA256SUMS`** | **PARTIAL→GAP（D-20）**：判据要求 `pre/` 捕获清单，未归档 |
| **03 恢复 env 逐字节** | B-1 不改 env → **`N/A`** | **`N/A`（≠ PASS）** |
| **04 重建容器** | R3 执行；恢复后镜像 `a038a1f5…`、running/restart 0/health 200/migrations 70 | **PASS（机械，状态级）**；旧容器已 `--force-recreate` 删除，**R3 当时 `nodes 404` 无法独立复算**（记录级） |
| **05 模式回退** | B-1 不改 `AUTHZ_PEP_MODE`/`RUNTIME_IDENTITY_MODE` → **`N/A`** | **`N/A`（≠ PASS）** |
| **06 行为回退** | 要求：R1 后节点回 legacy 200、nodes 不新增；R3 后 nodes 404。实测：**legacy 请求 0 / `mkt.session.list` 决策 0**；nodes 不新增**无归因**（节点在线但零请求）；恢复后 nodes 轮询**未恢复**（D-19） | **NOT DEMONSTRATED（GAP）** |
| **07 无 DB 回退** | R2 仅删 1 行、无 schema 变更；当前 2 行/id=19 | **PASS（状态级）** |
| **08 耗时与影响** | 记录时间线：R1 ≈2.4 min（目标 ≤5 min）、R2 <1 min、R3 <1 min、恢复 02:53–02:58；5xx=0 | **PARTIAL**：耗时目标满足，但“恢复后影响观测”被 D-19 否决——**恢复后 ≥12 min 未回到目标态** |

> **AC8 PASS 定义**（C1 包 §4.2）：AC8-01…08 全部满足。本次 **06 未满足、02/08 有缺口** → **AC8 ≠ PASS**。

---

## 7. AC8 整体判定与本裁决

### 7.1 判定：`CONDITIONAL`（未通过完整验收）

- **不判 `PASS`**：AC8-06（行为回退）无证据且行为未发生；AC8-02 证据未归档；恢复目标态行为未恢复（D-19）。
- **不判 `FAIL`**：R2/R3/镜像与 policy 恢复在机械/状态层面成立，回滚**能力**未被证伪；失败的是**R1 这一层的证明**与**恢复后的行为**。若补做 R1 仍无 legacy 行为，或节点轮询无法恢复，则**升级为 `FAIL`**。
- **不得引用为**：AC8 通过、B-1 回滚验收完成、生产准入依据。**生产准入仍 `NOT ADMITTED`**；**AC7 仍 `CONDITIONAL`（本次 `NOT RUN`）**。

### 7.2 是否需重跑 R1：**需要（仅 R1，最小重跑）**

- R2/R3 已有可核状态证据（policy 语义等价、镜像 digest、health、migrations、env/compose 未漂移）；重跑 R2/R3 需再删 policy / 再回切镜像，**风险 > 收益**，不做。
- R1 必须重跑，因为其判据是行为判据，且本窗口**未取得行为**；重跑同时覆盖“恢复后 nodes 轮询恢复”的 D-19 闭合（见 §8.2 第 6 步）。

---

## 8. 最小补做方案（只补 R1，不影响生产目标态）

> 原则：**先恢复目标态行为（D-19），再重跑 R1；R1 结束必须回写 `nodes` 配置并验证轮询恢复**；**不重跑 R2/R3/R4**；不改 `AUTHZ_PEP_MODE`/`MARKET_*`；不动 `.env.prod`/compose；不伪造/不补造证据；任一异常立即停并保留现场。

### 8.1 前置 Step 0（Ops；这是修复，不是演练步骤）

1. 节点本机只读核对实际 `RESIDENT_CONFIG`（基线路径 `C:\eaagp\secrets\resident.env`）：
   - `SESSION_PROTOCOL_ENABLED=true` **恰 1 行**；
   - `SESSION_PENDING_ROUTE=nodes` **恰 1 行**、UTF-8 **no BOM**；
   - `config.env` 不再提供同名变量（或与之一致）；
   - `MfgDshNodeAgentSystem` 任务 Running、resident 进程**单实例**；
   - `resident.log` 无 `会话协议初始化失败` / `会话清单拉取失败` / `list pending sessions failed`。
2. 若上述任一不符 → 修正（属恢复目标态）并重启；**不得**在未恢复的基线上重跑 R1。
3. **Step 0 闭合判据（QA 只读复算）**：治理面 `mkt.session.node.list` **PERMIT 连续 ≥4 条、间隔 ≈15 s**、且连续 **≥2 min**（≈ 4/min）；`/api/v1/nodes/node.win.1/sessions` 请求重新出现；5xx=0。
4. 若 30 min 内无法恢复 → **升级事件**，R1 补做挂起；AC8 保持 `CONDITIONAL`。

### 8.2 R1 最小重跑（窗口内；机械目标 ≤5 min，硬上限 15 min）

| 步 | 动作 | 记录/判据 |
|---|---|---|
| 1 | **T0 快照**：UTC、`mkt.session.node.list` 计数、任务/进程、实际配置 sha256、`resident.log` 末尾 20 行 | 时间线与基线 |
| 2 | 停任务（`Stop-ScheduledTask`；超时按 D-15 强杀残留，**记录**）；确认无残留进程 | 任务 State、PID 列表 |
| 3 | **备份**实际配置；仅从**实际加载**文件删除 `SESSION_PENDING_ROUTE` 行；确认**所有候选文件 absent**；写回 UTF-8 no BOM；记录前后 sha256 | 配置 sha、行数 |
| 4 | 启动任务；**等待行为出现，不缩短**（轮询上限 5 min，正常 ≤90 s） | 启动时刻、新 PID |
| 5 | **行为判据（全部满足才 PASS）**：① 治理面日志出现 `GET /api/v1/market/sessions?status=MANIFEST_READY&resourceId=…`；② `authorization_decisions` 新增 `mkt.session.list` **≥4 条且跨 ≥2 个轮询周期（≥2 min）**，期望 `DENY/NO_ROLE_ASSIGNMENT`（**shadow 下 HTTP 200；DENY 不是失败**）；③ 同期 `mkt.session.node.list` **新增 0**；④ `runtime.node.heartbeat` 无 >30 s 断档、无 403 循环；⑤ 节点 `resident.log` 出现 legacy `/market/sessions` 200（Ops 脱敏摘录） | 保持 legacy **≥2 min**，防单次探针巧合 |
| 6 | **恢复（必做）**：写回 `SESSION_PENDING_ROUTE=nodes`（恰 1 行、UTF-8 no BOM）、启动；**2 min 内**确认 `mkt.session.node.list` PERMIT **恢复 ≥4 条、间隔 ≈15 s**；记录新 PID/时刻 | 闭合 D-19（目标态行为恢复） |
| 7 | **中止条件**：5 min 内无 legacy 请求/决策 → 立即回写 nodes 配置并确认轮询恢复，R1 判 **FAIL**，转查 `SESSION_PROTOCOL_ENABLED`/`observed.status`/`resident.log`；**不得**继续其他步骤 | 中止记录 |

### 8.3 证据（现场即归档）

- 目录：`/opt/eaagp/evidence/rollback-<UTCstamp>/r1-redo/`（服务器）+ 仓库 [`docs/ops/evidence/ac8-qa-20261214/r1-redo/`](evidence/ac8-qa-20261214/)（脱敏副本），含 `timeline.txt`、`pre/`+`r1/` 配置 sha、任务/进程、治理面 SQL 输出、日志摘录、`resident.log` 摘录、`SHA256SUMS`、`README.md`（写明“演练/补做”与边界）。
- QA/SEC 只读复算并出补充意见；见证人在场；**不代签**具名 QA/SEC。

### 8.4 明确不做

- 不重跑 R2（删 policy）、R3（回切镜像）、R4（dump 恢复，桌面推演保持纸面）。
- 不改 `AUTHZ_PEP_MODE`/`RUNTIME_IDENTITY_MODE`/`MARKET_*`、不动 `.env.prod`/compose。
- 不在无基线行为（Step 0 未闭合）时重跑；不在失败时“直接恢复 B0”跳层。

---

## 9. 残余风险

### 9.1 按本裁决（补做 R1）的残余风险

| # | 风险 | 处置 |
|---|---|---|
| 1 | 节点 session 发现停摆持续（D-19）：`node.win.1` 不发现新会话 → 交付链路不可用 | **立即**按 §8.1 由 Ops 闭合；当前 C 类 `N/A`，业务影响有限但不得长期搁置 |
| 2 | R1 补做仍无行为（`SESSION_PROTOCOL_ENABLED`/`observed.status` 根因未定位） | 中止并按 §8.2 第 7 步判 R1 `FAIL`，AC8 升级 `FAIL`，另立根因任务 |
| 3 | 证据归档仍不规范（D-20） | 按 §8.3 现场归档 + `SHA256SUMS`；旧容器日志已不可回补（§11） |
| 4 | `id=18` 过期引用导致未来误操作（D-17 残余） | 窗口卡/runbook 改谓词式；本文不代改审批件 |
| 5 | 节点侧证据（配置、任务、`resident.log`）仍为执行方陈述 | 补做时**同步**回传脱敏原文，作为行为判据的节点侧交叉验证 |

### 9.2 若 Owner 仍决定按“config-level”接受 R1（本文不推荐）

必须书面明示接受以下风险，且**仍不得把 AC8 表述为 PASS**：

1. **回滚最内层（节点回 legacy）在真实事件中是否可止血未被验证**——本次只证明“改了文件、进程起来了”；而 12-10 前同类轮询稳定产生决策，本次却零请求，**行为与配置不一致的根因未知**。
2. **回滚后恢复目标态的行为未恢复（D-19）**，说明“恢复”目前只到镜像/policy 层，节点数据面尚未回到 B-1 稳态。
3. AC8-06 行为回退与 AC8-02 留证**永久缺失**，后续审计无法复算该窗口，只能以“记录陈述 + 治理面反证”并存归档。
4. 接受范围**不得外溢**：不关闭 AC8、不改变 `AC7 CONDITIONAL`、不构成生产准入、不替代具名签署。

---

## 10. 对记录/任务卡的更正要求（本文不代改审批件）

| # | 对象 | 更正 |
|---|---|---|
| 1 | 演练记录 D-16 | 原因由“无活跃 session”改为“**节点未发出任何 session 发现请求（行为未发生）**”；补治理面反证（legacy 0 请求 / 决策 0 行 / 心跳在线 / RIT 两次重启） |
| 2 | 演练记录 D-18 | 升级为 **D-19（P1）**：不是“未立即出现”，而是“恢复后 ≥12 min 未恢复”；补复核时点与最后决策时间 |
| 3 | 演练记录“恢复目标态 PASS” | 改为 **“机械/状态 PASS；行为未恢复（D-19）”**，在 D-19 闭合前不得整体写 PASS |
| 4 | 演练记录“证据”节 | 补 `rollback-<stamp>/` 证据包与 `SHA256SUMS`；否则标 `NOT ARCHIVED`（D-20） |
| 5 | 窗口卡 §0/§3（R2） | `DELETE FROM policy WHERE id=18` → 改为 [b-1-apply-policy.sql](../../deploy/b-1-apply-policy.sql) 的谓词式删除（幂等、不受 id 变化影响） |
| 6 | 窗口卡 §0 前置 | `#13 + #18 target=1` → 目标行按谓词判定（当前 `#19`） |

---

## 11. 边界与不可独立复核项

| 项 | 原因 | 处置 |
|---|---|---|
| 节点本机配置/任务/`resident.log`（`C:\eaagp\…`） | 节点**无远程入口**，本会话不可达 | 由节点 Ops 回传脱敏事实；D-15/D-19 的节点侧根因以此为准，本文只给治理面观测 |
| R1 窗口（02:42–02:53）治理面应用日志 | 容器 `--force-recreate` 后**旧容器日志随容器删除**，不可回溯 | 以**容器无关**的 `authorization_decisions` / `runtime_audit_event` 为准（本文 F1–F5） |
| Caddy 访问层 | 窗口内 Caddy 日志 0 行（未开启/无输出） | 无法区分“未发”与“Caddy 拦截”；但节点心跳/task 请求经**同一 Caddy** 正常到达，故“未发”解释更强 |
| R3 时旧镜像 `nodes 404` | 不切换镜像无法复算；不再为复算二次回切 | 按记录级证据；镜像 digest/health/migrations 已独立复算 |
| `authorization_decisions` 语义 | 只存决策，不存 HTTP 状态 | legacy 期望 `DENY`（shadow 200），**不得把 DENY 当 R1 失败** |
| 5xx=0 口径 | 仅治理面应用层（Caddy 层无 status） | 沿用既有口径，不宣称 Caddy 层无 5xx |
| 27 号/其他节点、业务会话 | 本次窗口无业务流量 | C 类仍 `N/A`（`N/A ≠ PASS`） |

---

## 12. 签署（留空，不代签）

```
AC8 生产回滚演练 · QA/SEC 独立判定（2026-12-14）

QA+SEC Agent（代理独立复核，只读）：
  结论：R1 = NOT ACCEPTED (config-level) / 需补做行为证据（最小重跑 R1）；
        AC8 整体 = CONDITIONAL（不得写 PASS）；R2/R3/镜像与 policy 恢复机械 PASS；
        D-19（恢复目标态行为未恢复，P1）OPEN；生产准入不变（NOT ADMITTED）。
  代理签署：QA/SEC Agent（代理复核，非具名）      时间：2026-12-14（CST）
  边界：不替代具名 QA/SEC；不构成生产准入；不关闭 AC7/AC8；不改变任何 NOT RUN/NOT ADMITTED。

具名 QA（准入前必补）：______________________（工号 ______）  签名：____________  时间：______（CST）
具名 SEC（准入前必补）：____________________（工号 ______）  签名：____________  时间：______（CST）
见证人：黄国庆（00001509）                签名：____________  时间：______（CST）
Owner / Human（D-19 处置与 R1 补做放行）：  签名：____________  时间：______（CST）
```

**本文结束。状态：`CONDITIONAL`（R1 `NOT ACCEPTED (config-level)` → 需补做行为证据；AC8 不得表述为 PASS）。R2/R3/镜像与 policy 恢复机械 PASS（`a038a1f5…`、`rollback-b1=055be0b3…`、healthz 200、restart 0、migrations 70、policy `#13`+`#19`、`AUTHZ_PEP_MODE` unset、env/compose 未漂移、5xx=0）；R1 行为未发生（legacy 请求 0 / `mkt.session.list` 决策 0 / 02:43–02:57 全路由决策 0，节点心跳在线），D-16 理由更正；D-17 语义等价但窗口卡须改谓词式；D-18 升级 D-19（P1：恢复后 ≥12 min 节点 session 轮询未恢复）；D-20 证据归档缺失；AC7 `NOT RUN` / 生产准入 `NOT ADMITTED` 不变。本文仅只读复核与文档，未部署、未改配置、未发生产请求、未删除文件。**
