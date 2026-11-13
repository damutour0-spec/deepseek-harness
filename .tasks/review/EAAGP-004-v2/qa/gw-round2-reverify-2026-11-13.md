# QA 复验：GW 第二轮（方案 C、限流清理、前缀加固、GET SQL 过滤、代理全分支日志、GW-02 条件②③④、web-legacy、文档追加）

- 复验人：QA模块（执行者），D-16 只读独立复验；未改被验文件，未 commit。变异只改证据副本。
- 时间：2026-11-13 18:55–19:15（UTC+8）
- 分支：`feat/eaagp001-ontology-skill`。开始时 HEAD = `c15c308`；复验期间 HEAD 前进到 `1e72d8c`（`815621d`、`8552b41`、`728fa8e`、`1e72d8c`：decision-log 补记、RUN-11 的 `web-legacy/src/App.tsx`、`Tasks.tsx`、`governance/README.md` +2 行），均未触及 GW 第二轮文件。web-legacy 已用 `1e72d8c` 的 App.tsx/Tasks.tsx 重新构建（见 §7）。
- 证据：`.tasks/review/EAAGP-004-v2/qa/evidence-gw-r2-20261113/`（`logs/`、`snapshot-1856/`、`snapshot-r2-766A/`、脚本 `run.ps1`、`bytecheck*.cjs`、`mutate.cjs`）。
- 依据：decision-log `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`，最终 SHA256 `7B79073B22977325DADF04D03AC9EA4E6EA92EC128BDEEC410080D41B0B10D59`（`1e72d8c` 已入库）。

## 0. 总结论

**合并结论：PASS，可以提交（清单见 §10）。** 无阻断项。

| 项 | 结论 |
|---|---|
| 1 方案 C（角色路径 + 权限点路径） | PASS |
| 2 限流计数键上限与过期清理 | PASS（附 1 条非阻断建议） |
| 3 前缀加固、400 deny 审计、GET SQL 过滤 | PASS（附说明；授权见 §9，这三项为“仅 GW 转述”，来源是 QA P1-01 不降级备注） |
| 4 代理全分支日志（TC-GW-02-LOG）+ GW-02 条件②③④ | PASS；条件①（D-15 部署层 E2/E3）**继续保留**，不在本轮范围 |
| 5 两个追加文档 + README §8.1 | PASS |
| 6 旧测试是否被改弱 / P1-01 用例反转 | PASS（反转有 18:54、19:07 裁定依据；附 1 条补测建议） |
| 7 web-legacy 两个文件 | PASS（授权见 §9：仅 GW 转述，来源是 QA FE-01 报告建议） |
| 8 测试计数 | tsc 0；网关 9 文件 156/156；guard 7/7；临时树全量串行 290/290；web-legacy tsc + vite build 通过 |
| 9 变异 | 12 组全部应红 |

TC-GW-02 条件① 仍未实测：本轮只到 E0/E1，D-15 真实节点 + 宿主防火墙 + 企业网络（E2/E3）NOT RUN，代理 mTLS principal 未用真实证书测过。decision-log:335 已登记为一期已知限制（等 li 提供 D-15 环境），**不能作为试点放行依据**，但不阻断本轮提交。

## 1. 哈希、备份、编码

每一步先重算 SHA256。gwr2b 补改落盘时间 18:56:36，README §8.1（gwr2c）在 19:08 前后；此后至 19:14 复核均不变。

