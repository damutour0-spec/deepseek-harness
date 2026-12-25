# item 117 / M4-B3：B 侧 PR #171 与 A/C PR #169 互核（2026-12-25）

A/C 只读核对了 B 侧隔离证据 PR #171（`060418a`，相对产品基线 `4311dd9` 只有 LAB 脚本和证据），对照已合入的 A/C PR #169（merge `0d4e0d2`）。没有改 B 分支，没有改产品，没有合并，没有接触生产节点。这不是 M4 通过，也不是生产准入。

逐项对照、差异表和复跑原文在 `.tasks/in-progress/ITEM117-M4-B3-CROSSCHECK/report.md`。

## 结论

互核 **PASS**。B 的 `results.json` 与报告一致：15 PASS / 0 FAIL / 7 NOT RUN。独立复跑同一脚本（检出 `060418a`，embedded PostgreSQL 18.4，Node v24.19.0）退出码 0，仍是 15 / 0 / 7。Docker 不可用，本次没有加跑 PG16；A/C #169 已经在 PostgreSQL 16.15 上 PASS。

空/空白 `evaluationRunId` 在 B 的产品 HTTP 上是 **422 `MF_INVALID_CONTEXT_ENTRY`**，节点同码，与 A/C #169 的 `remoteStatus=422` 一致。非法 `verificationDigest` 是 **`MF_BAD_DIGEST`**。`metadata` >8KiB 在治理 `normalizeReferenceEntry` 与节点同一函数里、在 digest / `evaluationRunId` 形状检查之前拒绝，码为 **`MF_INVALID_ENTRY`**，治理 HTTP 422。A/C #169 没有 >8KiB 用例，记为补充点，不是码值冲突。

单测是同一组文件：9 + 13 + 15 = 37/37。

## 差异与 follow-up

- 覆盖面互补：A/C 有 PG16.15、短 digest、缺字段、无身份 401；B 有产品路由上的 >8KiB 和带明示 PEP 注入的 E-03。负向不落 `market_session`。B 没有在 422 之后再数 shadow PEP 的 `authorization_decisions` 行。
- `node-agent/node-agent.mjs:218` 的 `NODE_CAPABILITIES` 没有 `context.provider.v1`。B 只在隔离 `node.capabilities` 夹具行声明。真实节点心跳不会因此上报该能力，required CONTEXT 会被治理能力门拒绝。建议另开小 PR（常量、冻结测试、文档）。不阻断这份 LAB 证据。

## 未跑

生产 `node.win.1`、真实 mTLS/CA、真实 RAGFlow/ContextForge、外部 QMS/ERP、本次复跑的 PG16、node-agent daemon `main()`、DSH 真实 PEP 激活。PR #171 的 regression 在复核时仍 pending。
