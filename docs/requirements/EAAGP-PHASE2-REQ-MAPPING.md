# EAAGP 二期 Requirement 映射（P0-1 收尾，FROZEN）

- 文档状态：**FROZEN**（Manager 2026-11-24 批准 P0-1 §13；本文件是 P0-1 的 Requirement 收尾交付）
- 输入：[P0-1 对象边界与契约冻结](../planning/P0-1-对象边界与契约冻结.md) §10、[二期方向决策稿 v1.0](../planning/EAAGP-PHASE2-方向决策稿-v1.0.md)
- 基线：`d6bc3b1`（P0-1 评审通过）
- 约束：只做需求映射，不新增/修改业务代码；`REQ-ONT-*` 为二期新增需求，需 Manager/Human 纳入需求基线
- 说明：仓库既有家族为 `REQ-AST`（非 `REQ-ASSET`）；P0 Task Order 中的 `REQ-ASSET-*` 统一映射到 `REQ-AST-*`，**不新建重复家族**

## 0. 映射规则

1. **既有需求不改写**：`REQ-AST/MKT/KCX/RBR/SEC/RUN/UI-*` 保持原 ID 与语义；本文件只补“二期哪张 P0 卡承接、如何验收”。
2. **新增 Ontology M1 需求**：`REQ-ONT-001~006` 覆盖定义/编译/校验/版本冻结/Manifest 注入/Runtime 消费；原 `REQ-AST-006` 仍覆盖 OWL/术语/映射的既有治理，二者是“既有能力 + M1 新增”关系。
3. **P0 卡口径**：P0-1 契约冻结；P0-2 Asset Model V2；P0-3 Ontology Compiler/Validator；P0-4 Ontology 冻结到交付（含 Skill/Tool/Knowledge 类型接入）；P0-5 节点消费/capability gate；P0-6 M1 UI；P0-7 ERP/MES 真实场景。
4. **验收方式**：既有需求以“回归/既有证据”为主；二期新增以 P0 卡的命令/证据为准；P2 项标注“未排期”，不得写成已完成。
5. **不把 P0-1 契约当实现**：对象/HF/Type Definition 是 P0-2~P0-6 的输入，不是已交付功能。

## 1. P0 卡 ↔ Requirement 家族总览

| P0 卡 | 主要承接需求 | 说明 |
|---|---|---|
| P0-1 | AST-001/002/003/006/008、MKT-001~010、SEC-002/008、UI-004、**REQ-ONT 契约部分** | 对象/HF/Type Definition/ADR/映射；不实现功能 |
| P0-2 | AST-001/002/003/008、SEC-002（最小 AssetPermission）、REQ-ONT-001 的注册基座 | `asset_type/type_schema/artifact/permission/lifecycle_event`；迁移/回填 |
| P0-3 | REQ-ONT-001/002/003 | YAML/JSON Schema/Compiler/四层 Validator；负向用例 |
| P0-4 | REQ-ONT-004/005（治理侧）、AST-002/003/008、RBR-002/003/004、RUN-002 | 冻结/依赖/RolePackage/BuildArtifact/Manifest/ARTIFACT/loadReport 治理侧 |
| P0-5 | REQ-ONT-005/006（节点侧）、RUN-006/007、FLT 兼容 | 节点消费、capability gate、旧节点不破坏 |
| P0-6 | UI-001/002/003/004/005/006/007 | M1 六页/类型详情；不替代后端/权限 |
| P0-7 | REQ-ONT-006、REQ-AST-006、REQ-PILOT/业务场景 | ERP/MES 真实 Ontology+skill+任务；待 Human 场景清单 |
| P1 | KCX-001~007、AST-004/005、SEC-004/005/006/007、REQ-ONT 生产化 | Tool/Knowledge/Context、RAGFlow/ContextForge PoC、AssetPermission/Grant 联动 |
| P2 | MKT-001~010、AST-007/009、UI MKT 消费者 | AgentPackage/Release/Application/Subscription、Listing/Grant 产品层 |

