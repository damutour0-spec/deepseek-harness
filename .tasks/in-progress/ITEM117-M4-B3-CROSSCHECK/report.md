# item 117 / M4-B3：A/C 对 B 侧 PR #171 的只读互核

- 日期：2026-12-25
- 复核工作区：`bristleworm`（先检出 `060418a` 复跑；随后按 PR #171 新 head 复核文档。证据提交在 `docs/item117-m4-b3-crosscheck-20261225`，基线 `0d4e0d2`）
- **所核对 head：`105dda04ec720fdf91adf582b65ebd1e059ed2c1`**（PR #171 当前 head）。父提交是 `060418a`。`git diff 060418a 105dda0` 只有 `docs/ops/item117-m4-b3-evidence-20261225.md`（+21 / -8）。脚本、`evidence/results.json`、`report.md`、`node-agent-host.mjs` 未变。
- B 侧：PR #171，`lab/item117-m4-b3-isolated-20261225`，OPEN。初核 `060418a` 时两条 `regression` 仍为 pending。
- A/C 侧：PR #169 已合入，merge `0d4e0d26c8c36298fb82cc6f1f5047d4229cee5c`，PR head `90e13c426c3d1253770312098db104d760923511`。该 merge 即当时 `feat/eaagp001-ontology-skill` 尖端。
- 产品基线：两边的父提交都是 `4311dd9`（PR #166）。`060418a` 相对 `4311dd9` 只增加 LAB 脚本、证据和一篇 ops 文档。
- 结论：**互核 PASS**。没有需要退回 PR #171 的产品缺陷。覆盖面有互补差异，能力声明是 follow-up。这不是 M4 通过，也不是生产准入。

未改 PR #171 分支，未改 B 线 worktree，未合并，未接触生产节点 `node.win.1`。

## 1. B 报告与 results.json

PR #171 的文件只有：

- `.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs`
- `.tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs`
- `.tasks/in-progress/ITEM-117-M4-B3-LAB/evidence/results.json`
- `.tasks/in-progress/ITEM-117-M4-B3-LAB/report.md`
- `docs/ops/item117-m4-b3-evidence-20261225.md`

`evidence/results.json` 与 `report.md` 一致：15 PASS / 0 FAIL / 7 NOT RUN，`defects` 为空，`claims.m4Pass=false`、`admission=false`。

| 事实 | results.json |
| --- | --- |
| 生成时间 | `2026-12-25T05:22:03.178Z`（当时 HEAD 仍是 `4311dd9`，随后才提交成 `060418a`） |
| DB | embedded PostgreSQL 18.4，`mfg_item117_m4_b3_lab` |
| PG16-Docker | NOT RUN。Docker API `npipe:////./pipe/dockerDesktopLinuxEngine` 不存在 |
| 鉴权 | `AUTH_DISABLED=false`，`AUTHZ_PEP_MODE` unset，`MARKET_*` 空 |
| 适配器 | `QMS_DB_MODE=mock`，`ERP_ADAPTER_MODE=mock`（脚本显式设置；CONTEXT 用例不调用这两条外部适配器） |
| 负向 HTTP | 空/空白 `evaluationRunId` → 422 `MF_INVALID_CONTEXT_ENTRY`；`sha256:not-a-digest` → 422 `MF_BAD_DIGEST`；>8KiB → 422 `MF_INVALID_ENTRY` |
| 会话行 | 四次负向前后 `market_session` 计数 1 → 1 |
| 正向读回 | `market_session=READY`，lease `ACTIVE`，Ready 证据 `READY`，E-01 `ALLOW` / `SESSION_CREATE_ALLOWED` |
| 单测 | tests 37 / pass 37 / fail 0 |
| 敏感值扫描 | 未见 PEM 私钥、`postgres://`、Bearer JWT、`JWT_SECRET` 原文 |

脚本走的是产品路径，不是把被测校验再写一份：

