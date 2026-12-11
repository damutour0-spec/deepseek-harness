# REQ-FLT：Fleet 与运行时

- 文档状态：draft（v3.1 结构化拆分基线）
- 来源：详细设计 v3.1 §3.5、§7、§14 AC-13–19、29–33
- 依赖：RBR 签名发布、SEC 节点身份、RUN 调度与事件

## 目标

以节点证书、实例和 RuntimeAssignment 为边界管理 DSH 运行环境，通过 Desired/Observed 持续收敛签名产物，确保只有健康、兼容、获批且可接单的运行单元接受任务。

## 需求与验收

| ID | 目标要求 | 最低验收条件 |
|---|---|---|
| REQ-FLT-001 | 使用一次性 enrollment token 注册节点并签发证书，后续仅使用节点身份 | token 用后失效；换证书按受控轮换；节点不能冒用其他节点或租户 |
| REQ-FLT-002 | 支持证书轮换、吊销、注销和最小权限节点运维 | 旧证书失效有实机/合同证据；注销后不再接单；运维动作有权限和审计 |
| REQ-FLT-003 | RuntimeAssignment 固定岗位、目标 Release、策略和配额，作为发布调度最小权威单元 | 调度同时校验实例和 Assignment；多 Assignment 的目标、状态和配额可独立追踪 |
| REQ-FLT-004 | Desired/Observed 记录目标与实际 Artifact/digest、版本、能力、依赖、容量和错误 | 只有心跳但依赖未就绪时不是 ready；drift/deploying/stale/offline/paused 默认不接新任务 |
| REQ-FLT-005 | 节点下载验签、原子激活并保留旧版本，重复命令幂等 | 篡改产物拒绝激活；新产物失败时旧版本继续运行；重复 commandId 不重复部署 |
| REQ-FLT-006 | CapabilityDeclaration 和 ExecutionAdapter 明确支持/不支持的控制能力 | 不支持 pause/cancel 等能力时明确拒绝，不伪造成功回执；版本不兼容不接单 |
| REQ-FLT-007 | 离线按有效租约执行有限任务并持久化事件，恢复后补传和对账 | 高风险或需在线审批动作无有效凭证时失败关闭；eventId 去重；确认后才清理本地记录 |
| REQ-FLT-008 | Checkpoint/恢复绑定运行版本、Artifact 和 digest | 不匹配时拒绝恢复；短期恢复证据不扩展为长期在线或生产 soak 结论 |

## 边界

一个 DSH 进程当前仅有一个 active Artifact 的约束按已批准 ADR 执行；多 Artifact 并行、运行中热切换和未验证的其他 Runtime 不作为既有能力承诺。
