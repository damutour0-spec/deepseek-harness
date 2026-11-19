# T4-AUTO · Product Designer 交付包（返工版 v3）

- 文档状态：`draft-for-human-review`（按四方调和采纳决策返工；**待 Human 签批 / 基线冻结**）
- 模块：T4-AUTO（调度队列 / 调度器健康 / G3 操作入口）
- Task Order：[.tasks/approved/T4-AUTO/task-order.md](../../../approved/T4-AUTO/task-order.md)
- 返工依据：[adopted-decisions.md](../decisions/adopted-decisions.md) A2/A4/A6/G1/G2/G3/G6；[design-review-decision-table.md](../design-review-decision-table.md)
- 设计基线：**待 Human 签批**（本文不声称已确认、已冻结或已验收）

## 1. 返工结论（A4）

AUTO 只保留**调度队列（dispatchKey）**、**调度器健康**和 **G3 操作入口**；原 AUTO-P01～P09 独立页面已删除：

| 原页面 | 新归属 |
|---|---|
| 订阅列表/向导/详情 | MKT-09/10/11 |
| 执行池列表/详情 + DRAINING | FLT-P01/P02 |
| 运行监控/详情、复核队列/详情 | RUN-01～04 |
| 手动触发 | 一期不开放（G1） |
| 停用订阅 / 终止运行 / 复核决策 | MKT-10 / RUN-02 / RUN-04 |

AUTO 在其他页面只出现为：RUN-02 的**调度决策卡**、MKT-10 的**调度运行态子区**、各处的**池状态徽标 + FLT 深链**。

**TC-PD-AUTO-01 页面收口**：仅 AUTO-01 调度队列、AUTO-02 调度器健康、AUTO-03 抽屉 + G3 三模态；无池配置入口；界面体现派发键去重、TTL 超时 REJECTED、「结果待核实」不可重试。页面清单/线框见 [01](./01-page-inventory-and-ia.md)/[02](./02-wireframe.md)，收口核对见 [tc-pd-auto-2026-11-13.md](./tc-pd-auto-2026-11-13.md)。

**TC-AUTO-01/02**：派发表硬规则（dispatchKey 去重 / TTL / attempt / 重试分类 / 死信归 AUTO）已写入 `scheduling-and-capacity.md` §3.8；可重试错误清单已写入 `automation-subscription-contract.md` §9.1；本包认领与验收见 [tc-auto-2026-11-13.md](./tc-auto-2026-11-13.md)。

## 2. 交付清单

| # | 交付物 | 文件 | 状态 |
|---|---|---|---|
| 1 | 页面清单与 IA | [01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md) | ✅ |
| 2 | Wireframe | [02-wireframe.md](./02-wireframe.md) | ✅ |
| 3 | 高保真 UI 说明 + 23 张截图 | [03-high-fidelity-ui.md](./03-high-fidelity-ui.md)、[assets/](./assets/) | ✅ |
| 4 | UI 状态矩阵 | [04-ui-state-matrix.md](./04-ui-state-matrix.md) | ✅ |
| 5 | 交互规格 | [05-interaction-spec.md](./05-interaction-spec.md) | ✅ |
| 6 | Design Handoff | [06-design-handoff.md](./06-design-handoff.md) | ✅ |
| 7 | 截图证据 | [07-screenshot-evidence.md](./07-screenshot-evidence.md)、[evidence/screenshot-manifest.csv](./evidence/screenshot-manifest.csv) | ✅ |
| 8 | 可交互原型（单文件） | [prototype/auto-console.html](./prototype/auto-console.html) | ✅ |
| 9 | Human 评审卡 | [08-human-review-card.md](./08-human-review-card.md) | ✅ |
| 10 | 开放问题 | [09-open-questions.md](./09-open-questions.md) | ✅ |
| 11 | TC-PD-AUTO-01 页面收口认领 | [tc-pd-auto-2026-11-13.md](./tc-pd-auto-2026-11-13.md) | ✅ proposed |
| 12 | TC-AUTO-01/02 契约与验收认领 | [tc-auto-2026-11-13.md](./tc-auto-2026-11-13.md) | ✅ proposed |

**规模**

- 产品页面 **2 个**：AUTO-01 调度队列、AUTO-02 调度器健康。
- 派发详情**抽屉 1 个**（AUTO-03）。
- G3 操作**模态 3 个**：取消排队 / 重试 / 死信重放。
- 嵌入组件 **3 个**：调度决策卡（RUN-02）、订阅调度运行态子区（MKT-10）、池状态徽标（深链 FLT-P02）。
- 截图 **23 张**（1440×900，含状态/降级/组件预览/自检）。
- 原型自检 **22/22 PASS**（仅前端模型逻辑，不是后端/验收证据）。

