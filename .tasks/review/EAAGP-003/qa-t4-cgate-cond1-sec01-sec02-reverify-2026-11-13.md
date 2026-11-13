# T4-CGATE 条件 1 / SEC-01 与 SEC-02 只读复验报告（2026-11-13）

- 角色：QA Agent（独立复验；只读，未修改任何被验文件，未删除备份）
- 范围：T4-CGATE 条件 1（Manager 指定，SEC-01 对齐注与三处原位引用注一并复验）以及 `permission-matrix.md` 末尾 SEC-02 登记
- 目录：`.tasks/review/EAAGP-003/`
- 时间：2026-11-13 17:05–17:11（Asia/Shanghai，UTC+8）
- 运行环境：li 的 Windows 电脑（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`）；PowerShell；未跑嵌入式 Postgres 测试，未触碰 docker，未 commit / push
- 条件 1 原文：`qa-t4-cgate.md:121`（见 §6）
- 本报告为新建文件；UTF-8 无 BOM、LF

> 只记录实际执行的结果。写报告前已重新检查 `human-decision-checklist.md` 状态。

---

## 1. 总体结论

**有条件 PASS。**

SEC-01 对齐注已追加在 `task-order.md:112-148`；条件 1 点名的三处原位引用注已分别插在 `human-decision-checklist.md:91-92`（对应原表 :80-83）、`:176`（原 :173 之后）和 `permission-matrix.md:239`（原 :238 之后）。对照各自备份，均为只追加、无删除，原文未改。SEC-02 登记已追加在 `permission-matrix.md:242-289`，并对代码出入作了如实记录。

本轮唯一条件：

1. **`human-decision-checklist.md:91` 范围写大，待更正注后补验。** 该引用注把第 80–83 行终止状态整体对齐到 `CANCELLED`，超出 `decision-log-2026-11-13.md` §6 第 144–148 行「仅覆盖 SP3 强杀路径」的范围；`TERMINATED` 终止链尚待 RUN 确认。写报告时尚未见到比 `bak-20261113-1703` 更新的备份，文末也还没有更正注。详见 §7。

SEC-02 所列出入 (a)–(e) 均不构成本轮条件，判断见 §8。

---

## 2. 改动范围与 diff 统计

命令：`git -c core.autocrlf=false --no-pager diff --no-index --stat/--numstat`（备份 vs 当前文件；另比较两份 permission-matrix 备份）。Git 对部分 LF 文件仍打印 “LF will be replaced by CRLF” 警告，统计以 `autocrlf=false` 的 `--numstat` 为准，并用逻辑行前缀比对交叉验证。

| 比较 | `--numstat`（插入/删除） | SEC 预期 | 判定 |
|---|---|---|---|
| `task-order.md.bak-20261113-1659` → `task-order.md` | **38/0** | 约 37/0 | 只有新增。实际 38 行含第 111 行空行，标题从第 112 行起至第 148 行，与「第 112–148 行为 SEC-01 对齐注」相符 |
| `human-decision-checklist.md.bak-20261113-1703` → `human-decision-checklist.md` | **3/0** | 3/0 | 一致。表后插 2 行（新 :91 引用注 + :92 空行），原 :173 之后插 1 行（新 :176） |
| `permission-matrix.md.bak-20261113-1702` → `permission-matrix.md` | **49/0** | 49/0 | 一致（SEC-02 追加 48 行 + 第 239 行引用注 1 行） |
| `permission-matrix.md.bak-20261113-1703` → `permission-matrix.md` | **1/0** | 1/0 | 一致，仅第 239 行引用注 |
| `permission-matrix.md.bak-20261113-1702` → `.bak-20261113-1703` | **48/0** | （SEC-02 追加） | 两份备份之差正好是 SEC-02 全文：1703 第 241 行为空行，第 242 行起为 `## SEC-02 登记（2026-11-13）` |

插入位置的前缀/后缀核对（逻辑行，UTF-8）：

