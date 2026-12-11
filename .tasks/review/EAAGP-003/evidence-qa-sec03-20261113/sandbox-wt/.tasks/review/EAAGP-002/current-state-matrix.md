# EAAGP-002 现状证据矩阵

- 文档状态：设计评审草案，待 Developer／QA／Manager／Human 分层评审
- 需求范围：[REQ-RBR-001～008](../../../docs/requirements/REQ-RBR-role-build-release.md)
- 基线提交：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 调查方式：只读代码、Migration、测试与脚本审查；不执行生产发布，不修改生产代码
- 本任务测试状态：所有代码测试、脚本、Migration 实跑均为 `NOT RUN`

## 1. 判定口径

### 1.1 状态

| 状态 | 含义 |
|---|---|
| 未实现 | 生产代码中没有目标能力，只有需求或设计文字 |
| 骨架 | 有表、页面或函数外壳，但主业务链未读写或未形成闭环 |
| 部分实现 | 有可用子能力，但最低验收条件仍有关键缺口 |
| 显著部分实现 | 主链已有若干真实对象和防绕过时，仍有多项目标字段、约束或验收未收口 |
| 已实现 | 代码与最低验收证据均完整；本矩阵没有项目达到该状态 |

### 1.2 证据级别

| 级别 | 本任务采用的范围 | 使用限制 |
|---|---|---|
| E0 | 静态代码审查、单元测试代码、固定夹具、确定性算法测试 | “读到测试”不等于“测试通过”；本任务只形成静态审查证据 |
| E1 | 隔离 PostgreSQL、API、浏览器、测试 CA、隔离集成环境 | 不得升级为真实模型、真实节点或企业生产证明 |
| E2 | 真实 DSH、真实模型、真实节点及其实机链路 | 单节点、短时结果不得升级为多节点、长期或生产证明 |
| E3 | 企业 CA、企业微信、生产节点、真实故障和长期运行 | 本任务没有 E3 证据 |

历史归档中的 E1／E2 只作为“历史记录，未在本任务复验”。下文“已有测试／脚本”均指测试资产存在，不表示本任务执行通过。

## 2. 总览

| 需求 | 当前状态 | 已有核心能力 | 主要未闭环点 | 目标设计 |
|---|---|---|---|---|
| REQ-RBR-001 | 显著部分实现 | RoleDefinition 创建／列表，RolePackage 冻结后可继续保留原包 | 缺完整定义、编辑 PUT、revision 冲突和完整权限／配额／验收字段 | [架构设计包](./architecture-design-package.md) §4.1、§4.2 |
| REQ-RBR-002 | 部分实现 | 精确 AssetVersion 基础检查、资产发布状态检查 | 依赖闭包、知识快照、完整 digest、不可变约束和越权／废弃检查不足 | [架构设计包](./architecture-design-package.md) §4.2、§5 |
| REQ-RBR-003 | 部分实现 | 中心 DSH 编译、规范化 digest、Tool 运行绑定、有限秘密扫描 | 无兼容矩阵、构建状态机、对象存储、完整文件扫描和重复构建解释记录 | [架构设计包](./architecture-design-package.md) §4.3、§6 |
| REQ-RBR-004 | 部分实现 | Artifact digest、节点重算校验、Ed25519 签名及防篡改测试资产 | digest 未覆盖全部产物内容，缺不可变约束、日志、来源和对象存储 | [架构设计包](./architecture-design-package.md) §4.4、§5、§6 |
| REQ-RBR-005 | 部分实现 | 最终 Artifact 技术检查及同 Artifact／digest 的审批前检查 | dataset／gate／runtime 不是完整权威绑定，缺失效计算和业务质量边界 | [架构设计包](./architecture-design-package.md) §4.5、§7 |
| REQ-RBR-006 | 部分实现 | 服务端审批身份、评估门禁、签名和 Outbox | 无独立审批轮次、完整 payloadHash、职责分离、范围／策略失效和轮换协议 | [架构设计包](./architecture-design-package.md) §4.6、§7、§9 |
| REQ-RBR-007 | 骨架至部分实现 | PackageRelease 条件状态更新；Assignment／Observed 有独立链路 | ReleaseWorkflow 未使用，灰度动作不驱动批次，在线门禁、暂停恢复和并发语义不完整 | [发布状态机](./release-state-machine.md) |
| REQ-RBR-008 | 未实现（仅有节点局部原语） | 节点有 previousArtifact 局部函数，TaskRun 固定执行版本 | 无独立 rollback Release、审批／兼容检查、目标切换和完整旧版恢复证据 | [发布状态机](./release-state-machine.md) §8；[架构设计包](./architecture-design-package.md) §8.5 |