- 治理面：`buildGovernanceApp`，负向是 `POST /api/v1/market/sessions`。复跑返回的原文与 `governance/src/delivery/session-manifest.ts` 相同（`entries[3].metadata exceeds the 8192 byte limit`，`evaluationRunId must be a non-empty string when present`）。
- 节点：`node-agent-host.mjs` import 产品 `createNodeSessionProtocol`、`normalizeSessionEntries`、`loadSessionEntries`，经本地代理把 `X-Client-Cert-Fingerprint` 转给治理 HTTP。代理与 `pepEvidenceInjectedByLab=true` 在结果里写明。
- 真实 mTLS/CA、daemon `main()`、DSH 激活、生产节点、RAGFlow/ContextForge、外部 QMS/ERP 都标了 NOT RUN。

## 2. 与 A/C #169 的语义对照

A/C 证据：`.tasks/in-progress/ITEM117-M4-B3-A-C/` 与 `docs/ops/item117-m4-b3-ac-lab-20261225.md`。embedded 18.4 与 Docker PostgreSQL 16.15 两套都是 PASS。单测文件计数：`knowledge-reference.test.mjs` 9、`session-manifest.test.mjs` 13、`session-ready.test.mjs` 15，合计 37。与 B 的 37/37 是同一组文件。

| 检查 | B #171 | A/C #169 | 互核 |
| --- | --- | --- | --- |
| `verificationDigest` + 非空 `evaluationRunId` 回显 | PASS。治理 Manifest、节点 `loaded[].reference.metadata`、Ready 证据、DB 证据都有 | PASS。归一化、库存 Manifest、节点 metadata 都有 | 一致 |
| 未知键丢弃 | PASS。治理签发时丢掉 `unknownKey`；节点白名单同样丢掉 | PASS。未知键不算验证结果 | 一致 |
| `materialized=false` / `registered=true` / 无 path / 无正文 | PASS。产物目录无 CONTEXT 文件 | PASS。`fetchedTypes` 只有 SKILL，无 CONTEXT 文件 | 一致 |
| 空/空白 `evaluationRunId` | 治理 HTTP **422 `MF_INVALID_CONTEXT_ENTRY`**；节点同码 | 节点 `localCode` 与治理 lab HTTP `remoteStatus=422`、`remoteCode=MF_INVALID_CONTEXT_ENTRY` | 状态码和错误码一致 |
| 非法 digest | 治理 HTTP 422 `MF_BAD_DIGEST`（`sha256:not-a-digest`）；节点另拒大写 hex | 422 `MF_BAD_DIGEST`：非法串、大写、63 hex | 同码。A/C 多覆盖短 digest；B 的治理 HTTP 没有单独打短 digest / 大写 |
| >8KiB | 两侧 `MF_INVALID_ENTRY`；治理 HTTP 422 | **未覆盖** | A/C 补充点。代码两侧同层同码，见下节 |
| 负向不落会话 / 不授权 | `market_session` 1→1。未再数 `authorization_decisions` | lab HTTP 路径上 `authorization_decisions` 与 `market_grant` 保持 0，且不写会话 | 不矛盾。见差异表 |
| 单测 | 37/37 | 9/9 + 13/13 + 15/15 | 一致 |
| 是否称 M4 / 准入 | 否 | 否 | 一致 |

### >8KiB 发生在哪一层

`4311dd9` / `060418a` 上，节点 `node-agent/session-protocol.mjs` 与治理 `governance/src/delivery/session-manifest.ts` 的 `normalizeReferenceEntry` 顺序相同：

1. 条目形态：object、type、ref、version。
2. 条目自身 `digest`（`assertDigest`，坏则 `MF_BAD_DIGEST`）。这是条目 digest，不是 metadata 里的 `verificationDigest`。
3. delivery、mandatory，然后是 `indexBuildId` / `providerRef` / `accessScope`。
4. metadata 必须是对象；禁止正文键，CONTEXT 用 `MF_INVALID_CONTEXT_ENTRY`。
5. **原始** `metadata` 的 UTF-8 JSON 字节数 `> 8192` → 固定码 `MF_INVALID_ENTRY`。未知键此时还在对象里，计入体积。白名单丢弃发生在这一步之后。
6. 白名单拷贝之后才检查 `verificationDigest` 形状（`MF_BAD_DIGEST`）和空/空白 `evaluationRunId`（`MF_INVALID_CONTEXT_ENTRY`）。

