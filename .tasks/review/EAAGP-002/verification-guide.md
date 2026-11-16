# EAAGP-002 设计验证入口

- 当前任务状态保持 REVIEW；本文件是评审复现路径，不是 QA 验收。
- DESIGN-E0 脚本结果只检查本领域 JSON 契约和确定性参考模型，无法证明生产服务、DB、Migration 或节点真实行为。
- 设计入口：[架构主线与digest](./architecture-design-package.md)、[逐行状态机](./release-state-machine.md)、[时序](./sequence-diagrams.md)、[字段契约](./data-structures.md)、[页面预览](./ui-preview.md)、[实施切片](./implementation-slices.md)、[后续验收](./acceptance-plan.md)。

## 1. 评审顺序

1. 从 architecture-design-package.md §16 跟随一条 RoleDefinition 编辑到回滚的完整业务路径。
2. 对照 data-contracts.schema.json 和 data-examples.json；解码逐文件原始字节并重算 objectDigest、packageDigest、contentDigest、dataset/gate/evaluationBinding、selector/rolloutPolicy 和 payloadHash。
3. 对照 release-state-machine.md §12，抽查每个边的前置、服务端 actor/Action、守卫、原子写入、事件、非法流转、并发和恢复。
4. 对照 sequence-diagrams.md SEQ-RBR-01～06 与 ui-preview.md UI-01～08；确认每页标明基线已有能力/待接入增量，并核对 Reject、stale、部分失败、未知结果、Desired/Observed/ready 和 TaskRun 版本的字段来源。预览是静态设计，不替代 localhost 浏览器/API 验收。
5. 检查 implementation-slices.md 的依赖顺序、唯一主责、完整 Demo、Migration expand 和回退，再在 acceptance-plan.md 找后续 E1/E2/E3 证据要求。

## 2. DESIGN-E0 复现

从仓库根目录执行：

    python .tasks/review/validation/run_validation.py --domain EAAGP-002

成功条件为进程退出码 0、Schema 正例通过、预期 Schema 反例被拒绝、跨对象语义检查通过、RBR-01～RBR-13 全部 PASS。失败必须保留非零结果，不得修改 runner 或 common.py 掩盖冲突。本命令会重写本领域 scenario-validation-report.md 和 validation/results/EAAGP-002.json。

## 3. 新增三个独立风险场景

| 场景 | 原缺口 | 真实断言 | 需求／设计章节 |
|---|---|---|---|
| RBR-10 | RBR Round 与 SEC Decision/nonce 可分裂，失败回滚和并发重放未演示 | 失败事务后 nonce/Execution/副作用数仍为零；两个消费者只有一个成功、一个 REPLAY；唯一 ActionExecution/Outbox/业务副作用；SEC 与 RBR 状态及关联 ID 一致 | REQ-RBR-006、REQ-SEC-004/008；§18、SEQ-RBR-02 |
| RBR-11 | 并发 advance、部分目标成功、空 Human 阈值恢复路径未覆盖 | CAS + 唯一批序号只建一批；一好一坏目标保留成功事实且 Release PAUSED；空值门禁阻断；恢复须新 Gate；恢复后才可建下一批 | REQ-RBR-007、REQ-FLT-003/004、REQ-EVA-005；§19、SEQ-RBR-03 |
| RBR-12 | 重复 rollback、活动 source/target 冲突和 Assignment 最终 digest 不收敛路径未覆盖 | 同键重放同 Release；竞态 pair 409；drift 不完成、不 supersede source；RUNNING 固定、PENDING fail-closed；收敛后新任务绑定目标 digest | REQ-RBR-008、REQ-FLT-003/005、REQ-RUN-002/004；§20、SEQ-RBR-05 |

| RBR-13 | RoleDefinition 与 freeze 竞争不能产生撕裂快照；冻结后编辑不改变 packageDigest；未授权闭包不产生 RolePackage | REQ-RBR-001/002、REQ-AST-002/003/004；§16 steps 1–2、SEQ-RBR-01、data §2.1–2.2 |

RBR-01～09 延续原有九项有效核心风险：canonical/文件篡改、评估 stale、职责分离和 scope、Assignment ready、非法状态、暂停/TaskRun、回滚边界、幂等、digest 独立性。RBR-13 覆盖 RoleDefinition revision CAS、冻结快照不撕裂和 AST 未授权闭包拒绝。

RBR-06 的 Assignment acceptNewTasks 与旧 PENDING dispatch 断言已改为真实布尔/状态检查，不使用恒真表达式。

## 4. 证据级别和 NOT RUN

本轮脚本若 PASS，结论上限为 DESIGN-E0（静态 Schema 和 Python reference fixture）。以下全部 NOT RUN，须后续获批实施 Task Order 和环境证据：

- E1 PostgreSQL 并发、Migration、Fastify/HTTP API、真实权限 Hook、浏览器、测试签名 CA、对象存储；
- E2 真实 DSH、真实模型、至少两个真实节点的下发/Observed/灰度/回滚；
- E3 企业身份/审批、企业 CA、生产节点、长期 soak、真实故障和真实 MES/ERP/QMS 补偿；
- 生产源码测试、数据库约束、独立 QA、Manager 集成验收、Human 业务验收。

固定夹具、测试签名和任何历史单节点记录不扩展为当前多节点、长期或生产证明。Task Order、ADR 接受状态和协作阶段不由本验证文件改变。

## 更正注（2026-11-16，RBR 两阶段投影）

- 本文 L27「SEC 与 RBR 状态及关联 ID 一致」应读作**两阶段对应**：SEC Request=CONSUMED ↔ RBR Round=`CONSUME_PENDING`（receipt 未核实）；核实后 Round=`CONSUMED`。依据同上。