## 3. 逐需求证据与差距

## REQ-RBR-001：RoleDefinition 管理

**状态：显著部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`137-146` | RoleDefinition 只有创建和列表；输入主要是 `id/name/description/owner/tenant_id` | E0 静态 | 仅审查 |
| [governance/db/migration-v31.sql](../../../governance/db/migration-v31.sql)，`48-56` | 岗位表无 `revision`，未保存完整 `definition_json` | E0 静态 | 仅审查 |
| [console/src/components/platform/RoleReleasePages.tsx](../../../console/src/components/platform/RoleReleasePages.tsx)，`189-207` | 页面明示完整编排编辑器尚未接入 | E0 静态 | 仅审查 |
| [console/src/components/platform/TaskPackageStudio.tsx](../../../console/src/components/platform/TaskPackageStudio.tsx) | 工作台可选择岗位、粘贴资产 JSON 并查看真实血缘，不等于完整岗位编辑器 | E0 静态 | 仅审查 |
| [console/scripts/validate-role-package-studio.mjs](../../../console/scripts/validate-role-package-studio.mjs)，`41-119` | 浏览器脚本检查真实路由、API 数据、digest 和 Assignment 展示 | E1 测试资产 | `NOT RUN` |
| [governance/scripts/chain-smoke.mjs](../../../governance/scripts/chain-smoke.mjs)，`48-58` | 脚本只创建简单岗位，再创建固定上下文版本的岗位包 | E1 测试资产 | `NOT RUN` |

### 差距

1. 没有 RoleDefinition 的完整可编辑模型：职责、输入输出、编排、模型、策略、上下文、配额、评测和验收未形成统一版本化定义。
2. 无 PUT／PATCH 编辑、`revision`／`If-Match` 和结构化 409，无法验收“revision 冲突被拒绝”。
3. 生成 RolePackage 后继续编辑在数据结构上可能天然不改旧包，但缺明确不可变约束和自动化验收，不能据此判为完成。
4. UI 不是完整编排编辑器，权限、加载失败和异步冲突路径未验收。

### 未复验项

- 既有 RolePackage 是否在并发编辑、跨租户访问和数据库直写下保持不可变。
- 浏览器脚本的实际结果及不同权限角色下的行为。
- 历史浏览器记录未在本任务复验。

### 目标映射

建立带 `revision` 的 RoleDefinition 聚合和不可变 RolePackage 快照；所有写操作走服务端 PDP、乐观并发和审计，冻结后定义变化只产生新 RolePackage。

## REQ-RBR-002：RolePackage 固定与依赖闭包

**状态：部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`149-191` | 创建包时接收客户端 assets／policies／evaluation／runtimeRequirements；检查精确版本、AssetVersion 存在、`eval_status=passed` 和 AssetDefinition active | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`176` | package digest 仅覆盖 `{assets, policies, evaluation}` | E0 静态 | 仅审查 |
| [governance/db/migration-v31.sql](../../../governance/db/migration-v31.sql)，`48-83` | 未见 RolePackage 内容不可变 trigger 或等价数据库约束 | E0 静态 | 仅审查 |
| [governance/scripts/asset-production-smoke.mjs](../../../governance/scripts/asset-production-smoke.mjs)，`44-46` | 有未发布 Variant 拒绝、精确版本固定和 Tool runtime binding 检查 | E1 测试资产 | `NOT RUN` |
| [governance/scripts/asset-production-formal.mjs](../../../governance/scripts/asset-production-formal.mjs)，`74-135` | 可创建冻结 Schema／Tool、精确依赖、真实依赖图和 RolePackage | E2 脚本资产 | `NOT RUN` |
| [console/scripts/validate-role-package-studio.mjs](../../../console/scripts/validate-role-package-studio.mjs)，`102-112` | 页面可显示真实岗位包和 digest，但创建输入仍是“资产闭包 JSON” | E1 测试资产 | `NOT RUN` |

