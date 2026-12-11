# SEC-05 方案 C 授予侧条件①（AUTH_DISABLED 说明与 true 用例）只读补验报告

- 卡片：TC-D3-SEC-05 方案 C 授予侧条件①（`AUTH_DISABLED` 说明与 `AUTH_DISABLED=true` 测试）
- 补验日期：2026-11-13（Asia/Shanghai，UTC+8）
- 静态审查与实测窗口：2026-11-13 21:04–21:19 +08:00（Asia/Shanghai）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 当前 HEAD：`ed88711754751da4969ea7623e75d021cb7e94f3`（短哈希 `ed88711`）
- HEAD 提交：`docs(decision-log): 补记 19:18–19:23 裁定（TC-SEC-06 细化、TC-SEC-07 P0、GW 第二轮范围依据、TC-GW-03 扩展）及 QA 核对报告`
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（本会话 PATH 首位；`node -v` 确认为 v24.19.0）
- 送验方：SEC模块（自报仅新增说明文件与 AUTH_DISABLED 测试；待提交 `policy.ts` / 原授予侧测试哈希未变；自测新测试 2/2、工作区串行全量 357/357。本轮逐项独立核对，未采信其日志）
- 前次报告：`.tasks/review/EAAGP-004-v2/qa/sec05-grant-single-tenant-reverify-2026-11-13.md`（SHA256 `5C3DBEB82B563932457CDCE7FA490E96FF53C1B5056A977211B2A7EB23CD298A`，有条件 PASS，唯一条件①）
- 裁定依据：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`「19:07 裁定」第 2 条，以及「19:26 裁定（Manager，TC-SEC-06 在 AUTH_DISABLED 下的口径）」原文（本轮只读内容；形式核对由另一执行器进行）
- 本报告：`.tasks/review/EAAGP-004-v2/qa/sec05-grant-auth-disabled-reverify-2026-11-13.md`
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-sec05-authdisabled-20261113/`

## 0. 结论

**有条件 PASS**

| 项 | 结论 |
| --- | --- |
| SHA256 与增量 | `policy.ts`、`sec-role-grant-single-tenant.test.mjs` 全长 SHA256 与前次待提交值及 SEC 自报一致，未再改动。新测试、新说明文件的全长 SHA256 与 SEC 自报一致。SEC-05 主文档 `sec-03-reconcile-2026-11-13.md` 工作区未改，仍无 §14 |
| 编码 | 四个被验文件均为 UTF-8 无 BOM、无 CR、以 LF 结尾，严格 UTF-8 解码通过，无 U+FFFD |
| 新测试行为 | 确实在 `AUTH_DISABLED=true` 下启动（`before()` 写入环境变量，并按 HEAD `index.ts:69` 的写法注入 `{ userId:'dev', roles:['admin'] }`）。用例①断言 403、`TENANT_ADMIN_SINGLE_TENANT_REQUIRED`、拒绝审计且不写 `role_assignment`；用例②对照单租户授予成功。隔离运行 2/2 |
| 说明文件论据 | 所引「`policy.ts` 不读 `AUTH_DISABLED`」「HEAD `index.ts:69` 注入 dev/admin」「`auth.ts:102` 在 `AUTH_DISABLED` 下绕过 `requireTenantAdmin`」「生产禁用及 N3 缺口」均能在对应 file:line 核对成立 |
| 与 19:26 对照 | 测试部分满足本批要求。文档落点不满足「在 SEC-05 §14 和代码注释中写明」以及「授予侧补条件（AUTH_DISABLED 的注释、文档和测试）」：目前只有独立说明文件，`policy.ts` 注释未补。此为唯一条件，见条件①。调用者身份校验在 `AUTH_DISABLED` 下不做、禁止自授（含 dev）等属后续 TC-SEC-06，不作为本批条件 |
| 实测（隔离临时树） | `tsc --noEmit` exit 0；新测试 2/2 exit 0；原授予侧测试 8/8 exit 0；HEAD + 本批三份代码文件隔离串行全量 31 个测试文件 **300/300**，`--test-concurrency=1`，exit 0。该计数与 SEC 在工作区跑出的 357/357 不同（工作区含其他模块未提交测试），以本轮隔离计数为准 |
| 变异 | 仅在临时树去掉单租户检查后，新测试用例①变红（实际 200，期望 403，响应体为成功授予）；用例②仍绿。恢复后哈希回到 `5F46CDA7…8B57`，再跑新测试 2/2。工作区 `policy.ts` 全程未改 |

