# TC-GW-03 独立复验报告（含 A–D）

- 日期：2026-11-13（Asia/Shanghai）
- 复验时间：21:13–21:25（Asia/Shanghai）
- 结论：**PASS**（无额外提交条件；下列 9 个文件必须同批提交，见 §11）
- 不 commit、不 push；未改被验文件或备份。

## 1. 结论

隔离复验通过。九个待验文件的 SHA256 与 GW 声称完全一致；已有文件的 `.bak-20261113-gw03` 与 HEAD blob 逐字节相同；全部为严格 UTF-8、无 BOM、无 CR、以 LF 结尾、无 U+FFFD。A–D 在 decision-log 19:21–19:23 均有明文裁定（不是「仅 GW 转述」），实现与测试覆盖与裁定一致。隔离树 tsc 退出码 0；网关相关定向 10 个文件 179/179；governance 串行全量 31 个文件 319/319，失败 0。变异：放宽白名单后新测试 16/20 收红；去掉写规则的 `tenantScope` 校验后，含本卡新增用例在内的 3 条跨租户用例收红。清单外的 `gw02-egress-proxy-log.test.mjs` 仅把 3 处桩 requestId 从 `gw-req-N` 改为 UUID，必须与 `index.ts` / 代理白名单同批提交。所谓「顺带修复」并不是另加 try/catch，而是白名单在写入 CONNECT 响应行和 HTTP `writeHead` 之前生效；HTTP / CONNECT 的回车换行注入用例已覆盖。

TC-GW-02 条件①（D-15 E2/E3 与真实 mTLS 主体）仍未满足：阻断试点放行，不阻断本卡提交。

## 2. 范围与不提交声明

- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`，主机 DESKTOP-FM5A8SQ。
- 只读复验：未修改被验文件、备份、`node-agent/resident.mjs`、`governance/src/skill-studio.ts`、docker/compose；未对工作区 stash / worktree；未删除任何非本执行器创建的 `.pgdata-test-*`。
- 本卡范围仅这 9 个文件。工作区还有其他模块未提交改动，未拷入隔离树。
- `governance/db/migrations.mjs` 工作区相对 HEAD 多 1 行（`migration-v31-skill-manifest.sql`），属本卡范围外，只记录、未改、未拷入隔离树。
- 本报告不构成 commit / push 授权。

## 3. HEAD 与工作区

```
HEAD = b8fabba8a0c8a78f9b0bfc2d98697d1bf291048b
b8fabba 2026-11-13 21:06:44 +0800 docs(decision-log): 补记 19:26 裁定（TC-SEC-06 在 AUTH_DISABLED 下的口径）及 QA 核对报告
```

链路（近端）：`66f9535`（GW 第二轮，19:20:32）→ `ed88711`（decision-log 19:18–19:23，19:27:15）→ `b8fabba`（decision-log 19:26，21:06:44）。现场 HEAD 已不是派单时预期的 `ed88711`，但 9 个 GW 文件的备份仍等于当前 HEAD blob（19:26 提交未改这些文件）。

`git status --short` 中与本卡相关的项即这 7 个已跟踪修改 + 2 个未跟踪新测试。另有 `governance/db/migrations.mjs` 及 SEC / 其他模块的未提交文件，不在本卡范围。

decision-log 现场：`.tasks\review\EAAGP-004-v2\decisions\decision-log-2026-11-13.md`，SHA256 `9195CD1D70A33F97CD0349579B9232F3DE216482221953DA85AF8701A4A2782C`，37152 字节。

## 4. 九文件哈希、备份与编码

编码检查（现文件与已有备份）：严格 UTF-8 解码通过，无 BOM，CR 计数 0，以 LF 结尾，无 U+FFFD。

| 文件 | 现 SHA256 | 字节 | 备份 SHA256（`.bak-20261113-gw03`） | 备份=HEAD blob |
|---|---|---:|---|---|
| `governance/src/index.ts` | `43CE92D30B30D2B4B6EE17360309F9A81854400B9B5845976671AEF81CEEB700` | 8874 | `8D7ECE08BD20576AE9F9FC3AA60A21B6F0F9F3D8C0A853A9F9C67820244AB488`（git blob `1099704b708441e5cd472bc080f3ba4695061883`） | 是 |
| `governance/src/gateway.ts` | `AE7FFE52F03218139F39FB431D76704E30B1499A7E8F70524DFDFB3ADC4D443A` | 36560 | `219F565B0B1EC7143B6F55F0D96D4CB15B5AA72101E5407B00C82360C6D5C8DB`（git blob `23b8d6e7c77c4d452b8063eba4e3ecbe7fc6b8bd`） | 是 |
| `governance/test/gateway-rules-authz.test.mjs` | `166C3FE3B8B81D5D70BF1CAE6BC255120BB5F87C76B143BF71BAF609F872E0C8` | 10822 | `C514A8C43795E7240ECA4E89B6CF047B823B340EDD175DC19444E938AA9309F1`（git blob `d3e6d36df7a8ed2c7913d7cb04f9b6e426cbceab`） | 是 |
| `deploy/egress-proxy/gw-egress-proxy.mjs` | `6FD89B0B1FC4A8AE733BEE9DA3AC3C7746601738AFA9D7D10AA631B09FF6E76F` | 20876 | `C0B4F7EBA2F02297F386D290A7A86C0D4056174CEBF7F0D078D1A7CE31BCDADA`（git blob `8bf781b4f6533811c466cb6ed3df35b564c8d4bf`） | 是 |
| `deploy/egress-proxy/README.md` | `3515AD3B767292F45892F925E6FA9FED5F60C6FF139921116902E422EF153CDE` | 11483 | `F698A91427315F3B4A2E31DD5A387109C2480B0CC97CD18D5332B34032852556`（git blob `a9c2e1efe680a5ab006684ee9eee72b017abcefd`） | 是 |
| `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md` | `4960A89D24F1A5DE12995504F44F60089A4C6D683A6CC53ECDD51B389986AADD` | 18381 | `982B0192673A6304F6735A67EF24739B2D833C5422A2D6EBE7FAAF488AEBCDD4`（git blob `b058c066a1b75d2b8e37b350ac4e15b5b1820f79`） | 是 |
| `governance/test/gw02-egress-proxy-log.test.mjs` | `01CA6A225DFF5FAE0A46DF673B40738DB17690E50A2B2695532FBACE0D653A13` | 21677 | `7CC07908EB4141FFF687791F79F340980D019D2EF77A77344B9C58B61C58EC31`（git blob `761a1a6a1c037375ec793c026daf03cf912d7efa`） | 是 |
| `governance/test/gw03-request-id.test.mjs`（新建） | `99A17938C764D174AFF4132FA9F8F007DAC821B83C1467605E93F65B1DA4C75A` | 9028 | 无备份（预期） | — |
| `governance/test/gw03-egress-proxy-header-whitelist.test.mjs`（新建） | `E38DA340B3E447EC39438D313F4E4481067656DFB40EF96E0C7645F91EC7BD82` | 12357 | 无备份（预期） | — |

`README.md` 备份哈希与 GW 声称的改前值（含 §8.1 的 `F698A914…2556`）一致，且等于 HEAD。`gateway.ts` 备份哈希 `219F565B…C8DB` 与上一轮提交值一致。

文档前缀核对（备份是现文件的严格前缀）：`README.md` 追加 470 字节（尾哈希 `B9A63CD7C70A377535F6CD0D709E7AC9D7C5EF32031D72F1000B4BF3AEC8231A`）；`GW-deploy-notes` 追加 908 字节（尾哈希 `8238477F2B9599403F36F642FA080C56CAEE1FCFED42510B333AA929CB0F1268`）。前文未改。

## 5. decision-log 对 A–D 的引用与判定

原文在 `decision-log-2026-11-13.md` 第 371–377 行（§19:21–19:23）。19:20 第 369 行曾写「由 GW 评估后归入后续卡」，19:21 已取代该措辞，以 19:21–19:23 为准。19:26 只涉及 TC-SEC-06 / AUTH_DISABLED，与本卡无关。

> 372–376：TC-GW-03 范围扩展（QA gw-round2 §13 的建议）：
> - gateway.ts 前缀检查注释改正为实际层数。
> - gateway-rules-authz.test.mjs 新增用例：单租户权限点持有者写其他租户的规则，返回 TENANT_ACCESS_DENIED。
> - gw-egress-proxy.mjs 响应头里的 code 和 requestId 加字符白名单：代理本地生成的 requestId 必须符合白名单；不合规的值不原样回显，要替换或丢弃，并写日志。
> - 以上各项都要有测试。改动的文件先做 -gw03 备份。
>
> 377：限流计数上限由所有租户共用：作为一期已知限制登记到 GW-deploy-notes。按租户分配配额列为二期 OQ，与 Redis 限流一并处理。

另，18:54（第 332 行）原卡范围：网关 requestId 由 Fastify 默认 `req-N` 改为 UUID（或带进程启动标识），只改 `index.ts` 的 `genReqId`，排在 GW 第二轮提交之后。本卡同时覆盖该原范围。

| 项 | 裁定依据 | 判定 |
|---|---|---|
| A 注释更正 | 19:21「gateway.ts 前缀检查注释改正为实际层数」 | 成立。只改注释，代码循环仍是 4 次。 |
| B P1-01 新用例 | 19:21「单租户权限点持有者写其他租户的规则，返回 TENANT_ACCESS_DENIED」 | 成立。只加测试；拒绝路径已在生产代码中。 |
| C 响应头白名单 | 19:21「code 和 requestId 加字符白名单……本地生成的 requestId 必须符合白名单；不合规……替换或丢弃，并写日志」；「都要有测试」 | 成立。规则、替换、日志与过渡期均有文档和测试。 |
| D 限流共用上限 | 19:21「作为一期已知限制登记到 GW-deploy-notes。按租户分配配额列为二期 OQ」 | 成立。§5.8 只追加，口径与裁定一致（一期已知限制 + 二期 OQ 都被允许）。 |

A–D 均有明文裁定，不是「仅 GW 转述」。

## 6. 源码与测试审阅（file:line）

### A / `gateway.ts`（只改注释）

相对备份只有一处注释：第 112 行由「百分号解码（最多 3 层…）」改为「循环 4 次、每次解一层，能拦住最多 4 层编码，5 层及以上不再识别」。实现仍是第 118 行 `for (let i = 0; i < 4; i++)`，与注释一致。无代码变动。4 层行为已在 GW 第二轮测试中覆盖，本卡未再单开测试；与「改正注释」的裁定匹配。

### B / 跨租户 `TENANT_ACCESS_DENIED`

新增用例：`governance/test/gateway-rules-authz.test.mjs` 第 180–187 行。`userId=p2`、权限点 `gateway.rules.write`、`tenantIds=['plant-c']`，写 `tenant:plant-a:x`，经 `assertDeniedWithAudit`（第 61–71 行）断言 403、`TENANT_ACCESS_DENIED`、写 `authz_log`、不插入 `gateway_rule`。

生产路径未在本卡改代码，已存在：

- `decideRuleWrite`（`gateway.ts` 第 207–257 行）：单租户校验通过后，第 251–255 行调用 `tenantScope(req, parsed.tenantId)`；失败则把 `authzFailureOf` 的 code 作为 reason 返回。
- `POST /gateway/rules`（第 422–441 行）：`!decision.allowed` 时先写审计再 `reply.code(decision.status).send({ error: { code: decision.reason, ... } })`，不落库。
- `tenantScope`（`governance/src/fleet-auth.ts` 第 32–52 行，本卡未改）：第 51 行在 SSO 用户不属于目标租户时 `deny('TENANT_ACCESS_DENIED', ...)`。

### C / 白名单

`deploy/egress-proxy/gw-egress-proxy.mjs`：

- 第 53–54 行：`localRequestId` 为 `proxy-${randomUUID()}`。
- 第 64–70 行：`REQUEST_ID_PATTERN = /^(?:(?:proxy-)?UUID|req-[0-9a-z]{1,7})$/`（UUID 小写）；`CODE_PATTERN = /^[A-Z0-9_]{1,64}$/`。
- 第 77–89 行：`sanitizeGatewayValues`——不合规 requestId 换成本地 `proxy-<uuid>`，不合规 code 换成 `GATEWAY_RESPONSE_INVALID`；`replacedFields` 只含 `field/length/sha256` 前 16 位，不含原值。`requestId` 为 null/undefined 时不替换（随后由 `record` 补本地 id）。
- 第 243–253 行：`decide()` 在写响应头之前调用 sanitizer；若有替换，另写一行 `code=GW_EGRESS_GATEWAY_VALUE_REPLACED`、`extra: { replaced: true, replacedFields }`，该行 `allowed: false`，但不改变网关原判定（放行分支仍可放行，见新测试第 253–265 行）。

成功路径的网关 code 为 `EGRESS_ALLOWED`（第 186 行），符合 code 白名单，不会被误替换。

文档：`deploy/egress-proxy/README.md` 第 155 行追加白名单说明（含过渡期 `req-<base36>` ≤7 位、替换码与日志字段）。测试：`gw03-egress-proxy-header-whitelist.test.mjs` 共 20 项——单元白名单（含 `req-1`、`req-zik0zj` 过渡期正例，以及 `gw-req-1`、回车换行、超长、全角等反例，第 98–118 行）、sanitize 不含原值（第 120–134 行）、网关不可用时本地 id 合规（第 136–150 行）、7 类坏 requestId 与 5 类坏 code 在 HTTP/CONNECT 上替换且 `assertNoInjectedHeaders`、双字段一行日志、3 个合规原样透传（UUID / `proxy-<uuid>` / `req-1a`）、放行但 requestId 不合规不改变判定。

过渡期有注释（第 58–59 行）、README 和第 106、234 行测试。

### 原卡范围 / `index.ts` `genReqId`

相对备份只两处：第 7 行增加 `import { randomUUID } from 'node:crypto'`；第 54–56 行 `Fastify({ ..., genReqId: () => randomUUID() })` 及注释（不设 `requestIdHeader`）。无其它改动。

`gw03-request-id.test.mjs` 8 项：从 `index.ts` 抽出 `genReqId` 表达式；UUID 格式与不重复；`egress/check` 与 `/gateway/rules` 的 requestId 与 `authz_log` 一致；跨实例 / 跨子进程不撞号；对照 Fastify 默认两个实例都从 `req-1` 起会撞号；请求头 `request-id` / `x-request-id` 不透传（第 181–188 行）。

## 7. 清单外改动与 Fastify 取证

`governance/test/gw02-egress-proxy-log.test.mjs` 相对备份只改第 265–267 行：3 个「QA 条件③ pinnedIp」用例的桩 `requestId` 由 `gw-req-1/2/3` 改为 UUID。无其它改动。第 286 行断言 `e.requestId === body.requestId`，因此必须改：新白名单把 `gw-req-N` 视为不合规（新测试第 159 行把 `gw-req-1` 列为反例），若不改，日志中的 requestId 会被换成 `proxy-<uuid>`，断言失败。GW 所称「因为 `index.ts` 的 `genReqId` 已改为 `randomUUID()`」是对齐动机之一，直接原因是白名单。这 3 个用例必须与 `index.ts` 和 `gw-egress-proxy.mjs` 同批提交。理由成立，不视为夹带。

Fastify 取证（`governance/node_modules/fastify`，`package.json` 版本 **5.12.7**，与 `governance/package.json` 依赖 `^5.12.7` 一致），不是只听转述：

- 默认 `requestIdHeader` 为 `false`：`lib/config-validator.js` 第 61 行 `data.requestIdHeader = false`；`build/build-validation.js` 第 42 行；schema `default: false`。
- `fastify.js` 第 882–883 行：仅当选项为非空字符串或 `true`（此时头名为 `request-id`）才启用透传；`false` 时 `reqIdGenFactory` 不读请求头（`lib/req-id-gen-factory.js` 第 16–23 行）。
- 默认生成格式确为 base36：`req-id-gen-factory.js` 第 40–42 行 `return \`req-${nextReqId.toString(36)}\``。这与代理过渡期 `req-[0-9a-z]{1,7}` 及注释「Fastify 旧默认格式」一致。行为测试见 `gw03-request-id.test.mjs` 第 181–188 行。

