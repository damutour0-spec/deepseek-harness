# 08 · 开放问题与 NOT RUN 清单 — MKT 模块（返工版）

- 文档状态：DRAFT（2026-11-12 返工；随设计包提交 Human / Manager / Architect / SEC）
- 用途：区分「已由 Human 决策/已按裁定落实」「仍待决策」「未执行」，避免把设计假设当已批准结论。
- 关联：[README](./README.md)、[10 返工响应](./10-rework-response.md)、[05 状态矩阵](./05-ui-state-matrix.md)、[06 Handoff](./06-design-handoff.md)

## 1. 已裁定并已落实（不再作为开放问题）

| 决策 | 结论 | 设计落实 |
|---|---|---|
| A1 | 审批/授权管理页面归 SEC；MKT 保留发现、上架编辑、申请向导（控制台+DSH）、我的申请、申请方只读详情；审批/撤销深链 SEC | 删除 MKT 审批/授权管理/审批中心；全部改深链；README/01/06 更正职责 |
| A2 | 订阅对象/页面归 MKT；AUTO 在 MKT-10 嵌入只读调度子区；审批参数只读、修改走新 revision；运行期仅 trigger.enabled 与**订阅**暂停/恢复；池只引用 poolId | MKT-10 增加 AUTO 只读 Tab；运行控制仅允许项；池改为 R-06 引用 |
| H-12/C3 | **任务暂停已取消**：RUN `/pause` → 409，界面不提供任务暂停；「稍后继续」= 停止后重新运行；订阅暂停保留（PAUSED，可恢复） | MKT-10 文案区分「暂停订阅」与「任务暂停」；无任务暂停按钮/状态；见 02 §10.4、04 §5.1、05 §5.4 |
| A3 | 市场审计归 SEC，MKT 深链 | 不建 P14；详情页审计深链 |
| A4 | AUTO 只保留调度队列/健康；调度决策卡嵌入 RUN-02、运行态子区嵌入 MKT-10；AUTO-P01~P09 删除 | MKT-10 AUTO 子区只读；深链 AUTO/RUN |
| B1 | 业务用户在 DSH 以本人岗位申请；管理员可代申请不得自审；DSH 申请向导/我的申请由 MKT 实现；DSH 接口执行资源门禁；Grant 绑定岗位不绑定设备 | DSH-02/03/05 新增；控制台代申请 SoD 提示；门禁 |
| B2 | 启动时选岗位、绑定单一岗位；单候选自动带入；E-01 增加 orgPositionId；岗位失效走终止链 | DSH-07 单岗位选择 + E-01；终止链说明 |
| C1 | 接入 effectiveState（激活四态）；前端只渲染服务端状态 | 全包 effectiveState + 激活回执卡 |
| C2 | 复核 = 副作用/生效前闸门，非创建即待复核；复核前无外部副作用 | 订阅向导复核说明；运行投影标注 AWAITING_REVIEW 为副作用前阻断 |
| D3 | 停用→派生展示「终止 · 未生效」（effectiveState=STOPPED + 终止链；非枚举值）；AWAITING_REVIEW 进终止链、复核关闭；PAUSED 复核照常 | MKT-10 STOPPED 终止链；PAUSED 横幅 |
| E1 | 下架后 ACTIVE 订阅继续，只禁新申请；下架后编辑订阅等同新申请应拒绝 | MKT-08/10 E1 变体与横幅 |
| E2 | 活动修订 + 待审修订并存；通过后原子切换；驳回/过期/激活失败丢弃待审；最多一个待审 | 双修订 chips、修订历史、列表与详情 |
| F1 | 列表 200 空、动作 403 `SHR_*`；resourceId 服务端解析 | DSH 门禁页 + 接口行为说明 |
| F2 | 会话启动唯一入口 E-01 `POST /sessions`；G-09 SUPERSEDED；orgPositionId；同资源门禁 | DSH-07 E-01 |
| G5 | Event 适用裁剪 + capabilityDigest 纳入 payloadHash + 负责人字段（不作授权主体） | 订阅向导步骤 6 + 预览 |
| G1/G2 | 控制台手动触发、P0 优先级一期不开放 | 触发器/优先级说明；服务端拒绝（P0 → `400 SUB_PRIORITY_NOT_ALLOWED`，P9） |
| G6 | 不设“成功”独立标签；筛选区分 COMPLETED/已复核生效/投递成功/失败 | 运行投影状态列（不设成功标签） |
| OQ-28/29/31/32/33/34/35 | 按已关闭 OQ 落实（岗位 SEC 投影、DSH 资源门禁、历史只读、一期触发器、复核策略、容量、裁剪默认最小集） | 见 10 §4 P1-13 |

