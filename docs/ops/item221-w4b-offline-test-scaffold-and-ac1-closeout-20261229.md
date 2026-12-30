# Wave 4（W4-B / item 221）纯离线测试脚手架、A/C AC-1 观察收口与 ERP 四空字段根因排查报告（NOT RUN）

> **后续审计事实同步指针（2026-12-30，M4-14）**：本文件 §1–§7 完整保留 2026-12-29 PR #197 当次历史快照（严禁篡改历史原件）；**PR #197/#198/#199 已合并及 W4-B Formal F6 attempt3 已获 Owner 2026-12-29 16:08 CST 验收关闭（L2 隔离 LAB Stub PASS，非真实商业 LLM、非 M4 PASS）的后续审计事实见文末 §8**。

> **书面授权范围**：Owner 2026-12-29 01:03 CST 书面裁决（DA item 257 event `e4005`，`approval ref: Owner-2026-12-29T01:03CST-DA-item257-e4005-W4B-F5-F7`；承接 item 255 `e3957` 已定案 `F1`–`F4`；绑定 item 253 提案 SHA256 `c721550fc19fed67337e3ab90442d4c912e6e48d6533bd8375359a7d7b836192` 与 A/C AC-1 `PASS WITH OBSERVATIONS`）**仅批准启动本纯离线测试脚手架与文档 PR（F5）**。
>
> **明确未授权 / 保持 NOT RUN**：**PR 合并、W4B-R1 冻结、新 E-00 签发、任何宿主机 SSH/容器/生产执行、新镜像构建/拉取/推送、独立 3h LAB 窗口（F6 延后单窗审批，须待今日 W3 窗口彻底清零零并发 + 本测试 PR 获 A/C 复核后再另行提请）以及 W3-A/W3-B/W3-C 执行或清理（W3-A PASS WO 留待 Owner `H-RO1-2` 决定，绝不代清理）均未授权。**
>
> **严守红线与精确 3 项 NOT RUN**：本 PR **零产品代码修改**（未改动 `governance/src`、`governance/db`、`node-agent`、`bundles`、`Dockerfile`）；精确 3 项 Owner-accepted NOT RUN 保持为 `N6-node-cached-old-allow-replay`、`N6-old-epoch-decision-409`、`DSH-full-task`（正式窗口 NOT RUN）；D2 真实引擎（W4-C）NOT RUN、D3 字面 `public.tool_grant` 剥离、`MARKET_*` 全关、`AUTHZ_PEP_MODE` unset、`erp-ssh.json` 严禁存在；**不称 M4 PASS、不称准入转正、不称全量验证、不称真实外部系统或真实商业 LLM 验收**。

---

## 1. Owner F1–F7 定案落地总览

| 决策项 | Owner 已定案规格 | 本 PR 落地位置 | 当前状态 |
|---|---|---|---|
| **F1 = 方案 A** | 真实只读 QMS MySQL（`eaagp_ro`）+ ERP Oracle（`LCCS`）后端；凭据不落地（仅受控安全通道 SecretRef 注入）；严禁 `erp-ssh.json`；明确区分 Stage 1 mock 与真实后端边界 | `.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/templates/env.w4b.placeholder.template`、`w4b-contracts.mjs`、`w4b-run.sh`、§2 | 纯离线脚本与契约已就绪（NOT RUN） |
| **F2 = 方案 A** | 复用本地候选镜像 `deploy-governance:wave2-lab-ad240d5-20261227`（`sha256:43d4638d…`）；保留 `830ec81c…` 为生产与回滚锚点；纯离线核对 `407bc56..ad240d5` 差异 | `templates/docker-compose.w4b.yml`、`w4b-provenance-lock.json`、`w4b-run.sh`、§3 | 纯离线差异核对已完成（0 迁移变更）；无构建/拉取/推送 |
| **F3 = 方案 A** | QMS + ERP 双链路完整闭环：QMS 查 `authorization_decisions`(6 非空字段)+`tool_invocations(SUCCEEDED)`+`runtime_audit_event`；ERP 查 `authorization_decisions`(6 非空字段，不再允许静默 null)+`erp_audit_event` 哈希链及 `decision_id` 关联 | `w4b-contracts.mjs`、`scripts/w4b-dsh-harness.mjs`、`evidence-schema/09-step6-dsh-w4b.schema.json`、§4 | **离线证实 ERP 四空字段为产品代码缺口**；本 PR 零改产品代码、保持严格断言不放水，输出独立产品 PR 建议交 Owner/A-C 裁决 |
| **F4 = 方案 B** | 锁定 Node `v22.23.5` + `@deepseek-ai/dsh@0.2.2-rc.1`（tarball `ad21968a…`）+ 3 个 Linux native optional addons + `Landlock=false`/`bwrap=false` + DSH 内置 fallback；强制保留 `NODE_EXTRA_CA_CERTS` TLS 校验与显式非生产支持免责声明 | `w4b-provenance-lock.json`、`scripts/w4b-compat-probe.mjs`、`w4b-contracts.mjs`、§5 | 纯离线锁定与校验脚本已就绪 |
| **F5–F7 & AC-1** | 仅提交普通测试/文档 PR（不合并）；收口全部 A/C AC-1 观察（80,408 B 修正、旧 RUN/PREP 三锚点、Stage1 过期哈希刷新且只读保护 `stage1-sandbox/` 与 `operator-witness.json` PENDING、Postgres vs MySQL `eaagp_ro` 边界、三扫描 0 + wrapper 日志排除内层 SHA + prestart env 固定） | `w4b-prestart-wrapper.sh`、`templates/prestart.w4b.env.template`、`w4b-redaction-scan.mjs`、`governance/test/item221-w4b-offline-scaffold.test.mjs`、§6 | 纯离线验证与单测全绿；待 A/C 复核 |