| 文件 | 最终 SHA256 | 字节 | 备份链（均已核对） |
|---|---|---|---|
| `governance/src/gateway.ts` | `219F565B0B1EC7143B6F55F0D96D4CB15B5AA72101E5407B00C82360C6D5C8DB` | 36483 | `.bak-20261113-gwr2` = `16594F3E…D308`（= HEAD 入库版）；`.bak-20261113-gwr2b` = `766A2CBF…3D49` |
| `governance/test/gateway-rules-authz.test.mjs` | `C514A8C43795E7240ECA4E89B6CF047B823B340EDD175DC19444E938AA9309F1` | 10138 | `.bak-20261113-gwr2b` = `45B24937…2C07`，git blob `1fdb388b` 与 HEAD 一致 |
| `deploy/egress-proxy/gw-egress-proxy.mjs` | `C0B4F7EBA2F02297F386D290A7A86C0D4056174CEBF7F0D078D1A7CE31BCDADA` | 18110 | `.bak-20261113-gwr2` = `0E6DC27C…4FF7`（= 上轮 GW-02 QA 版本）。**此文件从未入库（untracked）** |
| `deploy/egress-proxy/README.md` | `F698A91427315F3B4A2E31DD5A387109C2480B0CC97CD18D5332B34032852556` | 11013 | gwr2 `0A60D29E`（= HEAD）→ gwr2b `E3D88F63` → gwr2c `24B9F3F9` → 现 |
| `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md` | `982B0192673A6304F6735A67EF24739B2D833C5422A2D6EBE7FAAF488AEBCDD4` | 17473 | gwr2 `469F223D` → gwr2b `3915C400` → 现 |
| `web-legacy/vite.config.ts` | `F86682E7157C8086279C82B5EE128368B8ADD61A5A2B3AE6B6D3A71ECD4BDA92` | 1211 | gwr2 `85C3638F` |
| `web-legacy/src/pages/Gateway.tsx` | `B1375C0E5B6D8FA8C222A4E2C6B3A5BF6F7990AC7044E7F2DD70062BC5CF7FBA` | 9146 | gwr2 `9F04DEAC` |
| `governance/test/gateway-round2.test.mjs`（新） | `935B4829326C7B49D660A18D4753EC14B36E99A12FEF3A7264EB0B4B6B0B07A2` | 19394 | — |
| `governance/test/gateway-round2-rules-sql.test.mjs`（新） | `66EEB0C7A3E864DF4E7E061C3F2229EC057FA0CE0078E67BF16D2F66E7A55989` | 7772 | — |
| `governance/test/gw02-egress-proxy-log.test.mjs`（新） | `7CC07908EB4141FFF687791F79F340980D019D2EF77A77344B9C58B61C58EC31` | 21593 | — |
| `governance/test/gw02-egress-proxy.test.mjs`（未改，**未入库**） | `5D4F0AE814E7BF64C643A70B29B49028CC1837CCAA2D1B9F83A29E811F1C848E` | 11156 | 与上轮 GW-02 QA 记录一致（mtime 17:48:04） |

全部 UTF-8 合法、无 BOM、无 CR、LF 结尾（`logs/00-bytecheck.txt`、`logs/00b-readme-chain.txt`）。GW 自报的 9 个第二轮哈希、gwr2b 4 个新哈希、README gwr2c 哈希全部与实测一致。`governance/src/index.ts` 未改（`git status` 干净），与 GW 自述一致。`governance/src/policy.ts` 有 SEC 的未提交改动，按 Manager 说明不属于本轮，临时树使用 HEAD 版。

## 2. 方案 C —— PASS

代码：`governance/src/gateway.ts:207-258`（`decideRuleWrite`）。