### 差距

1. 未由服务端权威解析并冻结传递依赖闭包；`latest` 的字符串检查不能替代依赖解析、租户／ACL、deprecated 和兼容检查。
2. `packageDigest` 未覆盖 roleId、RoleDefinition revision、versionLabel、runtimeRequirements、知识 snapshotId、依赖闭包、来源等完整内容。
3. 知识快照不是明确权威对象；依赖闭包没有独立 `dependencyDigest`。
4. 缺数据库不可变兜底、跨租户共享默认拒绝和闭包快照可重放查询。

### 未复验项

- 缺失、废弃、越权、不闭合、不兼容依赖是否均在所有入口失败关闭。
- 历史精确资产和真实 DSH 链路未在本任务复验；不得升级为 REQ-RBR-002 全部通过。

### 目标映射

由 AST 契约返回精确、不可变、带 `dependencyDigest` 的闭包快照；RBR 在同事务复核租户／状态并冻结完整 canonical payload，数据库阻止 UPDATE／DELETE 已冻结内容。

## REQ-RBR-003：PackageCompiler

**状态：部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/compiler.ts](../../../governance/src/compiler.ts) | 生成 DSH Cordis patch 和 profileBundleRefs，对 `{patch, profileBundleRefs, compilerVersion, runtimeVersion}` 做 canonical JSON SHA-256；`dsh-compiler-0.2.0` 强制 Tool 的 `schema.runtimeToolName` | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`195-214` | 构建直接把 JSON 写入 `build_artifact.dependency_manifest`，无构建状态机、对象存储、构建日志和兼容矩阵 | E0 静态 | 仅审查 |
| [governance/src/asset-production.ts](../../../governance/src/asset-production.ts)，`22-33` | 有简单 `secretFindings`；不是完整构建前与产物文件集合扫描 | E0 静态 | 仅审查 |
| [governance/test/compiler.test.mjs](../../../governance/test/compiler.test.mjs) | 覆盖确定性 digest、JSONB key 顺序和缺 Tool binding 拒绝 | E0 测试资产 | `NOT RUN` |
| [governance/scripts/asset-production-formal.mjs](../../../governance/scripts/asset-production-formal.mjs)，`136-140` | 脚本可固定 Runtime／Compiler 并请求中心构建 | E2 脚本资产 | `NOT RUN` |

### 差距

1. 编译输入不是完整 RolePackage 闭包，输出不是有对象存储地址、文件大小和逐文件 digest 的 Manifest。
2. 无显式 Runtime／Compiler／资产兼容矩阵及结构化不兼容错误。
3. 无异步 BuildJob 状态、重试、取消、超时、构建日志来源和重复构建比较记录。
4. 秘密扫描只覆盖有限 JSON 内容，未证明全部构建输入和产物文件不含明文秘密。

### 未复验项

- 相同 RolePackage／Compiler／Runtime 的重复构建是否字节可比较。
- 非确定性差异是否能定位到时间戳、路径、顺序或外部工具版本。
- 明文秘密构建失败、构建日志脱敏和对象存储故障路径。

### 目标映射

引入 BuildJob、ArtifactManifest、StoredArtifactObject 和 BuildComparison；先固定兼容矩阵与秘密扫描，再规范化输出并比较 `buildInputDigest`、逐文件 digest 和 `contentDigest`。

## REQ-RBR-004：BuildArtifact 不可变与完整 digest

