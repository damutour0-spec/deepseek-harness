# ACX-B-M1.SEQUENCE / VERIFY 独立签署（Grok，2026-12-12）

- 签署人：Grok（独立于 PR #48 作者，也独立于 2026-12-12 关闭记录的作者）
- 日期：2026-12-12
- 签署时主线：`feat/eaagp001-ontology-skill` @ `65141db9c29c5dcf90762ebbe3fe77ee84a86ade`（PR #60 已合并）
- 对象：`ACX-B-M1.SEQUENCE`、`ACX-B-M1.VERIFY`，以及它们所依据的 [`.tasks/in-progress/GAPA-R1-05/`](./) 门记录、交付记录和证据索引
- 记录 ID：`GAPA-R1-05-M1-SIGNOFF-2026-12-12`
- 边界：只读复核加本目录文档。未改产品代码、测试代码、workflow 或迁移。未跑迁移，未连接生产，未切换 `AUTHZ_PEP_MODE` 或 MARKET。未把技术结论写成生产准入。

Kimi 对 PR #48 `f9b2881` 的证据质量报告仍原样留在 [`qa-independent-witness-report.md`](./qa-independent-witness-report.md)。本文件不改那份报告，也不改 LAB 场景 JSON 的计数。

## 0. 结论

| 项 | 签署 | 一句话 |
| --- | --- | --- |
| `ACX-B-M1.SEQUENCE` | **PASS** | #42 → #46 → #47 的祖先关系与重叠文件避让，本轮用 git 复跑成立。B-1 新 24h 观测仍是 **NOT RUN**，不在这条子任务的文件顺序里。 |
| `ACX-B-M1.VERIFY` | **CONDITIONAL PASS** | 允许/拒绝计数、审计结果、PDP 不可达范围、未注册 Action 403 与归档证据一致。LAB 未在 `65141db9` 重跑；shadow 下审批路径仍是 PDP DENY 而 HTTP 可以成功。 |
| M1 Security Foundation | **PASS（含披露的残余与边界）** | §6.1–§6.4 已关闭，§6.5 已由 Owner 决定为 M2 前边界，SEQUENCE/VERIFY 已签署。见门记录 §7。 |
| 生产准入 | **NOT ADMITTED** | 本签署不改变。 |
| AC7-08 / AC7-09 / AC8 生产部分 | **NOT RUN** | 不记为通过。 |

## 1. 证据级别

| 级别 | 含义 | 本轮用在哪 |
| --- | --- | --- |
| L1 | 本轮用真实命令或当前源码复跑，不依赖已消失的 LAB 进程 | git 祖先与 diff；工作树契约 SHA256；场景 JSON 重新加总；`65141db9` 上的源码阅读；GitHub Actions 只读查询 |
| L2 | 归档 JSON，本轮核对字段，没有重放进程 | `evidence/m1-full-run/`、`evidence/qa-independent-run/`、`evidence/run-metadata.json` |
| L3 | 当时库已删除，本轮不能重算原始行 | 独立 QA 写下的 Decision/审计配对 69/25/2；两套 shadow 动作直方图的别名对照 |

不能复跑的原因：完整 LAB 要跑 `governance/scripts/migrate-up.mjs`。本任务禁止跑迁移、禁止连接生产。因此 VERIFY 不把「未在当前 HEAD 重放」写成已重放。

## 2. ACX-B-M1.SEQUENCE = PASS（L1）

子任务定义是排出 R1-03、R1-04 与当时 B 线实现的文件顺序，本子任务不写产品代码。核对的三张合并：

| 顺序 | PR | merge | 第一父提交 | 提交时间（+0800） | `git diff --name-only <merge>^1 <merge>` 文件数 |
| ---: | ---: | --- | --- | --- | ---: |
| 1 | #42 | `c3671057ca8bf5ae5b8fd20c6a09ea59d50a69c0` | `1a98fb4d183010480217f9f8aa88c54f8b9e39e1` | 2026-12-10 12:19:35 | 15 |
| 2 | #46 | `355ba0cf6e4f14ebaac98e61547102dd7a2965e1` | `a855f2b73a9745df4e0c749403a190b3ec542527` | 2026-12-11 08:00:34 | 18 |
| 3 | #47 | `8c6eac4cf89e920d83a81682480b3ce223364823` | `355ba0cf6e4f14ebaac98e61547102dd7a2965e1`（就是 #46） | 2026-12-11 10:59:03 | 7 |

