# D1-3 生产策略评审包 QA/SEC 预审（独立复核）

> 对象：[d1-3-production-review-package.md](d1-3-production-review-package.md)（D1-3 最低相关性阈值 + `EVIDENCE_INSUFFICIENT` 拒答的生产启用评审输入）
>
> 结论（初版，2026-12-01 上午）：**NEEDS WORK** —— 评审包的**事实与结论经独立复算成立**，但存在 4 项 P2 文档/口径缺陷（其中 2 项会让 Human 对「fail-safe 行为」和「配置观测」产生错误理解），修正后即可进入 Human 评审。**生产未启用、本次未改生产、未改代码、未改契约。**
>
> 复核基线：`c274b52`（开始复核时的 HEAD）。复核期间并行提交 `54fb132`（`feat(p1-d3): tenant-level config override`）落地，**未触及** `relevance-gate.ts` / `runtime-resolve.ts`，D1-3 测试在 `bca7719` 上复跑仍为 10/10、35/35（§3.2 注）。
> 工作区另有大量与本任务无关的既有改动/`.bak`，未触碰。
>
> 复核日期：2026-12-01（CST）｜角色：EAAGP 执行 Agent（T3，独立 QA/SEC 预审）｜权限：只读 + 本机测试
>
> **修正状态（2026-12-01，T3 执行 Agent）：D1–D10 已全部修正并复核 → READY FOR HUMAN REVIEW；生产启用仍暂不批准。** 逐项关闭与复核结果见本文 §8；被修文档的修订记录见 [d1-3-production-review-package.md](d1-3-production-review-package.md) §9。本次修正**只改文档**，未改代码/测试/契约/生产。
>
> **后续状态（2026-12-01，D1-3-OBS）**：本文 D2 指出的「配置观测」缺口已关闭——`relevance.invalidConfig` 随响应/审计回显，非法配置输出结构化 WARN 日志；见 [d1-3-observability.md](d1-3-observability.md)。本文 D2 等结论保留为**复核时事实**，不回写历史。
>
> 边界：未修改 `.env.prod`、未开启 `KNOWLEDGE_RELEVANCE_*`、未改 gate 代码默认值、未改数据库、未重启生产容器。

## 0. 结论摘要（给评审人）

1. **六项前置覆盖完整**：a→§2、b→§3、c→§4、d→§5、e→§6、f→§7，每项都有状态标注；`c`（Agent 终止性/UI）与 `f`（监控接线、配置级演练）为 **PARTIAL**，但评审包已明确披露并写入 §7.5 门禁，不构成「假装完成」。
2. **扩展校准可独立复算**：从原始证据（29 查询 × 5 模式 = 145 条）重算，误拒答率 `22.2%`（4/18）、Evidence Recall `81.0%`（17/21）、无关 `6/6` 拒答、边界 `0/5`、`enforce-asset-0.35` 与 `enforce-0.35` **29 行逐项一致**——与文档 §2.3/§2.4 每一个数字吻合（§2.2）。
3. **「`0.35` 不能作为全局默认」的结论成立**，且**不依赖 0.30/0.35/0.40 的采样网格**：可回答最低 `0.22731` < 无关最高 `0.33031`，分离区间为空，任何单一阈值都不可能同时「不误拒可回答」与「不放过无关」；即便只做中文（排除英文），可行区间也只有 `(0.3303, 0.3334]`，宽度 `0.0031`（§2.3）。该结论的**方向**是稳的，但**精度**受小样本限制（§2.5）。
4. **代码/测试/配置一致**：`p1-d1-3-relevance-gate` 10/10、`p1-runtime-resolve` 35/35 本机复跑通过，`tsc --noEmit` 通过（评审包记为 NOT RUN，本次补跑 PASS）；gate 默认关闭（`enabled=false`、阈值 `0`、租户白名单空）；生产只读核对确认 **gate off，且除校准窗口外从未 enforce 过**（全库仅 4 条 `applied=true` 审计行，全部落在 2026-11-30 校准窗口的 1.7 秒内）（§3.3）。
5. **必须修正**（P2，全部为文档/口径，修正不涉及生产）：①基线提交误标为 `992e64d`；②`invalidConfig` 声称「会出现在 `relevance.invalidConfig`」但实现不暴露、审计不落库、无监控指标；③非法 `MIN_SCORE` 的回退语义写错（实际回退 `0`，**不会**回退资产阈值 → 一个笔误就静默关闭阈值过滤）；④§6.1 把「ACL 全拒绝」并入 `NO_EVIDENCE`，与 §5.1 和代码冲突（§5）。
6. 生产状态：容器 env 无 `KNOWLEDGE_RELEVANCE_*`（0 个）、`.env.prod`（`sha256=044eb636…`）无任何 `KNOWLEDGE_*` 键、部署包含 gate 代码但默认 `enabled=false`；`runtime_audit_event` 中 `reason_code=EVIDENCE_INSUFFICIENT` **全库仅 1 条**，来自 2026-11-30 13:19 CST 的校准窗口（§3.3）。**当前生产 = gate off，符合「暂不批准生产启用」的决策。**

---

## 1. 六项前置覆盖 checklist

判定口径：**PASS** = 覆盖且证据自洽；**PARTIAL** = 覆盖且如实披露未完成项；**FAIL** = 缺失或与实现冲突。

