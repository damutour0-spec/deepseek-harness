# QA 复验报告：TC-GW-P1-01（规则写入鉴权）与 TC-GW-P1-02（租户隔离）

- 卡片：EAAGP-004-v2 / TC-GW-P1-01（Manager 派单，D-16）、TC-GW-P1-02（在 P1-01 之上继续，并入同一次复验）
- 执行：QA 模块，只读独立复验。未改被验代码与备份，未 commit/push，未碰 docker/compose、resident.mjs、skill-studio.ts。
- 时间：2026-11-13 17:32–18:03（Asia/Shanghai）
- 环境：li 的 Windows 电脑，`E:\work\deepseek harness\governance`，Node v24.19.0（`C:\Program Files\nodejs\node.exe`），PowerShell
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-gw-p1-01-20261113/`
- 复验过程中 HEAD 从 `d600471` 变为 `3c1ed6f`（已提交 SEC F1-F3，与 GW 无关）。`governance/src/gateway.ts` 始终未提交。

## 0. 结论

| 项 | 结论 | 一句话 |
|---|---|---|
| **P1-01** | **PASS** | `POST /gateway/rules` 先鉴权再校验/落库；拒绝写 `authz_log`（写失败仍拒绝）；允许先写审计、失败 503 且规则不落库（顺序保证，非同一事务）。15 条测试与变异检查成立。 |
| **P1-02** | **PASS** | mask/check 跨租户在查库前 403；全局限流按租户分桶；GET 列表按可见范围过滤；egress/mcp/version 冒用租户在 DNS 前拒绝并审计；前缀严格解析；角色定名与 alias 等价且不依赖权限点映射；PEP `sessionId`-only 调用仍可用。47 条测试与变异检查成立。 |

实测：`tsc --noEmit` 退出 0；网关 5 个测试文件 **87/87**；独立临时树（当前 HEAD + 仅 GW 未提交文件）`tsc` 0、网关 5 文件 **87/87**；governance 全量首次 **254/255**（失败为已提交的 `sec-resource-revocation` 清理 `.pgdata-test-*` 时 EPERM，判定为与他人并发嵌入式 PG 的环境波动），串行重跑该文件 **15/15**；`node-agent/test/mcp-gateway-guard.test.mjs` **7/7**。

有注记与建议后续卡，不构成本轮 FAIL。见 §6、§7。

## 1. 基线与文件身份

复验开始时（17:32）工作区 `gateway.ts` 为 P1-01 版本（mtime 17:24:01）。17:39:22 该文件被更新为 P1-01+P1-02（本 QA 未改工作区；已保留 17:24 快照）。此后哈希未再变化。P1-01 口径以 `.bak-20261113-gwp1b` 为准，已核对与 17:24 快照逐字节一致。

| 文件 | SHA256 | 说明 |
|---|---|---|
| `governance/src/gateway.ts`（现文件，P1-01+P1-02） | `16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308` | 29505 字节，LF，无 BOM；相对 HEAD +399/−20 |
| `governance/src/gateway.ts.bak-20261113-gwp1b` | `69387A5EF404FF7F917390487BEE632FC723B58E83C0F97BEB1505445B8EDA5C` | P1-01-only，15288 字节；git hash `e4a7602` |
| `governance/src/gateway.ts.bak-20261113-gwp1` | `4D8B2E75F4E3FDC3F89910D5ACBADA39FB2F18FD7AF028FCC6776A9CE756B4BD` | 与 **HEAD blob** 一致（git hash `32bd2a1`），9943 字节 |
| `governance/test/gateway-rules-authz.test.mjs` | `45B24937BAC47D2EDFDB5AD2084BE8B24CEAE2EDA33A5C37290CFB7483612C07` | P1-01，15 条，未提交；mtime 17:23:47，本轮未改 |
| `governance/test/gateway-tenant-isolation.test.mjs` | `9C6E682BA72702FC7A08C9F35B5777C106AC1044537478B19D53ED0348740952` | P1-02，源码 31 处 `test(`，循环展开后 47 条；mtime 17:39:14 |

- 结束时（18:03）重新计算以上哈希，结果不变。
- GW 只改了 `gateway.ts` 并新建上述两个测试；`migrations.mjs` / `migration-v31-*.sql` 的工作区改动不是 GW 的。`gateway.ts` 只依赖已提交的 `fleet-auth.ts`、`gateway-policy.ts`、`dsh-version-policy.ts`，不引用这些迁移。
- `index.ts` 的 `/gateway/*` 不在 `PUBLIC_PREFIXES` 中，生产 `onRequest` 强制认证；该钩子不填写 `auth.permissions`。`index.ts` 相对 HEAD 的 diff 只是已提交的 SEC 注册，不是 GW 改动。

## 2. P1-01：规则写入鉴权（file:line 以现文件为准）

P1-01-only 备份（gwp1b）已在 17:24–17:39 间做过静态审查；现文件保留并收紧了该路径（`parseRuleResource` 替代原先的 `ruleTenantOf`，角色增加正式名与 alias）。

- **顺序**：`POST /gateway/rules`（`:336-377`）先 `decideRuleWrite`（`:165-202`），拒绝立即审计并返回（`:351-355`），然后才 `resource_required` / `GATEWAY_RULE_TENANT_INVALID`，再写允许审计，最后 `INSERT`。未授权先 401/403 而非 400。
- **拒绝审计**：`:351-355` `auditDecision(...).catch(() => {})`，写失败仍返回原拒绝。测试 `gateway-rules-authz.test.mjs:135-141`。
- **允许审计失败 503 且不落库**：`:364-370` 先 `await auditDecision`，失败 503；`INSERT` 在其后。**非同一事务，仅顺序保证**。测试 `:168-175`。
- **跨租户 / 忽略 body.tenantId**：`tenantScope(req, parsed.tenantId)`（`:196`），不读请求体 `tenantId`。测试 `:112-122`（P1-01）及隔离测试中两个角色的跨租户用例。
- **AUTH_DISABLED**：`:168` 为 `true` 时直接 `allowed: true`（开发开关；`index.ts:69` 还会注入 `roles:['admin']`）。P1-01 测试在 `before` 里把该开关设为 `false`，**未覆盖开关为 true 的行为**。与 SEC/AUTO 先前口径一致，记为注记，不降为有条件 PASS。
- **占位权限点**：`gateway.rules.write`（`:91`）在代码里仍可作为 `auth.permissions` 通道（P1-01 测试 `:162-166` 覆盖）。生产钩子不填 `permissions`，与 SEC-03/SEC-05「接入映射前只按角色生效」一致。

变异（证据目录 `tmp-tree-v2-mutation`，不改工作区）：去掉允许路径上 503 fail-closed。结果 14/15，失败用例正是「allowed write fails closed」：`200 !== 503`。日志：`logs/03-mutation-p101-503.txt`。

## 3. P1-02：租户隔离

### 3.1 mask / check 跨租户（查库前 403，无存在性泄露）

- `POST /gateway/mask`（`:382-410`）：先 `ruleVisibilityOf`，再解析，再 `canAccessRule`；拒绝走 `denyWithAudit`（403 `TENANT_ACCESS_DENIED`），**在 `SELECT mask_fields` 之前**。
- `POST /gateway/check`（`:416-466`）同样在查 `rate_limit` 前拒绝。
- 存在与否走同一拒绝分支，不查库。测试 `:206-210` 比较 status 与 `error.code`（`requestId` 不同，故不是逐字节全响应体比较；代码路径一致，无泄露）。
- 变异（`tmp-tree-p102-mutation`）：将 mask 的 `canAccessRule` 改为 `if (false && ...)`。47 条中 45 通过，失败恰好是「跨租户查库前拒绝」（返回 200 且套用了对方租户的 `b_secret` 脱敏）和「存在与否响应一致」。日志：`logs/04-mutation-p102-mask.txt`。

### 3.2 全局限流分桶与 TENANT_SELECTION_REQUIRED

- 全局规则计数键为 `` `${counterTenant}\u0000${resource}` ``（`:457`）。`rateLimitTenantOf`（`:232-244`）对非平台管理员调用 `singleTenant`（`fleet-auth.ts:55-61`）。
- 多租户无默认租户：400 `TENANT_SELECTION_REQUIRED`，**发生在可见性鉴权之后**。错误码与 `fleet-auth.ts:61`、`fleet-auth.test.mjs:27` 同名同语义。测试 `:254-260`、分桶 `:235-246`。

### 3.3 GET /gateway/rules

- `:321-332`：非平台管理员只返回全局 + 本租户前缀规则；无成员资格只见全局；未认证 401 且审计（action `gateway.rules.read`）。平台管理员可见全部（含历史非法名 `Tenant:plant-b:legacy`）。
- 实现是 `SELECT *` 后内存过滤。不向客户端泄露他租户规则，但实现上会把全部行读入进程。记为注记（二期 `tenant_id` 列可下推过滤）。

### 3.4 egress / mcp / version

- 三者都先 `resolveCheckScope`（`:262-293`）。egress 在 `evaluateEgressWithDns` **之前**（`:479-494`）；冒用租户时测试断言 `dnsCalls === 0`。
- 审计：`dataScope` 传入 `JSON.stringify(scope)`；权威 `tenantId` 来自身份；`sessionId`/`resourceId` 只以 `claimedSessionId` / `claimedResourceId` 记录，`sessionVerified: false`。测试对 user/node/service × 三接口共 18 条冒用/匹配/缺省/非法类型用例。
- PEP 形态（只带 `sessionId`、不带 `tenantId`）200，租户由身份推导。测试 `:322-329`。

### 3.5 前缀严格解析与自行绕过用例

`parseRuleResource`（`:105-124`）：小写 `tenant:` 必须在开头；`tenantId` 为 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`；禁止空白/控制字符；资源名不得再含 `tenant:`；大小写变体与嵌套为 invalid，平台管理员也不能建（handler `:358-362` 在审计/INSERT 之前 400）。测试 `:103-129`。

QA 在临时树对 `parseRuleResource` 追加探针（`tmp-tree-head3c1ed6f/governance/prefix-bypass-probe.mjs`）：

| 用例 | 结果 |
|---|---|
| 嵌套、`Tenant:`/`TENANT:`、前后空白、空 id、尾冒号、tab、NBSP、BOM、ZWSP 在 id/前缀、西里尔字母写在 tenantId 内 | **invalid**（符合） |
| URL 编码 `tenant%3A...`、`%74enant:...`、全角冒号、前缀里的西里尔字母同形 | **global**（不能当租户规则写/读，但平台管理员可写成「看起来像租户前缀」的全局名；精确匹配，不构成跨租户越权） |
| 资源名中的零宽空格 `tenant:plant-a:\u200Bx` | **合法租户规则**（同租户下可能造成与 `...:x` 视觉混淆） |

建议后续卡见 §7，不构成本轮 FAIL。

### 3.6 角色定名与权限点映射

- 正式名 `tenant-gateway-admin`，alias `tenant-admin`，`:94` 二者等价。测试对两个角色各跑写本租户 / 跨租户 / 全局 3 条（`:133-156`），以及「无 `auth.permissions` 仅靠角色」`:158-162`。
- `action-registry.json`（EAAGP-003，未随本卡提交到 governance 运行时）已有 `sec.gatewayrules.manage`，alias `["gateway.rules.write"]`。代码与生产钩子在映射接入前只按角色生效，符合 SEC-03/SEC-05 口径。占位权限通道仍保留，见 §2。

### 3.7 PEP / mcp-gateway-guard

`bundles/permission-pep/mcp-gateway-guard.js:62-67` 只 POST `{server, tool, runtimeToolName, sessionId}`，不带 `tenantId`。与 `:547` 注释及测试 `:322-329` 一致。在能解析 `tsx` 的前提下（从 `governance` 目录 `--import tsx --test ../node-agent/test/mcp-gateway-guard.test.mjs`）**7/7**。直接在 `node-agent` 目录跑会因该目录没有 `tsx` 包而失败，属运行方式问题，不是回归。

### 3.8 审计格式兼容性

`auditDecision`（`:48-63`）把 `dataScope` 再包进 `{requestId, reason, dataScope}`。check 类接口现在把 **JSON 字符串** 放进内层 `dataScope`（测试需 `JSON.parse(JSON.parse(args[3]).dataScope)`）。旧口径是把 `sessionId`/`tenantId` 的普通字符串写入内层。

全仓库检索（governance / node-agent / bundles / 脚本 / 文档 / 测试，排除 node_modules、dist、本 QA 证据树）：**没有**生产消费方解析 `gateway.mcp` / `gateway.egress` / `gateway.dsh-version` 的旧内层 `sessionId` 字段。PEP 只看 HTTP `allowed` / `error`，不读 `authz_log`。风险限于外部 SIEM/审计导出若曾把内层当纯字符串会话号使用。记为兼容性注记。

## 4. 实测数字

均在 `AUTH` 相关测试将 `AUTH_DISABLED` 设为 `false`；Node v24.19.0。日志在证据目录 `logs/`。

| 步骤 | 结果 |
|---|---|
| 工作区 `tsc --noEmit` | 退出 0（`logs/01-tsc.txt`） |
| 工作区 5 个网关测试文件 | **87/87**（15+12+7+6+47）（`logs/02-gateway-5files.txt`） |
| P1-01 变异（去掉 503 fail-closed） | 14/15，目标用例红（`200 !== 503`） |
| P1-02 变异（跳过 mask 的 canAccessRule） | 45/47，两条 mask 跨租户用例红 |
| 独立树 `tsc --noEmit`（HEAD `3c1ed6f` + 仅 GW 三个未提交文件） | 退出 0 |
| 独立树 5 个网关文件 | 首次 86/87：`dsh-version-lock` 读取已提交的 `node-agent/*.env.example`（治理仓单独导出时缺文件）。补入这两个 **已提交** 文件后 **87/87**（`logs/07-standalone-gateway5-retry.txt`）。说明 GW 改动不依赖其他未提交源码/迁移。 |
| 工作区全量 `test/*.test.mjs`（28 个文件） | 首次 **254/255 / 退出 1**，约 325s。失败：`sec-resource-revocation.test.mjs` after 钩子 `rmSync` EPERM（`.pgdata-test-sec-revocation-30676-e6b5331c`）。当时工作区另有其他代理的 `--test` / 嵌入式 PG。判定为**环境波动**。串行重跑该文件 **15/15**（`logs/09-sec-revocation-rerun.txt`）。 |
| `mcp-gateway-guard.test.mjs` | **7/7**（`logs/11-mcp-gateway-guard.txt`） |

全量 255 与 GW 自测 242 的差：工作区另有未提交的 `gw02-egress-proxy.test.mjs`（12 条）以及 `automation-dispatch.test.mjs` 的 AUTO-02 增量（约 1 条运行时用例），255 ≈ 242+13。全量包含 AUTO/SEC/MKT/RUN/FLT 等其他未提交或已提交测试，不能单独当作「仅 GW」的 242。

## 5. 提交约束

在 `tmp-tree-head3c1ed6f`（`git cat-file` 导出当前 HEAD 的 `governance/`，再只覆盖 `gateway.ts` 与两个新测试，junction `node_modules`）中，tsc 与网关目标测试可通过。GW **可以**在不含其他未提交改动的情况下单独成立。不要把工作区里的 `migrations.mjs`、`automation/dispatch.ts`、`tasks.ts`、`skill-studio.ts` 等打进同一提交。

## 6. 注记（不降级）

1. `AUTH_DISABLED=true` 时写入与可见性全部放行（`:168`、`:208`）。开发开关，与仓库其余模块一致。
2. 允许路径上审计与 `INSERT` 非同一事务，只靠顺序；审计失败不会落库。
3. 平台管理员（以及 AUTH_DISABLED）遇到非法前缀时，`decideRuleWrite` 先标允许，handler 再 400，可能不写拒绝审计。
4. GET 列表 `SELECT *` 后过滤；mask「响应一致」测试只比 status/code。
5. 同形/全角/百分号编码的「看起来像 tenant:」的名字被当成 **global**；零宽字符可出现在资源名中。不构成跨租户越权。
6. 无 PUT/DELETE rules 端点（范围外）。`GET /gateway/version-policy` 处理函数本身无鉴权，但生产 `onRequest` 已覆盖 `/gateway/*`。
7. 全量首次 flaky 已串行复跑通过。QA 已删除本轮创建且未被占用的 `.pgdata-test-sec-revocation-30676-e6b5331c`；其余 `.pgdata-test-*` 在基线中或由其他并发代理留下，未删。

## 7. 建议后续卡

- **GW-F1**：将视觉同形 / 全角冒号 / 零宽字符 / 百分号形式一律判为 `GATEWAY_RULE_TENANT_INVALID`，而不是 global。
- **GW-F2**（或并入已有二期 OQ）：`gateway_rule.tenant_id` 列，列表过滤下推到 SQL。
- **SEC-03 接线**：权限点映射接入后，用 `sec.gatewayrules.manage`（alias `gateway.rules.write`）替换/收紧占位通道；生产钩子写入 `auth.permissions`。
- **观测兼容**：若有外部审计消费方，文档化 `data_scope` 内层改为 JSON 字符串、`claimedSessionId` 改名一事。

本轮 **不 commit / 不 push**。