未 commit，未 push，未改被验工作区文件。未触碰 `node-agent/resident.mjs`、`governance/src/skill-studio.ts`、备份、docker/compose。未删除任何非本轮创建的 `.pgdata-test-*` 目录。

### 条件①（清条件即可升级为 PASS）

decision-log 19:26 原文（第 388–389 行）：

> 在 SEC-05 §14 和代码注释中写明上述两条，并各补一条 AUTH_DISABLED=true 的测试。
> 授予侧补条件（AUTH_DISABLED 的注释、文档和测试）先单独补完送 QA，该批提交之后再把 TC-SEC-06 写入仓库。

对本批（授予侧补条件，即 19:07「AUTH_DISABLED 下同样生效，在 SEC-05 注明」+ 前次条件①）而言，应把「单租户校验（19:07 口径）在 AUTH_DISABLED 下仍然生效」写入 **SEC-05 §14** 和 **`policy.ts` 代码注释**，并补 `AUTH_DISABLED=true` 测试。

- 测试：已满足。新文件 `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs` 在 `AUTH_DISABLED=true` 下覆盖多租户拒绝（含错误码与拒绝审计）和单租户成功对照。隔离 2/2，全量中亦通过。
- 文档落点：不满足。SEC 新建了独立说明 `.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md`，论据成立，且该文件第 4 行自称「本文是独立文档……本次一律未改。之后本文并入 sec-03-reconcile §14.2」。SEC-05 主文档确认为 `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md`（SHA256 `7C544E307430B99083C10F47C9BB34CDFC84B188339B841E32D095AABC6E73DF`，36916 字节）：标题为 TC-D3-SEC-03 对账结果，后续追加构成 SEC-05 卡的实施口径（§7.1、§10、§11–§13）；目前止于「## 13. Manager 裁定（2026-11-13 18:11）」，**没有 §14**，也没有引用新说明文件。`git status --short` 显示该主文档工作区未改。
- 代码注释：不满足。`policy.ts` 哈希仍为 `5F46CDA7…8B57`，与前次待提交值相同。`:10-20`、`:74` 的方案 C 注释未提及 `AUTH_DISABLED`；对 `policy.ts` 搜索 `AUTH_DISABLED` 为 0 处命中。

请 SEC 将上述口径写入 `sec-03-reconcile-2026-11-13.md` 的 §14（可并入或引用现有说明文件），并在 `policy.ts` 方案 C 注释中写明「`AUTH_DISABLED=true` 时单租户校验同样生效，因本模块不读取该开关」。补上这两处落点即可清本条件，不必重跑已通过的隔离测试（若只改文档与注释、不改行为）。

19:26「上述两条」中属于 TC-SEC-06 的部分（调用者身份校验跟 `requireTenantAdmin` 保持一致、AUTH_DISABLED 下不做；禁止自授包括 dev 身份；目标用户有效性、审计与事务）以及「各补一条」中对应这些项的测试，应随 TC-SEC-06 写入仓库，不作为本批条件。

## 1. 范围与不 commit 声明

本轮只做授予侧条件①的只读补验：核哈希与编码、通读新测试与说明、对照 19:26 原文、在隔离临时树跑 tsc / 新测试 / 原授予侧测试 / 串行全量，并做临时树变异。不修改被验工作区文件，不 commit，不 push。临时树在证据目录内，变异只改临时树中的 `policy.ts`，事后已恢复。

工作区另有大量其他模块未提交改动（含 `governance/src/index.ts`、`gateway.ts` 等）。这些文件不纳入本批提交清单；说明文件对 `index.ts` 的行号按 HEAD 核对（见 §4）。

## 2. HEAD 与各文件哈希、编码

开始时 `git -c core.autocrlf=false`：

- `rev-parse HEAD` = `ed88711754751da4969ea7623e75d021cb7e94f3`
- `status --short`：分支 `feat/eaagp001-ontology-skill`；工作区有大量已修改与未跟踪文件。本批相关：`M governance/src/policy.ts`，未跟踪 `governance/test/sec-role-grant-single-tenant.test.mjs`、`governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs`、`.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md`。`sec-03-reconcile-2026-11-13.md` 不在变更列表中。

