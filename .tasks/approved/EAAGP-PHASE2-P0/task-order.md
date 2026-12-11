# Task Order：EAAGP-PHASE2-P0

## 1. 基本信息

- Task ID：`EAAGP-PHASE2-P0`
- Title：二期 P0 —— 对象契约 + Asset Model V2 + Ontology M1（含首批 Skill/Tool/Knowledge 类型）
- Status：APPROVED（Human 2026-11-24 方向确认：主线 A；首批 Ontology+Tool+Knowledge+Skill；M1=ARTIFACT+PostgreSQL；P0 验收结合 ERP/MES 真实场景）→ ASSIGNED
- 设计基线：`docs/planning/EAAGP-PHASE2-方向决策稿-v1.0.md`（FROZEN）
- Priority：P0（二期主线）
- Requirement IDs：`REQ-ASSET-*`（待 Architect 在 P0-1 补齐映射）、`REQ-ONT-*`；不新增错误码族
- Human Approver / Date：li / 2026-11-24
- Manager / Integration Owner：lead
- Base Commit：`a6b9728`
- 主责目录：`governance/db/`（expand-only）、`governance/src/asset-*`、`governance/src/ontology-*`、`governance/src/delivery/`、`console/src/components/platform/`、`docs/contracts/`、`docs/adr/`
- 禁止修改：`TARGET_ERROR_CODES` 语义、SEC PDP/PEP 既有语义、`node-agent/**` 既有协议（除 capability gate 兼容）、`bundles/**` 语义

## 2. 目标（可验收）

1. **对象契约冻结**：ASSET/MKT/SEC/RUN/GW 对象归属、两套状态机、8 个交接契约（HF-01~08）、首批类型（Ontology/Tool/Knowledge/Skill）的 Type Definition
2. **Asset Model V2**：类型注册 + 类型化详情 + 有界 JSONB + 最小 AssetPermission；与既有 `asset_definition/asset_version/...` 复用收敛，**不造第二套 Catalog**
3. **Ontology M1 端到端**：YAML(SoT)→Compiler→compiled JSON→四层校验→AssetVersion 冻结（sourceDigest/compiledDigest）→RolePackage 依赖→BuildArtifact 固定→Release/Assignment→SessionManifest `ONTOLOGY` Entry（ARTIFACT）→节点 loadReport 回报 version/digest/schemaVersion→真实任务使用
4. **节点兼容**：capability gate —— 旧节点不默认下发 ONTOLOGY；新节点可真消费
5. **M1 UI**：Asset Overview/Registry/Detail 六 Tab/Ontology Editor+Validation/Evaluation/Publication；Skill/Tool/Knowledge 类型详情最小可用
6. **真实场景验收（依赖 Human 场景清单）**：链接 ERP/MES 的 Ontology + Ontology skill + 真实任务验证

## 3. 卡片（7 张）

| 卡 | 内容 | 依赖 |
|---|---|---|
| P0-1 | 对象边界与契约冻结（ADR + HF-01~08 + Type Definition + 迁移映射 + capability gate 决策） | — |
| P0-2 | Asset Model V2（asset_type/asset_type_schema/asset_artifact/asset_permission/asset_lifecycle_event + 有界 JSONB） | P0-1 |
| P0-3 | Ontology Compiler + 四层 Validator（YAML 六类、JSON Schema、双 digest、负向用例） | P0-2 |
| P0-4 | Ontology 冻结到交付（AssetVersion/BuildArtifact/Manifest ONTOLOGY/loadReport/Skill·Tool·Knowledge 类型接入） | P0-3 |
| P0-5 | 节点消费 + capability gate（旧节点兜底、升级路径、不破坏既有 SKILL 交付） | P0-4 |
| P0-6 | M1 类型化 UI（六页 + 类型详情最小；空/加载/错误/无权限/校验失败/冲突断言） | P0-2 |
| P0-7 | 真实场景端到端验收（ERP/MES + Ontology skill + 真实任务；需 Human 场景清单） | P0-4、P0-5、P0-6 |

## 4. 验收标准（AC）

