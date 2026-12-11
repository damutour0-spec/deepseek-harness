# TC-SEC-07 独立复验报告（D-16，QA，只读）

- 复验时间：2026-11-13 22:57–23:12（Asia/Shanghai）
- 机器：DESKTOP-FM5A8SQ；仓库 `E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（PATH 最前）
- 范围：工作区中尚未提交的 TC-SEC-07 改动。QA 未改被验文件和备份，未启 Docker，未 commit / push。

## 1. 结论

**PASS（无阻断条件）。**

- 3 个被验文件、2 个写前备份的哈希都与 SEC / Manager 声称一致；两个备份都等于 HEAD `9122ed6` 中的 blob。
- reconcile 前 45965 字节（第 1–430 行）与备份逐字节相同，只追加了第 431–448 行 §15。
- policy.ts 共 301 行，相对写前 +89 / -7，差分只有一个 hunk（备份第 82 行起），第 14–15、20–23 行未改。
- 决策日志、`action-registry.json`、`auth.ts` 都未改，现文等于 HEAD blob。
- 代码与测试逐条落实 19:18 / 19:26 / Manager 22:43 口径。
- 隔离树测试：`tsc --noEmit` 退出码 0；受影响测试 38/38；governance 串行全量 35 个文件 355/355，0 失败。
- 4 个变异全部收红，恢复后 9/9 通过。
- 第 7 节列出的是非阻断观察项，不构成提交条件。

## 2. 现场 git 状态

- HEAD：`9122ed6fcfa1469763a24f4fde22644455a9d5dc`，提交信息「docs(decisions): 记录平台 CA 一期产品口径（22:08 裁定）」。`--stat` 只有 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`（+12）。
- 父提交：`dd1cbb480d0dd64c703e14ce3824f6462cda8239`，提交信息「feat(sec): TC-SEC-06 角色授予调用方校验（AUTH_DISABLED 口径）」。共 7 个文件：reconcile +42、`sec06-reverify` 报告、`auth.ts`、`policy.ts`、`sec-role-grant-caller.test.mjs`、`sec-role-grant-single-tenant.test.mjs`、`tenant-admin-auth.test.mjs`。
- 相对 `origin/feat/eaagp001-ontology-skill`：ahead 1、behind 0（`@{u}` = `dd1cbb4`）。QA 未 fetch，不假定 origin 已更新。
- 表述差异（非阻断）：派单写的是「父提交 dd1cbb4，只含决策日志」。实际只含决策日志的是 HEAD `9122ed6` 本身；`dd1cbb4` 是 TC-SEC-06 入库提交。这不影响本卡判定。
- `9122ed6` 和 `dd1cbb4` 都不含 TC-SEC-07：`HEAD:governance/src/policy.ts` = 写前备份 `7A5E0EEB…`；`git show HEAD:governance/test/sec-policy-write-caller.test.mjs` 退出码 128（不存在）。本卡改动仍在工作区：`policy.ts` 为 ` M`，新测试为 `??`，reconcile 为 ` M`。
- 工作区里其他模块的脏文件不属于本卡，只记录：`governance/db/migrations.mjs`、`governance/src/asset-production.ts`、`governance/src/skill-studio.ts`、`governance/src/skills.ts` 已修改；未跟踪的有 `governance/src/market/*`、`governance/test/market-listing.test.mjs`、`skill-manifest*.test.mjs`、`dev-demo-test.mjs`、迁移 SQL、大量 `.bak-*`，以及 `.tasks/` 下多个模块的文档改动。
- 另记：`governance/src/fleet-v1.ts`、`dsh-version-policy.ts` 的工作区副本含 CR（656 / 1 个），与 HEAD blob 字节不同，但 `git status` 不报。这与本卡无关；隔离树用的是 HEAD blob。

## 3. 文件哈希、字节数与编码

