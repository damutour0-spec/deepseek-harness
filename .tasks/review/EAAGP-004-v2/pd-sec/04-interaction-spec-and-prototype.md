# 交互规格与可交互原型（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；未冻结。
- 上位：[02-wireframe.md](./02-wireframe.md)、[05-ui-state-matrix.md](./05-ui-state-matrix.md)
- 原型：单文件、零依赖 [`prototype/sec-console.html`](./prototype/sec-console.html)
- 证据：自检 32/32 ✅ [截图](./assets/48-selftest.png) · [`evidence/capture-result.json`](./evidence/capture-result.json)

## 1. 原型运行

| 用途 | 操作 |
|---|---|
| 正常走查 | Chrome/Edge 打开 `prototype/sec-console.html`（`file://`，无需服务器） |
| 指定截图 | `?shot=<id>`（如 `grant-list`、`approval-grant-mismatch`、`bulk-approval`、`principal-sync-exception`） |
| 覆盖状态 | `?scenario=normal|empty|loading|error|denied|conflict|stale|unknown` |
| 覆盖身份 | `?role=grantAdmin|grantApprover|subApprover|listingReviewer|secAdmin|ops|auditor|businessUser` |
| 隐藏走查条 | `?demoBar=0` |
| 逻辑自检 | `?selftest=1`（32 项；`window.__selftest`） |
| 身份切换 | 右上角下拉（演示；真实身份由治理服务验证） |
| 状态模拟 | 右下角抽屉 / 走查条 ⑤ |
| 设计走查 | 顶部 ①～④ 快捷入口 + 重置 |

零依赖：无外部字体/JS/图片/网络请求，断网可用。

## 2. 交互总则（v2）

| ID | 规则 | 体现 |
|---|---|---|
| IX-01 | 权限先于 UI；动作禁用并给原因 | 全部页面 |
| IX-02 | 菜单隐藏不是授权；深链 403 不泄露 | 全局导航/403 |
| IX-03 | 危险操作二次确认；单条撤销与批量撤权分离 | M01 / P12 |
| IX-04 | 审批决策 7 项校验；任一失败禁用 | P06 |
| IX-05 | 审批通过 ≠ 生效；激活/批量执行结果分开 | P06/P02/P12 |
| IX-06 | 撤权三层：SEC 命令/MKT 事实/RUN 凭证与终止；不单方面记完成 | P03/P04 |
| IX-07 | fencing/epoch 先于终止；在途调用未知不强报停止 | P04 |
| IX-08 | 幂等：撤销/批量/决策/激活查询/轮换 | M01/P06/P12/P08 |
| IX-09 | 失败不伪装：空/错/UNKNOWN/partial 独立表达 | 全页面 |
| IX-10 | 刷新不丢上下文；筛选/详情保留 | 列表↔详情 |
| IX-11 | 状态可走查（8 类） | 抽屉 / `?scenario=` |
| IX-12 | 演示标注；Hash 服务端计算、前端只展示 | 全部 / P06 |

## 3. 逐页交互（v2 增量）

### 3.1 P09 身份与主体（新增）

| 编号 | 触发 | 前置 | 结果 | 异常 |
|---|---|---|---|---|
| A01 | 查询/筛选主体 | `sec.principal.read` | 按类型/状态/来源/关键词过滤 | 空结果≠无权限 |
| A02 | 打开主体详情 | 同上 | 来源/有效性/岗位/关联/同步异常 | 不存在/无权→404 |
| A03 | 重新同步 | `sec.principal.sync` | 刷新治理视图（演示）；不修改主数据 | 来源不可达→保持 UNKNOWN |
| A04 | 查看关联 Grant/审计 | 同上 | 跳 P02/P11 | 缺回执显示未知 |
| A05 | 下钻岗位/人员 | 同上 | P01 按主体过滤 | 关联为空显示说明 |

### 3.2 P12 批量撤权（新增）

| 编号 | 触发 | 前置 | 结果 | 异常 |
|---|---|---|---|---|
| B01 | 勾选目标 Grant | `mkt.grant.bulk-revoke.request` | 更新影响快照（Grant/会话/Lease/ToolGrant/风险） | 目标须 ACTIVE |
| B02 | 选择原因/备注 | 同上 | 更新 payload | 原因必填 |
| B03 | 提交二次审批 | 同上 | 创建 `market-grant-bulk-revoke` 审批（PENDING）；跳 P06 | 影响快照绑定 digest |
| B04 | 查看批量审批 | 审批读权限 | 跳 P06（kind=BULK） | 已决策只读 |
| B05 | 审批通过 | 审批人 + SoD + 快照未变 | 创建批量执行任务（EXECUTING） | 快照变化→禁止 |
| B06 | 查看逐 Grant 结果 | 读权限 | 汇总+逐项+关闭条件 | 部分失败可重试 |
| B07 | 重试失败项 | `mkt.grant.bulk-revoke.request` | 仅失败项重试；已成功不回滚 | 幂等 |

