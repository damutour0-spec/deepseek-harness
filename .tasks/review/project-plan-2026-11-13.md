# EAAGP 项目总体计划与推进（2026-11-13）

- 维护：Manager（Grok Bot，Human 2026-11-13 指定接任）。
- 状态：**DRAFT（Manager 规划）**。里程碑与节奏属建议，需 Human 确认后才生效；已确认决策以 decision-log 为准。
- 依据：`.tasks/README.md`、`.tasks/approved/*`、`.tasks/review/EAAGP-00*`、`EAAGP-004-v2/decision-log.md`、`decisions/decision-log-2026-11-13.md`、`docs/开发计划-v3.2.md`、`docs/adr/0001～0012`、`open-questions.md`、`git log`（HEAD `6a7b208`）。
- 接管与流程细则见 `EAAGP-004-v2/decisions/manager-handover-2026-11-13.md`，本文件不重复。

## 1. 项目目标与范围

- **目标**：建设企业侧 Agent 治理面（EAAGP），对运行在 DSH 上的企业 Agent 做资产、发布、市场、授权、调度、执行、审计、网关治理。
- **运行时**：单一 DSH 运行时，版本锁 `0.2.2-rc.1`（`governance/config/dsh-version.lock`）；治理层直接使用 DSH 原生能力（每任务一进程、shutdown、权限插件），不另造执行器；ACP 仅为备选（H-12 / D-1）。
- **不在范围**：个人办公助手；Higress 集成（D-4 暂缓，见 §3 M6）；执行中工具调用前复核（D-2/H-13，另立项目）。
- **当前阶段**：一期 = 90 天只读试点（decision-log-2026-11-13 §3），每周同步一次。
- **模块**：SEC、FLT、RUN、MKT、AUTO、DELIV、GW，加上 AST/RBR/EVA 与 UI（各模块 PD 交付），共 11 个板块（`docs/开发计划-v3.2.md`）。

## 2. 当前全景（2026-11-13 13:50，UTC+8 核对）

| 工作包 | 内容 | 实际状态 | 已提交 | 主责 |
|---|---|---|---|---|
| EAAGP-001 | 数字资产中心设计差分 | REVIEW，跨域门禁已关，待 Human 目标设计验收；工作树有评审改动 | 部分（改动未提交） | Architect A / Manager |
| EAAGP-002 | 岗位与发布中心设计差分 | 同上 | 部分 | Architect B / Manager |
| EAAGP-003 | 权限与审计设计差分 | 同上；另有 T4-CGATE 交付报告（`EAAGP-003/t4-cgate-delivery-report.md`，未经 QA） | 部分 | Architect C / SEC |
| EAAGP-101 | 六个 Studio 实施 | IMPLEMENTED，待独立 QA 与 Human 验收 | 是（11-09） | Developer A–D / Manager |
| EAAGP-004（v1） | Marketplace 旧设计 | 按 D5 归档重做；README 仍写「待独立 QA」，状态未同步 | 是 | Manager |
| EAAGP-004-v2 | Marketplace 与平台 v2.1 | 30 张任务卡：28 通过、2 有条件通过；QA 终验 PASS | 是（7 提交，未 push） | Manager / 各模块 |
| T4-CGATE | 跨域门禁增量 | READY；有交付报告，待 QA | 否 | SEC / Manager |
| T4-SEC | Action/kind、Principal v2、撤权 | READY；TC-SEC-01 已入库；TC-SEC-02 代码已完成未提交 | 部分 | SEC |
| T4-FLT | DSHResource、池、心跳 v2 | READY；TC-FLT-01/02 已入库 | 部分 | FLT |
| T4-RUN | 状态机 v2、Lease、证据 | READY；RUN-03～09 已入库 | 部分 | RUN |
| T4-MKT | Listing、Grant、Subscription | READY；未开工 | 否 | MKT |
| T4-AUTO | Scheduler、池消费、复核 | READY；TC-AUTO-01 已入库 | 部分 | AUTO |
| T4-DELIV | Manifest、Loader、Ready 证据 | READY；未开工 | 否 | DELIV |
| T4-GW | Tool Gateway、ToolGrant | READY；TC-GW-01/02 已入库（部署层 NOT RUN） | 部分 | GW |
| T4-ASSET / skill-manifest | Skill 内容寻址、ReleaseManifest | 有完成报告；QA 为 PASS_WITH_ISSUES，r2 已修 P1，**待 QA 复验** | 否 | AST |
| `.tasks/approved/T4-*` 目录 | 9 份任务单 | 未跟踪，未入库 | 否 | Manager |
| `docs/开发计划-v3.2.md` | T0～T5 计划 | DRAFT；T4 写「进行中」、T5 写「未开始」，与实际不符 | 是 | Manager |

## 3. 里程碑（建议，需 Human 确认）

