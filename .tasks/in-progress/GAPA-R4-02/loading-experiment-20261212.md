# GAPA-R4-02 实验室装载实验（2026-12-12）

| 项 | 内容 |
|---|---|
| 文档 ID | `GAPA-R4-02-LOAD-20261212` |
| 角色 | 实验作者记录。不是独立 QA，不是验收签字 |
| 基线 | `feat/eaagp001-ontology-skill` @ `7ae89fbbfe97f823549dbc9be0f9062725340cbd`（PR #80 合并后的主线） |
| 分支 | `lab/r4-02-loading` |
| 脚本 | `.tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs` |
| 原始输出 | `.tasks/in-progress/GAPA-R4-02/lab-load-experiment-result.json` |
| M4 | **不通过、不声称通过** |
| 生产 | 未连接、未迁移、未写生产环境变量 |

本记录只证明：在隔离的实验室进程里，节点装载门对合法 v1/v2/v3 工件和合法 SessionManifest 给出了与脚本预期一致的摘要、版本和本地 Ready，并且列出的负向输入在落盘或回传 Ready 之前被拒绝。它不证明 DSH 进程真的执行过，也不代替另一平台的独立 QA。

后续残留补证见 [residual-evidence.md](residual-evidence.md)。下面的 17/17 标准输出与用例明细是 PR #81 当时的运行；结果 JSON 已在 2026-12-25 重跑更新为 20/20。`activationGate` 现已改为调用 `deploy()` 使用的 `assertArtifactDigest`。`expectedDigest` 不一致拒绝、一致通过，以及外层 `sessionId`、`revocationEpoch`、`audience` 的篡改拒绝和合法值放行，记在 node-agent 测试里。M4 仍然不通过。

> 2026-12-25 补证：本脚本追加 3 条 `activationGate` + `expectedDigest` 用例（匹配放行、不一致拒绝、`content_digest` 篡改先拒绝）后重跑，结果 JSON 为 **20/20 pass / failed 0**；下方 17/17 标准输出与用例明细为 2026-12-12 快照，新增 3 条与最新 NOT RUN 原因见结果 JSON 和 `.tasks/in-progress/AC-M4-R4-02/report.md`。M4 仍不通过。

## 1. 环境

命令（仓库根目录）：

```text
& "C:\Program Files\nodejs\node.exe" --version
& "C:\Program Files\nodejs\node.exe" .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs
```

| 项 | 实测 |
|---|---|
| Node | `v24.19.0`（`C:\Program Files\nodejs\node.exe`）。默认 shell 的 Node 16 未使用 |
| 平台 | `win32` |
| `DEPLOYMENT_ENV` | 脚本强制为 `lab`。若父进程已经是 `production`，脚本直接退出 2 |
| `INSTANCE_ID` | `lab-r4-02` |
| `CONTROL_PLANE` | `http://127.0.0.1:9`（丢弃端口；本实验的请求不走它） |
| `DATABASE_URL` | 父进程未设置。脚本会删除该变量，本次 `hadDatabaseUrl=false`，`databaseUrlUsed=false` |
| 工件根 | 临时目录 `gapa-r4-02-*`。进程结束前整目录删除。结果 JSON 里的 `labRoot` 是当次路径，目录已不存在 |
| 治理面编译器 | Node 24 直接载入 `governance/src/compiler.ts`，`governanceCompilerImported=true` |
| `governance/node_modules` | 不存在。未跑治理面测试运行器，未启嵌入式 Postgres，未启 Docker |
| 退出码 | `0` |
| 计数 | `17/17` 脚本断言通过，`failed 0`。另有 3 项标为 NOT RUN |

标准输出摘要：

```text
PASS artifact-v1-gate
PASS artifact-v2-gate
PASS artifact-v3-gate
PASS security-patch-does-not-change-signed-digest
PASS governance-compiler-parity
PASS session-manifest-v1-load
PASS session-manifest-v2-load
PASS ontology-entry-load
PASS reject-signing-key-mismatch
PASS reject-ontology-projection-tamper
PASS reject-legacy-ontology-projection
PASS reject-provider-row-mismatch
PASS reject-v2-signedAt-tamper
PASS observe-v1-signedAt-unbound
PASS reject-outer-lease-copy
PASS lease-discovery-binds-signed-manifest
PASS reject-missing-nonce-and-leaseId
NOT RUN governance-release-manifest-verify
NOT RUN dsh-process-and-cordis-patch
NOT RUN governance-http-mtls-e03
summary 17/17 failed 0
```

