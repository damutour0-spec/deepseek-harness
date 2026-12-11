# QA 独立复验报告：SEC-03 + 更正注二 + SEC-05 + TC-GW-P1-02

- 复验方：QA模块（只读独立复验，D-16）
- 送验方：SEC模块
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 报告时间：2026-11-13 18:08（Asia/Shanghai，UTC+8）
- 证据目录：`.tasks/review/EAAGP-003/evidence-qa-sec03-20261113/`
- 本报告为新建文件；未修改被验文件与备份；未 commit / push；未触碰 docker/compose、`node-agent/resident.mjs`、`governance/src/skill-studio.ts`。

## 1. 结论

| 项 | 结论 | 条件 / 主要注记 |
|---|---|---|
| SEC-03（注册表、矩阵、对账文档、schema、机读脚本） | **PASS** | 见 §7 注记（新 deprecated 条目的替代写在矩阵正文，JSON `retirements` 未收录；`bak-1725` 基线不是 HEAD） |
| SEC-01 更正注二（CANCELLED 范围） | **PASS** | SEC 自述的 checklist「当前」哈希实为 `bak-1733`（更正注二刚追加完、Architect D-20 之前）；现文件在其后严格追加了 D-20，更正注二正文未被改写 |
| SEC-05（权限点映射接入前只按角色生效） | **有条件 PASS** | 追加与代码核对成立；Manager「17:37」裁定**仅 SEC 转述**，未在 `decision-log-2026-11-13.md` 或其他 Manager 落盘文件中独立见到 |
| TC-GW-P1-02 文档增补（§12 / §12.0–12.2、矩阵 §6） | **PASS** | `gateway.ts` 哈希与行号核对成立；`:268` 是读取 `sessionId`，写入 `claimedSessionId` 在 `:271`（语义正确，行号略宽） |
| Manager 17:47 裁定落盘（§12.3、矩阵 L363） | **有条件 PASS** | 只追加链与行号成立；该裁定**仅 SEC 转述**，未见独立出处 |
| QA 旧报告 L3 更正 | 已追加 | 原文未改；原 F1–F3 **PASS** 结论不变 |
| governance 全量回归 | **PASS** | `--test-concurrency=1`：254 tests / 254 pass / 0 fail；`tsc --noEmit` 退出 0。QA 未另跑默认并发全量（见 §8） |

**总评：** 送验文档与代码一致性整体成立，可按批次进入后续提交流程。需要 Manager 知情的两点是：17:37 / 17:47 两则「Manager 裁定」目前只出现在 SEC 自己追加的文档里；更正注二的哈希表述对应当时的 `bak-1733`，不是追加 D-20 之后的工作区文件。

## 2. 复验范围与环境

- 范围：SEC-03 注册表/schema/矩阵/对账/t4-cgate 措辞更正/p1-review-gate 追加；checklist 与 task-order 的更正注二；随后并入的 SEC-05、TC-GW-P1-02（含 17:47 定案注）；QA 对旧 F1–F3 报告 L3 的追加更正；以及 governance 类型检查与全量测试。
- GW P1-01 / P1-02 **代码本身**由另一份 QA 报告复验，本报告只核对 SEC 文档与当时工作区代码是否一致。
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0，PATH 首位。
- 全量开始时 HEAD：`3c1ed6f13e196fb191a02134ed87810a2e46baff`（`feat(sec): SEC F1-F3 resource revocation ...`，2026-11-13 17:45:17 +0800）。
- 跑测期间（18:04:19 +0800）仓库另提交了 `390e113d315cb63a751977a0bd8fd67e859df064`（`fix(run): TC-RUN-09b ...`）。本轮全量已 254/254，未因该提交再跑一轮。
- 机读脚本一律在证据目录副本上执行，**未在仓库工作副本运行**（避免改写 `validation/results`、`scenario-validation-report.md`、`manager-design-acceptance-results.json`、`cross-domain-joint-review-results.json`）。

## 3. SEC-03 静态与语义

### 3.1 文件哈希、增删、编码（与 SEC 自述一致）

