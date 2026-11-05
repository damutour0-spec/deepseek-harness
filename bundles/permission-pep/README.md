# Permission PEP Bundle（M3-3）

DSH Host 插件：权限执行点（PEP），把治理面 RBAC/ABAC 决策落到实例执行。

## 三层权限模型落点（蓝图 §9.2）

| 层 | DSH 落点 | 本 bundle |
|---|---|---|
| 工具白名单/黑名单 | `ctx.tools.restrict({allow, deny})` | ✅ config.toolAllow / toolDeny |
| 写操作硬门禁 | `ctx.tools.guard(execution → 拒绝原因)` | ✅ config.guardWrites |
| 审批策略 + 沙箱模式 | `permissionPresets`（bundles sandbox+approval）+ `approval.setPolicy(agent, 'ask'|'never')` | 会话级应用，不在 bundle apply |

## 下发流程

治理面按「岗位档案 → 权限决策」生成 `config`（toolAllow/toolDeny），经 NATS/配置更新下发；本 bundle 挂于岗位档案的 standing composition，`restrict` 只影响本岗位 agent 的 scope。

## 结构

- `index.js` — `apply(ctx, config)`：restrict + guard
- `cordis.patch.yml` — 配置 toolAllow/toolDeny/guardWrites
