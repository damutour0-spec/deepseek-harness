# 0003. 五层资产模型与中心编译（v3.1 基线演进）

- 状态：accepted（待评审纳入基线）
- 日期：2026-10-26
- 依据：《企业 Agent 控制面架构蓝图 v3.1》

## 背景

v2.0 基线用单表 `asset`（`id` + 内嵌 `version` 字段）承载资产，岗位档案 `preset` 直接引用资产。实践与测试报告（BUG-01~09、功能测试报告）暴露：单表无法保存多版本、无法区分「逻辑身份 / 不可变内容 / 派生规则 / 构建产物 / 部署发布」五层，也缺少「中心编译 + 节点执行」的边界。

## 决策（v3.1 核心，原文 §17 的 14 条收敛为以下 8 条）

1. **五层资产模型**：`Asset → AssetVersion → Variant → BuildArtifact → PackageRelease`。逻辑身份不是内容，派生规则不是构建产物，构建产物不是部署行为。
2. **岗位四对象**：`RoleDefinition → RolePackage → BuildArtifact → PackageRelease`；RolePackage 是 Runtime 中立的不可变组合，固定所有 `versionId`、策略和评测集。
3. **中心 PackageCompiler + 节点 Runtime ExecutionAdapter**：中心在发布前生成并测试真实 DSH 产物；节点理解如何激活/查询/控制本地 DSH；二者共享兼容矩阵，不混为同一组件。
4. **NormalizedRunEvent**：统一事件用于治理评估，同时保留 `rawEventType` + `adapterVersion` 供排障。
5. **Build/OfflineEvaluate 先于 Approve**：评估和审批绑定同一个 `contentDigest`；资产/依赖/编译器/Runtime 变化后旧评估旧审批自动失效。
6. **Runtime 能力分级**：可执行 / 可观测 / 可治理 / 可离线治理；`getCapabilities()` 是发布与页面展示依据，不支持关键能力时相关高风险功能必须禁用。
7. **TaskRun 固定 PackageRelease + 上下文快照**：新发布只影响新任务，已有任务迁移必须基于明确 Checkpoint。
8. **知识设施复用优先 + ContextProvider 运行时注入**：不建设通用知识加工平台；实时上下文（用户/工单/设备状态）不生成资产版本。

## 与现有实现的关系（迁移，非推倒）

| v2.0 现有 | v3.1 目标 |
|---|---|
| 单表 `asset`（内嵌 version） | `asset_definition` + `asset_version` 两层 |
| `preset`（岗位档案） | `role_definition` + `role_package` |
| `run_ledger` | `normalized_run_event`（保留原事件） |
| 手写 DSH bundle | 中心 PackageCompiler 生成 BuildArtifact |
| `/assets` `/presets` 等平铺 API | 统一 `/api/v1` + 游标分页 + Idempotency-Key |

## 后果

- 新增表：`asset_version` / `variant` / `build_artifact` / `package_release` / `role_definition` / `role_package` / `normalized_run_event`。
- API 统一 `/api/v1` 前缀，列表游标分页，写操作支持幂等键。
- 第一阶段只实现 DSH，其他 Runtime 仅保留接口扩展点；不建设通用 Agent Builder。
