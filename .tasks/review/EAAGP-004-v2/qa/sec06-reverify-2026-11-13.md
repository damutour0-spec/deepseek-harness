# TC-SEC-06 独立只读复验报告

- 身份：QA 执行器（独立复验，不采用模块转述为既成事实）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 机器：DESKTOP-FM5A8SQ
- 时间（Asia/Shanghai，UTC+8）：2026-11-13 22:00:59 起至 22:20 左右落盘
- 范围：工作区尚未提交的 TC-SEC-06 改动。不改被验文件或备份，不启 Docker，不 commit、不 push。
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0；TypeScript 用仓库内 `governance/node_modules/typescript/bin/tsc`。

## 1. 结论

**PASS（无条件通过）。未 commit。**

现场 HEAD 为 `2c34ee59089af8219b16c2909a664dd66bdf9a1f`，父提交为 `2689d49328d35230cbf69318824b5159eab7b6eb`。`2c34ee5` 只含网关 data-contracts 四份文档，**不含**本卡代码或测试。本卡改动仍在工作区（已修改、未暂存；新测试为未跟踪文件）。复验以工作区现文为准。

SEC 声称的 6 个写后哈希、5 个 `.bak-20261113-sec06` 备份哈希，以及「未改」的两份已入库文件哈希，均与独立重算一致。备份与 HEAD / `2689d49` blob 逐字节相同。`sec-03-reconcile` 前 388 行为逐字节前缀相同，仅追加第 389–430 行。`auth.ts` 确为只插入（19/0）。隔离测试：`tsc --noEmit` 退出码 0；受影响 4 个测试文件 29/29；补齐隔离依赖后 governance 串行全量 34 个文件 346/346。去锁变异在第 0 轮收红（`grant=200` 且 `join=200`）。去掉自授拦截后，`AUTH_DISABLED=true` 自授用例亦收红。与决策日志 19:07 a–d、19:18、19:23 小口径、19:26 口径一致。未发现超出声称范围的代码改动，亦未把未实现的 TC-SEC-07 记为本卡失败。

## 2. 现场

### 2.1 进程

开始时（2026-11-13 22:00:59 +08:00）未见 postgres / tsc / vite / 嵌入式 PG 测试进程，相关端口空闲。存在与本复验无关的常驻进程，未杀、未触碰：

- PID 9912：`C:\Program Files\nodejs\node.exe` 运行 `E:\work\deepseek harness\node-agent\resident.mjs`（2026-11-13 20:47:59 起）
- PID 18000：codex host-daemon
- PID 3460：node（命令行不可读，未操作）

未启动 docker/compose，未改 `node-agent/resident.mjs`、`governance/src/skill-studio.ts`。

### 2.2 Git

```
git -c core.autocrlf=false status -sb
## feat/eaagp001-ontology-skill...origin/feat/eaagp001-ontology-skill [ahead 2]
```

`git -c core.autocrlf=false log -3 --format=fuller` 与 `rev-parse`：

| 项 | 值 |
|---|---|
| 现场 HEAD | `2c34ee59089af8219b16c2909a664dd66bdf9a1f` |
| Author/Commit | 刘国良 `<damutour0@gmail.com>` |
| AuthorDate / CommitDate | 2026-11-13 21:55:33 +0800 |
| 说明 | `docs(gw): 登记 /gateway/egress/check 的 tenantId 与 tenantSource 契约` |
| 父提交 | `2689d49328d35230cbf69318824b5159eab7b6eb`（`docs(sec): SEC-05 授予侧 AUTH_DISABLED 口径注释、§14 与测试`，2026-11-13 21:43:12 +0800） |
| 再上一笔 | `b0455456a8980f761e4d432aec821145207979e8`（TC-GW-03） |
| `origin/feat/eaagp001-ontology-skill` | `b0455456a8980f761e4d432aec821145207979e8`（behind 0 / ahead 2） |

`git -c core.autocrlf=false show --stat --name-status HEAD`：`2c34ee5` 仅新增 4 个文件，405 行插入，与本卡无关：

