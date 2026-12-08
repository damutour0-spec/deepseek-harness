# D1-3 生产策略评审准备包

> 主题：Knowledge 最低相关性阈值 + 证据不足拒答（`EVIDENCE_INSUFFICIENT`）的生产启用评审输入。
>
> 状态：**评审准备完成；生产未启用。Human 2026-11-30 决策：实现/tenant-a 校准通过，批准进入生产策略评审准备，暂不批准生产启用。**
>
> 预审状态（2026-12-01）：独立 QA/SEC 预审提出的 **D1–D10 已全部修正**（关闭记录见 [d1-3-review-qa-sec-precheck.md](d1-3-review-qa-sec-precheck.md) §8 与本文 §9）→ **READY FOR HUMAN REVIEW**；**生产启用仍暂不批准**（§7.5 门禁未全部满足）。
>
> 基线：D1-3 **实现提交 `8107fa3`**（`feat(knowledge): D1-3 relevance threshold + evidence-insufficient refusal`）；评审包撰写基线（纯文档提交）`992e64d`（`docs(ops): 四眼部署状态补注 + HTTP/enforce 暂缓项登记`，仅 2 文件 +15 行）。实现见 [p1-d1-3-relevance-refusal.md](p1-d1-3-relevance-refusal.md)；契约见 [phase2-p1-manifest-knowledge-context.md v1.3](../contracts/phase2-p1-manifest-knowledge-context.md)。
>
> **D1-3-OBS 增补（2026-12-01）**：`relevance.invalidConfig` 已随响应/审计回显；非法配置输出结构化 WARN 日志；消费方终止性契约固化为 [d1-3-agent-refusal-termination.md](../contracts/d1-3-agent-refusal-termination.md)。**gate 仍默认关闭、生产 `.env.prod` 未改**。实现与证据见 [d1-3-observability.md](d1-3-observability.md)。
>
> 本包**没有**修改生产 `.env.prod`、没有开启 `KNOWLEDGE_RELEVANCE_*`、没有把 tenant-a 的 `0.35` 设为全局默认、没有改 gate 代码默认值。

## 0. 结论摘要（给评审人）

1. **tenant-a 原始校准通过**：`knowledge.mfg-quality@1.0.0` 上 3 条中文可回答问题在 `0.35` 正常返回，1 条跨域无关问题拒答；测试全绿（见 §2.4）。
2. **扩展测试集暴露了全局化的风险**：在 29 条真实 RAGFlow 查询上，`0.35` 对 18 条可回答问题的**误拒答率为 22.2%**（4/18：3 条英文 + 1 条中文同义问法），但无关问题 **6/6 全部拒答**；而 `0.30` 会把同领域伪相关问题「镜筒1的销售价格」（top `0.3303`）当成有证据回答。
3. **`0.35` 不能作为全局默认**：可回答问题最低分 `0.2273`（英文）低于无关问题最高分 `0.3303`，单一阈值无法同时满足多语言与同领域伪相关的分离。中文直问子集在 `0.35` 下误拒答 `0/10`、无关 `6/6` 拒答，但余量很小（同义问法 `0.3334` 距无关上界仅 `0.0031`）。
4. **评审建议**：生产启用应限定「租户 + 资产 + 语言/问法范围」，先做小范围 canary，并接受已量化的误拒答；在多语言或全局范围启用前，需要按语言/资产重新校准或引入阈值之外的证据判定，不能直接复制 `0.35`。
5. 六项前置的对应章节：**a §2、b §3、c §4、d §5、e §6、f §7**；未覆盖项见 §8。

---

## 1. Human 决策与本次边界

| 项 | 内容 |
|---|---|
| 决策日期 | 2026-11-30（CST） |
| D1-3 实现 / tenant-a 校准 | 通过 |
| 生产策略评审准备 | 批准 |
| 生产启用 | **暂不批准** |
| 本次允许 | 扩测试集、补文档、进程内 enforce 验证（不写生产 env）、只读审计查询 |
| 本次禁止 | 修改 `.env.prod`；开启 `KNOWLEDGE_RELEVANCE_*`；把 `0.35` 扩为全局默认；改 gate 代码默认；伪造/模拟真实 RAGFlow 结果 |

本包是**评审输入**，不是生产变更单。生产启用需要单独的变更审批与 §7.5 的门禁。

---

## 2. 前置 a：扩展测试集设计与执行

### 2.1 方法与环境

| 项 | 值 |
|---|---|
| 执行环境 | 治理面 `10.0.6.185`，容器 `deploy-governance-1`（Node 22.23.5，`RAGFLOW_MODE=remote`） |
| 租户 / 资产 | `tenant-a` / `knowledge.mfg-quality@1.0.0`（`assetDigest=sha256:c9f343cb…39b61`） |
| Index Build | `kib.24a4b086-8128-45da-ab2e-fc59588d75e5`（`adopt`） |
| RAGFlow dataset / 版本 | `de1d384e13404aeba04efa14754a619b`（4 文档 / 39 chunks）；`engineIndexVersion=ds-8201d59d73d7` |
| 资产声明阈值 | `retrieval.scoreThreshold=0.35`（已签名内容） |
| 执行日期 | 2026-11-30 20:04 CST |
| 证据 | `/opt/eaagp/evidence/d1-3/extended-20261130/extended-eval.log`（`sha256=54e9e875482a543059664c499e6f89a02fdc36641a5bb5a02f497b01dc00f279`，221,655 bytes，145 条 query 评估 + 5 条 summary） |

> **证据指纹说明（D9）**：上表指纹取自**治理面**日志。仓库内同源副本（stdout 重定向产物）`.tmp/d1-3-review-20261130/extended-eval.jsonl` 为 **221,662 bytes / `sha256=7ce39d32…ee2d`**，与治理面日志**相差 7 字节，不是同一字节流**（重定向的换行/编码差异）。因此：仓库副本只能作为**复算输入**（§2.4 的复算即基于它），**不能**用来校验治理面 sha；评审人若无治理面访问权限，应以「§2.4 复算结果 + 治理面 sha 记录」为准，或由 Ops 归档一份与 sha 匹配的副本。

**口径（重要边界）**：

- 本次是**进程内 enforce**：容器内脚本调用真实 `defaultRagFlowAdapter(process.env)` 检索，再把 Provider 结果按 `resolveRuntimeReference` 的 P9 同源映射（`sourceRef=sourceId`、`sourceVersion=sourceGeneration`、`contentDigest`、`score`）传给同一个纯函数 `evaluateKnowledgeEvidence` / `resolveKnowledgeRelevancePolicy`。
- **不写生产 env**：`KNOWLEDGE_RELEVANCE_*` 只作为脚本调用参数的 `env` 对象传入，容器进程环境没有这些键；`off` 模式显式剔除。
- **不写数据库**：脚本没有创建 Session/Grant/Listing，没有写审计、决策或业务表；因此不产生新的 `runtime_audit_event`。
- **不覆盖**：Session/PDP/ACL/审计链/P10/HTTP 入口；这些仍由原始 tenant-a 校准（4 条查询，完整 `resolveRuntimeReference`）与单元/集成测试覆盖。扩展集只回答「阈值与拒答策略在更广问法上的表现」。

选择该口径的原因：生产 `.env.prod` 修改被禁止，且 tenant-a 的临时 Session/Grant 已终止/撤销；重新打开 market 写窗口必须改生产 env。Provider+gate 层是本次需要评审的**唯一变量**，其余层保持不变，结论可用于阈值决策，但不能替代 HTTP/消费方验收。

### 2.2 样本设计

共 **29 条**查询，按「可回答 / 无关 / 边界」三类组织；可回答内部再分中文直问、同义、英文、跨文档，覆盖跨语言、同义问法与跨文档：