编码检查口径：严格 UTF-8 解码不抛异常、无 BOM、CR 数、以 LF 结尾、U+FFFD 数。下表全部为严格 UTF-8、无 BOM、CR=0、以 LF 结尾、U+FFFD=0。

| 文件 | SHA256 | 字节 | 行(LF) | mtime | HEAD blob |
|---|---|---|---|---|---|
| `governance/src/policy.ts`（现文） | `220F1A4857DE15BA8F0DE47D055D36CFEABC157B854513AB6B6A40BE87B63DC0` | 17404 | 301 | 22:46:06 | HEAD = 备份（见下行） |
| `governance/src/policy.ts.bak-20261113-sec07` | `7A5E0EEB164FF16F5AE34380BE15B4DE3552A6A55B22D6FDD701CBC36C1F3BEA` | 13212 | 219 | 21:49:45 | **= HEAD blob** |
| `governance/test/sec-policy-write-caller.test.mjs`（新建、未跟踪） | `972C998D7DFFE3EFFD8B6E3A3E58A5C67550110D2369B3B043CB4FF739393ACE` | 10395 | 228 | 22:46:06 | 不在 HEAD |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md`（现文） | `4B1D60754540503F8846B1DB5FFFC3E040CF421CD6AA974605597EE541DA9738` | 48480 | 448 | 22:46:06 | HEAD = 备份 |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md.bak-20261113-sec07` | `A080BA77C1895C2A7DD8541FDD7954F306EAB9104BB5CF4AE898B5914C78D293` | 45965 | 430 | 21:49:46 | **= HEAD blob** |
| `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` | `A960B368E628985B0BB95A9D7EAABAFA0C48FB0D578649E2D0AC8A2D84AB7F46` | 38346 | 401 | 22:09:23 | **= HEAD blob**（未改） |
| `.tasks/review/EAAGP-003/action-registry.json` | `077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194` | 27632 | 231 | 17:35:19 | **= HEAD blob**（未改） |
| `governance/src/auth.ts` | `A4E8252036CE44E6C61603B8A28B1AC94D541FED4F1976BE040792F91E3E396C` | 13846 | 255 | 21:49:46 | **= HEAD blob**（未改，等于 TC-SEC-06 现文） |

以上 mtime 均为 2026-11-13（Asia/Shanghai）。复验结束时重算，上述 8 个文件哈希不变。

## 4. 差分范围

### 4.1 reconcile

- 现文前 45965 字节与备份逐字节比较，完全相同。这对应第 1–430 行，包括 §14 和 TC-SEC-06 追加的第 389–430 行。
- 追加 2515 字节，即第 431–448 行；`git diff --numstat HEAD` 为 `18 0`。内容是 §15「TC-SEC-07 落地」（15.1、15.2）。

### 4.2 policy.ts（备份 → 现文）

- `git diff --no-index --numstat`：`89 7`，与声称 +89 / -7 一致。行数 219 → 301。
- 只有一个 hunk `@@ -82,15 +82,97 @@`：
  - 新增 `POLICY_WRITE_AUDIT_ACTION`、`PolicyWriteAudit`、`policyWriteAuditRow`、`denyPolicyWrite`（现文第 84–112 行）。
  - `POST /policy` 处理函数重写（现文第 117–177 行）。删除的 7 行是原来无校验的 `pool.query(INSERT …)` / `return rows[0]` 和旧签名 `async (req)`。
- 第 1–81 行（含第 14–15、20–23 行的 AUTH_DISABLED / 方案 C 注释）不在差分内，未改。`POST /roles/assign` 及以后各行只是整体下移，内容未改。
- 没有超出声称范围的差分。

## 5. 与口径对照（file:line 均指工作区现文）

