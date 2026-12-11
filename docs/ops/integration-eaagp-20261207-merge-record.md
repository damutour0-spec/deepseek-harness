# 集成记录：`integration/eaagp-20261207`（分叉合并）

- 日期：2026-12-07
- 执行：EAAGP 执行 Agent（Integration）
- 授权边界：**只做 fetch／合并／文档**；未部署、未 migration、未改生产、未改 `.env.prod`、未重启任何服务
- Human 决策：分叉用 integration 分支 merge 收敛；**禁止 force / rebase / 历史重写**

## 1. 分叉事实（fetch 后，2026-12-07 10:45+08）

| 项 | 值 |
|---|---|
| 分支 | `docs/d-h-erp-ssh-rotation-runbook` |
| merge-base | `f0e89eb0541998c9e1d672ff4b5c358b5b79ab06` |
| 本地 HEAD（合并前） | `ec31392f4c37175dbe7c94eadce269bfa0b0be99` |
| `origin` HEAD（合并前） | `8bc095af9b2c13817b48002ee602495ec37dc12f` |
| 分叉度 | **ahead 4 / behind 4**（双方各有 4 个未共享提交，无共同新提交） |

### 1.1 本地未推送提交（ahead 4）

| SHA | 标题 |
|---|---|
| `ec31392` | docs(ops): C1 授权 B T0 基线采集（2026-12-07；只读，A1 不通过/B-1 待定性） |
| `aeeaf65` | docs(ops): C1 B 具名 Ops/QA 角色与职责分离（刘国良/黄国庆） |
| `dbae53b` | docs(ops): C1 授权 B 24h shadow 观测指标与 enforce 签核清单 |
| `3b8eebf` | docs(ops): 恢复生产节点 node.win.1 任务卡（节点离线） |

### 1.2 origin 独有提交（behind 4，GOV-ORCA 系列）

| SHA | 标题 |
|---|---|
| `8bc095a` | chore(tasks): GOV-ORCA-001 验收通过，归档至 completed（Human A4 2026-12-03） |
| `e0c3c29` | Merge: GOV-ORCA-001 协作契约迁移 Orca 条款修订（PR #2，Human A4 验收通过 2026-12-03） |
| `6536f49` | docs(tasks): GOV-ORCA-001 归档修正——rebase 后基线 c072940 与 CI 失败证据 |
| `642ebba` | docs(collaboration): GOV-ORCA-001 协作契约迁移 Orca 条款修订 |

### 1.3 双方改动面

| 侧 | 改动 |
|---|---|
| 本地（4 提交） | 新增 3 个 `docs/ops/` 文档（+430 行）：`c1-b-shadow-observation-signoff.md`、`c1-b-t0-baseline-20261207.md`、`node-restore-node-win-1-card.md` |
| origin（4 提交） | 新增 `.tasks/completed/GOV-ORCA-001/{task-order,task-completion-report}.md`；修改 `docs/collaboration/01、02、03、05`（+224 / −7） |

两侧改动路径**完全不相交**，因此合并天然无文本冲突。

## 2. 合并方式

- 起点：`origin/docs/d-h-erp-ssh-rotation-runbook`（`8bc095a`，远端已发布历史）
- 合入：`docs/d-h-erp-ssh-rotation-runbook`（`ec31392`，本地未推送提交）
- 命令：`git merge --no-ff docs/d-h-erp-ssh-rotation-runbook`（ort 策略）
- **冲突数：0**（无 `<<<<<<<` / `=======` / `>>>>>>>` 残留，无 `.orig` / `.rej`）
- 合并提交：`8c7b3874ae9fc9e6b267618d01f22575432b6a82`
  - parent[0] = `8bc095a`（origin，第一父，保持远端历史为主干）
  - parent[1] = `ec31392`（本地）
  - 两侧 4+4 提交全部保留为祖先，无提交被丢弃或重写
- 执行位置：隔离 worktree `.tmp/worktrees/eaagp-20261207`（`.tmp/` 已被 `.gitignore` 忽略），**未触碰主工作区**：主工作区仍停在 `ec31392`、`docs/d-h-erp-ssh-rotation-runbook`（ahead 4 / behind 4），其他 Agent 的未提交文件（含 `.tasks/README.md`、`docs/requirements/TRACEABILITY.md` 及全部 `.bak-*`）零改动

## 3. 核验结果（合并后在 integration 分支执行）

