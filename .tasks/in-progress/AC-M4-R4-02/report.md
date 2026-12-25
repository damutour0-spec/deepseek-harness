# item 92 / AC-M4 R4-02 剩余证据补齐报告（2026-12-25）

| 项 | 内容 |
|---|---|
| 文档 ID | `AC-M4-R4-02-RESIDUAL-20261225` |
| 角色 | A/C 线实现 worker（实验作者；**不是**独立 QA / SEC 签字） |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `12212f924cf94ae8ca7bc26e6a561f3d60bea2c4` |
| 分支 | `damutour0-spec/item-92-ac-m4-r4-02`（本地专用分支已 fast-forward 到上述基线） |
| M4 | **不通过、不声称通过** |
| 生产 / MARKET | 未连接、未改生产、未开 MARKET；`productionTouched=false` |
| 真实 `.dsh` | 未读取、未修改、未删除；真实 DSH 尝试使用工作区内独立 `DSH_HOME` 临时目录，结束后清理 |

## 1. 目标与范围

补齐 item 92（AC-M4 R4-02 在 R4-02 CONDITIONAL PASS 后仍缺的）证据：

1. **① 真实 DSH 启动 / 回执对账**：在隔离 lab 内启动真实 DSH，并对账激活回执 digest。
2. **② `cordis.patch.yml`**：由真实 `deploy()` 落盘，并与签名工件 / `runtimePatch` 对齐，补成可复跑 lab 证据。
3. **③ Node 24 governance HTTP/mTLS E-03 与 release-manifest 验证**：本地 Node 24 实跑 + CI Node 24 作业。
4. **④ E-02 7 个重叠字段**：核对 7/7 负向与正向覆盖。
5. **⑤ `activationGate` 的 `expectedDigest`**：确认与 `deploy()` 共用摘要门并覆盖端到端行为。

不声称 M4 PASS 或生产准入；未执行 / 环境阻断项逐项标 `NOT RUN`。

## 2. 变更内容

- 保留并沿用前次工作区已有改动：
  - `node-agent/node-agent.mjs`：导出 `deploy(artifactId, expectedDigest)`（行为不变，仅导出）。
  - `node-agent/test/deploy-expected-digest.test.mjs`：真实 `deploy()` 的 3 条用例（expectedDigest 匹配落盘、不一致写盘前拒绝、content_digest 篡改先拒绝）。
  - `node-agent/test/e02-overlap-fields.test.mjs`：补齐 `sessionId`/`revocationEpoch`/`audience`、`tenantId`/`sessionManifestDigest`/`lease.leaseId`/`lease.nonce` 的负向拒绝。
- **本次补充**：
  - `node-agent/test/e02-overlap-fields.test.mjs`：为剩余 4 个字段各补 1 条单字段正向放行用例，加上原有 3 条单字段正向与 1 条 7 字段全正向，共 **7 负向 + 7 单字段正向 + 1 全字段正向**（另 1 条真实 Ed25519 夹具断言）。
  - `.tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs`：为 `activationGate` 增加 3 条 `expectedDigest` 用例（匹配放行、不一致 `EXPECTED_DIGEST_MISMATCH` 拒绝且不写盘、`content_digest` 篡改先 `DIGEST_MISMATCH`）；修正过时 NOT RUN 说明并重跑结果 JSON（20/20 pass）。
  - `.tasks/in-progress/GAPA-R4-02/loading-experiment-20261212.md`、`residual-evidence.md`：加 2026-12-25 补证说明，保留 2026-12-12 历史快照口径。
  - `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs`：可复跑 lab 脚本，覆盖 ②⑤，并在工作区内隔离 `DSH_HOME` 尝试真实 DSH 启动与回执对账（受版本锁阻断，记 NOT RUN）。
  - `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt-result.json`：脱敏运行结果（4/4 PASS；真实 DSH 项 NOT RUN）。
  - `.tasks/in-progress/AC-M4-R4-02/evidence/cordis.patch.yml`：`deploy()` 生成的 patch 副本（无凭据；`file://` 指向本机仓库 bundles 路径）。
  - `.tasks/in-progress/AC-M4-R4-02/evidence/mtls-live-verification.json`：`npm run test:mtls` 报告副本。
  - `.tasks/in-progress/AC-M4-R4-02/evidence/governance-node24-summary.json`：Node 24 governance 测试与 mTLS 结果摘要（含命令与计数）。
  - `.tasks/in-progress/AC-M4-R4-02/report.md`：本报告。
  - `.github/workflows/regression.yml`：新增 `governance-node24` 作业（ubuntu-latest + Node 24），运行 E-03/release-manifest 测试与真实 TLS/mTLS smoke。
- 清理：已删除前次遗留临时文件 `.tasks/in-progress/AC-M4-R4-02/release-manifest-and-protocol.tmp.txt`；未跟踪根 `package-lock.json` 不纳入本 PR（保持未跟踪，未提交）。

## 3. 验证证据（逐项）