## 2. REQ-AST（资产中心）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-AST-001 | 按租户/类型/名称/标签/owner/状态检索，查看版本、Variant、依赖、引用岗位、Artifact、部署范围 | P0-2、P0-6；既有 | Registry/Asset API 响应；六页列表/详情/空/无权限状态；旧数据兼容回归 |
| REQ-AST-002 | Draft revision 乐观锁；冻结生成不可变 AssetVersion + contentDigest | P0-2、P0-4；既有 | 并发 freeze 409；同 draft 重复 freeze 幂等；旧版本/digest 不变；`asset-version-freeze-*` 测试 |
| REQ-AST-003 | 生产引用固定 versionId；冻结/被引用版本不可物理删除；deprecated 不破坏历史 | P0-2、P0-4；既有 | 引用 latest 被拒；DEPRECATED 引用保护；历史 RolePackage/Manifest 回放 |
| REQ-AST-004 | Tool/Connector 记录来源、secretRef、Schema、风险、数据范围；自动发现只生成差异建议 | P1（P0-1 冻 Type Definition） | P1 Tool 测试：明文 secret 拒绝；Schema/风险变化生成影响，不自动覆盖已发布版本 |
| REQ-AST-005 | Schema 结构化 diff/兼容方向/import 闭包/循环检测/本体字段绑定 | P1（后置类型）；P0-2 Registry 泛化 | P1 schema tests；P0 只验证类型注册可扩展，不声称 Schema 完成 |
| REQ-AST-006 | 本体稳定 URI/关系/约束/映射/版本；候选必须评审；废弃 replacedBy | P0-4（OWL v0 兼容 + M1 新写）、P0-7 | 旧 OWL 资产只读回归；M1 新版本 E2E；术语/映射 review 证据不退化 |
| REQ-AST-007 | Variant 固定父版本+白名单 overlay；物化形成新 AssetVersion；确定性 digest | 非 P0（既有，回归） | 既有 Variant tests；P0-2 不改语义 |
| REQ-AST-008 | 版本节点硬依赖/派生/弱关联；直接/间接/运行影响分析；缺失/废弃/越权/环在冻结/构建前暴露 | P0-2、P0-4；既有 | 依赖闭包/环/跨租户负向测试；`/impact` 结果含类型/Release/Assignment |
| REQ-AST-009 | 从运行产物创建候选资产：sourceTaskRunId/脱敏/通用化/评审/回归；不一键发布 | 非 P0（既有；P2 深化） | 既有候选流程回归；不得在 P0 引入新发布捷径 |

## 3. REQ-MKT（Marketplace）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-MKT-001 | 上架来源绑定 RoleDefinition/RolePackage + 精确版本；候选对象/状态由批准的 ADR 定义 | P0-1（契约）；P2 实现 | P0-1 文档评审/HF-03/04；P2 API 测试：未冻结/未闭合/越权来源不能上架 |
| REQ-MKT-002 | 上架内容元数据完整；修改已发布内容形成新 Revision，历史不改写 | P0-1；P2 | HF-04/Listing Revision 契约；P2 revision 测试 |
| REQ-MKT-003 | Listing 生命周期/职责分离；非法流转拒绝；下架不删历史 | P0-1（投影映射）；P2 | P0-1 §2.2 映射审查；P2 状态机测试（SUBMITTED/REVIEWED/PUBLISHED/UNLISTED） |
| REQ-MKT-004 | 目录按名称/领域/场景/标签/owner/风险/兼容性/授权范围检索；只显示有权且 PUBLISHED | P2；P1 内部 Workbench | P2 UI/API 权限/空/失败状态；不得泄露隐藏条目 |
| REQ-MKT-005 | 详情展示固定 RolePackage/Artifact 版本、digest、依赖、Runtime 兼容、评估证据、权限/数据风险 | P0-1（HF-04）；P2 | P2 数据可回查；评估 STALE/NOT_CURRENT 明示 |
| REQ-MKT-006 | 固定不可变来源，不在后台静默替换用户已获取版本；新版本需新评估/审批/获取决策 | P0-1（命名/版本固定）；P2 | P2 版本 pin 测试；禁止 latest 自动升级 |
| REQ-MKT-007 | 申请绑定申请主体/租户/岗位版本/目标环境/数据范围/用途/payloadHash；重复幂等；参数变化审批失效 | P0-1（HF-05）；P2 | P2 Application/Approval 测试；重复申请幂等、payloadHash 不一致 409 |
| REQ-MKT-008 | 获批后调用现有 PackageRelease/RuntimeAssignment/部署流程，不直接改节点产物 | P0-1（HF-03/06）；既有 | P2 Grant→Assignment 集成；无合格 Release/实例不能部署 |
| REQ-MKT-009 | 可见/可申请/可安装/可执行是不同权限；撤权影响后续但历史保留 | P0-1（HF-06/07）；P1/P2 | Grant 撤销→后续 Session 拒绝；历史证据可查；PEP 不被 Grant 替代 |
| REQ-MKT-010 | 上架/审核/敏感查看/申请/审批/获取/安装/升级/下架审计关联 actor/tenant/trace/版本/范围/digest | P0-1（HF-05/07 审计）；P2 | P2 审计查询验证；不混用 ASSET 审计表；导出再授权 |

