# EAAGP-003 S1 Task Order（`role_assignment` 租户化）

- 版本：2026-11-17，Manager 下发（li 授权「1 2」）。
- 前置：S0 验收门已通过（H-SEC-01/03/04/05/06/07/08 + H2-1/H2-2 + D-01~D-10 已拍板，见 `decisions/decision-log-2026-11-13.md`）。
- 设计依据：`EAAGP-003/implementation-slices.md` §12（S1 已被 P0-4 改为 `role_assignment` 租户化）。
- 基线：HEAD `cbcc01b`。

## 1. 目标

把 `role_assignment` 从 `(user_id, role)` 扩展为租户化 `(tenant_id, user_id, role)`，**expand → backfill → swap**；`user_tenants` 为权威租户来源；global admin 走 quarantine。

## 2. 范围（负责目录）

| 目录 | 说明 |
|---|---|
| `governance/db/migration-v34-role-assignment-tenant.sql` | 新迁移（expand 列 + 索引） |
| `governance/db/migrations.mjs` | 登记 |
| `governance/src/auth.ts` | 读取 `role_assignment` 时带 tenant |
| `governance/src/policy.ts` / `pdp.ts` | role 查询带 tenant |
| `governance/test/role-assignment-tenant.test.mjs` | 新测试 |

> **禁止修改**：`docs/`、`.tasks/review/` 设计正文、其他模块。

## 3. 实施步骤（expand → backfill → swap）

| 步 | 内容 | 可回滚 |
|---|---|---|
| 1 expand | 加 `tenant_id` 列（nullable）+ 索引；旧 `(user_id,role)` 主键保留 | 可 |
| 2 backfill | 按 `user_tenants` 回填 `tenant_id`；无成员者 → `global` quarantine | 可 |
| 3 校验 | 回填后 `tenant_id` NOT NULL 前先验证 0 空值 | 可 |
| 4 swap | 新主键 `(tenant_id,user_id,role)`；旧键降级/删除（**二期**） | expand/backfill 阶段可回滚 |

## 4. 验收命令

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
& "C:\Program Files\nodejs\node.exe" --import tsx --test --test-concurrency=1 test/role-assignment-tenant.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test --test-concurrency=1 test/*.test.mjs
```

## 5. 验收标准

| # | 标准 |
|---|---|
| AC-1 | 迁移可重跑（幂等）；expand 阶段不破坏现有测试 |
| AC-2 | `role_assignment` 读取带 tenant；单租户校验生效 |
| AC-3 | 回填正确：所有 active 用户有 tenant；无成员 → global quarantine |
| AC-4 | `tsc` 0；相关测试 PASS；全量不回归 |
| AC-5 | 回滚方式：删除新迁移 + 回退代码（expand 阶段） |

## 6. 证据

- 迁移文件 + `migrations.mjs` 登记；
- 测试输出（PASS 数）；
- 回填统计（tenant 分布 / quarantine 数）。

## 7. 未覆盖（NOT RUN）

- swap 阶段（主键切换）二期；
- 真实企业租户结构（OQ-28 数据源未接）；
- 前端租户切换 UI（后续）。

## 8. 回滚

expand/backfill 阶段：删除 `migration-v34-role-assignment-tenant.sql` + 回退 `migrations.mjs` + 回退代码；数据无损（旧键保留）。

---

**下发**：Manager 2026-11-17（li 授权「1 2」）。
