# D1-3 生产启用评审准备核对

- 任务：D1-3-REVIEW（只读分析 + 本目录文档；不改生产代码、不登录生产、不改 `.env.prod`）
- 日期：2026-12-03（Asia/Shanghai）
- 分析基线：`origin/feat/eaagp001-ontology-skill` = `fdc84d8`（2026-12-03）。D1-3 三份 ops 文档与工作区 `1824527` **字节相同**。`docs/ops/post-p1-open-items.md` 在 `fdc84d8` 上已更新 G-F1/G-F2/AP-2，**D1-3-PROD 行仍是 `DEFERRED`**。
- 生产镜像事实来源：[`ap-1-deployment-evidence.md`](../../../docs/ops/ap-1-deployment-evidence.md)（2026-12-02，镜像 `sha256:48684e18…` ↔ `92f05d7`）+ 本任务交接的 preflight。**本任务没有复测生产。**
- C1 候选：`origin/feat/c1-clean-candidate` = `56a231b`（QA 归档，代码 tip `f59e60c` / 最后一枚代码 `2967399`）。相对 `92f05d7` 只含 G1-B/G1-OL。交叉 QA PASS（`.tasks/in-progress/C1-CANDIDATE/qa-review-report.md`）。

## 核心结论

1. **现在不能生产启用。** Human 2026-11-30 的「暂不批准」仍然有效。评审包 §7.5 的生产门禁没有一项在生产侧关闭。
2. **`0.35` 不能做全局默认。** 同一资产上可回答最低分 `0.2273` 低于无关最高分 `0.3303`，单一阈值没有分离区间。扩展集 29 条里 `0.35` 误拒答 `4/18 = 22.2%`，无关 `6/6` 拒答。
3. **tenant-a 原始 4 条校准不能支撑「tenant-a 全部问法」启用。** 它只支撑该资产上 3 条已知中文直问。扩展集里中文直问 `0/10` 误拒，但同义问法最低分 `0.3334` 距无关上界只有 `0.0031`，并且低于 `0.35`；英文 `3/3` 误拒。局部启用若要发生，范围必须写成「tenant-a + `knowledge.mfg-quality@1.0.0` + 中文直问」，并明确英文/同义不在范围内。其他租户保持关闭。
4. **当前生产镜像已经包含 D1-3 门的默认关闭实现（`8107fa3`），不包含 D1-3-OBS（`3cf7b0b`）和监控/消费方代码（`5e2a18c`）。** 只改 env 就能打开阈值过滤，但非法 `MIN_SCORE` 会静默 fail-open，响应和审计都看不到 `invalidConfig`。C1 候选同样不含这两段代码。与 C1 **没有策略语义冲突**，**有** `runtime-resolve.ts` / `index.ts` / `p1-runtime-resolve.test.mjs` 的接线重叠。不要放进同一次 C1 enforce 窗口。
5. **`NO_EVIDENCE`（Provider 真 0 条）在 gate off 时已经拒答，并且这段代码在 `92f05d7` 里。** 生产启用要新打开的是 `BELOW_RELEVANCE_THRESHOLD`，不是「空结果不当完整答案」。

---

## 1. 生产启用还缺什么

状态口径：`DONE` = 仓库或已归档证据里完成；`NOT IN IMAGE` = 代码在集成分支、不在生产镜像 `92f05d7`；`NOT RUN` = 没有执行证据。本任务没有把仓库测试再跑一遍。

