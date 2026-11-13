# DELIV 设计决策记录（Product Designer 提议）

- 状态：DRAFT。**以下为 Product Designer 的设计取舍与提议，不是 Human 决策，也不构成设计基线。**
- 用途：供 Human 评审点一/二/三、Manager 组织联审、Architect 判断技术影响时参考。
- 记录格式：ID / 主题 / 背景 / 决策 / 备选 / 影响 / 状态。项目级决策仍以 [Decision Log](../decision-log.md) 为准。

| ID | 主题 | 背景 | 设计决策（提议） | 备选 | 影响 | 状态 |
|---|---|---|---|---|---|---|
| PD-DLV-D01 | 失败页不提供降级入口 | 强制项失败时用户可能反复尝试“跳过” | DLV-03 只给“重试失败项 / 重新获取 Manifest / 放弃会话”，不出现“降级启动/跳过强制项/回退旧版本” | 提供“仍然进入（降级）” | 强化 fail-closed；可能降低可用性 | PROPOSED |
| PD-DLV-D02 | 降级必须显式且可审计 | DD-31 仍 PENDING | DLV-04 展示 degraded[]、影响、可用能力变化；DD-31 未决前用策略开关演示两种结果，不预设结论 | 直接按“允许降级”定稿 | 避免把未决策略写成事实 | PROPOSED |
| PD-DLV-D03 | Ready 证据四段式 | “证据”容易被理解为“系统说可用” | 绑定 → loaded[] → 签名信封 → 11 项校验，结论由校验推导 | 只显示一个 READY 徽标 | 提升可核对性/审计友好 | PROPOSED |
| PD-DLV-D04 | Lease 只由 Ready 推导 | 防止“手工激活/强制续租”绕过 | DSH 会话页常驻 Lease 状态；管理端只读监控；不提供手工激活/忽略时钟偏差 | 提供运维“强制激活” | 安全边界清晰 | PROPOSED |
| PD-DLV-D05 | 管理端严格只读 | 避免越权伪造证据或改写状态 | C01～C04 无激活/跳过/强制 Ready；导出需再授权 + 审计 | 提供运维代操作 | 排障成本略高，但证据可信 | PROPOSED |
| PD-DLV-D06 | 版本固定“无入口” | 客户端指定版本会破坏固定版本承诺 | 界面不提供版本选择/切换；显示 `resolvedVersion.reason`；升级需新 Release/授权/会话 | 提供“切换版本”按钮 | 消除 latest/越权风险 | PROPOSED |
| PD-DLV-D07 | 终止与离线分离 | 网络故障与撤权语义不同，用户处理方式不同 | TERMINATED(partial) 与 OFFLINE_HALTED 两页、两套文案与恢复路径 | 合并为“会话结束” | 用户可区分原因，审计更准确 | PROPOSED |
| PD-DLV-D08 | 强制/可选数据驱动 | 最终强制清单未定 | UI 按 `entry.mandatory` 渲染，不硬编码 type 列表；计数与 tag 来自数据 | UI 按固定资源类型写死 | 契约变更不影响 UI | PROPOSED |
| PD-DLV-D09 | 失败页折叠完整清单 | 失败首屏需聚焦“原因 + 出路” | 完整 9 项清单默认折叠（details），失败详情与规则前置 | 完整清单常驻 | 首屏更清晰；核对需一次点击 | PROPOSED |
| PD-DLV-D10 | 时间与时钟 | 证据需 RFC3339；用户看本地时间 | 界面显示本地时间；证据原文保留 RFC3339 UTC；时钟偏差 >60s 显示告警 | 界面只显示 UTC | 可读性与证据一致性兼顾 | PROPOSED |
| PD-DLV-D11 | 语义色规则 | 避免绿色被用于不确定状态 | 绿=成功/就绪/ACTIVE；琥珀=降级/临近/UNKNOWN；红=失败/撤销/终止；蓝=处理中/ISSUED | 沿用旧包的“通过即绿” | 降低误读 | PROPOSED |
| PD-DLV-D12 | 双端不共享 UI 壳 | M-08 明确 DSH 是独立客户端 | DSH 与治理控制台分别设计壳；仅共享 API/SSO/审计/审批 | 在控制台内做“DSH 工作台” tab | 符合产品定位 | PROPOSED |
| PD-DLV-D13 | DLV-04 默认策略 | DD-31 未决，截图需可评审 | 默认演示“允许（契约建议）”，页内明确标注 PENDING 且可切换“不允许” | 默认“不允许” | 便于评审对照；不构成决策 | PROPOSED |
| PD-DLV-D14 | 证据/诊断导出 | 审计数据敏感 | 导出动作只提示“再授权 + AUDIT_EXPORTED”，原型不产生真实导出 | 原型模拟真实下载 | 避免伪造证据/误导 | PROPOSED |
| PD-DLV-D15 | DSH 会话内证据入口 | 用户需要核对“为什么可用” | 会话头提供“查看 Ready 证据”入口（资源身份权限） | 仅管理端可查 | 提升透明度；权限需 Architect 确认（OQ-PD-DLV-25） | PROPOSED |

## 与项目级决策的关系

- 本文件不替代 [Decision Log](../decision-log.md) 中的 D1～D6、M-01～M-08、DD-24～DD-31、OQ 结论。
- 若 Human 评审后确认/否决任一 PD-DLV-Dxx，应：
  1. 由 Manager 记入 Decision Log（或评审记录）；
  2. 更新 [ui-state-matrix](./ui-state-matrix.md)、[interaction-spec](./interaction-spec.md)、[design-handoff](./design-handoff.md)；
  3. 重新渲染受影响截图并更新 [screenshot-evidence](./screenshot-evidence.md)；
  4. 按设计变更流程评估影响，不直接改动已冻结基线。
