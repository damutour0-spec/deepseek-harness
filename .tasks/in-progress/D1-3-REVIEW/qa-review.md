# D1-3-REVIEW 交叉复核报告（Kimi QA，2026-12-03）：PASS

结论：PASS。对 d1-3-review 分支 bf1ff0d 的 readiness-report.md 只读交叉复核，四条背景声明全部核实成立，无夸大、无漏报。

## 1. 数据核对
报告 §2.1 全部数字与 d1-3-production-review-package.md §2.3/§2.4 逐项一致：0.35 误拒 4/18=22.2%、无关 6/6（含 1 条 gate off 也拒的 NO_EVIDENCE）、0.30→16.7% 且放过 0.3303 伪相关、0.40→38.9%、中文直问 0/10 余量 0.0348、同义余量 0.0031、可回答 min 0.2273 < 无关 max 0.3303 分离区间为空、Evidence Recall 81.0%=17/21；数字已经 2026-12-01 QA/SEC 预审独立复算确认。原始 4 条校准与 p1-d1-3-relevance-refusal.md §3.2 一致；"tenant-a 校准仅支撑该资产中文直问窄范围"与评审包 §2.5/§7.1 一致。分母、文档级 ground truth、单引擎版本等边界均如实保留。

## 2. git 核实（独立重跑）
8107fa3 是 92f05d7 祖先（门在镜像内）；3cf7b0b 是祖先但被 92f05d7 revert——92f05d7 与 C1 树的 KnowledgeRelevanceEcho 均止于 topScore、无 invalidConfig；5e2a18c 不是 92f05d7 祖先；92f05d7 是 feat/c1-clean-candidate 祖先；C1 树无 relevance-observability.ts、无监控脚本、无 console 消费方文件；origin/feat/c1-clean-candidate=56a231b（QA 归档 PASS），代码 tip f59e60c；diff 92f05d7..f59e60c 治理面 23 文件，含 runtime-resolve.ts(+14/−3) 与 index.ts（118 行变动），不含 relevance-gate.ts；C1 diff 有 RUNTIME_IDENTITY_MODE（44 处）、KNOWLEDGE_RELEVANCE 0 处、未改 .env；fdc84d8 open-items 的 D1-3-PROD 行仍 DEFERRED；docker-compose 无 Prometheus。"与 C1 无语义冲突、有接线重叠、合并未做"成立。

## 3. H1–H14 与 NOT RUN
14 项覆盖评审包 §8 全部 6 个待决问题与 §7.5 十项门禁，外加耦合分析推出的 H5/H6/H9/H13/H14；每项有建议和备选，前置关系（H1→H5–H8）自洽，无矛盾。NOT RUN 标注诚实：未复测生产、未现场 sha256、未复算、未重跑测试、反向合并未做均明示；报告正确指出 §7.5 唯一勾选项只勾了仓库代码而非生产镜像。

## 4. 对"暂不启用"的独立意见：成立，且是证据下唯一自洽结论
(a) 数据上无分离区间，全局 0.35 误拒 22.2%、英文 100% 误拒；
(b) 现网镜像 48684e18/92f05d7 有门无 OBS，仅改 env 启用会回到非法 MIN_SCORE 静默 fail-open 且响应/审计/WARN 均不可观测；
(c) 消费方未接线，HTTP 200 拒答会被当成功答案；Human 2026-11-30 暂不批准与 DEFERRED 仍然有效。
窄 canary（tenant-a+单资产+中文直问，H5–H8 为硬前置）作为决策选项证据足够、作为批准不够。

## P3 观察（不阻断）
§3.3 称 runtime-resolve.ts "+17/−若干"，实测 numstat +14/−3（17 为 --stat 总变动行数），结论不受影响；附录可补 3cf7b0b 祖先检查说明以免误读"祖先=代码在树中"；"tenant-a 只有一个 PUBLISHED build"为 2026-12-01 文档事实，H14 已覆盖其时效性。
