# M1 Joint Gate 准备与结论（GAPA-R1-05）

日期：2026-12-11。集成验证基线 commit：`8c6eac4cf89e920d83a81682480b3ce223364823`（PR #47 已合并）。主线默认分支 `feat/eaagp001-ontology-skill` 的当前 HEAD 是 `6f888a2`（PR #55 的 U-11 隔离 PG 修复已合并）；该主线移动不改变本文件的 M1 BLOCKED 结论。
性质：M1 联合门的证据准备与逐项核对，**不是**由本任务单方关闭 M1，也不启动 M2 或改变生产准入。
记录 ID：`GAPA-R1-05-M1-GATE-2026-12-11`。
独立 QA（Kimi，非本 PR 作者）对 PR #48 `f9b2881` 的证据质量判定 **CONDITIONAL PASS**，报告已原样归档为 [`qa-independent-witness-report.md`](./qa-independent-witness-report.md)，独立复跑证据在 `evidence/qa-independent-run/`。本修订只关闭其 §8 四项证据/脚本条件，不改变 M1 BLOCKED 结论，也不把缺陷写成已修复。

## 结论

**M1 = BLOCKED。**

本任务补齐了 R1-05 的真实集成证据，并把 ACX-B-M1.SEQUENCE / VERIFY 可复核的材料整理出来；但强制清单仍有未关闭项（§6），且 PR #51、#52、#53 尚未合并，联合门未完成。因此 M1 不能标成 **Security Foundation Passed**，生产仍是 **NOT ADMITTED**。本结论不因为本任务 245/250 检查通过、主线回归 1786 项通过、或 PR #54/#55 已合并，而把 M1 记成 PASS，也不把 R1-03 首批、R1-04 切片或 U-11 修复自动等同 M1。

## 0. 当前事实（2026-12-11 状态修订）

本节只记录主线与相关 PR 的当前事实。它不改写后面的 LAB 数字，也不把已合并的局部实现写成 M1 通过。**M1 仍为 BLOCKED**，等待 PR #51、#52、#53 合并以及联合门。

| 项 | 事实 | 本记录怎么用 |
| --- | --- | --- |
| 主线默认分支 | `feat/eaagp001-ontology-skill`，HEAD `6f888a2` | PR #55（U-11 隔离 PG 修复）已合并进主线 |
| 主线 `Run complete regression` | **通过**，1786 项 | 发生在 PR #55 合并之后。同一次运行的证据上传因网络 `ECONNRESET` 失败，属基建，不是测试失败，也不是 M1 通过 |
| PR #54 | `cfdc854`，mcp-server fail-closed 守卫，已合并 | 局部实现，不单独构成 M1 通过 |
| 此前 7 项 governance 失败 | 已由 PR #43 关闭 | 不再作为待修项，本记录不重开、不再修 |
| PR #51 / #52 / #53 | 已从 `feat` 更新；CI 在 self-hosted runner 排队；QA 进行中；尚未合并 | M1 继续等待这三张合并以及联合门。排队不是通过 |
| U-11 | 五个 `DATABASE_URL` 失败 | 已由 PR #55 修复并验证。该修复不是 M1 通过 |
| AC7-08 / AC7-09、AC8 生产部分 | **NOT RUN** | 不记为通过 |
| 证书轮换 | 计划 2026-12-12 14:00–15:30 | 本修订不执行，不与该窗口叠加 |
| 生产准入 | **NOT ADMITTED** | 技术通过（含主线回归 1786 项通过）不等于准入 |

历史边界（本修订不改写）：

- 集成验证仍相对产品基线 `8c6eac4`、验证 HEAD `f9b2881`。250 = 245 PASS / 1 FAIL / 4 NOT RUN 保持不变。§6.1–§6.5 未由本修订关闭。
- PR #48 早期 regression（steps=0、账户付款/额度）仍是 **NOT RUN**，与主线后来的 1786 项通过是两件事。
- 独立 QA 报告仍是对 `f9b2881` 的原样归档，本修订不改那份报告，也不改 LAB JSON 证据。

## 1. 强制清单逐项