### 1.1 第二轮定点返工（MKT-R1～R4，2026-11-12）

| # | 返工 | 落实 |
|---|---|---|
| MKT-R1 | 删除旧 partial 状态值 | 全包设计文件 grep = 0（除 09 评审归档引用）；改为 `TERMINATED` + `isPartial` 标记展示；05 §1/§5.3 已一致 |
| MKT-R2 | 「终止 · 未生效」二选一 | 采用**派生展示标签**（`effectiveState=STOPPED` + 终止链状态），不新增枚举；注明来源（05 §5.3、06 §3.1）；待 Architect 若纳入契约再更新 |
| MKT-R3 | P0 拒绝 | 向导不提供 P0；错误码 `400 SUB_PRIORITY_NOT_ALLOWED`（P9）；全包无自定义优先级拒绝码 |
| MKT-R4 | E-01 语义 | 响应 **202**；Action `mkt.session.create`（非旧 task-start Action）；Task 由 RUN 绑定（`POST /internal/run/tasks:bind`） |

## 2. 仍待决策/确认（非 PD 单方可定）

| ID | 事项 | 影响 | 当前设计处理 | 决策人 |
|---|---|---|---|---|
| S-A～S-F | SEC 冻结前必须项（平台 CA、M1+快照兜底、专用撤权双人复核、事件编号、7 个 Action、策略值） | DSH 资源门禁/撤权/审计深链 | 页面按 `SHR_*` 与门禁语义设计；具体机制待 SEC | Human（冻结前） |
| N6 | 复核期间是否占槽位/Lease | MKT-10 AUTO/运行投影 | 只读展示，不推断 | Architect |
| N7 | Event TaskRun 是否有 Lease | 订阅运行投影 | 只读，不展示 Lease 细节 | Architect |
| N10 | 订阅主体岗位失效处理（自动暂停/通知 vs 终止） | MKT-10/DSH-06 状态 | 建议自动暂停 + 通知（MKT 建议），标注待定 | Human |
| N11 | E2 切换点 dispatchKey 谱系口径 | 订阅运行/调度投影 | 不展示谱系细节 | Architect |
| OQ-31 冲突 | 历史 `market-install` 只读映射 vs `usage-grant §10.6` 不迁移 | 列表/审计兼容 | 本包不设计历史页；标注冲突给 Architect/Manager | Manager + SEC |
| D06 通知归属 | 审批结果/生效/终止/新版本通知属于谁 | 跨端通知 | 本包不做通知中心；列开放项 | Manager |
| OPEN-MKT-01 | 下架影响面统计口径（活跃订阅/运行数） | 下架确认文案 | 当前只给定性说明（E1），不展示数字 | MKT + AUTO |
| OPEN-MKT-02 | PENDING 订阅详情的运行投影细化（是否展示历史运行） | MKT-10 | 等待审批变体以横幅区分；运行投影模板待细化 | PD + AUTO |
| OPEN-MKT-03 | 列表分页大小/排序规则 | 全部列表 | 未定；默认 20 条、更新时间倒序为占位建议 | Human |

## 3. 原 PD-MKT 开放问题的处理结果

