# M4 启动计划（2026-12-25；Owner 已允许推进 M4）

- 依据：Owner 2026-12-25 判定 M3 PASS（带明示残余 item 182）、允许推进 M4；`m0-m5-production-roadmap.md` §2.5 M4 Runtime Execution Passed
- 状态：**M4 NOT PASS**（仅启动/计划）；**M4 退出前 item 182 真实外部 LAB 必须完成/关闭**；不因 M4 推进而开启 MARKET 或改生产
- 基线：主线 `94c2c01`；生产 `830ec81c`/migrations 88/health 200；`MARKET_*` 关闭；准入 CONDITIONALLY ADMITTED
- 角色：B 线主责 B 工作包（ACX-B-M4）；A/C 独立验证；RUN 负责 GAPA-R4-01/02；A/C 负责 A/C 工作包；Owner 最终判定

## 1. M4 退出条件（路线图 §2.5）
| 列 | 工作包 | 交付物 | 依赖 | 退出必须为真 |
|---|---|---|---|---|
| A | 被装载 Release 与 Digest，不写 Grant/Assignment | M2 Release 可重算 | M2 | 装载引用版本集合与 Release 一致 |
| **B** | **Runtime/Node 身份与 Tool 调用授权** | **`ACX-B-M4`** | M1、M3 Decision 链；节点文件排在 PDP 任务之后 | **节点身份、Human Actor、委托可同时读出；每次受保护 Tool 调用仍有新 Decision** |
| C | 消费结果出现在该 Grant/Digest 上 | 使用层事实引用 | M3 | 不把装载成功写成 BusinessOutcome |
| RUN | 签名边界、DSH 装载、真实执行 | `GAPA-R4-01`、`GAPA-R4-02` | R2-02、R3-01、R1-04、B 门 | 三层证据同时成立 |
- **Joint Gate M4**：同一 Release/Digest 上同时有 Manifest 验签、DSH 装载对账、TaskRun 与 Tool Decision 回溯；M3 证据若因 Manifest 契约变化失效须先重跑受影响 M3；环境标签 `lab`/`integration`，不是生产

## 2. B 线 M4 工作分解（建议，待 Owner/A/C 确认）
| ID | 工作包 | 内容/证据 | 状态 |
|---|---|---|---|
| M4-B1 | 节点身份 + Human Actor + 委托同链 | 在每个受保护 Tool 调用/Decision 审计中同时读出节点身份、Human Actor、委托；`ACX-B-M4` 矩阵 | 待启动 |
| M4-B2 | 每次受保护调用新 Decision | 节点/装载路径不缓存旧 ALLOW 绕过；旧 epoch/旧 DENY 拒绝；审计可回放 | 待启动（复用 M3 证据，但 Manifest 变化须重跑） |
| M4-B3 | CONTEXT 节点回显/节点联调（item 117） | node-agent 白名单已合（PR #164）；错误码统一 `MF_INVALID_CONTEXT_ENTRY`（本次）；真机/隔离库/PG16/真实引擎复跑 | 代码已备；M4 实测待做 |
| M4-B4 | 真实外部 QMS/ERP/RIT 联合 LAB（item 182） | 见 `item182-external-lab-plan-20261225.md`；Owner/环境 owner 提供环境；A/C 独立复核 | **NOT RUN / 硬前置** |
| M4-B5 | 审计/证据与回滚边界 | 回滚/撤权追加审计、不改旧审计；历史 TaskRun 指向当时 Release；证据归档 | 随 B1–B4 |
| M4-B6 | 与 RUN/A/C 的 Joint Gate 对账 | Manifest 验签、DSH 装载对账、TaskRun/Tool Decision 回溯；同一 Release/Digest | 待各列 |

## 3. 立即动作（2026-12-25 起）
1. **item 117**：错误码统一（`MF_INVALID_CONTEXT_ENTRY`）本 PR；准备 M4 节点联调清单（真机/隔离库/PG16/真实引擎）；与 RUN/A/C 约定节点升级窗口
2. **item 182**：本计划已出；Owner/环境 owner 提供独立环境+外部 RIT 节点/证书后，B 定稿外部 LAB 脚本（fail-closed 环境预检）+ 隔离库；A/C 先审计划
3. **M4 B1/B2 设计**：先厘清“节点身份/Human Actor/委托”当前字段与审计位置（读现有 Decision 审计/节点注册/RIT 证据），形成矩阵与缺口清单；不改产品前先出方案/验收矩阵
4. **Joint Gate**：向 A/C/RUN 确认 M4 A/C/RUN 的负责人/交付物/时间；B 提供 B 线证据接口
5. **约束**：不开启 MARKET；不写生产；不做生产部署；不把 LAB/夹具当生产准入；item 182 未关前 M4 退出保持 HOLD

## 4. 待 Owner/A/C 确认
- M4 B1/B2 的验收矩阵/字段口径（节点身份、Human Actor、委托、审计位置）
- item 117 真机/隔离库/PG16/真实引擎窗口与节点升级安排
- item 182 环境/外部 RIT 节点/证书与窗口（Owner/环境 owner）
- A/C 对 `item182-external-lab-plan-20261225.md` 的审阅意见
- M4 是否设独立任务/提醒；A/C 侧 12-26 10:00 提醒（117/164 复查）可对齐

## 5. 明确不声称
- 不声称 M4 PASS、不声称准入转正、不声称 item 182 已验证；M4 仍 NOT PASS，MARKET 保持关闭