| 文件 | SHA256 | 字节 | 编码 |
| --- | --- | --- | --- |
| `governance/src/policy.ts`（工作区 / 临时树恢复后） | `5F46CDA761568E918DDEB41C6F2C44F5A8DD0C186C7D13BB28354D97C5358B57` | 6343 | UTF-8 无 BOM，CR=0，LF=126，以 LF 结尾，严格解码通过，FFFD=0 |
| `governance/test/sec-role-grant-single-tenant.test.mjs` | `9EBE8E7E0B57AA914935E86B9930E79864F6FBA8B63D373F766BDD3D5446FC63` | 10141 | 同上（LF=214） |
| `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs` | `08EFC53E0A593CB518D2472EE82C44D37252AFE82782D6E152C619B32E45BD06` | 6545 | 同上（LF=131） |
| `.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md` | `C1A99EF376C37AD72773902D897D0947CF9FE1F30047CDD1D30F71BA7D39121E` | 7181 | 同上（LF=45） |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md`（SEC-05 主文档，未改） | `7C544E307430B99083C10F47C9BB34CDFC84B188339B841E32D095AABC6E73DF` | 36916 | 未作为送验增量；用于确认无 §14、无引用 |
| HEAD `governance/src/index.ts` | `8D7ECE08BD20576AE9F9FC3AA60A21B6F0F9F3D8C0A853A9F9C67820244AB488` | 8576 | 与说明文件所引 `8D7ECE08…B488` 一致 |
| `governance/src/production-config.ts` | `50BFD2179C44D8ED557F55EE2E1B140AB7840581D69FD141E73A1631E4B55BB2` | — | 与说明文件所引一致 |

四个送验文件的 SHA256 均与 SEC 自报（及前次待提交的两份已有文件哈希）逐字相同。补验结束时再次计算，四个哈希与开始时相同。

## 3. 测试源码核对

文件：`governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs`（132 行）。

- **确实在 `AUTH_DISABLED=true` 下启动：** `:21` 在模块加载时保存 `previousAuthDisabled`；`:38` 在 `before()` 里执行 `process.env.AUTH_DISABLED = 'true'`；`:63-66` 的 `onRequest` 钩子按 `index.ts:69` 的写法，在 `AUTH_DISABLED === 'true'` 时注入 `{ userId: 'dev', roles: ['admin'] }` 后直接返回；`:67` 再 `registerPolicy`。用例① `:104`、用例② `:125` 均再次断言 `process.env.AUTH_DISABLED === 'true'`。本测试不启动完整 `index.ts` 应用，而是等效复现认证钩子后只挂载 policy 模块，对「policy.ts 不读该开关、校验仍执行」这一命题是恰当的。
- **用例①（`:103-122`）：** 向有 2 个 active 租户的 `u-multi` 授予 `tenant-gateway-admin`；断言 `res.status === 403`（`:106`）、`res.body.error.code === SINGLE_TENANT_GRANT_CODE` 且该常量为 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`（`:107-108`）、`role_assignment` 仍为空（`:111`）、写 1 条拒绝审计（`:112-120`：`allowed=false`，`action=sec.role.grant`，`user_id=dev`，`reason` 与 requestId、`memberTenantCount=2` 一致）。
- **用例②（`:124-131`）：** 对照只有 1 个租户的 `u-single` 授予成功（`:127` 状态 200），`role_assignment` 含 `tenant-gateway-admin`（`:129`），无拒绝审计（`:130`）。
- **全局 env：** `after()`（`:76-81`）把 `AUTH_DISABLED` 恢复为模块加载时的旧值，并 `app.close()`、`rawPool.end()`、`epg.stop()`。数据目录为 `governance/.pgdata-test-sec-role-grant-auth-disabled-<pid>`，`persistent: false`。本轮隔离跑完后，临时树内无残留 `.pgdata-test-*`。建议（非条件）：若进程启动时未设置该变量，`process.env.AUTH_DISABLED = undefined` 在 Node 中可能写成字符串 `"undefined"`；全量 300/300 未因此失败，但更稳妥的做法是旧值为 `undefined` 时 `delete process.env.AUTH_DISABLED`。

## 4. 说明文件论据核对

文件：`.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md`（46 行）。逐条：