| 类别 | 已有 | 仍缺 | 启用前必须有的东西 |
|---|---|---|---|
| **范围** | 评审包建议仅 `tenant-a` + `knowledge.mfg-quality@1.0.0`；代码只有租户白名单，**没有 `*`**，也**没有资产 ID 白名单**（[`d1-3-production-review-package.md`](../../../docs/ops/d1-3-production-review-package.md) §3.1、§7.1） | Human 未批范围；语言/问法未批；tenant-a 若再发布另一个 `scoreThreshold > 0` 的 Knowledge 资产，会跟着同一租户开关生效 | 书面范围：租户、资产版本、语言/问法、误拒答上限。若要求「只此资产」，先做资产 allowlist（代码变更，本次未做） |
| **阈值** | 资产已签名 `retrieval.scoreThreshold=0.35`；`enforce-asset-0.35` 与 env `0.35` 在 29 条上逐项一致；`policyVersion` bump 规则已写（§3.3） | 没有变更单、没有 `d1-3-relevance-gate-v2`、没有批准的误拒答上限。`0.30` 会回答同领域伪相关「镜筒1的销售价格」（top `0.3303`） | 选定阈值来源（建议资产声明、env 不写 `MIN_SCORE`）、版本号、可接受的误拒答上限和退出条件 |
| **样本校准** | tenant-a 原始 4 条（2026-11-30）：3 条中文可回答 top `0.5064 / 0.5029 / 0.4890`，1 条无关 `0.2167` 拒答。扩展 29 条 × 5 模式已做，QA 预审复算与文档一致 | 多租户、多资产、多语言重校准 **NOT RUN**。英文只有 3 条。Ground truth 是文档级，不是答案正确性。分数绑在引擎 `ds-8201d59d73d7` | 启用范围内的问法必须被样本覆盖。换引擎/重建索引后阈值作废，需重校准。其他租户在各自样本出来之前不得打开 |
| **监控告警** | D1-3-OBS：响应/审计 `invalidConfig` + WARN（`3cf7b0b`）。监控纯函数、Prometheus 文本、CLI、`MIN_SCORE` 门禁脚本、告警规则（`5e2a18c`，见 [`d1-3-production-readiness.md`](../../../docs/ops/d1-3-production-readiness.md)） | **两段都不在生产镜像，也不在 C1 候选。** Grafana/告警路由 **NOT RUN**。真实流量基线 **NOT RUN**。`deploy/docker-compose.yml` 没有 Prometheus。生产 `.env.prod` 上的非法 `MIN_SCORE` 告警 **NOT RUN**（禁止改生产 env） | 先把 OBS + 监控代码放进将要部署的镜像，再在验收环境接 cron/日志告警。规则初始值：拒答率 >30% 持续 15 分钟；`SCORE_UNAVAILABLE` 与 `MIN_SCORE_NOT_IN_0_1` 立即 critical。canary 后再调 |
| **回滚演练** | 方案已写：恢复 `.env.prod` 备份、重建 governance、预期 RTO 5–10 分钟、无 schema 回滚（§7.3）。进程内 off↔enforce 可逆 **DONE** | 配置级演练（备份 sha → 打开 → HTTP → 恢复 byte-identical）**NOT RUN**。HTTP `POST /api/v1/runtime/resolve` 端到端 **NOT RUN**。消费方级演练 **NOT RUN**。回滚负责人和窗口未指定。C1-AC8（PR #3，2026-12-03）是 C1/身份的非生产演练，**不是** D1-3 开关演练 | 验收环境按 §7.4 做完一次，记录 env sha、镜像 digest、开/关窗时间、回滚耗时。生产窗口另批 |
| **SEC** | 2026-12-01 QA/SEC **预审**：D1–D10 已关，结论 **READY FOR HUMAN REVIEW**，生产仍不批准（[`d1-3-review-qa-sec-precheck.md`](../../../docs/ops/d1-3-review-qa-sec-precheck.md)）。ACL 顺序与候选字段白名单已与代码核对。`NO_EVIDENCE` ≠ ACL 全拒绝 | **没有**一份像 G-F1/G-F2 那样的「生产启用 SEC 准入」签署。候选元数据是否给最终用户看，Human 未定。审计仍是 `PERMIT + EVIDENCE_INSUFFICIENT`，未决是否要独立 outcome。非法 `MIN_SCORE` 的 fail-open 在**当前生产镜像上不可观测**（Echo 没有 `invalidConfig`） | 启用前补一次 SEC 签署，对象是「即将部署的镜像 + 批准范围 + 候选暴露决定」，不是再签一遍 2026-12-01 的文档预审 |
| **Human 授权** | 2026-11-30：实现与 tenant-a 校准通过，评审准备批准，**生产启用暂不批准**。2026-12-03 清单仍是 `DEFERRED`。AP-2（`market.subscription.required` 的 tenant-a 行）已 CLOSED，**没有**把 `KNOWLEDGE_RELEVANCE_*` 放进 `tenant_config` | 变更单、双人审批、`.env.prod` 备份、首日 canary 24h、退出条件，全部未批。本任务交接：gate off，`.env.prod` 中 `KNOWLEDGE_RELEVANCE_*` 0 行 | 单独的生产变更授权。不能用 AP-1、AP-2 或 C1 的授权代替 |