| # | Human 六项前置 | 文档章节 | 覆盖判定 | 依据（本预审复核） | 缺口 / 备注 |
|---|---|---|---|---|---|
| a | 扩展测试集 | §2 | **PASS（执行完成）** | 29 查询 × 5 模式 = 145 条；证据日志指纹已在治理面核对一致（§2.1） | 样本量小（§2.5）；ground truth 仅文档级 |
| b | 配置权威 | §3 | **PARTIAL（P2 语义偏差）** | 三层矩阵、优先级、fail-safe、`policyVersion` bump 规则齐全，且作用域粒度（只有租户级 + 资产声明，无资产白名单）如实披露 | §3.2 两处与代码不符（§5 D1/D2） |
| c | refusal 终止性契约 | §4 | **PARTIAL（如实披露）** | 触发条件、6 条 MUST、状态机、UI 展示要求完整；§4.5 明确「Agent/UI NOT RUN」 | 消费方未实现、无消费方契约测试 → 已在 §7.5 门禁 |
| d | ACL / 元数据范围 | §5 | **PASS** | 数据流顺序与代码一致；`refusal.candidates` 字段白名单与接口定义一致；`MAX_ECHO_CANDIDATES=50` 一致 | 残余风险（文件名/分数/chunkId 可推断）已列 §5.4 |
| e | `NO_EVIDENCE` gate off 契约 | §6 | **PARTIAL（P2 措辞冲突）** | 单测 + 集成分支 + 真实 Provider（France 查询五模式均 `NO_EVIDENCE`）三重证据 | §6.1 括号内把「ACL 全过滤」并入 `NO_EVIDENCE`，与 §5.1/代码冲突（§5 D4） |
| f | 租户/资产范围、监控、回滚 | §7 | **PARTIAL（如实披露）** | 范围建议（仅 `tenant-a` + 该资产 + 中文优先、禁 `*`）、监控指标定义、回滚方案（纯配置、无迁移、RTO 5–10min）、演练状态、§7.5 九项门禁 | 监控仅设计未接线；配置级演练 NOT RUN（Human 未批准改生产 env，属正确克制） |

**覆盖性判断**：六项**全部有独立章节 + 明确状态 + 证据路径**，没有把未做的工作写成已完成（§8 的 NOT RUN 表与正文一致）。这一项本身**通过**；扣分只在 b/e 的语义精度（P2）与 c/f 的实现缺口（已披露、已被门禁拦住）。

---

## 2. 扩展校准数据的独立复算

### 2.1 复算方法与证据链

| 项 | 本预审做法 | 结果 |
|---|---|---|
| 原始证据 | 读取 `.tmp/d1-3-review-20261130/extended-eval.jsonl`（与本机产物同源），**不信任**其内嵌 `summary` 行，逐条 query 重算 | 145 条 query + 5 条 summary + 5 条 mode.policy + 1 条 done = 156 行 |
| 治理面证据指纹 | 只读 `sha256sum` / `ls -l` 核对 `/opt/eaagp/evidence/d1-3/extended-20261130/extended-eval.log` | **221,655 bytes**、`sha256=54e9e875482a543059664c499e6f89a02fdc36641a5bb5a02f497b01dc00f279`、`query=145`、`summary=5` —— 与文档 §2.1 **完全一致** |
| 本机副本差异 | 本机 `extended-eval.jsonl` 为 `221,662 bytes` / `sha256=7ce39d32…` | 与治理面日志**差 7 字节**（非同一字节流）。见 §5 D9：评审人若无治理面访问权限，无法用仓库内副本复核该 sha |
| 检索口径 | 每条 query 的 `topScore` 在 5 种模式下**完全相同**（阈值不改变分数） | 与文档 §2.4「同一批 Provider 结果」的表述一致 |
| 复算脚本 | `.tmp/d1-3-review-20261130/qa-recompute.mjs`、`qa-threshold-sweep.mjs`（本预审新写，未入库） | 输出见 §2.2/§2.3 |

### 2.2 与文档逐项比对

| 指标 | 文档 §2.4 | 本预审复算 | 判定 |
|---|---|---|---|
| `off`：可回答拒答 / FRR | 0/18 / 0.0% | 0/18 / 0.0% | ✅ |
| `off`：Evidence Recall（文档级） | 100.0% | 21/21 = 100.0% | ✅ |
| `off`：无关拒答 | 1/6（France `NO_EVIDENCE`） | 1/6（`NO_EVIDENCE`） | ✅ |
| `enforce-0.30`：拒答 / FRR | 3/18 / 16.7% | 3/18 / 16.7% | ✅ |
| `enforce-0.30`：Evidence Recall | 85.7% | 18/21 = 85.7% | ✅ |
| `enforce-0.30`：无关拒答 | 5/6（`price` 被回答） | 5/6（`price` 回答 6 条） | ✅ |
| `enforce-0.35`：拒答 / FRR | 4/18 / 22.2% | 4/18 / 22.2% | ✅ |
| `enforce-0.35`：Evidence Recall | 81.0% | 17/21 = 81.0% | ✅ |
| `enforce-0.35`：无关拒答 | 6/6 | 6/6（5 条阈值 + 1 条 `NO_EVIDENCE`） | ✅ |
| `enforce-0.40`：拒答 / FRR | 7/18 / 38.9% | 7/18 / 38.9% | ✅ |
| `enforce-0.40`：Evidence Recall | 57.1% | 12/21 = 57.1% | ✅ |
| `enforce-0.40`：边界拒答 | 1/5 | 1/5（`bd-confidentiality`） | ✅ |
| `enforce-asset-0.35` ≡ `enforce-0.35` | 「逐项一致」 | 29 行逐项一致（refused/reason/topScore/returnedCount/expectedHit 全同），**0 行差异** | ✅ |
| 可回答 top 分数分布 | min 0.2273 / p50 0.4163 / max 0.5866 | min 0.227308 / p50 0.41632 / max 0.58660 | ✅ |
| 无关 top 分布 | min 0.2167 / p50 0.2760 / max 0.3303 | 同（1 条无候选，不计入） | ✅ |
| §2.3 逐行 `ok(n)` / `REFUSED` | 见文档表 | 29 条 × 4 模式逐一核对，无一处不符 | ✅ |
| 类别小计（0.35） | 中文 0/10、同义 1/3、英文 3/3、跨文档 0/2 | 同 | ✅ |

