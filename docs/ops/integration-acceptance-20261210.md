# EAAGP 集成验收记录（integration/eaagp-20261207 → 主线 feat/eaagp001-ontology-skill）

- 日期：2026-12-10（CST）
- 执行：集成 Agent（本会话）；Human 授权 integration 收口
- 状态：**MERGED / PUSHED（代码面）；回归 CONDITIONAL（7 项既有失败，非本次合并引入）；生产未部署、未改生产**
- 后续代码面事实（2026-12-11 CST，见 §11）：PR #54 已 merge（merge commit `cfdc85445873d52f357c4590756dd84387b7f18b`，父 `090f646` + `b79a3ab`）；**GitHub Actions `NOT RUN`（无 workflow run；不得写成 CI PASS）**；独立 QA 对新增 fail-closed 守卫 **PENDING（待签，未代签）**；§6.4 状态保持 **CLOSED**
- Human/Owner 结论（2026-12-10 CST，见 §10）：**CONDITIONALLY ACCEPTED — CODE INTEGRATION ONLY**（有条件接受，仅限代码集成范围；**不等于无条件质量验收**）
- 范围：`integration/eaagp-20261207` → `feat/eaagp001-ontology-skill`（B 线 C1/B-1 合入主线，A/C 线保持）
- 并行事实：**已中止的 B-1 部署窗口（2026-12-09）24h NOT RUN（S4 中止，未进入 policy/节点切换）**；据 Owner 2026-12-10 告知，另一 manager agent 正在执行独立 B-1 24h 检测——**当前 IN PROGRESS，预计 2026-12-11 16:00（+0800）结束，结果未知**（Owner 转述，非本文独立验证，不用于判定 24h/AC7/AC8）；**本卡不判 AC7/AC8**，不部署、不迁移、不写生产库、不改 `.env.prod`

## 1. 分支、SHA 与推送

| 项 | SHA / 值 | 说明 |
|---|---|---|
| `integration/eaagp-20261207` tip（合并输入） | `e2dd581a86302eae12175fc3782887a0909feb90` | fetch 后与 `origin` 一致（符合“应 e2dd581 或更新”） |
| 主线合并前 HEAD（第一父） | `c3671057ca8bf5ae5b8fd20c6a09ea59d50a69c0` | `origin/feat/eaagp001-ontology-skill` 当时 tip（合并前远端值） |
| merge-base（两线分叉点） | `8bc095af9b2c13817b48002ee602495ec37dc12f` | 分叉后 A/C 线与 B 线各自推进 |
| **merge commit（合并后主线代码面 HEAD）** | **`e712b02837355dcc40285cbb1c064b5413da128f`** | 父 = `c367105`（主线/A/C）+ `e2dd581`（integration/B）；`--no-ff`，保留双历史 |
| 合并提交推送后远端 SHA | `e712b02837355dcc40285cbb1c064b5413da128f` | `git push` 为 fast-forward（`c367105..e712b02`），未 force、未 rebase |
| 验收记录归档提交（§1–§9 初版） | `d3095883e5d4c3faf2c5fc7608f3283b3c3259f1` | 紧随 merge 的 docs 提交（`docs(ops): 归档 EAAGP 集成验收 2026-12-10`）；记录提交本身不改变代码树 |
| **最终远端主线 SHA（Human 签署基线）** | **`d3095883e5d4c3faf2c5fc7608f3283b3c3259f1`** | 2026-12-10 18:30 CST `git ls-remote origin refs/heads/feat/eaagp001-ontology-skill` 核验，与本地 HEAD 一致；fetch 无更新（无领先/落后） |
| **Human/Owner 签署提交（§9/§10 追加）** | **`a02a11e62f294698f1e7adb5ec317c23bd992a0a`** | 仅追加本文 §9/§10 与 `docs/ops/README.md` 索引（2 files, +52/−7），不改代码树；`git show --stat a02a11e` 可核 |
| **签署提交推送后的远端 HEAD（历史回执）** | **`a02a11e62f294698f1e7adb5ec317c23bd992a0a`** | `git push` 输出 `d309588..a02a11e`（fast-forward，未 force/rebase），2026-12-10 18:31 CST `git ls-remote` 复核一致；**其后追记提交见下行，当前 tip 以 `git ls-remote` / 本文件最新提交为准** |
| 本 SHA 追记补充提交 | 见 `git log`（`docs(ops): 追记 …`） | 记录 `a02a11e` 与上行的补充提交；本文不自引用自身 SHA，最终 tip 由 `git ls-remote` 给出 |