## 8. 顺带修复覆盖情况

相对备份，`gw-egress-proxy.mjs` 只有 4 个 hunk（白名单辅助函数、`record` 的 `extra`、`decide()` 中的 sanitize）。CONNECT / `writeHead` 调用点本身没有另加 try/catch 或单独消毒。GW 所称「修了 CONNECT 的 CRLF 注入，以及 HTTP `writeHead` 抛错可能导致进程崩溃」，实际就是把已消毒的 `result.code` / `result.requestId` 再写入：

- CONNECT 拒绝：第 320 行把这两个字段插进 `HTTP/1.1 …\r\nx-eaagp-egress: ${result.code}\r\nx-request-id: ${result.requestId}\r\n\r\n`。消毒前可注入额外头。
- HTTP 拒绝：第 281 行 `res.writeHead(..., { 'x-eaagp-egress': result.code, 'x-request-id': result.requestId })`。Node 遇到非法头字符会抛 `ERR_INVALID_CHAR`，该 `createServer` 回调没有 catch，可能导致进程崩溃。

新测试用原始 TCP 读响应头，HTTP 与 CONNECT 都覆盖了 requestId/code 中的 `\r\n`（第 152–187、189–218、220–231 行），并 `assertNoInjectedHeaders`、断言响应与日志不含原值。变异 A 去掉白名单后，出现 `unexpected header line "y"`，说明注入路径会被测试抓住。不另开新卡。HTTP 上游 `res.writeHead(up.statusCode, up.headers)`（第 289 行）仍未消毒，是既有行为，不在本卡声称范围内，记入已知项。

