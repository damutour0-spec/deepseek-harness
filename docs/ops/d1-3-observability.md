# D1-3-OBS：相关性门配置可观测性 + Agent/UI 终止性契约

- 状态：**代码 + 测试完成（仓库内）；生产未部署、gate 仍默认关闭、`.env.prod` 未改。**
- 日期：2026-12-01（CST）
- 基线：`HEAD=67ff0fc`（工作区实施；本卡不改变 gate 默认值/阈值/租户范围）。
- 关联：
  - 实现/校准：[`p1-d1-3-relevance-refusal.md`](p1-d1-3-relevance-refusal.md)
  - 生产评审包：[`d1-3-production-review-package.md`](d1-3-production-review-package.md) §3.2/§5.3/§7.2/§7.5
  - 契约（响应/审计）：[`phase2-p1-manifest-knowledge-context.md` v1.3](../contracts/phase2-p1-manifest-knowledge-context.md)
  - 消费方终止性契约：[`d1-3-agent-refusal-termination.md`](../contracts/d1-3-agent-refusal-termination.md)

## 1. 关闭的缺口

复核（`d1-3-review-qa-sec-precheck.md` D2 / 评审包 §3.2）确认：`invalidConfig` 只存在于内部 `KnowledgeRelevancePolicy`，响应 `relevance` 与审计 `details.relevance` 都不包含，配置笔误（尤其非法 `KNOWLEDGE_RELEVANCE_MIN_SCORE`）会**静默回退阈值 0**、关闭阈值过滤（fail-open），且无可观测信号。

本卡只补**可观测性与消费方契约**，不改变判定语义、不开启 gate：

1. **响应/审计回显**：`KnowledgeRelevanceEcho` 新增 `invalidConfig: string[]`；配置合法时 `[]`，非法时列出 `ENABLED_NOT_BOOLEAN` / `MIN_SCORE_NOT_IN_0_1` / `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`。响应 `relevance` 与审计 `details.relevance` 同源。
2. **告警日志**：新增 `warnInvalidKnowledgeRelevanceConfig()`，输出结构化 WARN（`event=KNOWLEDGE_RELEVANCE_CONFIG_INVALID`）。`MIN_SCORE` 非法时明确说明「阈值回退 0、阈值过滤未生效」，避免被当成无害 fallback。同一 `invalidConfig + 租户` 每进程只告警一次，避免按请求刷屏；配置修复/进程重启后恢复告警。
3. **启动期校验**：`buildGovernanceApp()` 启动即解析一次配置并输出 WARN（只告警、不阻断启动、不改变默认关闭）。
4. **审计来源元数据**：`runtime_audit_event.details.sources` 记录本次返回条目的 `chunkId/sourceRef/sourceVersion/contentDigest/score`（最多 50 条，不含正文/查询原文）。
5. **消费方终止性契约**：新增 `docs/contracts/d1-3-agent-refusal-termination.md`（v1.0），规定 REFUSED 后不得换参重试/编造、UI 必须展示 `dataComplete/limitations/refusal`、候选不得当证据。

## 2. 代码变更

| 文件 | 变更 |
|---|---|
| [`governance/src/knowledge/relevance-gate.ts`](../../governance/src/knowledge/relevance-gate.ts) | `KnowledgeRelevanceEcho.invalidConfig`；`warnInvalidKnowledgeRelevanceConfig` / `resetKnowledgeRelevanceConfigWarnings`；`evaluateKnowledgeEvidence` 回显 `invalidConfig` |
| [`governance/src/delivery/runtime-resolve.ts`](../../governance/src/delivery/runtime-resolve.ts) | 策略解析后输出 WARN；审计 `details.sources` 补来源元数据（响应/审计 `relevance` 直接复用同一对象） |
| [`governance/src/index.ts`](../../governance/src/index.ts) | `buildGovernanceApp()` 启动期配置校验告警 |
| [`governance/test/p1-d1-3-observability.test.mjs`](../../governance/test/p1-d1-3-observability.test.mjs) | 新增 6 个纯函数用例（回显/告警/去重/合法配置不告警/拒答元数据） |
| [`governance/test/p1-runtime-resolve.test.mjs`](../../governance/test/p1-runtime-resolve.test.mjs) | 在既有 D1-3 用例内追加响应/审计 `invalidConfig` 与 `details.sources` 断言（**不新增用例计数**） |