> 结论：评审包的校准表、汇总表、类别表与分数分布**没有算术或口径错误**；`Evidence Recall` 按「跨文档样本逐文档计分」的承诺执行（总分母 21 = 16 个单文档样本 + 2 + 3）。

### 2.3 阈值可分性：「`0.35` 不能全局默认」是否成立

**形式化**：设阈值 `t`，单条查询「不被拒答」当且仅当 `top ≥ t`（分数与 `t` 无关）。则

- 要「无关 6/6 全拒」→ 必须 `t > 0.33031`（`镜筒1的销售价格` 的上界）；
- 要「18 条可回答 0 误拒」→ 必须 `t ≤ 0.22731`（英文 `en-packaging-owner` 的下界）。

两者不可能同时成立 → **无单一阈值可分离**。这与实际采样 `0.30/0.35/0.40` 无关，是数据本身的性质，所以「`0.35` 不能作为全局默认」**成立**，且不可通过更细的阈值扫描化解。

**最优单阈值（本预审补充，文档未给）**：若强行只取一个阈值并接受「英文全拒」，

| 阈值区间 | 可回答拒答 | FRR | 无关拒答 | 边界拒答 |
|---|---|---|---|---|
| `t ≤ 0.3303060`（如 `0.30`） | 3/18 | 16.7% | **5/6**（`price` 被回答） | 0/5 |
| `(0.3303060, 0.3333998]` | **3/18** | **16.7%** | **6/6** | 0/5 |
| `(0.3333998, 0.3629]`（含文档的 `0.35`） | 4/18 | 22.2% | 6/6 | 0/5 |
| `> 0.40` | ≥7/18 | ≥38.9% | 6/6 | ≥1/5 |

即：**样本内的最优单阈值是 `0.3334`（区间宽 `0.0031`），比文档的 `0.35` 少 1 条误拒答**；而它距离无关上界只有 `0.0031`，任何 embedding/索引/问法漂移都会把它推过界。这条更强化了「别把 `0.35` 当全局默认」，也说明**继续在阈值上做文章已到极限**——需要阈值之外的证据判定（答案覆盖度/引用句校验），与文档 §8 第 3 条一致。

同时，文档 §0/§2.5 的两个关键判断都被证实：

- 「`0.30` 会把同领域伪相关问题当有证据回答」：`price` 在 `0.30` 下返回 6 条 → ✅；
- 「高相似度 ≠ 可回答」：`bd-barrel-material` top `0.4612`（> `0.40`）仍不可答 → ✅，这是「阈值门不能承诺事实正确」的最强单例。

### 2.4 结论判定

| 文档结论 | 判定 | 说明 |
|---|---|---|
| 「`0.35` 对可回答的误拒答率 22.2%（3 英文 + 1 中文同义）」 | **成立** | 复算一致；英文 3/3、`syn-spacer1` `0.3334` 被拒 |
| 「无关 6/6 拒答」 | **成立（但脆弱）** | 其中 1 条是 `NO_EVIDENCE`，真正的阈值判别只有 5 条；上界由**单个**样本（`price 0.33031`）决定 |
| 「`0.35` 不能作为全局默认」 | **成立** | 分离区间为空，且与采样网格无关（§2.3） |
| 「生产可限定租户 + 资产 + 中文问法后 canary」 | **条件成立** | 中文直问 0/10 误拒、无关 6/6；但同义问法余量仅 `0.0031`，需按 §7.2 观测 |
| 「`0.40` 更差」 | **成立** | FRR 38.9%、Recall 57.1% |

### 2.5 样本不足与必须补项

