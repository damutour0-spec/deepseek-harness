# SEC-05 注记：方案 C 授予侧在 AUTH_DISABLED 下同样生效（2026-11-13）

> 追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。目的：清 QA 复验报告 `.tasks/review/EAAGP-004-v2/qa/sec05-grant-single-tenant-reverify-2026-11-13.md`（SHA256 `5C3DBEB8…298A`）的条件①（报告 :24、:33-38、:148-150）。
> 本文是独立文档。`governance/src/policy.ts`（`5F46CDA7…8B57`）、`governance/test/sec-role-grant-single-tenant.test.mjs`（`9EBE8E7E…FC63`）、`sec-03-reconcile-2026-11-13.md`（`7C544E30…73DF`）都在待提交清单里，本次一律未改。之后本文并入 sec-03-reconcile §14.2。

## 1. 授予侧检查在 AUTH_DISABLED 下同样生效

**当前 policy.ts（`5F46CDA7…8B57`）的行为：`AUTH_DISABLED=true` 时，单租户检查仍然生效。** 给不是恰好属于 1 个 active 租户的用户授予 `tenant-gateway-admin`（或旧名 `tenant-admin`），仍然返回 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，并写拒绝审计；只属于 1 个租户的用户可以授予成功。证据见下文和第 3.1 节的独立测试。

- 核对对象：`governance/src/policy.ts`，SHA256 `5F46CDA761568E918DDEB41C6F2C44F5A8DD0C186C7D13BB28354D97C5358B57`（待提交版）。
- `rg -n -i "auth_disabled|process\.env|DEPLOYMENT_ENV|NODE_ENV" governance/src/policy.ts`：**0 处命中**（rg 退出码 1）。policy.ts 不读 `AUTH_DISABLED`，也不读任何环境变量。
- 授予路径：`POST /roles/assign` 处理函数在 `policy.ts:72`。`:75` 对 `isSingleTenantGrantRole(b?.role)` 无条件判定，`:76` 调 `singleTenantGrantDenial`（定义在 `:28`），`:77` 拒绝时返回 403。之后才在 `:79-81` 执行 `INSERT INTO role_assignment`。中间没有任何按环境、身份或开关跳过校验的分支。
- 对照：使用侧 `gateway.ts`（SHA256 `219F565B…C8DB`，只读）在 `:199` 定义了 `authDisabled()`，并在 `:210`、`:264`、`:289`、`:330` 根据它直接放行或采用自报租户（QA 报告 :35 已指出 :199、:210）。授予侧没有这类旁路。
- `governance/src/index.ts`（SHA256 `8D7ECE08…B488`）`:69`：`AUTH_DISABLED === 'true'` 时，全局认证钩子给每个请求注入 `{ userId: 'dev', roles: ['admin'] }` 后直接返回。所以开发模式下，所有调用者都是平台管理员身份 `dev`。授予侧方案 C 只看目标用户的成员资格，不看调用者，因此照常拦截。
- 成员侧（`auth.ts`）：`auth.ts:102` 的 `requireTenantAdmin` 在 `AUTH_DISABLED` 下直接返回 true，跳过的只是调用者检查。TC-SEC-06 草稿里的成员侧方案 C 检查写在事务内，不受这个早返回影响（见第 3 节）。
- 副本验证（box，只作佐证，不替代 QA）：把待提交版测试 `before()` 里的 `process.env.AUTH_DISABLED = 'false'`（`:39`）临时改成 `'true'`，在 policy.ts 为 `5F46CDA7…` 的字节一致副本上运行，结果 8/8 通过（`# tests 8`、`# pass 8`、`# fail 0`）。临时文件跑完即删，仓库里的测试文件没有改动。

## 2. 生产环境仍禁止启用 AUTH_DISABLED

