# SEC-05 方案 C 授予侧条件①：文档/注释补齐只读补验报告

- 核验时间：2026-11-13 21:36–21:40 Asia/Shanghai（UTC+8）
- 核验人：QA 模块（只读，不改被验文件，不 commit，不 push）
- 仓库：`E:\work\deepseek harness`
- 机器：DESKTOP-FM5A8SQ（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`）
- 分支：`feat/eaagp001-ontology-skill`
- 上一轮报告：`.tasks/review/EAAGP-004-v2/qa/sec05-grant-auth-disabled-reverify-2026-11-13.md`（SHA256 `54EF377EEAE3C06D73BA796B9EEF5F5EC221271357B562E469961CDC229099DD`，现场复算一致）
- 口径依据：decision-log「19:26 裁定」第 384–389 行（文件 SHA256 `9195CD1D70A33F97CD0349579B9232F3DE216482221953DA85AF8701A4A2782C`，37152 字节，工作区与已入库内容一致）

## 1. 结论

**通过（PASS）。** 上一轮唯一条件已消除。授予侧本批在文档/注释意义上可提交；本核验不自行 commit。

上一轮有条件 PASS 的唯一条件是：按 decision-log 19:26，把「单租户校验在 AUTH_DISABLED 下仍然生效」以及另一条「调用者身份校验跟随 requireTenantAdmin、AUTH_DISABLED 下不做」写入 SEC-05 §14 和 `policy.ts` 代码注释。本轮现场核实：

- `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md` 只在末尾追加第 366–388 行 §14，前缀 365 行与备份/HEAD blob 逐字节相同。
- `governance/src/policy.ts` 只在原注释块末尾、`*/` 之前插入第 20–23 行共 4 行注释，可执行代码 0 行变更。
- §14 与注释均按 19:26 写清两条口径，并引用独立说明 `sec-05-auth-disabled-note-2026-11-13.md`。
- `index.ts` 注入 dev/admin 的现行行号是 `:72`，与 §14 一致。
- 编码全部合规（严格 UTF-8、无 BOM、无 CR、以 LF 结尾、无 U+FFFD）。
- 测试文件与独立说明哈希未变。本轮按 Manager 要求不重跑已通过的隔离测试。

不属于本批、应归 TC-SEC-06 的实现（调用者身份校验在 AUTH_DISABLED 下跳过、禁止自授含 dev、目标用户有效性、审计与事务的代码与对应测试）尚未写入仓库——这是 19:26 第 389 行的既定安排，不作为本次不通过理由。

提交提醒（非剩余条件）：工作区还有 TC-GW-03 已入库后的其他模块未提交改动，以及本批之外的未跟踪文件。若提交本批，只应纳入下列授予侧文件，不要把 `governance/db/migrations.mjs` 或其他模块改动打进去。本核验不执行 commit。

## 2. 范围与声明

- 只做文档/注释落点的只读核对；不重跑上一轮已通过的隔离测试（当时：新测试 2/2，原授予侧 8/8，隔离全量 300/300，变异收红）。
- 不启 Docker，不跑 `tsc`，不跑 `node --test`，不改被验文件，不碰备份，不碰 `node-agent/resident.mjs`、`governance/src/skill-studio.ts`、docker/compose，不删任何 `.pgdata-test-*`，不 stash、不用 worktree，不 `git add`/`reset`，不 commit、不 push。
- 只新建本报告。git 均加 `-c core.autocrlf=false`。为对照 HEAD/`b8fabba` blob，在仓库外临时目录 `C:\Users\刘国良\AppData\Local\Temp\qa-sec05-s14-20261113` 用进程标准输出导出 blob，未在仓库根留下临时文件。

## 3. HEAD 与工作区

现场（不以任务书声称的 HEAD 为准）：

- `git rev-parse HEAD` = `b0455456a8980f761e4d432aec821145207979e8`
- `git log -1`：`b045545 feat(gw): TC-GW-03 代理响应头白名单、跨租户写规则用例、限流共用上限登记`（提交时间 2026-11-13 21:33:22 +0800）
- 任务书声称 HEAD 仍为 `b8fabba8a0c8a78f9b0bfc2d98697d1bf291048b`。该提交仍在当前 HEAD 的直接父提交：`b8fabba docs(decision-log): 补记 19:26 裁定（TC-SEC-06 在 AUTH_DISABLED 下的口径）及 QA 核对报告`（2026-11-13 21:06:44 +0800）。自 `b8fabba` 以来只多了上述 TC-GW-03 一笔。
- 工作区有大量未提交改动（含本批 `policy.ts`、`sec-03-reconcile-2026-11-13.md`，以及范围外文件）。只记录，不 stash、不改。`governance/src/index.ts` 工作区干净，与当前 HEAD 一致。

## 4. 各文件哈希、备份与编码

现场 SHA256 均用 .NET `SHA256` 对 `ReadAllBytes` 绝对路径结果计算，与 Manager 声称一致。

| 文件 | 角色 | SHA256 | 字节 | 编码 |
|---|---|---|---|---|
| `governance/src/policy.ts` | 现文（未提交） | `7945F71BC92B8BD21937CBD1B8A9D3FF1974544EC0A270DFD89DF604C6D88772` | 6985 | 严格 UTF-8，无 BOM，无 CR，以 LF 结尾，U+FFFD=0，130 行 |
| `governance/src/policy.ts.bak-20261113-sec05s14` | 写前备份 | `5F46CDA761568E918DDEB41C6F2C44F5A8DD0C186C7D13BB28354D97C5358B57` | 6343 | 同上，126 行 |
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md` | 现文（未提交） | `26C50979544791A481F9ADFE85F67F41CCFE3ECA7ABC478D3DF2D2ED6B8BC1AA` | 40992 | 同上，388 行 |
| 同路径 `.bak-20261113-sec05s14` | 写前备份 | `7C544E307430B99083C10F47C9BB34CDFC84B188339B841E32D095AABC6E73DF` | 36916 | 同上，365 行 |
| `governance/test/sec-role-grant-single-tenant.test.mjs` | 未改 | `9EBE8E7E0B57AA914935E86B9930E79864F6FBA8B63D373F766BDD3D5446FC63` | 10141 | 无 BOM，无 CR，以 LF 结尾，严格 UTF-8，U+FFFD=0 |
| `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs` | 未改 | `08EFC53E0A593CB518D2472EE82C44D37252AFE82782D6E152C619B32E45BD06` | 6545 | 同上 |
| `.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md` | 未改 | `C1A99EF376C37AD72773902D897D0947CF9FE1F30047CDD1D30F71BA7D39121E` | 7181 | 同上 |

