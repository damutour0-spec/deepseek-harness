# D1-3 生产就绪剩余：监控接线、告警规则、消费方拒答

- 状态：**代码 + 测试完成（仓库内）**；**生产未部署、gate 保持 `off`、`.env.prod` 未改**。
- 日期：2026-12-02（CST）
- 基线：`HEAD=1e2ee0c`（`feat/eaagp001-ontology-skill`）；本卡分支 `feat/d1-3-production-readiness`。
- 关联：
  - 前序可观测性：[`d1-3-observability.md`](d1-3-observability.md)（D1-3-OBS：`relevance.invalidConfig` 响应/审计回显 + 结构化 WARN）。
  - 生产评审包：[`d1-3-production-review-package.md`](d1-3-production-review-package.md) §7.2 指标、§7.5 门禁。
  - 消费方契约：[`docs/contracts/d1-3-agent-refusal-termination.md`](../contracts/d1-3-agent-refusal-termination.md) v1.0。
  - 策略与实现：[`p1-d1-3-relevance-refusal.md`](p1-d1-3-relevance-refusal.md)、[`relevance-gate.ts`](../../governance/src/knowledge/relevance-gate.ts)。

## 0. 结论

本卡补齐生产评审包 §7.5 中三项「仓库内可完成」的门禁：

| 门禁 | 本卡结果 | 说明 |
|---|---|---|
| 监控面板/告警上线（拒答率、top score、NO_EVIDENCE、Provider/ACL） | **代码/规则/导出器完成；生产面板与告警路由 NOT RUN** | 数据源为只读 `runtime_audit_event`；新增汇总/告警纯函数、Prometheus 文本导出与 CLI。 |
| 配置取值校验 + 告警（`MIN_SCORE` 非法） | **门禁脚本 + 告警规则完成** | `MIN_SCORE_NOT_IN_0_1` 为立即 critical；配置检查脚本非法即退出 1。 |
| Agent/UI 拒答终止性契约 | **消费方守卫 + 展示组件 + 契约测试完成；页面接线 NOT RUN** | REFUSED 后同参/换参重试、答案合成均被阻断；展示 `dataComplete/limitations/refusal`。 |

**仍然不能在本次完成的事项**（需要环境/授权，见 §5）：生产 `.env.prod` 开关、部署、真实流量面板/告警路由、HTTP 端到端、Runtime Resolve 页面接入、全量 `npm test`/浏览器 UI。

## 1. 监控接线

### 1.1 数据源与边界

固定数据源：`runtime_audit_event`（`action='knowledge.retrieve'` 且 `outcome='PERMIT'`；DENY/ERROR 行不计入 resolve 分母）。每行由 `runtime-resolve` 在 P10 写入，包含：

- `reason_code`、`data_complete`、`item_count`、`denied_count`、`tenant_id`、`asset_version_id`；
- `details.relevance`（`gate/applied/policyVersion/threshold/topScore/candidateCount/returnedCount/filteredCount/invalidConfig`）；
- `details.refusal`（`code/reason/policyVersion/threshold/score/candidateCount/returnedCount`）；
- `details.limitations`（`EVIDENCE_INSUFFICIENT` / `PROVIDER_DENIED` / `KNOWLEDGE_PROVIDER_UNAVAILABLE`）；
- `details.sources`（来源元数据，最多 50 条，不含正文）。

**不读取/不输出**：查询原文、chunk 正文、模型提示词、候选正文、候选人身份。汇总与指标只取元数据。

实现位置：

| 文件 | 作用 |
|---|---|
| [`governance/src/knowledge/relevance-observability.ts`](../../governance/src/knowledge/relevance-observability.ts) | 纯函数：审计行汇总、告警规则、Prometheus 文本渲染。 |
| [`governance/scripts/knowledge-relevance-metrics.mjs`](../../governance/scripts/knowledge-relevance-metrics.mjs) | 只读 CLI：查询审计 → 汇总/告警 → JSON 或 Prometheus；有 critical 时退出码 2。 |
| [`governance/scripts/check-knowledge-relevance-config.mjs`](../../governance/scripts/check-knowledge-relevance-config.mjs) | 启用前配置门禁：非法 `KNOWLEDGE_RELEVANCE_*` 退出 1（见 §2.2）。 |

### 1.2 指标定义

