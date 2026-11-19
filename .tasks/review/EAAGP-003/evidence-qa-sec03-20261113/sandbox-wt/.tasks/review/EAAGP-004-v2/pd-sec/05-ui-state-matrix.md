# 页面状态矩阵（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；未冻结。
- 覆盖：正常、空、加载、错误、无权限、冲突、stale、UNKNOWN（Task 要求前 6 类；补齐冲突/stale/UNKNOWN 与跨模块组合）。
- 原型验证：`?scenario=empty|loading|error|denied|conflict|stale|unknown`；自检 #28 覆盖 **13 页面 × 8 状态 = 104 组合**（含 M01/批量等上下文），无运行时异常。

## 1. 状态统一表达（SEC 语义）

| 状态 | 视觉/文案 | 允许操作 | 禁止 |
|---|---|---|---|
| N 正常 | 白底卡片/表格 + 状态 pill + 数据时间 | 全部合法操作 | 把审批通过写成已授权/已执行 |
| E 空 | 虚线容器 + 原因 + 下一步 | 清空筛选/返回/去申请 | 显示 0 指标；无权限伪装为空 |
| L 加载 | 骨架（统计/表格/卡片），不显示旧值 | 等待/返回 | 显示 0 或旧计数 |
| X 错误 | 错误码 + requestId + 重试 | 重试/复制 ID | 错误伪装为空；只给堆栈 |
| D 无权限 | 403 + 缺失能力；导航过滤；不泄露对象 | 申请权限（演示）/复制 ID | 暴露标题/数量/申请人；区分不存在与无权 |
| C 冲突 | 横幅：对象/版本/影响快照变化；是否副作用 | 刷新/基于最新重试 | 静默覆盖；重复副作用 |
| S stale | 琥珀横幅 + `STALE` + 最后同步 | 只读刷新/对账 | 绿色"生效/受信"；把 stale 当实时 |
| U UNKNOWN | 琥珀/红 + 回执缺失/未完成原因/责任模块 | 只读对账/幂等查询 | 显示绿色成功/ACTIVE/TERMINATED |

## 2. 总矩阵（12 页 × 8 状态）

图例：`N` 正常 · `E` 空 · `L` 加载 · `X` 错误 · `D` 无权限 · `C` 冲突 · `S` stale · `U` UNKNOWN · `N/A` 不适用。