---

## 2. F1 = 方案 A：真实只读 QMS MySQL / ERP Oracle 边界与凭据隔离

### 2.1 适配器与 SecretRef 环境变量契约（零明文、零仓库落地）

依据只读源码核验（`governance/src/integrations/qms-mysql-adapter.ts`、`governance/src/integrations/erp-db-config.ts`、`governance/src/integrations/erp-config.ts`）：

- **QMS MySQL 只读**：`QMS_DB_MODE=mysql`、`QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`、`QMS_TOOL_VERSION_ID=tool.qms.search_quality_records@1.0.1`。明文 `QMS_MYSQL_PASSWORD` 会被治理服务直接拒绝（fail-closed）。
- **ERP Oracle 只读**：`ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`、`ERP_DB_CONNECT_STRING=<受控 EZConnect/TNS 占位>`、`ERP_DB_USER=LCCS`、`ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle-ro.json`、`ERP_DB_CLIENT_LIB_DIR=/opt/oracle/instantclient`。明文 `ERP_DB_PASSWORD` 会被直接拒绝（fail-closed）。
- **ERP 写路径保持关闭**：`ERP_WRITE_BACKEND=ssh-program`，且**严禁存在 `erp-ssh.json` 与任何 `ERP_SSH_*` 变量**，确保写工具严格 fail-closed。
- **凭据注入方式**：仅在未来获批独立 3h LAB 窗口期，由环境负责人通过独立受控安全渠道把 `0600` SecretRef 文件投放至宿主机隔离临时目录并只读挂载至隔离容器 `/run/secrets/`；`w4b-run.sh` 仅在内存中提取密码值供 `w4b-redaction-scan.mjs` 执行 host actual-secret 扫描，teardown 即刻销毁且永不回显或入证。

### 2.2 关键凭据隔离表：W3 RO-1 Postgres `eaagp_ro` vs QMS MySQL `eaagp_ro`

| 维度 | Wave 3 RO-1 / W3-A PostgreSQL 只读角色 | Wave 4 W4-B QMS MySQL 只读账号 | Wave 4 W4-B ERP Oracle 只读账号 |
|---|---|---|---|
| **数据库系统** | PostgreSQL 16（治理库 `mfg_governance`） | MySQL 8.0（外部 QMS 业务库 `lcmysql`） | Oracle GP5.1（外部 ERP 业务库） |
| **账号名称** | `eaagp_ro` | `eaagp_ro`（仅同名，完全不同系统） | `LCCS` |
| **权限范围** | 仅 21 张表 / 42 个精确列级 `SELECT` + `default_transaction_read_only=on` | 仅 `qpm_incoming_material_problem` 只读查询 | 仅 `sfb_file` / `sfa_file` / `img_file` 只读查询 |
| **凭据通道** | W3 独立 SCRAM-SHA-256 校验（不入本 PR） | 受控 SecretRef `file:/run/secrets/qms-mysql.json` | 受控 SecretRef `file:/run/secrets/erp-oracle-ro.json` |
| **跨系统复用禁令** | **严禁将 W3 RO-1 Postgres `eaagp_ro` 口令复用于 QMS MySQL `eaagp_ro`（反之亦然）** | 同左；不同系统、不同主权、不同口令 | 同左；且严禁使用 `erp-ssh.json` |

### 2.3 Stage 1 Mock vs W4-B 正式窗口真实只读后端的验收边界差异

- **Stage 1 沙箱（2026-12-29 00:35 CST，A/C PASS WITH OBSERVATIONS）**：运行于 `QMS_DB_MODE=mock`、`ERP_ADAPTER_MODE=mock`、`ERP_BACKEND=mock`、`llmDriver="isolated-deterministic-openai-stub"`，仅验证了沙箱内治理协议、DSH `0.2.2-rc.1` 兼容与工具门决策流，**明确 `realExternalBackendAccepted=false`、`realLlmAccepted=false`、`productionAccepted=false`**。
- **W4-B 正式窗口脚手架（本 PR，NOT RUN）**：严格按 F1=方案 A 锁定 `QMS_DB_MODE=mysql`、`ERP_ADAPTER_MODE=real`、`ERP_BACKEND=oracle-db`（拒绝以 mock 冒充真实外部后端；`w4b-dsh-harness.mjs` 入口与 `evaluateF1BackendConfig()` 均强制校验）；LLM 仍使用隔离 loopback 确定性 stub（`llmDriver="isolated-deterministic-openai-stub"`，`realLlmAccepted=false`），即便未来窗口通过，仍**不称真实商业 LLM 验收、不称 M4 PASS、不称准入或全量验证**。