治理侧 `fail(422, 'MF_INVALID_ENTRY', ...)`，所以 HTTP 是 422，不是只在节点里限制。节点没有 HTTP 状态，只抛同一错误码。B 的结果两边都记录了。A/C #169 没有 >8KiB 用例，记为 A/C 补充点，不是未文档化的码值冲突。

## 3. 独立复跑

在 `bristleworm` 检出 `060418a` 后执行：

```text
node .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs
```

Node v24.19.0。`governance/node_modules` 指向 A/C 工作区 goatfish 的已安装依赖，没有使用 B 线 worktree。Docker daemon 同样连不上，脚本按设计退回 embedded PostgreSQL 18.4。没有加跑 PG16；A/C #169 已有 PostgreSQL 16.15 PASS，这次环境补不上那一列。

复跑退出码 0：**15 PASS / 0 FAIL / 7 NOT RUN**。四条负向 HTTP 码与 B 提交的 `results.json` 相同，`market_session` 仍是 1→1，单测 37/37。复跑把 HEAD 记成 `060418a`（证据提交本身）；B 原结果记的是跑脚本时的 `4311dd9`。产品树没有别的差异。

原文：`rerun-console.txt`、`rerun-results.json`。

## 4. 差异表

| 编号 | 种类 | 内容 | 是否阻断 LAB 证据 |
| --- | --- | --- | --- |
| D1 | 互补 | B 的 PG16-Docker 为 NOT RUN；A/C 已在 Docker PostgreSQL 16.15 跑通同一语义。本次复跑 Docker 仍不可用，没有第三遍 PG16。 | 否 |
| D2 | A/C 补充 | A/C 未覆盖 metadata >8KiB。产品代码在治理与节点的同一函数、同一步骤返回 `MF_INVALID_ENTRY`；治理 HTTP 为 422。B 已实测。 | 否。留给 A/C 以后补用例即可 |
| D3 | 覆盖面 | A/C 多了：63 hex digest、缺 `indexBuildId`、缺 `providerRef`、无身份 Manifest 401 且不回显、键缺失的 `evaluationRunId` 仍被接受（历史 Manifest）。B 未单列这些。空串/空白才是 `MF_INVALID_CONTEXT_ENTRY`，与两边代码一致。 | 否 |
| D4 | 路径深度 | B 的正向/负向 E-01 走产品 `buildGovernanceApp`。A/C 的错误码来自 import 产品 `normalizeManifestEntries` 的 lab HTTP，`buildGovernanceApp` 只用于 healthz 200 与无身份 401。B 多做了 E-03 Ready，并写明 PEP 证据由 LAB 注入。A/C 把 E-03 标为 NOT RUN。 | 否。范围不同，声明如实 |
| D5 | 证据精度 | B 用 `market_session` 计数证明负向不落会话行。产品 `session-api.ts` 只在 `createSession` 成功后写 ALLOW，只在 403 写 DENY；这四次是 422，handler 不写会话绑定决策。`AUTHZ_PEP_MODE` unset 时全局 PEP 默认 shadow，路由级仍会记 decision 行。B 没有在负向之后查询 `authorization_decisions`。A/C 的 0 行是 lab HTTP 路径，不经过这条产品路由。 | 否。不是产品缺陷。若要写“负向零授权行”，需要补一次对 shadow PEP 行的计数 |
| D6 | follow-up | `node-agent/node-agent.mjs:218` 的 `NODE_CAPABILITIES` 只有 `ontology.artifact.v1` 与 `knowledge.reference.v1`，没有 `context.provider.v1`。冻结测试 `node-agent/test/ontology-node-capabilities.test.mjs` 锁的是这个列表。 | 否。见第 5 节 |