- `.tasks/review/EAAGP-004-v2/gw/data-contracts.md`
- `.tasks/review/EAAGP-004-v2/qa/gw-data-contracts-cite-check-2026-11-13.md`
- `.tasks/review/EAAGP-004-v2/qa/gw-data-contracts-cite-recheck-2026-11-13-2144.md`
- `.tasks/review/EAAGP-004-v2/qa/gw-data-contracts-cite-recheck-2026-11-13-2146-head.md`

QA 只核对本机 git 对象、父提交与文件清单，**不把「li 已授权该提交」当作 QA 已核实的事实**。未假定 origin 已更新，未 push。上述四份已入库网关文件本轮未改。

本卡相关工作区状态（一直保持到复验结束）：

```
 M .tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md
 M governance/src/auth.ts
 M governance/src/policy.ts
 M governance/test/sec-role-grant-single-tenant.test.mjs
 M governance/test/tenant-admin-auth.test.mjs
?? governance/test/sec-role-grant-caller.test.mjs
?? .tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md.bak-20261113-sec06
?? governance/src/auth.ts.bak-20261113-sec06
?? governance/src/policy.ts.bak-20261113-sec06
?? governance/test/sec-role-grant-single-tenant.test.mjs.bak-20261113-sec06
?? governance/test/tenant-admin-auth.test.mjs.bak-20261113-sec06
```

另有 SEC 未列入清单的未跟踪备份 `governance/test/sec-role-grant-caller.test.mjs.bak-20261113-sec06`（见 §5）。工作区还有其他模块脏文件（例如 `governance/db/migrations.mjs`、`governance/src/asset-production.ts`、`governance/src/skill-studio.ts`、`governance/src/skills.ts`，以及未跟踪的 `governance/test/market-listing.test.mjs`、`governance/test/skill-manifest.test.mjs`、`governance/test/skill-manifest-pg.test.mjs` 和大量 `.tasks` 文稿/备份）。这些**不并入本卡**，也不因此判 FAIL。

仓库 `governance` 下残留多份既有 `.pgdata-test-*`（含已记录的 `governance\.pgdata-test-sec-role-grant-auth-disabled-27340`，以及 `.pgdata-test-auto-dispatch-1560` 等），只记录，未删除。

## 3. 文件哈希表

SHA256 均为独立 `ReadAllBytes` + SHA256 重算（大写十六进制）。HEAD blob 用 `git -c core.autocrlf=false cat-file -p` 的原始字节计算。`2c34ee5` 未改这些路径，故 HEAD blob 与 `2689d49` blob 相同。

### 3.1 现文（工作区）

| 路径 | 字节 | SHA256 | 状态 | mtime（本地，Asia/Shanghai） |
|---|---:|---|---|---|
| `governance/src/policy.ts` | 13212 | `7A5E0EEB164FF16F5AE34380BE15B4DE3552A6A55B22D6FDD701CBC36C1F3BEA` | 已修改、未暂存 | 2026-11-13 21:49:45 |
| `governance/src/auth.ts` | 13846 | `A4E8252036CE44E6C61603B8A28B1AC94D541FED4F1976BE040792F91E3E396C` | 已修改、未暂存 | 2026-11-13 21:49:46 |
| `governance/test/sec-role-grant-single-tenant.test.mjs` | 11293 | `93EA89DB54DDBAF2EFE43844FDC802F9649D97B176C030243A36953FE41AF72A` | 已修改、未暂存 | 2026-11-13 21:49:46 |
| `governance/test/tenant-admin-auth.test.mjs` | 4975 | `039A18CE2E37B451C7AA9CFA55AE2E8572DB64650C37BAE02D49F678F006BDB7` | 已修改、未暂存 | 2026-11-13 21:49:46 |
| `governance/test/sec-role-grant-caller.test.mjs` | 23207 | `89CC531AC92D28A3C3988807FCF572F4D68AB27E3B9B7578DEFDFB59CDB67CDF` | 未跟踪（新建） | 2026-11-13 21:51:58 |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md` | 45965 | `A080BA77C1895C2A7DD8541FDD7954F306EAB9104BB5CF4AE898B5914C78D293` | 已修改、未暂存 | 2026-11-13 21:49:46 |

以上 6 个哈希与 SEC 声称完全一致。相对 HEAD / `2689d49` 的 `git diff --numstat`：`policy.ts` 129/40；`auth.ts` 19/0；`sec-role-grant-single-tenant.test.mjs` 21/7（SEC 所写 21/7 正确，不是 121/7）；`tenant-admin-auth.test.mjs` 4/1；`sec-03-reconcile` 42/0。新 caller 测试不在 HEAD 中。

### 3.2 备份 `.bak-20261113-sec06` 与 HEAD blob

| 备份 | 字节 | SHA256 | 等于 HEAD blob？ |
|---|---:|---|---|
| `governance/src/policy.ts.bak-20261113-sec06` | 6985 | `7945F71BC92B8BD21937CBD1B8A9D3FF1974544EC0A270DFD89DF604C6D88772` | 是（亦等于 2689d49 blob） |
| `governance/src/auth.ts.bak-20261113-sec06` | 12180 | `EA1FD1F416D9E50C2766F3A74AAB9FED719134575232EE8DFEB59E968A734F52` | 是 |
| `governance/test/sec-role-grant-single-tenant.test.mjs.bak-20261113-sec06` | 10141 | `9EBE8E7E0B57AA914935E86B9930E79864F6FBA8B63D373F766BDD3D5446FC63` | 是 |
| `governance/test/tenant-admin-auth.test.mjs.bak-20261113-sec06` | 4669 | `4FCB4F9A5E9A2D0CB2892222B3195AEE3E3BE94A6BC211098D4A3A1DBF851789` | 是 |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md.bak-20261113-sec06` | 40992 | `26C50979544791A481F9ADFE85F67F41CCFE3ECA7ABC478D3DF2D2ED6B8BC1AA` | 是（含 §14，等于 2689d49 blob） |

