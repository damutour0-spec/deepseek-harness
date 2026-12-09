# Task Order AC-BASELINE-DOCS：A/C 主线架构基线文档

## 1. 基本信息

- Task ID：AC-BASELINE-DOCS
- Title：把 Human 已冻结的 A/C 主线第 2 步写成 `docs/architecture/` 正式基线
- Status：IN_PROGRESS
- Priority：P0
- Requirement IDs：跨 AST / RBR / MKT / EVA / SEC / FLT / RUN 的边界基线；本任务不新增需求 ID
- Background：Human 已于 2026-12-09 冻结验收标准、集成关系与跨域契约。仓内需要一份正式架构基线，供后续 Gap Assessment 对照。
- Objective：只写文档。冻结架构基线和验收标准，不改代码，不碰生产。
- Human Approver / Approval Date：Human / 2026-12-09（第 2 步已冻结；本文档集状态为 FROZEN）
- 架构决策负责人：Human
- Base：`feat/eaagp001-ontology-skill` @ `120110f0998ff67a1c47363b2a5618e1a07f7558`
- Branch：`damutour0-spec/ac-baseline-docs`

## 2. 交付

| 文件 | 职责 |
|---|---|
| `docs/architecture/00-architecture-baseline.md` | 总纲：三条主线、三条决议、五项校准、三个技术约束、适用范围、已知未决事项 |
| `docs/architecture/01-acceptance-criteria.md` | A/C 闭环、指标口径、负向场景、证据与环境 |
| `docs/architecture/02-domain-ownership-and-integration.md` | 数据所有权、集成关系、调用链、契约归属 |
| `docs/architecture/03-cross-domain-contracts.md` | Asset / Release / Identity / Authorization / Approval / Runtime / Audit / Idempotency |
| `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md` | 本决定的背景、决策、备选、后果、校准项 |

`docs/architecture/decisions/ADR-002` 与 `docs/adr/0002`（工具命名空间）不是同一份决策。

## 3. 必须写入的校准与约束

校准：

1. A 只产出 Release。授权与 Assignment 由 C/RUN 负责。A 验证下游消费结果，不承担分配职责。
2. 规定的受保护操作强制四眼。本阶段 Grant 全部强制四眼。
3. 受策略保护的 Action 必须注册。普通内部操作不必全部纳入审批体系。
4. 重复请求和并发请求不产生重复有效业务结果。不承诺分布式绝对 exactly-once。
5. 真实集成环境或隔离 LAB，调用真实服务，验证真实身份和策略。不要求直接在生产执行。

技术约束：

1. Asset Model V2：公共字段 Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle，加类型化扩展字段。各 Studio 共享生命周期和版本体系。六类资产（Ontology、Skill、Tool、Knowledge、Schema、Connector）不要求相同配置结构。
2. 撤权后，运行中 TaskRun 的后续每次受保护 Tool 调用重新经 PDP 检查。安全收尾由明确策略决定，不依赖 Runtime 自行判断。
3. Human Actor、Agent/Runtime Principal、Enterprise Service Identity 以及委托执行关系可审计。不因企业服务账号丢失实际发起人。

## 4. 边界

- 允许新增：上表五份文档，以及本任务单。
- 禁止：修改产品代码、迁移、生产配置、生产数据，以及其他文档。
- 冻结声明：冻结的是架构基线和验收标准，不是代码实现。后续修改必须关联 ADR。Gap Assessment 若发现代码与基线冲突，记录差距并提出修正，不迁就现有实现改基线。
- 已知未决事项保持开放：受保护操作全量清单、撤权收尾算法、指标数值阈值、生产准入、六类扩展字段的具体模式、Gap Assessment 结果。

## 5. 验收

- [x] 五份架构文档与本任务单已按 2026-12-09 冻结口径写入
- [x] PR 指向 `feat/eaagp001-ontology-skill`，且 diff 只有上述文档：https://github.com/damutour0-spec/deepseek-harness/pull/38
- [ ] Human 评审 PR。本任务单留在 `.tasks/in-progress/AC-BASELINE-DOCS/`，不在本任务中移入 completed