| 里程碑 | 内容 | 退出标准 | 依据 |
|---|---|---|---|
| **M1 本批合入** | push `feat/eaagp001-ontology-skill`，开 PR，PR 说明写 NOT RUN 与非阻断项；同步台账（decision-log、OQ、README、开发计划状态） | Human 授权后推送；PR CI 绿；台账无过期状态 | QA 终验 §1「可提交」 |
| **M2 并行工作收口** | TC-SEC-02、T4-ASSET/skill-manifest、T4-CGATE 分别 QA 复验后按任务提交；EAAGP-001～003 评审改动入库 | 各自 QA PASS 并经 Human 授权提交；工作树仅剩 `.bak*` 与忽略文件 | handover §5 |
| **M3 非阻断修复** | `/resume` 注册、FLT→AUTO tool_state 接线、AUTO tenant 过滤（先定契约）、EOF 空行 | 各项有测试并通过 QA；全量回归不退化 | QA 终验非阻断 #1～#4 |
| **M4 实环境验证** | GW 部署层代理/防火墙、真实 DNS rebinding、真实 DSH MCP 端到端、企业 CA mTLS、Linux 进程树 | 每项有 E2 及以上证据；不通过的进入风险登记 | QA 终验 §7 NOT RUN |
| **M5 只读试点启动与运行** | 90 天只读试点上线，每周同步 | 启动前 M1～M4 关闭或由 Human 豁免；试点周报入账 | decision-log-2026-11-13 §3（启动门槛为**建议**） |
| **M6 T4 剩余板块** | 按 `SEC → FLT → RUN → MKT/AUTO/DELIV/GW → ASSET → UI(P15～P22)` 推进 T4-MKT、T4-DELIV 与其余 T4 范围 | 每板块过自测、QA、集成、Human 四道门禁 | `T4-task-order-index.md` §3、开发计划 v3.2 |
| **M7 二期（条件触发）** | 工具调用闸门项目；SP3 `TERMINATED_UNCERTAIN` 再评估；跨租户（只读 + 90 天）；事件总线触发；Higress（达到重启条件才评估） | 各自另立决策与任务卡 | D-2、H-13、decision-log §6、D2、OQ-32、D-4 |

## 4. 未决项（附建议）

| # | 事项 | 需谁拍板 | 建议方案 |
|---|---|---|---|
| 1 | 授权 push 并开 PR（分支领先 origin 23 个提交，含 11-10 以前的提交） | Human | 授权 push 当前分支并开 PR 到主干；不 force-push |
| 2 | 下一批提交范围：TC-SEC-02、skill-manifest/T4-ASSET、T4-CGATE、EAAGP-001～003 改动、`approved/T4-*` | Human | 每项先过 QA 复验，再各自单独提交 |
| 3 | 试点启动门槛：NOT RUN 项是否须在试点前实测 | Human | GW 部署层强制和企业 CA mTLS 作为启动前必须项；Linux 若试点不部署 Linux 节点可豁免 |
| 4 | `automation-operator` 是平台级还是租户级角色（决定 AUTO 端点是否按 tenant 过滤） | Human + SEC | 租户级，端点按 tenant 过滤；平台运维另设角色 |
| 5 | EAAGP-001～003 目标设计验收、EAAGP-101 独立 QA 与 Human 验收 | Human（先由 QA 做） | 本周安排 QA 先验 EAAGP-101，再把 001～003 送 Human 验收 |
| 6 | `docs/开发计划-v3.2.md` 仍为 DRAFT | Human | 批准 v3.2 作为板块路线，执行状态以本文件为准 |
| 7 | DD-31（失败与部分装载）仍 PENDING | Human + Architect | 按原文：强制项失败不 Ready，可选降级须显式记录，禁止部分启动后补装 |
| 8 | OQ-29/42 的实现细节（attestation 强度、Manifest 签名密钥与防重放） | SEC + Architect | 在 T4-FLT / T4-DELIV 开工前出技术确认 |
| 9 | `open-questions.md` 台账不同步：OQ-01～27 多数仍标 OPEN（部分已被 D1～D6、M-01～M-08、DD-24～30 覆盖）；存在重复编号 | Manager 处置，涉及改结论的报 Human | 本周出「OQ 处置对照表」，只追加，不改原表 |
| 10 | EAAGP-004（v1）状态 | Manager | 在 `.tasks/README.md` 标注「按 D5 归档，由 EAAGP-004-v2 取代」（先备份） |

## 5. 风险与依赖