- 平台管理员先放行（`:223-225`），不受方案 C 限制。
- `:226-230`：既无租户网关管理角色、也无 `gateway.rules.write` 权限点 → 403 `AUTHZ_DENIED`。
- `:231-244`：到这里必然是角色持有者或权限点持有者；`tenantIds` 过滤非空字符串后用 `Set` 去重，数量 `!== 1`（含 0 个、2 个）→ 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`。这一步在前缀解析、`defaultTenantId`、`tenantScope` 之前，所以不会因 `defaultTenantId` 或规则前缀放宽。
- 拒绝统一经路由层 `denyWithAudit` 写 `authz_log`（allowed=false），测试断言了恰好 1 行审计与 `reason`。
- 单租户管理员没有被误伤：`gateway-round2.test.mjs:120-126`（`['plant-a','plant-a']` 去重后 200，`reason=TENANT_ADMIN`，落库 1 次），`gateway-rules-authz.test.mjs:158`（角色）、`:173`（权限点）正例通过。
- 普通多租户成员 `/gateway/check` 口径不变：`gateway-round2.test.mjs:145-152`（无 tenantId → 400 `TENANT_SELECTION_REQUIRED`；带 `tenantId:'10'` → 200）。
- 与裁定的对应：decision-log:294（17:37，方案 C：租户管理员单租户，授予/使用 fail-closed）、:297（18:03，授权 GW 在 P1-02 QA 后于 gateway.ts 实现方案 C 使用侧拒绝）、:314（18:14，与 TC-GW-02-LOG、限流清理、73/91 行注释同一轮）、:330（18:54，扩到 `gateway.rules.write` 权限点路径）、:342（19:07，0 租户权限点持有者返回码改为 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`）。**GW 实现的就是这几条裁定的内容**，范围只在规则写入路径，与 :330“写规则时”一致。

## 3. 限流 —— PASS（附建议）

代码：`gateway.ts:351-362`（`resolveRateLimitMaxKeys`，默认 10000）、`:507-515`（计数表、`sweepExpired`）、`:556-573`。

- 新键在 `counters.size >= rateLimitMaxKeys` 时 503 `GATEWAY_RATELIMIT_CAPACITY`，经 `denyWithAudit` 写审计；已有键（`counters.has(key)`）继续计数。
- 每个新分钟窗口清理一次过期键（`entry.window < window`）。
- 非法环境变量回退默认值：实测 `'0'`、`'-5'`、`'abc'`、`'1e3'`、超大数 → 10000，各告警 1 次；`' 50 '` → 50；option 为 0 时回落到环境变量（`logs/05-probe-prefix.txt` 末行）。
- 审计写失败时仍拒绝：`gateway-round2.test.mjs:230`。
- 授权：decision-log:306（18:12 (i)）。
- **建议（非阻断）**：容量是全进程共享的。任一已认证用户在一分钟内用 1 万个不同的 resource 调 `/gateway/check`（未登记的 resource 也会建键，`limit` 默认 60），就能让其他租户这一分钟内的新键全部 503。这符合 :306 要求的 fail-closed，但有跨租户可用性影响。建议二期换 Redis 时按租户分配配额，现在先在部署说明里登记。

## 4. 前缀加固、400 deny 审计、GET SQL 过滤 —— PASS（附说明）

- `gateway.ts:108-136`：`\p{Cf}` 一律拒绝；`containsReservedTenantMarker` 先 NFKC，再百分号解码，再 NFKC 和小写，嵌套名同样检查（`:164`）。
- 实测（`logs/05-probe-prefix.txt`）：零宽空格（名称内、前缀内）、BOM、RLO、全角 `ｔｅｎａｎｔ：`、全角冒号、小型冒号 `﹕`、1–4 层百分号编码、大写 `TENANT:`、全局名中段 `Tenant:`、嵌套 `%74enant%3A`、嵌套全角都是 invalid；合法全局名、`tenant:1:erp`、`tenant:1_:x`、非法百分号序列 `a%zz%41b` 不受影响。
- **说明 1**：同形异体字（西里尔 `е`、`ː`）仍判为 global。decision-log:336 已登记为一期已知限制，二期随 `gateway_rule.tenant_id` 列根治。
- **说明 2**：5 层百分号编码判为 global。代码注释写“最多 3 层”，实测能拦到 4 层，注释与行为不一致。目前没有组件会对规则名多次解码，风险低，建议顺手把注释改成“4 层”。
- 400 deny 审计：`gateway.ts:443-455`。平台管理员缺 resource、非法或伪装前缀时都写 `allowed=false` 审计（`.catch` 吞掉审计异常，但仍返回 400 拒绝，不放行）。上轮的不降级备注“platform-admin 非法前缀 400 可能跳过 deny 审计”已解决。
- GET SQL 过滤：`gateway.ts:399-418`。非平台管理员只取两类行：`strpos(lower(resource),'tenant:')=0`，以及 `left(resource, char_length(prefix)) = prefix`（逐字等值，不用 LIKE，所以 `_` 和 `%` 不需要转义）。前缀先经 `TENANT_ID_PATTERN` 过滤，再参数化。之后 JS 层 `parseRuleResource` 和 `canAccessRule` 复核。真实 PG 测试（`gateway-round2-rules-sql.test.mjs:118-152`）覆盖 1/10/11/1_/1.0/2、节点证书主体、无租户用户、平台管理员。上轮备注“GET 先 SELECT * 再过滤”已解决。
- 写、读、计数隔离：`gateway-round2.test.mjs:309-350`（1、10、1_）。