## 9. 隔离运行

开测前工作区上仍有 SEC-05 AUTH_DISABLED 补验（隔离树 `evidence-sec05-authdisabled-20261113`，`node --test --test-concurrency=1` 及内嵌 `initdb`）。未杀进程、未抢端口，等到 21:19:41（Asia/Shanghai）清场后再测。Node：`C:\Program Files\nodejs\node.exe` v24.19.0，PATH 最前。

方法：在证据目录 `qa\evidence-gw-tc03-20261113` 用 `git -c core.autocrlf=false archive --format=tar` 导出 HEAD（`b8fabba`），再只拷入上述 9 个 GW 文件；`policy.ts`、`migrations.mjs` 及 SEC 新测试等未提交文件保持 HEAD 版本、未拷入。为 `governance/node_modules` 建 junction（指向工作区）；在临时树新建空目录 `node-agent/bundles`（工作区与 HEAD 均无此目录；此前缺它会导致部分用例失败）。`git archive` 解压时若干中文路径的 `docs/*` 报 `Invalid empty pathname`，`governance` / `deploy` / `node-agent` 等关键路径完整。结束后先 `cmd /c rmdir` 拆除 junction（工作区 `node_modules` 仍在），再删除临时树。复验结束后再次核对 9 个工作区文件哈希，未变。

