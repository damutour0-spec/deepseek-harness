# TC-D3-SEC-03 对账结果：004-v2 实现与 Action 注册表（2026-11-13）

- **状态：Manager 2026-11-13 17:19（UTC+8）裁定，属实施口径。** 本文由 SEC（Grok Bot 执行者）按草稿 `sec-03-reconcile-draft-2026-11-13.md` 和裁定整理。草稿只存在执行者工作区，没有入库。
- 依据：`../eaagp-001-003-audit-retro-2026-11-13.md` 第 143–148 行（TC-D3-SEC-03 卡：ADR-0010、TC-GW-01/02、TC-RUN-03、H-13）。
- 基线：HEAD `0b5624f`。行号以 2026-11-13 17:2x（UTC+8）工作区为准。注册表行号是**本次修改后**的行号。
- 本文不改代码：代码现用名一期照旧写进 `authz_log`，二期再改名（见 §8）。
- 简称：`reg` = `./action-registry.json`；`regs` = `./action-registry.schema.json`；`DL` = `../EAAGP-004-v2/decisions/decision-log-2026-11-13.md`；`c15` = `../EAAGP-004-v2/architect/contract-rework/third-round/c1-c5-fix.md`；`src/` = `governance/src/`。

## 1. 裁定与落点

| # | 裁定 | 落点 |
|---|---|---|
| 1 | canonical 名用拼接名词：`sec.resourcerevocation.{approve,breakglass,review,read}`；发起用 `mkt.resource.revoke`，登记为命名债。代码现用名全部放进 aliases，不用 `sec.revocation.*` | `reg:113-116`、`reg:153`；§2 |
| 2 | 一期 `authz_log` 仍写代码现用名，通过 aliases 映射到 canonical；代码改名放二期 | §8 命名债登记 |
| 3 | `gateway.mcp` 作为 `run.tool.invoke` 的别名；`gateway.egress` 作为 `sec.egress.invoke` 的别名；新增 `dsh.version.check`（R1） | `reg:185`、`reg:110`、`reg:167` |
| 4 | AUTO 方案 A：`auto.dispatch.*` 作为别名挂到 `mkt.automation.manage/read/trigger`；`replay` 记为审计动作名，不单独授予 | `reg:134`、`reg:135`、`reg:139` |
| 5 | `task.cancel/terminate/termination_request` 作为 `run.task.control` 的别名。`/result` 是否记作 `run.event.append`，以及 `mkt.automation.terminate` 与 `run.task.control` 怎么分工，**待 RUN 确认** | `reg:180`；§3.2 |
| 6 | schema 的 `status` 改为 `proposed`/`frozen` 枚举，并增加可选的 `owner` 字段。冻结时点：QA-02 通过，且 li 完成 001–003 目标设计验收。现有条目保持 `proposed` | `regs:11`、`regs:55`；`reg:4` 不变 |
| 7 | 新增 `mkt.listing.read`（R1）；`mkt.package.*` 和 `mkt.task.start` 一期标为 deprecated（`mkt.task.start` → `mkt.session.create`），二期退役 | `reg:127`、`reg:120-121`、`reg:158`；§4 |
| 8 | PR-41 挂 `kind=action`，复用 `sec.approval.request/decide/consume` | §5；`p1-review-gate.md` 末尾的更正注 |
| 9 | `/gateway/rules` 权限点由 SEC 登记为 `sec.gatewayrules.manage`（R3），对应 TC-GW-P1-01 | `reg:112`；§3.1 |
| 10 | 三个新审批 kind 的反例：SEC 提出场景编号，只登记，不写测试 | §6.1 |
| 11 | D-19 超期复核必须告警；N3：强制设置 `DEPLOYMENT_ENV`，只有开发环境允许 `AUTH_DISABLED`。两项都归 TC-D3-SEC-05，本次不改代码 | §7 |

## 2. 注册表变更（`reg`，171 → 180 条）

### 2.1 新增 9 条（插入，`status` 均为 active，带可选字段 `owner`）

| 行 | canonical | resource | risk | aliases（代码现用名） | owner | 理由 |
|---|---|---|---|---|---|---|
| 112 | `sec.gatewayrules.manage` | GatewayRule | R3 | — | SEC | 修改脱敏字段和限流规则，与 `sec.egress.manage` R3 同级（TC-GW-P1-01） |
| 113 | `sec.resourcerevocation.approve` | ResourceRevocation | R3 | `sec.resource.revoke.approve` | SEC | 批准后资源立即不可调度、租约撤销，与 `sec.approval.decide` R3 同级 |
| 114 | `sec.resourcerevocation.breakglass` | ResourceRevocation | R3 | `sec.resource.revoke.breakglass` | SEC | 单人即时执行（D-19），是最高风险路径 |
| 115 | `sec.resourcerevocation.review` | ResourceRevocation | R2 | `sec.resource.revoke.post_review` | SEC | 事后复核不改变吊销结果，但它是 D-19 的强制环节 |
| 116 | `sec.resourcerevocation.read` | ResourceRevocation | R1 | `sec.resource.revoke.read` | SEC | 元数据读。代码目前没有对应的权限点（TC-D3-SEC-05） |
| 117 | `sec.securityincident.create` | SecurityIncident | R2 | `sec.security_incident.create` | SEC | 开立事件是 break-glass 的前置条件；代码现用名（`src/sec-resource-revocation.ts:576`）按裁定 1 放进 aliases |
| 127 | `mkt.listing.read` | Listing | R1 | — | MKT | MKT-03「我的上架」读本人草稿和审核中的条目，`mkt.catalog.read` 只覆盖已上架目录（OQ-13） |
| 153 | `mkt.resource.revoke` | DSHResource | R2 | `mkt.resource.revoke.request` | FLT | 发起吊销本身不生效，要经审批或 break-glass；与 `mkt.resource.manage` R2 同级。**命名债** |
| 167 | `dsh.version.check` | DSHVersion | R1 | `gateway.dsh-version` | GW | 只读判定 DSH 版本锁，审计在 `src/gateway.ts:249` |

`sec.resourcerevocation.*` 与 `sec.revocation.*` 分开登记：`c15:927`、`c15:1195` 规定 `sec.revocation.approve` 只用于 Grant/批量撤权，DSH 资源吊销不得混用。

### 2.2 改动的原行（共 9 行，都是最小改动）

| 原行 → 新行 | 条目 | 改动 |
|---|---|---|
| 110 → 110 | `sec.egress.invoke` | aliases 追加 `gateway.egress` |
| 114 → 120 | `mkt.package.read` | status `active` → `deprecated` |
| 115 → 121 | `mkt.package.publish` | status `active` → `deprecated` |
| 127 → 134 | `mkt.automation.manage` | aliases `[]` → `auto.dispatch.dispatch/retry/replay/tool-state/ttl-sweep` |
| 128 → 135 | `mkt.automation.read` | aliases `[]` → `auto.dispatch.list`、`mkt.automation.dispatch.read`（后者来自 `c15:1178`） |
| 132 → 139 | `mkt.automation.trigger` | aliases `[]` → `auto.dispatch.create` |
| 150 → 158 | `mkt.task.start` | status `active` → `deprecated` |
| 171 → 180 | `run.task.control` | aliases 追加 `task.cancel`、`task.terminate`、`task.termination_request` |
| 176 → 185 | `run.tool.invoke` | aliases 追加 `gateway.mcp` |

