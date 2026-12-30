# M4-18：`AC-M4-R4-02` 独立 QA/SEC 复核证据包与 `erp-mcp.e2e.test.mjs` 3 例复跑状态报告

> **独立签认红线声明**：本包由 B 线整理汇总，仅供 **A/C / Assurance 独立 QA/SEC 复核与签认**；**B 线严禁自签 `qaSignoff=true` 或自签 PASS**。`.tasks/in-progress/AC-M4-R4-02/report.md` 与 `lab-deploy-dsh-receipt-result.json` 严格保持 `qaSignoff=false`、`m4Pass=false`。

## 1. 原盘点条款
- **来源**：`01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` §1 `M4-18`、§2.5；`.tasks/in-progress/AC-M4-R4-02/report.md` §3/§4。
- **原缺口**：
  1. `AC-M4-R4-02`（PR #179 + PR #182）仅由实验作者自测，明示 `qaSignoff=false`，缺乏面向独立 QA/SEC 签认的完整核对包；
  2. PR #179 时 `node-agent` 全量 `340/343` 中失败的 3 条 `node-agent/test/erp-mcp.e2e.test.mjs`（受本机桌面版 DSH `0.3.0-rc.5` 的 `sdk-preset/bound` listener 失败阻断）未在锁定 `@deepseek-ai/dsh@0.2.2-rc.1`（tarball SHA256 `ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6`）隔离前缀下复跑。

## 2. `AC-M4-R4-02` 独立 QA/SEC 复核证据索引（供 A/C 逐项核验）

| 复核维度 | 仓内证据/源码路径 | 本次 `c80f51e5` 离线复核状态 | 证据等级 |
|---|---|---|---|
| **DSH 版本锁** | `governance/config/dsh-version.lock`（`0.2.2-rc.1`、`EXACT_LOCK`） | 核对一致（`m4-21-joint-gate-reconciliation.test.mjs` 断言锁定） | E0 |
| **锁定 tarball Provenance** | `.tasks/in-progress/AC-M4-R4-02/evidence/dsh-locked-0.2.2-rc.1-provenance.json` | 核对 `tarball.sha256 = ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6`、`qaSignoff=false`、`m4Pass=false` | E0 |
| **E-02 7/7 重叠字段 + `deploy()` expectedDigest + `session-manifest`** | `node-agent/test/e02-overlap-fields.test.mjs`、`deploy-expected-digest.test.mjs`、`artifact-digest-expected.test.mjs`、`e02-copy-isolation.test.mjs`、`session-manifest.test.mjs` | **本次 `c80f51e5` 实跑全绿**（45/45 PASS，日志见 `logs/m4-18-node-r402.log`） | E0 |
| **`activationGate` 共用门实验** | `.tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs` | **本次 `c80f51e5` 实跑全绿**（20/20 PASS，日志见 `logs/m4-18-lab-load.log`） | E0 |
| **`lab-deploy-dsh-receipt` 既往 5/5 证据** | `.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt-result.json`、`evidence/cordis.patch.yml` | 核对既有 5/5 记录：`activeJsonDigest === signedContentDigest === sha256:021b1e2e…`、`qaSignoff=false`、`realDshHomeTouched=false`；本次离线环境无本地 `0.2.2-rc.1` 前缀未重跑真 DSH 段 | 历史 E2-LAB（作者自测）/ 待 A/C 复核 |
| **Node 24 governance E-03 / release-manifest / test:mtls** | `governance/test/deliv-*.test.mjs`、`release-signing.test.mjs`、`skill-manifest.test.mjs`、`scripts/mtls-live-check.mjs` | 纯单测 `release-signing`+`deliv-session-manifest` **16/16 PASS**；嵌入式 PG 段本机 Windows `initdb Permission denied`，由本 PR GitHub CI **`governance-node24`**（Linux Node 24）实跑 E1 全绿 | E0（本地）/ E1（CI Linux `governance-node24`） |
| **`qaSignoff` 状态核对** | `.tasks/in-progress/AC-M4-R4-02/report.md`、`lab-deploy-dsh-receipt-result.json` | 仍为 **`qaSignoff=false`**（等待 A/C 独立签认；单测锁定防误改） | 治理门禁 |

## 3. `node-agent/test/erp-mcp.e2e.test.mjs` 3 条用例在锁定 `0.2.2-rc.1` 下的复跑核查与静态分析

### 3.1 本机纯离线依赖检查结论：**NOT RUN（`OFFLINE_DEPENDENCY_MISSING`）**
按任务红线（**纯离线、严禁联网安装、严禁触碰其他执行线工作区**），只读检查本机环境：
1. 本机已安装桌面版 DSH CLI：`%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`，只读实测 `--version` = **`0.3.0-rc.5`**（≠ 锁定版本 `0.2.2-rc.1`）；
2. 本地缓存与主仓核查：`E:\work\deepseek harness`、`%USERPROFILE%\.local\bin\dsh.cmd`、`%APPDATA%\npm-cache`、`%LOCALAPPDATA%\npm-cache` 均**不存在** `@deepseek-ai/dsh@0.2.2-rc.1` tarball（`ad21968a…`）或已解包隔离前缀（PR #182 采集证据后已按清理规范删除 `.tmp/dsh-locked-0.2.2-rc.1`）；
3. **结论**：本机纯离线条件下缺少 `@deepseek-ai/dsh@0.2.2-rc.1` 隔离前缀，且严禁联网 `npm pack/install`，故 3 条真实 DSH `erp-mcp.e2e.test.mjs` 用例严格标记为 **`NOT RUN（OFFLINE_DEPENDENCY_MISSING）`**，绝不伪造通过。
4. **其余非真实 DSH 的 `node-agent` 全量离线回归**：对全部 49 个非 `erp-mcp.e2e.test.mjs` 测试文件执行 `node --test --test-concurrency=1` → **`386 tests / 385 pass / 0 fail / 1 skipped`**（exit 0，详见 `logs/m4-18-node-agent-non-e2e.log`）。

