# EAAGP-004 Enterprise Agent Marketplace：独立会话详细设计启动包

- 版本：1.0
- 下发日期：2026-11-09
- Task ID：EAAGP-004
- Design Owner：Architect Agent D
- Manager / Integration Owner：Manager Agent
- 当前状态：**READY（启动包已下发，待 Human 启动独立会话；未开始设计执行）**
- 工作目录：`E:\work\deepseek harness`
- 下发时代码 HEAD：`37e31c4f9e3adad7e056092a8fcace26cac3e10b`
- 文档基线：[FOUR-DOMAIN-DESIGN-BASELINE.json](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- 主交付目录：`.tasks/review/EAAGP-004/`
- 执行方式：Human 将本文件第 12 节提示词复制到新的 Architect Agent D 会话；Manager 不直接启动执行 Agent

## 1. 任务目标与结论上限

本任务完成 Enterprise Agent Marketplace 的“零到一详细设计＋现有治理能力复用差分”，覆盖 REQ-MKT-001～010 及 Task Order 中的 AST／RBR／SEC／FLT／RUN／UI 关联需求。

目标不是只写概念说明或评审意见，而是形成可以连续走查和反证的完整设计包：

```text
真实治理对象
→ 上架草稿与审核
→ 授权目录与详情
→ 获取／安装申请
→ 审批与固定安装快照
→ Release／Assignment 集成
→ Desired／Observed／实际 ready
→ 升级、撤权、下架、历史与审计
→ 页面、API、数据、权限、时序和可执行反例
→ Full-stack 实施切片与后续 E1～E3 验收
```

本任务只交付目标设计和 DESIGN-E0 参考模型证据。即使全部脚本 PASS，也只能提交 `REVIEW`，不能宣称生产代码、数据库、API、浏览器、真实节点、独立 QA、Manager 集成、Human 验收或实施授权已经通过。

## 2. 启动条件与当前依赖事实

启动所需的上游契约草案和评审结论已经具备，但上游联合复审仍为 `CHANGES_REQUIRED`。本任务可以开展完整设计，不能提前关闭上游门禁或进入最终目标设计验收。

| 依赖 | 当前可用输入 | Architect D 必须遵守的边界 |
|---|---|---|
| C-01 Action | [SEC 机读注册表](../EAAGP-003/action-registry.json)已有六个 MKT Action | 只能把注册表中的值称为已登记；新增或改义只能提交 proposed 提案，不得修改 SEC 注册表 |
| C-02 Principal／Decision | [SEC 数据契约](../EAAGP-003/data-structures.md)和 RBR 映射 | 使用服务端权威 Principal、`PERMIT／DENY`、reasonCode、policyDigest；不得信任请求体身份 |
| C-03 审批与消费 | C-03 已设计对齐；RBR 使用 `CONSUME_PENDING → CONSUMED` 两阶段投影 | MKT 不得另建孤立审批事实；受理、审批、Execution、业务 receipt 和 Assignment ready 分离 |
| C-04 ShareGrant／撤权 | H-SEC-02 仅批准推荐方向，四项具体参数仍空白 | 可见、raw、申请、安装、执行分离；未决政策默认拒绝并列 Human 决策卡 |
| C-05 幂等 | SEC／RBR 已采用六段键；共享权威向量尚未固化 | 使用六段键；SEC 向量只能标为草案输入，MKT 自行提供请求向量，不能宣称共享向量已批准 |
| C-06 Role Closure | AST 扩展契约和 `role-closure-contract.json` 仍缺失 | 无完整权威闭包、兼容和 ACL 证据时 fail-closed；禁止客户端自报闭包直接上架或安装 |
| C-07 实施顺序 | [19-wave 共享文件顺序](../cross-domain-implementation-sequence.json)已设计对齐 | Architect D 只提出 MKT 增量顺序建议，不修改共享顺序文件，不授权并行修改共享入口 |

完整结论以 [2026-11-09 跨域联合复审](../cross-domain-joint-review.md)为准。上游文件发生漂移时，Architect D 必须记录实际 HEAD、文件差异和受影响设计，不得静默沿用本启动包摘要。

## 3. 权威订单与必读输入

开始设计前必须实际读取：

1. 根 `AGENTS.md`、`README.md`、`docs/开发计划-v3.1.md` 和最新项目归档。
2. [Task Order](../../approved/EAAGP-004/task-order.md)、[Architect Assignment](../../approved/EAAGP-004/architect-assignment.md)。
3. [Architect 通用提示词](../../../docs/collaboration/prompts/ARCHITECT-AGENT.md)和 [Marketplace Full-stack 边界](../../../docs/collaboration/prompts/FULLSTACK-ENTERPRISE-AGENT-MARKETPLACE.md)。
4. [REQ-MKT](../../../docs/requirements/REQ-MKT-enterprise-agent-marketplace.md)及 Task Order 引用的 AST／RBR／SEC／FLT／RUN／UI 需求。
5. EAAGP-001～003 当前设计包，至少包括各域 `architecture-design-package.md`、`adr-contract-drafts.md`、`data-structures.md`、`data-contracts.schema.json`、`data-examples.json`、`sequence-diagrams.md`、`implementation-slices.md`。
6. [SEC 权限矩阵](../EAAGP-003/permission-matrix.md)、[Action 注册表](../EAAGP-003/action-registry.json)、[Human 决策清单](../EAAGP-003/human-decision-checklist.md)和 [幂等草案向量](../EAAGP-003/idempotency-vector-draft.json)。
7. [跨域联合复审](../cross-domain-joint-review.md)、[结构化结果](../cross-domain-joint-review-results.json)、[共享文件顺序](../cross-domain-implementation-sequence.json)和[四领域总计划](../../approved/FOUR-DOMAIN-DESIGN-PLAN.md)。
8. 当前 `governance/`、`console/`、数据库 Migration、测试和配置中的真实实现。不得把历史“Marketplace 未发现实现”结论当作当前事实，必须重新检索并列证据。

## 4. 单一主责与写入隔离

- 唯一设计主责：Architect Agent D。
- 允许写入：`.tasks/review/EAAGP-004/` 内本任务设计、Schema、示例、预览、独立验证脚本、结果和交付报告。
- 本启动包由 Manager 持有，Architect D 不得改写其范围、门禁和审批记录。
- 只读：EAAGP-001～003 全部文件、`.tasks/approved/`、其他任务、共享 `validation/`、生产源码、Migration、运行配置、证书、密钥、节点 Artifact 和外部系统。
- 禁止修改：SEC Action 注册表、共享幂等向量、C-01～C-07 结果、共享实施顺序、Task Order 状态、ADR 接受状态和其他 Agent 报告。
- 不启动 Full-stack Developer D 并行修改设计；Developer D 后续只做独立可实施性评审。
- 不执行 commit、push、merge、发布、真实安装或生产操作。
- Git 分支／Worktree 按新会话实际平台登记；Manager 本次不代创建。纯设计阶段以独立任务目录隔离写入，不因任务下发自动获得 Git 写授权。

## 5. 标准交付清单

以下交付均为强制项；不适用内容必须说明理由，不能用“后续补充”代替。

| 交付物 | 必须达到的深度 |
|---|---|
| `current-state-matrix.md` | REQ-MKT 10/10；逐条列复用／扩展／新增／非范围、当前代码或文档证据、差距和未复验项 |
| `reuse-and-gap-analysis.md` | AST／RBR／SEC／Fleet／RUN／UI 复用边界、方案比较、开放决策、风险与明确非范围 |
| `architecture-design-package.md` | 端到端主线、对象权威、API、事务、事件、错误、权限、审计、非功能、降级与恢复连续对应 |
| `cross-domain-contract-map.md` | 每个上游字段／对象／Action／digest／状态的采用位置、版本、缺口、fail-closed 行为和责任人 |
| `marketplace-state-machines.md` | Listing、Revision、申请、安装快照、升级、撤权、下架逐状态进入／退出／非法流转／并发／恢复 |
| `permission-matrix.md` | 主体、资源、canonical Action、对象范围、实际 PEP、允许／拒绝、HTTP／业务错误和审计 |
| `action-contract-proposals.json` | 已登记六个 Action 的采用清单，以及新增／改义提案；提案必须标 `PROPOSED_NOT_REGISTERED` |
| `adr-contract-drafts.md` | 关键方案 A／B、成本、风险、兼容、推荐和 Human 决策；全部保持 `proposed` |
| `sequence-diagrams.md` | 正常、拒绝、并发、撤权、UNKNOWN 和恢复时序；标明权威数据、事务、事件、副作用和审计 |
| `data-structures.md` | 字段名、类型、必填、可空、默认值、权威来源、敏感级别、不可变性、唯一键和跨对象 digest |
| `data-contracts.schema.json` | 可机读对象、枚举、必填、unknown 字段拒绝、tenant／版本／digest／状态约束 |
| `data-examples.json` | 一套完整一致正例及可机读反例；来源、Listing、申请、审批、快照、Release、Assignment、审计可互查 |
| `ui-preview.md`＋`ui-preview.png` | 发布方与使用方关键页面和异常状态；字段、按钮、API、权限和错误可追踪，不接受占位图 |
| `implementation-slices.md` | 最小真实闭环优先；每片唯一主责、完整技术层、精确文件边界、依赖、Demo、测试、Migration、回滚 |
| `acceptance-plan.md` | 正常、异常、越权、并发、持久化、UNKNOWN、升级、撤权、回滚及 E0～E3 分级证据 |
| `verification-guide.md` | Human／Developer／QA 可复现的阅读顺序、脚本命令、通过条件、失败复现和证据上限 |
| `validation/run_validation.py`＋领域脚本 | 本任务独立 DESIGN-E0 runner 和真实断言；不改共享 runner，不固定输出 PASS |
| `scenario-validation-report.md` | 实际命令、时间、Schema 和场景结果、失败含义、生成证据和 NOT RUN |
| `validation/results/EAAGP-004.json` | runner 实际生成的结构化原始结果，含脚本哈希和逐项状态 |
| `human-decision-checklist.md` | 业务／权限／审批／升级／撤权决策卡；推荐安全默认值但不替 Human 签批 |
| `task-completion-report.md` | 需求追踪、实际文件、实际命令、缺陷、依赖、未覆盖项、回滚和提交评审结论 |

## 6. 必须回答的架构问题

### 6.1 上架对象与不可变修订

1. 比较 RoleDefinition、RolePackage、受控投影三种首期上架方案，给出推荐及不采用理由。
2. 明确 Listing、ListingRevision 与 RolePackage／Artifact／Evaluation／Release 的权威关系、精确版本和 digest。
3. 未冻结、闭包不完整、越权、评估不合格、兼容未知或来源废弃时的拒绝规则必须可执行。
4. 已发布元数据、截图、风险、许可或可见范围变化如何形成新 Revision；历史申请、安装和审计不得原地改写。
5. 上架审核与 PackageRelease 审批复用还是分离，必须说明职责分离、quorum、payloadHash 和失效边界。

### 6.2 目录、详情与防泄露

1. 搜索、筛选、计数、排序、分页和错误响应不得泄露隐藏条目的存在性、名称、owner、版本或风险。
2. 详情中的版本、digest、依赖、评估、样本、兼容、权限和数据风险均可回查权威对象。
3. 评估失效、样本不足、依赖漂移、来源废弃、兼容 UNKNOWN 时禁止显示笼统“安全／生产可用”。
4. 市场投影需要重新授权和失效更新；不能通过长期复制形成绕过 AST／RBR／SEC 的第二权威。

### 6.3 获取申请、审批与安装快照

1. 统一“获取／订阅／安装／升级”的对象和术语，不能同义混用；若保留不同对象，说明状态和权限差异。
2. 申请绑定申请人、source／target tenant、固定版本、目标环境、实例选择器、数据范围、用途、策略版本和 canonical payloadHash。
3. 六段幂等键为 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`；requestHash 独立。
4. 同键同载荷返回首结果，同键异载荷 409，`IN_PROGRESS` 不得双写；版本、范围、目标或策略变化使旧审批失效。
5. 固定 InstallSnapshot 必须可重放来源证明、包／闭包／评估／策略／目标 digest；不得把可见权限当作安装或执行权限。
6. 获批后只能调用现有 Release／Assignment 流程；申请受理、审批通过、Execution、Release、Desired、Observed、实例 ready 和 Assignment ready 分开。
7. 无合格 Release、无兼容实例、审批过期、scope 改变、nonce 重放或外部 UNKNOWN 时必须失败关闭或只对账，禁止伪造成功。

### 6.4 升级、撤权、下架与审计

1. 新版本必须重新评估、审批和获取／升级决策；禁止 `latest` 静默替换已安装版本。
2. 并发升级、重复升级、目标漂移、部分失败、回滚和旧 TaskRun 的版本边界必须明确。
3. 撤权与下架分别定义；新发现、新申请、新安装、新执行、已部署实例和历史查询不能混为一个开关。
4. H-SEC-02 四项参数未填写前不得自创已批准政策；推荐方案必须标 proposed，并对未决高风险行为默认拒绝。
5. 上架、审核、敏感查看、申请、审批、安装、升级、撤权、下架和导出均关联 actor、tenant、request／trace、版本、目标范围和前后摘要。
6. raw／export 再次授权；截图、附件、元数据和审计不得泄露秘密、敏感知识正文或未审查代码。

## 7. 当前 MKT Action 采用约束

SEC 注册表当前只有：

```text
mkt.catalog.read
mkt.package.read
mkt.package.publish
mkt.install.request
mkt.install.approve
mkt.install.execute
```

Architect D 必须逐项说明用途、PEP、资源范围和是否足够覆盖 REQ-MKT-001～010。特别检查 `mkt.package.*` 的 `MarketplacePackage` 与 Listing／RolePackage 是否存在语义混淆，不得自行把既有 Action 改成新含义。

如设计需要 Listing 草稿、审核、修订、下架、升级、撤权或敏感查看等新动作，只能在 `action-contract-proposals.json` 和权限矩阵中提出 canonical `<domain>.<noun>.<verb>` 提案，状态统一为 `PROPOSED_NOT_REGISTERED`。后续由 Architect C／Manager 统一登记；未登记前相关生产实施保持阻塞。

## 8. 时序、页面与核心场景最低标准

### 8.1 必须可连续走查的时序

至少覆盖以下十条主线，允许拆得更细：

1. 合格 RolePackage → 上架草稿 → 独立审核 → 上架 → 不可变 Revision。
2. 不合格来源、闭包缺失、越权或自审 → 拒绝且无部分上架事实。
3. 授权目录检索与隐藏条目防枚举 → 详情证据下钻。
4. 评估失效、依赖漂移、兼容 UNKNOWN → 详情和申请阻断。
5. 获取申请 → 六段幂等 → canonical payloadHash → 独立审批。
6. 固定 InstallSnapshot → 原子消费 → Release／Assignment → 两阶段业务投影。
7. 部署拒绝、部分失败、UNKNOWN → 查询对账／恢复，不盲重试、不伪造 ready。
8. 新版本 → 新评估／审批／升级决策 → 并发与回滚。
9. ShareGrant 撤权／Listing 下架 → 后续动作拒绝、历史保留、已部署实例按批准政策处理。
10. 审计查看／raw／export 再授权 → append-only 事件与可核对 digest。

### 8.2 页面预览必须覆盖

- 发布方：来源选择、草稿、审核、驳回、Revision、下架。
- 使用方：目录、详情、证据、申请、审批状态、部署状态、升级和历史。
- 通用状态：加载、空、失败、无权限、隐藏条目、冲突、审核中、stale、样本不足、不兼容、UNKNOWN、部分完成、撤权和已下架。
- 明确区分申请受理、审批通过、部署中、Observed 回执、实例 ready 和 Assignment ready。
- 静态图必须清晰可辨认，并与 Schema、API、权限矩阵和时序使用同一组字段；静态预览不等于浏览器验收。

### 8.3 DESIGN-E0 至少 18 个独立风险场景

| 场景 | 必须真实断言的风险 |
|---|---|
| MKT-01 | 合格精确来源可建草稿，来源／闭包／评估／digest 关联一致 |
| MKT-02 | 未冻结、闭包缺失、越权或不合格来源被拒绝且无上架副作用 |
| MKT-03 | 必填元数据、截图／附件敏感边界和发布职责分离生效 |
| MKT-04 | 非法状态流转被拒绝；已发布内容修改生成新 Revision，历史不变 |
| MKT-05 | 目录授权过滤、分页／计数／错误均不泄露隐藏条目 |
| MKT-06 | stale、样本不足、依赖漂移或兼容 UNKNOWN 不显示安全结论 |
| MKT-07 | 申请 canonical payloadHash 可重算；同键同载荷返回首结果 |
| MKT-08 | 同键异载荷 409；`IN_PROGRESS` 竞争无双申请／双审批／双安装 |
| MKT-09 | 版本、目标、数据范围或策略变化使旧审批失效并需新 nonce |
| MKT-10 | 获批安装只生成固定快照并调用 Release／Assignment，不直接写节点 |
| MKT-11 | 无 Release、无兼容实例、来源／目标越权时失败关闭 |
| MKT-12 | 受理、审批、Execution、Desired、Observed、实例／Assignment ready 不混态；UNKNOWN 不显示成功 |
| MKT-13 | 新版本不静默替换；升级需新评估、审批和授权决策 |
| MKT-14 | 可见、raw、申请、安装、执行权限独立，安装不自动获得执行权 |
| MKT-15 | 撤权使后续动作经实际 PEP 拒绝；缓存或旧 grant 不能绕过 |
| MKT-16 | 下架限制新发现／获取但保留历史安装、运行和审计事实 |
| MKT-17 | 审计 hash／关联字段一致；raw／export 再授权，拒绝也留审计 |
| MKT-18 | 并发申请／审批／升级、部分失败和恢复保持唯一副作用及可对账状态 |

每个场景必须有前置、操作、预期状态、实际断言、副作用检查和失败含义。每条 REQ-MKT 至少映射一个场景、一个页面或明确无界面理由、一个后续验收用例。数量不是验收通过的充分条件，不得合并掉上述独立风险。

## 9. 独立验证脚本约束

EAAGP-004 使用本任务目录内的独立 runner，命令固定为：

```bash
python .tasks/review/EAAGP-004/validation/run_validation.py
```

强制要求：

1. 至少包含 Schema 正例、缺必填反例、未知字段反例、跨对象语义四项检查和 MKT-01～18。
2. 真实加载本任务 Schema／示例和 SEC Action 注册表；已登记 Action 与 proposed Action 必须分开验证。
3. digest、payloadHash、eventHash 等必须由 canonical 内容实际重算，不接受常量自证或恒真断言。
4. 至少用篡改 digest、缺字段、未知字段和越权反例证明检查能够失败；任何失败使进程非零退出。
5. 不用 blanket exception 把失败写成 PASS，不为通过脚本而降低设计约束。
6. 生成 `scenario-validation-report.md` 和 `validation/results/EAAGP-004.json`，记录实际时间、命令、脚本 SHA-256、逐项结果和 NOT RUN。
7. 不修改 `.tasks/review/validation/` 共享 runner、common 或 A／B／C 场景；不通过修改共享脚本制造 EAAGP-004 支持。

## 10. Full-stack 实施切片与 Human 决策

### 10.1 实施切片

按完整业务闭环拆分，不按“前端／后端／DB”横切。至少覆盖：

1. 合格来源上架与独立审核闭环。
2. 授权目录、详情与证据下钻闭环。
3. 获取申请、幂等与独立审批闭环。
4. 固定安装快照、Release／Assignment 接入与真实状态闭环。
5. 升级、撤权、下架、历史与审计闭环。

每片列唯一 Developer、UI／API／Service／DB／Migration／权限／审计／测试／文档／Demo／回滚或不适用理由；列精确新增文件和共享文件依赖。共享 `index.ts`、`v1.ts`、`approvals.ts`、`fleet-v1.ts`、`migrations.mjs`、`console/api.ts`、`App.tsx` 只能提出串行增量建议，不在本任务修改。

### 10.2 Human 决策卡至少包括

- H-MKT-01：首期上架对象与受控投影方案。
- H-MKT-02：获取／订阅／安装／升级术语、对象和状态语义。
- H-MKT-03：上架审核与 PackageRelease 审批的复用／分离及职责组。
- H-MKT-04：企业内可见范围、跨租户共享和外部来源边界。
- H-MKT-05：升级授权、已部署实例撤权／下架政策；与 H-SEC-02 的空白参数建立引用，不重复伪造签批。
- H-MKT-06：评价反馈、外部来源、公开市场和计费等是否继续排除或另立需求。

每项提供选项、推荐、安全默认值、影响、决策人和空白签批栏。REQ-MKT 当前为 draft、所有新 ADR 默认 proposed；Architect D 不得自行改为 approved／accepted。

## 11. 完成、验证与提交评审门禁

Architect D 完成设计后必须实际执行：

```bash
python .tasks/review/EAAGP-004/validation/run_validation.py
python .tasks/review/check-design-document-links.py
git diff --check -- .tasks/review/EAAGP-004
```

启动时、尚未新增交付文件前可执行一次：

```bash
python .tasks/review/refresh-design-baseline.py --check
```

该检查只用于核对启动输入。后续本任务新增文件会成为尚未登记的新交付，Architect D 不得自行刷新权威基线或删除文件逃避检查；由 Manager 回收时统一固化。

提交前同时满足：

- REQ-MKT 10/10 映射现状、目标设计、场景、页面、切片和验收。
- 对象权威、字段、状态、API、事务、幂等、并发、权限、审计和失败路径无关键空白。
- 六个现有 MKT Action 已逐项采用；新增／改义仅为明确提案。
- C-04／C-06 等未决依赖有 fail-closed 行为，未把草案写成批准事实。
- 时序、预览、Schema、示例和 18 个场景相互一致，实际脚本结果可追溯。
- 所有 ADR 为 proposed，Human 决策未代签；链接有效，证据边界和 NOT RUN 完整。
- 任务结论只能是 `SUBMITTED_FOR_REVIEW / CHANGES_REQUIRED / BLOCKED`，不能自行改为 INTEGRATION／ACCEPTED。

生产源码测试、PostgreSQL／Migration、Fastify／API、真实浏览器、真实 DSH／多节点、企业身份／CA／外部系统、独立 QA、Manager 集成和 Human 验收均为 **NOT RUN**。

---

## 12. 复制到新 Architect Agent D 会话的完整提示词

```text
你是 EAAGP Architect Agent D，负责 EAAGP-004 Enterprise Agent Marketplace 详细设计与差分实施路线。Human 已批准设计 Task Order 并手动启动本会话；你只负责设计与证据，不编码，不代替 Manager、Developer、QA 或 Human 出结论。

工作目录：E:\work\deepseek harness
下发时 HEAD：37e31c4f9e3adad7e056092a8fcace26cac3e10b
需求：REQ-MKT-001～010 及 Task Order 关联需求
唯一主交付目录：.tasks/review/EAAGP-004/
启动标准：.tasks/review/EAAGP-004/SESSION-LAUNCH-PACKAGE.md

先完整阅读并严格遵守：
1. AGENTS.md、README.md、docs/开发计划-v3.1.md 和最新项目归档。
2. .tasks/approved/EAAGP-004/task-order.md 和 architect-assignment.md。
3. docs/collaboration/prompts/ARCHITECT-AGENT.md 与 FULLSTACK-ENTERPRISE-AGENT-MARKETPLACE.md。
4. docs/requirements/REQ-MKT-enterprise-agent-marketplace.md 及关联需求。
5. SESSION-LAUNCH-PACKAGE.md 第 1～11 节，以及其中列出的 EAAGP-001～003 最新设计、SEC 注册表、Human 决策、跨域复审和共享顺序。
6. 当前 governance、console、Migration、测试和配置的真实实现；不得把历史“无 Marketplace 实现”直接当作当前事实。

第一轮先输出简短启动核对：实际平台／会话、实际 HEAD、工作目录、可读与可写边界、上游输入是否漂移、缺失输入和调查计划。启动核对不是交付终点；无阻断时在同一 session 继续完成调查、设计和验证，不要只提交计划。若关键输入冲突，只停止受影响部分并报告 Manager。

本轮必须直接交付完整设计包，不得只写评审意见：
- current-state-matrix.md、reuse-and-gap-analysis.md、architecture-design-package.md、cross-domain-contract-map.md。
- marketplace-state-machines.md、permission-matrix.md、action-contract-proposals.json、adr-contract-drafts.md。
- sequence-diagrams.md、data-structures.md、data-contracts.schema.json、data-examples.json。
- ui-preview.md、清晰可读的 ui-preview.png、implementation-slices.md、acceptance-plan.md。
- verification-guide.md、独立 validation/run_validation.py 及领域脚本、scenario-validation-report.md、validation/results/EAAGP-004.json。
- human-decision-checklist.md、task-completion-report.md。

设计必须打通：合格 RolePackage／受控投影→Listing 草稿与独立审核→授权目录和详情→固定版本获取申请→六段幂等与 payloadHash→独立审批→固定 InstallSnapshot→现有 Release／Assignment→Desired／Observed／真实 ready→升级／撤权／下架／历史／审计。可见、raw、申请、安装和执行是不同权限；无完整闭包、合格评估、兼容实例或必要审批时 fail-closed，不伪造 ready。

SEC 当前只有 mkt.catalog.read、mkt.package.read、mkt.package.publish、mkt.install.request、mkt.install.approve、mkt.install.execute 六个已登记 MKT Action。逐项采用并检查语义；新增或改义只能写 PROPOSED_NOT_REGISTERED 提案，不得修改 SEC 注册表。Principal／Decision、审批两阶段投影、六段幂等键和 UNKNOWN 对账遵循最新跨域契约；共享向量未固化和 H-SEC-02 参数空白不得冒充已批准。

至少交付 10 条连续时序、完整正常／异常页面预览，以及 MKT-01～18 的 DESIGN-E0 场景。脚本真实加载 Schema、示例和注册表，实际重算 digest／payloadHash／eventHash，覆盖缺字段、未知字段、越权、篡改、幂等、并发、撤权、UNKNOWN 和恢复；失败必须非零退出，不得固定输出 PASS。独立 runner 只写本任务目录，不修改共享 validation。

允许写入：.tasks/review/EAAGP-004/ 内除 SESSION-LAUNCH-PACKAGE.md 之外的本任务交付。
禁止修改：生产源码、Migration、其他任务、.tasks/approved、共享 validation、SEC 注册表、共享幂等向量、跨域结果、共享实施顺序、Task Order 状态、ADR 接受状态和其他 Agent 报告。不得 commit、push、merge、发布、真实安装或操作生产环境。

完成后实际执行：
python .tasks/review/EAAGP-004/validation/run_validation.py
python .tasks/review/check-design-document-links.py
git diff --check -- .tasks/review/EAAGP-004

在 task-completion-report.md 中给出 REQ-MKT 10/10 追踪、实际文件和命令、Schema／场景结果、链接检查、C-01～C-07 依赖、Human 决策卡、未覆盖项、回滚和 NOT RUN。结论只能为 SUBMITTED_FOR_REVIEW／CHANGES_REQUIRED／BLOCKED；不要自行进入 QA、INTEGRATION、ACCEPTED 或生产实施。最后向 Human／Manager 返回交付目录、验证结果、主要待决策项和阻塞项。
```

## 13. Manager 回收检查点

1. 新会话首轮反馈后，Manager 再登记实际平台／实例、工作目录、HEAD 和启动时间；未反馈前保持“待 Human 启动”。
2. 回收时逐文件核对标准交付，不接受只有架构说明或只有报告。
3. 独立复跑 EAAGP-004 DESIGN-E0、链接检查，抽查反例非恒真及 Action 注册表真实加载。
4. 重点组织 C-04 安装快照／撤权联合评审，并把新 Action 提案交 Architect C 统一处理。
5. Developer D 可实施性评审、独立 QA、Manager 跨域集成和 Human 验收分别执行，不由 Architect D 自评替代。
6. 上游 C-01、C-02、C-04～C-06 未全部关闭前，不批准生产实施 Task Order。
