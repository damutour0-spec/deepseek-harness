# AUTO 模块开放问题（返工版 v3）

- 文档状态：`draft-for-human-review`
- 模块：T4-AUTO；返工依据：[adopted-decisions.md](../decisions/adopted-decisions.md)、[design-review-decision-table.md](../design-review-decision-table.md)
- 说明：原 09 的 OQ-A01～A10 多数已由四方调和决策关闭或转移；本文件只保留**返工后仍待决**的事项，并记录旧项去向。全部状态为 `PENDING`，不构成已确认结论。

## 1. 旧开放问题去向

| 旧 ID | 原事项 | 去向 | 依据 |
|---|---|---|---|
| OQ-A01 | 无容量策略 | **CLOSED**：排队 + TTL 拒绝 + 告警；一期不自动扩缩容 | OQ-34 / 调和决策 |
| OQ-A02 | 复核超时/驳回 | **TRANSFERRED**：RUN-03/04（复核归 RUN） | A6、OQ-PDRUN-01 |
| OQ-A03 | 停用订阅时待复核运行 | **CLOSED**：STOPPED/EXPIRED 进终止链，终态“终止·未生效”；PAUSED 复核照常 | D3 |
| OQ-A04 | P0 准入 | **CLOSED**：一期不开放（G2） | G2 |
| OQ-A05 | 池 DRAINING 页面归属 | **CLOSED**：池归 FLT；AUTO 只读徽标 + 深链 | A4/N1、FLT-D1/D3 |
| OQ-A06 | partial/补偿 | **TRANSFERRED**：RUN 终止/补偿（OQ-SEC-07） | A6、C3 |
| OQ-A07 | 一期触发类型 | **CLOSED**：SCHEDULE + API | OQ-32 |
| OQ-A08 | 复核人资格/自审 | **TRANSFERRED**：RUN-04 | A6 |
| OQ-A09 | 证据导出再授权 | **TRANSFERRED**：SEC（v3.1 §8.5） | A3/SEC |
| OQ-A10 | 证据保留窗口 | **CLOSED（原则）**：按数据分类/SEC 配置，不硬编码 | v3.1 §11.6 |
| 旧 M03 手动触发 | 控制台手动触发 | **CLOSED**：一期不开放（G1） | G1 |
| 旧 M04 池 DRAINING | 池操作 | **CLOSED**：归 FLT；AUTO 删除 | A4 |
| 旧 P06～P09 运行/复核 | 页面归属 | **CLOSED**：归 RUN；AUTO 只提供 C01 决策卡 | A4/A6 |

## 2. 本轮仍待决（PENDING）