| 页面 | N | E | L | X | D | C | S | U |
|---|---|---|---|---|---|---|---|---|
| **P09 身份与主体** | 主体表/来源/关联/同步 | 无符合主体（筛选≠无权限） | 表格骨架 | 读模型/同步来源失败 | 403 `sec.principal.read` | 来源版本/摘要变化→刷新 | 同步 STALE | **UNKNOWN/ORPHANED**：不显示有效；缺环 |
| **P01 授权管理** | 筛选（组织/岗位/状态/人员/到期/来源/创建人）+列表 | 无授权/筛选为空 | 统计+表格骨架 | 503 + requestId | 导航隐藏+403 | 投影 revision 落后 | 47s 延迟 + STALE | 运行投影 UNKNOWN；激活 RECEIPT_LOST 行 |
| **P02 授权详情** | 固定版本/能力/环境/运行/授权链/生命周期 | 不存在/无权→404 | 卡片骨架 | 读取失败 | 403/404 | 状态/revision 变化 | 运行投影 STALE | 激活 RECEIPT_LOST/运行 UNKNOWN |
| **M01 单条撤销** | 影响预览+原因+勾选 | N/A | 影响计数加载（禁用确认） | 预览失败（禁用） | 撤销按钮禁用（缺权限） | 已撤销→幂等返回首批次 | 影响计数 STALE | 会话终止可能 UNKNOWN 的提示 |
| **P12 批量撤权** | 目标选择/影响快照/二次审批；执行结果逐项 | 无 ACTIVE 目标 | 表格骨架 | 读取/提交失败 | 403 `mkt.grant.bulk-revoke.request` | **BULK_IMPACT_CHANGED**（快照/目标变化） | 影响快照 STALE | 执行 UNKNOWN/部分失败可重试 |
| **P05 审批中心** | 四类 kind + 状态筛选 + 风险变化 | 无待办/筛选为空 | 统计+表格骨架 | 读取失败 | 403 `sec.approval.read` | 已决策/已失效 | 时效/投影 STALE | 决策回执未知（不重复提交） |
| **P06 审批详情** | kind payload + Hash + 校验 + 决策/回执/激活回执 | 不存在/无权→404 | 对象/校验骨架 | 读取失败 | 按钮禁用（权限/SoD） | 已决策/INVALIDATED/BULK_IMPACT_CHANGED | 时效数据 STALE | **RECEIPT_LOST**；决策回执未知 |
| **P03 撤权联动** | 批次+责任模块+异常分类+风险+进度 | 近期无联动 | 表格骨架 | 读取失败 | 403 | 批次并发更新→刷新 | 批次投影 STALE | UNKNOWN 批次；责任模块未回执 |
| **P04 联动详情** | 四阶段+fencing+会话+风险+补偿+关闭条件 | 批次不存在→404 | Stepper/表格骨架 | 读取失败 | 403/404 | 状态已推进/证据新增 | 证据时间戳 STALE | **TERMINATED_UNCERTAIN** + 缺失证据 + 补偿责任 |
| **P07 密钥与信任库** | 5 purpose + 信任锚 + 验签事件 + 信任链 | 未配置密钥 + 接入指引 | 卡片骨架 | 读取失败 | 403 `sec.key.read` | 轮换/锚并发更新 | 信任锚同步 STALE | 信任锚同步 UNKNOWN（不显示受信） |
| **P08 密钥详情/轮换** | 公钥/信任域/依赖/验证/正常轮换；紧急吊销 NOT RUN | 密钥不存在→404 | 卡片骨架 | 读取失败 | 轮换/紧急吊销禁用（权限或目标能力） | 已轮换→防重复 | 验签事件 STALE | 验签 UNKNOWN；未实现 purpose 禁用 |
| **P10 Action 注册表** | 只读 Action/模块/风险/注册状态/角色 | 无匹配 Action | 表格骨架 | 读取失败 | 403 `sec.action.read` | 注册状态变更→刷新 | 注册表投影 STALE | 注册状态未知（不猜测可用） |
| **P11 安全审计关联** | 检索 + 关联链 + 缺环 | 无匹配链路（≠无权限） | 骨架 | 读取失败 | 403 `sec.audit.read` | 事件追加入链→刷新 | 审计延迟 STALE | 缺环显式"证据缺失"（不推断） |

## 3. 跨模块组合状态（新增）

| 组合 | 页面表达 | 禁止 |
|---|---|---|
| SEC APPROVED / MKT ACTIVATION_PENDING | 已通过 + 等待激活回执 | 显示"已授权" |
| SEC APPROVED / 回执丢失 | `RECEIPT_LOST` + 幂等查询 | 显示"已生效" |
| SEC 已命令撤销 / MKT REVOKED / RUN 无回执 | 已撤销 + 凭证失效待确认 | 显示"撤权完成" |
| MKT REVOKED / epoch 已升 / 会话 TERMINATING | 凭证失效 + 终止中 | 显示"已终止" |
| 会话 TERMINATED（`isPartial=true`）/ 补偿 PENDING | 已终止·部分完成 + 补偿待处理 | 显示"全部完成" |
| 批量部分成功（1 失败可重试） | 逐 Grant 结果 + 重试；已成功不回滚 | 汇总成单一成功/失败 |
| Principal UNKNOWN/ORPHANED + Grant ACTIVE | 主体有效性未知 + 关联风险 | 显示主体有效 |
| 未实现 purpose（Manifest/Lease/ToolGrant/Ready） | 目标能力，尚未开放；禁用操作 | 显示为可用/已验签 |