决策日志现文仍是 `A960B368…`（停在第 391–401 行的 22:08 CA 补记），22:43 尚未写入日志。按派单约定，这不判 FAIL，按 Manager 列出的 22:43 要点核对。日志原文依据：第 354 行（19:18，新开 TC-SEC-07：一期只允许平台 admin 写入，允许和拒绝都写 authz_log，审计写不进去时 fail-closed）、第 351 行（AUTHZ_AUDIT_UNAVAILABLE(503)、回滚）、第 384–389 行（19:26 AUTH_DISABLED 口径）。

| 口径 | 代码证据 | 测试证据（`sec-policy-write-caller.test.mjs`） | 判定 |
|---|---|---|---|
| 一期仅平台管理员可写 | `policy.ts:139-142`，`PLATFORM_ADMIN_ROLES=['admin']`（`:49`），trim + 小写比较 | `:147-157`（operator / tenant-admin / 无角色 → 403）；`:172-179`（大小写 / 空白变体可写） | 符合 |
| 允许写 authz_log | `policy.ts:164`（allow 审计，reason `PLATFORM_ADMIN`，resource `policy:<id>`） | `:125-145` | 符合 |
| 拒绝写 authz_log | `policy.ts:109-112` `denyPolicyWrite`；`:134/:137/:141/:148` 四个拒绝出口都走它 | `assertDeny` `:112-123`，各拒绝用例都校验最后一条 `allowed=false`、action、reason | 符合 |
| 审计失败 fail-closed、回滚、503 `AUTHZ_AUDIT_UNAVAILABLE` | `policy.ts:163-168`（allow 审计在事务内，失败 ROLLBACK 后返回 503）；`:171-173` 其他异常回滚 | `:191-202`（503，策略表无残留，无 allow 审计行） | 符合 |
| 写入与审计同一事务 | `policy.ts:157` BEGIN → `:158-162` INSERT → `:164` 审计 → `:169` COMMIT，同一 `client` | 同上（审计故障时行数不变） | 符合 |
| 审计 action 用已有 `sec.policy.write`，不改登记表 | `policy.ts:84`；登记表 `action-registry.json:94` 现有 `{"action":"sec.policy.write",…,"risk":"R2","aliases":["policy.write"],"status":"active"}`；登记表哈希 = HEAD | `:27`、`:120` 断言 action | 符合 |
| 节点 / 服务 403 `POLICY_WRITE_HUMAN_ONLY` | `policy.ts:133-135`（nodeId / serviceId / nodeEnrollment） | `:165-170` | 符合 |
| 缺字段 400 `POLICY_WRITE_INVALID` | `policy.ts:144-149`（在调用者校验之后，trim 后为空也拒绝） | `:181-189`（含「非 admin 缺字段先得 403」的顺序断言） | 符合 |
| 非 admin 403 `AUTHZ_DENIED` | `policy.ts:140-141` | `:147-157` | 符合 |
| 未认证用既有 `HUMAN_IDENTITY_REQUIRED` | `policy.ts:136-138`（401），与授予路径 `policy.ts:196` 和 `fleet-auth.ts:23` 一致 | `:159-163` | 符合 |
| AUTH_DISABLED 跳过管理员校验 | `policy.ts:131-143`（`if (!authDisabled)` 包住身份三项），与 `/roles/assign` `:190-202`、`auth.ts:103` 的写法一致 | `:204-217` | 符合 |
| AUTH_DISABLED 下审计与 fail-closed 仍生效 | 审计与事务代码 `:150-176` 不读 AUTH_DISABLED | `:204-217`（allow 审计）；`:219-228`（503 且无残留） | 符合 |
| 不加 `pg_advisory_xact_lock` | 新代码第 84–177 行无 advisory 调用；`rg` 显示锁只在 `:56` 定义、`:226`（授予路径）调用；`:121` 注释写明不用 | — | 符合 |

### reconcile §15 与代码对照

