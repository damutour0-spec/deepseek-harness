# EAAGP-004 Manager 定向返工包

- 日期：2026-11-09
- 执行者：Architect Agent D
- 当前状态：REVIEW／CHANGES_REQUIRED
- 评审依据：[Manager 设计评审](./manager-design-acceptance.md)、[结构化结果](./manager-design-acceptance-results.json)
- 原始标准：[SESSION-LAUNCH-PACKAGE](./SESSION-LAUNCH-PACKAGE.md)
- 边界：只修改 `.tasks/review/EAAGP-004/` 内 MKT 设计和验证材料；不得修改 Manager 检查脚本、评审结果、Task Order、上游契约或生产代码

## 1. 返工原则

本轮不是再补一份说明，也不是针对 Manager 脚本添加关键词、凑行数或把 `ok` 换成长文本。必须直接修正设计、Schema、示例、时序、状态机、预览、实施切片和参考模型，使每个风险都能被人工走查并被有效反例推翻。

Manager 检查脚本只是复审辅助，不是设计目标。即使脚本转为 PASS，Manager 仍会抽查业务语义和反例充分性。

## 2. R1：重写可反证的 DESIGN-E0 与需求追踪

关联缺陷：MGR-MKT-04、MGR-MKT-13。

必须修改：

- `validation/run_validation.py`、`validation/mkt_scenarios.py`。
- `data-examples.json`、必要的独立 fixture。
- `scenario-validation-report.md`、`validation/results/EAAGP-004.json`。
- `current-state-matrix.md`、`task-completion-report.md`。

关闭条件：

1. MKT-01～18 每项都有真实前置、操作、预期状态、实际断言、副作用检查和失败含义；结果不得统一只写 `ok`。
2. 删除 MKT-13／16 等常量自证，禁止只检查字段存在、枚举包含或注册表缺少某动作来冒充业务验证。
3. 建立最小内存参考模型，至少表达 Listing／Revision、Acquisition、IdempotencyRecord、ApprovalRequest／Execution、InstallSnapshot、Grant、Assignment 投影和 AuditEvent。
4. 同键同载荷返回首个相同响应；同键异载荷 409；两个 `IN_PROGRESS` 竞争者只有一个产生申请、审批、快照、Execution 和 Outbox 副作用。
5. 目录筛选、计数、分页、详情和错误路径均验证隐藏条目不可枚举；不能只检查 visibility 枚举。
6. 撤权在实际 PEP 拒绝后续申请／安装／执行；旧缓存、旧 grant 和旧审批不能绕过。
7. 下架后新发现／获取被拒绝，历史安装、运行和审计仍可授权查询。
8. 并发审批／升级、部分失败、UNKNOWN 和恢复保持唯一副作用；禁止盲重试和伪造 ready。
9. raw／export 每次重新授权，允许与拒绝都有审计；eventHash 由实际事件重算。
10. 每条 REQ-MKT-001～010 明确映射到场景 ID、UI 章节、数据契约和后续 E1～E3 验收用例。

## 3. R2：修正 SEC／RBR／AST 跨域数据契约

关联缺陷：MGR-MKT-05、MGR-MKT-06、MGR-MKT-12。

必须修改：

- `data-contracts.schema.json`、`data-examples.json`、`data-structures.md`。
- `cross-domain-contract-map.md`、`permission-matrix.md`、`action-contract-proposals.json`。
- `adr-contract-drafts.md` 和相关时序。

关闭条件：

