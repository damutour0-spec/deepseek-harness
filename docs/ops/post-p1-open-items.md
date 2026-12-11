# Post-P1 未完成项清单（Open Items）

- 日期：2026-12-01（Asia/Shanghai）；**最近更新 2026-12-03：G-F1 → `CLOSED (real SSO verified)`、G-F2 → `CLOSED (A verified 403+code; B verified details)`（真人 SSO 补证 PASS：`00001509`，6/6 `403 FEATURE_DISABLED`，业务表零写入），见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)、[`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md)、[`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md)；AP-2（tenant-a 覆盖行，`D3-20261203-03`）经独立 QA/SEC 复核 SIGNED、并由 Human 于 2026-12-03 确认 → `CLOSED (DB/domain verified; T3/T4 NOT RUN)`（T3/T4 `NOT RUN`、R-1/R-4 保留；O-1 证据目录已由 Ops 加固为 `750 root:root`，加固前后 `sha256sum -c` 一致、34 文件内容零变更），见 [`ap-2-execution-evidence.md`](ap-2-execution-evidence.md) §15、[`sec-qa-ap-2-review.md`](sec-qa-ap-2-review.md)、[`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §四/§六**
- 口径：本清单只汇总**仍开放/未执行/被阻断**的事项，**不执行任何变更**；`P1 阶段 CLOSED`（2026-11-27）不等于生产准入，生产准入仍为 **`NOT ADMITTED`**。
- 范围：P1 结项转入的 Post-P1 Actions + 2026-11-30/12-01 新产生的 G1-B / D1-3 / 四眼 / v2 工件事项。
- 来源：`docs/planning/EAAGP-PHASE2-P1-结项记录-2026-11-27.md`、`docs/ops/post-p1-execution-evidence.md`、`docs/ops/post-p1-decisions-2026-12-01.md`、`docs/ops/g1-b-endpoint-audience-registry.md`、`docs/ops/sec-g1-b-remediation-review.md`、`docs/ops/d1-3-production-review-package.md`、`docs/ops/four-eye-real-acceptance-card.md`、`docs/ops/b-full-console-four-eye.md`、`docs/ops/g-f1-grant-gate-default-failclosed.md`、`docs/ops/g-f2-application-submit-grant-gate.md`、`docs/ops/ap-2-tenant-subscription-application.md`。
- 更新规则：状态变化时同步本文件与对应证据文档；**不得**把测试/夹具结果写成生产准入，**不得**为关闭本清单而改审批人数、绕过 SoD、修改 `.env.prod` 或生产数据。

## 0. 状态图例

| 状态 | 含义 |
|---|---|
| `NOT RUN` | 已定义但未执行；无通过结论 |
| `READY / NOT RUN` | 前置条件已就绪，等待 Human/窗口/真人执行 |
| `BLOCKED` | 存在明确阻断（权限/环境/人数/授权），当前不可推进 |
| `PARTIAL` | 部分完成，剩余项未验收 |
| `DEFERRED` | Human 决定暂缓，暂缓不等于通过 |
| `OBSERVE` | 仅观察/残余风险，不阻塞、不关闭 |
| `FIXED` | 代码/测试/文档已完成（生产未部署，不等于生产验收） |
| `OPEN` | 已登记的缺陷/发现仍未关闭（可同时处于“代码已修复、生产未部署”状态） |
| `UNKNOWN` | 本次仅文档核对，无法确认生产事实，需复核 |

## 1. 总览

| ID | 事项 | 状态 | 责任 | 目标/截止 | 主要依赖 |
|---|---|---|---|---|---|
| G1B-C1 | `RUNTIME_IDENTITY_MODE=enforce`（G1-B SEC 前置 C1；即 D2 分阶段 enforce） | `PREPARED / NOT RUN`（变更包 v0.1 已就绪，未执行） | Human（授权）+ Architect + QA + Manager | 2026-12-12（P1-C4b） | D2 方案批准、部署窗口、身份映射/拒绝路径/回滚演练/审计；见 `c1-enforce-readiness-package.md` |
| G1B-C4 | AC7/AC8：生产部署 + `.env.prod` sha/healthz/容器 env 对比、回滚演练、Four-Eye | `NOT RUN` | Human/Ops + QA | 2026-12-12（P1-C4b） | 生产变更授权、维护窗口、回滚演练环境 |
| FOUR-EYE | 真实双人四眼验收（Listing + Grant，tenant-a） | **`PASS`**（服务端两链；2026-12-02；E1 截图已入库，JSON/设备独立性未验证） | 三名真人 + Ops + QA | 已完成 2026-12-02 | 证据 `four-eye-real-acceptance-evidence.md` |
| G-F1 | Grant 写口在 `MARKET_GRANT_ENABLED` UNSET 时默认开启（fail-open） | `CLOSED (real SSO verified)`（2026-12-03；代码+测试+部署+真人 5/5 403；SEC/QA 复核 `CONDITIONAL PASS` → D-1/D-2/D-4 修正后关闭） | Developer + SEC | 已关闭（2026-12-03） | 修复见 `g-f1-grant-gate-default-failclosed.md`；部署见 AP-1；真人证据 `ap-1-real-sso-evidence.md`；复核 `sec-qa-ap-1-real-sso-review.md` / `qa-ap-1-real-sso-countersign.md` |
| G-F2 | Application 提交绕过 `MARKET_GRANT_ENABLED` 间接创建 Grant（G-F1 残余 R-1） | `CLOSED (A verified 403+code; B verified details)`（2026-12-03；A 真人验证 403+code；`details.gate/operation` 由 B 夹具同镜像验证） | Developer + SEC | 已关闭（2026-12-03） | 复评见 `sec-g-f2-review.md`；真人证据 `ap-1-real-sso-evidence.md`；关闭措辞见 `qa-ap-1-real-sso-countersign.md` |
| AP-1 | 生产基线升级（v64 + G-F1 + G-F2；干净候选 `ap1-clean` = `92f05d7`） | **`EXECUTED / PASS`**（2026-12-02 窗口；镜像 `48684e18…`、迁移 70、G-F1/G-F2 403；**A 真人 SSO NOT RUN**） | Human（授权）+ Ops | 已完成 2026-12-02；AP-2 已 CLOSED（2026-12-03）；C1 需单独授权 | `ap-1-deployment-evidence.md`、`ap-1-scope-analysis.md`、`ap-1-candidate-release.md`；A 真人 SSO 2026-12-03 补证 PASS（见 `ap-1-real-sso-evidence.md`） |
| D1-3-PROD | D1-3 相关性阈值 + 证据不足拒答的生产启用 | `DEFERRED`（生产未启用） | Human（批准范围）+ Architect + Ops | 待 Human 决策 | 范围/误拒答上限、Agent/UI 终止性契约、监控、回滚演练、HTTP 端到端；D1-3-OBS 代码已 `FIXED`（`3cf7b0b`，**不在 AP-1 干净候选内、未部署**） |
| D-H | ERP SSH 口令轮换 + SecretRef 更新 | `DEFERRED / RISK ACCEPTED`（2026-12-02 Human 决策；复审 2026-12-31） | Human/ERP 管理员 + Manager | 2026-12-31（复审） | 延期期间禁止绕过流程单边改 ERP 口令 |
| PG-PWD | 生产 Postgres 口令轮换（上线前加固项） | `PREPARED / NOT RUN`（窗口已同意，执行未放行） | Ops + Human | 单独窗口已同意（2026-12-01，时段待定） | 维护窗口、`.env.prod`/compose 双人变更、备份与回滚点 |
| V2-MKT | v2 工件市场链（Listing → Grant → Session → TaskRun/QMS） | `BLOCKED`（按决策 C 暂不完成） | Human（第三名审批人/例外）+ 执行 Agent | 待 Human 另行安排 | 第三名真实 active 审批人；四眼 2 票 + SoD |
| FIXTURE | 残留夹具/测试资产（v2 尝试的 Listing/审批、保留测试资产） | `PARTIAL`（按决策 A 保留） | Manager(lead)/lead + QA + Ops | 审批 2026-12-02T01:45:20Z 自然过期；资产 2026-12-31 | 审批过期机制、API 清理能力、Human 处置决定 |
| G1-OL（原 OBS-1/5/6/7） | G1-B SEC 观察项 O-1 / O-5 / O-6 / O-7 + 威胁模型 L3 | `FIXED`（代码+测试+文档，2026-12-01；**未部署**；O-7 记录为 NOT POSSIBLE） | Developer | 无 | 证据：`g1-b-endpoint-audience-registry.md` §12、契约 §11.7 |
| P1-C3 | D-G：节点 0008 Machine 级 `RESIDENT_CONFIG` + 开机任务复核 | `PARTIAL` | Human（管理员窗口）+ Manager | 2026-12-05（已临近） | 管理员 UAC 执行 `fix-0008-elevated.ps1` 并重报 SUCCESS |
| P1-C4a | D3 验收租户配置（仅 `tenant-a` `required=true`） | `CLOSED (DB/domain verified; T3/T4 NOT RUN)`（2026-12-03 Human 确认；`D3-20261203-03` 写入 1 行、`revision=1`、元数据完整；T2 仅 tenant-a 生效、T5 无副作用；T3/T4 保持 `NOT RUN`） | Manager + Architect + Human | 已关闭（2026-12-03；原 2026-12-12） | 独立复核 **SIGNED** + Human 确认；残余 T3/T4 `NOT RUN`（另窗口补测，不阻塞关闭）、R-1/R-4 |
| P1-C5 | `PUBLISHED_LISTING_APPROVAL_STALE` fixture 回归（unlist 正向已做） | `PARTIAL` | Developer + QA | 2026-12-05（已临近） | 需要真实 `PUBLISHED` Listing 夹具 + 受控窗口 |
| P1-C6 | 测试资产到期复核（保留至 2026-12-31） | `NOT RUN`（未到期） | Manager(lead) 组织；lead 执行；QA 复核 | 2026-12-31 | 到期复核：无 ACTIVE Grant / 无 PUBLISHED Listing / 无放行 policy |

> G1B-C1 与 P1-C4b（D2）是同一件事的 SEC/结项两个编号，不在两张表重复计数；D3 与 D2 的配置键/优先级需一起设计（见 `d2-rit-enforce-staged-plan.md` §3、`d3-acceptance-tenant-config-plan.md` §1）。

## 2. 生产准入阻塞项（G1-B / SEC）

### 2.1 G1B-C1：RIT enforce（`RUNTIME_IDENTITY_MODE=enforce`）

- **现状**：`RUNTIME_IDENTITY_MODE` 维持 `shadow`；未切 enforce。G1-B 代码/测试已 SIGNED，SEC 结论仍 `CONDITIONAL / NOT ADMITTED`。
- **为什么没做**：属 D2 部署授权范畴；需先完成分阶段 enforce 方案、身份映射、拒绝矩阵、回滚演练、审计验证，再申请生产变更。
- **责任**：Human（授权）；Architect（方案/配置键）；QA（验证矩阵）；Manager（集成）。
- **依赖/前置**：
  1. D2 方案（`docs/ops/d2-rit-enforce-staged-plan.md`）批准，明确 S1 范围（tenant-a 或单一 Tool）；
  2. 若需按租户/Tool 局部 enforce，先冻结配置键与优先级——**D3 已冻结可复用**（`tenant_config`，租户 > 全局 > 默认；
     见 ADR-0022）；`RUNTIME_IDENTITY_MODE` 作为新键仍需单独登记/评审/测试；
  3. 回滚脚本与演练、`runtime_audit_event`/`authz_log` actor 六字段证据；
  4. Human 生产变更授权与窗口。
- **验收证据**：拒绝路径全绿（无/过期/错误 audience/scope/跨租户/撤销 epoch）、身份映射 100% 命中、回滚耗时与影响面、审计行。
- **来源**：`sec-g1-b-remediation-review.md` §12.4；`g1-b-endpoint-audience-registry.md` §11.5；`post-p1-http-enforce-deferred.md`。

### 2.2 G1B-C4：AC7/AC8 生产边界与回滚演练

- **现状**：`NOT RUN`。未部署 G1-B 改动、未对比生产 `.env.prod` sha、未采 healthz/容器 env、未做回滚演练；Four-Eye 生产变更未发起。
- **责任**：Human/Ops（窗口与部署）；QA（AC7/AC8 复核与回滚演练记录）。
- **依赖/前置**：G1B-C1 的同一部署窗口；`.env.prod` 备份与双人变更；回滚方案（revert 代码 + 重建镜像，无迁移）；部署后 401/403 与审计对照。
- **验收证据**：部署前后 `.env.prod` sha/行数、healthz、容器 env、`RUNTIME_IDENTITY_MODE`、抽查询响应、回滚演练耗时与结果。
- **来源**：`g1-b-endpoint-audience-registry.md` §7 AC7/AC8、§11.5；`sec-g1-b-remediation-review.md` §12.4。

### 2.3 G1-OL（原 OBS-1/5/6/7）：SEC 观察项与 L3（2026-12-01 整改）

| ID | 内容 | 现状 | 证据 |
|---|---|---|---|
| L3 | 受众拒绝审计缺 `sessionId/taskId/grantId/delegatedBy`/越界 `tokenAudience` | **FIXED**：只采信「已验签 token + 请求声明 + Manifest 复核」；未验证声明不落库；越界 `aud` 记 `tokenAudience` + `tokenAudienceRegistered=false`；enforce/shadow 共用审计入口 | `g1b-audit-denial-correlation`、`p17-rit-pep` RI-03b；§12.1 |
| O-1 | `resource` 只存模板靠调用点保证；`details` 展开顺序可被覆盖；`requestId` 明文不落库 | **FIXED**：调用点只传 `resolution`，`resource`/诊断字段由入口自建；服务端事实最后展开；`details.requestIdTag`（确定性非明文，可反查） | `g1b-audit-input-bounds`、`g1b-audit-denial-correlation`；§12.2 |
| O-5 | 未路由拒绝**行数**随请求数增长 | **FIXED**：按 `(tenant, identity, resource)` 窗口限速（20 行/60s；2026-12-02 起 resource 维度不含 METHOD），超限只累加并在下一窗口首行写 `denialAggregation`；**401 不变** | `g1b-audit-denial-correlation`、`p1-7b` 生产装配；§12.3、§12.9 |
| O-6 | `details.requestUrl` 保留 query 前 512 字符、未脱敏 | **FIXED**：敏感键值 → `[REDACTED]`、其余值逐项 ≤64、整体 ≤512，标记齐全；`resource` 永不含 query | `g1b-audit-input-bounds`、`p1-7b`；§12.4 |
| O-7 | `maxParamLength` 414 在路由器层发生、无审计行 | **NOT POSSIBLE（应用层，已实测）**：钩子/错误处理器全部不执行；`frameworkErrors` 会接管全部框架错误并改变装配方式，未采用；414 仍照常拒绝 | `g1b-o7-max-param-length`；§12.5 |

- 复查补遗（2026-12-02，`sec-g1-ol-review.md` R-1/R-2 + O-2）：**O-2 FIXED**（`details.requestUrlOriginalLength`，仅长度事实）；**R-1 FIXED**（限速键去掉 METHOD，20 行/60s 为真实每主体上限）；**R-2 FIXED**（L3 关联复核移到限速准入之后，被抑制行不再读会话 DB）。证据：`g1b-audit-input-bounds` 10/10、`g1b-audit-denial-correlation` 12/12、`p1-7b` 17/17；见 `g1-b-endpoint-audience-registry.md` §12.9。
- 另：O-3/O-4 **已关闭**（2026-12-01）；O-8 **未复现**，仅保留观察。
- **未部署**：`RUNTIME_IDENTITY_MODE` 维持 `shadow`，`.env.prod`/compose/生产 gate 均未改；本整改不等于生产准入。
- **来源**：`g1-b-endpoint-audience-registry.md` §12、契约 §11.7、`sec-g1-b-remediation-review.md` §11。

## 3. 生产准入阻塞项（业务/策略）

### 3.1 FOUR-EYE：真实双人四眼验收（Listing + Grant）——`PASS`（服务端两链，2026-12-02）

- **现状：`PASS`（服务端两链事实）**。受控窗口 `2026-12-02 10:39:17–11:21:28 CST`：
  - Listing：审批 `apr.mx5ixx4b.48a8f17292e649b6` `APPROVED`，`required/received/distinct=2/2/2`，票主体
    `00001509`+`10043051`，申请人 `00002018` 未投票，`payloadHash=MATCH`；Listing `lst_ea9146dd4dfa4900` 已发布后 `UNLISTED`。
  - Grant：审批 `apr.mx5jmjan.3504407abfb94405` `APPROVED`，`2/2/2`，票主体 `00002018`+`10043051`，申请人
    `00001509` 未投票，`payloadHash=MATCH`；Grant `agr.mx5jmjad76099a2bc060` 已 `ACTIVE` 后 `REVOKED`。
  - 关窗：`.env.prod` 回到基线 `044eb636…`、`BYTE_IDENTICAL=true`、`MARKET_*`=0、容器 gate `UNSET`、
    Listing 写口 `403 FEATURE_DISABLED`、healthz 200。夹具清理在关窗前完成（审计 1517/1518）。
- **E1 身份截图（2026-12-02 入库）**：三人身份截图见
  [`docs/evidence/four-eye-2026-12-02/`](../evidence/four-eye-2026-12-02/README.md)，逐字核对为
  `00002018`（`admin, mkt-grant-approver`）/ `00001509`（`admin, mkt-listing-reviewer`）/
  `10043051`（`mkt-listing-reviewer, mkt-grant-approver`），均 `tenant-a`，与配置三方一致。
  **不足**：`/auth/me` JSON 未入库、「不同设备/会话」未被技术性证明 → E1 记 **截图部分 PASS / JSON 与设备独立性 `NOT VERIFIED`**。
- **责任**：三名真人（`00002018` Listing 申请人 / Grant 审批人；`00001509` Grant 申请人 / Listing 审批人；
  `10043051` 两链第二审批人）；Ops 开/关窗；QA 证据复核。本 Agent 未创建审批、未投票、未代签。
- **残余/未覆盖**：负向路径（同人第二票 `409`、申请人自批 `403`、nonce 复用）、`REJECT`、分页、withdraw **NOT RUN**；
  审计无 `allowed=f` DENY 行；G-F1 于关窗时点（2026-12-02）仍 `OPEN`（当时 Grant 写口 fail-open、探针未返回 403），已于 2026-12-03 关闭（见 §4.3）。
- **不等于准入**：四眼 `PASS` 只证明两链治理流程可执行，**不构成**生产准入（§7）。
- **来源**：[`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §1–§10；
  [`four-eye-real-acceptance-card.md`](./four-eye-real-acceptance-card.md) §7/§8；
  [`four-eye-window-plan-a-2026-12-02.md`](./four-eye-window-plan-a-2026-12-02.md)；E1 证据包 README。

### 3.2 D1-3-PROD：相关性阈值 + 证据不足拒答的生产启用

- **现状**：评审准备完成；生产 **gate off**（`KNOWLEDGE_RELEVANCE_*` 未设置，`relevance.gate=off`）。Human 2026-11-30 决定：实现/tenant-a 校准通过，批准评审准备，**暂不批准生产启用**。
- **关键事实**：扩展 29 条查询中 `0.35` 误拒答 22.2%（4/18）、无关 6/6 拒答；`0.30` 会回答同领域伪相关问题；单阈值无法同时满足英文/中文同义/伪相关。
- **依赖/前置**（见评审包 §7.5）：
  1. Human 批准范围（仅 `tenant-a` + `knowledge.mfg-quality@1.0.0` + 中文问法？）与可接受误拒答上限；
  2. `policyVersion`、变更单、双人审批、`.env.prod` 备份；
  3. 监控面板/告警（拒答率、top score、NO_EVIDENCE、Provider/ACL）；配置非法埋点已由 D1-3-OBS 补齐（`invalidConfig` 响应/审计 + WARN），面板/规则仍待接；
  4. Agent/UI 实现 §4 终止性拒答契约并通过消费方测试（契约已固化：[d1-3-agent-refusal-termination.md](../contracts/d1-3-agent-refusal-termination.md)；实现 NOT RUN）；
  5. HTTP 端到端 + 回滚演练（验收环境），确认 `BYTE_IDENTICAL` 与 `gate=off` 回滚；
  6. 首日 canary（仅 tenant-a，观察 24h）。
- **责任**：Human（范围/上限）；Architect（策略/契约）；Ops（env/监控/窗口）；前端/Agent（拒答展示与终止性）；QA（演练/证据）。
- **来源**：`d1-3-production-review-package.md` §7–§8；`p1-d1-3-relevance-refusal.md`；`post-p1-execution-evidence.md` §13。

## 4. 安全/运维未完成项

### 4.1 D-H：ERP SSH 口令轮换 + SecretRef 更新

- **现状**：`DEFERRED / RISK ACCEPTED`（2026-12-02 Human 决策）。D-H 暂不执行；接受旧口令继续有效的风险；**复审日期 2026-12-31**；批准人：Human（li）。runbook/检查脚本已就绪（[d-h-erp-ssh-rotation-runbook.md](d-h-erp-ssh-rotation-runbook.md)），可随时按窗口执行。
- **延期约束**：不得绕过流程单边修改 ERP `tiptop` 口令；如 ERP 管理员需改密，必须先通知 Manager 同步 SecretRef，否则写工具将中断。
- **依赖/责任**：Human/ERP 管理员排期（谁改、何时改）；Manager 协调；改密后更新 `erp-ssh.json`（root 0600）并 `docker compose ... up -d --force-recreate governance`（每次程序写新建 SSH 连接，无需重启连接池）；验证连通性、工具调用与审计；无明文入库。
- **证据**：轮换记录（时间/操作人/凭据类型/新旧值 sha256 前 12 位，不写明文）、连通性/审计验证、回滚截止。
- **来源**：`p1-rollout-plan-d-d-to-d-j.md` §5；`post-p1-task-cards.md` P1-C4c；`p0-7-deploy-runbook.md` §12.2。

### 4.2 PG-PWD：生产 Postgres 口令轮换（PREPARED / NOT RUN）

- **现状**：`PREPARED / NOT RUN`。2026-12-01：runbook v0.3 已就绪（[pg-password-rotation-runbook.md](pg-password-rotation-runbook.md)）；Human 已同意使用**单独维护窗口**（仅窗口隔离，**执行未放行**、未指定时段）。未登录生产验证当前口令强度，也未找到生产 PG 口令轮换的执行记录；`docs/验收环境准备-2026-11-16.md` 中的 `mfg/mfg` 是本地验收示例，**不得据此推断生产**。开窗前需先解释 runbook §1.5 的 **OBS-1**（`.env.prod` 于 2026-12-01T01:45:21Z 被整体重写，来源未登记）。
- **为什么列入**：生产准入前应对数据库口令做一次显式加固/确认；若已轮换，应补台账与证据，避免“以为轮换过”。
- **依赖/责任**：Ops + Human；维护窗口；`.env.prod` 与 compose 双人变更；先备份并记录回滚点；重建 `deploy-postgres-1`/`deploy-governance-1` 后验证 healthz、连接、读写 smoke、迁移状态不变；**不得**在文档/日志写明文口令。
- **验收**：轮换台账（只记 sha256 前 12 位）、变更前后 `.env.prod` sha/行数、healthz、连接/读写验证、回滚点；如确认已轮换，补“已轮换”证据并关闭。
- **来源**：`pg-password-rotation-runbook.md`（v0.3，只读核对，含 OBS-1/OBS-2）；本次 T4 文档核对（**无执行证据**）；`云服务器部署-C方案-2026-11-17.md`（口令要求）、`验收环境准备-2026-11-16.md`（仅本地示例）。

### 4.3 G-F1：Grant 写口空值默认开启（fail-closed 修复，CLOSED (real SSO verified)）

- **现状**：`CLOSED (real SSO verified)`（2026-12-03）。代码、测试、文档已完成；已随 AP-1 部署到生产（`92f05d7`，镜像 `sha256:48684e18…`），SEC 代码复评 **PASS**（`sec-g-f1-review.md`）；2026-12-03 真人 SSO 补证 **5/5 写入口 `403 FEATURE_DISABLED`**（`00001509`，业务表零写入；见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)）。SEC 复评的总体 CONDITIONAL 两项（未部署、G-F2 未裁决）已分别由 AP-1 部署与 G-F2 复评补齐；SEC/QA 只读复核结论为 `CONDITIONAL PASS`，D-1/D-2/D-4 证据记录项已修正并签署（[`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md)）后关闭。
- **原问题**：四眼关窗后 `MARKET_GRANT_ENABLED` 为 `UNSET`，旧 `isMarketGrantEnabled()` 对空值返回 `true`，`POST /api/v1/market/agent-grants` 两次探针以 `400 IDEMPOTENCY_KEY_REQUIRED` / `400 GRANT_VERSION_REQUIRED` 越过写门，未返回 `403 FEATURE_DISABLED`（`four-eye-real-acceptance-evidence.md` §9）。
- **修复**：`isMarketGrantEnabled()` 空值/空串/空白 → `false`（fail-closed）；仅显式 `true|1|on|yes` 开启，`false|0|off|no` 及任意不可识别值关闭，别名 `market.grant.enabled` 同口径。五个 Grant 写路由（create/submit/revoke/expire/activate）在鉴权与请求体校验之前返回 `403 FEATURE_DISABLED`；GET 读路径不受影响；Listing gate（`MARKET_LISTING_ENABLED`）行为不变。
- **兼容性**：升级后「未设置 = 关闭」（旧行为「未设置 = 开启」）。已显式写 `MARKET_GRANT_ENABLED=true` 的窗口脚本/`.env.prod` 不受影响；未显式配置的环境写口自动关闭，即修复目的。回滚代码会恢复 fail-open；若回滚且不重新部署修复，必须显式设置 `MARKET_GRANT_ENABLED=false` 才能冻结写口。
- **残余/待评审**：P1-6 Application 提交经 `createGrantInTx`/`submitGrantInTx` 间接创建 Grant 的残余风险已由 **G-F2** 修复（2026-12-02，见 §4.4）；本卡不再单独保留该残余项。
- **证据**：`g-f1-grant-gate-default-failclosed.md`；`governance/test/market-grant.test.mjs` 新增 G-F1 用例；`tsc -p tsconfig.json --noEmit`=0，`market-grant` 16/16、`market-listing` 11/11、`p1-mkt-subscription` 15/15；`p1-mkt-application` 9/11（2 项 pre-existing 失败，已由 G-F2 的 four-eye 夹具修复转绿为 12/12）；部署见 `ap-1-deployment-evidence.md`；真人 SSO 见 `ap-1-real-sso-evidence.md`（`00001509`，五写 5/5 403、G-F2 submit 亦 403；`authorization_decisions` 归档轮次 7 + 同窗口 7 = **14 条 human DENY**，另有节点后台 DENY、B 夹具 32 条；均为审计行，非业务写入）。
- **来源**：`four-eye-real-acceptance-evidence.md` §9/§10；G-F1 修复卡文档。

### 4.4 G-F2：Application 提交接入 Grant 写口 gate（CLOSED (A verified 403+code; B verified details)）

- **现状**：`CLOSED (A verified 403+code; B verified details)`（2026-12-03）。SEC 独立复评 `4baac7e`：代码/测试 PASS（`sec-g-f2-review.md`）；已随 AP-1 部署到生产（`92f05d7`）；2026-12-03 真人 SSO 补证 6 入口 **6/6 `403 FEATURE_DISABLED`**（含 submit），业务表零写入（[`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)）。**严格措辞**：A（真人）只验证 `403` + `code=FEATURE_DISABLED`；`details.gate=market.grant.enabled` / `details.operation=market.application.submit` 由同一镜像（`sha256:48684e18…`）、同一部署的 B 夹具（`00002018`，TEST FIXTURE）验证，**不是 A 的断言**；不得写成“A 已断言 details”。
- **原问题**：G-F1（`c46e174`）只冻结 `/api/v1/market/agent-grants` 五写路由；P1-6 `POST /api/v1/market/applications/{id}/submit` 在同一事务内 `createGrantInTx` + `submitGrantInTx`，只受 `MARKET_APPLICATION_ENABLED`（默认开启）约束，关窗后仍可产生 `PENDING_APPROVAL` Grant 行与 SEC 审批（非提权，但绕过「Grant 写口冻结」；SEC `sec-g-f1-review.md` §6 R-1 / Medium）。
- **修复（SEC 建议 G-F2-a）**：`submitApplication` 在写入/开事务前调用 `isMarketGrantEnabled()`（空/非法→false，仅显式 `true|1|on|yes`→true）；HTTP submit 路由在鉴权/请求体/`Idempotency-Key` 校验之前先检查同一 gate。关闭时 **`403 FEATURE_DISABLED`**（`details.gate=market.grant.enabled`、`details.operation=market.application.submit`），无 Grant/审批/outbox 落库；不新增独立 Application gate。
- **边界**：Application 草稿创建、GET 读路径、撤回（PENDING→REJECTED）、投影补偿、Subscription 反向回填 `subscription_id` 不受 Grant gate 影响；如需连 Application 写口一并冻结，关窗脚本仍应显式设 `MARKET_APPLICATION_ENABLED=false`（SEC §6.3）。
- **兼容性**：未显式配置 `MARKET_GRANT_ENABLED` 的环境，Application 提交会从「可用」变为 `403 FEATURE_DISABLED`（修复目标）；显式 `true` 窗口不受影响。无迁移、无新 env、API 错误包络不变。
- **证据**：`g-f2-application-submit-grant-gate.md`；`p1-mkt-application` **12/12**（新增 G-F2 三态用例；原 2 项 four-eye 单票夹具失败已修复）、`market-grant` 16/16、`p1-mkt-subscription` 15/15、`market-listing` 11/11、`tsc`=0；AP-1 部署见 `ap-1-deployment-evidence.md`；真人 SSO 见 `ap-1-real-sso-evidence.md`（6/6 403；A 未单独断言 `details`，details 由同镜像 B 夹具覆盖；页面截图已入库并仅作 Browser 交互佐证）。
- **来源**：`sec-g-f1-review.md` §6；G-F1 修复卡；G-F2 修复卡。