备份与 HEAD blob 关系（policy.ts / reconcile 授予侧改动尚未入库，属预期）：

- `sec-03-reconcile-2026-11-13.md`：当前 HEAD 与 `b8fabba` 的 blob 均为 `a2eba4748ed98271a5faaf8c1569ae363711e0a3`，SHA256 = `7C544E307430B99083C10F47C9BB34CDFC84B188339B841E32D095AABC6E73DF`，与 `.bak-20261113-sec05s14` 完全相同。备份等于 HEAD blob。
- `governance/src/policy.ts`：当前 HEAD 与 `b8fabba` 的 blob 均为 `554539886112ae38ce7b149b89c4b39d165f9ff1`，SHA256 = `8ED62A0B0725723BAE720AD5733B14AA0C982F57B01F06625961201E470B3BA9`（2846 字节），等于更早的 `policy.ts.bak-20261113-sec05grant`，**不等于**本轮写前备份 `5F46CDA7…8B57`。原因：上一轮授予侧可执行改动尚未提交，`.bak-20261113-sec05s14` 是「已有授予侧实现、插入本轮 4 行注释之前」的快照，不是 HEAD 已跟踪版本。这与上一轮记录的改前哈希一致，不是备份损坏。

## 5. 只追加 / 只改注释的逐字节证据

### 5.1 reconcile：只追加 §14

- 备份 36916 字节、365 行；现文 40992 字节、388 行。
- 现文前 36916 字节与备份逐字节相同（`firstDiff=-1`）。
- 追加段：第 366–388 行（23 行），4076 字节，SHA256 `ED9ADCFA9D4ABE3C0730DC9D9641D95745BB7B626E22789C6BC502F4698FBA13`。
- 备份第 365 行仍是 §13.4 18:20 补注，与现文第 365 行相同；第 366 行为空行，第 367 行起为 `## 14. Manager 裁定（2026-11-13 19:26）：方案 C 授予侧在 AUTH_DISABLED 下的口径`。原 1–365 行未改。

### 5.2 policy.ts：只改注释，可执行代码 0 行变更