| 风险 / 依赖 | 影响 | 应对 |
|---|---|---|
| DSH 锁在 rc 版本（0.2.2-rc.1） | 正式版行为变化会影响每任务进程与 SP 链 | 升级必须经 decision-log 入账，并重跑四项实测（T-1～T-4） |
| 部署层强制未实测（M4） | 只读试点的网络边界没有实证 | M4 先于 M5；不得声称已验收 |
| 并行未提交工作多、`permission-pep` 等文件多任务交叉 | 混提交、回归 | 按 hunk 拆分；每批前做全量测试；保留备份 ref |
| 台账漂移（README、开发计划、OQ 状态） | 新 Agent 误判进度 | Manager 每周对账（§6） |
| 环境：PATH 默认 node 为 v16；内嵌 PG 需在仓库内的可写目录运行 | 测试误判 | 统一用 `C:\Program Files\nodejs\node.exe`；测试从仓库内运行 |
| 控制台编码（GBK 显示 UTF-8） | 误判文件乱码 | 读文件前设 UTF-8 输出编码，或用 .NET 读取 |
| 单一 Human 审批人 | 审批成为瓶颈 | 决策打包成签批卡，每周集中一次 |
| T4 依赖链（SEC → FLT → RUN → …） | 上游延误会阻塞 MKT/AUTO/DELIV/GW | SEC-02、CGATE 优先收口 |

## 6. 本周推进节奏（2026-11-16～11-20，建议）

| 模块 | 下一步小步任务 | 完成标准 |
|---|---|---|
| Manager | M1 台账同步：OQ 处置对照表、README 中 EAAGP-004 状态、开发计划 v3.2 执行状态；把未决项整理成 Human 签批卡 | 三处文档只追加、有备份；签批卡列出 §4 第 1～7 项 |
| RUN | 处理 `/resume` 路由（`fleet-v1.ts` L505）：删除或统一返回 409 `PAUSE_NOT_SUPPORTED`，补测试 | 未认证与已认证请求结果一致；全量回归通过；QA 复验 PASS |
| AUTO | 与 SEC 定 `automation-operator` 范围；定为租户级后给变更端点加 tenant 过滤 | 契约入 decision-log；跨租户访问被拒的测试通过 |
| FLT | FLT→AUTO tool_state 自动接线（工具事件把派发记录置为 INVOKED）；写企业 CA 接入说明 | 新增测试覆盖 INVOKED 后不可重试；说明文档落盘 |
| DELIV | T4-DELIV 开工准备：对齐 T4-ASSET 信封接口变更（消费方读 `envelope.manifest.*`），提交依赖清单 | 接口影响清单落盘；依赖 AST/GW 的前置项列明 |
| MKT | 与 Manager 核对 OQ-01～14 是否已被 D1～D3、M-05 取代；确认 Higress PoC 已停 | 处置对照表中 MKT 部分完成；PoC 停止写入 decision-log |
| GW | 制定 M4 实环境验证方案（egress-proxy、DNS rebinding、DSH MCP 端到端），先在测试环境跑 egress | 方案落盘；至少 egress 一项有 E2 证据或标 NOT RUN 并写明原因 |
| SEC | TC-SEC-02 送 QA 复验；为 T4-CGATE 交付报告补自测证据 | QA 复验结论落盘；报告附测试命令与结果 |
| PD | RUN PD 核对 11-12 旧截图（01、03–06、08–10、12–18、26–35）是否与 H-12/H-13 一致，必要时重截并更新 `SHA256SUMS.txt` | TC-PD-RUN-01 可改判通过；截图与清单一致 |
| QA | 复验 TC-SEC-02、T4-ASSET r2（skill-manifest）、T4-CGATE；可选：EAAGP-101 独立 QA | 每项出报告（PASS/FAIL + 证据目录），未执行项标 NOT RUN |
| AST | 配合 QA 复验 skill-manifest；按需拆分 `asset-production.ts`、`skills.ts` 改动 | 改动可按任务独立提交 |

## 7. 管理机制（引用，不重复）

- 协作规则、文件地图、复验命令、入账格式：`EAAGP-004-v2/decisions/manager-handover-2026-11-13.md` §1、§2、§7。
- 决策：`decision-log-2026-11-13.md`（D-x 格式；未经 Human 确认写 PROPOSED）。项目级历史决策见 `EAAGP-004-v2/decision-log.md`。
- 任务卡：`task-cards-2026-11-13.md`；正式任务单：`.tasks/approved/<Task-ID>/task-order.md`（模板 `.tasks/templates/`）。
- 验收：`acceptance-2026-11-13.md` 追加新节（只读核对）；独立 QA 报告放 `EAAGP-004-v2/qa/`，证据放 `qa/evidence-*`。
- 提交与推送：QA PASS → Human 明确授权 → 按任务拆分提交（中文说明，含 `NOT RUN:`）；push 另行授权。
- 门禁顺序：自测 → QA → Manager 集成 → Human 业务验收（`docs/开发计划-v3.2.md`「验收门禁」）。
- 周节奏：每周一更新本文件 §2、§6（追加新日期一节，不覆盖）；每周对齐阻塞项。

