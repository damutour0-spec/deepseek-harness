# GAP-C 评审附录：Owner 接受差距基线，C 闭环不通过

| 项 | 内容 |
|---|---|
| 文档 | GAP-C review addendum |
| 日期 | 2026-12-09 |
| 状态 | 记录 Owner 评审结论。不修改已冻结基线，不批准 ADR-C01/C02/C03，不代表 C 闭环验收通过 |
| 原盘点 | [gap-assessment.md](./gap-assessment.md)，提交 `ffcaaf0452b21bb8e3d89891e329c066b63015e2`，PR #40 |
| 后续设计 | [cross-domain-architecture-remediation-v1.md](./cross-domain-architecture-remediation-v1.md) |
| 对照基线 | `feat/eaagp001-ontology-skill` @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`（PR #38 合并）。本附录从该 tip 阅读了 `docs/architecture/00`–`03` 与 `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md` |
| 本附录未做 | 未改产品代码、迁移、配置、gate 或部署；未连接生产；未重跑测试（NOT RUN） |

## 1. Owner 结论

Owner 接受 [gap-assessment.md](./gap-assessment.md) 作为当前差距基线。接受的是差距记录，不是 C 闭环通过。

C 闭环验收明确为不通过。下一步是跨域架构修正。在修正方案被 Human 批准、并另有分阶段实施授权之前，不进入开发，不把本附录或修正方案写成已实现。

八维评级不在本附录或后续修订中上调。盘点正文只在 §3.2 的 Grant 列补上原先遗漏的 `effective_at` 与 `allowed_capabilities`，见 §7。这不改变 S3，也不把其余段落改写成另一份盘点。

## 2. 冻结的八维评级

| # | 维度 | 等级 | 本附录是否上调 |
|---|---|---|---|
| 1 | MKT 消费界面 | S2 | 否 |
| 2 | 授权生命周期 | S3 | 否 |
| 3 | RolePackage | S2 | 否 |
| 4 | Assignment / Manifest | S2 | 否 |
| 5 | TaskRun 执行 | S2 | 否 |
| 6 | 业务结果与价值衡量 | S0 | 否 |
| 7 | 运营与优化闭环 | S2 | 否 |
| 8 | 安全与合规 | S3 | 否 |

等级定义仍以原盘点 §1 为准。Mock、静态页面、手工 SQL、临时夹具、单元测试或嵌入式 Postgres 测试 PASS，最高仍是 S3。本附录没有新的运行证据，因此没有任何一维进入 S4 或 S5。

## 3. 证据边界（不升格）

2026-12-02 四眼窗口（`docs/ops/four-eye-real-acceptance-evidence.md`）只保留为临时夹具 `TEST_FIXTURE_FOUR_EYE_20261201` 上的局部正向证据。Listing 与 Grant 随后被下架和撤销，负向未跑，关联 Session 为 0。它不是 S4，也不是生产准入。

生产准入仍是 **NOT ADMITTED**。技术文档、后续实验或某一维的局部 PASS，都不改变这句话。

## 4. 原报告里「工作树没有基线」只是历史事实

原盘点写于 `120110f` 之上。当时这份工作区的树里没有 `docs/architecture/00`–`03`。那句话描述的是盘点当时的工作区，保留在原文件里，不删。

它不是当前主线缺口。PR #38 已把这五份冻结文档合入 `feat/eaagp001-ontology-skill`，merge commit `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`（2026-12-09T04:38:32Z）。本附录阅读的就是该 tip 上的正文。后续修正方案服从该冻结基线，不回改基线去迁就现有实现。

## 5. 修正方案相对基线的位置

冻结基线已经规定调用顺序：

A Release → C RolePackage Build/Release → Listing → Application → 四眼 → Grant → RUN Assignment / Manifest → TaskRun → C BusinessOutcome。

B 统一 Principal、Action、Policy、Approval、Decision 和 Audit 契约，不拥有 A、C、RUN 的业务行。Grant 的当前有效性是 PDP Decision 的输入，不是撤权之后可以用来跳过重新评估的前置闸门（ADR-002 澄清注记 N-1）。C 发布授权状态，不直接接管 Runtime。

[cross-domain-architecture-remediation-v1.md](./cross-domain-architecture-remediation-v1.md) 把 Owner 的十条约束写成待实施的对象模型、契约、状态机、任务依赖和 E2E 场景。其中 ADR-C01、ADR-C02、ADR-C03 的状态是 **PENDING_HUMAN**。在 Human 批准之前，它们不是有效架构决定，也不能当作改代码的授权。

## 6. 目录里没有另写 task-order

`.tasks/in-progress/GAP-C/` 原先只有盘点文件，没有 task-order。本轮不新增 task-order，避免把一份尚未批准的任务列表看成已经授权的开发单。整改任务、依赖、并行关系和验收条件都写在修正方案里，状态同为提议。

## 7. Kimi 复核之后的事实补记

Kimi 跨域复核结论是 CONDITIONAL PASS。修正方案已按该结论补了跨方案门、安全回滚、integration 与 B-1 的排序，以及 Provider 边界。那些门仍是 PENDING_HUMAN。本附录不把 CONDITIONAL PASS 写成 C 闭环通过，也不上调八维评级。

盘点 §3.2 的 Grant 列原先没有写出 `effective_at` 和 `allowed_capabilities`。这两列在 `migration-v31-market-grant.sql` 第 34 行和第 31 行，`grant.ts` 已经使用。2026-12-09 的修订只补上这个遗漏。授权生命周期仍是 S3。手工 `POST /api/v1/market/agent-grants/:grantId/expire` 仍然存在；缺的是周期扫描器，不是一条到期写路径。评级不因此提高。

本补记未重跑测试，未连接生产。相关验收仍是 NOT RUN。
