# Task Order：EAAGP 二期 P1（Tool / Knowledge / Context 统一治理 + RAGFlow/ContextForge PoC + MKT 最小闭环）

- 批准：Human（2026-11-25，有条件批准冻结 v1.0 Baseline）
- 方向基线：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md`（FROZEN）
- 上游：`docs/planning/EAAGP-PHASE2-方向决策稿-v1.0.md`、`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`
- 治理链：Human → Manager（Lead）→ Architect / Product Designer / Developer / QA
- 分支：`feat/eaagp001-ontology-skill`（延续；如需隔离可建 P1 分支）

## 0. 冻结与变更控制
- 冻结：G1–G4、范围、C1–C5、§3 核心契约（Knowledge 三层 / Tool 解耦 / Manifest REFERENCE / MKT-SEC-RUN / Runtime Identity）、D1–D6、场景 A/B、验收底线。
- 不冻结：ContextForge 选型、RAGFlow 长期路线、图数据库方案。
- 契约变更：Change Request → Manager/Architect/QA 评审 → 版本更新；不得降级安全要求、不得扩大/缩小范围。

## 1. 卡片（P1-1..P1-9）

### P1-1 契约包与 ADR + 场景详细规格（Architect 主责）
**交付**
- 契约/ADR 文档：
  - Asset V2 对 Tool/Knowledge/Context 的复用约束（C1）
  - Knowledge Asset/Version/Index Build 模型与字段（C2）
  - Tool Asset schema（provider/schema digest/permissionRef；MCP Server/Connector/Tool 边界）
  - Manifest KNOWLEDGE/CONTEXT Entry（REFERENCE）字段冻结 + Runtime Resolve 时序
  - MKT/SEC/RUN 权责与状态机（Listing/Application/Approval/Grant/Subscription/Session）
  - Runtime Identity + Delegation Context + 审计 actor schema
- 场景 A/B 详细规格（输入/输出/权限/负向/证据要求），与 P0 ERP 回归边界
- 与现有 P0 实现差距清单（context-studio 复用、Asset 扩展点、MCP 适配器）
**依赖**：v1.0 FROZEN
**验收**：契约评审通过；场景规格可直接开发；P1-2..P1-9 可开工
**禁止**：改业务代码/部署/真实 ERP 写

### P1-2 第二个非 ERP MCP Tool（QMS 优先）统一资产链路（Developer）
- QMS 只读工具 `qms.search_quality_records`（真实系统；无则按备选顺序）
- 完成 Asset→Version→RolePackage→Build→Session Manifest→Runtime→PDP→审计（mock→real）
- 验收：与 ERP Tool 同一治理模型；schema/permission/审计证据
- 依赖：P1-1

### P1-3 Knowledge Asset/Version + RAGFlow Index Build（Developer）
- Knowledge 三层模型落地；RAGFlow Adapter（dataset/document/retrieval）
- Version/Index Build 分离；Digest；检索 API
- 依赖：P1-1

### P1-4 Context Provider 治理 + Provider 实现（Developer）
- Provider 注册/describe/check-access/resolve；至少 1 个真实 Provider（RAGFlow/内部 KB）
- ContextForge 可选 PoC（不作核心验收依赖）
- 依赖：P1-1

### P1-5 Manifest KNOWLEDGE/CONTEXT REFERENCE + Runtime Resolve（Developer）
- Entry 冻结字段；节点加载/解析；授权检索；来源/版本/digest
- 依赖：P1-3、P1-4

### P1-6 MKT 最小闭环（Developer + Product Designer）
- Listing/Application/Approval/Grant/Subscription 状态机 + API + 最小 UI
- 越权/过期/撤销；Grant/Subscription 不替代 PDP
- 依赖：P1-1

### P1-7 Runtime Identity + Delegation + 审计（Developer）
- Token 绑定 tenant/node/audience/scope；短 TTL；轮换/撤销；禁 admin JWT
- 审计 actor 6 字段；PEP 实时授权
- 依赖：P1-1

### P1-8a Legacy Approval 迁移（Developer）
- `/api/v1/approvals` + tenant/role/SoD；双写过渡 + enforce
- 依赖：P1-7

### P1-8b Token/Config 卫生 + 节点包流水线（Developer/ops）
- `C:\eaagp\secrets` 迁移；轮换流程；一条命令构建/发布节点包
- 依赖：P1-7

### P1-9 场景 A/B 真机验收（Manager + QA + Human）
- 两场景真实端到端 + 权限负向 + 审计追溯 + QA 独立终验 + Human 业务验收
- 依赖：P1-2..P1-8b

## 2. 横向验收：Asset Contract Compatibility（贯穿）
Tool/Knowledge/Context 逐一验证 9 项：Asset 创建 → 不可变版本 → Digest → RolePackage → BuildArtifact → Manifest → Runtime 加载/解析 → 权限检查 → 使用记录。

## 3. 里程碑
| Sprint | 卡片 | 出口 |
|---|---|---|
| S1 | P1-1、P1-2(mock)、P1-7 方案 | Tool mock 链路；身份方案可运行 |
| S2 | P1-2 真机、P1-3、P1-4 | Tool 真机 PASS；Knowledge 检索 PoC |
| S3 | P1-5、P1-6 | Knowledge 真实任务；MKT 闭环 |
| S4（条件性） | P1-8a/8b、P1-9 | 证据完整、QA/Human 验收 |

## 4. 约束与红线
- 不新增 ERP 业务功能；ERP 只读回归
- ContextForge 不作硬依赖；RAGFlow 仅测试环境 + 脱敏/合成数据
- 任何真实写（ERP/QMS）需 Human 明确确认；写路径已改 SSH 程序（release/issue4）+ Human 确认门
- 每卡需 QA 独立验收；证据包；NOT RUN 如实标注
- 提交纪律：`git commit -- <路径>`、禁 amend、不混他人改动

## 5. 当前状态
| 卡 | 状态 |
|---|---|
| v1.0 FROZEN | ✅ 2026-11-25 |
| P1-1 | 待启动（Architect） |
| P1-2..P1-9 | 排队 |

## 6. S1 完成记录（2026-11-25）
| 卡 | 状态 | 提交/证据 |
|---|---|---|
| P1-1 契约包 + ADR + 场景规格 | ✅ ACCEPTED | `da12c13`/`88fe080`（8 契约 + 6 ADR + 34 差距） |
| P1-2 Tool 资产链路（v58 + Tool v2 + mock + tool_invocations） | ✅ ACCEPTED | `2013982`/`6a2a449`；tsc=0；P1-2 11/11、p07 136/136、asset 101/101 |
| P1-7 Runtime Identity（RIT/撤销/审计 6 字段） | ✅ ACCEPTED | `b1b1554`；p17-rit 45/45 |
| P1-7b 纯 Bearer RIT | ✅ ACCEPTED | `5a5a428`/`79d9112`；13/13；测试篡改缺陷已修复（非认证绕过） |
| task-90 gw03 预存在测试修复 | ✅ ACCEPTED | `0ba3503`；8/8 |

S1 出口：Tool mock 全链 PASS；Runtime Identity 可运行（shadow 默认）。
S2 待 Human 输入：O-01（QMS 真实环境）、O-02（RAGFlow 部署/数据）。

## 7. S2 进度（2026-11-25 21:00）
| 卡 | 状态 | 提交/证据 |
|---|---|---|
| P1-3 Knowledge 三层 + Index Build + RAGFlow mock | ✅ ACCEPTED | `b370478`（v60）；30/30；tsc=0；p07 136/136 |
| P1-6 MKT Application/Subscription + 最小 UI | ✅ ACCEPTED（待 task-94 收口） | `a98b04a`（v61）；25/25；console 155/155；market 28/28 |
| P1-4 Context Provider 资产化 + 治理 API（mock） | 🔨 进行中 | v62 |
| task-94 P1-6 后置（路由注册/SEC action 登记） | 🔨 派单 | 依赖 P1-6 |
| P1-5 Manifest KNOWLEDGE/CONTEXT + Runtime Resolve | ⏳ 待 P1-4 + O-03/O-02 | — |
| P1-8a/8b、P1-2 真机、P1-9 | ⏳ 待 | O-01/QMS、O-02/RAGFlow |

迁移：v58/v59/v60/v61 已入库；v62（Context Provider）在建。

## 8. S2 完成记录（2026-11-25 21:35）
| 卡 | 状态 | 提交/证据 |
|---|---|---|
| P1-3 Knowledge 三层 + Index Build + RAGFlow mock | ✅ ACCEPTED | `b370478`（v60）；30/30 |
| P1-6 MKT Application/Subscription + UI | ✅ ACCEPTED | `a98b04a`（v61）；25/25；console 155/155 |
| task-94 P1-6 收口（显式注册 + SEC action 决议） | ✅ ACCEPTED | `6414dd7`；43/43 |
| P1-4 Context Provider 资产化 + 治理 API + mock | ✅ ACCEPTED | `1c0e437`（v62）；18/18 |
| P1-5 Manifest KNOWLEDGE/CONTEXT + Runtime Resolve | ✅ ACCEPTED | `979ad22`；35/35（无迁移） |

迁移：v58–v62（Tool 类型 / RIT / Knowledge / MKT / Context）。
S2 出口：Tool mock 全链；Knowledge 三层+Index Build；Context Provider 治理；Manifest REFERENCE+Runtime Resolve（10 检查点）；MKT 闭环。
S3 待：O-01（QMS）、O-02（RAGFlow）真机；O-03（asset-production 接线）；P1-8a/8b；P1-9 验收。

## 9. S4 代码阶段记录（2026-11-25 21:55）
| 卡 | 状态 | 提交/证据 |
|---|---|---|
| P1-8a Legacy Approval 迁移（/api/v1/approvals/legacy + 租户/角色/SoD + enforce） | ✅ ACCEPTED | `8cc9c78`；18/18；tsc=0 |
| P1-8b Token/Config 卫生 + 节点包流水线 + erp-mcp.jwt 退役准备 | ✅ ACCEPTED | `1518470`；包 sha256 可复现；verify 15/15 |
| QA 资产契约兼容性（3×9 矩阵） | 🔨 进行中 | — |

S4 代码阶段完成；剩余：QA 横向验收 → P1-9 真机验收（待 O-01/O-02/O-03 + 节点窗口）。

## 10. QA 横向验收（Asset Contract Compatibility）记录（2026-11-25 22:05）
- 报告：`docs/PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md`
- 判定：**CONDITIONAL**（不得宣布 PASS）
  - Tool 9/9 PASS；Knowledge/Context 第 5 项 **FAIL**（无法经标准构建进入 ReleaseManifest/SessionManifest）
- BLOCKER：
  1. `asset-production.ts` 仍 KB/MEMORY 映射 + `v1.ts` BuildArtifact 无 knowledge/contexts 桶 + 新 producer 无生产调用方 → 场景 A/B 标准路径不可用
  2. HEAD 缺重复 freeze→409（证据依赖工作区未提交改动）
- MEDIUM：freeze 幂等语义、providerRef 正则与示例矛盾、Context Studio 总是过 PDP（行为变化）、validate 端点 skeleton:true/宽松 schema
- 放行：P1-10 接线 + 提交 409 映射 + Architect errata + 追认 PDP 变化 + 干净树复跑
| 2026-11-26 | HUMAN DECISION | Human | **D-A/D-B 由 Human 准备环境**：RAGFlow（D-A）与 QMS 环境+场景（D-B）由 Human 准备；P1-9 计划 v0.1 已建档（`docs/planning/EAAGP-PHASE2-P1-9-验收计划-v0.1.md`），含环境信息清单/验收判据/无环境时 NOT RUN 口径。其余 D-C..D-J（部署窗口/节点升级/enforce/轮换/订阅灰度/RIT）待后续决策 |
| 2026-11-26 | HUMAN DECISION | Human | **D-D～D-J 按 Manager 建议执行**：D-D P1-10+QA 复验后部署（v58–v63）；D-E 节点恢复后升级新包 + RIT shadow→enforce；D-F 部署后观察 1–2 天切 enforce（建议 11-28）；D-G 节点窗口迁移 secrets（`C:\eaagp\secrets`）+ 轮换需 Human 密钥；D-H ERP SSH 口令轮换（Human/ERP 管理员改密后 Manager 更新 SecretRef）；D-I P1-9 验收租户 required=true，生产全局 false；D-J P1-9 前 RIT enforce。计划：`docs/ops/p1-rollout-plan-d-d-to-d-j.md` |
| 2026-11-26 | HUMAN DECISION | Human | **D-D 按 Manager 建议**：QA 复验 PASS 后、今日 18:00 后低峰部署 P1 到生产（governance + v58–v63 迁移 + console dist）。部署脚本 `deploy/deploy-p1.sh`、回滚 `deploy/rollback-p1.sh`（已 bash -n 校验；schema_migrations 实际列为 `filename`，脚本已按此查询） |

## 11. P1 代码阶段收口（2026-11-26 10:30）
- 报告：`docs/planning/EAAGP-PHASE2-P1-代码阶段收口-2026-11-26.md`
- QA 复验 **PASS**（BLOCKER-1/2、MEDIUM-4 关闭；矩阵 24✅+3⚠+0❌）
- 全部 P1 卡（P1-1..P1-11 + task-90/91/94/100/101/102）ACCEPTED
- D-D 部署已 staged：`/tmp/p1-governance.tar.gz` sha256 `d1aa7109…c6d0`（2,013,908B）、`/tmp/p1-console-dist.tar.gz` sha256 `e6f47269…b15d`（299,473B）；脚本 `deploy/deploy-p1.sh`/`rollback-p1.sh`
- 待 18:00 窗口执行；真机 P1-9 待 D-A/D-B 环境 + 节点 E 盘 + D-E/D-G/D-I/D-J
| 2026-11-26 | HUMAN DECISION | Human | **NODE_TASK_REPORT_TOKEN 采用 A：静态 token + 定期轮换**（不过期；轮换写入 runbook；P1 验收期使用；后续 RIT 节点接入后切短期令牌 C）。节点任务卡机制：静态卡放服务器 + 节点 Agent 执行 + 报告 POST `/api/v1/node-tasks/<id>/report` 落 `/opt/eaagp/evidence/node-tasks/`（P1-12） |

## 12. 节点 attestation 修复任务（2026-11-26）
- 根因：`flt_dsh_resource.attestation_state=INVALID_SECURITY`（挑战签名验证失败，11:30:46Z）；推断为修复 resident 路径后 `ARTIFACT_ROOT` 变化导致资源密钥重新生成，治理面仍登记旧公钥
- 处置：node-task-0003（节点取证当前公钥 → Manager 修复注册表 → 重启 node-agent 强制 attest）
- 卡片：`/tools/node-tasks/node-task-0003-resource-attestation-repair.md`
- 取证脚本：`/tools/resource-pubkey-report.mjs`
- 影响：`listPendingSessions` 403 `SHR_ATTESTATION_INVALID`（心跳/ready 正常）；P1-9 前必须修复
| 2026-11-26 | NODE FIX | Manager | **节点 attestation 修复完成**：node-task-0003 取证新公钥（key.d21428fa…）→ 修复 flt_dsh_resource（备份 dsh-resource-20261126-124623.json）→ 补 `SESSION_RESOURCE_ID/SESSION_TENANT_ID` → 重启强制 attest。结果：`attestation_state=VALID`（04:55:08Z，expires 16:55:08Z）、`mkt.session.read` DENY 归零、心跳正常、erp_audit 无新增（D1-C 保持）。同时 v1.1 脚本/卡 v2 已回传发布（sha 02d12776…/f7b5283e…，`5021f03`）。记录：`docs/ops/2026-11-26-node-attestation-repair.md` |
| 2026-11-26 | NODE DONE | Human+Manager | **节点全部收口**：payload 升级报告 05:01:32Z `SUCCESS`（copy-payload=SUCCESS）；attestation `VALID` 续期至 17:02:50Z；心跳 05:03Z；erp 无新增（D1-C 保持）。开机自启由 Human 执行（需节点 schtasks 复核）。D-G secrets 迁移待窗口 |
| 2026-11-26 | OPS CARD | Manager | **D-G 窗口任务已上服务器**：`node-task-0004-secrets-migration`（`/tools/node-tasks/node-task-0004-secrets-migration.md`）+ `migrate-node-secrets.ps1`（sha256 `d7fb8167…9820`，24521 B）。步骤：停 resident → dry-run → 管理员 `-Apply -SetMachineEnv` → 重启 → 验证（secrets 目录/ACL/无明文）→ 回传报告；回滚 `-Rollback -BackupId`。待 Human 安排窗口 |
| 2026-11-26 | D-G DONE | Human+Manager | **secrets 迁移 PARTIAL→功能可用**：secrets 已迁至 `C:\eaagp\secrets`、ACL 收紧（broadAceCount=0）、resident 重启正常、心跳/attestation 正常（VALID 17:10Z）、D1-C 保持（erp seq 95）。**遗留**：`RESIDENT_CONFIG` 仅 User 级（Machine 级待管理员设置，影响开机/SYSTEM 任务）。报告 `node-task-0004.../20261126T051143690Z-...json` |

## 13. RAGFlow 场景 A 语料上传（2026-11-26 13:52）
- 数据集：`eaagp-scenario-a`（id `de1d384e13404aeba04efa14754a619b`）
- 文档 4 份（已上传+解析，progress=1）：
  - sip-3000031742-1604I-A2-barrel1.pdf（7 chunks）
  - sip-3000031743-1599I-A2-spacer1.pdf（7 chunks）
  - sip-3000031744-1600I-A2-spacer2.pdf（6 chunks）
  - lc257a-0200-process-flow.xlsx（19 chunks）
- 检索冒烟：`隔圈 检查手顺 外观 尺寸` → 200，5 hits（返回 SIP 表格内容）
- 上传脚本：`deploy/ragflow-upload-scenario-a.mjs`（容器内运行）
- **实测 API 差异**：RAGFlow v1.0 运行版 createDataset 必填 `parse_type=1` + `parser_id=naive`（`description/chunk_method` 被拒）；P1-13 adapter 的 `parser_id:'general'` 需修正 → 新卡跟进
- 原始文件另存服务器 `/tmp/ragflow-docs`（容器 `/tmp/ragflow-docs`）

## 14. P1 真实适配器部署 + 只读验证（2026-11-26 14:30）
- 部署 HEAD `b8e7269`（06:17:34Z），healthz 200、RestartCount=0、迁移 v58–v63 已存在；备份 `p1-20261126-141633`
- `.env.prod`：RAGFLOW_MODE=remote / BASE_URL / API_KEY_SECRET / PARSER_ID=naive；QMS_DB_MODE=mysql / MYSQL_SECRET
- **QMS 真实读 PASS**：adapter-status（mysql/readOnly/SELECT）→ `searchRecords(3000042352,26092204)` 返回 3 条真实记录（29274/29273/29272，宽度不良/划伤/位置度偏大）
- **RAGFlow 真实读 PASS**：getDataset `eaagp-scenario-a`（4 docs/39 chunks/ds-8201d59d73d7）；retrieve（adopt）3 hits，返回 SIP 原文 + sourceId/contentDigest/score
- QMS MCP + human JWT → 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`（符合设计：仅 RIT）
- 记录：`docs/ops/2026-11-26-p1-real-adapter-deploy-verify.md`
- 待办：节点 RIT 接入（P1-19）、Tool v1.0.1 freeze/重签、场景 A adopt、节点包升级、场景 B E2E
| 2026-11-26 | NODE CARD | Manager | **节点 RIT 升级卡 0005 已上服务器**：`/tools/node-tasks/node-task-0005-rit-node-package.md`；包 `/tools/eaagp-node-pkg-p1-19.zip`（sha256 `8a67c428…de549`，193586 B，70 files，secret scan 0）。步骤：备份→停 resident→解包复制 payload→`secrets/resident.env` 增 RIT 配置（`RUNTIME_IDENTITY_ENABLED=true`、`RIT_SCOPES=qms.tool.invoke,mkt.session.read`、TTL 1800）→启动→验证→回传。待 Human 节点窗口 |
| 2026-11-27 | RIT KEY | Manager | **RIT 签名密钥已配置**（Ed25519，`/opt/eaagp/.runtime/security/rit-private.pem` root 600；`.env.prod` `RUNTIME_IDENTITY_PRIVATE_KEY_FILE`）+ 重建 governance。验证：`runtime.identity.issue` PERMIT @ 01:47:04Z（node.win.1，scope qms.tool.invoke+mkt.session.read），心跳 99×2 PERMIT，`last_seen` 02:03Z。节点 0005 PARTIAL 的 RIT 阻塞已解除（节点自动重试，无需重启）。记录：`docs/ops/2026-11-27-rit-key-provision.md` |
| 2026-11-27 | SCENARIO A | Manager | **场景 A adopt PASS**：`knowledge.mfg-quality@1.0.0`（contentDigest `c9f343cb…`）→ adopt build `kib.24a4b086…` PUBLISHED；dataset `eaagp-scenario-a`（4 docs/39 chunks/ds-8201d59d73d7）；探针 5 hits。**QMS Tool v1.0.1 PUBLISHED**（digest `80039f36…`，评估 passed；provider `mcp-server-qms@1.0.0`）。脚本 `deploy/scenario-a-setup.mjs`/`qms-tool-freeze2.mjs`/`qms-tool-eval-publish.mjs`；记录 `docs/ops/2026-11-27-scenario-a-and-tool-v1.0.1.md`。剩：场景 B RolePackage→ReleaseManifest→SessionManifest→节点 tools/call |
| 2026-11-27 | P1-20 PLAN | Manager | **场景 B 剩余链路已立卡**：共享任务 `task-111`（P1-20 场景 B E2E），执行安排 `docs/ops/p1-20-scenario-b-e2e-execution.md`。已完成：QMS 只读后端、`mcp-server-qms@1.0.0`、`tool.qms.search_quality_records@1.0.1` PUBLISHED、节点 RIT。待执行：RolePackage→BuildArtifact→评估→Release→ReleaseManifest→MKT Listing/Grant→E-01 Session→节点 `QMS_MCP_ENABLED=true`（节点卡 0006 待发布）→真机 `qms.search_quality_records`→证据/QA |
| 2026-11-27 | P1-21 | Manager | **节点卡 0007 已发布**：节点包 `1.0.0-p1-21`（zip sha256 `0537316a…1eda`，200032 B，72 files，verify 15/15 PASS，0 secret findings）+ 卡 `/tools/node-tasks/node-task-0007-qms-context-p1-21.md`（sha `3825e8ea…af67`）。修复：任务级 patch 显式 session/task 头 + 缺失 fail-closed；node-agent 全量 287/287 PASS。待节点窗口升级 → 重跑 TaskRun E2E |
| 2026-11-27 | P1-21 | Manager | **QMS 真机 E2E 通过**：TaskRun `run.1795756794099` → `tool_invocations` SUCCEEDED（`tool.qms.search_quality_records@1.0.1`）、audit `qms.tool.invoke` PERMIT、QMS 真实 3 条记录（29274/29273/29272）。证据 `docs/ops/p1-21-qms-e2e-evidence.md`。修复 commit `36c8a20`（task_run.tenant_id SQL）+ Listing v3 `lst_a10ebe2026544280` + Grant `agr.mwyivwzj1a629ea27e85` + 测试策略/审批种子（已清理）。待 QA 独立验收 |