| 缺口 | 影响 | 建议补充 |
|---|---|---|
| 无关样本 n=6，其中 1 条无候选；**同领域伪相关只有 2 条**（`price`、`supplier`），上界完全由 `price` 一条决定 | 「0.35 对无关 6/6 全拒」的置信度低：多一条 `0.36+` 的伪相关问题就会翻盘 | 构造 ≥20 条**同领域伪相关**（提到实体但问资产未覆盖的属性：价格/供应商/交期/材质/认证），作为阈值决策的主判据 |
| 英文仅 3 条，全部误拒 | `3/3` 的 95% 精确下界仅约 `29%`（Clopper–Pearson），方向可信、**比例不可当点估计** | 每语言 ≥20 条可回答问题（zh/en/ja），或明确在契约层声明「不支持跨语言问法」 |
| 单次执行、无重复 | 无方差估计；恰好跨阈值（`0.3334`、`0.3303`）的样本无法判断稳定性 | 同一批查询重复 ≥3 次，报告分数抖动；跨引擎版本重跑 |
| Ground truth 仅文档级 | Recall 只回答「文档是否出现」，不回答「答案是否在返回 chunk 内」 | 抽 10–20 条做 chunk/句级标注，或引入答案覆盖度校验（也回应 §8 第 3 条） |
| 单一资产/单引擎版本（`ds-8201d59d73d7`） | 不能外推到其他资产、其他 embedding | 换引擎/重建索引后必须重校准（文档 §2.7 已声明） |
| 阈值网格 `0.30/0.35/0.40` 过粗 | 掩盖了「最优单阈值 0.3334」这一事实 | 若仍按阈值决策，改为按分数分位（如 p1/p5）扫描并给出 ROC 型曲线 |

> 补充（方法论，非缺陷）：RAGFlow 的相似度是**逐查询**的余弦量，跨查询比较绝对分数本身是脆弱的（这正是余量只有 `0.0031` 的原因）。评审应把它当作「相对排序 + 分数分布」问题，而不是「绝对分数门槛」问题。

---

## 3. 代码 / 测试 / 配置对应

### 3.1 文档断言 ↔ 代码逐条核对

| 文档断言 | 代码位置 | 判定 |
|---|---|---|
| 默认 `enabled=false`、阈值 `0`、租户空、`policyVersion=d1-3-relevance-gate-v1` | [relevance-gate.ts](../../governance/src/knowledge/relevance-gate.ts) L153-157、L160-161、L176-178、L36 | ✅ |
| 仅 `ENABLED === 'true'` 才开（**实际为「trim + 转小写后等于 true」**） | L153 | ⚠️ 文档写「严格等于」，代码大小写不敏感（D6） |
| 阈值来源 env > asset > `0`；env 显式 `0` 关闭阈值过滤但保留 `NO_EVIDENCE` | L158-174、L178、L269-306 | ✅ |
| 非法 `MIN_SCORE`「回退资产/0」 | L162-174：非空但非法时**只**置 `0`/`none`，**不**回退资产 | ❌ **与代码不符**（D1） |
| 非法配置「会出现在 `relevance.invalidConfig`」 | `invalidConfig` 仅在 `KnowledgeRelevancePolicy`（L59、L190）；`KnowledgeRelevanceEcho`（L84-96）**无该字段**；[runtime-resolve.ts](../../governance/src/delivery/runtime-resolve.ts) 响应与审计 L982-994 也不落 | ❌ **与实现不符**（D2） |
| 判定顺序：0 候选 → `NO_EVIDENCE`（先于 gate 开关）→ 未生效原样返回 → 无分 fail-closed → 阈值过滤 | L257-306（`items.length === 0` 在 `!policy.applied` **之前**） | ✅ |
| `providerDeniedAll` 不得改写为 `EVIDENCE_INSUFFICIENT` | runtime-resolve L542-553（`refusal = providerDeniedAll ? null : evidence.refusal`，`limitations=['PROVIDER_DENIED']`） | ✅（但文档 §6.1 措辞冲突，见 D4） |
| 拒答候选白名单仅 `chunkId/sourceRef/sourceVersion/contentDigest/score` | relevance-gate L199-205、L70-82 | ✅ |
| 最多 50 条 | L114 `MAX_ECHO_CANDIDATES = 50` | ✅ |
| `contextHash` 含 `refusal`（code/reason/policyVersion/threshold/score） | runtime-resolve L945-962 | ✅ |
| 先审计后返回，审计失败 503 | L964-1000 | ✅ |
| HTTP 路由直接返回结果对象、拒答不是错误 | L1047-1063 | ✅ |
| 跨租户拒绝 | L409-414 | ✅ |
| 部署包内 gate 语义与源码一致（`let enabled = false`、`items.length === 0` 在 `policy.applied` 之前） | 生产容器 `dist/knowledge/relevance-gate.js`（只读 grep） | ✅ |

> 注（复核期间变更）：`54fb132` 新增 ADR-0022 的 `tenant_config` 覆盖层（`governance/src/config/tenant-config.ts`，migration v64），当前**只有** `market.subscription.required` 一个键（`TENANT_CONFIG_SPECS`），**不含** `KNOWLEDGE_RELEVANCE_*`，也未改 `relevance-gate.ts`/`runtime-resolve.ts`。因此 §3「配置权威矩阵」对 D1-3 仍然成立；但若后续把 gate 迁到该层（DB 可改），矩阵需扩展为「tenant > global > default」并补 DB 只读核对（见 §5 D10）。

### 3.2 测试复跑（本机，Node 24.19.0；`c274b52` 与 `bca7719` 两次）

| 命令 | 结果 | 文档记录 | 判定 |
|---|---|---|---|
| `node --import tsx --test test/p1-d1-3-relevance-gate.test.mjs` | **tests 10 / pass 10 / fail 0** | 10/10 | ✅ 一致 |
| `node --import tsx --test test/p1-runtime-resolve.test.mjs` | **tests 35 / pass 35 / fail 0** | 35/35 | ✅ 一致 |
| `tsc --noEmit`（`governance`） | **exit 0** | §2.6 记为 **NOT RUN** | ✅ 本次补跑通过（可更新文档） |