## 5. 代理全分支日志 + GW-02 条件②③④ —— PASS（条件①保留）

代码：`deploy/egress-proxy/gw-egress-proxy.mjs`（完整审阅 329 行；相对 gwr2 +172/−41）。

- 统一字段：`record()` `:189-204` 固定 9 个字段 `ts/kind/host/port/allowed/code/tenant/principal/requestId`，缺失填 null；`requestId` 缺失时本地生成 `proxy-<uuid>`（`:54`）。HTTP 的 400 非绝对 URL、403 端口、网关拒绝、503、502 上游失败，以及 CONNECT 的 400 目标非法、403 端口、拒绝、502，都有 `record`（`:225,:229,:212,:248,:260,:267,:286`）。:313 列出的原先不写日志的分支已补齐。
- requestId 关联：网关 `/gateway/egress/check` 的 `requestId` 与写 `authz_log` 用的是同一个值（`gateway.ts:581,615,646`）；代理取 `json.requestId ?? json.error.requestId`（`:147`）。网关 requestId 目前是 Fastify 的 `req-N`，跨重启会重复，已开 TC-GW-03（decision-log:332）。
- 令牌不落日志：`derivePrincipal` 只记 `token:sha256:` 前 16 位（`:112`），变异 M8 证明测试能抓到泄露。
- 条件②：文件头示例改为 `GW_EGRESS_LISTEN_HOST=127.0.0.1`（`:35`），安全边界说明在 `:13-16`。`resolveListen` 默认 127.0.0.1；非回环必须 `GW_EGRESS_ALLOW_NON_LOOPBACK=true`，否则启动即退出 1（`:82-99`、`:311-321`）；允许时写告警。
- 条件③：`decide()` `:209-211` 在 `pinnedIp` 缺失或 `net.isIP===0` 时改为 `GW_EGRESS_PINNED_IP_MISSING`，status 0 → 503，不 dial；测试覆盖缺失、非 IP、主机名三种，HTTP 与 CONNECT 都测了。
- 条件④：`resolveTimeoutMs` `:60-67` 只接受 1–60000 的整数；非数字、0、小数、超范围回落 2000 并告警，未配置时不告警。
- `/gateway/egress/check` 新增 `tenantId`、`tenantSource` 两个字段（`gateway.ts:621-622,635-636,647-648`），原有字段不变。
- 观察（非阻断）：(a) 回环检查只在 CLI 入口生效，`createEgressProxy` 作为库被调用时不检查监听地址，这是有意设计，文档已写明 CLI 用法。(b) `localhost` 被视为回环，依赖 hosts 解析。(c) 网关返回的 `error.code`/`requestId` 原样写进原始响应头。网关可信，风险低；若网关被攻破，可能导致头注入，或让 `writeHead` 抛异常。可以在 TC-GW-03 时顺带做字符白名单。
- **条件①不变**：D-15 部署层 E2/E3 和真实 mTLS principal 仍是 NOT RUN（文件头 `:29-30` 自述，decision-log:335）。

## 6. 文档追加 —— PASS

逐字节前缀比对（`logs/00-bytecheck.txt`、`logs/00b-readme-chain.txt`）：

