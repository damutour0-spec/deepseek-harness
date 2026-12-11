# D1-3 Agent / UI 终止性拒答契约

- 版本：**v1.0**（2026-12-01；2026-12-02 补充消费方实现状态，语义未变）
- 状态：**契约冻结（服务端字段已实现并有测试）**；Console/Agent 消费方守卫与展示组件已实现并有契约测试（2026-12-02），页面/Agent 运行时接线 **NOT RUN**，生产 gate **仍默认关闭**。
- 适用对象：调用 `POST /api/v1/runtime/resolve`（`kind=KNOWLEDGE_SEARCH`）的 Agent、工作流编排、节点程序、Console/前端页面，以及任何二次封装该响应的中间层。
- 上位契约：[`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md) §4（响应/审计字段）；策略与校准：[`p1-d1-3-relevance-refusal.md`](../ops/p1-d1-3-relevance-refusal.md)；生产评审输入：[`d1-3-production-review-package.md`](../ops/d1-3-production-review-package.md) §4。本文是该评审包 §4 的**规范化消费方契约**。

## 1. 目的

服务端已经会在证据不足时返回 `200 + dataComplete=false + limitations=['EVIDENCE_INSUFFICIENT'] + refusal`，且 `items=[]`。但「HTTP 200」不等于「回答成功」；消费方若把空 `items` 当成完整答案、自动换参重试，或用模型记忆补全，就会把**明确拒答**重新变成**编造回答**。

本契约只规定**消费方必须如何终止、如何展示**，不改变服务端的判定逻辑、阈值策略或 gate 默认值。

## 2. 终止性拒答的判定

同时满足以下三条即进入**终止性拒答（REFUSED）**：

```text
dataComplete === false
&& limitations 包含 'EVIDENCE_INSUFFICIENT'
&& refusal !== null && refusal.code === 'EVIDENCE_INSUFFICIENT'
```

`refusal.reason` ∈ `NO_EVIDENCE` | `BELOW_RELEVANCE_THRESHOLD` | `SCORE_UNAVAILABLE`。

边界（不得混淆）：

| 响应形态 | 语义 | 消费方动作 |
|---|---|---|
| `200` + 上述三条件 | **终止性拒答**（合法回答，不是错误） | 进入 `REFUSED` 终态；不得重试/换参/补全 |
| `200` + `limitations=['PROVIDER_DENIED']` + `refusal=null` | Provider ACL 全拒绝（可选条目降级） | 按「无权限/证据不完整」展示；不得改写为「证据不足」，不得补全 |
| `200` + `limitations=['KNOWLEDGE_PROVIDER_UNAVAILABLE']` + `refusal=null` | Provider 不可用（可选条目降级） | 按「服务不可用/证据不完整」展示；不得补全 |
| `403 KNOWLEDGE_ACCESS_DENIED` / `403 KNOWLEDGE_PROVIDER_DENIED` | 授权/ACL 拒绝 | 按「无权限」处理；不是「证据不足」 |
| `5xx`（`RT_PROVIDER_*` / `RT_AUDIT_UNAVAILABLE` 等） | 判定前的错误 | 可按错误类型重试；**不得改请求参数** |

> 关键：**拒答是终态，不是空结果**。`items=[]` 表示「没有可用正文」，不是「没有限制」或「可以自由发挥」。

## 3. 终止性规则（MUST / MUST NOT）

1. **停止本次知识回答（MUST）**：收到 REFUSED 后，同一 `sessionId + entryRef + query` 不得自动重试。
2. **不得换参重试（MUST NOT）**：不得自动修改 `query`、`topK`、`threshold`、`assetVersionId`、`indexBuildId`、`documentIds`、`section`、`tokenBudget` 后再次调用；也不得通过换问法、删限定词、拆分问题等方式绕过拒答。
3. **不得编造/补全（MUST NOT）**：不得使用模型参数记忆、对话上下文猜测、其他资产内容、其他租户内容或候选 metadata 生成答案。`items=[]` 就是没有可引用正文。
4. **不得把候选当证据（MUST NOT）**：`refusal.candidates[]` 只用于溯源/排障，不是可引用内容；不得在答案或引用列表中出现其 `sourceRef` 作为「依据」。
5. **不得静默降级（MUST NOT）**：不得把 `dataComplete=false` 当成 `true`；不得省略 `limitations`/`refusal`；不得把拒答展示成「成功」「无结果」或「系统错误」。
6. **不得自动换资产（MUST NOT）**：除用户明确选择其他 Knowledge Entry/问法外，不得自动切换资产或索引。
7. **可重试的仅限基础设施错误（MUST）**：只有发生在证据判定之前的 `5xx`（Provider 不可用/结果非法/审计不可用等）可按既有策略重试；重试必须使用**原请求参数**。一旦收到 REFUSED，`REFUSED` 是终态。
8. **审计关联（MUST）**：Agent/工作流必须保留 `auditId`、`decisionId`、`refusal.policyVersion`、`refusal.threshold`、`refusal.score`、`refusal.reason`，供运营核对；不得只记录自然语言答案。

## 4. Agent 状态机

```text
RECEIVED → … → P10 审计完成
   ├─ dataComplete=true  → ANSWERED（正常回答）
   ├─ 终止性拒答条件命中 → REFUSED（终态；只允许向用户报告或等待新一轮显式输入）
   └─ 其他错误           → ERROR（可按错误类型重试，参数不变）

REFUSED ──✕──> 自动重试 / 换参 / 换资产 / 补全 / ANSWERED
```

允许的 `REFUSED` 后续动作：

- 向用户报告「证据不足」及原因分类；
- 展示可展开的策略与候选元数据（见 §5）；
- 等待用户**显式**发起新一轮提问（新一轮可换问法，但不得由 Agent 自动预填并提交）。

## 5. UI 展示契约

### 5.1 必须展示

| 元素 | 要求 |
|---|---|
| 状态 | 独立「证据不足」状态；不得复用「成功」「空答案」「系统错误」样式 |
| 主文案 | 「当前知识库没有足够证据回答这个问题」，并给出原因分类：无候选 / 低于相关性阈值 / 无可用分数 |
| 完整性信号 | 明确展示 `dataComplete=false`（或等价的「证据不完整」标识）与 `limitations` |
| 可展开信息 | `refusal.policyVersion`、`refusal.threshold`、`refusal.score`（top score，可四舍五入）、`refusal.candidateCount`；`refusal.reason` |
| 候选来源 | 仅 `chunkId/sourceRef/sourceVersion/contentDigest/score`；**不得展示正文**（拒答时 `items` 本就为空） |
| 下一步 | 建议用户补充限定条件或换问法；提供「重新提问」输入，但**不得预填自动改写后的 query 并自动提交** |
| 审计信息 | 页面可折叠展示 `auditId`/`decisionId`（便于支持排障）；`invalidConfig` 属于运行配置告警，不应作为用户文案，但必须进入前端/Agent 日志或监控 |

### 5.2 禁止

- 显示空的「答案」卡片、把拒答显示成成功、提供「自动重试」按钮；
- 把 `refusal.candidates[].sourceRef` 当作引用来源或答案依据；
- 展示候选正文（服务端不返回，前端也不得从缓存/其他接口补齐）；
- 把 `PROVIDER_DENIED`/`KNOWLEDGE_ACCESS_DENIED` 展示成「证据不足」；
- 把 `KNOWLEDGE_PROVIDER_UNAVAILABLE` 展示成「没有相关知识」。

### 5.3 可观测性（与 D1-3-OBS 对齐）

- 服务端响应 `relevance.invalidConfig` 与审计 `details.relevance.invalidConfig` 在配置非法时非空；前端/Agent 应把它写入自身日志/监控，但**不要**展示给最终用户。
- 配置非法时 gate 会 fail-safe 关闭（阈值回退 `0`），此时可能返回低分内容且 `refusal=null`；消费方仍必须按 `dataComplete/limitations` 判断，不能因为「有内容」就认定证据充分。

## 6. 响应字段消费矩阵

| 字段 | 位置 | 消费要求 |
|---|---|---|
| `dataComplete` | 顶层 | 必须读取；`false` 时不得输出「完整答案」 |
| `limitations` | 顶层 | 必须读取并映射为用户可理解的不完整原因；不得忽略 |
| `items` | 顶层 | `[]` 即无可用正文；不得用其他来源补齐 |
| `refusal` | 顶层 | 非空即按 §2 判定；`code/reason/policyVersion/threshold/score/candidateCount` 进入状态与排障信息 |
| `relevance` | 顶层 | `gate/applied/policyVersion/threshold/thresholdSource/topScore/invalidConfig`；`invalidConfig` 非空 → 写日志/监控 |
| `auditId` / `decisionId` | 顶层 | 必须保留，供审计核对与用户支持 |

## 7. 消费方验收清单（生产启用前必须全部有测试）

> 2026-12-02 状态：`[x]` 项由 [`console/src/lib/runtimeRefusal.test.ts`](../../console/src/lib/runtimeRefusal.test.ts)（8 用例）与 [`KnowledgeRefusalNotice.test.tsx`](../../console/src/components/runtime/KnowledgeRefusalNotice.test.tsx)（3 用例）覆盖；**页面/Agent 运行时接线仍 NOT RUN**（`[ ]`）。

- [x] 收到 REFUSED 后不再以任何参数组合自动调用 resolve；
- [x] 不生成任何基于记忆/上下文/候选 metadata 的答案（可用禁用模型或断言输出不得包含候选 `sourceRef` 的方式测试）；
- [x] UI 渲染独立「证据不足」状态，而非成功/空答案/系统错误；
- [x] UI 展示 `dataComplete=false`、`limitations` 与 `refusal.reason/policyVersion/threshold/score`；
- [x] UI 不展示候选正文、不把候选来源当引用；
- [x] `PROVIDER_DENIED` / `KNOWLEDGE_ACCESS_DENIED` / `KNOWLEDGE_PROVIDER_UNAVAILABLE` 与「证据不足」分别展示；
- [x] 5xx 重试路径参数不变，且不会把 5xx 重试逻辑用于 REFUSED；
- [x] `invalidConfig` 非空时写入日志/监控（不展示给用户）；
- [ ] Console/Agent 运行时页面已接入上述守卫与组件（**NOT RUN**，当前无 Runtime Resolve 页面）。

> 上述为**消费方**验收项；服务端字段与拒答语义的验收见 `p1-d1-3-relevance-gate`（10/10）与 `p1-runtime-resolve`（35/35）。

## 8. 非目标

- 不改变 gate 默认值、阈值、租户白名单与生产 env；
- 不定义具体产品文案/视觉样式（由 Product Designer 在本文约束内细化）；
- 不替代服务端的 PDP/ACL/审计语义。

## 9. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0 | 2026-12-01 | 首版：把生产评审包 §4 固化为 Agent/UI 可验收的终止性契约；补充 `invalidConfig` 可观测性消费要求与验收清单 |
| v1.0（实现补充） | 2026-12-02 | 消费方守卫 `console/src/lib/runtimeRefusal.ts` + 展示组件 `KnowledgeRefusalNotice.tsx` + 11 个契约/组件测试；§7 勾选已覆盖项，页面接线仍 NOT RUN；语义未变 |
