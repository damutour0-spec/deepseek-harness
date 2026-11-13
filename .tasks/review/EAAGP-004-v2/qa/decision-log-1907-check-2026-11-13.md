# QA 核对：decision-log 19:07 补记（只读）

- 时间：2026-11-13 19:10（Asia/Shanghai）
- HEAD：`8552b41`（2026-11-13 18:59:48 +0800）
- 结论：**PASS**

## 证据

1. `decision-log-2026-11-13.md` 现为 32624 字节，SHA256 `7B79073B22977325DADF04D03AC9EA4E6EA92EC128BDEEC410080D41B0B10D59`。
2. 备份 `.bak-20261113-1907` 为 31259 字节，SHA256 `81DB981B…5B88`，git blob `bc50ec74bdf478073d44d488b770c7ace476ccfa`，与 HEAD 8552b41 中该文件的 blob 相同。
3. 现文件前 31259 字节与备份逐字节相同，只在末尾追加了 1365 字节。
4. 编码为严格 UTF-8，没有 BOM，没有 CR，以 LF 结尾。
5. 追加的一节标题为「19:07 裁定（Manager）」，Manager 要求核对的五点都在：
   - GW：0 个租户的权限点持有者，返回码改为 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，GW 在 README §8 中注明。
   - SEC 授予侧：沿用同一错误码；`AUTH_DISABLED` 下同样生效；作为独立一批，单独提交。
   - TC-SEC-06（P0）的 (a)–(d)：校验调用者，禁止给自己授予 admin 类角色；成员资格侧检查（≥2 个 active 租户时返回 403 并写审计）；授予路径和成员资格路径都在事务内加 `pg_advisory_xact_lock`；允许授予时也写 `authz_log`。
   - 已知项：`auth.permissions` 尚未接线，权限点没有授予入口；以后接入时，要同步扩充授予侧的拦截列表。
   - 持久风险提示：TC-SEC-06 修复前，任何已认证用户都能调用 `POST /roles/assign`，包括给自己授予 admin。这是上线阻断项。

## 对在验各卡的影响

- GW 第二轮中 README §8.1 的依据，已在 decision-log 中找到（19:07 第 1 条），不再标记为「仅 GW 转述」。
- SEC-05 授予侧单独复验：
  - 只覆盖两个角色、没有覆盖 `gateway.rules.write`：19:07 已登记为已知项，不作为缺口。
  - 调用者鉴权和竞态：已转入 TC-SEC-06，不作为本批的条件。
  - `AUTH_DISABLED` 下也要生效：这一点需要在本批中核实。

本次只读核对，没有 commit。