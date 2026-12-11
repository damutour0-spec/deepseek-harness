# 领域数据所有权、集成关系与调用链

| 项 | 内容 |
|---|---|
| Baseline ID | AC-BASELINE-2026-12-09 |
| Version | 1.0.0 |
| Status | **FROZEN** |
| 确认日期 | 2026-12-09 |
| 架构决策负责人 | Human |
| 领域 Owner | **A** 资产生产化（Asset / Release）；**B** 安全治理与 Runtime 基础（Principal / Decision / Approval / Action Registry / 审计契约 / 幂等契约）；**C** 资产消费与业务价值验证（RolePackage 消费发布、Listing / Application / Grant、价值观察）；**RUN** 执行（Assignment、装载、TaskRun、运行证据） |
| 适用范围 | A/B/C/RUN 的数据所有权、集成关系、调用链，以及跨域契约归谁。不含表结构与接口路径。 |
| 已知未决事项 | 受保护操作全量清单、撤权收尾算法、指标阈值、生产准入、六类扩展字段、Gap Assessment。见 [00-architecture-baseline.md](00-architecture-baseline.md) §6。 |
| 决策记录 | [ADR-002](decisions/ADR-002-a-c-b-run-boundaries.md) |

> **冻结的是架构基线和验收标准，不是代码实现。** 后续修改必须关联 ADR，不得直接修改已冻结的架构原则。Gap Assessment 若发现代码与基线冲突，记录差距并提出修正，不迁就现有实现改基线。

验收口径见 [01-acceptance-criteria.md](01-acceptance-criteria.md)。契约正文见 [03-cross-domain-contracts.md](03-cross-domain-contracts.md)。

## 1. 所有权规则

三条规则同时生效。

1. **版本 ID 各领域自管。** 资产版本由 A 铸造，RolePackage 与 Grant 所在消费版本由 C 铸造，Assignment 与 TaskRun 由 RUN 铸造，审批与决策版本由 B 铸造。引用方保存上游 ID，不重编号，不把上游 ID 换成自己的序列后再当作权威。
2. **Principal、Decision、Action Registry 由 B 统一。** 主体种类、本次允许或拒绝、受策略保护动作的注册名，全平台一份。各领域使用这些名字，不维护私有副本。
3. **幂等契约统一，事实归各领域。** 什么叫「同一次请求」、冲突时如何拒绝，由 B 的幂等契约规定。哪个 Release、哪笔 Grant、哪次 TaskRun 被收成一个有效结果，记在产生该对象的领域。

B 统一治理契约，不接管业务数据所有权。治理契约是必填语义和拒绝条件。业务数据是各领域为完成自己的闭环而保存的事实。

## 2. 数据所有权

| 事实 | Owner | 其他领域可以做什么 | 其他领域不可以做什么 |
|---|---|---|---|
| Asset 身份、版本、Digest、生命周期、类型化扩展 | A | 按版本 ID 与 Digest 引用 | 另建资产身份；原地改写已冻结版本 |
| Asset Release | A | C 作为 RolePackage 的输入；RUN 核对装载目标 | 把 Release 当成 Grant 或 Assignment |
| RolePackage 及其消费侧 Release | C | RUN 按版本与 Digest 装载 | A 用它来完成授权分配 |
| Listing、Application | C | B 读取申请内容以做审批 | 把申请状态写成「已授权」 |
| Grant | C | B 做 Decision 时把 Grant 当前有效性作为输入；RUN 不在 PDP 之前截断 | A 创建或撤销 Grant |
| 价值观察与 BusinessOutcome 的业务复核 | C | 引用 RUN 的 TaskRun 与 A 的 Version | 改写 TaskRun 或已冻结资产 |
| Principal、Decision、Action Registry | B | 各领域在调用和审计中引用 | 私有主体目录；未注册却执行受策略保护 Action |
| Approval | B | A 为受控发布发起；C 为 Grant 发起 | 把审批记录当作 Grant 或 Release |
| 审计契约、幂等契约 | B | 各领域按契约写入自己的事实 | B 把业务行搬进治理库来「统一所有权」 |
| Assignment、Manifest/Load 的期望与观测、TaskRun、运行证据 | RUN | A 读取反馈；C 读取结果以做价值复核；B 核对策略是否被调用 | Runtime 在撤权后自行决定安全收尾 |