## 4. 关键状态截图索引

| 状态 | 截图 |
|---|---|
| N | [01](./assets/01-grant-list.png)、[02](./assets/02-grant-detail.png)、[09](./assets/09-revocation-board.png)、[12](./assets/12-revocation-detail.png)、[16](./assets/16-approval-queue.png)、[19](./assets/19-approval-grant.png)、[22](./assets/22-approval-subscribe.png)、[23](./assets/23-approval-listing.png)、[24](./assets/24-approval-decided.png)、[25](./assets/30-activation-receipt.png)、[26](./assets/31-bulk-approval.png)、[27](./assets/32-principal-list.png)、[28](./assets/33-principal-detail.png)、[31](./assets/36-bulk-request.png)、[32](./assets/37-bulk-execution.png)、[33](./assets/38-action-registry.png)、[34](./assets/39-audit-links.png)、[35](./assets/41-keys-overview.png)、[37](./assets/43-key-detail.png)、[39](./assets/45-key-rotate.png) |
| E | [04](./assets/04-grant-list-empty.png)、[10](./assets/10-revocation-board-empty.png)、[17](./assets/17-approval-queue-empty.png)、[36](./assets/42-keys-empty.png) |
| L | [05](./assets/05-grant-list-loading.png)、[18](./assets/18-approval-queue-loading.png) |
| X | [06](./assets/06-grant-list-error.png) |
| D | [07](./assets/07-grant-list-denied.png) |
| C | [20](./assets/20-approval-grant-mismatch.png)、[21](./assets/21-approval-grant-sod.png) |
| S | [08](./assets/08-grant-list-stale.png) |
| U | [11](./assets/11-revocation-board-unknown.png)、[13](./assets/13-revocation-detail-unknown.png)、[29](./assets/34-principal-sync-exception.png)、[30](./assets/35-principal-orphaned.png)、[38](./assets/44-key-detail-unknown.png) |
| 目标能力/NOT RUN | [40](./assets/46-key-target-disabled.png)、[41](./assets/47-key-emergency.png) |
| 自检 | [42](./assets/48-selftest.png) |

## 5. 覆盖与限制

- 自检 #28：**13 页面 × 8 状态 = 104 组合**渲染成功，无 `undefined`。
- 未覆盖：M01 的 8 状态逐张截图（模态态由 P02 驱动）、跨模块真实回执的时序场景。
- 未验证：真实后端错误码/超时/重试/并发；需阶段六 E2。

## 6. TC-PD-SEC-01 增量状态（P05 资源吊销 / P11 事件链）

| 状态 | P05 资源吊销 | P11 SECURITY_INCIDENT |
|---|---|---|
| N | 列表/统计/TTL/审批或事后复核 | 事件摘要 + 关联链 |
| E | 无吊销请求（≠无权限） | 无匹配事件（≠无权限） |
| L | 统计/表格骨架 | 链路骨架 |
| X | 503 + requestId | 503 + requestId |
| D | 403 `sec.approval.read`，不泄露资源 | 403 `sec.audit.read` |
| C | 已被他人审批/过期 → 刷新；TTL 到期禁用 | 事件追加/证据新增 → 刷新 |
| S | TTL/审批投影 stale 标注 | 审计延迟标注 |
| U | 执行回执未知（REQUESTED ≠ 已吊销） | 缺环/未回传证据 |
| SoD | 申请人审批禁用；`SOD_VIOLATION` | — |
| break-glass | 24h 倒计时；逾期 `BREAK_GLASS_REVIEW_PENDING` | 缺 POST_REVIEW 节点 |
| 202 | REQUESTED + 资源状态不变；无“已吊销”绿色 | — |

证据：[25](./assets/25-resource-revocation-view.png)、[26](./assets/26-resource-202.png)、[27](./assets/27-resource-sod.png)、[29](./assets/29-resource-breakglass.png)、[40](./assets/40-audit-incident-chain.png)。
