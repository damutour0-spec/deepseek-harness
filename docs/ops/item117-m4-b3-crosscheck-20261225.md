# item 117 / M4-B3：B 侧 PR #171 与 A/C PR #169 互核（2026-12-25）

A/C 只读核对了 B 侧隔离证据 PR #171，对照已合入的 A/C PR #169（merge `0d4e0d2`）。**所核对 head 是 `105dda04ec720fdf91adf582b65ebd1e059ed2c1`。** 它在 `060418a` 上只改了 `docs/ops/item117-m4-b3-evidence-20261225.md`；脚本和 `results.json` 未变。没有改 B 分支，没有改产品，没有合并，没有接触生产节点。这不是 M4 通过，也不是生产准入。

逐项对照、差异表和复跑原文在 `.tasks/in-progress/ITEM117-M4-B3-CROSSCHECK/report.md`。

## 结论

互核 **PASS**（head `105dda0`）。B 的 `results.json` 与报告一致：15 PASS / 0 FAIL / 7 NOT RUN。独立复跑同一脚本（检出 `060418a`，embedded PostgreSQL 18.4，Node v24.19.0）退出码 0，仍是 15 / 0 / 7。`105dda0` 没有改脚本，这次复跑仍然有效，没有为纯文档提交再跑。Docker 不可用，本次没有加跑 PG16；A/C #169 已经在 PostgreSQL 16.15 上 PASS。

空/空白 `evaluationRunId` 在 B 的产品 HTTP 上是 **422 `MF_INVALID_CONTEXT_ENTRY`**，节点同码，与 A/C #169 的 `remoteStatus=422` 一致。非法 `verificationDigest` 是 **`MF_BAD_DIGEST`**。`metadata` >8KiB 在治理 `normalizeReferenceEntry` 与节点同一函数里、在 digest / `evaluationRunId` 形状检查之前拒绝，码为 **`MF_INVALID_ENTRY`**，治理 HTTP 422。A/C #169 没有 >8KiB 用例，记为补充点，不是码值冲突。

单测是同一组文件：9 + 13 + 15 = 37/37。

## 差异与 follow-up

- 覆盖面互补：A/C 有 PG16.15、短 digest、缺字段、无身份 401；B 有产品路由上的 >8KiB 和带明示 PEP 注入的 E-03。负向不落 `market_session`。B 没有在 422 之后再数 shadow PEP 的 `authorization_decisions` 行。
- `105dda0` 补上的校验顺序与源码一致：禁止键，然后原始 metadata `>8192` 为 `MF_INVALID_ENTRY`（治理 HTTP 422，节点同码），然后白名单，然后 `MF_BAD_DIGEST` / 空 `evaluationRunId`。体积按丢弃未知键之前的原文计算。
- `node-agent/node-agent.mjs:218` 的 `NODE_CAPABILITIES` 没有 `context.provider.v1`。B 只在隔离 `node.capabilities` 夹具行声明。文档把这项交给 item 201，不阻断本证据。最近的 GitHub PR 列表里还没有对应的产品 PR。真实节点心跳不会因此上报该能力。
- mTLS 指纹头替身只在该隔离 LAB 可接受；真实 mTLS/CA/外部 RIT 仍是 NOT RUN。

## 未跑

生产 `node.win.1`、真实 mTLS/CA、真实 RAGFlow/ContextForge、外部 QMS/ERP、本次复跑的 PG16、node-agent daemon `main()`、DSH 真实 PEP 激活。PR #171 的 regression 在复核时仍 pending。