---

## 3. F2 = 方案 A：复用 `43d4638d…` 与 `407bc56..ad240d5` 纯离线只读核对

### 3.1 镜像绑定与生产回滚锚点

| 角色 | 镜像 Tag | 锁定 Image ID（SHA256） | 源码 Commit | 说明 |
|---|---|---|---|---|
| **W4-B 隔离治理镜像（F2=A）** | `deploy-governance:wave2-lab-ad240d5-20261227` | `sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5` | `ad240d5fbbf9b6ca0e3d93848b4b5629879ab1c1` | 本 PR 脚本/模板唯一绑定的隔离 LAB 治理镜像；`--pull=never --no-build` |
| **生产镜像与回滚锚点** | `deploy-governance:window1-407bc56-20261225` | `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` | `407bc564aab01c3b046a208ead8c23e9365dca65` | 生产运行版本与回滚基线，W4-B 全程零触碰、零替换、零重打 tag |
| **隔离基础镜像** | `postgres:16` / `nats:2.10` | `sha256:dd2bf3ce…` / `sha256:5498ba57…` | — | 与宿主机既有本地镜像一致，零拉取 |

### 3.2 `407bc56..ad240d5`（及 `ad240d5..86ac1114`）纯离线只读差异核对结论

通过纯离线 `git diff --name-status 407bc56..ad240d5` 与 `git diff --stat ad240d5..origin/feat/eaagp001-ontology-skill` 核对：

1. **数据库迁移（`governance/db/`）**：
   - `407bc56`、`ad240d5` 与基线 `86ac1114` 之间**迁移文件改动数 = 0**；全部 88 份迁移（`migration-v1`..`migration-v82` 等共 88 项迁移记录）完全一致，无新增表/列或破坏性 schema 变更。
2. **治理服务产品代码（`governance/src/`，共 13 个文件变动）**：
   - **PR #170（QMS 六字段 `runtimeActor`）**：`qms-mcp-http.ts`、`qms-mcp-server.ts`、`tools/tool-invocation.ts` —— 把服务端派生六字段 `runtimeActor` 写入 QMS 工具门 `authorization_decisions.environment.runtimeActor`（直接消除 Stage 1 在 `830ec81c` 上观察到的 `qmsDecisionWithSixFieldRuntimeActorCount=0` delta）。
   - **PR #172（ERP 写门六字段 `runtimeActor`）**：`erp-decisions.ts`、`erp-types.ts`、`erp-write.ts` —— 写门决策透传同源 `runtimeActor`（**注**：未修改 `erp-mcp-http.ts` 的会话上下文提取逻辑，详见 §4 根因分析）。
   - **PR #174（路由 PEP 非 Grant DENY 落库）**：`pep.ts` —— 路由 PEP enforce 非 Grant DENY 决策落库 `authorization_decisions`，无变更放宽。
   - **PR #180（item 62 ③ admin 空 `tenantIds:[]` fail-closed）**：`asset-lifecycle.ts`、`asset-production.ts`、`assets/release-manifest-authz.ts`、`assets/subresource-boundary.ts`、`market/grant.ts`、`market/listing.ts` —— 收紧平台 admin 无显式租户成员资格时的租户边界（`u.w4b.admin` 在夹具中已显式写入 `user_tenants(user_id, tenant_id)`，完全兼容）。
3. **节点代理代码（`node-agent/`，共 2 个运行文件变动）**：
   - `node-agent/node-agent.mjs`：PR #178（item 201）追加心跳能力 `context.provider.v1` 并导出 `deploy()` 供单测使用；
   - `node-agent/session-protocol.mjs`：item 117 CONTEXT entry metadata 白名单新增 `verificationDigest` / `evaluationRunId`。
4. **`ad240d5..86ac1114`（当前基线 HEAD）差异**：
   - `governance/src/`、`governance/db/`、`node-agent/`、`bundles/`、`Dockerfile` **全部 0 文件变动**（PR #191–#196 仅涉及 `.tasks/`、`docs/ops/` 与测试文件）。因此 `43d4638d…` 与当前基线 HEAD 的运行期产品代码完全等价。

---

## 4. F3 = 方案 A 与纯离线只读排查：ERP 四个空字段根因确证及独立产品 PR 建议

### 4.1 结论摘要

**经纯离线只读源码与 Stage 1 证据交叉核验，确证 ERP `authorization_decisions.environment.runtimeActor` 中 `sessionId`、`taskId`、`grantId`、`delegatedBy` 四个字段为 `null` 是明确的产品代码缺口（横跨 `governance/src` 与 `node-agent` 两层），而非测试脚手架遗漏，也非合法的“LLM 传参解决”问题。**