## 4. REQ-KCX（知识与企业上下文）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-KCX-001 | KnowledgeSource 映射现有知识库/搜索/图谱/文档系统；来源/owner/环境/权限版本可查 | P1；P0-1 Type Definition | P0-1 Knowledge Type Definition 审查；P1 Source/Adapter 测试；不重建既有设施 |
| REQ-KCX-002 | KnowledgeSnapshot 固定内容/索引代次/查询策略/权限版本；岗位只引用已验证快照 | P1；P0-2 registry/版本基座 | P1 snapshot 不可回放标记；知识更新不改已发布 RolePackage digest |
| REQ-KCX-003 | 检索同时应用知识 ACL + 用户/岗位 ABAC，保留引用定位 | P1 | P1 检索测试：无权限内容不出现、拒绝审计、结果含文档/段落/快照/traceId |
| REQ-KCX-004 | 区分稳定/工作/实时/运行上下文及权威来源；实时变化不错误生成稳定 AssetVersion | P1/P2 | P1 Context 测试；稳定资产版本不因实时内容变化 |
| REQ-KCX-005 | ContextProvider describe/checkAccess/resolve 契约；不返明文秘密、不绕过源权限 | P1 | P1 provider 契约测试；P0-1 只冻 Type Definition，不实现 Provider |
| REQ-KCX-006 | 按企业→领域→岗位→工作→实时组合；低优先级不覆盖安全规则；冲突/超预算阻断/裁剪并保存证据 | P1 | P1 Context Resolver 测试；Token 预算/裁剪/来源证据 |
| REQ-KCX-007 | 每次 TaskRun 保存 ContextSnapshot 引用/稳定版本/实时 hash/时效；不默认保存敏感原文 | P1 | P1 TaskRun 快照测试；历史可解释且受独立权限保护 |

## 5. REQ-RBR（岗位、构建与发布）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-RBR-001 | RoleDefinition 管理职责/输入输出/编排/权限/上下文/模型/配额/评测；revision 冲突拒绝 | 既有；P0-4 回归 | 既有 role tests；P0-4 不改 RoleDefinition 语义 |
| REQ-RBR-002 | RolePackage 固定全部资产版本/知识快照/策略/Runtime/依赖闭包/packageDigest；latest/缺失/废弃/越权/不闭合阻止发布 | P0-4（含 ontologies） | `role_package_assets` 含 ontologies；Manifest/BuildArtifact 闭包测试；负向引用 |
| REQ-RBR-003 | PackageCompiler 校验兼容矩阵/规范化/DSH 映射/秘密扫描；可重复比较 | 既有；P0-4 扩展 usage mapping | 既有 compiler 测试；新增 ONTOLOGY 不改变 DSH patch 语义；重复构建 digest 一致 |
| REQ-RBR-004 | BuildArtifact 不可变、contentDigest、依赖/日志/来源；节点/发布链校验同一 digest | P0-4；既有 | BuildArtifact dependency_manifest 含 Ontology；签名/digest 校验；旧 SKILL 回归 |
| REQ-RBR-005 | 离线评估绑定 artifactId/digest/dataset/gate/runtime；绑定变化使旧评估不适用 | 既有；P0-4 | 既有 evaluation binding tests；P0-4 新类型评估绑定 |
| REQ-RBR-006 | 审批固定 Artifact/评估/范围/风险/payloadHash；职责分离；修改使旧审批失效 | P0-1（HF-03/05）；既有 | HF-03/05 契约审查；P2 实现；既有审批回归 |
| REQ-RBR-007 | PackageRelease 状态机审批/灰度/在线评估/扩量/激活；非法跳转拒绝 | 既有；P0-4 回归 | 既有 release tests；P0-4 不改状态机 |
| REQ-RBR-008 | 回滚到已审批历史 Artifact；运行中 TaskRun 保持原版本；不虚假补偿业务写入 | 既有；P0-4 回归 | 既有 rollback 测试；P0-4 新类型版本不破坏回滚 |