## 8. Human 拍板记录

- 2026-11-13 13:58（UTC+8），Human 答复「1 授权，2 租户级，3 同意，4 同意」，已入账 `EAAGP-004-v2/decisions/decision-log-2026-11-13.md` §8：
  - **D-13**：授权 push 当前分支并开 PR（对应 §4 第 1 项）。
  - **D-14**：`automation-operator` 为租户级角色，AUTO 变更端点按 tenant 过滤（第 4 项）。
  - **D-15**：试点启动前，GW 部署层强制与企业 CA mTLS 必须完成实环境测试（第 3 项）。
  - **D-16**：后续各批先过 QA 复验，再单独提交（第 2 项）。
- 仍待拍板：`开发计划-v3.2` 是否批准（第 6 项）、DD-31（第 7 项）、EAAGP-001～003 目标设计验收与 EAAGP-101 验收（第 5 项）。

## 9. 确认记录（2026-11-13，Manager 23:23 补记，只追加，不改上文）

- 依据：li 2026-11-13 23:05「开发计划-v3.2 和整份里程碑都需你确认后才生效…这些安排完成」；li 23:20 批准「按建议写入：等 TC-SEC-07 提交后再追加决策日志和计划确认记录，001～003 和 PD 本次不冻」。
- §4 第 6 项（`开发计划-v3.2` 是否批准）：已确认（li 21:15），见决策日志「21:15 确认（li 2026-11-13 21:15 在聊天中确认，Manager 23:23 补记）— 开发计划 v3.2、DD-31、TC-MGR-04」一节。
- §4 第 7 项（DD-31）：已确认，按 `.tasks/review/EAAGP-004-v2/decision-log.md:43` 的原建议，见同一节。
- §3 里程碑 M1～M7：经 Human 确认生效。第 4 行「DRAFT（Manager 规划）……需 Human 确认后才生效」不再作为有效状态，原行不改。
- §4 第 5 项（EAAGP-001～003 目标设计验收与 EAAGP-101 验收）：仍待定。EAAGP-001～003 与七模块 PD 汇总本次不冻结，仍为 REVIEW / DRAFT，待独立 QA 与 Human 验收。
- 第 111 行「仍待拍板」中第 6、7 项以本节为准，第 5 项仍待拍板；第 111 行原文不改。
- 第 5 行所写 HEAD `6a7b208` 已过期；本节写入时 HEAD 为 `65d2f6f`（TC-SEC-07，已 push）。第 5 行原文不改。

## 10. 平台 CA 一期口径（依 2026-11-13 22:08 裁定，TC-P1-CLOSE-CA-01 追加）

- 本节于 2026-11-14（Asia/Shanghai）由任务卡 TC-P1-CLOSE-CA-01 追加，只追加，不改上文；第 45 行（M4「企业 CA mTLS」）、第 56 行（§4 第 3 项）、第 109 行（D-15）原文不改。签发方与试点准入以本节及裁定原文为准。
- 裁定位置：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 391～401 行「22:08 裁定（li 22:05 提出，Manager 记录：平台 CA 一期产品口径）」，入库提交 `9122ed6`。
- 口径：一期把平台 CA 当产品做完，不再是 PLANNED。节点本机生成 CSR 与私钥（钥匙串或 TPM，私钥不出节点）；凭一次性 enrollment token 向 SEC 申请，平台 CA 自动签发并登记指纹；第 60 天自动轮换、保留 7 天双证并行；吊销走 SEC 广播，一期不上完整企业 CRL/OCSP；企业 CA import 放二期。
- S1（由谁签发）一期定为平台 CA；S7（测试子 CA / 生产企业 CA 是否算 E3）随企业 CA 导入放二期，不作为一期试点准入条件。
- **试点准入（M5）**：「申请—签发—登记—轮换—吊销」链路跑通之前，不把人工配 PEM、配 `MTLS_CA_FILE` 当作试点准入。M4 中「企业 CA mTLS」一项就签发方与准入而言按本节理解；GW 部署层强制、真实 DNS rebinding、真实 DSH MCP、Linux 进程树等其它 M4 项不受影响。
- 现状（按 HEAD `1fa4a3f` 只读盘点）：已有一次性 enrollment token（`governance/src/fleet-v1.ts:88-104`）与从 TLS 连接取指纹登记（`fleet-v1.ts:107-133`、`governance/src/index.ts:85`）；节点 CSR 生成、平台 CA 签发、证书记录、自动轮换与双证并行、节点证书吊销与 SEC 广播均未实现，`ENROLLMENT_CA` purpose 仍为 PLANNED。
- 任务卡：TC-P1-CLOSE-CA-01 第一步（盘点与文档追加）已做；实现切片待 Manager 与 li 确认范围后另行开工。D-15 实环境测试仍暂停，等 li 说环境就绪。
- 待 li 拍板：D-15 实环境测试是否改为对平台 CA 链路取证；证书有效期（契约建议 90 天）；私钥无钥匙串/TPM 时是否允许降级；平台 CA 根私钥托管方式；吊销广播的传播时限与节点离线时的处理；节点 Ed25519 身份（`NODE_IDENTITY`）是否随本卡一期落地。

