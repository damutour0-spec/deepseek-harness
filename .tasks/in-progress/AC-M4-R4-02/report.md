# item 92 / AC-M4 R4-02 剩余证据补齐报告（2026-12-25）

| 项 | 内容 |
|---|---|
| 文档 ID | `AC-M4-R4-02-RESIDUAL-20261225` |
| 角色 | A/C 线实现 worker（实验作者；**不是**独立 QA / SEC 签字） |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `6182282f6d67785b00d245ffb7491a295467acab`（PR #179 merge；本分支基于此） |
| 分支 | `lab/ac-m4-r4-02-real-dsh-locked`（PR #179 原分支 `damutour0-spec/item-92-ac-m4-r4-02` @ `bfe87d3` 已合并） |
| M4 | **不通过、不声称通过** |
| `real-dsh-activation-receipt` | **PASS（限定范围）**：锁定 DSH `0.2.2-rc.1` 在隔离环境完成 initialize + sdk-preset 绑定 + permission-pep 激活，`active.json` 与 ready 心跳 `observedDigest` 对账通过；**不含** LLM 轮次/提示词/工具执行（§3.2/§3.3） |
| 生产 / MARKET | 未连接、未改生产、未开 MARKET；`productionTouched=false` |
| 真实 `.dsh` | lab 与锁定复跑的 DSH 子进程环境变量全部隔离于工作区临时目录并已删除；未主动读取/修改真实 `.dsh`；未改全局 DSH 安装 |

## 1. 目标与范围

补齐 item 92（AC-M4 R4-02 在 R4-02 CONDITIONAL PASS 后仍缺的）证据：

1. **① 真实 DSH 启动 / 回执对账**：在隔离 lab 内启动真实 DSH，并对账激活回执 digest。
2. **② `cordis.patch.yml`**：由真实 `deploy()` 落盘，并与签名工件 / `runtimePatch` 对齐，补成可复跑 lab 证据。
3. **③ Node 24 governance HTTP/mTLS E-03 与 release-manifest 验证**：本地 Node 24 实跑 + CI Node 24 作业。
4. **④ E-02 7 个重叠字段**：核对 7/7 负向与正向覆盖。
5. **⑤ `activationGate` 的 `expectedDigest`**：确认与 `deploy()` 共用摘要门并覆盖端到端行为。

不声称 M4 PASS 或生产准入；未执行 / 环境阻断项逐项标 `NOT RUN`。

## 2. 变更内容

### 2.1 PR #179 已合并内容（基线 `6182282f`）

- `node-agent/node-agent.mjs`：导出 `deploy(artifactId, expectedDigest)`（行为不变，仅导出）。
- `node-agent/test/deploy-expected-digest.test.mjs`：真实 `deploy()` 的 3 条用例（expectedDigest 匹配落盘、不一致写盘前拒绝、content_digest 篡改先拒绝）。
- `node-agent/test/e02-overlap-fields.test.mjs`：E-02 7 字段的 7 负向 + 7 单字段正向 + 1 全字段正向（另 1 条真实 Ed25519 夹具断言）。
- `.tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs`：`activationGate` 的 3 条 `expectedDigest` 用例（20/20 pass）。
- `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs`：可复跑 lab 脚本（②⑤ + 隔离 `DSH_HOME` 真实 DSH 启动尝试）。
- `.tasks/in-progress/AC-M4-R4-02/evidence/{cordis.patch.yml,mtls-live-verification.json,governance-node24-summary.json}`。
- `.github/workflows/regression.yml`：新增 `governance-node24` 作业（ubuntu-latest + Node 24）。

### 2.2 本次追加（基于 PR #179 merge `6182282f`）