### 3.3 P10 Action 注册表（新增，只读）

| 编号 | 触发 | 结果 |
|---|---|---|
| C01 | 按模块/注册状态/风险筛选 | 只读列表；空结果说明 |
| C02 | 打开行 | 只展示元数据（无注册/修改入口） |
| C03 | 注册规则说明 | 解释 PROPOSED/DEPRECATED/C-01 |

### 3.4 P11 安全审计关联（新增）

| 编号 | 触发 | 结果 | 异常 |
|---|---|---|---|
| D01 | 输入 traceId/对象 ID 检索 | 匹配关联链 | 无匹配空状态 |
| D02 | 查看链 | Principal→…→Termination，缺环标"证据缺失" | 不推断未发生事实 |
| D03 | 清除 | 返回全部链（演示） | — |

### 3.5 P04 撤权详情（增强）

| 编号 | 触发 | 前置 | 结果 | 异常 |
|---|---|---|---|---|
| E01 | 对账（只读） | `sec.revocation.read` | 重读批次/证据，无副作用 | UNKNOWN 不改成功 |
| E02 | 重试终止推送 | `mkt.grant.bulk-revoke.request` + IN_PROGRESS | 只记录请求；证据仍待回证 | 不伪造 TERMINATED |
| E03 | 补偿决策（演示） | `sec.compensation.approve` | 记录补偿结果；关闭条件仍看回执 | 无待处理时提示 |
| E04 | 查看 fencing/风险/关闭条件 | 读权限 | 责任模块、异常分类、未完成原因 | 缺证据显示缺失 |

### 3.6 P06 审批详情（增强）

| 编号 | 触发 | 前置 | 结果 | 异常 |
|---|---|---|---|---|
| F01 | 通过/驳回 | 7 项校验通过 | 决策 + nonce 消费 + 回执 | 失败禁用 |
| F02 | 查看 Hash 五字段 | 读权限 | 原始/期望/当前/结果/失效原因 | 前端不复算 |
| F03 | 查询激活回执 | 已通过 + RECEIPT_LOST | 幂等查询；查到 ACTIVE 才显示已激活 | 未查到保持 UNKNOWN |
| F04 | 批量审批通过 | SoD + 快照一致 | 创建批量执行任务 | 跳 P12 查看结果 |
| F05 | 查看风险变化/前后差异 | 读权限 | 风险 before→after、diff | 无变化显示"无差异" |

### 3.7 P07/P08 密钥（增强）

| 编号 | 触发 | 前置 | 结果 | 异常 |
|---|---|---|---|---|
| G01 | 正常轮换 | `sec.key.manage` + 已实现 purpose | 新钥 ACTIVE、旧钥 ROTATING | 未实现 purpose 禁用 |
| G02 | 验签自检 | 已实现 purpose | PASS/FAIL/UNKNOWN + 检查项 | 未运行不显示通过 |
| G03 | 查看信任链/依赖 | 读权限 | purpose→对象链路 | 目标能力标 amber |
| G04 | 紧急吊销 | — | **NOT RUN**：仅展示生命周期与禁用入口 | 不提供可执行按钮 |
| G05 | 查看目标能力 | 读权限 | "目标能力，尚未开放" + 禁用 | 不显示已实现 |

### 3.8 P01/P02/M01（增强）

- P01 筛选/主体下钻/批量入口；P02 授权链/激活状态/生命周期；M01 仍只做单条撤销。

## 4. 关键流程

### 4.1 审批 → 激活回执

```text
创建审批 → SEC 校验（kind/Hash/时效/SoD/nonce）→ APPROVED
→ ACTIVATION_PENDING → MKT 回执：ACTIVE / FAILED / RECEIPT_LOST / PARAM_CHANGED
→ 页面只在收到 ACTIVE 回执时显示已激活；超时显示 RECEIPT_LOST + 幂等查询
```

### 4.2 单条撤销 → fencing → 终止

```text
M01 确认 → MKT revoke（幂等）→ Grant REVOKED 回执
→ RUN/GW：Lease/ToolGrant 失效 + epoch+1 + fencing
→ 推送终止 → 安全点 → TERMINATED/PARTIAL/UNCERTAIN
→ 页面先显示凭证失效，再显示终止中；UNKNOWN 不显示成功
```

### 4.3 批量撤权审批 → 执行

```text
P01/P12 选择 ACTIVE Grant/岗位 → impactSnapshot + payloadHash
→ 创建 market-grant-bulk-revoke 审批（申请人≠审批人）
→ 审批通过 → 批量执行任务（逐 Grant 幂等）→ 逐项结果（REVOKED/FAILED/SKIPPED）
→ 部分失败可重试；已成功项不回滚；关闭条件=回执+会话终态+补偿责任
```