## 11. li 裁定与状态更新（2026-11-14 09:29，Manager 追加，只追加，不改上文）

- 依据：li 2026-11-14 09:29 在卡片上选定的三条裁定，原文与核对结论见 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`「li 裁定 2026-11-14 09:29」一节。
- **平台 CA 一期范围（关闭第 131 行「实现切片待 Manager 与 li 确认范围」）**：一期只做核心，即契约、根与签发、签发接口、多证书登记、节点密钥和 CSR，约 10 人日；轮换、吊销广播、服务身份放二期。§10 第 127 行所写的一期轮换和吊销广播，就一期范围而言以本条为准，原行不改。第 129 行试点准入链路是否随之收窄：待 li 确认。第 132 行其余待拍板项不受影响。
- **RUN：TERMINATED_UNCERTAIN 触发条件（OQ-52 Q4）**：以 `node.last_seen` 超过 300 秒判定离线并收口；不新增任务级 Lease；有绑定 Lease 的一并吊销。已提交的 RUN-01（`52463e1`）默认候选判定仍要求任务级 Lease 且没有 300 秒阈值（`governance/src/task-run-offline-sweep.ts:62-101`），与本裁定不一致，需另开 RUN 实现卡调整。
- **MKT / DELIV**：MKT Grant/Subscription 与 DELIV 后端先只出开工准备，正式实施等 EAAGP-001～003 验收之后。第 30、32 行 T4-MKT、T4-DELIV「READY；未开工」按此理解，原行不改。
- **本日已提交并 push**（均经 li 授权，D-16）：`ec085ac`（文档批 20）、`dda3c6d`（dsh 批 11）、`f15ea48`（skill-manifest 7）、`d73e178`（TC-SEC-08 2）、`52463e1`（RUN-01 8）。第 5 行与第 121 行所写 HEAD 已过期，本节写入时 HEAD 为 `52463e1`；原行不改。

## 12. QA-10 勘误（Manager，2026-11-14 09:40，只追加，不改上文）

- 依据：QA-10 报告 `.tasks/review/EAAGP-004-v2/qa/mgr08-rulings-append-2026-11-14.md`（sha256 `ed6fb120f898c1918c491f900239970e1ac1a1f1f0cd774079ef094b6baf34a2`），结论为有条件 PASS；决策日志同名一节。
- **C1**：第 137 行「约 10 人日」是 Manager 在审批卡片选项标题里写的估算，不是 li 裁定，应读作「约 10 人日（Manager 估算，非 li 裁定）」。
- **N1**：第 137 行「第 132 行其余待拍板项不受影响」不准确，第 132 行各项应这样读：
  - 「吊销广播的传播时限与节点离线时的处理」：已随吊销广播移到二期，不再是一期待拍板项。
  - 「证书有效期（契约建议 90 天）」：与轮换相关，而轮换已放二期，待一期范围重新确认。
  - 其余各项仍待 li 拍板：D-15 实环境测试是否改为对平台 CA 链路取证；私钥无钥匙串/TPM 时是否允许降级；平台 CA 根私钥托管方式；节点 Ed25519 身份（`NODE_IDENTITY`）是否随本卡一期落地。

## 13. li 裁定 2026-11-14 09:47 与状态更新（Manager 追加，只追加，不改上文）

- **li 裁定（09:47，卡片原文）**：「试点准入收窄为申请—签发—登记跑通，轮换和吊销随二期验证」。
- **关闭准入待确认项**：
  - 第 129 行试点准入（M5）链路，就一期而言按本裁定读作「申请—签发—登记」跑通即可；轮换和吊销随二期验证。原行不改。
  - 第 137 行（§11）「第 129 行试点准入链路是否随之收窄：待 li 确认」，随本裁定关闭。
  - §12 未另列准入待确认项；§12 N1 中「证书有效期」等其余待拍板项不受本裁定影响。
- **卡号**：第 138 行「需另开 RUN 实现卡调整」所指的卡，正式名称为 **TC-P1-CLOSE-RUN-02**，不是 TC-RUN-11。TC-RUN-11 是已入库的 web-legacy 方案 Y（`728fa8e`）。本文件其余处没有误写成 TC-RUN-11 的地方，撞号勘误见决策日志同日一节。
- **TC-P1-CLOSE-RUN-02 状态**：RUN 于 09:46 完成，`tsc` 退出码 0，测试 398/398 通过；已转 QA-11，未提交。实现细节（Manager 按既有裁定确定，已报 li）：
  - `last_seen` 为 NULL 时一期不收口。
  - 原因码一期维持 `LEASE_EXPIRED`。
  - 阈值默认 300 秒，只由 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS` 配置。
  - `.pgdata-test-*` 遗留目录另行清理。
  - 详见决策日志。