**状态：部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/compiler.ts](../../../governance/src/compiler.ts) | digest 覆盖编译逻辑输出，而非需求要求的 Manifest＋全部产物内容 | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`195-214` | Artifact JSON 直接落库，缺对象存储、文件集合和构建日志 | E0 静态 | 仅审查 |
| [governance/db/migration-v31.sql](../../../governance/db/migration-v31.sql)，`72-83` | 未见 Artifact 不可变数据库约束 | E0 静态 | 仅审查 |
| [node-agent/node-agent.mjs](../../../node-agent/node-agent.mjs)，`347-361` | 节点下载 Artifact JSON 后重算 digest | E0 静态 | 仅审查 |
| [governance/src/release-signing.ts](../../../governance/src/release-signing.ts) | 使用 Ed25519 签名 | E0 静态 | 仅审查 |
| [governance/test/release-signing.test.mjs](../../../governance/test/release-signing.test.mjs) | 覆盖篡改、未知 key、缺签名等拒绝逻辑 | E0 测试资产 | `NOT RUN` |
| [node-agent/test/artifact-contract.test.mjs](../../../node-agent/test/artifact-contract.test.mjs) | 覆盖节点 Artifact 契约和篡改拒绝 | E0 测试资产 | `NOT RUN` |
| [governance/scripts/chain-smoke.mjs](../../../governance/scripts/chain-smoke.mjs)，`60-77` | 脚本检查 SHA-256 格式、同 digest 评估和签名 Release | E1 测试资产 | `NOT RUN` |

### 差距

1. `contentDigest` 不是完整产物内容 digest，节点重算只能证明当前窄 JSON 契约一致。
2. 缺 Manifest、逐文件 digest、来源、构建日志、存储校验和以及数据库不可变约束。
3. 签名信任链已有局部实现，但密钥轮换、撤销、重叠期和最小信任根未形成发布协议。
4. 对象存储丢文件、替换文件、部分下载和重试路径未闭环。

### 未复验项

- 签名、节点防篡改测试和真实节点验签未在本任务执行。
- 历史真实签名发布只证明当时窄 payload 链，不证明完整 Artifact 内容不可变。

### 目标映射

`contentDigest = SHA-256(canonical(ArtifactManifest))`；Manifest 对每个不可变对象记录 `objectDigest/size/mediaType`，节点同时校验 Manifest、逐文件内容、Release payloadHash 和签名。

## REQ-RBR-005：最终 Artifact 离线评估

**状态：部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/asset-production.ts](../../../governance/src/asset-production.ts)，`126-154` | Artifact Evaluation 重编译 digest，检查 runtime／compiler、dependency_manifest、引用资产 eval_status 和简单秘密扫描 | E0 静态 | 仅审查 |
| [governance/db/migration-v31-detailed2.sql](../../../governance/db/migration-v31-detailed2.sql)，`14-26` | `evaluation_runs` 有 artifactId、contentDigest、datasetVersion、gateVersion、baselineArtifactId、status；无独立持久 runtimeVersion 绑定 | E0 静态 | 仅审查 |
| [governance/src/asset-production.ts](../../../governance/src/asset-production.ts)，`157-164` | 审批前只查同 artifactId＋digest 的 passed evaluation＋passed gate | E0 静态 | 仅审查 |
| [governance/scripts/chain-smoke.mjs](../../../governance/scripts/chain-smoke.mjs)，`70-77` | 覆盖“未评估不能审批”和同 digest 技术评估门禁 | E1 测试资产 | `NOT RUN` |
| [governance/scripts/asset-production-formal.mjs](../../../governance/scripts/asset-production-formal.mjs)，`141-156` | 覆盖最终 Artifact 技术评估和审批绑定 evaluationRunId | E2 脚本资产 | `NOT RUN` |

### 差距

1. dataset／gate 主要是请求字符串，不是经核验的版本化 EvalDataset／GateVersion 对象。
2. runtime、baseline、评估输入快照和评估适用范围未形成完整不可变绑定。
3. 没有统一失效计算；Artifact、dataset、gate、runtime 或 Release 预定绑定变化时，旧评估是否适用未被完整阻止。
4. 当前检查以技术一致性为主，不等于 L1 业务质量、安全硬门禁或真实模型效果已通过。