- 未改：顶层 `status`（`reg:4` 仍为 `"proposed"`）、`v2Changes`、`ambiguousAliases`、`retirements`。新增条目都插在已有逗号的元素之后，所以没有给任何前一个元素补逗号。
- 现有条目没有回填 `owner`（为了把原行改动压到最小）。冻结前，`mkt.*` 条目要按 `c15` §5.3 的 owner 列补齐。

### 2.3 schema 变更（`regs`）

- 原行改动 1 处，第 11 行：`"status": {"const": "proposed"}` 改为 `{"enum": ["proposed", "frozen"], "description": "冻结时点……"}`。
- 插入 1 行，第 55 行（在 `status` 之前）：`"owner"`，可选，枚举值为 `AST/RBR/SEC/MKT/FLT/RUN/KCX/DSH/GW/AUTO/DELIV`。`required` 不变。
- **冻结时点**：QA-02 通过，且 li 完成 EAAGP-001～003 目标设计验收之后，由 Manager 把 `reg:4` 改为 `frozen`。在此之前保持 `proposed`。三个审批 kind 的冻结（`./data-structures.md:94` 中的 `PROPOSED_NOT_REGISTERED`）走同一道门。

### 2.4 代码现用名 → canonical 解析表（本次核对 19 个全部能解析）

| 代码现用名（出处） | canonical |
|---|---|
| `mkt.resource.revoke.request`（`src/sec-resource-revocation.ts:23`） | `mkt.resource.revoke` |
| `sec.resource.revoke.approve` / `.breakglass`（`:24-25`） | `sec.resourcerevocation.approve` / `.breakglass` |
| `sec.resource.revoke.post_review`（`:566`） | `sec.resourcerevocation.review` |
| `sec.resource.revoke.read`（`:513`、`:522`） | `sec.resourcerevocation.read` |
| `sec.security_incident.create`（`:576`） | `sec.securityincident.create` |
| `auto.dispatch.create`（`src/automation/dispatch.ts:219`） | `mkt.automation.trigger` |
| `auto.dispatch.dispatch/ttl-sweep/retry/replay/tool-state`（`:273`、`:316`、`:533`、`:582`、`:633`） | `mkt.automation.manage` |
| `auto.dispatch.list`（`:685`） | `mkt.automation.read` |
| `gateway.egress` / `gateway.mcp` / `gateway.dsh-version`（`src/gateway.ts:141`、`:199`、`:249`） | `sec.egress.invoke` / `run.tool.invoke` / `dsh.version.check` |
| `task.cancel`（`src/fleet-v1.ts:559`）、`task.terminate`、`task.termination_request`（`src/task-run-review.ts:998`、`:1026`） | `run.task.control` |

`auto.dispatch.replay` 是**审计动作名，不单独授予**。一期不拆角色，AUTO 仍按 `admin`/`automation-operator` 判定（`src/automation/dispatch.ts:85-96`）。

## 3. 逐项对照（GW-01/02、TC-RUN-03）

### 3.1 GW（`src/gateway.ts`）

| 路由 | 结论 |
|---|---|
| `POST /gateway/egress/check`（:124） | `gateway.egress` 是 `sec.egress.invoke` 的别名 |
| `POST /gateway/mcp/check`（:182） | `gateway.mcp` 是 `run.tool.invoke` 的别名 |
| `POST /gateway/version/check`（:240） | `gateway.dsh-version` 是 `dsh.version.check` 的别名（新增） |
| `GET/POST /gateway/rules`（:74、:80-90） | **代码缺授权**：只有全局认证（`src/index.ts:66-88`），任何已认证主体都能改规则。权限点登记为 `sec.gatewayrules.manage`（R3）；修复归 **TC-GW-P1-01**（GW），本次不改代码 |
| `POST /gateway/mask`（:93）、`POST /gateway/check`（:105） | 并入 TC-GW-P1-01，由 GW 判定是否需要 canonical Action |

egress 和 mcp 的审计只写 `decision.reason`（:151、:203、:253），归 §7 的原因码统一提案。

### 3.2 RUN（`src/task-run-review.ts`）

| 路由 | 结论 |
|---|---|
| 复核读（:908、:915、:936、:966）和决策（:945） | 按 H-3「一期不拆 `run.review.read`」（`../EAAGP-004-v2/decisions/adopted-decisions.md:88`；`c15:917-918`、`:1025`），统一用 `mkt.automation.review`（`reg:137`），不新增 `run.review.*`。H-13 中「复核缺 canonical action」一项据此结案 |
| `terminate`（:982）、`termination-request`（:1010）、fleet `cancel` | 是 `run.task.control` 的别名（`reg:180`） |
| `POST /task-runs/:id/result`（:888，节点身份） | 记作 `run.event.append`（`reg:181`）——**待 RUN 确认** |
| 系统终止（:842）与人工终止的分工 | 订阅/系统发起的终止走 `mkt.automation.terminate`（`reg:138`），人工控制走 `run.task.control`——**待 RUN 确认** |

## 4. OQ-13 剩余项（`../EAAGP-004-v2/pd-mkt/13-tc-d3-mkt-01-action-route-reconciliation.md` 第 172–177 行）

| # | 缺口 | 处理 | 状态 |
|---|---|---|---|
| 1 | 注册表仍是 proposed，需要 SEC/Manager 冻结 | schema 已经能表达 `frozen`；冻结时点见 §2.3 | 等待冻结条件 |
| 2 | `mkt.listing.read` 未登记 | 新增，R1（`reg:127`） | 已登记 |
| 3 | 没有 `owner` 字段（H-3） | schema 增加可选字段；新增条目已填写 | 现有条目待补 |
| 4 | `mkt.package.read/publish` 仍是 active | 改为 deprecated（`reg:120-121`）。一期替代口径：publish → `mkt.listing.submit`；read → `mkt.catalog.read`/`mkt.listing.read` | 二期加 retirements 退役 |
| 5 | `mkt.task.start` 仍是 active，与 F2 冲突 | 改为 deprecated（`reg:158`），替代为 `mkt.session.create`（`reg:142`） | 二期加 retirements 退役 |

第 4、5 项的替代关系一期只记在本文和 `permission-matrix.md`，没有写进 `retirements`。原因是注册表里 retirements 的语义就是退役（参照 `mkt.install.*`），按裁定 7，退役放到二期。

## 5. PR-41 判定