## 14. li 2026-11-14 09:53「001-003 同意实施」与 MKT / DELIV 状态（Manager 追加，只追加，不改上文）

- **li 原话（09:53）**：「001-003同意实施」。Manager 理解为 EAAGP-001～003 验收通过、同意进入实施（Manager 理解，非 li 原话；已向 li 说明，如有出入再调整）。验收包未逐项勾选，遗留项见决策日志同名一节（L580–L600）。
- **MKT / DELIV 转正式实施**：据第 139 行（§11，li 09:29 裁定③）「正式实施等 EAAGP-001～003 验收之后」，以下两项由「开工准备」转为**正式实施**。原行不改。
  - 第 30 行 T4-MKT（Listing、Grant、Subscription）：「READY；未开工」改读为「正式实施」。其中 S1 Listing 已有 mock 骨架（D-17，未跟踪、未接线，QA 复验 PASS），Grant/Subscription 尚无代码。
  - 第 32 行 T4-DELIV（Manifest、Loader、Ready 证据）：「READY；未开工」改读为「正式实施」。ReleaseManifest 签发/验签已由 T4-ASSET 交付；SessionManifest、装载、Ready 证据、SessionLease 尚无代码。
- 两项上游前置仍未满足：T4-SEC 审批创建 API 与 kind 注册、T4-GW ToolGrant、T4-FLT DSH 资源门禁，任务单清单均未勾选。实施按 Manager 另出的任务卡（建议 TC-P1-IMPL-MKT-01、TC-P1-IMPL-DELIV-01）分切片推进，前置未满足的切片先用契约 mock，不得冒充真实审批或门禁。
- 第 86、87 行（§6 本周 DELIV / MKT 准备项）仍按原文保留；本节不代替任务卡，也不授权提交。

## 15. li 2026-11-14 10:03「先只做 SEC 审批接口」与 001～003 实施安排（Manager 追加，只追加，不改上文）

- **li 原话（10:03）**：「MKT 和 DELIV 等 SEC 审批接口交付后再开工，先只做 SEC 审批接口」。
- **效果**：
  - §14（第 165–173 行）把 T4-MKT、T4-DELIV 记为「正式实施」，开工时点改为等 SEC 审批接口交付；MKT Grant/Subscription 与 DELIV 实施卡暂缓。原行不改。
  - TC-P1-IMPL-SEC-01（EAAGP-003 S4：审批创建 API、kind 注册、payloadHash/SoD 决策端点、撤回）已于 10:03 派给 SEC，先交实施方案，Manager 确认后才写代码。
- **001～003 实施范围（摘要；详见决策日志同日「li 2026-11-14 10:03」一节）**：
  - 第 21 行 EAAGP-002：实施尚未安排。S0～S5 均为 `proposed`，主责 Developer B 未登记，v3.2 中 RBR 为 P2。R-1/R-2 仍在 HEAD（`governance/src/asset-production.ts:247`、`:281`）。
  - 第 20 行 EAAGP-001：六个 Studio 已由 EAAGP-101 实施（QA 有条件 PASS，Human Demo 验收未做），差分切片 S1～S8 无实施任务单。
  - 第 22 行 EAAGP-003：只完成零散补洞（TC-SEC-01/06/07/08、资源吊销、RUN-01/02 等）。S4 统一审批是全局卡点，已由 TC-P1-IMPL-SEC-01 承接。
- **建议卡号（Manager 建议，尚待 li 定；除 SEC-01 外均未派发）**：TC-P1-IMPL-RBR-00～06、TC-P1-IMPL-AST-01～03、TC-P1-IMPL-SEC-01～03。
- **待 li 定**：
  - 002 是否进一期及优先级。
  - 002 主责。
  - 002 七项待决（`EAAGP-002/gap-analysis.md:135-141`）。
  - TC-D3-ARC-02 差分是否纳入 002 验收基线。

## 16. QA-12 处理与 RUN-02 提交（Manager，2026-11-14 10:10，只追加，不改上文）