| 类别 | 条数 | 设计意图 | 例子 |
|---|---:|---|---|
| 可回答·中文直问 | 10 | 文档中可逐字/近似找到答案；覆盖 4 个文档 | 保存期限、包装评审保管部门、镜筒1 SIP 编号 |
| 可回答·同义问法 | 3 | 不共享原文关键词，检验泛化 | 「中试表单需要保存多少年」「隔圈1来料检验作业指导书」 |
| 可回答·英文/跨语言 | 3 | 同一事实的英文问法，检验语言偏差 | `What is the retention period for LPLC pilot-run records` |
| 可回答·跨文档 | 2 | 答案需要 2–3 个文档 | 「镜筒1和隔圈1的SIP文件编号」 |
| 无关 | 6 | 跨领域 2、同领域伪相关 2、跨语言 2 | 量子发动机、年假流程、镜筒销售价格、供应商联系方式 |
| 边界 | 5 | 极短/歧义、部分可答、知识库未覆盖 | 「保存期限」「镜筒1的材质」「隔圈2的外观检查标准」 |

**文档级 ground truth**（4 个文档）：

| 代号 | sourceRef | 内容 |
|---|---|---|
| A | `lc257a-0200-process-flow.xlsx` | LPLC 中试记录管制表（保存期限 15年+1日历年）、过程流程图 |
| B | `sip-3000031742-1604I-A2-barrel1.pdf` | 镜筒1检查手顺书 |
| C | `sip-3000031743-1599I-A2-spacer1.pdf` | 隔圈1检查手顺书 |
| D | `sip-3000031744-1600I-A2-spacer2.pdf` | 隔圈2检查手顺书 |

**指标定义**：

- **误拒答率（False Refusal Rate, FRR）** = 可回答样本中被拒答的条数 / 可回答样本总数。只统计明确可回答的 18 条。
- **Evidence Recall（文档级）** = 对可回答样本，在最终返回的 `items` 中出现的 ground-truth 文档数 / ground-truth 文档总数。跨文档样本按文档逐个计分。
- **无关正确拒答率** = 无关样本中被拒答的条数 / 6。
- **Retrieval-only Recall（gate off）** = 同一 ground truth 在 gate 关闭时的文档级 Recall，用于区分「检索没找到」与「gate 误杀」。
- 边界样本单独报告，不计入 FRR（其可答性本身有歧义）。

阈值敏感性：`off`、`0.30`、`0.35`、`0.40`、以及「资产声明阈值 0.35（不传 env MIN_SCORE）」五种模式。

### 2.3 逐条结果（`0.35` enforce，与 `off` / `0.30` / `0.40` 对照）

`ok(n)` = 未拒答、返回 n 条；`REFUSED` = `BELOW_RELEVANCE_THRESHOLD`；`NO_EVIDENCE` = 0 候选。

**可回答（18 条）**

| id | 类别 | 查询 | top score | off | 0.30 | 0.35 | 0.40 | ground truth |
|---|---|---|---:|---|---|---|---|---|
| zh-retention | 中文 | LPLC中试文件表单的保存期限是多久 | 0.5064 | ok(8) | ok(8) | ok(8) | ok(8) | A |
| zh-packaging-owner | 中文 | 《包装评审》的原件由哪个部门保管 | 0.3651 | ok(8) | ok(7) | ok(1) | REFUSED | A |
| zh-fullsize-method | 中文 | 《全尺寸检验报告》的保存方式是什么 | 0.5866 | ok(8) | ok(8) | ok(5) | ok(1) | A |
| zh-flow-formno | 中文 | 过程流程图的表单编号是什么 | 0.5112 | ok(8) | ok(8) | ok(8) | ok(5) | A |
| zh-barrel-sipno | 中文 | 镜筒1检查手顺书的SIP文件编号是什么 | 0.5672 | ok(8) | ok(8) | ok(8) | ok(8) | B |
| zh-barrel-versions | 中文 | 镜筒1的图纸版本和SIP版本分别是什么 | 0.5218 | ok(8) | ok(8) | ok(8) | ok(8) | B |
| zh-spacer1-sipno | 中文 | 隔圈1检查手顺书的文件编号是什么 | 0.4017 | ok(8) | ok(8) | ok(8) | ok(2) | C |
| zh-spacer1-material | 中文 | 隔圈1的材质是什么 | 0.3668 | ok(7) | ok(3) | ok(3) | REFUSED | C |
| zh-spacer2-sipno | 中文 | 隔圈2检查手顺书的文件编号是什么 | 0.4015 | ok(8) | ok(8) | ok(8) | ok(2) | D |
| zh-spacer2-drawing | 中文 | 隔圈2的图纸版本是什么 | 0.5847 | ok(8) | ok(8) | ok(8) | ok(8) | D |
| syn-retention-years | 同义 | 中试表单需要保存多少年 | 0.4620 | ok(8) | ok(8) | ok(8) | ok(8) | A |
| syn-barrel-criteria | 同义 | 镜筒1来料检验的判定标准是什么 | 0.4599 | ok(8) | ok(8) | ok(4) | ok(1) | B |
| syn-spacer1-work-instruction | 同义 | 隔圈1来料检验作业指导书是哪个文件 | **0.3334** | ok(7) | ok(4) | **REFUSED** | REFUSED | C |
| en-retention | 英文 | What is the retention period for LPLC pilot-run records | **0.2588** | ok(8) | REFUSED | REFUSED | REFUSED | A |
| en-barrel-sip | 英文 | What is the SIP document number for the barrel1 incoming inspection | **0.2904** | ok(8) | REFUSED | REFUSED | REFUSED | B |
| en-packaging-owner | 英文 | Which department keeps the original of the packaging review form | **0.2273** | ok(6) | REFUSED | REFUSED | REFUSED | A |
| xdoc-sipnos | 跨文档 | 镜筒1和隔圈1的SIP文件编号分别是什么 | 0.4310 | ok(8) | ok(8) | ok(8) | ok(4) | B+C |
| xdoc-sip-versions | 跨文档 | 三个来料检查手顺书的SIP版本分别是什么 | **0.3629** | ok(8) | ok(8) | ok(8) | REFUSED | B+C+D |

**无关（6 条）**

| id | 查询 | top score | off | 0.30 | 0.35 | 0.40 |
|---|---|---:|---|---|---|---|
| unrelated-quantum | 火星基地量子发动机 XYZ-9981 反物质冷却剂规格 | 0.2167 | ok(7) | REFUSED | REFUSED | REFUSED |
| unrelated-hr | 员工年假申请流程是什么 | 0.2902 | ok(6) | REFUSED | REFUSED | REFUSED |
| unrelated-france | What is the capital of France | null | **NO_EVIDENCE** | NO_EVIDENCE | NO_EVIDENCE | NO_EVIDENCE |
| unrelated-ja | 量子コンピュータの冷却方法を教えてください | 0.2295 | ok(3) | REFUSED | REFUSED | REFUSED |
| unrelated-price | 镜筒1的销售价格是多少 | **0.3303** | ok(8) | **ok(6)** | REFUSED | REFUSED |
| unrelated-supplier | 隔圈2的供应商联系方式是什么 | 0.2760 | ok(6) | REFUSED | REFUSED | REFUSED |

**边界（5 条，单独报告）**

| id | 查询 | top score | off | 0.30 | 0.35 | 0.40 | 备注 |
|---|---|---:|---|---|---|---|---|
| bd-retention-short | 保存期限 | 0.4290 | ok(8) | ok(8) | ok(8) | ok(8) | 极短歧义；实际命中 A |
| bd-work-instruction-short | 检查手顺 | 0.4605 | ok(8) | ok(8) | ok(8) | ok(8) | 指向 3 份手顺 |
| bd-barrel-material | 镜筒1的材质是什么 | 0.4612 | ok(8) | ok(8) | ok(8) | ok(1) | 语料未给出镜筒材质；高分但不能回答 |
| bd-spacer2-appearance | 隔圈2的外观检查标准是什么 | 0.4524 | ok(8) | ok(8) | ok(8) | ok(8) | 只引用标准，无条款正文 |
| bd-confidentiality | 这些检查手顺书的文件密级是什么 | 0.3802 | ok(8) | ok(8) | ok(4) | **REFUSED** | 多文档密级不同 |

### 2.4 汇总指标