`git -c core.autocrlf=false diff --no-index --numstat`；全部无 BOM，非法 UTF-8 = 0。

| 文件 | 链 | SHA256（全长） | numstat | 换行 | 只追加？ |
|---|---|---|---|---|---|
| `action-registry.json` | bak-1725 → bak-1735 | `436D04915E9CA614D390C90F440F3397B059B8E00EC3B683F815147BB4F41F14` → `C5E2C094249AB1AD56383285242BB970EE31C47A479CB9F15F0FB71D2BBB49DD` | 18/9 | LF | 否（JSON 就地改） |
| 同上 | bak-1735 → 当前 | → `077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194` | 1/1 | LF | 否；仅给 `sec.gatewayrules.manage` 补别名 `gateway.rules.write` |
| `action-registry.schema.json` | bak-1725 → 当前 | `F4B01E66B1EC809DCB85269321A882E7DA7E688EABA95E503341CCC2C4DFC0AE` → `CB50D1DC7C9F90248BB9513700BCC12F04415148ED7902A0879B4F1BFAA3994A` | 2/1 | LF | 否；顶层 `status` 枚举改为 `proposed`/`frozen`，并插入可选 `owner` 枚举 |
| `permission-matrix.md` | bak-1725 → bak-1735 → bak-sec05（SEC-03 当时终稿） | `7ADBF7AA…F00A` → `07455F36…9197` → `D8B0C1181C1A2058D0D362576A9FFCBE6BC783319F236D9725A2F51B6F29661D` | 37/0，再 15/0 | LF | 是（严格字节前缀） |
| `p1-review-gate.md` | bak-1725 → 当前 | `809BC6FBBFF9F83D3DB21A8FD4EBB8633A77ABE6EA7B800777E8B76E068F6669` → `2F35F002F37BE923DC5620B69FF0B5A023561399A440DAB41A3DD150478C0AED` | 13/0 | LF | 是 |
| `t4-cgate-delivery-report.md`（未跟踪） | bak-1725 → 当前 | `378C7AAD4AA1072CEA07F643B0DFDF8E9F338BCE24579482DCFD952708690326` → `63C11C441BC1E11C48B4090BF202167C1336CBB2F3BD1037AF5BBE67C7EEA2CA` | 22/0 | LF | 是（§7 措辞更正） |
| `sec-03-reconcile-2026-11-13.md`（新文件） | 新建 / bak-1735 | `FA2EFA406FB485693CACB0C3BB3D6E4232D2DA59CD6ECF3C60EFD036F85B0B70`（188 行） | — | LF | 新建 |
| 同上 | bak-1735 → bak-sec05（§10） | → `A14B8919E2A5587C06A0214D332A48AF678C4DE767D7A45E6B47E1B48E0E1A0C` | 59/0（L189–247） | LF | 是 |

`action-registry.json` 的 9 行删除，一一对应 SEC 所称的就地改行（别名增补或改为 `deprecated`），外加 9 条新 canonical，故 18 插入 / 9 删除；其后 1/1 是补 `gateway.rules.write` 别名。条目数 **171→180**，无 canonical 重复，无 alias 互撞或与 canonical 冲突（`ambiguousAliases` 与 uniqueness 检查均为空冲突）。

**基线注记：** `bak-1725` **不等于** 当时 git HEAD（registry HEAD vs bak-1725 为 76/5，schema 21/4，矩阵 82/5）。SEC-03 的对比基线是 17:25 工作区，其中已包含更早未提交改动，不是从 `3c1ed6f` / 更早 HEAD 干净检出。这不构成否定，但提交时需要按工作区基线而不是「相对 HEAD 的完整 diff」来理解。

### 3.2 新条目、别名解析、风险与 deprecated

新增 9 条（与 SEC 终版行号及风险一致，已在矩阵中出现）：

- `sec.gatewayrules.manage` R3，别名 `gateway.rules.write`（1735→当前才补上）
- `sec.resourcerevocation.approve` R3 / `.breakglass` R3 / `.review` R2 / `.read` R1
- `sec.securityincident.create` R2，别名 `sec.security_incident.create`
- `mkt.listing.read` R1
- `mkt.resource.revoke` R2，别名 `mkt.resource.revoke.request`，owner=FLT
- `dsh.version.check` R1，别名 `gateway.dsh-version`，owner=GW

