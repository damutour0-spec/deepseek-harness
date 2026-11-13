# QA 复验报告：SEC F1/F2/F3（资源吊销 TC-SEC-02 / SEC-01）

- 复验人：QA 模块（独立只读复验）
- 时间：2026-11-13 16:56–17:05（Asia/Shanghai）
- 环境：DESKTOP-FM5A8SQ，PowerShell，`C:\Program Files\nodejs` Node **v24.19.0**（不是微信开发者工具的 Node 16）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-sec-f1f3-20261113/`

## 0. 结论

**PASS**

F1、F2、F3 三项声称的改动全部复现：
- tsc exit 0。
- 目标测试 15/15，重跑一次也是 15/15。
- 全量 174/174，0 失败。
- 两轮三路并行压力测试全部通过，没有 ECONNRESET，也没有端口冲突。
- 测试结束后没有残留 `.pgdata-test-sec-revocation-*`。
- QA 另写的只读探针 4/4 通过，补了测试只断言状态码的地方。

SEC 列出的 8 个遗留项都不会让本轮的 F1–F3 失效：7 项建议开跟进卡，1 项只记备注。QA 另外发现 4 项（N1–N4），都记为跟进或备注，不阻断本轮。

## 1. 基线

| 项 | 结果 |
|---|---|
| HEAD | `0b5624fa2e2567fd49ec30e42037306490c6c770` |
| HEAD 之前的提交 | `git log` 核对：`0b5624f` 16:50:28、`b85582f` 16:50:01、`3b63a42` 16:49:29，作者都是刘国良，在 `d036658`（13:59:26）之上，与 SEC 的说明一致 |
| `src/sec-resource-revocation.ts` SHA256 | `983637D1AC83A8C731496DAD0C565FC65EC41269AE2DCD705FC31661BC7B1E26`（30683 B，mtime 16:50:15） |
| `test/sec-resource-revocation.test.mjs` SHA256 | `83D29113719E2CCC3F17AC41F309332BD9F9C15286BFD46E1B99C3BA98034691`（25800 B，mtime 16:52:06） |
| 复验结束后再算 SHA256 | 两个文件都没变；`src/skill-studio.ts` = `9C7852BB…4FE0E56`，QA 没有碰它 |
| git status（被验范围） | `?? src/sec-resource-revocation.ts`、`?? test/sec-resource-revocation.test.mjs`，两个都是未跟踪文件；备份 `*.bak-20261113-1644` 还在 |
| 与备份对比 | src：+194 / −52；test：+270 / −11。`tenantOf` 已经全部删除，现在源码里查不到 `tenantOf` |
| 16:40 之后改过的 src/test/db 文件 | 只有这两个被验文件，加上 `test/automation-dispatch.test.mjs`（16:54:57，属于 AUTO，不在本轮范围）和它的备份 |

工作区里还有很多其他模块未提交的改动（共 36 个 M 文件），都不属于本轮范围。`src/index.ts:45,141` 里 `registerSecResourceRevocation` 的接线，`db/migrations.mjs` 里加的 `migration-v31-sec-resource-revocation.sql`（这个迁移文件 mtime 10:50，SHA256 `8B78579C…B63CAEE5`），都是 TC-SEC-02 之前就有的未提交改动，本轮 F1–F3 没有改它们。所以，就本轮而言，**改动只在这两个文件里**这一点成立。

## 2. 命令复验

| # | 命令 | 时间 | 结果 | 证据 |
|---|---|---|---|---|
| 1 | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | 16:57:56–16:57:57 | exit 0，没有任何输出 | `01-tsc.txt` |
| 2 | `node --import tsx --test test/sec-resource-revocation.test.mjs` | 16:58:05–16:58:22；17:02 重跑 | tests 15 / pass 15 / fail 0（两次都是） | `02-target-test.txt`（PowerShell 重定向成了 UTF-16，有乱码）、`02b-target-test-utf8.txt`（干净版） |
| 3 | `node --import tsx --test test/*.test.mjs`（24 个文件） | 16:58:40–17:00:11 | tests **174** / pass 174 / fail 0 / cancelled 0；ECONNRESET 0；EADDRINUSE 0 | `03-full-suite.txt`、`03-full-suite-meta.txt` |
| 4 | `Get-ChildItem -Force -Directory .pgdata-test-sec-revocation-*` | 17:02:32 | count=0 | `04-pgdata-check.txt` |
| 5 | 并行压力测试：两轮，每轮同时跑 sec-resource-revocation、market-listing、run-tenant-termination | r1 17:00:45–17:01:20；r2 17:01:20–17:01:58 | 见 §3 | `05-parallel-*.txt` |
| 6 | QA 只读探针 `qa-probe-sec-f1f3-v2.mjs` | 17:03:36–17:03:53 | 4/4 通过 | `06b-qa-probe-v2.txt` |

关于全量 174 和 SEC 自测 171 的差异：`test/automation-dispatch.test.mjs` 在 16:54:57 被其他代理改过，晚于 SEC 改后那次全量（16:52–16:54）。本轮跑的时候这个文件的 SHA256 是 `D98EE105…FCD550C1`，多出来的 3 条用例来自 AUTO，与 SEC 无关。automation-dispatch 的全部用例都通过了。**AUTO G2 的说明**：当前文件里没有名为「回退被拒须写审计」的用例，现在的 G2 是 `automation-dispatch.test.mjs:409`「G2：进程内 syncToolStateForTaskRun 返回值契约 + 审计」，结果是通过。按要求，这一项**不算 G2 补验**，也没有「待 AUTO 改断言」的失败。

探针 v1 的说明：`06-qa-probe.txt` 里 v1 失败了。原因是 `os.tmpdir()` 路径里有中文用户名，initdb 报 Permission denied，属于 QA 探针自身的环境问题，与被验代码无关。v2 把数据目录改到证据目录下，跑完已经自动清理。

## 3. 并行压力测试

| 轮次 | sec-resource-revocation | market-listing | run-tenant-termination | 退出码 |
|---|---|---|---|---|
| r1 | 15/15，PG 端口 56619 | 10/10，端口 56620 | 11/11，端口 56621 | 0,0,0 |
| r2 | 15/15，端口 57592 | 10/10，端口 57593 | 11/11，端口 57594 | 0,0,0 |

6 份日志里 ECONNRESET 都是 0，EADDRINUSE / address already in use / could not bind 也都是 0。每个进程拿到的都是不同的动态端口。复验期间没有观察到其他人的测试在跑（`00-node-processes-before.txt`：只有 resident.mjs（8908）、node-agent.mjs 和 Codex 的进程），所以没有需要记成环境波动的失败。

## 4. 代码审读（file:line）

下文里 `src` 指 `governance/src/sec-resource-revocation.ts`，`test` 指 `governance/test/sec-resource-revocation.test.mjs`，`fa` 指 `governance/src/fleet-auth.ts`。

### F1 租户只取自认证上下文

| 检查点 | 结果 | 证据 |
|---|---|---|
| 删除 `tenantOf`，改为复用 fleet-auth | ✅ | `src:14` import `singleTenant, tenantScope`；创建类请求走 `resolveTenant` `src:419-426`，查询类请求走 `resolveTenantScope` `src:429-438`；对比备份可见 `tenantOf` 的 8 处用法都已删除 |
| body/query 外租户选择器 → 403 TENANT_ACCESS_DENIED | ✅ | `fa:51`（SSO 用户不属于所选租户时 deny 403）；revoke `src:493`，incident `src:579`，break-glass `src:550`，list `src:514`，GET/decide/post-review 经 `src:445`。测试在 `test:226-254`、`test:286-288`；探针 P5 覆盖了 decide body、GET query、break-glass body、incident body，结果都是 403 |
| 拒绝时没有写入任何业务数据 | ✅ | 读代码确认：所有入口都在调用 `createResourceRevocation` / `breakGlassResourceRevocation` / `decide` / `postReview` / `createSecurityIncident` **之前**做租户解析，见 revoke `src:493` 早于 `src:494`，break-glass `src:550` 早于 `src:551`，incident `src:579` 早于 `src:580`（incident 编号序列 `src:146` 也在之后），decide/post-review `src:537` 早于 `src:538`、`src:569` 早于 `src:570`。测试断言 0 行：`test:234-235`。探针 P5 断言：撤权行仍是 REQUESTED、rejected_by 为 null、decision 表 0 行、break-glass 0 行、tenant-b 的 incident 数量不变 |
| 按路径跨租户访问 → 404，与对象不存在时一致 | ✅ | `src:447` 和 `src:450` 返回的状态码、错误码、message 完全相同（`'resource revocation not found'`，没有 details），出口统一走 `src:469`。测试只比了 code（`test:282-284`）。探针 P1–P3 在 GET、decide、post-review 三个端点上对比了**完整响应体**，结果完全一致：`{"error":{"code":"RESOURCE_REVOCATION_NOT_FOUND","message":"resource revocation not found"}}` |
| authz_log 拒绝原因的差异（记录） | 记录 | 跨租户时写 `TENANT_ACCESS_DENIED / allowed=false`（`src:449`）；对象不存在时**不写** authz_log（`src:447`，探针输出 `authz_log ghost []`）。对外响应不暴露差异，只是内部审计口径不同，见 N1 |
| 先校验成员资格，再查对象 | ✅ | `src:445` 的 `resolveTenantScope`（成员资格和选择器）早于 `src:446` 的 `SELECT tenant_id … WHERE id=$1`。没有成员资格的主体在查对象前就被拒（403 TENANT_MEMBERSHIP_REQUIRED），见 `fa:50`、`test:312-320` |
| 拒绝写 deny、成功写 allowed=true | ✅（authz 类拒绝） | `requirePermission` `src:407-411`，租户解析失败 `src:423`、`src:435`，跨租户 `src:449`，业务 403 `src:462`，成功时 `logAllow` `src:459`，data_scope 写的是 `tenant:<id>`。测试见 `test:236-238`、`test:290-304`。注意：400/404(不存在)/409/410/422 不写 authz_log，见 N1；写入是尽力而为（`.catch`），见 `src:400`、`src:404` |

### F2 角色无关的 SoD

| 检查点 | 结果 | 证据 |
|---|---|---|
| `samePrincipal` 先 trim 再转小写，空值不算同一主体 | ✅ | `src:258-261` |
| decide 自批或自驳 → 403 SOD_VIOLATION，与角色无关 | ✅ | `src:284` 位于 UPDATE `src:286` 和 decision INSERT `src:293` 之前，在同一事务里，throw 之后 `src:302` ROLLBACK。测试 `test:347-368`：admin、security-approver 以及组合角色，APPROVE 和 REJECT 都返回 403，大小写和空白变体也返回 403，行状态仍是 REQUESTED，decision 0 行，3 条 SOD_VIOLATION deny 日志 |
| post-review 自驳 → SOD_VIOLATION | ✅ | `src:320` 位于 UPDATE `src:323` 和 INSERT `src:329` 之前。测试 `test:209-211`；探针 P4 用 `'  u.sec.b '` 对比 `'U.Sec.B'`（带 admin,security-approver 角色），返回 403 SOD_VIOLATION，状态仍是 BREAK_GLASS_EXECUTED，decision 0 行 |
| 业务 403 写 deny | ✅ | `src:462`，data_scope 记为 `SOD_VIOLATION` |

### F3 break-glass 独立权限和 24h 窗口

| 检查点 | 结果 | 证据 |
|---|---|---|
| 独立的 `canBreakGlass`，不含 admin | ✅ | `src:31` 只有 `sec-breakglass`、`security-breakglass`；`src:382-384` 判断角色或权限点 `sec.resource.revoke.breakglass`（`src:25`）；break-glass 入口 `src:549` 不复用 canApprove |
| 没有该权限的 admin 或审批人 → 403 | ✅ | `src:407-411`。测试 `test:372-388`：admin、admin+sec-approver、security-approver、operator 都返回 403 AUTHZ_DENIED，各有 1 条 deny 日志，0 行写入；只授予显式权限点时返回 202（`test:390-396`） |
| 缺少 securityIncidentId → 422 | ✅ | `src:219`；事件不存在时也返回 422（`src:225-227`）。测试 `test:194-199`；探针 P6 确认 0 行写入 |
| 事件开立超过 24h → 403 BREAK_GLASS_WINDOW_EXPIRED，不写入 | ✅ | `src:229-234` 在 INSERT `src:242` 之前；`!(age <= window)` 这种写法下，NaN 也按拒绝处理（fail-closed）。测试 `test:399-415`：超过 24h+1min 时返回 403，0 行写入，deny 日志 data_scope 为 `BREAK_GLASS_WINDOW_EXPIRED`；23h 时返回 202（`test:417-424`） |

### 测试隔离

| 检查点 | 结果 | 证据 |
|---|---|---|
| 动态端口 | ✅ | `test:30-41` 用 `listen(0,'127.0.0.1')` 拿端口，可以用 `TEST_PG_PORT_SEC_REVOCATION` 覆盖；并行时三路端口各不相同 |
| 数据目录唯一并自动清理 | ✅ | `test:22` 用 pid 加 8 位 UUID 生成目录名，`test:89` 只删除本次运行的目录；所有运行结束后残留为 0 |
| 用例数 | ✅ | 15 条（备份里 7 条，新增 8 条） |

## 5. SEC 遗留项判断

| # | 遗留项 | 判断 | 理由 |
|---|---|---|---|
| L1 | F4（P05 撤权界面、P11 安全事件链）未做 | **开跟进卡** | 不在本轮 F1–F3 范围内，不影响后端判定 |
| L2 | 权限点未登记到 action-registry 和 permission-matrix | **开跟进卡**（SEC-02/03） | `permission-matrix.md:276-277` 已经有 proposed 条目，`permission-matrix.md:288` 自己注明 action-registry 里还没有。代码里的判定不依赖 registry |
| L3 | 角色名待确认 | **开跟进卡** | `src:28-31` 是硬编码的角色名，需要身份系统做角色映射。显式权限点的路径已经可用（`test:390-396`），不影响 F3 判定 |
| L4 | break-glass 不强制事件为 BREAK_GLASS 模式 | **开跟进卡** | `src:221-224` 只校验事件存在且在 24h 内，没有校验 mode。F3 声称的范围不包括 mode，所以不使 F3 失效 |
| L5 | 数据库 SoD 约束仍是严格相等，和应用层不一致 | **开跟进卡** | `migration-v31-sec-resource-revocation.sql:56` 是 `approved_by <> requested_by`，区分大小写，而且**只约束 approved_by，不约束 rejected_by**（QA 补充）。应用层 `src:284`、`src:320` 已经覆盖；目前 src 里没有其他写 `sec_resource_revocation` 的地方（grep 为空），所以只是纵深防御上有缺口 |
| L6 | authz_log 是尽力写入 | **只记备注**（建议并入审计持久化的统一卡） | `src:400`、`src:404` 都有 `.catch(() => {})`。写入失败时拒绝照样生效，fail-closed 不受影响；但成功变更可能缺少 allowed=true 记录。这是项目现有口径，F1–F3 的判定不依赖这一点 |
| L7 | GET 接口没有读权限点 | **开跟进卡** | `src:510-527` 只要求已登录，并且通过成员资格和跨租户 404 做隔离，`permission-matrix.md:281` 有记录。租户隔离是成立的，F1 不受影响 |
| L8 | revoke 没校验 dsh 资源属于当前租户（AST-01） | **开跟进卡**（并入 AST-01），优先级建议 P1 | `src:184-187` 和 `src:218-252` 都没有查资源表。F1 之后，撤权记录只会落在调用者自己的租户里（`src:493`、`src:550`）；src 里没有任何下游按 `resource_id` 执行吊销，break-glass 返回的 `resourceState:'REVOKED'` 只是标签（`src:557`），所以目前不会造成跨租户破坏，不使 F1 失效。但在真正接入资源级联吊销之前**必须**修复 |

## 6. QA 新发现（不阻断）

- **N1（备注 / 可并入 L6 卡）**：authz_log 只记 authz 类拒绝（403，以及跨租户 404）。对象不存在的 404（`src:447`）、400/409/410/422 都不写。所以 SEC 说的「拒绝时都写 authz_log」只对 authz 类拒绝成立。对外不泄露信息，只是内部审计的覆盖范围不同。
- **N2（跟进卡）**：break-glass 没有校验 `resourceId` 和 `reason` 是否为空（`src:218-219` 只校验了 securityIncidentId；普通 revoke 在 `src:184-185` 有校验）。表结构里 `resource_id` 和 `reason` 都是 NOT NULL（迁移 `:27`、`:29`），按代码推断，缺字段时会走 `src:471` 返回 500 INTERNAL，而不是 400。这一条只读了代码，没有实测。
- **N3（备注）**：`AUTH_DISABLED=true` 时，`resolveTenantScope` 返回 null，跳过跨租户比较（`src:431`、`src:448`）。这只影响开发模式，需要确认生产环境不会开启。
- **N4（备注，与 SEC 无关）**：仓库根目录残留了其他模块的 `.pgdata-test-*` 目录（auto-dispatch、market-listing、run-tenant 等，最晚的是 16:54），SEC 自己的目录残留为 0。

## 7. 合规自检

- 被验代码、备份、docker/compose、`node-agent/resident.mjs`（PID 8908 仍在运行）、`src/skill-studio.ts` 都没有动；没有 commit，也没有 push。
- 只新建了文件：本报告、证据目录，以及证据目录下的探针 `qa-probe-sec-f1f3.mjs` 和 `qa-probe-sec-f1f3-v2.mjs`（只 import 被验模块，不改它们）。
- 本报告用 UTF-8 无 BOM、LF 写入，写完后已校验。
## QA 更正注（2026-11-13）

> 只追加，不改上文。追加人：QA（Grok Bot 执行者），2026-11-13（UTC+8）。本条更正第 110 行（L3）「显式权限点的路径已经可用」的措辞，不改变本报告原 PASS 结论。

第 110 行原措辞不准确。显式权限点的判定逻辑在代码中存在，测试也可以注入：`governance/src/sec-resource-revocation.ts:371` 的 `hasPermission` 读取 `auth.permissions`，`governance/src/gateway.ts:180`、`:185` 在规则写入判定中同样读取该字段；测试注入见 `governance/test/sec-resource-revocation.test.mjs:49-52`、`governance/test/gateway-rules-authz.test.mjs:130`。但生产认证路径不填充 `auth.permissions`：

- `AUTH_DISABLED`：`governance/src/index.ts:69`（只填 `userId` / `roles`）
- 服务 mTLS：`governance/src/index.ts:78`（`serviceId` / `serviceTenantId` / `fingerprint`）
- 节点证书登记：`governance/src/index.ts:81`
- 已登记节点证书：`governance/src/index.ts:84`（`nodeId` / `tenantId` / `fingerprint`）
- 人员 Bearer/SSO：`governance/src/index.ts:96-101`（只填 `userId` / `roles` / `tenantIds` / `defaultTenantId`）

在接入权限点映射之前，生产路径仅按角色生效。本更正不改变原 F1–F3 PASS 结论。