## 15. P1 场景 B / P1-21 / G1-G2 收口（2026-11-27）

| 日期 | 类别 | 负责人 | 内容 |
|---|---|---|---|
| 2026-11-27 | NODE DONE | Human+Manager | **节点卡 0007 执行完成**：node pkg `1.0.0-p1-21`（sha256 `0537316a…1eda`，200032 B，72 files，verify 15/15 PASS）；报告 SUCCESS（reportId `633abe1a…452a`）；节点日志 QMS 上下文完整、401/0、SESSION_REQUIRED/0 |
| 2026-11-27 | P1-21 DONE | Manager | **QMS 真机 E2E 通过**：`run.1795756794099` → `tool_invocations` SUCCEEDED（`tool.qms.search_quality_records@1.0.1`）、audit PERMIT、3 条真实记录；修复 commit `36c8a20`（42703）+ `17b1056`（G4 归属校验）；证据 `docs/ops/p1-21-qms-e2e-evidence.md` |
| 2026-11-27 | C 方案 | Manager | 真实用户账号审批：Listing v4 `lst_c6bd87bddb524396`（00001509 批）、Grant `agr.mwyrfxpv0d2614928b8b`（00002018 批，SoD 生效）；正向 PERMIT；dataScope 收窄 → DATA_SCOPE_MISSING；撤权 → GRANT_REVOKED |
| 2026-11-27 | G1 收口 | Manager | 6 条 test-seed 审批 → STALE/TEST_FIXTURE（原件保留 + 6 条 audit）；3 条悬空 Grant → REVOKED/ORPHANED_LISTING；3 条夹具 Grant → REVOKED/TEST_FIXTURE_APPROVAL；activation_state 对齐 PARAM_CHANGED |
| 2026-11-27 | G2 收口 | Manager | `run.1795756794099` review_task REJECTED（OBSOLETE_TEST_RUN）、hold RELEASED、run TERMINATED/DENIED、delivered=false；未继续执行 |
| 2026-11-27 | LISTING 下架 | Manager | 4 个测试 Listing → UNLISTED（TEST_FIXTURE_APPROVAL）；v4 Grant 同步 REVOKED；ACTIVE Grant=0、PUBLISHED Listing=0、policy=0 |
| 2026-11-27 | QA | QA Agent | **独立复核 PASS WITH GAPS**：11 项断言成立、无残留授权路径；残留：unlist actor 审计缺失（已补 backfill 审计）、activation_state 偏差（已对齐）、PENDING 夹具（已 REVOKED）、规则未实测触发（后续用例） |
| 2026-11-27 | 归档 | Manager | **场景 B 技术验证完成、生产未准入**：`docs/planning/EAAGP-PHASE2-P1-场景B收口-2026-11-27.md`；四眼审批未实现（requiredApproverCount=1），QMS 保持默认拒绝 |