`git merge-base --is-ancestor` 退出码 0：`c367105` 是 `355ba0c` 的祖先，`355ba0c` 是 `8c6eac4` 的祖先，`8c6eac4` 是当前 HEAD `65141db9` 的祖先。#47 的第一父提交就是 #46，两张 PR 没有并行写同一文件。

文件数 15 / 18 / 7 与门记录 §2 的表一致。§2 写的「声明重叠」是 5 个源码文件。本轮 `git diff --name-only` 的交集是 **7** 个，多出的两个是 `governance/src/assets/catalog-service.ts` 和 `governance/test/m1-r1-tenant-subresource.test.mjs`。七个都在 #42 合入之后才由 #46 修改：

- `governance/src/asset-production.ts`
- `governance/src/assets/catalog-service.ts`
- `governance/src/assets/subresource-boundary.ts`
- `governance/src/domain-studios.ts`
- `governance/src/studio-helpers.ts`
- `governance/src/v1.ts`
- `governance/test/m1-r1-tenant-subresource.test.mjs`

#46 与 #47、以及 #42 与 #47 的交集都只有 `governance/src/v1.ts`，且发生在 #46 之后。这与 Kimi 报告 §5 的七文件清单一致，比门记录 §2 的五文件声明完整。顺序结论不变。

受保护文件在 #42 / #46 / #47 三次 merge diff 中都没有出现，在其后的 #51 / #52 / #53 / #60 / #61 的 merge diff 中也没有出现：

- `governance/src/pdp.ts`
- `governance/src/route-security.ts`
- `governance/src/runtime-identity/pep.ts`
- `governance/src/delivery/session-api.ts`
- `node-agent/node-agent.mjs`
- `node-agent/session-client.mjs`

三次 diff 里也没有 RS-4 / RS-5 路径。B-1 新 24h 观测不在这三张 PR 的 diff 里，仍是 **NOT RUN**。这不推翻文件顺序，也不把 B-1 写成通过。

其后的实现关闭也是串行合并进同一主线，本轮只核对祖先，不把它们改写成 SEQUENCE 的三张原始 PR：#52 `b11f3129`（2026-12-11 23:38:18 +0800），#51 `0b3c45c9` 的第一父提交就是 #52（2026-12-12 00:56:09），#53 `7543d801` 的第一父提交就是 #51（2026-12-12 01:04:10），#61 `c29b1906`（2026-12-12 10:17:52），#60 `65141db9` 的第一父提交是 PR #62 的 `13d9a71bb40454d036b5663d7a136e288466ac11`（2026-12-12 11:17:20）。

## 3. ACX-B-M1.VERIFY = CONDITIONAL PASS

子任务定义是：允许与拒绝都有 Decision；PDP 不可达则没有执行。下面按门记录 §3 的五条逐项写。条件成立，所以不是 FAIL；有四条不能在当前 HEAD 上重放，所以不是无条件 PASS。

### 3.1 Decision 计数（L1 加总 + L2 字段）

本轮用脚本重新加总两个证据目录里每个 `checks[]`：

| 目录 | 检查 | PASS | FAIL | NOT RUN |
| --- | ---: | ---: | ---: | ---: |
| `evidence/m1-full-run/` | 250 | 245 | 1 | 4 |
| `evidence/qa-independent-run/` | 250 | 245 | 1 | 4 |

作者修订后的 `m1-full-run/s8-evidence-index.json`（`runStartedAt` `2026-12-11T03:54:44.015Z`，commit `f9b2881`）字段与门记录 §3 一致：

- `runTotal` = 152 = DENY 60 + PERMIT 92
- `enforced=true`：PERMIT 92、DENY 2
- `enforced=false`：DENY 58
- shadow 动作：`sec.approval.decide` 42、`sec.approval.request` 12、`kcx.source.manage` 3、`sec.approval.withdraw` 1，和为 58
- 同一次运行的 `fullTable` 也是 60 / 92。修订说明写明先前 347 / 241 是复用库的全表累计，本索引不再用那个数当本次增量