| 核验项 | 结果 |
|---|---|
| 关键文件存在 · C1-B 签核清单 `docs/ops/c1-b-shadow-observation-signoff.md` | 存在（5,745 B） |
| 关键文件存在 · C1-B T0 基线 `docs/ops/c1-b-t0-baseline-20261207.md` | 存在（15,265 B） |
| 关键文件存在 · 节点恢复卡 `docs/ops/node-restore-node-win-1-card.md` | 存在（4,905 B） |
| 关键文件存在 · AP-2 证据 `docs/ops/ap-2-execution-evidence.md` / `ap-2-review-signoff-sheet.md` | 存在（47,138 B / 2,539 B） |
| 关键文件存在 · GOV-ORCA 归档 `.tasks/completed/GOV-ORCA-001/task-order.md` | 存在（12,244 B） |
| 冲突标记扫描（全树 `^<<<<<<<` / `^>>>>>>>` / `^|||||||`） | 0 命中 |
| `git diff --check origin/…docs/d-h-erp-ssh-rotation-runbook..HEAD` | 通过（exit 0，无空白错误） |
| `git diff --check docs/d-h-erp-ssh-rotation-runbook..HEAD` | 通过（exit 0） |
| 祖先校验 | `origin` tip 与本地 tip 均为 `HEAD` 的祖先 |
| 合并后 `git status` | 干净（无 untracked / 无未完成合并状态） |
| 生产操作 | **未执行**（无部署、无 migration、无 DB 写、无容器重启） |
| 代码面影响 | **0**：合并树相对两侧仅新增 `docs/ops/` 文档，`governance/`、`console/`、`web-legacy/`、`scripts/`、任何 `*.test.mjs` 均未改动 |
| `npm test`（`node scripts/regression.mjs`） | **NOT RUN**：理由 ①代码/测试零改动，回归对本次合并无判别力；②本次在隔离 worktree 执行，该 worktree 未安装 `node_modules`，直接跑会以环境缺失告终，安装依赖属越界操作。若需补跑，请在已装依赖的主工作区检出 `integration/eaagp-20261207` 后执行 |

## 4. 分支处理

- 新建并推送 `integration/eaagp-20261207`（未 force、未 rebase）：
  - 合并提交（稳定锚点，双方历史汇合点）：**`8c7b3874ae9fc9e6b267618d01f22575432b6a82`**
  - 其后为文档提交（本记录与 Ops 索引登记，`6050ee1` 起）；每次 push 后以 `git ls-remote origin refs/heads/integration/eaagp-20261207` 复核，**远端 SHA 与本地 tip 一致**，均为 fast-forward 追加
  - 本记录不内嵌自身提交 SHA（避免自引用失效）；分支 tip 以 `git rev-parse integration/eaagp-20261207` 为准
- **未推送**原分支 `docs/d-h-erp-ssh-rotation-runbook`：远端仍为 `8bc095af9b2c13817b48002ee602495ec37dc12f`（`ls-remote` 复核一致，未被本次操作改动）。其本地 4 个提交已包含在 integration 中；integration 是原分支 tip 的后代，若后续 Human 要求把远端原分支推进到 integration，可用 **fast-forward**（非强制、无历史重写）完成，本次不做。
- 合并后未删除任何分支、未改远端其他分支。

## 5. 残留与建议（不阻塞本次合并）

1. **C1-B 前置事实口径不一致**：`c1-b-shadow-observation-signoff.md` 写「2026-12-07 02:01Z 心跳恢复」，而同提交的 `c1-b-t0-baseline-20261207.md` §3.1 以数据库/审计证明首个心跳为 **01:22:10Z**，且明确要求「以数据库/审计为准修正该前置描述」。建议由原作者按 01:22:10Z 修正签核清单第 5 行后另行提交（本次合并不代改作者事实陈述）。
2. **观测窗口未真正起算**：T0 快照显示 24h 窗口内节点在线仅 1.23h（A1 FAIL），enforce 签核前置条件未满足；下一步应先恢复 `node.win.1`（见节点恢复卡）再重新起算 24h 观测。
3. **B-1 待定性**：`mkt.session.list` 的 289 条 `DENY / NO_ROLE_ASSIGNMENT` 与 HTTP 200 并存属 `AUTHZ_PEP_MODE` 轴既有状态（自 2026-11-19），非 C1-B 回归；切 `RUNTIME_IDENTITY_MODE=enforce` 不改变该行为，但任何 PEP enforce 前必须处置。
4. **Ops 索引**：本次合并已把上述 3 个 `docs/ops/` 新文档与本记录一并登记到 [`README.md`](README.md) 的「Post-P1：2026-12-07」小节，仅按原文标题/状态登记，不改作者的事实陈述与结论。

## 6. 第二次分叉合并（2026-12-08）