- 备份 6343 字节、126 行；现文 6985 字节、130 行；净增 642 字节、4 行。
- 首处字节差异在偏移 1576（备份中该偏移前有 19 个 LF，即第 20 行起点）。自偏移 1576 起插入 642 字节后，现文后缀与备份自同一偏移起的后缀逐字节相同（`suffixSame=True`）。
- 行级对照：现文第 1–19 行与备份第 1–19 行完全相同；现文第 24–130 行与备份第 20–126 行完全相同（`tailDiffs=0`）。备份第 20 行与现文第 24 行都是注释结束符 ` */`。
- 插入的恰是第 20–23 行 4 行注释（均以 ` *` 开头，位于原注释块内、`*/` 之前）。插入段 SHA256 `E4E4BB167473CFB48681015D61A11BEAAA386501771B15CD3A4D124BF6F1CDBB`。
- 可执行代码起点 `export const SINGLE_TENANT_GRANT_ROLES` 由备份第 21 行平移到现文第 25 行，内容未变。对现文检索 `AUTH_DISABLED|process\.env|DEPLOYMENT_ENV|NODE_ENV`，只命中第 20–23 行注释，可执行语句 0 处读取这些变量，与 §14 第 374 行自述一致。

## 6. §14 与注释对照 19:26

19:26 原文（decision-log 第 384–389 行）：

> 384｜## 19:26 裁定（Manager，TC-SEC-06 在 AUTH_DISABLED 下的口径）
> 385｜- QA 在核对 19:18–19:23 补记时提示：auth.ts:102 的 requireTenantAdmin 在 AUTH_DISABLED=true 时会直接放行。口径定为两条：
> 386｜  - 调用者身份校验跟 requireTenantAdmin 保持一致，AUTH_DISABLED 下不做。该模式没有真实身份，而且禁止在生产启用。
> 387｜  - 以下校验在 AUTH_DISABLED 下仍然生效：单租户校验（即 19:07 的口径）、禁止自授（包括 dev 身份）、目标用户有效性、审计与事务。
> 388｜- 在 SEC-05 §14 和代码注释中写明上述两条，并各补一条 AUTH_DISABLED=true 的测试。
> 389｜- 授予侧补条件（AUTH_DISABLED 的注释、文档和测试）先单独补完送 QA，该批提交之后再把 TC-SEC-06 写入仓库。

### 6.1 第一条：调用者身份校验跟随 requireTenantAdmin，AUTH_DISABLED 下不做

- §14.2 第 385 行原文：「**调用者身份检查**跟随 `auth.ts:102` 的 `requireTenantAdmin`：`AUTH_DISABLED=true` 时跳过（该函数在 `:102` 直接 `return true`）。该模式没有真实身份，生产环境禁止启用（见 14.1 的 N3）。」
- `policy.ts` 第 22 行原文：「`*   - 调用者身份检查跟随 auth.ts:102 requireTenantAdmin：AUTH_DISABLED 下跳过。该模式没有真实身份，生产环境禁止启用。`」
- 现场核 `governance/src/auth.ts:101-107`：`:102` 确为 `if (process.env.AUTH_DISABLED === 'true') return true;`。判定：与 19:26 第 386 行一致。

### 6.2 第二条：AUTH_DISABLED 下仍然生效的校验

- §14.1 第 371–376 行写明单租户校验不读取 `AUTH_DISABLED`，授予路径无旁路，因此 `AUTH_DISABLED=true` 时仍然生效，并指向 19:07 口径；§14.2 第 386 行原文：「**以下检查在 `AUTH_DISABLED` 下仍然生效**：单租户校验（沿 19:07 口径，见 14.1，当前 policy.ts 已实现）、禁止自授（包括 `index.ts:72` 注入的 `dev` 身份）、目标用户有效性、审计与事务。」
- `policy.ts` 第 21 行原文：「`*   - 本段单租户校验不读取 AUTH_DISABLED，授予路径没有按该开关绕过检查的分支，因此 AUTH_DISABLED=true 时同样生效（本文件已实现）。`」
- `policy.ts` 第 23 行原文：「`*   - 禁止自授（包括 AUTH_DISABLED 注入的 dev 身份，见 index.ts:72）、目标用户有效性、审计与事务在 AUTH_DISABLED 下仍然生效。这三项的代码实现属 TC-SEC-06，不在本文件本期改动范围内。`」
- 授予路径行号现场与 §14 第 375 行一致：`policy.ts:76` 为 `POST /roles/assign`；`:79` 无条件调用 `isSingleTenantGrantRole`；`:80` 调用 `singleTenantGrantDenial`；`:81` 拒绝时返回 403；`:83-85` 才 `INSERT INTO role_assignment`。
- 判定：与 19:26 第 387 行一致。注释把「单租户已在本文件实现」和「其余三项属 TC-SEC-06」分开写清，符合 19:26 第 389 行「本批先补注释/文档/测试，提交后再写 TC-SEC-06」的安排，不是口径冲突。

### 6.3 落点与引用独立说明

