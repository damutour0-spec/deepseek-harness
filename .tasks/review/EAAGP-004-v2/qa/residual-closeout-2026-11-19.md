# 一期遗留项 X5／X6／T4-CGATE :91–92／token 测试／LEASE_EXPIRED 收口报告（2026-11-19）

- 角色：Manager + Developer Agent；范围 = 「一期遗留项」5 项。
- 时间：2026-11-19 09:17 起（Asia/Shanghai，UTC+8）。
- 仓库：`E:\work\deepseek harness`；分支 `feat/eaagp001-ontology-skill`；启动时 HEAD `b63d73d52b571067ae5387f9730b2c5937b3baf9`，基线克隆所用 HEAD `2e541fd5`，收尾时 HEAD `cb08512`（并发 Agent 的提交，见 §9）。
- 路径约定：下文 `~/` = `.tasks/review/EAAGP-004-v2/`；行号为 2026-11-19 工作区现文行号（另注明者除外）。
- 边界：只改 `governance/` 与 `.tasks/review/` 文档；**未 commit／push**；未改契约方向；未改两份共享权威 JSON；未改任何生产代码。
- 依据：`~/qa/residual-x4-x6-2026-11-16.md`（X5／X6／T4-CGATE／token 的核查基线）、`~/qa/mgr04-residual-inventory-2026-11-14.md`。

## 0. 结论摘要

| # | 项 | 本次处理 | 状态 | 证据 |
|---|---|---|---|---|
| X5 | 002 task-order（`:133` 过期）／001/002/003 QA 报告 | 5 份文件已由 `fe4f5f2` 入库（「未跟踪」已过期）；修掉 003 QA 的 2 个 U+FFFD 并追加更正注 | **U+FFFD 已修（未提交）**；`:133` 过期表述仍开放（待 owner） | §1 |
| X6 | decisions/ 全目录 0 命中 | 在 `decision-log` 补 Manager 记录，**不追认**「Manager 确认项 A」 | **已记录，未追认** | §2 |
| T4-CGATE | `:91` C-05、`:92` C-07 未并入／未应用 | 记录当前状态；**不并入、不应用、不改共享权威** | **已登记（草案／提案）** | §3 |
| token | `fleet-v1.ts:117/119` 无断言 | 新增 `governance/test/fleet-enrollment-token.test.mjs`，8 个用例全 PASS | **已补测（8/8 PASS）** | §4 |
| LEASE_EXPIRED | 离线 lease 到期实现核对 | 核对 `task-run-offline-sweep.ts` 对 H-SEC-04／OQ-52 的符合性，登记 6 项差异 | **已核对，差异已登记** | §5 |

- 5 项均有落盘结果；**没有一项**声明「遗留已修复完成」——X5 的 `:133`、X6 的授权定性、T4-CGATE 的并入、LEASE 的 6 项口径，都仍需 owner／li 动作。
- 验证：`tsc --noEmit` exit 0；新测试 8/8 PASS；governance 基线全量（HEAD `2e541fd` 干净克隆，已跟踪 66 个测试文件 + 本卡新增 1 个，`--test-concurrency=1`）**656/656 PASS、exit 0**，详见 §6.3。

## 1. X5：002 task-order 与 001～003 QA 报告

### 1.1 现场更正：5 份文件均已入库

residual 报告 §2.1（2026-11-16）称这 5 份未跟踪；2026-11-19 复核，**该结论已过期**：

| 文件 | 2026-11-16 | 2026-11-19 |
|---|---|---|
| `EAAGP-002/task-order.md` | ` M` | 已跟踪、干净 |
| `EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md` | `??` | 已跟踪、干净 |
| `EAAGP-001/qa-review-report.md` | `??` | 已跟踪、干净 |
| `EAAGP-002/qa-review-report.md` | `??` | 已跟踪、干净 |
| `EAAGP-003/qa-review-report.md` | `??` | 已跟踪、干净 |