对 `governance/src` 中实际使用的权限/动作名（含 GW 未提交的 `gateway.ts`、已提交的 `sec-resource-revocation.ts` 等）做解析：SEC 点名的 `gateway.rules.write`、`sec.security_incident.create`、`mkt.resource.revoke.request`、`gateway.dsh-version`、`auto.dispatch.*`、`task.cancel` / `task.terminate` / `task.termination_request`、`gateway.mcp`、`gateway.egress` 等 **全部解析到 canonical**。

未解析到注册表、但属于事件名/schema/文件名的字符串（如 `automation.dispatch.created`、`eaagp.*.v1`）不计入权限点失败。另外三个名字 **有意未登记**（见 §6）：`gateway.rules.read`（`gateway.ts:327`）、`gateway.mask`（`:391`/`:402`）、`gateway.ratelimit`（`:425`/`:436`/`:448`），只出现在拒绝审计里。

本轮新标 `deprecated` 的 `mkt.package.read` / `mkt.package.publish` / `mkt.task.start` **没有** JSON `replacedBy`，也未写入 `retirements`（`retirements` 仍只覆盖 `mkt.install.*`）。替代关系写在 `permission-matrix.md:312-313`（`mkt.catalog.read`、`mkt.listing.read` / `mkt.listing.submit`；`mkt.session.create`）。不因此判 FAIL。

矩阵单行启发式「风险不一致」命中 L59、L313，经读原文为同格多动作 + 「R3 无离线签发」或「替代为…」造成的误报，不是新引入的登记错误。

### 3.3 Schema（Python `jsonschema` 4.26.0，Draft 2020-12）

安装位置仅证据目录 `evidence-qa-sec03-20261113/pylib`，未改用户全局环境。

- schema 自身通过 `Draft202012Validator.check_schema`
- 当前 `action-registry.json`：**0 错误**
- 正例：顶层 `status=frozen` 通过；条目 `owner=SEC` 通过
- 反例：顶层 `status=bogus` 被拒；条目 `owner=NOT_A_TEAM` 被拒；缺 `action` 被拒；条目 `status=bogus` 被拒
- 说明：条目级 `status` 枚举只有 `active`/`deprecated`，**条目**上写 `frozen`/`proposed` 会被拒。`frozen`/`proposed` 是**注册表顶层**字段。与 SEC「反例 frozen 通过、非法 status/owner 被拒」按顶层 `frozen` 理解一致。

### 3.4 四个机读脚本（仓库副本，未改工作区结果文件）

副本：`evidence-qa-sec03-20261113/sandbox-wt/`（工作区字节一致）与 `sandbox-head/`（`git archive HEAD`，用于对照 MGR-SEC-08）。日志在 `evidence-qa-sec03-20261113/script-logs/`。

| 脚本 | 结果 |
|---|---|
| `validation/run_validation.py --domain all` | **PASS**：EAAGP-001 schema 4/4 场景 14/14；EAAGP-002 4/4、13/13；EAAGP-003 4/4、**22/22**（SEC-19 加载 **180** 条，无重复/冲突） |
| `cross-domain-joint-review-check.py` | **7/7 PASS**，`overall=DESIGN_ALIGNED open=0` |
| `EAAGP-003/manager-design-acceptance-check.py` | **P1=0 P2=0**；`MGR-SEC-08` INFO **FAIL**（相对链接指向 `docs/`、`.tasks/approved/` 等，快照中不存在）。工作区副本 `checkedLinks=239`，HEAD 副本 `checkedLinks=191`（工作区多若干未跟踪 md），失败形态相同，**确认为基线同样失败**，不因此否定 SEC-03 |
| `EAAGP-004/validation/run_validation.py` | **schema=4/4 scenarios=18/18 overall=PASS** |

### 3.5 t4-cgate §7 复算