备份与写前/HEAD 基线一致。policy 备份 mtime 为 2026-11-13 21:24:33；auth 备份 mtime 为 2026-11-04 12:46:59（内容仍等于当前 HEAD blob）。

### 3.3 SEC 称「未改」的两份文件

工作区干净，哈希等于 HEAD / `2689d49` blob（由该提交收入）：

| 路径 | 字节 | SHA256 | mtime |
|---|---:|---|---|
| `.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md`（独立说明） | 7181 | `C1A99EF376C37AD72773902D897D0947CF9FE1F30047CDD1D30F71BA7D39121E` | 2026-11-13 19:28:51 |
| `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs` | 6545 | `08EFC53E0A593CB518D2472EE82C44D37252AFE82782D6E152C619B32E45BD06` | 2026-11-13 19:28:51 |

### 3.4 编码

§3.1–3.3 全部文件及 5 个本卡备份、以及未列入清单的 caller 备份：严格 UTF-8、无 BOM、无 CR、以 LF 结尾、无 U+FFFD。

## 4. 差分范围（备份 vs 现文）

### 4.1 `sec-03-reconcile-2026-11-13.md`

备份 388 行 / 40992 B，现文 430 行 / 45965 B，增量 42 行 / 4973 B。前 40992 字节（前 388 行）**逐字节相同**，仅追加第 389–430 行（空行 + `### 14.3 TC-SEC-06 落地`）。§14.1–14.2 正文未改，与追加段 14.3.5 自述一致。

### 4.2 `governance/src/auth.ts`

`git diff --numstat` 为 19/0，unified diff 仅两处插入，无删除：