- **本 PR 纪律**：严禁混入任何产品代码修改；测试断言在 `w4b-contracts.mjs` 与 `scripts/w4b-dsh-harness.mjs` 中**保持严格非空校验不放水**（若直接运行在当前 `43d4638d…` 上，ERP 严格六字段断言必然阻断并返回 `BLOCKED_PRODUCT_GAP_ERP_RUNTIME_ACTOR` / `NOT RUN`，绝不伪造 PASS）。

### 4.2 逐层源码与证据链（精确文件与行号）

| 层级 | 源码 / 证据位置 | 实查事实 |
|---|---|---|
| **1. Stage 1 实测证据** | `evidence-w4-stage1-sandbox-20261228/09c-governance-db-samples.json`（`ad_erp_6d3630e2…`）与 `09-openai-stub-requests.json`（turn 2） | 真实 DSH `0.2.2-rc.1` 发起 `mcp__erp__erp_query_work_order_0a27ca4f842a`，入参为 `{"workOrderNo":"WO-MOCK-KITTED-001"}`；治理库落库 `runtimeActor = {"runtimeIdentity":"runtime:node:node.w4.stage1","tenantId":"tenant-stage1","sessionId":null,"taskId":null,"grantId":null,"delegatedBy":null}`。同一任务中 QMS 调用却在 `runtime_audit_event` 正确归属了 `sessionId` 与 `taskId`。 |
| **2. Governance ERP HTTP 入口（产品缺口 #1）** | `governance/src/integrations/erp-mcp-http.ts:344-359` | `registerErpMcpRoutes` 调用 `authorizeRuntimeOperation` 时**仅**从 `toolCallArgsOf(req.body)`（即 JSON-RPC `params.arguments`）读取 `args.sessionId` / `args.taskId` / `args.grantId` / `args.delegatedBy`，**完全未读取 HTTP 头 `x-eaagp-session-id` / `x-eaagp-task-id`，也未读取 `params._meta['eaagp/sessionId']` / `['eaagp/taskId']`**（对比 `governance/src/integrations/qms-mcp-http.ts:29-31,82-86` 专门支持该 HTTP 头与 `_meta` 声明，并经 `getSessionWithManifest` + `task_run` 服务端交叉校验）。 |
| **3. RIT 权威绑定规则（既有安全设计）** | `governance/src/runtime-identity/authority.ts:392-433` | P1-7 设计明确“RIT token 不携带 `sessionId`/`taskId`；由请求声明 + 服务端 `SessionManifest` 校验”。当 `options.sessionId` 为空时，`context.session` 恒为 `null`，`runtimeActorOf(context)` 必然输出 `sessionId: null, taskId: null, grantId: null, delegatedBy: null`。该 `runtimeActor` 随后同时传给 `authorization_decisions`（`erp-decisions.ts:116-127`）与 `erp_audit_event`（`erp-mcp-server.ts:359`、`erp-audit.ts:331-335`），导致两张表的 4 个会话归属字段同步为 `null`。 |
| **4. ERP MCP 工具 Schema（阻断 LLM 传参）** | `governance/src/integrations/erp-adapter.ts:138-153` | 所有 ERP MCP 工具（如 `erp.query_work_order`）的 `inputSchema` 均声明 **`additionalProperties: false`** 且 `properties` 仅有业务字段（`workOrderNo`）。真实 DSH/LLM 按 MCP 协议无法也不应在业务工具入参中硬塞 `sessionId`/`taskId`/`grantId`/`delegatedBy`（架构上会话上下文应由 `node-agent` 带外头注入，而非交由 LLM 生成）。 |
| **5. Node-agent ERP MCP 注册（产品缺口 #2）** | `node-agent/erp-mcp.mjs:153-168`、`node-agent/node-agent.mjs`（对比 `node-agent/qms-mcp.mjs` 与 `node-agent/qms-task-patch.mjs`） | `erpMcpClientRow(url)` 仅配置 `headers.Authorization`（`Bearer ${process.env.ERP_MCP_TOKEN}`）。与 QMS 的 `qmsMcpTaskContextEnv` + `writeQmsTaskPatch`（按每条 `TaskRun` 写入 `x-eaagp-session-id` / `x-eaagp-task-id` 并在上下文缺失时整行移除 fail-closed）不同，**`node-agent` 对 `erp-mcp-client` 完全没有任务级会话/任务上下文头注入逻辑**。 |
| **6. 为何 B-3 Step5 曾通过 ERP 六字段** | `.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs`（`mcpRequest`） | B-3 Step5 绕过 DSH 直接 HTTP POST JSON-RPC 到 `/api/v1/integrations/erp/mcp`，并人工把 `{ tenantId, sessionId, taskId, grantId, delegatedBy }` 塞进了 `params.arguments`。这仅在直连测试中生效，无法通过真实 DSH `0.2.2-rc.1` 工具调用路径复现。 |