> 说明：GitHub 仓库默认分支显示为 `chore/regression-ci-governance`，但本项目近期“主线”口径一直是 `feat/eaagp001-ontology-skill`（见 C1-INTEGRATE 证据与 `.tmp/main-line` worktree）。本卡按主线口径推送该分支，未改默认分支设置。

## 2. 合并执行

- 独立 worktree：`E:\work\deepseek harness\.tmp\worktrees\integration-acceptance-20261210`（分支 `merge/eaagp-integration-20261210`，基线 `c367105`）
- 命令：`git merge --no-ff e2dd581`；冲突解决后 `git commit`（提交信息注明冲突文件）
- 未执行任何 force / rebase / reset；未动主工作区（主工作区在 `docs/d-h-erp-ssh-rotation-runbook`，保持原状）
- 规模：相对主线 `134 files changed, 12463 insertions(+), 31 deletions(-)`；其中 **114 个新增文件、20 个修改、0 个删除**；合入 integration 侧 47 个提交（含 2 个 merge commit）
- 合并树完整性：`git diff --name-status c367105 HEAD` 与 `git diff --name-status e2dd581 HEAD` 均无 `D`（无文件被合并删除）；`git grep -E '^(<<<<<<< |>>>>>>> |=======$)'` 无冲突标记

## 3. 冲突与解决

| 文件 | 类型 | 解法 |
|---|---|---|
| `.gitattributes` | 双方各自追加 eol 规则（唯一冲突） | **取并集**：保留主线 `.tasks/**/*.sh` 与 C1-IMAGE v3 清单规则；加入 integration 的 `deploy/*.sql text eol=lf` 与 `docs/ops/evidence/mtls-key-custody-20261209/** -text`。双方规则语义不重叠，无内容取舍 |

- 其余文件（含全部代码/测试）**0 冲突**，自动合并。
- `git diff --check` 仅报 integration 侧既有证据文本的尾随空白/EOF 空行（`docs/ops/evidence/**`、`b-1-witness-signoff-sheet.md` 等，来自 integration 历史，不是本次冲突解决引入）；未新增空白问题。

## 4. 重叠文件逐文件结论

核验方法（对每个文件）：
- 合并结果 vs integration：`git diff e2dd581 HEAD -- <file>`（应为空或仅 A/C 侧新增）
- 合并结果 vs 主线：`git diff c367105 HEAD -- <file>`（应仅 B 侧新增）
- 行级保留检查：以 merge-base 为基准，integration 侧新增行在合并结果中应存在、删除行应消失；主线侧同理

