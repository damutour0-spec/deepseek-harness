# 0011. market-install 退役与历史迁移（平台 ADR-13）

- 状态：accepted
- 日期：2026-11-11
- Human 批准：2026-11-11

## 背景

M-05 规定 `market-install` 退役，由 `market-agent-grant` / `market-automation-subscribe` 取代；旧安装链（申请→审批→快照→ready）需降级为 Event/池级部署参考，并处理历史审批/快照兼容。

## 决策

1. 旧安装链降级为 **Event/池级部署参考**；`market-install` 退役。
2. 三类审批 kind：`market-listing-review`（上架）、`market-agent-grant`（会话授权）、`market-automation-subscribe`（自动化订阅）。
3. 历史审批/快照保留只读并映射到对应 Grant/Subscription（迁移方案见 OQ-31）。
4. SEC 注册表：`market-install` 标记退役，新 kind 以 `PROPOSED_NOT_REGISTERED` 提案由 SEC 登记。

## 备选方案

- A) 保留 `market-install` 并加 mode 字段：语义混淆，被否。
- B) 全量清理历史审批：破坏审计连续性，被否。

## 后果

- 正面：审批语义清晰、两类使用权分离。
- 负面：需迁移与 SEC 注册表变更；历史数据映射需单独方案（OQ-31）。