### 4.3 独立产品修复 PR 建议（供 B 另行立项、经 A/C 复核并请 Owner 裁决 `D-W4B-F7`）

由于复用 `43d4638d…`（`F2=方案A`）与“真实 DSH 路径下 ERP 六字段全部非空”（`F3=方案A`）在当前代码基线上存在客观冲突，建议提交**独立产品修复 PR**（绝不混入本测试 PR）：

1. **最小改动范围**：
   - `governance/src/integrations/erp-mcp-http.ts`：对齐 `qms-mcp-http.ts`，优先从 HTTP 头 `x-eaagp-session-id` / `x-eaagp-task-id`（及可选 `params._meta['eaagp/sessionId']` / `['eaagp/taskId']`）读取会话/任务声明，交由 `authorizeRuntimeOperation` 执行严格的 `SessionManifest`（ACTIVE + Lease ACTIVE + tenant/resource/epoch 一致）与 `task_run.session_id` 绑定校验，由服务端派生非空的 `sessionId`/`taskId`/`grantId`/`delegatedBy`（绝不采信未验签/自报的 `delegatedBy` 或 `grantId`）；兼容既有直连调用，或在安全开关下对无头请求显式 fail-closed。
   - `node-agent/erp-mcp.mjs`、`node-agent/qms-task-patch.mjs`（扩展或提取共享任务级 patch 助手）、`node-agent/node-agent.mjs`：在每次 TaskRun spawn DSH 时，为 `erp-mcp-client` 与 `qms-mcp-client` 同步注入 `x-eaagp-session-id` 与 `x-eaagp-task-id`（并在会话/任务上下文缺失时同样整行移除 `erp-mcp-client`/`erp-mcp-tool-scope` 实现 fail-closed）。
2. **必须附带的自动化测试与指标**：
   - `governance/test/`：新增 HTTP header / `_meta` 绑定单测 + 伪造跨租户/错 `task_run`/失效 `SessionManifest` fail-closed 负例 + `erp_audit_event` 哈希链（`hash_version=2`）6 字段非空验链测试；
   - `node-agent/test/`：新增 `erp-mcp` 任务级 patch 注入与缺上下文 fail-closed 移除单测；
   - 验收指标：`authorization_decisions`（`erp.tool.invoke` PERMIT）与 `erp_audit_event`（同一 `decision_id`，`verifyChain().valid===true`）六字段 6/6 非空且与服务端派生值完全一致。
3. **镜像与审批影响**：
   - 该独立产品 PR 需单独经 `npm test` CI + 跨模型 QA + A/C 安全复核 + Owner 批准合并；
   - 合并后须由 Owner 另行批准重建**新隔离 LAB 治理镜像**（即 `F2` 由复用 `43d4638d…` 切换为 `F2=方案B` 新隔离镜像，仍绝不替换生产 `830ec81c…`），并在 `W4B-R1` 冻结中绑定新镜像 SHA256；
   - **待 Owner 书面决策的二选一路径**：
     - **路径 1（推荐，满足 F3=A 严格标准）**：先批独立产品 PR + 新隔离 LAB 镜像构建（`F2→B`），再冻结 `W4B-R1` 与开启 F6 独立 3h LAB 窗口；
     - **路径 2（若坚持零产品改动复用 `43d4638d…`）**：由 Owner 书面修正 F3 验收口径——明确 `43d4638d…` 上对 ERP 仅校验 `erp_audit_event` 哈希链 + `decision_id` 关联 + `runtimeIdentity`/`tenantId`，将 ERP 4 字段非空正式转入后续独立产品 PR 闭环（本测试脚手架在未获书面修订前绝不放宽断言）。

---

## 5. F4 = 方案 B：Node `v22.23.5` / `Landlock=false` / `bwrap=false` 与依赖 Provenance 锁定

> **强制明文披露（不得隐去）**：**仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap。**

| 受控组件 | 锁定版本 / 观察值 | SHA256 / 来源记录 |
|---|---|---|
| **隔离容器 Node.js 运行时** | `v22.23.5`（Debian GNU/Linux 12 bookworm；宿主内核 `6.8.0-111-generic`） | 源自冻结本地治理镜像 `43d4638d…` 内置 Node；无需改宿主内核或系统 Node |
| **DSH CLI / SDK** | `@deepseek-ai/dsh@0.2.2-rc.1`（`EXACT_LOCK`，见 `governance/config/dsh-version.lock`；声明 `engines.node >= 24.9.0`） | Tarball SHA256: `ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6` |
| **Linux Native Addon #1** | `node-addon-require-builtin-linux-x64-gnu@0.1.10` | 离线 Linux x64 前缀锁定可选原生包（单包 tarball/package.json SHA256 待未来 `W4B-R1` 冻结时由 `w4b-compat-probe.mjs` + 离线前缀清单固化，本 PR 不虚构哈希） |
| **Linux Native Addon #2** | `@img/sharp-linux-x64@0.35.5` | 同上（离线 Linux x64 前缀锁定可选原生包） |
| **Linux Native Addon #3** | `@img/sharp-libvips-linux-x64@1.3.4` | 同上（离线 Linux x64 前缀锁定可选原生包） |
| **Linux 沙箱观测** | `landlockInLsm=false`、`bwrapFunctional=false`、DSH 内置 fallback 可运行 | 仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap |
| **TLS 信任链** | 强制 `NODE_EXTRA_CA_CERTS=<LAB_CA_FILE>` 正/负双向实测通过 | 严禁设置 `NODE_TLS_REJECT_UNAUTHORIZED=0` |