| 文件 | 合并结果（vs two parents） | 结论 |
|---|---|---|
| `governance/src/pdp.ts` | 仅 integration 改（+9/−1）；`diff e2dd581 HEAD` 为空 | **B 变更完整保留**：node 主体即使无 `runtimeBinding`，也把 `subjectId`/`runtimeIdentity` 加入 PDP 匹配面（B-1 `mkt.session.read` 可被 DB policy 指向节点）；没有 policy 行仍 DENY。主线未改此文件，无 A/C 叠加 |
| `governance/src/route-security.ts` | 双方改，区域不重叠：相对 integration +17/−1（A/C 的 `run` family、U-11 两路由、`task-run.item` resolver）；相对主线 +24（B 的 `mkt.session.node.list` 路由与 `market.node-session-list` resolver） | **两线变更共存**：`marketNodeSessionList` 与 `taskRunArtifactRead`/`taskRunSourceRevoke` 均在；resolver `'market.node-session-list'`（`market-session:*`）与 `'task-run.item'` 均在。0 冲突；路由注册表由 `route-security-registry` 等测试覆盖 |
| `governance/src/runtime-identity/pep.ts` | 双方改同一函数不同 hunk：相对 integration +43/−23（A/C 的 R-1/R-2/O-2：限速块整体前移到 L3 关联之前）；相对主线 +89/−4（B 的 F1/F2/F3） | **语义共存、无重复块**：限速准入块全文件仅 1 处（约 L414），位于 L3 会话关联（约 L433）之前；R-1 限速键去 METHOD 生效；B 的 `certificateNodeTenantOf`、`shadowFolded`、`boundedRuntimeDenialDetails`、`requestUrlOriginalLength` 全部在。两者互不覆盖：F1 只改 `expectedTenantId` 推导，R-2 用 `actorBase` 先准入，F2/F3 在 details 组装 |
| `governance/src/delivery/session-api.ts` | 仅 integration 改（+139）；`diff e2dd581 HEAD` 为空 | **B 变更完整保留**：`NODE_SESSION_PATHS` + handler 级 `requireNodeSessionRead`（PDP 显式 allow，fail-closed）+ `GET /api/v1/nodes/:nodeId/sessions`（mTLS 节点身份、路径 nodeId 绑定）。主线未改此文件 |
| `node-agent/node-agent.mjs` | 仅 integration 改（+6）；`diff e2dd581 HEAD` 为空 | **B 变更完整保留**：`createNodeSessionProtocol` 增 `pendingRoute`（默认 `legacy`）与 `nodeId` 透传 |
| `node-agent/session-client.mjs` | 仅 integration 改（+19/−1）；`diff e2dd581 HEAD` 为空 | **B 变更完整保留**：`DEFAULT_SESSION_PATHS.nodeSessions`、`pendingRoute` 白名单校验、`nodes` 缺 `nodeId` 构造期 fail-closed、`pending` 路径按模式选择 |

其余两线同时改动文件：
- `docs/ops/README.md`：自动合并，integration 的 2026-12-08/09 B-1 索引段与主线的 2026-12-02 A/C 索引段均在（抽查 `b-1-deploy-package.md`、`mtls-key-custody-action-20261209.md`、`ap-1-candidate-release.md`、`four-eye-real-acceptance-evidence.md` 均为 1 处，无重复/丢失行）。
- `.gitattributes`：见 §3。

**总判定：B 线（integration：C1 F1–F3 / B-1 节点会话发现 / mTLS 文档）变更未丢；与 A/C 线（asset/Tool v2、U-11/U-12、RS-0/1/2/3、M1-A 等）无新增冲突，语义叠加已逐文件复核。**

## 5. 回归测试

### 5.1 环境与命令

- 主机 Node 为 v16（低于 Fastify 5 要求的 Node ≥ 20），故在容器执行：
  - 镜像 `node:24`（Node **v24.23.0**，Debian 12 bookworm，image digest `sha256:9a870218441ce75f25e49dff2ab2a8eefd47004b77da810b4b51986adf4cffcc`）
  - 隔离 `postgres:18` 容器（`mfg/mfgtest`；合并树用 `mfg_u11`、基线用 `mfg_base` 两个空库）；**未连接生产、未触碰 `deploy-*` 容器**
  - 非 root 用户 `c1test`，`LANG/LC_ALL=C.UTF-8`；仓库复制到容器本地 `/work`（`/work-base` 为基线副本）运行 —— Windows 绑载卷上 embedded Postgres 会因 IO 卡住，不能在绑载路径上跑全量
- 依赖：`governance`/`console` 各 `npm ci` → `npm install-scripts approve --all` → `npm rebuild`（embedded-postgres/esbuild/oracledb/ssh2 等安装脚本）
- 主命令：根目录 `npm run test:core`（= governance build + governance test + test:dsh-version + node-agent test + test:runtime + test:mtls + console build + console lint）
- 由于 governance test 失败使其后的步骤未执行，其余步骤按同命令逐项补跑并记录

### 5.2 合并树（e712b02）结果