按报告给出的命令，在只读前提下对工作区文件复算：

- `idempotency-vector-mkt-draft.json` SHA256 `55b6e2c885fc36cfeabb5688e9e7b80a0d5f5ae8fb39bc44e6f520821878440c`（与报告一致）
- `validation/common.py` SHA256 `cfe4ea30f7e4912e44f595f15f405a6b1d17228fd472adadf56ec8e066f1899e`（与报告一致）
- MKT-IDEM-01～08 均为 `True`；MKT-IDEM-09-LEGACY-INSTALL-KEY-QUARANTINE 输出 `NO request/requestHash`

`governance/src` 与 `governance/test` **没有**读取 `action-registry.json`（grep 0 命中）。注册表一致性不能由 governance 测试代替，已由上述脚本覆盖。

## 4. 更正注二（CANCELLED 范围）

### 4.1 checklist 备份链（按内容时间，不是文件名排序）

`human-decision-checklist.md` 为 **混合换行**（原 CRLF，后来追加段有 LF）。无 BOM，文件级 UTF-8 合法。

| 步骤 | SHA256 | 行数 | 相对上一步 | 说明 |
|---|---|---|---|---|
| bak-1703 | `C613C7F420C583A54BB2CC17DBAD93BEEB900C8E78F4D59B6438E2191088CAD0` | 262，纯 CRLF | — | 更早基线 |
| bak-1711 | `AED788F5FB8C68D81017C87C3C1ED64D23C2CB30B16035E65637B5AEF238E9B0` | 265 | 3/0，**中间插入**（首异行 L91），非严格追加 | 更早 SEC-01 对齐注，非本轮 |
| bak-1729 | `022FBB08E3D838688B7C55DD15D5CC1E35FE7E4CAEFE8889E242C3B9DF136C0B` | 282，纯 CRLF | 17/0，L266–282，严格追加 | 更正注一（「只适用于 SP3」） |
| bak-cancelscope | `87EAC5EF307DFA558B593282E373F53AEFEF08E910B7F88C0E5BE2F8F980D1F9` | 305，混合（CRLF 282+LF 23） | 23/0，L283–305 **LF**，严格追加 | Architect ARC-04 更正注（17:22） |
| bak-1733 | `0A17EDF63C28FF4BE992AE7B38252AB3DB8765ADB7B9D86C6DEB324C082203D5` | 317，混合（CRLF 294+LF 23） | **12/0，L306–317 CRLF**，严格追加 | **即 SEC 更正注二**；SEC 所称「当前」哈希即此文件 |
| 当前 | `DAE57EADF0742F870B20F649E5FBB49C2215ADD507763225843116AFFDF49ECC` | 331，混合（CRLF 294+LF 37） | 14/0，L318–331 **LF**，严格追加 | Architect「补充注（D-20，17:31）」 |

结论：自 bak-1711 之后每一步都只追加，无人覆盖他人正文。SEC 自述 `87EAC5EF…→0A17EDF6…`、12/0、L306–317（CRLF）**对 bak-cancelscope→bak-1733 完全成立**；送审时工作区若已有 D-20，则「当前哈希」已过期，但不影响更正注二内容。D-20 正文（L331）也写明第 307–317 行已把「只适用 SP3」更正为覆盖两条路径。

ARC-04 的 23 行 LF 段（L283–305）已定位。SEC 称其中「含一行非 UTF-8 乱码」：对该段及当前文件做严格 UTF-8 解码，**未发现非法字节或 U+FFFD**。可见特殊字符为合法标点（如 U+2192、U+2013、弯引号）。乱码不能在 bak-cancelscope / bak-1733 / 当前文件中复现；该行若曾出现，亦非 SEC 本轮引入（SEC 未改 ARC-04 段，前缀核对成立）。

### 4.2 task-order.md

全程 LF、无 BOM。`bak-cancelscope` `FC4A0C5DA14E605258A522CCF18B2B96E1F2FED82566873221F6A393B4830D3D` → 当前 `F566CB314EE25ADE2C0659FA6CA164462B6B63BD0282071456BFFCE1602D6F8A`，**12/0，L165–176**，严格追加。L168 明确替代第 154 行「`CANCELLED` 只适用于 SP3 强杀路径」。