## 3. 推荐阅读顺序（约 20 分钟）

1. 本文件 + [08-human-review-card.md](./08-human-review-card.md) 的三个评审点与 6 步走查。
2. [03-high-fidelity-ui.md](./03-high-fidelity-ui.md)：23 张截图与设计说明。
3. [01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)：页面/角色/G3/嵌入组件。
4. [04-ui-state-matrix.md](./04-ui-state-matrix.md)：状态、错误码、L-4 修正。
5. [06-design-handoff.md](./06-design-handoff.md)：读模型/API/Action/嵌入契约/H-25～H-37。
6. [09-open-questions.md](./09-open-questions.md)：残余 15 项待决。

## 4. 原型走查

直接打开：

```text
E:\work\deepseek harness\.tasks\review\EAAGP-004-v2\pd-auto\prototype\auto-console.html
```

演示条：

- 6 步：队列总览 → 排队/取消 → 拒绝/重试（当前 revision）→ 死信重放 → 派发详情/决策卡 → 调度器健康。
- 状态：正常 / 空 / 加载 / 错误 / 无权限 / 冲突 / STALE / UNKNOWN / 部分降级 / 能力不支持 / DEGRADED。
- 角色：AUTO 值班 / 平台运维 / 审计员 / 业务负责人 / 受限。
- 自检：15 项前端模型自检。
- 截图复现：`?shot=...`，完整列表见 [07-screenshot-evidence.md](./07-screenshot-evidence.md) §3。

## 5. 本轮返工覆盖

| 决策 | 落地 |
|---|---|
| **A4** | 删除 9 页 + 5 旧模态；新增 2 页 + 抽屉 + 3 G3 模态；只读池徽标 |
| **A2/A6** | 订阅归 MKT-10、运行/复核归 RUN；AUTO 只交付 C01/C02 嵌入组件与深链 |
| **G3** | 取消/重试/死信重放归 AUTO；同 `dispatchKey`、`attemptNo+1`、新 `market_dispatch_attempt`、`lineageId=subscriptionId`；当前 ACTIVE revision；每次重试重新候选；Action 待 SEC |
| **AUTO-R1** | 重试/重放改为同 dispatchKey + attemptNo+1 + 新 attempt；不再新建 dispatchKey |
| **AUTO-R2** | 池状态：PAUSED 冻结 TTL / DRAINING、CLOSED 立即 REJECTED / 超 `maxPauseHoldMs` 拒绝；补 `EVT_POOL_*` |
| **AUTO-R3** | P0 错误码统一 `SUB_PRIORITY_NOT_ALLOWED`；删除旧 P0 变体 |
| **AUTO-R4** | 死信明确“不可关闭”；非结果待核实可重放，结果待核实永不重试/重放；无关闭入口 |
| **G6** | 不设“成功”标签；队列只表达派发状态；执行完成/复核/投递在 RUN/MKT |
| **G1/G2** | 手动触发、P0 一期不开放；原型无入口 |
| **L-4** | `SUB_TRIGGER_REJECTED`、`CAND_*` 全量替换旧码 |
| **L-1** | 正文字号提升至 13px；表格 12px；表头 11px |
| **L-2** | `?shot=` 参数与预设一致（本包脚本重建） |
| **L-3** | 全局导航恢复 7 工作区；AUTO 落在运行中心 |
| **N-1** | 新增 S-CAP / S-PART / S-ACC |
| **池容量口径** | AUTO 删除跨池求和；池只读徽标，容量口径归 FLT |

## 6. 边界与声明

- **只做设计**：不写生产代码、Migration、API；未修改其他模块/Architect/PD 文件。
- **未 commit/push**。
- **不伪造**：演示数据；截图来自本地原型；不声称已联调/已压测/已验收/Human 已确认。
- **范围外**：订阅、池、运行/复核页面；手动触发；P0；补偿死信；DSH 门禁页。
- **未执行**：真实 API 联调、G3 回放/幂等/并发验证、压测、跨浏览器/移动端 → 均 `NOT RUN`。

## 7. 验证与证据

| 项 | 结果 |
|---|---|
| 原型 JS 语法 | ✅ `node --check` 通过 |
| 原型自检 | ✅ 22/22 PASS（前端模型） |
| 截图 | ✅ 23 张 1440×900；SHA256 清单 |
| 文档链接检查 | ✅ `checkedLinks=2083 broken=0`（pd-auto 无断链） |
| 后端联调/压测/真机 | `NOT RUN` |

## 8. 后续

1. Human 按 [08-human-review-card.md](./08-human-review-card.md) 完成三个评审点。
2. Manager 组织 AUTO + RUN + MKT + FLT + Architect 联合校验 H-25～H-37。
3. Human 签批后冻结基线；此前 Developer 不按本包实施。