## 6. REQ-SEC（安全、权限与审计）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-SEC-001 | 企业身份源/RBAC/ABAC；离职调岗失效并收紧缓存/租约；历史台账可追溯 | 既有；P0-2 权限回归 | 既有身份/权限测试；AssetPermission 不替代 SEC 身份 |
| REQ-SEC-002 | Subject/Resource/Action/Environment/Context；跨租户默认拒绝；资产可见/岗位执行/数据读/工具调用分别验证 | P0-2（最小 AssetPermission）；既有 | AssetPermission 读/编辑/维护/发布测试；跨租户 403；PDP 仍独立 |
| REQ-SEC-003 | 节点/人员身份分离；对象级授权在 API/PEP 执行；伪造 node/tenant/跨实例失败关闭 | 既有；P0-5 | 既有 node/tenant tests；ONTOLOGY 交付不改变节点身份边界 |
| REQ-SEC-004 | 动作审批绑定 TaskRun/动作/资源/范围/payloadHash/策略/审批人/时效/nonce | 既有；P0-1 HF-05 | 既有 approval tests；HF-05 契约审查；审批通过不冒充写成功 |
| REQ-SEC-005 | 离线租约限定岗位/动作/数据范围/配额/时效/签名；有效低风险只读可执行 | 既有（C2） | 既有 lease tests；P0 不改 C2 语义 |
| REQ-SEC-006 | 资产/Artifact/日志仅存 secretRef；调用点解析；构建/诊断秘密扫描失败关闭 | 既有；P1 Vault | 既有 secret scan tests；P1 Vault SecretRef PoC |
| REQ-SEC-007 | 供应链版本/摘要签名/出口治理；篡改侧载拒绝；本地部署不等同数据不出企业 | 既有；P1 | 既有签名/供应链 tests；P1 出口/Vault 评审 |
| REQ-SEC-008 | 审计覆盖身份/授权/资产/构建/评估/发布/节点/任务/工具/审批/导出/配置；只追加、关联 trace、完整性可校验 | P0-2（ASSET 事件补齐）、P0-4（交付侧）、P1 | `asset_lifecycle_event`/`asset_audit_event` 写入测试；事件名/字段审查；与 MKT/SEC 审计不混表 |
| REQ-SEC-009 | 生产入口弱认证/明文/缺 mTLS/关闭验签失败关闭 | 既有 | 既有生产配置检查；P0 不弱化 |

## 7. REQ-RUN（任务与运行证据）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-RUN-001 | Task 保存业务目标/发起人/优先级/输入引用/数据范围/生命周期；未授权岗位/版本/数据范围不能创建；幂等 | 既有；P0-4 回归 | 既有 task tests；ONTOLOGY 版本固定不改变 Task 契约 |
| REQ-RUN-002 | TaskRun 创建固定 Assignment/Release/Artifact/Runtime/ContextSnapshot；后续发布不改写执行事实 | 既有；P0-4 | 既有 TaskRun 固化测试；OTS 场景下 Manifest 固定 digest |
| REQ-RUN-003 | 调度过滤租户/授权/Release/实例/能力/locality/资源/配额；无可用实例可解释，不静默降级 | 既有；P0-5 gate | 既有调度测试；ONTOLOGY 能力不满足时明确拒绝，不降级 |
| REQ-RUN-004 | TaskRun 状态机；暂停/恢复/取消 commandId 异步；非法流转 409；受理与生效分离 | 既有（C2） | 既有 state machine tests；P0 不改 |
| REQ-RUN-005 | 重试新 TaskRun；原证据不覆盖；归档只改管理状态 | 既有 | 既有 retry tests；P0 不改 |
| REQ-RUN-006 | 台账聚合授权/审批/岗位/发布/构建/实例/模型/输入输出/知识/上下文/工具事实；traceId 可还原 | 既有；P0-5 loadReport | 既有台账测试；ONTOLOGY loadReport 版本/digest 可查 |
| REQ-RUN-007 | NormalizedRunEvent/台账只追加；订正新增事实；重复 eventId 去重；普通审计不获原文 | 既有；P0-5 | 既有事件测试；ONTOLOGY loaded 事件去重/未知不冒充成功 |
| REQ-RUN-008 | 动态敏感上下文受控下发/确认/时效/一次性消费；治理库/日志不存明文 | 既有；P1 | 既有上下文测试；P0-1 不改敏感上下文语义 |