### 4.3 与代码、decision-log 的核对

现工作区（核对时）哈希与更正注二第 317 / 176 行所载一致：

- `governance/src/task-run-state.ts` SHA256 `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC`
- `governance/src/fleet-v1.ts` SHA256 `150BAA84944F78DDB13C8B84730E573ACFA1D42331C75EB09FE3E8F8DDD67236`

引用核对：

- `fleet-v1.ts:521-564` 为 `POST .../cancel`：校验身份与原因，写 `task_cancel_request`，`:559` 写 `authz_log` 且 `action='task.cancel'`，`:562` 转入 `CANCEL_REQUESTED`；`:565` 为 `POST .../cancelled` → `CANCELLED`。成立。
- `task-run-state.ts:28` `CANCEL_REQUESTED` 仅来自 `RUNNING`；`:29` `CANCELLED` 仅来自 `CANCEL_REQUESTED`。成立。
- `:33`、`:51-54` `REVIEW_DIRECT_TERMINATION_REASONS`（`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE` / `OUTPUT_DELIVERY_DENIED`）与 `:12-13`、`:31-33` 终止链，与注中「走 TERMINATED、不记 CANCELLED」一致。
- `task-run-review.ts:484-501` `expireReview` 将 TaskRun 直接标 `TERMINATED`，原因 `REVIEW_EXPIRED_NOT_EFFECTIVE`。成立。

与 `decision-log-2026-11-13.md:277-284`（CANCELLED 覆盖「取消路径 + SP3」）及 `:286-289`（D-20 两段 10s 宽限，Human CONFIRMED）一致。更正注二确实取代了更正注一在 checklist:271、task-order:154 的「只适用 SP3」口径。此前 QA 报告认可更正注一，本轮以更新后的 Manager / D-20 口径为准。

## 5. SEC-05

`sec-03-reconcile`：`bak-20261113-sec05` = 上一轮终稿 `A14B8919…1A0C` → 当时当前（后为 bak-gwp102）`BFA1323B384FA46128CC4F26896001BE3E37D246882ED3F5E6DD0BA0B1EE1588`，**21/0，L248–268（§11）**，严格追加，LF，无 BOM。

`permission-matrix.md`：`D8B0C118…661D` → `CA90EB121F9CEF8A58BACC33829C93775EA0E11204A57E9491745771715C7809`，**7/0，L342–348（§5 定案注）**，严格追加，LF，无 BOM。L279 原文未改，由文末注更正「也可以通过 `auth.permissions` 显式授予」。

**代码核对（生产路径不填 `auth.permissions`）：**

- `index.ts:69` `AUTH_DISABLED`：`{ userId, roles }`
- `index.ts:78` 服务 mTLS：`{ serviceId, serviceTenantId, fingerprint }`
- `index.ts:81` 节点登记、`:84` 已登记节点证书：均无 `permissions`
- `index.ts:96-101` Bearer/SSO：`{ userId, roles, tenantIds, defaultTenantId }`
- `governance/src` 生产代码中 **没有** 任何路径给 `req.auth.permissions` 赋值。`gateway.ts:180/:185` 与 `sec-resource-revocation.ts:371` 仅在字段已存在时读取；测试可注入（`sec-resource-revocation.test.mjs:49-52`、`gateway-rules-authz.test.mjs:130` 等）。与「接入映射前只按角色生效」一致。

在 `.tasks/review` 下检索「17:37」，除 SEC 自己追加的 `sec-03-reconcile-2026-11-13.md:249` 与 `permission-matrix.md:343` 外，**没有** decision-log 或其他 Manager 文档命中。故 Manager 17:37 裁定标为 **仅 SEC 转述**。

## 6. TC-GW-P1-02 与 17:47 定案注

`governance/src/gateway.ts` **仍为** SHA256 `16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308`，662 行，LF，无漂移。测试 `gateway-tenant-isolation.test.mjs` SHA256 `9C6E682BA72702FC7A08C9F35B5777C106AC1044537478B19D53ED0348740952`（347 行），与 §12 所述一致。