PR-41 同步逐次审批挂在 `ApprovalRequest.kind=action` 下：PEP 在调用前发起 `sec.approval.request`（R2，`reg:96`），然后 `sec.approval.decide`（R3，`reg:97`），最后在调用前原子消费 `sec.approval.consume`（R3，`reg:99`）。不复用 `mkt.automation.review`，也不新增 kind。

理由：
- 在 7 个 kind（`./data-contracts.schema.json:126`）中，`release` 专用于 `rbr.release.execute`（`./data-structures.md:119`）；`market-*` 绑定市场对象（`./data-structures.md:98-104`）；`break-glass` 是先执行后复核，和「审批通过才调用」正好相反。
- `mkt.automation.review` 已被 `market-automation-subscribe` 和 ReviewTask 占用。
- 依据：D-18 补充 2（`DL:245`）。

已在 `p1-review-gate.md` 末尾追加更正注，没有改第 255 行原文。

## 6. 跟踪项

### 6.1 三个新审批 kind 的反例：场景编号（只登记，不写测试）

编号体系核对：`../validation/sec_scenarios.py` 的 `SCENARIOS`（第 818 行起）使用 `SEC-01`～`SEC-22`，`SEC-22` 的计数被交付报告第 100 行锁定（有意不新增 `SEC-23`）。仓库里已经在用的前缀有 `SEC-ADR-`、`SEC-OPT-`、`SEC-JC-`、`SEC-EXT-`。`SEC-KIND-` 前缀目前没有被使用，所以采用它，独立计数，不并入 22 个场景。

| 编号 | kind | 场景 | 期望 |
|---|---|---|---|
| SEC-KIND-01 | `market-listing-review` | 审核期间 ListingRevision 的 `revisionDigest` 发生变化 | 请求变为 STALE，决定被拒绝，旧 nonce 不能复用 |
| SEC-KIND-02 | `market-listing-review` | 发布方审核自己的条目 | `SOD_VIOLATION`，不写决定 |
| SEC-KIND-03 | `market-listing-review` | canonicalPayload 缺少 `revisionNo`/`revisionDigest`，或 payloadHash 不一致 | 校验拒绝，失败关闭 |
| SEC-KIND-04 | `market-agent-grant` | 岗位集合、固定版本或能力摘要任一项变化 | STALE（`./data-structures.md:101`） |
| SEC-KIND-05 | `market-agent-grant` | 申请人审批自己的申请；或拿 Listing 的审核结论代替 Grant 审批 | SoD 拒绝，且不继承 Listing 结论（`./data-structures.md:108`） |
| SEC-KIND-06 | `market-agent-grant` | payload 缺少 `orgPositionIds`/`releaseContentDigest` | 拒绝 |
| SEC-KIND-07 | `market-automation-subscribe` | `parameterDigest`/`templateDigest` 变化 | 生成新的 payloadHash 和新请求，旧 nonce 不复用（`./data-structures.md:102`） |
| SEC-KIND-08 | `market-automation-subscribe` | 订阅人审批自己的订阅 | SoD 拒绝 |
| SEC-KIND-09 | 三个 kind 通用 | 在 `approval-v1` 中写入新 kind，或写入未知 kind | 拒绝，不静默降级（`./data-structures.md:106`） |

现有覆盖：只有 `governance/test/market-listing.test.mjs:279-313`，而且是 mock 级（kind 断言在 :300，mock 自审 403 在 :312-313）。另外两个 kind 在测试和 validation 中都是 0 处。

### 6.2 dsh 两处未同步（AST-01）

17:1x（UTC+8）实时核对：`../EAAGP-002/data-contracts.schema.json:1831` 和 `../validation/ast_scenarios.py:13` 仍然缺 `dsh`，git 无改动。卡片见 `../eaagp-001-003-audit-retro-2026-11-13.md:183-186`，**尚未开工**。

P1「revoke 不校验 dsh 资源归属」（QA 复验报告 L8）**已并入 AST-01 验收**，接入真实级联吊销前必须修复。

## 7. 跟进卡

### 7.1 TC-D3-SEC-05（SEC；本次不改代码）

依据：QA 复验报告 `../EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md`。

1. N2：break-glass 不校验 `resourceId`/`reason` 是否为空。推断会返回 500，未实测（报告 :120）。
2. 数据库 SoD 约束是严格相等比较，只约束 `approved_by`，不约束 `rejected_by`（报告 :112；迁移 `:56`）。
3. break-glass 不强制安全事件为 `BREAK_GLASS` 模式（报告 :111；`src:221-224`）。
4. GET 接口没有读权限点（报告 :114），应接入 `sec.resourcerevocation.read`。
5. **D-19 超期复核必须告警**：现在超过 24h 的复核会被接受，只标记 `late`（`src/sec-resource-revocation.ts:322`、`:571`），没有告警。D-19 原文见 `DL:270-275`（第 273 行：复核须在 24h 内由执行人以外的主体完成）。
6. **N3：生产环境不得开启 `AUTH_DISABLED`**（报告 :121）。`src/production-config.ts:5-7` 只在 `DEPLOYMENT_ENV=production` 时才拒绝；如果没设这个变量，检查会被跳过，`src/index.ts:69` 会把所有请求当作 dev/admin。要求：部署时强制设置 `DEPLOYMENT_ENV`，并加反向检查——只有开发环境白名单才允许 `AUTH_DISABLED=true`，否则启动失败。

### 7.2 其他

- **TC-GW-P1-01**（GW）：`/gateway/rules` 等接口接入 `sec.gatewayrules.manage`（§3.1）。
- **原因码统一提案**（不阻塞）：参考 S9（`DL:249-258`），对外错误码和 `data_scope` 中的真实原因分开。N1（400/409/410/422 和对象不存在的 404 不写 authz_log，报告 :119）并入本提案。
- **错误码命名统一提案**（不阻塞）：401 现有 `unauthorized`（`src/index.ts:88`、`src/auth.ts:85`）、`UNAUTHORIZED`（`src/automation/dispatch.ts:87`、`src/market/listing-api.ts:89`）、`AUTH_REQUIRED`（`src/sec-resource-revocation.ts:481`、`src/asset-production.ts:348`）。403 现有 `AUTOMATION_FORBIDDEN`（`dispatch.ts:93`）、`AUTHZ_DENIED`（`listing-api.ts:96`、`sec-resource-revocation.ts:410`、`task-run-review.ts:842,949`）、`CANCEL_FORBIDDEN`（`src/fleet-v1.ts:536`）。租户不符时报的码有 `TENANT_ACCESS_DENIED`、`TENANT_FORBIDDEN`（`asset-production.ts:351`），还有 `listing-api.ts:82` 用的 `AUTHZ_DENIED`（语义混用）。Manager 记录决策后再派。
- F4（P05、P11）、角色名映射（`sec-breakglass`/`security-breakglass`）、authz_log 尽力写入：按 QA 报告 L1、L3、L6 各自开卡。
- S4 的 admin 测试由 QA 核对，交接文件状态由 AUTO 更新（Manager 口径 5），本文不处理。