| 步骤 | 命令 | 结果 |
|---|---|---|
| governance build（tsc） | `npm run build` | **PASS**（无 TS 错误，复制 2 个 ERP asset） |
| governance test | `npm test` | **FAIL**：1747 tests / **1740 pass / 7 fail** / 0 skipped / 0 todo（194.3 s） |
| governance test:dsh-version | `npm run test:dsh-version` | **PASS**（lock `0.2.2-rc.1` / `EXACT_LOCK`；未设 `DSH_VERSION`，只校验 lock 格式） |
| node-agent test | `npm test` | **FAIL（1 项既有）**：298 tests / 294 pass / **1 fail** / 3 skipped |
| governance test:runtime | `npm run test:runtime` | **PASS**（`✓ Runtime regression suites passed`） |
| governance test:mtls | `npm run test:mtls` | **PASS**（`"ok": true`；`testCa: true`；`enterpriseCaVerified: false`、`externalWeComOAuthVerified: false` 按脚本约定，未做企业 CA/企微实物验收） |
| console build | `npm run build` | **PASS**（vite，`✓ built in 3.50s`） |
| console lint | `npm run lint` | **PASS**（0 error / 11 warning，均为既有 `react-hooks/exhaustive-deps`） |
| 根 `npm run test:core` 整体 | — | **FAIL**（停在 governance test；其余步骤已按上表单独复跑） |

治理面 7 项失败全部在 `governance/test/p1-tool-asset-v2.test.mjs`：

1. MCP Server / Tool 资产：freeze 前契约校验 + freeze 后类型投影 + digest 复算
2. `asset-types/:code/validate`：Tool v2 / MCP Server v1 走真校验（skeleton=false）
3. mock 全链：RolePackage 精确版本 → BuildArtifact → ReleaseManifest/SessionManifest TOOL Entry
4. QMS mock 运行时：tools/list + tools/call 经 PDP 放行 + 审计/调用落行
5. 权限负向：无 Grant / 无 permissionRef / 跨租户 / PDP 显式 DENY / Manifest 无 Entry 全部 DENY
6. ERP 兼容：permissionRef→PDP 映射对 erp 逐字不变；qms 资源不与 erp 串台
7. tool_invocations 缺口关闭：P0 0 行 → P1 全链后至少 1 行 SUCCEEDED

观测到的直接原因（未修改）：用例以 `canonicalKind: "mcp-server"` 创建 MCP Server 资产，而当前 `CANONICAL_ASSET_KINDS` 不含 `mcp-server`（仅 skill/tool/ontology/knowledge/preset/agent/dataProduct/schema/context），后续步骤随之以 422/404 级联失败。**该文件不在本次合并 diff 内，属 A/C 线既有问题，本卡不修业务代码。**

node-agent 失败 1 项：`test/process-tree.test.mjs:56` `TC-RUN-09 进程树 kill 无子进程残留`（容器 PID 命名空间下 `ps` 残留判定），与本次合并改动无关。

### 5.3 基线对照（c367105，合并前主线）

| 套件 | 基线 c367105 | 合并 e712b02 | 差异 |
|---|---|---|---|
| governance test（全量） | **1723 tests / 1716 pass / 7 fail / 0 skip**（178.0 s） | **1747 / 1740 / 7 / 0**（194.3 s） | +24 tests、+24 pass；**失败集合完全相同（同一 7 项）**，0 新增失败 |
| `p1-tool-asset-v2.test.mjs`（单文件复核） | 11 tests / 4 pass / 7 fail | 与全量一致（同 7 项） | 0 差异 |
| node-agent test | 296 / 292 / 1 fail / 3 skip | 298 / 294 / 1 fail / 3 skip | +2 tests（session-client 新增）、+2 pass；**同一项失败** |

基线全量与合并树全量在“失败集合”上逐项一致，合并仅增加 integration 侧的新测试资产（`b-1-node-session-discovery.test.mjs`、`c1-ac7-negative-matrix.test.mjs` 等，共 +24 个用例且全 pass）。**结论：与基线比无新增失败。**

### 5.4 NOT RUN