- `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs`：小修（不改变产品逻辑）：
  - 记录实际 `dshCliSource`、`dshCliPathRelative`、版本探测 exit code/stderr 摘要，避免把 `DSH_CLI` 覆盖误写成固定桌面路径；
  - 修复真实 DSH 成功分支的 spawn 路径断言：debug 行 `args` 是 `JSON.stringify` 后的字符串（Windows 反斜杠被转义），改为解析 spawn 参数并与已落盘 `cordis.patch.yml` 绝对路径比较；
  - 若版本仍不等于 lock（例如仍用已安装 0.3.0-rc.5），保留原来的 `NOT RUN` 行为，不伪造 PASS。
- `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt-result.json`：用隔离获取并校验的锁定 DSH `0.2.2-rc.1` 重跑，**5/5 PASS**（`real-dsh-activation-receipt` PASS）。
- `.tasks/in-progress/AC-M4-R4-02/evidence/dsh-locked-0.2.2-rc.1-provenance.json`：锁定版本来源、tarball 哈希/integrity、隔离安装摘要、版本探测、隔离与清理说明。
- `.tasks/in-progress/AC-M4-R4-02/report.md`：本报告（更新 ① 状态、阻塞解除证据与复跑命令）。
- 未改产品代码、测试、治理、迁移、CI；未提交未跟踪的根目录 `package-lock.json`；`cordis.patch.yml` 与基线逐字节一致；隔离安装与临时目录（`.tmp/`、`.tasks/.../.tmp/`）未提交并已清理。

## 3. 验证证据（逐项）

环境：Windows x64，Node `v24.19.0`（`C:\Program Files\nodejs\node.exe`）。受限沙箱下 Node 管道 spawn 子进程报 `EPERM`，按任务说明使用升级权限执行（仅针对需要 spawn 的命令）。

| # | 项 | 命令 | 结果 | 运行轮次 |
|---|---|---|---|---|
| 1 | node-agent 定向 R4-02 用例 | `node --test --test-reporter=spec node-agent/test/e02-overlap-fields.test.mjs node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs node-agent/test/e02-copy-isolation.test.mjs` | **PASS**：`tests 32 / pass 32 / fail 0`（e02-overlap 16、deploy 3、artifact-digest-expected 4、e02-copy-isolation 9） | PR #179 |
| 2 | E-02 7/7 覆盖核对 | 同上 e02-overlap | **PASS**：7 个字段各 1 负向 + 1 正向，另有 7 字段全正向；见 §3.1 | PR #179 |
| 3 | ⑤ `deploy()` expectedDigest | `node --test --test-reporter=spec node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs` | **PASS**：deploy 3/3 + 共用门 4/4（含源码锁定 `deploy()`/`activationGate` 都调用 `assertArtifactDigest`） | PR #179 |
| 4 | ⑤ `activationGate` expectedDigest | `node .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs` | **PASS**：`summary 20/20 failed 0`；含 3 条 expectedDigest 用例 | PR #179 |
| 5 | ②④⑤ lab（deploy/cordis + 共用门 + 限定范围真实 DSH） | `DSH_CLI=<隔离 0.2.2-rc.1>/node_modules/.bin/dsh.cmd` + 隔离 HOME/USERPROFILE/DSH_HOME/… 后 `node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs` | **PASS**：`summary 5/5 failed 0`；4 条 deploy/expectedDigest 用例 + `real-dsh-activation-receipt` PASS；详见 §3.2 | **本次追加** |
| 6 | ① 真实 DSH 启动/回执对账 | 同 #5（`real-dsh-activation-receipt`） | **PASS（限定范围）**：真实 DSH CLI `0.2.2-rc.1`（`EXACT_LOCK`）成功启动、激活 `role.r4-02-lab`、`active.json` 写入、assignment/runtime 心跳 ready 且 `observedDigest` 与签名 `content_digest` 一致；见 §3.2 | **本次追加** |
| 7 | ③ Node 24 governance E-03/release-manifest | `cd governance && node --import tsx --test --test-concurrency=1 --test-reporter=spec test/deliv-node-agent-protocol.test.mjs test/deliv-session-manifest.test.mjs test/deliv-session-e2.test.mjs test/release-signing.test.mjs test/skill-manifest.test.mjs` | **PASS**：`tests 66 / pass 66 / fail 0 / skipped 0`，`duration_ms 73246.3573`（含 embedded PostgreSQL 18.4 与真实治理 HTTP E-01→E-02→装载→E-03 全链路） | PR #179 |
| 8 | ③ Node 24 real HTTPS/mTLS | `cd governance && PATH="C:\Program Files\Git\usr\bin;$env:PATH"; npm.cmd run test:mtls` | **PASS**：`ok=true`，10/10 checks true（临时测试 CA；`enterpriseCaVerified=false`、`externalWeComOAuthVerified=false` 为脚本明示未做） | PR #179 |
| 9 | node-agent 全量回归 | `cd node-agent && node --test --test-reporter=spec test/*.test.mjs` | **部分失败（历史记录，本次追加未重跑）**：`tests 343 / pass 340 / fail 3 / skipped 0`；3 条失败均为既有真实 DSH e2e `test/erp-mcp.e2e.test.mjs`，错误为 `sdk-preset/bound` listener 失败（当时使用已安装 0.3.0-rc.5；本次以隔离锁定 0.2.2-rc.1 只重跑了 lab 脚本，未重跑该 e2e） | PR #179 |
| 10 | CI Node 24 job | `.github/workflows/regression.yml` 的 `governance-node24`（Node 24 执行 #7、#8 命令） | 见 PR #179 checks（本次追加未改 CI） | PR #179 |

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

