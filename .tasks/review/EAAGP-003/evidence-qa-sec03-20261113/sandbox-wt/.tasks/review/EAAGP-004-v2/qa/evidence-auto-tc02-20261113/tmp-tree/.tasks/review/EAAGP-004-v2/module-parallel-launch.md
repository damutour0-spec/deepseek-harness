# 各模块 Product Designer / Architect 并行启动包

- 状态：READY（供 Human 启动独立 Agent 会话）
- 依据：[T4 并行启动包](./T4-launch-packages.md)、[OQ 闭环与并行任务安排](./OQ-closure-and-parallel-plan.md)、[架构文档体系](../../../docs/架构文档体系与变更管理.md)

## 1. 结论

| 角色 | 是否可并行继续 | 说明 |
|---|---|---|
| **Product Designer（按模块）** | ✅ **可以，立即开始** | 各模块 UI/UX 设计不依赖实现；依赖已批准的 Task Order + Architect 契约 + 详细方案 v3.2 |
| **Architect（按模块）** | ⚠️ **大部分已完成** | 22 份契约/影响方案已交付；剩余仅 **V-01/V-02 DSH 能力验证** + 细节收尾，建议 1 个 Architect 统一收尾，不拆 7 个 |

## 2. Product Designer 按模块启动（7 个模块）

每个模块 PD 的通用指令：

```text
你是 EAAGP <模块> 的 Product Designer Agent，负责该模块 UI/UX。
工作目录：E:\work\deepseek harness

【必读】
1. .tasks/approved/T4-<模块>/task-order.md
2. .tasks/review/EAAGP-004-v2/architect/<对应契约>.md
3. docs/architecture/企业Agent平台详细方案设计-v3.2.md
4. docs/collaboration/06-DESIGN-COLLABORATION.md

【输出】
- 该模块页面的 Wireframe、高保真 UI、可交互原型
- 页面状态矩阵（正常/空/加载/错误/无权限/UNKNOWN）
- 与真实 API 契约对齐的 Design Handoff
- 截图证据

【边界】
- 只做设计，不写生产代码
- 不 commit/push
- 设计基线须 Human 冻结后才能进入开发

【交付】
提交设计包 + 证据；标注 NOT RUN / 待确认项。
```

各模块对应关系：

| 模块 | Task Order | Architect 契约 | UI 范围 |
|---|---|---|---|
| SEC | T4-SEC | `architect/usage-grant-contract.md` | 授权/审批/密钥 |
| FLT | T4-FLT | `architect/execution-pool-and-dsh-registration.md` | 资源注册/池/attestation |
| RUN | T4-RUN | `architect/immediate-termination.md` | 运行监控/复核/终止 |
| MKT | T4-MKT | `architect/automation-subscription-contract.md` | 市场/Listing/Grant/Subscription |
| AUTO | T4-AUTO | `architect/scheduling-and-capacity.md` | 订阅/调度/池/复核 |
| DELIV | T4-DELIV | `architect/resource-manifest-contract.md` | 装载/Ready/会话 |
| GW | T4-GW | `architect/tool-execution-modes.md` | 工具注册/三模式 |

## 3. Architect 收尾启动（1 个）

```text
你是 EAAGP Architect Agent，负责平台 v2.1 的技术收尾。
工作目录：E:\work\deepseek harness

【必读】
1. .tasks/review/EAAGP-004-v2/architect/（22 份交付）
2. docs/adr/0006~0012
3. governance/src/dsh-sdk-adapter.ts、node-agent/node-agent.mjs

【任务】
1. V-01：DSH 0.2.1-rc.3 是否支持会话级/agent 级插件注入、工具调用取消、参数级 guard。
2. V-02：preset 同 id 合并语义与版本化方案可行性。
3. 收尾：SEC/FLT/RUN/MKT/AUTO/DELIV/GW 细节契约的最终确认（只补差，不重写）。

【边界】
- 只读调查 + 写 .tasks/review/EAAGP-004-v2/architect/validation/
- 不改生产代码/Migration/注册表/PD 文件
- 不 commit/push

【交付】
V-01/V-02 验证报告 + 对各模块契约的最终差异清单。
```

## 4. 依赖与顺序

- **PD 可立即并行**（7 个模块独立，不互相阻塞）。
- **Architect 收尾**可立即并行（只读调查）。
- **Developer** 仍按 `T4-CGATE → SEC → FLT → RUN → MKT/AUTO/DELIV/GW → ASSET` 推进。
- **设计基线冻结**：PD 交付后须 Human 确认，才能进入对应模块的 UI 实现。