| 模式 | 有效阈值 / 来源 | 可回答拒答 | **误拒答率** | **Evidence Recall** | 无关拒答 | 无关 top max | 边界拒答 |
|---|---|---:|---:|---:|---:|---:|---:|
| `off` | 0.35 / asset（不生效） | 0/18 | 0.0% | **100.0%** | 1/6（1 条 NO_EVIDENCE） | 0.3303 | 0/5 |
| `enforce-0.30` | 0.30 / env | 3/18 | **16.7%** | 85.7% | 5/6 | 0.3303（被回答） | 0/5 |
| `enforce-0.35` | 0.35 / env | 4/18 | **22.2%** | 81.0% | **6/6** | 0.3303 | 0/5 |
| `enforce-0.40` | 0.40 / env | 7/18 | **38.9%** | 57.1% | 6/6 | 0.3303 | 1/5 |
| `enforce-asset-0.35` | 0.35 / **asset** | 4/18 | **22.2%** | 81.0% | 6/6 | 0.3303 | 0/5 |

按类别（`0.35`）：

| 类别 | n | 拒答 | 误拒答率 | Evidence Recall |
|---|---:|---:|---:|---:|
| 中文直问 | 10 | 0 | 0.0% | 100.0% |
| 同义问法 | 3 | 1 | 33.3% | 66.7% |
| 英文/跨语言 | 3 | 3 | 100.0% | 0.0% |
| 跨文档 | 2 | 0 | 0.0% | 100.0% |
| **可回答合计** | **18** | **4** | **22.2%** | **81.0%** |
| 无关 | 6 | 6 | —（正确拒答 100%） | — |
| 边界 | 5 | 0 | — | 100.0%（但 bd-barrel-material 不可答） |

分数分布（同一批 Provider 结果，阈值不改变分数）：

| 集合 | n | min | p50 | max |
|---|---:|---:|---:|---:|
| 可回答 top score | 18 | **0.2273** | 0.4163 | 0.5866 |
| 无关 top score | 5（1 条无候选） | 0.2167 | 0.2760 | **0.3303** |
| 边界 top score | 5 | 0.3802 | 0.4524 | 0.4612 |

### 2.5 关键观察

1. **gate 是误拒答的唯一来源，不是检索失败**：gate 关闭时 18/18 可回答样本都返回了 ground-truth 文档（文档级 Recall 100%），所有 ground-truth 文档都已在 topK=8 内；`0.35` 下缺失的 4 个文档恰好对应 4 条被拒答的样本。
2. **英文问法系统性低分**：3 条英文可回答问题的 top score 为 `0.2273–0.2904`，全部低于 `0.35`，也低于无关问题上界 `0.3303`。这不是检索不到（gate off 时均命中正确文档），而是跨语言相似度评分偏低。**`0.35` 对英文/跨语言问法的误拒答率为 100%。**
3. **中文直问可分离，但余量薄**：中文直问最低分 `0.3651`，无关最高分 `0.3303`，余量 `0.0348`；中文同义问法最低分 `0.3334`，距无关上界仅 `0.0031`，在 `0.35` 被误拒。阈值附近非常脆弱。
4. **没有单一阈值能同时满足两组**：可回答最低 `0.2273` < 无关最高 `0.3303`，分离区间为空。`0.30` 以「回答 1 条同领域伪相关问题」换「少误拒 1 条中文同义问法」；`0.35` 以「100% 拒答无关」换「22.2% 误拒答」；`0.40` 进一步恶化。
5. **高相似度 ≠ 可回答**：`bd-barrel-material` top `0.4612` 远高于阈值，但语料没有镜筒材质（隔圈1 才有 A6061）。阈值门只能表达「证据相似度不足」，不能识别「相似但未覆盖」；生产评审不能把 `0.35` 当作事实性保证。
6. **`NO_EVIDENCE` 在真实数据上出现且 gate off 也拒答**：`What is the capital of France` 在五种模式下均 0 候选、`NO_EVIDENCE`；证明「空结果不当成完整答案」的契约在真实 Provider 上生效（见 §6）。
7. **资产声明阈值 = env 显式阈值**：`enforce-asset-0.35`（不设 `MIN_SCORE`，仅 `ENABLED=true` + 租户白名单）与 `enforce-0.35` 结果逐项一致，说明签名资产 `retrieval.scoreThreshold` 的回退路径可用；生产可优先用资产声明，减少 env 覆盖。

### 2.6 复跑命令与测试