> 注：上述两个测试文件在并行提交 `54fb132`（tenant-config）之后于 `bca7719` 复跑，结果仍为 **10/10** 与 **35/35**；`relevance-gate.ts`、`runtime-resolve.ts` 未被该提交修改。

D1-3 断言的覆盖与「前置 c/e」的对应关系可核对：`无证据 → NO_EVIDENCE（门关闭也拒答）`、`无分数 fail-closed`、`阈值边界 >=`、`租户白名单`、`默认关闭`、`低相关拒答不含正文`、`审计记录策略版本` 均有独立用例。

### 3.3 默认关闭与生产状态（治理面只读核对，2026-12-01 11:47–11:52 CST）

> 全部为只读命令（`docker inspect`、`docker exec … env`、`grep`、`sha256sum`、`psql -tAc select`），未改 env、未重启、未写库。

| 检查 | 结果 | 判定 |
|---|---|---|
| 容器状态/镜像 | `deploy-governance-1` Up，`image=sha256:1e01f243…279490`，`started=2026-12-01T01:45:32Z` | 运行中 |
| 容器 env 的 `KNOWLEDGE_RELEVANCE_*` 键数 | **0** | ✅ gate off |
| `/opt/eaagp/deploy/.env.prod` | `2869 bytes`，`sha256=044eb6363c05…54e2d2`（与校准文档记录的关窗后基线 `044eb636…` **同一值**） | ✅ 未被改动 |
| `.env.prod` 中 `KNOWLEDGE_*` 键数 | **0**（连 `KNOWLEDGE_` 前缀都为 0） | ✅ |
| 部署包是否含 gate 代码 | `dist/knowledge/relevance-gate.js`、`dist/delivery/runtime-resolve.js` 均含 `EVIDENCE_INSUFFICIENT` | ✅ 代码已在生产，仅开关关闭 |
| 部署包 gate 默认 | `let enabled = false`、`applied = enabled && tenantMatched && threshold > 0` | ✅ 与源码一致 |
| 签名资产 | `knowledge.mfg-quality@1.0.0`：`retrieval.topK=8`、`retrieval.scoreThreshold=0.35`、`PUBLISHED`、`content_digest=sha256:c9f343cb4ed22…d39b61` | ✅ 与文档 §2.1 一致 |
| Knowledge build 范围 | `knowledge_index_build` 全表**仅 1 行**：`kib.24a4b086-8128-45da-ab2e-fc59588d75e5` / `tenant-a` / `knowledge.mfg-quality` / `PUBLISHED` | ✅ 佐证 §3.1「现状只有该资产」 |
| `runtime_audit_event` 中 `reason_code=EVIDENCE_INSUFFICIENT` | **全库仅 1 条**：`2026-11-30 05:19:13.183Z`（=13:19:13 CST），`BELOW_RELEVANCE_THRESHOLD`、`threshold=0.35`、`source=env`、`gate=enforce`、`data_complete=false`、`item_count=0` | ✅ 且**只**来自校准窗口 |
| `details.relevance.applied=true` 的行 | 4 条，全部在 `2026-11-30 05:19:11.506Z – 05:19:13.183Z`（校准的 3 答 + 1 拒） | ✅ 除校准窗口外从未 enforce |
| 校准窗口之后的 resolve 审计 | 3 条，拒答 0、`item_count=0` 0 条 | ✅ 关窗后回到 gate off |
| `knowledge.retrieve` 审计总量/时间范围 | 20 条，`2026-11-30 01:45:01Z – 06:04:22Z` | 之后无 resolve 流量（生产未再调用） |
| 扩展集是否写库 | 扩展集执行于 **2026-11-30 20:04 CST（=12:04Z）**，而审计表最后一行是 `06:04:22Z` | ✅ 证实「扩展集未写审计/未写库」 |

---

## 4. SEC 专项

| 关注点 | 结论 | 依据 |
|---|---|---|
| 拒答 payload 是否泄露正文 | **不泄露**：`items=[]`，`refusal.candidates` 仅 5 个元数据字段，`message` 为固定模板 + 数值 | relevance-gate L199-228；执行期正文只在进程内用于映射 |
| 是否存在绕过 P9 的低分内容 | 不存在：gate 只在**已通过 P9（manifest/digest/来源非空）** 的条目上过滤，且不改变 `sourceRef/sourceVersion/contentDigest` | runtime-resolve L470-541 → L551 |
| ACL 与「证据不足」是否混淆 | 不混淆：PDP 拒绝 403；Provider 全拒 `PROVIDER_DENIED`（optional 时 `refusal=null`）；`NO_EVIDENCE` 只在 Provider 真空返回时产生 | L542-553；但文档 §6.1 措辞会误导消费方（D4） |
| 拒答是否可被当成「无限制」 | 契约明确 `dataComplete=false` + `limitations`，审计 `data_complete=false` / `item_count=0` | 契约 v1.2 §4.4 |
| 失败方向 | 无 score → `SCORE_UNAVAILABLE` fail-closed；审计失败 → 503 fail-closed；**非法配置 → 静默关闭阈值过滤（fail-open）** | D1/D2 是本预审最重要的 SEC 发现 |
| 配置注入面 | `TENANTS` 最多 100 项、`policyVersion` ≤128 字符、阈值 clamp 到 `0..1`、`ENABLED` 非法值 fail-safe 关闭 | L116-138、L176-178 |
| 资产级隔离 | **无资产白名单**：租户级开关 + 资产声明阈值；若未来同租户新增声明了 `>0` 阈值的资产，会被同一开关隐式纳入 | §3.1 已披露，属已知残余风险 |
| 审计/日志最小化 | 审计不含查询原文、正文、提示词；日志约束在 §5.3 | 代码 `contextHash` 只含 chunkId+digest |
| 生产漂移 | 部署包 gate 默认与源码一致；`.env.prod` sha 与关窗基线一致 | §3.3 |