| ID | 事项 | 推荐 | 决策人 | 影响 |
|---|---|---|---|---|
| OQ-A11 | 派发队列/详情/健康读 API 与路径前缀 | 新增只读 API；路径由 Architect 收口 | Architect | 页面可实现性 |
| OQ-A12 | G3 三个 Action 的 SEC 注册与命名 | `mkt.automation.dispatch.cancel/retry/replay`（暂定） | SEC | 按钮投影/审计 |
| OQ-A13 | 重试/重放的 attempt 谱系与切换点 | 同 dispatchKey、attemptNo+1、`market_dispatch_attempt`、`lineageId=subscriptionId`；防切换点重复派发 | Architect（P2 §3.4） | G3 幂等 |
| OQ-A14 | 重试是否计入订阅配额/重试次数上限 | 建议计入；上限可配；不在 UI 提供版本选择 | Architect + MKT | 配额/验收 |
| OQ-A15 | 死信重放的输入/payload 语义；死信不可关闭 | 保留原 eventId；按当前 ACTIVE revision 重新候选；沿用原输入；死信只读、仅重放 | Architect（N12/P9） | 重放行为 |
| OQ-A16 | 派发记录/死信保留期与查询窗口 | 与审计保留一致（待 SEC） | SEC + Architect | 队列查询/证据 |
| OQ-A17 | 调度器健康指标 API、阈值、asOf 新鲜度 | 采用调度契约 §5.2 建议阈值；标“建议值” | Architect | 健康页 |
| OQ-A18 | 嵌入组件槽位/刷新/权限降级 | RUN-02 证据区、MKT-10 调度子区；AUTO 不可用时 S-PART | RUN/MKT PD + Architect | 跨模块 |
| OQ-A19 | 池状态对排队项语义（PAUSED 冻结 TTL / DRAINING/CLOSED 拒绝 / `maxPauseHoldMs`） | 依 P11 §3.1：PAUSED 冻结、超上限 `EVT_POOL_PAUSED_TIMEOUT`；DRAINING/CLOSED 立即 `EVT_POOL_DRAINING/CLOSED`；运行中不终止 | FLT + Architect（N9） | 队列/子区 |
| OQ-A20 | G6 下游标签：COMPLETED（未复核）/已复核生效/投递成功/投递失败 | RUN/MKT 采用四类筛选，不使用“成功” | RUN/MKT PD | 交叉展示 |
| OQ-A21 | AUTO 值班人员与权限（G4） | 只读 + G3；不审批/不改订阅/不写池 | Human/Manager | 角色矩阵 |
| OQ-A22 | 触发拒绝子原因枚举 | `SUBSCRIPTION_NOT_ACTIVE`/`TRIGGER_DISABLED`/`RATE_LIMITED`；P0 使用独立码 `SUB_PRIORITY_NOT_ALLOWED`（不使用其他 P0 变体） | Architect + SEC | 健康页/错误码 |
| OQ-A23 | 单写租约/多实例的展示与告警阈值 | 只读展示主/备、心跳、租约；阈值交 Architect | Architect | 健康页 |
| OQ-A24 | 重试分类的新错误码登记 | `EVT_DISPATCH_FAILED`/`EVT_NODE_LOST`/`EVT_DISPATCH_LEASE_EXPIRED`/`EVT_CANDIDATE_RACE`/`EVT_RESULT_UNVERIFIED` 需 Architect/SEC 登记 | Architect + SEC | 队列/重试/死信 |
| OQ-A25 | “自动重试最多 3 次”的口径 | 本包按 **3 次重试（不含首次；attemptNo≤4）**；若按总尝试 3 次需改 `maxRetries=2` | Architect + Manager | 重试上限 |

## 3. 决策请求格式（摘要）

对每条 PENDING，建议按以下格式确认：

1. **当前问题**：UI/数据行为不明确。
2. **业务影响**：影响值班排障、G3 操作安全或与 MKT/RUN/FLT 的边界。
3. **Agent 推荐**：见 §2。
4. **备选**：不提供该能力/改为 P1/由其他模块承担。
5. **需要决策**：是否采纳推荐；若不采纳，指定替代方案与责任人。

## 4. 已由本轮返工直接处理的项（无需再决策）

| 项 | 处理 |
|---|---|
| A4 页面删除 | AUTO-P01～P09 删除；旧 M01～M05 删除；保留 AUTO-01/02/03 + 新 M01/M02/M03（G3）+ C01/C02/C03 |
| G3 Owner | 取消/重试/死信重放归 AUTO（派发层）；RUN 只读深链 |
| G6 | 不设“成功”标签；队列只表达派发状态 |
| G1/G2 | 手动触发、P0 一期不开放 |
| L-4 | `SUB_TRIGGER_REJECTED`、`CAND_*` 已回写原型/文档 |
| 容量口径 | AUTO 删除跨池求和；池只读徽标，容量归 FLT |

## 5. 状态记录

| 日期 | 事件 | 记录人 | 说明 |
|---|---|---|---|
| 2026-11-12 | 返工 | AUTO PD Agent | 按四方调和决策 A2/A4/A6/G1/G2/G3/G6 重做；残余 13 项 PENDING |
| 2026-11-13 | TC-AUTO/TC-PD 认领 | AUTO PD Agent | 补重试分类/派发表硬规则/结果待核实；新增 OQ-A24/A25，残余 15 项 PENDING |

> 本文件不构成任何“已确认”结论；Human/Architect/SEC 决策后由 Manager 更新 Decision Log 并回写设计。



