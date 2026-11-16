# 权限与审计可验证设计评审入口

- 状态：`REVIEW`，本补充包用于回应“如何实际验证设计”。
- 需求：REQ-SEC-001～009。
- 证据上限：`DESIGN-E0`，即可机读数据结构＋确定性参考模型；不是生产实现验收。

## 1. 评审者按什么顺序验证

| 顺序 | 交付物 | 你要验证的问题 |
|---|---|---|
| 1 | [机读 Action 注册表](./action-registry.json)＋[注册表 Schema](./action-registry.schema.json)＋[权限矩阵同步视图](./permission-matrix.md) | 171 个 canonical Action（v2：新增 `mkt.*`／`dsh.*`，`mkt.install.*` 标记 `deprecated`，退役映射见 `retirements`）、旧名映射、资源／对象／PEP／错误／审计是否同源；未知、重复和别名冲突是否拒绝 |
| 2 | [核心时序图](./sequence-diagrams.md) | SSO／节点认证到 PDP／PEP、事务、外部结果和审计是否连续，并发和恢复是否闭合 |
| 3 | [数据结构](./data-structures.md)＋[JSON Schema](./data-contracts.schema.json)＋[完整正例](./data-examples.json) | Request／Round／Execution 双向关系、ResourceRef、digest、nonce、幂等、租约用量、Checkpoint／Export 能否机读检查 |
| 4 | [界面预览](./ui-preview.md) | 六个工作区是否呈现权限、拒绝、撤权、恢复、导出和 UNKNOWN，字段是否与 Schema 一致 |
| 5 | [核心场景验证报告](./scenario-validation-report.md) | 22 个场景是否通过；SEC-07／12 是否真实计算，SEC-16～22 是否覆盖跨对象、恢复和共享向量反例 |
| 6 | [共享幂等向量 SEC 草案](./idempotency-vector-draft.json)＋[MKT／DSH 向量草案](./idempotency-vector-mkt-draft.json) | 六段唯一键、route_template、SEC 8 个向量与 MKT 9 个向量的 requestHash 是否按同一 canonical 算法实算；历史 key 隔离是否有效；两份草案是否都明确标注"待 Manager 冻结、不得冒充共享权威" |
| 7 | [后续实施验收计划](./acceptance-plan.md) | REQ-SEC-001～009 是否均有 E1～E3、UI／无 UI 理由和证据边界 |
| 8 | [Manager 返工响应](./manager-rework-response.md)＋[设计优化报告](./design-optimization-report.md) | MGR-SEC-01～07／09 是否有变更证据；C-01～C-07 是否区分 SEC 对齐与跨域关闭 |
| 9 | [Human 决策签批清单](./human-decision-checklist.md) | H-SEC-01～08 的方向批准是否被误当作具体参数、技术验收或实施授权 |
| 10 | [T4-CGATE 增量提案](./adr-contract-drafts.md) §12＋[Migration 顺序扩展提案](./migration-sequence-extension-proposal.json) | C-01～C-07 的 v2.1 增量是否全部标注 `PROPOSED_*` 且未越权改写共享权威文件（顺序 JSON、共享向量）；171 个 Action 与 4 条退役映射是否同源；V01S～V07S 是否保证 MKT／DSH Migration 不抢跑 W14M |

## 2. 一键复现

在仓库根目录依次执行：

```bash
python .tasks/review/validation/run_validation.py --domain EAAGP-003
python .tasks/review/EAAGP-003/manager-design-acceptance-check.py
```

入口脚本：[run_validation.py](../validation/run_validation.py)；SEC 场景：[sec_scenarios.py](../validation/sec_scenarios.py)；Manager 交叉检查：[manager-design-acceptance-check.py](./manager-design-acceptance-check.py)。

第一条命令的通过标准是退出码 0、Schema 4／4、场景 22／22 且 `overall=PASS`；报告写入本目录，原始结果写入 `../validation/results/EAAGP-003.json`。第二条命令的通过标准是退出码 0、`overall=PASS P1=0 P2=0`，结果写入 `manager-design-acceptance-results.json`，并同时检查 Architect 文档相对链接。

本轮实际结果：DESIGN-E0 为 Schema 4／4、场景 22／22 PASS；Manager 交叉检查为 P1=0、P2=0。MGR-SEC-05 的 `actual` 是脚本内固定旧说明，不是动态文件状态；其 PASS 判定来自 `action-registry.json` 实际存在，注册表被场景加载由 SEC-10／19 另行验证。MGR-SEC-06 的 `documentedStateTransition=false` 是预期结果，表示没有把 UNKNOWN 改写为 RECONCILED_*。

跨域 `cross-domain-joint-review-check.py` 本轮 **NOT RUN**：它会改写共享结果，且 C-01～C-06 还依赖 A／B／D 与 Human 输入。SEC 侧通过不等于跨域门禁关闭。

## 3. 你能据此作出的结论

- 可以检查目标设计的核心不变量是否被转换成可执行断言。
- 可以修改夹具进行反证，例如扩大审批范围、撤销共享、重放 nonce 或篡改审计事件。
- 可以审查界面和时序是否覆盖失败路径，并据此驳回不完整设计。

## 4. 你不能据此作出的结论

- 不能证明现有生产代码已实现这些规则。
- 不能证明 PostgreSQL 约束与真实并发、Fastify API、浏览器或 Migration 通过。
- 不能证明真实 DSH／多节点／Connector／企业微信／企业 CA／外部业务系统通过。

上述系统验证仍须待设计批准后另建实施 Task Order，并由 Developer 和独立 QA 产生 E1～E3 证据。当前状态保持 `REVIEW`，不是 `ACCEPTED`。

## 勘误（2026-11-16，TC-MGR-07；只追加，不改上文）

- 上文 L11、L20 的「**171 个** canonical Action」是 T4-CGATE（2026-11-13/14）时点的数字。当前 `.tasks/review/EAAGP-003/action-registry.json` 实测 `actions` 为 **180 个**（SEC-03 增量入库后；其中 `dsh.*` 4 个）。两行其余表述（新增 `mkt.*`／`dsh.*`、`mkt.install.*` 标记 `deprecated`、`retirements` 4 条、V01S～V07S 不抢跑 W14M）不受影响。
- 依据：`../EAAGP-004-v2/qa/dsh-cgate-batch-2026-11-14.md` §2.2、§6 X2；2026-11-16 只读实测（`ConvertFrom-Json` 后 `actions.Count=180`，`dsh.*=4`）。
- 换行说明：本文件工作区原为 CRLF（HEAD blob 为 LF）；本次追加时一并把工作区现文规范化为 LF，全文无 CR，`git diff` 只显示本节新增（同 `../EAAGP-004-v2/qa/qa01-close-2026-11-16.md` §4 对工作区 CRLF 残留的说明）。
