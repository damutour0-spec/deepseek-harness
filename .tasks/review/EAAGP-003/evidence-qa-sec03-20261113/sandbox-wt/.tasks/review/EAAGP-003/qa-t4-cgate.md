# T4-CGATE 独立 QA 报告（TC-D3-QA-01：C-01～C-07 跨域门禁增量扩展）

- 角色：QA Agent（独立复验；只读，未修改任何被验文件）
- 依据：`.tasks/approved/T4-CGATE/task-order.md`（AC-1～AC-4，:45-52）；`.tasks/review/EAAGP-003/t4-cgate-delivery-report.md`（下称「交付报告」）；`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md` §1.3（:57-71）与 §3 TC-D3-QA-01（:121-126）
- 时间：2026-11-13 15:44–15:50（Asia/Shanghai，UTC+8）；回归数字与 EAAGP-101 QA 同一轮（15:17–15:44）
- 运行环境：Windows（DESKTOP-FM5A8SQ）；Python 3.15.1；node `C:\Program Files\nodejs\node.exe` v24.19.0
- 代码基线：`feat/eaagp001-ontology-skill` @ `d036658ece15ed2d89fda11900c4d40ba1b9a189`；0 staged
- 证据目录：`.tmp/qa-d3-2026-11-13/`（git 忽略）；机读检查在只读副本 `.tmp/qa-d3-2026-11-13/cgate-copy/` 上运行（见 §2 说明）
- 未 commit、未 push；本报告为新建文件

> 只记录实际执行的结果；未执行项标 `NOT RUN`。

---

## 0. 工作树定位

- `git worktree list`：主工作树 `E:/work/deepseek harness`（`d036658`，`feat/eaagp001-ontology-skill`）；另有 `.tmp/worktrees/EAAGP-001/002/003`，都在 `22c4d79`。
- `.tmp/worktrees/EAAGP-003` 在分支 `docs/EAAGP-003-security-audit-gap-design`（38 条 status），**里面没有** `t4-cgate-delivery-report.md`，不是 T4-CGATE 的工作树。
- T4-CGATE 的改动在**主工作树**的 `.tasks/review/EAAGP-003/`、`.tasks/review/validation/`、`.tasks/review/cross-domain-joint-review-check.py`，与交付报告 :6、:118 一致。`b65b784..HEAD` 之间没有提交触及这些路径，所以 `git diff` 基线就是交付报告写的 `b65b784` 状态。

---

## 1. 总体结论

**有条件 PASS —— AC-1～AC-4 全部独立复核通过，改动范围确实是 11 个已跟踪文件 + 3 个新文件；但提交（D-16 批 1）前须满足 §5 的条件。**

| # | 验收项 | 判定 | 结论 |
|---|---|---|---|
| 1 | 改动范围 = 11 跟踪 + 3 新 | **PASS** | 11 个手写文件 `git diff --numstat` 合计 **+323／−38**，与交付报告 :118 一致；3 个新文件存在；另有 8 个机读检查自动重写的文件（交付报告 :120 已说明） |
| 2 | AC-1 新 Action 登记 + 旧名映射 | **PASS** | 171 Action（+36 `mkt.*`、+3 `dsh.*`），无重复、无冲突；v1 132 条全部保留，别名未丢；4 条退役映射必填齐全 |
| 3 | AC-2 schema v2 向后兼容 | **PASS** | Principal／Decision／ApprovalRequest／IdempotencyRecord／AuditEvent 必填集合**零变化**；HEAD 版 v1 注册表能通过新 schema |
| 4 | AC-3 撤权参数含运行中会话／DSH 资源 | **PASS（有口径冲突）** | 参数表在 `human-decision-checklist.md:73-84`；其中 SP 分级与终止状态与后来的 H-12／一期口径冲突（§3.3） |
| 5 | AC-4 机读检查 PASS | **PASS** | 三条机读检查独立复跑全部 PASS（§2） |
| 6 | MKT 向量独立复算 | **PASS** | 8 个带 `requestHash` 的向量 0 mismatch；与共享 8 个 `IDEM-*` ID 零重叠；5 条路由模板 Action 全部已注册 |
| 7 | C-07 顺序提案图校验 | **PASS** | 19＋7 wave 无 ID 冲突、无悬空依赖、无环；W14M 修正后依赖全部 V*；共享顺序文件未改 |
| 8 | 回归：governance tsc／测试，node-agent | **PASS** | tsc exit 0；governance **124/124**（开工快照）；node-agent **51/51**。T4-CGATE 是纯设计层改动，不触及代码（§4） |

