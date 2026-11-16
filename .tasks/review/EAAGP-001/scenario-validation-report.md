# 数字资产中心核心场景验证报告

- 任务：`EAAGP-001`
- 实际执行时间：2026-11-16T12:56:36+08:00
- 证据级别：**DESIGN-E0（目标契约参考模型，不是生产实现测试）**
- 执行命令：`python .tasks/review/validation/run_validation.py --domain EAAGP-001`
- 总体结果：**PASS**
- 场景结果：14/14 PASS
- 结构化原始结果：[EAAGP-001.json](../validation/results/EAAGP-001.json)

## 1. JSON Schema 检查

| 检查 | 结果 | 实际输出 |
|---|---|---|
| SCHEMA-POSITIVE | PASS | 正例符合 JSON Schema |
| SCHEMA-NEG-REQUIRED | PASS | $.assetVersion: required property 'id' is missing |
| SCHEMA-NEG-ADDITIONAL | PASS | $.assetVersion: unexpected property 'unexpectedField' |
| SCHEMA-SEMANTIC | PASS | 示例 digest、跨对象绑定和业务不变量一致 |

## 2. 核心场景实际结果

| 场景 | 验证内容 | 结果 | 实际断言摘要 |
|---|---|---|---|
| AST-01 | 规范化冻结与不可变 | PASS | 规范化键序不改变 digest；冻结内容修改被拒绝 |
| AST-02 | revision 并发冲突 | PASS | 旧 revision 无版本副作用；匹配 revision 正常冻结 |
| AST-03 | 跨租户消费禁止与物化消费 | PASS | 跨租户 consume 一律 DENY；consume/export/旧名 Grant 创建即拒；90 天上限强制；物化自有版本方可消费 (H-SEC-02) |
| AST-04 | Variant 确定性物化与禁改字段 | PASS | 同输入同键、parent 变化新键；秘密字段禁覆盖 |
| AST-05 | Candidate 门禁与草稿边界 | PASS | 缺回归阻断；成功只创建 Draft；旧评审不覆盖新 revision |
| AST-06 | 部分影响分析禁止安全结论 | PASS | partial／truncated 均禁止“全部安全”结论 |
| AST-07 | 六段幂等键与作用域隔离 | PASS | 六段键隔离 actor_kind/actor；IN_PROGRESS 返回首次进行中；路由模板归一化；旧键记录隔离 |
| AST-08 | 精确依赖与硬环检测 | PASS | 精确依赖目标存在；hard 环可检测并阻断 |
| AST-09 | 权威闭包缺失/预算检测 | PASS | 缺失目标失败关闭；预算耗尽标记 partial 且摘要不同；传递 hard 边完整入闭包 (REQ-AST-008, 4.8) |
| AST-10 | 物化幂等与并发一致性 | PASS | 物化幂等：同键同载荷返回首结果；不同 materializerVersion 新键 (REQ-AST-007, 4.5) |
| AST-11 | read 撤权级联 | PASS | 撤权下一请求即时生效；新 read 授权恢复可见性；read 永不隐含 consume (REQ-AST-002, 4.9) |
| AST-12 | Action 注册表唯一与 fail-closed | PASS | canonical 名全部注册；旧名仅存于 aliases；非法/未注册名 fail-closed；审计映射无 actor 语义 (C-01) |
| AST-13 | Principal 权威身份与 Decision | PASS | 身份只取服务端 Principal；请求体提示不改决策；ownerTenant 与 selectedTenant 不混用；Decision 字段齐备 (C-02) |
| AST-14 | 闭包快照失效与自报不信任 | PASS | 闭包服务端权威；自报摘要一律 CLOSURE_MISMATCH；节点/边/Grant 变化轮换 digest 与 snapshotId；撤权级联失效 (C-06) |

## 3. 证据边界

本报告由上述命令实际生成，断言针对本任务目录中的 JSON 示例和 `validation/` 中的目标契约参考模型。它可以帮助评审者反证设计规则，但不连接现有数据库、API、浏览器、节点或外部系统。

以下均为 **NOT RUN**：生产源码测试、PostgreSQL／Migration、Fastify／API 集成、浏览器交互、真实 DSH／多节点／Connector、企业微信／企业 CA／真实业务系统、独立 QA 和 Human 目标设计验收。

因此，即使本报告全部为 PASS，任务也只能保持 `REVIEW`，不得据此标记 `INTEGRATION`、`ACCEPTED` 或生产就绪。