### 4.4 正常轮换 vs 紧急吊销

- 正常轮换：重叠窗口 + 验证方同步计划；新钥 ACTIVE、旧钥 ROTATING→RETIRED。
- 紧急吊销：独立生命周期（REVOKE_PENDING→REVOKED），NOT RUN，仅设计定义。

## 5. 原型自检（32/32 PASS）

运行：`?selftest=1`；截图：[42-selftest.png](./assets/48-selftest.png)。

| # | 检查项 | 结果 |
|---|---|---|
| 01 | 撤销 ACTIVE Grant → REVOKED 且 epoch+1 | PASS |
| 02 | 撤销生成联动批次并覆盖运行中会话 | PASS |
| 03 | 重复撤销幂等（不新增批次） | PASS |
| 04 | 撤销后新工具调用 DENY（GRANT_REVOKED） | PASS |
| 05 | 已完成事实/审计不被撤销改写 | PASS |
| 06 | 职责分离：申请人=当前身份禁止决策 | PASS |
| 07 | payloadHash 不一致 → INVALIDATED 禁止决策 | PASS |
| 08 | 审批过期 → 禁止决策 | PASS |
| 09 | 决策通过 → nonce 一次性消费 | PASS |
| 10 | 审批通过后 Grant 仍待下游校验（不直接 ACTIVE） | PASS |
| 11 | 重复决策被拒（无第二次副作用） | PASS |
| 12 | 下游校验后 Grant → ACTIVE（演示） | PASS |
| 13 | 四类 kind 均有独立 payload 摘要 | PASS |
| 14 | 能力裁剪 ⊆ Revision（只减不增） | PASS |
| 15 | 密钥轮换：新 ACTIVE/旧 ROTATING + 信任锚 | PASS |
| 16 | 验签：锚缺失 FAIL / 同步未知 UNKNOWN | PASS |
| 17 | TERMINATED_UNCERTAIN 不显示绿色成功 | PASS |
| 18 | Principal 同步异常 → UNKNOWN（不显示 ACTIVE） | PASS |
| 19 | Principal 归属缺失 → ORPHANED + 异常可见 | PASS |
| 20 | 批量撤权：非申请人可决策；自审被 SoD 阻断 | PASS |
| 21 | 批量影响快照/目标变化 → 禁止决策 | PASS |
| 22 | 批量执行逐项结果且部分失败不回滚 | PASS |
| 23 | 审批通过但激活回执丢失 → RECEIPT_LOST | PASS |
| 24 | fencing/epoch 证据可见；UNKNOWN 缺证据 | PASS |
| 25 | Action 注册表含 PROPOSED/DEPRECATED（只读） | PASS |
| 26 | 审计关联缺环显式标注（不推断） | PASS |
| 27 | 未实现 purpose 禁用轮换/验签；紧急吊销 NOT RUN | PASS |
| 28 | 8 状态 × 13 页面（104 组合）渲染无异常 | PASS |

> 自检是原型内逻辑检查，不连接后端、不执行真实密码学，不构成 QA/验收。

## 6. 未实现

- 真实网络/幂等持久化/审批事务/PEP/fencing/终止回证/补偿/密钥验签：**NOT RUN**。
- 键盘全量导航/屏幕阅读器完整标签：仅基础 aria/Esc；未做完整无障碍测试。
- 游标分页与后端筛选：原型内全量过滤。

## 7. TC-PD-SEC-01 增量交互（资源吊销/安全事件）

| 编号 | 触发 | 结果 | 异常 |
|---|---|---|---|
| H01 | P05 切换「资源吊销」 | 显示 REQUESTED/break-glass/过期/已吊销 + TTL | 空/无权限独立 |
| H02 | 发起吊销（需二次确认） | 必填事件号/原因/勾选 → 202 REQUESTED；资源状态不变 | 缺事件号禁止提交 |
| H03 | 审批 | 仅非申请人可批；通过→执行吊销+级联 | 同人 → `SOD_VIOLATION`，按钮禁用 |
| H04 | break-glass | 必须带事件号；立即执行；24h 倒计时+事后复核 | 24h 未复核 → `BREAK_GLASS_REVIEW_PENDING` |
| H05 | 事后复核 | 非 break-glass 执行人可复核；记录 POST_REVIEWED | 同人 → SoD 禁止 |
| H06 | P11 按事件号检索 | SECURITY_INCIDENT 链 + 缺环标注 | 无匹配空状态；不推断 |

原型自检新增 #29–#32：R-05 202（资源状态不变）、双人复核 request≠approve、break-glass 24h 复核待办、P11 事件链缺环标注（合计 32 项）。