- 19:26 第 388 行要求写进 SEC-05 §14 和代码注释：已落到 `sec-03-reconcile-2026-11-13.md:367-388` 与 `policy.ts:20-23`。
- §14 第 378 行原文引用独立说明：`.tasks/review/EAAGP-003/sec-05-auth-disabled-note-2026-11-13.md`（SHA256 `C1A99EF376C37AD72773902D897D0947CF9FE1F30047CDD1D30F71BA7D39121E`），并写明该说明中的 `index.ts:69` 是较早行号、当前以 `index.ts:72` 为准。独立说明本轮未改，现场哈希与之相同。
- `policy.ts:20` 亦写明「Manager 2026-11-13 19:26；SEC-05 §14」。
- AUTH_DISABLED=true 测试已在上一轮核过（`sec-role-grant-single-tenant-auth-disabled.test.mjs`，哈希未变）；本轮不重跑。§14 第 377 行记载 SEC 本机串行全量 357/357，与上一轮 QA 隔离全量 300/300 的数字差是工作区与隔离树的既知差异，不作为本轮条件。

### 6.4 无重大出入

§14 第 369 行写「仓库当前 HEAD 为 `b8fabba`」是补写当时的现场记录。本轮核验时 HEAD 已前进到 `b045545`（只多提交了 TC-GW-03）。该句不是口径错误，不构成剩余条件。

未发现与 19:26 冲突或遗漏需列为条件的项。

## 7. index.ts 行号核对

注入语句全文（工作区现文 / 当前 HEAD `b045545` 第 72 行，二者内容与行号相同）：

```text
if (process.env.AUTH_DISABLED === 'true') { (req as any).auth = { userId: 'dev', roles: ['admin'] }; return; }
```

| 版本 | 文件 SHA256 | 行数 | 注入 dev/admin 行号 | `assertProductionConfig` |
|---|---|---|---|---|
| 工作区现文 | `43CE92D30B30D2B4B6EE17360309F9A81854400B9B5845976671AEF81CEEB700`（8874 字节） | 154 | **`:72`** | import `:51`，调用 `:53` |
| 当前 HEAD `b045545` blob | 与工作区逐字节相同（`git status` 中 `index.ts` 干净） | 154 | **`:72`** | 同上 |
| `b8fabba` blob（任务书声称的旧 HEAD） | `8D7ECE08BD20576AE9F9FC3AA60A21B6F0F9F3D8C0A853A9F9C67820244AB488`（8576 字节） | 151 | **`:69`** | import `:50`，调用 `:52` |

行号从 `:69` 变为 `:72`，是因为 `b045545`（TC-GW-03）在 `assertProductionConfig()` 之后为 `genReqId` / `requestIdHeader` 插入了注释并改了 Fastify 构造（`b8fabba..HEAD` 对该文件为 4 插入 / 1 删除）。独立说明第 14、30、39 行仍写 `index.ts:69`，且其记载的文件哈希 `8D7ECE08…B488` 正是 `b8fabba` 版本；§14 第 378 行已声明「该文件中 `index.ts:69` 是较早核对的行号；当前仓库该注入语句在 `index.ts:72`，以本节为准」。

**判定：** 行号核对以工作区现文和当前 HEAD 为准，二者均为 `:72`，与 §14、`policy.ts:23` 一致。独立说明的 `:69` 对 `b8fabba` 是正确历史行号，已在 §14 更正，不构成缺陷。本核验未改 `index.ts`。

附带核对（非本卡阻断项）：`auth.ts:102`、`production-config.ts:5-7`（`DEPLOYMENT_ENV === 'production'` 时拒绝 `AUTH_DISABLED === 'true'`）、`index.ts:51` / `:53` 均与 §14 第 379、385 行一致。

## 8. 条件已消除

上一轮唯一条件（把 19:26 两条口径写入 SEC-05 §14 和 `policy.ts` 注释）已满足。本轮无新的提交条件。

这批在文档/注释意义上可提交（加上上一轮已通过、本轮未重跑的测试与未改哈希的测试文件、独立说明）。QA 不自行 commit。提交范围仅限授予侧本批，勿带入工作区其他未提交改动。

TC-SEC-06 仍按 19:26 第 389 行：等本批提交之后再写入仓库。这不是本批的剩余条件。

## 9. 建议

- 提交时按文件清单逐项加入，不要 `git add` 整个工作区。`index.ts` 现已随 TC-GW-03 入库，本批不要再改它。
- 独立说明仍保留历史行号 `:69` 是可接受的（§14 已更正）。若日后修订该说明，建议加一句指向 §14 的 `:72`，非必须。