## 8. 二期命名债登记（裁定 1、2）

| 代码现用名 | 一期 | 二期 |
|---|---|---|
| `mkt.resource.revoke.request` | 作为 `mkt.resource.revoke` 的别名，`authz_log` 照旧写 | 代码常量改为 canonical |
| `sec.resource.revoke.*`、`sec.security_incident.create` | 作为别名 | 改为 `sec.resourcerevocation.*`、`sec.securityincident.create` |
| `auto.dispatch.*` | 作为别名 | 视角色是否拆分，决定是新增 `mkt.autodispatch.*` 还是直接改写 |
| `gateway.*`、`task.*` | 作为别名 | 改写为 canonical |
| `mkt.package.*`、`mkt.task.start` | deprecated | 加 retirements，退役 |

## 9. 校验

注册表和 schema 的校验结果、全量回归结果，记录在本次交付回报中，由 QA 复验。

## 10. TC-GW-P1-01 并入与 TC-D3-SEC-05 增补（2026-11-13，追加）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：Manager 并入 TC-GW-P1-01 的指示。

### 10.0 行号变化说明

GW 在 17:24（UTC+8）修改了 `governance/src/gateway.ts`（SHA256 前缀 `69387A5E`，加入了 TC-GW-P1-01 的鉴权）。上文 §2.4、§3.1 中 gateway.ts 的行号是旧版（`4d8b2e75…`）的行号。现版对应如下：

| 内容 | 旧行 | 现行 |
|---|---|---|
| `GET /gateway/rules` | :74 | :142 |
| `POST /gateway/rules` | :80 | :148 |
| `/gateway/mask` | :93 | :192 |
| `/gateway/check` | :105 | :204 |
| `/gateway/egress/check` | :124 | :223（审计在 :240） |
| `/gateway/mcp/check` | :182 | :281（审计在 :298） |
| `/gateway/version/check` | :240 | :339（审计在 :348） |

`POST /gateway/rules` 已由 GW 补上鉴权（`decideRuleWrite`，:103-135），§3.1 写的「代码缺授权」仅对 POST 改为已修复，有待 QA 验证。`GET /gateway/rules`（:142）现在仍然没有读权限校验，留在 TC-GW-P1-01 范围内。

### 10.1 定名

- **权限点**：`sec.gatewayrules.manage`（R3，`./action-registry.json:112`），别名 `gateway.rules.write`（`gateway.ts:80`；审计 action 在 `:157`）。
- **角色（SEC 建议）**：正式名 `tenant-gateway-admin`，旧名 `tenant-admin`（`gateway.ts:82`）。理由见 `./permission-matrix.md` 末尾「SEC-03 对账结果」第 4 小节：
  - 沿用 kebab-case 风格；
  - 不复用平台 `admin`；
  - `tenant_admin`（`permission-matrix.md:220`）的授予上限不包括网关规则。
- **一期约定**：租户规则的资源名用 `tenant:<tenantId>:<resource>` 前缀（`gateway.ts:83-92`）；不带前缀的是全局规则，只有平台 admin 可写（`:126-128`）。

### 10.2 TC-D3-SEC-05 增补一：显式权限点路径在生产链路里不起作用

- 事实（只读核对）：
  - 生产认证钩子 `governance/src/index.ts:96-101` 构造 `req.auth` 时只填 `userId`/`roles`/`tenantIds`/`defaultTenantId`，**不填 `permissions`**。
  - 角色来自 `role_assignment`（`:92`）。
  - `AUTH_DISABLED`（`:69`）、服务 mTLS 和节点证书三条分支，也都不带 `permissions`。
  - 在 `governance/src` 中检索不到给 `auth.permissions` 赋值的代码。
- 影响：
  - **F3 `canBreakGlass`**（`governance/src/sec-resource-revocation.ts:382-384`）、**`canApprove`**（`:373-375`）、`canRequest`（`:377-379`）里的 `hasPermission(...)` 分支（`:371`），在生产链路里永远是 false，**实际只有角色有效**：break-glass 只认 `sec-breakglass`/`security-breakglass`（`:31`），approve 只认 `admin`/`sec-approver`/`security-approver`（`:29`）。
  - GW 的 `permissions.includes(GATEWAY_RULES_WRITE_PERMISSION)`（`gateway.ts:117`、`:122`）同样不起作用。
  - 测试能通过显式权限点（QA 报告 L3 提到的 `test:390-396`），是因为测试直接注入了 `auth.permissions`，不代表生产行为。
- 结论：F3「独立权限点授权」在生产上目前**只靠角色**成立。这不会让 F3 失效：角色不含 admin，fail-closed 仍然成立。但**权限点映射要接入后才生效**。
- 建议（TC-D3-SEC-05）：在 `index.ts` 认证钩子中，由角色和权限点映射表（经注册表 canonical/aliases 解析）生成 `auth.permissions`；未接入前，文档和界面不得宣称「可按权限点单独授予」。本次不改代码。

### 10.3 TC-D3-SEC-05 增补二：`role_assignment` 不分租户

- 事实：
  - `governance/db/schema.sql:113-117` 中 `role_assignment(user_id, role)` 的主键是 `(user_id, role)`，没有 `tenant_id`。
  - `index.ts:92` 按 user 取出全部角色，`gateway.ts:121-133` 只用 `tenantScope` 校验成员资格。
  - 结果：一个同属租户 X、Y 的用户，只要有 `tenant-admin`（拟定名 `tenant-gateway-admin`），就同时是 X 和 Y 的网关规则管理员。`policy.ts:26`、`:35`、`:47`、`fleet-v1.ts:302` 也同样不分租户。
- 方案选项：

| 选项 | 做法 | 优点 | 代价和风险 |
|---|---|---|---|
| A | `role_assignment` 增加 `tenant_id`（平台角色用 `'*'` 或 NULL），主键改为 `(user_id, role, tenant_id)`；`index.ts` 按所选租户加载角色 | 与 `permission-matrix.md:215`「角色必须带 tenant／environment／resource／dataScope」、`:129`（RoleAssignment 带 role scope）一致，是根治方案 | 需要 Migration，并改动 `policy.ts`/`auth.ts`/`fleet-v1.ts`/`index.ts` 所有取角色的地方；需要回填历史数据 |
| B | 角色名带租户作用域，如 `tenant-gateway-admin@<tenantId>` | 不改表 | 角色名要靠字符串解析，角色数量随租户增长；`includes(role)` 风格的检查容易漏判，审计可读性差。**不建议** |
| C | 一期限制：持有租户级管理角色的用户只能属于一个租户。授予时（`policy.ts:26`）校验 `user_tenants` 只有 1 条；使用时（如 `gateway.ts` 判定）若 `tenantIds.length !== 1` 则 fail-closed 拒绝 | 改动小，不动表，立即消除跨租户放大 | 多租户运维人员需要多个账号；只是过渡方案 |

