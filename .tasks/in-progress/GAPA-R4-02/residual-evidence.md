# GAPA-R4-02 残留证据（2026-12-12）

> 2026-12-25 补证说明：后续分支已导出 `deploy()` 并新增 `node-agent/test/deploy-expected-digest.test.mjs`、E-02 7/7 重叠字段用例和 `.tasks/in-progress/AC-M4-R4-02/` lab 证据；`governance/node_modules` 在本工作区可用，Node 24 上已独立跑通 governance 测试与 `test:mtls`。本文件保留 2026-12-12 当次口径；最新证据、命令和 PASS/FAIL/NOT RUN 逐项结果以 `.tasks/in-progress/AC-M4-R4-02/report.md` 为准。

| 项 | 内容 |
|---|---|
| 文档 ID | `GAPA-R4-02-RESIDUAL-20261212` |
| 角色 | 实验作者补证。不是独立 QA，不是验收签字 |
| 基线 | `feat/eaagp001-ontology-skill` @ `86a0bd4e9754cb7da748d9a68fd11d09e8543b6d`（PR #81 合并） |
| 分支 | `lab/r4-02-residual` |
| M4 | **不通过、不声称通过** |
| 生产 | 未连接、未迁移、未写生产环境变量 |

独立 QA 对 PR #81 的保留项有两条：E-02 七个重叠字段只覆盖了四个；`activationGate` 是 `deploy()` 落盘前比较的手写复刻，且没有 `expectedDigest`。本页只记录这次补上的部分和仍然没有跑的部分。

## 已补

### E-02：`sessionId`、`revocationEpoch`、`audience`

七个重叠字段是 `session-client.mjs` 里 `assertOuterCopyConsistent` 实际比较的字段：`session.sessionId`、`session.tenantId`、`session.sessionManifestDigest`、`session.revocationEpoch`、`lease.leaseId`、`lease.nonce`、`lease.audience`。

PR #81 的实验脚本 `reject-outer-lease-copy` 只拒绝了 `leaseId`、`nonce`、`tenantId`、`sessionManifestDigest`。这次没有改那四条的口径，把缺的三个字段放进 node-agent 测试 `node-agent/test/e02-overlap-fields.test.mjs`。

每个字段各有一条负向和一条正向：

| 字段 | 负向 | 正向 |
|---|---|---|
| `session.sessionId` | 外层改成 `ses.other` → `SES_OUTER_COPY_MISMATCH`，只有 GET | 外层等于已签名 `sessionId` → 装载并 POST Ready |
| `session.revocationEpoch` | 外层改成已签名值 + 1 → 同上 | 外层等于已签名 epoch → 装载并 POST Ready |
| `lease.audience` | 外层改成 `dshres.attacker` → 同上 | 外层等于已签名 `lease.audience` → 装载并 POST Ready |

Manifest 由 `createSessionFixture()` 用 Ed25519 真实签名。被改的是未签名外层副本。拒绝发生在 Ready POST 之前。正向用例的 Ready 正文仍使用已签名的 `sessionId` 和 lease nonce。

原有 `node-agent/test/e02-copy-isolation.test.mjs` 已经拒绝过 `sessionId` 和 `revocationEpoch`，但没有 `audience`，也没有把这三个字段单独做成“合法值放行”。这次的文件把三个字段的两个方向都固定下来。

### `expectedDigest`

2026-12-12 当次 `deploy()` 尚未导出，因此只测了抽出的 `assertArtifactDigest(full, expectedDigest)`。2026-12-25 补证中 `deploy()` 已导出并直接调用同一 `assertArtifactDigest(full, expectedDigest)`；端到端用例见 `node-agent/test/deploy-expected-digest.test.mjs`（3 条）与 `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs`（deploy/cordis.patch.yml + expectedDigest；真实 DSH 因版本锁阻断记 NOT RUN）。

实验室 `activationGate` 改为调用同一个函数。现有 17 项不传 `expectedDigest`，所以原先的通过/拒绝口径不变。比较本身的证据在 `node-agent/test/artifact-digest-expected.test.mjs`：

| 用例 | 结果 |
|---|---|
| `expectedDigest` 等于复算摘要 | 返回该摘要，不抛错 |
| `expectedDigest` 换成另一个 sha256 | 抛出 `release/artifact digest mismatch` |
| `content_digest` 被换成别的值 | 先抛出 `digest mismatch`，不会报成 release 比较 |
| 源码锁定 | `deploy()` 与 `activationGate` 都调用 `assertArtifactDigest`，函数体内不再留第二份比较 |