## 16. P1 纠偏优先级与阶段关闭（2026-11-27，Human 指示）

Human 指示原文要点：按 5 项纠偏优先级核查是否存在、有则加入，把能完成的逐步完成，关闭 P1。以下为逐项核查与处置。

| 优先级 | 纠偏项 | 核查结果 | 处置状态 | 证据/卡 |
|---|---|---|---|---|
| 1 | **关闭 P1-21**（节点上下文→DSH MCP headers；真实数据/版本/digest/PERMIT/审计/负向路径） | 已具备：正向 `run.1795756794099` SUCCEEDED/PERMIT/3 条真实记录；修复 `36c8a20` + `17b1056`；负向：SESSION_REQUIRED、GRANT_CAPABILITY_MISSING、DATA_SCOPE_MISSING、GRANT_REVOKED、NO_MATCHING_POLICY 均有真机证据 | ✅ **P1-21 CLOSED** | `docs/ops/p1-21-qms-e2e-evidence.md`；节点卡 0007 |
| 2 | **补齐场景 A 会话链**（不得以检索探针代替 Runtime Resolve/完整业务验收） | **缺口存在**：当前仅有 adopt build + retrieve 探针；无 Knowledge Entry → SessionManifest → Runtime Resolve → 任务使用的完整链 | ⏳ **P1-C1 新卡（NOT RUN）**：Architect 定义场景 A 岗位包/Manifest；QA 出验收脚本；执行完整链 | 计划见 `docs/planning/EAAGP-PHASE2-P1-9-验收计划-v0.1.md` |
| 3 | **BuildArtifact 工具闭包偏差**（无 ontology 岗位包 `dependency_manifest.tools` 缺失） | **偏差存在**：`v1.ts` 仅 `assets.ontologies` 有值时写 `buildOntologyDependencyManifest`；`docs/ops/p1-20-scenario-b-e2e-execution.md` §10.1 已记录 | ⏳ **P1-C2 新卡（OPEN）**：Architect 冻结 `dependency_manifest.tools` 契约（与 tool-delivery schema 对齐）；最小修复 `POST /build-artifacts` + 回归（含 content_digest 兼容策略）；不得长期口头例外 | 偏差记录 §10.1；`governance/src/v1.ts:377`；`governance/src/tools/tool-delivery.ts` |
| 4 | **分项关闭切换遗留** | D-G：PARTIAL（Machine 级 `RESIDENT_CONFIG`/开机复核待节点）；**D-F：已完成显式 `LEASE_ENFORCEMENT=enforce`**（2026-11-27，backup env sha `a0c5b3cd…`→`044eb636…`，healthz=200）；D-H：BLOCKED（ERP 管理员改密+SecretRef）；D-I：PENDING（验收租户 required=true/生产 false）；D-J：PENDING（RIT `RUNTIME_IDENTITY_MODE` 仍默认 shadow；签发成功≠enforce） | D-F ✅；D-G ⏳（节点卡 0008）；D-H ⛔；D-I ⏳；D-J ⏳（P1-C3/C4） | `docs/ops/p1-rollout-plan-d-d-to-d-j.md` |
| 5 | **当前状态投影 + 测试资产治理** | **缺口存在**：Ops 报告未统一索引；保留测试 Listing/Grant/Session/Assignment 无处置登记 | ✅ **已完成**：新增 `docs/ops/README.md`（Ops 索引）+ `docs/ops/p1-retained-test-assets-registry.md`（保留期限至 2026-12-31、处置证据、清理责任人） | 两文档已提交 |