1. `secApprovalRequest` 采用 SEC `approval-v1` 全部必填字段；MKT 安装使用 `kind=market-install`，不得继续使用 `release`。
2. `resourceRef` 采用完整 `resource-v1`，包含 schemaVersion、parentRefs、attributes、resourceVersion 和有效 resourceDigest。
3. 补齐 ApprovalDecision、ActionExecution、Principal／Decision 和 IdempotencyRecord 的一致示例及双向 ID、tenant、payloadHash、nonceHash、requestHash 关系。
4. 明确 MKT 对 SEC Request=CONSUMED、Execution、InstallSnapshot 和业务 receipt 的两阶段投影；结果 UNKNOWN 不得显示成功或 Assignment ready。
5. `dataScope`、environment、risk、policyVersion／Digest、requiredDecisionRule、round、expiresAt、consumedAt、actionExecutionId 和 revision 与 SEC 类型一致。
6. 所有 digest／hash 使用 `sha256:` 加 64 位小写十六进制；占位字符串不得通过 Schema。
7. 修正 `AcquisitionRequest.status=APPROVED` 与已关联 `InstallSnapshot.state=RELEASED` 的矛盾，并增加跨对象状态断言。
8. 安装快照固定来源 RolePackage、Artifact、评估、Role Closure、策略、目标和来源证明；C-06 未关闭时缺闭包字段必须 fail-closed。
9. 不得用“语义澄清”单方面把 `mkt.package.*` 改成 Listing 投影。保持 SEC 已登记语义，或提交显式改义／替代 Action 提案供 SEC／Manager 联合评审。
10. 新增 Action 继续保持 `PROPOSED_NOT_REGISTERED`；不得修改 SEC 注册表。

## 4. R3：补齐架构、逐边状态机与逐消息时序

关联缺陷：MGR-MKT-08、MGR-MKT-09、MGR-MKT-10。

必须修改：

- `architecture-design-package.md`、`marketplace-state-machines.md`、`sequence-diagrams.md`。
- `data-structures.md`、`acceptance-plan.md`、`verification-guide.md`。

关闭条件：

1. 架构包含逐路由 method、path、请求、响应、Action、PEP、幂等、事务、错误码、审计和 UI 使用位置。
2. 数据设计包含表／唯一键／外键或逻辑引用／索引／不可变约束／revision CAS／事务隔离／Outbox／Migration expand 与回退。
3. Listing、Revision、Acquisition、InstallSnapshot、升级、撤权和下架逐边列出：来源态、命令、actor、Action、前置、守卫、原子写入、事件、审计、目标态、非法流转、并发和恢复。
4. 十条主线逐消息展开参与者、请求、权威读取、PDP／PEP、DB 事务、外部调用、receipt、失败分支和恢复步骤；不能只保留一行摘要。
5. 明确目录防枚举查询、评估／闭包／兼容失效、职责分离、nonce 原子消费、两阶段投影、UNKNOWN 对账和唯一副作用。
6. 非功能包含容量／分页／附件限制、缓存与撤权、降级、恢复、审计保留和可测量目标；未测量值标为建议目标。
7. 验收计划逐项映射正常、异常、越权、并发、持久化、UNKNOWN、升级、撤权、回滚及 E1～E3 环境证据。

## 5. R4：统一 UI 字段契约并重新制作可读预览

关联缺陷：MGR-MKT-07、MGR-MKT-14。

必须修改：

- `ui-preview.md`、`render-ui-preview.py`、`ui-preview.png`，可增加多面板或多张预览。
- `data-contracts.schema.json`、`data-structures.md`、`data-examples.json`。

关闭条件：

1. `description`、`scenarios`、`tags`、`ownerDisplay`、`supportInfo`、`licenseSource`、`riskStatement`、`dataScopeStatement`、`screenshotRefs`、`reviewerNote`、`publishedAt` 等字段进入 Listing／Revision 或明确 read model Schema。
2. `compatibilityEvidence`、`evaluationEvidence`、`assignmentReady` 等外部投影必须有版本化引用 Schema、权威来源、stale／UNKNOWN 和重新授权规则。
3. 页面按钮、路由、API、Action、PEP、字段、状态与错误码一致；未注册 Action 明确标 proposed。
4. 至少清晰展示发布方草稿／审核、授权目录、详情证据、申请、审批／部署、升级／历史等关键页面；一张多面板或多张图片均可。
5. 覆盖加载、空、失败、无权限、隐藏、冲突、stale、样本不足、不兼容、UNKNOWN、部分完成、撤权和下架。
6. 实际读取生成图片检查：无文字重叠、越框、裁切，字号可读；不能只画流程框冒充页面预览。

## 6. R5：把 Full-stack 切片落到精确实施合同

关联缺陷：MGR-MKT-11。

必须修改：`implementation-slices.md`，必要时同步架构与共享顺序建议。

关闭条件：