| 强制项 | 类 | 仓库当前事实 | 本次证据 | 门状态 |
| --- | --- | --- | --- | --- |
| GAPA-R1-01 | A / IMPLEMENTATION | PR #42 已合并；交付记录自述**部分完成**：已接子资源租户/AssetPermission 边界，但 ReleaseManifest、版本生命周期迁移没有已注册 Action / 未接 PDP | 本任务在已接入路径上实测同租户允许与跨租户 404；asset detail 的 decisionId 泄漏是新增发现 | **未 DONE**（范围未闭合） |
| GAPA-R1-02 | A / IMPLEMENTATION | PR #42 已合并；ShareGrant 只读版本，写不继承 | S3：精确版本读 200、写 404、写动作 422、撤销后 404 | DONE（按已合并范围） |
| GAPA-R1-03 | B / IMPLEMENTATION | PR #46 已合并；六模块写门、Studio 读写、owner 收紧；交付记录明确披露 legacy connector / modeling 既有风险未修 | S4：六模块 VIEW/EDIT/跨租户/PDP 503/Decision+审计 | DONE（按已合并范围），但 §6 风险仍在 |
| GAPA-R1-04 | B / IMPLEMENTATION | PR #47 已合并；SEC 审批消费后才写受控投影/发布事实；v66 迁移 | S6：101/101 通过，含成功、重放、再批准周期与全部负向 | DONE（按已合并范围） |
| GAPA-R1-05 | A / VERIFICATION | 本任务 | S1–S7 联合证据；见 `delivery.md` | **未 DONE**：1 项要求的“不泄露 decisionId”失败，且跨租户/不存在 404 的字段差异构成存在性侧信道 |
| ACX-B-M1.SEQUENCE | INTEGRATION | 无独立 TASK 记录；仓库只有路线图/任务映射 | 本文件 §2 记录实际顺序与重叠文件避让 | 证据就绪，**未独立验收** |
| ACX-B-M1.VERIFY | VERIFICATION | 无独立 TASK 记录 | 本文件 §3 汇总允许/拒绝 Decision 与 PDP 不可达 | 证据就绪，**未独立验收** |
| GAPC-P0-05.SHAPE | DECISION | M0 已接受记录形状（Decision 输入含 grant 标识/撤权 epoch）；`.IMPL` 仍属 M3 | 只读核对，未改 `pdp.ts` | DONE（形状层面） |
| B 线门（§7 串行/重叠文件） | INTEGRATION | #42→#46→#47 串行合并；本次核对未触碰受保护文件 | §2 | 对这三张 PR 满足；B-1 新 24h 观测仍 NOT RUN |
| 六类资产 / Release 四段（M2） | — | 未在本门范围 | 不评估 | 不因本记录通过 |

## 2. ACX-B-M1.SEQUENCE：实际单写者顺序与重叠文件避让

实测 git 历史（`evidence/m1-inputs.json`）：

| 顺序 | PR | merge commit | 主题 | 变更文件数 | 触碰受保护文件 |
| ---: | ---: | --- | --- | ---: | --- |
| 1 | #42 | `c367105` | m1-a-tenant-isolation | 15 | 无 |
| 2 | #46 | `355ba0c` | r1-03-action-pdp | 18 | 无 |
| 3 | #47 | `8c6eac4` | r1-04-sec-consumption | 7 | 无 |

核对：
- `git merge-base --is-ancestor 355ba0c 8c6eac4` 为真，`c367105` 也是 `8c6eac4` 的祖先；#46 合入后 #47 才合入，二者没有并行写同一文件。
- #42 与 #46 的声明重叠文件是 `asset-production.ts`、`assets/subresource-boundary.ts`、`studio-helpers.ts`、`domain-studios.ts`、`v1.ts`；#46 在 #42 合入后串行修改；#47 只在 `v1.ts` 与二者重叠，且发生在 #46 之后。
- 受保护文件 `governance/src/pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`delivery/session-api.ts`、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs` 在三张 merge 的 diff 中均未出现。
- RS-4/RS-5 重叠文件未在本任务触碰。B-1 新 24h 观测窗口不在本任务，仍是 NOT RUN。

## 3. ACX-B-M1.VERIFY：允许/拒绝 Decision 与 PDP 不可达

