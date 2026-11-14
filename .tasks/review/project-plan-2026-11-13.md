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
