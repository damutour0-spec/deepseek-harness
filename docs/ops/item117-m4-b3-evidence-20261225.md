# item 117 / M4-B3 B 侧隔离 LAB 证据（2026-12-25）

- 任务：item 117（CONTEXT node metadata 回显）/ M4-B3 隔离 LAB（Orca item 190，b-line-m4）
- 主线基线：`4311dd9`（PR #164 + PR #166 已合入；`node-agent` `1.0.0-p1-24`，含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 与空 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`）
- 分支：`lab/item117-m4-b3-isolated-20261225`
- 隔离设置（A/C 确认）：本地真实 node-agent 会话协议进程 + 隔离治理 DB（embedded PostgreSQL 18.4）+ 真实治理 HTTP `buildGovernanceApp`（`AUTH_DISABLED=false`）+ 隔离夹具数据；无生产 DB/网络/凭据
- 脚本：`.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs`、`.tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs`
- 原始脱敏结果：`.tasks/in-progress/ITEM-117-M4-B3-LAB/evidence/results.json`、`.tasks/in-progress/ITEM-117-M4-B3-LAB/report.md`
- 结论：**15 PASS / 0 FAIL / 7 NOT RUN**（本次环境 Docker daemon 不可用，PG16-Docker 为 NOT RUN；只使用 embedded PostgreSQL 18.4）

## 1. 运行环境与目标

| 项 | 实际值 |
|---|---|
| 平台 / Node | Windows x64 / Node `v24.19.0` |
| node-agent | `1.0.0-p1-24`；base commit `4311dd9`（`Merge pull request #166 ...`），白名单/错误码检查 PASS |
| 治理面 | `governance/package.json` `0.1.0`；同 base commit `4311dd9`；真实生产装配 `buildGovernanceApp`（Fastify 本地 HTTP `127.0.0.1`） |
| DB | **embedded PostgreSQL 18.4**（`PostgreSQL 18.4 on x86_64-windows...`）+ 全量迁移至 v82；隔离库 `mfg_item117_m4_b3_lab` |
| PG16-Docker | **NOT RUN**：`failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified.`（未启动/不可用；脚本会在 Docker 可用时优先 PG16 容器） |
| 鉴权/开关 | `AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` 未设置（默认 shadow）；`MARKET_*` 未设置/未开启；`DEPLOYMENT_ENV=lab`、`NODE_ENV=test`、`QMS_DB_MODE=mock`、`ERP_ADAPTER_MODE=mock` |
| 隔离标记 | `ITEM117_LAB_MARKER=item117-m4-b3-isolated-lab-nonproduction` |
| 节点进程 | `node .tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs <output.json>`：独立进程，加载 `node-agent/node-agent.mjs` 的 `createNodeSessionProtocol` + `session-client` / `session-loader` / `session-ready` + `transport.mjs`；只走 `127.0.0.1` |
| 节点身份 | 本地 LAB 代理注入 `X-Client-Cert-Fingerprint`（等价生产 Caddy mTLS 终止路径的替身）；**非真实 mTLS 握手、无外部 RIT/CA** |
| 资源注册 | 真实 FLT 两阶段挑战/签名/注册（`resourceId=dshres.tenant-a.node.item117.lab.instance.item117.lab`，`attestationState=VALID`） |
| LAB 注入的运行时事实 | `pepEvidenceInjectedByLab=true`（Ready `pep.guardInstalled=true`）；`node.capabilities` 夹具行含 `context.provider.v1`（见 §5 观察）；不代表真实 DSH 激活 |
| 测试密钥 | 全部为当次运行本地生成的 Ed25519 测试密钥（release / session-manifest / session-lease / resource identity），非生产密钥 |

## 2. 命令（可复跑）

前置：`governance/node_modules` 已安装（`tsx` / `fastify` / `pg` / `embedded-postgres`）；缺失时脚本 fail-closed 退出。

```powershell
# 仓库根目录（本次实跑命令；脚本自行从 governance/node_modules 注册 tsx loader）
node .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs

# 或在 governance/ 下（tsx 可解析）
node --import tsx ../.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs

# 节点回归（LAB 脚本内部也执行并写入 results.json）
node --test node-agent/test/knowledge-reference.test.mjs node-agent/test/session-manifest.test.mjs node-agent/test/session-ready.test.mjs

# 静态检查（LAB 脚本内部也执行）
node --check .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs
node --check .tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs
node --check node-agent/session-protocol.mjs
node --check node-agent/session-client.mjs
node --check node-agent/session-loader.mjs
node --check node-agent/session-ready.mjs
node --check node-agent/node-agent.mjs
git diff --check
```