| 指标 | 定义 | Prometheus 名 | 用途 |
|---|---|---|---|
| 拒答率 | `reason_code='EVIDENCE_INSUFFICIENT'` 的行 / 同窗口 `outcome='PERMIT'` 的 `knowledge.retrieve` 行 | `eaagp_knowledge_refusal_ratio` | >30% 持续 15 分钟告警（初始值，需基线后调整）。按租户/原因拆分。 |
| 拒答数 | 同上分子 | `eaagp_knowledge_refusal_total{tenant_id,reason}` | 绝对量；用于与流量对照。 |
| `NO_EVIDENCE` 率 | `details.refusal.reason='NO_EVIDENCE'` 占全部 resolve | `eaagp_knowledge_refusal_total{reason="NO_EVIDENCE"}` | 突增通常意味着索引/Provider/ACL 问题。 |
| `BELOW_RELEVANCE_THRESHOLD` | 阈值拒答数 | `eaagp_knowledge_refusal_total{reason="BELOW_RELEVANCE_THRESHOLD"}` | 阈值过严/语言漂移的直接信号。 |
| `SCORE_UNAVAILABLE` | Provider 未给可用分数、fail-closed 拒答 | 同上 reason 标签 | **任意出现即 critical**（Provider 契约回归）。 |
| top score 分布 | `details.relevance.topScore` 的 p50/p90/p95、min/max | `eaagp_knowledge_top_score{quantile="0.5\|0.9\|0.95"}` | 分布整体下移 → 引擎/索引漂移或语言变化，用于重校准。 |
| 过滤比 | `filteredCount / candidateCount` | `eaagp_knowledge_filter_ratio` | 长期过高 → 阈值过严；过低 → 阈值失效。 |
| Provider ACL 拒绝 | `limitations` 含 `PROVIDER_DENIED` 的行 | `eaagp_knowledge_provider_denied_total` | 与拒答分开看；**不计入拒答率**。 |
| Provider 不可用 | `limitations` 含 `KNOWLEDGE_PROVIDER_UNAVAILABLE` 的行 | `eaagp_knowledge_provider_unavailable_total` | 与「没有相关知识」分开处理。 |
| 配置非法 | `details.relevance.invalidConfig` 非空的行 | `eaagp_knowledge_invalid_config_total{code}` | `MIN_SCORE_NOT_IN_0_1` / `ENABLED_NOT_BOOLEAN` / `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`；同时有 WARN 日志。 |
| 审计总量 | 窗口内审计行数 | `eaagp_knowledge_resolve_total` | 分母；也是「监控是否还有数据」的存活信号。 |

> 语义边界：`PROVIDER_DENIED` / `KNOWLEDGE_ACCESS_DENIED` / `KNOWLEDGE_PROVIDER_UNAVAILABLE` 都是**判定前/授权错误**，不是 `EVIDENCE_INSUFFICIENT`；不得计入拒答率。分母为 0 时比率输出 `0`、分位数输出 `NaN`，不伪造基线。

### 1.3 运行方式

只读查询（在 `governance/` 下；需要 `DATABASE_URL`）：

```powershell
# JSON：汇总 + 告警信号；退出码 0=无 critical / 2=有 critical / 1=参数或 DB 错误
& "C:\Program Files\nodejs\node.exe" --import tsx scripts/knowledge-relevance-metrics.mjs --format=json --since=2026-12-02T00:00:00Z

# Prometheus 文本：stdout 为指标；告警行写 stderr；同样以退出码 2 表示 critical
& "C:\Program Files\nodejs\node.exe" --import tsx scripts/knowledge-relevance-metrics.mjs --format=prometheus --since=2026-12-02T00:00:00Z

# 指定租户 + 上窗口 p50（用于分数漂移规则）
& "C:\Program Files\nodejs\node.exe" --import tsx scripts/knowledge-relevance-metrics.mjs --tenant=tenant-a --baseline-p50=0.55
```

当前 `deploy/docker-compose.yml` 没有 Prometheus/Grafana；**本卡不新增采集端点**。支持两种接线：

1. **cron/CI 定时拉取**：按退出码路由告警；`--format=prometheus` 输出可写到 node-exporter textfile 或日志采集。
2. **日志告警**：采集 `[knowledge-relevance-gate] event=KNOWLEDGE_RELEVANCE_CONFIG_INVALID`（启动/运行时 WARN）与上述 CLI 的 `[knowledge-relevance-alert]` 行。