消费方补一行，因为它卡在「监控告警」和「Human」之间：契约 v1.0、`runtimeRefusal.ts` 守卫、`KnowledgeRefusalNotice` 与 11 个契约测试在 `5e2a18c`（仓库 **DONE**，镜像 **NOT IN IMAGE**）。Console **没有** Runtime Resolve 页面，Agent 运行时接线 **NOT RUN**。未接线就打开门，HTTP 200 的拒答会被当成成功答案。

---

## 2. 阈值建议

### 2.1 `0.35` 不能全局：证据

数据来自 2026-11-30 治理面进程内 enforce（真实 RAGFlow，不写生产 env）。治理面日志 `/opt/eaagp/evidence/d1-3/extended-20261130/extended-eval.log`，`sha256=54e9e875482a543059664c499e6f89a02fdc36641a5bb5a02f497b01dc00f279`，221,655 bytes。仓库副本 `.tmp/d1-3-review-20261130/extended-eval.jsonl` 差 7 字节（`7ce39d32…`），**不是同一字节流**，只能复算。QA 预审用副本复算，与评审包 §2.3/§2.4 逐项一致。本任务**没有**重读治理面日志，也**没有**重跑复算。

| 事实 | 数字 | 含义 |
|---|---|---|
| 可回答 top score | min **0.2273**（英文 packaging）/ p50 0.4163 / max 0.5866 | |
| 无关 top score | max **0.3303**（镜筒1销售价格）；1 条无候选 | 可回答最低分 < 无关最高分，**分离区间为空** |
| `0.35` | 误拒答 **4/18 = 22.2%**；Evidence Recall 81.0%（17/21）；无关 **6/6**；边界 0/5 | 全局误拒答就是这 22.2% |
| 这 4 条误拒 | 英文 3 条 top `0.2273 / 0.2588 / 0.2904`；中文同义 1 条 `0.3334` | gate off 时 18/18 都命中 ground-truth 文档。误拒是阈值，不是没检索到 |
| `0.30` | 误拒答 3/18 = 16.7%；无关 5/6 | 放过「镜筒1的销售价格」（`ok(6)`，top 0.3303） |
| `0.40` | 误拒答 7/18 = 38.9% | 更差 |
| 中文直问 @ `0.35` | 0/10 误拒；最低分 `0.3651`；与无关上界余量 `0.0348` | 只有这一子集分开了 |
| 中文同义 @ `0.35` | 1/3 误拒；`0.3334` 距无关上界 **0.0031** | 阈值附近很脆，不能叫「中文已校准」 |
| 英文 @ `0.35` | **3/3 误拒** | 不能把 `0.35` 用于英文/跨语言 |
| 高分 ≠ 可回答 | `bd-barrel-material` top `0.4612`，语料没有镜筒材质 | 阈值不是事实性保证 |
| 资产阈值回退 | `ENABLED=true` 且不传 `MIN_SCORE` 与显式 `0.35` **29 行一致** | 生产可以优先用已签名资产阈值，少写 env |

任何单一阈值都不能同时「不误拒全部可回答」和「拒掉全部无关」。这不是网格没取到中间值：`0.2273 < 0.3303`，中间没有能同时满足两组的数。

### 2.2 tenant-a 校准能不能支撑 tenant-a 局部启用

**不能支撑「打开 tenant-a 即可」。** 可以支撑一次更窄的 canary，而且只有在 Human 接受下面的损失时。

| 证据 | 能支持的说法 | 不能支持的说法 |
|---|---|---|
| 原始 4 条（完整 `resolveRuntimeReference`，2026-11-30） | 该资产上 3 条指定中文问题在 `0.35` 返回正文；1 条跨域无关拒答 | 该租户的其他问法、其他资产 |
| 扩展 29 条（进程内 Provider + 同一纯函数；**不**覆盖 Session/PDP/ACL/HTTP） | 中文直问 10 条在 `0.35` 未误拒；无关 6 条全部拒答 | 同义问法、英文、跨文档边缘（`xdoc-sip-versions` top `0.3629`，过 `0.35` 但过不了 `0.40`） |
| 作用域 | 现状 tenant-a 只有一个 PUBLISHED Knowledge build，所以「只此资产」**今天**成立 | 以后新增 `scoreThreshold > 0` 的资产会自动套上同一开关 |