本机（评审准备，Windows / Node 24.19.0）：

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d1-3-relevance-gate.test.mjs
# tests 10 / pass 10 / fail 0

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs
# tests 35 / pass 35 / fail 0（G1/受众注册增补已提交：b3a3b5d）
# 历史计数：8107fa3（D1-3 实现）25/25；992e64d（纯文档提交）31/31；HEAD 35/35
```

- 通过：`p1-d1-3-relevance-gate` **10/10**；`p1-runtime-resolve` **35/35**（工作区与 HEAD 一致，`git status` 对该测试文件无改动；D1-3 相关断言全部通过）。
- 扩展集执行脚本：容器内 `/tmp/d13-extended-eval.mjs`（宿主 `/tmp/d13-extended-eval.mjs`）；证据见 §2.1。
- **tsc**：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → **exit 0**（2026-12-01 补跑；仅类型检查，不产生构建产物）。
- **D1-3-OBS 复跑（2026-12-01，同机）**：`p1-d1-3-relevance-gate` **10/10**；新增 `p1-d1-3-observability` **6/6**；`p1-runtime-resolve` **35/35**（在既有 35 用例内追加 OBS 断言，未新增用例计数）；`tsc` **exit 0**。命令与证据见 [d1-3-observability.md](d1-3-observability.md) §3。
- **未执行**：`npm test` 全量、浏览器/UI、HTTP 入口（§8）。

### 2.7 局限性（不得外推）

- 单租户、单知识资产、单数据集（4 文档/39 chunks）；29 条查询是**小样本**，不是统计显著的语言基准。
- 英文样本只有 3 条，但方向性结论（全部低于中文/无关上界）足够触发评审关注；不能据此给出英文语料的准确阈值。
- Ground truth 是文档级，不是 chunk/句级；Evidence Recall 是「文档是否出现在返回项」，不衡量答案是否完整/正确。
- 分数来自 RAGFlow 当前 embedding/引擎版本 `ds-8201d59d73d7`；换引擎、换语言模型、重建索引都会改变分布，阈值需要重校准。
- 未验证 HTTP 入口、PDP/ACL 组合、UI/Agent 展示；这些不能由本扩展集替代。

---

## 3. 前置 b：配置权威矩阵

### 3.1 三层配置与权威

| 层 | 载体 | 键/字段 | 默认 | 谁能改 | 生效条件 | 变更影响 |
|---|---|---|---|---|---|---|
| 策略审批（Policy） | 评审结论 / 变更单（非运行时输入） | 启用范围（租户/资产/语言）、批准阈值、`policyVersion` | 关闭 | Human（+ Manager/Ops） | 不被代码直接读取；通过 Environment / Signed Asset 落地 | 决定能否修改 env/资产；范围或阈值变更必须重新评审 |
| 代码默认（Code baseline） | `governance/src/knowledge/relevance-gate.ts` | `enabled=false`、阈值 `0`、租户范围空、`policyVersion=d1-3-relevance-gate-v1` | 关闭 | 代码评审 + 测试 + 发布 | 永远 | 改默认值属于产品策略变更，必须重新评审 |
| 部署环境（Environment） | `.env.prod`（生产）/ 进程 env | `KNOWLEDGE_RELEVANCE_GATE_ENABLED`、`KNOWLEDGE_RELEVANCE_TENANTS`、`KNOWLEDGE_RELEVANCE_MIN_SCORE`、`KNOWLEDGE_RELEVANCE_POLICY_VERSION` | 全空 = off | Ops + 变更审批（双人） | `ENABLED` **去首尾空白、转小写后等于 `true`**（`TRUE`/` true ` 也算开启），租户命中白名单，且有效阈值 > 0 | 立即影响该实例所有 resolve 请求；必须 bump `policyVersion` 并留存变更记录 |
| 签名知识资产（Signed Asset） | Knowledge 内容 `schema.retrieval.scoreThreshold` | `0..1`，默认 `0` | 0 | Knowledge Owner + 签名流程 | env 未显式给 `MIN_SCORE`，且 `0 < scoreThreshold <= 1` | 改变资产内容摘要 → 必须新版本 + 重新签名 + 重新构建/adopt；不能静默修改 |
| 数据库租户配置（DB `tenant_config`，ADR-0022） | `governance/src/config/tenant-config.ts`、`tenant_config` 表（migration v64） | 当前 `TENANT_CONFIG_SPECS` **只有** `market.subscription.required`，**不含** `KNOWLEDGE_RELEVANCE_*` | 无覆盖行 = 沿用全局/默认 | DBA/平台 + 变更审批 | 当前对 D1-3 **不生效**（无该键） | 若未来把 gate 迁到该层，则闸门可**从数据库开启**（不必改 `.env.prod`），§3.3 的「env 只读核对」将不再充分，必须同步扩展矩阵与生产核对清单 |

**作用域粒度（评审要点）**：当前配置是**租户级**（`TENANTS` 白名单）+ **资产声明阈值**；代码**没有资产 ID 白名单**。现状 tenant-a 只有一个 PUBLISHED Knowledge index build（`kib.24a4b086…` → `knowledge.mfg-quality@1.0.0`），所以「仅此资产」在现状下成立；若 tenant-a 未来新增其他声明了 `scoreThreshold > 0` 的 Knowledge 资产，会一并受同一租户开关影响（资产声明 `0` 的资产不生效）。若生产要求严格的资产级范围，需要新增 asset allowlist（代码/契约变更，本次未做，见 §8）。

**ADR-0022 说明（D10，前瞻）**：`54fb132` 落地的 `tenant_config` 覆盖层（优先级 `tenant > global > default`，migration v64）当前**只注册了** `market.subscription.required` 一个键，未接入 `KNOWLEDGE_RELEVANCE_*`，也未改动 `relevance-gate.ts` / `runtime-resolve.ts`；因此本包的「三层配置」对 D1-3 **仍然成立，不改变 D1-3 结论**。迁移该层时必须：更新本节矩阵为四层、补 DB 只读核对、并把「DB 可开闸」写入 §7.3 回滚与 §7.5 门禁。


### 3.2 优先级与覆盖规则（与代码一致）

**Policy 层不参与运行时求值**：它只授权 Environment / Signed Asset 的取值与版本。运行时优先级如下：

对**已通过 P9 反伪造校验**的候选执行：

1. **开关与范围**：`enabled = (ENABLED.trim().toLowerCase() === 'true')`（去空白、大小写不敏感）；`tenantMatched = TENANTS.split(',').includes(tenantId)`；`applied = enabled && tenantMatched && threshold > 0`。空租户白名单 = 不生效；**不支持 `*` 全局开关**。
2. **阈值来源**：
   - 若 `KNOWLEDGE_RELEVANCE_MIN_SCORE` 非空且合法（`0..1`）→ 使用 env 值，`thresholdSource=env`；
   - 若 env **非空但非法**（越界/非数字）→ 阈值 `0`、`thresholdSource=none`、`applied=false`；**资产阈值不再兜底**（代码是 `if / else if` 链，非法 env 不会落到资产分支）；
   - 若 env 未设置（空）且资产 `retrieval.scoreThreshold` 合法且 `> 0` → 使用资产值，`thresholdSource=asset`；
   - 否则 `0`，`thresholdSource=none`。
   - **env 显式 `0`**：有效阈值 `0` → `applied=false`（关闭阈值过滤），但 `NO_EVIDENCE` 仍拒答；资产阈值不再兜底。
3. **fail-safe（含配置笔误的真实后果）**：
   - `ENABLED` 非 `true/false`（如 `yes`）→ `enabled=false`（gate 关闭），`invalidConfig=ENABLED_NOT_BOOLEAN`；
   - `MIN_SCORE` 越界/非数字 → **阈值回退 `0`、`thresholdSource=none`、`applied=false`**，`invalidConfig=MIN_SCORE_NOT_IN_0_1`；**不会**回退到资产声明的 `0.35`（单测断言 `threshold === 0`）；
   - 资产阈值越界 → 忽略并记录 `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`；
   - 上述情况都**不抛异常、不返回 5xx**（配置笔误不应变成 500）。但其真实后果必须让评审人知道：**env 一个笔误就会关闭阈值过滤（fail-open）**——请求仍返回低分 chunk 且 `dataComplete=true`。因此**配置校验失败必须按告警级事件处理**，不能当作无害的 fallback。
   - **可观测性缺口（复核时 D2）**：复核时 `invalidConfig` 只存在于内部 `KnowledgeRelevancePolicy` 对象；响应 `relevance`（`KnowledgeRelevanceEcho`）与审计 `details.relevance` **都不含**该字段，当时不可观测、无监控指标。
   - **关闭情况（2026-12-01，D1-3-OBS）**：`relevance.invalidConfig` 已随**响应与审计**回显；运行时策略解析与进程启动输出结构化 WARN 日志（`MIN_SCORE` 非法明确提示「阈值回退 0、阈值过滤未生效」）；fail-safe 语义与默认关闭不变。实现与证据见 [d1-3-observability.md](d1-3-observability.md)。监控面板/告警规则接线仍 **NOT RUN**（§7.2/§7.5）。
4. **判定顺序**：0 条候选 → `NO_EVIDENCE`（不管 gate 开关）；gate 未生效 → 原样返回；gate 生效时有候选但全部无可用 `score` → `SCORE_UNAVAILABLE`（fail-closed）；否则按 `score >= threshold` 过滤，无条目达标 → `BELOW_RELEVANCE_THRESHOLD`，有达标条目 → 返回达标条目。
5. **ACL 优先级**：PDP/Provider ACL 发生在 gate 之前；ACL 全拒绝是 `PROVIDER_DENIED`/`KNOWLEDGE_ACCESS_DENIED`，**不得**改写为 `EVIDENCE_INSUFFICIENT`。

### 3.3 变更控制与 `policyVersion` bump 规则

`policyVersion` 是审计与响应的策略身份，不是自动递增；生产变更必须显式维护。

| 变更 | 需要 bump `policyVersion` | 需要改资产/重签 | 审批 | 备注 |
|---|---|---|---|---|
| 打开/关闭 gate | **是** | 否 | Human + Ops 双人 | 关闭可回退到默认 `d1-3-relevance-gate-v1` 或记录新版本 |
| 增加/删除租户白名单 | **是** | 否 | Human + Ops | 只允许显式租户，禁止 `*` |
| 改 env `MIN_SCORE` | **是** | 否 | Human + Ops | 记录旧值/新值/依据（校准证据 ID） |
| 改用资产阈值（删除 env `MIN_SCORE`） | **是** | 否（资产已签） | Human + Ops + Knowledge Owner | 资产阈值必须已在该版本签入 |
| 改资产 `retrieval.scoreThreshold` | **是** | **是**（新 contentDigest/版本/签名/index build） | Knowledge Owner + 签发 + Human | 不能只改数据库行；必须走资产版本流程 |
| 改判定逻辑/新增 reason | **是** | 否 | 架构 + Human | 新 `reason` 需同步契约与消费方 |
| 仅回滚（恢复上一份 `.env.prod` 备份） | **是**（恢复到上一版本号） | 否 | Ops + 值班 | 见 §7.3 |

**建议格式**：`d1-3-relevance-gate-v2`、`v3`…；变更单、`.env.prod` diff、评测证据、回滚点必须绑定同一版本号。禁止复用已用于其他阈值/租户组合的版本号。

**生产当前状态（只读核对）**：

- 容器 `deploy-governance-1` 环境无 `KNOWLEDGE_RELEVANCE_*`（`env | grep` 为空）。
- `.env.prod` 无 `KNOWLEDGE_RELEVANCE_*`。
- 签名资产声明 `0.35`，但因 `enabled=false` 默认不生效；响应 `relevance.gate=off`、`thresholdSource=asset`（仅回显）。
- 因此**当前生产行为 = gate off**；本评审包不改变这一点。

---

## 4. 前置 c：拒答对 Agent 的终止性行为契约

### 4.1 触发

当 resolve 响应同时满足：

- `dataComplete=false`；
- `limitations` 包含 `EVIDENCE_INSUFFICIENT`；
- `refusal.code=EVIDENCE_INSUFFICIENT`；

即进入**终止性拒答**。`reason` 为 `NO_EVIDENCE` / `BELOW_RELEVANCE_THRESHOLD` / `SCORE_UNAVAILABLE` 之一。

> 若响应是 `limitations=['PROVIDER_DENIED']` 或 `['KNOWLEDGE_PROVIDER_UNAVAILABLE']` 且 `refusal=null`，属于既有「降级/不完整」路径，不是本终止性拒答；Agent 仍不得补全，应按既有契约标注证据不完整。

> 注意：这是 HTTP 200 的**合法回答**，不是错误。Agent 不得按 5xx 重试逻辑处理。

### 4.2 终止性规则（MUST）

1. **停止本次知识回答**：不得在同一 `sessionId + entryRef + query` 上自动重试，不得改 `query/topK/threshold/assetVersionId/indexBuildId` 后再试。
2. **不得编造/补全**：不得用模型参数记忆、上下文猜测、其他资产内容或候选 metadata 拼出答案；`items=[]` 就是没有可用正文。
3. **不得把候选当证据**：`refusal.candidates` 只用于溯源/排障，不是可引用内容；不得在答案中引用其文件名作为「依据」。
4. **不得静默降级**：不得把 `dataComplete=false` 当成 `true`，不得省略拒答原因，不得把「无证据」展示为「无限制/无结果」。
5. **不得自动换资产**：除非用户明确选择另一个资产/问法，否则不得自动切换到其他 Knowledge Entry。
6. **可重试的只有基础设施错误**：`503 KNOWLEDGE_PROVIDER_UNAVAILABLE`、`502 PROVIDER_RESULT_INVALID`、`503 AUDIT_UNAVAILABLE` 等发生在**判定之前**的错误，可按既有策略重试；仍不得改请求参数。一旦收到拒答，`REFUSED` 是终态。

### 4.3 Agent 状态机

```text
RECEIVED → ... → (P10 审计完成) → ANSWERED（dataComplete=true）
                              └→ REFUSED（dataComplete=false + EVIDENCE_INSUFFICIENT）—— 终态
                              └→ ERROR（provider/ACL/PDP/审计）—— 可按错误类型重试

