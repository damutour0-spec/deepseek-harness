# TC-PD-FLT-01 池页与节点页扩展 · 入口与深链清单

- 文档状态：`proposed`（D 组页面卡设计认领；不构成实现授权）
- 来源：[task-cards-2026-11-13.md](../decisions/task-cards-2026-11-13.md) D 组；FLT-D1～D5、A1/A2/A4；TC-FLT-01/02（[tc-flt-2026-11-13.md](./tc-flt-2026-11-13.md)）
- 范围：**既有 Node/Assignment/TaskRun 页只扩展入口与深链，不重绘**；P17/P21 双入口同页；池暂停/排空/关闭只对平台运维开放；节点页预留「每节点进程数 / 并发上限」展示位。
- 完成标准：**入口与深链清单落盘**（本文件 §2～§5）、IA/Handoff/README 索引同步、链接检查通过。实现与截图复核 **NOT RUN**。

## 1. 原则

1. **单一页面权威**：池定义/配置/候选唯一页面 = FLT-P01～P04（P17/P21 同页）；AUTO/MKT 只深链，不建副本页。
2. **不重绘既有页**：Node/Instance、Assignment、TaskRun 页面保留既有布局/交互；只在行操作、页头操作或详情侧栏增加**入口/深链**。
3. **写权限唯一**：池的暂停/排空/关闭仅 `mkt.pool.manage`（平台运维）；AUTO 值班只读；审计必留发起人。
4. **节点容量展示位**：既有 Node/Instance 页预留「每节点进程数 / 并发上限」，数值待实测/配置后补（默认 300MB/任务、16 并发≈4.8GB）；不新建节点页。
5. **深链可回退**：所有深链带 `from` 来源参数，目标页面面包屑显示来源；返回不丢失筛选。

## 2. 入口清单（双入口同页）

| 页面 | 主入口（运行中心） | 次入口（Agent 市场/订阅/调度） | 同页规则 |
|---|---|---|---|
| FLT-P01 执行池列表（P17） | 运行中心 →「执行池与调度策略」 | MKT-11 订阅详情「执行池」链接；AUTO 调度队列池徽标 | 同一 pageId/路由；次入口带 `?from=market|auto`；面包屑显示来源 |
| FLT-P02 执行池详情 | P01 行 | MKT-11 `?poolId=&from=market`；AUTO `?poolId=&from=auto`；P09 容量告警 | 唯一写入口；AUTO/MKT 只读 |
| FLT-P03 池成员与候选 | P02「候选与匹配」 | P06「匹配的池」→ 候选 | 只读派生 |
| FLT-P04 新建/编辑池 | P01「新建执行池」；P02「编辑执行池」 | 无（MKT/AUTO 不建池） | 仅平台运维 |
| FLT-P05 DSH 资源列表（P21） | 运行中心 →「DSH 资源」 | P09 告警；P02 成员摘要 | 双入口同页（P21） |
| FLT-P06 资源详情 | P05 行 | P03 候选；P09 告警；P10 事件；既有 Node/Instance/Assignment 页入口 | 唯一详情页 |
| FLT-P07 注册 DSH 资源 | P05「注册 DSH 资源」 | — | — |
| FLT-P08 生命周期与证明 | P06「生命周期」 | — | 吊销申请 202 见 TC-FLT-02 |
| FLT-P09 舰队健康 | 运行中心 →「舰队健康」 | P01/P02 容量告警；P05 顶部 | — |
| FLT-P10 门禁与拒绝审计 | 运行中心 →「资源门禁」 | P09「门禁与拒绝审计」；P06 门禁卡 | — |

> 路由为建议值；实施以控制台路由为准。**不新增 AUTO 池页、不新增 MKT 池页。**

## 3. 深链清单（FLT → 既有页面，只加入口不重绘）

| 来源 | 目标既有页 | 深链参数（建议） | 入口形态 | 权限/备注 |
|---|---|---|---|---|
| FLT-P02 成员摘要行 | Node 与实例（`fleet`） | `?nodeId={nodeId}&instanceId={instanceId}&from=flt-pool` | 行内「查看节点/实例」 | `mkt.pool.read` + 既有页权限 |
| FLT-P02 成员摘要行 | 岗位 Assignment | `?assignmentId={assignmentId}&from=flt-pool` | 行内「查看 Assignment」 | 只读深链 |
| FLT-P02 / P03 资源行 | Assignment / TaskRun | `?assignmentId=` / `?taskRunId=` | 行内链接 | 不复制 Assignment 状态 |
| FLT-P06 身份与租户绑定 | Node 与实例 | `?nodeId=&instanceId=&from=flt-resource` | 页头/侧栏「节点/实例」 | 只读 |
| FLT-P06 Assignment Tab | 岗位 Assignment | `?assignmentId=&from=flt-resource` | 行内链接 | ready/accept 权威在 Assignment |
| FLT-P06 工具事件 Tab | TaskRun 运行详情 | `?taskRunId=&tab=tools&from=flt-resource` | 事件行「运行详情」 | RUN 只读展示最后工具状态 |
| FLT-P09 资源健康行 | Node 与实例 | `?nodeId=&instanceId=&from=flt-health` | 行内「节点」 | 只读 |
| FLT-P10 拒绝事件 | 资源详情 / Node | `?resourceId=&nodeId=&from=flt-gate` | 行内链接 | 审计只读 |
| FLT-P08 密钥与证书 | Node 与实例 | `?nodeId=&from=flt-lifecycle` | 侧栏链接 | 只读；私钥不在管理面 |