| 链 | 前缀一致 | 追加字节 |
|---|---|---|
| 代理 README：HEAD/gwr2 `0A60D29E` → gwr2b `E3D88F63` | true | 3519（§7） |
| gwr2b → gwr2c `24B9F3F9` | true | 2098（§8） |
| gwr2c → 现 `F698A914` | true | 444（§8.1） |
| gwr2 → 现（总） | true | 6061 |
| GW-deploy-notes：gwr2 `469F223D` → gwr2b `3915C400` | true | 4415（§5） |
| gwr2b → 现 `982B0192` | true | 2094（§5.7） |
| decision-log：bak-1856 `3FB189A1` → bak-1907 `81DB981B` → 现 `7B79073B` | true / true | 2063 / 1365 |

- `tenantSource` 的 7 个取值与代码逐一对上（`gateway.ts:330-348`）：`auth-disabled-unverified`（:330）、`unauthenticated-unverified`（:333）、`platform-admin-selector`（:336）、`identity`（平台管理员取 `defaultTenantId ?? null`，:337；单租户，:347）、`identity-none`（:344）、`identity-verified`（:346）、`identity-multi`（:348）。“带/不带这两个字段”的说法也与代码一致：200、403 策略拒绝、503 审计失败带（:619-648）；400 `EGRESS_TARGET_REQUIRED`（:582-585）和 `resolveCheckScope` 抛出的 `TENANT_ACCESS_DENIED`/`TENANT_ID_INVALID`（:591-596，经 `denyWithAudit`）不带。
- README §8.1 的依据是 decision-log:341-342（19:07 第 1 条），**不是转述**。
- 小出入（不影响结论）：decision-log:333 写的是“登记在 README §7 和 GW-deploy-notes §5”，实际登记在 README §8、§8.1 和 notes §5.7，都是末尾新增的子节，内容一致。

## 7. web-legacy —— PASS

- `vite.config.ts:12-13`：开发代理新增 `/gateway`、`/auth`。原因是 QA 在 FE-01 报告（`gw-fe01-and-docs-reverify-2026-11-13.md:144`）指出既有问题：本地 `vite dev` 下 `/gateway/*`、`/auth/me`、`/auth/tenants` 不会转发到后端。导航请求（Accept 含 text/html）照旧走 `:21-24` 的 SPA bypass，所以前端路由 `/gateway` 刷新不受影响。`/auth/wecom/login` 链接在 dev 下仍被 bypass 成 SPA，和改动前效果一样，不算回归。
- `Gateway.tsx:19-25,45,206`：租户列表加载失败时，改用 `gatewayApi.ts` 的 `GatewayApiError` 解析，始终显示 code 和 requestId（缺失时写“无”），提示改成红色。只动了租户列表的提示，没有改 CrudPage 或 api.ts，符合 decision-log:307 (ii)。
- 构建在临时树里跑，输出到证据目录，没写仓库的 dist：
  - 基于 `c15c308`：tsc exit 0（`logs/06-web-legacy-tsc.txt`），vite build 63 modules，✓ built（`logs/07-web-legacy-vite-build.txt`）。
  - 叠加 `1e72d8c` 的 App.tsx/Tasks.tsx（RUN-11）后再跑一次：tsc 0、vite build 通过（`logs/06b-*`、`logs/07b-*`），与 RUN-11 不冲突。
- 观察：仓库里的 `web-legacy/dist` mtime 是 18:56:53，不是 QA 构建的，应是别的模块在原地构建过。它被 `.gitignore:8` 忽略，不影响提交。
- 开跑前确认过没有别的 tsc 或 vite 进程。

## 8. 旧测试是否被改弱；P1-01 用例反转 —— PASS（附补测建议）