- `governance test:ui`（浏览器专项）—— 本卡未要求，NOT RUN
- 生产部署/生产回归/生产 AC7/AC8 —— 本卡禁止且不判，NOT RUN
- B-1 24h 观测（O1–O8）—— **已中止窗口 NOT RUN（S4 中止，未进入 policy/节点切换；该窗口 O1–O8 全部未执行）**；另有 Owner 2026-12-10 告知的 manager agent 独立 24h 检测 **IN PROGRESS（预计 2026-12-11 16:00 +0800 结束，结果未知）**，本卡不判
- 企业 CA / 企业微信实物验收 —— NOT RUN（`test:mtls` 仅测试 CA）
- 远端最终 tip 以推送后 `ls-remote` 为准（见本报告与推送记录）

## 6. 未决事项

1. **B-1 24h：已中止窗口 NOT RUN；另一 manager agent 独立观测 IN PROGRESS、结果未知**：2026-12-09 窗口 S4 中止（未进入 policy/节点切换），该窗口 O1–O8 全部未执行；据 Owner 2026-12-10 告知，另一 manager agent 的独立 B-1 24h 检测当前进行中，预计 2026-12-11 16:00（+0800）结束、结果未知，Owner 转述未独立验证，不得写成已完成/成功，也不得用作本次集成验收通过证据；B-1 结论仍以 `docs/ops/b-1-deployment-evidence-*.md` 与后续窗口为准。
2. **AC7/AC8 未判**：本卡不判 AC7/AC8；相关矩阵/生产证据仍 `NOT RUN`，不得由本记录推导为通过。
3. **QA/SEC 具名签署待补**：E-6 仍是 Human override，W-0…W-9 / QA-1/2 / SEC-1/2 具名签署未补；本记录不代签。
4. **A/C 线 7 项既有测试失败 — CLOSED（独立 Kimi QA CONDITIONAL PASS，2026-12-10；终审 PASS，复核对象 `370649aa`；唯一放行条件为证据文档 CI 表述，已修正）**：`p1-tool-asset-v2.test.mjs` 夹具把 `mcp-server` 当 canonical kind；已按 Owner 接受的 M0 口径（`mcp-server` 为 Tool 的展示/提供者子类型，非 canonical kind、`manifest_type` 为空、非可消费 Release 条目）改为合法 `canonicalKind: tool`，并补断言锁定 `canonical_kind=tool` / `asset_type_code=mcp-server`。仅改测试夹具，未删/skip/放宽断言、未改业务代码。独立 Kimi QA 终审报告已稳定归档为 [`evidence/p1-tool-asset-v2-fix-20261210/kimi-qa-final-370649aa.md`](evidence/p1-tool-asset-v2-fix-20261210/kimi-qa-final-370649aa.md)（临时原件 `p1-tool-asset-v2-pr43-qa-final-370649aa-20261210.md`；前序 CONDITIONAL PASS 报告 `p1-tool-asset-v2-pr43-qa-report-20261210.md` 为临时文件、未入库），终审确认前序实测：单文件 **11/11**、相关回归 **227/227**、governance 全量 **1747/1747/0**（基线 **1747/1740/7**，**0 新增失败**）、`npm run build` tsc 通过、`git diff --check` 通过；证据见 [`evidence/p1-tool-asset-v2-fix-20261210/README.md`](evidence/p1-tool-asset-v2-fix-20261210/README.md)。**边界：** `node-agent` `TC-RUN-09` 既有失败未修复、不在本卡范围；真实 QMS/ERP 联调、生产部署/生产 DB/Secret/Gate/准入仍 NOT RUN/未触碰；GitHub `regression` 已触发两次但均因账户计费/额度限制在 0 步骤执行下被标记 FAILURE，**不是 CI 通过，也不是代码测试失败**。本 CLOSED 不宣称生产准入，不解除 B 线其他任务、AC7/AC8 或 B-1 24h 状态。**2026-12-11 二次独立复验（基线 `090f646`）**：修前临时还原夹具为 `d309588` 版本复现 **4 pass / 7 fail**（首错 `422 ASSET_KIND_INVALID`），修后 **11/11**；相关回归 **227/227**；governance 全量 **1786/1786/0**；`npm run build` tsc 0。另新增 1 条 fail-closed 断言锁定 `kind=mcp-server` 仍须 422、不新增 canonical kind。证据见 [`ac7-tool-asset-v2-fix-report.md`](ac7-tool-asset-v2-fix-report.md)。
5. **node-agent `TC-RUN-09`**：容器环境下的进程树残留判定失败，需在目标环境（Windows 节点）复核。
6. **integration/eaagp-20261207 不再推进**：其 tip 保持 `e2dd581`；后续以主线为准（是否归档由该线 owner 决定）。
7. 本记录的独立 QA / 见证栏留空，待具名人员填写。