同一次 `m1-full-run`、同一 commit、同一环境、同一身份集、同一策略快照。

- Decision 计数（修订口径）：**单次 `m1-full-run` 增量 = 152 条 = 92 PERMIT / 60 DENY**。其中资产子资源强制路径（`environment.enforced=true`）**92 PERMIT / 2 DENY**；全局路由 PEP shadow（`enforced=false`）**58 DENY**，含 `sec` / `mkt-grant-approver` 审批路径的 `PDP_STRICTER`（`sec.approval.request` 12、`sec.approval.decide` 42、`sec.approval.withdraw` 1、`kcx.*` 3，本次为 `kcx.source.manage`）。先前 `347 PERMIT / 241 DENY`（588）是复用 LAB 库的**全表累计**，含本次运行前 436 条历史，不是本次新增；`s8-evidence-index.json` 现同时给出 `runStartedAt`、`runScopedDecisions`、`fullTableDecisions`、`enforcedBreakdown`、`shadowDenyByAction`，报告只把 run-scoped 当本次增量。
- 允许样本：`ast.draft.create/update/read`、`ast.version.freeze/publish/deprecate/approve`、`ast.evaluation.append/read`、`ast.permission.grant`、`ast.share.create/revoke`、`ast.type.register`，均有 PERMIT 且写 `asset_audit_event`。
- 拒绝样本：跨租户 draft/Studio/asset detail、AssetPermission 不足、显式 PDP DENY、未注册 Action、owner 伪造、错误审批绑定、过期/撤销/四眼不足/服务代批。
- Decision 与审计成对：`authorization_decisions.id = asset_audit_event.decision_id` 的有 PERMIT+SUCCEEDED、PERMIT+DENY（AssetPermission 拒绝）、DENY+DENY 三类。
- PDP 不可达范围（修订）：把真实 `policy` 表临时改名后，**已接 PDP 的资产子资源读**（`GET /api/v1/assets/:id/drafts`）与 **Studio 写**（`ast.draft.update`）返回 **503 `AUTHORIZATION_UNAVAILABLE`**，前后 `authorization_decisions` 与业务行计数不变；`GET /api/v1/assets/:id` **未接 PDP**，policy 表缺失时仍返回 **200**，不能写成“asset 读均 503”。现场探针 `evidence/m1-full-run/pdp-down-scope-probe.json` 与独立 QA `evidence/qa-independent-run/gap-probes.json` 的 `p6_pdpDownScope` 一致。
- 未注册 Action：`POST /authz/check {action:"ast.r105.unregistered"}` → 403 `ACTION_NOT_REGISTERED`，不写 Decision。

SEQUENCE/VERIFY 的证据已具备。Kimi 对 PR #48 `f9b2881` 的证据质量已是 **CONDITIONAL PASS**（见 §6.6），但这不是这两张子任务的 Task Completion，也不能代替联合门。M1 仍等待 #51/#52/#53 合并与联合门。

## 4. XREG-01：契约版本/Digest、commit、身份/策略快照与旧证据有效性

