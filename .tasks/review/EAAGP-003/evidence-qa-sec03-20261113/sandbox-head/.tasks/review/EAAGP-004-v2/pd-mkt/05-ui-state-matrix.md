# 05 · UI State Matrix（页面 × 状态）— MKT 模块（返工版）

- 文档状态：DRAFT（阶段二返工；待 Human 评审点三）
- 上游：[02 Wireframe](./02-wireframe.md)、[04 Interaction Spec](./04-interaction-spec.md)、[01 IA](./01-page-inventory-and-ia.md)
- 覆盖要求：正常/空/加载/错误/无权限/冲突/STALE/UNKNOWN（EAAGP-HAS §6、REQ-UI-002），并新增：`effectiveState` 激活四态、S-REG（资源门禁）、S-NOENV（无执行环境）、S-TERM（终止链）、E1/E2 版本变体。
- 复现：`prototype-mkt.html?p=<page>&s=<state>&v=<variant>&role=<role>`；截图与哈希见 [07](./07-screenshot-evidence.md)。

## 1. 状态命名

| 类别 | 状态 | 说明 |
|---|---|---|
| 通用 | `S-N` 正常 / `S-E` 空 / `S-L` 加载 / `S-X` 错误 / `S-D` 无权限 / `S-C` 冲突 / `S-S` stale / `S-U` UNKNOWN | 页面级状态 |
| 资源门禁 | `S-REG-NOT_REGISTERED` / `S-REG-SUSPENDED` / `S-REG-REVOKED` / `S-REG-ATTESTATION_EXPIRED` / `S-REG-CHECK_UNAVAILABLE` | DSH 资源自检；列表 200+空，动作 403 `SHR_*` |
| 执行环境 | `S-NOENV` | Grant 生效但池级部署/执行环境不可用；禁止启动 |
| 激活（effectiveState） | `WAITING_APPROVAL` / `ACTIVATION_PENDING` / `ACTIVE` / `ACTIVATION_FAILED` / `RECEIPT_LOST` / `PARAM_CHANGED` / `REJECTED` / `REVOKED` / `EXPIRED` / `SUPERSEDED` / `PAUSED` / `STOPPED` | 服务端计算，前端只渲染；`STOPPED` 时「终止 · 未生效」为派生展示标签（见 §5.3） |
| 终止链（RUN 只读） | `TERMINATION_REQUESTED` / `TERMINATING` / `TERMINATED`（可带 `isPartial` 标记）/ `TERMINATED_UNCERTAIN` / `OFFLINE_HALTED` | 撤权/停用/到期/人工终止；partial 不是状态值 |
| 版本变体 | `E1 下架后 ACTIVE 继续` / `E2 活动+待审修订` | 订阅详情 |

## 2. 状态统一表达规则

| 状态 | 视觉 | 文案要求 | 允许操作 | 禁止表现 |
|---|---|---|---|---|
| S-N 正常 | 白底卡片/表格 + 状态 pill | 展示有效状态、固定版本、更新时间 | 全部合法操作 | 用占位数据冒充真实 |
| S-E 空 | 虚线容器 + 图形 + 标题 + 解释 | 区分「筛选为空」「无可见条目」「无权限」 | 清空筛选/去创建/去申请 | 把空做成 0 指标；把门禁失败伪装成空 |
| S-L 加载 | 骨架屏（与最终布局一致） | 「读取治理事实…」 | 等待 | 显示 0 条或旧数据 |
| S-X 错误 | 错误面板（中性/红） | 业务解释 + `SHR_*`/错误码 + requestId + 重试 | 重试/返回/复制 requestId | 错误伪装为空；只有技术堆栈 |
| S-D 无权限 | 403 面板；禁用 + 原因 | 缺少的 Action；详情统一 404 | 返回/申请权限 | 暴露对象标题、数量、审批人 |
| S-C 冲突 | 横幅/面板（琥珀/红） | 冲突对象、旧值/新值、副作用 | 刷新/基于最新版本重试 | 静默覆盖；重复提交 |
| S-S stale | 琥珀横幅 + `STALE` 标签 | 哪个证据/容量过期、影响哪些动作 | 重新评估/刷新/阻断申请 | 继续显示绿色「通过/兼容」 |
| S-U UNKNOWN | 琥珀横幅 + 感叹号 | 缺哪类权威回执、最后观测、对账方式 | 只读刷新/对账 | 显示成功/ready；前端计时器判 LOST |
| S-REG | 门禁页（服务端原因） | 已注册状态、门禁原因、接口行为、指引 | 重新校验/资源状态深链 | 渲染目录/只读目录；空列表当「暂无」 |
| S-NOENV | 门禁条 warn + 启动禁用 | 授权已生效但无执行环境；原因 | 刷新/联系运维 | 显示 ready/可启动 |
| S-TERM | 终止进度投影（只读） | 请求时间/原因/epoch/各对象状态/partial | 查看证据 | 显示正常完成；删除历史；把 partial 当状态值 |
| 激活四态 | 蓝/红/琥珀 pill + 激活回执卡 | 审批通过≠生效；失败码/截止时间/重试条件 | 查询回执/重试激活（管理员） | 显示「已授权/已生效」 |