- `task-order.md`：前 110 行与备份完全一致；第 111 行空行；第 112 行起为 SEC-01。
- `human-decision-checklist.md`：前 90 行与 `bak-1703` 完全一致；第 91–92 行为新插；第 175 行仍是原 :173「可暂停运行发送 pause／cancel」；第 176 行为新插引用注；第 177 行起与备份第 174 行起完全一致。
- `permission-matrix.md`：三份文件前 238 行完全一致；当前第 239 行为新插引用注；第 240 行起与 `bak-1703` 第 239 行起完全一致；`bak-1702` 全部 240 行与 `bak-1703` 前 240 行完全一致。

结论：三个被验文件都只有追加或插入，没有删除或改写原文。

---

## 3. SHA256 与前缀逐字节

`Get-FileHash` 在本机因参数解析未跑通，改用 Python `hashlib.sha256`（大写 hex）。

| 文件 | 字节长度 | SHA256 |
|---|---|---|
| `task-order.md.bak-20261113-1659` | **9864** | `3A5C6E17E64C308843C7B856D7EF17A89176E5589AD2C8AECC3BBA995F3B2F3B` |
| `task-order.md` | 16547 | `3916DEB304FD9B2D3409C1C73625286E6E5E176757F6E7DE88B6FC409DB7A81C` |
| `human-decision-checklist.md.bak-20261113-1703` | 19639 | `C613C7F420C583A54BB2CC17DBAD93BEEB900C8E78F4D59B6438E2191088CAD0` |
| `human-decision-checklist.md` | 20827 | `AED788F5FB8C68D81017C87C3C1ED64D23C2CB30B16035E65637B5AEF238E9B0` |
| `permission-matrix.md.bak-20261113-1702` | 37032 | `D15A137E06107EEED58E11C05E03C56806C358DA4F880AA2C50771E2A4149DB9` |
| `permission-matrix.md.bak-20261113-1703` | 45544 | `EF5EA80BDA50DC7D43007EEFB8A9210D04C39B0D85690CA9EB8CB022D191BB0D` |
| `permission-matrix.md` | 46063 | `7ADBF7AA0B00A78A488E2F8015B5AC8C925F7B92BA7F7362ADACDF53893DF00A` |

备份哈希以 `3A5C6E17` 开头、`2F3B` 结尾，与 SEC 陈述一致。备份长度恰好 9864 字节。当前 `task-order.md` 的前 9864 字节与备份逐字节相同（`identical=True`）；其后多出 6683 字节。接合处为原文件末尾 `…results.json) |` + `0A 0A 23 23`（LF、空行、再接 `## SEC-01`）。

---

## 4. 换行与 BOM

按原始字节统计 CR/LF/BOM（`0xEF 0xBB 0xBF`）。

| 文件 | BOM | CRLF | 单独 LF | 单独 CR | 风格 | 与备份/原文是否一致 |
|---|---|---|---|---|---|---|
| `task-order.md.bak-20261113-1659` | 无 | 0 | 110 | 0 | LF | — |
| `task-order.md` | 无 | 0 | 148 | 0 | LF | 新 38 行均为 LF，与原文一致，无混用 |
| `human-decision-checklist.md.bak-20261113-1703` | 无 | 262 | 0 | 0 | CRLF | — |
| `human-decision-checklist.md` | 无 | 265 | 0 | 0 | CRLF | 新 3 行均为 CRLF，整份无混用、无 BOM，与 SEC 陈述一致 |
| `permission-matrix.md.bak-20261113-1702` | 无 | 0 | 240 | 0 | LF | — |
| `permission-matrix.md.bak-20261113-1703` | 无 | 0 | 288 | 0 | LF | — |
| `permission-matrix.md` | 无 | 0 | 289 | 0 | LF | 新行均为 LF，与原文一致，无混用 |

未发现 CRLF/LF 混用，也未发现 BOM。

---

