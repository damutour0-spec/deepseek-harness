# D3：验收租户配置方案（草案 v0.1）

- 状态：**方案已落地为代码/迁移/测试（2026-12-01）；本次仍不执行生产配置变更**
- 实现与验证：[`d3-tenant-config-implementation.md`](./d3-tenant-config-implementation.md)
- 决策：[ADR-0022 租户级配置覆盖](../adr/0022-tenant-config-override.md)
- 原则：验收租户 `tenant-a` 采用 `required=true`；其他租户保持当前配置。
- 优先级（已冻结）：租户覆盖（`tenant_config`）> 全局 env > 内置默认 `false`；无覆盖行时回落全局层。

## 1. 需先确认的问题
1. 现有配置键与作用域（全局 vs 租户）名称、默认值；是否存在租户级覆盖表/字段。
2. 优先级：租户级配置 > 全局配置？全局 `required=false` 是否会覆盖租户 `required=true`？
3. 影响面：仅 `tenant-a` 的 Session 创建/工具门/审批是否变化；其他租户与历史 Session 是否零影响。

## 2. 执行步骤（方案批准后）
1. 只读核对：配置表/环境键、当前值、租户覆盖关系。
2. 变更：仅写 `tenant-a` 的 required=true（必要时新增租户级覆盖行）；全局保持 false。
3. 验证：
   - `tenant-a`：无声明/缺失声明 → DENY（证据）；
   - `tenant-b`/其他：行为不变（对照）；
   - 历史 Session/TaskRun：不回溯、不误伤；
   - 审计：决策记录含 tenant 与 reason。
4. 回滚：删除租户级覆盖 → 恢复原值 → 重启 → 对照验证。

## 3. 交付物
- 配置变更记录（key/旧值/新值/sha256/备份路径）；
- 仅指定租户生效的验证证据；
- 与 D2 RIT enforce 的优先级说明（同一变更窗口或分窗口）。

## 4. 明确不做
- 本方案批准前不修改生产租户配置；
- 不把“验收租户 required=true”扩散为全局默认。
