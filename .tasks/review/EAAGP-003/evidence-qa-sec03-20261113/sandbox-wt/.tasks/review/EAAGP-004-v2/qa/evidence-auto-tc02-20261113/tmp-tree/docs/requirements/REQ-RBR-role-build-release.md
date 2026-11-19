# REQ-RBR：岗位、构建与发布

- 文档状态：draft（v3.1 结构化拆分基线）
- 来源：详细设计 v3.1 §3.3–3.4、§14 AC-06–16
- 依赖：AST、KCX、EVA、SEC、FLT

## 目标

将可编辑岗位定义冻结为 Runtime 中立组合，经中心确定性构建、最终产物评估、审批签名和灰度发布，保证发布与回滚均可追溯、可重复、可失败关闭。

## 需求与验收

| ID | 目标要求 | 最低验收条件 |
|---|---|---|
| REQ-RBR-001 | RoleDefinition 管理职责、输入输出、编排、权限、上下文、模型、配额、评测和验收 | revision 冲突被拒绝；生成 RolePackage 后继续编辑不改变既有岗位包 |
| REQ-RBR-002 | RolePackage 固定全部资产版本、知识快照、策略、Runtime 范围、依赖闭包和 packageDigest | latest、缺失、废弃、越权、不闭合或不兼容依赖阻止新生产发布 |
| REQ-RBR-003 | PackageCompiler 校验兼容矩阵、规范化输入、映射 DSH 配置并扫描秘密 | 相同 RolePackage/Compiler/Runtime 可重复比较；非确定性差异有解释；明文秘密导致构建失败 |
| REQ-RBR-004 | BuildArtifact 不可变并按完整内容生成 contentDigest，保存依赖、日志和来源 | 节点和发布链可校验同一 digest；篡改、缺签名或未知信任键被拒绝 |
| REQ-RBR-005 | 离线评估绑定 artifactId、digest、dataset、gate 和 runtime 版本 | 任一绑定变化使旧评估不适用，禁止沿用评估审批新产物 |
| REQ-RBR-006 | 审批固定 Artifact、评估、范围、风险和策略 payloadHash，并支持职责分离 | 修改产物、评估、范围或策略使旧审批失效；扩大范围必须重新审批 |
| REQ-RBR-007 | PackageRelease 按状态机执行审批、灰度、在线评估、扩量和激活 | 非法状态跳转被拒绝；暂停恢复不跳过门禁；失败批次范围清晰并阻止下一批 |
| REQ-RBR-008 | 回滚切换到已审批且兼容的历史 Artifact，运行中 TaskRun 保持原版本 | 回滚有独立记录和目标 Release；旧任务版本不变，新任务使用回滚版本；不虚假补偿业务写入 |

## 边界

第一阶段仅承诺 DSH 中心编译与执行适配。配置回滚不撤销 MES/ERP/QMS 已发生的写入；业务补偿必须另行设计、审批和审计。