### 未复验项

- 业务质量、安全硬门禁、真实模型效果和数据集版本真实性。
- 评估过期、撤权、runtime 改变、baseline 改变和重跑失败路径。

### 目标映射

EvaluationRun 固定完整 `evaluationBindingDigest`；审批只接受 `status=COMPLETED && gateDecision=PASSED && applicability=CURRENT` 且绑定完全相等的评估，技术检查与业务质量结论分型记录，任何绑定变化产生 `STALE` 适用性结论而不改写历史 Run。

## REQ-RBR-006：审批与签名

**状态：部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`286-311` | approve 直接修改 PackageRelease；非开发模式使用 `req.auth.userId`，开发模式为 `dev`；评估检查、签名、状态和 Outbox 在同一事务 | E0 静态 | 仅审查 |
| [governance/src/release-signing.ts](../../../governance/src/release-signing.ts)，`21-27` | 签名 payload 仅 schemaVersion、releaseId、artifactId、contentDigest | E0 静态 | 仅审查 |
| [governance/db/migration-v31-detailed.sql](../../../governance/db/migration-v31-detailed.sql) | 有通用 approvals／approval_decisions 表，但发布审批未走该聚合 | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`364-377` | 通用 decide 信任 `b.approverId`，未见职责分离、过期和轮次约束 | E0 静态 | 仅审查 |
| [governance/src/approvals.ts](../../../governance/src/approvals.ts) | 是另一套旧 approval 表链，不是发布审批完整实现 | E0 静态 | 仅审查 |
| [governance/scripts/chain-smoke.mjs](../../../governance/scripts/chain-smoke.mjs)，`70-77` | 覆盖未评估拒绝、审批后 APPROVED＋签名＋evaluationRunId | E1 测试资产 | `NOT RUN` |

### 差距

1. 无独立 ApprovalRound／Decision；Artifact、Evaluation、approvedScope、risk、policyVersion、expiresAt 未进入同一 payloadHash。
2. 无职责分离、双人审批、拒绝原因强制、审批过期和撤权后的不可用约束。
3. 修改范围或策略不会系统性地使旧审批 STALE／SUPERSEDED。
4. 签名未覆盖完整审批 payload；密钥轮换、撤销、审计和跨租户 PDP 未闭环。

### 未复验项

- 非开发身份、对象级权限、双人审批和职责分离。
- 审批后修改 Artifact／评估／范围／策略、过期审批、签名篡改与未知 key 的端到端拒绝。
- 历史签名记录未在本任务复验，且不能证明 REQ-RBR-006 完整。

### 目标映射

ApprovalRound 固定 canonical approval payload 和 payloadHash；签名覆盖同一 payload。审批决策来自服务端主体与 SEC PDP，提交者、构建者、审批者按策略职责分离，任何绑定变化新开轮次或新 Release。

## REQ-RBR-007：PackageRelease 灰度状态机

**状态：骨架至部分实现。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/db/migration-v31-detailed.sql](../../../governance/db/migration-v31-detailed.sql)，`52-63` | 有 `release_workflows` 表 | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts) 全文件调用审查 | 生产源码未读写 `release_workflows`，该表是未使用骨架 | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`226-235` | PackageRelease 有 PENDING_APPROVAL→APPROVED／REJECTED→CANARY→ONLINE_EVALUATING→ROLLOUT→ACTIVE，以及 PAUSED／SUPERSEDED 等局部流转 | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`251-278` | 条件 UPDATE 并增加 revision，但不校验调用方 revision／If-Match | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`330-336` | canary 不创建批次／Assignment，online-evaluate 不执行在线评估，rollout／activate 不检查 ready／样本，pause 只改 Release 状态 | E0 静态 | 仅审查 |
| [governance/src/v1.ts](../../../governance/src/v1.ts)，`346-362` | release_targets 只有 GET／upsert，未与 Assignment 下发和节点 Observed 闭环 | E0 静态 | 仅审查 |
| [governance/db/migration-v31-detailed.sql](../../../governance/db/migration-v31-detailed.sql) | release_targets 主要记录 release×instance、batchNo、desiredAction、observedStatus、lastError | E0 静态 | 仅审查 |
| [console/src/components/platform/DeploymentsPage.tsx](../../../console/src/components/platform/DeploymentsPage.tsx) | 页面以手工添加目标为主，不是完整灰度批次控制台 | E0 静态 | 仅审查 |
| [governance/scripts/chain-smoke.mjs](../../../governance/scripts/chain-smoke.mjs)，`79-118` | 覆盖单 ReleaseTarget、单 Assignment、drift 和 ready 派生 | E1 测试资产 | `NOT RUN` |
| [governance/scripts/asset-production-formal.mjs](../../../governance/scripts/asset-production-formal.mjs)，`158-212` | 覆盖一个真实 DSH 节点验签、激活和 Assignment ready | E2 脚本资产 | `NOT RUN` |