| 项 | 值 |
| --- | --- |
| 产品基线 commit（LAB） | `8c6eac4cf89e920d83a81682480b3ce223364823` |
| 验证运行 HEAD | `f9b2881cc0f2dea0e18f442b79a3f928c9b2dd0a`；`8c6eac4..f9b2881` 的产品代码 diff 为空 |
| QA 条件关闭 commit | docs/scripts/evidence-only；其后 PR #48 曾到 `8f5e323`（只并入 self-hosted regression workflow） |
| 主线 HEAD（本状态修订时） | `feat/eaagp001-ontology-skill` @ `6f888a2`（PR #55 已合并）。不把主线 HEAD 换成 LAB 验证基线 |
| 本状态修订 commit | 只改本目录记录文档（HEAD 以 PR #48 为准） |
| 分支 | `damutour0-spec/r1-05-m1-gate` |
| 契约版本 | `asset/1.0`、`release/1.0`、`identity/1.0`、`authorization/1.0`、`approval/1.0`、`runtime/1.0`、`audit/1.0`、`idempotency/1.0` |
| 契约文件 | `docs/architecture/03-cross-domain-contracts.md` |
| 契约 Digest | `sha256:117eeee296a1b63aed42a4d62e4ba91eafd4786ec1de60621e742d13f206031b` |
| 验收基线 | `docs/architecture/01-acceptance-criteria.md` `sha256:3f1fd2cc6470b4fac3f9a2674b68e5c151855d43b1b96d34120d675bb36a5f66` |
| 任务映射 | `.tasks/in-progress/AC-M0-M5-PLAN/task-mapping-and-task-orders.md` `sha256:05892517677744bbc727ea15de2dd16340314f8ce5fe8f6a3addf1dd768e3f49` |
| 策略快照 | 851 行，`policyVersion=pol_14be6d2d3ab58c2e`，`policyDigest=sha256:14be6d2d3ab58c2eb803b30ec79707d3193213a57873894d0a7c2c85832b990b` |
| 身份快照 | tenant-a 9 人 / tenant-b 4 人 + `service:sec`（见 `evidence/m1-inputs.json`） |
| 对象/Digest | 版本 Digest `sha256:9876a18b…e538`；审批/Decision ID 见各场景 JSON |
| 旧证据有效性 | 本 commit 与上述契约 Digest 下的旧 R1-01/R1-03/R1-04 测试 PASS **不自动升级为 M1**；R1-03 首批/R1-04 切片的结论只在其声明范围内有效。契约、Manifest、Approval、Principal 变化时旧证据按 ACX-XREG-02 失效重开。 |

## 5. 场景证据总表

| 场景 | 检查 | 结果 | 证据文件 |
| --- | ---: | --- | --- |
| 1 同租户 VIEW/EDIT/MAINTAIN + PDP vs AssetPermission | 16 | 16 PASS | `s1-same-tenant.json` |
| 2 跨租户无泄露/无副作用 | 31 | 30 PASS / **1 FAIL** | `s2-cross-tenant.json`：404 的 `code`/`message` 同形，但跨租户多 `decisionId`、不存在没有（存在性侧信道） |
| 3 ShareGrant 精确读、不继承写 | 11 | 11 PASS | `s3-share-grant.json` |
| 4 六模块 Studio 读/校验/测试/写门 | 71 | 67 PASS / 4 NOT RUN | `s4-six-studio.json` |
| 5 owner 伪造/未注册/DENY/PDP down | 10 | 10 PASS | `s5-fail-closed.json` |
| 6 SEC 审批与受控发布 + 负向 | 101 | 101 PASS | `s6-sec-approval.json` |
| 7 负向副作用账本 | 5 | 5 PASS | `s7-negative-side-effects.json` |
| 8 证据索引 | 5 | 5 PASS | `s8-evidence-index.json`：单次增量 152=92/60（enforced 92/2；shadow 58） |
| **合计** | **250** | **245 PASS / 1 FAIL / 4 NOT RUN** | `run-summary.json` |

负向副作用账本（S7）实测增量全 0：`package_release`、`market_grant`、`runtime_assignments`、`task_run`、`asset_drafts`、`asset_version`、`asset_evaluation_runs`、`connector`、`share_grant`、`approval_decisions`、`asset_permission`、`asset_lifecycle_event`、`outbox_events`。拒绝审计（`authz_log`/`asset_audit_event`）可以存在。

## 6. 未关闭项与 M1 阻断判断

以下各项**不隐瞒、不自行缩小 M1 范围**。

### 6.1 R1-05 的 cross-tenant asset detail 404：decisionId 存在性侧信道（阻断）

`GET /api/v1/assets/:id` 对跨租户真实存在的资产返回 404，正文 `error` 含 4 个键（`code`/`message`/`requestId`/`decisionId`）；对不存在的资产返回同样 `code`/`message`，但 `error` 只有 3 个键（无 `decisionId`）。`code`/`message` 虽相同，**字段有无不同**，客户端可用 `error.decisionId` 是否存在区分“他租户真实存在的 ID”与“不存在 ID”。这是可利用的**存在性侧信道（existence oracle）**，不是单纯排障字段，也不能再写“不泄露存在性”；同时违反 R1-05“不泄露 decisionId”的书面要求。故 R1-05 的对应检查 FAIL。修复建议：客户端 404 投影移除 `decisionId`（服务端 `asset_audit_event` 保留供对账），补“跨租户与不存在 404 除 `requestId` 外逐字段一致且不含 `decisionId`/`dec_`”的回归断言。**M1 阻断项**；是否接受该侧信道由 Owner 书面裁定，本记录不代签。

