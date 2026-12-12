# M1 Joint Gate 准备与结论（GAPA-R1-05）

日期：2026-12-11（LAB 与证据修订）；2026-12-12 关闭记录；2026-12-12 独立签署。集成验证基线 commit：`8c6eac4cf89e920d83a81682480b3ce223364823`（PR #47 已合并）。2026-12-12 关闭记录时的主线 HEAD 是 `c29b1906c516bb945927e06a50eaee27fbdd1132`（PR #61 已合并）。签署时的主线 HEAD 是 `65141db9c29c5dcf90762ebbe3fe77ee84a86ade`（PR #60 已合并）。2026-12-11 状态修订时的主线 HEAD `6f888a2`（PR #55）保留为历史时点。
性质：M1 联合门的证据准备、逐项核对与独立签署。签署不启动 M2，也不改变生产准入。
记录 ID：`GAPA-R1-05-M1-GATE-2026-12-11`。2026-12-12 关闭记录 ID：`GAPA-R1-05-M1-GATE-CLOSEOUT-2026-12-12`。2026-12-12 签署 ID：`GAPA-R1-05-M1-SIGNOFF-2026-12-12`。
独立 QA（Kimi，非本 PR 作者）对 PR #48 `f9b2881` 的证据质量判定 **CONDITIONAL PASS**，报告已原样归档为 [`qa-independent-witness-report.md`](./qa-independent-witness-report.md)，独立复跑证据在 `evidence/qa-independent-run/`。该报告不因关闭记录或本次签署改写。Grok 对 SEQUENCE / VERIFY 的签署在 [`qa-signoff-20261212.md`](./qa-signoff-20261212.md)。

## 结论

**M1 Security Foundation = PASS（含披露的残余与边界）。** 生产仍是 **NOT ADMITTED**。

2026-12-12 关闭记录当时写成 BLOCKED：实现型阻断 §6.1–§6.4 已关闭，但 §6.5 还没有 Owner 决定，SEQUENCE / VERIFY 还没有独立签署。Owner 同日决定 §6.5 是 **M2 前边界，M1 不要求全类型受控**。Grok 随后签署 SEQUENCE 为 **PASS**、VERIFY 为 **CONDITIONAL PASS**。这两件事齐了，本门才写成 PASS。PASS 不来自「hosted 回归全绿」，也不来自 PR #51、#52、#53、#54、#55、#59、#60、#61 已经合并这一事实本身。

残余保持原词，不升格：

- AC7-08、AC7-09 与 AC8 生产部分仍是 **NOT RUN**。
- B-1 新 24h 观测仍是 **NOT RUN**。
- 2026-12-11 的 LAB 仍是 245 PASS / 1 FAIL / 4 NOT RUN。本次不重跑、不改写那些数字。
- `AUTHZ_PEP_MODE` 仍是默认 shadow。审批路径上 PDP DENY 与 HTTP 成功可以并存。本记录不切换 PEP。
- 签署时的主线 HEAD `65141db9` 的 push 回归失败（`test:ui` 等待 Chrome 超时）。不把这个 HEAD 写成 hosted 全绿。见 §6.6。

## 0. 当前事实（2026-12-12 签署）

本节记录主线与相关 PR 的当前事实。它不改写后面的 LAB 数字。M1 Security Foundation 的 PASS 只表示 §6.1–§6.5 已关闭或已决策，并且 SEQUENCE / VERIFY 已签署，同时把残余写在结论里。它不是生产准入。