---

## 5. 缺陷与建议（按严重度）

> P1 = 会阻塞 Human 评审/生产启用；P2 = 必须在生产启用前修正（本次全部为**文档/监控口径**，不涉及生产改动）；P3 = 建议修正。

| ID | 级别 | 位置 | 问题 | 证据 | 建议修正 |
|---|---|---|---|---|---|
| D1 | **P2** | §3.2 第 3 条 | 写「`MIN_SCORE` 越界/非数字 → 回退资产/0」。实际代码**只回退到 `0`（`thresholdSource=none`）**，不会回退资产阈值；单测亦断言 `threshold === 0` | relevance-gate L162-174；`p1-d1-3-relevance-gate.test.mjs` L100-106 | 改为：「非法 `MIN_SCORE` → 阈值 `0`、`applied=false`、`thresholdSource=none`，**资产阈值不再兜底**；因此 env 笔误会静默关闭阈值过滤，必须视为告警级事件」。并补一条「配置校验失败 → 告警」要求 |
| D2 | **P2** | §3.2 第 3 条、§7.2 | 声称非法配置「会出现在 `relevance.invalidConfig`」。实际 `invalidConfig` 只存在于内部 policy 对象，**响应 `relevance` 与审计 `details` 都不包含**，§7.2 也没有对应指标 | relevance-gate L84-96；runtime-resolve L982-994、L1020 | 二选一：①文档改为「当前**不**外露，需新增 startup 配置校验 + 告警（跟单）」；②后续任务把 `invalidConfig` 加入 `relevance` 回显与审计后，再更新文档与 §7.2 指标 |
| D3 | **P2** | 文档头「基线」、§2.6 | 声称基线是「D1-3 实现提交 `992e64d`」；实际 `992e64d` 是**纯文档提交**（`docs(ops): 四眼部署状态补注 + HTTP/enforce 暂缓项登记`，仅 2 文件 +15 行），D1-3 实现提交是 `8107fa3` | `git show --stat 992e64d`、`git log -- governance/test/...` | 改为「实现提交 `8107fa3`；评审包撰写基线 `992e64d`」或直接引用 `8107fa3` |
| D4 | **P2** | §6.1 | 「0 条候选（**或全部被 ACL 过滤后为空**），无论 gate 是否开启…都返回 `NO_EVIDENCE`」。代码与 §5.1：ACL 全拒 → `PROVIDER_DENIED`（optional 时 `refusal=null`）／required 时 403，**绝不**返回 `NO_EVIDENCE` | runtime-resolve L542-553 | 删去括号内容，改为「仅当 Provider 真实返回 0 条候选时；ACL 全拒走 `PROVIDER_DENIED`，见 §5.1」 |
| D5 | P3 | §2.6 | 「提交 `992e64d` 的同一文件为 tests 25/25」：`992e64d` 处该文件为 **31** 个测试；25 是 `8107fa3` 的数目 | `git show 992e64d:...` 计数 | 改为「`8107fa3`：25/25；`992e64d`：31/31；HEAD：35/35」 |
| D6 | P3 | §2.6 | 「含**未提交**的 G1/受众注册增补」已过期：35 个测试已在 `b3a3b5d`（G1-B 受众注册）提交，工作区该文件无改动 | `git status` / `git log` | 改为「已提交（`b3a3b5d`）」 |
| D7 | P3 | §3.1 环境行 | 「仅 `ENABLED` **严格等于** `true`」：代码为 `trim().toLowerCase() === 'true'`，`TRUE`/` true ` 也会开启 | relevance-gate L153 | 改为「去空白、大小写不敏感后等于 `true`」 |
| D8 | P3 | §6.2 示例 | 示例只列 `gate/applied/threshold/thresholdSource/candidateCount/returnedCount/filteredCount/topScore`，实际 `relevance` 还含 `policyVersion/enabled/tenantMatched` | relevance-gate L84-96 | 补全字段或注明「示例省略 `policyVersion/enabled/tenantMatched`」 |
| D9 | P3 | §2.1 证据 | 引用的证据只存在于治理面；仓库内副本 221,662 B / `7ce39d32…`，与引用值 221,655 B / `54e9e875…` **不是同一字节流** | §2.1 表 | 注明「证据在治理面；仓库副本为 stdout 重定向产物，字节差异 7 B」，或归档一份与 sha 匹配的副本 |
| D10 | P3（前瞻） | §3.1 配置权威 | 复核期间新落地的 `tenant_config` 覆盖层（ADR-0022，`tenant > global > default`，目前仅 `market.subscription.required`）未在 §3 矩阵中体现。当前不影响 D1-3，但若 gate 后续迁到该层，**闸门可从数据库开启**，`.env.prod` 核对将不再充分 | `54fb132`、`governance/src/config/tenant-config.ts` | 在 §3.1 增一行「DB tenant_config 层（当前不含 relevance 键）」；迁移该层时同步更新评审包与生产核对清单 |