## 5. Post-P1 技术收口

### 5.1 V2-MKT：v2 工件市场链（Listing → Grant → Session → TaskRun/QMS）

- **已完成**：v2 工件 → 评估 → PackageRelease → 状态机 → ReleaseManifest → verify PASS；节点激活 v2 `observed_digest=sha256:704f7be9…`（21.0s，ready）与切回 v1 `2bbf8084…`（27.1s，ready）PASS。
- **阻断**：Listing `lst_0a10a613a61b4420` `IN_REVIEW`；审批 `apr.mx41brqz.6d4616746a5343db` `PENDING 1/2`；Grant `409 GRANT_VERSION_NOT_PUBLISHED`；无 Session/TaskRun。根因是**只有 2 个 active 人类身份 + 申请人不可自批**，凑不齐 2 票。
- **决策**：`post-p1-decisions-2026-12-01.md` 选 **C — 暂不完成**；不将节点激活视为链路验收。
- **责任/依赖**：Human 提供第三名真实 active 审批人或明确生产外例外；执行 Agent 在窗口内完成 `Listing → Grant → Session → TaskRun → UNLIST/REVOKE/TERMINATE`；不得创建模拟审批/伪造 JWT/改审批人数。
- **来源**：`p1-ba-kd-v2-activation.md` §4/§8/§9；`post-p1-execution-evidence.md` §16；`post-p1-decisions-2026-12-01.md`。

