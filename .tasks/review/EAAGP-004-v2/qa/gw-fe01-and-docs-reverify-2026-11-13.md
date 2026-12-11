# QA 复验报告：TC-GW-FE-01 与 GW 文档追加 / 新建文件

- 卡片：EAAGP-004-v2 / TC-GW-FE-01，以及 GW 所称「Manager 授权」的文档追加与新建部署说明（D-16 只读独立复验）
- 执行：QA 模块。未改被验代码与备份，未 commit / stage / push，未用 worktree / stash，未碰 `docker/compose`、`node-agent/resident.mjs`、`governance/src/skill-studio.ts`。未删除非 QA 创建的 `.pgdata-test-*`。
- 时间：2026-11-13 18:13–18:21（Asia/Shanghai）
- 环境：li 的 Windows 电脑，`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`，Node v24.19.0（`C:\Program Files\nodejs\node.exe`，PATH 首位），PowerShell；`chcp 65001`；git 一律 `-c core.autocrlf=false`
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-gw-fe01-20261113/`
- 本轮按任务约束**未跑 embedded-PG 测试**（当时已有其他 `node --import tsx --test --test-reporter=tap test/*.test.mjs` 及其子进程在跑 governance 全量）。web-legacy 的 `tsc` / `vite build` 与前端纯函数脚本不涉及嵌入式 PG。

复验开始时 HEAD 为 `390e113d315cb63a751977a0bd8fd67e859df064`（`fix(run): TC-RUN-09b legacy /tasks/:id/resume returns 409 PAUSE_NOT_SUPPORTED`），其父提交为 `3c1ed6f`。本轮结论不依赖该 RUN 提交。

GW 称「本轮追加经 Manager 授权」「一期单实例依据 Manager 裁定」——本文一律记为**仅 GW 转述**，未在 `decision-log` 中独立核对该授权记录。

## 0. 结论

| 项 | 结论 | 一句话 |
|---|---|---|
| **1) TC-GW-FE-01** | **PASS** | 前端校验与后端 `parseRuleResource` / 角色名 / 错误码一致；前端是体验层，后端仍强制。`tsc --noEmit` 与 `vite build` 在 HEAD 基线与叠加改动的临时树上均为退出码 0。自写脚本 23/23 PASS，3 项变异均被杀死。`CrudPage.tsx` / `api.ts` / `AuthContext.tsx` 相对 HEAD 字节级未改。 |
| **2) 只追加文档** | **PASS** | 四个文件相对各自 `.bak-20261113-gw02b` 前缀字节完全一致，只在末尾追加；UTF-8 无 BOM、纯 LF。追加内容与 `gw-egress-proxy.mjs` / 既有并发测试观察一致。所谓「Manager 授权」仅 GW 转述。 |
| **3) 新建部署说明与冒烟 txt** | **PASS** | `GW-deploy-notes-2026-11-13.md` 对计数、环境变量、fail-closed、角色与 `tenant:` 约定的描述与当前工作区实现及 `deploy/docker-compose.yml`（单服务、无 replicas、未纳入代理；只读未启动）一致。`.txt` 与同名 `.log` 逐字节相同；`.txt` 不被 gitignore，`.log` 被 `*.log` 忽略。 |

有注记，不构成本轮 FAIL / 有条件 PASS，见 §6。

## 1. 基线与文件身份

GW 称「`gateway.ts` 本轮未动，SHA256 前缀 `16594F3EAE49`」：**工作区文件哈希前缀核实成立**。该文件相对 HEAD 仍有未提交大 diff（+399/−20，P1-01/P1-02 既有工作区改动），与 HEAD blob 不同；本轮 FE-01 / 文档送验清单不含对 `gateway.ts` 的新 diff。

| 文件 | 状态 | 大小 | SHA256 | 说明 |
|---|---|---:|---|---|
| `governance/src/gateway.ts`（工作区） | 相对 HEAD 已脏（既有未提交） | 29505 | `16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308` | 前缀与 GW 所称 `16594F3EAE49` 一致；UTF-8 无 BOM，662 LF，无 CR |
| `governance/src/gateway.ts`（HEAD `390e113`） | 已跟踪 | 9943 | `4D8B2E75F4E3FDC3F89910D5ACBADA39FB2F18FD7AF028FCC6776A9CE756B4BD` | 与工作区不同 |
| `web-legacy/src/pages/Gateway.tsx`（工作区） | M | 8680 | `9F04DEAC669A4684A62EF9578CEE786CC9086871DE297887A77911F554F162E6` | 相对 HEAD +152/−22 |
| `web-legacy/src/pages/Gateway.tsx.bak-20261113-gwfe01` | 新建备份 | 2896 | `A16847BD1D817A042EF7F969B74D5FD09E17BE6E08B9D855E89BA8AF34552520` | **与 HEAD blob 逐字节相同** |
| `web-legacy/src/gatewayApi.ts` | 新建 | 8511 | `9FAC350DA21293D7F4110CAFC0AC30600612FEBC1AC35C2C45A80FD7A9131DD5` | 纯函数与错误解析 |
| `web-legacy/src/components/CrudPage.tsx` | 未改 | 6198 | `74D2326EC2748686A1E7BD6A32DC125233FAF9940965C6156730BAABB9FAE10B` | `git diff` 空；与 HEAD 相同 |
| `web-legacy/src/api.ts` | 未改 | 927 | `93EF30C9DD911ABB7ADBC2D1A10B3D986BA9C77510A07871EA3CF1AC17C4A8CC` | 同上 |
| `web-legacy/src/AuthContext.tsx` | 未改 | 1208 | `1530D89E918D29CA5883982B584D162F8D0E9755F2DADA6AC5F3FF1D73A1A540` | 同上；`isAdmin = roles.includes('admin')` |

证据：`evidence-gw-fe01-20261113/01-byte-checks.txt`、`Gateway.tsx.diff-vs-HEAD.patch`。

## 2. TC-GW-FE-01：逐条对照

### 2.1 结构变化

- 改前（备份 = HEAD，`Gateway.tsx.bak-20261113-gwfe01`）：页面把创建字段交给 `CrudPage` 的 `fields` / `createEndpoint` / `buildBody`。`CrudPage.tsx:97` 仅在 `isAdmin && fields.length > 0 && createEndpoint` 时显示创建表单，租户管理员看不到。
- 改后（`Gateway.tsx:114-157`）：`CrudPage` 只承担列表（`listUrl="/gateway/rules"`），**不再传** `fields` / `createEndpoint`；创建表单改在 `extra` 内自建。`canWriteRules`（`:16-21`）= `isAdmin || roles` 含 `tenant-gateway-admin` 或 `tenant-admin`。
- `web-legacy/src/components/CrudPage.tsx`、`api.ts`、`AuthContext.tsx` 相对 HEAD `git diff` 为 0 字节，与 GW 声称一致。

### 2.2 资源名校验：前端与后端一致，前端只是体验层

前端 `gatewayApi.ts:125-143` `checkRuleResource` 与后端 `gateway.ts:105-124` `parseRuleResource` 判定规则对齐（前缀必须小写 `tenant:`、禁止全局名内嵌 `tenant:`、`tenantId` 模式 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`、禁止空 name、禁止嵌套 `tenant:`、禁止空白/控制字符）。提示文案中英不同，**拒绝/接受的 kind 与 tenantId 一致**。

自写脚本语料 16 条（含 `Tenant:x:y`、`tenant::y`、`tenant:a:tenant:b:x`、`TENANT:acme:x`、合法租户规则与全局名）全部 kind/tenantId 一致（T01）。

创建提交（`Gateway.tsx:89-93`）与限流检查（`:67-70`）在前端失败时 `toast` 后 return，不发请求；后端 `POST /gateway/rules` 在 `decideRuleWrite`（`:165-201`）及随后 `parseRuleResource`（`:358-362`）仍会给出 `400 GATEWAY_RULE_TENANT_INVALID` 或权限错误。前端拦截不能替代后端。

### 2.3 复验点与证据

| 复验点 | 结论 | file:line 与说明 |
|---|---|---|
| 多租户无默认租户、不选则被前端拦住 | 成立 | `Gateway.tsx:40-44,71-73,181`：`tenantSelectionRequired = showTenantSelect && !defaultTenant`，未选则 toast「你属于多个租户且没有默认租户，请先选择租户」。后端 `fleet-auth.ts:55-61` `singleTenant` 在多租户且无默认、未带 `tenantId` 时 `400 TENANT_SELECTION_REQUIRED`。 |
| 选了则请求带 `tenantId` | 成立 | `Gateway.tsx:75-76`：`if (showTenantSelect && checkTenant) body.tenantId = checkTenant`。后端 `rateLimitTenantOf` / `singleTenant` 把请求体 `tenantId` 当选择器，且必须属于认证上下文（`gateway.ts:228-243`，`fleet-auth.ts:51`）。 |
| 单租户 / 有默认租户不传 `tenantId` | 成立 | 单租户：`tenants.length > 1` 为假，不显示选择框，body 无 `tenantId`。多租户有默认：显示选择框，但默认 `<option value="">`，未改选时不写 `tenantId`（T06）；后端走 `defaultTenantId`（`fleet-auth.ts:59-60`，`gateway.ts:240`）。 |
| `tenant:` 前缀规则不显示租户选择框 | 成立 | `Gateway.tsx:42-43,177,194-196`：`showTenantSelect = multiTenant && !checkIsTenantRule`。后端对租户规则直接用前缀中的 `tenantId` 计数（`gateway.ts:441-442`），不读 body `tenantId`。 |
| `Tenant:x:y`、`tenant::y`、`tenant:a:tenant:b:x` 被前端拦住 | 成立 | 分别：前缀非小写、`idx<=0`、name 含嵌套 `tenant:`（T02）。后端同一套规则（`gateway.ts:114-122`）。 |
| 租户管理员写全局规则时 403 `GATEWAY_RULES_PLATFORM_SCOPE` 可读提示 | 成立 | 前端提交前只给红字提示、**不硬拦截提交**（`Gateway.tsx:149-151`），符合「前端只做提示，以后端为准」。后端 `decideRuleWrite` 对非平台管理员写全局规则返回 403 `GATEWAY_RULES_PLATFORM_SCOPE`（`gateway.ts:192-193`）。`CODE_HINTS`（`gatewayApi.ts:27`）给出「全局规则只有平台管理员可写；租户管理员请用 tenant:<租户>:<资源>」，`formatGatewayError` 同时带 `code=` 与 `requestId=`（T09）。 |
| 两个角色名都能看到创建表单 | 成立 | 前端 `TENANT_GATEWAY_ADMIN_ROLES = ['tenant-gateway-admin', 'tenant-admin']`（`Gateway.tsx:16-21`）。后端 `GATEWAY_TENANT_ADMIN_ROLES` 同值（`gateway.ts:93-94`）。`AuthContext.tsx:38` 的 `isAdmin` 与后端平台角色 `admin`（`gateway.ts:92,159-163`）一致。 |
| 新旧错误体都可读，并显示 code 与 requestId | 成立 | `parseGatewayErrorBody`（`gatewayApi.ts:55-81`）支持 `{error:{code,message,requestId}}`、`{error:'resource_required'}`、`{code,message}`、纯文本；`describeError`（`:84-90`）兼容 `api.ts` 的 `"<status> <body>"`。T10 全过。后端拒绝体为 `{ error: { code, message, requestId } }`（`gateway.ts:311-313,353-355`）；旧体 `resource_required` 仍出现在 `:357`。 |
| 401 先提示约 1.5 秒再跳登录 | 成立（新请求路径） | `gatewayRequest`（`gatewayApi.ts:107-111`）：先 `clearToken()`，`setTimeout(..., 1500)` 后 `window.location.href = '/login'`，同时 throw 可读错误（T11a–d）。`api.ts:8-11` 仍是立即跳转；列表加载仍走 `CrudPage` → `get` → `api.ts`。见 §6 注记。 |
| 创建成功后列表刷新 | 成立 | `Gateway.tsx:31,105,115-116`：成功后 `setListKey((k) => k + 1)`，`CrudPage key={listKey}` 重挂载；`CrudPage.tsx:53` `useAsync(() => get(listUrl))` 在挂载时重新拉列表。 |

### 2.4 自写脚本与变异

证据目录脚本 `fe-logic/fe-logic.test.mjs` 用 `tsx` **直接 import** 工作区 `gatewayApi.ts` 纯函数，并 import `governance/src/gateway.ts` 的 `parseRuleResource` 做对照；浏览器全局（`localStorage` / `window` / `fetch` / `setTimeout`）在 Node 中模拟。

- 结果：**23/23 PASS**（覆盖上表 12 个复验点，部分拆成子断言）。日志：`02-fe-logic-run.txt`，`SUMMARY {"passed":23,"failed":0,"total":23}`。
- 变异（证据目录副本，不改仓库源文件），3/3 被杀死（`03-mutation-run.txt`）：
  1. 去掉小写前缀检查后，`Tenant:x:y` 被接受为 `kind=tenant, tenantId=x`；
  2. 去掉 `requestId` 解析后，提示不再含 `requestId=`；
  3. 去掉 `CODE_HINTS.GATEWAY_RULES_PLATFORM_SCOPE` 后，不再出现「全局规则只有平台管理员可写」。

### 2.5 web-legacy 类型检查与构建

在证据目录用 `git archive HEAD -- web-legacy` 导出两棵临时树，`cmd /c mklink /J` 将 `web-legacy/node_modules` 联到仓库既有目录（未改仓库 `node_modules`）。工作区树叠加 `Gateway.tsx` 与新建 `gatewayApi.ts`。`vite build --outDir` 指向证据目录，**未写入仓库 `web-legacy/dist`**（复验结束时该目录不存在）。

| 树 | `tsc --noEmit` | `vite build` |
|---|---|---|
| HEAD 基线（无 FE-01 改动） | 退出 0 | 退出 0；62 modules；`index-*.js` 199.48 kB |
| 叠加 FE-01 改动 | 退出 0 | 退出 0；63 modules（多了 `gatewayApi.ts`）；`index-*.js` 205.54 kB |

结束后已 `cmd /c rmdir` 拆除两个 junction，确认仓库 `web-legacy/node_modules` 仍在（44 项，`typescript/bin/tsc` 存在），再删除临时树。日志：`04-tsc-*.txt`、`04-vite-*.txt`、`04-build-summary.json`。

## 3. 只追加核对（相对 `.bak-20261113-gw02b`）

四个文件均为 UTF-8 无 BOM、纯 LF、以 LF 结尾；**备份前缀字节与当前文件完全一致，只在末尾追加**。其中已跟踪的三个备份还与当时 HEAD blob 逐字节相同。

| 文件 | 备份大小 / SHA256 | 当前大小 / SHA256 | 追加字节 | 前缀一致 |
|---|---|---|---:|---|
| `deploy/egress-proxy/README.md` | 3017 / `5B7748FF…0FA162AD` | 4952 / `0A60D29E…F7E22AB3` | 1935 | 是 |
| `governance/README.md` | 5432 / `19B301F5…B57C6764` | 6930 / `9D96497D…D12F417D` | 1498 | 是 |
| `.tasks/review/EAAGP-004-v2/gw/TC-GW-02-evidence.md` | 7315 / `C2C7FCAA…20E31084` | 11051 / `F8ECD77A…2AD7C7F0` | 3736 | 是 |
| `.tasks/review/EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md` | 20456 / `5CA40D25…CA86BF56`（文件本身未跟踪，备份为送验原稿） | 20775 / `FB9E1324…35F709E9` | 319 | 是 |

追加内容与实现对照（后缀全文见证据 `append-suffix__*`）：

- `deploy/egress-proxy/README.md` §6：先 `POST /gateway/egress/check`、只连 `pinnedIp`、端口 CONNECT 443 / HTTP 80、不转发客户端 `tenantId`、`x-eaagp-session-id` 转给网关后剥离、fail-closed 映射（400/403→403，401/5xx/超时/不可达/缺 pinnedIp/审计失败→503）——与 `gw-egress-proxy.mjs:33-73,93-103,119-128,155-162,175-197` 一致。默认监听 `127.0.0.1:3128`、超时 2000ms、证书/私钥必须成对，亦一致。
- `governance/README.md` 新增「全量必须加 `--test-concurrency=1`」，原因写明默认并发下多个 `embedded-postgres` 同时 `initdb` 会卡死。本轮未重跑全量；该说明与既有 QA 观察及任务约束一致。单文件列表包含 `gw02-egress-proxy.test.mjs`，文件在工作区存在（本轮未执行该测试）。
- `TC-GW-02-evidence.md` §7 描述代理行为、未改 `gateway.ts`、冒烟 txt 与 D-15 部署层 NOT RUN，与哈希核实及文件存在性相符。文中 254/254 为 GW 自述，本轮未复跑。
- D-15 方案仅追加两行，指向 `GW-deploy-notes-2026-11-13.md` 与 `evidence-gw02-proxy-smoke-20261113.txt`，两文件均存在。

## 4. 新建部署说明与冒烟证据

### 4.1 `GW-deploy-notes-2026-11-13.md`

SHA256 `469F223D26459ED53B4B4DE46BD8F1788788E967058E9AC63046C4735D35638B`，10964 字节，UTF-8 无 BOM，131 LF。文中「依据 Manager 裁定……一期按单实例部署」为**仅 GW 转述**。

与实现对照（只读，未启动 compose / 代理）：

- 限流在进程内：`gateway.ts:415` `const counters = new Map<string, { window: number; count: number }>()`，键 `` `${counterTenant}\u0000${resource}` ``（`:457`），按自然分钟窗口，无规则时默认 60——与 §1.2 引用一致。无跨进程共享、无键删除/TTL，与 §1.4–1.5 一致。
- 代理环境变量、端口白名单、fail-closed、不转发 `tenantId`、剥离 `x-eaagp-session-id`：与 `gw-egress-proxy.mjs` 一致（见 §3）。
- 服务身份：`governance/src/index.ts:72-78` 仅当 `SERVICE_PRINCIPALS` 映射值为 `sec` 或 `flt` 才建立服务身份，租户取 `SERVICE_TENANT_ID`（全局单值，默认 `'default'`）——与 §2.3「当前只接受 `sec|flt`」「一个治理面只有一个服务租户」一致。
- `tenant:` 一期约定与角色 alias：与 `gateway.ts:76-94,105-124` 一致。工作区另有他人改动的 `governance/db/migrations.mjs`，**不在本轮 GW 送验清单内**；部署说明声称一期不改表结构，与本次送验文件相符（未把该迁移归入本轮结论）。
- `deploy/docker-compose.yml`（只读）：仅一个 `governance` 服务，无 `deploy.replicas` / cluster，未定义 egress-proxy 服务。与「一期单实例」约束及「代理仍为 PROPOSED、真实部署 NOT RUN」相符。本地 compose 设有 `AUTH_DISABLED: "true"`，属开发配置，文档未把它写成生产默认。

### 4.2 冒烟 txt / log

| 文件 | 大小 | SHA256 | git check-ignore |
|---|---:|---|---|
| `.tasks/review/EAAGP-004-v2/gw/evidence-gw02-proxy-smoke-20261113.txt` | 4927 | `FF846123449EDA154B9D95C35B0688FCF85A17EBEC08E1A9C6B8640B7B7DBB07` | 未被忽略（exit 1，无规则输出） |
| 同名 `.log` | 4927 | **相同** | `.gitignore:26:*.log` 忽略（exit 0） |

两文件逐字节相等。GW 将 `.txt` 作为可提交副本的做法与忽略规则相符。

## 5. 本轮未做的项

- 未跑 governance / 网关 / `gw02-egress-proxy` 等 embedded-PG 或代理集成测试（避免与正在运行的全量测试抢 `initdb`）。
- 未启动 docker compose，未部署或启动 `gw-egress-proxy`。
- 未在浏览器中做人工点击（前端逻辑由纯函数脚本与源码结构检查覆盖；列表刷新通过 `listKey` 重挂载验证，未跑 React 组件测试——`web-legacy` 无测试框架）。
- 未 commit / push。

## 6. 注记（不降级）

1. **401 延迟只作用在 `gatewayRequest`。** 列表加载仍走未改的 `api.ts`，401 会立即跳 `/login` 且提示更简单。这与「不改 `api.ts` / `CrudPage.tsx`」的结构选择一致；若希望列表失败也先显示 code/requestId 再跳转，需另开卡改公共请求层。
2. **`vite.config.ts` 的开发代理 `API_PATHS` 不含 `/gateway` 与 `/auth`。** 该文件本轮未改，属既有问题：本地 `vite dev` 可能把这些 API 当静态路径。生产若由网关/反向代理统一转发则不受影响。不构成本轮 FE-01 回归。
3. **`loadMyTenants` 失败时 `tenants=[]`，选择框不出现。** 前端此时不会拦「多租户必须先选」；后端仍会 `400 TENANT_SELECTION_REQUIRED`。页面会显示「租户列表加载失败：…」（`Gateway.tsx:197`）。属体验层缺口，后端仍强制。
4. 租户管理员提交全局规则时前端只提示、不禁止点击创建，由后端 403 拒绝——与文件头注释「前端校验只做提示，最终以后端判定为准」（`gatewayApi.ts:3`，`Gateway.tsx:15`）一致。

## 7. 证据清单

目录：`.tasks/review/EAAGP-004-v2/qa/evidence-gw-fe01-20261113/`

- `00-file-meta.txt`、`01-byte-checks.txt`：哈希、BOM/换行、HEAD 对照、追加前缀
- `append-suffix__*`：四个文档的追加后缀全文
- `Gateway.tsx.diff-vs-HEAD.patch`、`head-blobs/`、`src-snapshots/`
- `fe-logic/fe-logic.test.mjs`、`02-fe-logic-run.txt`、`02-fe-logic-results.json`
- `fe-logic/mutation.test.mjs`、`03-mutation-run.txt`、`03-mutation-results.json`（变异副本在 `fe-logic/mutants/`）
- `04-tsc-head.txt`、`04-tsc-work.txt`、`04-vite-head.txt`、`04-vite-work.txt`、`04-build-summary.json`、`vite-out-head/`、`vite-out-work/`