- 未改的旧测试：`gateway-enforcement`、`gateway-policy`、`gateway-tenant-isolation` 与 HEAD 一致；`gw02-egress-proxy.test.mjs` 与上轮 QA 记录一致（`5D4F0AE8`，12 项）。
- `gateway-rules-authz.test.mjs`（`git diff HEAD`，15 → 16 项）：
  - (a) `:164-171`：多租户权限点持有者写本租户规则，原断言 200，改为断言 403 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，并断言审计 `dataScope=tenant:plant-c`、不落库。依据 decision-log:330（18:54，原文明确要求“改为断言拒绝，测试注释写明依据本裁定”），注释也写明了。**这是有裁定依据的反转，而且拒绝比允许更严，不是改弱。**
  - (b) `:129-135`：`tenantIds: []` 的权限点持有者，返回码由 `TENANT_MEMBERSHIP_REQUIRED` 改为 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，仍断言 403 和审计。依据 decision-log:342（19:07）。断言强度不变，只换了码。
  - (c) `:173-178`：新增单租户权限点持有者的正例，原来“权限点可写本租户”的正向覆盖还在。
- 测试计数：(a) 改断言、(b) 改码、(c) 新增，15 + 1 = 16，与 GW 自述一致。
- **补测建议（非阻断）**：(b) 改码后，“单租户权限点持有者写**别的**租户规则 → `TENANT_ACCESS_DENIED`”这条路径在 authz 测试里没有直接用例。角色路径有（`:112`），代码是同一段 `tenantScope`（`gateway.ts:251-256`）。建议补 1 条。
- 变异 M1（关闭方案 C）让 authz 测试中 (a)(b) 两条和 round2 的 6 条变红，说明这些用例确实在约束新逻辑。

## 9. 授权核对（逐项查 decision-log，SHA256 `7B79073B…0D59`）

| 改动项 | decision-log 依据 | 结论 |
|---|---|---|
| 方案 C（角色路径） | :294（17:37）、:297（18:03 授权 GW 在 P1-02 QA 后于 gateway.ts 实现方案 C 使用侧拒绝）、:314 | 有裁定；实现内容一致 |
| 方案 C 扩到权限点路径、P1-01 用例反转 | :330（18:54） | 有裁定 |
| 0 租户权限点持有者改返回码、README §8.1 | :342（19:07） | 有裁定 |
| 限流计数键上限、过期清理、fail-closed 审计 | :306（18:12 (i)） | 有裁定 |
| 代理全分支日志（9 字段、本地 requestId、分支测试） | :313（TC-GW-02-LOG）、:298 (b) | 有卡 |
| `gateway.ts` 73/91 行注释（SEC-03 已登记） | :314 | 有裁定 |
| `/gateway/egress/check` 新增 `tenantId`/`tenantSource` | :333（18:54） | 有裁定 |
| GW-02 条件②③④ | 上轮 QA 报告的条件（`gw-02-egress-proxy-reverify-2026-11-13.md`），属 TC-GW-02 卡内整改 | QA 条件，无需另裁 |
| 前缀加固（Cf、NFKC、百分号解码） | 无专门裁定或卡；来源是 QA P1-01 报告的不降级备注；:336 只登记了同形异体字为已知限制 | **仅 GW 转述** |
| 平台管理员非法前缀 400 写 deny 审计 | 无专门裁定或卡；来源同上 | **仅 GW 转述** |
| GET SQL 层过滤 | 无专门裁定或卡；来源同上 | **仅 GW 转述** |
| web-legacy `vite.config.ts`、`Gateway.tsx` | :295 开的 TC-GW-FE-01（已于 bec2b40 提交）；本轮属 FE-01 后续，来源是 QA FE-01 报告建议；:307 (ii)、:309 (iv) 约束已遵守 | **仅 GW 转述**（无本轮专门卡） |

三项“仅 GW 转述”都是加固或修补，范围只在已获授权修改的 `gateway.ts` 内，代码与测试都已验过，所以不作为条件。是否需要补记，由 Manager 决定。

## 10. 测试与命令（临时树：`git archive c15c308` + 只覆盖 GW 第二轮 11 个文件；`governance/node_modules`、`web-legacy/node_modules` 用 junction；PG 数据目录在证据树内；node `C:\Program Files\nodejs\node.exe` v24.19.0）