> 状态必须「文本 + 颜色 + 图标」三重表达（REQ-UI-006）；颜色 token 见 [03 §1.2](./03-high-fidelity-ui.md)。

## 3. 总矩阵（18 页）

图例：`N` 正常 · `E` 空 · `L` 加载 · `X` 错误 · `D` 无权限 · `C` 冲突 · `S` stale · `U` UNKNOWN · `—` 不适用（附原因）

| 页面 | N | E | L | X | D | C | S | U |
|---|---|---|---|---|---|---|---|---|
| MKT-01 市场目录 | 卡片+筛选+计数 | 无结果/无条目+清空 | 骨架卡片 | 目录读取失败 | 403 `mkt.catalog.read` | 目录版本提示刷新 | 条目证据 STALE+不可申请 | 兼容性/授权 UNKNOWN |
| MKT-02 条目详情 | 证据+能力+新版本 | 对象不存在→404 | 证据骨架 | 详情读取失败 | 统一 404 | 条目已更新提示 | STALE+申请阻断 | 兼容性 UNKNOWN |
| MKT-03 我的上架 | 双修订表格 | 尚未创建+新建 | 表格骨架 | 列表失败 | 403 | revision CAS 冲突 | 来源评估变化 | 审核/发布回执未知 |
| MKT-04 修订编辑器 | 4 步表单 | 无合格来源+原因 | 表单骨架 | 候选/保存失败 | 403 | 保存/提交 CAS 冲突 | 来源 STALE 不可提交 | 提交结果未知 |
| MKT-05 我的授权申请 | effectiveState 列表 | 还没有申请+新建 | 表格骨架 | 列表失败 | 403/他人申请 404 | 参数变化→PARAM_CHANGED | —（授权用 effectiveState，无页面级 stale） | 回执未知在详情表达 |
| MKT-06 授权申请向导 | 5 步表单 | —（无来源时入口不出现） | 表单骨架 | 版本/提交失败 | 403 | 能力越界/参数变化 409 | revision 非 PUBLISHED | 提交回执未知 |
| MKT-07 授权申请详情 | 只读事实+激活回执 | 申请不存在→404 | 详情骨架 | 详情失败 | 404/403 | PARAM_CHANGED（旧审批失效） | —（证据 STALE 时横幅说明） | 回执/查询 UNKNOWN |
| MKT-08 我的订阅 | 订阅+双修订 | 还没有订阅+新建 | 表格骨架 | 列表失败 | 403 | —（订阅修订用 E2） | 池容量/兼容 STALE | 调度回执未知（详情/投影） |
| MKT-09 订阅申请向导 | 6 步表单 | —（无 EVENT 版本时入口不出现） | 表单骨架 | 池/模板/提交失败 | 403 | 版本不可用/参数变化 | 池容量/兼容 STALE | 提交回执未知 |
| MKT-10 订阅详情 | 配置+AUTO+运行控制 | 订阅不存在→404 | 详情骨架 | 详情失败 | 403/404 | 新修订重审（E2） | 池容量/兼容 STALE | 调度回执 UNKNOWN |
| DSH-01 企业 Agent 市场 | 门禁+卡片+筛选 | 资源 OK 但无可见条目 | 骨架 | 目录读取失败 | S-REG 四态/自检不可用 | —（客户端无写） | 授权将到期/池容量不足 | 不存在「只读目录」态 |
| DSH-02 条目详情 | 固定版本/能力上限 | 对象不存在→404 | 详情骨架 | 详情失败 | S-REG 门禁 | — | 证据 STALE（阻断申请） | 兼容性 UNKNOWN |
| DSH-03 授权申请向导 | 3 步表单 | —（无可申请岗位时入口不出现） | 表单骨架 | 提交失败 | S-REG 门禁 | 能力/版本冲突 | 证据 STALE | 提交回执未知 |
| DSH-04 我的申请 | effectiveState 列表 | 还没有申请 | 列表骨架 | 列表失败 | S-REG 门禁 | —（只读） | —（申请状态用 effectiveState） | 状态未知（详情表达） |
| DSH-05 申请详情 | 只读+时间线 | 申请不存在→404 | 详情骨架 | 详情失败 | S-REG 门禁 | — | — | 回执 UNKNOWN |
| DSH-06 我的岗位 | 岗位卡片 | 无已生效岗位 | 骨架 | 列表失败 | S-REG 门禁 | — | S-NOENV / 即将到期提示 | 池可用性 UNKNOWN（启动暂缓） |
| DSH-07 岗位详情/启动前校验 | 7 项装配检查 | 岗位不存在→404 | 详情骨架 | 详情失败 | S-REG 门禁 | — | 即将到期（只提示）/池不可用 | 资源自检不可用→fail-closed |
| DSH-08 自动化 | 订阅/运行/待复核 | 暂无订阅 | 骨架 | 读取失败 | S-REG 门禁 | — | —（运行状态用 RUN 投影） | —（只读投影） |