命令与结果（工作目录均为隔离树 `tmp-tree\governance`）：

1. tsc：`node .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit`。退出码 0，无输出。日志 `tsc-noemit-20261113.log`。
2. 定向（按文件名收口的网关 / gw02 / gw03 集，10 个文件）：
   `node --import tsx --test --test-concurrency=1 test/gw03-request-id.test.mjs test/gw03-egress-proxy-header-whitelist.test.mjs test/gw02-egress-proxy-log.test.mjs test/gw02-egress-proxy.test.mjs test/gateway-rules-authz.test.mjs test/gateway-enforcement.test.mjs test/gateway-policy.test.mjs test/gateway-round2.test.mjs test/gateway-round2-rules-sql.test.mjs test/gateway-tenant-isolation.test.mjs`
   结果：tests 179，pass 179，fail 0，cancelled 0，skipped 0，`duration_ms 25953.6529`，退出码 0。完成约 21:20:42（Asia/Shanghai）。日志 `directed-gw-tests-20261113.log`。
3. 全量：同上，31 个 `test/*.test.mjs`，`--test-concurrency=1`。
   结果：tests 319，pass 319，fail 0，cancelled 0，skipped 0，`duration_ms 196913.1985`，退出码 0。完成约 21:24:23（Asia/Shanghai）。日志 `full-suite-20261113.log`。

说明：隔离树 31 个测试文件 / 319 项，小于 GW 在工作区自称的 36 文件 / 357 项，是因为其他模块未提交测试未进入隔离树，属预期，不因此 FAIL。定向 179 与 GW 自称 185 的差异同样来自收口文件集与工作区额外文件，不以工作区数字为准。

## 10. 变异结果（只改临时树，测完已恢复）

- **A（白名单）**：临时把 `isSafeRequestId` / `isSafeCode` 改为「只要是字符串就通过」。`gw03-egress-proxy-header-whitelist.test.mjs`：20 项中 16 失败、4 通过（3 条合规透传 + 网关不可用本地 id），退出码 1，`duration_ms 3184.3407`。失败包括回车换行注入（出现 `unexpected header line "y"`）及不再替换为 `proxy-<uuid>` / `GATEWAY_RESPONSE_INVALID`。日志 `mutation-a-whitelist-20261113.log`。测完已恢复，哈希仍为 `6FD89B0B…E76F`。
- **B（跨租户拒绝）**：临时去掉 `decideRuleWrite` 里对 `tenantScope(req, parsed.tenantId)` 的调用。`gateway-rules-authz.test.mjs`：17 项中 3 失败、14 通过，退出码 1，`duration_ms 540.647`。失败包括本卡新增用例「permission … cannot write another tenant rule」，以及原有的租户管理员跨租户两条；失败表现为规则被写入（200 + `gateway_rule` 行）。日志 `mutation-b-tenant-access-20261113.log`。测完已恢复，哈希仍为 `AE7FFE52…443A`。
- **C**：CRLF / `writeHead` 防护与白名单是同一处实现，已由变异 A 的注入类用例收红，未再单开一种变异。