会话摘要含随机 nonce 和当次 `signedAt`，重跑会变。下面 v1/v2/v3 工件摘要对脚本里的固定夹具是确定的。

## 2. 正向

装载门在写 `lab-activation.json` 之前调用 `deploy()` 的 `assertArtifactDigest`（复算 `content_digest`，并在传入 `expectedDigest` 时再比较），然后 `assertOntologyProjectionBound`。这次 17 项没有传入 `expectedDigest`。`deploy()` 本身未调用，因此没有 `cordis.patch.yml`，也没有 `active.json`。这里的 `GATE_PASS` 是这道门通过，不是 DSH 激活完成。

| 用例 | 口径 | Digest | 版本 / Ready | 落盘 |
|---|---|---|---|---|
| `artifact-v1-gate` | 无 marker 的历史 payload | `sha256:3d4a9eecbc7ddc620c2d104351288d36102e5c7fa146572b49016779ce9f5ecf` | `eaagp.build-content-digest/v1`，runtime `0.2.2-rc.1`，`GATE_PASS` | 只有 `lab-activation.json` |
| `artifact-v2-gate` | knowledge 进入 payload | `sha256:734fea1b4c3d7a455612842b6e3f2b182470689c63d66308223de32c54f6e4cd` | `eaagp.build-content-digest/v2`，`GATE_PASS`。摘要与 v1 不同 | 只有 `lab-activation.json` |
| `artifact-v3-gate` | 四字段 ontology 投影 + 唯一 `@mfg/ontology-provider` | `sha256:699f8707a6e3d6b734165077b95dd1c502f2b11f105e67ee83f8298126095732` | `eaagp.build-content-digest/v3`，投影 1 条，`GATE_PASS` | 只有 `lab-activation.json` |
| `governance-compiler-parity` | `compiler.ts` 的 `buildArtifactContentDigestPayload` 与节点 `artifactPayload` | 上表三个摘要逐字相同 | v1 工件带上非空 ontologies 时，治理面抛 `ARTIFACT_ONTOLOGY_PROJECTION_UNBOUND` | 无 |
| `session-manifest-v1-load` | 真实 Ed25519 SessionManifest，`createSessionProtocol().runSession` | `sha256:cc13e0b48c7f534ae3701e20c5aa3d694a2be7ed07902d0ff62cf0e6b2a6d2e3`（当次） | schema `eaagp.session-manifest/v1`；`loadStatus=READY`；证据 `result=READY`；`phase=submitted` | `GET` 然后 `POST`。SKILL 字节落在会话目录 |
| `session-manifest-v2-load` | 同上，schema 改为 v2 后重签 | `sha256:2a196cb189e6915c3e699c74329bf99fc07e97cbcce8823eae28703b976b47af`（当次） | `eaagp.session-manifest/v2`；`signedAt=2026-12-12T09:38:18.671Z`（毫秒 UTC）；`READY` / `submitted` | `GET` 然后 `POST` |
| `ontology-entry-load` | compiled JSON 按 Entry digest 装载 | `sha256:49c9f7429a7aaad6c3c6729a3e87af6c47e39f0311457b3aa22f16633a87e2f5` | `eaagp.ontology/v1`，version `0.1.0`，status `LOADED`，Ready `READY` | `ontologies/ontology.erp-kitting/0.1.0/ontology.json` 与 `entry.json` |

本地 Ready 是节点预检通过后，向实验传输层提交的证据。传输层只回显 `{status:'READY'}`。这不是治理面 E-03，也不是 mTLS。

`security-patch-does-not-change-signed-digest`：`dshSecurityPatch()` 为 7 行，且不在 v3 `artifactPayload` 里，签名摘要保持 `sha256:699f8707…095732`。`cordis.patch.yml` 未生成，标 `NOT RUN`。

## 3. 负向

拒绝发生在写激活记录、写会话文件或 `POST /ready` 之前。下表的目录快照都是空的；续租登记数在拒绝后是 0。没有半成品激活记录。

