# Task Order: T4-RUN-03（结果投递闸门 + ReviewHold）

- 状态：DRAFT（Manager 起草，**待 Human 审批**）
- 来源：`decisions/task-cards-2026-11-13.md` TC-RUN-03
- 依据：C2、H-1、H-13、D-2、C3
- 主责：RUN（+ SEC 提供 PDP 判定接口）

## 范围

1. 结果投递前 PDP 判定高危 → `AWAITING_REVIEW`；
2. 复核期间**释放执行槽位和租约**、建立 `ReviewHold`；
3. 通过后按 `payloadHash` 投递；
4. 驳回 / 订阅停止按 D3 走终止链。

## 依赖

- **SEC**：PDP 判定接口（`tools/guard` 之外的复核判定）；
- **DB/API**：ReviewHold 表 + 复核 API；
- **状态机**：TaskRun 8 态（C3）接入。

## 范围外（明确不做）

- **一期不做工具调用前闸门**（H-13 → 二期独立立项）；
- 不改 ACP。

## 估算

4–5 人日。

## 验收

- 复核前没有任何结果投递入口；
- 释放槽位后可重新调度；
- 驳回/订阅停止进入终止链。

## 审批

- Human 审批：**✅ 同意（2026-11-13，全按推荐）**
- 排期：依赖 SEC PDP 接口，排在 SEC 之后。
