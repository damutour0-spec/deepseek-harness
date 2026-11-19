# EAAGP-001 数字资产中心 · Architect A 五项跨域返工包

- 日期：2026-11-09
- 执行者：Architect Agent A
- 当前状态：REVIEW／W00 未退出（跨域 C-01/C-02/C-04/C-05/C-06 共 5 项开放）
- 评审依据：[跨域联合评审报告](../cross-domain-joint-review.md) §3、[结构化结果](../cross-domain-joint-review-results.json)
- 依赖：C-04 需 Human 补 H-SEC-02 四项参数；C-05 共享向量由 Manager 固化；C-01/C-02 的 SEC 注册表只读

## 1. 返工原则

本轮聚焦五项跨域契约缺口，不是泛化设计优化。必须直接修改 AST 设计、Schema、示例、时序、审计映射与验证材料，使每项机读检查转为 PASS；不得只改文字、凑场景数或放宽断言。

## 2. R1 — C-01：Action 命名与唯一注册表

关闭条件（§3.1）：
1. AST §4.7 的 38 个旧 `asset.*` Action 全部切换到 SEC 注册表的 `ast.*` canonical Action（readContent／readGraph／createTerm 等大小写混合动词一并修正）。
2. 旧 `asset.*` 仅保留在明确边界别名映射，不得继续出现在 ShareGrant、Schema、示例和时序的权威语义中。
3. 补齐对应正例、反例和审计断言。

## 3. R2 — C-02：Principal／Decision 统一 Schema

关闭条件（§3.2）：
1. AST 请求、响应、Schema、示例、时序和审计映射全部改用 Principal（kind／subjectId／tenantIds／selectedTenantId）与 Decision（effect=PERMIT／DENY、reasonCode、policyDigest）。
2. 删除 `actor`、`effectiveTenantId`、`decision=allow`、`effect=allow` 等旧字段；请求体身份不得成为服务端权威 Principal；资源 tenant 与 selectedTenant 不得混用。

## 4. R3 — C-05：幂等唯一键与 canonical

关闭条件（§3.5）：
1. AST 幂等唯一范围补 `actor_kind`，采用六段键 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`，requestHash 独立。
2. 共享权威向量由 Manager 在 A/B/C 采用后固化到共享路径；A 不得单方写共享权威文件。
3. 覆盖同键同载荷、同键异载荷 409、IN_PROGRESS、跨 tenant／actor_kind／actor_id、路由规范化、历史 key 隔离。

## 5. R4 — C-06：权威依赖闭包与 Artifact digest 对接

关闭条件（§3.6）：
1. 提供版本化权威 Role Closure 契约 `role-closure-contract.json` 及示例。
2. `dependencyClosure` 补齐 `closureSnapshotId`、`dependencyDigest`、`closureSchemaVersion`、`resolvedAt`、`knowledgeSnapshots`、`compatibilityResults`、`aclDecisions`。
3. 客户端自报闭包不得成为权威；依赖、权限、知识或版本变化必须使旧包失效。

## 6. R5 — C-04：ShareGrant 与已部署实例政策（Human 阻塞）

关闭条件（§3.4）：
1. AST ShareGrant 按 Human 填写的 H-SEC-02 四项参数修订（允许共享的 Action／资源范围、最长共享期限、敏感原文是否允许及范围、已部署实例撤权政策）。
2. 可见、raw、安装与执行分离；Action 全部注册；未获 Human 参数前按默认拒绝（fail-closed）。
3. 注：H-SEC-02 四项参数需 Human 补填，未填前 C-04 无法关闭，本项保持 OPEN。

## 7. 附 — 修正 C 编号错配

`design-optimization-report.md` §6 的 C 编号错配：依赖闭包对应 C-06、ShareGrant 对应 C-04；Variant、影响分析和 Candidate 应使用 AST 本领域编号，不得占用 Manager C-04／06／07。

## 8. 验收命令与退出条件

python .tasks/review/validation/run_validation.py --domain EAAGP-001
python .tasks/review/EAAGP-003/manager-design-acceptance-check.py
python .tasks/review/cross-domain-joint-review-check.py
git diff --check -- .tasks/review/EAAGP-001 .tasks/review/validation/ast_scenarios.py

三域 DESIGN-E0 必须 PASS；跨域脚本目标 C-01／C-02／C-04／C-05／C-06 全部 PASS（C-04 视 Human 补参）。结论只能为 SUBMITTED_FOR_REVIEW／CHANGES_REQUIRED／BLOCKED。

## 9. 边界与依赖

- 允许写：`.tasks/review/EAAGP-001/` 内 AST 设计与验证材料、`design-optimization-report.md`；`.tasks/review/validation/ast_scenarios.py`。
- 禁止写：SEC 注册表与 SEC／RBR 文件、`validation/common.py`、`run_validation.py`、共享权威向量文件、Task Order 状态、生产代码与 Migration、ADR accepted。
- Architect B 只做 registry 采用注记 + C-03 历史 blocker 注记；Architect C 无需重复返工；两者配合 A 的契约采用与共享向量复核。

## 10. 可复制给 Architect A 的返工提示词

```text
你是 EAAGP Architect Agent A，负责 EAAGP-001 数字资产中心五项跨域返工。Manager 联合复审 W00 未退出：C-01／C-02／C-04／C-05／C-06 共 5 项开放。本轮直接返工 AST 设计包，不写辩解，不代替 QA／Manager／Human 验收。

工作目录：E:\work\deepseek harness
先读：
1. .tasks/review/cross-domain-joint-review.md §3 与 cross-domain-joint-review-results.json。
2. .tasks/review/EAAGP-001/manager-rework-package.md 第 1～9 节。
3. EAAGP-001 task-order、当前 AST 全包、SEC 注册表与 RBR 契约。

按 R1～R5 直接修改 AST 设计、Schema、示例、时序、审计映射与验证材料：C-01 全包 ast.* canonical 化；C-02 Principal／Decision PERMIT-DENY；C-05 六段键；C-06 role-closure-contract.json；C-04 AST 侧适配（Human 补 H-SEC-02 前 fail-closed）；修正 C 编号错配。

只允许修改 .tasks/review/EAAGP-001/ 内 AST 设计与验证材料、design-optimization-report.md、validation/ast_scenarios.py。禁止改 SEC 注册表、RBR／SEC 文件、common.py、run_validation.py、共享权威向量、Task Order、生产代码。不得凑行数、放宽断言。

完成后执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-001
python .tasks/review/EAAGP-003/manager-design-acceptance-check.py
python .tasks/review/cross-domain-joint-review-check.py
git diff --check -- .tasks/review/EAAGP-001 .tasks/review/validation/ast_scenarios.py

保留真实断言与 NOT RUN；结论只能是 SUBMITTED_FOR_REVIEW／CHANGES_REQUIRED／BLOCKED。C-04 未获 Human 参数前保持 OPEN。
```