- 入库提交：`fe4f5f2 docs(review): 提交 QA/Dev 评审报告与 T4-* 任务单`（同时入库 `.tasks/approved/T4-CGATE/task-order.md` 等 T4-* 任务单）。
- 因此「文档入库」这一步**已由该提交完成**；本卡只需处理 U+FFFD 与列清单。

### 1.2 U+FFFD 修复（本卡唯一代码外改动）

- 位置：`EAAGP-003/qa-review-report.md:73`，原文引用 arc-draft L286 的既有乱码时带入了 2 个 U+FFFD（显示为「d??库」）。
- 处置：改为文字转义 `d[U+FFFD]×2库`，未删除引文、未改动该行其余字段。
- 复核：该文件 U+FFFD 2 → **0**；UTF-8 无 BOM、CR=0、LF 结尾（21704 B，sha256 `91810559251709ec9dfc6727f7a2914b935e1ddbe52c13638d404be5b580b163`）。
- 追加更正注：在该报告末尾新增「2026-11-19 更正注（Manager，只追加）」，记录提交状态变化、U+FFFD 处置与源文件现状（`EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md` 现文 U+FFFD=0，其 L292 已有同类更正注）。

### 1.3 仍开放（本卡不改他人正文）

- `EAAGP-002/task-order.md:133`：「TC-D3-AST-01 仍未完成…仍为 `^(ast|rbr|sec|mkt|fleet|run|kcx)\.…`…不含 `dsh`」是 2026-11-14 的时点表述。
- 现状：`EAAGP-002/data-contracts.schema.json:1831` 与 `validation/ast_scenarios.py:13` 均已含 `dsh`（`dda3c6d`）。该段应按 as-of 2026-11-14 读取，待该文件所有者追加更正注。
- 若 lead 要求，本卡可直接落一份「只追加」更正注草稿（residual 报告 §2.4 已给文本），但按「他方正文不改」边界本次未落。

## 2. X6：脚本授权来源（补 Manager 记录，不追认）

### 2.1 复核（HEAD `b63d73d`）

- `~/decisions/` 全目录（含 `decision-log-2026-11-13.md`）检索 `cross-domain-joint-review-check`：**0 命中**；检索 `确认项 A`：**0 命中**。
- 该说法只出现在 `EAAGP-003/t4-cgate-delivery-report.md:21`（「L57 `canonical_pattern` 加入 `dsh`（Manager 确认项 A 明确授权）」）。
- 唯一书面来源：`.tasks/approved/T4-CGATE/task-order.md:41`，原文「**新增（2026-11-11，Manager 确认）**：…`cross-domain-joint-review-check.py:57` 的 canonical_pattern **可扩展**以支持 `dsh.*`（属本任务设计层必要改动）」。该文件已随 `fe4f5f2` 入库（此前未跟踪）。

### 2.2 处置

- 已在本卡 §2 的 `decision-log` 条目（2026-11-19）中写入事实记录，并明确 **不追认**「Manager 确认项 A 明确授权」：
  1. `decision-log` 此前无该授权记录；
  2. 任务单原文是「可扩展」，不是「确认项 A」。
- 给了 li 两个选项（**补记为正式授权** / **由报告所有者撤回表述**），本卡都不执行、不改 `t4-cgate-delivery-report.md` 正文。

## 3. T4-CGATE `:91`–`:92`：当前状态登记（不改共享权威）

### 3.1 实测（2026-11-19）

| 对象 | 状态 | 数量／ID |
|---|---|---|
| `validation/cross-domain-idempotency-vectors.json`（共享权威） | `SHARED_AUTHORITY_FROZEN_BY_MANAGER` | `vectors=8`：`IDEM-01`…`IDEM-08`；`MKT-IDEM` 0 命中 |
| `cross-domain-implementation-sequence.json`（共享权威） | `DESIGN_ALIGNED_NOT_IMPLEMENTATION_AUTHORIZATION` | `waves=19`（W00…W15M）；无 `V01S`～`V07S`；`globalBlockers=[]` |
| `EAAGP-003/idempotency-vector-mkt-draft.json`（草案） | `PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY` | `vectors=9`：`MKT-IDEM-01`…`MKT-IDEM-09` |
| `EAAGP-003/migration-sequence-extension-proposal.json`（提案） | `PROPOSED_SEC_EXTENSION_NOT_APPLIED` | `proposedWaves=7`：V01S／V02K／V03K／V04D／V05F／V06K／V07S |