独立 QA 的 `qa-independent-run/s8-evidence-index.json`（`2026-12-11T03:45:07Z`）只有全表 60 / 92，没有 `enforcedBreakdown`。QA `run-metadata.json` 另写 enforced 92/2 与 shadow 58。总数一致。

两套 shadow 动作名不同，算术上能对齐，本轮没有库可重算（L3）：

| 独立 QA 散文 / run-metadata | 条数 | 作者修订后的 s8 | 条数 |
| --- | ---: | --- | ---: |
| `approvals.decide` + `approvals.nonce` | 20 + 22 = 42 | `sec.approval.decide` | 42 |
| `approvals.create` | 12 | `sec.approval.request` | 12 |
| `approvals.withdraw` | 1 | `sec.approval.withdraw` | 1 |
| `kcx.parser-config.create` | 3 | `kcx.source.manage` | 3 |

这是两次归档运行的动作名差异，不是 152 这个总数的差异。本签署采用作者修订后、且本轮能在 JSON 里点到的那一组名字，并保留 QA 的那一组作为对照。

唯一 FAIL 仍是 `s2-cross-tenant.json` 的 `GET asset: 404 must not expose decisionId (cross vs nonexistent)`。4 项 NOT RUN 仍是 schema / ontology / knowledge / connector 的固定夹具测试。这些数字不改写。该 FAIL 的产品修复是后来的 PR #53，不在这次 LAB 里。

### 3.2 允许 / 拒绝与审计配对（L2，配对三类是 L3）

作者 `s8` 的 `audit fact pairs recorded` 同时有 SUCCEEDED 与 DENY。允许样本里点名的动作都有 SUCCEEDED 行：`ast.draft.create`、`ast.draft.update`、`ast.draft.read`、`ast.version.freeze`、`ast.version.publish`、`ast.version.deprecate`、`ast.version.approve`、`ast.evaluation.append`、`ast.evaluation.read`、`ast.permission.grant`、`ast.share.create`、`ast.share.revoke`、`ast.type.register`。拒绝样本覆盖跨租户、AssetPermission、显式 PDP DENY、未注册 Action、owner 伪造和错误审批绑定，分别落在 S1–S7 的 PASS 检查里；S2 的 decisionId 侧信道仍是那 1 条 FAIL。

`authorization_decisions.id = asset_audit_event.decision_id` 的三类计数 **PERMIT+SUCCEEDED 69、PERMIT+DENY 25、DENY+DENY 2** 只写在独立 QA 的 `run-metadata.json`。作者 s8 给的是按动作和 outcome 的审计行，不是这三类连接计数。库已删除，本轮未重算。S4 脚本确实做了 `JOIN asset_audit_event aae ON aae.decision_id = ad.id`，并且该检查在两套 JSON 里都是 PASS。因此「存在配对」是 L2，「69/25/2」是 L3。

### 3.3 PDP 不可达范围（L2 探针 + L1 源码未重放）

`evidence/m1-full-run/pdp-down-scope-probe.json`（commit `f9b2881`，`pass: true`）：

- `GET` 资产详情：status 200。探针写明这条路径当时未接 PDP
- 已接 PDP 的草稿列表：503 `AUTHORIZATION_UNAVAILABLE`
- Studio 写：503 `AUTHORIZATION_UNAVAILABLE`
- `decisionDelta`: 0

S5 把 `policy` 表改名后，`GET /api/v1/assets/:id/drafts` 为 503，Decision 计数 86 → 86。S4 对 Studio 写有同样的 503 与「不写 Decision」检查，结果 PASS。独立 QA `gap-probes.json` 的 `p6_pdpDownScope` 同样是资产详情 200、草稿列表 503。

本轮没有重放改名。当前源码仍把资产子资源的 PDP 求值放在 `authorizeSubresource` 里；详情 404 的投影修复见 §4，不把「资产详情在 policy 表缺失时仍 200」改写成已经 503。

