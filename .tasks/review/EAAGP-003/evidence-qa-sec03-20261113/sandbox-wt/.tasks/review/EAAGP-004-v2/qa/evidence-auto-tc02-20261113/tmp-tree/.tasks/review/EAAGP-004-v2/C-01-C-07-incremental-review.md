# C-01～C-07 增量复核（v2.1 扩展）

- 文档状态：DRAFT（Manager 增量复核；待 Human 确认）
- 背景：C-01～C-07 跨域门禁在 2026-11-10 已全部 `DESIGN_ALIGNED`（open=0）。v2.1 平台级变更（Session/Event、UsageGrant/AutomationSubscription、Manifest/Lease、DSHResource、ToolGrant）引入新对象/kind/主体/签名，需对已冻结门禁做**增量复核**。
- 依据：[跨域联合评审报告](../cross-domain-joint-review.md)、[架构影响分析 v2.1](../../../docs/architecture/架构影响分析-v2.1.md)、[SEC 板块影响方案](./architect/module-impact-plans/sec.md)、ADR-8～14。
- 原则：**不推翻已冻结设计，不擅自关闭门禁**；只评估「是否需扩展、是否需补参、是否算返工」。

## 1. 逐项复核

| 门禁 | 现状（2026-11-10） | v2.1 影响 | 结论 | 动作 | 负责人 |
|---|---|---|---|---|---|
| **C-01** Action 命名与唯一注册表 | DESIGN_ALIGNED（SEC 132 Action + RBR 29） | 新增约 25 个 `mkt.*`/`dsh.*` Action + 3 类 kind + `market-install` 退役标记 | **需扩展，不返工** | SEC 注册表增补 + 旧名别名映射 + 版本号 | SEC |
| **C-02** Principal／Decision 统一 Schema | DESIGN_ALIGNED（统一 Schema） | 新增 `ORG_POSITION`/`DSH_RESOURCE` 主体；新增 grant/revoke/subscribe/terminate/review/dispatch 决策类型 | **需 v2 schema 扩展（最需评估）** | 新增 schemaVersion、旧字段保留、灰度与双向契约测试 | SEC + Architect |
| **C-03** 审批聚合、状态与一次性消费 | DESIGN_ALIGNED | 新 kind 复用现有审批生命周期；需 kind 枚举 + payload 校验扩展 | **复用，不返工** | 注册新 kind、payload schema 家族、nonce 一次性消费映射 | SEC |
| **C-04** ShareGrant 与已部署实例政策 | 已补参（H-SEC-02 四项，2026-11-09） | UsageGrant「会话使用权」+ **运行中会话/DSH 资源撤权**超出 H-SEC-02 现有四项参数 | **需 Human 补参** | 补「运行中会话/DSH 资源撤权」参数（范围/时限/立即终止策略） | Human |
| **C-05** 幂等唯一键与 canonical 向量 | DESIGN_ALIGNED（8 个共享向量） | MKT/Grant/Subscription/Session 使用 `tenant+action+key` 与 canonical payloadHash | **不返工，扩展向量** | 新增 MKT 用例（同键重放/异载荷 409/跨租户/主体隔离） | Manager 固化 |
| **C-06** 权威依赖闭包与 Artifact digest | DESIGN_ALIGNED | ReleaseManifest/Grant 必须引用 RBR/AST 权威 digest | **不返工，消费方扩展** | Manifest 双绑定 digest；确认 closure 输出 | AST + RBR |
| **C-07** 共享文件与 Migration 串行顺序 | DESIGN_ALIGNED（19-wave） | 新增 MKT/FLT/SEC/RUN Migration 需排入共享顺序 | **不返工，顺序扩展** | 更新全局顺序 JSON，MKT 迁移不得抢跑 | Manager |

## 2. 结论

- **0 项结构性返工**；**5 类增量扩展**（C-01/02/03/05/06/07 中 C-02 最需评估、C-04 需补参）。
- 建议立项 **「C-01～C-07 增量复核（v2 扩展）」**，作为平台 v2.1 的独立门禁项（Task Order `T4-CGATE`）。
- 所有增量扩展**不改变**已冻结的 EAAGP-001/002/003 设计结论；只追加 v2.1 的新 Action/kind/主体/向量/顺序。

## 3. Human 决策（2026-11-11 已批准）

| # | 事项 | 决策 |
|---|---|---|
| 1 | **C-02 是否算返工** | ✅ **A：新增 schemaVersion（向后兼容，不算返工）** |
| 2 | **C-04 补参** | ✅ **按 M-07：立即终止 + 安全点 + partial；范围覆盖「运行中会话 / DSH 资源」撤权** |
| 3 | **C-01 新增 Action** | ✅ **新增 `mkt.*` / `dsh.*` 注册**（语义清晰，不强行复用） |

### 执行边界

- 以上为**设计层决策**，不直接修改 SEC 注册表/共享契约/生产代码；实际登记由 **SEC 板块 `T4-CGATE`** 执行。
- 注册表/schema/向量/顺序变更一律以**提案**形式提交，经 SEC/Manager 机读检查与 Human 批准后生效。

## 4. 关闭条件

- C-01/02/03/05/06/07：注册表/schema/向量/顺序更新并通过机读检查（`cross-domain-joint-review-check.py`）。
- C-04：Human 补参后。
- 全部关闭前：**W00 不退出，不启动生产实施**。

## 5. 机读复核命令（复用现有）

```bash
python .tasks/review/cross-domain-joint-review-check.py
# 期望：overall=DESIGN_ALIGNED open=0 designAligned=7（增量扩展后仍应通过）
```
