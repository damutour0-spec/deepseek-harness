# 岗位和发布中心核心场景验证报告

- 任务：`EAAGP-002`
- 实际执行时间：2026-11-16T12:56:36+08:00
- 证据级别：**DESIGN-E0（目标契约参考模型，不是生产实现测试）**
- 执行命令：`python .tasks/review/validation/run_validation.py --domain EAAGP-002`
- 总体结果：**PASS**
- 场景结果：13/13 PASS
- 结构化原始结果：[EAAGP-002.json](../validation/results/EAAGP-002.json)

## 1. JSON Schema 检查

| 检查 | 结果 | 实际输出 |
|---|---|---|
| SCHEMA-POSITIVE | PASS | 正例符合 JSON Schema |
| SCHEMA-NEG-REQUIRED | PASS | $.roleDefinition: required property 'id' is missing |
| SCHEMA-NEG-ADDITIONAL | PASS | $.roleDefinition: unexpected property 'unexpectedField' |
| SCHEMA-SEMANTIC | PASS | 示例 digest、跨对象绑定和业务不变量一致 |

## 2. 核心场景实际结果

| 场景 | 验证内容 | 结果 | 实际断言摘要 |
|---|---|---|---|
| RBR-01 | Canonical Manifest 与逐文件篡改 [REQ-RBR-003/004; §17] | PASS | RBR-01 / REQ-RBR-003/004 / §17 canonical Manifest: file order stable, byte tamper changes contentDigest, traversal and non-canonical aliases fail closed |
| RBR-02 | 最终 Artifact 评估绑定失效 [REQ-RBR-005; §17] | PASS | RBR-02 / REQ-RBR-005, REQ-EVA-004 / §17.4: Artifact, dataset, gate, runtime, baseline 任一变化使旧绑定失效 |
| RBR-03 | 审批职责分离与范围失效 [REQ-RBR-006; SEC-004; §18] | PASS | RBR-03 / REQ-RBR-006, REQ-SEC-004 / §18: server-derived approver, same-payload hash, scope widening invalidates approval |
| RBR-04 | Assignment ready 与扩量阻断 [REQ-RBR-007; FLT-003/004; §19] | PASS | RBR-04 / REQ-RBR-007, REQ-FLT-003/004 / §19: only Fleet-derived Assignment readiness with matching full digest can advance |
| RBR-05 | Release 非法跳转拒绝 [REQ-RBR-007; §12] | PASS | RBR-05 / REQ-RBR-007 / §12 transition matrix: illegal skip and missing authorization gate are rejected |
| RBR-06 | 暂停、TaskRun 固定与恢复重验 [REQ-RBR-007; RUN-002/004; §12] | PASS | RBR-06 / REQ-RBR-007, REQ-RUN-002/004 / §12.3: pause blocks new work, keeps RUNNING pinned, resume revalidates gates |
| RBR-07 | 新 rollback Release 与补偿边界 [REQ-RBR-008; RUN-002/004; §20] | PASS | RBR-07 / REQ-RBR-008, REQ-RUN-002/004 / §20: new rollback lineage, pinned RUNNING, old PENDING fails closed, compensation separate |
| RBR-08 | 操作幂等作用域与同键异载荷 [C-05; §12] | PASS | RBR-08 / C-05 / §12.5: scoped idempotency returns first operation, same key with changed payload is 409 |
| RBR-09 | Digest 关系与完整性输入 [REQ-RBR-002/004/005/006; §17] | PASS | RBR-09 / REQ-RBR-002/004/005/006 / §17 digest graph: package, file-complete Artifact, evaluation binding and approval payload are distinct |
| RBR-10 | SEC 审批映射、两阶段投影与 nonce 原子消费 [REQ-RBR-006; SEC-004/008; §18] | PASS | RBR-10 / REQ-RBR-006, REQ-SEC-004/008 / §18.2–18.4, SEQ-RBR-02: SEC request is the sole decision/nonce truth; abort is clean; one ActionExecution and one side effect; Round stays CONSUME_PENDING until the unique business receipt and Release CAS are verified, and a single-phase CONSUMED is rejected |
| RBR-11 | 灰度并发扩量、部分失败与恢复 [REQ-RBR-007; FLT-003/004; EVA-005; §19] | PASS | RBR-11 / REQ-RBR-007, REQ-FLT-003/004, REQ-EVA-005 / §19.1–19.4, SEQ-RBR-03: concurrent expansion linearizes once, partial failure pauses, null Human thresholds fail closed, repair plus fresh gate is required before next batch |
| RBR-12 | 重复回滚与 Assignment 不收敛 [REQ-RBR-008; FLT-003/005; RUN-002/004; §20] | PASS | RBR-12 / REQ-RBR-008, REQ-FLT-003/005, REQ-RUN-002/004 / §20.1–20.4, SEQ-RBR-05: same-key retry reuses one rollback; another active pair conflicts; drift blocks completion; source stays paused until target digest converges |
| RBR-13 | RoleDefinition 并发冻结与 AST 闭包授权 [REQ-RBR-001/002; AST-002/003/004; §16] | PASS | RBR-13 / REQ-RBR-001/002, REQ-AST-002/003/004 / §16 steps 1–2, SEQ-RBR-01, data §2.1–2.2: update/freeze CAS cannot create a torn snapshot; frozen digest is immutable; unauthorized closure creates no package |

## 3. 证据边界

本报告由上述命令实际生成，断言针对本任务目录中的 JSON 示例和 `validation/` 中的目标契约参考模型。它可以帮助评审者反证设计规则，但不连接现有数据库、API、浏览器、节点或外部系统。

以下均为 **NOT RUN**：生产源码测试、PostgreSQL／Migration、Fastify／API 集成、浏览器交互、真实 DSH／多节点／Connector、企业微信／企业 CA／真实业务系统、独立 QA 和 Human 目标设计验收。

因此，即使本报告全部为 PASS，任务也只能保持 `REVIEW`，不得据此标记 `INTEGRATION`、`ACCEPTED` 或生产就绪。