### 5.2 FIXTURE：残留夹具与测试资产

- **v2 尝试残留（决策 A：等自然过期）**：
  - Listing `lst_0a10a613a61b4420` 保持 `IN_REVIEW`；审批 `apr.mx41brqz.6d4616746a5343db` 保持 `PENDING 1/2`，`expires_at=2026-12-02T01:45:20Z`。
  - 到期后由审批过期机制处理；Listing 状态保留待运维复核。**不执行 SQL 清理、不补第三审批人、不伪造/补票**；API 无 DRAFT/IN_REVIEW 删除或 unlist 路径。
- **测试 Release**：`rel.1796089372559`（v2）仍 `ACTIVE`（测试 Release）；未用于生产准入；如需下线按状态机 `pause/supersede`，不删除审批/审计。
- **保留 policy**：`policy#13`（tenant-a 最小 KNOWLEDGE allow）仍保留；2026-11-30/12-01 的最终状态均为 `policy=1`。到期复核时按 P1-C6 口径判断是否属于需撤销的“放行 policy”，**不得**直接 SQL 删除，走治理流程并留审计。
- **保留测试资产**（至 2026-12-31）：4 个 `UNLISTED` Listing、若干 `REVOKED` Grant、已终止 Session/TaskRun、6 条 `STALE` test-seed 审批（`invalid_reason=TEST_FIXTURE`）等，详见 `p1-retained-test-assets-registry.md`。
- **四眼验收对象（2026-12-02，新增）**：Listing `lst_ea9146dd4dfa4900` `UNLISTED`、Grant `agr.mx5jmjad76099a2bc060` `REVOKED`、
  两审批 `apr.mx5ixx4b…`/`apr.mx5jmjan…` `APPROVED` 与 4 条决策、`authz_log` 1500–1518 **全部保留**；
  关联 Session/Subscription 各 0 行。明细见 `p1-retained-test-assets-registry.md` §8。