| 用例 | 结果 | 之后的状态 |
|---|---|---|
| `reject-signing-key-mismatch` | `SM_SIGNING_KEY_MISMATCH`。信封验签可以用另一把受信密钥通过，body `signingKeyId` 仍被拒绝 | 只有 `GET`，无 `POST`，目录空 |
| `reject-ontology-projection-tamper` | `DIGEST_MISMATCH`。`compiledDigest` 换成 `sha256:59d11fc1…6f929b`，与原 v3 摘要不一致 | 目录空，未写 `lab-activation.json` |
| `reject-legacy-ontology-projection` | v1 摘要不包含 ontologies，所以摘要仍能对上；投影门拒绝：`contentDigestSchema is legacy; rebuild as eaagp.build-content-digest/v3` | 目录空 |
| `reject-provider-row-mismatch` | 摘要按篡改后的 patch 重算后，0 行和 2 行 `@mfg/ontology-provider` 都拒绝：`exactly one signed … found 0/2` | 两个目录都空 |
| `reject-v2-signedAt-tamper` | 把 v2 `signedAt` 换成 `2020-01-01T00:00:00.000Z` → `SM_SIGNATURE_INVALID` | 只有 `GET`，目录空 |
| `reject-outer-lease-copy` | 外层 `leaseId`、`nonce`、`tenantId`、`sessionManifestDigest` 各一条，全部 `SES_OUTER_COPY_MISMATCH` | 每条只有 `GET`，目录空 |
| `reject-missing-nonce-and-leaseId` | 外层缺 nonce：`LEASE_MANIFEST_MISMATCH`；外层缺 leaseId：`LEASE_NOT_FOUND`；签名 lease nonce 为空：`SM_NONCE_REPLAYED`；装载 `expectedNonce` 不一致：`SM_NONCE_MISMATCH` | `trackedAfterReject=0`，无续租 POST，目录空 |

对照：`lease-discovery-binds-signed-manifest` 在外层 `leaseId` 与 `nonce` 都等于已验签 Manifest 时登记 1 条，且只有 `GET`，没有续租 POST。

## 4. 已知且未当成通过的观察

`observe-v1-signedAt-unbound`：把已存 v1 的 `signedAt` 换成 `2020-01-01T00:00:00.000Z` 之后，验签、装载和本地 Ready 仍然成功（当次 `loadStatus=READY`，`phase=submitted`）。这与 ADR-0025 一致：v1 的 `signedAt` 不在签名输入里。本实验不把这条记成“篡改 signedAt 已被拒绝”，也不把它写成 v2 的通过。

## 5. NOT RUN

| ID | 原因 | 可复现路径 |
|---|---|---|
| `governance-release-manifest-verify` | `verifyReleaseManifest` 在 `governance/src/asset-production.ts`，导入会拉起治理包。本工作树没有 `governance/node_modules`，没有尝试导入，也没有假装跑过 | WSL `c1test`、ext4、UTF-8、Node 24：`cd governance && node --import tsx --test test/skill-manifest.test.mjs` |
| `dsh-process-and-cordis-patch` | `deploy()` 过了摘要门就会 `startRuntime`。本实验停在那道门之前 | 后续若要做 GAPA-R4-02 的执行对账，必须在隔离 lab 里启动 DSH，并把执行回执的 digest 与已签工件比较。本次没有 |
| `governance-http-mtls-e03` | 没有治理面进程，没有 mTLS，没有 E-03 | CI 的 `node:24` 作业，`DATABASE_URL` 不指向生产；`governance/test/deliv-node-agent-protocol.test.mjs`。Windows 上嵌入式 Postgres 会因 GBK 用户名在 `initdb` 失败，不要把那次失败当成这次装载结果 |

未使用 Docker，也未启动嵌入式 Postgres。这三项不是“跑过但失败”，是没有跑。

节点侧已有用例（`artifact-contract`、`session-manifest`、`e02-copy-isolation`、`lease-renew`）本次没有整文件重跑。本脚本直接调用了这些文件所覆盖的同一批函数。

## 6. 不声称的事

- 不声称 M4 通过，不声称 GAPA-R4-02 的“DSH 实际执行并对上回执”已完成。
- 不声称独立 QA 或 SEC 已签字。结论留给另一平台的验收人。
- 不声称 v1 `signedAt` 已具备完整性。
- 不声称本地 Ready 回显等于 E-03 权威接受。
- 不改产品代码，不改已签发 Manifest，不碰生产库和生产迁移。
