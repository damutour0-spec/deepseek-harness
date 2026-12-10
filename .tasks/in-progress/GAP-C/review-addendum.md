# GAP-C 评审附录：Owner 接受差距基线，C 闭环不通过

| 项 | 内容 |
|---|---|
| 文档 | GAP-C review addendum |
| 日期 | 附录正文 2026-12-09。决定补记 2026-12-10 |
| 状态 | 记录 Owner 评审结论，并记录 §8 `AC-M0-DECISION-2026-12-10`。不修改已冻结基线。ADR-C01/C02/C03 的设计接受不是 C 闭环验收通过，也不是生产准入 |
| 原盘点 | [gap-assessment.md](./gap-assessment.md)，提交 `ffcaaf0452b21bb8e3d89891e329c066b63015e2`，PR #40 |
| 后续设计 | [cross-domain-architecture-remediation-v1.md](./cross-domain-architecture-remediation-v1.md) |
| 对照基线 | `feat/eaagp001-ontology-skill` @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`（PR #38 合并）。本附录从该 tip 阅读了 `docs/architecture/00`–`03` 与 `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md` |
| 本附录未做 | 未改产品代码、迁移、配置、gate 或部署；未连接生产；未重跑测试（NOT RUN） |

## 1. Owner 结论

Owner 接受 [gap-assessment.md](./gap-assessment.md) 作为当前差距基线。接受的是差距记录，不是 C 闭环通过。

C 闭环验收明确为不通过。设计基线与 ADR-C01/C02/C03 已由 §8 接受。该接受不代替分阶段实施授权，C 的消费写路径不因此提前。本附录和修正方案仍然不是已实现，也不进入产品代码。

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

[cross-domain-architecture-remediation-v1.md](./cross-domain-architecture-remediation-v1.md) 把 Owner 的十条约束写成对象模型、契约、状态机、任务依赖和 E2E 场景。ADR-C01、ADR-C02、ADR-C03 现为 **ACCEPTED**，记录在该文件 §0 与本附录 §8，指向文档版本 GAP-C-REMEDIATION-1.0。这是设计决定。它不授权修改产品代码，也不提前打开 C 的消费写路径。

## 6. 目录里没有另写 task-order

`.tasks/in-progress/GAP-C/` 原先只有盘点文件，没有 task-order。本轮不新增 task-order。G0/G1 的接受记录在 §8，不把整改任务写成已经开工的开发单。整改任务、依赖、并行关系和验收条件仍写在修正方案里。`GAPC-P0-05.IMPL` 与 C 消费写路径不因该接受而提前。

## 7. Kimi 复核之后的事实补记

Kimi 跨域复核结论是 CONDITIONAL PASS。修正方案已按该结论补了跨方案门、安全回滚、integration 与 B-1 的排序，以及 Provider 边界。`GAPA-R0-06`、`GAPA-R0-01` 与 B-1 不由 §8 关闭。B-1 结果未知。本附录不把 CONDITIONAL PASS 写成 C 闭环通过，也不上调八维评级。

盘点 §3.2 的 Grant 列原先没有写出 `effective_at` 和 `allowed_capabilities`。这两列在 `migration-v31-market-grant.sql` 第 34 行和第 31 行，`grant.ts` 已经使用。2026-12-09 的修订只补上这个遗漏。授权生命周期仍是 S3。手工 `POST /api/v1/market/agent-grants/:grantId/expire` 仍然存在；缺的是周期扫描器，不是一条到期写路径。评级不因此提高。

本补记未重跑测试，未连接生产。相关验收仍是 NOT RUN。

## 8. 决策记录 AC-M0-DECISION-2026-12-10

本条与 [cross-domain-architecture-remediation-v1.md](./cross-domain-architecture-remediation-v1.md) §0 是同一条记录，不是第二次签署。

| 项 | 内容 |
|---|---|
| ID | `AC-M0-DECISION-2026-12-10` |
| 决策人 | Owner（Home Chat item 30 event e528） |
| 日期 | 2026-12-10 |
| 性质 | 该事件明确接受下列推荐项。这不是 Worker 代签，文中不出现自然人姓名 |
| 指向版本 | 修正方案 GAP-C-REMEDIATION-1.0（标题 v1.0）。G0、G1 与 ADR-C01/C02/C03 接受的是这一版本，不另起方案版本号 |
| ADR 正文 | 修正方案 §6。本附录不改 PR #38 冻结正文 |

G0 与 G1 均为 ACCEPTED。G0 接受修正方案 GAP-C-REMEDIATION-1.0 为设计基线。G1 接受 ADR-C01、ADR-C02、ADR-C03。

接受的选择：

1. **ADR-C01（ACCEPTED）**。Grant 是 Assignment 的强授权依据。Assignment 保存创建快照和当前投影。一个 Grant 可以有多个 Assignment；一个 Assignment 只绑定一个 Grant，且不可改绑。撤权只影响对应 `grant_id`，历史不改写。唯一键采用方案 1：以 `(runtime_instance_id, grant_id, subject_id)` 替换现有 `(runtime_instance_id, role_id)` 约束。多岗位采用每个岗位一行，并保存服务器主体快照。库里的旧唯一约束在迁移落地前仍然存在。
2. **ADR-C02（ACCEPTED）**。C 发布 Grant 状态与 epoch。B 对每一次受保护调用产生新的 Decision。RUN 按该 Decision 所指定的策略执行。禁止重放旧的 ALLOW。PDP 不可达则失败关闭。传播时限的数值暂不承诺 SLO，在 M3 测量之后另作决定。收尾策略由 Decision 引用。
3. **ADR-C03（ACCEPTED）**。只有 Human 业务负责人可以写入 `CONFIRMED`。支持 `REJECTED`、`NEEDS_REVIEW`、`SUPERSEDED`，修订追加审计。三层价值不合成一个分数。默认确认人与申请人、Grant 批准人、执行该 TaskRun 的 Runtime 分离。Agent 与服务账号不得确认。
4. **同步接受的推荐项**。Task Definition 归 RUN，不列入 A 的资产类型。Release 四段一致性以及 `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED`、`release.CONSUMABLE` 五态被接受。Context 纳入六类（Skill、Tool、Knowledge、Context、Ontology、Schema）；Connector 保留为交付通道，名单再变化另走 ADR。`ACX-B-M0`、`ACX-REQ-MAP-01`、`ACX-XREG-01` 的推荐决定一并接受，完整记录以 PR #41 为准。
5. **`GAPC-P0-05.SHAPE`（ACCEPTED）**。Decision 输入包含 grant 标识和撤权 epoch。这只是形状决定，不授权修改 `pdp.ts`。`GAPC-P0-05.IMPL` 继续等待 integration、B-1 与 RS。B-1 结果未知。

保留的边界：八维评级不上调。E1–E9 与测试仍是 **NOT RUN**。生产 **NOT ADMITTED**。M1 仅非重叠实现，C 的消费写路径不因本决定提前。本附录不合并 PR，也不修改产品代码。