环境：Windows x64，Node `v24.19.0`（`C:\Program Files\nodejs\node.exe`）。测试运行器以管道 spawn 子进程在沙箱下报 EPERM，按任务说明使用升级权限执行。

| # | 项 | 命令 | 结果 |
|---|---|---|---|
| 1 | node-agent 定向 R4-02 用例 | `node --test --test-reporter=spec node-agent/test/e02-overlap-fields.test.mjs node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs node-agent/test/e02-copy-isolation.test.mjs` | **PASS**：`tests 32 / pass 32 / fail 0`（其中 e02-overlap 16、deploy 3、artifact-digest-expected 4、e02-copy-isolation 9） |
| 2 | E-02 7/7 覆盖核对 | 同上 e02-overlap | **PASS**：7 个字段各 1 负向 + 1 正向，另有 7 字段全正向；见 §3.1 |
| 3 | ⑤ `deploy()` expectedDigest | `node --test --test-reporter=spec node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs` | **PASS**：deploy 3/3 + 共用门 4/4（含源码锁定 deploy/activationGate 都调用 `assertArtifactDigest`） |
| 4 | ⑤ `activationGate` expectedDigest | `node .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs` | **PASS**：`summary 20/20 failed 0`；新增 3 条（`artifact-v3-gate-expected-digest-match`、`reject-expected-digest-mismatch`、`reject-content-digest-tamper-before-expected-digest`） |
| 5 | ②④⑤ lab（deploy/cordis + expectedDigest 共用门） | `node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs` | **PASS**：`summary 4/4 failed 0`；`cordis.patch.yml` 与 `runtimePatch(signed payload)` 逐字节一致，含 7 行安全覆盖且无 ERP/QMS 行；mismatch/tamper 均不写盘 |
| 6 | ① 真实 DSH 启动/回执对账 | 同上 lab 脚本（隔离 `DSH_HOME`/`DSH_AGENTS_HOME`/`HOME`/`USERPROFILE` 于工作区临时目录） | **NOT RUN**：见 §3.2（已实际 spawn 真实 DSH，但版本锁阻断且激活失败；不记 PASS） |
| 7 | ③ Node 24 governance E-03/release-manifest | `cd governance && node --import tsx --test --test-concurrency=1 --test-reporter=spec test/deliv-node-agent-protocol.test.mjs test/deliv-session-manifest.test.mjs test/deliv-session-e2.test.mjs test/release-signing.test.mjs test/skill-manifest.test.mjs` | **PASS**：`tests 66 / pass 66 / fail 0 / skipped 0`，`duration_ms 73246.3573`（含 embedded PostgreSQL 18.4 与真实治理 HTTP E-01→E-02→装载→E-03 全链路） |
| 8 | ③ Node 24 real HTTPS/mTLS | `cd governance && PATH="C:\Program Files\Git\usr\bin;$env:PATH"; npm.cmd run test:mtls` | **PASS**：`ok=true`，10/10 checks true（临时测试 CA；`enterpriseCaVerified=false`、`externalWeComOAuthVerified=false` 为脚本明示未做） |
| 9 | node-agent 全量回归 | `cd node-agent && node --test --test-reporter=spec test/*.test.mjs` | **部分失败**：`tests 343 / pass 340 / fail 3 / skipped 0`；3 条失败全部是既有真实 DSH e2e `test/erp-mcp.e2e.test.mjs`（task-75×2、task-78），错误均为 `sdk-preset/bound` listener 失败，与 §3.2 的 DSH 版本不一致同因，不是本次新增用例失败 |
| 10 | CI Node 24 job | `.github/workflows/regression.yml` 新增 `governance-node24`（Node 24 执行第 7、8 项命令） | 见 PR checks（本地 Node 24 已实跑第 7、8 项；CI 结果以 PR 检查为准，未提前声称绿） |

### 3.1 E-02 7/7 字段覆盖（`node-agent/test/e02-overlap-fields.test.mjs`）

| 字段 | 负向测试 | 正向测试 |
|---|---|---|
| `session.sessionId` | 外层 `ses.other` → `SES_OUTER_COPY_MISMATCH`，只有 GET | 外层等于已签 `sessionId` → 装载并 POST Ready |
| `session.tenantId` | 外层 `tenant.attacker` → 同上 | 外层等于已签 `tenantId` → 装载并 POST Ready |
| `session.sessionManifestDigest` | 外层改全 0 sha256 → 同上 | 外层等于已签 `contentDigest` → 装载并 POST Ready |
| `session.revocationEpoch` | 外层 +1 → 同上 | 外层等于已签 epoch → 装载并 POST Ready |
| `lease.leaseId` | 外层 `lease.attacker` → 同上 | 外层等于已签 `leaseId` → 装载并 POST Ready |
| `lease.nonce` | 外层 `nonce.attacker` → 同上 | 外层等于已签 `nonce` → 装载并 POST Ready |
| `lease.audience` | 外层 `dshres.attacker` → 同上 | 外层等于已签 `audience` → 装载并 POST Ready |
| 全 7 字段组合 | — | 7 字段全部与签名 Manifest 一致 → 装载并 POST Ready |

