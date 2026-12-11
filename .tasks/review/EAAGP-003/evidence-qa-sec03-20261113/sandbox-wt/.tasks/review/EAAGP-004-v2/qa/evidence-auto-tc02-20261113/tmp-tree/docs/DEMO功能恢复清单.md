# 旧 DEMO 功能恢复清单

- 日期：2026-11-02
- 历史源码：`.runtime/p1-legacy-20261030/console/`
- 原则：恢复业务能力，不恢复伪造成功的 mock 主链；所有写操作和状态必须有真实 API 与持久化事实。

## 当前结论

旧控制台被隔离后消失的资产生产能力已于 2026-11-02 按真实治理契约恢复。当前控制台提供**目录、草稿与冻结、版本与评估、依赖图谱、影响分析、Variant 派生**六个资产工作区，**Tool、Skill、Ontology、Knowledge、AI Modeling** 五个专项 Studio，以及 **ContextProvider、组合与注入预览**两个上下文工作区，并打通“资产 → 岗位包 → 构建 → 最终产物评估 → 发布 → Assignment → TaskRun”正式链路。专项工作区统一使用 AssetDraft、持久化证据和发布门禁，上下文预览只持久化引用、摘要和证据，不以通用资产创建或硬编码内容冒充专项能力。2026-11-03 已继续完成动态正文一次性加密下发、节点解密与 DSH 提示词注入，正式 TaskRun 实机验收通过；治理库不保存明文，控制台只展示下发审计元数据。2026-11-04 已复核并收口 DSH 额外数据出口：正式节点禁用会话日志、插件清单、OTel 和会话落盘，真实 TaskRun 未出现投递成功事件；恢复专用 SDK adapter 仍保留本地会话持久化，不得处理敏感上下文。

同日已完成 Fleet／事件链对象级授权与 SSO 租户绑定：节点只能操作自身对象，人员授权范围来自服务端 `user_tenants`，事件 nodeId／tenantId 由实例归属派生。治理测试 **43/43**、隔离运行时五套回归和正式 TaskRun `run.1793773385693` 均通过；此范围不扩展为全部资产与管理 API 的全局租户隔离。

身份链进一步完成隔离 CA 的真实 HTTPS／mTLS 与新 token 证书轮换验收，修复 resident 绕过 mTLS、旧 token 换证书和跨租户签发问题；OAuth state／nonce／防重放合同也已覆盖。企业微信真实回调和企业 CA 仍需外部材料联调，不以隔离测试替代。

## A. 已恢复的真实资产与发布能力

| 旧功能 / 文件 | 状态 | 真实接口基础 | 恢复与验收情况 |
|---|---|---|---|
| 资产目录 `AssetCatalog.tsx` | **已完成**（现实现：`platform/AssetPages.tsx`） | `GET/POST /assets`、资产版本与发布接口 | 已接服务端数据，支持搜索、类型/状态筛选、排序、创建入口、加载/空态/错误；控制台 lint、build 通过 |
| 资产详情与版本 `AssetInspector.tsx`、`AssetMeta.tsx`、`SchemaWorkspace.tsx` | **已完成**（现实现：`platform/AssetPages.tsx`） | AssetDefinition、AssetDraft、AssetVersion、评估与发布接口 | 支持 Draft 乐观锁编辑、不可变版本冻结、真实 digest、技术评估证据和发布门禁；Schema 使用同一资产版本契约，不再只是通用元数据展示 |
| 依赖图 `DependencyGraph.tsx` | **已完成**（现实现：`platform/AssetPages.tsx`） | 精确 AssetVersion 依赖与图查询接口 | 展示来自持久化依赖记录的节点和边；正式验收包含 Schema → Tool 精确版本边，资产生产契约回归 23/23 通过 |
| 影响分析 `ImpactAnalysis.tsx` | **已完成**（现实现：`platform/AssetPages.tsx`） | 依赖遍历、Artifact、PackageRelease、Assignment 影响查询 | 可沿 Schema → Tool → RolePackage → Artifact → Release → Assignment 追溯下游影响；不再读取固定结论或不存在的运行字段 |
| Variant 派生 | **已完成**（现实现：`platform/AssetPages.tsx`） | Variant 保存与受限物化接口 | 浏览器真实创建 Variant 并物化为 `tool.asset-production.mvyte9bi@1.1.0`；新版本保持未评估状态，不伪装成已发布 |
| 岗位包工作台 `TaskPackageStudio.tsx` | **已完成**（现实现：`platform/TaskPackageStudio.tsx`） | Roles、RolePackages、BuildArtifacts、PackageReleases、RuntimeAssignments | 已恢复五阶段真实血缘与对象选择，支持冻结岗位包、中心构建、最终 BuildArtifact 技术评估、发布状态机和 Assignment 写操作；展示真实 ID、digest、审批与 Desired/Observed 边界 |
| 评估与运营 `EvaluationSettingsPages.tsx` | L0/L2/L3 指标与样本入口 | `/eval/l0`、`/eval/l2`、`/eval/l3`、samples | 后续恢复只读真实指标；设置写操作没有接口时保持不可用并说明原因 |