### 6.1 追加链（与 SEC 自述一致，全部严格追加、LF、无 BOM）

| 文件 | 步骤 | SHA256 | numstat |
|---|---|---|---|
| reconcile | bak-gwp102（=SEC-05 终稿 `BFA1323B…1588`）→ bak-gwp102r | `03B0A909779391540AA0388E226CFD858872022EA986B8B8A80DB951775F048F` | 39/0，L269–307（§12） |
| reconcile | bak-gwp102r → 当前 | `6CAE15AAEC55B5225F8973D554C8EBD0724249B60AD2E6D3182F241FD749258A` | 10/0，L308–317（§12.3） |
| 矩阵 | bak-gwp102（=`CA90EB12…7809`）→ bak-gwp102r | `7707C8560F268411D12EFFE461A23703BD5E1BC739C0CCE3480B31CD61AF4C3C` | 14/0，L349–362（§6） |
| 矩阵 | bak-gwp102r → 当前 | `766F1BDD7BBF577AF90806434723B9EB0ED043DB23788680E74BA9E37CB47032` | 1/0，L363（定案注，取代 L362 待定） |

完整只追加链（矩阵）：1725→1735→sec05→gwp102→gwp102r→现文件。reconcile 无 1725（新文件），链为 1735→sec05→gwp102→gwp102r→现文件。

### 6.2 行号与 §12.0 对照

已按当前 `gateway.ts` 逐条核对，§12.0 新旧行号对照**准确**：`:91` 权限点常量、`:94` `['tenant-gateway-admin','tenant-admin']`、`parseRuleResource` 自 `:105`、`decideRuleWrite` `:165-202`、`permissions.includes` `:180/:185`、全局规则 `:192-193`、400 `GATEWAY_RULE_TENANT_INVALID` `:190` 与 `:361`、`GET /gateway/rules` `:321`、`POST /gateway/rules` `:336`、写入审计 `:345`。`ruleVisibilityOf` `:207-220`、`canAccessRule` `:222-226`、`rateLimitTenantOf` `:232` 与矩阵 §6 一致。

审计动作名只出现在 `denyWithAudit`（`:295-314`）内：`gateway.rules.read` `:327`、`gateway.mask` `:391/:402`、`gateway.ratelimit` `:425/:436/:448`。成立。

`resolveCheckScope` `:262-293`：`:268` 读取 `body.sessionId` 到 `rawSession`，`:271` 写入 `claimedSessionId`，`:272` 固定 `sessionVerified: false`；类型在 `:258-259`；口径注释在 `:250`。SEC 写「写入 claimedSessionId（:268、:271）」——`:268` 是读取，写入在 `:271`，语义正确、行号略宽。

声称值写入：egress `:486`（拒绝）、`:500-501`（`...scope`）；mcp `:554`、`:568`；version check `:608`，注释 `:612`，拒绝审计 `:619`，判定审计 `:629`。测试 `:303`、`:329` 断言 `claimedSessionId`。全部成立。

角色口径：`:94` 将 `tenant-gateway-admin` 与 `tenant-admin` 列为等价角色；生产认证不填 `permissions`，故接入映射前规则写入**只按角色生效**（代码仍保留 `permissions.includes` 供测试注入）。与矩阵 §5 / §6 一致。`:73/:91` 注释仍写「待 SEC-03 登记」，§12.0 已指出实际已登记为别名、注释归 GW 修改，属实。

「17:47」同样只出现在 SEC 追加的 §12.3 与矩阵 L363，**仅 SEC 转述**。

## 7. QA 旧报告 L3 更正

文件：`.tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md`