1. 增加 import：`SINGLE_TENANT_GRANT_ROLES`、`SINGLE_TENANT_GRANT_CODE`、`lockRoleTenantSubject`、`activeTenantsOf`（来自 `./policy.js`）。
2. 在 `PUT /auth/users/:userId/tenants/:tenantId` 的 `BEGIN` 之后插入加锁、角色检查；若加入后 active 租户 ≥ 2，ROLLBACK，写拒绝审计，`action` 为 `sec.membership.manage`，返回 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`。

`requireTenantAdmin` 原文保留。`DELETE` 路径未加 advisory lock（与 19:23 ② / §14.3.3 已知项一致）。无超出声称范围的改动。

因多了一行 import，`requireTenantAdmin` 声明现位于 `auth.ts:102`，其中 `AUTH_DISABLED` 早退现位于 `:103`。写入前（备份 / HEAD）该早退在 `:102`。决策日志 19:26 与 `policy.ts` 注释仍写「auth.ts:102」，属于行号平移 1 行，见 §10。

### 4.3 `governance/src/policy.ts`

对照备份，与 SEC 声称的原行改动一致：

1. 原第 19 行补了「auth.ts PUT 成员加入侧拦截（TC-SEC-06）」。
2. 原第 23 行末句由「这三项的代码实现属 TC-SEC-06，不在本文件本期改动范围内。」改为「这三项已由 TC-SEC-06 落地（见下方注释与 POST /roles/assign）。」
3. 原第 20–22 行 AUTH_DISABLED 口径注释保留（现仍为第 20–22 行）。
4. 原第 32–61 行 `singleTenantGrantDenial` 替换为辅助函数（`normalizeId`、`lockRoleTenantSubject`、`activeTenantsOf`、`denyGrant` 等）。
5. 原第 78–86 行授予处理函数体重写：调用者校验；`AUTH_DISABLED` 下跳过身份检查；参数与自授；事务+`pg_advisory_xact_lock`；目标用户有效性；方案 C 单租户；`role` 经 `trim()` 后 INSERT（不转小写）；同事务 allow 审计；审计失败 503 回滚。
6. `POST /policy` 处理函数原文未改，现位于第 87 行（备份在第 65 行）。属 TC-SEC-07，本卡不做，正确。

无超出上述范围的可执行改动。查询失败 fail-closed 为 403 `AUTHZ_DENIED` 并打带 `requestId` 的 error 日志，与 19:23 ③ 一致。

### 4.4 测试差分

- `sec-role-grant-single-tenant.test.mjs`：为事务路径给 `pool.connect` 注入故障；允许授予改为断言新增 allow 审计；**第 7 例**「无法判定：userId 缺失…」改为缺 `userId` 时期望 400 `ROLE_GRANT_INVALID`，成员资格查询失败期望 403 `AUTHZ_DENIED`。该文件已用平台管理员 `granter` 调接口（备份中已有，本卡未新造）。
- `tenant-admin-auth.test.mjs`：mock 客户端补 `ROLLBACK`、`pg_advisory_xact_lock` 与 `SELECT role FROM role_assignment`（本用例不持有租户管理角色）。4/1，范围合理。
- 新文件 `sec-role-grant-caller.test.mjs`：17 个 `test()`，覆盖平台 admin 允许并写审计、503 回滚后 `role_assignment` 无残留、`tenant-admin` / `tenant-gateway-admin` 授予被拒、自授被拒、目标无效 400、查找失败 403 并打日志、`AUTH_DISABLED` 下身份检查跳过但单租户/自授/目标有效性/审计事务/成员侧仍生效、归一化（不依赖 `ORDER BY role` 的数据库排序规则）、并发。与 SEC 声称的覆盖面一致。

未列入清单、不必同批提交的备份：`governance/test/sec-role-grant-caller.test.mjs.bak-20261113-sec06`（22960 B，SHA256 `9F7C5B0D1B187160211E3AACDF33A57BDB90DECEC0099ED04F22206782761F2E`，mtime 2026-11-13 21:49:46）。现文比该备份多出「不依赖数据库排序规则」的断言调整，与 SEC 所述第一次 30/31、第二次改正后 31/31 的叙述相符。备份本身不是本卡交付物。

## 5. 与决策日志对照

口径出处不是 `.tasks/review/EAAGP-004-v2/decision-log.md`（项目级日志，145 行，止于 H-12/H-13，无 19:07 条目）。19:07 / 19:18 / 19:23 / 19:26 在已入库文件：

`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`（389 行，37152 B，SHA256 `9195CD1D70A33F97CD0349579B9232F3DE216482221953DA85AF8701A4A2782C`，工作区干净，最近提交 `b8fabba8a0c8a78f9b0bfc2d98697d1bf291048b`）。

| 口径 | 日志位置 | 落地证据（工作区现文） |
|---|---|---|
| 19:07 (a) 仅平台 admin 可授予；禁自授 | `:344` | `policy.ts:108-120` 平台 admin；`:125-127` 自授 403 `ROLE_SELF_GRANT_FORBIDDEN`；caller 测试 `:227`、`:248` |
| 19:07 (b) 成员侧：持 admin 类角色加入后 ≥2 个 active 租户则 403 并写审计 | `:344` | `auth.ts` 插入段；审计 action `sec.membership.manage`；caller `:316`、`:388` |
| 19:07 (c) 两条路径事务内对 userId 加 `pg_advisory_xact_lock` | `:344` | `policy.ts:55-57`、`:144`；`auth.ts` BEGIN 后调用同一 `lockRoleTenantSubject`；命名空间 `ROLE_TENANT_LOCK_NAMESPACE=61306`（`policy.ts:51`，§14.3.1 第 7 条） |
| 19:07 (d) 允许授予写 `authz_log`（`sec.role.grant`，R3） | `:344` | `policy.ts:163-169` 同事务 allow 审计，失败回滚 503；caller `:175`、`:209` |
| 19:18 一期只允许平台 admin（不扩大 tenant_admin） | `:349` | `policy.ts:34-35`、`:116-119`；caller `:227` |
| 19:18 任何角色不可自授（含平台 admin） | `:350` | `policy.ts:36-37`、`:125-127`；caller `:248` |
| 19:18 新错误码与审计 fail-closed 回滚 | `:351` | 上述 403/400/503 实现与测试 |
| 19:18 加入被拒审计 action = `sec.membership.manage` | `:352` | `auth.ts` 插入的 INSERT；caller `:320` |
| 19:18 目标不存在/非 active → 400 `ROLE_GRANT_INVALID` 并写拒绝审计 | `:353` | `policy.ts:151-154`；caller `:259`、`:357` |
| 19:23 ① 先校验调用者再校验参数；缺 userId 一律 400；第 7 例同步；§14 登记返回码变更 | `:379` | `policy.ts:121-124`；single-tenant 第 7 例；reconcile `:409-410` |
| 19:23 ② 停用路径一期不加 lock，已知项 | `:380` | `auth.ts` DELETE 未加锁；reconcile `:415` |
| 19:23 ③ 读取成员资格失败 403 `AUTHZ_DENIED` + 日志 + 拒绝审计 | `:381` | `policy.ts:128-131`、`:147-149`；caller `:276` |
| 19:23 ④ 自授只比较 userId，已知限制 | `:382` | `policy.ts:37`、`:53`、`:125`；reconcile `:416` |
| 19:26 身份校验与 `requireTenantAdmin` 一致，`AUTH_DISABLED` 下跳过；无真实身份；禁生产 | `:386` | `policy.ts:20-23`、`:47`、`:107-120`；`index.ts:72` 注入 `{ userId: 'dev', roles: ['admin'] }`；caller `:334` |
| 19:26 单租户、禁自授（含 dev）、目标有效性、审计与事务在 `AUTH_DISABLED` 下仍生效 | `:387` | caller `:349`、`:357`、`:368`、`:381`、`:388`；已提交独立测试未改 |
| 19:26 在 SEC-05 §14 与代码注释写明，并补 `AUTH_DISABLED=true` 测试 | `:388` | 注释 `policy.ts:20-23`、`:32-47`；reconcile `### 14.3`（`:389-430`），14.1–14.2 未改；caller 多条 `AUTH_DISABLED=true` 用例；独立测试 `08EFC53E…` 未改 |
| TC-SEC-07 不在本卡 | 19:18 `:354` | `POST /policy` 未改；reconcile `:392` 写明本轮不做 |