- 执行：EAAGP 执行 Agent（Integration，Human 决策 3A：integration 二次 merge 并推送，**禁止 force / rebase**）
- 授权边界：**只做 fetch／合并／文档**；未部署、未 migration、未改生产、未改 `.env.prod`、未重启任何服务
- 执行位置：隔离 worktree `.tmp/worktrees/integration-merge-20261208`；主工作区停在本来源分支，其未提交文件未被本次操作改动

### 6.1 fetch 与分叉事实（2026-12-08 11:04 +08）

| 项 | 值 |
|---|---|
| 目标分支（合并前本地 = `origin`） | `86149bd2740ae53566a6134680a21ffa9c2ddc07` |
| 来源分支 | `docs/d-h-erp-ssh-rotation-runbook` |
| 来源本地 tip（本次合入点） | `9cdcdf0d51fb474bb4a719292f0769ac5b425bd1` |
| `origin/docs/d-h-erp-ssh-rotation-runbook` | `8bc095af9b2c13817b48002ee602495ec37dc12f` |
| merge-base（来源 ↔ 目标） | `6c55a46416b754beb393f1883ab048677843ff0b` |
| 分叉度（相对目标） | 来源 **ahead 5 / behind 9** |
| 分叉度（来源本地 vs `origin/` 同分支） | **ahead 16 / behind 4** |

**fetch 过程**：直连 `git fetch --all --prune` 两次失败（`Recv failure: Connection was reset`、`Connection timed out after 300029 ms`）；改经本机 HTTP 代理 `127.0.0.1:7897` 执行 `git -c http.proxy=http://127.0.0.1:7897 fetch --all --prune --tags` 成功（exit 0）。代理**仅在单次命令内**传入，未写入仓库或全局 git 配置。

### 6.2 本次合入的来源侧独有提交（5）

| SHA | 标题 | 主要改动 |
|---|---|---|
| `9cdcdf0` | fix(b-1): 节点会话发现走专用路由并在 handler 执行 `mkt.session.read` PDP | `docs/ops/b-1-fix-implementation.md`、`governance/src/delivery/session-api.ts`、`governance/src/pdp.ts`、`governance/src/route-security.ts`、`governance/test/b-1-node-session-discovery.test.mjs`、`node-agent/{node-agent,session-client}.mjs` 等 |
| `6238fd8` | docs(ops): 修正 C1 AC7 证据的 HEAD/分支元数据 | `c1-ac7-negative-matrix.md` 与证据包 `env.txt`/`SHA256SUMS`/README 元数据更正 |
| `eb43e5c` | docs(ops): C1 AC7-08/09 LAB 负向矩阵（13 PASS/1 KNOWN_GAP） | 矩阵文档 + `evidence/c1-ac7-negative-20261208/`（8 文件）+ `c1-ac7-negative-matrix.test.mjs` |
| `7f43337` | docs(ops): C1 enforce 正式变更单（C-5 补制；见证人黄国庆待签） | `c1-enforce-change-record-20261208.md` + 执行记录补订 |
| `64b307f` | docs(ops): C1 非生产回滚演练（LAB enforce→shadow，4.49s） | `c1-rollback-drill.md` + `evidence/c1-rollback-drill-20261208/`（9 文件） |

### 6.3 目标侧独有提交（9，全部保留）

`86149bd`(merge)、`f6952cc`、`5287083`、`6050ee1`、`8c7b387`(merge)、`8bc095a`、`e0c3c29`(merge)、`6536f49`、`642ebba` —— 均为本次合并提交的祖先，未丢弃、未重写。

### 6.4 合并方式

- 起点：`integration/eaagp-20261207` @ `86149bd`（= `origin`）
- 命令：`git merge --no-ff docs/d-h-erp-ssh-rotation-runbook`（ort 策略）
- 合并提交：**`b9be8c654acf48ea65ca432daa7d1d5dd3244da9`**
  - `parent[0]` = `86149bd`（目标分支，第一父，保持远端历史为主干）
  - `parent[1]` = `9cdcdf0`（来源分支）
- **冲突 0**：`docs/ops/README.md` 两侧各自新增「2026-12-08」行，git 自动合并为同一表格（变更单 / 回滚演练 / QA+SEC 复核 / AC7 矩阵 4 行）；无 `<<<<<<<`、`=======`、`>>>>>>>` 残留，无 `.orig` / `.rej`
- 未 rebase、未 squash、未 force；双方 14 个提交全部保留为 `HEAD` 的祖先

### 6.5 索引补齐（`docs/ops/README.md`）

合并后仍缺 6 条索引（来源分支新增文档未被登记），本次补齐：