### 3.2 ① 真实 DSH 启动 / 回执对账：PASS（本次追加，限定范围）

**锁定版本与隔离获取（来源与校验）**

- 本机已安装桌面版 DSH CLI 位于 `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`（启动 `DeepSeek Harness.exe` 的 `app.asar/dsh/.../dsh-desktop-host/lib/cli.js`），只读探测版本为 **`0.3.0-rc.5`**；`app.asar` 中检索到的 `@deepseek-ai/dsh*` 包版本均为 `0.3.0-rc.5`。`Downloads` 中安装包也是 `deepseek-harness-0.3.0-rc.5-win-x64.exe`（sha256 `1120cc9f3b0f…`）。此前在 0.3.0-rc.5 上真实启动报 `sdk-preset/bound` listener 失败，与版本不等于 `EXACT_LOCK 0.2.2-rc.1` 一致。
- 在本地常见目录（Programs、updater 缓存、AppData、npm cache、Downloads）未发现 0.2.2-rc.1 安装包/缓存；随后确认官方公开 npm 包 `@deepseek-ai/dsh@0.2.2-rc.1` 可用（`publishConfig.access=public`；npmjs 与 npmmirror 元数据一致）。
- **只安装到工作区隔离前缀**（未全局安装、未改全局 DSH）：
  - 获取：`npm --cache <workspace>/.tmp/npm-cache-locked pack @deepseek-ai/dsh@0.2.2-rc.1 --pack-destination <workspace>/.tmp`
  - tarball：`deepseek-ai-dsh-0.2.2-rc.1.tgz`，25197 bytes / 20 files；sha256 `ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6`；sha1 `95d1cf510061a57c97b4a68d43336658bcec6af1`；integrity `sha512-ijR9UEVYkG15Q/Q79JzvzLBzQOQfc63VLr9n6flpwHPhr5IKn2UxthnSoto/P9l7qGd7pPvI1Ra6TW7LH3oKpg==`（与两次 registry 元数据完全一致）。
  - 安装：`npm --prefix <workspace>/.tmp/dsh-locked-0.2.2-rc.1 --cache <workspace>/.tmp/npm-cache-locked install --ignore-scripts --no-audit --no-fund --save-exact <tarball>` → 650 packages；`@deepseek-ai` scope 330 个包，其中 320 个版本精确 `0.2.2-rc.1`，其余 10 个为声明范围依赖（`@deepseek-ai/cordis@4.1.0` 等，见 provenance JSON）。
  - 版本探测：隔离 `HOME/USERPROFILE/DSH_HOME/DSH_AGENTS_HOME/APPDATA/LOCALAPPDATA/TEMP` 下 `dsh.cmd --version` → **`0.2.2-rc.1`**，exit 0；探测后隔离目录无新增文件。完整来源/哈希见 `evidence/dsh-locked-0.2.2-rc.1-provenance.json`。