1. **`policy.ts` 不读 `AUTH_DISABLED`。** 成立。对工作区 `policy.ts` 搜索 `AUTH_DISABLED`（含大小写变体与 `process.env` / `DEPLOYMENT_ENV` / `NODE_ENV`）为 0 处命中。授予路径 `:72` 的处理函数在 `:75-77` 对 `isSingleTenantGrantRole` 无条件判定，拒绝则 403，之后才是 `:79-81` 的 `INSERT`，没有按环境跳过的分支。
2. **`index.ts:69` 注入 `{ userId:'dev', roles:['admin'] }`。** 对 HEAD 成立。HEAD `index.ts` SHA256 `8D7ECE08…B488` 与说明一致；`:52` 为 `assertProductionConfig()`；`:69` 为 `if (process.env.AUTH_DISABLED === 'true') { (req as any).auth = { userId: 'dev', roles: ['admin'] }; return; }`。备注：工作区 `index.ts` 因其他模块未提交改动（含 TC-GW-03 注释）行号已漂移（注入在工作区 `:72`，断言在 `:53`，工作区哈希 `43CE92D3…B700`）。说明按 HEAD 引用是正确的；隔离树使用的也是 HEAD 版 `index.ts`。
3. **`auth.ts:101-107` 的 `requireTenantAdmin` 在 `AUTH_DISABLED` 下绕过。** 成立。`:102`：`if (process.env.AUTH_DISABLED === 'true') return true;`。说明第 15 行把它归到成员侧 / TC-SEC-06，不扩大本批范围，口径正确。
4. **生产环境禁止启用。** 成立。`production-config.ts:5` 仅当 `DEPLOYMENT_ENV === 'production'` 才检查；`:7` 在 `AUTH_DISABLED === 'true'` 时记入问题；`:26` 抛错。HEAD / 说明所引 `index.ts:52` 在启动时调用。`auth-security.test.mjs:46` 断言生产配置加 `AUTH_DISABLED:'true'` 会抛错。`deploy/README-gateway-policy.md:83` 写「生产必须启用认证（`AUTH_DISABLED=false`）」；`deploy/egress-proxy/README.md:145` 写「生产禁止」。
5. **N3 缺口。** 与说明第 23 行及 `sec-03-reconcile` 第 23 行、§7.1 第 6 条（`:166`）一致：未设置 `DEPLOYMENT_ENV=production` 时代码层不强制；`auth-security.test.mjs:50` 断言 `{ NODE_ENV:'production', AUTH_DISABLED:'true' }` 不抛错；`deploy/docker-compose.yml:37` 本地开发写了 `AUTH_DISABLED: "true"`。本文不改代码，只登记，符合既有口径。
6. **使用侧对照。** 说明所引工作区 `gateway.ts` 哈希 `219F565B…C8DB` 已随其他未提交改动变为 `AE7FFE52…D443A`，但 `:199` 的 `authDisabled()` 与 `:210` 等处的直接放行仍然存在。授予侧没有这类旁路。`gateway.ts` 不在本批提交清单。

## 5. 与 decision-log 19:26 的对照

只读了 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 末尾「## 19:26 裁定（Manager，TC-SEC-06 在 AUTH_DISABLED 下的口径）」（第 384–389 行；该文件当时 SHA256 `9195CD1D70A33F97CD0349579B9232F3DE216482221953DA85AF8701A4A2782C`，37152 字节）。形式核对非本任务。原文三条要点拆分如下。

**属于授予侧本批（条件①）的要求：**

- 「以下校验在 AUTH_DISABLED 下仍然生效」中的「单租户校验（即 19:07 的口径）」。
- 「授予侧补条件（AUTH_DISABLED 的注释、文档和测试）先单独补完送 QA」。
- 「在 SEC-05 §14 和代码注释中写明」里，与本批相关的那一条（单租户校验在 AUTH_DISABLED 下仍生效），以及为此「补一条 AUTH_DISABLED=true 的测试」。

**属于后续 TC-SEC-06、不应算在本批的要求：**

- 「调用者身份校验跟 requireTenantAdmin 保持一致，AUTH_DISABLED 下不做。该模式没有真实身份，而且禁止在生产启用。」
- 「禁止自授（包括 dev 身份）、目标用户有效性、审计与事务」在 AUTH_DISABLED 下仍然生效（本批拒绝路径已写审计，但这是 19:07 / 方案 C 已有行为；成功审计、事务、自授禁止等由 TC-SEC-06 覆盖）。
- 「各补一条」中对应上述 TC-SEC-06 口径的测试；以及「该批提交之后再把 TC-SEC-06 写入仓库」。

判定：测试已覆盖本批应补的 `AUTH_DISABLED=true` 用例；文档与注释的指定落点（SEC-05 §14 **和** 代码注释）尚未落地，故维持有条件 PASS，条件见 §0 条件①。不能把独立说明文件视为已写入 §14：该文件自己也说明尚未并入，且主文档没有 §14、没有引用。