建议：若 Human 要局部启用，范围写成下面四条，缺一条就不打开。

1. `KNOWLEDGE_RELEVANCE_GATE_ENABLED=true`
2. `KNOWLEDGE_RELEVANCE_TENANTS=tenant-a`（禁止 `*`，代码也不认 `*`）
3. **不设** `KNOWLEDGE_RELEVANCE_MIN_SCORE`，用已签名 `retrieval.scoreThreshold=0.35`（`thresholdSource=asset`）
4. 产品明示：只覆盖该资产的**中文直问**；英文/跨语言会 100% 误拒；同义问法余量 `0.0031`，不在承诺内

`policyVersion` 用 `d1-3-relevance-gate-v2`，与默认 `v1` 分开。首日退出：拒答率 >30% 持续 15 分钟，或出现关键任务误拒，或 `invalidConfig` / `SCORE_UNAVAILABLE` 任一 critical。

分析师建议：**默认不启用。** 局部 canary 的证据只够写进决策选项，不够当成已经批准。

### 2.3 其他租户

保持关闭。没有第二份校准。禁止把 `0.35` 抄过去，禁止 `TENANTS=*`，禁止靠「资产声明了 0.35」在未进白名单的租户上生效（未进白名单时 `applied=false`）。每个新租户需要：自己的样本、自己的签名阈值、自己的 `policyVersion` bump、再次 Human 批准。

AP-2 已写入的生产 `tenant_config` 行是 `market.subscription.required`，不是相关性键。`origin/feat/eaagp001-ontology-skill` 的 `governance/src/config/tenant-config.ts` **没有** `KNOWLEDGE_RELEVANCE`。数据库今天开不了这道门。若以后把键迁进 `tenant_config`，只读核对 `.env.prod` 就不再充分（评审包 §3.1 D10）。那是另一次变更，不是这次启用的路径。

---

## 3. 部署耦合

### 3.1 三套树里有什么

本任务用 `git merge-base --is-ancestor`、`git grep`、`git diff --stat` 在对象库里核对，没有构建镜像，没有 SSH。

| 代码 | SHA | 生产镜像 `92f05d7`（`48684e18…`） | C1 候选 `92f05d7..f59e60c` | 集成分支 `fdc84d8` |
|---|---|---|---|---|
| D1-3 门，默认 off；`NO_EVIDENCE` 在 0 条时拒答 | `8107fa3` | **在**。`8107fa3` 是 `92f05d7` 的祖先。`relevance-gate.ts` 在。`KnowledgeRelevanceEcho` **没有** `invalidConfig` | **在**（C1 没改这个文件） | 在 |
| D1-3-OBS：Echo/审计 `invalidConfig`、WARN、启动告警、`details.sources` | `3cf7b0b` | **不在**。该提交是祖先，但干净候选把它 revert 掉了。`runtime-resolve.ts` / `index.ts` 没有 `warnInvalidKnowledgeRelevanceConfig` | **不在**。证据写明未挑选 `3cf7b0b` / `5e2a18c`。QA 复核：diff 无 `relevance-gate` 变更、无 observability 测试、无 relevance 监控 | **在** |
| 监控 CLI、告警规则、配置门禁、Console 拒答守卫/组件 | `5e2a18c` | **不在**（不是祖先） | **不在** | **在** |
| G1-B / G1-OL | `b3a3b5d` `443e6d3` `2c73c65` `3abd76f`（C1 上是 cherry-pick `ad2abd2` `c8b1962` `31c9e61` `93487ee` `2967399`） | **不在**（AP-1 未批，已剥离） | **在**。`audience-registry.ts`、`audit-throttle.ts` 存在。`governance/` diff 23 文件 | 在（跟随主线，不是 C1 那条干净分支） |

`92f05d7` 的 Echo 字段止于 `topScore`。集成分支的 Echo 才有 `invalidConfig`。所以「评审包说 invalidConfig 已可观测」指的是**仓库**，不是**当前生产镜像**。

### 3.2 启用需要的镜像 / 代码范围