### 差距

1. ReleaseWorkflow 与 PackageRelease 没有职责分离，构建／评估／审批前工作流和发布后执行混在少数 API 动作中。
2. 没有目标选择器、冻结目标集、批次计划、成功／失败范围、样本量、观察窗和下一批阻断。
3. 暂停不阻止所有新接单路径，恢复不重新检查审批、签名、评估、目标漂移和门禁。
4. 无操作幂等键、调用方 revision 和并发 pause／resume／rollout 的权威排序。
5. 单节点脚本不能证明两个以上真实 DSH 节点的灰度、部分失败和扩量。

### 未复验项

- 多节点灰度、在线评估、样本不足、部分失败、暂停恢复和非法并发。
- 节点真实回执与 ReleaseTarget observedStatus 的一致性。
- 历史单节点 ready 记录未在本任务复验；无 E3 长期／生产证据。

### 目标映射

以 ReleaseWorkflow 驱动准备阶段，以 PackageRelease＋ReleaseBatch＋ReleaseTarget 驱动发布执行；Assignment Desired 和节点 Observed 分离，所有推进由服务端根据权威回执和在线门禁计算。

## REQ-RBR-008：回滚与外部补偿边界

**状态：未实现（仅有节点局部原语）。**

### 实际读取证据

| 路径 | 静态观察 | 级别 | 本任务复验 |
|---|---|---|---|
| [governance/src/v1.ts](../../../governance/src/v1.ts) 与生产源码搜索 | 未见 `rollback_of_release_id`、`rollbackOfReleaseId`、approved_scope 或 Release rollback API | E0 静态 | 仅审查 |
| [node-agent/node-agent.mjs](../../../node-agent/node-agent.mjs)，`377-388` | 有本地 `rollback()` 切换 previousArtifact，但未被 reconcile／Release 流程调用 | E0 静态 | 仅审查 |
| [node-agent/node-agent.mjs](../../../node-agent/node-agent.mjs)，`startRuntime` 相关段 | 激活失败会关闭旧 rpc、恢复 runtimeArtifact 指针，但不重新启动旧 DSH，不能证明旧版继续运行 | E0 静态 | 仅审查 |
| [governance/src/fleet-v1.ts](../../../governance/src/fleet-v1.ts)，`261-357` | TaskRun 创建固定 assignment、release、rolePackage、artifact、runtime 和 ContextSnapshot | E0 静态 | 仅审查 |
| [governance/src/fleet-v1.ts](../../../governance/src/fleet-v1.ts)，`476-478` | PENDING→DISPATCHING 要求 Assignment 仍指向原 Release；回滚后旧 PENDING 任务会失败关闭 | E0 静态 | 仅审查 |
| [governance/scripts/asset-production-formal.mjs](../../../governance/scripts/asset-production-formal.mjs)，`213-250` | 只覆盖单节点真实 TaskRun 和血缘，没有回滚场景 | E2 脚本资产 | `NOT RUN` |

### 差距