未发现 PR #171 把 mock 当成被测 CONTEXT 校验、写入生产路径，或把密钥留在证据里。

## 4b. `105dda0` 文档补充（源码核对）

`105dda0` 在证据文档新增「校验层次/顺序与错误码口径」，并改写能力声明与 mTLS 两句。对照 `4311dd9` 产品源码（该提交未改产品）：

- 治理 `session-manifest.ts:312-338` 与 node-agent `session-protocol.mjs:337-367` 的 metadata 顺序与文档一致：对象形态（CONTEXT 码 `MF_INVALID_CONTEXT_ENTRY`，KNOWLEDGE 码 `MF_INVALID_KNOWLEDGE_ENTRY`，治理 HTTP 422）→ 禁止键（文档所列 13 个键，大小写不敏感）→ 原始 `JSON.stringify(metadata)` UTF-8 `> 8192` 为 `MF_INVALID_ENTRY` → 白名单丢弃未知键 → `verificationDigest` / `indexBuildDigest` 为 `MF_BAD_DIGEST`，空或空白 `evaluationRunId` 为 context code。
- 体积按丢弃未知键之前的原始 metadata 计算。CONTEXT 白名单没有 `indexBuildDigest`，该键会在 digest 检查前被丢掉。这与文档一致。
- 能力声明仍是观察：`node-agent.mjs:218` 没有 `context.provider.v1`。文档改为「已另立 item 201，不阻断本证据」。最近的 GitHub PR 列表里没有对应的 item 201 产品 PR；这不改变源码事实，也不阻断 LAB。
- mTLS 句改为：指纹头替身只在本隔离 LAB 可接受，真实 mTLS/CA/外部 RIT 为 NOT RUN。与脚本和 NOT RUN 行一致。

因为脚本 blob 与 `060418a` 相同，先前在 `060418a` 上的 embedded PostgreSQL 18.4 复跑（15 / 0 / 7，退出码 0）仍然覆盖 `105dda0` 的可执行部分。没有为这次纯文档提交再跑一遍。

## 5. 能力声明（follow-up，不改产品）

治理面 `contextProviderDeliveryForNode`（`governance/src/delivery/capabilities.ts`）在节点已经上报 capabilities 数组、且其中没有 `context.provider.v1` 时，把 CONTEXT 能力门视为关闭。required CONTEXT（默认 required）会在签发时 409 `SM_REQUIRED_ENTRY_UNAVAILABLE`（`session-manifest.ts` 能力门）。能力来自 `node.capabilities`，由心跳写入，不由 LAB 夹具代替心跳。

B 的脚本在隔离 `node` 行直接写入 `['context.provider.v1', 'knowledge.reference.v1', 'ontology.artifact.v1']`（`run-item117-lab.mjs` 的夹具 INSERT）。它没有改 `NODE_CAPABILITIES`，也没有发心跳。因此：

- 隔离 LAB 能下发 CONTEXT，是因为夹具行，不是因为现行节点包会这样上报。
- 真实节点若只跑当前 `node-agent` 心跳，治理面会拒绝 required CONTEXT。M4-B3 真机或节点升级前，需要单独决定能力声明口径。
- 建议另开小 PR：把 `context.provider.v1` 加入 `NODE_CAPABILITIES`，改冻结测试，并在 P1-5 runbook 里写明。本互核不做这个产品改动。

## 6. 边界

两边都不称 M4 PASS，不称准入，不称 item 182 已验证，MARKET 保持关闭。

仍然 NOT RUN：生产 `node.win.1`、真实 mTLS/CA、真实 RAGFlow/ContextForge、外部 QMS/ERP、B 侧与本次复跑的 PG16、node-agent daemon `main()`、DSH 真实 PEP 激活。B 的 Ready PEP 是 LAB 注入。

PR #171 没有产品代码、迁移或开关。本互核同样只加证据。
