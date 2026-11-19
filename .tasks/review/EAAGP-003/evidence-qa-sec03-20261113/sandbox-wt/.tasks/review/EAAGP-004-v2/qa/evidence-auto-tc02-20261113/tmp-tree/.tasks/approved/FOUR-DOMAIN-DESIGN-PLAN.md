# 四领域详细设计差分任务总安排

- 状态：REVIEW（EAAGP-001～003 设计包已提交评审；EAAGP-004 为 READY）
- Manager / 唯一集成负责人：Manager Agent
- 设计检查输入时 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`；最终基线 HEAD：`37e31c4f9e3adad7e056092a8fcace26cac3e10b`（后者新增 Studio 后端代码，设计输入未漂移，该实现未纳入本轮验证或验收）
- 文档基线：[完整代码与文档基线清单](./FOUR-DOMAIN-DESIGN-BASELINE.json)
- 基线限制：由当前 HEAD 与相关工作区文档 SHA-256 共同固定，未创建 Git commit；输入文件变化后必须重新评审并固化
- 交付类型：现状差分＋详细设计＋实施切片，不直接交付生产代码
- 第一批审查：[Manager 跨域集成审查记录](../review/manager-integration-review.md)

## 1. 目标

对数字资产中心、岗位和发布中心、权限与审计、Enterprise Agent Marketplace 建立统一的设计交付标准：

```text
Requirement ID
→ 现状代码与历史／本轮证据
→ 已实现 / 部分实现 / 未实现 / 未复验 / 不适用
→ 差距与决策
→ 目标对象、API、数据、状态、时序、权限和 UI
→ ADR / 契约（默认 proposed）
→ Full-stack 实施切片
→ Demo、测试、证据、回滚
→ 独立 QA、Manager 集成、Human 验收
```

四个任务均为设计任务，不得以设计包代替代码实现、测试通过或生产验收。

## 2. 任务与责任分配

| 顺序 | Task Order / 分工卡 | 领域 | 设计主责 | 可实施性评审 | 需求覆盖 | 依赖 |
|---|---|---|---|---|---|---|
| 第一批 | [EAAGP-001](../review/EAAGP-001/task-order.md) / [分工卡](../review/EAAGP-001/architect-assignment.md) | 数字资产中心 | Architect Agent A（REVIEW） | Full-stack Developer A（待评审） | AST 9 条＋关联契约 | 与 003 对齐权限，与 002 对齐资产消费 |
| 第一批 | [EAAGP-002](../review/EAAGP-002/task-order.md) / [分工卡](../review/EAAGP-002/architect-assignment.md) | 岗位和发布中心 | Architect Agent B（REVIEW） | Full-stack Developer B（待评审） | RBR 8 条＋关联契约 | 与 001／003 对齐，Fleet／Runtime 提供边界 |
| 第一批 | [EAAGP-003](../review/EAAGP-003/task-order.md) / [分工卡](../review/EAAGP-003/architect-assignment.md) | 权限与审计 | Architect Agent C（REVIEW） | Full-stack Developer C＋Security Specialist（待评审） | SEC 9 条＋四领域权限矩阵 | 优先输出跨域权限契约 |
| 第二批 | [EAAGP-004](./EAAGP-004/task-order.md) / [分工卡](./EAAGP-004/architect-assignment.md) | Enterprise Agent Marketplace | Architect Agent D（REVIEW／CHANGES_REQUIRED，P1=11、P2=1） | Full-stack Developer D（待返工后评审） | MKT 10 条＋关联契约 | 上游未决项及 MKT 评审缺陷均未关闭 |

每个任务只有一个 Architect 设计主责和一个 Manager 集成负责人。Full-stack Developer 在此阶段负责可实施性评审，不与 Architect 同时修改设计文件；后续编码必须另建实施 Task Order。

自本轮评审起，Manager 只负责任务拆解、标准、会话启动包、依赖、状态登记、集成和验收组织，不直接启动执行 Agent，也不代替执行 Agent 出具评审结论。Human 决定启动顺序和并行度；各执行 Agent 在独立会话中交付证据，不能自行给出 QA 通过结论或把任务改为 `INTEGRATION`、`ACCEPTED`。G0 记录的既有 Architect 启动过程是历史事实，不改写为新的会话启动方式。

Human 对当前设计不满意，现阶段暂停启动新的 Full-stack／Security 评审，优先使用 [设计优化独立会话启动包](../review/DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md) 对 001～003 直接返工。优化会话只修改各自领域设计和验证材料；Human 认可优化方向后，才恢复 [正式评审启动包](../review/SESSION-LAUNCH-PACKAGES.md) 和独立 QA 流程。

## 3. 建议节奏（工作量估计，不是已承诺日期）

| 阶段 | 建议窗口 | 工作内容 | 退出门槛 |
|---|---|---|---|
| G0 启动 | T0（第一批已完成） | Human 已审批四份订单并确认启动第一批；Manager 已建立 001～003 独立分支和 Worktree，启动并回收 Architect A／B／C | 001～003 设计包已进入 REVIEW；004 保持 READY |
| G1 领域差分 | T+1～T+3 工作日（设计交付已完成） | 001／002／003 已完成只读差分调查与设计；003 已交付权限矩阵 | 需求覆盖 9/9、8/8、9/9；待 Full-stack Developer、Security Specialist 和独立 QA 评审 |
| G2 契约对齐 | T+4 工作日 | Manager 组织 AST／RBR／SEC／Fleet 联合评审，关闭冲突和开放决策 | 对象、权限、digest、审批、Assignment 和共享文件顺序一致 |
| G3 Marketplace | T+5～T+7 工作日 | 004 基于上游契约完成新增领域详细设计 | MKT 10/10 覆盖，上架／获取／安装／升级／下架状态完整 |
| G4 独立验收 | T+8 工作日 | QA 独立检查四份设计包，Manager 做跨域集成评审 | QA 结论、缺陷、未覆盖项和修订记录齐全 |
| G5 最终验收 | T+9 工作日 | Human 审批目标设计和关键 ADR，Manager 归档 | 设计 ACCEPTED；后续实施任务方可按切片创建和审批 |

如果上游契约未关闭，EAAGP-004 可以开展只读调查，但不得进入最终目标设计验收。任何 P0／P1 设计缺陷未关闭时不得 PASS。

## 4. 每个任务的标准交付包

| 文件／交付物 | 强制内容 |
|---|---|
| `current-state-matrix.md` | 每条 Requirement ID 的状态、代码／测试路径、证据级别、差距和未复验项 |
| `gap-analysis.md` 或 `reuse-and-gap-analysis.md` | 差距、优先级、依赖、Human 决策、明确非范围 |
| `architecture-design-package.md` | 对象、不变量、API、Schema、数据、状态、时序、权限、UI、非功能 |
| 专项设计 | RBR 状态机、SEC 权限矩阵、MKT 状态机／权限矩阵等按订单要求 |
| ADR／契约草案 | 默认 `proposed`；编号由 Manager 统一分配；重大架构和权限由 Human 审批 |
| `implementation-slices.md` | 可独立 Demo 的完整业务切片、唯一 Developer、依赖、文件边界和顺序 |
| `acceptance-plan.md` | 正常、异常、越权、并发、Migration、浏览器、实机、E0–E3 和回滚 |
| `verification-guide.md` | 统一评审入口、验证顺序、命令、通过标准、证据上限和未覆盖项 |
| `sequence-diagrams.md` | 核心正常／拒绝／并发／恢复路径的可走查时序图，标明事实权威与副作用 |
| `data-structures.md`＋JSON Schema＋示例 | 可机读字段、类型、枚举、必填约束、跨对象 digest／租户绑定和反例 |
| `ui-preview.md`＋预览图 | 正常、异常、无权限、降级、冲突和证据状态；明确静态预览不等于浏览器验收 |
| `scenario-validation-report.md`＋脚本 | 核心场景可执行断言、实际输出、结构化结果和失败复现；DESIGN-E0 不冒充实现测试 |
| 交付与 QA 报告 | 实际完成、实际执行命令、证据、缺陷、未覆盖项和评审结论 |

实施切片不能按“前端一个任务、后端一个任务、数据库一个任务”横切。每片必须说明 UI／API／Service／DB／权限／测试／文档／Demo／回滚，或不适用理由。

## 5. 跨域契约收口表

| 契约 | 主设计方 | 必须参与方 | Manager 收口点 |
|---|---|---|---|
| AssetVersion、依赖、digest、资产可见性 | EAAGP-001 | 002、003 | 精确版本、不可变性和租户权限一致 |
| RolePackage、Artifact、评估审批、Release | EAAGP-002 | 001、003、Fleet | digest 绑定、审批失效和状态机一致 |
| 身份、RBAC／ABAC、对象 PEP、撤权、审计 | EAAGP-003 | 001、002、004、Fleet | 四领域资源—动作—PEP 矩阵一致 |
| Assignment、Desired/Observed、ready | EAAGP-002＋Fleet／Runtime | 003、004 | 安装／发布受理不等于实际 ready |
| Marketplace Listing／申请／升级 | EAAGP-004 | 001、002、003 | 不复制权威资产或 Release，不绕过审批 |
| 共享文件与 Migration | Manager | 全体 | `v1.ts`、认证 Hook、导航、共享类型和 Migration 串行 |

## 6. 统一验收门禁

每份 Task Order 必须同时满足：

1. 需求覆盖率：AST 9/9、RBR 8/8、SEC 9/9、MKT 10/10。
2. 每条现状结论有实际读取的代码／文档／测试证据；未复验明确标记。
3. 所有差距映射到目标设计、开放决策或明确非范围，没有无主项。
4. 跨模块变化先 ADR／契约，且不会自行标记 `accepted`。
5. 权限矩阵包含允许与拒绝场景，测试 CA／模拟 OAuth 不作为 E3。
6. 实施切片保持 Full-stack 端到端责任，共享文件串行。
7. 验收计划覆盖异常、越权、并发、持久化、回滚和证据级别。
8. 可验证性材料齐全：核心时序图、JSON Schema 与一致示例、界面及异常状态预览、核心场景脚本和实际结果；不得以文字验收计划替代可执行 DESIGN-E0。
9. QA 独立评审、Manager 跨域集成评审、Human 最终验收齐全。
10. 文档链接有效，`git diff --check` 通过；DESIGN-E0 与生产代码测试分级记录，未执行项写 `NOT RUN`。
11. 设计 ACCEPTED 后仍须另建实施 Task Order，不自动转化为开发完成。

## 7. 当前状态与下一步

- 四个 Task Order 已于 2026-11-06 获得 Human 审批；001～003 继续保持 `REVIEW`；004 已提交设计并进入 `REVIEW／CHANGES_REQUIRED`。
- Architect Agent A／B／C 的原始设计和后续优化材料已回收到权威任务目录；Manager 已完成首轮联合评审及 2026-11-09 最新复审。
- 最新三域 DESIGN-E0 为 Schema 各 4/4、场景合计 **46/46 PASS**；SEC Manager 交叉检查达到 **P1=0、P2=0**。这些结果不替代独立 QA、生产实现测试或 Human 验收。
- 代码 HEAD、设计输入和回收交付的文档哈希固定在基线清单中；本轮未创建 Git commit。输入变化后必须重新固化，不能沿用旧文件数或旧哈希。
- **当前联合评审结论为 CHANGES_REQUIRED**：C-01、C-02、C-04、C-05、C-06 共 5 项开放；C-03、C-07 共 2 项设计对齐。详见 [跨域联合评审报告](../review/cross-domain-joint-review.md) 和 [结构化结果](../review/cross-domain-joint-review-results.json)。
- C-03 已通过 SEC／RBR 审批字段、双向关联、nonce 消费及 CONSUME_PENDING 两阶段投影审查；真实数据库、跨服务 receipt 和故障恢复仍为 NOT RUN。
- H-SEC-01～08 虽登记为选项 A／APPROVED，但 H-SEC-02 的共享范围、最长期限、敏感原文和已部署实例撤权政策仍为空白，不能关闭 C-04。
- 截至本计划更新时，Full-stack Developer、Security Specialist 和独立 QA 评审报告均未提交，Human 目标设计验收未执行，不得标记 ACCEPTED。
- 001～003 的后续仍以 Architect A 的五项契约返工为主；Architect B 只做采用注记和配合复核，Architect C 无需重复已通过返工。Human 单独补齐 C-04 参数，Manager 负责后续复审。
- EAAGP-004 原 runner 经 Manager 独立复跑为 Schema 4/4、场景 18/18 PASS，但多个断言只检查字段或常量，不能证明对应风险。Manager 设计评审为 **P1=11、P2=1**，覆盖 SEC 契约、示例一致性、UI／Schema、时序、状态机、实施切片和预览；详见 [MKT Manager 评审](../review/EAAGP-004/manager-design-acceptance.md)。
- EAAGP-004 下一步为 Architect D 全包返工和 Manager 复审；P1／P2 未关闭前不启动 Developer 可实施性终审或独立 QA，上游未决项继续 fail-closed。
- C-01、C-02、C-04～C-06 未全部关闭前，W00 不得退出。后续编码任务不因设计交付或原脚本 PASS 自动创建或批准。