## 8. REQ-UI（管理控制台）

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-UI-001 | 七工作区导航/真实 IA；路径不反向绑定 API；无权限不泄露 | P0-6 | 六页导航审查；无权限/空态；构建 `vite build` |
| REQ-UI-002 | 每页区分加载/空/失败/无权限/能力不支持/部分降级/异步中；失败不显示为零 | P0-6 | 六页状态断言（空/加载/错误/无权限/校验失败/冲突）；`vitest` |
| REQ-UI-003 | 写操作防重复；列表筛选/游标/刷新/下钻；危险操作影响范围+二次确认+审计 | P0-6 | 重复提交幂等；危险操作确认；前端测试 |
| REQ-UI-004 | 关键页展示精确版本/依赖/digest/评估审批/Desired-Observed/命令回执/TaskRun 时间线 | P0-6、P0-4 | Version/Publication/Evaluation 页字段来自真实 API；缺失/STALE 明示 |
| REQ-UI-005 | Schema/本体/依赖图/Variant 结构化可访问交互；diff 定位路径；图有列表降级 | P0-6/P1 | Ontology Editor 六类编辑/校验报告；依赖图列表降级；a11y 检查 |
| REQ-UI-006 | 状态/错误/指标/门禁/高风险操作可访问可解释；错误含业务原因/关联 ID | P0-6 | 错误码/原因/关联 ID 展示；门禁可下钻证据；组件测试 |
| REQ-UI-007 | 正式页面接真实后端/权限/持久化；AI 建议人工采纳；不模拟保存/审批/发布 | P0-6 | 不伪造成功；浏览器/构建证据；NOT RUN 标注（如无浏览器自动化） |

## 9. 新增 REQ-ONT（Ontology M1）

> 建议新增到 `docs/requirements/`（Manager/Human 批准后落正式文件；本文件先冻结映射）。
> 与 REQ-AST-006 的关系：AST-006 覆盖既有 OWL/术语/映射治理；REQ-ONT-* 覆盖 M1 声明式 YAML/编译/注入/Runtime 新链路。

| 需求 ID | 目标（摘要） | 对应 P0 卡 | 验收方式 |
|---|---|---|---|
| REQ-ONT-001 | **定义**：YAML 六类（Domain/ObjectType/Property/Relation/Action/Rule）+ JSON Schema；必填/类型/引用/大小/版本规则 | P0-3 | 正/负向 YAML fixtures；JSON Schema 校验；schemaVersion 显式；非法结构 422 可定位；文档 `docs/contracts/ontology-*.json` |
| REQ-ONT-002 | **编译**：确定性 Compiler/Normalizer；`sourceDigest`=YAML 字节、`compiledDigest`=canonical JSON；`content_digest=compiledDigest`；同输入同输出 | P0-3 | digest 向量/重复编译一致；改一个字段 digest 必变；编译器不读时钟/外部系统；单测 |
| REQ-ONT-003 | **校验**：四层 Validator（SCHEMA/SEMANTIC/DEPENDENCY/READY_FOR_BUILD）；引用缺失/类型错误/循环/ToolRef 无效/跨租户可报错 | P0-3（+P0-2 registry） | 每层 PASS/FAIL 用例；错误码/路径稳定；失败不产生可冻结版本；负向 E2E |
| REQ-ONT-004 | **版本冻结**：AssetVersion 冻结（source/compiled digest）、精确依赖、RolePackage 引用、BuildArtifact 闭包固定；不 latest | P0-4 | freeze 事务/重复 freeze 幂等；RolePackage `ontologies`；BuildArtifact dependency_manifest 含版本/digest；旧 SKILL 回归 |
| REQ-ONT-005 | **Manifest 注入**：SessionManifest `ONTOLOGY`+`ARTIFACT`；字节=compiled JSON；entry digest/version/schemaVersion 可校验；loadReport 回报；旧节点 capability gate 不默认下发 | P0-4（治理侧）、P0-5（节点侧） | Manifest/artifact 字节 hash 对照；Ready loadReport 字段；旧节点拒绝/不生成；新节点接受；v1+gate 回归 |
| REQ-ONT-006 | **Runtime 消费**：节点只读加载 compiled JSON；Agent 使用语义；Action 仍走 Tool Gateway/PDP/PEP；历史 OWL v0 只读兼容；真实任务验证 | P0-5、P0-7 | 节点 provider/加载测试；无 Grant/PDP 时工具调用仍拒绝；OWL 旧资产只读；ERP/MES 真实任务证据（场景清单到位后） |

