# 数字资产中心可验证设计评审入口

- 状态：`REVIEW`，本补充包用于回应“如何实际验证设计”。
- 需求：REQ-AST-001～009。
- 证据上限：`DESIGN-E0`，即可机读数据结构＋确定性参考模型；不是生产实现验收。

## 1. 评审者按什么顺序验证

| 顺序 | 交付物 | 你要验证的问题 |
|---|---|---|
| 1 | [核心时序图](./sequence-diagrams.md) | 正常、拒绝、并发和恢复路径是否闭合，事实权威是否唯一 |
| 2 | [数据结构](./data-structures.md)＋[JSON Schema](./data-contracts.schema.json)＋[示例](./data-examples.json) | 必填字段、类型、枚举、digest、租户和状态能否机读检查 |
| 3 | [界面预览](./ui-preview.md) | 页面是否呈现权限、异常、异步、冲突和证据，而非只有成功页 |
| 4 | [核心场景验证报告](./scenario-validation-report.md) | 8 个核心场景实际执行是否通过，失败点能否复现 |
| 5 | [后续实施验收计划](./acceptance-plan.md) | DB／API／浏览器／真实节点还需要哪些 E1～E3 证据 |

## 2. 一键复现

在仓库根目录执行：

```bash
python .tasks/review/validation/run_validation.py --domain EAAGP-001
```

脚本位置：[run_validation.py](../validation/run_validation.py)；场景实现：[ast_scenarios.py](../validation/ast_scenarios.py)。

通过标准：命令退出码为 0，JSON 示例校验通过，所有场景均为 `PASS`；任一断言失败则退出码非 0。报告会写入本目录，原始结构化结果写入 `../validation/results/EAAGP-001.json`。

## 3. 你能据此作出的结论

- 可以检查目标设计的核心不变量是否被转换成可执行断言。
- 可以修改夹具进行反证，例如扩大审批范围、撤销共享、重放 nonce 或篡改审计事件。
- 可以审查界面和时序是否覆盖失败路径，并据此驳回不完整设计。

## 4. 你不能据此作出的结论

- 不能证明现有生产代码已实现这些规则。
- 不能证明 PostgreSQL 约束与真实并发、Fastify API、浏览器或 Migration 通过。
- 不能证明真实 DSH／多节点／Connector／企业微信／企业 CA／外部业务系统通过。

上述系统验证仍须待设计批准后另建实施 Task Order，并由 Developer 和独立 QA 产生 E1～E3 证据。当前状态保持 `REVIEW`，不是 `ACCEPTED`。
