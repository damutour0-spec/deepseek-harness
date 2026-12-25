# item 117 / M4-B3 隔离 LAB（B 侧）报告

- 生成时间：2026-12-25T05:22:03.178Z
- 隔离标记：`isolated-lab-nonproduction`；数据库：`embedded-postgres` / PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit
- 治理面：`AUTH_DISABLED=false`；`AUTHZ_PEP_MODE=unset`；MARKET_*=
- node-agent：`1.0.0-p1-24`（base commit `4311dd9`）；本地真实会话协议进程 + mTLS 终止替身代理（X-Client-Cert-Fingerprint，非真实 mTLS/外部 RIT）
- 结论计数：PASS 15 / FAIL 0 / NOT RUN 7

| id | verdict | title |
|---|---|---|
| runtime-targets | PASS | 运行环境/目标（node-agent 4311dd9 基线、治理面、隔离 DB、AUTH_DISABLED=false、AUTHZ_PEP_MODE 未设置、MARKET_* 未开启） |
| positive-governance-e01-e02-manifest | PASS | 正向：真实治理 HTTP E-01/E-02 签发并下发带 verificationDigest/evaluationRunId 的 CONTEXT 条目；digest/签名有效 |
| positive-node-context-echo | PASS | 正向：本地真实 node-agent 进程 E-02 验签→装载→Ready：CONTEXT 回显 verificationDigest/evaluationRunId；materialized=false/registered=true/无 path |
| positive-unknown-key-dropped | PASS | 未知键不注入：ReleaseManifest 未知键在治理面规范化时丢弃；节点侧白名单同样丢弃（不进入 loaded/reference.metadata） |
| positive-reference-only-no-materialization | PASS | 仅登记引用：materialized=false / registered=true / 无 path / 无正文 / 无 CONTEXT 落盘文件 |
| positive-digest-signature-8kib-unchanged | PASS | digest/签名/8KiB metadata 上限不变：节点与治理面验签/摘要一致；>8KiB 在两侧均拒绝（MF_INVALID_ENTRY） |
| positive-traceability | PASS | 可追溯：sessionId / sessionManifestId / manifestDigest / leaseId / E-01 Decision / evaluationRunId / verificationDigest 可互相关联 |
| negative-governance-empty-evaluationRunId | PASS | 负向（治理面真实 HTTP）：空/空白 evaluationRunId → 422 MF_INVALID_CONTEXT_ENTRY，且不落会话行 |
| negative-node-empty-evaluationRunId | PASS | 负向（node-agent 代码）：空/空白 evaluationRunId → MF_INVALID_CONTEXT_ENTRY（与治理面一致） |
| negative-bad-verificationDigest | PASS | 负向：非法 verificationDigest → MF_BAD_DIGEST（治理面 HTTP 与 node-agent 代码一致） |
| negative-unknown-keys-not-injected | PASS | 负向：未知键不注入（治理面 + 节点）；禁止正文键（content）在节点侧被拒绝 |
| negative-oversize-metadata-8kib | PASS | 负向：CONTEXT metadata >8KiB → 治理面 HTTP 与节点侧均 MF_INVALID_ENTRY |
| isolated-db-write-read | PASS | 隔离 DB 写入/读回：会话 READY、Lease ACTIVE、Ready 证据 READY（11 步通过）、E-01 Decision ALLOW；结果可读回 |
| regression-node-tests | PASS | node-agent 回归：knowledge-reference / session-manifest / session-ready 测试通过 |
| static-checks | PASS | 静态检查：node --check（LAB 脚本 + node-agent 变更相关文件）与 git diff --check |
| notrun-real-production-node | NOT RUN | NOT RUN：真实生产节点（node.win.1 等）与生产网络/DB/SSH |
| notrun-real-mtls-rit-external-node | NOT RUN | NOT RUN：真实 mTLS 握手 / 外部 RIT 节点证书 / 生产 CA |
| notrun-real-engine-ragflow-contextforge | NOT RUN | NOT RUN：真实引擎 RAGFlow / ContextForge |
| notrun-real-external-qms-erp | NOT RUN | NOT RUN：真实外部 QMS / ERP（外部 HTTP/网络） |
| notrun-pg16-docker | NOT RUN | NOT RUN：Docker PostgreSQL 16 重跑 |
| notrun-full-node-agent-daemon-dsh | NOT RUN | NOT RUN：完整 node-agent daemon main() / DSH 激活 / 真实 PEP 激活证据 |
| notrun-market-admission-m4 | NOT RUN | NOT RUN / 不声称：M4 PASS、生产准入、item 182、MARKET 开启 |

原始脱敏结果：`evidence/results.json`（token / 私钥 / nonce / 签名原值已脱敏）。

## 环境与命令

- 运行命令（仓库根目录，已实跑）：`node .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs`（脚本自动从 governance/node_modules 注册 tsx loader；亦可在 governance/ 下 `node --import tsx ../.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs`）。
- PostgreSQL：embedded-postgres / PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit；PG16-Docker：NOT RUN（Docker daemon unavailable in this environment: failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine; check if the path is correct and if the daemon is running: open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.）。
- node-agent 进程：`node .tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs <output.json>`（加载 node-agent/node-agent.mjs 的 createNodeSessionProtocol；完整 daemon main()/DSH 激活 NOT RUN）。

## 边界与不声称

- 不连生产、不触 `node.win.1`、无生产凭据/DB/网络；未开启 MARKET_*；未设置 AUTHZ_PEP_MODE。
- 不声称 M4 PASS、不声称准入转正、不声称 item 182 已验证；MARKET 保持关闭。
- 真实 RIT/外部节点、真实引擎 RAGFlow/ContextForge、真实外部 QMS/ERP、PG16-Docker（若不可用）、完整 node-agent daemon/DSH 均 NOT RUN（详见 results.json）。

## 观察（未改产品代码）

- node-agent 主线的 NODE_CAPABILITIES 常量为 ontology.artifact.v1 + knowledge.reference.v1（node-agent/node-agent.mjs:218），未声明 context.provider.v1；本隔离 LAB 按既有治理测试夹具做法在 node.capabilities 夹具行声明 context.provider.v1（仅隔离数据，不改产品代码/不伪造心跳）。真实节点升级时需 Owner/A/C 明确 CAPABILITY 声明口径。
- node-agent-host.mjs 以真实生产 createNodeSessionProtocol 装配并走真实治理 HTTP，但未运行 daemon main()/DSH 激活；Ready pep 证据由 LAB 注入（证据中明示 pepEvidenceInjectedByLab=true）；完整 daemon/DSH 联调 NOT RUN。
- 节点身份使用 X-Client-Cert-Fingerprint 本地代理头（生产 Caddy mTLS 终止路径的替身），未执行真实 TLS/mTLS 握手；真实 mTLS/RIT NOT RUN。

## 缺陷

- 未发现需改产品代码的缺陷（详见 results.json 逐项结果）。