**隔离运行与结果**

- 运行 lab 时父进程与子进程均隔离：`DSH_CLI=<workspace>/.tmp/dsh-locked-0.2.2-rc.1/node_modules/.bin/dsh.cmd`；`HOME`/`USERPROFILE`/`DSH_HOME`/`DSH_AGENTS_HOME`/`APPDATA`/`LOCALAPPDATA`/`TEMP`/`TMP` 全部指向工作区 `.tmp/run-isolated/...`；lab 脚本自行把 node-agent 子进程环境改为系统白名单 + 每轮工作区临时 `DSH_HOME`/`DSH_AGENTS_HOME`/`HOME`/`USERPROFILE`；控制面为 `127.0.0.1` 内存 stub，Release 使用运行期临时 Ed25519 测试密钥；未连生产/外部系统、未调用 LLM。
- 首次以锁定版本运行时 4 条 deploy 用例与 DSH 激活本身均已成功，仅 lab 断言因 Windows 路径 JSON 转义失败（`spawn line must point at the deployed cordis.patch.yml`）；修复断言（解析 spawn args 后与落盘 patch 绝对路径比较）重跑：
  - 命令：`node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs`（受限沙箱下需升级权限以允许管道子进程 spawn）
  - 结果：**`PASS real-dsh-activation-receipt`，`summary 5/5 failed 0`，exit 0**。
- 逐项断言（见 `lab-deploy-dsh-receipt-result.json`）：
  - 真实 DSH CLI 被 spawn：debug 行 `command=.../dsh.cmd`，args 含 `--profile sdk --patch "<已落盘 cordis.patch.yml>"`，解析后的 patch 路径与 `deploy()` 落盘路径一致；
  - 真实 DSH 完成 `initialize`、创建会话并触发 `plugin:mfg/permission-pep/activated`（preset `role.r4-02-lab`），node-agent 收集到该激活证据（`runtimeEvidenceDigestMatchesSignedArtifact=true`）；
  - `active.json`：`id=ba.r4-02-daemon-lab`、`digest=sha256:021b1e2e97d97b36aa6458a73d8b12f98d6f6de110497976fe533a1919f8c5cd`、`presetId=role.r4-02-lab`；
  - `package.json.contentDigest` 等于已签 `content_digest`；节点落盘 `cordis.patch.yml` 与 `runtimePatch(signed payload)` 逐字节一致；
  - assignment heartbeat：`status=ready`、`acceptNewTasks=true`、`observedArtifactId=ba.r4-02-daemon-lab`、`observedDigest=signed content_digest`；
  - runtime-instance heartbeat：`status=ready`、`acceptNewTasks=true`、`observedArtifactId/observedDigest` 同上；
  - 隔离 `DSH_HOME` 位于工作区内且产生了 `profiles/sdk/{cordis.yml,cordis.patch.yml,package.json,pnpm-workspace.yaml}` 与 `.credentials.yaml` 占位文件（只记录文件名，不读取/不复制内容；隔离目录运行后已删除）；`DSH_AGENTS_HOME` 为空；未向 lab/DSH 子进程传入真实用户 `.dsh`。
- 结论：① 在 **DSH CLI 0.2.2-rc.1（EXACT_LOCK）** 下从 `NOT RUN` 更新为 **PASS（限定范围）**；范围仅限真实 DSH 启动、preset 激活与激活回执/心跳 digest 对账，**不包含** LLM 轮次、prompt、工具执行，也不构成 M4 PASS、准入或独立 QA 结论。

### 3.3 说明：为何此前 NOT RUN 及本次如何解除

