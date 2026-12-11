# EAAGP-003 Manager 设计交付验收报告

- Task：EAAGP-003（权限与审计）
- 验收角色：Manager Agent
- 验收时间：2026-11-06
- 验收结论：**CHANGES_REQUIRED（验收不通过，需修订）**
- 任务状态：保持 `REVIEW`，不得转为 `ACCEPTED`
- 问题统计：**P1 × 4，P2 × 4**
- **2026-11-09 最新复审：PASS，P1=0、P2=0；仅关闭 SEC Manager 设计交叉检查，任务仍保持 REVIEW**
- 结构化结果：[manager-design-acceptance-results.json](./manager-design-acceptance-results.json)
- 可重复检查脚本：[manager-design-acceptance-check.py](./manager-design-acceptance-check.py)

## 1. 验收范围与证据边界

本次验收覆盖 Architect Agent C 提交的权限矩阵、数据结构与 JSON Schema、完整正例、10 段时序、架构设计、S0～S8 实施切片、验收计划、ADR 草案、现状矩阵、界面预览和核心场景脚本。

本次是 **Manager 设计交付验收**，不是独立 QA、生产安全验收、企业身份联调或 Human 政策签批。H-SEC-01～08 在 [human-decision-checklist.md](./human-decision-checklist.md) 中仍为 `PENDING`，不得因本次验收而视为批准。所有 ADR 继续保持 `proposed`。

未修改生产代码、Migration、证书、密钥或节点配置。生产 API、数据库、浏览器交互、真实企业微信／企业 CA、E1～E3 和 `npm test` 均为 `NOT RUN`。

## 2. 实际执行的验证