## 4. effectiveState 矩阵（服务端权威）

| effectiveState | 条件 | 页面文案 | 允许操作 | 禁止 |
|---|---|---|---|---|
| `WAITING_APPROVAL` | status=PENDING_APPROVAL ∧ approval=PENDING | 待审批 | 去 SEC 审批深链；查看申请 | 显示「等待激活」 |
| `ACTIVATION_PENDING` | status=PENDING_APPROVAL ∧ approval=APPROVED ∧ activation=ACTIVATION_PENDING | 审批通过 · 等待激活 | 查询回执；深链 SEC | 显示「已授权/已生效」 |
| `ACTIVE` | status=ACTIVE | 已生效 | DSH 启动/使用；新版本需新申请 | — |
| `ACTIVATION_FAILED` | activation=ACTIVATION_FAILED | 激活失败 + failureCode | 重试激活（管理员）/刷新 | 显示成功 |
| `RECEIPT_LOST` | activation=RECEIPT_LOST | 回执丢失 · 按 approvalId 重查 | 幂等查询；管理员重试 | 显示成功；前端计时器判定 |
| `PARAM_CHANGED` | activation=PARAM_CHANGED ∧ approval=INVALIDATED | 参数变化 · 旧审批失效 | 重新提交 | 显示 ACTIVE |
| `REJECTED` | status=REJECTED | 已驳回 | 调整后重新申请 | — |
| `REVOKED / EXPIRED / SUPERSEDED / PAUSED / STOPPED` | 对应 status | 对应文案 + 终止/暂停说明 | 查看证据/深链 | 显示正常可用 |

> 前端不得自行组合 `status + activationState` 推断；由服务端返回 `effectiveState`（服务端权威，PD 只渲染）。

## 5. 资源门禁与执行环境

### 5.1 S-REG（DSH 资源自检）

| 状态 | 接口行为 | 页面 | 禁止 |
|---|---|---|---|
| 未注册 | `GET /dsh/listings` → 200 `{items:[]}`；动作 → 403 `SHR_RESOURCE_NOT_REGISTERED` | 门禁页：未注册、注册指引、接口行为说明 | 渲染目录/条目数量/只读目录 |
| 已暂停 | 列表 200+空；动作 403 `SHR_RESOURCE_SUSPENDED` | 门禁页：暂停原因、恢复路径 | 显示可启动 |
| 已吊销 | 列表 200+空；动作 403 `SHR_RESOURCE_REVOKED` | 门禁页：吊销、重新注册 | 用旧证书访问 |
| 证明过期 | 列表 200+空；动作 403 `SHR_ATTESTATION_EXPIRED` | 门禁页：过期时间、复证指引 | 显示 ready/可启动 |
| 自检不可用 | 列表不请求/不展示；动作拒绝 | fail-closed 门禁页 `SHR_RESOURCE_CHECK_UNAVAILABLE` | 展示只读目录 |

> 资源自检来源为 FLT 资源状态（不依赖客户端自报 `X-DSH-Resource-Id`；resourceId 由服务端从 mTLS/绑定解析）。

### 5.2 S-NOENV（授权生效但无执行环境）

- 触发：Grant ACTIVE，但池级部署不可用 / 无兼容已注册资源 / Release 不可部署 / executor 不可用。
- 表现：门禁条「池级部署/可用性」「Release 签名/executor」失败；卡片显示 `S-NOENV`；启动按钮禁用；给刷新/联系运维；不显示 ready。