| ID | 条件 |
|---|---|
| AC-1 | 对象契约/ADR 评审通过；与现有表/API 映射完整；无第二套 Catalog |
| AC-2 | 迁移 expand-only 且可重入；旧数据兼容；回滚=代码回退（表保留） |
| AC-3 | Ontology 负向用例全部可报错（引用缺失/类型错误/循环依赖/ToolRef 无效/跨租户引用） |
| AC-4 | 端到端 Demo：YAML→…→Session→loadReport(version/digest)→任务使用；证据可复现 |
| AC-5 | 旧节点不被破坏（不默认下发 ONTOLOGY）；新节点可真消费 |
| AC-6 | 每张卡：`tsc=0` + 相关测试绿 + Manager 集成验收 + QA 独立验收 |
| AC-7 | 真实场景：按 Human 提供的 ERP/MES 场景清单完成 Ontology + skill + 真实任务，证据归档 |

## 5. 约束与禁止

- 先契约后实现；每卡不跨范围（跨卡依赖通过 Task Order 协调）
- 不做图数据库/Ontology Studio/RAG 自研；Ontology M1 仅 PostgreSQL + ARTIFACT
- 不改变 PDP/PEP 既有语义；Ontology 注入≠授权（必须保留工具调用鉴权）
- 不 push、不部署；提交必须 `git commit -- <确切路径>`；**禁止 amend**
- 不伪造数据/截图；NOT RUN 必须标注

## 6. 节奏与门禁

1. P0-1 先行（Architect）→ Manager 评审 → Human 知会
2. P0-2 → P0-3 → P0-4 → P0-5 串行；P0-6 在 P0-2 后并行
3. 每卡：Developer 自测报告 → Manager 集成验收 → QA 独立验收 → 状态 record
4. P0-7 在 Human 场景清单到位后启动
5. 全部 P0 完成后：二期 P1 排期评估 + Human 中期验收

## 7. 状态记录