`INSERT` 使用 `trim()` 后的角色名、不转小写：`policy.ts:101`、`:160-161`，caller `:190-206`，§14.3.1 第 10 条。`userId` 未做写入前 trim（自授比较用 `normalizeId` 去空白转小写），与「角色名 trim 后 INSERT」的口径一致。

reconcile 行号引用：`ROLE_TENANT_LOCK_NAMESPACE=61306`、第 7 例、caller 测试路径、独立测试哈希前缀，均正确。`auth.ts:102` 的历史行号见 §10。

## 6. 隔离测试

证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-sec06-20261113/`（当时无重名）。

方法：`git -c core.autocrlf=false archive --format=tar` 打包 HEAD 的 `governance` + `node-agent`，解到 `evidence-sec06-20261113/tmp-tree/`，再用工作区 5 个被验源码/测试现文（精确字节）覆盖。`governance/node_modules` 用 junction 指向仓库原目录，未复制。PG 数据目录由测试写在临时树 `tmp-tree/governance/.pgdata-test-*`（在证据目录内）。未改工作区原文。

第一次全量缺少测试运行时依赖：`bundles/`（SDK adapter 解析 `@mfg/permission-pep`）和 `deploy/egress-proxy/gw-egress-proxy.mjs`。这与本卡改动无关。随后用同一方式从 **HEAD** 再 archive 这两处（不取工作区脏备份）补进临时树。先前 SEC-05 隔离树也采取过同样补依赖做法。未启动 Docker。

命令均在临时树 `.../tmp-tree/governance` 下，PATH 以 `C:\Program Files\nodejs` 为先，日志用 .NET `WriteAllBytes` 写出（不用 `>` 重定向）。

| 步骤 | 命令（摘要） | 退出码 | 结果 | 耗时 | 日志 |
|---|---|---:|---|---|---|
| (a) tsc | `node.exe` + 临时树 `node_modules/typescript/bin/tsc --noEmit` | 0 | 无输出 | 1.5 s（2026-11-13 22:06:34 +08:00 左右结束） | `evidence-sec06-20261113/tsc-noemit.log.txt` |
| (b) 受影响 | `node.exe --import tsx --test --test-concurrency=1 --test-reporter=tap` + `sec-role-grant-caller.test.mjs`、`sec-role-grant-single-tenant.test.mjs`、`sec-role-grant-single-tenant-auth-disabled.test.mjs`、`tenant-admin-auth.test.mjs` | 0 | **29/29** pass，0 fail（caller 17 + single-tenant 8 + auth-disabled 2 + tenant-admin-auth 2） | 58.9 s，约 22:07:33 结束 | `affected-tests.log.txt` |
| (c1) 全量（仅 governance+node-agent） | 同上，34 个 `test/*.test.mjs` 显式列出，`--test-concurrency=1` | 1 | 292 tests，288 pass，4 fail | 247.8 s，约 22:11:59 结束 | `full-serial.log.txt` |
| 补依赖后复跑失败项 | `dsh-sdk-adapter` + 3 个 gw0x 代理测试 | 0 | 61/61 | 4.2 s，约 22:13:09 结束 | `rerun-missing-deps.log.txt` |
| (c2) 全量（已补 bundles 与 deploy/egress-proxy） | 同 (c1)，34 个文件 | 0 | **346/346** pass，0 fail | 244.2 s，约 22:17:25 结束 | `full-serial-with-deps.log.txt` |

(c1) 四项失败原因（非本卡）：

- `dsh-sdk-adapter.test.mjs`：找不到 `tmp-tree/bundles/permission-pep/index.js`
- `gw02-egress-proxy-log.test.mjs`、`gw02-egress-proxy.test.mjs`、`gw03-egress-proxy-header-whitelist.test.mjs`：找不到 `tmp-tree/deploy/egress-proxy/gw-egress-proxy.mjs`

补齐 HEAD 依赖后上述测试与全量均通过。以 **(c2) 346/346** 为隔离全量结论。

与 SEC 声称「37 个文件、374/374、约 290.5 秒」对照：SEC 数字符合在**脏工作区**直接跑 `test/*.test.mjs` 的口径（HEAD 已有 33 个 `*.test.mjs` + 本卡新建 caller + 其他模块未跟踪的 `market-listing.test.mjs`、`skill-manifest.test.mjs`、`skill-manifest-pg.test.mjs` = 37；374 − 346 = 28，即那 3 个未跟踪测试的用例数）。隔离树排除他模块未提交测试后为 34/346，属于任务说明中的预期差异，不因此 FAIL。SEC 所称受影响 31/31，与这 4 个文件中实际 `test()` 数 29 不符；本轮独立跑得 29/29。可能是误算，不构成代码问题。SEC 的 `C:\Users\刘国良\sec06-*.tap.txt` 仅作辅证，不以之替代本轮隔离跑。

## 7. 变异检验

只改临时树，不改工作区。变异副本留在证据目录：`policy.ts.isolated-mutated-nolock`、`policy.ts.isolated-mutated-noselfgrant`。

1. **去掉 `pg_advisory_xact_lock`**（将 `lockRoleTenantSubject` 改为直接 `return`）。命令：`node.exe --import tsx --test --test-concurrency=1 --test-reporter=tap --test-name-pattern="并发" test/sec-role-grant-caller.test.mjs`。退出码 1，0/1。断言信息：`round 0: grant=200 {"user_id":"u1","role":"tenant-gateway-admin"} join=200 {...}`。与 SEC 所称第 0 轮 `grant=200` 且 `join=200` 一致。日志：`mutation-nolock-concurrency.log.txt`。随后从 `pristine/policy.ts` 恢复，哈希回到 `7A5E0EEB…3BEA`。
2. **去掉自授拦截**（删除 `ROLE_SELF_GRANT_FORBIDDEN` 分支）。跑 `--test-name-pattern="禁止自授"`，命中 `AUTH_DISABLED=true：禁止自授（含 dev 身份）仍然生效`。退出码 1。去掉拦截后该用例不再得 403，落到目标用户不存在的 400 `ROLE_GRANT_INVALID`（测试未预先插入 `dev` 用户）：`400 !== 403`。说明自授检查在 `AUTH_DISABLED` 下确为该 403 的来源。日志：`mutation-noselfgrant.log.txt`。再次恢复，哈希仍为 `7A5E0EEB…3BEA`。
3. **恢复后复核**：同一临时树跑「禁止自授」与「并发」两例，2/2 通过（18.4 s）。日志：`post-restore-concurrency-selfgrant.log.txt`。临时树无残留变异。

## 8. 须同批提交的文件清单

应同批提交（尚未 commit、亦未暂存）：

1. `governance/src/policy.ts`
2. `governance/src/auth.ts`
3. `governance/test/sec-role-grant-single-tenant.test.mjs`
4. `governance/test/tenant-admin-auth.test.mjs`
5. `governance/test/sec-role-grant-caller.test.mjs`（新建）
6. `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md`

不应纳入本卡提交：各 `.bak-20261113-sec06`（含未列出的 caller 备份）、已入库且未改的独立说明与 AUTH_DISABLED 独立测试、他模块脏文件、网关已提交的 data-contracts 四文件。决策日志 `decisions/decision-log-2026-11-13.md` 已在先前提交中，本卡无需再改。

## 9. 条件清单

**无阻断条件，无条件通过。**

非阻断观察（不升级为 FAIL 或有条件通过）：

1. 注释与 19:26 仍写 `auth.ts:102` 的 `requireTenantAdmin` / `AUTH_DISABLED` 早退；插入 import 后，函数声明在 `:102`，早退在 `:103`。行号平移 1 行。
2. `policy.ts:14-15` 仍保留 SEC-05 旧述「userId 缺失或查询失败……403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`」。19:23 已把缺 `userId` 改为 400 `ROLE_GRANT_INVALID`、查询失败改为 403 `AUTHZ_DENIED`，并在 `policy.ts:38-42`、`:121-124`、`:147-149` 与 reconcile §14.3.2 写明。这是历史注释未改完全句，不影响实现与测试。
3. 工作区存在他模块未提交文件；隔离全量 34/346，少于 SEC 在脏工作区声称的 37/374。已记录，不并入本卡。
4. 本机相对 origin 超前 2 个本地提交，QA 未 push，也未把「已授权」当作本轮核验结论。

## 10. 清理与工作区一致性

- 已用 `cmd /c rmdir` 去掉临时树 `node_modules` junction（未用 `rmdir /s`），仓库 `governance/node_modules` 与其中 `typescript/bin/tsc` 仍在。
- 已删除 QA 自建的 `evidence-sec06-20261113/tmp-tree`（含其中 `.pgdata-test-*`）。保留证据日志、meta、两个 HEAD tar、pristine 副本、两份变异副本与本报告。
- 未删除 QA 未创建的 `.pgdata-test-*`（含 `governance\.pgdata-test-sec-role-grant-auth-disabled-27340` 与 `.pgdata-test-auto-dispatch-*`）。
- 复验结束时，§3 所列被验文件与备份哈希与开始时一致；HEAD 仍为 `2c34ee59089af8219b16c2909a664dd66bdf9a1f`；本卡 5 个已跟踪文件仍为已修改、未暂存，caller 测试仍为未跟踪。**QA 未 commit。**

## 11. 证据路径

`.tasks/review/EAAGP-004-v2/qa/evidence-sec06-20261113/`
