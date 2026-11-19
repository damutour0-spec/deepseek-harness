# 板块影响方案：RBR（岗位、构建与发布）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（RBR 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-8/11/13、[resource-manifest-contract.md](../resource-manifest-contract.md)、[blueprint-v2.1-changes.md](../blueprint-v2.1-changes.md)
- 基线：EAAGP-002 设计（C-01～C-07 已 PASS/DESIGN_ALIGNED，**未 QA/Human 验收**）

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| `RolePackage.assets/policies` | 消费方扩展 | 需提供类型化资源引用（Skill/Tool/KB/Model/Policy/Runtime）与精确版本，供 ReleaseManifest 生成 |
| `BuildArtifact` | 构建产物改造 | preset 版本化（TG-10）：artifact patch 内 preset id 需含 releaseDigest；toolAllow 仍取 `schema.runtimeToolName`；需新增 SKILL 内容 digest 引用 |
| `PackageRelease` | 发布语义扩展 | ReleaseManifest 生成时机、签名绑定、superseded 联动；`releaseContentDigest` 成为 Grant/Subscription 固定锚点 |
| 评估绑定 | 消费方引用 | `evaluationRunId/evaluationDigest` 必须进入 ListingRevision 与 Manifest；评估变化使旧版本失效 |
| 版本解析 | 新增只读能力 | 提供"已批准/已发布/兼容"版本集合与 `resolutionReason` 依据（DD-24）；不实现 latest |
| API | 扩展 | 发布详情/证据查询需返回 closure/artifact digest；ReleaseManifest 生成触发点 |

**关键判断**：RBR 的发布模型（五层/四对象）不变；需要新增"发布时生成 ReleaseManifest"与"版本集合供解析"的能力，属于**发布流程扩展**，不是重定义。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| RBR-EXT-01 ReleaseManifest 生成钩子 | Release 进入可发布状态时由 RBR/EAAGP 发布链路生成并签名 ReleaseManifest；同 Release 重复生成产生新 id 并 supersede 旧件 | proposed |
| RBR-EXT-02 发布版本集合与解析依据 | 查询接口返回可部署版本 + `resolutionReason` 依据字段（租户/池策略、评估新鲜度、兼容性）；不提供 latest | proposed |
| RBR-EXT-03 preset 版本化（TG-10） | 编译器生成 `preset-${roleId}-${releaseDigest12}`；preset config 保留 roleId；激活证据含 presetVersion+artifactDigest；回滚独立 id | proposed |
| RBR-EXT-04 Skill/Tool 内容引用 | RolePackage assets 引用固定 `assetVersionId + digest`；SKILL 条目带 `contentDigest` | proposed（与 AST-EXT-01 协同） |
| RBR-EXT-05 评估失效联动 | 评估 stale/failed 使旧版本不可解析为新会话；已固定 Grant 仍按原版本（DD-24）但不可新授权 | proposed |

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action 注册 | 发布/审批 Action 不变；新增 `market-listing-review`/`mkt.*` 由 SEC 注册 | 不返工 |
| C-02 Principal/Decision | RBR 侧 Principal 不变；发布审批 Decision 复用 | 不返工 |
| C-03 审批聚合/一次性消费 | 发布审批仍走 SEC；新 kind 不改变 RBR 审批模型 | 不返工（复用） |
| C-04 ShareGrant | RBR 不直接涉及；但 Grant 固定 Release 后撤权需通知 RBR/FLT 收敛 | 不返工 |
| C-05 幂等/canonical | ReleaseManifest digest 使用 canonical JSON；需纳入共享向量（新增） | 不返工，扩展向量 |
| C-06 权威依赖闭包与 Artifact digest | **核心消费方**：ReleaseManifest 必须引用 RBR 权威 closure + artifact digest；若 RBR 输出缺 manifest 级 digest，需小幅扩展 | **不返工**，需确认/补输出字段 |
| C-07 Migration 顺序 | preset 版本化不涉及 DB 结构；若有字段新增需排入顺序 | 不返工 |

**结论**：RBR **不触发结构性返工**；需确认 C-06 的 manifest 级 digest 输出，并按 TG-10 改造编译器（属于运行时/发布链路改造，建议独立 Task Order）。

## 4. 实施顺序与依赖

1. **RBR-1**：确认/补齐 closure + artifact content digest 输出（支撑 C-06/ReleaseManifest）。
2. **RBR-2**：ReleaseManifest 生成钩子 + 签名（依赖 AST-EXT-01 内容引用）。
3. **RBR-3**：preset 版本化（编译器改造，TG-10）+ 激活证据字段（与 Runtime/DSH 协同）。
4. **RBR-4**：版本解析接口与 `resolutionReason`（供 MKT/Session）。
5. **RBR-5**：评估失效联动与"已固定 Grant 不回退"策略。

**依赖**：AST（内容/closure）、SEC（签名密钥/审批）、Runtime（preset 激活证据）、MKT（消费方）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| preset 版本化改变发布产物，历史 artifact 不兼容 | 新旧 preset id 并存；旧 artifact legacy 读取；一次性迁移 | 关闭 `runtime.versionedPreset`，回退旧 id |
| ReleaseManifest 生成失败阻塞发布 | 生成失败不阻塞既有 Release 流程（可先发布后补签，或失败即拒绝）——需明确策略 | 关闭 Manifest 生成开关；旧发布路径保留 |
| 解析版本选择错误导致新会话用错版本 | 服务端解析 + `resolutionReason` 审计；禁 latest；CAS 固定 | 回退到上一发布版本；撤销新 Grant |
| 评估失效未联动 | PDP 二次校验 evaluation freshness | 临时策略"全部需人工确认" |
| 签名密钥职责不清（发布 vs Manifest） | OQ-42 决策；purpose 隔离 | 回退到仅 Release 签名（功能受限） |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| OQ-42 | ReleaseManifest/Lease 签名密钥归属与轮换 | Human + SEC |
| — | ReleaseManifest 归属（RBR 发布链路 vs MKT 域） | Architect（建议 MKT 签发、RBR 提供权威输入，Manager 定） |
| — | 生成失败是否阻塞发布（fail-closed vs 补签） | Manager + Human |
| — | preset 版本化是否改变发布产物版本号策略 | Human + RBR/DSH |
| OQ-36 | Model/Skill 强制项（影响 Manifest entries） | Human |

## 7. NOT RUN

- 未修改 RBR 代码/Migration/契约；未改编译器；未生成 Manifest；未跑构建/发布测试。
- 未验证现有 RBR 是否输出 closure digest；未验证 preset 激活证据字段扩展对节点协议影响。
