# EAAGP-003 Manager 返工响应与跨域对齐说明

- 任务：EAAGP-003
- 角色：Architect Agent C
- 输入：[C-01～C-07 跨域联合评审报告](./cross-domain-joint-review.txt)
- 指定代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 本轮实际 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`；指定基线至实际 HEAD 的提交差异仅为 EAAGP-001 设计文档新增，二者不写成“一致”。
- 本文件结论：**SEC 侧返工完成，等待 Manager 跨域复核**；不是 QA、INTEGRATION、ACCEPTED 或实施授权。

## 1. 实际复跑结果

| 命令 | 实际结果 | 证据 |
|---|---|---|
| `python .tasks/review/validation/run_validation.py --domain EAAGP-003` | 退出码 0；Schema 4／4；场景 22／22；overall=PASS；执行时间 2026-11-06T18:00:50+08:00 | [场景报告](./scenario-validation-report.md)、[结构化结果](../validation/results/EAAGP-003.json) |
| `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | 退出码 0；overall=PASS；P1=0；P2=0；执行时间 2026-11-06T18:01:13+08:00 | [Manager 结构化结果](./manager-design-acceptance-results.json) |

Manager 检查只针对目标设计对象与参考模型，不是生产实现测试。MGR-SEC-05 输出的“文件不存在”是脚本固定 `actual` 文案；PASS 的实际判定为 `registry_json.is_file()`，文件存在性和场景真实加载另由 SEC-10／19 证明。MGR-SEC-06 的 `documentedStateTransition=false` 与 state 枚举不含 RECONCILED_* 相一致，是预期通过状态。

## 2. MGR-SEC-01～07、09 逐项响应

| 检查项 | 本轮设计变更 | 可执行反例／检查 | 实际结果 |
|---|---|---|---|
| MGR-SEC-01 Request／Execution 投影 | [数据结构](./data-structures.md) §3～4 明确消费资格与 Execution 接收同事务；[完整正例](./data-examples.json) 中 `approval_001 ↔ execution_001` 双向回指，Request=CONSUMED、Execution=UNKNOWN | SEC-16 验证错状态、错回指、`consumedAt > acceptedAt` 均拒绝；UNKNOWN 不回滚资格消费 | PASS；P1 关闭于 SEC 设计检查 |
| MGR-SEC-02 RBR Round 双向关系 | [完整正例](./data-examples.json) 统一 `approval_001 ↔ rbr_round_001 ↔ execution_001`；kind=release；[时序](./sequence-diagrams.md) 固定同一事务和 digest 对账 | SEC-17 验证双向 ID、release、round、五类 digest、payloadHash、nonce；SEC-11 验证跨 Round／nonce 竞争零重复副作用 | PASS；P1 关闭于 SEC 设计检查 |
| MGR-SEC-03 LeaseUsage 与 usedRuns | [数据结构](./data-structures.md) §6 定义唯一有效 LeaseUsage 聚合、重复去重、乱序／缺口 quarantine；正例 usedRuns=1 与一条 runs=1 用量一致 | SEC-20 验证连续用量聚合、完全重复、sequence 缺口和超配额；SEC-15 验证恢复不触发业务 | PASS；P1 关闭于 SEC 设计检查 |
| MGR-SEC-04 六段幂等唯一键 | [数据结构](./data-structures.md) §5、[架构](./architecture-design-package.md) FLOW-04、[ADR 草案](./adr-contract-drafts.md) §10 等统一为六段；requestHash 独立存储 | SEC-08／13／22 验证同键同载荷、异载荷 409、IN_PROGRESS、主体／路由／历史 key 隔离 | PASS；declaredSegments=6、actualSegments=6 |
| MGR-SEC-05 单一机读 Action 来源 | 新增 [action-registry.json](./action-registry.json) 与 [Schema](./action-registry.schema.json)，登记 132 个 canonical Action；[权限矩阵](./permission-matrix.md) 为同步视图；[场景](../validation/sec_scenarios.py) 启动读取同一 JSON | SEC-10 验证别名不扩权；SEC-19 验证重复 canonical、重复 alias、camelCase 和歧义目标启动拒绝 | PASS；文件存在且参考模型真实加载 |
| MGR-SEC-06 UNKNOWN 与 RECONCILED 位置 | [数据结构](./data-structures.md) §4 明确历史 state 不改写；reconciliationState 只记录追加对账事实，原 UNKNOWN 与审计保留 | SEC-21 验证首次对账、重复回执幂等、冲突回执 quarantine；SEC-09 验证不盲重试 | PASS；state 仅 ACCEPTED／RUNNING／SUCCEEDED／FAILED／UNKNOWN |
| MGR-SEC-07 ResourceRef 统一引用 | [Schema](./data-contracts.schema.json) 的 ApprovalRequest.resourceRef 改为 `#/$defs/resourceRef`；资源 tenant 由 Resolver 权威派生 | SEC-18 验证缺 tenant、错 parent、digest 变化、跨租户引用；SCHEMA-POSITIVE／负例同步通过 | PASS；`$ref` 精确匹配 |
| MGR-SEC-09 反例不得常量自证 | [SEC 场景](../validation/sec_scenarios.py) 的 SEC-07 改为真实目的地／digest／Action 出口判定；SEC-12 对 roleVersion、environment、resourceDigest、runtimeBinding 变化实际重评 | 未批准目的地、改摘要、缺 Action 均 DENY；预置旧 PERMIT 缓存不能绕过高风险重评 | PASS；未命中登记的常量自证模式 |