脚本退出码：全部 PASS 时为 0；存在 FAIL 时为 1；缺前置/生产标记为 fail-closed（2，缺依赖/文件/DB）。重复运行会清理 `.tmp` 一次性 PostgreSQL 数据目录/临时产物，只保留 `evidence/results.json` 与 `report.md`。

## 3. 验收清单结果（逐项）

### 3.1 正向（证据清单 1–2）

| id | 结果 | 关键事实（来自本次运行） |
|---|---|---|
| `runtime-targets` | PASS | node-agent `1.0.0-p1-24` / base `4311dd9`；治理面同 base；DB embedded PG 18.4；`AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` 空；隔离标记存在 |
| `positive-governance-e01-e02-manifest` | PASS | 真实 HTTP `POST /api/v1/market/sessions` 返回 202；E-02 下发 v2 签名 Manifest；CONTEXT metadata 白名单 6 键：`schemaVersion` / `supportedSections` / `freshnessSeconds` / `sourceKind` / `verificationDigest=sha256:cccc…cccc` / `evaluationRunId=aer.ctx.item117.lab`；`X-EAAGP-Manifest-Digest` 与 DB `manifest_digest`、签名 Manifest `contentDigest` 一致；节点验签 `verification.ok=true` 且各检查项全 true |
| `positive-node-context-echo` | PASS | 本地真实 node-agent 进程：`listPending` → E-02 验签 → 装载 → Ready 11 步预检 → E-03 200 READY；`loaded[]` CONTEXT 记录 `delivery=REFERENCE`、`materialized=false`、`registered=true`、无 `path`；`loaded[].reference.metadata`（节点内存 + Ready 证据 + DB `market_ready_evidence.evidence.loaded[]`）均回显 `verificationDigest` / `evaluationRunId`；无 `unknownKey`；`contextRefs[]` 同源登记 |
| `positive-unknown-key-dropped` | PASS | ReleaseManifest CONTEXT metadata 带 `unknownKey="drop-me-governance"`；治理面签发 SessionManifest 时规范化丢弃；节点侧 `normalizeSessionEntries` 对 `unknownKey="drop-me-node"` 同样丢弃（metadata 键仅白名单 6 键） |
| `positive-reference-only-no-materialization` | PASS | `materialized=false` / `registered=true` / 无 `path` / 无正文键（`text/content/body/chunks/...` 未出现）；`ARTIFACT_ROOT` 下无任何 CONTEXT 物化文件；仅 `runtime-config.json`（RUNTIME CONFIG 应用）与 nonce 记录 |
| `positive-digest-signature-8kib-unchanged` | PASS | 节点验签/摘要一致（header digest = DB manifest digest = 证据 `sessionManifestDigest`）；E-03 治理面 11 步全部通过；metadata 262 bytes（≤8KiB）；>8KiB（9KiB `note`）两侧均 `MF_INVALID_ENTRY` |
| `positive-traceability` | PASS | 同一次运行可互相追溯：`sessionId=ses.1798176120289.7bcd1cb6`、`sessionManifestId=sman.1798176120289.d092c853`、`manifestDigest=sha256:a18b5c41…bd5939fb`、`leaseId=lease.1798176120289.b4713b0d`、E-01 Decision `ad_ses_2b13d0180d251992a00bc871de826679`（`ALLOW` / `SESSION_CREATE_ALLOWED`）、Ready 证据 `mrev.1798176120863.feed5bfe`（`READY`，11 步全通过）；`evaluationRunId` / `verificationDigest` 见 Manifest/loaded/reference metadata。**TaskRun：不适用**（CONTEXT 引用登记/Ready 不创建 TaskRun；本 LAB 未建 TaskRun） |

### 3.2 负向（证据清单 3）

| id | 结果 | 关键事实 |
|---|---|---|
| `negative-governance-empty-evaluationRunId` | PASS | 真实 HTTP E-01（隔离夹具 ReleaseManifest）：`evaluationRunId:""` 与 `evaluationRunId:"   "` 均返回 **422 `MF_INVALID_CONTEXT_ENTRY`**；`market_session` 行数不变（不落会话） |
| `negative-node-empty-evaluationRunId` | PASS | node-agent `normalizeSessionEntries`：`""`、`"   "` 均抛 **`MF_INVALID_CONTEXT_ENTRY`**，与治理面同口径 |
| `negative-bad-verificationDigest` | PASS | 治理面 HTTP：`verificationDigest:"sha256:not-a-digest"` → **422 `MF_BAD_DIGEST`**；节点侧 `sha256:not-a-digest` 与大写 hex 均 **`MF_BAD_DIGEST`** |
| `negative-unknown-keys-not-injected` | PASS | 未知键治理面/节点均丢弃；节点侧禁止正文键 `content` → `MF_INVALID_CONTEXT_ENTRY`（不注入正文） |
| `negative-oversize-metadata-8kib` | PASS | `metadata` >8KiB（JSON 字节 9488）：治理面 HTTP **422 `MF_INVALID_ENTRY`**（`entries[3].metadata exceeds the 8192 byte limit`）；节点侧 **`MF_INVALID_ENTRY`** |