证据：`evidence/m1-full-run/s2-cross-tenant.json` 的 `GET asset: 404 must not expose decisionId (cross vs nonexistent)`（`existenceSideChannel=true`）；`evidence/qa-independent-run/gap-probes.json` 的 `p1_assetDetail404`（`decisionIdPresenceDiffers=true`）。

### 6.2 item 41：legacy connector 与 modeling/sessions（阻断）

- `governance/src/connector-studio.ts` 的 `POST /api/v1/connectors` 在**没有 `draftId`** 时没有 `loadDraft`/`authorizeSubresource`，`tenantId` 直接取 body（缺省 `default`）。这是真实的无 Decision 写路径；R1-03 只封堵了它对草稿绑定行的同名覆盖，没有为 legacy 行建立认证/租户/PDP。
- `governance/src/domain-studios.ts` 的 `/api/v1/modeling/sessions*`（含 `generate`、`validate`、`materialize`）没有授权门；`materialize` 可创建 `asset_definition` / `asset_drafts`。
- 这两条都在 R1-01 的“非授权路径在 API/PEP 失败关闭”范围内，也落在 M1 “未注册的受保护 Action 失败关闭/允许与拒绝都有 Decision”的退出条件上。**M1 阻断项**。修复需另开 SEC 任务。

### 6.3 ReleaseManifest / lifecycle 动作路线未接已注册 Action（阻断）

- Action Registry 里存在 `rbr.release.*`、`rbr.release-approval.*`、`rbr.release-workflow.*` 等动作，但**没有** ReleaseManifest 签发/读取/校验的 canonical Action；本仓也没有 `release.manifest.*` / `asset.lifecycle.*` 一类动作。
- 实际路由 `POST/GET /api/v1/releases/:releaseId/release-manifests`、`GET /api/v1/release-manifests/:id`、`POST /api/v1/release-manifests/:id/verify` 只调用 `requireReleaseManagementAccess`；`POST /api/v1/asset-versions/:versionId/lifecycle` 只调用 `requireAssetPermission`。两者都是 fail-closed 的既有守卫，但**不产生本波次的 PDP Decision + 允许/拒绝审计配对**，也没有使用已注册的 `rbr.release.*` 动作。
- R1-01 交付记录已把“ReleaseManifest 签发/读取/校验、版本生命周期迁移”列为未闭合；本次复核维持该结论。**M1 阻断项**，也使 ACX-B-M1.VERIFY 无法宣称“相关受保护路径都允许/拒绝都有 Decision”。

### 6.4 `package_release` 独立 approve 未消费 SEC 审批（阻断/需 Owner 明确）

`POST /api/v1/package-releases/:id/approve`（`v1.ts`）只要求 `req.auth.userId`，随后校验评估、签名、写 `APPROVED` 与 `releases.approved` outbox；**没有**消费 R1-04 的 SEC 审批，也没有该动作的 PDP Decision/租户边界。它与 R1-04 的“受控发布先消费审批”不是同一条路径。需要单独任务接入，或在 M1 范围里由 Owner 明确排除；本记录不自行缩小。**M1 阻断项**。

### 6.5 `requiresApproval=false` 类型边界（披露）

v53/v58 种子的 `ontology/tool/knowledge/skill/context/mcp-server` 类型 `lifecycle_policy.requiresApproval=false`。R1-04 只在这些类型显式要求审批时才消费；默认发布路径仍是既有无 SEC 审批行为。本次用管理员真实注册的 `requiresApproval=true` 类型验证了受控发布，但**不能**据此宣称所有类型都已受控。是否阻塞 M1 取决于 M1 是否要求“全类型受控发布”；本记录判定为**未关闭的边界**，至少要在 M2（Release 四段/类型矩阵）前明确。

### 6.6 独立验收与 CI

