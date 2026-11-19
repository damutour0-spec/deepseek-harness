# 板块影响方案：EVA（评估与优化）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（EVA 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-8/11、[resource-manifest-contract.md](../resource-manifest-contract.md)、[usage-grant-contract.md](../usage-grant-contract.md)
- 基线：EAAGP-001～003 设计（EVA 绑定层）；现状 `evaluation_runs`/`gate_decisions`/`eval_*` 表

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| `EvaluationRun` | 消费方扩展 | ListingRevision、Grant、Subscription、ReleaseManifest 必须绑定 `evaluationRunId + evaluationDigest`；评估结果不可被 MKT 改写 |
| Freshness / stale | **新增判定需求** | 详情/授权/订阅需展示"评估新鲜度"；stale 时是否阻断新授权/新订阅需策略（H-06） |
| 风险画像 | 消费方 | `riskProfile` 进入 PDP 复核判定；EVA 提供评估证据（正确性/合规性/效率/稳定性） |
| 评估门禁 | 语义保持 | "改资产必须过回归评估才发布"不变；本变更不新增评估维度 |
| API | 扩展 | 提供按 rolePackage/release 精确查询评估绑定 + freshness 的只读投影 |
| 数据 | 不改表 | 以 EVA 现有表为权威，MKT 只存引用与快照；不复制评估结果 |

**关键判断**：EVA **不是本次平台变更的主战场**；影响集中在"评估绑定成为使用授权/订阅/交付链路的固定输入"，以及 stale 判定对授权/订阅的影响。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| EVA-EXT-01 评估绑定投影 | `{evaluationRunId, evaluationDigest, status, freshness, sampleAdequacy, evaluatedAt, bindingDigest}` 只读接口，供 MKT/RBR/UI 使用 | proposed |
| EVA-EXT-02 stale/不足判定权威 | 明确 stale 阈值、样本不足判定、重评估触发条件；MKT 不得自算 | proposed（H-06 待定） |
| EVA-EXT-03 评估与 Grant/订阅绑定 | Grant/订阅审批 payload 含 evaluationDigest；评估失效使旧审批失效/新会话阻断（按策略） | proposed |
| EVA-EXT-04 高风险画像输入 | 向 PDP 提供评估证据摘要（不替代 SEC 风险判定） | proposed |

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action | 无新增 EVA Action（MKT 侧新增） | 不返工 |
| C-02 Principal/Decision | 评估绑定校验进入 Decision 输入；不改 Principal | 不返工（消费方） |
| C-03 审批 | 审批 payload 增加 evaluationDigest；复用现有审批链 | 不返工（扩展） |
| C-04 ShareGrant | 无直接关系（评估不改变撤权语义） | 不返工 |
| C-05 幂等/canonical | 绑定 digest 使用 canonical；纳入共享向量 | 不返工，扩展向量 |
| C-06 权威依赖闭包/Artifact digest | 评估必须绑定同一 `contentDigest`（铁律 4/ADR-0003 第 5 条）；是 C-06 的**输入方** | 不返工（已要求） |
| C-07 Migration | 无结构变更 | 不返工 |

**结论**：EVA **不触发返工**；需明确 stale/样本不足的权威判定（H-06）并把它作为授权/订阅/交付的输入；不得把评估证据当作"安全/已通过"的替代。

## 4. 实施顺序与依赖

1. **EVA-1**：评估绑定投影接口（evaluationRunId/digest/status/freshness）。
2. **EVA-2**：stale/不足判定权威与文档化阈值（H-06 决策后）。
3. **EVA-3**：Grant/订阅/Manifest 绑定 evaluationDigest（消费方接入）。
4. **EVA-4**：PDP 高风险画像输入（SEC 主导）。

**依赖**：RBR（release/package digest）、MKT（消费）、SEC（PDP）、UI（展示）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| stale 判定不一致导致授权误放/误拦 | 服务端权威判定 + 页面明确展示；策略可配置 | 回退为"仅展示、不阻断"（临时，需 Human 批准） |
| 评估失败导致新业务完全阻塞 | 门禁策略分级（高风险阻断、低风险提示）；可人工复核 | 临时放宽（记录风险） |
| 评估重跑与 Grant 固定版本冲突 | 已固定 Grant 仍按原版本；新授权需新评估 | 撤销/重发 Grant |
| 样本不足被误报为通过 | 明确 `INSUFFICIENT` 状态，不得映射为 PASS | 保持拒绝/UNKNOWN |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| H-06 | 评估 stale/样本不足的权威判定与阈值 | Human + EVA Owner |
| OQ-33 | 高风险判定是否使用评估证据、如何使用 | Human + SEC |
| — | 评估失效对已 ACTIVE Grant/订阅的影响（仅新会话阻断 vs 立即终止） | Human + SEC（建议仅新动作 + 可人工撤销） |
| — | 评估重跑触发条件（发布/变更/时间） | EVA Owner + Manager |

## 7. NOT RUN

- 未修改 EVA 代码/契约；未实现绑定投影/ freshness 判定。
- 未验证现有 `evaluation_runs`/`gate_decisions` 字段是否满足绑定投影；未确定 stale 阈值（H-06 未决）。