---

## 6. A/C AC-1 全部观察收口记录（零覆写旧证据）

### 6.1 W4-B 可行性评估报告字节数更正

- 文件：`planning-wave3-wave4-20261228/wave4-w4b-item221-notrun-dsh-feasibility-assessment.md`
- 实测精确字节数：**`80,408 B`**（更正此前提案中的 `80,407 B` 笔误）；
- SHA256 保持一致：`161705eb6ed12d51c1cbde602abfa45ae17d19d1a532ab15dedce5541611cf61`。

### 6.2 旧 RUN / 旧 PREP 三锚点校验口径与算法差异说明

目标只读保护目录：old RUN `/tmp/eaagp-wave2-20261227-b2`、old PREP `/tmp/eaagp-wave2-20261227-b2-prep`（全程严禁写入、修改或删除）。

| 锚点口径 | old RUN 锚点 SHA256 | old PREP 锚点 SHA256 | 命令与口径差异说明 |
|---|---|---|---|
| **① Metadata Tree（一致锚点）** | `7ae3d4f9223a8885e021bbfed6dbd4c351efac604fb96f63e0dc47984982a550` | `96f8d9f87ae009ffce8ae2f63425c1e23957655010463c505db9c775b5afc341` | `( cd "$dir" && find . -mindepth 1 -printf '%P\|%y\|%s\|%T@\n' \| LC_ALL=C sort \| sha256sum \| awk '{print $1}' )` —— 跨 B-3 / D-0 / Stage 1 完全一致。 |
| **② NUL-safe Content Tree（Stage 1 口径）** | `b1627b382842ace39b633e1a6b7a139cb8fdc180f244baccf762b0c4ac4a2bfa` | `b9f52fc12ad306de3e530d147467e715c4a4a35c6537aeee2cfd4547559f8186` | `( cd "$dir" && find . -type f -print0 \| LC_ALL=C sort -z \| xargs -0 -r sha256sum \| sha256sum \| awk '{print $1}' )` —— 先按 `LC_ALL=C` 对 NUL 分隔相对路径排序再计算 `sha256sum`，安全处理含空格路径（如 `thread-stream/test/dir with spaces/test-package.zip`）。 |
| **③ Legacy 同口径 Content Tree（B-3 / D-0 封存锚点）** | `f3f8a747b5d1bf66e7b67bc5b84613ea476bb1edd4acdbf031f19a2577d52d78` | `2a0fa73b893920dc015dc308dd3f8ae90c1ae82edbe72c6b61a5ef95c8c08d5d` | `w4b-run.sh` 与 `w4b-cleanup.sh` 并列采集 `find ... -print0 \| xargs -0 -r sha256sum \| LC_ALL=C sort \| sha256sum`（先算 `sha256sum` 后按哈希行排序；同时记录相对路径与绝对路径两种变体），与锚点 ①/② 并行核对，彻底消除口径差异导致的误读。*（注：具体 legacy 宿主机精确单行输出需在未来获批窗口首次宿主机预检核对匹配 `f3f8a747…`/`2a0fa73b…`，本 PR 纯离线未连宿主机。）* |

### 6.3 刷新 Superseded Stage 1 最终权威哈希索引（历史目录与 witness 只读不动）

历史目录 `planning-wave3-wave4-20261228/stage1-sandbox/` 与归档 `evidence-w4-stage1-sandbox-20261228/`（含 `operator-witness.json` `PENDING`，SHA256 `e2e8dd8b456eb0f3e599ba3dae70012ff5dc715104fae0181877c2dd15315f7f`）**严格保持只读、零修改、零覆写**。本正式文档以如下 Stage 1 最终实测通过哈希作为唯一权威索引，显式标记旧 `stage1-sandbox/README.md` 与 `STAGE1-DELIVERY-REPORT.md` 中的早先哈希（`71d75adf…`、`45138984…`、`ac880251…`、`6f565002…`）为 **SUPERSEDED**：

| Stage 1 最终受控文件 | 最终权威 SHA256 | 状态说明 |
|---|---|---|
| `scripts/stage1-dsh-harness.mjs` | `9e5141ba4f51c3ab5e5cba752eaa14e0a4614263c107c69592d1e72b4ad4e95f` | 最终 PASS 基线（supersedes `71d75adf…` / `45138984…`） |
| `stage1-run.sh` | `7a2a5cfb3b7560ac37f35898d92db74304faedefe4aa18c6df5a693e51c087b5` | 最终 PASS 基线（supersedes `ac880251…`） |
| `stage1-cleanup.sh` | `6b3e527eeffd31928a11ffcd52ba8372a654688e4fa0eed982b9b4d01c915991` | 最终 PASS 基线（supersedes `6f565002…`） |
| `MANIFEST-SHA256.txt` | `0659a2a2132efbbf03a6a2d825a12fd759627fbba6ec95437e46c2380f0be951` | 17/17 OK 最终清单 |