## 5. 引用行号核对表

来源文件定位：`decision-log-2026-11-13.md`、`h12-h13-execution-and-review-gate.md` 在 `.tasks/review/EAAGP-004-v2/decisions/`；`tc-d3-arc-03-r3-approval-vs-tool-gate-2026-11-13.md` 在 `.tasks/review/`；`action-registry.json` 在 `.tasks/review/EAAGP-003/`。

| 注中引用 | 实际位置与原文要点 | 判定 |
|---|---|---|
| decision-log 第 239–247 行 D-18 | `:239` 标题「D-18 确认（2026-11-13 15:34，UTC+8，Human CONFIRMED）」；`:242` 确认内容；`:244` 补充 1（fail-closed，`gatePoint=TOOL_CALL`，PR-41 同步逐次审批、TaskRun 保持 RUNNING、PEP 阻塞，或拒绝该次调用）；`:245` 补充 2（不复用 `mkt.automation.review`，走已登记 `sec.approval.request/decide/consume`，「不新增第 5 类 kind」，正式判定放 TC-D3-SEC-03）；`:246` 「003 口径注由 SEC 在 F1 之后随 SEC-01 追加」；`:247` CONFIRMED | **准确** |
| decision-log §6 第 144–148 行 | `:137` 为 `## 6. 补充记录`；`:144-148` 标题即「SP3 强杀后的终止码：一期沿用 `CANCELLED`」。问题针对「SP3 强杀后节点上报 `cancelled`，与超宽限升 SP3 → `TERMINATED_UNCERTAIN` 不一致」；决定是一期沿用 `CANCELLED`，不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造；影响写明「TC-RUN-09 的 SP3 路径保持 `CANCELLED`」 | **行号与引文准确**。该条只覆盖 SP3 强杀路径，不覆盖全部 `TERMINATED*` 终止链。第 91 行把范围写大，见 §7 |
| h12-h13 第 38 行 | 「超过宽限（OQ-50=10 秒，H-4）自动升级 SP3，并记 `TERMINATED_UNCERTAIN`」 | **准确**。SEC-01 写明已被 §6 覆盖，这一层关系成立，但被覆盖的也只是「超宽限升 SP3」这条路径 |
| h12-h13 第 39 行 | 「契约与界面不提供暂停：`/pause` 返回 409，界面不显示暂停按钮。「稍后继续」统一为停止后重新运行。」原文未限定「运行中」，也未写 `/paused` 或 `PAUSE_NOT_SUPPORTED` | **核心准确**。SEC-01 已披露「没有限定运行中」。`/paused` 与错误码来自另引的 `acceptance-2026-11-13.md:17`（「`/pause`、`/paused` → 409 `PAUSE_NOT_SUPPORTED`」）；「任何入口都不能发起暂停」见 `task-cards-2026-11-13.md:43-47`。补引成立，不是曲解 |
| h12-h13 第 58 行 | 「工具调用前的复核放到二期」 | **准确** |
| h12-h13 第 63 行 | 「无法挂起的本地工具仍按 PR-41 做同步逐次审批」 | **准确** |
| h12-h13 第 16、34–38、95 行（SEC-01 另引） | `:16` 决策表 SP1 拒新调用并让在途跑完 / SP2 `shutdown` / SP3 强杀本任务进程树；`:34-38` 落地约束同此，并含第 38 行终止码；`:95` 回写建议「SP1→SP2→SP3」 | **准确** |
| tc-d3-arc-03 第 10 行 | 结论「**不属于。**」 | **准确** |
| tc-d3-arc-03 第 24–29 行 | 边界划分表；`:27` 为 PR-41 同步逐次审批一期行；`:28` 为二期 `gatePoint=TOOL_CALL` 行 | **准确** |
| tc-d3-arc-03 第 33 行 | 要求 SEC 在 003 追加口径注，并写明「D-SEC-04 执行前审批为一期范围；二期工具调用闸门只新增挂起/恢复式复核」 | **准确**，与 SEC-01 §1 口径注表述一致 |
| tc-d3-arc-03 第 4、5、49 行（状态快照） | `:4` SEC 复核「未进行」；`:5`、`:49` 仍为 PROPOSED。该文件 `:52-54` 已有状态注，声明不改这些行 | **准确**（未改原行） |
| action-registry 第 96–99 行 | `sec.approval.request` R2、`sec.approval.decide` R3、`sec.approval.read` R1、`sec.approval.consume` R3，均为 `active` | **准确** |
| action-registry 第 130 行 | `mkt.automation.review`，`domain=mkt`、`resource=ReviewTask`、`risk=R2` | **准确** |
| decision-log 第 221、229 行仍保留 PROPOSED | 原 D-18 提案节标题 `:221` 仍带「（PROPOSED）」，`:229` 仍为「**PROPOSED**（待 SEC 复核后，再请 Human 确认）」；确认写在后续 `:239-247` | **准确**。SEC-01 未改这些行，留给 Manager，做法正确 |
| `task-order.md:35` D-SEC-04 | 「动作审批」：payloadHash、nonce、过期、撤权、重放、参数变化和业务结果核实 | **准确** |
| `p1-review-gate.md:3`、`:255` | `:3` 状态 `proposed`；`:255` 仍写「`mkt.automation.review`（复用）」 | **准确** |
| `data-contracts.schema.json` `$defs.approvalRequest.properties.kind` | 恰好 7 值：`action`、`release`、`market-install`、`break-glass`、`market-listing-review`、`market-agent-grant`、`market-automation-subscribe` | **准确**。「第 5 类」只对应原来 4 类、本注统一为「PR-41 不新增任何审批 kind」，属合理澄清，未超出原文 |
| `qa-t4-cgate.md:78`、`:79`、`:121` | `:78` SP 分级冲突；`:79` 终止状态冲突；`:121` 即条件 1 | **准确** |
| `architecture-design-package.md:116-117`、`sequence-diagrams.md:166-167` | `:116`「可暂停运行另发命令」；`:117` 仍写 `SP0`～`SP3` 与 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`；`:166-167` 仍为 pause / PAUSED | **冲突位置引述准确**。这两处没有原位引用注，SEC-01 已列出且声明「本节不改原文」。条件 1 点名的是清单与权限矩阵三处，不把这两处列为阻塞，只作备注 |
| SEC-01 仍引 checklist 第 173 行 | 对齐注写于 16:5x，当时 :173 是 pause 句；17:03 插入 :91-92 后，该句现为 **:175**。注中已声明「行号以 2026-11-13 16:5x 工作区文件为准」 | **当时准确，现已位移**。属时间戳行号，不判为错误，作备注 |

其他 SEC-01 / SEC-02 交叉引用（`decision-log:185` D-14、`:203-207` S3、`:231-237` S6、`:260-268` S4 CONFIRMED、handoff `:10-22` / `:16` / `:91`、`dispatch.ts` 行号、`task-run-review.ts:48` `SYSTEM_TERMINATION_ROLES = ['admin', 'automation-operator', 'system']`、`permission-matrix.md:69` / `:76` / `:232`）抽查均能对上。未展开阅读 `fleet-auth.ts`；SEC-02 写「`AUTH_DISABLED=true` 时 fleet-auth 直接采用选择器，见交接 G7」，而 handoff `:85` G7 原文是「`AUTH_DISABLED` 下租户取请求体」，措辞略有出入，不构成本轮条件。

---

## 6. 对 T4-CGATE 条件 1 的符合性判断

条件 1 原文见 `qa-t4-cgate.md:121`：

> 1. **口径对齐注（TC-D3-SEC-01）：** 在 `human-decision-checklist.md`（:80-83、:173）、`permission-matrix.md:238` 等处追加对齐注：TaskRun 不支持暂停（409）、SP1/SP2/SP3 按 H-12 映射、一期终止状态沿用 `CANCELLED`。可以随批 1 提交，也可以由 Human 明确接受「先提交、后追加」。

核对结果：

- **位置：** 点名的三处均已追加原位引用注，并回指 `task-order.md` 末尾 SEC-01。清单 :80-83 原文、:175（原 :173）原文、权限矩阵 :238 原文均未改。Manager 要求「SEC-01 和三处原位引用注一起复验」，二者都已落到工作区。
- **暂停（409）：** 清单 `:176`、权限矩阵 `:239` 均写明 TaskRun 不支持暂停，`/pause` 返回 409 `PAUSE_NOT_SUPPORTED`，「稍后继续」为停止后重跑；cancel 与 `rbr.release.pause` 不受影响。与 H-12 `:39`、TC-RUN-04 一致。
- **SP 映射：** 清单 `:91` 后半句「取消按 H-12 的 SP1→SP2→SP3 映射」方向正确，可与 SEC-01 §3 第 2 条一并成立（与表中 `SP0` 计时语义的冲突，对齐注已指向 H-12）。
- **一期终止状态 `CANCELLED`：** 注已写上，但清单 `:91` 把第 80–83 行整体映射到 `CANCELLED`，超出 §6 第 144–148 行范围，见 §7。这是本轮唯一条件。
- 本次是补齐条件 1 所要求的对齐注，不是「先提交、后追加」的豁免路径。

SEC-02 登记本身不是条件 1 的原文要求，但与本轮一并交付；登记为只追加，出入已照实录入，见 §8。

---

## 7. 待 SEC 更正注（清单第 91 行范围）

### 7.1 独立核实：第 91 行确实写大了

`human-decision-checklist.md:91` 原文（2026-11-13 17:11 复查时仍为此句）：

> 上表第 80–83 行的终止状态（`OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL`）与安全点分级（`SP0`～`SP3`），对 TaskRun 以对齐注为准：一期终止状态仍为 `CANCELLED`（[decision-log §6「SP3 强杀后的终止码：一期沿用 `CANCELLED`」](../EAAGP-004-v2/decisions/decision-log-2026-11-13.md)）；取消按 H-12 的 SP1→SP2→SP3 映射……

对应上表：

- `:80` 断线／离线：恢复后补记 `OFFLINE_HALTED→TERMINATED`（离线失败关闭路径，不是 SP3 强杀）
- `:81` 高风险终止上限：超期转 `TERMINATED_UNCERTAIN` 并进入人工补偿
- `:82` 安全点分级：`SP0`～`SP3`（映射问题与终止码不是同一件事）
- `:83` 终止宽限：超期 → `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`

`decision-log-2026-11-13.md:144-148`（§6）的决定范围更窄：只解决「SP3 强杀后节点上报 `cancelled`」与「超宽限自动升 SP3 → `TERMINATED_UNCERTAIN`」之间的冲突；明确影响是「TC-RUN-09 的 SP3 路径保持 `CANCELLED`」。它没有把离线 `OFFLINE_HALTED→TERMINATED`、高风险超期人工补偿，或宽限后的 `TERMINATED_PARTIAL` 一并改成 `CANCELLED`。这些 `TERMINATED*` 链是否以及如何收口，还需 RUN 确认。

因此，第 91 行把「第 80–83 行的终止状态」整体说成「一期终止状态仍为 `CANCELLED`」，**范围写大了**。Manager 的指出成立。SP 映射那半句可以保留；问题出在终止码的覆盖面。

相关备注（不另作独立条件）：`task-order.md` SEC-01 §3 第 3 条正文前半（「SP3 强杀后一期沿用 `CANCELLED`，不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造」）与 §6 一致，但同条末句「一期 TaskRun 终止状态按 `CANCELLED` 对齐」，并把清单第 80、81、83 行列为应对齐的冲突位置，存在同样的扩大解读。建议更正注同时回指或约束这一句，避免两处口径再分叉。

### 7.2 更正注状态（写报告前复查）

复查时间：2026-11-13 17:10–17:11（Asia/Shanghai，UTC+8）。

- `human-decision-checklist.md` 仍为 20827 字节、265 行、mtime `2026-11-13 17:03:38`；SHA256 仍为 `AED788F5…E9B0`；整份 CRLF、无 BOM。
- 同目录只有一份备份：`human-decision-checklist.md.bak-20261113-1703`（19639 字节，mtime `2026-11-12 09:52:31`）。**没有** `.bak-20261113-17xx` 且新于 1703 的文件。
- 第 91 行内容未变。文末第 241–265 行仍是原「汇总签批与后续门禁」，没有更正注。

**本项结论：待更正注后补验（不在本轮等待）。**

补验时应核对：先形成新备份且不删旧备份；不改第 91 行；只在文末追加；新行与全文均为 CRLF、无 BOM；对新备份 `git diff --no-index --numstat` 只有新增、没有删除；更正注把 `CANCELLED` 收回到 §6 第 144–148 行的 SP3 强杀路径，并写明其余 `TERMINATED` 终止链待 RUN 确认。

---

## 8. SEC-02 出入 (a)–(e) 判断

SEC-02 在 `permission-matrix.md:242-289`（`bak-1703` 已含此节；当前文件仅在其前多了第 239 行引用注）。下列判断均不把该项升格为本轮条件。

### (a) `auto.dispatch.replay` 只是审计动作名，不是独立权限

**只作备注，不构成本轮条件。** 不必单开新卡，归 TC-D3-SEC-03 登记时注明「审计/authz 动作名，非独立权限点」。

只读核对 `governance/src/automation/dispatch.ts`：`:85` `requireAutomation` 只放行 `admin`、`automation-operator`；`:582`、`:588` 把 `auto.dispatch.replay` 用作 `tenantFor` / `dispatchNotFound` 的 action 名，没有按权限点做策略判定。一期不拆角色、双人复核放二期，已见于 handoff `:16`、`:91` 与 decision-log `:205`。SEC-02 出入 b 的记录属实。

### (b) `authz_log` 只在跨租户拒绝时写，选择器被拒时记 `TENANT_MISMATCH`

**只作备注，不构成本轮条件。** 建议随既有契约对账跟踪，不必单开阻断卡。

只读核对（未跑测试）：

- `:103-109` `logTenantDeny` 的 `data_scope` **固定** `reason: 'TENANT_MISMATCH'`。
- 选择器被拒：`:119-126` 在 `singleTenant` 抛出 `TENANT_ACCESS_DENIED` 时会写日志，但 reason 仍是 `TENANT_MISMATCH`，与 HTTP 错误码不一致。SEC 所述属实。
- 按路径访问且对象确属其他租户：`:137-143` 写日志后返回 404 `DISPATCH_NOT_FOUND`。
- 角色不符 `:93` `AUTOMATION_FORBIDDEN`、节点/服务身份 `:89-90` `AUTOMATION_HUMAN_ONLY`、未认证 `:87` `UNAUTHORIZED`、对象确实不存在（`:137` 查无他租户行），以及 `singleTenant` 抛出非 `TENANT_ACCESS_DENIED` 的错误（SEC-02 列举的 `TENANT_MEMBERSHIP_REQUIRED` / `TENANT_SELECTION_REQUIRED`，本文件中无字面引用，应由 `fleet-auth` 抛出；`tenantFor` 只在 `TENANT_ACCESS_DENIED` 时记日志）——均不写 `authz_log`。

S8（handoff `:21`）要求的是「跨租户拒绝写 `authz_log`」，代码已覆盖选择器拒绝与路径跨租户；对象不存在不记，也与 S8 一致。缺口是选择器场景未在 `data_scope` 区分 `TENANT_ACCESS_DENIED`，以及非跨租户拒绝不记日志。属于口径精细化，不是本次登记遗漏。

### (c) AUTO 与 SEC 错误码命名不统一

**建议开卡跟进，不构成本轮条件。**

`dispatch.ts:87` 未认证为 401 `UNAUTHORIZED`，`:93` 角色不符为 403 `AUTOMATION_FORBIDDEN`；与 SEC 模块常用的 `AUTH_REQUIRED` / `AUTHZ_DENIED` 不一致。建议 Manager 开跨模块错误码词典跟踪卡，不阻塞本轮文档登记。

### (d) break-glass「双人」是否满足 `permission-matrix.md:232`

**只作备注，不构成本轮条件，无需再开卡。**

`:232` 原文：「`break_glass` 不是常驻 admin：双人、限定 tenant／Action／对象／时效、strong authn、全量审计，用后复核与凭据轮换。」SEC-02 如实写出：代码满足「不是常驻 admin」，但执行是单人即时执行，「双人」体现在 24h 内由另一主体做事后复核，不是执行前双人审批。

此后 `decision-log-2026-11-13.md:270-275` **D-19**（2026-11-13 17:06，UTC+8，Human CONFIRMED）已裁定：一期按「单人即时执行 + 24 小时内另一主体事后复核」；第 232 行「双人」解释为事后复核的第二主体，而非执行前双人审批；现有 F1–F3 无需改代码，口径由 SEC-03 追加登记。D-19 晚于 SEC-02 追加（17:02–17:03），当时无法引用，属时间差，不是登记错误。

### (e) 三个撤权权限点与 `auto.dispatch.*` 尚未进入 action-registry

**归已有卡 TC-D3-SEC-03 跟进，不构成本轮条件。**

已核对 `action-registry.json`：无 `mkt.resource.revoke.request`、`sec.resource.revoke.approve`、`sec.resource.revoke.breakglass`，也无任何 `auto.dispatch.*`。`mkt.resource.manage`（`:145`）与 `mkt.resource.read`（`:144`）存在，与 SEC-02「并列但不在该清单里」的说法一致。SEC-02 声明本节不改 JSON、也不改 `:69` 起的机读同步视图，做法符合「只追加」。

---

## 9. 其他备注与异常

- 未修改被验文件，未删除备份，未 commit / push；未跑测试、未动 docker。
- `task-order` 新增行数是 38 而非「约 37」，差异来自第 111 行空行，不视为异常。
- `architecture-design-package.md:116-117`、`sequence-diagrams.md:166-167` 仍有与 H-12 / §6 冲突的原文，且无原位引用注。条件 1 点名位置已覆盖，这两处已在 SEC-01 列出，作后续备注，不升格为本轮条件。
- 写本报告时，清单更正注尚未落地，故 §7 为「待更正注后补验」。若 SEC 随后追加，应另写补验，不要覆盖本文件。

---

## 10. 命令与证据摘要

- 目录与备份列表：`Get-ChildItem`（`.tasks\review\EAAGP-003`）。写报告前复查清单相关文件：仅 `human-decision-checklist.md` 与 `.bak-20261113-1703`。
- 哈希与前 9864 字节比对、换行/BOM 统计、逻辑行前缀比对：Python（原始字节 / `splitlines`）。
- diff：`git -c core.autocrlf=false --no-pager diff --no-index --stat --numstat`（及必要的 unified diff）。
- 引文核对：按行号抽取 decision-log、h12-h13、tc-d3-arc-03、action-registry、acceptance、task-cards、p1-review-gate、data-contracts.schema.json、qa-t4-cgate.md、architecture-design-package.md、sequence-diagrams.md、handoff、`dispatch.ts`、`task-run-review.ts`。
- (b) 只读 `governance/src/automation/dispatch.ts`，未执行测试。

本报告路径：`.tasks/review/EAAGP-003/qa-t4-cgate-cond1-sec01-sec02-reverify-2026-11-13.md`