19:07 原文是「在 SEC-05 注明」；前次条件①曾写「`policy.ts` 注释**或** SEC-05 文档」。19:26 将落点明确为「SEC-05 §14 **和** 代码注释」，本轮以 19:26 原文为准。

## 6. 隔离运行结果

证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-sec05-authdisabled-20261113/`。

做法：`git -c core.autocrlf=false archive` 导出 HEAD 到证据目录下 `tmp-tree`；`cmd /c mklink /J` 把临时树 `governance/node_modules` 指向工作区 `governance/node_modules`；从工作区复制 `policy.ts` 与两个测试文件（哈希与工作区一致）；因工作区当前没有 `node-agent/bundles`，从上次复验证据包 `evidence-sec05grant-20261113/head-node-agent-bundles.tar` 只解出 `bundles/` 到临时树 `node-agent/bundles`（上次缺此项曾导致 3 个失败）。说明文件未放入临时树（测试不依赖它）。跑完后先 `cmd /c rmdir` 拆除 junction（工作区 `node_modules` 仍在），临时树保留在证据目录。

偏差（已披露、不影响结论）：完整 HEAD `git archive` 用 Windows `tar` 解压时，若干 `docs/` 下中文路径报 `Invalid empty pathname` 并返回非 0。随后单独 `archive` 并成功解出 `governance` 与 `node-agent`（路径无此问题），测试只依赖这两棵树。未使用 worktree 或 stash，未使用 cmd `>` 重定向；日志用 `UTF8Encoding($false)` 写入。

跑测试前曾发现工作区有另一组 `node --test --test-concurrency=1`（pid 4668，2026-11-13 21:05:45 +08:00 启动，命令行包含本批两个测试及其他未提交测试）以及相应 `initdb`。按规矩等待其在 21:11:14 +08:00 清场后，才在隔离树启动本轮命令。未使用对方日志。常驻的 `node-agent/resident.mjs`（pid 9912）未触碰。

Node 全程为 `C:\Program Files\nodejs\node.exe` v24.19.0。

| 步骤 | 时间（Asia/Shanghai，UTC+8） | 命令要点 | 结果 |
| --- | --- | --- | --- |
| `tsc --noEmit` | 21:11:56–21:11:58，1.5s | `node.exe` 调用临时树 `node_modules/typescript/bin/tsc --noEmit` | exit 0，日志 1 字节（无诊断） |
| 新测试单独跑 | 21:12:05–21:12:25，19.7s | `node.exe --import tsx --test --test-concurrency=1 test/sec-role-grant-single-tenant-auth-disabled.test.mjs` | exit 0，**2/2**（fail 0） |
| 原授予侧测试 | 21:12:25–21:12:43，17.7s | 同上，文件改为 `test/sec-role-grant-single-tenant.test.mjs` | exit 0，**8/8**（fail 0） |
| 串行全量 | 21:12:59–21:17:07，248s | 同上，显式列出临时树内 31 个 `test/*.test.mjs` | exit 0，**300/300**（fail 0） |

全量日志中新测试两例分别在约第 916、917 行标记为通过；原授予侧 8 例亦通过。计数 300 高于前次隔离 229，是因为当前 HEAD `ed88711` 已纳入 GW 第二轮等已提交测试（例如 `gateway-round2*.test.mjs`、`gw02-egress-proxy*.test.mjs`），再加本批两个测试文件；低于 SEC 工作区 357，是因为工作区还有 `skill-manifest*.test.mjs`、`market-listing.test.mjs`、`gw03-*.test.mjs` 等未提交文件。以本轮隔离 300/300 为准。

## 7. 变异结果

只改临时树 `tmp-tree/governance/src/policy.ts`，工作区文件未动。将 `:74-78` 的单租户检查整段注释掉（临时树变异后哈希 `843D92018A1B51BD762A1F92722B7B3EAEB925A410F382C52F8F0CC888916878`；副本见证据 `policy.ts.isolated-mutated`）。然后只跑新测试：

- 用例①变红：`AssertionError`，`actual: 200`，`expected: 403`，消息体为 `{"user_id":"u-multi","role":"tenant-gateway-admin"}`（检查被去掉后授予成功）。
- 用例②仍通过。
- 汇总：tests 2，pass 1，fail 1，exit 1。耗时 21.5s（21:17 段，日志 `mutation-auth-disabled-test.log.txt`）。

随后用证据目录中的 `policy.ts.isolated-pristine` 恢复临时树，哈希回到 `5F46CDA7…8B57`；工作区 `policy.ts` 始终为同一哈希。恢复后再跑新测试 **2/2**，exit 0（`post-restore-auth-disabled-test.log.txt`）。变异证明：用例①确实打在单租户检查上，而不是打在别的开关或认证分支上。

## 8. 待提交文件清单（含哈希）

建议本批在清条件①之后独立提交（不并入 GW / 不写入 TC-SEC-06），至少包含：

| 文件 | SHA256 | 说明 |
| --- | --- | --- |
| `governance/src/policy.ts` | `5F46CDA761568E918DDEB41C6F2C44F5A8DD0C186C7D13BB28354D97C5358B57` | 授予侧校验；清条件①时须再补注释，补完后哈希会变，以补完后再送验的值为准 |
| `governance/test/sec-role-grant-single-tenant.test.mjs` | `9EBE8E7E0B57AA914935E86B9930E79864F6FBA8B63D373F766BDD3D5446FC63` | 前次 8 例，本轮 8/8 |
| `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs` | `08EFC53E0A593CB518D2472EE82C44D37252AFE82782D6E152C619B32E45BD06` | 本轮新增 2 例，2/2 |
| `.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md` | `C1A99EF376C37AD72773902D897D0947CF9FE1F30047CDD1D30F71BA7D39121E` | 独立说明，论据成立；建议并入或被 §14 引用后再提交 |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md` | 当前 `7C544E30…73DF`，补 §14 后哈希将改变 | 19:26 指定的 SEC-05 文档落点，本轮尚未改 |

不要把 `gateway.ts`、`index.ts`、schema / migrations、其他模块未提交文件、`policy.ts.bak-20261113-sec05grant`，或任何 `.pgdata-test-*` 并入本批。

本轮未获得 Manager 与 li 的 commit 授权，QA 未执行 commit 或 push。

## 9. 建议（非本批条件）

- 清条件①时，在 `policy.ts` `:10-20` 或 `:74` 注释中写明 AUTH_DISABLED 口径，并将说明文件并入 `sec-03-reconcile-2026-11-13.md` §14（或在 §14 明确引用该文件）。§14 若同时预留 TC-SEC-06 条目位置，请标明那些条目待该卡写入，以免把未实现口径写成现状。
- 新测试 `after()` 恢复 `AUTH_DISABLED` 时，旧值为 `undefined` 宜 `delete`，避免写成字符串 `"undefined"`。
- 前次建议仍然成立：成功路径 `INSERT` 使用原始 `b.role`（`policy.ts:81`），未做与校验相同的归一化；可随 TC-SEC-06 处理。
- 已知项仍成立：`gateway.rules.write` 无授予入口（`index.ts` 认证钩子不填 `permissions`），按 19:07 已知项，不作为本批缺口。

## 10. 对 SEC 遗留 pgdata 与 Node v16 PATH 的备注

- `governance/.pgdata-test-sec-role-grant-auth-disabled-27340` 仍在，最后写入 2026-11-13 19:29:08 +08:00（Asia/Shanghai），约 41636362 字节。按 li 的要求和本轮规矩，QA **未删除**。本轮隔离树的同名模式数据目录都在证据目录内，且 `persistent: false` + `epg.stop()` 后已无残留。
- 本机 `where.exe node` 仍是：第一位 `C:\Program Files\nodejs\node.exe`（本会话故意放在 PATH 最前），其后为 `D:\Program Files (x86)\Tencent\微信web开发者工具\node.exe`（v16，不支持 `--import`）。SEC 自报第一次误用 v16，与此相符。本轮全部实测命令均使用 v24.19.0。建议各模块在脚本里写死 v24 绝对路径，或开工时先 `node -v`。
- 工作区另有多份历史 `.pgdata-test-auto-dispatch-*` 及其他模块遗留目录，一律未删。

## 11. 证据目录

`.tasks/review/EAAGP-004-v2/qa/evidence-sec05-authdisabled-20261113/` 主要文件：

- `head-archive.tar`、`head-governance-node-agent.tar`
- `policy.ts.isolated-pristine`、`policy.ts.isolated-mutated`
- `tsc-noemit.log.txt` / `.meta.txt`
- `new-auth-disabled-test.log.txt` / `.meta.txt`
- `original-grant-test.log.txt` / `.meta.txt`
- `full-serial.log.txt` / `.meta.txt`（31 文件，300/300）
- `mutation-auth-disabled-test.log.txt` / `.meta.txt`
- `post-restore-auth-disabled-test.log.txt`
- `tmp-tree/`：隔离树（`governance/node_modules` junction 已拆除）
