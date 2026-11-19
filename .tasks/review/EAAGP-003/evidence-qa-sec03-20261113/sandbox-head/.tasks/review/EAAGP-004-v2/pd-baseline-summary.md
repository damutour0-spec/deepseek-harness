# 7 模块 Product Designer 设计基线汇总（待 Human 三评审点）

- 状态：DRAFT（**未冻结**；待 Human 评审 + 基线冻结）
- 范围：GW / MKT / DELIV / RUN / FLT / AUTO / SEC 七个模块的 UI/UX 设计包
- 依据：[OQ 闭环与并行任务安排](./OQ-closure-and-parallel-plan.md)、[T4 Task Order 索引](./T4-task-order-index.md)、各 `pd-*` 目录
- 说明：全部设计包状态为 **DRAFT / PROPOSED**；未伪造 Human 确认；截图/原型自检仅为 E0 设计证据，非 QA/验收。

## 1. 交付总表

| 模块 | 页面 | 截图 | 文档 | 原型 | 自检 | 目录 |
|---|---|---|---|---|---|---|
| **GW** 工具网关 | 6 | 10 | 9 | ✅ | — | `pd-gw/` |
| **MKT** 企业 Agent 市场 | 18（控制台 10 + DSH 8） | **49** | 11 | ✅ | — | `pd-mkt/` |
| **DELIV** 会话资源交付 | 13（DSH 9 + 控制台 4） | 15 | 12 | ✅ | 21/21 | `pd-deliv/` |
| **RUN** 运行与复核 | 8（+自检） | **34** | 9 | ✅ | 21/21 | `pd-run/` |
| **FLT** 舰队/资源/池 | 10（+自检） | **25** | 10 | ✅ | 18/18 | `pd-flt/` |
| **AUTO** 自动化与调度 | **2（+抽屉+3 模态）** | **23** | 12 | ✅ | 15/15 | `pd-auto/` |
| **SEC** 安全/审批/密钥 | **12（+M01 模态 +U01 自检）** | **42** | 14 | ✅ | 28/28 | `pd-sec/` |
| **合计** | **69 页** | **198 张** | ~80 份 | 7 个 | — | — |

> 注：本表随 2026-11-12 二轮返工更新；AUTO 删除 P01~P09 后仅保留调度队列/健康（2 页 + 抽屉 + 3 模态 + 3 嵌入组件）；SEC 修订后 12 页/42 截图。

## 2. 跨 PD 边界决策（每个对象只有一个权威模块）

| 对象/页面 | 权威模块 | 其他模块 |
|---|---|---|
| P15 授权管理 / P05 审批中心 / P06 审批详情 / P07 密钥 | **SEC** | MKT 只保留申请向导 + 我的申请状态 |
| P18 运行监控 / P19 复核队列 / 终止 / Lease | **RUN** | MKT 链接进入 |
| 资源注册 / 池 / attestation / DRAINING | **FLT** | AUTO 只展示/引用 |
| 会话装载 / Ready 证据 / P22 | **DELIV** | RUN 只引用 |
| 工具注册表 / ToolGrant | **GW** | — |
| 市场目录 / Listing / 申请发起 | **MKT** | — |

## 3. 各模块评审入口（原型）

| 模块 | 原型 |
|---|---|
| GW | `pd-gw/prototype/index.html` |
| MKT | `pd-mkt/prototype-mkt.html` |
| DELIV | `pd-deliv/prototype/deliv-prototype.html` |
| RUN | `pd-run/prototype/index.html` |
| FLT | `pd-flt/prototype/flt-prototype.html` |
| AUTO | `pd-auto/prototype/auto-console.html` |
| SEC | `pd-sec/prototype/sec-console.html` |

## 4. 开放问题汇总（按模块，详见各自 open-questions）

| 模块 | Blocker / 重点 |
|---|---|
| SEC | OQ-SEC-01 组织岗位数据源、OQ-SEC-02 导航归属（已裁定）、OQ-SEC-03 两套审批表 |
| FLT | OQ-FLT-01 归属（已裁定）、OQ-FLT-08 读取 API 缺口、OQ-FLT-14 合规硬门禁 |
| RUN | OQ-PDRUN-01 归属（已裁定）、终止记录对象化、复核 SLA |
| MKT | OQ-28/29 BLOCKER、PD-MKT-01～08 |
| AUTO | OQ-A01～A10、H-16～H-24 待 Architect |
| DELIV | DD-31 PENDING、强制/可选清单、路径前缀不一致 |
| GW | OQ-GW-01～10、H-16～

## 5. Human 三评审点

| 评审点 | 范围 | 建议入口 |
|---|---|---|
| **一：页面结构** | IA、导航、页面清单、跨模块边界 | 各模块 `*-ia.md` / `information-architecture.md` |
| **二：高保真界面** | 设计语言、视觉、组件、截图 | 各模块 `high-fidelity-ui.md` + `assets/` |
| **三：交互流程** | 主链路、异常分支、状态矩阵 | 各模块原型 + `interaction-spec.md` |

## 6. 下一步

1. Human 按三评审点走查（可直接打开各原型）；
2. 评审通过 → **设计基线冻结**（Manager 记录）；
3. 冻结后 → 各模块 Developer 按 T4 Task Order 实现 UI（不再由 PD 改设计）；
4. 未决 OQ 由 Human/Architect/SEC 逐项关闭。