### 16.1 阶段关闭声明
- **P1 技术/部署阶段：CLOSED**（2026-11-27，Human 指示；代码 P1-1..P1-11 + task-90/91/94/100/101/102 ACCEPTED；D-D 已部署 v58–v63；场景 A/B 技术证据、P1-21 关闭、G1/G2/unlist 收口、QA PASS WITH GAPS）。
- **生产准入：NOT ADMITTED**：真实四眼未实现（`requiredApproverCount=1`）；QMS 工具门保持默认拒绝（`policy=0`）；测试审批/Grant/Listing 均不得作为生产授权。
- P1 关闭**不表示** P1-C1..C5 已完成；上述 Post-P1 必办项按优先级继续，完成前不得宣称“场景 A 业务验收通过”或“生产准入通过”。

### 16.2 Post-P1 必办卡（P1-C）
| 卡 | 内容 | 负责 | 出口 |
|---|---|---|---|
| P1-C1 | 场景 A 完整会话链（Knowledge→RolePackage→BuildArtifact→ReleaseManifest→SessionManifest→Runtime Resolve→任务使用） | Architect + QA | 真机证据 + QA 独立验收 |
| P1-C2 | BuildArtifact `dependency_manifest.tools` 契约冻结 + 最小修复 + 回归 | Architect + Developer | 契约 ADR/errata + 测试 + 新构建产物含 tools |
| P1-C3 | D-G Machine 级 `RESIDENT_CONFIG` + 开机任务复核 | Human + Manager | 节点卡 0008 报告 SUCCESS |
| P1-C4 | D-I 验收租户配置、D-J RIT enforce、D-H ERP SSH 口令轮换 | Manager/Human | 分项验收记录 |
| P1-C5 | 审计/代码缺口：Listing unlist actor 审计、publish authz 误标、`PUBLISHED_LISTING_APPROVAL_STALE` 回归 | Developer + QA | 代码修复 + 用例 |

