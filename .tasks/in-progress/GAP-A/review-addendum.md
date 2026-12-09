# GAP-A Owner 评审附录

- 日期：2026-12-09
- 适用盘点：`.tasks/in-progress/GAP-A/gap-assessment.md`（提交 `abb3673`，工作树 `120110f`）
- 整改规划：同目录 `remediation-plan-v1.md`
- 本文件只补充评审状态。它不改八维评级，不改原盘点里的代码证据，不宣称已经有人签署整改方案。

## 1. Owner 结论

Owner 接受 GAP-A 作为当前差距基线，并明确主线 A 生产化验收不通过。下一步是整改规划，不是开发，也不是生产准入。

原评级保持：

| 维度 | 成熟度 |
| --- | --- |
| UI / Studio | S2 |
| API | S2 |
| 数据模型 | S2 |
| 资产生命周期 | S2 |
| 依赖管理 | S2 |
| 安全治理 | S2 |
| 运行时集成 | S2 |
| 运维能力 | S1 |

没有 S4，没有 S5。生产准入仍是 NOT ADMITTED。技术说明、局部测试或本规划本身都不能写成生产准入。

## 2. 成熟度、门禁、证据、风险

成熟度不是门禁。S2 只表示代码里看得到实现，不表示门禁已通过。本轮没有重跑自动化测试，没有发真实越权请求，没有启动治理面或 DSH，没有连接生产。因此下表的「证据」都是阅读代码和远端基线，测试列一律 NOT RUN。

租户隔离和审批按 P0 风险与阻断项管理。原盘点没有真实越权调用记录。这里不把缺口写成已经发生的数据泄露。

| 维度 | 成熟度 | 门禁 | 本轮证据 | 风险 |
| --- | --- | --- | --- | --- |
| UI / Studio | S2 | NOT RUN | 挂载页与 API 客户端在源码中；无浏览器走查 | 两套 Studio 并存。页面能打开不等于闭环通过 |
| API | S2 | BLOCKED | 路由与错误码在源码中；`governance/test/asset-*.test.mjs` 等 NOT RUN | 草稿与评估列表没有租户谓词。这是阻断，不是已证实的泄露 |
| 数据模型 | S2 | BLOCKED | `schema.sql` 的 `asset` 与 v31/v53 表并存；迁移文件未在本轮重放 | 旧 `/assets` 仍能写入另一套事实。禁止直接 DROP 或一次性重写 |
| 生命周期 | S2 | NOT RUN | 显式迁移 API 有事务；既有冻结/发布仍靠 `onSend` 补事件。生命周期测试 NOT RUN | 业务提交与生命周期事实可能分叉 |
| 依赖管理 | S2 | NOT RUN | hard 边写入只返回 `cycleWarning`；闭包路径另有 422。依赖测试 NOT RUN | 环可以先被记成边，再进入后续构建 |
| 安全治理 | S2 | BLOCKED | 目录过滤、AssetPermission、本地守卫、审计链、秘密扫描在源码中。`approvalId` 不核销 SEC 审批。权限测试 NOT RUN | 本地守卫不是 PDP。任意非空审批号不能当成批准。没有越权利用证据 |
| 运行时集成 | S2 | NOT RUN | Manifest 签发/验签与节点 patch 生成在源码中。DSH 装载与执行 NOT RUN | 签名内容与本机追加策略尚未用一次真实装载对账 |
| 运维能力 | S1 | NOT RUN | 平台窗口备份脚本存在；没有资产库与 Artifact 的一致恢复记录 | 不能用发布窗口备份代替资产目录恢复 |

BLOCKED 表示已知控制缺口使该项不能称为门禁通过。NOT RUN 表示本轮没有取得该门禁要求的运行证据。二者都不把成熟度降级，也不把成熟度抬成通过。

## 3. 基线现在在哪里

原报告 G1 只描述当时的工作树：`docs/architecture/00-architecture-baseline.md`、`01-acceptance-criteria.md`、`02-domain-ownership-and-integration.md`、`03-cross-domain-contracts.md` 在 `abb3673` 的父提交里不存在。

该事实已被后续合并取代。PR #38（`docs(architecture): 冻结 A/C 主线架构基线与验收标准`）于 2026-12-09 合入 `feat/eaagp001-ontology-skill`，合并提交是 `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`。该提交带有上述四份分册和 `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md`。基线 ID 为 `AC-BASELINE-2026-12-09`，版本 `1.0.0`，状态 FROZEN。

本分支没有把这些文件摘回旧工作树，也没有改写原盘点的证据段落。整改规划从远端当前 `feat/eaagp001-ontology-skill` 的 `cb4c7d00` 读取基线。G1 不是当前缺口，不单列整改任务。

与整改直接相关、已经冻结、本规划不得放宽的口径：

- A 只产出 Release。授权与 Assignment 归 C/RUN。
- B 统一 Principal、Decision、Action Registry、审批、审计契约和幂等契约，不接管资产行。
- Asset 公共字段是 Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle。冻结后的 Version 与 Digest 不原地改写。
- 规定的受控发布无条件四眼。未批准不得发布。普通内部操作（草稿编辑、验证、只读查询）不必因此自动变成四眼。
- 受策略保护的 Action 未注册则失败关闭。
- 局部测试、mock 和只证明页面可打开，都不等于闭环通过。验收环境是真实集成环境或隔离 LAB。生产执行不是本基线的通过条件。
- 基线 OI-6 曾写 Gap Assessment 尚未执行。GAP-A 现已完成并被 Owner 接受为差距基线；这不修改基线正文，也不授权改代码。

## 4. 仍由 Human 决定、本附录不代签的事项

下列事项在整改规划里标为未决。写出它们不等于已经获得具名 Human 签署。

- 版本停用是否就用现有单向 `DEPRECATED`，以及本阶段是否不做资产归档状态。
- 旧 `asset` 兼容读的退出时间。
- 不可变采用「AssetVersion 内容列自 INSERT 后不可 UPDATE」，还是坚持按冻结状态禁止并为此扩展迁移器。普通列权限做不到后一种。应用角色对版本行的 DELETE 按全生命周期收回；产品源码里没有这条删除，测试清理不构成产品删除路径。
- 与 B 线重叠的任务，是等 `integration/eaagp-20261207` 合入当时的主线并完成差异复核，还是另给等价串行顺序。复核当时该分支在 `e8d5e80`，主线在 `cb4c7d0`，merge-base `8bc095af`，尚未合并。本附录没有重跑 compare。
- 除已经冻结的受控发布和本阶段全部 Grant 以外，其余受保护操作的全量清单（基线 OI-1）。
- 生产准入。本规划不申请、也不构成准入。