工作区 9 个文件在变异期间未被修改。

## 11. 可提交文件清单（必须同批）

下列 9 个文件（完整 SHA256）应作为同一批提交；其中 `index.ts`、`gw-egress-proxy.mjs` 与 `gw02-egress-proxy-log.test.mjs` 不可拆开（见 §7）。不要把 `governance/db/migrations.mjs` 或其他模块未提交改动打进本批。

- `governance/src/index.ts` — `43CE92D30B30D2B4B6EE17360309F9A81854400B9B5845976671AEF81CEEB700`
- `governance/src/gateway.ts` — `AE7FFE52F03218139F39FB431D76704E30B1499A7E8F70524DFDFB3ADC4D443A`
- `governance/test/gateway-rules-authz.test.mjs` — `166C3FE3B8B81D5D70BF1CAE6BC255120BB5F87C76B143BF71BAF609F872E0C8`
- `deploy/egress-proxy/gw-egress-proxy.mjs` — `6FD89B0B1FC4A8AE733BEE9DA3AC3C7746601738AFA9D7D10AA631B09FF6E76F`
- `deploy/egress-proxy/README.md` — `3515AD3B767292F45892F925E6FA9FED5F60C6FF139921116902E422EF153CDE`
- `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md` — `4960A89D24F1A5DE12995504F44F60089A4C6D683A6CC53ECDD51B389986AADD`
- `governance/test/gw02-egress-proxy-log.test.mjs` — `01CA6A225DFF5FAE0A46DF673B40738DB17690E50A2B2695532FBACE0D653A13`
- `governance/test/gw03-request-id.test.mjs` — `99A17938C764D174AFF4132FA9F8F007DAC821B83C1467605E93F65B1DA4C75A`
- `governance/test/gw03-egress-proxy-header-whitelist.test.mjs` — `E38DA340B3E447EC39438D313F4E4481067656DFB40EF96E0C7645F91EC7BD82`

本报告不授权 commit。

## 12. 条件与建议

无阻断或提交条件。非阻断建议：

- 清单外 3 个桩 requestId 的直接原因是白名单拒绝 `gw-req-N`，提交说明里写清这一点更准确（UUID 对齐是次要动机）。
- 过渡期 `req-[0-9a-z]{1,7}` 在 Fastify 默认序号的 base36 表示超过 7 位时会不相容；网关已改 UUID 后只覆盖旧进程，可在全部升级后按注释删除该分支。
- UUID 白名单只接受小写（`[0-9a-f]`）；`randomUUID()` 本身就是小写，测试亦拒绝 `UUID.toUpperCase()`。若未来有其它生产者输出大写 UUID，会被替换。

## 13. 已知项

- **TC-GW-02 条件①**（D-15 的 E2/E3 和真实 mTLS principal）仍未满足，阻断试点放行，等 li 提供 D-15 环境后实测。不阻断本卡提交。decision-log 19:20 第 368 行仍持此口径；本卡未声称已解决。
- 限流计数键上限跨租户共用：已按 19:21 登记为**一期已知限制**，按租户配额为**二期 OQ**（`GW-deploy-notes` §5.8）。
- HTTP 代理把上游响应头原样 `writeHead`（`gw-egress-proxy.mjs` 第 289 行）仍未做字符白名单，属既有行为，本卡未改。
- 工作区 `governance/db/migrations.mjs` 有范围外未提交改动（增加 `migration-v31-skill-manifest.sql`），不要打进本批。
- 隔离解压 `git archive` 时部分中文 `docs/*` 路径失败，不影响本卡文件与测试。

证据目录：`.tasks\review\EAAGP-004-v2\qa\evidence-gw-tc03-20261113\`（差异、tsc/定向/全量/变异日志）。临时树与 junction 已拆除。