| 原 ID | 原问题 | 结果 |
|---|---|---|
| PD-MKT-01 | Grant 申请发起者 | **已裁定 B1**：业务用户在 DSH 按本人岗位申请；管理员可代申请不得自审 |
| PD-MKT-02 | DSH「申请授权」按钮行为 | **已裁定 B1**：DSH 实现申请向导 |
| PD-MKT-03 | 能力裁剪默认值 | **已裁定 OQ-35**：默认最小集（全不选） |
| PD-MKT-04 | MKT 审批中心 vs SEC | **已裁定 A1**：并入 SEC，MKT 不建页 |
| PD-MKT-05 | 分页/排序 | 仍待定（OPEN-MKT-03） |
| PD-MKT-06 | 到期提醒 | 部分落实：即将到期仅提示不阻断（P1-7）；续期入口随新申请 |
| PD-MKT-07 | 危险操作附加确认 | 订阅停用需二次确认+原因；撤销在 SEC 由 SEC 设计负责 |
| PD-MKT-08 | 下架是否连带撤销 Grant | **已裁定 E1**：不追溯撤销；仅禁新申请 |

## 4. NOT RUN（未执行项）

| 类别 | 未执行项 |
|---|---|
| 生产代码 | 未修改 `console/`、`governance/`、Migration、SEC 注册表或任何生产文件 |
| 后端/数据 | 未创建 `market_*` 表/API；未连接数据库；未执行 Grant/订阅/审批/激活状态机 |
| 联调 | 未连接 SEC 审批/激活回执、AUTO、RUN、FLT、DELIV、RBR/EVA、DSH；截图为静态原型渲染（E0） |
| 浏览器/交互 | 未执行自动化交互测试；未验证角色切换/表单/并发/幂等/回执；未做多分辨率/暗色/兼容性/可访问性审计 |
| 测试命令 | 未运行 `npm test` / `test:core` / `test:ui`（设计阶段不涉及代码） |
| 版本控制 | 未 `git commit` / `git push` / 建分支 / 合并 |
| Human 确认 | 未取得 Human 对页面结构/高保真/交互的确认；设计基线**未冻结** |
| 需求/契约 | 未修改 REQ-MKT、Decision Log、Task Order、Architect 契约、其他模块 PD 文件 |

## 5. Human 三评审点（返工后复审）

### 评审点一：页面结构

- [ ] 18 页（控制台 10 + DSH 8）是否合理；MKT 只保留发现/上架/申请/我的申请/订阅。
- [ ] MKT 不再有审批/授权管理页面，深链 SEC 是否可接受。
- [ ] DSH 新增申请向导/条目详情/申请详情/自动化是否必要且不过重。
- [ ] 控制台二级导航 4 项是否足够。

### 评审点二：高保真界面

- [ ] effectiveState 激活四态是否清楚；激活回执卡是否可读。
- [ ] 「审批通过 · 等待激活」是否不会再被误认为已生效。
- [ ] AUTO 只读子区与 MKT 配置区区分是否清楚。
- [ ] S-NOENV / S-REG / 终止链是否让风险可见。
- [ ] 能力裁剪默认最小集是否可理解。

### 评审点三：交互流程

- [ ] DSH 申请（本人岗位）→ 我的申请 → 审批 → 激活 状态链是否完整。
- [ ] 代申请 SoD 是否明确；审批/撤销深链是否清晰。
- [ ] E1 下架、E2 双修订、D3 停用终止语义是否正确。
- [ ] 启动前校验（7 项）与 E-01/单岗位绑定是否符合预期。
- [ ] 是否遗漏业务路径（岗位失效、批量撤权、回执丢失、激活失败重试、新版本申请）。

## 6. 后续与依赖

```text
本返工包（2026-11-12）
  → Human 复审三评审点
  → Architect/SEC 回填 H-MKT-01～13 + S-A～S-F 签批
  → 阶段四 产品—技术联合校验（页面/数据/操作/权限/异常一致）
  → Human 确认 + Manager 冻结设计基线
  → Manager 拆 T4-MKT 实施任务（另建 Task Order，经 Human 批准）
  → Developer 实现；QA 独立验证；Human 业务验收
```

## 7. 声明

- 本包未伪造 Human 确认；「已裁定」均引用 [adopted-decisions.md](../decisions/adopted-decisions.md) 与 [design-review-decision-table.md](../design-review-decision-table.md)。
- 契约仍为 `proposed`；引用不代表批准。
- 本包不含生产代码、脚本或依赖变更；原型 HTML 仅供评审，不进入构建产物。
