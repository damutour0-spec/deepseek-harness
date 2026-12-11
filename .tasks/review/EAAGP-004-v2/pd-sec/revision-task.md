# T4-SEC 设计修订任务（Human 评审 2026-11-12）

- 来源：Human 对 `pd-sec/` 的正式评审
- 总体结论：**基本认可**（架构 8/10、流程 7/10、职责 7/10、页面 8/10）——**不推翻重做**，保留 8 页结构，重点补身份治理、批量撤权审批、跨模块撤权契约，并同步五项决策。
- 状态：待 Product Designer 修订；修订后交 Architect 联合检查 → Human 冻结；**暂不进入开发**。

## 1. 定位修订（先做）

- `10-system-position-and-design-rationale.md`：
  - SEC 定义从「安全审批模块」升级为 **「EAAGP 企业安全治理控制面」**（身份主体、权限策略引用、授权决策、凭证信任、运行时安全状态、审计证据）。
  - 明确 **SEC / PDP / PEP 三层**：SEC=治理事实、PDP=策略计算、PEP=执行拦截；**SEC Decision ≠ PDP Policy Decision**。
  - 明确撤权三层权威：**MKT**（Grant 事实）、**RUN/GW/DSH**（Lease/ToolGrant/epoch）、**SEC**（命令/审批/证据）。
  - 明确新增：Principal Registry、批量撤权审批。

## 2. P1（冻结前必须改）

| 编号 | 问题 | 修改要求 |
|---|---|---|
| **SEC-R01** | Principal Registry 无管理视图 | 增加「身份与主体」入口：Principal 查询/来源/有效状态/关联 Grant·Lease·任务/同步异常；不必维护企业主数据，但必须有治理视图。 |
| **SEC-R02** | 批量撤销无独立审批 | 新增 `market-grant-bulk-revoke`（或 `security-revocation-review`）kind + Payload（targetGrantIds/orgPositionIds/reason/impactSnapshot）+ 二次审批 + 批量执行任务 + 逐 Grant 结果。**不复用 M01**。 |
| **SEC-R03** | 撤权权威边界模糊 | 明确 SEC 发起/审批/追踪/审计，但 Grant 状态归 MKT、Lease/ToolGrant/epoch 归 RUN/GW、终止归 RUN/DSH；**禁止 SEC 侧记录已撤而 RUN 仍执行**。 |
| **SEC-R04** | PEP 撤权 fencing 顺序不足 | 补：执行前硬约束（epoch/fencing）、在途调用处理、不可中断安全点、超时/离线 fail-closed；**授权失效先于终止回执生效**（短凭证 + 服务端 epoch + 本地 PEP fencing）。 |
| **SEC-R05** | 五项 Human 决策未同步 | 同步 IA/Wireframe/Handoff/Decision Log/原型；OQ 状态区分「Human 已决策」与「Architect 技术契约」。 |
| **SEC-R06** | 审批→Grant 激活缺回执 | 补 SEC Approval × MKT Grant 跨模块状态表 + 激活回执 + 幂等 + 异常（响应丢失/重复回调/参数变化/延迟）。 |

## 3. P2（建议改）

| 编号 | 问题 | 修改要求 |
|---|---|---|
| SEC-R07 | Action Registry 缺治理视图 | 增加只读注册表（名称/模块/资源类型/动作/风险/版本/注册状态/可用角色/是否需审批/废弃） |
| SEC-R08 | 安全审计追踪不完整 | 增加 Principal→Approval→Grant→Session→ToolGrant→Revocation→Termination 关联检索 |
| SEC-R09 | P01 岗位查询不足 | 增加组织/岗位/岗位状态/人员归属/到期/来源/创建人筛选 |
| SEC-R10 | P02 缺完整授权链 | 增加 Grant→Approval→Decision→Session→ToolGrant 追溯 |
| SEC-R11 | P04 风险处理不足 | 增加影响对象/未完成原因/风险等级/责任归属/后续处理/关闭条件；重试终止与补偿分离 |
| SEC-R12 | P06 Hash 展示矛盾 | 统一为**服务端计算、前端展示**（原始/期望/当前/结果/失效原因） |
| SEC-R13 | P07/P08 目标态误导 | 未实现的四类 purpose **禁用轮换/验签**，显示「目标能力，尚未开放」 |
| SEC-R14 | 正常轮换 vs 紧急吊销混淆 | 区分两套生命周期；紧急吊销标 NOT RUN |

## 4. P3（体验优化）

- P01 岗位↔人员下钻；P02 授权生命周期时间线；P05 审批前后差异；P06 风险变化摘要；P03 责任模块与异常分类；P04 补偿结果与关闭状态；P07 密钥依赖关系/信任链可视化。

## 5. 修订顺序（Human 指定）

1. `10-system-position-and-design-rationale.md`
2. IA + 业务流程（新增页面、菜单归属、批量审批、主体关系）
3. 数据模型 + Design Handoff（Approval/Principal/Grant/Revocation Wave/Key 关系）
4. 最后：Wireframe、原型、截图

## 6. 边界

- 只改 `pd-sec/`；不写生产代码、不 commit/push、不改其他模块/Architect 文件。
- 设计基线未冻结；修订后交 Architect 联合检查（API/数据模型/撤权契约），最后 Human 冻结。