> 说明：D3/D5/D6 属同一处溯源信息，修正成本极低；D1/D2/D4 是**口径与实现不符**，其中 D1/D2 会让 Human 误判「配置写错也没关系」，必须改。

---

## 6. 未验证 / NOT VERIFIED

| 项 | 状态 | 原因 |
|---|---|---|
| HTTP `POST /api/v1/runtime/resolve` 端到端（拒答 + 审计落库） | **NOT RUN** | 需真实 Session/Grant + 写窗口；评审包已披露（§8） |
| 配置级演练（`.env.prod` 开关 → 重建 → 回滚 `cmp`） | **NOT RUN** | Human 未批准改生产 env，本次禁止；评审包已披露并写入 §7.5 |
| Agent 终止性行为 / UI 展示 | **NOT RUN（未实现）** | 无消费方实现；§4.5 已披露 |
| 监控面板 / 告警接线 | **NOT RUN（未接线）** | §7.2 仅设计；§7.5 门禁项 |
| `docs/contracts/phase2-p1-manifest-knowledge-context.md` v1.2 与实现的逐字段契约测试 | **NOT VERIFIED** | 本次只做静态比对；无契约测试用例 |
| 其他租户/资产的阈值表现 | **NOT RUN** | 生产库中只有一个 knowledge build（§3.3），无法测 |
| Provider ACL 部分拒绝下的候选计数语义 | **NOT VERIFIED** | 单测覆盖「全拒」，未覆盖「部分拒 + 拒答」组合的真实 Provider 行为 |

---

## 7. 结论

**NEEDS WORK（初版结论，已修正关闭 —— 见 §8）。** 具体：

1. 评审包的**事实底座是可靠的**：145 条真实检索结果可复算、数字全对、结论（`0.35` 不能全局默认）在数据上成立且可证明；生产确认 gate off，且除 2026-11-30 校准窗口外从未 enforce。
2. 但评审包对**自身实现的两处描述有误**（D1 非法阈值回退、D2 `invalidConfig` 可观测性），会直接影响 Human 对「配置写错的后果」和「生产可观测性」的判断；另有 D3（基线提交）与 D4（ACL 与 `NO_EVIDENCE` 混写）会误导评审与消费方实现。这 4 项都**必须在 Human 评审前修正**，属于文档级修正，不改生产。
3. 修正 D1–D10（尤其 D1/D2）后，本预审预期可给出 **READY FOR HUMAN REVIEW**；生产启用仍应保持「暂不批准」，直到 §7.5 九项门禁全部满足（其中监控接线、Agent/UI 契约、配置级演练、HTTP 端到端均未完成）。
   - **落实（2026-12-01）**：D1–D10 已按 §5 建议修正，复核通过，状态更新为 **READY FOR HUMAN REVIEW（生产仍暂不批准）**；见 §8。
4. 校准层面：若 Human 接受「只做中文直问 + 接受英文问法拒答」，`0.35` 在该资产上可用，但必须按 §7.2 设拒答率与 top score 分布告警；**任何多语言/全局启用都应先按 §2.5 补样本**，不要直接复制 `0.35`。

---

## 8. 修正关闭与复核（D1–D10）

> 状态：**D1–D10 已修 → READY FOR HUMAN REVIEW（生产仍暂不批准）**。
> 修正范围：**只改文档**（`docs/ops/d1-3-production-review-package.md`、`docs/ops/p1-d1-3-relevance-refusal.md`、本预审文档）。未改 `governance/src/**`、未改 `governance/test/**`、未改契约、未改 `.env.prod`、未开任何门。

### 8.1 逐项关闭

