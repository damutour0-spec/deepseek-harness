# D2：RIT enforce 分阶段切换方案（草案 v0.1）

- 状态：**方案草案；未执行生产切换**（Human D2：暂不授权全局切换；RIT 保持 shadow）
- 目标：在不影响全局的前提下，按**验收租户或 Tool 范围**逐步 enforce，完成验证后再申请生产授权。

## 1. 分阶段
| 阶段 | 范围 | 变更 | 出口条件 |
|---|---|---|---|
| S0 | 全局 shadow（现状） | 无 | 基线：RIT 签发/审计/身份映射正常；记录 shadow 期 mismatch 统计 |
| S1 | 验收租户 `tenant-a` 或单一 Tool（`qms.tool.invoke`） | 局部 enforce（需代码支持按租户/Tool 覆盖；否则只能 Tool 范围） | 身份映射 100% 命中；拒绝路径全绿；回滚演练通过 |
| S2 | 试点岗位/场景扩展 | 扩到第二组 Tool/岗位 | S1 稳定观测 ≥48h，无 P1/P2 事故 |
| S3 | 全局 enforce | `RUNTIME_IDENTITY_MODE=enforce` | S2 稳定 + Human 生产变更授权 |

## 2. 前置验证（每阶段）
1. **身份映射**：RIT claims（tenant/node/resource/scope/jti）→ actor 六字段；节点证书绑定；session/task 绑定一致；shadow 期 mismatch 清单清零。
2. **拒绝路径**：无 token、过期 token、错误 audience/scope、跨租户、撤销 epoch、非法节点证书 → 401/403 + 审计 DENY。
3. **回滚演练**：改回 `shadow` → 重启 → 验证网关恢复观测模式；记录耗时与影响面。
4. **审计验证**：`runtime_audit_event`/`authz_log` actor 六字段完整、链可重算、无明文凭据。

## 3. 代码/配置前置
- 当前仅全局 `RUNTIME_IDENTITY_MODE`；若需按租户/Tool 局部 enforce，须先由 Architect 冻结配置键与优先级（与 D3 租户配置一并设计），避免“全局 false 覆盖租户 true”歧义。
- 回滚脚本：`.env.prod` 备份 + compose 重启 + healthz/节点冒烟。

## 4. 变更授权材料（提交 Human）
- 本方案 + 阶段选择；验证矩阵结果；回滚演练记录；影响面清单；生产变更窗口与回滚责任人。

## 5. 明确不做
- 不在本方案批准前修改生产 `RUNTIME_IDENTITY_MODE`；
- 不以“RIT 签发成功”代替 enforce 验收。