只改 `.env.prod`、不换镜像：能在现网打开阈值过滤，因为门的代码已经在 `92f05d7`。代价是回到 2026-12-01 预审 D2：**非法 `MIN_SCORE` 把阈值打回 0、过滤关闭，响应和审计都没有 `invalidConfig`，也没有 WARN。** 评审包 §7.5 把这条标成已勾选，勾的是仓库代码，不是这张生产镜像。**不建议在 `48684e18` 上打开门。**

建议的启用镜像（仍默认 gate off，env 另批）：

- 基线 = **当时已经在跑的 governance**。今天是 `92f05d7`。若 C1 先部署，基线改成已部署的 C1 SHA，不能回头用 `92f05d7` 把 G1-B/G1-OL 盖掉。
- 加上 `3cf7b0b` 的运行时文件：`governance/src/knowledge/relevance-gate.ts`、`governance/src/delivery/runtime-resolve.ts`、`governance/src/index.ts`，以及对应测试。
- 加上 `5e2a18c` 的监控与消费方：`relevance-observability.ts`、两个 `governance/scripts/knowledge-relevance-*.mjs`、`p1-d1-3-monitoring.test.mjs`、`console/src/lib/runtimeRefusal.ts`、`console/src/components/runtime/KnowledgeRefusalNotice.tsx` 及测试。`5e2a18c` **不改** `relevance-gate.ts` / `runtime-resolve.ts` / `index.ts`，只往 `p1-runtime-resolve.test.mjs` 加断言。
- **不要**用集成分支 `fdc84d8` 当生产镜像。它同时带有 G1-B/G1-OL、AP-2 脚本和大量无关文档。部署它等于未经 C1 授权就把身份代码送进生产。

无 DDL。D1-3-OBS 与监控代码都不做 migration。回滚是换回上一张镜像或撤掉 `KNOWLEDGE_RELEVANCE_*` 后重建容器。

### 3.3 和 C1 候选的关系：没有语义冲突，有接线重叠

C1 候选 = `92f05d7` + G1-B/G1-OL（代码 tip `2967399`，文档 tip `f59e60c`，QA `56a231b`）。它**故意不含** D1-3-OBS。

| 维度 | 结论 |
|---|---|
| 行为 | 不冲突。G1-B 改的是 resolve 的受众选择（谁能调）。D1-3 改的是 P9 之后的证据判定（调通之后返回什么）。门默认仍是 off。C1 的 `RUNTIME_IDENTITY_MODE` 与 `KNOWLEDGE_RELEVANCE_*` 不是同一组键 |
| Schema / env | 不冲突。两边都没有为对方新增迁移。C1 候选没有改 `.env` |
| 同文件 | **有重叠，合并未执行（NOT RUN）。** `92f05d7..f59e60c` 改了 `runtime-resolve.ts`（+17/−若干）和 `index.ts`（G1 接线，统计 118 行量级）。`3cf7b0b` 也改这两个文件（告警调用 + `details.sources`）。`p1-runtime-resolve.test.mjs` 被 C1（约 +140）和 `5e2a18c`（+19）同时改过。`relevance-gate.ts` 本身 C1 **没改**，OBS 补丁落在这个文件上的冲突面更小 |
| 历史 | AP-1 从同时含两边的树上 **revert** OBS 时，代码冲突不在 gate 文件，README 有 1 处冲突（[`ap-1-scope-analysis.md`](../../../docs/ops/ap-1-scope-analysis.md) §5.2）。C1 正向 cherry-pick G1 到已剥离 OBS 的 `92f05d7` 上，后续四枚自动合并（C1 证据）。反方向（把 OBS 补回已含 G1 的 C1 树）**本任务没有做** |
| 窗口 | 冲突在运维上：同一次变更里既切 `enforce` 又打开相关性门，401 与拒答混在一起，回滚分不清。C1 enforce 与 D1-3 启用都要单独授权（`fdc84d8` 的 open-items §5.7 仍这么写） |

建议顺序：

1. C1 若先上：只部署 C1 候选镜像，**不要**带 `KNOWLEDGE_RELEVANCE_*`，不要把 `fdc84d8` 整分支当 C1 镜像。
2. D1-3 镜像另做：以**已部署 SHA** 为基线，重放 `3cf7b0b` + `5e2a18c`，冲突在专用提交里解决并留下 diff。镜像部署时门仍然 off。
3. env 启用再单独开窗，而且只在 §7.5 其余项完成之后。