MGR-SEC-00 Schema 与 MGR-SEC-08 相对链接也均通过。上述“关闭”仅指 EAAGP-003 Manager 设计交叉检查，不替代 Manager 对最新输入的复审结论。

## 3. C-01～C-07 对齐状态

| 跨域项 | SEC 已交付材料 | 当前真实状态与剩余责任 |
|---|---|---|
| C-01 Action 注册表 | 132 个 Action、Schema、别名映射、权限矩阵同步视图；SEC-10／19 | **SEC 牵头材料已对齐**；A／B 仍须采用同一注册表并修订各自契约，Manager 重跑 C-01 后才可关闭 |
| C-02 Principal／Decision | [字段级 Schema](./data-contracts.schema.json) 与 [映射契约](./data-structures.md)：actor→Principal、user→human、effectiveTenantId→selectedTenantId、allow→PERMIT、authzDecisionId→decisionId | **SEC 牵头材料已对齐**；A／B 请求、响应、示例和时序仍须适配；资源 tenant 继续由 Resolver 派生 |
| C-03 审批聚合与消费 | Request／Round／Execution 正例、同事务投影、nonce 原子消费、UNKNOWN 对账；SEC-03／04／11／16／17／21 | **SEC 前置 P1 已通过**；B 仍须满足统一必填字段、大写状态和 digest 对账，Manager 复核后才可关闭 |
| C-04 ShareGrant 与已部署实例 | [Human 清单](./human-decision-checklist.md) 保留方向批准和默认拒绝边界，权限矩阵分离可见／raw／安装／执行 | **保持 OPEN**；H-SEC-02 的 Action／资源范围、最长共享期限、敏感原文范围、已部署实例撤权政策四项仍空白；还需 A／C 修订和 D 的 MKT 契约 |
| C-05 幂等唯一键与向量 | 六段唯一键、route_template 规范化、[8 个 SEC 草案向量](./idempotency-vector-draft.json)；SEC-08／13／22 | **SEC 牵头材料已对齐**；共享权威文件未擅自创建，A／B 须采用并由 Manager 建立共享向量后复核 |
| C-06 依赖闭包与 Artifact digest | SEC 消费侧只接受权威 ResourceRef／digest／Decision，组包逐依赖重新 PDP | **非 SEC 主责，保持跨域开放**；A 提供权威闭包，B 冻结 RolePackage／ArtifactManifest |
| C-07 共享文件与 Migration 顺序 | [实施切片](./implementation-slices.md) 遵循 expand→backfill→shadow→分域 enforce→quarantine 和共享文件单写者 | **仅顺序设计对齐**；不得据此退出 W00 或开始编码 |

因此，本轮不能宣称 C-01～C-06 已全部关闭，也不能把原报告的 `CHANGES_REQUIRED` 改写成跨域 PASS。原跨域脚本和共享结果本轮 **NOT RUN／NOT MODIFIED**。

## 4. 写入边界与未执行项

本轮只修改 EAAGP-003 设计材料、`validation/sec_scenarios.py` 及本领域命令生成的报告／结果。未修改其他任务、`common.py`、`run_validation.py`、Manager／跨域检查脚本、生产代码、Migration、证书、密钥、令牌、Task Order 状态或 ADR 接受状态；未连接企业生产身份系统。

以下全部 **NOT RUN**：生产源码测试、PostgreSQL／Migration／真实并发、Fastify／API、浏览器、真实 DSH／多节点／Connector／Provider、企业微信／企业 CA／真实业务系统／SOC／WORM、E1～E3、独立 QA、Manager INTEGRATION、Human 对本轮返工的最终验收。

## 5. 请求 Manager 复审的最小范围

1. 核对本文件 §2 的对象关系、机读来源和有效反例，不以旧 15／15 结果替代新证据。
2. 在 A／B 返工后统一复跑三域 DESIGN-E0、EAAGP-003 Manager 检查和跨域脚本。
3. C-04 在 Human 四项补参和 MKT 契约齐备前保持 OPEN；不得由 Architect 代填。
4. C-01～C-06 全部通过前维持 W00；即使设计门禁通过，也需另建并批准实施 Task Order。