### 5.3 S-TERM（终止链，RUN 只读投影）

| 状态 | 文案 | 说明 |
|---|---|---|
| `TERMINATION_REQUESTED` | 终止请求中 | 先失效 Lease/ToolGrant + epoch 递增 |
| `TERMINATING` | 终止中 | 停止新工具调用，等待安全点 |
| `TERMINATED` | 已终止（可带 `isPartial=true` 标记） | 到达安全点 + 证据落库；部分副作用未完成/未知时仅打标记，不新增状态值 |
| `TERMINATED_UNCERTAIN` | 终止 · 不确定 | 超 grace 无法确认 |
| `OFFLINE_HALTED` | 离线暂停（fail-closed） | Lease 过期无法续租 |
| `STOPPED`（派生展示「终止 · 未生效」） | 已停止 · 派生标签 | effectiveState=STOPPED（P2 枚举）；派生条件：该订阅下存在因停用进入终止链且未生效的复核/运行；副作用不执行、复核关闭、结果只读保留（D3）。标签来源见 06 §3.1 |

### 5.4 订阅暂停 vs 任务暂停（TC-PD-MKT-01 / H-12 / C3）

| 项 | 订阅暂停（PAUSED，允许） | 任务暂停（已取消） |
|---|---|---|
| 对象 | AutomationSubscription | 单个 TaskRun |
| 状态 | `PAUSED`（可恢复） | 无状态；界面无按钮；RUN `/pause` → 409 |
| 行为 | 停止新派发（DRAIN 已受理队列）；PAUSED 时复核照常（D3） | 不提供；「稍后继续」= 停止后重新运行 |
| 文案 | 「暂停订阅 / 恢复订阅」 | 「停止」「重新运行」；禁止「暂停任务」 |

> MKT-10 运行期**仅允许** `trigger.enabled` 与「订阅暂停/恢复」；不提供控制台手动触发（G1）与 P0（G2，服务端 `400 SUB_PRIORITY_NOT_ALLOWED`）。调度子区为 AUTO 只读投影；重试/死信/取消排队归 AUTO（G3）。

## 6. 版本变体

| 变体 | 触发 | 表现 | 截图 |
|---|---|---|---|
| E1 下架后订阅继续 | Listing UNLISTED，订阅 ACTIVE | 横幅「已下架，已生效订阅继续运行；仅禁新申请/编辑」 | 34 |
| E2 活动+待审修订 | 编辑 ACTIVE 订阅生成待审修订 | 双修订 chip；修订历史两行；活动继续运行；通过后原子切换；驳回丢弃待审 | 25、31 |
| 新版本可申请 | Listing 有更新已上架修订 | MKT-02/DSH-06 提示「新版本可申请」；已生效授权固定旧版 | 05、20、45 |

## 7. 状态 → 截图映射

| 状态/变体 | 截图 |
|---|---|
| S-N 主视图 | 01、05、07、08、10、12、13、14、15、16、20、22、25、26、27、28、29、36、41、42、43、45、46、49 |
| S-E | 02、11、37 |
| S-L | 03 |
| S-D | 04、38、39、40 |
| S-C | 19（PARAM_CHANGED）、23 |
| S-S | 06、24、48 |
| S-U | 04/05 组合与 08 说明（页面内 UNKNOWN 横幅；未逐页截图） |
| 激活四态 | 15、16、17、18、19、35、44 |
| S-REG | 38、39、40 |
| S-NOENV | 47 |
| S-TERM | 21（会话终止）、33（订阅终止·未生效） |
| E1 / E2 | 34 / 25、31 |
| DSH 我的岗位 | 45 |

## 8. 覆盖率与诚实边界

- 18 页 × 状态矩阵为**设计覆盖声明**：每格有设计或说明「不适用及原因」；并非每格都有截图。
- 已截图 **49** 张，覆盖 18 页主视图与关键状态；`S-L`/`S-X` 以目录页为代表，其余页面通过原型同一组件渲染（可 `?s=` 复现）。
- 未做真实后端状态联调，本矩阵是**设计基线**，不是运行验证结果（见 [07 §4](./07-screenshot-evidence.md)）。
- `effectiveState` 字段与激活回执由 Architect 契约 proposed 定义；实现以服务端返回为准。
- P0 优先级：向导不提供 P0；若客户端提交 P0，服务端返回 `400 SUB_PRIORITY_NOT_ALLOWED`（P9），页面按字段错误展示；不设自定义优先级拒绝码。