夹具由 `createSessionFixture()` 用 Ed25519 真实签名；被改的是未签名外层副本；拒绝发生在 Ready POST 之前。

### 3.2 ① 真实 DSH 启动/回执对账：NOT RUN 与精确阻塞

- 已安装 DSH CLI 位于 `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`，`dsh --version`（隔离 HOME 下探测）为 **`0.3.0-rc.5`**；而 `governance/config/dsh-version.lock` 为 `EXACT_LOCK` **`0.2.2-rc.1`**（变更需显式更新 lock 并做升级回归；本单不改）。
- lab 脚本用工作区内隔离目录作为 `DSH_HOME` / `DSH_AGENTS_HOME` / `HOME` / `USERPROFILE`，真实 DSH 进程已实际 spawn（debug 行显示 `--profile sdk --patch .../cordis.patch.yml`；`cordis.patch.yml` 已由 `deploy()` 落盘）。
- 但 `sdk-preset/bound` listener 失败，node-agent 报 `DSH 初始化/激活失败 ... one or more listeners of event "sdk-preset/bound" failed`；未产生 `active.json`，未拿到 `acceptNewTasks=true` 的 ready 心跳，因此**不能**声称执行回执 digest 对账通过。
- 现存 `node-agent/test/erp-mcp.e2e.test.mjs` 在同一安装版本上同样 3 条失败（相同 `sdk-preset/bound` listener 错误），说明这是环境版本不一致/兼容性阻断，不是本 lab 配置独有。
- 因此 ① 记 **NOT RUN**，阻塞条件：需要安装/提供锁定的 DSH `0.2.2-rc.1` 后重跑 `lab-deploy-dsh-receipt.mjs`；本单未下载/安装其他 DSH 版本，也未触碰真实 `.dsh`。
- 说明：本 lab 的 `deploy()` 落盘与 `cordis.patch.yml` 对齐检查（②）在真实 DSH 启动之前独立完成并 PASS，不依赖该版本。

## 4. 未覆盖项与风险（NOT RUN）

| ID | 状态 | 原因 / 边界 |
|---|---|---|
| `real-dsh-activation-receipt` | **NOT RUN** | 已安装 DSH `0.3.0-rc.5` ≠ 锁 `0.2.2-rc.1`；真实 DSH 可 spawn 但 `sdk-preset/bound` listener 失败；需锁定版本重跑（§3.2） |
| `real-llm-turn-and-tool-execution` | **NOT RUN** | lab 停在 DSH initialize/session/PEP 激活前；未调用 LLM、未发 prompt、未执行工具；未连接外部 ERP/QMS/RIT |
| `production-node-and-real-mtls-ca` | **NOT RUN** | 无生产节点/网络/DB，无企业 CA/真实 mTLS/RIT；`test:mtls` 只用临时测试 CA（`enterpriseCaVerified=false`、`externalWeComOAuthVerified=false`） |
| `market-admission-m4` | **NOT RUN / 不声称** | 不声称 M4 PASS、不声称准入转正、不开启 MARKET、不声称 item 182 已验证 |
| 完整 `node-agent` 全量回归 | **340/343 通过，3 失败** | 3 条失败均为既有真实 DSH e2e，受上述 DSH 版本阻断；非本次新增用例失败 |
| Docker PG16 / 真实外部系统 | **NOT RUN** | 本次治理测试使用 embedded PostgreSQL 18.4；未用 Docker，未连外部系统 |

风险：`cordis.patch.yml` 中 `file://` URL 是本机仓库绝对路径，仅作 lab 生成与逐字节对齐证据；部署到其他节点时由该节点 `deploy()` 重新生成。证据 JSON 已脱敏（无 token/私钥/nonce 原值；Release 密钥为运行期临时 Ed25519 测试密钥，不落盘；mtls 报告只含布尔检查）。

## 5. 可复跑命令汇总

```powershell
# 仓库根目录（Node v24.19.0）
node --test --test-reporter=spec node-agent/test/e02-overlap-fields.test.mjs node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs node-agent/test/e02-copy-isolation.test.mjs
node .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs
node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs

# governance（Node 24）
cd governance
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/deliv-node-agent-protocol.test.mjs test/deliv-session-manifest.test.mjs test/deliv-session-e2.test.mjs test/release-signing.test.mjs test/skill-manifest.test.mjs
$env:PATH = "C:\Program Files\Git\usr\bin;" + $env:PATH
npm.cmd run test:mtls
```

CI：`.github/workflows/regression.yml` 的 `governance-node24` 作业在 `ubuntu-latest` + Node 24 上执行上面两条 governance 命令。

## 6. 回滚方式

- 回滚：`git revert <本 PR merge commit>`（或 revert 本分支提交）；不改迁移、不写库、不改生产配置/开关，回滚无数据影响。
- 代码面仅导出 `deploy()`（不改变原调用方行为）+ 测试 + lab 脚本/证据 + CI 新增独立作业；无生产路径变更。
- 本 PR 不合并、不声称 M4 PASS；结论留给独立 QA / Owner。