资产的 Owner 字段是公共字段，表示业务责任人，不是上表的领域 Owner。领域 Owner 表示哪条主线拥有这类事实。

### 2.1 A 与授权分配的边界

A 只产出 Release。授权与 Assignment 由 C/RUN 负责。

A 的闭环把「授权分配 → Runtime 装载消费 → 运行反馈」列为必须看见的下游结果。这是验证，不是职责转移。A 验证下游消费结果，不承担分配职责。A 不写入 Grant，不写入 Assignment，不替 C 完成四眼，不替 RUN 选择收尾策略。

### 2.2 身份的三种关系

每次跨域动作都要能还原下面三种身份关系。委托执行关系可审计。

| 关系 | 含义 | 审计要求 |
|---|---|---|
| Human Actor | 实际发起的人 | 有人类发起人时必须留下，不能只留服务账号 |
| Agent/Runtime Principal | 代理或 Runtime 的执行主体 | 与 Human Actor 分开记录 |
| Enterprise Service Identity | 企业服务账号 | 允许作为调用凭证；不因企业服务账号丢失实际发起人 |

服务账号发起的调用，审计同时留下 Enterprise Service Identity 和实际发起人。没有人类发起人的系统调用，实际发起人显式为空，并留下是哪一个服务身份。不得把服务账号填进 Human Actor 字段来凑齐审计。

## 3. 集成关系

```mermaid
flowchart LR
  subgraph Aline [A 资产生产化]
    Asset[Asset 版本]
    Rel[Release]
    Asset --> Rel
  end
  subgraph Bline [B 治理契约]
    Idn[Principal]
    Apr[Approval]
    Dec[Decision / PDP]
    Reg[Action Registry]
  end
  subgraph Cline [C 消费与价值]
    Rp[RolePackage Release]
    Grant[Grant]
    Value[价值三层 / BusinessOutcome]
    Rel --> Rp
    Rp --> Grant
    Grant --> Value
  end
  subgraph Rline [RUN 执行]
    Asg[Assignment]
    Run[TaskRun]
    Asg --> Run
  end
  Rel --> Apr
  Grant --> Apr
  Apr --> Dec
  Idn --> Dec
  Reg --> Dec
  Grant --> Asg
  Rel --> Asg
  Run --> Dec
  Run --> Value
  Run --> Asset
```

读图约定：

- 实线箭头是事实依赖：下游引用上游的版本 ID 与 Digest，不复制权威。
- A 指向 Approval 的是受控发布申请。C 指向 Approval 的是 Grant 四眼申请。
- TaskRun 指向 Decision：每一次受保护 Tool 调用都询问 PDP，包含撤权之后仍在运行的 TaskRun。
- TaskRun 指向价值：RUN 提供运行事实，C 做业务复核。
- TaskRun 指向 Asset：运行反馈被 A 读取，用于下一版本。反馈不写回已冻结版本。

## 4. 调用链

### 4.1 A 生产链

1. Studio 创建资产草稿。六类资产使用同一套生命周期和版本体系。类型化扩展字段可以不同。
2. A 注册资产，分配 Asset ID，绑定 Tenant 与 Owner。
3. A 验证内容并解析依赖。依赖指向其他资产的版本 ID。
4. A 构建并冻结版本，计算 Digest。冻结之后的版本内容不再改写。
5. 规定的受控发布必须无条件走四眼审批。A 向 B 发起审批，由两名不同主体批准。不得因这次发布尚未写入「其他受保护操作」清单而跳过审批。普通内部操作（草稿编辑、验证、只读查询）不必纳入审批体系。
6. 四眼审批通过后，A 发布 Release。Release 只包含已冻结版本与 Digest。未批准不得发布。
7. A 停止。授权分配不在这条写链上。本阶段全部 Grant 同样无条件走四眼，见 C 链。

### 4.2 C 消费链

1. C 读取 A 的 Release，不改 A 的版本 ID。
2. C 做 RolePackage Build/Release，铸造自己的版本 ID，钉住 A 的 Release 与 Digest。
3. C 上架 Listing，接受 Application。申请能力不得超过已发布能力。
4. C 为 Grant 向 B 发起四眼审批。本阶段 Grant 全部强制四眼。同一主体不能完成两票。
5. 四眼通过后，C 写入有效 Grant。Grant 的业务事实归 C。
6. C 不创建 Assignment。C 把有效 Grant 与 RolePackage Release 交给 RUN。