## 7. 回滚点

| 项 | 值 / 做法 |
|---|---|
| 合并前主线（回滚锚点） | `c3671057ca8bf5ae5b8fd20c6a09ea59d50a69c0`（= 推送前远端 HEAD） |
| 合并提交 | `e712b02837355dcc40285cbb1c064b5413da128f` |
| 代码回滚方式 | `git revert -m 1 e712b02837355dcc40285cbb1c064b5413da128f` 后普通 push（**不 force、不 reset 远端**，保留双历史） |
| integration 回滚点 | `e2dd581a86302eae12175fc3782887a0909feb90`（本次未改该分支） |
| 生产回滚 | 本卡未部署、未改生产；生产侧回滚仍按 `docs/ops/b-1-deploy-package.md` 的 R1–R4，与本次合并无关 |

## 8. 证据

- 合并/冲突/逐文件复核：本文件 §2–§4；基线对照见 §5.3
- 测试摘要与失败明细：`docs/ops/evidence/integration-acceptance-20261210/test-summary.txt`
- 容器与命令：§5.1（镜像 digest、Node 版本、依赖安装与逐套件命令）
- 未归档原始日志：governance/node-agent 全量 TAP 日志体积较大，未入库；摘要文件保留各套件计数、失败名单与关键输出行

## 9. 签署栏（Human/Owner 已签；QA/SEC/见证人留空）

| 角色 | 姓名 | 日期 | 结论 / 意见 |
|---|---|---|---|
| Human / Owner | Human（Owner，EAAGP 决策人） | 2026-12-10（CST） | **批准**——结论 **CONDITIONALLY ACCEPTED — CODE INTEGRATION ONLY**；同意项、保留项、不授权项见 §10。**不等于无条件质量验收** |
| 独立 QA |  |  | （留空，待具名签署，不代签） |
| 见证人 |  |  | （留空，待具名签署，不代签） |
| SEC |  |  | （留空，待具名签署，不代签） |

> 签署说明：本栏仅 Human/Owner 行已由 Human 批准填写；QA / SEC / 见证人三行保持空白，本记录不为任何他人代签，也不得以 Human 签署替代 QA/SEC/见证结论。

## 10. Human / Owner 签署

- **结论：CONDITIONALLY ACCEPTED — CODE INTEGRATION ONLY**（有条件接受，仅限代码集成范围）
- **日期：2026-12-10（CST，Asia/Shanghai）**
- **签署角色：Human / Owner（EAAGP 决策人）**
- **接受范围：** `integration/eaagp-20261207`（`e2dd581`）→ 主线 `feat/eaagp001-ontology-skill`（merge `e712b02`，签署基线 `d309588`）的**代码集成与文档归档**，即 §1–§8 所记录的内容
- **明确：本次签署不等于无条件质量验收。** 除 §10.1 明确同意的 5 项外，其余均为保留/未授权；不得据此推导 AC7/AC8 通过、生产准入、B-1 24h 结论或 QA/SEC 结论。

### 10.1 同意（5 项）

