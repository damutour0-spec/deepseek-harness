# 0006. Session/Event 双模式与 UsageGrant/AutomationSubscription（平台 ADR-8）

- 状态：accepted
- 日期：2026-11-11
- Human 批准：2026-11-11

## 背景

架构蓝图 v2.0 只有「岗位档案 + 任务下发」，没有「使用权」对象。Marketplace 原单链路（申请→审批→安装快照→ready）无法表达「会话内随时使用」与「后台自动化订阅」两种消费方式；DSH 是独立客户端（M-08），不是控制台内 tab。

## 决策

平台确立两类任务模式与两类使用权对象：

1. **UsageGrant（Session）**：授权主体 = 组织岗位，长期有效、可撤销；能力在 RolePackage 声明范围内只减不增；固定版本；不产生 per-user 安装（M-02/M-03）。
2. **AutomationSubscription（Event）**：绑定触发器 + 任务模板 + 执行池/标签 + 调度/配额/输出/失败/复核；审批通过后由调度器创建 `Task(mode=EVENT)`，不绑定单客户端（M-04）。
3. 两者共享上架/审核/目录/证据/审计；审批 kind 分开（M-05）。

## 备选方案

- A) 统一为单一 Grant 对象：Session/Event 语义差异大，易混淆，被否。
- B) 沿用 InstallSnapshot 加 mode 字段：无法表达池级调度与长期会话，被否。
- C) 两套完全独立系统：重复建设，被否。

## 后果

- 正面：两类使用权清晰、可分别撤销/停用。
- 负面：新增对象/表/API/审批 kind；旧安装链路降级为 Event/池级部署参考；DSH 成为正式消费端，需要 `DSHResource` 门禁（ADR-10）。