- §15.1 第 1 条（第 438 行）：各返回码与 `policy.ts:133-142` 一致；「与授予路径惯例一致」属实（`policy.ts:196`）。
- §15.1 第 2 条（第 439 行）：`action-registry.json:94` 行号正确，R2、alias `policy.write`、resource `PolicyVersion` 与登记表一致。
- §15.1 第 3 条（第 440 行）：同一事务、503 回滚、拒绝审计在事务外且「写失败不吞掉拒绝」（`.catch(() => {})`，`policy.ts:110`）、不加锁，均与代码一致。
- §15.1 第 4 条（第 441 行）：引用 `db/schema.sql:55-61` 正确（`policy` 表，subject / resource / action 均为 NOT NULL）；判定顺序「先身份后参数」与代码一致。
- §15.1 第 5 条（第 442 行）：新码 `POLICY_WRITE_HUMAN_ONLY` / `POLICY_WRITE_INVALID`，沿用 `AUTHZ_DENIED` / `HUMAN_IDENTITY_REQUIRED` / `AUTHZ_AUDIT_UNAVAILABLE`，与代码一致。
- §15.2（第 444–448 行）：`index.ts:72` 引用正确（AUTH_DISABLED 注入 `{ userId: 'dev', roles: ['admin'] }`）；「各设一条 AUTH_DISABLED=true 用例」对应测试第 204 行和第 219 行两个用例，属实。
- §15 头部（第 434 行）写的「写入基准 HEAD `9122ed6`、父提交 `dd1cbb4`（TC-SEC-06 已入库）」与 git 现场一致。

## 6. 隔离测试

### 6.1 方法