### 3.4 未注册 Action 403（L2 响应 + L1 源码）

`s5-fail-closed.json` 检查 `unregistered Action fails closed 403` 为 PASS。响应 status 403，`error.code` 为 `ACTION_NOT_REGISTERED`，`actionRegistry.state` 为 `unregistered`，正文没有 `decisionId`。调用是 `POST /authz/check`，action `ast.r105.unregistered`。

这条检查没有 Decision 前后计数。本轮读当前源码：

- `governance/src/policy.ts` 的 `/authz/check` 在注册表强制模式下，未注册动作走 `denyAuthzCheck`。该函数只 `INSERT` `authz_log`，不执行 `AUTHORIZATION_DECISION_INSERT`。
- `governance/src/assets/subresource-boundary.ts` 的 `authorizeSubresource` 先调用 `assertRegisteredSubresourceAction`，未注册则 403，之后才 `evaluateDecision`。

所以「不写 `authorization_decisions`」在当前源码上成立；拒绝仍可以写 `authz_log`。S5 的 JSON 只证明响应里没有 `decisionId`。`governance/test/m1-r1-tenant-subresource.test.mjs` 有「不落 authorization_decisions」的断言，本轮没有跑该测试。

### 3.5 为什么是 CONDITIONAL，而不是 PASS 或 FAIL

条件：

1. LAB 停在 `f9b2881`。`8c6eac4..f9b2881` 的产品目录 diff 为空，所以那次运行对得上产品基线 `8c6eac4`。它对不上其后的 #51 / #52 / #53 / #56 / #60 / #61。本轮禁止迁移，没有在 `65141db9` 重跑。
2. 三类配对计数是 L3。
3. 未注册动作的「无 Decision 行」没有 LAB 前后计数，靠源码与无 `decisionId` 的响应。
4. 全局路由 PEP 默认仍是 `shadow`（`governance/src/pep.ts` 的 `pepMode()`，未设置 `AUTHZ_PEP_MODE` 时回退 shadow）。58 条 `enforced=false` 的 DENY 里包含审批路径的 `PDP_STRICTER`：Decision 记下了拒绝，handler 仍可返回成功。资产子资源路径自身 `enforced=true`。本签署不切换 PEP。这是 VERIFY 保持条件通过的主要残余。
5. 当前 HEAD 的 push 回归不是绿的，见 §5。那次失败在 `test:ui` 等 Chrome，不把 SEQUENCE/VERIFY 的归档检查改成 FAIL，也不把 HEAD 写成全绿。

§6.2 / §6.3 / §6.4 在 LAB 当时没有 Decision。它们后来由合并进 `65141db9` 的产品 PR 关闭。本轮只读确认当前源码已经接上，没有重放这些路径：

- §6.2：`connector-studio.ts` 与 `domain-studios.ts` 走 `authorizeSubresource`，动作是 `ast.connector.manage` / `ast.modeling.manage`。关闭合并是 #61 `c29b1906`。
- §6.3：`asset-production.ts` 与 `asset-lifecycle.ts` 调用 `authorizeSubresource`。关闭合并是 #52 `b11f3129`。`GET lifecycle` 是其后的 #56，不记成 §6.3 的关闭提交。
- §6.4：#51 `0b3c45c9` 让 approve 消费 SEC。#60 `65141db9` 在源码里把 kind 登记为 `package-release-approve`（`governance/src/sec-approval-kinds.ts`），并增加 `migration-v69-package-release-approval-kind.sql`。本轮没有应用 v69。#51 当时的过渡 kind 披露仍留在 PackageRelease 交付记录里，不把 #60 回写成 LAB 已经覆盖专用 kind。
- §6.1：`audit-service.ts` 的 `assetRouteHandler` 在 status 404 时不把 `decisionId` 放进响应。历史 S2 的 1 FAIL 仍留在 JSON 里。

契约 Digest 本轮对工作树重算，与门记录 §4 的 CRLF 工作树值一致（`core.autocrlf=true`；git blob 的 LF 哈希不同，这是 Kimi 已经写过的现象）：