- `MKT-IDEM-09` 是 legacy 全局 key 隔离断言、无 `requestHash`（residual 报告 §4.2 已勘误）。
- `cross-domain-joint-review-check.py` 的 C-05 只校验共享文件**存在**，并入前后都 PASS，不能用来证明「已并入」。

### 3.2 处置与结论

- **不并入、不应用、不改两份共享权威 JSON**（需 li 授权改共享权威；本卡无此授权）。
- 状态登记：**C-05 = 草案（未并入）；C-07 = 提案（未应用）**。
- 4 项先决决策仍开放（MKT owner 命名、`governance/src/market/**` 写入拆分、9 向量并入元数据、V07S enforce 时点），已随 `decision-log` 2026-11-19 条登记。

## 4. token 测试缺口：`fleet-v1.ts:117`／`:119`

### 4.1 新增测试

- 文件：`governance/test/fleet-enrollment-token.test.mjs`（真实 PostgreSQL，embedded-postgres + 全量迁移，与 `run-offline-lease-sweep.test.mjs` 同构）。
- 只补测试、**不改生产代码**。断言矩阵对应 residual 报告 §5.4 的 1～8：

| # | 种子 | 期望（`fleet-v1.ts` 行） | 结果 |
|---|---|---|---|
| 1 | token 绑定 node A，enroll node B | 401 `TOKEN_NODE_MISMATCH`（`:117`） | PASS |
| 2 | token 已用（node_id=A），enroll node B | 401 `TOKEN_NODE_MISMATCH`（`:117` 先命中，**不是** `TOKEN_USED`） | PASS |
| 3 | legacy `used=true, node_id IS NULL`，enroll B | 401 `TOKEN_USED`（`:119` 唯一可达路径） | PASS |
| 4 | token 过期 | 401 `TOKEN_EXPIRED`（`:120`） | PASS |
| 5 | 已用 token + 同节点 + 同证书重注册 | 200 幂等，节点不重复、token 不重复消费 | PASS |
| 6 | 已用 token + 同节点 + 不同证书 | 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`（`:122-123`） | PASS |
| 7 | 缺 id／缺 token／未知 token | 400 `NODE_ID_REQUIRED`／401 `ENROLLMENT_TOKEN_REQUIRED`／401 `INVALID_ENROLLMENT_TOKEN` | PASS |
| 8 | `MTLS_REQUIRE_CLIENT_CERT=true` 且无客户端证书 | 401 `CLIENT_CERTIFICATE_REQUIRED`（`:111`），token 未消费 | PASS |

- 运行：`cd governance; node --import tsx --test test/fleet-enrollment-token.test.mjs` → `tests 8 / pass 8 / fail 0`（exit 0）。

### 4.2 语义问题保留

- residual §5.3 的顺序问题仍在：正常已用 token 会先命中 `:117`，`:119` 只对 legacy `used=true AND node_id IS NULL` 可达。
- 本测试**按现文顺序断言**，不是对「`:119` 设计合理」的追认；若 SEC/FLT 调整判定顺序，用例 2 的断言需同步改。

## 5. LEASE_EXPIRED：`task-run-offline-sweep.ts` 对 H-SEC-04／OQ-52

### 5.1 符合项

| 口径 | 要求 | 实现 | 结论 |
|---|---|---|---|
| OQ-52 方案 3（`decision-log:412-421`） | 离线收口写 `TERMINATED_UNCERTAIN`；两段收口；原因码 `LEASE_EXPIRED`；不新增 `OFFLINE_HALTED` | `task-run-offline-sweep.ts:1-25`、`:174-303` | 符合 |
| li 2026-11-14 09:29（`decision-log:516-526`） | 以 `node.last_seen` > 300s 判离线；不要求任务级 Lease；不看实例心跳；绑定 Lease 一并吊销 | `:87-131`、`:195`（`releaseLeases`） | 符合 |
| Manager 01:30 补登 B1／B4／B5（`decision-log:462-466`） | 原因码、30s 两段、独立 sweep 不改 `requestTermination`、`WHERE status=` 条件 | `:212-223`、`:309-349` | 符合 |
| D-08 | 审计写 canonical `run.task.control` + `systemReason` | `:41-48`、`:153-158` | 符合 |
| H-SEC-04 TTL（`decision-log:1150`） | 300 秒 | `OFFLINE_NODE_THRESHOLD_SECONDS=300`（`:73`） | 数值符合、对象不同（见 5.2-1） |
| 证据截止 30s（OQ-51／D-20） | 第二段在 30s 后落终态 | `TERMINATION_EVIDENCE_DEADLINE_MS` | 符合 |

- 测试佐证：`governance/test/run-offline-lease-sweep.test.mjs`（11 个用例，含 299/301 秒边界、无 Lease 收口、绑定 Lease 吊销、迟到上报 409、并发/乱序、端点鉴权）在 §6.3 基线中被执行。

### 5.2 差异（如实登记，未改代码）

| # | 差异 | 说明 |
|---|---|---|
| 1 | **300s 的对象不同** | H-SEC-04 的 300s 是「离线租约 TTL 上限」；实现量的是「节点心跳间隔（`node.last_seen`）」，且不检查是否存在租约。数值相同、语义不同，而原因码仍写 `LEASE_EXPIRED`，易被读成「租约到期触发」。 |
| 2 | **阈值可突破上限** | `offlineNodeThresholdSeconds()` 接受任意正数（含 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS`），无 ≤300s 夹取。H-SEC-04 写的是「最大」，部署设大于 300 时代码不拦。 |
| 3 | **无 R1／R2／R3 分级** | sweep 对同一租户内所有节点的运行同一处理，不看风险级别；R3「永不离线」只体现为 fail-closed 收口，没有「违规」标记或差异化告警。 |
| 4 | **`last_seen IS NULL` 留口** | 从未心跳的节点上的运行不进入候选（`n.last_seen IS NOT NULL`，`:106`），会一直停在 RUNNING。代码注释自述「保守处理，待 Manager／li 确认」（`:92`）；OQ-52／H-SEC-04 未覆盖。 |
| 5 | **无时钟容差** | 阈值比较用应用侧 `now` 对 DB 侧 `node.last_seen`，未加容差；H-SEC-06「离线 ≤ Lease TTL 300 秒**加时钟容差**」（`decision-log:1164`）在本 sweep 未体现。 |
| 6 | **收口间隔不强制** | 进程内不起定时器，由部署方按间隔调用（`:16-17`）；B3 建议 10s、不超过 30s（`decision-log:464`），代码不校验。 |