- **依据**：QA-12 报告 `.tasks/review/EAAGP-004-v2/qa/mgr09-10-appends-2026-11-14.md`（sha256 `2d529d97c60c8a9551f417acf09644385134355aa09e458bacbf5d2b7aa834aa`），结论为有条件 PASS，条件由本节及决策日志同日「QA-12 处理与 RUN-02 提交记录」一节处理。
- **C1**：第 160 行「`last_seen` 为 NULL 时一期不收口」与第 162 行「阈值默认 300 秒，只由 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS` 配置」，已由 li 2026-11-14 10:00 按现状确认。li 原话：「提交 RUN-02 这 3 个文件并 push，两个实现细节按现状确认」。第 161 行「原因码一期维持 `LEASE_EXPIRED`」仍为待办。
- **N1**：第 159 行「已转 QA-11，未提交」已过时。TC-P1-CLOSE-RUN-02 已于 10:01 提交并推送，提交号 `e1a4dec3d85d5041d9b4a4b0f13b83ef9f5e054b`，3 个文件，+177/−79。授权来源为 li 10:00 上述原话，由 Manager 的提交执行器提交。
- **N3**：§13 第 159–163 行的实现细节均**非 li 原话**，是 Manager 按既有裁定确定的：
  - 第 160、162 行已于 10:00 由 li 确认（见上条 C1）。
  - 第 161 行（原因码是否改为离线类）和第 163 行（`.pgdata-test-*` 遗留目录清理）**列为待办**。
- **N4**：§12 第 147 行「『吊销广播的传播时限与节点离线时的处理』：已随吊销广播移到二期，不再是一期待拍板项」是 **Manager 推论**，依据 li 09:29 裁定①「吊销广播放二期」推出，不是 li 原话。如 li 另有意见再调整。

## 17. QA-13 处理与 10:17–10:20 裁定摘要（Manager 追加，只追加，不改上文）

- **QA-13**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr11-13-appends-2026-11-14.md`（sha256 `4ef2c839…e1a3`）结论为有条件 PASS，由本节及决策日志同日一节处理：
  - 第 195 行「已由 li 2026-11-14 10:00 按现状确认」：两项与 li 原话「两个实现细节」的对应关系是 Manager 理解（指 QA-11 报告 C1、C2），li 原话没有逐项点名。
  - 第 166 行标题「001-003 同意实施」多了一个空格，原话为「001-003同意实施」。
  - 第 172 行的 TC-P1-IMPL-MKT-01、TC-P1-IMPL-DELIV-01 是 Manager 建议卡号，尚待 li 定开工时点，未派发；按 li 10:03 原话，等 SEC 审批接口交付。
  - 新卡此后一律写全名。第 185 行「除 SEC-01 外」应读作「除 TC-P1-IMPL-SEC-01 外」。
  - 第 159 行「398/398」是 RUN 自报，QA-11 隔离树实测为 388/388（差额来自未跟踪的 `market-listing.test.mjs`）。
- **TC-P1-IMPL-SEC-01 方案（li 10:17 裁定）**：
  - li 原话：Q-01「平台 admin 也可以批，职责分离照常校验」；Q-01b「审批人必须属于被审批对象所在的租户」；Q-02「上架审核这次一起注册，待决问题关闭后再收紧」；Q-10「一期裁剪同意，回执、桥接双写、独立审计表、批量都推迟」；Q-11「还没有生产库」。
  - Q-12：li 跳过，按 Manager 默认值执行（24 小时过期、nonce 5 分钟，可配置常量）。
  - Manager 定：Q-02a、Q-02b、Q-04、Q-07、Q-13，详见决策日志。
  - Q-03、Q-05、Q-06、Q-08、Q-09 待架构师评审，定下来并经 Manager 确认后才写代码。
- **002（li 10:20）**：
  - li 原话：「002 先只开 R-1/R-2 修正小卡交给 AST，其余等 SEC 审批接口交付后再排」。
  - TC-P1-IMPL-RBR-00 已于 10:20 派给 AST（`asset-production.ts:247`、`:281`）；TC-P1-IMPL-RBR-01～06 暂缓。
- **协作方式**：li 10:19 原话「选择不合理的地方可以跟我讨论」，只记入决策日志。

## 18. QA-14 处理与 10:25 前后进展摘要（Manager 追加，只追加，不改上文）

