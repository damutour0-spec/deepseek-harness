# 语义校验器规则清单（CI 阶段执行）

> 对应《Ontology建设思路与技术路线》2.5 治理机制与 3.4 Step 1。
> 校验器骨架见 `src/validator.ts`。规则分四级：
> **ERROR**（阻断发布）/ **WARN**（需评审确认）/ **INFO**（度量信息）。
> 校验在 CI 中针对 **变更集** 执行：新版本模型 vs 上一发布版本。

## 一、结构与 Schema 合法性（ERROR）

| # | 规则 | 说明 |
|---|---|---|
| V-001 | YAML 可解析，顶层仅含 meta/roles/objectTypes/functions/actions | 未知顶层键报错 |
| V-002 | meta 必填：name / domain / version（语义化版本） | 版本缺失不可发布 |
| V-003 | meta.compatibility 只能是 `additive-only` | v0.1 强制只加不删 |
| V-004 | 对象必填：name / source / identity；属性必填 name + type | 缺字段报错 |
| V-005 | 属性 type 必须在类型表内：string/number/boolean/date/datetime/object[] | 未知类型报错 |
| V-006 | 函数必填：name / permission；动作必填：name / target / permission / execution | 缺字段报错 |

## 二、命名规范（ERROR）

| # | 规则 | 说明 |
|---|---|---|
| V-010 | 对象类型 PascalCase，全局唯一 | SalesOrder |
| V-011 | 属性 camelCase，同对象内唯一 | deliveryDate |
| V-012 | 函数 `domain_query`，全局唯一 | order_overview |
| V-013 | 动作 `verb_noun`，全局唯一 | reschedule_order |
| V-014 | 链接名 camelCase，from 对象内唯一 | toWorkOrders |
| V-015 | **派生工具名唯一性**：`mcp__ontology__query_<fn>` / `mcp__ontology__action_<act>` 不得互相冲突 | 冲突即模型错误 |

## 三、引用完整性（ERROR）

| # | 规则 | 说明 |
|---|---|---|
| V-020 | links.from/to 引用的对象类型必须存在 | 悬空引用报错 |
| V-021 | 函数/动作/对象的 permission 引用的权限点必须存在于 roles 定义 | 权限引用完整性（v2 三层叠加第一道闸） |
| V-022 | 动作 approval.policyRef 引用的审批策略必须存在 | 策略随模型走，不允许悬空 |
| V-023 | 函数/动作的 params 引用的属性必须存在于返回对象或参数定义中 | 参数-属性一致性 |
| V-024 | 链接 cardinality 双向一致（A→B one-to-many 则 B→A many-to-one） | 双向链接必须配对 |

## 四、安全与治理（ERROR / WARN）

| # | 级别 | 规则 | 说明 |
|---|---|---|---|
| V-030 | ERROR | **动作必须有 execution 与 compensation** | 写操作无失败出路即拒绝发布 |
| V-031 | ERROR | **动作必须有 permission** | 写操作无权限声明拒绝发布 |
| V-032 | ERROR | **函数必须有 maxRows 且 >0** | 禁止无界查询（防全表扫描） |
| V-033 | WARN | **写操作（动作）默认必须 approval.required=true** | 例外需评审：可逆、低影响 |
| V-034 | WARN | 动作参数含 reason 字段 | 写操作应留痕原因（审计友好） |
| V-035 | WARN | 对象属性不超过 30 个 | 过多属性=源表原样搬入的迹象 |
| V-036 | WARN | 动作数量不超过对象数量的 3 倍 | 超出=CRUD 全量建模的信号（2.3 动作最少化） |
| V-037 | ERROR | 敏感字段（phone/email/amount 等按企业敏感字典）必须声明 masking | 脱敏声明缺失拒绝发布 |

## 五、向后兼容（ERROR，仅变更集模式）

| # | 规则 | 说明 |
|---|---|---|
| V-040 | 不得删除对象类型/函数/动作 | 删除 = 违反 additive-only |
| V-041 | 不得删除对象属性；属性 type 不得变更 | 破坏 Agent 会话中已有工具 schema |
| V-042 | 函数/动作的参数不得删除或改 required | 参数变更 = 工具签名变更 |
| V-043 | 权限点收紧（角色权限减少）属于破坏性变更 | 需走权限评审流程而非直接发布 |
| V-044 | 废弃（deprecatedUntil）必须有明确日期与替代品 | 过期废弃项仍被引用则报错 |

## 六、派生一致性（ERROR）

| # | 规则 | 说明 |
|---|---|---|
| V-050 | 派生工具名符合 MCP 规范：`[A-Za-z0-9_-]`，≤64 字符（dsh-mcp-client 约束） | 超长/非法字符由校验器先截断检测 |
| V-051 | 派生工具 schema 中参数名符合函数命名规则且无保留字 | 与 DSH `tools/register` 冲突检测一致 |
| V-052 | 同一 serverName 下工具名不重复（mcp__ontology__ 前缀命名空间） | 与 dsh-mcp-client 命名空间规则对齐 |

## 七、跨系统语义归一化（ERROR / WARN）

> 对应《跨系统一致性与写操作执行模式》三层归一化：术语 / 实体 / 值。

| # | 级别 | 规则 | 说明 |
|---|---|---|---|
| V-060 | WARN | **孤儿属性**：对象属性未出现在 fieldMappings 中（无任何源字段可追溯） | 本体对象是 canonical 视图，属性必须能追溯到至少一个源字段 |
| V-061 | ERROR | **多源无主源**：同一 canonical 属性映射多个源字段时，必须标记 `primary: true` | 无主源则值冲突无法裁决（值归一化） |
| V-062 | ERROR | **identity 必须来自实体解析**：identity 属性不得直接映射自单一源系统字段 | 禁止用单系统内部键当全局键（需 MDM/实体解析产物） |
| V-063 | WARN | **执行模式声明**：动作 execution.mode 必填；change-request 模式必须带 routing（targetSystem/queue） | Agent 不代执行，写操作必须声明由哪个系统执行 |

## 八、度量信息（INFO，进建模看板）

| # | 规则 | 说明 |
|---|---|---|
| V-070 | 对象/链接/函数/动作计数与增量 | 本体规模趋势 |
| V-071 | 无链接的对象占比 | 孤立对象=未建模关系 |
| V-072 | 未授权给任何角色的函数/动作占比 | 建模了但没人能用=浪费 |
| V-073 | 无 validations 的动作占比 | 写操作校验覆盖度 |

## 九、规则执行方式

1. **CI 流水线**：`validator --model ontology.yaml --baseline v0.0.x` 输出
   `ERROR` 计数=0 才允许发布；`WARN` 进入评审记录；`INFO` 写入看板
2. **变更集模式**：与上一发布版本 diff，只跑第五、六节规则
3. **错误输出格式**（供 CI 解析）：`[ERROR] V-030 actions.reschedule_order: missing compensation`