1. 无独立 rollback PackageRelease、目标历史 Release、审批、兼容检查和 Assignment 原子切换。
2. 无回滚后旧 RUNNING 不变、旧 PENDING 失败关闭、新 TaskRun 使用回滚 Release 的端到端证据。
3. 节点局部 previous 指针不等于控制面回滚；激活失败保留旧版也尚未满足。
4. 无外部业务补偿对象和证据；配置回滚绝不能被描述为 MES／ERP／QMS 写入撤销。

### 未复验项

- 真实节点激活失败后旧版继续服务、回滚命令重复、回滚中暂停和部分节点失败。
- 运行中 TaskRun 版本、未派发 PENDING 处理和新任务路由。
- 外部补偿审批、幂等和 businessReceipt；本任务不执行任何真实外部写入。

### 目标映射

每次回滚创建新的 rollback PackageRelease，记录 `rollbackOfReleaseId` 与 `targetReleaseId`，重新验证兼容、评估可复用性和审批策略，通过 Assignment Desired／Observed 收敛；业务补偿另立受控动作。

## 4. Assignment／Runtime 共同边界

这些事实支撑 REQ-RBR-007／008，但不能被扩展为完整灰度或回滚证明。

| 路径 | 已确认的当前边界 | 设计含义 |
|---|---|---|
| [governance/src/fleet-v1.ts](../../../governance/src/fleet-v1.ts)，`243-258` | 接单检查 Release 可部署、Observed artifactId＋digest、Assignment ready、Desired／Observed acceptNewTasks、实例 ready 和 acceptNewTasks | 新 TaskRun 必须同时满足 Release 和 Assignment 门禁 |
| [governance/src/fleet-v1.ts](../../../governance/src/fleet-v1.ts)，`567-590` | 服务端由 Observed 计算 ready，客户端不能直接声明 ready | ReleaseTarget ready 必须引用 Assignment Observed，而非客户端布尔值 |
| [node-agent/node-agent.mjs](../../../node-agent/node-agent.mjs)，`393-409` | 多个可接单 Assignment 指向不同 Release 时 fail closed | 批次更新需保持同一实例可接单集合无歧义 |
| [node-agent/node-agent.mjs](../../../node-agent/node-agent.mjs)，`421-438` | 要求 runtimeArtifact 与 runtimeEvidence digest 一致 | 回滚同样需要完整运行时证据 |
| [console/src/components/platform/TaskPackageStudio.tsx](../../../console/src/components/platform/TaskPackageStudio.tsx)、[console/src/components/platform/GovernanceChainPages.tsx](../../../console/src/components/platform/GovernanceChainPages.tsx) | 已区分 Desired、Observed 和实际接单 | 新 UI 不得用“命令已受理”替代“实际 ready” |
| [ADR 0005](../../../docs/adr/0005-assignment-authority.md) | 一个 DSH 进程只有一个 active Artifact | 不设计多 Artifact 并行或运行中热切换；变更需另立 ADR |

当前 `assertAssignmentReady` 未完整纳入 capability、依赖就绪、容量和心跳新鲜度；这些由 Fleet／Runtime 主责补齐，RBR 不自行伪造 ready。

## 5. 历史证据与未覆盖项

[项目归档](../../../docs/项目归档-2026-11-04.md)记录了签名 Release、单节点 ready、真实 TaskRun、真实模型／DSH、隔离 PostgreSQL 和浏览器回归。本任务没有重跑这些链路，因此它们仅是历史记录。

本任务未获得以下证据：

- 两个以上真实 DSH 节点的分批发布、部分失败和扩量；
- 完整审批失效、职责分离和签名轮换；
- 新产物激活失败后旧版持续服务及完整控制面回滚；
- 长期 soak、真实故障、企业 CA、企业微信或生产节点；
- Migration 实跑、升级后兼容、回退和业务补偿执行。

## 6. 覆盖确认

- [x] REQ-RBR-001～008 8/8 均有状态、实际路径、证据级别、差距和未复验项。
- [x] 单节点、技术检查、测试资产与真实业务质量／生产验收明确区分。
- [x] 所有测试和实机项均标记 `NOT RUN`，未将静态审查写成测试通过。
- [ ] Developer、QA、Manager、Human 评审：未进行。