- 备份：同名 `.bak-20261113-qa-l3`，SHA256 `3BA64ABA5915F6DCDF9B4B804BC29B9B968718D4AFA0F2B7BA537218A8B858FF`（15314 字节，原文件无结尾换行，LF，无 BOM）
- 追加后：SHA256 `94BA33D9496419AD74B0355D76F1DA8EAC6F9EED5DAE7D7FA2CE1D6FDADEF779`（16599 字节）
- 前缀与备份 **逐字节一致**；追加段 LF、无 BOM
- 过程注记：第一次用 PowerShell here-string 追加时，反引号被当成转义，附录出现控制字符。已从上述备份恢复前文，改用 Python 重新追加。**前文未被改写。**

更正内容：L110「显式权限点的路径已经可用」不准确——判定逻辑与测试注入存在，但生产认证路径（`index.ts:69/:78/:81/:84/:96-101`）不填充 `auth.permissions`，接入映射前仅按角色生效。**不改变原 PASS 结论。**

## 8. governance 类型检查与全量回归

跑测前 git 状态已落盘：`evidence-qa-sec03-20261113/git-status-at-gov-tests.txt`。当时未提交的治理代码主要包括：`governance/src/gateway.ts`（GW P1）、`automation/dispatch.ts` 及测试、`tasks.ts`（随后在 18:04:19 作为 390e113 提交）、`migrations.mjs`、`asset-production.ts`、`skills.ts`，以及未跟踪的 `sec-resource-revocation` 测试已随 3c1ed6f 提交、GW/MKT/RUN/FLT 等测试文件。`skill-studio.ts` 有未提交改动，**本 QA 未打开或修改该文件**。

- `cd governance; node_modules/typescript/bin/tsc --noEmit`：**退出 0**，stdout/stderr 空。日志：`tsc-noemit.log`。
- 全量命令（串行，应 GW 关于 embedded-postgres initdb 默认并发会互相卡死的说明）：

```text
cd governance
C:\Program Files\nodejs\node.exe --import tsx --test --test-reporter=tap --test-concurrency=1 test/*.test.mjs
```

- 开始：2026-11-13 18:03:14（Asia/Shanghai），PID 31484
- 汇总行：`# tests 254` / `# pass 254` / `# fail 0` / `# cancelled 0` / `# skipped 0` / `# duration_ms 192782.2788`（约 3 分 13 秒）
- TAP 日志 SHA256 `D121E37AFFB93C173D9EB830D104AA9F29ABD06BF431C14CDB970E4F688A850C`（UTF-8 无 BOM，LF，1980 行）；stderr 0 字节。路径：`gov-full-serial.tap.log`

**未另跑默认并发全量。** 理由：GW 明确要求全量必须 `--test-concurrency=1`；FLT 约 17:56 在脏工作区默认/并发条件下报 254/241/13，与「并发 initdb 卡死」的波动特征相符。本轮按要求只做串行对照，结果与 GW 所称工作区全量 254/254 一致，无需单文件重跑。若后续有人用默认并发再次得到失败，应先按环境波动、以 `--test-concurrency=1` 为准。

本轮 QA 进程未留下 `.pgdata-test-*`（测试自行清理；18:03 之后无新增残留目录）。报告撰写时机器上又出现其他代理的 node `--test` 与 postgres，**不是本轮遗留**，未删除任何非本 QA 创建的 `.pgdata-test-*`。

## 9. 合规

- 被验文件与备份只读；只新建本报告、证据目录及 QA 旧报告的备份+文末追加。
- 未 commit / push；未使用 git worktree / stash；未触碰 docker/compose、`node-agent/resident.mjs`、`governance/src/skill-studio.ts`。
- 四个会改写仓库结果的脚本只在证据目录副本运行。

## 10. 建议 Manager 知情（不阻断本轮文档 PASS/有条件 PASS）

1. 17:37、17:47 两则裁定请 Manager 在 decision-log 补记，或确认 SEC 转述无误后再当作已定案引用。
2. checklist 更正注二的哈希请以 `bak-1733` / 或更新为含 D-20 的当前哈希，避免提交说明写错「当前」对象。
3. `gateway.ts:73/:91` 注释仍写「待 SEC-03 登记」，与已登记别名不一致，归 GW 改注释。
4. 三个审计动作名按 §12.3 暂不进注册表；提交注册表时不要误把它们当成漏登权限点。