1. **合入主线**：`integration/eaagp-20261207`（`e2dd581`）以 merge commit `e712b02` 合入 `feat/eaagp001-ontology-skill`，代码面已 MERGED。
2. **`--no-ff` 与推送方式**：保留双父历史（`c367105` + `e2dd581`），普通 fast-forward push（`c367105..e712b02`），**未 force、未 rebase、未 reset**。
3. **合并完整性**：相对主线 134 files / +12463 / −31（114 A / 20 M / **0 D**），无合并删除、无冲突标记；重叠文件（`pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`/`node-agent`）逐文件复核，B 线（C1 F1–F3、B-1 节点会话发现）未丢。
4. **回归结论（无新增失败）**：governance 1747 / 1740 pass / 7 fail、node-agent 298 / 294 / 1 fail、runtime/mtls/console build/lint PASS；失败集合与基线 `c367105`（governance 1723/1716/7、node-agent 296/292/1）逐项一致 → **0 新增失败**。
5. **`integration/eaagp-20261207` 停止推进**：其 tip 保持 `e2dd581`，后续一律以主线为准。

### 10.2 保留（5 项，作为继续跟踪的条件）

1. **7 项 governance 失败另立 A/C 修复任务**：`governance/test/p1-tool-asset-v2.test.mjs`（`canonicalKind: "mcp-server"` 与 `CANONICAL_ASSET_KINDS` 口径不一致）由 A/C 线 owner 单独修复；**本次不修业务代码/测试**，修复前该套件保持 FAIL。
2. **`TC-RUN-09` Windows 复核**：`node-agent/test/process-tree.test.mjs:56` 进程树残留判定需在目标环境（Windows 节点）复核；容器内失败不视为已修复。
3. **SHA 追溯**：最终远端主线 SHA 与验收记录提交 SHA 以 `d309588` 为签署基线，`git ls-remote` 核验；签署提交 `a02a11e` 及签署后远端 HEAD 见 §1 表（追记提交见 `git log`）。
4. **QA/SEC/见证人具名签署**：§9 三行仍留空，待具名人员独立填写；**Human 签署不替代**。
5. **B-1 24h：已中止窗口 NOT RUN；另一 manager agent 独立观测 IN PROGRESS**：2026-12-09 窗口 S4 中止、24h/O1–O8 全部未执行，不存在该窗口的“继续/提前收口”；据 Owner 2026-12-10 告知，独立 B-1 24h 检测当前进行中，预计 2026-12-11 16:00（+0800）结束、结果未知，是否重启本线窗口由 B-1 owner 另行决定，结论仍以 B-1 证据文档为准。

### 10.3 不授权（6 项）

1. **B-1 24h 观测结论/提前收口** —— 未授权；已中止窗口 NOT RUN，新独立观测结果未知，均不得据以判定。
2. **AC7 / AC8 判定** —— 未授权，未判（仍 NOT RUN）。
3. **企业 CA 实物验收/启用** —— 未授权（`test:mtls` 仅测试 CA，`enterpriseCaVerified: false`）。
4. **企业微信实物对接/验收** —— 未授权（`externalWeComOAuthVerified: false`）。
5. **生产准入/生产部署** —— 未授权；本次未部署、未改生产、未触碰 `deploy-*`。
6. **数据迁移/生产库写入/`.env.prod` 变更** —— 未授权。

### 10.4 签署效力

本签署仅确认“代码集成面符合 §10.1 五项”，并接受 §10.2 五项作为附带条件；§10.3 六项**明确不授权**。任何将本记录解读为“质量验收通过”“可上生产”“AC7/AC8 已过”或“B-1 已收口”的引用均属越权解释，以本 §10 为准。

签署栏以 §9 为准：Human/Owner 行已签（2026-12-10 CST，批准，结论同上）；独立 QA / 见证人 / SEC 三行留空待补，未代签。

## 11. 追记：PR #54 合并与 CI 状态（2026-12-11 CST）

> 本节只追记 PR #54 的合并事实与状态，**不改写 §1–§10**；**不改变** Human/Owner 于 2026-12-10 的签署结论、§10.2 保留项与 §10.3 不授权项。

### 11.1 合并事实