- `ACX-B-M1.SEQUENCE`、`ACX-B-M1.VERIFY` 只有本任务提供的证据，没有独立 Task Completion / 独立 QA 签署；Kimi 已对 PR #48 `f9b2881` 的证据质量给出 **CONDITIONAL PASS**，QD 报告原样归档在 [`qa-independent-witness-report.md`](./qa-independent-witness-report.md)，独立复跑证据在 `evidence/qa-independent-run/`。其 §8 四项条件已在本修订关闭（§6.1 侧信道表述、Decision 计数口径、PDP down 范围、`start-lab.ps1` 脱敏与 withdraw 开关）；形式签署与剩余路径闭环仍需 Manager/Owner。
- GitHub regression（PR #48 早期提交，历史）：push `48707318168`（job `149721666346`）、pull_request `48707349092`（job `149721771221`）以及 HEAD `f9b2881` 的 `48707472144`（job `149722190435`）、`48707478270`（job `149722209165`）均为 steps=0、runner 空，2 秒 failure，注解为账户付款/额度；单列为 **NOT RUN**，不写成代码失败或通过。
- 主线回归（PR #55 合并后，`feat/eaagp001-ontology-skill` @ `6f888a2`）：`Run complete regression` **通过**（1786 项）。同一次运行的证据上传因网络 `ECONNRESET` 失败，记为基建，不记为测试失败，也不记为 M1 通过。
- PR #51、#52、#53 已从 `feat` 更新，CI 在 self-hosted runner **排队**（排队不是通过），QA 进行中，尚未合并。M1 继续等待这三张合并与联合门。PR #54（`cfdc854`，mcp-server fail-closed 守卫）与 PR #55 已合并，仍是局部实现。此前 7 项 governance 失败已由 PR #43 关闭，不再重开、不再修。U-11 的五个 `DATABASE_URL` 失败已由 PR #55 修复并验证。
- B-1 新 24h 观测、真实 QMS/ERP、生产部署：不在本任务。AC7-08、AC7-09 与 AC8 生产部分为 **NOT RUN**。证书轮换计划于 2026-12-12 14:00–15:30，本记录不执行、不与该窗口叠加。生产准入保持 **NOT ADMITTED**。

## 7. 门判定

| 门 | 判定 | 依据 |
| --- | --- | --- |
| M1 Security Foundation Passed | **BLOCKED** | 等待 PR #51/#52/#53 合并与联合门；§6.1–§6.4 未关闭；§6.5 边界未决；SEQUENCE/VERIFY 未独立验收。主线回归通过与 #54/#55 合并不等于 M1 通过 |
| M2–M5 | 不评估 | 本任务不授权、不启动 |
| 生产准入 | **NOT ADMITTED** | 技术通过不等于准入；AC7-08/09 与 AC8 生产部分 NOT RUN；本记录不是生产验收 |

若 Owner 决定不按 QA 建议移除 §6.1 的 `decisionId`，必须书面同时接受“R1-05 不泄露 decisionId 要求被偏离”和“跨租户/不存在 404 字段差异构成存在性侧信道”；若把 §6.4 的 `package_release` 独立 approve 排除出 M1，也需正式范围裁定。即使接受 §6.1/§6.4，仍需先关闭 §6.2/§6.3 才可能把 M1 记为 PASS。本任务不自签这个接受。

## 8. 边界

本文件只新增验证脚本、证据和报告；未改产品代码、B 线重叠文件、生产配置/数据库/Secret、`AUTHZ_PEP_MODE`、item 41 实现。所有运行证据使用同一 commit、同一套环境、同一组身份和同一份策略；临时 LAB/夹具不写成 S4 或生产验收。QA 报告与 `gap-probes`/`run-summary`/场景 JSON 已按原样归档；QA 的 WSL 原始日志未入库，报告中只引用可复核的 JSON 摘要，不提交 JWT Secret、私钥、口令或连接凭据。2026-12-11 的状态修订只改本目录的门记录与交付记录，不改产品代码、workflow、迁移或部署，不合并，不连接生产，不切换 `AUTHZ_PEP_MODE` 或 MARKET，也不进入 2026-12-12 的证书轮换窗口。