- **SEC 建议**：一期采用 **C**（授予时和使用时双重 fail-closed 检查），二期做 **A**（并入 RoleAssignment 的 role scope 设计），不采用 B。由 Manager 决定，本次不改代码。

## 11. Manager 裁定（2026-11-13 17:37）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。本节是 TC-D3-SEC-05 卡（§7.1、§10.2、§10.3）的 Manager 定案，属实施口径。

1. **角色定名（定案）**：正式角色名为 `tenant-gateway-admin`；`tenant-admin`（`governance/src/gateway.ts:82` 占位）记为旧名（alias）。逻辑角色 `tenant_admin`（`./permission-matrix.md:220`）的范围不扩大，不包括网关规则。§10.1 的「SEC 建议」据此定案；`./permission-matrix.md` 末尾已追加定案注，原行未改。
2. **`role_assignment`（定案，对应 §10.3）**：
   - 一期按方案 **C**：持有租户级管理角色的用户只能属于一个租户。授予时（`governance/src/policy.ts:26` 写入 `role_assignment`）校验 `user_tenants` 只有 1 条；使用时（如 `gateway.ts` 的规则写入判定）若 `tenantIds.length !== 1`，fail-closed 拒绝。
   - 二期按方案 **A**：`role_assignment` 增加 `tenant_id`。
   - 方案 B 不采用。
3. **权限点映射接入（定案，SEC 实现项，列入本卡）**：
   - 归属 SEC，作为 TC-D3-SEC-05 的实现项。
   - 范围：生产认证钩子 `governance/src/index.ts:96-101`，以及 `AUTH_DISABLED`（`:69`）、服务 mTLS、节点证书分支，都要填 `auth.permissions`（由角色→权限点映射表经注册表 canonical/aliases 解析生成）。
   - 接入完成前的统一口径：**当前只按角色生效**。任何文档都不对外宣称「可以按权限点单独授予」。
   - 已核对到的不符合口径的表述：
     - `./permission-matrix.md:279`（SEC-01 F1 小节）写「也可以通过 `auth.permissions` 显式授予」。已在该文件末尾追加更正注，原行未改。
     - QA 报告 `../EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md:110`（L3）写「显式权限点的路径已经可用」。这是 QA 的文档，SEC 未改，提请 QA／Manager 处理。
4. **注册表（定案）**：
   - 认可 `sec.securityincident.create`（R2，`./action-registry.json:117`）及别名 `sec.security_incident.create`。
   - 认可一期不写 `retirements`（替代关系见 §8）。
   - **冻结前置项（本卡待办）**：注册表改为 `frozen` 之前，给已有条目补齐 `owner`。本轮只登记，不改 `./action-registry.json`。

## 12. TC-GW-P1-02 增补（2026-11-13 17:44）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：Manager 指示。核对版本（只读）：`governance/src/gateway.ts`，SHA256 `16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308`，17:39（UTC+8）修改，共 662 行；`governance/test/gateway-tenant-isolation.test.mjs`，SHA256 `9C6E682BA72702FC7A08C9F35B5777C106AC1044537478B19D53ED0348740952`。

### 12.0 行号变化说明

`gateway.ts` 在 17:39 又改过一次。§10、§11 和 `./permission-matrix.md` 末尾第 4 小节里引用的 `gateway.ts` 行号已经过期，现版对应如下：

| 内容 | 上文所引 | 现行 |
|---|---|---|
| `GATEWAY_RULES_WRITE_PERMISSION = 'gateway.rules.write'` | :80 | :91 |
| 租户网关管理员角色常量（现版为 `['tenant-gateway-admin', 'tenant-admin']`，已与 §11 第 1 条一致） | :82 | :94 |
| 前缀解析 `parseRuleResource` | :83-92 | :105 起 |
| `decideRuleWrite` | :103-135 | :165-202 |
| `permissions.includes(GATEWAY_RULES_WRITE_PERMISSION)` | :117、:122 | :180、:185 |
| 全局规则只有平台 admin 可写 | :126-128 | :192-193 |
| 前缀格式错误返回 400 `GATEWAY_RULE_TENANT_INVALID` | :170-173 | :190、:361 |
| `GET /gateway/rules` | :142 | :321 |
| `POST /gateway/rules` | :148 | :336 |
| 规则写入的审计 action | :157 | :345 |

- §10.0 写的「`GET /gateway/rules` 仍然没有读权限校验」：现版已加了租户可见性过滤（`ruleVisibilityOf`，:324），但仍然不查权限点。
- 代码注释 :73、:91 仍写「`gateway.rules.write` 待 SEC-03 登记」。实际上它已登记为 `sec.gatewayrules.manage` 的别名（`./action-registry.json:112`）。注释归 GW 修改，SEC 未改代码。

### 12.1 审计动作名登记

`gateway.rules.read`（:327）、`gateway.mask`（:391、:402）、`gateway.ratelimit`（:425、:436、:448）登记为**审计动作名，不作为权限点**，写法参照 `auto.dispatch.replay`（§2.4，本文第 81 行）。三个名字在代码中都找到了，只出现在拒绝审计里。明细见 `./permission-matrix.md` 末尾第 6 小节。本轮不改 `./action-registry.json`。

### 12.2 TC-D3-SEC-05 已知限制：check 接口的 `sessionId` 只按客户端声称值记录

- 事实（只读核对）：
  - `resolveCheckScope`（`gateway.ts:262-293`）把请求体的 `sessionId` 原样转成字符串写入 `claimedSessionId`（:268、:271），并固定 `sessionVerified: false`（:272；类型定义 :258-259）。口径注释在 :250：「治理面目前无法校验会话归属，只以 claimedSessionId 记录」。
  - `POST /gateway/egress/check`（:471）：租户解析失败时，拒绝审计写入 `claimedSessionId`（:486）；策略判定后的审计通过 `...scope` 写入（:500-501）。
  - `POST /gateway/mcp/check`（:539）做法相同（:554 拒绝审计；:568 判定审计 `JSON.stringify(scope)`）。
  - `POST /gateway/version/check`（:608）不读 `sessionId`，但 `resourceId` 同样只作为 `claimedResourceId` 记录、未校验（:612、:619、:629）。
  - 测试 `test/gateway-tenant-isolation.test.mjs:303`、`:329` 断言了 `claimedSessionId` 会被记录。
- 已知限制：一期治理面**无法校验 `sessionId` 是否属于调用方或其租户**。`claimedSessionId` 只用于审计追溯，不能作为授权依据，也不能作为会话归属的权威字段。按会话做的出网判定和审计关联，都不能当作已验证的事实。租户以认证上下文为准（:248-249），不受这条限制影响。
- 处理：列为 TC-D3-SEC-05 的已知限制，本次不改代码。二期方向（SEC 建议，待 Manager 定）：由会话登记方对 `sessionId` 做归属校验后，再置 `sessionVerified=true`。