### 6.4 A/C 运行期加固建议落地

1. **三扫描 0（含 `actualSecretPatternsLoaded > 0` 强守卫）**：`scripts/w4b-redaction-scan.mjs` 增加 `--require-actual-patterns true`，宿主机扫描未加载真实秘密模式时即失败关闭；并同时支持加载隔离运行时临时口令与受控通道 QMS/ERP 只读口令（仅内存态，绝不回显）；再配本地 `w4b-local-redaction-scan.sh` 与 A/C 独立扫描形成三扫描 0。
2. **`operator-witness.json` 保持 `PENDING` 不覆写**：新窗口沿用 `evidence-schema/operator-witness.template.json` 与 pre-teardown witness checkpoint，绝不自签；Stage 1 原封存 `operator-witness.json` 永不覆写。
3. **Prestart Wrapper 日志与内层 SHA 解耦**：`w4b-run.sh` 在生成内层 `FILELIST.txt` / `SHA256SUMS.txt` 时显式排除 `operator-console.log` 与 `operator-session.typescript`；`w4b-prestart-wrapper.sh` 在执行收尾后将 `operator-console.log` 写入独立外层目录并生成 `wrapper-final.sha256`，彻底消除 W3-A 曾出现的外层 wrapper 日志导致内层 SHA 漂移的问题。
4. **Pinned Prestart Env 防止手工输入错误**：新增 `templates/prestart.w4b.env.template` 与 `w4b-prestart-wrapper.sh --prestart-env <file>`，在窗口启动前计算并记录 `W4B_PRESTART_ENV_SHA256`，拒绝未授权占位符（`PENDING_OWNER_F6_APPROVAL`）执行；`W4B_ERP_DB_CONNECT_STRING` 通过命令作用域环境变量传入 `w4b-run.sh`，不进入 CLI argv。
5. **零秘密入 argv / `ps` / PG 日志（AC-2 复核补项收口）**：
   - `w4b-run.sh` 中涉及 `GEN_PG_PASS`、`GEN_APP_PASS`、`GEN_JWT_SECRET`、`GEN_NODE_TOKEN`、`QMS_RO_PASS_MEM`、`ERP_RO_PASS_MEM`、`DELIV_SESSION_*_ESC`、`DATABASE_URL`、`W4B_PG_ADMIN_URL`、`W4B_ERP_DB_CONNECT_STRING` 的全部 4 处 Docker 调用（host redaction scan、`governance-w4b.env` 渲染、migration pass 1/2、DSH harness）统一改为在 `0700` 隔离临时目录写入 `0600` 临时 env 文件并通过 `docker run --env-file <0600>` 传递，严禁任何秘密值出现在 `docker run -e KEY=value` 或进程 argv 中；
   - 每个临时 `0600` env 文件在容器退出后立即 `rm -f` / `rm -rf` 销毁，`DELIV_SESSION_*` 在渲染后立即 `unset`，其余内存秘密变量在最终 host redaction scan 后立即 `unset`；`teardown_w4b_docker()` 与 `10-teardown-boundary.json` 记录脱敏销毁证据（`ephemeralEnvFilesResidual: 0`、`secretsPassedViaArgv: false`，绝不打印文件内容）；
   - `ALTER ROLE eaagp_app WITH LOGIN PASSWORD` 仅经 bash 内建 `printf` 管道至 `psql` stdin，且 `templates/docker-compose.w4b.yml` 对隔离 PostgreSQL 16 显式配置 `-c log_statement=none -c log_min_duration_statement=-1`；
   - `w4b-contracts.mjs`、`verify-w4b-offline.mjs` 与 `governance/test/item221-w4b-offline-scaffold.test.mjs` 新增静态守卫测试（含正例与全部禁例负例），阻断任何秘密值重新进入 argv。

---

## 7. 未决项与待 Owner / A-C 决策清单

1. **[关键阻断决策 — F2 vs F3 产品缺口]** 如 §4 离线源码审计所证，在 `43d4638d…`（`F2=方案A`）上直接运行严格 `F3=方案A`（真实 DSH 路径下 ERP 6 字段非空）会因 `erp-mcp-http.ts` 与 `node-agent/erp-mcp.mjs` 产品缺口阻断。请 A/C 复核 §4 根因证据并提请 Owner 在 `D-W4B-F7` 裁决：**① 另立独立产品修复 PR + 重建新隔离治理镜像（`F2→B`），或 ② 书面调整 F3 在 `43d4638d…` 上的 ERP 4 字段验收边界**。
2. **[待 A/C Gate AC-2 复核与 Owner 合并授权]** 本 PR 仅为未合并普通 PR，须待 CI 全绿 + A/C 只读复核 PASS + Owner 书面批准合并后，方可进入下一阶段。
3. **[待后续单独审批项（当前全部 NOT RUN）]** `W4B-R1` 冻结（含 3 个 Linux native optional addon 精确前缀/tarball SHA256 固化）、新 E-00 签发、独立 3h LAB 窗口（F6，须待今日 W3 窗口彻底清零零并发后另提请）以及 W3-A PASS WO 清理（Owner `H-RO1-2` 决定）。