| 项 | 值 |
|---|---|
| PR | [#54](https://github.com/damutour0-spec/deepseek-harness/pull/54) `test(governance): AC7 p1-tool-asset-v2 独立复验 + mcp-server fail-closed 守卫（A/B=B，7 项清零）` |
| base / head | `feat/eaagp001-ontology-skill` ← `damutour0-spec/ac7-tool-asset-v2-r5` |
| head commit（第二父） | `b79a3ab42b7ce381aa6d7b19c5532552db2a3b7b` |
| **merge commit（第一父 `090f646` + 第二父 `b79a3ab`）** | **`cfdc85445873d52f357c4590756dd84387b7f18b`** |
| mergedAt | `2026-12-11T10:13:29Z`（= 2026-12-11 18:13:29 CST） |
| 合并方式 | GitHub merge commit；保留第二父历史（非 rebase / 非 squash） |
| 变更规模 | 3 files changed, +143 / −1：`governance/test/p1-tool-asset-v2.test.mjs` +8（`kind=mcp-server` fail-closed 守卫）、`docs/ops/ac7-tool-asset-v2-fix-report.md` +134、本文件 §6.4 +1/−1 |
| **记录时远端 HEAD** | **`cfdc85445873d52f357c4590756dd84387b7f18b`**（`git ls-remote origin refs/heads/feat/eaagp001-ontology-skill`，2026-12-11 18:15 CST） |
| 本地主线 worktree | `E:\work\deepseek harness\.tmp\main-line`：`git fetch` 后 `git merge --ff-only origin/feat/eaagp001-ontology-skill`，`e23276f → cfdc854`（0 ahead / 0 behind；未 force / 未 rebase / 未 reset） |

### 11.2 CI 状态：**NOT RUN**

- 记录时 `gh run list --commit cfdc85445873d52f357c4590756dd84387b7f18b` 返回 **0 条 workflow run**；PR #54 正文亦写明“GitHub Actions：未触发/未验证，不写成 CI 通过”。
- 因此 CI 状态是 **`NOT RUN`**：**不是 CI PASS，也不是 CI FAIL**；不得引用为“CI 通过”“Actions 全绿”或“已由 CI 验证”。
- PR 所述测试（单文件 11/11、相关回归 227/227、governance 1786/1786/0、`tsc` 0）为 **PR 作者自测/报告**，不是本卡独立执行、不是 CI 结果；本卡本次只做文档追记，未重跑测试，不把其升级为独立验收结论。

### 11.3 独立 QA：**PENDING（待签，不代签）**

- PR #54 新增的 `kind=mcp-server` fail-closed 守卫，其独立 QA 复核为 **PENDING**（PR 正文“未覆盖 / NOT RUN”明示）。
- 本记录**不代签、不写 QA PASS**；§9 的“独立 QA”行保持空白。该待签项不改变 PR #54 已合并的事实，但不得写成“已复核/已通过/QA PASS”。

### 11.4 §6.4 状态：保持 **CLOSED**

- §6.4（即 §6 第 4 项，A/C 线 7 项既有测试失败）**保持 CLOSED**：本次追记**未重开、未改写**其结论。
- CLOSED 的依据仍是 PR #43（`ac27415` / merge `7558bda`）修复 + 独立 Kimi QA 终审 PASS（复核对象 `370649aa`）；PR #54 的第二次独立复验（基线 `090f646`）与新增守卫是该 CLOSED 的**补充证据**，不是新的验收结论，也不改变其边界（`node-agent` `TC-RUN-09`、真实 QMS/ERP 联调、生产部署/准入仍 NOT RUN/未触碰）。
- 该 CLOSED 仍不宣称生产准入，不解除 AC7/AC8、B-1 或 24h 状态。

### 11.5 边界

- 本节只做文档追记；未部署、未重启、未改生产、未写生产库、未改 `.env.prod`、未跑 CI、未代签。
- 不改变 §10 的 5 项同意 / 5 项保留 / 6 项不授权，不改变 AC7/AC8、B-1 24h、企业 CA/企微、生产准入的既定状态。
- 本追记提交推送后，远端 HEAD 以 `git ls-remote` 为准；本文件不自引用自身提交 SHA。
- 同批文档：[`node-cert-rotation-confirmation-20261212.md`](node-cert-rotation-confirmation-20261212.md)（Human 有条件批准 9 项；仅批准记录，`NOT EXECUTED`）。