把 D1-3-OBS 塞进 C1 候选再一起 enforce：**不建议。** 范围、回滚和 SEC 签署会缠在一起。

---

## 4. 给 Human 的决策点

每项第一条是分析师建议。

| # | 决策 | 建议 | 其他选项 |
|---|---|---|---|
| H1 | 现在是否生产启用 | **不启用。** 维持 `DEFERRED` / gate off | 批准「准备镜像但 env 仍 off」；或批准下面 H2 的窄 canary（前置见 H5–H8，缺一不可） |
| H2 | 范围 | 若将来启用：**仅** `tenant-a` + `knowledge.mfg-quality@1.0.0` + **中文直问**。英文写明不支持。同义问法不承诺 | 等语言维阈值或覆盖度判定后再说（更稳，周期更长）；把 `0.35` 做成全局或 `TENANTS=*` —— **证据否决，不要选** |
| H3 | 可接受的误拒答 | 窄范围下接受中文直问样本 `0/10`，并接受同义/英文**不在承诺内**。canary 退出线：拒答率 >30% 持续 15 分钟 | 连 22.2% 的总体误拒答也不接受，则连窄 canary 也不要开，先重校准 |
| H4 | 阈值来源 | 用已签名资产 `0.35`，env **不写** `MIN_SCORE`，`policyVersion=d1-3-relevance-gate-v2` | env 显式 `MIN_SCORE=0.35`（多一个笔误就 fail-open 的面）；或放弃单阈值 |
| H5 | 镜像 | **不要**在现网 `48684e18` / `92f05d7` 上只改 env。新镜像 = 已部署基线 + `3cf7b0b` + `5e2a18c`，部署时门仍 off | 把 OBS 并进 C1 候选后一次部署 —— 不建议（见 §3.3） |
| H6 | 与 C1 的顺序 | C1 enforce 与 D1-3 启用**分窗**。C1 先上则 D1-3 镜像 rebase 到 C1 SHA，不回 `92f05d7` | 同一窗口两件事一起做 —— 不建议 |
| H7 | 消费方 | 启用前，Runtime Resolve 的页面或 Agent **必须**接上 `runtimeRefusal.ts` + `KnowledgeRefusalNotice`，并有一条真实拒答演示。未接线则不打开门 | 只开 API、靠调用方自觉 —— 仅当能证明没有把 HTTP 200 当成功答案的调用方。当前没有这份证明 |
| H8 | 监控与回滚 | 验收环境先接告警（至少 `invalidConfig` WARN、拒答率、`SCORE_UNAVAILABLE`），并按 §7.4 做完配置级回滚演练。生产窗口另批 | 生产首日靠人工看审计 —— 不建议；非法配置会 fail-open |
| H9 | 其他租户 | 全部保持关闭，直到各自有校准和另一次批准 | 复制 tenant-a 的 `0.35` —— **不要** |
| H10 | 候选元数据是否给最终用户 | **不给。** `sourceRef` / `score` / `chunkId` 只留内部排障。UI 不渲染候选 | 给已授权调用方看 top 1–3 的来源元数据，仍不给正文 |
| H11 | 审计 outcome | 维持 `PERMIT + reason_code=EVIDENCE_INSUFFICIENT`。不为此改契约 | 新增独立 outcome —— 另一次契约/代码变更，不放进这次启用 |
| H12 | 阈值是不是事实保证 | **不是。** 高分未覆盖（镜筒材质 top `0.4612`）仍然会当有证据返回。窄 canary 必须在变更单里写上这句 | 等「答案覆盖度 / 引用句校验」做完再启用 —— 更稳，仓库里还没有这项 |
| H13 | SEC 签署对象 | 对「H5 的镜像 + H2 的范围 + H10 的暴露决定」做一次新的 SEC 签署。2026-12-01 文档预审不能代替 | 把预审 READY FOR HUMAN REVIEW 当成生产准入 —— **不要** |
| H14 | 资产白名单 | 窄 canary 接受「今天 tenant-a 只有这一个 PUBLISHED Knowledge build」。变更单写明：再发布第二个 `scoreThreshold > 0` 的资产前必须停下来 | 启用前先做资产 ID allowlist（要改代码和契约，周期更长，范围更干净） |