---

## 8. 后续审计事实同步（2026-12-30，M4-14，不篡改 §1–§7 历史快照）

以下条目仅按已证实的合并提交与只读验收归档同步截至 2026-12-30 的客观状态，**不修改已封存的 attempt3 历史证据原件与 `operator-witness.json`（PENDING）**，且**不拔高为真实商业 LLM、M4 PASS 或生产准入**：

| 事项 | 2026-12-29 §7 原状态 | 截至 2026-12-30 已证实审计事实 | 权威依据 / Ref |
|---|---|---|---|
| **PR #197（本脚手架 PR）** | 待 A/C Gate AC-2 复核与合并 | **已合并**入 `feat/eaagp001-ontology-skill`（`bb36cd09`） | GitHub PR #197 |
| **D-W4B-F7 独立产品修复 PR（PR #198）** | 待 Owner 裁决与另立 PR | Owner 批复 `D-W4B-F7` 选项 A；**PR #198 已合并**（`611b85aae8eaa72b1f407e046e01d5b403f53f48`），修复真实 DSH 路径下 ERP 读工具 `runtimeActor` 4 字段为 null 的产品缺口，并构建新隔离 LAB 镜像 `deploy-governance:wave4-lab-611b85aa-20261229`（`sha256:0e6351809156844ec5168b047dc3c1d0b783e5308233eebb19e24c7a0d2459b8`）；生产回滚锚点 `830ec81c…` 零触碰 | GitHub PR #198 (`611b85aa`) |
| **PR #199（ERP `decision_id` 合约修正）** | — | **已合并**（`7f4b7b0e59c50b8c20ba5f09db5708b5dff889d1`），修正 PR #197 `w4b-contracts.mjs` 误将 `erp_audit_event.decision_id` 与 `ad_erp_*` 比对的缺陷，锁定对齐 `authorization_decisions.environment.pdpDecisionId`（`dec_*`） | GitHub PR #199 (`7f4b7b0e`) |
| **W4-B Formal F6 attempt3 窗口** | NOT RUN（待单窗审批） | **已执行并获 Owner 验收关闭**：运行于 `0e635180…` + runner `7f4b7b0e`，A/C pre-teardown 见证 `AC-W4B-F6-ATTEMPT3-PRE-TEARDOWN-WITNESS-PASS-20261229-b59e4781` 与终态闭环 `AC-W4B-F6-ATTEMPT3-FINAL-CLOSURE-PASS-20261229-1c0279e9` 均 PASS；Owner 于 2026-12-29 16:08 CST 正式验收（`Owner-2026-12-29T16:08CST-DA-item278-e4399-W4B-Accepted-And-W3B-Prep`）记 **`DSH-full-task` = L2 隔离 LAB 实测 PASS（`PASS_LAB_L2_REAL_RO_STUB` / `PASS_LAB_ONLY`）**；teardown 清理 `HOST_TEMP_RESIDUAL=0` | `00-W4B-FINAL-ACCEPTANCE-RECORD.md` (`5ca9e49a…`), `09-step6-dsh.json` |
| **M4-14 Harness 静态元数据修正** | `09-step6-dsh.json` 静态输出 `43d4638d` 与 PR #197 gap 文案 | **已修正（面向后续运行）**：`w4b-dsh-harness.mjs` 支持 `--governance-image-tag`/`--governance-image-id`（默认对齐 `0e635180…`）并按实际 F3 评测结果动态生成 `productGapDisclosure`（通过时标 `RESOLVED_BY_PR198`，不再误印 `CONFIRMED_PRODUCT_CODE_GAP`）；已核验原 UTF-8 字节无损坏并补充 `mandatoryDisclosureEncoding: "utf-8"` 与 `mandatoryDisclosureAscii` 防非 UTF-8 终端乱码。已封存 attempt3 `09-step6-dsh.json` 保持只读不动 | M4-14（本 PR） |
| **仍保持 NOT RUN / 外部阻塞项** | N6 两项、真实商业 LLM、D2、M4 PASS / 准入 | **维持不变**：`N6-node-cached-old-allow-replay` 与 `N6-old-epoch-decision-409` 维持 Owner-accepted NOT RUN；`realLlmAccepted=false`（确定性 Stub）；D2 真实引擎 NOT RUN；M4 维持 **NOT PASS（HOLD）**，`MARKET_*` 保持关闭，生产准入维持 **CONDITIONALLY ADMITTED** | Owner `e4399` |