### 12.3 Manager 裁定（2026-11-13 17:47）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。本节是 §12.1、§12.2 待定事项的 Manager 定案，属实施口径。写入前已重新核对 `governance/src/gateway.ts`，SHA256 仍为 `16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308`，下文行号与 §12 相同。

1. **审计动作名（定案）**：`gateway.rules.read`（:327）、`gateway.mask`（:391、:402）、`gateway.ratelimit`（:425、:436、:448）**暂不挂到任何 canonical 下**，只作为审计动作名，不作为权限点，不进 `./action-registry.json`。这条替代 `./permission-matrix.md` 第 362 行「由 Manager 决定」的待定状态。
2. **`claimedSessionId` 二期方向（定案，二期 OQ）**：由会话登记方校验会话归属，校验通过后再把 `sessionVerified` 置为 `true`。登记为**二期 OQ，不进入一期**；一期仍按 §12.2 的已知限制处理。
3. **version check 的 `claimedResourceId`（定案，列为 TC-D3-SEC-05 已知限制）**：
   - 事实：`POST /gateway/version/check`（:608）的 `resourceId` 未校验，只作为 `claimedResourceId` 记录。口径注释在 :612；租户解析失败时，拒绝审计写入 :619；判定审计写入 :629。
   - 与 §12.2 的 `claimedSessionId` 属于同一类：只用于审计追溯，不能作为授权依据，也不能作为资源归属的权威字段。

## 13. Manager 裁定（2026-11-13 18:11）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。属 TC-D3-SEC-05，实施口径。下列行号均为只读核对所得，核对版本：`./action-registry.json` SHA256 `077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194`；`deploy/egress-proxy/gw-egress-proxy.mjs` SHA256 `0E6DC27CF3C15AB252D417BC535C1AAB09D756053D9C65863DBBA87824C94FF7`（17:48 修改，198 行）；`../EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md` SHA256 `FB9E132476399AAAA554D66B5497F2A66E1EDE20DCE88EE625DC84C235F709E9`；`../eaagp-001-003-audit-retro-2026-11-13.md` SHA256 `233EE01A858FBB80A6AC31C31C02771EF899DED9D8EA1B690E6663CC0091C080`。

### 13.1 裸 `execute` 别名有歧义

- **裁定**：裸 `execute` 不自动解析，记入 `ambiguousAliases`；代码和审计里一律写全名。
- **核对结果**：
  - `execute` **不在任何条目的 `aliases` 里**。按 `"execute"` 精确检索，注册表中只有 `ambiguousAliases` 第 199 行一处：`"execute": ["rbr.role.execute", "run.tool.invoke"]`。两个候选条目的 aliases 都不含它：`rbr.role.execute`（`reg:57`，aliases 为空）；`run.tool.invoke`（`reg:185`，aliases 为 `tool.execute`、`tool.invoke`、`gateway.mcp`）。
  - **已登记**：`ambiguousAliases`（`reg:196-200`）里已经有 `execute`（:199），与裁定一致，不需要改 JSON。同一处还有 `role.execute`（:198，对应 `rbr.role.execute`、`rbr.release.execute`）。
  - `governance/src`（不含 `.bak-*`）里**没有把裸 `'execute'` 当作动作名使用的地方**。唯一的全词命中是注释 `governance/src/policy.ts:5`（`action=read|write|execute|*`），那是 casbin 策略的 action 取值说明，不是注册表 Action 名。

### 13.2 代理侧 `GW_EGRESS_*` 原因码只写代理日志

- **裁定**：一期**有条件接受**。条件：代理日志必须带 tenant、principal、requestId，能和 `authz_log` 关联，并纳入审计保留。二期把拒绝类原因码回写 `authz_log`。
- **编号出入，需要 Manager 确认**：Manager 指令写的是「D-15 S4」。但在 GW 方案 §8.2 里，`GW_EGRESS_*` 是否纳入原因码统一提案登记为 **S6**（`GW-D15-live-env-test-plan-2026-11-13.md:182`）；S4（同文件 :180）是方案 C 的实现口径。本节按内容登记，编号以 Manager 确认为准。
- **原因码来源**：GW 方案里没有完整的原因码列表，只在 :90（ENF-07，`GW_EGRESS_PORT_DENIED`，代理本地拒绝，不调网关）、:78 和 :136（代理本地端口／格式拒绝只记代理日志）提到。代码里实际出现的原因码（`gw-egress-proxy.mjs`）如下：

| 原因码 | 行 |
|---|---|
| `GW_EGRESS_GATEWAY_URL_INVALID` | :39 |
| `GW_EGRESS_GATEWAY_UNAVAILABLE` | :68、:71 |
| `GW_EGRESS_PINNED_IP_MISSING` | :97 |
| `GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED` | :110 |
| `GW_EGRESS_PORT_DENIED` | :115-116、:151-152 |
| `GW_EGRESS_UPSTREAM_FAILED` | :134、:169 |
| `GW_EGRESS_CONNECT_TARGET_INVALID` | :145 |

- **现状与条件的差距**（只读核对，未改代码）：
  - 代理日志 `emit(...)` 共有三处：:99 带 `requestId`，:115、:151 不带。三处都**不带 tenant 和 principal**。
  - :110、:145、:134、:169 这几个拒绝或失败分支没有调用 `emit`。
  - 所以一期接受的条件目前**尚未满足**，需 GW 补齐后由 QA 验证。审计保留按 H-SEC-05 的口径纳入。

### 13.3 对账待办：网关没有映射 `mkt.tool.execute`

- **依据**：复盘 `../eaagp-001-003-audit-retro-2026-11-13.md:68` 原文：「**ADR-0010／TC-GW-01/02**：网关 `server:tool`、egress 判定尚未与 `mkt.tool.execute`／`run.tool.invoke` 和审计 reasonCode 对账。D-4 无冲突（三包均未引入 Higress）。」
- **核对**：`mkt.tool.execute`（`reg:150`，R3，aliases 为空）在 `governance/src` 中没有引用。网关 MCP 判定的审计 action 是 `gateway.mcp`（`gateway.ts:553`、`:567`），已作为别名挂到 `run.tool.invoke`（`reg:185`）。`mkt.tool.execute` 与 `run.tool.invoke` 的分工尚未对账。
- **归属**：SEC 与 GW 在 TC-D3-SEC-05 内对账。本次不改代码和 JSON。
- **retirements**：维持 17:37 的口径（§11 第 4 条），不写。

### 13.4 Manager 确认（2026-11-13 18:14）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。本节更正 §13.2，与 §13.2 不一致之处以本节为准。