- **责任**：Manager(lead)/lead + QA（2026-12-31 到期复核）；Ops/Human（审批过期后 Listing 处置）；审批/审计**不硬删**。
- **来源**：`p1-ba-kd-v2-activation.md` §4.4/§7；`post-p1-decisions-2026-12-01.md`；`p1-retained-test-assets-registry.md`。

### 5.3 P1-C3：D-G 节点 0008 仍 PARTIAL

- **现状**：`node-task-0008-machine-resident-config` 报告 `PARTIAL`：`task-audit` 仅 `LogonTrigger`、缺 `AtStartup`、principal 为 `user Limited/Interactive`；`fix-0008-elevated.ps1` 需管理员 UAC，未执行；`backupXml=none`。
- **影响**：`RESIDENT_CONFIG` 机器级值已就位、驻留健康，但“开机自启硬化（SYSTEM + AtStartup）”未验收；**不能按 SUCCESS 记录**。
- **责任/依赖**：Human（管理员窗口）+ Manager；执行 elevated 修复后重报 SUCCESS。
- **目标**：2026-12-05（P1-C3）；当前已临近，需重排/确认。
- **来源**：`post-p1-execution-evidence.md` §9.1；`node-task-0008-machine-resident-config.md`。

### 5.4 P1-C4a：D3 验收租户配置（✅ `CLOSED` 2026-12-03；DB/domain verified；T3/T4 `NOT RUN`）