| README 小节 | 文档 | 说明 |
|---|---|---|
| 2026-12-08 | `c1-enforce-execution-20261208.md` | 原先仅被 QA+SEC 复核行内联引用，缺独立行 |
| 2026-12-08 | `b-1-fix-implementation.md` | 新增（B-1 方案 A 实现） |
| 2026-12-07 | `c1-b-readonly-clearance-20261207.md` | 开窗前只读清闸 |
| 2026-12-07 | `c1-b-t0-20261207.md` | T0 重设（与既有的 `c1-b-t0-baseline-20261207.md` 区分） |
| 2026-12-07 | `c1-b-c-traffic-fixture-plan.md` | C 类 LAB 夹具方案 |
| 2026-12-07 | `b-1-get-sessions-pdp-issue.md` | B-1 立项 |

另在 2026-12-08 小节新增本记录 §6 的索引行。`c1-ac7-negative-matrix.md` 与 `c1-enforce-change-record-20261208.md`（变更单）两条由来源分支带入，合并后已在位。登记只按原文标题/状态，不改作者的事实陈述与结论。

### 6.6 核验结果（合并后在工作区执行）

| 核验项 | 结果 |
|---|---|
| 冲突标记扫描（`git grep` `^<<<<<<<` / `^>>>>>>>` / `^|||||||` @ `HEAD`） | **0 命中** |
| `git diff --check 9cdcdf0..HEAD`（来源侧方向） | **通过**（exit 0） |
| `git diff --check 86149bd..HEAD`（目标侧方向） | exit 2，但**全部为来源分支既有的空白问题**：证据 txt 中捕获的终端输出带尾随空格、3 处 EOF 空行；**非本次冲突解决引入**（来源侧方向 0 可佐证） |
| 祖先校验 | `86149bd` 与 `9cdcdf0` 均为 `HEAD` 的祖先 |
| 关键文件在位 | 8 个 `docs/ops/` 文档（`c1-enforce-change-record-20261208.md` 27,583 B、`c1-rollback-drill.md` 19,206 B、`c1-ac7-negative-matrix.md` 19,680 B、`b-1-fix-implementation.md` 16,541 B、`c1-b-t0-20261207.md` 12,392 B、`c1-b-readonly-clearance-20261207.md` 27,230 B、`c1-b-c-traffic-fixture-plan.md` 29,335 B、`b-1-get-sessions-pdp-issue.md` 18,926 B）+ `governance/src/delivery/session-api.ts` 43,141 B、2 个新增测试、`node-agent/session-client.mjs` 18,777 B 全部存在 |
| 合并后 `git status` | 干净（仅本次文档登记改动） |
| 生产操作 | **未执行**（无部署、无 migration、无 DB 写、无容器重启、未改 `.env.prod`） |
| `npm test` | **NOT RUN**，理由三条：①代码改动已在其来源分支按该卡测试记录（`b-1-node-session-discovery` 9/9、`node-agent` 298/298、`governance` 1785 PASS / 11 FAIL 既有工作区漂移），合并本身零代码改写；②隔离 worktree 未安装 `node_modules`，安装依赖属越界操作；③`node --check` 在本机 Node 16.13.1 下不支持 ESM 语法检查（把 `.mjs` 当 CJS 报 `Cannot use import statement outside a module`），不能替代作为证据 |

### 6.7 分叉未收敛项（需下一轮）

- 合并期间来源分支**再次前进**：`docs/d-h-erp-ssh-rotation-runbook` 于 `2026-12-08 11:13:33 +08` 新增 **`c96a532`**「fix(runtime-identity): 修复 mTLS+RIT 跨租户与 enforce 审计字段 (F1-F3)」。该提交由并行 Agent 在主工作区产生，**晚于本次合入点 `9cdcdf0`，未纳入本次合并**（不在本次 Human 授权列举范围内，且属并行在途工作）。
- 因此 integration 相对来源分支仍存在 1 个未共享提交（`c96a532`）。建议下一轮确认该提交完成/验收状态后，以同样方式（merge、不 force、不 rebase）追加合入。

### 6.8 推送

- 目标：`origin/integration/eaagp-20261207`；方式：**fast-forward 追加**，`git push origin integration/eaagp-20261207`（无 `--force`、无 `--force-with-lease`、无 `+refs` 强推语法）；同样经单次命令代理 `git -c http.proxy=http://127.0.0.1:7897 push …`。
- 推送前远端 tip：`86149bd`；推送后以 `git ls-remote origin refs/heads/integration/eaagp-20261207` 复核本地 tip 与远端一致（本记录不内嵌自引用 SHA，避免记录自身改变 tip 导致失效）。
- **未推送** `docs/d-h-erp-ssh-rotation-runbook`：其远端仍为 `8bc095af…`。