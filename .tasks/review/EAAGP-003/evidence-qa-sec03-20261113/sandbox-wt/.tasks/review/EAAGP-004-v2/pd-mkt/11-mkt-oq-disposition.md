# MKT · OQ-01～14 处置对照表

- 文档状态：NEW（只追加，不改原台账）
- 日期：2026-11-13（Asia/Shanghai，UTC+8）
- 作者：MKT 模块（应 Manager 本周任务 §6）
- 任务来源：`.tasks/review/project-plan-2026-11-13.md` §4 第 9 项、§6 MKT 行
- 原则：不修改 `open-questions.md` 原文；不把设计假设或 Manager 待签批项写成 Human 已确认结论；证据不足标「待确认」并写明原因

## 0. 核对口径

本表回答的问题是：**OQ-01～14 是否已被 D1～D3 与 M-05 取代。** 若尚未被这四项覆盖，但已被后续决策明确处理，依据中会单独写出真正的决策，避免台账继续漂移。

| 符号 | 权威出处 | 含义（摘要） |
|---|---|---|
| **D1** | `EAAGP-004-v2/decision-log.md` §A L12，状态 CONFIRMED | 首期上架对象 = 受控投影 Listing + ListingRevision（引用 RolePackage/Release/Evaluation，**不复制资产**） |
| **D2** | 同文件 §A L13，CONFIRMED | 一期可见范围 = **单租户内部目录**（跨租户二期，按 H-SEC-02：只读 + 90 天） |
| **D3** | 同文件 §A L14，CONFIRMED | 上架审核复用 SEC 审批链（`market-listing-review`），职责分离由 SEC PEP 保证 |
| **M-05** | 同文件 §B L27，CONFIRMED（2026-11-11） | 审批 kind 分开：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`；**`market-install` 退役** |

**编号不要混淆**：

- 上文 D1～D3 是阶段一决策（无连字符），与 `project-plan-2026-11-13.md` §4 第 9 项所写「D1～D6、M-01～M-08」同一套编号。
- `decisions/decision-log-2026-11-13.md` §1 的 **D-1 / D-2 / D-3** 是另一套：每任务一进程、一期只做结果投递闸门、现行设计全部保留。它们**不**用于取代 OQ-01～14。
- `adopted-decisions.md` 里的 D1/D2/D3（安全点下限、人工终止、停用终止链）也不是本表的 D1～D3。
- FLT-D1～FLT-D5 已为避免撞号而重编（`decision-log.md` §K）。

**效力分层**（依据中会标明）：

- `CONFIRMED`：Human 已确认，见 `decision-log.md` 或 `decision-log-2026-11-13.md`。
- `ADOPTED（待 Human 签批）`：见 `decisions/adopted-decisions.md` L4–L5。可解释设计为什么按某方案落地，**不能单独作为「已取代」的最终依据**。

原表 OQ-01～14 仍全部标 OPEN（`open-questions.md` §1 L13–L26，2026-11-13 核对该文件未回写）。§4 第 9 项指出的正是这种台账不同步。OQ-01～14 **无编号冲突**（冲突从 OQ-36 起，见该文件 §5.5）。

D-4（Higress 集成暂缓、PoC 已停）已 CONFIRMED（`decision-log-2026-11-13.md` §1），与 OQ-01～14 无直接取代关系，仅在开工清单中记录。

## 1. 对照表

结论取值：`已取代`（写明被哪条决策） / `部分取代`（写明已定与剩余） / `仍开放` / `与 MKT 无关` / `待确认`（证据不足，写明原因）。

| OQ | 结论 | 依据 |
|---|---|---|
| **OQ-01** 撤权（撤销 ShareGrant）由谁执行、入口在哪？ | **待确认** | D1～D3、M-05 **均未**回答执行者与入口。M-07（`decision-log.md` §B L29）只规定撤权后的运行期效果（新任务拒绝 + 运行中立即终止），不规定谁在哪操作。`human-decision-card.md` L7、L30（2026-11-11）仍把 OQ-01 列为待确认。随后 `adopted-decisions.md` §2 **A1**（L29）按 OQ-SEC-02 把授权管理/单条撤销归 SEC P01/P02/P12，MKT 只深链；MKT 返工已按此落地（`pd-mkt/08-open-questions-and-not-run.md` §1、§3 PD-MKT-04）。但 A1 在该文件 L4–L5 仍标「ADOPTED，待 Human 签批」，且冻结前项 **S-C**（同文件 §6 L77，「专用撤权双人复核」）尚未关闭。故不能写成已取代。剩余：Human 是否签批 A1；SEC 侧撤权是否需审批/双人复核；与原选项 A/B/C 的对应关系。 |
| **OQ-02** 升级申请复用 `kind=market-install`，还是新增 `market-upgrade`？ | **已取代**（M-05） | 原问题的两个选项都以 `market-install` / `market-upgrade` 为前提。`open-questions.md` §5 L95 已将 OQ-02 标为「由 OQ-26 结论取代：不再使用 market-install；升级走对应授权/订阅审批」，当时状态为 SUPERSEDED（待确认）。随后 M-05（`decision-log.md` §B L27，CONFIRMED）批准三种 kind，并退役 `market-install`；其中不含 `market-upgrade`。ADR-13（`docs/adr/0011-market-install-retirement.md`，accepted，见 decision-log §G L80）与 BRB 修正（同文件 §E L57）一致。升级在现行设计中 = 对同一 kind 发起新申请（`pd-mkt/10-mkt-human-review-3points.md` §4 原 P1-9：新版本需新申请）。 |
| **OQ-03** 「获取 / 安装 / 订阅」界面文案如何统一？ | **部分取代** | 对象模型已被 M-01（Session + Event 都做）与 M-05（Grant / Subscription 分 kind，`market-install` 退役）取代，「安装」不再是一期对象，「订阅」改为 Event 线的一等对象。`open-questions.md` §5 L96 已将语义改为「Session=授权使用、Event=自动化订阅」，当时仍待确认；M-01/M-05 CONFIRMED 后语义成立。**剩余**：具体界面用词未见 Human 签批。最新 Human 三评审点 **H1-P1-1**（`pd-mkt/10-mkt-human-review-3points.md` §1.1、§5 第 6 项）指出「岗位」一词三义并用，签批前须统一用语。这不影响对象模型，但阻塞高保真签批与文案落地。 |
| **OQ-04** 上架审核是否需要多人 quorum？ | **部分取代** | D3（`decision-log.md` §A L14）已定：审核走 SEC `market-listing-review` 链，**职责分离由 SEC PEP 保证**（发布方不能自审）。M-05 只定 kind，不定人数。原问题的人数选项（1 人 / 双人 / 租户可配）**未被关闭**。`human-decision-card.md` L38 仍待确认。现行设计按「一期 1 名非发布方审核人」（`open-questions.md` L16）是 PD 最小假设，不是已确认决策。剩余：审核人数是否为 1，中/高风险是否强制双人。 |
| **OQ-05** 一期「本租户内部目录」是全员可见，还是需授权才能发现？ | **部分取代** | D2（`decision-log.md` §A L13）已关闭**租户范围**：一期单租户内部，跨租户不做。M-03（同文件 §B L25）另加一条门禁：只有已注册 DSH 资源能看到企业 Agent 市场清单（针对 DSH 客户端，不是租户内 ShareGrant 过滤）。**剩余**：租户内是全员可见、仅被授权对象可见，还是上架时选择 TENANT_ALL / RESTRICTED，Human 未选定（`human-decision-card.md` L29 仍空；`06-design-handoff.md` §7 H-MKT-01 仍待 Architect 回填 visibility 枚举）。原表 L17 也写明「A 或 C 需 Human 明确」。 |
| **OQ-06** 评估 stale 阈值与「样本不足」门禁由谁定义？ | **仍开放** | D1～D3、M-05 均未涉及评估时效/样本阈值。决策人仍为 Architect + RBR 所有者（`open-questions.md` L18）。MKT 只消费 RBR/EVA 下发的 `CURRENT/STALE` 并在上架/申请门禁用它，不自行定义阈值。不阻塞「STALE 则拒绝提交」的服务端规则，但阈值权威未定。 |
| **OQ-07** 目标环境/实例的取值域？跨租户如何拒绝？ | **部分取代** | 跨租户拒绝已由 D2 关闭（一期单租户，表带 `tenant_id` 但不允许跨租户 Grant，见 `usage-grant-contract.md` §10 第 5 条）。原「安装时选择同租户 RuntimeInstance」的提问，随 M-03（Session 不产生 per-user 安装）与 M-04（Event 绑定执行池/标签）而过时。**剩余**：Grant 的环境约束、Subscription 的 `poolSelector` / `poolId` 取值域（只引用 FLT 池，见 FLT-D1/D5、`adopted-decisions.md` A2/A7）仍待与 FLT 契约对齐；`06-design-handoff.md` §7 H-MKT-08 标为待 Architect 回填。 |
| **OQ-08** 截图/附件是否存二进制？数量/大小限制？ | **部分取代** | 存储原则已被 D1（`decision-log.md` §A L12）「引用、不复制资产」覆盖。现行设计只保存 `screenshotRefs[]`（AST Artifact ID），页面无上传（`open-questions.md` L20；`06-design-handoff.md` L98）。**剩余**：数量与大小限制仍待 Schema（原推荐「由阶段三 Schema 定义」），H-MKT-01 数据模型回填时需写明。 |
| **OQ-09** 审计导出是否走 SEC 审批？用什么 kind？ | **待确认** | D1～D3、M-05 未覆盖审计导出。`human-decision-card.md` L41 仍待确认。随后 **A3**（`adopted-decisions.md` §1 L11）把市场审计归 SEC，MKT 深链、不建 P14（`pd-mkt/08` §1 A3）。若 A3 获签批，本问题对 MKT 实施不再阻塞，改由 SEC 回答「导出是否新 kind」。但 A3 仍待 Human 签批，且「是否走审批」本身尚无结论，故标待确认。 |
| **OQ-10** 撤权后历史安装/审计「按权限可查」的具体边界？ | **仍开放** | D1～D3、M-05 未覆盖。M-07 只保证已完成事实不改写、历史保留，不定谁能读。A3（待签批）若成立，则「市场审计页」的可见范围改由 SEC 定义；但 MKT「我的申请 / 申请方只读详情」对已撤销记录的可见范围，仍只有原表 L22 的设计假设（原申请人 / 租户管理员 / 审计员 / 责任人），未见 Human 确认。 |
| **OQ-11** 已下架条目能否重新上架？走新修订还是新 Listing？ | **仍开放** | D1 提供了「同一 Listing 上新修订」的对象模型，D3 表明若重新上架须再走 `market-listing-review`，但都**没有决定是否允许重新上架**。E1（`adopted-decisions.md` §1 L18）只规定下架后已 ACTIVE 订阅继续、禁止新申请，不回答 Listing 本身能否 relist。`human-decision-card.md` L43 仍空。现行设计未提供重新上架按钮（`open-questions.md` L23）。Human 三评审点还要求 E1 下架后禁用「编辑（新修订）」（H2-P1-1 / H3-P1-1）。在本项关闭前，实施不应做 relist。 |
| **OQ-12** Revision 编号叙事（`lrev_001` 草稿 vs 首次发布即 `lrev_001`） | **仍开放** | D1 只定存在 ListingRevision，不定编号口径。原表 L24 标 Minor，决策人为 Manager/Human。`human-decision-card.md` L52 仍空。不影响状态机，但 Demo 数据与测试夹具需要统一。建议在最小第一步中按方案 A 实现（`lrev_001` 为未提交草稿，首次提交为 `lrev_002`），并在测试数据中注明「待 OQ-12 确认，可改编号规则」。 |
| **OQ-13** 新设计使用的 `mkt.listing.*` 等 Action 未在 SEC 注册表登记 | **部分取代** | D1～D3、M-05 **未直接**关闭本项（它们隐含需要新 Action，但未批准注册方式）。随后 **C-01**（`decision-log.md` §H L95，Human 批准）明确「新增 `mkt.*` / `dsh.*` 注册」，对应原推荐 B，而不是复用旧 6 个 Action。**H-3**（`adopted-decisions.md` §7 L88，Human 2026-11-12 同意）进一步：`mkt.*` 保留 + 注册表 `owner`。**剩余**：具体 Action 清单是否已在 SEC 唯一注册表落地，属 T4-CGATE / T4-SEC 实施状态，本对照未能在代码库当场核验，标为对 SEC 的核对项。T4-MKT 任务单禁止修改 SEC 注册表（`.tasks/approved/T4-MKT/task-order.md` §4）。 |
| **OQ-14** 审批 kind 是否接受 `market-listing-review`，抑或统一为 `market-install`？ | **已取代**（D3 + M-05） | D3 已接受 `market-listing-review` 作为上架审核 kind。M-05 将安装类拆成 `market-agent-grant` 与 `market-automation-subscribe`，并退役 `market-install`。这比原选项 A（只接受 listing-review + market-install 两个 kind）更完整。依据：`decision-log.md` §A L14、§B L27、§E L57、§G ADR-13；`open-questions.md` §5.2 L121。`human-decision-card.md` L32 仍把 OQ-14 列为待确认，与已入账的 D3/M-05 **不一致**，属第 9 项所说的台账漂移，建议 Manager 在对照汇总中注明，不回写原卡。 |


> ※ 2026-11-13（Asia/Shanghai，UTC+8）起，OQ-13 / OQ-14 另经 TC-D3-MKT-01 按注册表 v2 42 条与路由再核，更新结论见本文 **§4**。上表是当日相对 D1–D3 / M-05 的原结论，原文保留不改。OQ-26 不在原 01–14 范围内，亦在 §4 补入。

## 2. 汇总

| 结论 | 数量 | OQ |
|---|---:|---|
| 已取代 | 2 | OQ-02（M-05）、OQ-14（D3 + M-05） |
| 部分取代 | 6 | OQ-03、OQ-04、OQ-05、OQ-07、OQ-08、OQ-13 |
| 仍开放 | 4 | OQ-06、OQ-10、OQ-11、OQ-12 |
| 待确认 | 2 | OQ-01、OQ-09（后续 A1/A3 待 Human 签批，且问题本身未完全关闭） |
| 与 MKT 无关 | 0 | 本段 14 项均来自 Marketplace 台账，均与 MKT 相关（其中 OQ-06 由 RBR/EVA 定义阈值、MKT 消费；OQ-09/10 的审计页部分或将归 SEC） |

对「是否已被 D1～D3、M-05 取代」的直接回答：

- **已被这四项关闭**：OQ-14；OQ-02（主依据是 M-05；D3 只覆盖上架 kind）。
- **被这四项部分覆盖**：OQ-03（对象模型）、OQ-04（审核链与 SoD，不是人数）、OQ-05（租户范围，不是租户内可见性）、OQ-07（跨租户拒绝）、OQ-08（不复制原则）。
- **这四项未覆盖**：OQ-01、OQ-06、OQ-09、OQ-10、OQ-11、OQ-12、OQ-13（OQ-13 由随后的 C-01 / H-3 部分关闭）。

## 3. 对 T4-MKT 开工的含义

不阻塞 Listing 最小第一步（见 `12-t4-mkt-kickoff-checklist.md`）的项：OQ-02、OQ-14、OQ-08（按引用实现）、OQ-06（只消费 STALE 标志）、OQ-12（先用方案 A 并标注）。

建议在设计冻结或 Human 签批卡中一并处理的剩余项：OQ-01（与 A1、S-C 打包）、OQ-04 审核人数、OQ-05 租户内可见性、OQ-09/OQ-10（与 A3 打包给 SEC）、OQ-11 是否允许 relist、OQ-03 文案（与 H1-P1-1 一并改）。

OQ-13 的落地状态需向 SEC 核对，MKT 不得改注册表。

## 4. TC-D3-MKT-01 再核（2026-11-13，Asia/Shanghai，UTC+8）

- 来源：卡片 TC-D3-MKT-01（`audit/eaagp-001-003-audit-retro-2026-11-13.md` L155–160）。Manager 要求在 S1 前完成，供 TC-D3-MGR-03 关闭 OQ。
- 完整对账：同目录 [13-tc-d3-mkt-01-action-route-reconciliation.md](./13-tc-d3-mkt-01-action-route-reconciliation.md)。
- 原则：不回写 `open-questions.md`；不把「待 Manager 入账」写成已经关闭；§1 原结论可见。

本轮已当场核到箱内注册表：`audit/action-registry.json`（`action-registry-v2`，`status=proposed`，`mkt.*` 恰好 42 条，其中 3 条 `mkt.install.request/approve/execute` 为 `deprecated` / `newWritesForbidden`）。这补上了 §1 对 OQ-13「当时未能在代码库当场核验注册表」的缺口。

### 4.1 更新后的结论（仅 OQ-13 / OQ-14 / 新增 OQ-26）

| OQ | 本卡结论 | 依据（在 §1 原结论之上追加，不删除原依据） |
|---|---|---|
| **OQ-13** 新设计使用的 `mkt.listing.*` 等 Action 未在 SEC 注册表登记 | **部分可关闭**（相对 §1「部分取代」：现已核到 v2 草案收入了 listing/audit/install.read 等，原「要不要新增登记」已由 C-01 回答；整项仍不能关闭） | §1 原依据仍有效：D1–D3、M-05 未直接关闭本项；C-01 批准新增 `mkt.*` / `dsh.*`（方案 B）；H-3 保留前缀并要求注册表 `owner`。**本卡追加**：42 条中已含 `mkt.listing.create/update/submit/review/unlist`、`mkt.install.read`、`mkt.audit.read/export`。**仍不能整项关闭**，因为：(1) 注册表 `status=proposed`，正式冻结未做，OQ-13 原文与 ADR-0011 均要求 SEC/Manager 冻结；(2) MKT-03 / handoff 使用的 **`mkt.listing.read` 不在 42 条中**；(3) JSON 无 H-3 所要求的 `owner` 字段；(4) `mkt.package.read/publish` 仍为 active，与现行 listing 模型并存；(5) `mkt.task.start` 仍为 active，与已采纳的 F2（E-01 / `mkt.session.create`，G-09 SUPERSEDED）冲突。关闭权在 Manager（TC-D3-MGR-03）。MKT 不得改注册表。 |
| **OQ-14** 审批 kind 是否接受 `market-listing-review`，抑或统一为 `market-install`？ | **可关闭（待 Manager 入账）**（与 §1「已取代（D3 + M-05）」一致，本卡补上路由核对） | §1 原依据仍有效：D3 接受 `market-listing-review`；M-05 拆出 `market-agent-grant` 与 `market-automation-subscribe` 并退役 `market-install`；ADR-0011 accepted。**本卡追加**：层 B 返工 IA、层 A handoff §2.4、`functional-spec` PR-30 均使用这三类 kind，MKT 路由与决策 Action（`mkt.listing.review` / `mkt.grant.approve` / `mkt.automation.approve`）对齐。台账与 `human-decision-card.md` 仍写 OPEN，属第 9 项所说漂移，由 Manager 入账回写，MKT 不改原文。kind 枚举的正式冻结与注册表冻结同一门禁，不构成新的设计分歧。SEC 另有第四类 `market-grant-bulk-revoke`，不在本题范围内。 |
| **OQ-26** 两类审批 kind：分开 `market-agent-grant` + `market-automation-subscribe`，还是复用 `market-install`（本卡新增行；原 01–14 表未收录） | **可关闭（待 Manager 入账）** | 原台账一号两行：`open-questions-v2.md` L38 仍 OPEN，L93 为 PROPOSED「分开…；上架审核 market-listing-review」。实质已被 M-05（CONFIRMED）与 ADR-0011 回答，且与 OQ-14 / 已取代的 OQ-02 同一组决策。本卡 §4 三类 kind 核对通过。请 Manager 在入账时合并两行并标 RESOLVED；这是已知台账漂移，不是新的设计缺口。 |

### 4.2 对账计数（详见 13 号报告 §2.1、§3）

- 42 条中：**已映射 16**（含决策/撤权在 SEC 的 4 条，以及 DSH-07 调用 E-01 的 `mkt.session.create`）、**已退役禁止新写 3**（`mkt.install.request/approve/execute`）、**无 MKT 路由 23**（含遗留 `package.*`、历史 `install.read`、被 F2 取代但仍为 active 的 `task.start`，以及主责在 FLT/DELIV/GW/RUN/AUTO/SEC 的 session/tool/pool/resource/audit/compensation/automation.review|terminate|trigger）。
- handoff 使用但注册表没有：**1** 条，`mkt.listing.read`（MKT-03）。
- 其中 MKT 主责实施的写/读路由为 11 条。

### 4.3 与 §2 汇总的关系

§2 是「是否已被 D1–D3 与 M-05 取代」的原汇总，数字不在此改写。本卡只更新 OQ-13 的核验状态（从「未能当场核验注册表」改为「已核到 proposed v2，但仍须冻结」），并把 OQ-14 的关闭手续明确为「待 Manager 入账」，同时补入 OQ-26。