**未改变**：`enabled` 缺省 `false`、缺省阈值 `0`、租户白名单空、`policyVersion` 默认值、`applied` 判定、拒答 reason 集合、HTTP 语义（拒答仍为 200）。

## 3. 测试与证据（2026-12-01，Windows / Node 24.19.0）

```powershell
cd governance

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d1-3-relevance-gate.test.mjs
# tests 10 / pass 10 / fail 0

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d1-3-observability.test.mjs
# tests 6 / pass 6 / fail 0

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs
# tests 35 / pass 35 / fail 0（既有 35 用例，含新增 OBS 断言）

& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# exit 0（tsc = 0）

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/gw03-request-id.test.mjs
# tests 8 / pass 8 / fail 0（生产装配 smoke，验证启动期告警不阻断装配）
```

E2E 断言（`p1-runtime-resolve` 既有 D1-3 用例内）：

- 非法 `MIN_SCORE=bogus`：响应 `dataComplete=true`、`refusal=null`、`relevance.gate=off`、`threshold=0`、`invalidConfig=['MIN_SCORE_NOT_IN_0_1']`；
- 同一请求的 `runtime_audit_event.details.relevance.invalidConfig` 含 `MIN_SCORE_NOT_IN_0_1`、`threshold=0`、`policyVersion` 保留；
- 正常命中：审计 `details.sources` 条数 = 返回条目数，逐项含 `sourceRef/contentDigest/score`，且不含 `text`；`details.relevance.invalidConfig=[]`。

实际 WARN 日志（`p1-runtime-resolve` 执行时）：

```text
[knowledge-relevance-gate] {"event":"KNOWLEDGE_RELEVANCE_CONFIG_INVALID","level":"WARN","surface":"runtime-resolve","tenantId":"tenant-a","policyVersion":"d1-3-test-v1","invalidConfig":["MIN_SCORE_NOT_IN_0_1"],"impact":"relevance gate falls back to fail-safe (gate off or threshold 0); low-score evidence may be returned without threshold filtering, and refusals may be suppressed","hints":["KNOWLEDGE_RELEVANCE_MIN_SCORE is not a number in [0,1]; the threshold fell back to 0 and threshold filtering is NOT applied (fail-safe). Fix the env value or unset it."]}
```

真实性边界：单元/E2E 使用进程内策略注入与 Embedded Postgres + Mock RAGFlow；不是生产 RAGFlow/HTTP 端到端，也不是生产监控告警接线。

## 4. 运维使用方式

1. **日志告警**：对 `event=KNOWLEDGE_RELEVANCE_CONFIG_INVALID` 或 `[knowledge-relevance-gate]` 建告警；`invalidConfig` 含 `MIN_SCORE_NOT_IN_0_1` 时按高优先级处理（阈值过滤实际未生效）。
2. **审计查询**：`runtime_audit_event.details.relevance.invalidConfig` 非空即配置非法；可结合 `tenantId`、`policyVersion`、`recorded_at` 定位变更窗口。
3. **响应排查**：调用方可在 `relevance.invalidConfig` 直接看到配置问题；不要据此向最终用户展示技术细节（见消费方契约 §5.3）。
4. **去重说明**：同进程同 `invalidConfig + 租户` 只打一条 WARN；若需按请求计数，请用审计行（每次 Resolve 都落库）。

## 5. 未做 / 边界

- **未开启 gate**：生产 `.env.prod` 无 `KNOWLEDGE_RELEVANCE_*`；本卡未部署、未改生产 env、未改默认值。
- **未接监控面板/告警规则**：本卡只提供日志/审计字段；面板与规则接线仍 `NOT RUN`（评审包 §7.2/§7.5）。
- **Agent/UI 实现未做**：只交付契约文档；前端/Agent 实现与消费方测试 `NOT RUN`。
- **HTTP 端到端未跑**：沿用既有边界（`p1-http-runtime-resolve-shadow.md`）。
- **未跑全量 `npm test`/浏览器 UI**：本卡执行相关测试 + tsc + 生产装配 smoke。

## 6. 回滚

纯代码/文档变更，无 schema/数据迁移、无生产 env 变更。回滚 = 回退本卡提交；`relevance.invalidConfig` 为新增字段，旧消费方忽略即可；默认 gate off 不受影响。