- 代码依据：`governance/src/production-config.ts`（SHA256 `50BFD217…5BB2`）。`:5` 只有在 `DEPLOYMENT_ENV === 'production'` 时才执行检查；`:7` 在 `AUTH_DISABLED === 'true'` 时记为问题，`:26` 抛错。`index.ts:52` 启动时调用 `assertProductionConfig()`（import 在 `:50`），生产配置下启动直接失败。
- 测试依据：`governance/test/auth-security.test.mjs:46`，生产配置加 `AUTH_DISABLED: 'true'` 时会抛错。
- 文档依据：`deploy/README-gateway-policy.md:83`（「生产必须启用认证（`AUTH_DISABLED=false`）」）；`deploy/egress-proxy/README.md:145`（「生产禁止」）。
- **限制**：只有设置了 `DEPLOYMENT_ENV=production`，代码层才会强制。如果没设这个变量，**代码层暂无强制**：`auth-security.test.mjs:50` 明确断言 `{ NODE_ENV: 'production', AUTH_DISABLED: 'true' }` 不抛错。另外 `deploy/docker-compose.yml:37` 当前写的是 `AUTH_DISABLED: "true"`（本地开发用）。这一缺口就是 sec-03-reconcile 第 23 行、§7.1 第 6 条（:166）登记的 N3，归 TC-D3-SEC-05，本文不改代码。

## 3. AUTH_DISABLED=true 的拒绝用例

### 3.1 授予侧批次的独立测试（针对当前 policy.ts `5F46CDA7…`，已写入仓库）

- 文件：`governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs`（新建；不改 `sec-role-grant-single-tenant.test.mjs`（`9EBE8E7E…`）和 policy.ts）。
- 环境：`AUTH_DISABLED=true`；认证钩子照 `index.ts:69` 的写法注入 `{ userId:'dev', roles:['admin'] }`；embedded-postgres，数据库端口和 HTTP 端口都是动态端口，数据目录 `.pgdata-test-sec-role-grant-auth-disabled-<pid>` 非持久。
- 用例 1：给有 2 个 active 租户的用户授予 `tenant-gateway-admin`，预期 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`；`role_assignment` 为空；写 1 条拒绝审计（`action=sec.role.grant`、`allowed=false`、`user_id=dev`、`reason=TENANT_ADMIN_SINGLE_TENANT_REQUIRED`、`memberTenantCount=2`、requestId 与响应一致）。
- 用例 2（对照）：只有 1 个租户的用户授予成功，不写拒绝审计。
- 运行结果见回报（用户电脑上执行）。

### 3.2 TC-SEC-06 草稿中的用例（box 上，尚未写入）

- 位置：TC-SEC-06 新测试草稿 `governance/test/sec-role-grant-caller.test.mjs`，目前只在 box 上（`/workspace/sec-exec/sec06/replica/work/test/sec-role-grant-caller.test.mjs`，`/workspace/sec-exec/sec06/sec-role-grant-caller.test.mjs` 是同一份），还没有写入仓库。
- 用例名：「AUTH_DISABLED 下同样生效：授予侧方案 C、成员侧拦截与自授禁止都不放宽」（当前草稿第 287 行，SHA256 `8147DFA2…DAF7`；草稿还会修订，行号以写入时为准）。在 `process.env.AUTH_DISABLED = 'true'` 下验证四点：
  1. 用 `index.ts:69` 同样的身份 `{ userId:'dev', roles:['admin'] }`，给多租户用户授予 `tenant-admin` 和 `tenant-gateway-admin`，都返回 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，并写拒绝审计；
  2. 断言该用户的 `role_assignment` 为空（即 QA 报告 :38 建议的那个用例）；
  3. 持 `tenant-gateway-admin` 的用户加入第二个租户返回 403，审计 action 为 `sec.membership.manage`；
  4. `dev` 给自己授予 `admin` 返回 403 `ROLE_SELF_GRANT_FORBIDDEN`。
- box 副本运行结果：该用例 ok。所在文件共 11 个用例，全部通过。
- 写入计划：等授予侧这一批（policy.ts `5F46CDA7…` 与测试 `9EBE8E7E…`）提交后，这个用例随 TC-SEC-06 一起写入仓库（备份后缀 `.bak-20261113-sec06`）。注意：它验证的是 TC-SEC-06 版本的 policy.ts；待提交版在 AUTH_DISABLED 下的行为由第 1 节的代码核对和 3.1 节的独立测试证明。
- 按 Manager 19:26 口径，TC-SEC-06 中 AUTH_DISABLED 下会跳过调用者身份校验（与 `auth.ts:102` `requireTenantAdmin` 一致），但单租户检查、禁止自授（含 `dev`）、目标用户有效性、审计与事务仍然生效。该草稿用例会随之修订。