### 4.3 RUN 执行链

1. RUN 创建 Assignment，引用 C 的 RolePackage Release、Grant 与 A 的 Digest。
2. RUN 装载 Manifest。Digest 不一致则拒绝。
3. RUN 创建 TaskRun。身份关系按 §2.2 记入运行证据。
4. TaskRun 的每次受保护 Tool 调用询问 B 的 PDP。Action 必须已在 Action Registry 注册。
5. Grant 撤权或失效后，后续每次受保护 Tool 调用把 Grant 状态作为输入重新提交 PDP，产生一条新的拒绝 Decision，并留下审计证据。明确策略若规定安全收尾动作，该动作另有一条引用该策略的 Decision。Runtime 不自行判断安全收尾。
6. RUN 把运行证据交给 C 做价值复核，并把反馈交给 A 作为新版本的输入。

### 4.4 一条请求上的跨域顺序

对一次受保护的 Tool 调用，PDP 必须产生一条新的 Decision。Grant 的当前有效性是这条 Decision 的输入，不是 Decision 之前的失败关闭闸门。撤权后的受保护操作必须重新评估，并留下拒绝的 Decision 与审计证据。

1. 识别 Human Actor、Agent/Runtime Principal、Enterprise Service Identity 与委托，作为 Decision 的输入。
2. 识别 Tenant，作为 Decision 的输入。
3. 读取 TaskRun 所绑定的 Release Digest，作为 Decision 的输入。
4. 读取 Action 是否已在 Action Registry 注册，作为 Decision 的输入。
5. 把上述事实与 Grant 的当前状态（有效、过期、不存在或已撤权）一起提交给 PDP。B 为这一次调用产生新的 Decision。Grant 已失效、Digest 不一致、跨租户或 Action 未注册时，Decision 为拒绝。不得在询问 PDP 之前截断，从而省掉 Decision 与审计。
6. 只有 Decision 允许时，RUN 才执行该 Tool 调用。
7. 允许与拒绝都写入审计。撤权之后的受保护操作留下的是拒绝 Decision 和对应审计。安全收尾若发生，来自另一次引用明确策略的 Decision，不依赖 Runtime 自行判断。

没有新的 Decision，调用失败关闭，不产生新的有效业务结果。拒绝的 Decision 同样不产生新的有效业务结果。

## 5. 跨域契约归属

契约正文在 [03-cross-domain-contracts.md](03-cross-domain-contracts.md)。归属如下。

| 契约 | 契约 Owner | 业务事实落在 | 主要消费者 |
|---|---|---|---|
| Asset | A | A | C、RUN；B 只校验 |
| Release | A | A | C、RUN |
| Identity | B | B 持有主体与委托规则；调用事实留在各领域审计里 | A、C、RUN |
| Authorization | B 拥有 Decision 语义 | Grant 在 C，Assignment 在 RUN | C、RUN；A 只验证下游结果 |
| Approval | B | B | A、C |
| Runtime | RUN 拥有执行事实；B 拥有其中的策略检查点 | RUN | C、A、B |
| Audit | B 拥有契约 | 各领域写自己的审计事实 | 全部领域与 Human 复核 |
| Idempotency | B 拥有契约 | 各领域保存自己的幂等事实 | 全部写路径 |

## 6. 集成时禁止的捷径

- 用资产权限代替 Grant，或用 Grant 代替本次 Decision。
- 用审批通过代替 Release，或用 Release 代替 Grant。
- 用企业服务账号填平 Human Actor。
- 受策略保护的 Action 未注册就执行。普通内部操作不必全部纳入审批体系，但一旦被策略保护，就必须先注册。
- 撤权后由 Runtime 选择「继续跑完」「立刻停」或「只停下一步」。这个选择属于明确策略。
- 为了幂等而宣称传输层绝对只送达一次。重复与并发只要求不产生重复有效业务结果。
- 用局部测试报告代替 §4 的真实调用链。真实集成环境或隔离 LAB 都可以；生产执行不是本基线的验收条件。

## 7. 变更规则

领域之间新增一种事实引用时，先确认版本 ID 仍由原领域铸造，再确认有没有把业务行搬进 B。两类情况都要新的 ADR：把已冻结的所有权改到另一个领域，或者让某个消费者重编号上游版本。只增加不改变所有权的可观测字段，由该契约 Owner 在同一主版本内追加，并保持拒绝条件不被放宽。