| 命令 | 时间（UTC+8） | 结果 | 日志 |
|---|---|---|---|
| `tsc --noEmit -p tsconfig.json`（governance） | 19:07:34 | exit 0 | `logs/01-tsc.txt` |
| `node --import tsx --test --test-concurrency=1`，9 个文件：gateway-enforcement / gateway-policy / gateway-rules-authz / gateway-tenant-isolation / gateway-round2 / gateway-round2-rules-sql / gw02-egress-proxy / gw02-egress-proxy-log / dsh-version-lock | 19:07:36–19:07:59 | **156/156**，fail 0 | `logs/02-gateway-9files.txt` |
| `node --test test/mcp-gateway-guard.test.mjs`（node-agent） | 19:07:59 | **7/7** | `logs/03-mcp-gateway-guard.txt` |
| 全量 `node --import tsx --test --test-concurrency=1 test/*.test.mjs`（29 个文件） | 19:08:15–19:11:30 | **290/290**，fail 0，exit 0 | `logs/04-full-suite-concurrency-1.txt`（SHA256 `96BF48345C76D82E4A6C65266AE7D036D88F673A0BC04F2D2DC1BA426BF7699B`） |
| web-legacy tsc + vite build（两次，见 §7） | 19:08、19:13 | 通过 | `logs/06*`、`logs/07*` |

- 计数说明：
  - `gateway-round2.test.mjs` 源码里有 22 个 `test(` 调用，其中 4 个在 `for (role of [...2 个角色])` 循环里，实际运行 26 项。GW 说的“22 项”是调用数。
  - GW 自报全量 318/318 是在工作区跑的，包含其他模块未提交的测试，例如 SEC 的 `sec-role-grant-single-tenant.test.mjs`、`market-listing`、`skill-manifest*`。QA 的 290 是 HEAD 已跟踪测试加 GW 第二轮 4 个测试文件（3 个新建 + 未入库的 `gw02-egress-proxy.test.mjs`），口径不同，两者不矛盾。网关 9 文件 156/156 与 GW 自报 156 一致。
- 跑测试前都查过进程：19:02–19:07 等待了别的全量测试（PID 27700）结束；变异前也确认没有其他 node `--test` 进程。

## 11. 变异（只改临时树副本，每组跑完从原件还原并核对哈希，`logs/08-*.txt`、`logs/08-mutations-summary.txt`）

| 编号 | 变异 | 结果 |
|---|---|---|
| M1 | 方案 C 判断改为 `if (false && …)` | 42 项中 9 项失败（round2 方案 C 6 项 + authz (a)(b) 等）——应红 ✓ |
| M1b | 去掉 `new Set` 去重 | 2 项失败（两个角色的去重正例）✓ |
| M2 | 限流容量判断改为 `if (false)` | 3 项失败 ✓ |
| M2b | 关闭过期清理 | 1 项失败 ✓ |
| M3 | 前缀检查退回 `lower.includes('tenant:')` | 3 项失败 ✓ |
| M3b | 关闭 `\p{Cf}` 拒绝 | 2 项失败 ✓ |
| M3c | 删除非法前缀 400 的 deny 审计 | 1 项失败 ✓ |
| M6 | GET SQL 过滤改为 `WHERE true` | 真实 PG 4 项失败 ✓（mock 测试没抓到，说明真实 PG 测试有必要） |
| M4 | 代理回环检查改为 `if (false)` | 3 项失败 ✓ |
| M5 | 关闭 pinnedIp 合法性检查 | 3 项失败 ✓ |
| M7 | timeout 改为直接 `Number(raw)` | 3 项失败 ✓ |
| M8 | principal 改为记录令牌原文 | 18 项失败 ✓ |

## 12. 可提交清单（最终 SHA256）