六个资产工作区及岗位包最终产物评估入口已通过 **10/10** 真实浏览器检查，无浏览器运行时异常。技术评估只覆盖 digest、秘密扫描、依赖闭包、Schema 和构建可复现性等技术检查，不代表业务效果或模型质量评估。

## B. 专项 Studio 恢复结果

| 旧功能 / 文件 | 状态 | 真实契约与验收 |
|---|---|---|
| 本体工作区 `OntologyWorkspace.tsx` | **已完成** | 对象、关系、权限、映射人工评审、专项校验与冻结均持久化；未评审映射实测阻断 |
| AI 建模 `AIModelingStudio.tsx` | **已完成确定性工作流** | 固定结构事实，生成四类独立制品和映射候选；人工评审、联合验证与六资产物化已通过浏览器验收。未调用外部 AI，不展示虚构评分 |
| Tool / Skill 编排 `AuthoringStudios.tsx` | **已完成** | 真实 AssetDraft、专项校验、固定夹具与冻结证据；明确不冒充生产 Tool 调用或模型质量评估 |
| Knowledge Studio 与权限检索 | **已完成固定快照链路** | 真实文本、来源代次、确定性切分、快照摘要和 ACL 检索均已恢复；拒绝内容不返回标题或正文 |
| 知识上下文组合与注入预览 `KnowledgePages.tsx` | **已完成**（现实现：`platform/ContextStudio.tsx`） | ContextProvider 支持 describe、checkAccess、resolve；固定五段顺序、精确稳定版本、ACL、预算裁剪、冲突阻断和 contextHash 均使用真实治理接口。动态敏感原文不持久化，request-facts 不冒充外部系统调用 |
| TaskRun 正式上下文快照与受控注入 | **已完成** | Assignment 的 RolePackage 稳定段、Provider、ACL、预算、hash、manifest 和时效进入正式 ContextSnapshot；动态正文使用短期密文一次性下发，节点解密后与稳定段共同注入 DSH。正式 TaskRun `run.1793671490932` 已验证模型观察到动态标记、密文确认消费、结果与事件脱敏、快照不保存明文 |
| 系统设置 `EvaluationSettingsPages.tsx` 中的设置页 | 待后续 | 企业配置、密钥和连接管理没有完整安全契约；密钥只返回状态不返回明文 |

五个专项 Studio 已通过 **31/31** 真实浏览器检查，覆盖创建、校验、失败阻断、评审、快照、ACL、六资产物化和刷新后持久化，无运行时异常。ContextProvider 与组合预览另通过 **13/13** 浏览器检查，覆盖注册、describe、权限拒绝、resolve、固定顺序、预算裁剪、敏感原文不持久化和刷新恢复。TaskRun 正式快照与加密下发元数据面板通过 **10/10** 浏览器检查，hash 与治理记录一致，租约和确认状态可见，不展示密文，页面无运行时错误或横向溢出。

## C. 仅作为历史设计参考，不直接恢复

- `mockAssets.ts`：保留字段设计和视觉样例价值，但不作为运行数据源。
- 固定工具测试中的“调用与输出校验通过”“128 ms”“trace-tool-demo-018”等结果：没有真实调用回执时不得展示为事实。
- 硬编码的知识回答、影响分析结论、建模完成和发布成功：全部由真实接口结果替代。
- 旧前端本地 `onRegister` / `onAssetsCreated` 状态：不能替代服务端持久化和刷新后的一致性。

## 推荐恢复顺序

1. **真实评估只读页**：恢复运营可见性，不伪造设置写入。
2. **真实生产连接器与模型评估**：在具备外部系统回执和真实评测集后接入，不把固定夹具升级为虚假的生产成功。
3. **真实生产身份联调**：Fleet／事件对象级归属和 SSO 租户绑定已于 2026-11-04 实现，并通过 40 项治理测试及正式节点真实 TaskRun 复验；下一步在生产 mTLS、企业 CA 与企业微信测试应用环境验收真实身份，并在提升权限 SYSTEM 主任务环境复验加密下发。

每项恢复必须同时满足：真实接口、刷新后数据仍在、失败可见、无权限可见、无模拟成功文案、对应回归测试通过。