### 3.3 隔离 DB + 回归（证据清单 4）

| id | 结果 | 关键事实 |
|---|---|---|
| `isolated-db-write-read` | PASS | isolated DB `mfg_item117_m4_b3_lab`（embedded PG 18.4）写入并读回：`market_session.status=READY`、`market_lease.status=ACTIVE`（generation=1/sequence=1）、`market_ready_evidence.status=READY`（11 步 steps 全 passed）、`authorization_decisions` E-01 `ALLOW/SESSION_CREATE_ALLOWED`；4 个负向 E-01 均未落会话行；PG16-Docker NOT RUN（Docker daemon 不可用） |
| `regression-node-tests` | PASS | `knowledge-reference` + `session-manifest` + `session-ready`：**tests 37 / pass 37 / fail 0** |
| `static-checks` | PASS | `node --check` 全部 0（2 个 LAB 脚本 + 5 个 node-agent 相关文件）；`git diff --check` 无输出/退出 0 |

### 3.4 NOT RUN（证据清单 5 与边界，如实）

| id | 结果 | 原因 / 边界 |
|---|---|---|
| `notrun-real-production-node` | NOT RUN | 无 Owner 对生产节点升级的授权；未接触 `node.win.1`、未连接生产网络/DB、未 SSH 任何主机 |
| `notrun-real-mtls-rit-external-node` | NOT RUN | 节点身份为本地代理头 `X-Client-Cert-Fingerprint` 替身；无真实 mTLS 握手/CA/外部 RIT 节点/证书 |
| `notrun-real-engine-ragflow-contextforge` | NOT RUN | 真实引擎未确认/不可用；CONTEXT 验证 metadata 为隔离夹具（`verificationDigest`/`evaluationRunId`），不冒充真实引擎 |
| `notrun-real-external-qms-erp` | NOT RUN | 未配置外部 QMS/ERP 端点与凭据，未发起外部调用 |
| `notrun-pg16-docker` | NOT RUN | 本环境 Docker daemon 不可用；实际使用 embedded PostgreSQL 18.4 |
| `notrun-full-node-agent-daemon-dsh` | NOT RUN | 未运行 node-agent `main()`/DSH 激活；Ready PEP 证据由 LAB 注入（`pepEvidenceInjectedByLab=true`）；`node-agent-host.mjs` 运行生产会话协议装配 |
| `notrun-market-admission-m4` | NOT RUN | 不声称 M4 PASS、不声称准入转正、不声称 item 182 已验证；MARKET 保持关闭；`AUTHZ_PEP_MODE` unset |

## 4. 校验层次/顺序与错误码口径（源码核对）

- 源码位置：治理 `governance/src/delivery/session-manifest.ts:312-338` 与 node-agent `node-agent/session-protocol.mjs:337-367` 的 metadata 校验层次与顺序一致（`CONTEXT` 的 `code` = `MF_INVALID_CONTEXT_ENTRY`；`KNOWLEDGE` 的 `code` = `MF_INVALID_KNOWLEDGE_ENTRY`；治理侧 HTTP 映射为 422，node 侧同码抛出）。
- 校验顺序（两侧逐层一致）：
  1. `metadata` 非数组 object → `fail(code)`（CONTEXT → `MF_INVALID_CONTEXT_ENTRY` / KNOWLEDGE → `MF_INVALID_KNOWLEDGE_ENTRY`；治理 HTTP 422）；
  2. 禁止键（`text` / `content` / `body` / `chunks` / `chunk` / `endpoint` / `secret` / `secrets` / `credential` / `credentials` / `users` / `userlist` / `documenttext`，大小写不敏感）→ context code；
  3. `>8192` 字节 → `MF_INVALID_ENTRY`（治理 HTTP 422 + node 同码）；
  4. 白名单过滤（未知键丢弃；大小判定在此步之前，**不因丢弃未知键而改变**）；
  5. 白名单后的 digest 字段校验：`indexBuildDigest` / `verificationDigest` → `assertDigest` → `MF_BAD_DIGEST`（`indexBuildDigest` 仅 KNOWLEDGE 白名单、`verificationDigest` 为 CONTEXT 白名单；CONTEXT 的 `indexBuildDigest` 属未知键在步骤 4 丢弃）；`evaluationRunId` 必须为非空字符串 → 否则 context code。
