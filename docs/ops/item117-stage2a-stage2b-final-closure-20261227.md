# item 117 阶段 2A/2B 终局收口记录（2026-12-27）

- 性质：**docs-only 终局收口**。本文件只记录已经发生的阶段 2A/2B 实跑、封存证据与 Owner 收口决定。本 commit 不改代码、脚本、受控文件、任务 XML、workflow，不改封存证据，不连接节点或生产，不启动 G1/LAB/runner。
- 状态：阶段 2A 与阶段 2B 各自 **A/C 最终 PASS WITH OBSERVATIONS（PASS WO）**。节点升级闭环（基线修复 + 目标包 LF1 安装 + 回显/健康/稳定）已完成。**item 117 仍不称全量验证、M4 PASS 或准入。** 真实引擎 RAGFlow/ContextForge 凭据未交付，**E-05..E-09 与 E-01 继续 NOT RUN**。
- PR：本记录在 [PR #177](https://github.com/damutour0-spec/deepseek-harness/pull/177) 上以普通线性 commit 追加。当前 PR 保持 **OPEN/DRAFT**，待 A/C 复核 PASS 后由 B 按 Owner 授权转正并合并。本文件不执行 `gh pr ready`、不合并。
- 计划正文：`item117-prod-node-upgrade-window-plan-20261225.md` 里 11:20 CST 授权时点的 “W-0..W-5 NOT RUN / PR #183 OPEN” 等历史段落**原样保留**。那些句子是授权当时的记录，不是本收口的当前结论。当前结论以本文为准。

## 1. 治理、授权与 PR 状态

| 时点 | 决定 | 当前含义 |
|---|---|---|
| Owner 2026-12-27 11:20 CST，决策助理 item 213 event `e2979` | 新 E-00 / 阶段 2B 事件驱动授权。旧 E-00（event `e2500`，旧目标 zip `3eea21b2…`）superseded | 授权全文仍是 [`item117-e00-stage2b-owner-authorization-20261227.md`](item117-e00-stage2b-owner-authorization-20261227.md)。该文记录的是授权当时 “W-0..W-5 待 A/C Go”，不在本文回写 |
| Owner 2026-12-27 13:20 CST，决策助理 item 215 event `e3040` | 收口治理三项。① **item 182 新 E-00 正式批准（方案 A）**：绑定 PR #173 最终 head `47e2e68f951b2c88c97c403b3cec158283983311`（OPEN/DRAFT/CLEAN，不合并）、05c/04 PASS WO 草案 `evidence-20261228/`（`SHA256SUMS.txt` 529 B / `65316ed4…`，5/5；该目录不在本工作区，本 commit 未重算）与远端两安全骨架（PREP `/tmp/eaagp-lab182-20261228-prep` 152/31/0，cocomao，0700；RUN_DIR `/tmp/eaagp-lab182-20261228` 152/31/2，root，0700；无 runtime、secrets、certs、dump、`.env`、instantclient、node-rt、target）。授权 B 在隔离 `/tmp` 两树补齐运行时（bundled Node/pg、Instant Client、生产只读 dump 且不写库、LAB secrets 只做形状校验且不打印值、LAB certs、`.env.lab182` 三只读样本 + LCCS + MARKET 关、LAB `config.env` 与符号链接；补齐期不启容器、不写生产、不触 `node.win.1`，旧 evidence 只读），再重生成完整 05c/04 哈希交 A/C 复核 PASS。开窗预检获 A/C Go 后，按事件驱动即刻启动 item 182 新执行窗口（自实际启动起 3 小时相对硬截止）：G1 → PG16/restore → healthz → G2 → node-agent → preflight（A/C 核 06–08 后 Go）→ runner → A/C 直读 `results.json` / `report.md` 内容裁决（D2 条件 b）→ teardown/G3 → 独立归档封存与清理的 A/C 最终见证。窗口不碰 `node.win.1`。PR #173 保持 OPEN/DRAFT 直到 item 182 闭环。item 182 未全量验证，不是 M4 PASS，也不是准入。真实引擎 NOT RUN。② PR #183 转正合并（已执行，merge `0d11143dfcec3cc923226f19f511734c07592097`）；PR #177 本记录在 A/C 复核 PASS 后转正合并。③ `node.win.1` 回滚点、备份、staging、解包目录与 `$E` 全部保留至少 72 小时，严禁清理。真实引擎 E-05..E-09 与 E-01 继续 NOT RUN。item 117 与 item 182 都不称全量验证、M4 PASS 或准入。 | ① 的运行时补齐与开窗尚未在本收口会话执行，骨架仍是只读草图，详见 §5。② 的 PR #183 合并已完成；本文只追加 docs commit，PR #177 保持 OPEN/DRAFT，不在本文 ready 或合并。③ 的 72h 保留见 §4。 |

PR 事实（2026-12-27 本记录写入时只读核对）：

- **PR #177**（https://github.com/damutour0-spec/deepseek-harness/pull/177）分支 `docs/item117-prod-node-upgrade-window-plan-20261225`，base `feat/eaagp001-ontology-skill`。新 E-00/2B 授权 commit 为 `bdb06821c14f621c8d6e75a638c8dd8629a13dc3`（`docs(item117): record Owner E-00 and stage 2B authorization (item 213 e2979)`；3 个文档 +133/−28）。写入本收口前该 head 为 OPEN/DRAFT/CLEAN，CI 3 checks 全绿。新 E-00 绑定目标 LF1 zip `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0` 与基线 LF1 zip `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`。旧 E-00 `3eea21b2…` 保持 superseded。本 closure commit 追加在该 head 之上，仍 OPEN/DRAFT，待 A/C 复核后按 Owner 授权转正/合并。
- **PR #183**（https://github.com/damutour0-spec/deepseek-harness/pull/183）head `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（受控脚本/构建器；A/C PASS；2A+2B 实跑已用该门禁）。**B 已于 2026-12-27 13:23 CST（GitHub `mergedAt` `2026-12-27T05:23:07Z`）按 Owner 授权合并入 mainline `feat/eaagp001-ontology-skill`，merge commit `0d11143dfcec3cc923226f19f511734c07592097`。** 本收口不改 PR #183。
- **PR #173**（https://github.com/damutour0-spec/deepseek-harness/pull/173）head `47e2e68f951b2c88c97c403b3cec158283983311`，OPEN/DRAFT/CLEAN，不合并。本收口不改 PR #173。

## 2. 阶段 2A 终局收口

只读核对目录 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/phase2a-20261227/`（21 个文件，未跟踪、本 commit 不纳入、不改字节）。`SHA256SUMS.txt` 列出的 20 个文件复算 **20/20，0 bad / 0 missing / 0 extra**。`SHA256SUMS.txt` 自身 1,955 B / sha256 `0caab20ccc259c553e8d1dbb6c5f4938f6338dcce33f9143cefc4a42f3e66c8a`（清单不含自身，故 21 个文件 = 20 条清单 + 清单文件）。

| 封存文件 | 字节 | sha256 |
|---|---:|---|
| `REPORT.md` | 9,736 | `5d0ddd6ee1a702c0a839bbf04fb6148ec3f90ffbbb238093cac4255f99b83495` |
| `FILELIST.txt` | 1,952 | `685328a7b72c0c80f9a76747cde31a7ad8431cec0631dcf8c88555d271c43839` |
| `redaction-scan.txt` | 538 | `19dfd3df53e1241150670e19698c8a78c3bcdc885591a6e7da7610557ab6d66a`（findings=0；扫描 18 个文件） |
| `operator-witness.json` | 878 | `5774366eb35461fa8a703adaf52c2692e229a431237eccd304f4180ae1e08b6c`（status **PENDING**，未伪造） |
| `SHA256SUMS.txt` | 1,955 | `0caab20ccc259c553e8d1dbb6c5f4938f6338dcce33f9143cefc4a42f3e66c8a` |

窗口（以封存 `REPORT.md` / `00-window-start` / `operator-witness.json` 为准）：实际启动 **2026-12-27 10:28:39 CST**，4.5h 硬截止 **14:58:39 CST**。P0 节点样本 10:45:56 CST，治理面只读样本 10:46:20–10:46:24 CST。后续 E-00 与 2B 预检把 A/C 最终见证窗口记为 **10:28:39–10:47:19 CST**；该结束时刻不在 2A `REPORT.md` 正文里，本文不把它改写成 REPORT 原句。

授权范围是 Owner 2026-12-26 14:28 CST item 208 event `e2789`（Owner 2026-12-27 10:24 CST 书面确认提前即刻启动，不再等 13:30）。只安装基线包 LF1 `1.0.0-p1-25-b1-lf1`（zip `c1db68ad…` / 206,373 B / 72 文件）。目标包 `1.0.0-p1-26-item117-lf1`（`782963ab…`）在本窗口未交付、未动用，节点目标文件数为 0。

2A-2 步骤 1–6 与 2A-3 P0（封存 REPORT，本文不重跑）：

1. 受控目录交付 5 个受控文件且 SHA 匹配；只解基线包；任何修改前独立全量备份 `C:\eaagp\backups\item117-2a2-maintenance-20261227-1029`（255 文件 / 3,775,004 B；backup-SHA 254/254；ACL bad=0）。
2. Resident XML 备份 2,494 B / `422533b0…`，当时未禁用。
3. S0-4：信任库 175 B / `5674532c4d7ebd90a3734f66db9311f3bcb52f6ed9ce560a7886d8044668fc8c`，items=1，keyId `key.d0ceda756c995466`，公钥指纹 `97d147c9…`；ACL 为 SYSTEM Full、Administrators Full、ops 仅 Read+Synchronize。`resident.env` 1,723 B / `0ba31efe090c97a39ec128582075f35a00a382543ca987d670fa95a23102ec17`（只追加两键，无 BOM，保留 CRLF）。`config.env` 980 B / `a3a1703195c94a33de8d650c72b432d2388f228d54266baaa4006bbeec0f633f`（去掉 inline 信任键与 BOM，收紧 ACL）。陈旧 `node-agent\resident.env` 已归档。
4. `MfgDshNodeAgentResident` Disabled 且不删除；`MfgDshNodeAgentSystem` 为唯一 Enabled。
5. 受控脚本 dry-run 后 `-Apply -Role MaintenanceBaselineOnly`：`UPGRADE_RESULT=SUCCESS`，raw 72/72，CRLF=0，配置摘要未变，System 启动为 Running。
6. 运行稳定：单实例 resident PID 32068 → node-agent PID 22508；RIT ready（scope `qms.tool.invoke,mkt.session.read`，expires 03:10:37Z）；10:41:37Z 达到 stable runtime；心跳与治理面 age 在封存阈值内；其它错误为 0，仅历史 assignment 409。

A/C 对步骤 1–6 的门控为 **PASS WITH OBSERVATIONS**（`09-2a2-gate-20261227.md`，msg_5662e13ab993），并 Go 2A-3。2A-3 P0 新判据 **PASS**（含已接受的非阻断观察）。A/C 最终见证为 **PASS WO**；operator-witness 仍为 PENDING，见证记在 item 202 / A/C 报告，不在证据里代签。

非阻断观察（封存 §2，不升格为失败）：旧 assignment 409 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（4 个旧 asg id）；`flt_dsh_resource` last_seen/last_heartbeat_at NULL（S0 既有）；`task_run_lease_binding` ACTIVE=23；`config.env` 保留与 resident 同值的 `SESSION_PROTOCOL_ENABLED=true` fallback；runtime_assignments pending=4/ready=1、旧 `node-ui-verify-01` 行、`package.json` 仍标 `1.0.0-p1-24`（非判据）。本窗口无生产写入。W-0..W-5、新 E-00 执行、真实引擎在 2A 当时均为 NOT RUN；2B 的执行见下一节，不回写 2A 封存。

## 3. 阶段 2B 终局收口

只读核对目录 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/phase2b-20261227/`（26 个文件，未跟踪、本 commit 不纳入、不改字节）。`SHA256SUMS.txt` 列出的 25 个文件复算 **25/25，0 bad / 0 missing / 0 extra / 0 unlisted**。清单自身 2,304 B / sha256 `e4f54663750f44c633ceda601e9255ace5ffac2c860a053f6d63a3391df99d06`。

| 封存文件 | 字节 | sha256 |
|---|---:|---|
| `REPORT.md` | 7,891 | `e3e7e79e003ac4810fba7cae3d041f0cce83ec24c85823ce6104b4ff5cec3d2e` |
| `FILELIST.txt` | 2,309 | `16d1c6c5d737e9138e02fc1ec15e5a45752f51c49a44e6a042de37f748d923d0` |
| `redaction-scan.txt` | 546 | `3413ec7ac3c840682f06ad0d5063492062de6f6e75e77779b71fa4d748bd570e`（findings=0；扫描 23 个文件） |
| `operator-witness.json` | 1,559 | `33409e50e1d99cd906c953357c721ab7df9d378d36741b0d5d96d9c5e1c865ab`（status **PENDING**，未伪造） |
| `02-w0-w1-20261227.md` | 3,352 | `e9ac909490fb2b82380c56be334273bf47f4c294b121770a9169576d191ddad0` |
| `03-w2-20261227.md` | 2,926 | `fb5e533a149b6bc848cbdcfa2bbe49bfbaad41e7f62b191cab541edcac4a6a3e` |
| `04-w2b-w3-w4-20261227.md` | 4,972 | `15ebb01a77489d00ce7cec7bd39cd87f7059da4fd227e08c10a02861d88ccdc3` |
| `05-w5-close-20261227.md` | 5,514 | `e9fc6495faa601006f9f917601d0e977190abc07f37a8cd68a6d728d3560e7e0` |
| `SHA256SUMS.txt` | 2,304 | `e4f54663750f44c633ceda601e9255ace5ffac2c860a053f6d63a3391df99d06` |

窗口 `ITEM117-2B-20261227`：实际启动 **2026-12-27 12:14:30 CST**；4h 硬截止 **16:14:30 CST**；完成约 **12:20:50 CST**（约 6 分 20 秒）。无回滚、无阻断、无生产写入。授权为 item 213 event `e2979` 加 A/C Go。执行门禁为当时的 PR #177 head `bdb06821…` 与 PR #183 `f86fd002…`。

### 3.1 W-0..W-5

- **W-0（12:15:00 CST）**：证据目录 `C:\eaagp\evidence\item117-node-2B-20261227` 与 staging `C:\eaagp\ops\item117-2b-20261227` 的 ACL 仅当前 ops SID Full。开窗前 System Running、Resident Disabled、ENABLED=1、PID 32068→22508、基线 raw 72/72、节点上无目标包。生产 healthz 200，4 容器锚点未变，LAB 残留 0，相关端口 0，旧 env flags 未变，DB active 0。
- **W-1（12:15:03–12:15:14 CST，exit 0）**：目标包 `1.0.0-p1-26-item117-lf1` zip `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0` / 211,043 B / 72 文件 / payloadDigest `sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8`。嵌入 MANIFEST `6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71`（13,909 B）。兄弟 manifest `3f896aa357893349b7f8f1ca354fa0d06e3a9c3032e1ca9fdb19d69890b18c10`（14,088 B）。关键文件哈希匹配。标记：item117 命中行 6（正则 9 次）、B-1 行 9（正则 11 次）、三能力 ontology/knowledge/context = 1/2/2。解包目录 `C:\eaagp\nodepkg-1.0.0-p1-26-item117-lf1` 未覆盖当时的现网安装。
- **W-2（12:17:24–32 CST）**：停 System 与 resident 后进程数为 0。回滚点 `RBK-ITEM117-NODE-20261227-121738`。备份 `C:\eaagp\backups\item117-node-20261227-121738`（191 文件；ACL 仅 SYSTEM / Administrators / ops Full；含停前 node-agent、bundles、config.env、resident.env、trust）。替换 node-agent 与 bundles，保留 config/resident/trust。这三份摘要停前停后未变：`a3a1703195c94a33de8d650c72b432d2388f228d54266baaa4006bbeec0f633f`、`0ba31efe090c97a39ec128582075f35a00a382543ca987d670fa95a23102ec17`、`5674532c4d7ebd90a3734f66db9311f3bcb52f6ed9ce560a7886d8044668fc8c`。封存叙述里的缩写 `a3a17031…f633f` / `0ba31efe…2ec17` / `5674532c…f8c8c` 指的就是这三份；原始样本末段是 `…ec0f633f` / `…3102ec17` / `…4668fc8c`。目标 raw **72/72、0 CRLF、extras 0**。`node --check` 4/4。
- **W-2b（12:18:01 CST）**：`ITEM117_LOCAL_CHECK_OK`，exit 0。这是本窗口的 **E-06b** 离线内存自检（回显、未知键丢弃、坏 digest→`MF_BAD_DIGEST`、空白 runId→`MF_INVALID_CONTEXT_ENTRY`）。
- **W-3（12:18:17 CST）**：`Start-ScheduledTask MfgDshNodeAgentSystem`。System Running，Resident Disabled，单实例 resident PID **21900** → node-agent PID **32108**。
- **W-4**：治理面 12:19:06 CST 样本：`node.win.1` capabilities=`["context.provider.v1","knowledge.reference.v1","ontology.artifact.v1"]`，last_seen age **5s**；`runtime_instance dsh.win.1` ready / `accept_new_tasks=t` / last_heartbeat age **5s**；`flt_dsh_resource` REGISTERED/VALID。节点 12:19:39 CST 样本：out.log age **7.5s**（不是关窗样本的 8.1s），heartbeat 12:19:33 ready。新 stable runtime `2026-12-27T04:19:17.793Z` pid 32108。新鲜 RIT：`2026-12-27T04:18:17.739Z RIT ready`，scope `qms.tool.invoke,mkt.session.read`，`expires=2026-12-27T04:48:17.000Z`。日志其它错误 / 401 / 403 / `RUNTIME_LEGACY_JWT_FORBIDDEN` / `RUNTIME_AUDIT_UNAVAILABLE` / digest mismatch / `MF_*` / 致命 = 0，仅旧 assignment 409。config/resident/trust 未变。目标 raw 72/72、0 CRLF。生产 healthz 200，无生产写。
- **W-5（12:20:31–12:20:53 CST，距 W-3 超过 2 分钟）**：同一 PID 21900→32108，未重启。节点 12:20:39 样本 out.log age **8.1s**，heartbeat last 12:20:33 ready；治理 last_seen age 5s，runtime age 5s。RIT expires `04:48:17Z`，采样时仍在未来。err 其它类 = 0。config/trust 未变。raw 72/72、0 CRLF。生产只读 healthz 200，4 容器锚点/镜像/StartedAt/restart 0/running 未变，LAB 残留 0，端口 14433/15432 = 0，`/tmp/eaagp-lab182*` = 0，旧 env flags 未变（`AUTHZ_PEP_MODE` unset，`RUNTIME_IDENTITY_MODE=enforce`，`AUTH_DISABLED=false`，`LEASE_ENFORCEMENT=enforce`，`ERP_WRITE_BACKEND=ssh-program`，`MARKET_KEYS=0`），DB ACTIVE Grant/Listing/live Session/Lease/RUNNING = 0，无生产写。

### 3.2 复核与非阻断观察

A/C 最终为 **PASS WITH OBSERVATIONS（PASS WO）**，消息 `msg_4421c4388ce5`；A/C witness 记在 item 202 / A/C 报告。operator-witness.json 保持 PENDING，未伪造签名。Grok 只读 QA 首轮交叉记为 PASS WO，报告名 `QA-item117-phase2b-cross-20261227.md`（记录身份 19,639 B / `41e24c5d…d6572`）。该 QA 文件不在两个封存目录里，本会话没有重算它的字节和 sha256。

非阻断观察（如实保留，不升格）：

1. W-2 第一次经 stdin 管道执行时，`npm run resident:stop` 继承 stdin，脚本在停 System 之后、备份和替换之前退出。当时基线未变。B 只读核实后改用受控 staging 脚本加 stdin NUL，完整执行成功。该脚本 `a1554edd…ca2c`（10,482 B）已经从 staging 移除。过程写在封存 `03-w2` 里。
2. W-4 第一份样本的 stable 行仍是旧 pid 22508。新 stable `04:19:17.793Z` pid 32108 已记在 W-4 的 node2 样本和 W-5。
3. W-5 原始输出没有把 lock JSON、ENABLED_COUNT 和容器 digest 再贴一遍。封存 `05-w5-close-20261227.md` 写了 lock `{"pid":21900}` 与 ENABLED_COUNT=1；W-4 原始输出与 PID 连续；生产 01 预检有 digest。
4. `01-prewindow-check-2b-20261227.md` 里的 NOT RUN 是 11:47 开窗前的历史文本，不是关窗结论。
5. 旧 assignment 409、`flt_dsh_resource` NULL、lease 23、`package.json` 的 p1-24 标注是历史/非判据。
6. E-10/E-11 的隔离 LAB 是另案，不是本窗口证据。

## 4. 证据保留、72h 观察与清理边界

Owner 2026-12-27 13:20 CST item 215 event `e3040`：下列对象**全部保留，严禁清理**，至少跨 **72 小时**稳定运行观察（用来确认原 PT72H 停机问题已经消除）。72h 之后只做另行审批的只读复查；清理必须再经 Owner 批准。PR 合并是纯离线 GitHub 操作。item 182 远端窗口期间严禁触碰 `node.win.1`。

- 回滚点 `RBK-ITEM117-NODE-20261227-121738`
- 备份 `C:\eaagp\backups\item117-node-20261227-121738`（191 文件）
- staging 中的目标 zip 与 manifest（`C:\eaagp\ops\item117-2b-20261227`）
- 解包目录 `C:\eaagp\nodepkg-1.0.0-p1-26-item117-lf1`
- 节点证据目录 `C:\eaagp\evidence\item117-node-2B-20261227`（`$E`，23 个文件）

旧封存只读、本会话未改：`phase2a-20261227/`、`phase2b-20261227/`、`evidence-20261226/`、`evidence-20261227/`、`evidence-d1d5-fixes-20261227/`、S0、P0、2A-1，以及旧 FAIL 副本。A/C 复核结论只引用，不回写这些目录。2A 期间的节点备份（独立全量备份、Resident XML、脚本备份、2A 证据目录 `C:\eaagp\evidence\item117-2A2-20261227-1029`）同样不在本收口中清理。

## 5. item 182、真实引擎与 NOT RUN

item 182 与本次节点升级不是同一个闭环：

- PR #173 `47e2e68f951b2c88c97c403b3cec158283983311` 保持 OPEN/DRAFT，不合并。
- 05c/04 新冻结草案和安全冻结骨架已获 A/C **PASS WITH OBSERVATIONS**（msg_d5fcd96dbf14）。Owner 决定里记录的骨架是：PREP `/tmp/eaagp-lab182-20261228-prep`（152/31/0，cocomao，0700）；RUN_DIR `/tmp/eaagp-lab182-20261228`（152/31/2，root，0700）；无 runtime secrets、certs、dump、`.env`、instantclient、node-rt、target。本收口是离线文档，**没有在本会话复测这些远端目录**。
- **Owner 已批准**上述 item 182 新 E-00（方案 A）与 §1 的运行时补齐范围。**截至本收口文档写入时**安全骨架仍为只读草图（尚未补 runtime、尚未开窗；当前不启容器、G1、LAB、runner、preflight、baseline，不触 `node.win.1`，不清理骨架）。B 将按受控流程补齐运行时，并重生成完整 05c/04 清单、closure 与 04，交 A/C 复核 PASS；获 A/C 完整 PASS 且开窗预检 Go 后，按事件驱动即刻开窗（自实际启动起 3 小时相对截止）。PR #173 仍保持 OPEN/DRAFT，不合并，直到 item 182 闭环。item 182 仍未端到端验证，不是 M4 PASS，也不是准入。真实引擎 E-05..E-09 与 E-01 继续 NOT RUN。不得把 mock 或隔离夹具写成真实引擎通过。
- **item 182 仍未端到端验证，不是 M4 PASS，也不是准入。**

真实引擎与其余 NOT RUN：

- RAGFlow/ContextForge 凭据未交付：**E-05..E-09 继续 NOT RUN**。
- E-01 生产写探测和测试夹具 NOT RUN。E-10/E-11 生产真机 NOT RUN。
- **E-06b PASS**（本窗口离线自检 `ITEM117_LOCAL_CHECK_OK`）。不得把 mock 或隔离夹具写成真实引擎通过。
- 后续真实引擎专项需要 Owner 另行授权，并且凭据经环境 owner 的安全渠道交付。

## 6. 结论

阶段 2A：A/C **PASS WO**。S0 任务/配置/信任库修复与 LF1 基线安装完成，P0 只读基线 PASS。阶段 2B：A/C **PASS WO**。目标包 LF1 已安装，System 单实例运行，三能力回显，RIT 与心跳新鲜，配置与信任库字节未变，生产无写入。节点升级这一段闭环完成。

**item 117 因为真实引擎 E-05..E-09 与 E-01 未跑，仍不称全量验证、M4 PASS 或准入。** item 182 同样不称已验证。本 PR #177 在 A/C 复核本 commit 之前保持 OPEN/DRAFT。

索引：

- 本记录：`docs/ops/item117-stage2a-stage2b-final-closure-20261227.md`
- 新 E-00 授权（历史时点，不回写）：`docs/ops/item117-e00-stage2b-owner-authorization-20261227.md`
- 计划（历史段落保留）：`docs/ops/item117-prod-node-upgrade-window-plan-20261225.md`
- PR #177：https://github.com/damutour0-spec/deepseek-harness/pull/177
- PR #183（已合并，merge `0d11143dfcec3cc923226f19f511734c07592097`）：https://github.com/damutour0-spec/deepseek-harness/pull/183
- PR #173（OPEN/DRAFT）：https://github.com/damutour0-spec/deepseek-harness/pull/173
- 封存（只读，未纳入本 commit）：`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/phase2a-20261227/`、`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/phase2b-20261227/`