| ID | 原级别 | 修正内容（被修文档 §9 有同表） | 关闭判定 |
|---|---|---|---|
| D1 | P2 | §3.2 改为「非法 `MIN_SCORE` → 阈值 `0`/`thresholdSource=none`/`applied=false`，资产阈值不兜底」；明确「env 笔误静默关闭阈值过滤（fail-open）」并列为**告警级**，补补偿控制（变更单 double-check + 告警门禁 + 埋点跟单） | ✅ 与 L162-174 及单测 L100-106 一致 |
| D2 | P2 | 删去「会出现在 `relevance.invalidConfig`」；改为「仅内部 policy，响应与审计都不含 → 当前不可观测、需埋点」；§7.2 增指标行、§7.5 增门禁项 | ✅ 与 `KnowledgeRelevanceEcho`（无该字段）及 runtime-resolve 审计 L982-994 一致 |
| D3 | P2 | 文档头基线改为实现提交 `8107fa3`；`992e64d` 标注为纯文档提交（评审包撰写基线） | ✅ `git show --stat 992e64d` = 2 文件 +15 行 |
| D4 | P2 | §6.1 删去「或全部被 ACL 过滤后为空」；新增边界注：ACL 全拒 = `PROVIDER_DENIED`（optional 时 `refusal=null`），required 时 403，绝不写成 `NO_EVIDENCE` | ✅ 与 §5.1 及 L542-553 一致 |
| D5 | P3 | §2.6 改为「`8107fa3` 25/25；`992e64d` 31/31；HEAD 35/35」 | ✅ 逐提交计数复核一致 |
| D6 | P3 | §2.6 改为「G1/受众注册增补已提交（`b3a3b5d`）」 | ✅ `git show --stat b3a3b5d` 含该测试文件 +127 行 |
| D7 | P3 | §3.1/§3.2 改为「去空白 + 转小写后等于 `true`」 | ✅ 与 L153 `trim().toLowerCase()` 一致 |
| D8 | P3 | §6.2 示例补 `policyVersion/enabled/tenantMatched`，并注明完整字段集 | ✅ 与 `KnowledgeRelevanceEcho` L84-96 一致 |
| D9 | P3 | §2.1 增指纹说明（治理面 221,655 B/`54e9e875…` vs 仓库副本 221,662 B/`7ce39d32…`，差 7 B、非同一字节流、仅作复算输入）；附录 A 增副本行 | ✅ 两次独立 `sha256sum`/`ls -l` 核对 |
| D10 | P3 | §3.1 增「DB `tenant_config`（ADR-0022）」行 + 说明：当前仅 `market.subscription.required`，不含 relevance 键，**不改变 D1-3 结论**；迁移时须扩矩阵与核对清单 | ✅ `TENANT_CONFIG_SPECS` 仅 1 键 |

### 8.2 修正后复核（本机，Node 24.19.0，`governance/`）

| 命令 | 结果 | 与修正前 |
|---|---|---|
| `node --import tsx --test test/p1-d1-3-relevance-gate.test.mjs` | **tests 10 / pass 10 / fail 0** | 一致（10/10） |
| `node --import tsx --test test/p1-runtime-resolve.test.mjs` | **tests 35 / pass 35 / fail 0** | 一致（35/35） |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0** | 一致（tsc = 0，无代码影响） |
| `git status --short -- governance/src governance/test` | **无输出** | 证实本次为纯文档修正 |

### 8.3 仍然开放的项（不因本次修正而关闭）

1. **生产启用仍不批准**：§7.5 门禁中「监控面板/告警上线」「Agent/UI 契约实现与验收」「配置级演练」「HTTP 端到端」「配置校验告警」均未完成。
2. **`invalidConfig` 观测**：文档已如实披露「不可观测」，但**埋点未实现**；这是生产启用前的跟单项（本次不改代码，符合任务边界）。
3. **样本量**：§2.5 的「同领域伪相关 ≥20 条、每语言 ≥20 条、重复 ≥3 次」仍建议在全局/多语言启用前补齐。
4. **D10 迁移风险**：若后续把 gate 迁入 `tenant_config`，评审包 §3.1/§3.3/§7.3 必须同步扩展（DB 可开闸，`.env.prod` 核对不再充分）。

---

## 附录 A：复现命令与证据指纹

```powershell
# 1) 本机测试（governance/）
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d1-3-relevance-gate.test.mjs   # 10/10
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs        # 35/35
& "C:\Program Files\nodejs\node.exe" .\node_modules\typescript\bin\tsc --noEmit                  # exit 0

# 2) 校准数据独立复算（本预审新增，未入库）
& "C:\Program Files\nodejs\node.exe" .tmp\d1-3-review-20261130\qa-recompute.mjs .tmp\d1-3-review-20261130\extended-eval.jsonl
& "C:\Program Files\nodejs\node.exe" .tmp\d1-3-review-20261130\qa-threshold-sweep.mjs .tmp\d1-3-review-20261130\extended-eval.jsonl

# 3) 生产只读核对（ssh，全部只读）
ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185 'docker exec deploy-governance-1 sh -c "env | grep -c ^KNOWLEDGE_RELEVANCE_"'
ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185 'sha256sum /opt/eaagp/deploy/.env.prod'
```

| 证据 | 指纹 |
|---|---|
| 扩展集证据（治理面） | `/opt/eaagp/evidence/d1-3/extended-20261130/extended-eval.log`，221,655 B，`sha256=54e9e875482a543059664c499e6f89a02fdc36641a5bb5a02f497b01dc00f279`（145 query + 5 summary） |
| 本机副本 | `.tmp/d1-3-review-20261130/extended-eval.jsonl`，221,662 B，`sha256=7ce39d32789393aca2832d9a2e0f388774391d1ce413fa0b694b31734297ee2d` |
| 生产 `.env.prod` | `/opt/eaagp/deploy/.env.prod`，2,869 B，`sha256=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| 生产镜像 | `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490`（容器启动 `2026-12-01T01:45:32Z`） |
| 签名资产 | `knowledge.mfg-quality@1.0.0`，`content_digest=sha256:c9f343cb4ed22…d39b61`，`retrieval.scoreThreshold=0.35`，`topK=8` |
| 审计 | `runtime_audit_event`：`reason_code=EVIDENCE_INSUFFICIENT` 全库 1 条（`2026-11-30 05:19:13.183Z`）；`relevance.applied=true` 4 条（`05:19:11.506Z–05:19:13.183Z`） |