### 5.3 范围外观察（只登记，未改；未评估契约影响）

- `governance/src/lease-v1.ts:23`：`POST /api/v1/leases` 默认 `ttlSeconds ?? 3600`，未按 H-SEC-04 的 300s 上限约束（legacy 接口）。
- `governance/src/delivery/session-lease.ts:230`、`:245`、`:253-254`：`OFFLINE_HALTED` 仍作为租约评估结果存在；与 `decision-log:281`／`:419`「一期不新增 `OFFLINE_HALTED`」不是同一层（评估结果 vs TaskRun 状态），但命名易混，建议 DELIV 复核。

### 5.4 结论

- `task-run-offline-sweep.ts` 的**行为**与 OQ-52 方案 3、li 2026-11-14 09:29 裁定一致。
- 与 H-SEC-04 的差异集中在「300s 语义」「阈值上限」「R 级分级」「`last_seen` NULL」「时钟容差」「间隔不强制」，均属口径待定，本卡不改代码。

## 6. 验证与证据

### 6.1 tsc

- 为排除并发 Agent 对 `governance/src/` 的未提交改动，基线在 **HEAD 干净克隆**中执行：`git clone --no-hardlinks` → `governance/.mgr19-baseline`（本地 `git` 排除项，跑完即删），HEAD `2e541fd5`；`node_modules` 以目录联接复用主工作区（只读）。
- 克隆必须落在**工作区内部**：本卡实测，克隆放在 `%TEMP%` 或 `E:\work\` 同级目录时，`embedded-postgres` 的 `initdb.exe` 在建数据目录时报 `Permission denied`（`%TEMP%` 还含中文用户名，会让 `shell: true` 子进程路径出现乱码 `MODULE_NOT_FOUND`）。放在 `governance/` 内后 `initdb` 正常。
- `cd <clone>/governance; node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → **exit 0**（无输出）。
- 日志：`~/qa/evidence-mgr19-20261119/tsc-head-clean.log`（工作区同一命令的结果另存 `tsc-noemit.log`，同为 exit 0）。

