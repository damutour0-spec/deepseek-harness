# 权限与审计核心场景验证报告

- 任务：`EAAGP-003`
- 实际执行时间：2026-11-16T12:56:36+08:00
- 证据级别：**DESIGN-E0（目标契约参考模型，不是生产实现测试）**
- 执行命令：`python .tasks/review/validation/run_validation.py --domain EAAGP-003`
- 总体结果：**PASS**
- 场景结果：22/22 PASS
- 结构化原始结果：[EAAGP-003.json](../validation/results/EAAGP-003.json)

## 1. JSON Schema 检查

| 检查 | 结果 | 实际输出 |
|---|---|---|
| SCHEMA-POSITIVE | PASS | 正例符合 JSON Schema |
| SCHEMA-NEG-REQUIRED | PASS | $.principal: required property 'kind' is missing |
| SCHEMA-NEG-ADDITIONAL | PASS | $.principal: unexpected property 'unexpectedField' |
| SCHEMA-SEMANTIC | PASS | 示例 digest、跨对象绑定和业务不变量一致 |

## 2. 核心场景实际结果

| 场景 | 验证内容 | 结果 | 实际断言摘要 |
|---|---|---|---|
| SEC-01 | deny 优先与默认拒绝 | PASS | 无 allow 默认拒绝；allow＋deny 时 deny 优先；精确 allow 可放行 |
| SEC-02 | 跨租户与成员权限边界 | PASS | 跨租户默认拒绝；同租户成员不隐含 Action；对外防枚举 |
| SEC-03 | 审批 payload 篡改 | PASS | 参数篡改不改变审批状态、不调用业务；原参数可单次执行 |
| SEC-04 | nonce 双线程原子消费 | PASS | 双线程竞争同一 nonce：一次成功、一次重放拒绝、业务只执行一次 |
| SEC-05 | 离线风险、绑定、配额与时效 | PASS | R3 禁止；节点／epoch 绑定；配额持久消耗；到期拒绝 |
| SEC-06 | 审计链篡改与外部锚点 | PASS | 事件篡改可检测；链头必须与外部锚点一致；本地链不足以外推完整性 |
| SEC-07 | metadata／raw／export 分权与真实出口判定 | PASS | 实际 Egress 判定：批准目的地＋相同摘要允许；未批准目的地／改摘要／缺 Action 均拒绝 |
| SEC-08 | 幂等键作用域与异载荷冲突 | PASS | 同键同载荷重放；异载荷 409；不同主体不共享响应 |
| SEC-09 | 秘密脱敏与外部 UNKNOWN 对账 | PASS | 测试秘密只留阻断证据；外部结果 UNKNOWN 只对账、不盲目重试 |
| SEC-10 | Action 别名映射混淆与 canonical 持久化 | PASS | consume 不扩张为 raw；四段旧名仅适配；未知／歧义别名拒绝；Decision 只存 canonical |
| SEC-11 | RBR 轮次与 nonce 跨对象竞争 | PASS | 两个独立 Approval 竞争同 nonce 仅一次执行；旧 RBR Round 消费新 payload 拒绝且零副作用 |
| SEC-12 | 撤权与执行上下文变化后的真实高风险重评 | PASS | 真实高风险重评：roleVersion／environment／resourceDigest／runtimeBinding 变化均 DENY；预置旧 PERMIT 不能绕过 |
| SEC-13 | 幂等 IN_PROGRESS 并发与历史 key 隔离 | PASS | 双线程 IN_PROGRESS 仅一次业务；异载荷 409；首响应重放；他主体与 legacy key 均隔离 |
| SEC-14 | 审计导出 READY 后撤权与下载再授权 | PASS | READY 后 roleVersion 撤权使下载 DENY／REVOKED；下载数 0；拒绝再审计；raw 仍需独立权限 |
| SEC-15 | 租约恢复缺 sequence／超配额对账 | PASS | 缺 sequence／超配额 quarantine；完全重复只去重；同 execution 异内容冲突；对账业务调用恒为 0 |
| SEC-16 | ApprovalRequest 与 ActionExecution 同事务投影 | PASS | UNKNOWN 执行对应 Request=CONSUMED；错状态／错回指／晚于 acceptedAt 的消费时间均被拒绝 |
| SEC-17 | RBR Round 双向关联、两阶段投影与 digest 对账 | PASS | 双向 ID／release／round／五类 digest／payloadHash／nonce 全对账；两阶段投影：receipt 未核实为 CONSUME_PENDING、核实后才 CONSUMED；错回指、跨 Round、摘要变化与单阶段 CONSUMED 均拒绝 |
| SEC-18 | ResourceRef 必填、父链、租户与 digest 负例 | PASS | 缺 tenant、错 parent、digest 变化、跨租户引用均拒绝；ApprovalRequest 强制复用 ResourceRef Schema |
| SEC-19 | Action 注册表重复、冲突与跨域映射 | PASS | 180 个 Action 从同一 JSON 加载；重复 canonical、重复 alias、非法 camelCase、未注册歧义目标均启动拒绝 |
| SEC-20 | LeaseUsage 聚合、重复、乱序与超配额 | PASS | usedRuns=唯一有效 usage 聚合=1；重复不重复计数；乱序／缺口先隔离；连续三条超配额拒绝 |
| SEC-21 | UNKNOWN 对账幂等与冲突回执 | PASS | 首次对账只改 reconciliationState 并追加事件；同回执幂等；冲突回执 quarantine，UNKNOWN 与已确认事实不被覆盖 |
| SEC-22 | 共享幂等向量、路由规范化与历史隔离 | PASS | 8 个共享草案向量可执行；hash 一致；跨 tenant／actorKind／actorId／method／route 隔离；模板归一与 legacy quarantine 有效 |

## 3. 证据边界

本报告由上述命令实际生成，断言针对本任务目录中的 JSON 示例和 `validation/` 中的目标契约参考模型。它可以帮助评审者反证设计规则，但不连接现有数据库、API、浏览器、节点或外部系统。

以下均为 **NOT RUN**：生产源码测试、PostgreSQL／Migration、Fastify／API 集成、浏览器交互、真实 DSH／多节点／Connector、企业微信／企业 CA／真实业务系统、独立 QA 和 Human 目标设计验收。

因此，即使本报告全部为 PASS，任务也只能保持 `REVIEW`，不得据此标记 `INTEGRATION`、`ACCEPTED` 或生产就绪。