1. **编号更正**：§13.2 中 `GW_EGRESS_*` 原因码一项对应的编号更正为 D-15 **S6**（`../EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md:182`，即把 `GW_EGRESS_*` 纳入原因码统一提案的那一项），不是 S4。本文第 334 行末尾「本节按内容登记，编号以 Manager 确认为准。」一句及该行「编号出入，需要 Manager 确认」的待确认状态**自本条起失效**，以本条为准。
2. **(b) 当前状态**：一期**有条件接受，条件尚未满足**（与本文第 350 行一致）。Manager 已给 GW 开卡，要求补齐代理日志的 tenant、principal、requestId 字段，以及拒绝分支的日志（§13.2 所列 `gw-egress-proxy.mjs` :99、:115、:151 的 `emit` 缺字段，:110、:134、:145、:169 分支未写日志）。须等 GW 补完、QA 验证通过后，条件才算满足。
- **补注（2026-11-13 18:20，追加人：SEC（Grok Bot 执行者））**：§13.4 第 2 条所说的「Manager 已给 GW 开卡」，卡号为 **TC-GW-02-LOG**（补齐代理日志的 tenant／principal／requestId 字段和拒绝分支日志）。18:14 的确认由 Manager 补记在 decision-log 的「18:12–18:16」一节（补记进行中，以 decision-log 为准）。

## 14. Manager 裁定（2026-11-13 19:26）：方案 C 授予侧在 AUTH_DISABLED 下的口径

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：Manager 2026-11-13 19:26 裁定（decision-log「19:26 裁定」一节；仓库当前 HEAD 为 `b8fabba`，19:26 裁定已入库。QA 补验开始时的 HEAD `ed88711` 只作对照，不以之回退）。本节是口径登记，并清 QA 对授予侧条件①的补验条件。禁止自授、目标用户有效性、审计与事务的代码实现仍属 TC-SEC-06，本段不把该卡的代码或测试写入仓库。

### 14.1 单租户校验在 AUTH_DISABLED 下仍然生效（当前 policy.ts 已实现）