### 6.2 token 测试

- `node --import tsx --test test/fleet-enrollment-token.test.mjs` → `tests 8 / pass 8 / fail 0`，exit 0（工作区）。
- 在 HEAD `2e541fd` 干净克隆中复跑同文件 → `tests 8 / pass 8 / fail 0`，exit 0。
- 日志：`~/qa/evidence-mgr19-20261119/fleet-enrollment-token.tap`（工作区）、`fleet-enrollment-token-head-clean.tap`（干净克隆）。

### 6.3 governance 基线全量（`--test-concurrency=1`）

- 口径：**HEAD `2e541fd5` 的干净克隆**中，已跟踪的 66 个 `*.test.mjs` + 本卡新增 1 个（共 67 个）。不取工作区枚举，避免把并发 Agent 的未跟踪 WIP 测试与未提交源码改动计入。
- 命令：`node --import tsx --test --test-concurrency=1 --test-force-exit --test-timeout=180000 <67 files>`
- 结果：**exit 0**；`tests 656 / suites 0 / pass 656 / fail 0 / cancelled 0 / skipped 0 / todo 0`；`duration_ms=1389842.83`（约 23.2 分钟）。
- 日志：`~/qa/evidence-mgr19-20261119/baseline-suite-serial.tap`；文件清单 `baseline-file-list.txt`；元信息 `baseline-meta.txt`（HEAD、起止时间、exit）。

> 说明：`--test-timeout=180000` 只把可能的挂起转成失败，不改变用例断言；`--test-force-exit` 只解决个别测试文件在 Windows 上句柄未释放导致的进程不退，不影响断言结果。656 个用例全过，包含 `run-offline-lease-sweep`（LEASE_EXPIRED 收口）与新增 token 用例。
> 日志整理：PowerShell 重定向原为 UTF-16，已统一转成 UTF-8（无 BOM）；PostgreSQL `initdb`/`pg_ctl` 把中文用户名以本机代码页字节写出，这类非 UTF-8 字节已替换为 `<非UTF8字节>`，其余原文未改。

### 6.4 首次全量运行为何作废（记录，不作为结论）

- 第一次按目录枚举取文件（69 个），取到了他人 WIP 的 3 个未跟踪测试；其中 `asset-tool-connector-s3.test.mjs` 出现 1 个失败（`S3 Proposal：采纳只创建 Draft…`）。该文件在 HEAD 不存在、属并发 Agent 的 WIP，**不计入本卡回归**。
- 同一轮在 `deliv-session-e2.test.mjs` 处 TAP 输出停滞、进程仍存活（当时另一 Agent 也在跑测试，本机负载高）。为排除干扰，改为 §6.3 的固定清单 + 干净克隆 + `--test-force-exit`。该轮日志已删除，只在本节留痕。
- `deliv-session-e2.test.mjs` **单独运行 8/8 PASS（33s，exit 0）**，不是代码回归。