- **现状**：**`CLOSED (DB/domain verified; T3/T4 NOT RUN)`**（2026-12-03 Human 确认）。已交付 `tenant_config`（v64，只建表）、
  通用解析器 `resolveTenantConfig`（租户 > 全局 > 内置默认）、`market.subscription.required` 接线；
  测试 16（纯函数）+ 12（真实 PostgreSQL）全绿。AP-1 已部署（v64 应用后 70 条迁移、`tenant_config` 7 列/0 行、
  D3 代码就位，见 [`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md)）；AP-2 已按 `D3-20261203-03` 写入
  `tenant-a` 单行（`revision=1`、`updated_by=00002018`、`note` 含窗口/操作人；AP-4 回滚后重写），
  T2 仅 tenant-a 生效、T5 无业务副作用；独立 QA/SEC 复核 **SIGNED**
  （[`sec-qa-ap-2-review.md`](sec-qa-ap-2-review.md)、[`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md)），
  **Human 2026-12-03 确认 → CLOSED**（确认范围/排除项见 [`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §四、
  [`ap-2-execution-evidence.md`](ap-2-execution-evidence.md) §15）；T3/T4 保持 `NOT RUN`、R-1/R-4 保留；
  AP-2 未改 `.env.prod`/compose/容器 env、未开 `MARKET_*`、未做 C1/四眼。
- **已确认的关键未知**：租户级覆盖 = `tenant_config(tenant_id, config_key)`；优先级 = 租户 > 全局 env > 默认，
  双向成立；损坏值/表缺失 fail-safe 回落全局层。详见 `docs/adr/0022-tenant-config-override.md`。
- **责任/依赖**：**已关闭**（Human 2026-12-03 确认）；§5 验收断言与回滚见 `d3-tenant-config-implementation.md` §5、AP-2 申请 §4–§7；
  残余 T3/T4 `NOT RUN`（无 ACTIVE Grant 合法夹具）、R-1（回滚 manifest compose 指纹空）、R-4（包装器版本 1.0.0）。
- **关闭记录**：**2026-12-03 Human 确认**；状态 `CLOSED (DB/domain verified; T3/T4 NOT RUN)`；O-1 证据目录由 Ops 加固为 `750 root:root` 并复核哈希（34 文件零变更）闭环。
  残余：T3/T4 另窗口补测（不阻塞关闭）、R-1/R-4 保留、AP-3 关窗另按治理流程记录。
- **来源**：`post-p1-task-cards.md` P1-C4a；`d3-tenant-config-implementation.md`；ADR-0022；`d3-acceptance-tenant-config-plan.md`；`ap-2-tenant-subscription-application.md`；`ap-2-execution-evidence.md` §14；`sec-qa-ap-2-review.md`；`sec-qa-ap-2-signoff.md`。

### 5.5 P1-C5：`PUBLISHED_LISTING_APPROVAL_STALE` fixture 回归

- **现状**：`PARTIAL`。unlist 审计正向运行时验证已完成（2026-11-27 Q4，`authz_log#1349` `mkt.listing.unlist` / `00002018`）；`PUBLISHED_LISTING_APPROVAL_STALE` 规则加入时已无 `PUBLISHED` Listing，属“空真”，**未真实命中**。
- **依赖**：受控 Listing 窗口 + 可弃用 `PUBLISHED` Listing 夹具；验证 `check-market-integrity` 对 stale 审批的检出。
- **责任**：Developer + QA；目标 2026-12-05（已临近，需重排）。
- **来源**：`post-p1-execution-evidence.md` §1/§6；`p1-21-qms-e2e-evidence.md`；`post-p1-task-cards.md` P1-C5。

### 5.6 P1-C6：测试资产到期复核

- **现状**：`NOT RUN`（未到期）。保留期限至 2026-12-31；登记范围为 `p1-retained-test-assets-registry.md` §1–§5 与 **§8 四眼验收对象**（Listing `UNLISTED`、Grant `REVOKED`、审批/决策/审计保留）。
- **验收**：无 `ACTIVE` Grant / 无 `PUBLISHED` Listing / 无放行 policy；审批/审计保留；过期 Session 与无效配置按治理流程清理。
- **责任**：Manager(lead) 组织；lead 执行；QA 独立复核。
- **来源**：`p1-retained-test-assets-registry.md` §7；`post-p1-task-cards.md` P1-C6。

### 5.7 AP-1：生产基线升级（v64 + G-F1 + G-F2）——`EXECUTED / PASS`（窗口已 STOP）

- **现状：`EXECUTED / PASS`（2026-12-02 窗口 13:59–14:03 +08）**。生产 governance 由 `sha256:1e01f243…` 重建为
  `sha256:48684e18…`；v64 应用 `69→70`（`tenant_config` 7 列/0 行）；`.env.prod`（`044eb636…`/46 行）与 compose
  （`e9bb19f5…`）未变、容器 `MARKET_*`=0；G-F1 五写 + G-F2 submit 均 `403 FEATURE_DISABLED`（**B 为 TEST FIXTURE；
  A 真人 SSO `NOT RUN`**），业务表零写入；B1 dump + R2 隔离恢复 PASS。窗口结束即 **STOP**，当时未进入 AP-2/C1（2026-12-02 时点）。
- **基线固定**：annotated tag `ap1-92f05d7`（本地 + origin）↔ `92f05d7` ↔ 生产镜像 `48684e18…` ↔ 迁移 70 ↔
  [`ap-1-deployment-evidence.md`](./ap-1-deployment-evidence.md)；映射记录见 [`eaagp001-merge-20261202.md`](./eaagp001-merge-20261202.md)。
- **范围事实**：生产基线 `2ff2b67`（镜像 `1e01f243…`）→ HEAD 共 42 提交、7 个 governance 代码提交；获批仅
  D3 `54fb132` + G-F1 `c46e174` + G-F2 `4baac7e`，未批 4 个（G1-B×2、G1-OL、D1-3-OBS）。干净候选 `92f05d7`
  （父 `4baac7e`，revert 4 个未批提交）`governance/` tree `6e359d28…`，相对 `2ff2b67` 仅 15 文件。
- **合并状态**：AP-1 相关文档（`51fe6f7`/`15be9db`）与 G1-OL（`3abd76f`）、四眼（`44d1dea`）已合入
  `feat/eaagp001-ontology-skill`（HEAD `faefb02`，已 push）；合并**不构成**任何生产授权。
- **残余/未覆盖（2026-12-02 窗口时点）**：当时 A（真人 SSO 探针）`NOT RUN`、G-F1 `OPEN`；两者已于 2026-12-03 分别补证 PASS 与 CLOSED（见 §4.3）。
  仍需单独授权：C1 enforce、D1-3 生产启用；AP-2 已于 2026-12-03 单独授权并 CLOSED（见总览 P1-C4a 行）。
- **责任/依赖**：Human（AP-2/C1 单独授权）；Ops（窗口/证据）；QA（复核）。
- **来源**：[`ap-1-deployment-evidence.md`](./ap-1-deployment-evidence.md)、[`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)、
  [`ap-1-deploy-package.md`](./ap-1-deploy-package.md)、[`ap-1-candidate-release.md`](./ap-1-candidate-release.md)、
  [`eaagp001-merge-20261202.md`](./eaagp001-merge-20261202.md)。

## 6. B-full 保留项（不阻塞页面使用，但影响验收口径）

| 项 | 现状 | 影响/处置 |
|---|---|---|
| 真实后端双人投票 | `PASS`（2026-12-02 四眼两链） | 不再是缺口；负向路径（409/403/nonce）仍 `NOT RUN`，见 §3.1 |
| 真实 Listing/Grant 写 | `PASS`（2026-12-02 四眼两链） | 测试夹具已处置；生产准入仍 `NOT ADMITTED` |
| REJECT 真实后端行为 | `NOT RUN` | 仅单测覆盖请求体/理由长度；真实后端未提交驳回 |
| 审批列表分页 | 固定 `limit=100` | >100 条需按状态/租户收窄；无“加载更多” |
| withdraw（撤回） | 未提供入口 | 后端 `SEC_APPROVAL_WITHDRAW_ENABLED` 默认关 |
| 移动端/窄屏 | 未专项截图 | 沿用现有响应式布局，未单独验收 |
| 根 `npm test` | `NOT RUN` | B-full 只跑 Console tsc/vitest/build/lint + 浏览器 e2e；集成分支需另跑 `npm run test:core` |
| 审批详情 payload 原文 | 不渲染全文 | 只展示 hash 与关键字段；需核对 payload 时看 API/证据 SQL |

- **来源**：`b-full-console-four-eye.md` §9；本清单不把这些保留项当作“页面未交付”。

## 7. 与生产准入的关系（必须一起读）

1. 以上任何一项完成都**不自动**构成生产准入；生产准入仍由 Human 按变更单/验收证据单独批准。
2. `P1 阶段 CLOSED`、G1-B 代码 SIGNED、B-full 页面交付、**四眼两链 PASS**、v2 节点激活 PASS，均**不能**替代
   enforce、D1-3 生产启用或 PG/D-H 加固；四眼 PASS 只覆盖治理审批流程本身。
3. 关闭本清单中的某项时，必须同时更新对应证据文档与本文件的“状态/证据”列；不得只改状态不改证据。