| 验证 | 实际结果 | 证据边界 |
|---|---|---|
| `python .tasks/review/validation/run_validation.py --domain EAAGP-003` | 退出码 0；Schema 4/4 PASS，场景 15/15 PASS | DESIGN-E0 目标契约参考模型，不是生产测试 |
| `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | 按门禁预期退出码 1；`overall=CHANGES_REQUIRED P1=4 P2=4` | 跨对象不变量与反例有效性检查 |
| JSON Schema 结构校验 | PASS | 仅证明完整正例符合当前 Schema，不证明跨对象语义一致 |
| 设计交付文档相对链接检查 | 164/164 有效 | 不含本 Manager 验收新增文件 |
| 静态界面预览人工查看 | 六个工作区可读 | 浏览器交互与真实权限行为 NOT RUN |
| `git diff --check -- .tasks/review/EAAGP-003 .tasks/review/validation/sec_scenarios.py` | PASS | 文本格式检查，不代表内容正确 |

DESIGN-E0 的最新执行时间为 `2026-11-06T15:09:19+08:00`；Manager 交叉检查结果时间为 `2026-11-06T15:39:23+08:00`。

## 3. 已确认的通过项

1. REQ-SEC-001～009 现状矩阵已覆盖，未将现有生产能力冒充为目标设计已完成。
2. 权限、审批／RBR、离线租约、审计导出、拒绝原因和 UNKNOWN 对账均有设计材料与静态预览。
3. 当前完整正例通过现有 JSON Schema 结构检查。
4. DESIGN-E0 参考模型执行为 4/4 Schema、15/15 场景 PASS。
5. 设计交付文档相对链接 164/164 有效，ADR 未伪装成已批准决策。

上述通过项不能抵消下列跨对象契约矛盾；15/15 PASS 也不能替代对反例有效性的审查。

## 4. P1：必须修复后才能复审

### P1-01 / MGR-SEC-01：审批与执行正例互相矛盾

- 位置：`data-examples.json` 的 `approvalRequest` 与 `actionExecution`；对应 `data-structures.md` §3～4。
- 实际：`actionExecution.approvalId=approval_001` 且执行已进入 `UNKNOWN`，但对应审批仍为 `APPROVED`，`actionExecutionId=null`、`consumedAt=null`。
- 冲突：违反“审批消费与 Execution 建立同事务投影”的设计。该正例会指导出可重复消费或无法对账的错误实现。
- 修复要求：将同一完整正例中的审批投影统一为 `CONSUMED`，回填对应 `actionExecutionId` 和 `consumedAt`；增加跨对象机读断言，验证双向引用、消费时间及同事务状态。
- 复审条件：修正后的正例通过 Schema 与新增关系断言，并保留未消费、重复消费和结果 UNKNOWN 的独立反例。

### P1-02 / MGR-SEC-02：RBR 一对一关系未在完整正例中成立

- 位置：`data-examples.json` 的 `rbrApprovalRound` 与 `approvalRequest`；对应 `data-structures.md` §3.2。
- 实际：Round 指向 `approval_rbr_001`，完整正例 Approval 却是 `approval_001`，其 `rbrRoundId=null`、`kind=action`。
- 冲突：文档要求 RBR Round 与 ApprovalRequest 一对一，但示例无法双向对账。
- 修复要求：在同一完整正例中展示双向一对一引用，并校验匹配的 release／digest／kind；若动作审批与 RBR 审批本为两个独立示例，则必须显式拆分且不得共用会产生错误关联的字段。
- 复审条件：机读检查覆盖双向 ID、`kind=release`、release 与 digest 一致性，并加入错误回指、跨 Round 复用和 digest 不符的拒绝反例。

### P1-03 / MGR-SEC-03：租约用量快照不一致

- 位置：`data-examples.json` 的 `offlineLease` 与 `leaseUsage`；对应 `data-structures.md` §6。
- 实际：同一 `lease_001` 的 `usedRuns=0`，但 `leaseUsage.quotaDelta.runs=1`。
- 冲突：本地配额验证视图与已记录用量不一致，可能导致超额执行或错误拒绝。
- 修复要求：统一为同一时点的一致快照；明确 `usedRuns` 是预授权、已提交还是已对账用量，并定义聚合规则。
- 复审条件：增加按 lease 聚合 `LeaseUsage` 与租约快照相等的断言，覆盖重复 usageId、乱序恢复、部分对账和超额拒绝。

### P1-04 / MGR-SEC-04：“七段幂等键”实际只有六段

- 位置：`data-structures.md` §5，以及架构、差距分析、ADR、实施切片中的同义表述。
- 实际列出的唯一键：`(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`，共六段。
- 修复要求：统一称为“六段唯一键”。`requestHash` 保持独立不可变字段，**不得为凑第七段加入唯一键**，否则会破坏“同键异载荷返回 409”的语义。
- 复审条件：全包搜索无残留“七段”错误表述；增加同键同载荷重放、同键异载荷 409、跨租户隔离和路由模板规范化反例。

## 5. P2：与 P1 同轮关闭

### P2-05 / MGR-SEC-05：Action 注册表缺少单一机读来源

- 实际：权威 Action 仅存在 Markdown 权限矩阵，`sec_scenarios.py` 又维护 `ALIASES／CANONICAL_ACTIONS` 子集。
- 风险：启动加载、权限设计与测试定义发生漂移，参考模型可能测不到真实注册表缺项。
- 修复要求：新增 `action-registry.json` 及对应 Schema，由权限矩阵生成或反向生成，参考模型直接读取同一来源；覆盖别名冲突、未知 Action、重复 canonical Action 和跨域资源映射。

### P2-06 / MGR-SEC-06：RECONCILED 状态口径冲突

- 实际：文档写 `UNKNOWN → RECONCILED_SUCCEEDED / RECONCILED_FAILED`，Schema 的 `state` 不含这两个值，只在 `reconciliationState` 中包含。
- 修复要求：保持原 `state=UNKNOWN` 历史不变，以对账事件和 `reconciliationState` 投影表达结果；同步修正文档和时序，不得改写历史执行终态。
- 复审条件：Schema、字段说明、时序和场景使用同一状态机，并验证重复对账的幂等性。

### P2-07 / MGR-SEC-07：ApprovalRequest.resourceRef 约束退化

- 实际：Schema 中仅为 `{"type":"object"}`，未引用统一的 `#/$defs/resourceRef`。
- 风险：tenant、parent、digest 等必填约束无法由机读校验保证。
- 修复要求：改为 `{"$ref":"#/$defs/resourceRef"}`，补充缺 tenant、错误 parent、digest 不符和跨租户引用的负例。

### P2-08 / MGR-SEC-09：部分反例存在常量自证

- 实际：`scenario_sec07` 将 `approved_destination` 固定为 `soc-test` 后再与同一常量比较，没有未批准目的地反例；`scenario_sec12` 直接固定 `high_risk_decision="DENY"`，没有实际重评策略。
- 修复要求：用真实允许／拒绝计算替代固定结论；SEC-07 同时覆盖获批与未获批目的地，SEC-12 根据高风险策略和上下文实际求解决策。
- 补充要求：增加缓存键中 environment、resourceDigest、runtimeBinding 等安全输入变化后的拒绝或重新求值测试，避免权限缓存串用。

## 6. 验收项结论

| 验收项 | Manager 结论 | 说明 |
|---|---|---|
| AC-1 差分矩阵 | 通过设计交付检查 | 9/9 需求有现状、差距与目标映射；不等于生产实现完成 |
| AC-2 权限覆盖 | 修订后复审 | Action 注册表需单一机读来源 |
| AC-3 身份与租户 | 留待专项复审 | 本次未发现新增阻断，不替代 Security／QA 评审 |
| AC-4 审批与租约 | **不通过** | P1-01～04 直接影响核心契约 |
| AC-5 秘密与审计 | 修订后复审 | SEC-07 反例有效性不足，resourceRef 需加强 |
| AC-6 证据分级 | 通过设计交付检查 | 外部条件仍 PENDING，真实联调 NOT RUN |
| AC-7 实施切片 | 修订后复审 | 必须同步六段键及上述契约修订 |
| AC-8 文档质量 | **不通过** | 存在权限语义冲突和跨对象示例矛盾 |

## 7. 返工交付与复审门禁

Architect Agent C 应在原任务目录定向修订，不另起无关联设计包，不修改生产代码。返工交付必须包含：

1. 逐项映射 MGR-SEC-01～07、09 的修订说明和文件清单。
2. 修正后的完整正例、Schema、Action 注册表及相关文档／时序／实施切片。
3. 新增跨对象语义断言与有效反例，不得只改文字让旧脚本继续 PASS。
4. 复跑 DESIGN-E0 和 Manager 检查，保存新的 JSON 结果；旧结果被新证据替代时保留历史说明。
5. 全包搜索“七段”和 RECONCILED 状态迁移，确认无口径残留；检查所有相对链接与 `git diff --check`。

复审通过的必要条件是 **P1=0、P2=0、Schema 4/4 PASS、场景全部 PASS，且新增跨对象与反例检查真实有效**。Manager 通过仍不自动等于独立 QA 或 Human 验收；后续评审与 H-SEC-01～08 签批须分别完成。

## 8. 本次验收输入固定值

以下 SHA-256 在形成本报告前重新核对，用于定位本次审查版本：

| 文件 | SHA-256 |
|---|---|
| `data-examples.json` | `2c76f564459c612cf4cd55c9db74d5124843171c9935daff503925ee1e365971` |
| `data-contracts.schema.json` | `23b740ca1911c1f9405edfa4e7f891500aebcaa8216d8dcc600dd6c6253d503b` |
| `data-structures.md` | `821e1fd32fbb9174b47b3c5404241e6bf97f47f601e1b5ee86427e91cb05de5a` |
| `permission-matrix.md` | `64d3ecfe4047a730c748586568d0e5981e8cb83e955c7bbf5e827b610e9e70fa` |
| `../validation/sec_scenarios.py` | `9718e10126c11312a6a479217c814164fdf6181f6ca202e8d6f7c75b6eaf83de` |

任何上述文件变化都必须重新评估本报告，不得静默沿用本次问题清单或通过项。

## 9. 后续 Human 决策注记（不改写历史验收结论）

本报告形成后，[human-decision-checklist.md](./human-decision-checklist.md) 已由后续会话更新：H-SEC-01～08 均登记为选项 A／APPROVED，并保留“先不批准、随后明确更正为批准”的决策痕迹。因此，本报告 §1 所述“验收时仍为 PENDING”仅对应当时版本，不代表最新清单状态。

该更新只批准推荐设计方向，不撤销本报告的技术缺陷，也不表示生产实施已获授权。H-SEC-02 的允许 Action／资源范围、最长共享期限、敏感原文范围和已部署实例撤权政策仍为空白；其他人员、配额、TTL、外部材料等空白仍须在规定门禁前补齐。

最新 Manager 交叉检查复跑仍为 **CHANGES_REQUIRED，P1=4、P2=4**；DESIGN-E0 15/15 PASS 不抵消这些缺陷。C-01～C-07 的最新跨域结论见 [跨域联合评审报告](../cross-domain-joint-review.md)，本任务继续保持 `REVIEW`，不得据此转为 `ACCEPTED`。

## 10. 2026-11-09 返工复审结果

基于 Architect C 的返工材料，Manager 已重新执行完整检查，而不是沿用 §9 的历史状态：

| 最新验证 | 实际结果 |
|---|---|
| `python .tasks/review/validation/run_validation.py --domain EAAGP-003` | 退出码 0；Schema 4/4、场景 22/22 PASS |
| `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | 退出码 0；overall=PASS、P1=0、P2=0 |
| MGR-SEC-01～07、09 | 全部 PASS |
| MGR-SEC-08 文档链接 | 189/189 有效 |

审批 Request／Execution 投影、RBR Round 双向关联、LeaseUsage 聚合、六段幂等键、单一 Action 注册表、UNKNOWN 对账、ResourceRef 和有效反例均已通过当前 Manager 设计交叉检查。MGR-SEC-05 的输出已修正为真实的注册表文件、Schema 和参考模型加载状态，不再显示与 PASS 矛盾的固定旧文案。

本复审只关闭 EAAGP-003 的上述 Manager 设计缺陷，不等于 C-01～C-07 全部通过。最新跨域仍为 **5 项开放、2 项设计对齐**，其中 C-03 已对齐；C-04 的四项 Human 参数仍为空白。任务继续保持 `REVIEW`，独立 QA、生产测试、E1～E3、Human 最终验收和实施授权均未完成。