1. `governance/src/gateway.ts` — `219F565B0B1EC7143B6F55F0D96D4CB15B5AA72101E5407B00C82360C6D5C8DB`
2. `governance/test/gateway-rules-authz.test.mjs` — `C514A8C43795E7240ECA4E89B6CF047B823B340EDD175DC19444E938AA9309F1`
3. `governance/test/gateway-round2.test.mjs`（新） — `935B4829326C7B49D660A18D4753EC14B36E99A12FEF3A7264EB0B4B6B0B07A2`
4. `governance/test/gateway-round2-rules-sql.test.mjs`（新） — `66EEB0C7A3E864DF4E7E061C3F2229EC057FA0CE0078E67BF16D2F66E7A55989`
5. `governance/test/gw02-egress-proxy-log.test.mjs`（新） — `7CC07908EB4141FFF687791F79F340980D019D2EF77A77344B9C58B61C58EC31`
6. `deploy/egress-proxy/gw-egress-proxy.mjs`（**首次入库**） — `C0B4F7EBA2F02297F386D290A7A86C0D4056174CEBF7F0D078D1A7CE31BCDADA`
7. `governance/test/gw02-egress-proxy.test.mjs`（**首次入库**，本轮未改） — `5D4F0AE814E7BF64C643A70B29B49028CC1837CCAA2D1B9F83A29E811F1C848E`
8. `deploy/egress-proxy/README.md` — `F698A91427315F3B4A2E31DD5A387109C2480B0CC97CD18D5332B34032852556`
9. `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md` — `982B0192673A6304F6735A67EF24739B2D833C5422A2D6EBE7FAAF488AEBCDD4`
10. `web-legacy/vite.config.ts` — `F86682E7157C8086279C82B5EE128368B8ADD61A5A2B3AE6B6D3A71ECD4BDA92`
11. `web-legacy/src/pages/Gateway.tsx` — `B1375C0E5B6D8FA8C222A4E2C6B3A5BF6F7990AC7044E7F2DD70062BC5CF7FBA`
12. 本报告和 `qa/evidence-gw-r2-20261113/` 下的 `logs/`、脚本（可选）

第 6、7 项：代理和它的原测试从 TC-GW-02 起一直未入库，`0e18fa5` 和 `bec2b40` 都没带上。第 5 项测试依赖第 6 项，必须一起提交。

不在本轮：`governance/src/policy.ts`（SEC 独立一批）、所有 `.bak-*` 备份、`governance/README.md`（RUN 的改动已在 `815621d` 入库）、`web-legacy/dist`（已被 gitignore）。

## 13. 条件与建议

- 提交条件：无。
- 保留（不阻断提交，但阻断试点放行）：TC-GW-02 条件①，D-15 部署层 E2/E3 和真实 mTLS principal 未实测。
- 建议（非阻断）：
  1. 限流容量按租户分配配额，或先在部署说明里登记跨租户可用性影响（§3）。
  2. `containsReservedTenantMarker` 注释“最多 3 层”改为与实际一致的“4 层”（§4）。
  3. 补 1 条单租户权限点持有者跨租户写规则 → `TENANT_ACCESS_DENIED` 的用例（§8）。
  4. 网关返回的 `code`/`requestId` 写进代理原始响应头前做字符白名单，可并入 TC-GW-03（§5）。

## 14. 执行备注（如实记录）

- 为把 `1e72d8c` 的 `App.tsx`、`Tasks.tsx`、`governance/README.md` 放进临时树，用了一次 `cmd /c "git cat-file blob … > 文件"`。这是二进制原样写入临时树，不是写日志；写入后用 `git hash-object` 核对，与 `git rev-parse 1e72d8c:<path>` 的 blob 完全一致。日志都用 UTF-8 无 BOM 的 `WriteAllText` 写，没有用 PowerShell 的 `>`。
- 临时树已先 `cmd /c rmdir` 两个 junction（确认仓库里的 `governance/node_modules/tsx`、`web-legacy/node_modules/vite` 仍在），再删除。`evidence-gw-r2-20261113/tree-r2/web-legacy` 剩一个空目录被进程占用，无 junction、无文件，可随后删除。
- 没有删除任何不是 QA 自己建的 `.pgdata-test-*`。没有碰 `node-agent/resident.mjs`、`governance/src/skill-studio.ts`、docker/compose，也没有启动栈。