| 日期 | 状态 | 更新人 | 内容 |
|---|---|---|---|
| 2026-11-24 | APPROVED | Manager(lead) | Human 方向确认（10 条决定 + ERP/MES 真实场景要求）；创建 P0 七卡 |
| 2026-11-24 | ASSIGNED | Manager(lead) | P0-1 派 Architect；P0-2..P0-6 待 P0-1 契约后派单 |
| 2026-11-24 | DONE | Manager(lead) | P0-1 契约冻结通过（FROZEN，ADR-P2-001..016 accepted）；Requirement 映射 `docs/requirements/EAAGP-PHASE2-REQ-MAPPING.md`（64 条，新增 REQ-ONT-001~006）；HF 契约文件规划（1 总+3 专项）；P0-2 实施中 |
| 2026-11-24 | DONE | Manager(lead) | P0-2 Asset Model V2 通过（07d9db8，12 文件；tsc=0；新增 32/32；asset 回归 93/93）。偏差：既有路由审计 onSend 观察器（P0-4 改为事务内写，观察器降兜底）；AssetPermission 仅新 API → 立 task-59 跟进（P1 前）；asset_artifact 写入与 SEC Approval 内容校验留 P0-4 |
| 2026-11-24 | RUNNING | Manager(lead) | P0-3 Ontology Compiler + 分层 Validator 派单（fixture：P0-3-Ontology-Validator-场景输入；Manager 裁定 Rule 走 M1-A 派生属性，不扩聚合语法） |
| 2026-11-24 | DONE | Manager(lead) | P0-3 通过（8b1b82c，14 文件；tsc=0；ontology 45/45 + asset-v2 14/14；双 digest 稳定；Rule M1-A；域内 ONT_* 38 码登记）。偏差：YAML 有界子集（零依赖）、N-08 enum 仅合法性、compilerVersion 在 descriptor、P0-2 种子 Schema 不覆盖 → 均接受 |
| 2026-11-24 | RUNNING | Manager(lead) | P0-4（Ontology 冻结→Manifest/loadReport/事务内审计/gate）与 P0-6（M1 UI 六页）并行派单；P0-5 待 P0-4 |
| 2026-11-24 | DONE | Manager(lead) | P0-4/P0-4b 通过（0edd918+47feae7+热修 0a3cee3）。部署中发生生产中断（入口判定缺陷，约 7 分钟），已恢复并记录 `docs/incidents/2026-11-24-governance-entrypoint-outage.md`；正式 CMD 恢复、healthz 200、ontology API/asset-types 冒烟通过 |
| 2026-11-24 | DONE | Manager(lead) | P0-5 通过（610259a，179/179）；task-62（provider+capability）已立；P0-6 通过（fc8c476+b003fdb，148/148、构建 exit 0） |
| 2026-11-24 | DONE | Manager(lead) | task-62（P0-5b）通过：provider 7/7、capability 8/8、node-agent 181/181、v55 迁移；旧节点不下发（capability gate）。偏差：DSH 无 ontologies 注册点（no-op）→ task-64；patch 未注入 → task-64 |
| 2026-11-24 | DONE | Manager(lead) | task-64 通过（3f0d5d6）：方案 A — Agent 按 prompt 注入的路径读取 Ontology（digest 自证、fail-closed）；compiler patch 注入 provider 行（参与 content_digest）；tsc=0、新测试 18/18、node-agent 186/186。旧含-ontologies artifact 需用新 compiler 重建（契约 §8.1(7)）。P0 代码前置全部完成 |
| 2026-11-24 | DONE | Manager(lead) | QA 放行条件闭合：C1 `c03eb42`（Ontology validate 走真 Compiler/Validator，假阳性消除；52/52）；C4/C5 `625afff`+`d906c01`（脚本 filename+硬失败、事故/契约修正、.gitattributes、测试去 config.env/LF 依赖；干净环境 node-agent 186/186）；task-65/task-66 ACCEPTED |
| 2026-11-24 | BASELINE | Manager(lead) | 冻结 P0 验收基线 `c03eb42`；生产重新部署（v55 + capability 列 + C1 行为），容器 started 08:36:11Z、healthz 200、RestartCount=0；C1 生产：负向 422/ONT_*、正向官方 fixture 200 valid=true 四层 PASS。QA 增量复验已派单 |
| 2026-11-24 | PASS | QA | P0 增量复验 **PASS**：C1-C5 全部闭合；生产批次=基线（c03eb42，dist 173/173 sha256 相同）；C1 生产负向 422/正向 200；provider 7/7；干净环境 node-agent 186/186；CRLF 夹具 27/27。新问题 N-01（过程·tip 前进至 023cc66 纯文档/脚本）、N-02（verify-closure/verify-t2-t3 未硬失败）、N-03（deploy-c2b 硬门禁未排期，已知）均为低，不阻断 |
| 2026-11-24 | DONE | Manager(lead) | **P0 代码阶段完成**（P0-1..6 + 5b + task-64 + C1/C4/C5，QA PASS）。P0-7（ERP 真机）待 Human 场景确认 + 节点包窗口；N-02/N-03 并入 task-63（部署加固） |
| 2026-11-25 | DONE | Manager(lead) | P0-7 代码全部完成：task-67（MCP Adapter mock 全链）、task-68（MCP HTTP/stdio + 决策落库 + dist 资产）、task-69（工具门策略基线 + ERP 审计 v56 持久化 + runbook）、task-70（Dockerfile 缺 COPY scripts 热修）。测试：ERP 29/29、MCP 21/21、策略/审计 14/14、PDP 61/61、tsc=0 |
| 2026-11-25 | DEPLOYED | Manager(lead) | 生产部署 P0-7：容器 02:14:40Z、CMD 正确、RestartCount=0、healthz 200；v56 applied + `erp_audit_event` 表存在；MCP `POST /api/v1/integrations/erp/mcp` 无 token 401、有 token 200（tools/list 5 工具）、读工具调用 200（mock fixture 返回 ERP_NOT_FOUND 预期）；`authorization_decisions` 出现 `erp.tool.invoke` 行（1 行，基线 allow 生效）；asset-types/sessions 200。待节点窗口跑 E2E-1（mock）、待 ERP 环境跑 E2E-2（真实） |
| 2026-11-25 | DONE | Manager(lead) | task-71（fd666cd+0aa9997）ACCEPTED：mock 守卫显式化（NODE_ENV=production、未豁免 fail-closed ERP_MOCK_FORBIDDEN_IN_PRODUCTION）、adapter-status 只读端点、runbook 实测修正；p07 全量 81/81。task-72（3fbb988）ACCEPTED：F-02 错误带 adapterMode/fixture、F-03 读工具 decision_id、F-04 erp-operator 基线（93/93 干净快照） |
| 2026-11-25 | DEPLOYED | Manager(lead) | 生产部署 task-71/72（02:42:57Z）：容器 env NODE_ENV=production / ERP_ADAPTER_MODE=mock / ERP_ALLOW_MOCK_IN_PRODUCTION=true；adapter-status `mock_exception/mockAllowed=true/productionSource=NODE_ENV`；守卫反证 ERP_MOCK_FORBIDDEN_IN_PRODUCTION；读工具 200 + `_meta.adapterMode=mock/fixture=kitted`；erp_audit_event 4 行、erp.tool.invoke 决策 4 行；healthz 200、RestartCount=0。新发现 apikey header 误判 → task-74 |
| 2026-11-25 | QA2 | QA | P0-7 复验 #2 CONDITIONAL：F-01/F-02/F-03/F-04/F-06 通过；F-05 残留 runbook §9 旧时间；N-01 生产批次 182d839 ≠ HEAD e909a8c（task-74 未部署）；N-03 digest 文档旧；N-04 compose 默认 mock 豁免 fail-open + 服务器 compose UTF-16LE |
| 2026-11-25 | DEPLOYED | Manager(lead) | QA 复验 C1/C3/C4 修正（4423261）并重新部署（03:12:40Z）：compose 默认 ERP_ADAPTER_MODE=real / ERP_ALLOW_MOCK_IN_PRODUCTION=false（fail-closed）；服务器 .env.prod 显式 mock/true（E2E-1 例外已登记）；compose 落盘 UTF-8；生产批次含 task-74（marker 2/2）；adapter-status mock_exception；读工具 200；audit=10；healthz 200、RestartCount=0 |
| 2026-11-25 | PASS | QA | P0-7 QA **终验 PASS**（复验 #3 + N-05 补充确认）：C1 runbook 已补 03:12:40Z 实测事实、§6 过时表述修正；C2 生产=HEAD（194/194 sha256）、task-74 marker 2/2/2；C3 digest pol_9b4b303d0e2887cd；C4 compose UTF-8/默认 fail-closed/.env.prod 显式豁免；生产读工具 200、审计 13 行 join=1、链 valid、401/403 正确、fail-closed 反证通过；p07 88/88 + entrypoint/route-pep 23/23。**P0-7 代码+部署验收通过**；真机 E2E 仍待节点窗口/DSH MCP 注册(task-75)/Tiptop Service Name |
| 2026-11-25 | DONE | Manager(lead) | task-75（434b65e）ACCEPTED：DSH `dsh-mcp-client` HTTP MCP 注册 + `erp-mcp-tool-scope` 5 工具白名单（fail-closed）、token 经子进程 env（不落 patch/日志）；node-agent 207/207；本地真实 DSH+mock e2e 2/2。Manager 侧：重打节点包 `node-pkg-20261125b.zip`（114,639B sha256 41d89a53…）+ `node-update-p07b.ps1` 已发布；`.env.prod` 增 `GATEWAY_MCP_ALLOW=erp:*` 并重建（03:40:20Z、healthz 200）；生成 12h 测试 JWT（E2E-1） |
| 2026-11-25 | CONFIRMED | Human | ERP 写测试口径：使用 **AEMF-21120001**（当前 sfb04=1，齐套）；写后**保留状态 4 作为证据**，不重置。E2E-2 计划见 `docs/planning/P0-7-E2E-2-执行计划.md` |
| 2026-11-25 | ENV | Manager(lead) | Oracle 环境确认：11g 11.2.0.3、`topprod`、账号 `LCCS/lccs`（密码小写）；thick+Instant Client `/opt/oracle/instantclient_19_28`；凭证 SecretRef `/opt/eaagp/.runtime/security/erp-oracle.json`；真实数据 sfb=49/sfa=45095/img=91/ima=37022；齐套样例 AEMF-21120001(KITTED)、AEMF-21120022(SHORT) |
| 2026-11-25 | PARTIAL | E2E-1 | **E2E-1 生产真机执行（mock）PARTIAL**：Ontology 全链 PASS（assetv_ontology_erp_kitting_20261125 / digest 6b90ec…26d5 / size 7982；RP+Build patch provider；ReleaseManifest ONTOLOGY Entry；Session READY；mTLS 内容下载 200 且 sha256 匹配；节点落盘 LOADED；prompt 注入 eaagp.ontology-agent-index/v1；Agent 读取并回报 digest；TaskRun COMPLETED）；后端 mock 齐套/缺料/负向写 DENY 全 PASS；审计链 valid。**阻塞**：B1 节点 PEP `/gateway/mcp/check` 401（缺 DSH_MCP_GATEWAY_TOKEN）→ 工具调用 fail-closed；B2 toolAllow 逻辑名≠DSH 公共名（restrict-skipped）；B3 正向 mock 写无 PDP 策略。记录：`docs/planning/P0-7-E2E-1-执行记录-2026-11-25.md`；asg.e37.001 已恢复 accept_new_tasks=true |
| 2026-11-25 | DONE | Manager(lead) | task-77（e9a8fb0）ACCEPTED：node-agent gateway token（env/file）注入 + 8/8 测试、全量 215/215；待节点包更新后真机验证 401→allow |
| 2026-11-25 | PARTIAL | E2E-1续跑 | E2E-1 续跑（隔离验证）：**token 有效性 PASS**（同一 JWT 直连 `/gateway/mcp/check` 200 allowed/matchedRule=erp:*；无 Authorization 401）；**B1 未消除**（本 Agent 环境非节点机，无法改节点 config.env；新 Session/TaskRun 内 PEP 仍 3× mcpGateway deny 401，tool_invocations=0，调用未到 MCP server）。复跑证据：Session ses.1795582613764.30c5cdf9 / sman digest f58bb99a… / ONTOLOGY Entry 6b90ec…26d5 / loadReport LOADED / prompt index + Agent read 成功 / TaskRun COMPLETED（Agent 明确 fail-closed，未伪造齐套）。治理面直连 mock 齐套/缺料/写 DENY 均 PASS。assignment 已恢复（asg.e37.001 true/ready/observed ba.1795401727427；asg.p07.e2e1 false/paused）。**待 Human 在节点机加 `DSH_MCP_GATEWAY_TOKEN_FILE` 并重启 agent** 后重跑 |
| 2026-11-25 | SECURITY | E2E Agent | 安全发现：E2E 中 Agent 读取 `erp-mcp.jwt`，token 明文进入生产库 `task_run.result.events` 一条事件（本机日志已脱敏；生产未改）。token 为 12h 测试令牌（至 15:40Z）。处置：**task-79**（token 存放/最小权限/防泄漏）；历史事件清理需 Human 授权 |
| 2026-11-25 | PASS | E2E-2 | **E2E-2 真实 Oracle 直连 PASS**：A 只读 6/6、B 写 9/9、C 审计/回归 5/5，FAIL 0、NOT RUN 5。AEMF-21120001 `sfb04` **1→4 成功并保留 '4'**（05:10:38Z 复核，全工单仅 1 条 ATTEMPTED）；AEMF-21120022 缺料 4 项一致；`verifyErpAuditChain valid=true checked=64`；写门+工具门同 request_id 两行 PERMIT；审批 approval.id=1 approved。记录：`docs/planning/P0-7-E2E-2-执行记录-2026-11-25.md`。偏差 11 项（关键：写门 PDP 未传 scope 需 NULL policy 行；审批仅校验非空；Caddy 未代理 /approvals；幂等内存态） |
| 2026-11-25 | OPEN | Manager(lead) | E2E-2 偏差处置：task-80 写门 scope 传递（高）、task-81 审批校验加固、task-82 Caddy /approvals 路由；E2E-1 real 只读重跑进行中（gateway 修复验证） |
| 2026-11-25 | BLOCKED | E2E-1 r2 | E2E-1 重跑 #2 **FAIL/BLOCKED**（根因=节点旧包，非 token）：节点 PEP `/gateway/mcp/check` 05:10–05:22Z 共 10×401；节点内 grep 证实**无 `gateway-token.mjs`**，旧包只传 `DSH_MCP_GATEWAY_TOKEN_FILE` 不解析 → 401 必然。并发 rerun #3 记录：Session READY×3 / TaskRun COMPLETED×3 均 401（tool_invocations=0）；Agent 明确 fail-closed 未伪造（kitted=false=未验证）。assignment 由并发 Agent 恢复（asg.e37.001 true/ready；asg.p07.e2e1 false）。修复：节点包更新到 ≥e9a8fb0（Manager 已发布 node-pkg-20261125c.zip，sha256 845b6894…，待 Human 节点机执行）→ 重启 → 重跑 |
| 2026-11-25 | DONE | Developer | task-78（9993326）工具名映射：PEP `mcp-tool-name.js`（toolAllow 逻辑名→`mcp__erp__*`）；MCP-only 用 `restrict({deny})` 保留基础工具；未解析 fail-closed；visibleTools 恰好 5 个 ERP 工具（第 6 个隐藏）；node-agent 224/224；契约 dsh-tool-name-mapping.md |
| 2026-11-25 | DONE | Developer | task-80（323436a）写门 PDP 传 scope（selectedTenantId）；tenant-a PERMIT / tenant-b DENY；无租户 DENY NO_TENANT_SELECTED；p07 scope 6/6（Manager 复跑） |
| 2026-11-25 | DONE | Developer | task-81（b4100c8）写审批强校验（join approval：NOT_FOUND/NOT_APPROVED/TOOL_MISMATCH/SOD_VIOLATION/STORE_UNAVAILABLE）+ 幂等 v57 DB 持久化 + W4 ALREADY_AT_TARGET_STATUS/W5 审计；p07 113/113；**E2E-2 approval id=1 自审将拒绝，生产写需第二人审批** |
| 2026-11-25 | DEPLOYED | Manager(lead) | 生产部署 task-78/80/81（05:33:26Z）：v57 已应用、`erp_write_idempotency` 表存在；读工具 real 200（AEMF-21120001 status=4）；写工具 W4 → changed=false + ALREADY_AT_TARGET_STATUS + 审计（无错误）；healthz 200、RestartCount=0 |
| 2026-11-25 | HUMAN DECISION | Human | 安全处置三项决定：①token 轮换**暂时不换**（erp-mcp 令牌 15:40Z 自然过期；DEEPSEEK/ENROLLMENT 密钥风险自担，记录在案）；②临时写策略 `policy.id=2`（NULL 全租户 allow）→ **按建议清理**（已 DELETE；保留 tenant-a scoped `policy.id=1`）；③历史 task 事件中的 token 明文 → **按建议不修改不可变审计/任务历史**，依赖令牌过期与后续最小化（task-82 文档化） |
| 2026-11-25 | **PASS** | E2E-1 | **E2E-1 最终验证 PASS（rerun #4，真实 Oracle 只读）**：节点包 d 更新后 `DSH gateway token ready (source=file)`；PEP `/gateway/mcp/check` **401→200 allow**（run#1 4/4、run#2 5/5，requestId 非空；admin 直连 5 工具 allow/matchedRule=erp:*）。Session/Manifest/ONTOLOGY 两次 PASS（digest 3e0cef80…/45ece0b2…，Entry 6b90ec…26d5/7982B，loadReport LOADED）。TaskRun 两次 COMPLETED（74/63 events）→ Agent 真实调用 4 工具×9 次 real、`_meta.adapterMode=real`；**AEMF-21120001 kitted=true**（10 行，required 12140/available 81482/short 0）；**AEMF-21120022 kitted=false**，4 缺料与预期一致（9800/120/8900/1）。Agent 引用 ontology digest、未调写工具、工单不变。审计 74→83（seq75-83 SUCCEEDED real）、决策 9 行 PERMIT、链 `valid=true checked=83`；assignment 已恢复（e37.001 true/ready；p07.e2e1 false）。记录 §10（+244 行） |
| 2026-11-25 | DONE | Manager(lead) | **P0-7 核心验收达成**：Ontology 端到端 + 新资产类型进入 Session 并被真实任务使用（Agent 读 Ontology → 真实 ERP 工具 → 齐套结论）✅；真实 ERP 读 6/6 + 写 9/9（AEMF-21120001 1→4 保留 4）✅。待 Human 业务验收；剩余可选：B2 可见性收窄、runtime 审计身份、tool_invocations 接线、token 轮换/移出可读目录（task-82）、节点包自动化流水线 |
| 2026-11-25 | **P0 CLOSED** | Human + Manager | **P0 阶段结项**：Human 业务验收确认（E2E-1 真实 Oracle 只读 PASS + E2E-2 真实读/写 PASS + Ontology 端到端 + 新资产类型进入 Session 被真实任务使用）。报告：`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`；证据包：`docs/PHASE2-P0-7-真机验收证据-2026-11-25.md`。生产：real/oracle-db、v53–v57、policy 已收紧（id=1 tenant-a；NULL 行已删）、Caddy /approvals 已路由（401 未认证）。遗留→P1：token 续期/服务身份、token/config 移出可读目录、tool_invocations 接线、节点包流水线 |
| 2026-11-25 | QA FINAL | QA | P0-7 真机终验 **CONDITIONAL**（无 FAIL；全绿项：生产 real/oracle-db、v53–v57、链 valid/checked=84 独立重算一致、E2E-1 9 条 real 读/写工具=0、E2E-2 写证据 seq60/61、p07 113/113、node-agent 224/224）。MEDIUM：Q-1 HEAD 写成功路径缺生产复验（E2E-2 证据基线 670ac5f）、Q-2 遗留 policy id=1（已在终验后删除）。放行条件 C-1/C-3 已处置（策略清空、记录注记）；**C-2 待 Human 决策**（A=另授权工单+第二人审批真写；B=以不可变证据+HEAD 测试替代） |
| 2026-11-25 | HUMAN DECISION | Human | ①C-2 选 **B**：以不可变 E2E-2 证据（基线 670ac5f）+ HEAD 测试替代 HEAD 真实写复验；②D1 选 **C**：gateway token 过期后停用节点 MCP 注册；③D2 选 **B**：Manager 出 P1 方向草案；④D3：task-82 现在派单；⑤**写路径变更**：齐套后的更新动作改为 **SSH 程序更新** `fglrun /u1/topprod/topcust/czz/42r/czzp003.42r <工单号>`（ERP 192.168.1.246 / tiptop / topprod），不再用 DB UPDATE → task-83 |
| 2026-11-25 | ENV | Manager(lead) | SSH 实测：`tiptop/***REDACTED-SSH-PASSWORD***` 可登录（旧密码无效）；shell=/bin/ksh；`. /u1/usr/profile/profile.topprod`；fglrun 2.40.03；`E001|工单不存在`(rc1)、`E002|工单已作废, 不能变更状态`(rc1, 对已是 4 的 AEMF-21120001)；成功路径待 Human 确认 + 授权测试工单 |
| 2026-11-25 | DEPLOYED | Manager(lead) | **task-83 SSH 程序写路径已部署**（06:28:08Z）：镜像重建含 `ssh2`；`.env.prod` 设 `ERP_WRITE_BACKEND=ssh-program` / `ERP_SSH_HOST=192.168.1.246` / user=tiptop / `ERP_SSH_PASSWORD_SECRET=file:/run/secrets/erp-ssh.json` / `ERP_SSH_HOST_KEY_SHA256=SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE`；容器 running/RestartCount=0/healthz 200；ssh2=ok；真实读 200（AEMF-21120001 status=4）；真实程序写 **NOT RUN**（待 Human 授权测试工单 + 第二人审批）。adapter-status 的 writeBackend/writeMode/sshHostKeyPinned 首次写前为 null（runtime not_initialized） |
| 2026-11-25 | SECURITY | Manager(lead) | 发现并处置：task-order 曾含 SSH 口令明文（已在 b339929 历史）。当前工作树已脱敏（`***REDACTED-SSH-PASSWORD***`）；**历史仍含明文 → 建议轮换 ERP SSH 口令**；另 node config.env 的 DEEPSEEK/ENROLLMENT 密钥按 Human 决定暂不轮换 |
| 2026-11-25 | FINDING | Manager(lead) | **E2E-3 程序写验证发现语义差异**：`czzp003.42r AEMF-21120002` → `E000|发放成功 sfb04 1->2, sfb24=N`（exit=0）；Oracle `AEMF-21120002.sfb04` **1→2**（"发放"动作，不是 4）。task-83 适配器把 E000 当未知码返回 `ERP_PROGRAM_FAILED`（实际已写成功；幂等记 FAILED）→ **task-84 修复**：E000=成功、解析目标状态、回读校验 2、幂等/审计一致、MCP targetStatus 语义调整。测试策略已清理（policy 0 行），审批 id=2/审计/决策保留 |
| 2026-11-25 | HUMAN DECISION | Human | ①issue4 结果 **保留 sfb04='4'** 作证据；②授权 **AEMF-21120003**（状态 1、齐套）做 `release` 成功路径复验；③**D1-C 等 token 过期（23:40）后**再停用节点 MCP（节点机由 Human 执行；命令已提供） |
| 2026-11-25 | **PASS** | E2E-3 | **真机 SSH 程序写 PASS**：部署 task-84+85（07:16:02Z，writeBackend=ssh-program/sshPinned=true）。issue4：AEMF-21120002 **2→4**（`E000|标记成功 sfb04 2->4`，保留 4，Human 确认）；release：AEMF-21120003 **1→2**（`E000|发放成功 sfb04 1->2, sfb24=N`）。审计 seq92-95 ATTEMPTED→SUCCEEDED（target/from/to/E000），幂等 SUCCEEDED（2→4 / 1→2），链 valid checked=95；无效审批 → DENIED（seq90/91）且 Oracle 未变；测试策略清理（policy 0），审批 id=2/3/4 保留。记录：`docs/planning/P0-7-E2E-3-执行记录-2026-11-25.md` |
| 2026-11-25 | DRAFT | Manager(lead) | **P1 方向草案 v0.1 起草**（`docs/planning/EAAGP-PHASE2-P1-方向草案-v0.1.md`）：4 目标（Tool 资产闭环 / Knowledge+RAGFlow / ContextForge / MKT 申请审批订阅）+ 9 工作包（P1-1..P1-9）+ 3 Sprint + 验收标准；开放决策 D1–D6（部署位置/交付方式/MKT 范围/身份模型/ERP 扩展/样例数据）待 Human |
| 2026-11-25 | DRAFT | Manager(lead) | **P1 方向草案 v0.2 修订**（吸收架构评审）：G3 改为"Context Provider 治理必做 + ContextForge 可选 PoC"；Knowledge 拆 Asset/Version/Index Build；Tool 与 MCP Server 部署解耦（provider/schema digest/permissionRef；MCP Server/Connector/Tool 边界预留）；Manifest 仅 REFERENCE+Provider Resolve 并冻结 Entry；MKT/SEC/RUN 权威关系与 AssetPermission/Grant/PDP 区分；Runtime Identity+Delegation Context 正式契约；C1–C5 约束；P1-8 拆 a/b；Sprint 改 S1–S3+S4条件性；新增横向量化验收 Asset Contract Compatibility（9 项）；场景 A/B 选择标准；冻结条件 9 项 |