- 证据目录：`.tasks\review\EAAGP-004-v2\qa\evidence-sec07-20261113\`。新建，此前不存在。
- `git -c core.autocrlf=false archive --format=tar HEAD governance node-agent` → `head-governance-node-agent.tar`；`… HEAD bundles deploy/egress-proxy` → `head-bundles-deploy-egress-proxy.tar`。上一轮全量缺这两个依赖会失败，这次一并放入。两个包都解压到 `evidence-sec07-20261113\tmp-tree\`。
- 覆盖进去的工作区现文只有两个：`governance/src/policy.ts`（覆盖后哈希 `220F1A48…`）和 `governance/test/sec-policy-write-caller.test.mjs`（`972C998D…`）。新测试只依赖 `../src/policy.ts` 和 node_modules，没有其他本卡必要文件。核对过临时树的 `auth.ts` = `A4E82520…`。临时树其他 src/db 文件都是 HEAD blob，没有带入其他模块的脏改动。
- `governance\node_modules` 用 `mklink /J` 联结到仓库的 `governance\node_modules`，没有复制。
- 开跑前查过进程：只有常驻 `node-agent/resident.mjs`（PID 9912，未碰）、一个 codex host-daemon 和一个无命令行的 node（3460）；没有 postgres / tsc / vite / 他人测试。
- 嵌入式 PG 数据目录由测试按 pid 建在临时树 `governance\` 下，`persistent:false`。跑完临时树里没有残留 `.pgdata-test-*`。
- 运行器 `qa-run.ps1` 用 .NET Process 捕获 stdout / stderr，日志和 meta 用 WriteAllBytes 写出（UTF-8 无 BOM、LF）。

### 6.2 结果

| 项 | 命令（cwd = 临时树 `governance`） | 退出码 | 计数 | 耗时 | 日志 |
|---|---|---|---|---|---|
| (a) tsc | `node node_modules\typescript\bin\tsc --noEmit`（tsconfig include `src`） | 0 | 无输出 | 1.5 s | `tsc-noemit.log.txt` / `.meta.txt` |
| (b) 受影响 | `node --import tsx --test --test-concurrency=1 --test-reporter=tap test/sec-policy-write-caller.test.mjs test/sec-role-grant-caller.test.mjs test/sec-role-grant-single-tenant.test.mjs test/sec-role-grant-single-tenant-auth-disabled.test.mjs test/tenant-admin-auth.test.mjs` | 0 | 5 个文件，**38/38**，0 失败（新测试 9 个 + 授予 / 成员侧 29 个） | 79.2 s | `affected-tests.log.txt` / `.meta.txt` |
| (c) 全量串行 | `node --import tsx --test --test-concurrency=1 --test-reporter=tap` + `test/*.test.mjs` 全部 35 个文件（清单见 meta） | 0 | **35 个文件，355/355**，0 失败，0 取消 / 跳过 | 273.1 s（23:03:27–23:08:00） | `full-serial.log.txt` / `.meta.txt` |

与 SEC 自报的对照（只作辅证）：

- 受影响：SEC 40/40，QA 38/38。SEC 的 TAP 里多出两个 OAuth callback 用例（第 1、2 条，属于 auth 流测试文件）。这是选取范围的差别，不是失败。
- 全量：SEC 38 个文件 383/383，QA 35 个文件 355/355。差 3 个文件 / 28 个用例，对应工作区未跟踪的其他模块测试 `market-listing.test.mjs`、`skill-manifest.test.mjs`、`skill-manifest-pg.test.mjs`，它们不在 HEAD 隔离树中。这个差额是按文件清单推断的，QA 没有单独跑这 3 个文件，这是预期差异。另外，QA 的 355 = 上一轮 TC-SEC-06 隔离全量 346 + 本卡新测试 9，自洽。
- SEC 的 TAP 文件 `C:\Users\刘国良\governance-affected-20261113-sec07.tap` 有部分中文不是合法 UTF-8（控制台编码落盘），只影响辅证的可读性，不影响本卡。

## 7. 变异检验（只在临时树做，工作区原文未动）

每个变异都替换临时树的 `src/policy.ts`，然后单跑 `test/sec-policy-write-caller.test.mjs`。

| 变异 | 改法 | 变异文件 SHA256（前 16 位） | 结果 |
|---|---|---|---|
| failopen | `policy.ts:165-167` 的 catch 内不回滚、不返回 503（继续 COMMIT） | `1FD2B1DA46E2C5E5…` | 退出 1，7/9；第 7 例（503 回滚）和第 9 例（AUTH_DISABLED 下 503）失败 → 收红 |
| authdisabled-noaudit | `:164` 改为 `if (!authDisabled)` 才写 allow 审计 | `9766C76FDFE7895D…` | 退出 1，7/9；第 8、9 例失败 → 收红 |
| noadmincheck | `:140` 管理员判断短路为 false | `728AF3477D48984B…` | 退出 1，6/9；第 2、6、8 例失败 → 收红 |
| nodenyaudit | `:110` 删掉拒绝审计写入 | `02F491833F7C6F90…` | 退出 1，4/9；第 2、3、4、6、8 例失败 → 收红 |
| 恢复后 | 用工作区现文覆盖回临时树（哈希 `220F1A48…`） | — | 退出 0，9/9 |

变异文件保留在证据目录（`policy.ts.isolated-mutated-*`），日志为 `mutation-*.log.txt`、`post-restore-policy-write.log.txt`。

## 8. 非阻断观察（不构成提交条件）

1. 拒绝审计采用尽力写（`policy.ts:110` `.catch(() => {})`），审计库不可用时仍返回原拒绝码。这与 §15.1 第 3 条、授予路径 `denyGrant`（`:80`）一致，口径里的 fail-closed 针对允许写入。测试没有覆盖「拒绝审计写失败仍返回拒绝」，建议日后补一例。
2. `pool.connect()` 失败（`:150-155`）会抛 500，而不是 503。口径只要求审计写失败时返回 503，因此不冲突；可在错误码统一提案里顺带登记。
3. 测试第 142 行 `assert.equal(scope.requestId, res.body.error?.requestId ?? scope.requestId)` 在成功路径上恒真，等于没有校验 requestId。建议改为断言 `scope.requestId` 非空。
4. `policy.ts:113-115` 有连续 3 个空行，属于格式小问题。
5. `effect` 只做 trim，默认 `allow`（`:125`），没有限制取值（例如可以写任意字符串）。本卡口径未要求；如需限制，另开卡。
6. 现有调用方 `governance/scripts/smoke.mjs:103`、`governance/public/admin.html:276` 会调用 `POST /policy`。今后非平台 admin 身份调用会得到 403，这正是口径要求的行为变化；如果 smoke 不是用 admin 身份跑，需要知会相关模块。QA 未运行 smoke。
7. AUTH_DISABLED 下连节点 / 服务身份检查（`POLICY_WRITE_HUMAN_ONLY`）也一起跳过。这与 `/roles/assign` 的 TC-SEC-06 写法和 19:26「调用者身份校验 AUTH_DISABLED 下不做」一致，只记录。

## 9. 须同批提交的文件（本卡范围）

1. `governance/src/policy.ts`（`220F1A4857DE15BA8F0DE47D055D36CFEABC157B854513AB6B6A40BE87B63DC0`）
2. `governance/test/sec-policy-write-caller.test.mjs`（`972C998D7DFFE3EFFD8B6E3A3E58A5C67550110D2369B3B043CB4FF739393ACE`）
3. `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md`（`4B1D60754540503F8846B1DB5FFFC3E040CF421CD6AA974605597EE541DA9738`）
4. 可选：本报告。

不得带入：`*.bak-20261113-sec07` 及其他 `.bak-*`、决策日志、`action-registry.json`、`auth.ts`、其他模块的脏文件或未跟踪文件、`evidence-sec07-20261113/` 证据目录（是否入库由 Manager 决定）。

## 10. 清理与遗留

- 已用 `cmd /c rmdir` 去掉 junction（之后仓库 `governance\node_modules` 仍有 80 项，`typescript\bin\tsc` 存在），然后删除临时树 `tmp-tree\`。最后剩下的空 `governance` 目录一度被句柄占用，随后用 `rd` 删掉，现已不存在。
- QA 本次没有在仓库 `governance\` 下创建 `.pgdata-test-*`（前后都是 57 个）。他人遗留的 `.pgdata-test-auto-dispatch-*`、`.pgdata-test-sec-role-grant-auth-disabled-27340` 等只记录，未删。
- 本次唯一新增的未跟踪路径是 `.tasks/review/EAAGP-004-v2/qa/evidence-sec07-20261113/` 和本报告。被验文件、备份和确认未改的文件，哈希在复验前后一致。
- 未 commit、未 push，未启 Docker，未碰 `node-agent/resident.mjs`、`governance/src/skill-studio.ts`、`docker/compose`。

## 附：证据目录文件

| 文件 | 字节 | SHA256（前 16 位） |
|---|---|---|
| `affected-tests.log.txt` | 19333 | `2581808F20596AE8…` |
| `affected-tests.meta.txt` | 601 | `3D0C13981E07C338…` |
| `full-serial.log.txt` | 124107 | `D2E5E9967E89F09A…` |
| `full-serial.meta.txt` | 1558 | `4D4B0B7B4336B4A8…` |
| `head-bundles-deploy-egress-proxy.tar` | 92160 | `9D7EBF01AD6771A3…` |
| `head-governance-node-agent.tar` | 1669120 | `49838ACD47FBEDB9…` |
| `mutation-authdisabled-noaudit.log.txt` | 6254 | `1D4DA25B53A12C94…` |
| `mutation-failopen.log.txt` | 6373 | `8DF1C49D7DA11B60…` |
| `mutation-noadmincheck.log.txt` | 7764 | `95E6263454EE26FE…` |
| `mutation-nodenyaudit.log.txt` | 9561 | `62BDD3C8765B56BF…` |
| `post-restore-policy-write.log.txt` | 4639 | `95718CE3059CC359…` |
| `qa-run.ps1` | 1807 | `034125AA3C40DD87…` |
| `tsc-noemit.log.txt` | 16 | `D8760763BE63067F…` |