- `docs/architecture/03-cross-domain-contracts.md` `sha256:117eeee296a1b63aed42a4d62e4ba91eafd4786ec1de60621e742d13f206031b`
- `docs/architecture/01-acceptance-criteria.md` `sha256:3f1fd2cc6470b4fac3f9a2674b68e5c151855d43b1b96d34120d675bb36a5f66`
- `.tasks/in-progress/AC-M0-M5-PLAN/task-mapping-and-task-orders.md` `sha256:05892517677744bbc727ea15de2dd16340314f8ce5fe8f6a3addf1dd768e3f49`

`git diff --stat f9b2881 65141db9` 对这三个文件为空。契约文本没有变。产品代码变了，所以旧 LAB 不自动升级成对 `65141db9` 的重放。

## 4. Owner 对 §6.5 的决定

Owner 2026-12-12 决定：`requiresApproval=false` 是 **M2 前边界**。**M1 不要求全类型受控。**

当前源码仍是这个边界，不是「已经全类型受控」：`migration-v53-phase2-asset-v2.sql` 的 ontology / tool / knowledge / skill，以及 `migration-v58-p1-asset-types.sql` 的 context / mcp-server，种子仍是 `lifecycle_policy.requiresApproval=false`。LAB 只用管理员真实注册的 `requiresApproval=true` 类型证明了受控发布机制。本决定关闭的是「M1 是否被这条边界挡住」，没有启动 M2，也没有把六类资产或 Release 四段记成通过。

## 5. 主线 CI（L1，只读 GitHub Actions）

不要把下面任何一次 success 写成 M1 通过或生产准入。

| 点 | commit | 结果 |
| --- | --- | --- |
| #61 合入后的主线 push | `c29b1906` | [48918297703](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48918297703)。关闭记录已记 `Run complete regression` 与证据上传 success。本轮不改那一行 |
| #62 合入后的主线 push | `13d9a71bb40454d036b5663d7a136e288466ac11` | [48920479910](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48920479910)。`Run complete regression` 与 `Upload verification evidence` 均为 success |
| PR #60 合入前的 head | `3f92691e6dc957e156f52690a3a5a9f435e9a57d` | regression 两次均为 SUCCESS：[48922045519](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48922045519)、[48922038283](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48922038283) |
| 当前 HEAD 的 push | `65141db9` | [48924219834](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48924219834) **failure**。失败步骤是 `Run complete regression`。日志在 governance 节点测试处写 `# tests 1834` / `# fail 0`，node-agent 处写 `# tests 298` / `# fail 0`，随后 `test:ui` 在 `console/scripts/validate-ui.mjs` 超时等待 `http://127.0.0.1:9667/json/version`。证据上传步骤仍是 success |

`65141db9` **不是** hosted 全绿。失败点是浏览器调试端口超时，不是本文件第 3 节那些已归档检查被这次 CI 打成失败。本签署不重跑 `test:ui`，也不把这次 failure 涂成 success。

## 6. 残余（全部保持原词，不升格）

- 生产准入 **NOT ADMITTED**。
- AC7-08、AC7-09、AC8 生产部分 **NOT RUN**。
- B-1 新 24h 观测 **NOT RUN**。
- 2026-12-11 LAB 保持 245 PASS / 1 FAIL / 4 NOT RUN。S2 的 decisionId 侧信道在 JSON 里仍是 FAIL；源码修复是 PR #53，本次没有重跑 S2。
- `AUTHZ_PEP_MODE` 未切换。审批与部分路由 PEP 仍是 shadow，存在 PDP DENY 与 HTTP 成功并存。
- 内置类型 `requiresApproval=false` 保持为 M2 前边界。
- v69 迁移文件在树里。本签署没有应用它。
- 证书轮换窗口不由本签署执行，本签署不连接生产。
- M2–M5 不因本签署启动。

## 7. 签署

Grok，2026-12-12。`ACX-B-M1.SEQUENCE` 签 **PASS**。`ACX-B-M1.VERIFY` 签 **CONDITIONAL PASS**。据此把 M1 Security Foundation 记为 **PASS（含披露的残余与边界）**。生产准入保持 **NOT ADMITTED**。