- 此前阻塞不是 lab 逻辑本身，而是本机已安装的桌面版 DSH 为 `0.3.0-rc.5`，与 `governance/config/dsh-version.lock` 的 `EXACT_LOCK 0.2.2-rc.1` 不一致；0.3.0-rc.5 在 `sdk-preset/bound` listener 上失败，无 `active.json` 与 ready 心跳。
- 本次通过官方公开 npm 包在隔离目录取得精确 `0.2.2-rc.1` 后，无需调整版本锁、无需改全局安装、无需触碰真实 `.dsh`，真实 DSH 即可完成启动与激活回执对账。
- 边界不变：未声称 M4 PASS/准入，未连接生产/10.0.6.185/SSH/DB/MARKET，未使用真实凭据，未执行真实 LLM/工具轮次。

## 4. 未覆盖项与风险（NOT RUN / 限定范围）

| ID | 状态 | 原因 / 边界 |
|---|---|---|
| `real-dsh-activation-receipt` | **PASS（限定范围）** | 真实 DSH CLI `0.2.2-rc.1` 隔离运行，完成 initialize + sdk-preset 绑定 + permission-pep 激活，`active.json` 与 ready 心跳 digest 对账通过；**不含** LLM/工具执行，非生产验收、非 QA 签字（§3.2） |
| `real-llm-turn-and-tool-execution` | **NOT RUN** | lab 停在 DSH initialize/session/PEP 激活；未调用 LLM、未发 prompt、未执行工具；未连接外部 ERP/QMS/RIT |
| `production-node-and-real-mtls-ca` | **NOT RUN** | 无生产节点/网络/DB，无企业 CA/真实 mTLS/RIT；`test:mtls` 只用临时测试 CA（`enterpriseCaVerified=false`、`externalWeComOAuthVerified=false`） |
| `market-admission-m4` | **NOT RUN / 不声称** | 不声称 M4 PASS、不声称准入转正、不开启 MARKET、不声称 item 182 已验证 |
| 完整 `node-agent` 全量回归 | **本次追加未重跑** | PR #179 记录为 340/343；3 条失败均为既有真实 DSH e2e `erp-mcp.e2e.test.mjs`，当时受已安装 0.3.0-rc.5 的 `sdk-preset/bound` 阻断；本次以隔离锁定 0.2.2-rc.1 只重跑 `lab-deploy-dsh-receipt.mjs`（5/5 PASS），未重跑该 e2e/全量回归 |
| Docker PG16 / 真实外部系统 | **NOT RUN** | 治理测试使用 embedded PostgreSQL 18.4；未用 Docker，未连外部系统 |

风险与脱敏说明：

- 锁定 DSH 安装、npm cache、tarball、隔离 `HOME`/`DSH_HOME` 与运行目录均位于工作区 `.tmp/`（gitignored），证据采集后已删除；provenance JSON 仅记录包名、来源 URL、哈希、计数与相对路径。
- 隔离 `DSH_HOME` 中 DSH 自建的 `.credentials.yaml` 仅记录文件名，未读取/未复制内容，随隔离目录删除；未使用真实凭据。
- `cordis.patch.yml` 中 `file://` URL 是本机仓库绝对路径，仅作 lab 生成与逐字节对齐证据；部署到其他节点时由该节点 `deploy()` 重新生成。
- 证据 JSON 已脱敏（无 token/私钥/nonce 原值；Release 密钥为运行期临时 Ed25519 测试密钥，不落盘；mtls 报告只含布尔检查）。
- 本机桌面版 DSH 0.3.0-rc.5 仅做只读安装位置/版本检查；受限沙箱曾拒绝其 crashpad 写操作；未修改全局安装、未主动读取或修改真实 `.dsh` 内容。

## 5. 可复跑命令汇总