### 1.4 测试覆盖

`governance/test/p1-d1-3-monitoring.test.mjs`（8 用例）：拒答率/原因拆分、top score 分位数、过滤比、按租户拆分、Provider 错误排除、`MIN_SCORE` 立即 critical、`SCORE_UNAVAILABLE` critical、样本数门槛、baseline 漂移、JSON 字符串 details、空窗口、Prometheus 文本不泄露来源/正文。

另外在 `p1-runtime-resolve.test.mjs` 的既有 D1-3 低相关拒答用例内追加断言：**真实审计行**（Embedded Postgres + mock RAGFlow）可直接进入汇总，得到拒答率 1、`BELOW_RELEVANCE_THRESHOLD=1`、`topScore.p50=0.236`、`invalidConfig=0`，且不触发错误告警。**不新增用例计数**（仍 35）。

## 2. 告警规则

### 2.1 规则表

规则实现：`evaluateKnowledgeRelevanceAlerts()`（纯函数，返回每条规则的 `fired/value/threshold`）。默认值见 `DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES`。

| code | 严重度 | 触发条件 | 初始动作 |
|---|---|---|---|
| `MIN_SCORE_INVALID` | **critical（立即）** | `byCode.MIN_SCORE_NOT_IN_0_1 > 0` | 阈值回退 0、过滤失效（fail-open）；立即修 env/回滚，**不得**继续启用。 |
| `CONFIG_INVALID` | warning | 其他 `invalidConfig` 计数 > 0 | 修配置；确认 gate 已 fail-safe 关闭。 |
| `SCORE_UNAVAILABLE` | **critical（立即）** | `byReason.SCORE_UNAVAILABLE > 0` | Provider 未返回可用分数；按契约回归处理，保留 fail-closed。 |
| `REFUSAL_RATE_HIGH` | warning | `resolve >= minSamples` 且 `refusalRate > 0.30` | 按租户/资产/原因拆分；对比校准基线；确认是否语言/索引漂移。 |
| `PROVIDER_DENIED_RATE_HIGH` | warning | `resolve >= minSamples` 且 `providerDenied/resolve > 0.10` | 查 Provider ACL/Grant；不要当「证据不足」。 |
| `TOP_SCORE_P50_DROP` | warning | 提供 `--baseline-p50`、`samples >= minSamples` 且 `p50 <= baseline - 0.10` | 引擎/索引漂移或查询语言变化；触发重校准评审。 |

- `minSamples` 默认 **20**，仅约束统计类规则；配置类与 `SCORE_UNAVAILABLE` 不受样本数限制。
- `≥20` 是首日 canary 的保守初始值；有真实基线后由 ops 调整并在变更单记录。
- CLI 的 critical → 退出码 2；warning 只输出，不改变退出码（避免告警疲劳）。需要 warning 也阻断时，由 cron 解析 JSON 的 `alerts[].fired`。

### 2.2 `MIN_SCORE` 非法告警门禁