不能直接调用 `deploy()` 的原因：它接着会在 `ARTIFACT_ROOT` 下写 `cordis.patch.yml`，并探测 ERP/QMS MCP。DSH 进程是 `activate()` 调用 `startRuntime()` 才启动的，不在摘要函数里。那条路径留在下面的 NOT RUN，避免把写盘或进程启动写成已经对过回执。

## 命令与结果

Node 是 `C:\Program Files\nodejs\node.exe`，版本 `v24.19.0`。平台 `win32`。仓库根目录执行。

```text
node --check node-agent/node-agent.mjs
node --check node-agent/test/e02-overlap-fields.test.mjs
node --check node-agent/test/artifact-digest-expected.test.mjs
node --check .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs
```

四条退出码都是 0。

```text
cd node-agent
node --test --test-reporter=spec test/e02-overlap-fields.test.mjs test/artifact-digest-expected.test.mjs test/e02-copy-isolation.test.mjs
```

`20` pass / `0` fail / `0` skipped。其中新增 7 条重叠字段、4 条摘要比较，其余 9 条是原有 E-02 副本隔离。

```text
cd node-agent
node --test --test-reporter=spec test/*.test.mjs
```

`330` pass / `0` fail / `0` skipped / `0` todo，`duration_ms` `34694`。这包含上面的新增用例。其中 ERP MCP 的既有用例启动过本机 DSH 做工具可见性检查；那不是工件回执 digest 对账。

```text
node .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs
```

`summary 17/17 failed 0`。三条 NOT RUN 的 id 与 PR #81 相同。会话摘要因新 nonce 变化（v1 `sha256:ad662cf0328350fb3e2625291c4ed6deb2c5694854dcaec8dc40a5ca5d2441ed`，v2 `sha256:9c8528685642b4d57fbf94a6681fbaf66ef22cb6ec11bdd2270e9d45a6d902ea`，`signedAt` `2026-12-12T09:56:50.828Z`）。v1/v2/v3 工件摘要没有进入 diff。2026-12-25 补证重跑后结果 JSON 已更新为 20/20（新增 3 条 expectedDigest gate 用例，会话摘要因新 nonce 再变化属正常；17/17 当次快照保留在本页与 git 历史）。

## 未补（NOT RUN）

| ID | 这次的环境 | 为什么没有跑 | 后续路径 |
|---|---|---|---|
| `dsh-process-and-cordis-patch` | `dsh --version` 为 `0.2.2-rc.1`（`C:\Users\刘国良\.local\bin\dsh.cmd`）。CLI 在，这次没有用它做装载回执对账，也没有写出 `cordis.patch.yml` | 对账要走 `activate()` → `deploy()` 写 patch 再 `startRuntime()`。摘要门测试停在 `assertArtifactDigest` | 隔离 lab 中启动 DSH，把执行回执 digest 与已签工件比较。不要把 node-agent 里既有的 ERP 工具可见性用例当成这次对账 |
| `governance-release-manifest-verify` | `governance/node_modules` 不存在，没有 `tsx` | `verifyReleaseManifest` 在 `governance/src/asset-production.ts`，导入会拉起治理包。脚本没有尝试这个导入。编译器摘要对照仍然跑通（`governanceCompilerImported=true`），那是另一项 | WSL `c1test`、ext4、UTF-8、Node 24：`cd governance && node --import tsx --test test/skill-manifest.test.mjs` |
| `governance-http-mtls-e03` | 没有治理面进程，没有 mTLS，没有 Postgres | Ready POST 仍由实验进程内的传输层回显，不是 E-03 | CI `node:24` 作业跑 `governance/test/deliv-node-agent-protocol.test.mjs`。`DATABASE_URL` 不指向生产。Windows 上嵌入式 Postgres 会因 GBK 用户名在 `initdb` 失败，那次失败不能当成这次结果 |

这三项是没有跑，不是跑过之后失败。

## 不声称的事

- 不声称 M4 通过，不声称 GAPA-R4-02 的 DSH 执行回执已经对上。
- 不声称独立 QA 或 SEC 已签字。
- 不声称本地 Ready 回显等于治理面 E-03。
- 不合并本分支，不改生产库和生产迁移。