1. 使用 MKT-S01～S05 或等价稳定 ID，每片对应一个可独立 Demo 的业务闭环。
2. 每片列唯一 Developer、输入契约、前置依赖、UI／API／Service／DB／Migration／权限／审计／测试／文档／Demo／回滚。
3. 列出精确候选新增 `.ts`、`.tsx`、`.sql`、测试和文档路径，不得只重复“应列精确文件”。
4. 明确共享 `index.ts`、`v1.ts`、`approvals.ts`、`fleet-v1.ts`、`migrations.mjs`、`console/api.ts`、`App.tsx` 的串行增量与唯一合并人。
5. 每片列出正常／拒绝／并发／恢复验收和证据级别；无真实节点时 Demo 截止于可验证部署请求，不伪造 ready。

## 7. R6：重新登记基线与交付证据

关联缺陷：MGR-MKT-02。

1. 在 `task-completion-report.md` 登记实际平台／会话、实际 HEAD、工作目录和上游输入差异。
2. 对最新提交涉及的 AST 设计／实施文档做影响核对，不得继续只写“HEAD 复核一致”而不说明当前值。
3. 报告列出实际执行命令、退出码、结构化结果、链接数量和 NOT RUN；文件路径使用可点击相对链接。
4. 结论只能为 `SUBMITTED_FOR_REVIEW／CHANGES_REQUIRED／BLOCKED`，不能自行进入 ACCEPTED。

## 8. 复审命令与退出条件

```bash
python .tasks/review/EAAGP-004/validation/run_validation.py
python .tasks/review/EAAGP-004/manager-design-acceptance-check.py
python .tasks/review/check-design-document-links.py
git diff --check -- .tasks/review/EAAGP-004
```

原 DESIGN-E0 必须 PASS，Manager 检查必须达到 `P1=0、P2=0`，链接无失效。Manager 还会人工复核场景是否真正覆盖风险、预览是否可读以及契约是否一致。

以下仍不因返工自动关闭：C-01、C-02、C-04～C-06、H-SEC-02 四项参数、独立 QA、Human 验收和生产实施授权。

---

## 9. 可复制给 Architect Agent D 的返工提示词

```text
你是 EAAGP Architect Agent D。EAAGP-004 已提交设计，但 Manager 评审为 CHANGES_REQUIRED（P1=11、P2=1）。本轮直接返工完整设计包，不写辩解性说明，不代替 QA／Manager／Human 验收。

工作目录：E:\work\deepseek harness
先读：
1. .tasks/review/EAAGP-004/manager-design-acceptance.md 和 manager-design-acceptance-results.json。
2. .tasks/review/EAAGP-004/manager-rework-package.md 第 1～8 节。
3. 原 SESSION-LAUNCH-PACKAGE.md、Task Order、当前 MKT 全包及最新上游契约。

按 R1～R6 直接修改 MKT 设计、Schema、示例、参考模型、时序、状态机、UI 预览、实施切片和完成报告。重点修复：无效／常量场景断言；SEC 审批必填字段和 market-install；无效 digest 与跨对象状态矛盾；UI 字段缺 Schema；单行时序和状态摘要；mkt.package.* 单方改义；不可读预览；无精确文件边界的实施切片；过期 HEAD。

只允许修改 .tasks/review/EAAGP-004/ 内 MKT 目标设计和验证材料。禁止修改 manager-design-acceptance-check.py、Manager 结果、SESSION-LAUNCH-PACKAGE.md、Task Order、上游任务、共享 validation、生产代码和 Migration。不得通过添加关键词、凑行数或放宽断言让检查通过。

完成后实际执行：
python .tasks/review/EAAGP-004/validation/run_validation.py
python .tasks/review/EAAGP-004/manager-design-acceptance-check.py
python .tasks/review/check-design-document-links.py
git diff --check -- .tasks/review/EAAGP-004

原 DESIGN-E0 必须 PASS，Manager 检查目标 P1=0、P2=0。逐项保留真实断言输出、链接和 NOT RUN；结论只能是 SUBMITTED_FOR_REVIEW／CHANGES_REQUIRED／BLOCKED。不要启动编码、独立 QA、Human 验收或生产实施。
```