## 10. P0-1 契约项 ↔ Requirement 对照

| P0-1 契约项 | 承接需求 |
|---|---|
| 对象归属/两套状态机/禁止第二套 Catalog | REQ-AST-001/003、REQ-MKT-001/003、REQ-SEC-002 |
| HF-01 资产发布 | REQ-AST-002/003、REQ-RBR-002/004 |
| HF-02 依赖闭包 | REQ-AST-008、REQ-RBR-002/003 |
| HF-03 可交付组合 | REQ-RBR-002/003/004/007 |
| HF-04 产品版本固定 | REQ-MKT-001/002/005/006 |
| HF-05 申请/审批/Grant | REQ-MKT-007/009、REQ-SEC-004 |
| HF-06 使用权交付 | REQ-MKT-008/009、REQ-RUN-002/003 |
| HF-07 生命周期影响 | REQ-AST-003/008、REQ-MKT-003/009 |
| HF-08 运行证据 | REQ-RUN-002/006/007、REQ-SEC-008、REQ-UI-004 |
| Type Definition（Ontology/Tool/Knowledge/Skill） | REQ-AST-004/006、REQ-KCX-001、REQ-ONT-001~006 |
| Capability gate / OWL v0 | REQ-ONT-005/006、REQ-AST-006 |
| 命名 `PackageRelease` vs `AgentPackageRelease` | REQ-MKT-001/005、REQ-RBR-002/004 |
| 最小 AssetPermission | REQ-SEC-002/008、REQ-AST-001 |

## 11. 验收命令建议（以 Task Order 为准）

| P0 卡 | 建议命令/证据 |
|---|---|
| P0-2 | 迁移重复执行幂等；`node --import tsx --test --test-concurrency=1 test/asset-*.test.mjs`；`tsc --noEmit`；旧资产 freeze/reference 回归；计数/digest 抽样 |
| P0-3 | `node --import tsx --test test/ontology-*.test.mjs`；正/负向 YAML fixtures；digest 向量；`tsc` |
| P0-4 | Governance E2E：YAML→freeze→RolePackage→Build→ReleaseManifest→SessionManifest；artifact 字节 hash；旧 SKILL 回归 |
| P0-5 | node-agent 单测/集成（旧/新节点）；Manifest 下载+digest；Ready evidence；gate 拒绝/放行 |
| P0-6 | `vite build`；`vitest run`；六页空/加载/错误/无权限/校验失败/冲突断言；真实 API 证据 |
| P0-7 | ERP/MES 场景清单（Human 提供）；Ontology+skill+真实任务证据；负向/无权限证据 |
| P1/P2 | 各 Task Order 另行定义；未授权前不得声称完成 |

## 12. 追溯与未覆盖

- 追溯：本文件 ← P0-1 §10/§13；P0-1 ← 方向决策稿 v1.0 FROZEN；P0 Task Order。
- 未覆盖/待办：
  - `REQ-ONT-*` 尚未写入独立需求文件；本文件为映射基线，待 Manager/Human 批准后按 `REQ-*.md` 模板落正式文件。
  - `REQ-ASSET-*` 不新建；如 Task Order 坚持该命名，需 Manager 明确“别名/新家族”，避免双 ID。
  - P0-1 中 HF 错误码/事件名仍需落 `docs/contracts/` 新契约（见 P0-1 §13 附加条件），本文件不代替契约。
  - P0-7 真实场景对象/接口待 Human 场景清单；当前不定义具体 ERP/MES 字段。
- 本文件未改代码/迁移/部署；未 commit/push。

## 变更记录

| 日期 | 原因 | 变更 | 影响面 |
|---|---|---|---|
| 2026-11-24 | P0-1 收尾（Manager §13 批准） | 新建 Requirement 映射：既有 AST/MKT/KCX/RBR/SEC/RUN/UI + 新增 REQ-ONT-001~006；每条给目标/P0 卡/验收方式 | 文档；P0-2 引用；无代码变更 |