启用/每日巡检前执行（只读、不写 env、不启 gate）：

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx scripts/check-knowledge-relevance-config.mjs --tenant=tenant-a
# 合法：exit 0，invalidConfig=[]
# 非法：exit 1，invalidConfig=['MIN_SCORE_NOT_IN_0_1']（stderr 明确提示）
```

门禁语义（与 `resolveKnowledgeRelevancePolicy()` 一致）：

- `KNOWLEDGE_RELEVANCE_MIN_SCORE` 不是 `[0,1]` 数字 → `MIN_SCORE_NOT_IN_0_1`，阈值回退 `0`、`thresholdSource=none`、`applied=false`；**资产阈值不再兜底**；
- `KNOWLEDGE_RELEVANCE_GATE_ENABLED` 非 `true/false` → `ENABLED_NOT_BOOLEAN`，gate fail-safe 关闭；
- 资产 `retrieval.scoreThreshold` 非 `[0,1]` → `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`，资产阈值被忽略；
- 任何 `invalidConfig` 非空 → 退出 1；脚本不修改配置、不启动/停止服务。

本卡实测：合法配置 `exit 0`；`MIN_SCORE=bogus` 时 `exit 1`、`invalidConfig=['MIN_SCORE_NOT_IN_0_1']`。

### 2.3 值班动作（与评审包 §7.2 对齐）

1. 先看 `eaagp_knowledge_invalid_config_total` / WARN：配置问题优先修复，不要先调阈值。
2. 再看 `refusal_ratio` 的按原因拆分：`NO_EVIDENCE` 突增查索引/Provider/ACL；`BELOW_RELEVANCE_THRESHOLD` 突增查语言/阈值/语料。
3. `SCORE_UNAVAILABLE` 任意出现 → Provider 契约回归，保留 fail-closed 并回滚/修复。
4. `PROVIDER_DENIED` 单独看 ACL/Grant，不计入拒答率。
5. 任何面板/查询都不得展示查询原文、chunk 正文或候选来源给最终用户。

## 3. Agent/UI 拒答终止性

### 3.1 消费方守卫

实现：[`console/src/lib/runtimeRefusal.ts`](../../console/src/lib/runtimeRefusal.ts)

- `classifyRuntimeResolveResponse()`：按契约 §2 三条件判定 `REFUSED`，并与 `PROVIDER_DENIED` / `PROVIDER_UNAVAILABLE` / `INCOMPLETE` / `ANSWERED` / `INVALID` 分开；
- `createRuntimeResolveSession()`：
  - REFUSED 后 `resolve()` 一律抛 `REFUSAL_TERMINAL`，**同参、换参、换资产、改 topK 都不行**；
  - `synthesizeAnswer()` 在 REFUSED 后抛错（禁止用记忆/上下文/候选 metadata 补全）；
  - `retryOriginal()` 在 REFUSED 后也拒绝（即使调用方把它当 5xx 重试）；
  - 只有 `startNewTurn()`（由**用户显式**发起新一轮）才清除终态；
  - `invalidConfig` 只写 `logger.warn`（`tenantVisible:false`），不进入展示模型；
- `isRetryableRuntimeResolveError()`：仅判定前 `5xx` 可重试；4xx/拒答不自动重试；
- `refusalTelemetryOf()`：只含状态/原因/策略/阈值/得分/auditId/decisionId，不含查询、正文、来源。

### 3.2 UI 展示

实现：[`console/src/components/runtime/KnowledgeRefusalNotice.tsx`](../../console/src/components/runtime/KnowledgeRefusalNotice.tsx)

- 独立 `data-state`（`REFUSED` / `PROVIDER_DENIED` / `PROVIDER_UNAVAILABLE` / `INCOMPLETE`）；
- 展示 `dataComplete=false`、`limitations`、`refusal.code/reason`、`policyVersion`、`threshold`、`topScore`、`candidateCount`、`auditId/decisionId`；
- 不展示候选来源/正文、不展示 `invalidConfig`、不提供自动重试按钮；提示用户补充限定条件或换问法后**手动**重新提问。

### 3.3 契约测试

`console/src/lib/runtimeRefusal.test.ts`（8 用例）：

- 三条件判定；`PROVIDER_DENIED` / `PROVIDER_UNAVAILABLE` 不被误判为证据不足；
- REFUSED 后同参/换参/改 topK 均被阻断，transport 只调用 1 次；答案合成被阻断；
- `startNewTurn()` 后允许显式新问题；
- 展示模型包含 `dataComplete/limitations/refusal`，不含候选/`invalidConfig`；
- `invalidConfig` 只进 `logger.warn`；
- 遥测不含查询/正文/来源；仅 5xx 可重试。

`console/src/components/runtime/KnowledgeRefusalNotice.test.tsx`（3 用例）：展示字段、无自动重试按钮、无候选来源/`invalidConfig`、Provider 拒绝/不可用分开、ANSWERED 不渲染。

### 3.4 边界

- 本卡没有修改生产 gate、阈值、租户白名单或 `.env.prod`。
- Console 当前没有 Runtime Resolve 页面；组件与守卫是**可复用的消费方实现**，页面/Agent 运行时接线 **NOT RUN**（见 §5）。接入时必须使用本模块，不得另写一套判定。

## 4. 测试证据

环境：Windows / Node **v24.19.0**；`governance/` 与 `console/` 各自依赖已安装。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test test/p1-d1-3-relevance-gate.test.mjs` | **tests 10 / pass 10 / fail 0** |
| `node --import tsx --test test/p1-d1-3-observability.test.mjs` | **tests 6 / pass 6 / fail 0** |
| `node --import tsx --test test/p1-d1-3-monitoring.test.mjs` | **tests 8 / pass 8 / fail 0**（本卡新增） |
| `node --import tsx --test test/p1-runtime-resolve.test.mjs` | **tests 35 / pass 35 / fail 0**（既有用例内追加监控断言，计数不变） |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0** |
| `node scripts/check-knowledge-relevance-config.mjs --tenant=tenant-a` | 合法 **exit 0**；`MIN_SCORE=bogus` **exit 1**（手工 smoke） |
| `node --import tsx scripts/knowledge-relevance-metrics.mjs`（无 `DATABASE_URL`） | **exit 1**，错误信息明确（手工 smoke；未连生产库） |
| `console: node node_modules/vitest/vitest.mjs run src/lib/runtimeRefusal.test.ts src/components/runtime/KnowledgeRefusalNotice.test.tsx` | **2 files / 11 tests / 11 pass**（本卡新增） |