| 2026-11-27 | P1-C2 DONE | Manager | **BuildArtifact 工具闭包修复完成**：无 ontology 岗位包 `dependency_manifest.tools` 已写入（`role.qms-e2e@1.0.0` → `ba.p1c2.1795779200912` tools=1，字段/digest 与 ReleaseManifest TOOL Entry 一致）；回归 `p1-c2-tool-only-manifest.test.mjs` 2/2；治理面已部署（备份 p1-20261127-193202）。契约：tools 闭包不依赖 ontology 声明，无 tools 时保持 `{patch}` |
| 2026-11-27 | D-G PARTIAL | Manager | 节点卡 0008 **部分执行**：节点侧无管理员权限，Machine 级 `RESIDENT_CONFIG` 未能设置、计划任务未改；D-G 仍 **PARTIAL**（待管理员窗口）。不影响 D-F（已 enforce）与 P1 技术阶段 |

## 17. P1 结项与 Post-P1 Closure Actions（Human 决策 D1–D5，2026-11-27）

- **P1 技术与部署阶段：CLOSED（2026-11-27）**；**生产准入：NOT ADMITTED**。
- 结项记录：`docs/planning/EAAGP-PHASE2-P1-结项记录-2026-11-27.md`

| 决策 | 内容摘要 | 处置 |
|---|---|---|
| D1 | 场景 A 用 `knowledge.mfg-quality@1.0.0` + 质量岗位；验收：检查项正确、来源/版本可追溯、未知不编造、权限控制 | P1-C1（Architect+Developer+QA，2026-12-05） |
| D2 | 暂不授权全局 RIT enforce；先分阶段（验收租户/Tool 范围）并验证 | 方案 `docs/ops/d2-rit-enforce-staged-plan.md`；P1-C4b |
| D3 | 验收租户 tenant-a required=true，其他不变；确认优先级/影响后执行 | 方案 `docs/ops/d3-acceptance-tenant-config-plan.md`；P1-C4a |
| D4 | P1 技术/部署 CLOSED；生产 NOT ADMITTED；未完成转 Post-P1 | 本记录 + 结项记录 §4 |
| D5 | 测试资产保留至 2026-12-31；Manager(lead) 组织，登记执行人 | `docs/ops/p1-retained-test-assets-registry.md`；P1-C6 |

### Post-P1 Closure Actions（摘要；完整表见结项记录 §4）
| ID | 动作 | 责任人 | 截止 |
|---|---|---|---|
| P1-C1 | 场景 A 完整会话链 + D1 四项验收 | Architect+Developer+QA | 2026-12-05 |
| P1-C3 | D-G Machine `RESIDENT_CONFIG` + 开机复核（节点卡 0008） | Human(管理员)+Manager | 2026-12-05 |
| P1-C4a | D3 验收租户配置方案与验证 | Manager+Architect | 2026-12-12 |
| P1-C4b | D2 RIT 分阶段 enforce + 验证/回滚/审计 | Architect+QA+Manager | 2026-12-12 |
| P1-C4c | D-H ERP SSH 口令轮换 | Human/ERP 管理员+Manager | 2026-12-12 |
| P1-C5 | unlist 审计运行时验证 + 审批失效规则回归 | Developer+QA | 2026-12-05 |
| P1-C6 | 测试资产到期复核（保留至 2026-12-31） | Manager(lead)；执行人 lead，复核 QA | 2026-12-31 |

> 阶段关闭不代表生产准入或未完成事项自动通过；D2/D3 生产变更须在方案与验证结果明确后另行申请授权。
