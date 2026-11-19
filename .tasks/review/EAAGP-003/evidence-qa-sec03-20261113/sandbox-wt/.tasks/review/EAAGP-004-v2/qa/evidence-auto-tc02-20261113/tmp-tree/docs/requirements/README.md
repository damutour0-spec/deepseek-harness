# EAAGP 需求基线

本目录将《企业 Agent 平台详细方案设计 v3.1》中的目标需求按业务能力拆分，作为需求澄清、Task Order 和验收追踪的入口。原详细设计继续负责技术方案、数据模型、接口和状态机，不在此重复维护。

> 当前为 v3.1 的结构化拆分基线。需求条目描述目标要求，不代表代码已完成；当前实现以最新项目归档和实际证据为准。正式开发仍须形成 Task Order 并经 Human 审批。

## 阅读与维护顺序

1. [产品目标与范围](./00-product-scope.md)：先确认总体闭环、角色、阶段范围和试点边界。
2. 按下表进入业务能力需求，记录具体 Requirement ID。
3. 通过[需求—任务追踪表](./TRACEABILITY.md)反查 Task Order 和验收记录；EAAGP-001～003 的设计包已提交评审，EAAGP-004 为 READY，其余领域尚未排期。
4. 涉及跨模块 API、数据、事件、Artifact 或安全边界时，同步查阅 `docs/adr/` 和详细设计。
5. 开发前使用 `.tasks/templates/task-order.md`，关联 Requirement ID、Demo、验收命令和证据。
6. 需求变化先修改本目录，再更新受影响 Task Order；不得只在代码或完成报告中改变口径。

## 需求域

| 域 | 文档 | 主要内容 | v3.1 来源 |
|---|---|---|---|
| AST | [资产中心](./REQ-AST-asset-center.md) | 目录、不可变版本、Schema、本体、Variant、依赖与影响分析 | §3.1、§14 AC-01–05、41–48 |
| KCX | [知识与企业上下文](./REQ-KCX-knowledge-context.md) | 知识源/快照/ACL、ContextProvider、组合与快照 | §3.2、§14 AC-23–24 |
| RBR | [岗位、构建与发布](./REQ-RBR-role-build-release.md) | RoleDefinition、RolePackage、确定性构建、评估审批、灰度回滚 | §3.3–3.4、§14 AC-06–16 |
| FLT | [Fleet 与运行时](./REQ-FLT-fleet-runtime.md) | 节点身份、Assignment、双状态、能力、离线与恢复 | §3.5、§7、§14 AC-13–19、29–33 |
| RUN | [任务与运行证据](./REQ-RUN-task-evidence.md) | Task/TaskRun、调度、状态机、台账、上下文和事件 | §3.6、§5.4、§14 AC-19–24 |
| EVA | [评估与运营](./REQ-EVA-evaluation-operations.md) | L0–L3、评测集、Gate、指标、成本与反馈 | §3.7、§10、§14 AC-34–35 |
| SEC | [安全、权限与审计](./REQ-SEC-security-audit.md) | 企业身份、RBAC/ABAC、PDP/PEP、审批、秘密、出口和审计 | §3.8、§8、§14 AC-25–30、36、39 |
| UI | [管理控制台](./REQ-UI-console.md) | 七工作区、通用状态、关键交互、可访问性和真实 API | §9 |
| NFR | [可靠性、部署与运维](./REQ-NFR-reliability-operations.md) | 一致性、幂等、性能、降级、保留、部署、备份和升级 | §11–12、§14 AC-31–38 |
| PILOT | [质量异常分析试点](./REQ-PILOT-quality-analysis.md) | 只读岗位、带引用报告、人工复核和业务评价 | §1.3、§15、§14 AC-40 |
| MKT | [Enterprise Agent Marketplace](./REQ-MKT-enterprise-agent-marketplace.md) | 企业内部岗位目录、上架、受控获取与安装 | 新增草案，不属于 v3.1 已确认范围 |

## ID 与状态规则

- ID 格式：`REQ-<域>-NNN`，创建后不复用；跨域引用使用完整 ID。
- 状态：`draft / approved / in-progress / accepted / deferred / superseded`。
- 当前各文档为 `draft` 结构化基线，具体条目随 Human 对需求/Task Order 的审批更新状态。
- 验收状态不能仅由需求文字决定，必须关联实际 Task、QA、集成和 Human 验收记录。
- 新域由 Manager 与 Human 确认后增加，不为每个页面或技术层机械建域。

## 文档分工

| 内容 | 权威位置 |
|---|---|
| 业务目标、范围、Requirement ID、验收条件 | `docs/requirements/` |
| 技术架构、数据模型、接口、状态机 | `docs/architecture/`、`docs/adr/` |
| 阶段计划与当前完成度 | `docs/开发计划-v3.1.md`、最新项目归档 |
| 一次开发任务的执行合同 | `.tasks/<状态>/<Task-ID>/task-order.md` |
| 协作、交付和独立验收规则 | `docs/collaboration/` |

新需求可从 [需求模板](./TEMPLATE.md) 创建。