- **QA-14**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr14-appends-2026-11-14.md`（sha256 `e85101e6…6247`）结论为有条件 PASS，由本节及决策日志同日一节处理：
  - Q-01 / Q-01b：按 li 10:17 卡片所选选项读。平台 admin 可以批；审批人须属于审批对象所在租户；**不要求单租户**。
  - 角色名 `mkt-grant-approver`、`mkt-automation-approver`、`mkt-listing-reviewer` 是 Manager 定，这三个角色加上 admin 都能审批。
  - admin 审批同样须满足同租户和职责分离，这是 Manager 理解，SEC 已按此确认。
  - Q-06 原决定方为「架构师 / li」，已由 li 10:25 裁定。
  - 上架审核 kind 注册在 T4-SEC 清单内，与 MKT 暂缓不矛盾。
  - 第 218 行「只记入决策日志」更正为：PP 也照录了原话。
- **li 10:25 原话**：
  - 「校验值不一致选 B：存储被篡改才作废，提交方传的值不符只返回 409、审批状态不变」（Q-06）
  - 「payload 格式选 B：以 contract-rework 和两份 MKT 契约为准，旧 schema 定义补注已被取代」（Q-08 第 7、8 条）
- **TC-P1-IMPL-ARC-01 评审**（box `/workspace/impl-sec01/arc-review-sec01.md`，`73e72f78…11d8`）：Manager 采纳 Q-03、Q-05、Q-09、Q-02a 路径映射，以及 Q-08 第 1–6、9、10 条。
  - Q-03 静态注册表偏离 M1「建表」，已登记。
  - sweeper 调用角色 admin / automation-operator 为 Manager 定。
  - 详见决策日志。
- **派发（10:25 后，Manager 发出）**：
  - TC-P1-IMPL-SEC-01：第二步编码，不提交，不在开发库跑 migration。
  - TC-P1-IMPL-ARC-02：契约勘误追加。
  - TC-P1-IMPL-ARC-03：定 002 R-2 口径。
- **TC-P1-IMPL-RBR-00（AST 自报，QA 未复验）**：
  - R-1 已改（`asset-production.ts:247` 加 `ONLINE_EVALUATING`，附 1 个测试），工作区未提交。全量 399，去掉 MKT 未跟踪的 10 条为 389。
  - R-2 因设计口径未写清暂停，A/B/C 三种口径已交 TC-P1-IMPL-ARC-03。

## 19. QA-15 处理、R-2 口径 A+ 与契约勘误登记摘要（Manager 追加，只追加，不改上文）

- **QA-15**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr15-appends-2026-11-14.md`（sha256 `006a2945…3f50`）结论为有条件 PASS，由本节及决策日志同日一节处理：
  - 第 234 行「sweeper 调用角色 admin / automation-operator 为 Manager 定」，应读作「Manager 按架构师建议值暂定，待 li 确认」。架构师评审把这一项列为「待 li 定」；已于 10:43 发给 li。
  - 第 223 行的卡片选项文字是 Manager 转述。「不要求单租户」是 Manager 理解，依据是 li 没有选「更严」选项，不是 li 原话。
  - 第 225 行「SEC 已按此确认」应标为 SEC 自报。
  - 一致性单测写死期望枚举，是 Manager 定（偏离评审「测试期读 `.tasks`」的建议，理由是运行时不依赖 `.tasks`）。
  - 「CHECK 可以上」是 Manager 定。架构师附加的两个条件（含 `action/release/break-glass` 共 8 值；先 `NOT VALID` 再 `VALIDATE`）Manager 已采纳，10:33 通知 SEC。
  - Q-02a 为两个文件 `sec-approvals.ts`、`sec-approval-kinds.ts`，白名单精确到这两个文件（Manager 采纳）。
  - 补记 Q-06 两条实现约束、Q-08 ⑤ 存储规范化、M1 一期不提供回滚开关（Manager 采纳）。
  - 备份后缀 `.bak-20261114-arc02` 被两张卡复用，各 6 个文件，未覆盖；今后后缀带卡号和时间。
- **TC-P1-IMPL-ARC-03（R-2）**：架构师结论为 A+（box `/workspace/impl-rbr00/arc-r2-ruling.md`，`09d7aa76…c7dc`），Manager 采纳：
  - 只认 `package_release.evaluation_run_id`，为空时返回 409 `EVALUATION_NOT_BOUND`。
  - 被固定的评估另校验 artifact，`release_id` 须为空或等于本 release。
  - 审批后补跑的评估不替换被固定的那次。
  - AC-3 产品契约不变。
  - 过渡期缺口：审批后补跑失败不再挡签发，要等 `applicability=STALE` 落地。已于 10:40 告知 li。
  - TC-P1-IMPL-RBR-03（digest / applicability 迁移）归 002 S2，等 TC-P1-IMPL-SEC-01 交付后再开；由 AST 单独写，跨 W01B / W03A（Manager 定）。
  - AST 将做开发库只读统计：可签发但 `evaluation_run_id` 为空的 release 数。
  - §18 记的 RBR-00 状态（R-1 文件现状）已过时，以 RBR 复验卡为准。
- **TC-P1-IMPL-ARC-02 / 02b 契约勘误**：架构师自报，未提交，QA 未复验。
  - 6 个契约文件加 1 个新建 errata 文件，哈希已在仓库实测一致，均为纯新增。
  - `usage-grant-contract.md` 实际位于 `architect/` 下，不在 `contract-rework/`。
  - 401 / `AUTH_DISABLED` 跳过步骤、sweep 每批 200 条、端点路径示例：由 SEC 定。
  - `automation-subscription-contract.md:279` 挂起。
  - schema 本体已在 `dda3c6d` 提交。
  - 这一批等 TC-P1-IMPL-SEC-01 交付后与代码一起送 QA。
