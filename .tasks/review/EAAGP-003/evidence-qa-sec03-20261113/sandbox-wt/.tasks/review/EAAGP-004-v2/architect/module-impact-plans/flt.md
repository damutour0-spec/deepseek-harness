# 板块影响方案：FLT（舰队与运行时）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（FLT 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-9/10、[execution-pool-and-dsh-registration.md](../execution-pool-and-dsh-registration.md)、[scheduling-and-capacity.md](../scheduling-and-capacity.md)
- 基线：ADR-0005（Assignment 权威）；现状：`node`/`runtime_instance`/`runtime_assignments`/`task_run`、enrollment + mTLS、节点心跳与轮询

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| `node` / `runtime_instance` | 扩展 | 新增 fleet tags、容量、attestation 引用；心跳增加容量/复证信息 |
| `runtime_assignments` | 语义保持 | **Assignment 仍是发布与接单最小权威单元**（ADR-0005 不改变）；池是调度选择层，不是接单权威 |
| `DSHResource` | **新增** | 资源身份（tenant+node+instance）、注册状态、attestation、容量、lastSeen；与 instance 区分 registered/ready/accepting |
| 资源注册 API | **新增** | `/api/v1/market/dsh/resources/register|attest|heartbeat`（与 FLT 现有 nodes/instances 协同） |
| 门禁 | **新增** | 市场/会话/ToolGrant 依赖资源 REGISTERED + attestation 有效 + tenant 绑定 |
| 池成员 | **新增** | 池按标签/兼容矩阵匹配资源（M-04）；**`execution_pool` 表归 FLT（FLT-D1）**；AUTO 只调度使用；成员动态派生、不物化 |
| 撤销联动 | **扩展** | 资源 suspended/revoked → 关联 Assignment 暂停接单 + Lease/ToolGrant 失效 + 会话终止 |
| 节点协议 | **谨慎扩展** | 优先复用现有轮询/心跳；如需新增注册/复证/容量上报，需 ADR（D3 不 fork DSH） |

**关键判断**：FLT 的 **Instance/Assignment 权威模型不变**；新增的是"资源注册与证明"这一市场/调度视角的身份层，以及为池/调度提供的标签与容量数据。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| FLT-EXT-01 DSHResource 注册契约 | resourceId 生成规则、注册请求/挑战响应/attestationDigest/TTL/复证/暂停/吊销 | proposed |
| FLT-EXT-02 心跳 v2 | 增加 `resourceId/attestationDigest/runtimeVersion/capacity{maxConcurrentRuns,activeRuns,depth}/assignments[]/sessionLeases[]`；保留旧字段兼容 | proposed |
| FLT-EXT-03 池候选查询契约 | 按 tenant/fleetTags/兼容/容量/Assignment ready 返回候选 + 状态原因（供 Dispatcher） | proposed |
| FLT-EXT-04 资源状态与接单联动 | suspended/revoked/attestationExpired → `accept_new_tasks=false`、停止派发；恢复需复证 | proposed |
| FLT-EXT-05 容量口径 | 中心侧 activeRuns 计数为准，节点上报用于交叉校验；不一致告警 | proposed |

> 契约均为提案；FLT 不修改 ADR-0005，不改变 TaskRun 冻结/Assignment 校验规则。

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action 注册 | 新增 `dsh.resource.*`/`mkt.pool.*`；FLT 既有 Action 不变 | 不返工，扩展注册 |
| C-02 Principal | DSHResource 作为新的资源 Principal（`resourcePrincipal`）；需与 SEC Principal v2 对齐 | **需对齐**（SEC 主导 C-02 扩展，FLT 消费） |
| C-03 审批 | FLT 不新增审批对象 | 不返工 |
| C-04 撤权 | 资源 suspended/revoked 的"已部署实例"政策与 ShareGrant 撤权语义需一致（H-SEC-02） | 需对齐（不返工） |
| C-05 幂等 | 注册/复证请求幂等键 + canonical 挑战签名；纳入共享向量 | 不返工，扩展向量 |
| C-06 闭包/digest | Assignment 的 artifact/digest 权威来自 RBR；资源 attestation 不替代 | 不返工（消费方） |
| C-07 Migration 顺序 | FLT Migration（资源表/字段）需排入共享顺序，先于 MKT 池/调度依赖 | 不返工，Manager 更新顺序 |

**结论**：FLT **不触发结构性返工**；需在 SEC 主导下对齐 C-02（资源 Principal）与 C-04（撤权），并新增资源注册/attestation 契约与 Migration 顺序项。

## 4. 实施顺序与依赖

1. **FLT-1**：资源身份/注册/attestation（最小 mTLS+节点密钥）——M-03 门禁前提。
2. **FLT-2**：心跳 v2（容量/复证/Assignment 状态）——调度候选与容量。
3. **FLT-3**：资源状态与 Assignment 接单联动（suspended/revoked）。
4. **FLT-4**：池候选查询接口（供 Dispatcher）。
5. **FLT-5**：撤销/吊销级联 Lease/ToolGrant（与 SEC/MKT 协同）。

**依赖**：SEC（Principal/证书/信任库/审计）、MKT（池/订阅）、RUN（TaskRun 状态）、DSH Runtime（注册/复证实现）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 资源注册协议变更导致存量节点不兼容 | 新接口 additive，旧 nodes/instances 保留；注册可选灰度 | 关闭资源门禁，回退到 instance 维度（功能受限） |
| attestation 强度不足（仅 token） | 推荐 mTLS+节点密钥；设备声明附加 | 提高门禁强度或暂停资源 |
| 容量上报不实/漂移 | 中心计数为准 + 交叉校验 + 告警 | 调度降级为保守容量（固定并发） |
| 资源吊销未及时传播 | Lease TTL + revocationEpoch + 推送 | 手动吊销 Lease；停止池派发 |
| 与 ADR-0005 冲突（多个 Artifact/Assignment） | 保持"一个 DSH 进程一个 active Artifact"；池不驱动多版本并行 | 回退池调度，按单 Assignment 派发 |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| OQ-29 | 注册/attestation 机制（mTLS/节点身份/设备合规/tenant 绑定）（BLOCKER） | SEC + Human |
| OQ-34 | 无容量策略（排队/拒绝/扩容） | Human + Architect |
| — | resourceId 生成规则（稳定可重建 vs 注册分配） | Architect + FLT |
| — | 是否修改节点协议（新增注册/复证/容量） | Manager + DSH/FLT |
| — | 资源池是否允许跨 node 聚合（建议允许，按标签） | Architect |

## 7. NOT RUN

- 未修改 FLT 代码/Migration/契约；未实现资源注册/attestation/心跳 v2/池候选查询。
- 未在真实节点/mTLS 环境验证；未做容量/调度压测；未验证存量节点兼容性。