- 当前 `governance/src/policy.ts`（写入本轮注释前 SHA256 `5F46CDA761568E918DDEB41C6F2C44F5A8DD0C186C7D13BB28354D97C5358B57`；本轮只在授予侧注释块插入说明，不改任何可执行语句）**不读取** `AUTH_DISABLED`，也不读取任何环境变量。
- 写入本轮注释后复核：`rg -n -i "auth_disabled|process\.env|DEPLOYMENT_ENV|NODE_ENV" governance/src/policy.ts` 只命中本轮插入的注释（`:20-23`），可执行语句中 0 处读取这些变量。
- 授予路径（注释插入后的行号）：`POST /roles/assign` 处理函数在 `:76`；`:79` 对 `isSingleTenantGrantRole(b?.role)` 无条件判定，`:80` 调用 `singleTenantGrantDenial`，`:81` 拒绝时返回 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，之后才在 `:83-85` 执行 `INSERT INTO role_assignment`。中间没有任何按环境、身份或开关跳过单租户检查的分支。
- 因此 `AUTH_DISABLED=true` 时，单租户检查仍然生效。对照：使用侧 `gateway.ts:199` 定义 `authDisabled()`，并在 `:210` 等处直接放行；授予侧没有这类旁路。`index.ts:72` 在 `AUTH_DISABLED === 'true'` 时给请求注入 `{ userId: 'dev', roles: ['admin'] }` 后返回；方案 C 只看目标用户的成员资格，不看调用者，因此照常拦截。
- 测试依据：`governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs`（SHA256 `08EFC53E0A593CB518D2472EE82C44D37252AFE82782D6E152C619B32E45BD06`）。在 `AUTH_DISABLED=true` 下：给有 2 个 active 租户的用户授予 `tenant-gateway-admin`，返回 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED` 并写拒绝审计；只有 1 个租户的用户授予成功。该文件已在用户电脑上通过，并计入 2026-11-13 的串行全量（357/357）。
- 独立说明（本轮未改）：`.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md`（SHA256 `C1A99EF376C37AD72773902D897D0947CF9FE1F30047CDD1D30F71BA7D39121E`）。说明：该文件中 `index.ts:69` 是较早核对的行号；当前仓库该注入语句在 `index.ts:72`，以本节为准。
- 生产环境仍禁止启用 `AUTH_DISABLED`。代码强制条件是 `DEPLOYMENT_ENV=production`（`governance/src/production-config.ts:5-7`，由 `index.ts:53` 调用 `assertProductionConfig()`，import 在 `:51`）。未设置该变量时，代码层暂无强制（`auth-security.test.mjs:50` 对此有断言）。此项为已登记的 N3（§7.1 第 6 条，本文第 23、166 行）。

### 14.2 AUTH_DISABLED 下跳过与仍然生效的检查（19:26 裁定全文）

口径定为两条（与 decision-log 19:26 原文一致）：

1. **调用者身份检查**跟随 `auth.ts:102` 的 `requireTenantAdmin`：`AUTH_DISABLED=true` 时跳过（该函数在 `:102` 直接 `return true`）。该模式没有真实身份，生产环境禁止启用（见 14.1 的 N3）。
2. **以下检查在 `AUTH_DISABLED` 下仍然生效**：单租户校验（沿 19:07 口径，见 14.1，当前 policy.ts 已实现）、禁止自授（包括 `index.ts:72` 注入的 `dev` 身份）、目标用户有效性、审计与事务。

第 1 条，以及第 2 条中除单租户校验以外的三项，其代码实现和对应的 `AUTH_DISABLED=true` 测试属 TC-SEC-06，等本批（授予侧注释与本节）经 QA 核对、随授予侧提交之后再写入仓库。本段只登记口径，不提前落地该卡。

### 14.3 TC-SEC-06 落地（P0，SEC，2026-11-13；按 19:18 / 19:23 / 19:26 裁定写入仓库）

> 只追加，不改上文（第 1–388 行，含 §14.1–14.2）。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。写入基准：本地 HEAD `2689d49`（授予侧 AUTH_DISABLED 注释与 §14.1–14.2 已入库；push 当时尚未成功，以本地 HEAD 为准）。本段登记本卡已落地的实现与返回码变更；不改独立说明 `sec-05-auth-disabled-note-2026-11-13.md`。TC-SEC-07（`POST /policy` 调用者校验）本轮不做。

#### 14.3.1 已落地的授予与成员路径

1. **一期只允许平台管理员（角色 `admin`）授予角色。** `tenant-admin` 是 `tenant-gateway-admin` 的旧名，不具备授予权；以二者之一作为调用者访问 `POST /roles/assign`，返回 403 `AUTHZ_DENIED`。
2. **白名单** `operator` / `sec-responder` / `automation-operator` 本期不实现，只在 14.3.4 登记为二期草案。
3. **所有角色都不能自授**，平台管理员和 `AUTH_DISABLED` 下的 `dev` 身份也不例外，返回 403 `ROLE_SELF_GRANT_FORBIDDEN`。breakglass 不在本卡范围。
4. **允许审计与授予写在同一事务里**；审计写失败整体回滚，返回 503 `AUTHZ_AUDIT_UNAVAILABLE`。测试核实回滚后 `role_assignment` 无残留。
5. **加入成员被拒**时，审计 action 用 `sec.membership.manage`（不是 `sec.role.grant`）。
6. **目标用户不存在或不是 active**：400 `ROLE_GRANT_INVALID`，并写拒绝审计。
7. **授予与加入**都放进事务，并对该 `userId` 取 `pg_advisory_xact_lock`（命名空间常量 `ROLE_TENANT_LOCK_NAMESPACE=61306`）。
8. **成功授予也写审计**（`sec.role.grant`，`allowed=true`，reason `PLATFORM_ADMIN`）。
9. **四个新错误码**保留：`ROLE_SELF_GRANT_FORBIDDEN`（403）、`ROLE_GRANT_HUMAN_ONLY`（403）、`ROLE_GRANT_INVALID`（400）、`AUTHZ_AUDIT_UNAVAILABLE`（503），纳入 §7 错误码统一提案。
10. **角色名归一化**：`INSERT` 使用去掉首尾空白后的值，不转小写（现有角色匹配区分大小写，转小写等于扩权）。

#### 14.3.2 返回码变更（Manager 19:23）

- **缺 `userId` 或 `role`**：一律 400 `ROLE_GRANT_INVALID` 并写拒绝审计，方案 C 角色也一样。这是相对授予侧待提交/已入库版（缺 userId 且为方案 C 角色时返回 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`）的返回码变更。`sec-role-grant-single-tenant.test.mjs` 第 7 例已同步修改。
- **判定顺序**：先查调用者身份，不是平台 admin 先返回 403（或未认证 401、节点/服务身份 403 `ROLE_GRANT_HUMAN_ONLY`）；再校验参数，参数不对返回 400。`AUTH_DISABLED=true` 时跳过调用者身份检查（见 14.2），参数与后续检查照常。
- **读取成员资格 / 目标用户查询失败**：fail-closed，403 `AUTHZ_DENIED`（同样是返回码变更：授予侧旧实现对此返回 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`）。服务端打 error 日志，写明原因并带 `requestId`；审计还能写时也写拒绝审计。

#### 14.3.3 已知项与已知限制

- **停用用户等收缩路径一期不加 advisory lock**（DELETE 成员、`/auth/revoke` 等只收缩权限）。记为已知项。
- **自授判断只比较 userId**（去空白、转小写）。同一自然人使用多个账号时识别不出来，记为已知限制；识别同一自然人的多个账号放到二期，和身份源打通一起做。
- **权限点映射接入时须同步扩充拦截列表**（沿 19:07 第 6 条）。授予侧（`SINGLE_TENANT_GRANT_ROLES`）与成员侧（auth.ts PUT）除角色名外，还要覆盖 `gateway.rules.write`、`sec.gatewayrules.manage` 等权限点，以及能推导出这些权限点的角色。当前权限点没有授予入口，一期只拦角色。

#### 14.3.4 二期草案（本期不实现）

- 租户级授予人：二期再定专门的授予人角色（不复用 `tenant-admin` / `tenant-gateway-admin`），只能给恰好只属于本租户的用户授权。
- 租户级可授予角色白名单草案：`operator`、`sec-responder`、`automation-operator`（fail-closed 白名单，不用黑名单）。
- 前置：二期方案 A（`role_assignment` 加 `tenant_id`，§11 第 2 条）落地后再评估。
- 同一自然人多账号识别：与身份源打通一起做（见 14.3.3）。

#### 14.3.5 AUTH_DISABLED 测试（19:26；补充 14.2）

- 调用者身份检查在 `AUTH_DISABLED` 下跳过、以及禁止自授（含 `dev`）、目标用户有效性、审计与事务、单租户、成员侧拦截：由本卡新测试 `governance/test/sec-role-grant-caller.test.mjs` 各设一条 `AUTH_DISABLED=true` 用例覆盖。
- 单租户在 `AUTH_DISABLED` 下仍然生效的已提交独立测试 `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs`（`08EFC53E…`）本卡未改。
- 14.1–14.2 的口径正文未改。

## 15. TC-SEC-07 落地（P0，SEC，2026-11-13；Manager 19:18 裁定，写入时口径已定）

> 只追加，不改上文（第 1–430 行，含 §14 全部已提交正文）。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。写入基准：本地 HEAD `9122ed6`（父提交 `dd1cbb4`，TC-SEC-06 已入库；本卡不包含 9122ed6 的决策日志补记）。本段不改决策日志和独立说明。本轮未改 `action-registry.json`。

### 15.1 已落地的 `POST /policy` 调用者校验

1. **一期只允许平台管理员（角色 `admin`）写入策略。** 非平台 admin 返回 403 `AUTHZ_DENIED`；未认证返回 401 `HUMAN_IDENTITY_REQUIRED`（与授予路径惯例一致）；节点 / 服务身份返回 403 `POLICY_WRITE_HUMAN_ONLY`。
2. **允许和拒绝都写 `authz_log`。** 审计 action 使用已有登记项 `sec.policy.write`（`action-registry.json:94`，R2，alias `policy.write`，resource 字段为 `PolicyVersion`）。本卡不新增独立权限点，不改登记表（Manager 已裁定）。
3. **允许审计与 `INSERT INTO policy` 写在同一事务里**；审计写失败整体回滚，返回 503 `AUTHZ_AUDIT_UNAVAILABLE`，策略表无残留。拒绝审计在事务外写，写失败不吞掉拒绝。不加授予路径的 `pg_advisory_xact_lock`（策略行不以某个 `userId` 为对象，表上也没有按 (subject, resource, action) 的唯一约束）。
4. **缺 `subject` / `resource` / `action`**：在通过调用者校验之后返回 400 `POLICY_WRITE_INVALID` 并写拒绝审计（`policy` 表这三列是 NOT NULL，见 `db/schema.sql:55-61`）。判定顺序与 TC-SEC-06 相同：先身份，后参数。
5. **本卡登记的新错误码（将并入 §7 错误码统一提案）：** `POLICY_WRITE_HUMAN_ONLY`（403）、`POLICY_WRITE_INVALID`（400）。沿用已有码：`AUTHZ_DENIED`（403）、`HUMAN_IDENTITY_REQUIRED`（401）、`AUTHZ_AUDIT_UNAVAILABLE`（503）。

### 15.2 AUTH_DISABLED 口径（与 TC-SEC-06 / `requireTenantAdmin` / 19:26 裁定对齐）

1. **调用者身份检查在 `AUTH_DISABLED=true` 下跳过**（跟随 `auth.ts` 的 `requireTenantAdmin`）。该模式会注入 `dev`/`admin`（`index.ts:72`），且生产环境禁止启用（N3）。
2. **允许 / 拒绝审计和 fail-closed 在 `AUTH_DISABLED` 下仍然生效**：审计失败仍返回 503 并回滚策略写入。
3. 上述两条由新测试 `governance/test/sec-policy-write-caller.test.mjs` 各设一条 `AUTH_DISABLED=true` 用例覆盖。