---

## 2. 必做命令

**只读副本说明：** 三条机读脚本会写回被跟踪文件（`cross-domain-joint-review-check.py:331`、`run_validation.py:190,211`、`manager-design-acceptance-check.py:204`）。为了不改仓库，QA 把 `.tasks/`、`docs/`、根目录 `*.md`，以及 MGR-SEC-08 链接检查用到的源文件（`governance/src/**`、`governance/db/schema.sql`、`bundles/permission-pep/index.js`、`mcp-connectors/warehouse/server.py`、`node-agent/transport.mjs`）复制到 `.tmp/qa-d3-2026-11-13/cgate-copy/` 再跑。第一次只复制 `.tasks`／`docs` 时 MGR-SEC-08 报了 29 条断链，补齐源文件后为 0，可见断链只是副本不完整造成的。

| # | 命令（在副本根执行） | 结果 |
|---|---|---|
| 1 | `python .tasks/review/cross-domain-joint-review-check.py` | `overall=DESIGN_ALIGNED open=0 designAligned=7`；C-01～C-07 全 PASS；exit 0 |
| 2 | `python .tasks/review/validation/run_validation.py --domain all` | `EAAGP-001: schema=4/4 scenarios=14/14 PASS`；`EAAGP-002: 4/4 · 13/13 PASS`；`EAAGP-003: 4/4 · 22/22 PASS`（含 SEC-19「171 个 Action」、SEC-22）；exit 0 |
| 3 | `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | `overall=PASS P1=0 P2=0`；MGR-SEC-08 `checkedLinks=225, broken=[]`；exit 0 |
| 4 | 注册表／schema 独立探针 `.tmp/qa-d3-2026-11-13/qa-cgate-probe.py`（用项目自带 `run_validation.validate`） | 见 §3.1、§3.4、§3.5 |
| 5 | 向量复算 `.tmp/qa-d3-2026-11-13/qa-vec-probe.py`（`validation/common.py::digest`） | 见 §3.4 |
| 6 | schema 兼容探针 `.tmp/qa-d3-2026-11-13/qa-schema-probe.py`（对比 `git show HEAD:` 版本） | 见 §3.2 |
| 7 | `git diff --numstat`（11 个手写文件） | 76/5、21/4、23/0、1/0、76/11、65/6、22/2、33/5、3/2、1/1、2/2 → **+323／−38** |

---

## 3. 逐项核对交付报告的声称

### 3.1 C-01／AC-1 —— PASS

- `action-registry.json`：`schemaVersion=action-registry-v2`、`aliasVersion=aliases-v2`、`registryId=eaagp-action-registry-2026-11-06`（未变）、`status=proposed`。✔ 交付报告 :17
- 171 Action；域分布 `ast44／rbr35／sec23／mkt42／dsh3／fleet8／run9／kcx7`；`dup_canonical=[]`、`dup_alias=[]`、`alias_canon_collision=[]`、`bad_canonical=[]`；schema 校验 `NONE`。✔ :81
- 对比 HEAD：v1 132 条**无删除**，新增 39 条（mkt 36、dsh 3），v1 别名全部保留。✔ :17、:25
- `retirements` 4 条（`market-install`、`mkt.install.execute/request/approve`），`$defs.retirement.required=[kind,replacedBy,adr,scope]` 全部满足；`mkt.install.*` 三条 `status=deprecated`。✔ :18、:23
- `dsh` 已加入 `sec_scenarios.py` L22 和 `cross-domain-joint-review-check.py` L57（各 1 行改动，在授权范围内，任务单 :41）。✔ :20-21

### 3.2 C-02／AC-2（及 C-03）—— PASS

- 必填集合 HEAD 对比当前：principal 12→12、decision 12→12、approvalRequest 24→24、idempotencyRecord 16→16、auditEvent 25→25，**无新增、无删除**。✔ :36、:43
- 新增的只有可选字段：principal `subjectRef／orgPositionIds／resourceDigest`；decision `decisionType／subjectKind／subjectId／action／reasonCodes`。✔ :31-32
- `principal.kind` 6 值（+`org-position`、`dsh-resource`），`schemaVersion enum[principal-v1, principal-v2]`。✔ :31
- `approvalRequest.kind` 7 值（+3 个 market kind，`market-install` 保留），`schemaVersion enum[approval-v1, approval-v2]`；3 个 `approvalPayload*` `$defs` 存在。✔ :40-41
- v1 实例仍能通过：HEAD 版 v1 注册表（132 条，`action-registry-v1`）用新 schema 校验 `NONE`；EAAGP-001 参考模型 14/14。✔ :36

### 3.3 C-04／AC-3 —— PASS（有口径冲突，转条件）

- `human-decision-checklist.md:70`（H-SEC-02 政策改为 M-07 口径）、`:73-84`（「C-04 落地」参数表：在线 ≤5s `:79`、离线 fail-closed `:80`、高风险 ≤45s `:81`、SP 分级 `:82`、`terminationGraceMs` 10000ms `:83`）。参数齐全。✔ :47
- **冲突（审核 :61-63 已指出，QA 复核属实）：**
  - `:82` SP 分级 `SP0≤1s／SP1≤30s／SP2≤5s＋executor／SP3`，与 H-12 的 DSH 映射（SP1 停止标志 → SP2 shutdown＋10 s → SP3 taskkill）语义不一致。此行是 T4-CGATE 新增。
  - `:80`、`:81`、`:83` 使用 `OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL`，与一期「SP3 后沿用 `CANCELLED`」不一致。这几行是 T4-CGATE 新增。
  - `:173`「可暂停运行发送 pause／cancel」：pause 这一句在 HEAD 就有（原 `:153`），T4-CGATE 只在句末追加了 C-04 交叉引用；`permission-matrix.md:238` 同样写了 pause。与 H-12／TC-RUN-04（`/pause` 返回 409）冲突。
  - 这些决策晚于 T4-CGATE 交付（交付报告 11-12 10:35），属上游决策变化，不算交付错误；但提交前必须有对齐注（TC-D3-SEC-01）。

### 3.4 C-05 MKT 幂等向量 —— PASS

- `idempotency-vector-mkt-draft.json`：`status=PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY`，9 个向量 `MKT-IDEM-01～09`，`uniqueKey` 六段。✔ :53
- 复算：带 `expected.requestHash` 的 8 个向量 **0 mismatch**；`setFields` 声明的数组都已排序。`MKT-IDEM-09-LEGACY-INSTALL-KEY-QUARANTINE` 是 legacy 隔离向量，没有 `request`／`requestHash`（字段为 `legacy`／`expected.outcome`…）。交付报告 :53「全部实算」、:82「9 向量 hash_mismatches=[]」的准确说法应是「8 个可算向量」（P3 措辞）。
- 与共享 `validation/cross-domain-idempotency-vectors.json` 8 个向量 ID 零重叠；共享文件未改（git status 为空）。✔ :54
- `routeTemplates` 5 条，Action 全部在注册表里。✔ :54

### 3.5 C-07 顺序提案 —— PASS

- `migration-sequence-extension-proposal.json`：`status=PROPOSED_SEC_EXTENSION_NOT_APPLIED`；7 个 wave `V01S…V07S`。
- 图校验：基线 19 wave、提案 7 wave，ID 冲突 0、悬空依赖 0、环 0；`V02K.dependsOn=[V01S, W02C]`；W14M 修正后依赖覆盖全部 V*。✔ :65-66、:83
- 共享 `cross-domain-implementation-sequence.json` 未改（git status 为空），仍是 19 wave、`globalBlockers=[]`、`status=DESIGN_ALIGNED_NOT_IMPLEMENTATION_AUTHORIZATION`。✔ :67

### 3.6 C-06 —— PASS（只做文档核对）

- `data-structures.md` §3.3 的消费方校验说明存在（该文件 +65／−6）；C-06 exit gate 在机读检查 1 中 PASS。字段逐一对账 `NOT RUN`（交付报告 :101 已声明为设计目标）。

### 3.7 范围与边界

- 11 个手写文件：`EAAGP-003/{action-registry.json, action-registry.schema.json, adr-contract-drafts.md, architecture-design-package.md, data-contracts.schema.json, data-structures.md, human-decision-checklist.md, permission-matrix.md, verification-guide.md}`、`validation/sec_scenarios.py`、`cross-domain-joint-review-check.py`。mtime 都是 2026-11-12 09:35–10:01，此后没有被其他会话改过。
- 3 个新文件：`idempotency-vector-mkt-draft.json`、`migration-sequence-extension-proposal.json`、`t4-cgate-delivery-report.md`。
- 8 个自动重写的文件（`EAAGP-001/002/003 scenario-validation-report.md`、`EAAGP-003/manager-design-acceptance-results.json`、`cross-domain-joint-review-results.json`、`validation/results/EAAGP-00{1,2,3}.json`），差异是时间戳和结果刷新，与交付报告 :120 一致。
- 未触碰生产代码、Migration、`bundles/permission-pep/*`、`docs/architecture/*`（任务单 :39）：11＋3 文件以外，T4-CGATE 没有其他归属改动。

---

## 4. 回归（同一工作树）

T4-CGATE 只改 `.tasks/**` 设计文件，没有 TS 源码或测试可跑。按要求在同一工作树（主工作树）跑代码回归，作为「没有误伤代码」的旁证：
- governance `tsc --noEmit`：exit 0（基线 0）。
- governance `node --import tsx --test test/*.test.mjs`：开工快照 **124/124**（21 个测试文件，比基线 118 多出的是其他会话未跟踪的测试文件）；后续复跑受其他会话并发写入和端口占用影响，详见 `.tasks/approved/EAAGP-101-STUDIO-IMPL/qa-review-report.md` §2。
- node-agent：**51/51**（基线 51/51）。
- 对工作区的影响：机读检查只在 `.tmp` 副本上运行，仓库 tracked 文件零改动。

---

## 5. 条件（提交 D-16 批 1 之前）

1. **口径对齐注（TC-D3-SEC-01）：** 在 `human-decision-checklist.md`（:80-83、:173）、`permission-matrix.md:238` 等处追加对齐注：TaskRun 不支持暂停（409）、SP1/SP2/SP3 按 H-12 映射、一期终止状态沿用 `CANCELLED`。可以随批 1 提交，也可以由 Human 明确接受「先提交、后追加」。
2. **提交完整性：** 批 1 必须同时包含 11＋3 个文件、8 个自动重写的结果文件，以及**未跟踪**的 `.tasks/approved/T4-CGATE/`（`git ls-files .tasks/approved/T4-CGATE` 为 0）；提交说明写明 `NOT RUN:`（交付报告 :97-103）。
3. **台账（TC-D3-MGR-01）：** `T4-CGATE/task-order.md:7` 仍是 `READY`，`:27-34` checklist 全未勾，§8 没有 11-12 交付行和本 QA 行。

**不阻塞本 QA、但需跟踪：**
- `dsh` 跨域残留：`EAAGP-002/data-contracts.schema.json:1831` 的 pattern 和 `validation/ast_scenarios.py:13` 的 `CANONICAL_PATTERN` 仍缺 `dsh`（TC-D3-AST-01）。
- Manager 集成两件：冻结 MKT 向量、应用 C-07 提案（交付报告 :91-92；TC-D3-MGR-02，依赖本 QA PASS）。
- 三个新审批 kind 的反例未写成可执行场景：`sec_scenarios.py` 对 `market-listing-review|market-agent-grant|market-automation-subscribe` 匹配 0 次（交付报告 :102 已声明 NOT RUN）。
- P3：交付报告 :53／:82「9 向量全部实算」应为 8 个可算向量（§3.4）。
- SEC-ADR-10～14 与平台 ADR-10～14 同名（交付报告 :94；TC-D3-SEC-04）。

## 6. NOT RUN

- MKT／DSH 向量接入 `IdempotencyStore` 参考模型执行；C-04 时限实测；C-06 字段逐一对账（交付报告 :100-101）。
- 三个新审批 kind 的反例场景（STALE、自审 409、payload 缺侧拒绝）。
- 生产代码、HTTP 路由、Migration 层的任何运行时验证（本任务范围外）。
- Security Specialist 评审、Human 目标设计验收。