测试真实性边界：governance 用 **Embedded Postgres + 进程内 mock RAGFlow**；Console 用 **jsdom + Testing Library + 注入 transport**。不是生产 RAGFlow/生产 HTTP/真实 Agent 运行时。

## 5. 未覆盖 / NOT RUN

| 项 | 状态 | 原因/下一步 |
|---|---|---|
| 生产监控面板（Grafana/日志平台）与告警路由 | **NOT RUN** | 本次禁止部署/改 env；CLI 与规则已就绪，需 ops 在验收/生产环境接 cron/面板 |
| 真实流量基线（p50/拒答率） | **NOT RUN** | 需要启用窗口与真实租户流量；先用 §2.1 初始阈值，canary 后调整 |
| `MIN_SCORE` 非法在生产 `.env.prod` 的实测告警 | **NOT RUN** | 禁止改生产 env；仅在进程内以 `MIN_SCORE=bogus` smoke |
| Console/Agent 页面接入 `KnowledgeRefusalNotice` | **NOT RUN** | 当前无 Runtime Resolve 页面；组件/守卫已有测试 |
| HTTP 端到端 refusal（真实 Session + resolve） | **NOT RUN** | 沿用 `p1-http-runtime-resolve-shadow.md` 边界 |
| 全量 `npm test` / 浏览器 UI | **NOT RUN** | 本卡只跑 D1-3 相关测试 + tsc + console 目标测试 |
| 生产部署 / `.env.prod` / gate 开启 | **禁止** | 本卡明确不执行 |

## 6. 回滚

纯代码/测试/文档新增，无 schema、无 migration、无生产 env 变更：

- 回退本卡提交即可；新增模块无运行时副作用（`relevance-observability.ts` 只在被脚本调用时执行）。
- 不涉及 gate 默认值、阈值、租户白名单；回滚不影响 D1-3-OBS 既有行为。
- Console 新增文件为可选组件/守卫；回滚不改变现有页面。
- 回滚后复跑 §4 的 gate/observability/tsc 命令确认基线。

## 7. 变更文件

| 文件 | 变更 |
|---|---|
| `governance/src/knowledge/relevance-observability.ts` | 新增：审计汇总、告警规则、Prometheus 指标渲染 |
| `governance/scripts/knowledge-relevance-metrics.mjs` | 新增：只读指标/告警 CLI |
| `governance/scripts/check-knowledge-relevance-config.mjs` | 新增：`MIN_SCORE` 等配置门禁 |
| `governance/test/p1-d1-3-monitoring.test.mjs` | 新增：8 个监控/告警用例 |
| `governance/test/p1-runtime-resolve.test.mjs` | 既有 D1-3 用例内追加真实审计 → 汇总断言（不新增用例计数） |
| `console/src/lib/runtimeRefusal.ts` | 新增：消费方分类/终止守卫/展示模型/遥测 |
| `console/src/lib/runtimeRefusal.test.ts` | 新增：8 个契约测试 |
| `console/src/components/runtime/KnowledgeRefusalNotice.tsx` | 新增：拒答/无权限/不可用展示组件 |
| `console/src/components/runtime/KnowledgeRefusalNotice.test.tsx` | 新增：3 个渲染测试 |
| `docs/contracts/d1-3-agent-refusal-termination.md` | 状态更新：消费方实现/测试位置（不改契约语义） |
| `docs/ops/README.md` | 登记本卡 |
| `docs/ops/d1-3-production-readiness.md` | 本文 |