| 项 | 事实 | 本记录怎么用 |
| --- | --- | --- |
| 主线默认分支 | `feat/eaagp001-ontology-skill`，签署时 HEAD `65141db9` | PR #60 已合并。关闭记录时的 HEAD `c29b1906`（PR #61）保留为当时时点。不把任一 HEAD 换成 LAB 基线 `8c6eac4` |
| §6.1 | PR [#53](https://github.com/damutour0-spec/deepseek-harness/pull/53) 已合并，merge `7543d801` | 隐藏 404 不投影 `decisionId`。实现型阻断关闭。见 §6.1 |
| §6.2 | PR [#61](https://github.com/damutour0-spec/deepseek-harness/pull/61) 已合并，merge `c29b1906` | 跨租户 connector name upsert 阻断；`migration-v68` 只追加 `modeling_sessions.tenant_id`（expand-only）。见 §6.2 |
| §6.3 | PR [#52](https://github.com/damutour0-spec/deepseek-harness/pull/52) 已合并，merge `b11f3129` | ReleaseManifest / lifecycle 已接 `authorizeSubresource`、PDP 与租户。见 §6.3 |
| §6.4 | PR [#51](https://github.com/damutour0-spec/deepseek-harness/pull/51) 已合并，merge `0b3c45c9` | `package_release` approve 消费 SEC；错误 `approval_type` 即使带四键也拒绝。见 §6.4 |
| PR #60 | 已合并，merge `65141db9` | 在 #51 之后把 PackageRelease 审批 kind 登记为 `package-release-approve`，并加入 `migration-v69`。本签署不跑该迁移，也不把 #60 写成 §6.4 的原始关闭提交 |
| §6.5 | Owner 2026-12-12 已决定 | **M2 前边界，M1 不要求全类型受控。** 见 §6.5。这不是「全类型已经受控」 |
| PR #54 / #55 | 已合并：`cfdc854`（mcp-server fail-closed 守卫）、`6f888a2`（U-11 隔离 PG） | 局部实现。不是单独的 M1 通过理由 |
| PR #59 | 已合并，merge `8ae4d0f` | 测试停库夹具修复。不是单独的 M1 通过理由 |
| 此前 7 项 governance 失败 | 已由 PR #43 关闭 | 不再作为待修项，本记录不重开、不再修 |
| GitHub-hosted regression | 到 `13d9a71`（PR #62）仍是 success；`65141db9` 的 push **failure** | 见 §6.6。失败步骤是 `test:ui` 的 Chrome 超时。不把当前 HEAD 写成全绿，也不把更早的 success 写成 M1 通过 |
| AC7-08 / AC7-09、AC8 生产部分 | **NOT RUN** | 不记为通过 |
| 证书轮换 | 2026-12-12 14:00–15:30 | 本修订不执行，不与该窗口叠加，不连接生产 |
| 生产准入 | **NOT ADMITTED** | 门 PASS 不等于准入 |
| SEQUENCE | Grok 签署 **PASS** | git 复跑。见 §2 与签署报告 |
| VERIFY | Grok 签署 **CONDITIONAL PASS** | 归档证据审计，LAB 未在 `65141db9` 重跑。见 §3 与签署报告 |

2026-12-11 历史边界（本次不改写）：

- 集成验证仍相对产品基线 `8c6eac4`、验证 HEAD `f9b2881`。250 = 245 PASS / 1 FAIL / 4 NOT RUN 保持不变。那次修订没有关闭 §6.1–§6.5；关闭发生在其后的产品 PR，不是改写 LAB。
- 当时主线回归写的是 PR #55 合并后 1786 项通过，证据上传 `ECONNRESET`。那是 self-hosted 时代的一次运行，与后来的 hosted 结果分开记。
- PR #48 早期 regression（steps=0、账户付款/额度）仍是 **NOT RUN**。
- 独立 QA 报告仍是对 `f9b2881` 的原样归档。本修订不改那份报告，也不改 LAB JSON 里的场景计数。`evidence/run-metadata.json` 只追加 `closeOut20261212`。

## 1. 强制清单逐项

| 强制项 | 类 | 仓库当前事实 | 本次证据 | 门状态 |
| --- | --- | --- | --- | --- |
| GAPA-R1-01 | A / IMPLEMENTATION | PR #42 已合并；交付记录自述**部分完成**：已接子资源租户/AssetPermission 边界。ReleaseManifest / lifecycle 的缺口已由 PR #52 关闭（§6.3） | 本任务在已接入路径上实测同租户允许与跨租户 404；asset detail 的 decisionId 泄漏是当时的新增发现，后由 PR #53 关闭 | **实现缺口已关闭**（§6.3）。本行 LAB 列不改写。不是 M1 PASS |
| GAPA-R1-02 | A / IMPLEMENTATION | PR #42 已合并；ShareGrant 只读版本，写不继承 | S3：精确版本读 200、写 404、写动作 422、撤销后 404 | DONE（按已合并范围） |
| GAPA-R1-03 | B / IMPLEMENTATION | PR #46 已合并；六模块写门、Studio 读写、owner 收紧。legacy connector / modeling 已由 PR #61 关闭（§6.2） | S4：六模块 VIEW/EDIT/跨租户/PDP 503/Decision+审计 | DONE（按当时已合并范围）。§6.2 已关闭。不是 M1 PASS |
| GAPA-R1-04 | B / IMPLEMENTATION | PR #47 已合并；SEC 审批消费后才写受控投影/发布事实；v66 迁移。`package_release` 独立 approve 已由 PR #51 关闭（§6.4）。§6.5 已由 Owner 定为 M2 前边界。PR #60 其后登记 `package-release-approve` | S6：101/101 通过，含成功、重放、再批准周期与全部负向 | DONE（按当时已合并范围）。§6.4 已关闭，§6.5 已决策。本行 LAB 不重跑 |
| GAPA-R1-05 | A / VERIFICATION | 本任务的 LAB 仍是当时的 1 FAIL。该侧信道的产品修复已由 PR #53 合并（§6.1）。本次未重跑 LAB | S1–S7 联合证据；见 `delivery.md` | 历史检查仍记 1 FAIL。实现已关闭。不把本行改成 PASS |
| ACX-B-M1.SEQUENCE | INTEGRATION | 无独立 TASK 记录；仓库只有路线图/任务映射 | 本文件 §2；Grok 用 git 复跑祖先与文件交集 | **PASS**（2026-12-12，Grok）。B-1 新 24h 仍 NOT RUN |
| ACX-B-M1.VERIFY | VERIFICATION | 无独立 TASK 记录 | 本文件 §3；归档 JSON 重加总，LAB 未在 `65141db9` 重跑 | **CONDITIONAL PASS**（2026-12-12，Grok） |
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
- 2026-12-12 Grok 复跑：`git merge-base --is-ancestor` 对 `c367105` → `355ba0c` → `8c6eac4` 退出码均为 0，文件数仍是 15 / 18 / 7。`git diff --name-only` 的 #42∩#46 是 7 个文件，比上表「声明重叠」多 `catalog-service.ts` 与 `m1-r1-tenant-subresource.test.mjs`；这两个也在 #42 之后由 #46 串行修改。#47 与前两张的交集仍只有 `v1.ts`。受保护文件在这三次 diff 以及 #51 / #52 / #53 / #60 / #61 的 diff 中都没有出现。签署为 **PASS**，详见 [`qa-signoff-20261212.md`](./qa-signoff-20261212.md)。

## 3. ACX-B-M1.VERIFY：允许/拒绝 Decision 与 PDP 不可达

同一次 `m1-full-run`、同一 commit、同一环境、同一身份集、同一策略快照。

- Decision 计数（修订口径）：**单次 `m1-full-run` 增量 = 152 条 = 92 PERMIT / 60 DENY**。其中资产子资源强制路径（`environment.enforced=true`）**92 PERMIT / 2 DENY**；全局路由 PEP shadow（`enforced=false`）**58 DENY**，含 `sec` / `mkt-grant-approver` 审批路径的 `PDP_STRICTER`（`sec.approval.request` 12、`sec.approval.decide` 42、`sec.approval.withdraw` 1、`kcx.*` 3，本次为 `kcx.source.manage`）。先前 `347 PERMIT / 241 DENY`（588）是复用 LAB 库的**全表累计**，含本次运行前 436 条历史，不是本次新增；`s8-evidence-index.json` 现同时给出 `runStartedAt`、`runScopedDecisions`、`fullTableDecisions`、`enforcedBreakdown`、`shadowDenyByAction`，报告只把 run-scoped 当本次增量。
- 允许样本：`ast.draft.create/update/read`、`ast.version.freeze/publish/deprecate/approve`、`ast.evaluation.append/read`、`ast.permission.grant`、`ast.share.create/revoke`、`ast.type.register`，均有 PERMIT 且写 `asset_audit_event`。
- 拒绝样本：跨租户 draft/Studio/asset detail、AssetPermission 不足、显式 PDP DENY、未注册 Action、owner 伪造、错误审批绑定、过期/撤销/四眼不足/服务代批。
- Decision 与审计成对：`authorization_decisions.id = asset_audit_event.decision_id` 的有 PERMIT+SUCCEEDED、PERMIT+DENY（AssetPermission 拒绝）、DENY+DENY 三类。
- PDP 不可达范围（修订）：把真实 `policy` 表临时改名后，**已接 PDP 的资产子资源读**（`GET /api/v1/assets/:id/drafts`）与 **Studio 写**（`ast.draft.update`）返回 **503 `AUTHORIZATION_UNAVAILABLE`**，前后 `authorization_decisions` 与业务行计数不变；`GET /api/v1/assets/:id` **未接 PDP**，policy 表缺失时仍返回 **200**，不能写成“asset 读均 503”。现场探针 `evidence/m1-full-run/pdp-down-scope-probe.json` 与独立 QA `evidence/qa-independent-run/gap-probes.json` 的 `p6_pdpDownScope` 一致。
- 未注册 Action：`POST /authz/check {action:"ast.r105.unregistered"}` → 403 `ACTION_NOT_REGISTERED`，不写 Decision。

SEQUENCE 已由 Grok 签 **PASS**。VERIFY 已由 Grok 签 **CONDITIONAL PASS**：上面的 152 = 92/60、503 范围和未注册 403 与归档 JSON 一致，但 LAB 没有在 `65141db9` 重跑，shadow 下 58 条 DENY 仍不阻止对应 HTTP 成功。Kimi 对 PR #48 `f9b2881` 的证据质量 **CONDITIONAL PASS** 仍只覆盖那次证据质量，不代替本签署。详见 [`qa-signoff-20261212.md`](./qa-signoff-20261212.md)。

## 4. XREG-01：契约版本/Digest、commit、身份/策略快照与旧证据有效性

| 项 | 值 |
| --- | --- |
| 产品基线 commit（LAB） | `8c6eac4cf89e920d83a81682480b3ce223364823` |
| 验证运行 HEAD | `f9b2881cc0f2dea0e18f442b79a3f928c9b2dd0a`；`8c6eac4..f9b2881` 的产品代码 diff 为空 |
| QA 条件关闭 commit | docs/scripts/evidence-only；其后 PR #48 曾到 `8f5e323`（只并入 self-hosted regression workflow） |
| 主线 HEAD（2026-12-12 签署） | `feat/eaagp001-ontology-skill` @ `65141db9`（PR #60 已合并）。不把主线 HEAD 换成 LAB 验证基线 |
| 主线 HEAD（2026-12-12 关闭记录） | `feat/eaagp001-ontology-skill` @ `c29b1906`（PR #61 已合并）。历史时点 |
| 主线 HEAD（2026-12-11 状态修订时） | `6f888a2`（PR #55 已合并）。历史时点 |
| 本状态修订 commit | 2026-12-11 只改本目录记录文档（HEAD 以 PR #48 为准）。2026-12-12 关闭记录同样只改文档 |
| 分支 | 验证分支 `damutour0-spec/r1-05-m1-gate`。关闭记录分支 `docs/m1-gate-closeout-20261212`，PR [#62](https://github.com/damutour0-spec/deepseek-harness/pull/62)，已合并。本次签署分支 `docs/m1-sequence-verify-signoff-20261212`，只改文档，不合并 |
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

### 6.1 R1-05 的 cross-tenant asset detail 404：decisionId 存在性侧信道（已关闭）

2026-12-11 的发现（LAB 不改写）：`GET /api/v1/assets/:id` 对跨租户真实存在的资产返回 404，正文 `error` 含 `decisionId`；对不存在的资产没有该字段。字段有无构成存在性侧信道。当时的检查 FAIL。证据仍是 `evidence/m1-full-run/s2-cross-tenant.json` 与 `evidence/qa-independent-run/gap-probes.json` 的 `p1_assetDetail404`。

关闭：PR [#53](https://github.com/damutour0-spec/deepseek-harness/pull/53)，merge `7543d801710e99a7b9ba3b81c04f30e5e33c5262`。隐藏 404 不再投影 `decisionId`。这是实现关闭，不是 Owner 接受侧信道。本次没有重跑 R1-05 LAB，历史 1 FAIL 仍留在当时的证据里。

CI：合入时 workflow 仍是 self-hosted。PR head `92c83ce` 的 regression 为 success（[48781020558](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48781020558)、[48781013970](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48781013970)）。merge push [48832082415](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48832082415) 失败，注解是 self-hosted runner 失联，不是测试失败。该 merge 已包含在其后的 hosted success 主线里（见 §6.6），含 `c29b1906` 的 [48918297703](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48918297703) 与 `13d9a71` 的 [48920479910](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48920479910)。它也包含在签署时 HEAD `65141db9` 里，但那次 push 回归是 failure，不写成全绿。

### 6.2 item 41：legacy connector 与 modeling/sessions（已关闭）

2026-12-11 的发现：无 `draftId` 的 `POST /api/v1/connectors` 没有 `authorizeSubresource`，`tenantId` 取自 body；`/api/v1/modeling/sessions*` 没有授权门。当时记为 **M1 阻断项**。

关闭：PR [#61](https://github.com/damutour0-spec/deepseek-harness/pull/61)，merge `c29b1906c516bb945927e06a50eaee27fbdd1132`。两条路径改走已登记动作 `ast.connector.manage` / `ast.modeling.manage` 的 `authorizeSubresource`。后续提交 `84d975d` 阻断跨租户 connector name upsert（已有他租户同名行返回 409 `CONNECTOR_NAME_TENANT_CONFLICT`，`ON CONFLICT` 带租户条件，不把 `secret_ref` 返回给另一租户）。`governance/db/migration-v68-modeling-session-tenant.sql` 只追加 `modeling_sessions.tenant_id`（历史行默认 `default`），不改既有约束。本关闭记录不跑迁移。

CI（GitHub-hosted `ubuntu-latest`，`Run complete regression` 与证据上传均为 success）：PR head `84d975d` 的 [48914189142](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48914189142) 与 [48914193077](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48914193077)；merge push [48918297703](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48918297703)。

### 6.3 ReleaseManifest / lifecycle 动作路线未接已注册 Action（已关闭）

2026-12-11 的发现：ReleaseManifest 四个路由与 `POST /api/v1/asset-versions/:versionId/lifecycle` 只有既有守卫，不产生本波次 PDP Decision。当时记为 **M1 阻断项**。

关闭：PR [#52](https://github.com/damutour0-spec/deepseek-harness/pull/52)，merge `b11f31298587cfb8a16773a3137fbcb890ee0cf1`。这些路由在保留既有 Release 管理 / 租户 / AssetPermission 守卫的同时接入 `authorizeSubresource` 与真实 `evaluateDecision`。允许与拒绝写 Decision，审计与 Decision 配对；跨租户 404 不返回 `decisionId`。交付记录见 `.tasks/in-progress/GAPA-R1-03-MANIFEST-LIFECYCLE/delivery.md`。`GET lifecycle` 不在该 PR 的声明范围；其后 PR #56（merge `bcad94c`）另行接上，不把 #56 写成 §6.3 的关闭提交，也不把它写成 M1 通过。

CI：合入时为 self-hosted，merge 的 push [48815819517](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48815819517) 与 pull_request [48815837826](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48815837826) 均为 success。该提交包含在 §6.6 里截至 `13d9a71` 的 hosted success 主线中。

### 6.4 `package_release` 独立 approve 未消费 SEC 审批（已关闭）

2026-12-11 的发现：`POST /api/v1/package-releases/:id/approve` 只要求登录用户，不消费 SEC，也没有该动作的 PDP Decision / 租户边界。当时记为 **M1 阻断项**。

关闭：PR [#51](https://github.com/damutour0-spec/deepseek-harness/pull/51)，merge `0b3c45c95c256eca06135be13f9a218c69881089`。approve 以及 reject / canary / rollout / pause / resume 接到认证、属主租户和已注册 PDP Action；approve 消费绑定该 Release 的 SEC 审批。实现提交 `9db8551` 保留 `market-agent-grant` 作为当时的 kind，并断言其他 `approval_type`（含 `action`、`release`、`break-glass`）即使 payload 带齐 action / resource / packageReleaseId / contentDigest 四键，也返回 409 `APPROVAL_KIND_MISMATCH` 且不消费。见 `governance/test/package-release-sec-auth.test.mjs` 的「其他 kind 即使携带四键也不能被 PackageRelease 消费」。过渡 kind 的披露仍在 `.tasks/in-progress/GAPA-R1-04-PACKAGE-RELEASE/delivery.md`；本记录不把该过渡说成专用 PackageRelease SEC kind 已经存在。

CI：合入时为 self-hosted，merge 的 push [48830575939](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48830575939) 与 pull_request [48830597260](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48830597260) 均为 success。该提交包含在 §6.6 里截至 `13d9a71` 的 hosted success 主线中。

其后的当前事实：PR [#60](https://github.com/damutour0-spec/deepseek-harness/pull/60)，merge `65141db9c29c5dcf90762ebbe3fe77ee84a86ade`，把 PackageRelease 审批 kind 登记为 `package-release-approve`，并加入 `migration-v69-package-release-approval-kind.sql`。这不是 §6.4 的原始关闭提交，也不改写 #51 当时「过渡 kind 还不是专用 kind」的披露。本签署不跑 v69。#60 合入前 head `3f92691` 的 regression 为 success；合入后的主线 push 不是 success，见 §6.6。

### 6.5 `requiresApproval=false` 类型边界（Owner 已决定：M2 前边界）

v53/v58 种子的 `ontology/tool/knowledge/skill/context/mcp-server` 类型 `lifecycle_policy.requiresApproval=false`。R1-04 只在这些类型显式要求审批时才消费；默认发布路径仍是既有无 SEC 审批行为。2026-12-11 用管理员真实注册的 `requiresApproval=true` 类型验证了受控发布，但不能据此宣称所有类型都已受控。§6.1–§6.4 的关闭不决定这一条。

Owner 2026-12-12 决定：这条边界是 **M2 前边界，M1 不要求全类型受控**。本项因此关闭为已决策的范围边界，不是「六类内置类型已经默认受控」。种子值不因本决定改写。M2 的 Release 四段 / 类型矩阵不因本决定启动，也不记成通过。

### 6.6 独立验收与 CI

- Grok 2026-12-12 独立签署：`ACX-B-M1.SEQUENCE` = **PASS**；`ACX-B-M1.VERIFY` = **CONDITIONAL PASS**。报告是 [`qa-signoff-20261212.md`](./qa-signoff-20261212.md)。SEQUENCE 用 git 复跑。VERIFY 逐条审计归档证据并标明 L1/L2/L3；LAB 未在 `65141db9` 重跑，因为本任务不跑迁移。VERIFY 的条件是 shadow 下审批路径仍可在 PDP DENY 时返回 HTTP 成功，以及配对三类计数不能在已删除的库上重算。
- Kimi 对 PR #48 `f9b2881` 的证据质量是 **CONDITIONAL PASS**，报告原样归档在 [`qa-independent-witness-report.md`](./qa-independent-witness-report.md)。其 §8 四项证据条件已在 2026-12-11 关闭。那份报告不是本次 SEQUENCE / VERIFY 签署，也不因本次签署改写。
- PR #48 早期 regression（steps=0、账户付款/额度）仍是 **NOT RUN**：push `48707318168`、pull_request `48707349092`，以及 `f9b2881` 的 `48707472144`、`48707478270`。
- 2026-12-11 在 `6f888a2` 记录的主线回归 1786 项通过、证据上传 `ECONNRESET`，是当时的一次运行。不把它改写成下面的 hosted 结果，也不把它当成当前 HEAD 的计数。本关闭记录没有从日志里另数一个新的通过条数。
- 自 `e5a3724` 起，`.github/workflows/regression.yml` 的 `runs-on` 是 `ubuntu-latest`。下表截至 `13d9a71` 的已完成主线 push，`Run complete regression` 与 `Upload verification evidence` 均为 success。这包含 §6.1–§6.4 的 merge，也包含 PR #59 的夹具修复。这些 success 不是 M1 通过。当前 HEAD `65141db9` 的 push **不是** success，单列在表末，不并进「全绿」。

| 主线 push | commit | 内容 | run |
| --- | --- | --- | --- |
| hosted 切换后的第一笔 | `e5a3724` | 已包含 #51 / #52 / #53 | [48843733261](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48843733261) |
| #48 合入后 | `32cf9a1` | R1-05 门记录 | [48845593881](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48845593881) |
| #57 合入后 | `c6115cd` | 子资源 PDP 范围 | [48845964437](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48845964437) |
| #59 合入后 | `8ae4d0f` | 测试停库夹具 | [48908275425](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48908275425) |
| #56 合入后 | `bcad94c` | GET lifecycle PDP | [48909207986](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48909207986) |
| #61 合入后 | `c29b1906` | #61，§6.2。关闭记录时的 HEAD | [48918297703](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48918297703) |
| #62 合入后 | `13d9a71` | 关闭记录合入主线 | [48920479910](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48920479910) |
| 签署时 HEAD | `65141db9` | #60。`Run complete regression` **failure**：`test:ui` 超时等待 `http://127.0.0.1:9667/json/version`。同一次 job 中 governance `# tests 1834` / `# fail 0`，node-agent `# tests 298` / `# fail 0`。证据上传 success | [48924219834](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48924219834) |

- PR #54（`cfdc854`，mcp-server fail-closed 守卫）与 PR #55（`6f888a2`，U-11）已合并。二者合入时 runner 仍是 self-hosted；#54 自己的 regression 结论是 failure。不把那次失败改写成当时已绿。它们的代码包含在上表 `13d9a71` 及之前的 success 行里，也包含在末行失败的 `65141db9` 里。此前 7 项 governance 失败已由 PR #43 关闭，不再重开。
- B-1 新 24h 观测、真实 QMS/ERP、生产部署：不在本任务。AC7-08、AC7-09 与 AC8 生产部分为 **NOT RUN**。证书轮换仍是 2026-12-12 14:00–15:30，本记录不执行、不与该窗口叠加。生产准入保持 **NOT ADMITTED**。PR #60 合入前 head `3f92691` 的 regression 为 success（[48922045519](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48922045519)、[48922038283](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48922038283)）。那两次 success 不把 `65141db9` 的 push 失败改写成通过。

## 7. 门判定

| 门 | 判定 | 依据 |
| --- | --- | --- |
| M1 Security Foundation Passed | **PASS（含披露的残余与边界）** | §6.1–§6.4 已关闭。§6.5 由 Owner 定为 M2 前边界，M1 不要求全类型受控。SEQUENCE 签 PASS，VERIFY 签 CONDITIONAL PASS。残余：LAB 245/1/4 不重跑；shadow PEP 不切换；`65141db9` 的 push 回归失败且不写成全绿；AC7-08/09 与 AC8 生产部分 NOT RUN。#51/#52/#53/#60/#61 的合并是这些条款的事实，不是单独的通过理由 |
| M2–M5 | 不评估 | 本签署不授权、不启动 |
| 生产准入 | **NOT ADMITTED** | 门 PASS 不等于准入；AC7-08/09 与 AC8 生产部分 NOT RUN；本记录不是生产验收 |

§6.1 已由 PR #53 从客户端 404 投影移除 `decisionId`，不再停在「Owner 是否接受侧信道」。§6.4 已由 PR #51 接入 SEC 消费与 `approval_type` 断言，不再停在「是否把独立 approve 排除出 M1」；PR #60 是其后的专用 kind 登记，不改写 #51 的关闭事实，本签署不跑 v69。§6.5 不再待决。SEQUENCE / VERIFY 已由 Grok 签署。本签署不启动 M2，不改变 **NOT ADMITTED**，不把 AC7-08、AC7-09 或 AC8 生产部分写成通过。

## 8. 边界

本文件只新增验证脚本、证据和报告；未改产品代码、B 线重叠文件、生产配置/数据库/Secret、`AUTHZ_PEP_MODE`、item 41 实现。所有运行证据使用同一 commit、同一套环境、同一组身份和同一份策略；临时 LAB/夹具不写成 S4 或生产验收。QA 报告与 `gap-probes`/`run-summary`/场景 JSON 已按原样归档；QA 的 WSL 原始日志未入库，报告中只引用可复核的 JSON 摘要，不提交 JWT Secret、私钥、口令或连接凭据。2026-12-11 的状态修订只改本目录的门记录与交付记录，不改产品代码、workflow、迁移或部署，不合并，不连接生产，不切换 `AUTHZ_PEP_MODE` 或 MARKET，也不进入 2026-12-12 的证书轮换窗口。2026-12-12 的关闭记录同样只改本目录的门记录、交付记录和 `evidence/run-metadata.json` 的索引字段；不改产品代码、测试、workflow 或迁移，不跑迁移，不连接生产，不切换 PEP 或 MARKET，不进入证书轮换窗口。2026-12-12 的独立签署同样只改本目录的门记录、交付记录、`qa-signoff-20261212.md` 和 `evidence/run-metadata.json` 的索引字段；不改产品代码、测试、workflow 或迁移，不跑迁移，不连接生产，不切换 PEP 或 MARKET，不把 `65141db9` 的回归失败改写成通过。