### 3.2 3 条 `erp-mcp.e2e.test.mjs` 用例静态分析（精确到代码与依赖）

| # | 用例名称（`node-agent/test/erp-mcp.e2e.test.mjs`） | 测试目标与依赖 | PR #179 失败根因 | `c80f51e5` 静态核对与风险评估 |
|---|---|---|---|---|
| **1** | `task-75：真实 DSH 会话看到 5 个 ERP 工具并调用 erp.query_work_order` (L149) | `runtimePatch` + mock ERP MCP + mock OpenAI + 真实 `dsh --profile sdk`：验证 `permission-pep/activated` 与 `erp-mcp-tool-scope/activated` 暴露恰好 5 个 `mcp__erp__*` 工具、调用 `erp.query_work_order`、Bearer token 来自 env | 本机 `0.3.0-rc.5` 与 `@mfg/sdk-preset-binding` 的 `sdk-preset/bound` listener 不兼容 | 夹具均走 `127.0.0.1` loopback mock，代码无外部依赖；**需注意**：该测试通过 `startDsh()` 启动真实 DSH 时默认继承进程 `HOME/DSH_HOME`，建议复跑时在隔离 `HOME/USERPROFILE/DSH_HOME/DSH_AGENTS_HOME` 下执行以避免污染用户 `.dsh` |
| **2** | `task-75：MCP 端点不可达时 DSH 会话仍然启动（fail-open）` (L238) | `ERP_MCP_URL=http://127.0.0.1:9/...` 不可达时验证真实 DSH 仍能完成 `initialize` 与 `permission-pep/activated` | 同上（`0.3.0-rc.5` `sdk-preset/bound` 失败） | 仅需锁定 `0.2.2-rc.1` CLI + 隔离 `DSH_HOME`；无外网调用（`provider: 'deepseek-official'` 仅用于 `initialize`，不发 prompt） |
| **3** | `task-78：PEP 把逻辑 toolAllow 映射为 DSH 公共名并收窄 MCP 可见性` (L286) | mock MCP 额外暴露第 6 个 `erp.drop_work_order`，关闭 `erp-mcp-tool-scope` 行，验证 `permission-pep` 自身将逻辑 `toolAllow` 映射为 5 个 DSH 公共名并通过 `restrict` 隐藏第 6 个工具 | 同上（`0.3.0-rc.5` `sdk-preset/bound` 失败） | 纯本地 mock MCP + mock OpenAI + 锁定 `0.2.2-rc.1` CLI；`bundles/permission-pep` 未在 PR #179 后改动 |

### 3.3 最短可验证补全命令（待获批使用离线预置 `0.2.2-rc.1` tarball/前缀或联网拉取时执行）
```powershell
# 前提：已从离线制品库/已核验 tarball（sha256=ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6）
# 展开至 .tmp\dsh-locked-0.2.2-rc.1，并在隔离 HOME/DSH_HOME 下运行：
$ws = (Get-Location).Path
$runRoot = Join-Path $ws '.tmp\m4-18-e2e-isolated'
$isoHome = Join-Path $runRoot 'home'
$isoDsh  = Join-Path $runRoot 'dsh-home'
$isoAgt  = Join-Path $runRoot 'agents-home'
$isoTmp  = Join-Path $runRoot 'tmp'
foreach ($d in @($runRoot,$isoHome,$isoDsh,$isoAgt,(Join-Path $isoHome 'AppData\Roaming'),(Join-Path $isoHome 'AppData\Local'),$isoTmp)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
$env:DSH_CLI = Join-Path $ws '.tmp\dsh-locked-0.2.2-rc.1\node_modules\.bin\dsh.cmd'
$env:HOME = $isoHome; $env:USERPROFILE = $isoHome; $env:DSH_HOME = $isoDsh; $env:DSH_AGENTS_HOME = $isoAgt
$env:APPDATA = Join-Path $isoHome 'AppData\Roaming'; $env:LOCALAPPDATA = Join-Path $isoHome 'AppData\Local'
$env:TEMP = $isoTmp; $env:TMP = $isoTmp
& $env:DSH_CLI --version  # 必须严格输出 0.2.2-rc.1
node --test --test-reporter=spec node-agent/test/erp-mcp.e2e.test.mjs
# 期望：3/3 PASS；结束后清理 $runRoot，并由 A/C 独立 QA 复核后决定是否签认 qaSignoff
```

## 4. 证据等级、未覆盖边界与残余事项
- **证据等级**：复核包整理、`node-agent` 非真 DSH 回归与 `lab-load-experiment` = **E0**；Node 24 governance E-03 / `test:mtls` = **E1**；3 条 `erp-mcp.e2e.test.mjs`（锁定 `0.2.2-rc.1`）= **NOT RUN（离线依赖缺失）**。
- **残余事项**：
  1. 待 A/C 独立 QA/SEC 审阅本包并出具正式签认决定（当前 `qaSignoff=false`）；
  2. 待在具备离线 `0.2.2-rc.1` tarball/前缀的受控环境补跑 3 条 `erp-mcp.e2e.test.mjs` 并归档结果。