- 大小口径：按**原始 `metadata`（含随后会被丢弃的未知键）的 `JSON.stringify(raw.metadata)` UTF-8 字节数**计（`Buffer.byteLength(..., 'utf8') > 8 * 1024`）；禁止键检查先于大小检查与白名单过滤。
- 优先级：禁止键（context code）> `>8KiB`（`MF_INVALID_ENTRY`）> digest（`MF_BAD_DIGEST`）/ runId（context code）；治理面与 node 同层同码。契约 §1.5 的超限通用码为 `MF_INVALID_ENTRY`（A/C 已接受，不要求 context-specific）。
- 与本次 LAB 证据对应：`negative-oversize-metadata-8kib`（治理 HTTP 422 `MF_INVALID_ENTRY` + node `MF_INVALID_ENTRY`）、`negative-bad-verificationDigest`（两侧 `MF_BAD_DIGEST`）、`negative-governance-empty-evaluationRunId` / `negative-node-empty-evaluationRunId`（空或空白 `evaluationRunId` → 两侧 `MF_INVALID_CONTEXT_ENTRY`）、`negative-unknown-keys-not-injected`（禁止正文键 `content` → context code；未知键丢弃）。

## 5. 观察（不改产品代码）

1. **节点能力声明观察**：主线 `node-agent/node-agent.mjs:218` 的 `NODE_CAPABILITIES` 为 `['ontology.artifact.v1', 'knowledge.reference.v1']`，未声明 `context.provider.v1`。本隔离 LAB 按既有治理测试夹具口径在隔离 `node.capabilities` 行声明 `context.provider.v1` 以触发 CONTEXT 下发（不改产品代码、不伪造心跳）。该观察已另立 item 201 小 PR/提案处理，**不阻断本证据**；真实节点升级时需 Owner/A/C 明确该能力声明口径（否则治理面能力门会裁掉/拒绝 required CONTEXT）。
2. **node-agent-host 范围**：使用生产 `createNodeSessionProtocol` + 真实 `transport.mjs` 经本地代理访问真实治理 HTTP，但未运行 daemon `main()`/签名 Artifact 激活/DSH；Ready PEP 证据为 LAB 注入（证据中明示）。
3. **mTLS 替身**：本地代理注入 `X-Client-Cert-Fingerprint`（对应生产 Caddy mTLS 终止路径）仅在本 LAB 隔离环境可接受；真实 mTLS/CA/外部 RIT NOT RUN。
4. **无产品缺陷需修改**：全部正向/负向与回归通过；未发现需要修改产品代码才能通过的缺陷。若 A/C 将第 1 条视为接口缺口，由 item 201 单独处理，不在本 LAB PR 修补。

## 6. 脱敏与诚实声明

- 证据（`evidence/results.json` / `report.md`）不含 JWT/token、cookie、Ed25519 私钥、PEM 私钥、真实 nonce 原值（统一 `[redacted-lab-nonce]`）或签名原值（`[redacted-lab-signature]` / 仅保留 alg/keyId/purpose 与存在性）；仅含隔离夹具 ID、摘要、错误码、状态与本地测试生成的占位值。
- 未使用生产数据、生产凭据、生产 DB 或生产网络；未触碰 `node.win.1`；未开启 `MARKET_*`；未设置 `AUTHZ_PEP_MODE`。
- 本证据只覆盖 item 117 CONTEXT metadata 的隔离 LAB；**不构成 M4 PASS、不构成准入、不构成 item 182 验证**；MARKET 保持关闭。

## 7. 边界与回滚

- 仅新增 `.tasks/in-progress/ITEM-117-M4-B3-LAB/`（脚本 + 报告 + 脱敏证据）与本证据文档；不改产品代码/迁移/开关/生产。
- 回滚：revert 本 PR；无迁移/数据/开关变更。脚本本身一次性启动并清理本地临时 PostgreSQL 与 `.tmp`。

## 8. A/C 复核

- 复跑命令：`node .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs`（需 `governance/node_modules` 依赖）。
- 预期：本环境（Docker daemon 不可用）为 15 PASS / 0 FAIL / 7 NOT RUN；若环境 Docker + `postgres:16` 可用，脚本优先 PG16 容器并把 `pg16-docker` 记为 PASS（届时 16 PASS / 0 FAIL / 6 NOT RUN，DB 版本列显示 Docker PG16）。
- 独立复核可对照 `evidence/results.json` 中的 `results`、`nodeChecks`、`negativeCases`、`environment.proxyRequests`、`environment.database`。