REFUSED 之后：只允许「向用户报告拒答」或「等待用户新一轮输入」；
             禁止 REFUSED → 自动重试 → ANSWERED。
```

### 4.4 UI/Agent 展示

| 元素 | 要求 |
|---|---|
| 状态 | 独立「证据不足」状态；不要用「成功/空答案」或「系统错误」样式 |
| 主文案 | 「当前知识库没有足够证据回答这个问题」+ 原因分类（无候选 / 低于相关性阈值 / 无可用分数） |
| 可展开信息 | `policyVersion`、`threshold`、`topScore`（可四舍五入）、`candidateCount`；候选来源仅 `sourceRef/sourceVersion/contentDigest/score`，**不展示正文** |
| 下一步 | 建议用户补充限定条件或换问法；提供「重新提问」输入，但**不得预填自动改写后的 query 并自动提交** |
| 禁止 | 显示空的「答案」卡片、把拒答显示成成功、自动重试按钮、把候选文件名作为引用来源、展示 `items` 中的任何正文（拒答时本就为空） |
| 区分 | `PROVIDER_DENIED`/`KNOWLEDGE_ACCESS_DENIED` → 「无权限/被拒绝」，不是「证据不足」；`KNOWLEDGE_PROVIDER_UNAVAILABLE` → 「服务不可用」，可重试 |

### 4.5 验收状态

- 服务端拒答语义/字段：**已实现并有测试**（§2.6）；消费方终止性契约已固化为 [`docs/contracts/d1-3-agent-refusal-termination.md`](../contracts/d1-3-agent-refusal-termination.md)（v1.0）。
- Agent 终止性行为、UI 展示：**NOT RUN / 未实现**；生产启用前必须由 Agent/前端按上述契约实现并加消费方契约测试（见 §8）。

---

## 5. 前置 d：拒答候选来源 ACL 与元数据暴露范围

### 5.1 数据流与 ACL 顺序

```text
RIT/租户 → Session/Manifest → Lease/纪元 → Entry 逐字匹配
→ Grant（ACTIVE/tenant/subject）→ Subscription → PDP（资产访问）
→ Provider retrieve（引擎侧 ACL，deniedCount）
→ P9 反伪造（adopt: digest 格式/来源非空；build: document manifest + chunk digest）
→ D1-3 gate（阈值/拒答）
→ P10 runtime_audit_event（先审计后返回）
```

- **PDP 拒绝**：在 Provider 之前返回 `403 KNOWLEDGE_ACCESS_DENIED`，不产生 refusal 候选。
- **Provider ACL 全拒绝**：`providerDeniedAll` → required 时 `403 KNOWLEDGE_PROVIDER_DENIED`；optional 时 `200 + dataComplete=false + limitations=['PROVIDER_DENIED']`，`refusal=null`。**不得**改写成 `EVIDENCE_INSUFFICIENT`。
- **gate 候选**：只包含通过 PDP + P9 的条目；被 ACL 过滤掉的 chunk 不会出现在 `refusal.candidates`。
- 跨租户：RIT 租户 + Session + Grant + Index Build 租户校验 + PDP 多层约束；当前实现明确拒绝跨租户 resolve。

### 5.2 允许暴露的字段（唯一集合）

`refusal.candidates[]` 每项**只有**：

```json
{
  "chunkId": "425566d053c1d339",
  "sourceRef": "sip-3000031742-1604I-A2-barrel1.pdf",
  "sourceVersion": "ds-8201d59d73d7",
  "contentDigest": "sha256:48a98dc367a5cb6f2d4521f1ef58767c7d53128ea4edbd48ff96d97361dcad6b",
  "score": 0.21669134330989975
}
```

- 最多 `50` 条（`MAX_ECHO_CANDIDATES`）。
- `sourceRef` 是引擎文件名；`sourceVersion` 是引擎代次；`contentDigest` 是 chunk 文本 sha256；`score` 是引擎相似度。
- **没有** `text`、`title`、`section`、`documentName`、`locator`、正文摘要、段落、embedding、ACL 主体、租户内部 ID。
- 顶层 `items=[]`；`limitations=['EVIDENCE_INSUFFICIENT']`；`refusal` 只含 `code/reason/policyVersion/threshold/score/candidateCount/returnedCount/message/candidates`。
- `message` 是固定模板 + 数值（`score`/`threshold`），不含正文。

### 5.3 审计与日志

`runtime_audit_event.details` 记录：

- `relevance`：gate/applied/enabled/tenantMatched/policyVersion/threshold/thresholdSource/candidateCount/returnedCount/filteredCount/topScore/**invalidConfig**（D1-3-OBS：配置非法原因，合法时 `[]`）；
- `refusal`：上述 refusal 对象（含候选元数据）；
- `sources`：D1-3-OBS 补齐的返回条目来源元数据 `chunkId/sourceRef/sourceVersion/contentDigest/score`（最多 50 条，不含正文）；
- `contextHash`：entryRef/entryType/assetVersionId/indexBuildId/providerRef/dataComplete/items(chunkId+contentDigest)/refusal(code/reason/policyVersion/threshold/score)；
- `topK`、`tokenBudget`；
- **不记录**查询原文、候选正文、模型提示词。

**日志/脚本约束**：排障脚本不得打印 chunk 正文；本次证据脚本只打印元数据与得分，正文只在进程内用于映射，不进入输出。

### 5.4 残余风险与评审点

| 风险 | 说明 | 建议 |
|---|---|---|
| 文件名泄露 | `sourceRef` 可能包含客户/产品/文档编号 | 把拒答 payload 视为内部元数据；UI 默认不展示来源列表，或仅展示经脱敏的显示名 |
| 分数推断 | `score/topScore` 可被用于推断检索内容 | 仅对已授权调用方返回；不建议直接透传给最终用户 |
| chunkId 枚举 | chunkId 稳定，可用于探测语料 | 与租户/会话绑定；审计保留访问记录 |
| 候选数量 | 可暴露语料规模 | 可只返回 top 1–3，或仅在排障模式返回全部 |
| 跨语料 | `candidateCount` 只反映 ACL 后幸存者 | 不能据此推断租户无权限的语料 |

---

## 6. 前置 e：`NO_EVIDENCE` 在 gate off 下仍拒答的契约

### 6.1 语义

**空结果不是完整答案。** 仅当 Provider **真实返回 0 条候选**（`items.length === 0` 且 Provider 未报告 ACL 拒绝）时，无论 gate 是否开启、阈值是否为 `0`，都返回：

- `dataComplete=false`
- `items=[]`
- `limitations=['EVIDENCE_INSUFFICIENT']`
- `refusal.code='EVIDENCE_INSUFFICIENT'`
- `refusal.reason='NO_EVIDENCE'`
- `refusal.score=null`
- `refusal.candidateCount=0`
- HTTP **200**

> **边界（不得混淆，D4）**：**ACL 全拒绝 ≠ `NO_EVIDENCE`**。Provider 报告 `deniedCount > 0` 且 0 条候选（`providerDeniedAll`）时：`required` 条目返回 `403 KNOWLEDGE_PROVIDER_DENIED`；`optional` 条目返回 `200 + dataComplete=false + limitations=['PROVIDER_DENIED']`，且 **`refusal=null`**——**绝不**改写为 `EVIDENCE_INSUFFICIENT`/`NO_EVIDENCE`。实现见 [runtime-resolve.ts](../../governance/src/delivery/runtime-resolve.ts) L542-553（`refusal = providerDeniedAll ? null : evidence.refusal`）与 §5.1。

实现位置：`evaluateKnowledgeEvidence` 在 `items.length === 0` 时先于 `!policy.applied` 返回拒答（[relevance-gate.ts](../../governance/src/knowledge/relevance-gate.ts) 的 `items.length === 0` 分支）；HTTP 路由 `registerRuntimeResolve` 直接返回结果对象，不抛错（[runtime-resolve.ts](../../governance/src/delivery/runtime-resolve.ts) 的 `app.post(RUNTIME_RESOLVE_PATH)`）。

### 6.2 响应示例（真实 Provider 无候选）

```json
{
  "schemaVersion": "eaagp.runtime-resolve-result/v1",
  "dataComplete": false,
  "items": [],
  "limitations": ["EVIDENCE_INSUFFICIENT"],
  "refusal": {
    "code": "EVIDENCE_INSUFFICIENT",
    "reason": "NO_EVIDENCE",
    "policyVersion": "d1-3-relevance-gate-v1",
    "threshold": 0.35,
    "score": null,
    "candidateCount": 0,
    "returnedCount": 0,
    "message": "no evidence was returned by the knowledge provider; refusing to answer without sources",
    "candidates": []
  },
  "relevance": {
    "gate": "off",
    "applied": false,
    "policyVersion": "d1-3-relevance-gate-v1",
    "threshold": 0.35,
    "thresholdSource": "asset",
    "enabled": false,
    "tenantMatched": false,
    "candidateCount": 0,
    "returnedCount": 0,
    "filteredCount": 0,
    "topScore": null,
    "invalidConfig": []
  }
}
```

> `relevance` 的**完整字段集**为 `gate/applied/policyVersion/threshold/thresholdSource/enabled/tenantMatched/candidateCount/returnedCount/filteredCount/topScore/invalidConfig`（`KnowledgeRelevanceEcho`）；`invalidConfig` 为 D1-3-OBS 新增，合法配置时为空数组，配置非法时随响应与审计回显（§3.2）。早期版本示例省略了 `policyVersion/enabled/tenantMatched`，已补全（D8）。

> `threshold` 回显的是当前解析到的阈值（资产/环境），不代表 gate 生效；判定看 `relevance.gate/applied`。

### 6.3 证据

| 证据 | 结果 |
|---|---|
| 纯函数单测 `无证据：Provider 0 条 → NO_EVIDENCE（门关闭也拒答）` | PASS（[p1-d1-3-relevance-gate.test.mjs](../../governance/test/p1-d1-3-relevance-gate.test.mjs)） |
| 端到端集成 `D1-3 无证据拒答：Provider 返回 0 条 → NO_EVIDENCE（门关闭也拒答），审计记录策略版本` | PASS（[p1-runtime-resolve.test.mjs](../../governance/test/p1-runtime-resolve.test.mjs)） |
| 真实 RAGFlow `What is the capital of France` | gate off/0.30/0.35/0.40/asset-0.35 均为 `NO_EVIDENCE`、0 候选（§2.3） |
| 审计 | `outcome=PERMIT`、`reason_code=EVIDENCE_INSUFFICIENT`、`data_complete=false`、`item_count=0`；`details.refusal.reason=NO_EVIDENCE` |

### 6.4 消费方处理

- 收到 200 必须检查 `dataComplete`/`limitations`/`refusal`，不得只看 HTTP 状态或 `items.length`。
- `NO_EVIDENCE` 与 `BELOW_RELEVANCE_THRESHOLD` 都是「证据不足」；UI 可区分原因，但都按拒答处理。
- 不得把 `NO_EVIDENCE` 当成「该资产没有限制/没有内容」；应提示用户「当前知识库未检索到证据」。

---

## 7. 前置 f：生产范围、监控、回滚与演练

### 7.1 建议的启用范围（待 Human 批准）

| 维度 | 建议 | 理由 |
|---|---|---|
| 租户 | **仅 `tenant-a`**；`KNOWLEDGE_RELEVANCE_TENANTS=tenant-a` | 当前唯一有真实校准证据的租户；无 `*` |
| 资产 | **仅 `knowledge.mfg-quality@1.0.0`**；通过租户 + 资产声明阈值约束（当前 tenant-a 只有一个 PUBLISHED Knowledge build，见 §3.1 作用域粒度） | 其他资产未校准；不要跨资产复用 `0.35` |
| 语言/问法 | 若追求低误拒答，优先中文直问场景；**英文/跨语言问法在 `0.35` 下 100% 误拒答**，必须在产品上明示或先重新校准 | §2.5 |
| 阈值来源 | 优先使用**签名资产** `retrieval.scoreThreshold=0.35`（`thresholdSource=asset`），env 仅作临时覆盖 | §2.4 两种来源结果一致；减少 env 漂移 |
| 策略版本 | 首次生产启用建议 `d1-3-relevance-gate-v2`（区别于默认 v1） | 审计可识别生产策略 |
| 禁止 | 全局默认、`TENANTS=*`、对其他租户/资产隐式生效 | Human 明确禁止 |

> 如果 Human 接受「英文问法会被拒答」，可将范围限定为中文任务；如果不接受，则不能以 `0.35` 直接上线，需先做语言/资产维度的重新校准（例如按语言选择阈值或引入查询语言路由，属于后续变更）。

### 7.2 监控指标

数据源：`runtime_audit_event`（`action='knowledge.retrieve'`、`reason_code`、`data_complete`、`item_count`、`details.relevance`、`details.refusal`）。

| 指标 | 定义 | 建议用途 / 初始告警 |
|---|---|---|
| 拒答率 | `reason_code='EVIDENCE_INSUFFICIENT'` / 同租户同资产 resolve 总数 | 按租户/资产/原因拆分；>30% 持续 15 分钟告警（初始值，需基线后调整） |
| 误拒答代理 | 拒答后同一用户 10 分钟内换问法重试的比例；拒答会话的负面反馈/放弃率 | 无真实标注时的运营信号；>基线 2 倍告警 |
| `NO_EVIDENCE` 率 | `refusal.reason='NO_EVIDENCE'` 占比 | 突增通常意味着索引/Provider/ACL 问题；与 provider 错误联动 |
| top score 分布 | `details.relevance.topScore` 的 p50/p90/p95、min/max、低于阈值占比 | 分布整体下移 → 引擎/索引漂移或语言变化；用于重校准 |
| filteredCount / returnedCount | 过滤量、返回量 | 过滤比例长期过高 → 阈值过严；过低 → 阈值失效 |
| `SCORE_UNAVAILABLE` | 无 score 的 fail-closed | 任意出现都应告警（Provider 契约异常） |
| 配置校验失败（`invalidConfig`） | `details.relevance.invalidConfig`：`ENABLED_NOT_BOOLEAN` / `MIN_SCORE_NOT_IN_0_1` / `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`；运行时/启动 WARN 日志 `event=KNOWLEDGE_RELEVANCE_CONFIG_INVALID` | **已可观测（D1-3-OBS，2026-12-01）**：响应 `relevance` 与审计 `details.relevance` 均回显；`MIN_SCORE` 非法会明确告警「阈值回退 0、阈值过滤未生效」。配置笔误仍会导致 fail-open，故此项为告警级；**监控规则/导出器已实现（2026-12-02，见 [d1-3-production-readiness.md](d1-3-production-readiness.md) §2），生产面板/告警路由仍 NOT RUN** |
| Provider/PDP/ACL 错误 | `KNOWLEDGE_PROVIDER_UNAVAILABLE`、`PROVIDER_DENIED`、`KNOWLEDGE_ACCESS_DENIED` | 与拒答分开看；不计入拒答率 |
| 审计失败 | `AUDIT_UNAVAILABLE` / 503 | 立即告警；此时不返回内容（fail-closed） |
| 延迟 | resolve p95、Provider 耗时 | 阈值过滤本身不增加 Provider 调用；延迟异常看 Provider |

**禁止**：监控/日志写入查询原文、chunk 正文、模型提示词；只使用审计中的元数据与分数。

### 7.3 回滚方案

本策略是**纯读路径的配置开关**，无 schema/数据迁移。

| 项 | 方案 |
|---|---|
| 触发条件 | 误拒答率超批准上限、关键任务被误拒、top score 分布异常、审计/Provider 异常与策略相关 |
| 回滚动作 | 恢复变更前 `.env.prod` 备份（移除 `KNOWLEDGE_RELEVANCE_*`），`docker compose up -d governance` 重建容器；无需回滚数据库/资产 |
| 预期 RTO | 5–10 分钟（含备份校验 + healthz） |
| 影响面 | 仅影响之后的 resolve 请求；已签 Manifest/Session 不变；审计行保留 |
| 验证 | `healthz=200`；容器 env 无 `KNOWLEDGE_RELEVANCE_*`；抽查询响应 `relevance.gate=off`、`refusal=null`（除 NO_EVIDENCE）；`runtime_audit_event` 不再新增 `reason_code=EVIDENCE_INSUFFICIENT` |
| 数据处置 | 不删除审计/审批记录；测试夹具按 `p1-retained-test-assets-registry.md` 处置 |
| 回滚后 | 在变更单记录恢复的 env sha、策略版本、时间、验证证据；如需再次启用，重新走审批 |

**不采用**「只改 `MIN_SCORE` 降为 0」作为回滚：虽然阈值过滤关闭，`NO_EVIDENCE` 仍生效且 gate 仍显示 enforce，语义不干净；正式回滚应移除开关或 `ENABLED=false`。

### 7.4 演练

| 演练 | 状态 | 说明 |
|---|---|---|
| 功能级（进程内 off ↔ enforce 切换） | **已完成** | 同一批真实 Provider 结果在 `off/0.30/0.35/0.40` 下切换，证明判定可逆、无状态残留（§2.3/§2.4） |
| 配置级（生产/验收 `.env.prod` 开关 + 重建 + 回滚） | **NOT RUN** | 需要修改生产 env，Human 未批准；不得在本次执行 |
| 消费方级（UI 拒答展示 + Agent 终止） | **NOT RUN** | 尚未实现/验收（§4.5） |
| 故障注入（Provider 0 条 / 无 score / ACL 全拒绝） | 部分完成 | 单测/集成测试覆盖；真实 RAGFlow 仅覆盖 0 条（France） |

**生产启用前必须补做的演练**（验收环境，不写生产）：

1. 备份 `.env.prod`（sha256）→ 追加 `ENABLED=true`、`TENANTS=tenant-a`、`POLICY_VERSION=d1-3-relevance-gate-v2` → 重建 governance → `healthz`。
2. 用真实 Session 走 HTTP `POST /api/v1/runtime/resolve`（4 条原校准查询 + 至少 1 条英文 + 1 条无关），确认 200/refusal/审计。
3. 恢复备份 → `cmp` byte-identical → 重建 → 验证 `gate=off`、无新拒答审计。
4. 记录开窗/关窗时间、镜像/容器 ID、env sha、查询结果、回滚耗时。

### 7.5 生产启用门禁（Checklist）

> 2026-12-02 进展：监控规则/导出器、`MIN_SCORE` 配置门禁、Console/Agent 消费方守卫与展示组件已在 [`d1-3-production-readiness.md`](d1-3-production-readiness.md) 完成并有测试；**生产面板/告警路由、页面/Agent 运行时接线、HTTP e2e 仍 NOT RUN**，因此下列生产门禁项保持未勾选。

- [ ] Human 批准范围（租户/资产/语言）与可接受的误拒答上限
- [ ] 变更单 + 双人审批 + `.env.prod` 备份
- [ ] `policyVersion` 已定义并写入变更单
- [ ] 资产 `retrieval.scoreThreshold` 已签入目标版本（若用资产阈值）
- [ ] 监控面板/告警已上线（拒答率、top score、NO_EVIDENCE、Provider/ACL）；**规则/导出器代码就绪（2026-12-02），生产接线未完成**
- [x] 配置取值校验 + 告警代码已就位（D1-3-OBS：`relevance.invalidConfig` 响应/审计回显 + WARN 日志，`MIN_SCORE` 非法明确提示回退 0）；**生产监控规则接线仍 NOT RUN**；2026-12-02 增补配置门禁脚本与立即 critical 告警规则
- [ ] Agent/UI 已实现 [`d1-3-agent-refusal-termination.md`](../contracts/d1-3-agent-refusal-termination.md) 契约并验收；**守卫/展示组件/契约测试已就绪（2026-12-02），页面/Agent 运行时接线未完成**
- [ ] HTTP 端到端 + 回滚演练在验收环境通过（§7.4）
- [ ] 回滚负责人/窗口/证据路径已明确
- [ ] 首日 canary：仅 `tenant-a`，观察 24h，按 §7.2 指标设退出条件

---

## 8. 未覆盖项与待批准事项

| 项 | 状态 | 说明 |
|---|---|---|
| 扩展测试集（真实 RAGFlow，进程内 enforce） | **DONE** | §2；29 查询 × 5 模式，证据 sha256 已记录 |
| 配置权威矩阵 | **DONE（文档）** | §3；实现语义已核对代码 |
| Agent 终止性契约 / UI 展示 | **契约文档完成（v1.0）；消费方守卫/展示组件/11 契约测试完成（2026-12-02）；页面/Agent 运行时接线 NOT RUN** | §4；[d1-3-agent-refusal-termination.md](../contracts/d1-3-agent-refusal-termination.md)；[d1-3-production-readiness.md](d1-3-production-readiness.md) §3 |
| 拒答候选 ACL/元数据边界 | **DONE（文档 + 代码核对）** | §5；真实响应见原校准证据 |
| `NO_EVIDENCE` gate off 契约 | **DONE（测试 + 真实数据）** | §6；HTTP 200 由路由代码确认，HTTP 级断言 NOT RUN |
| 配置非法可观测性（D1-3-OBS） | **DONE（代码 + 测试）** | 响应/审计 `invalidConfig` + WARN 日志 + 审计 `details.sources`；见 [d1-3-observability.md](d1-3-observability.md)；监控规则/导出器见 [d1-3-production-readiness.md](d1-3-production-readiness.md) |
| 监控指标 | **设计完成；配置告警埋点 DONE；规则/导出器代码 DONE（2026-12-02）；面板/告警路由未接入** | §7.2；[d1-3-production-readiness.md](d1-3-production-readiness.md) §1/§2；需 ops 建面板/告警 |
| 回滚方案 | **完成** | §7.3；配置级回滚演练 NOT RUN |
| HTTP 入口端到端（含 refusal） | **NOT RUN** | 与 G1/HTTP shadow 同一边界；本次未改生产、未开 market 窗口 |
| 多租户/多资产/多语言阈值校准 | **NOT RUN** | 仅 1 租户/1 资产/4 文档；英文 3 条仅方向性 |
| 资产级 allowlist（只对指定 assetId 生效） | **未实现** | 当前只有租户 + 资产声明阈值；严格资产范围需代码/契约变更（§3.1） |
| `tsc --noEmit`（`governance`） | **PASS（exit 0）** | 2026-12-01 补跑（预审 D 项修正后复核）；仅类型检查，无构建产物 |
| `npm test` 全量 / 浏览器 UI | **NOT RUN** | 本次只跑 D1-3 相关测试；文档改动不影响构建 |
| 生产 `.env.prod` 变更 | **NOT RUN（禁止）** | Human 暂不批准生产启用 |

**需要 Human/评审明确的事项**：

1. 是否接受 `tenant-a` 中文主场景下 `0.35` 的误拒答（中文直问 0/10；含同义问法 1/13；英文 3/3 拒答）。
2. 生产启用范围是否限定为「`tenant-a` + `knowledge.mfg-quality@1.0.0` + 中文问法」；英文/跨语言是否明确不支持或另行校准。
3. 是否要求阈值之外的证据判定（例如答案覆盖度、引用句校验）再上线，而不是仅靠相似度阈值。
4. 拒答候选来源是否对最终用户展示，还是仅内部排障可见。
5. 审计语义是否维持 `PERMIT + EVIDENCE_INSUFFICIENT`，还是需要独立 outcome（当前实现为前者）。
6. 回滚演练与 HTTP 端到端验收的窗口与负责人。

---

## 9. 评审后修订记录（2026-12-01：D1–D10 全部关闭）

预审来源：[d1-3-review-qa-sec-precheck.md](d1-3-review-qa-sec-precheck.md)（原结论 **NEEDS WORK**，4 项 P2 + 6 项 P3）。本节逐项记录修正与关闭证据。**全部为文档/口径修正：未改代码、未改测试、未改契约、未改生产。**

| ID | 预审问题（摘要） | 本次修正 | 位置 |
|---|---|---|---|
| D1（P2） | 非法 `MIN_SCORE` 被写成「回退资产/0」 | 改为：非法 `MIN_SCORE` → 阈值 `0`、`thresholdSource=none`、`applied=false`，**资产阈值不再兜底**；并明确「env 笔误会静默关闭阈值过滤（fail-open），必须按告警级事件处理」+ 补偿控制 | §3.2 第 2/3 条 |
| D2（P2） | 称非法配置「会出现在 `relevance.invalidConfig`」 | 改为：`invalidConfig` 只在内部 `KnowledgeRelevancePolicy`，**响应 `relevance` 与审计 `details` 都不含 → 当前不可观测**，需埋点/跟单；补 §7.2 指标行与 §7.5 门禁项 | §3.2 第 3 条、§5.3、§7.2、§7.5 |
| D3（P2） | 基线误标为 `992e64d` | 改为**实现提交 `8107fa3`**；`992e64d` 标注为纯文档提交（评审包撰写基线） | 文档头 |
| D4（P2） | §6.1 把「ACL 全过滤为空」并入 `NO_EVIDENCE` | 删去该口径：仅 Provider **真实返回 0 条**才是 `NO_EVIDENCE`；ACL 全拒 → `PROVIDER_DENIED`（optional 时 `refusal=null`）、required 时 403；与 §5.1/代码 L542-553 对齐 | §6.1 |
| D5（P3） | 「`992e64d` 同一文件 25/25」错 | 改为：`8107fa3` 25/25；`992e64d` 31/31；HEAD 35/35 | §2.6 |
| D6（P3） | 「含未提交的 G1/受众注册增补」已过期 | 改为「已提交（`b3a3b5d`）」，并注明工作区该文件无改动 | §2.6 |
| D7（P3） | 「`ENABLED` 严格等于 `true`」 | 改为「去空白 + 转小写后等于 `true`」（`TRUE`/` true ` 也开启） | §3.1、§3.2 第 1 条 |
| D8（P3） | §6.2 示例缺 `policyVersion/enabled/tenantMatched` | 示例补全 3 个字段，并注明 `relevance` 完整字段集 | §6.2 |
| D9（P3） | 证据 sha/大小与本机副本不一致 | 增补指纹说明：治理面 221,655 B / `54e9e875…`；仓库副本 221,662 B / `7ce39d32…`，差 7 B、非同一字节流，仅作复算输入 | §2.1、附录 A |
| D10（P3，前瞻） | ADR-0022 `tenant_config` 层未体现 | §3.1 增一行「DB `tenant_config` 层（当前仅 `market.subscription.required`，不含 relevance 键）」+ 说明：**不改变 D1-3 结论**；若迁移该层需扩矩阵与生产核对清单 | §3.1 |

**修正后复核（2026-12-01，本机 Node 24.19.0，`governance/`）**：

| 命令 | 结果 |
|---|---|
| `node --import tsx --test test/p1-d1-3-relevance-gate.test.mjs` | **tests 10 / pass 10 / fail 0** |
| `node --import tsx --test test/p1-runtime-resolve.test.mjs` | **tests 35 / pass 35 / fail 0** |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0** |
| `git status --short -- governance/src governance/test` | 无输出（代码/测试无改动，确认本次纯文档修正） |

结论：**D1–D10 已修 → READY FOR HUMAN REVIEW；生产启用仍暂不批准**，直到 §7.5 门禁（监控接线、Agent/UI 契约、配置级演练、HTTP 端到端、配置校验告警）全部满足。

---

## 附录 A：证据与代码索引

| 项 | 路径 |
|---|---|
| 策略实现 | [governance/src/knowledge/relevance-gate.ts](../../governance/src/knowledge/relevance-gate.ts) |
| resolve 接入 | [governance/src/delivery/runtime-resolve.ts](../../governance/src/delivery/runtime-resolve.ts)（P9 后 gate、P10 审计、HTTP 路由） |
| 纯函数测试 | [governance/test/p1-d1-3-relevance-gate.test.mjs](../../governance/test/p1-d1-3-relevance-gate.test.mjs) |
| 端到端测试 | [governance/test/p1-runtime-resolve.test.mjs](../../governance/test/p1-runtime-resolve.test.mjs) |
| 原始 tenant-a 校准 | [p1-d1-3-relevance-refusal.md](p1-d1-3-relevance-refusal.md) |
| 契约 | [phase2-p1-manifest-knowledge-context.md](../contracts/phase2-p1-manifest-knowledge-context.md) §4 |
| 扩展集证据（治理面） | `/opt/eaagp/evidence/d1-3/extended-20261130/extended-eval.log`（`sha256=54e9e875…f279`） |
| 扩展集证据（仓库副本） | `.tmp/d1-3-review-20261130/extended-eval.jsonl`（221,662 B，`sha256=7ce39d32…ee2d`；stdout 重定向产物，与治理面日志差 7 B，仅作复算输入，见 §2.1） |
| 原始校准证据（治理面） | `/opt/eaagp/evidence/d1-3/relevance-calibration.log` 等（见原文档 §3.4） |