```powershell
# 仓库根目录（Node v24.19.0）
node --test --test-reporter=spec node-agent/test/e02-overlap-fields.test.mjs node-agent/test/deploy-expected-digest.test.mjs node-agent/test/artifact-digest-expected.test.mjs node-agent/test/e02-copy-isolation.test.mjs
node .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs

# governance（Node 24）
cd governance
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/deliv-node-agent-protocol.test.mjs test/deliv-session-manifest.test.mjs test/deliv-session-e2.test.mjs test/release-signing.test.mjs test/skill-manifest.test.mjs
$env:PATH = "C:\Program Files\Git\usr\bin;" + $env:PATH
npm.cmd run test:mtls
```

锁定 DSH `0.2.2-rc.1` 隔离获取并复跑 `lab-deploy-dsh-receipt.mjs`（仓库根目录；仅在 `.tmp/` 内操作，不全局安装、不触碰真实 `.dsh`）：

```powershell
# 1) 隔离获取并校验 @deepseek-ai/dsh@0.2.2-rc.1（tarball sha256 应为 ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6）
New-Item -ItemType Directory -Force .tmp\npm-cache-locked | Out-Null
npm --cache .tmp\npm-cache-locked pack @deepseek-ai/dsh@0.2.2-rc.1 --pack-destination .tmp
Get-FileHash .tmp\deepseek-ai-dsh-0.2.2-rc.1.tgz -Algorithm SHA256
npm --prefix .tmp\dsh-locked-0.2.2-rc.1 --cache .tmp\npm-cache-locked install --ignore-scripts --no-audit --no-fund --save-exact .tmp\deepseek-ai-dsh-0.2.2-rc.1.tgz

# 2) 在隔离 HOME/USERPROFILE/DSH_HOME/... 下运行 lab
$ws = (Get-Location).Path
$runRoot = Join-Path $ws '.tmp\run-isolated'
$isoHome = Join-Path $runRoot 'home'
$isoDshHome = Join-Path $runRoot 'dsh-home'
$isoAgents = Join-Path $runRoot 'agents-home'
$isoTmp = Join-Path $runRoot 'tmp'
foreach ($d in @($runRoot,$isoHome,$isoDshHome,$isoAgents,(Join-Path $isoHome 'AppData\Roaming'),(Join-Path $isoHome 'AppData\Local'),$isoTmp)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
$env:DSH_CLI = Join-Path $ws '.tmp\dsh-locked-0.2.2-rc.1\node_modules\.bin\dsh.cmd'
$env:DSH_HOME = $isoDshHome
$env:DSH_AGENTS_HOME = $isoAgents
$env:HOME = $isoHome
$env:USERPROFILE = $isoHome
$env:APPDATA = Join-Path $isoHome 'AppData\Roaming'
$env:LOCALAPPDATA = Join-Path $isoHome 'AppData\Local'
$env:TEMP = $isoTmp
$env:TMP = $isoTmp
node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs
# 期望：PASS real-dsh-activation-receipt，summary 5/5 failed 0；结束后删除 .tmp\run-isolated
```

> 说明：不设置 `DSH_CLI` 时，脚本回退到本机已安装桌面版 DSH（当前 0.3.0-rc.5 ≠ 锁定版本），会按原逻辑记 `real-dsh-activation-receipt: NOT RUN`，不会伪造 PASS；受限沙箱下 Node 管道子进程可能报 `spawn EPERM`，需按任务说明升级权限。
>
> CI：`.github/workflows/regression.yml` 的 `governance-node24` 作业在 `ubuntu-latest` + Node 24 上执行上面两条 governance 命令（本次追加未改 CI）。

## 6. 回滚方式

- 回滚：`git revert <本 PR merge commit>`（或 revert 本分支提交）；本分支相对基线 `6182282f` 仅修改 `.tasks/in-progress/AC-M4-R4-02/` 下 lab 脚本、结果 JSON、证据与报告，无产品代码/测试/迁移/生产配置变化，回滚无数据影响。
- PR #179 已有历史合并保持不变；本 PR 不合并、不声称 M4 PASS；结论留给独立 QA / Owner。