## 4. 深链清单（既有页面 → FLT，只加入口不重绘）

| 既有页面 | 入口位置 | 目标 | 参数 | 备注 |
|---|---|---|---|---|
| Node 与实例（`fleet`） | 行操作「资源视图」/详情页头 | FLT-P06 资源详情 | `?resourceId={resourceId}&from=node` | 无 DSHResource 的历史实例：显示“历史实例（未资源化）”，不跳空页（OQ-31） |
| Node 与实例 | 节点详情侧栏「舰队容量」 | FLT-P09 健康 | `?nodeId=&from=node` | 只读 |
| 岗位 Assignment | 行操作「所在池/资源」 | FLT-P02 池详情 / FLT-P06 资源详情 | `?poolId=` / `?resourceId=&from=assignment` | 不展示池调度评分 |
| Task / TaskRun | 运行详情页头/资源字段 | FLT-P06 资源详情 | `?resourceId=&from=taskrun` | 工具事件/证据只读 |
| Task / TaskRun | 池字段 | FLT-P02 池详情 | `?poolId=&from=taskrun` | 只读 |
| 运行台账 | 资源/池筛选结果 | FLT-P06 / P02 | 同上 | 审计只读 |
| （既有 Node 页）**预留展示位** | Node/Instance 列表摘要条 + 节点详情页头 | 不跳新页；数据展开可深链 P09/P06 | — | 字段见 §5 |

## 5. 节点页「每节点进程数 / 并发上限」预留展示位（不重绘）

**位置（既有页内增量，不改布局）**
- Node 与实例**列表页**：摘要区/节点行增加 2 个只读字段（列或行内小字）：`每节点进程数`、`并发上限`。
- 节点**详情页**：页头统计条增加 2 项：`运行中进程数 / 并发上限`、`内存预算与每任务预留`。
- 不新建页面；不改变既有列顺序；空间不足时以「查看舰队容量」深链到 FLT-P09/P06。

**字段（建议，待实测/配置后补数值）**

| 字段 | 类型 | 默认/来源 | 展示 |
|---|---|---|---|
| `processCount` / `runningTasks` | number | 节点心跳/中心计数 | `运行中 12 / 16` |
| `maxConcurrentTasks` | number | `floor(memoryBudgetMB / perTaskReserveMB)`，上限 16 | `并发上限 16` |
| `memoryBudgetMB` | number | 配置（默认 4800） | `4.8 GB` |
| `perTaskReserveMB` | number | 实测建议 300（T-1：281MB） | `300 MB/任务` |
| `memoryUsedMB` | number | 节点上报/中心 | `已用 3.6 GB` |
| `capacityAsOf` / `source` | ISO/enum | 心跳/中心 | `asOf 15:44:58 · 中心计数` |
| `valueStatus` | `PENDING_MEASURE|CONFIGURED` | 一期先 `PENDING_MEASURE` | 未配置时显示“待实测后补数值”，不显示 0 |

**交互**
- 只读；行内「查看」→ FLT-P09 舰队容量（`?nodeId=`）或 P06 资源容量卡。
- 数据缺失/过期 → `UNKNOWN`/`STALE` + 原因；不显示为 0（B4 一致）。
- 权限：既有 Node 页权限不变；FLT 数据只读投影，写操作仍归既有页面/FLT 资源管理。

## 6. 角色与权限（池动作）

| 动作 | 平台运维（`mkt.pool.manage`） | AUTO 值班 | 审计员 | 业务用户 |
|---|---|---|---|---|
| 新建/编辑池 | ✅ | ❌ 只读 | ❌ 只读 | ❌ 403 |
| 暂停/恢复/排空/关闭 | ✅（二次确认 + 审计） | ❌ 只读（徽标深链） | ❌ 只读 | ❌ 403 |
| 查看池/候选/容量 | ✅ | ✅ | ✅ | ❌ 403 |
| 节点页容量展示位 | ✅（只读展示） | ✅（只读） | ✅（只读） | 按既有页权限 |

> AUTO 只读；不得在 AUTO 页面出现池写按钮。池动作影响排队项语义见 P11/N9（PAUSED 冻结 TTL；DRAINING/CLOSED REJECTED；运行中不终止）。

## 7. 落盘核对（完成标准）

- [x] 入口清单（双入口同页）落盘：§2
- [x] FLT → 既有页面深链清单：§3
- [x] 既有页面 → FLT 深链清单：§4
- [x] Node 页展示位与字段（不重绘）：§5
- [x] 权限矩阵（池动作仅平台运维）：§6
- [x] README/IA/Handoff 索引同步
- [ ] 实现与截图复核：**NOT RUN**（需控制台路由确认 + 既有页改动评审）
- [ ] Human 确认入口/深链与展示位：**未确认**

## 8. 依赖与 NOT RUN

- 依赖：Manager 确认既有页路由/view id；Architect 确认 `nodeCapacity` 字段与 `CAND_NODE_MEMORY_INSUFFICIENT` 契约；AUTO/MKT PD 确认深链参数。
- **NOT RUN**：未修改 `console/src`/既有页面、未新增路由、未实现深链解析、未验证权限、未做截图；既有页展示位仅为设计预留。
- 边界：只改 `pd-flt/`；不写生产代码；不 commit/push。