---

## 5. NOT RUN 与证据边界

本任务做了的：

- 读 `docs/ops/d1-3-production-review-package.md`、`d1-3-production-readiness.md`、`d1-3-observability.md`、`post-p1-open-items.md` 的 D1-3-PROD 行（并对照 `fdc84d8` 上该行未改）。
- 用 git 核对 `8107fa3` / `3cf7b0b` / `5e2a18c` / `92f05d7` / `f59e60c` / `fdc84d8` 的祖先关系和 `invalidConfig`、监控文件、G1 文件是否存在。
- 读 C1 证据 `61f6583:.tasks/in-progress/C1-CANDIDATE/candidate-evidence.md` 与 QA `56a231b` 的报告。
- 确认 `fdc84d8` 的 `tenant-config.ts` 不含 `KNOWLEDGE_RELEVANCE`。

本任务没有做的（全部保持 **NOT RUN**，不得写成已验证）：

| 项 | 边界 |
|---|---|
| 生产 SSH、容器 env、`.env.prod` 行数、healthz、镜像 digest | 沿用 2026-12-02 AP-1 证据（`KNOWLEDGE_RELEVANCE_` 键 0、镜像 `48684e18…`、`.env.prod` `044eb636…` / 46 行）和本任务交接的 preflight。**2026-12-03 没有复测。** AP-2 证据称未改 `.env.prod` / 容器 env，但不能代替本任务的现场核对 |
| 治理面扩展日志 sha 的现场 `sha256sum` | 沿用评审包与 2026-12-01 预审记录的 `54e9e875…`。仓库副本差 7 字节 |
| 29 条指标复算、`p1-d1-3-*` 测试、`tsc`、Console vitest | 沿用文档中的历史结果（gate 10/10、observability 6/6、monitoring 8/8、runtime-resolve 35/35、console 11/11）。本任务未重跑。全量 `npm test` 与浏览器 UI 历史上就是 **NOT RUN** |
| HTTP 端到端、配置级回滚演练、生产告警路由、页面/Agent 接线 | **NOT RUN**（评审包 §7.4/§7.5、readiness §5） |
| 把 `3cf7b0b` 合并进 C1 树 | **NOT RUN**。§3.3 的「接线重叠」是 diff 统计，不是一次成功的合并 |
| 镜像构建与部署 | **NOT RUN**。禁止项，未执行 |
| 多租户/多资产/英文阈值 | **NOT RUN**。英文 3 条只说明方向 |
| 新的 SEC 生产准入签署 | **不存在**。现有的是文档预审 |

数字边界（引用时必须带上）：

- 误拒答率的分母是 **18 条明确可回答**，不含 5 条边界、不含 6 条无关。
- 无关 `6/6` 含 1 条 gate off 也拒的 `NO_EVIDENCE`（法国首都，0 候选）和 5 条阈值拒答。
- Evidence Recall 是文档是否出现在返回项里，分母 21，**不是**答案对不对。
- 样本是 1 个租户、1 个资产、4 个文档 / 39 chunks、29 条查询。不是语言基准。

---

## 附录：核对命令（只读）

```text
git merge-base --is-ancestor 8107fa3 92f05d7          # exit 0，门的实现在干净候选祖先里
git merge-base --is-ancestor 3cf7b0b 92f05d7          # exit 0，但是被 revert；Echo 无 invalidConfig
git merge-base --is-ancestor 5e2a18c 92f05d7          # exit 1，监控/消费方不在生产候选
git merge-base --is-ancestor 92f05d7 feat/c1-clean-candidate   # exit 0
git diff --stat 92f05d7..f59e60c -- governance        # 23 files；含 runtime-resolve.ts 与 index.ts；不含 relevance-gate.ts
git grep invalidConfig 92f05d7 -- governance/src/delivery/runtime-resolve.ts
                                                      # 无匹配
git grep -n KNOWLEDGE_RELEVANCE origin/feat/eaagp001-ontology-skill -- governance/src/config/tenant-config.ts
                                                      # 无匹配
```

`92f05d7:governance/src/knowledge/relevance-gate.ts` 的 `KnowledgeRelevanceEcho` 终于 `topScore`。`fdc84d8` 上同一接口才有 `invalidConfig`。
