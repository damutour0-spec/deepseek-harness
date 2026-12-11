# TC-D3-ARC-04 第三轮 + DRAFT-ARC-OQ-01 只读设计复验报告（2026-11-13）

- 结论：**PASS**（无阻断条件；附注记与建议后续）
- 复核时间：2026-11-13 17:39（Asia/Shanghai，UTC+8）
- 复核方：QA模块（只读设计 QA）
- 送审方：架构师
- 对象：TC-D3-ARC-04（EAAGP-003 对齐 H-12）第三轮更正注 + 补充注（D-20，17:31）+ DRAFT-ARC-OQ-01；均未提交
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`，HEAD `d6004710fef50ad1264b4fa4ac6321e740b1d62d`
- 约束遵守：未修改任何被审文件或备份；未 commit/push；未碰 docker/compose；未跑 PG 测试；只新建本报告；未干扰并行 QA（RUN 09b、SEC 拆分）。`decision-log-2026-11-13.md` 等为工作区未提交文件，本报告只按工作区可见文本核对，li 确认一律写为「decision-log 记载为…」。

---

## 0. 结论摘要

第三轮对齐注、D-20 补充注与新建 OQ 方案页：前文与对应备份逐字节一致（只追加），无 BOM，架构师追加段均为 LF。引用的 file:line 与原文逐字一致（抽查及第三轮/D-20/OQ 页全部代码与决策引用）。CANCELLED「取消 + SP3」已能在 `decision-log-2026-11-13.md:277-284` 找到正式记载；checklist :271 与 task-order :154 的旧句「只适用 SP3」仍保留在原文中（只追加规则），但已被 SEC「更正注二」替代，且与架构师 D-20 注、decision-log :279 一致（SEC 更正注二正文由另一份 QA 专门复验，本报告只做冲突对齐说明）。D-20 对本稿 :137/:138 的作废指向正确；两段 10s 宽限与 `node-agent.mjs` / `task-run-review.ts` 默认值一致，与 OQ 离线方案页无口径冲突。

SEC 所称「架构师 17:29 在 checklist 追加的 ARC-04 段含一行非 UTF-8 乱码」：全文件及 :294 均为严格 UTF-8 合法、内容正常；GBK/`Get-Content` 默认代码页误读可复现乱码。**不列为条件，只注记读取方式。** 详见第 3.4 节。

---

## 1. 追加关系、编码、SHA256

比较方法：以较旧文件的全部字节为前缀，与较新文件前缀逐字节比较；并计算整文件 SHA256。所有被审正文与备份均为 **无 BOM** 的 UTF-8。

### 1.1 草稿 `arc-draft-003-h12-diff-2026-11-13.md`

链 1706 → 1710 → 1729 → 1733 → 现文件，**每步 PREFIX_IDENTICAL=True，只追加**。全文 LF，无 CRLF。

| 版本 | 字节 | 行数 | SHA256 | 相对上一版 |
|---|---:|---:|---|---|
| `.bak-20261113-1706` | 12352 | 69 | `9BEA60B8334AEADA557808150FA092ADFAFA19EEBD7214AD547371B4B282B706` | — |
| `.bak-20261113-1710` | 13948 | 78 | `1155B8E6FBCF03CC40C4313C7B92964BF128F540FCBC435458BAC1C3A7735B64` | +9 行 / +1596 B，L70-78，LF |
| `.bak-20261113-1729` | 22808 | 150 | `165C1F9D834BB5DF8CA82C56F9195435090ED840F7996745C2678801A7582BA7` | +72 行 / +8860 B，L79-150，LF |
| `.bak-20261113-1733` | 35479 | 254 | `7EB15B31D25C5A3B7627C2FDCA6085893A3E53CCF87A3190D253E46FE451908C` | +104 行 / +12671 B，L151-254（17:07 裁定 + 17:22 更正注），LF |
| 现文件（17:33:41） | 38486 | 276 | `BE693185C927436171BCA3EEB4430C43CB6F4E03C0E7E424209DF83326E55DC8` | +22 行 / +3007 B，L255-276（补充注 D-20），LF |

`bak-1733` 的长度、SHA256、mtime（17:29:24）与本轮开始前看到的「17:22 更正注完成后的现文件」一致。

### 1.2 `human-decision-checklist.md`（多方备份链，须按时间顺序读）

该文件原为纯 CRLF。本轮涉及三方追加，备份文件名并不能单独代表「谁追加了什么」，时间顺序如下（mtime 均为 Asia/Shanghai）：

| 顺序 | 文件 | mtime | 字节 | 行数 | 换行 | SHA256 | 说明 |
|---|---|---|---:|---:|---|---|---|
| 1 | `.bak-20261113-1729` | 17:11:36 | 23025 | 282 | CRLF=282 | `022FBB08E3D838688B7C55DD15D5CC1E35FE7E4CAEFE8889E242C3B9DF136C0B` | SEC-01 引用注更正（L267-282）之后的基线 |
| 2 | `.bak-20261113-cancelscope` | 17:29:25 | 25466 | 305 | CRLF=282 + LF=23 | `87EAC5EF307DFA558B593282E373F53AEFEF08E910B7F88C0E5BE2F8F980D1F9` | **架构师** 17:29 追加 ARC-04 更正注 L283-305（23 行，全部 LF）之后、SEC 更正注二之前。文件名表示 SEC 追加前的备份 |
| 3 | `.bak-20261113-1733` | 17:33:07 | 27617 | 317 | CRLF=294 + LF=23 | `0A17EDF63C28FF4BE992AE7B38252AB3DB8765ADB7B9D86C6DEB324C082203D5` | **SEC** 更正注二 L306-317（12 行，全部 CRLF）之后、D-20 之前 |
| 4 | 现文件 | 17:33:43 | 28946 | 331 | CRLF=294 + LF=37 | `DAE57EADF0742F870B20F649E5FBB49C2215ADD507763225843116AFFDF49ECC` | **架构师** 补充注 D-20 L318-331（14 行，全部 LF） |

逐步前缀比较：**1729→cancelscope→1733→现文件 每步 PREFIX_IDENTICAL=True，只追加，0 删除**。无 BOM。整链 1729→现文件亦前缀一致（+49 行 / +5921 B）。

混合换行情况（注记，不升格为条件）：

- 原文件（至 L282）保持 CRLF，与 1729 备份逐字节相同。
- 架构师两段追加（L283-305、L318-331）均为 LF，符合「追加段 LF」要求。
- SEC 更正注二（L306-317）为 CRLF，与原文件风格一致。该段由另一份 QA 专门复验。
- 因此现文件为混合换行（294 CRLF + 37 LF），是「保留前文 CRLF + 架构师追加 LF + SEC 追加 CRLF」的自然结果，前文未被改写成 LF。

另：`.bak-20261113-1703` / `-1711` 属更早 SEC-01 中间插入链（1703→1711 前缀并不相同，已知），不在本轮「只追加」范围内。

### 1.3 `architecture-design-package.md`、`sequence-diagrams.md`

两文件原文已是 LF。链 1729 → 1733 → 现文件均为 PREFIX_IDENTICAL=True，只追加，无 BOM，追加段 LF。

| 文件 | 版本 | 字节 | 行数 | SHA256 | 追加范围 |
|---|---|---:|---:|---|---|
| ADP | `.bak-20261113-1729` | 21952 | 251 | `6259048527FA5B7D1D6E293FA1313C621C0D8083D5AD2642272269D44419A2DC` | — |
| ADP | `.bak-20261113-1733` | 23879 | 269 | `C895908D26B0D90E9356AD4F45218AE937CB2A8547F75B5FA5AD367380AB73C8` | L252-269（ARC-04 17:22 注，+18 行 / +1927 B，LF） |
| ADP | 现文件 | 24843 | 279 | `978AA4F38FB4B98AA0763ED84DF16F49548A3126632C9C83E35A625C05BBC219` | L270-279（D-20，+10 行 / +964 B，LF） |
| SD | `.bak-20261113-1729` | 12311 | 278 | `839526E3BDDCE3D0484D464625843E5C266DC780434DA54772236A837A37B221` | — |
| SD | `.bak-20261113-1733` | 13717 | 292 | `C8CD192D8D5AD46BBB00F7BE56EEA0C6A010E5620621B388F92BCB3FC8774713` | L279-292（ARC-04 17:22 注，+14 行 / +1406 B，LF） |
| SD | 现文件 | 14397 | 300 | `8677C085D2C29166A481A940D977B6A9D1B7A157583E05992B15E34F6C8F99F6` | L293-300（D-20，+8 行 / +680 B，LF） |

17:22 更正注（草稿 L154）所记 ADP/SD SHA256 前缀 `6259048527FA5B7D`、`839526E3BDDCE3D0`，与当时（追加前）文件及 QA 报告 `qa-t4-cgate-cond1-correction-reverify-2026-11-13.md:126-127` 全文哈希一致。现文件哈希已因末尾追加而变化，属预期。

此前归架构师的 ADP:116-117、SD:166-167 两处冲突：原行未改，已在各自文件 ARC-04 更正注（ADP:263-269、SD:290-292）给出改读口径，并与草稿 17:22 更正注第 3 节一致。

### 1.4 其他相关文件（供对照，非本轮架构师四文件送审主体）

| 文件 | 字节 | 行数 | 换行 | SHA256 | 备注 |
|---|---:|---:|---|---|---|
| `arc-draft-oq-offline-lease-expiry-2026-11-13.md` | 7270 | 74 | 全 LF | `8EAE94F7FC3B122DA0EE1F2B1BC74EF7A8380D9009E04DFFA017B00461716606` | 新建，无 BOM |
| `task-order.md` 现文件 | 21106 | 176 | 全 LF | `F566CB314EE25ADE2C0659FA6CA164462B6B63BD0282071456BFFCE1602D6F8A` | `.bak-cancelscope`（19016 B / 164 行，SHA256 `FC4A0C5DA14E605258A522CCF18B2B96E1F2FED82566873221F6A393B4830D3D`）→ 现文件只追加 L165-176（SEC 更正注二，LF）。由另一份 QA 复验 |
| `decision-log-2026-11-13.md` 工作区 | 23445 | 289 | 全 LF | `A34B1A644E25FC0D62EDCA9B48E76B6F2955E8C0A76F055DA573547DDBB1E3C5` | git 状态为已修改未提交（Architect 草稿已如实写明） |

---

## 2. 引用的行号与原文片段

核对范围：草稿全文重点（H-12 基准表、17:07 裁定、17:22 更正注、D-20 补充注）、三份 003 文件末尾更正注/补充注、OQ 方案页；代码引用对照工作区当前文件。抽查结果如下，**未发现把行号指错或把原文片段写错的情况**。

已逐字命中的关键引用（节选）：

- H-12 `:16/:34-39/:38/:43`、状态 `:6` CONFIRMED：宽限句「超过宽限（OQ-50=10 秒，H-4）自动升级 SP3，并记 `TERMINATED_UNCERTAIN`；证据截止仍为 OQ-51=30 秒」、暂停句、「取消映射保持 D1/D2 不变」均与原文一致。**H-12 文件本身仍是单段宽限原文，未被改写**（见注记）。
- `adopted-decisions.md:15-17`（C3/D1/D2）、`:89`「**H-4** \| **OQ-50=10s / OQ-51=30s**」。
- `decision-log-2026-11-13.md:3` CONFIRMED；`:144-148` 标题与「影响：TC-RUN-09 的 SP3 路径保持 `CANCELLED`」原文一致；`:277-289` 见第 3 节。
- `four-experiments-2026-11-13.md:117`「超过 grace（OQ-50=10 s）才升级 SP2/SP3」。
- `immediate-termination.md:151-160`，含 `:160`「到期未回传 → 服务端置 `TERMINATED_UNCERTAIN` + 告警」。
- `docs/adr/0012-immediate-termination.md:15`「离线：Lease 到期 fail-closed……」（原文行首有序号「3. 」，OQ 摘录省略序号，正文一致）；`0009-session-resource-delivery.md:14` 含 Lease/TTL；`0010-tool-gateway-toolgrant.md:30` 待决含 OQ-38（离线）。
- checklist `:17`「H-SEC-04」「R3 永不离线」；`:80-83`、`:91`、`:175`「可暂停运行发送 pause／cancel」、`:271`、`:281/:282`、`:294/:295/:305/:307-317/:311` 均与现文件一致。
- ADP `:116/:117`、SD `:166-167/:168` 原文片段与更正注改读对象一致。
- `governance/src/task-run-state.ts`（SHA256 `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC`，与 SEC 更正注二记载相同）：`:12-13/:14/:28-29/:31-35/:39-42/:46-48/:51-54/:63`（含 `LEASE_EXPIRED`、无 `TERMINATED_PARTIAL`、无 `OFFLINE_HALTED`、`SLOT_OCCUPYING_STATUSES` 含 RUNNING/DISPATCHING/CANCEL_REQUESTED）。
- `governance/src/task-run-review.ts`：`:50-51` 两常量 10_000 / 30_000；`:210` 类型含 `TERMINATED_UNCERTAIN`；`:475/:490/:532/:626/:657`（函数自 657 起，653 为注释，草稿 L245 已自行更正 RUN 说明 :34 的起点）；`:704-706` 非 `AWAITING_REVIEW` 返回 409 `TERMINATION_NOT_APPLICABLE_IN_STATE`；`:734` `finalStatus: 'TERMINATED'`；生产写入三条均为 `'TERMINATED'`；`requestTermination` 仅被 `:987`、`:1015` 两个 HTTP 入口调用。
- `governance/src/fleet-v1.ts`（SHA256 `150BAA84944F78DDB13C8B84730E573ACFA1D42331C75EB09FE3E8F8DDD67236`，与 SEC 更正注二记载相同）：`:148` 心跳；`:471-472` `RUN_INVALID_TRANSITION`；`:503` pause 409；`:505-507` resume 同口径；`:521/:559/:562/:565` cancel / authz_log / CANCEL_REQUESTED / cancelled；`:647` 实例态含 `'offline'`。
- `governance/src/tool-studio.ts:27` `timeoutMs: 30000`。
- `governance/src/lease-v1.ts:45-52` verify 只计算 `expired`，不写 `task_run`，无 sweep。
- `node-agent/node-agent.mjs:50-53` 两个 `?? 10000` 及注释；`:296-313`、`:622-635`、`:644/:721/:740` 均上报 `` `/task-runs/${task.id}/cancelled` ``；`:683` 仅为 `ctxlease.` 上下文投递，未调用 `/api/v1/leases`。
- `node-agent/resident.mjs:84` `status: 'offline'`（只读核对，未改文件）。
- `run-oq-arc04-2026-11-13.md:34`「入口已具备、调用方待接」；`:54`「一期「取消 / SP3 强杀」路径终态保持 `CANCELLED`」；`:103` 无 45s 常量（代码检索 `45000`/`45s` 无命中）；`:117` 为第 4 节第 2 条（离线 Lease 到期）。节标题在 `:112`，OQ 页把节名写在 `:117` 旁，属轻微附着位置不精确，内容仍是第 2 条。
- QA 补验报告 `:122/:126-127` 标题与两个全文 SHA256 一致。
- 原型 `pd-run/prototype/index.html:424`、`ui-state-matrix.md:96` 的 `OFFLINE_HALTED` 为 Lease 态，代码中检索不到该标识。

过时描述（注记，不否决当时追加的准确性）：草稿 17:22 更正注 L129 写旧接口 `governance/src/tasks.ts:66-70`「仍会迁移状态，不返回 409」。**当前工作区**该段已改为 TC-RUN-09b 口径，`:66-70` 对 `/tasks/:id/resume` 直接 409 `PAUSE_NOT_SUPPORTED`，不再 `transition`。该条写于 17:22 注中，D-20 未改上文，属历史附带发现已过时。并行 RUN 09b 正在对此做测试复验，本报告不展开。

---

## 3. CANCELLED 适用范围、Manager / D-20 出处、与 SEC 更正注二的对齐

### 3.1 只能以文件可见文本为准的出处

- **§6 原文**（`decision-log-2026-11-13.md:144-148`）字面只覆盖「SP3 强杀后的终止码」「TC-RUN-09 的 SP3 路径」。这一点与早先 QA 认可 SEC 更正注（checklist:271、task-order:154「只适用 SP3」）所用依据相同。
- **正式扩范围记载**在同文件 **L277-284**，标题为「Manager 裁定 2026-11-13 **17:30** — CANCELLED 适用范围（ARC-04 / RUN OQ）」。`:279` 原文：「§6（:144-148）的 CANCELLED 终态适用于：取消路径（RUNNING→CANCEL_REQUESTED→节点 POST /cancelled，fleet-v1.ts:521-565）与 SP3 强杀路径。与现有代码一致。」`:280` 复核到期/驳回及 `AWAITING_REVIEW` 下外部终止保持 TERMINATED 链。`:281` 一期不新增 `OFFLINE_HALTED`；`TERMINATED_PARTIAL` 是标志；`TERMINATED_UNCERTAIN` 一期不写入。`:284`：「本条为 Manager 澄清，li 在 001–003 验收时一并确认。」
- 架构师第三轮注（17:22）把扩范围写为「Manager 17:22 裁定」。工作区 **没有** 独立于架构师转述、时间戳为 17:22 的 Manager 原文文件。可核验的正式条目是上述 **17:30** 记载。内容（取消路径 + SP3）与 17:22 注一致；D-20 补充注已改指 `:277-284`。
- **D-20**：decision-log `:286` 标题「D-20 宽限期口径（Human CONFIRMED，2026-11-13 17:31）」；`:288` 记载为「D-20（li 2026-11-13 17:31 确认）：修订 H-12:38 单段宽限。撤权强杀采用两段宽限：SP1 停止后等 10s（node-agent.mjs SP1_STOP_GRACE_MS），SP2 shutdown 后等 10s（OQ-50），然后 SP3 强杀；证据 30s 截止（OQ-51）。与现有代码一致，不改代码。上轮“不采用 SP2/SP3”的裁定作废。」`:289` 取代上节「宽限期口径……待 li 决定」一条。草稿 L262 对 `:288` 的引文逐字一致；L263 对 `:289` 的引文内容一致，仅引号形态为 ‘…’ 而非原文 “…”。
- 本报告不把架构师「已由 Human（li）采纳」写成独立事实，只采用「decision-log 记载为 Human CONFIRMED / li 2026-11-13 17:31 确认」。CANCELLED 范围按 `:284` 仍待 li 在 001–003 验收时一并确认，草稿 L276 已如实写出。

### 3.2 与 SEC 更正注二的一致性（SEC 正文由另一份 QA 复验）

对照对象：checklist L306-317（CRLF，基线备份 `.bak-20261113-cancelscope`）、task-order L165-176（LF，基线备份 `.bak-cancelscope`）。本报告不代替对该两段的专项编码/引用复验，只核对其与架构师各注、decision-log :277-284 是否冲突。

- checklist `:271`、task-order `:154` **原文仍写**「只适用于 SP3」（只追加，未改原行），这是预期痕迹，不是未更正。
- SEC 更正注二自我声明「替代」上述两句，改为「`CANCELLED` 覆盖两条路径」（取消路径 `RUNNING → CANCEL_REQUESTED → CANCELLED` + SP3 强杀路径），并列出走 TERMINATED 链、不记 `CANCELLED` 的情形（复核到期/驳回直达边；`AWAITING_REVIEW` 下外部终止）。这与 decision-log `:279-280` 及架构师 17:22 注（checklist `:297-298`）、D-20 注（checklist `:330-331`，明确点名第 307-317 行 / 第 311 行）**口径一致**。
- 因此：**不需要再把「请 SEC 追加更正」列为条件**。架构师 17:22 注里「请 SEC 追加更正」一句作为历史文本保留，已被 D-20 注闭合。

### 3.3 D-20 对 :137/:138 的作废声明与第三轮生效行号

- 草稿现文件 L137 确为「6. 分歧 E 定稿」中「`four-experiments-…:117`……中的“SP2/SP3”不采用」；L138 确有「**本稿不写定值**」。这两句属于 17:07 裁定段，不是 17:22 段。D-20 补充注 L274 作废这两句，并指出 L244 的建议（改读为依次升级 SP2、SP3 并入账）已由 D-20 实现。**指向正确，与 decision-log `:288`「上轮“不采用 SP2/SP3”的裁定作废」一致。**
- 第三轮据此生效的行号核对通过：草稿 L183（冲突 #1 / checklist :82 两段 10s）、L185（冲突 #3 / 10s+10s+30s）、L204（ADP 安全点升级顺序）、L226（开放项 #2）。checklist D-20 所指 L294、L295、L305 正确。ADP D-20 所指 L265 正确。SD 的 ARC-04 注未写宽限数值，D-20 声明「只作同步」属实。

### 3.4 SEC 所称 ARC-04 段「非 UTF-8 乱码」（含 :294 独立复核）

核查对象：架构师 17:29 追加的 checklist L283-305（23 行，全部 LF；该段在 cancelscope / 1733 / 现文件中 2441 字节完全相同）。架构师补充称重点在 :294，并称全文严格 UTF-8 合法、现文件 SHA256 前缀 `DAE57EADF0742F87`，GBK 可复现乱码，推测为 PowerShell 5.1 `Get-Content` 未加 `-Encoding UTF8`。本轮按该说明独立复核，不采用转述。

**严格 UTF-8：**

- Python `bytes.decode('utf-8', 'strict')`：全文件 **OK**。
- PowerShell `[System.Text.UTF8Encoding]::new($false, $true)`（`throwOnInvalidBytes=true`）：**OK**，解码得到 17169 个字符 / 28946 字节。
- 无 BOM、无 U+FFFD、无非法字节。

**当前 SHA256（文件在 D-20 之后未被再追加）：**

- 现文件 mtime 2026-11-13 17:33:43（Asia/Shanghai），28946 字节，331 行。
- SHA256 `DAE57EADF0742F870B20F649E5FBB49C2215ADD507763225843116AFFDF49ECC`，前缀 **`DAE57EADF0742F87`**，与架构师所说一致。
- 备份链：1729（282 行，`022FBB08E3D83868…`）→ cancelscope（305 行，`87EAC5EF307DFA55…`，含 L283-305）→ 1733（317 行，`0A17EDF63C28FF4B…`，含 SEC 更正注二）→ 现文件（再追加 D-20 L318-331）。现文件哈希对应该最终状态，不是 17:29 当时（cancelscope）的哈希。

**L294（重点行）：** 换行为 **LF**，正文 254 字节，`strict` UTF-8 **OK**。文本为：

```
1. **第 81 行「高风险终止上限」**：“≤45s（含宽限）”改为引用 **10s 停止宽限（SP1→SP2）+ 10s 终止宽限（SP2→SP3，OQ-50）+ 30s 证据截止（OQ-51）**。“超期转 `TERMINATED_UNCERTAIN`”按第 3 条处理。
```

十六进制（不含行尾 LF）：

```
312E202A2AE7ACAC20383120E8A18CE3808CE9AB98E9A38EE999A9E7BB88E6ADA2E4B88AE99990E3808D2A2AEFBC9AE2809CE289A4343573EFBC88E590ABE5AEBDE99990EFBC89E2809DE694B9E4B8BAE5BC95E794A8202A2A31307320E5819CE6ADA2E5AEBDE99990EFBC88535031E28692535032EFBC892B2031307320E7BB88E6ADA2E5AEBDE99990EFBC88535032E28692535033EFBC8C4F512D3530EFBC892B2033307320E8AF81E68DAEE688AAE6ADA2EFBC884F512D3531EFBC892A2AE38082E2809CE8B685E69C9FE8BDAC20605445524D494E415445445F554E4345525441494E60E2809DE68C89E7ACAC203320E69DA1E5A484E79086E38082
```

内容正常（中文、弯引号 `E2 80 9C/9D`、`≤` `E2 89 A4`、箭头 `E2 86 92` 均为合法 UTF-8）。同段 L289/L292 另有节号 `§`（U+00A7，`C2 A7`），亦为合法符号，不是非法字节。

**L283-331 换行分布**（与「混合换行」描述一致）：

- L283-305（架构师 ARC-04 17:29，23 行）：全部 **LF**
- L306-317（SEC 更正注二，12 行）：全部 **CRLF**
- L318-331（架构师 D-20，14 行）：全部 **LF**
- 小计：LF=37，CRLF=12。全文为 CRLF=294 + LF=37。

**GBK 误读可复现乱码：** 对 L294 正文做 `gbk`/`gb2312`/`gb18030` 的 strict 解码均失败（`byte 0xac in position 7: illegal multibyte sequence`，对应 UTF-8「第」`E7 AC AC` 的第三个字节）。`errors='replace'` 下出现「绗� 81 琛……」类乱码。全文件 GBK strict 亦失败。这与「以系统默认代码页（PowerShell 5.1 `Get-Content` 未加 `-Encoding UTF8`）阅读 UTF-8 文件」的机制相符。**文件本身不是非 UTF-8。**

**结论：乱码不列为条件，只注记读取方式。** 阅读/展示该文件须使用 UTF-8（例如 `Get-Content -Encoding UTF8`，或 `[System.Text.UTF8Encoding]::new($false,$true)`）。

---

## 4. OQ-50 / OQ-51 编号归属

在 `.tasks` 下检索 `OQ-\d+`：编号连续 1–51（另有个别 `OQ-3` 写法），**最大为 OQ-51，无 OQ-52 及以上，无重号。**

- **OQ-50**：终止宽限 10s（H-4），权威记载 `adopted-decisions.md:89`；`p6-new-oq-and-renumber.md` 亦登记为「终止宽限」。
- **OQ-51**：终止证据截止 30s（H-4），同上。
- **DRAFT-ARC-OQ-01** 是新问题（节点离线且 Lease 到期时的终态与收口权），草稿 L249 与方案页 L3 均写「正式 OQ 号待 Manager 发」，**未占用 OQ-50/51**，归属模块按正文为 ARC（登记）+ RUN/控制面实现，待 Manager 发号（按现有最大号，下一号应为 OQ-52）。无冲突。

仓库 `docs/adr/0012-immediate-termination.md` 等亦引用 OQ-50/51，语义与 H-4 一致。

---

## 5. OQ 离线 Lease 到期方案页 vs 代码

方案页（74 行，LF，无 BOM）对「一期未实现」的代码描述与现状一致：

- 控制面 `requestTermination` 只接受 `AWAITING_REVIEW`（`task-run-review.ts:704-706`）；`CANCELLED` 只能从 `CANCEL_REQUESTED` 转入并由 `/cancelled` 上报（`task-run-state.ts:29`，`fleet-v1.ts:565`）。
- Lease verify 到期只在查询时计算，不改 TaskRun（`lease-v1.ts:45-52`）。
- 节点离线记在实例/节点层（`resident.mjs:84`，`fleet-v1.ts:647`），三种状态占用槽位（`task-run-state.ts:46-48`），不会自动结束。
- 现有边：`TERMINATION_REQUESTED` 可自 RUNNING/DISPATCHING/AWAITING_REVIEW（`:31`）；`TERMINATED_UNCERTAIN` 只自 `TERMINATING`（`:34`）；无 `CANCEL_REQUESTED → TERMINATION_REQUESTED`、无 `RUNNING → CANCELLED` 直达边。系统原因已有 `LEASE_EXPIRED`（`:63`）。迟到 `/cancelled` 会因转移守卫 409（`fleet-v1.ts:471-472`）。
- 检索 `governance/src` 的 `sweep|setInterval`：除方案页已列的 `automation/dispatch.ts:314`（`sweepQueueTtl`，另有 `:714` 路由）和 `outbox.ts:66` 外，还有 `governance/src/node-agent.ts:21/:56`（骨架节点心跳，不收口 TaskRun）。方案页写「只命中」两处，检索陈述不完整，**结论「都与 TaskRun 无关」仍成立**（注记）。

无代码依据、但作为方案选项/推荐写出、不伪装成已实现的断言（可接受）：选项 3 建议控制面 sweep、放宽 `requestTermination`、新增 `CANCEL_REQUESTED→TERMINATION_REQUESTED`、迟到证据事件，并推荐终态 `TERMINATED_UNCERTAIN`。这些在正文标为「需新增」。

与刚入账口径的张力（注记，不是方案页错误）：decision-log `:281` 与 17:22 注写「`TERMINATED_UNCERTAIN` 一期不写入」；选项 3 若被采纳将成为一期首次写入。方案页 L52 已写明该风险，并提交 li 拍板（decision-log `:282` 亦把该 OQ 交给验收拍板）。草稿 L276 称「DRAFT-ARC-OQ-01 不涉及宽限数值，不受影响」——对 D-20 两段 10s 而言成立；离线场景本就走不到节点 SP 链。

方案页 L31 仍写「Manager 2026-11-13 17:22 裁定」并引 §6 `:144`，未改指已入账的 `:277-284`。内容（`CANCELLED` 只用于取消和 SP3）已与 17:30 记载一致。建议架构师后续只追加出处，不作为本轮阻断条件。

---

## 6. 两段 10s 宽限 vs 代码、OQ 页

- 代码默认值：`node-agent/node-agent.mjs:53` `DSH_SP1_STOP_GRACE_MS ?? 10000`（SP1→SP2），`:51` `DSH_TERMINATION_GRACE_MS ?? 10000`（SP2→SP3）；`task-run-review.ts:50-51` 记录用 10_000 / 30_000。行为链 `:622-635`、`:304-313` 与 D-20 记载的两段升级一致。`task-run-state.ts` 只定义状态边，不含宽限毫秒数，无矛盾。
- H-12 `:38` 原文仍是「一段宽限后自动升级 SP3」。decision-log 记载 D-20 修订该口径、不改代码；H-12 源文件尚未回写（与 §6 覆盖 `TERMINATED_UNCERTAIN` 的处理方式相同）。注记，由 Manager 决定是否在 H-12 原文追加覆盖注。
- 10s 停止宽限此前在决策记录中无出处（草稿 L243 已指出，当时属实）；现 decision-log 记载其出处为 D-20 `:288`。OQ-50 仍只表示终止宽限 10s，OQ-51 仍只表示证据截止 30s，编号不变。
- 与 OQ 离线方案页：无宽限数值冲突。离线时控制面无法执行 SP 链（方案页 L30），两段宽限不适用该场景。

---

## 7. 条件 / 注记 / 建议后续

**阻断条件：无。**

建议后续（非阻断，不阻止本轮 PASS）：

1. 架构师可在 OQ 方案页末尾追加：CANCELLED 范围与两段宽限的正式出处为 `decision-log-2026-11-13.md:277-284` 与 `:286-289`（勿再只写 17:22 转述）。
2. H-12 `:38` 单段原文是否在该文件追加覆盖注，由 Manager 决定（口径已在 D-20 记载）。
3. CANCELLED 扩范围按 decision-log `:284` 记载，仍待 li 在 001–003 验收时一并确认；DRAFT-ARC-OQ-01 正式号待 Manager 发。

注记：

1. checklist 现为混合换行（原 CRLF + 架构师追加 LF + SEC 更正注二 CRLF），前文与备份逐字节一致，不影响阅读与只追加规则。
2. li 相关确认以 decision-log 可见记载为准；本报告未把架构师转述当作独立证据。
3. 草稿 17:22 注 L129 对 `tasks.ts:66-70` 的「仍会迁移状态」描述相对**当前**工作区已过时（该接口现已 409）；不追溯否决 17:22 当时的附带发现。
4. OQ 页对 `sweep|setInterval`「只命中两处」不完整，漏列 `governance/src/node-agent.ts` 心跳定时器，不影响「无 TaskRun 收口」结论。
5. `TERMINATED_UNCERTAIN`「一期不写入」与 OQ 选项 3 推荐首次写入，是留给 li 拍板的开放项，方案页已标明风险。
6. `decision-log-2026-11-13.md` 工作区未提交，SHA256 以本报告记录的工作区版本为准。
7. checklist 现文件严格 UTF-8 合法（Python strict 与 `[UTF8Encoding]::new($false,$true)` 均通过），SHA256 前缀 `DAE57EADF0742F87`。L294 内容正常。用 GBK 或 PowerShell 5.1 `Get-Content` 不加 `-Encoding UTF8` 可读出乱码，属读取方式问题，不是文件损坏。L289/L292 的 `§`（`C2 A7`）亦为合法 UTF-8。
8. 本报告不代替对 SEC 更正注二（checklist L306-317、task-order L165-176）的专项 QA。

---

## 8. 命令与环境摘要

- 主机：`DESKTOP-FM5A8SQ`（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`）；先 `chcp 65001`；未使用 `>` 重定向写文件。
- `git rev-parse --abbrev-ref HEAD` → `feat/eaagp001-ontology-skill`
- `git rev-parse HEAD` → `d6004710fef50ad1264b4fa4ac6321e740b1d62d`
- 前缀比较与 SHA256、换行/BOM 统计由 Python 对原始字节计算（`hashlib.sha256`，CRLF/LF 扫描）。
- 引用核对：对目标文件按 UTF-8 拆行，核对行号与摘录子串；并对 `governance/src`、`node-agent` 检索 `OFFLINE_HALTED`、`sweep|setInterval`、`lease`、`45000|45s`。
- 编码核查：对 checklist L283-305 做 strict UTF-8 解码与逐字符分类，并打印 L289/L292 十六进制。

本报告一次写成，UTF-8 无 BOM，LF 换行。