## 7. 变更清单（未提交）

| 文件 | 类型 | 说明 |
|---|---|---|
| `.tasks/review/EAAGP-003/qa-review-report.md` | 修改（已跟踪） | 修 2 个 U+FFFD + 追加 2026-11-19 更正注 |
| `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` | 修改（已跟踪） | 追加「2026-11-19 遗留项处理记录」 |
| `governance/test/fleet-enrollment-token.test.mjs` | 新增（未跟踪） | 117/119 及相邻 token 分支测试 |
| `.tasks/review/EAAGP-004-v2/qa/residual-closeout-2026-11-19.md` | 新增（未跟踪） | 本报告 |
| `.tasks/review/EAAGP-004-v2/qa/evidence-mgr19-20261119/*` | 新增（未跟踪） | 日志证据 |

- **X5 已入库清单（`fe4f5f2`，供 lead 核对，不需再次提交）**：`EAAGP-001/qa-review-report.md`、`EAAGP-002/qa-review-report.md`、`EAAGP-003/qa-review-report.md`、`EAAGP-002/task-order.md`、`EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md`。
- 提交仍按 D-16，由 li 逐批授权；本卡**未 add／commit／push**。

## 8. NOT RUN

- 未 add／commit／push。
- 未重跑 cross-domain 联合评审、`manager-design-acceptance-check.py`（会写结果文件，且现状必 FAIL，见 residual 报告 §1.5）。
- 未做真实多节点、真实 DSH、企业 CA、mTLS 实测、浏览器验收。
- T4-CGATE 的并入／应用（需 li 授权改共享权威）——NOT DO。
- X6 的授权定性（补记或撤回）——NOT DO，待 li。
- `EAAGP-002/task-order.md:133` 的更正（他方正文）——NOT DO。
- LEASE_EXPIRED 的 6 项差异修复——NOT DO（本卡只核对与登记）。
- 未在收尾时的新 HEAD（`cb08512` 及并发 Agent 的未提交改动）上复跑全量；§6.3 的结论只覆盖 HEAD `2e541fd`。
- 未触碰并发 Agent 的 WIP 文件与其测试（含 `offline-lease-v2.test.mjs`）。

## 9. 与其他并发工作的关系

- 本卡执行期间，工作区有另一个（或多个）Agent 在 `governance/` 活动，且**一直在变**：
  - HEAD：`b63d73d`（本卡启动）→ `2e541fd`（本卡基线克隆所用）→ 收尾时 `cb08512`；
  - `governance/src/`：收尾时 8 个未提交改动（`assets/identity.ts`、`index.ts`、`pdp.ts`、`pep.ts`、`route-security.ts`、`asset-production.ts`、`v1.ts`、`db/migrations.mjs`）；
  - `governance/test/`：收尾时 14 个未跟踪的他人 WIP 测试（`action-execution`、`asset-*-s3…s8`、`decision-cache`、`offline-lease-v2`、`s3-*`、`s6-*`、`s7-*` 等）。
- 本卡未触碰上述任何文件，也未修改 `governance/src/`；只新增 `governance/test/fleet-enrollment-token.test.mjs`。
- 因此 §6.1／§6.3 的验证在 **HEAD `2e541fd` 的干净克隆**中执行，使用「已跟踪 66 个 + 本卡新增 1 个」的固定清单，保证结论可复现，不把他人 WIP 的通过／失败计入。
- **局限**：克隆不含并发 Agent 的未提交改动；本卡结论只对 HEAD `2e541fd` 成立，不代表 `cb08512` 或后续 HEAD。若后续要在新 HEAD 上复验，用同一命令在同一位置重跑即可。
- 局限：克隆不含并发 Agent 的未提交源码改动；本卡结论只对 HEAD `2e541fd` 成立。
