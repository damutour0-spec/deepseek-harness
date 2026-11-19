# QA 独立复验报告：SEC-05 追加 §13 / §13.4

- 复验方：QA模块（只读独立复验，D-16）
- 送验方：SEC模块
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 报告时间：2026-11-13 18:20（Asia/Shanghai，UTC+8）
- 证据目录：`.tasks/review/EAAGP-003/evidence-qa-sec03-20261113/sec05b/`
- 本报告为新建文件；未修改被验文件与备份；未 commit / push；未跑 PostgreSQL 测试。

## 1. 结论

| 项 | 结论 | 条件 / 主要注记 |
|---|---|---|
| §13 追加（bak-sec05b → bak-sec05c，L318–357） | **PASS** | 严格只追加；哈希、numstat、编码与 SEC 自述一致 |
| §13.4 追加（bak-sec05c → 当前，L358–364） | **PASS**（链式只追加） | 前缀字节成立；L334 原文保留未删 |
| §13.1 裸 `execute` / `ambiguousAliases` | **PASS** | `action-registry.json:199` 已登记；`governance/src` 仅 `policy.ts:5` 注释命中 |
| §13.2 / §13.4 第 2 条 代理日志现状 | **PASS** | 与 `gw-egress-proxy.mjs` 一致；条件尚未满足 |
| §13.2 / §13.4 第 1 条 编号 S6 | **PASS** | `GW-D15-live-env-test-plan-2026-11-13.md:182` 确为 S6，且含义是把 `GW_EGRESS_*` 纳入原因码统一提案；S4（:180）是方案 C，对得上 |
| §13.3 复盘 L68 与 `mkt.tool.execute` | **PASS** | 原文去掉列表前缀后逐字一致；`src` 内无引用 |
| 18:11 裁定出处 | 已见于 decision-log | `decision-log-2026-11-13.md:298` 与 §13.1–13.3 要点一致。章节标题写「17:32–18:03」，但正文已收入 18:11 |
| 18:14 裁定出处 | **仅 SEC 转述** | decision-log 未见 18:14；「Manager 已给 GW 开卡」在 `.tasks/review` 下未见独立卡片 |

**总评：有条件 PASS。** §13 事实核对与只追加链成立；18:11 已由 Manager 写入 decision-log。条件仅针对 §13.4：18:14 确认（编号以 S6 为准的正式拍板表述，以及「已给 GW 开卡」）目前只出现在 SEC 本文，待 decision-log 补记后可升为无条件 PASS。代理侧「条件尚未满足」的代码事实本身成立，不依赖 18:14。

## 2. 只追加链

命令：`git -c core.autocrlf=false diff --no-index --numstat`。全部 UTF-8 无 BOM，纯 LF，无非法字节。`bak-sec05b` / `bak-sec05c` / 当前文件前缀字节依次包含。

| 文件 | SHA256（全长） | 行数 | 相对上一步 |
|---|---|---|---|
| `sec-03-reconcile-2026-11-13.md.bak-20261113-sec05b` | `6CAE15AAEC55B5225F8973D554C8EBD0724249B60AD2E6D3182F241FD749258A` | 317 | 上一轮终稿（含 §12.3） |
| `…bak-20261113-sec05c` | `29E615BECBC2B50C4AC95EA1D5637FF8232E26717DB3FFA1274B998646D49B80` | 357 | **40/0，L318–357（§13）** |
| 当前 `sec-03-reconcile-2026-11-13.md` | `117962AFEA9E7727014720890DDACF9043819C1F5E657A5BF6B6358747DF1811` | 364 | **7/0，L358–364（§13.4）** |

`L1–317` 三份文件逐行相同；`L318–357` 在 bak-sec05c 与当前文件相同。当前 L334 与 bak-sec05c L334 逐字节相同，原文「本节按内容登记，编号以 Manager 确认为准。」及「编号出入，需要 Manager 确认」**未删**。§13.4 第 363 行声明该待确认状态自本条起失效、以本条为准，这是追加覆盖，不是改写上文。

## 3. 核对版本哈希（与 §13 题记一致，无漂移）

| 文件 | SHA256 | 说明 |
|---|---|---|
| `.tasks/review/EAAGP-003/action-registry.json` | `077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194` | 231 行 |
| `deploy/egress-proxy/gw-egress-proxy.mjs` | `0E6DC27CF3C15AB252D417BC535C1AAB09D756053D9C65863DBBA87824C94FF7` | 198 行，LF |
| `.tasks/review/EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md` | `FB9E132476399AAAA554D66B5497F2A66E1EDE20DCE88EE625DC84C235F709E9` | 196 行 |
| `.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md` | `233EE01A858FBB80A6AC31C31C02771EF899DED9D8EA1B690E6663CC0091C080` | 即题记与任务所指复盘文件（相对 EAAGP-003 为 `../eaagp-001-003-audit-retro-2026-11-13.md`），252 行 |
| `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` | `E67DEEBCE81D43AD57740D203B8DAE5679215986B79E0D36D1AF3BAB4FD5F298` | 核对时 300 行、25722 字节 |

## 4. §13.1 裸 `execute`

- 按 `"execute"` 精确检索注册表：作为独立键只出现在 `ambiguousAliases` **第 199 行**：`"execute": ["rbr.role.execute", "run.tool.invoke"]`。`:198` 另有 `"role.execute"`。`ambiguousAliases` 块为 `:196-200`。
- `rbr.role.execute`（`:57`）`aliases` 为空；`run.tool.invoke`（`:185`）aliases 为 `tool.execute`、`tool.invoke`、`gateway.mcp`，**不含**裸 `execute`。没有任何条目的 `aliases` 数组含裸 `execute`。因此不改 JSON 的做法与裁定一致。
- 在 `governance/src` 全量检索（Python 遍历 66 个文件，含未跟踪；排除 `.bak-*`；并另用 `rg` 复核 `\bexecute\b`、引号/模板字符串 `'execute'`/`"execute"`/`` `execute` ``）：
  - 带引号的裸 `'execute'`：**0 处**
  - 全词 `execute`：**仅** `governance/src/policy.ts:5` 注释 `action=read|write|execute|*`（casbin 策略取值说明，不是注册表 Action 名）
- 与 §13.1 陈述一致。

## 5. §13.2 / §13.4 第 2 条：`gw-egress-proxy.mjs`

`emit` 定义在 `:91`（调用可选的 `onDecision`）。CLI 入口 `:193` 把事件 JSON 写到 stdout，即生产路径的代理日志。全文件 `emit(` 调用恰好三处，字段如下（均无 `tenant`、`principal`）：

| 行 | 场景 | 字段 |
|---|---|---|
| `:99` | `decide()` 在 `checkEgress` 返回后（含 :97 改写为 `GW_EGRESS_PINNED_IP_MISSING`） | `kind, host, port, allowed, code, pinnedIp, requestId` |
| `:115` | 明文 HTTP 本地端口拒绝 | `kind, host, port, allowed, code`（无 `requestId`） |
| `:151` | CONNECT 本地端口拒绝 | 同上（无 `requestId`） |

拒绝 / 失败且**不调用** `emit` 的分支，与 SEC 所列一致：

- `:110` `GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED`（格式拒绝，发生在 `decide` 之前）
- `:145` `GW_EGRESS_CONNECT_TARGET_INVALID`（格式拒绝，发生在 `decide` 之前）
- `:134` HTTP 上游 `GW_EGRESS_UPSTREAM_FAILED`
- `:169` CONNECT 上游 `GW_EGRESS_UPSTREAM_FAILED`

因此一期条件（日志必须带 tenant、principal、requestId，拒绝分支也要能关联）**尚未满足**。§13.4 第 2 条「有条件接受，条件尚未满足」与第 350 行及代码现状一致。

**补充路径（不构成对 SEC 清单的否定）：**

- `:39`、`:68`、`:71` 在 `checkEgress` 内返回原因码，经 `decide()` 后由 `:99` 记日志，故未列入「未写 emit 的拒绝分支」是对的。
- 网关判定拒绝（HTTP `:121-123`、CONNECT `:157-159`）同样已由 `:99` 记过。
- `:134` / `:169` 发生在 `decide()` 已成功并发出 `allowed=true` 的 `emit` 之后，失败本身不再记一条代理日志。
- CONNECT 网关拒绝响应 `:157-159` 未回写 `requestId` 头（HTTP 拒绝 `:122` 会写 `x-request-id`）。这不属于 `emit` 遗漏。
- 文件内无 `authz_log` 写入；无第四处 `emit`；`:197` 仅监听公告，不是判定日志。

原因码表（`:39/:68/:71/:97/:110/:115-116/:134/:145/:151-152/:169`）已逐行核对，与代码一致。GW 方案确实没有完整原因码列表：`:90` 只举 `GW_EGRESS_PORT_DENIED`（ENF-07，本地拒绝、不调网关）；`:78`、`:136` 写明代理本地端口／格式拒绝只记代理日志。

## 6. 编号：D-15 S6 而非 S4

`GW-D15-live-env-test-plan-2026-11-13.md` §8.2：

- **`:180` S4**：Manager 方案 C（租户级管理角色只能属于一个租户，`tenantIds.length !== 1` fail-closed）在 `gateway.ts` 的实现授权与测试口径。确与 `GW_EGRESS_*` 无关。
- **`:182` S6**：审计 `data_scope` 新字段与「代理本地错误码 `GW_EGRESS_*` 是否纳入 SEC-03 §7 原因码统一提案」。含义对得上 §13.4「把 `GW_EGRESS_*` 纳入原因码统一提案的那一项」。

注记：`decision-log-2026-11-13.md:231` 另有一节标题「S6 错误码分场景」，来源是 D-14 的 SEC/AUTO 契约（`DISPATCH_NOT_FOUND` / `TENANT_ACCESS_DENIED`），**不是** GW 方案 §8.2 的 S6。SEC 引用的是 GW 方案文件 `:182`，未与此同名项混淆。

## 7. §13.3 复盘原文与 `mkt.tool.execute`

复盘文件已定位为 `.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md`（哈希与题记完全一致）。

第 68 行原文（含列表前缀）：

```text
  - **ADR-0010／TC-GW-01/02**：网关 `server:tool`、egress 判定尚未与 `mkt.tool.execute`／`run.tool.invoke` 和审计 reasonCode 对账。D-4 无冲突（三包均未引入 Higress）。
```

§13.3 引号内文本去掉行首 `  - ` 后与该行**逐字一致**（含全角「／」U+FF0F、弯引号与书名号式加粗标记）。

- `mkt.tool.execute` 在注册表 `:150`，R3，`aliases` 为空。对 `governance/src` 及更广的 `governance/`（含测试）检索，**0 处引用**。
- `gateway.ts:553`、`:567` 审计 `action: 'gateway.mcp'`，该名是 `run.tool.invoke`（`:185`）的别名。与「网关 MCP 判定未映射到 `mkt.tool.execute`、分工尚未对账」一致。

## 8. decision-log 是否记载 18:11 / 18:14

核对文件：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`（SHA 见 §3）。短目录 `decision-log.md` 无这两条。

- **18:11 已记载**，`:298`：

  > 18:11 SEC/GW：(a) alias `execute` 有歧义（rbr.role.execute / run.tool.invoke），裸 execute 不自动解析，写入 ambiguousAliases，代码与审计须写全名；(b) 代理侧 GW_EGRESS_* 原因码一期只写代理日志，条件：带 tenant/principal/requestId 可与 authz_log 关联并纳入审计保留，二期拒绝类回写 authz_log；(c) 新标 deprecated 条目不写入 JSON retirements（维持 17:37）；(d) 网关未映射 mkt.tool.execute 由 SEC 与 GW 在 SEC-05 对账。

  与 §13.1–13.3 要点一致。decision-log 用「一期只写代理日志 + 条件」，SEC 写「一期有条件接受」，属同义转写，不视为超出证据。

  注记：该条所在节标题是 `:291`「Manager 裁定补记 2026-11-13 17:32–18:03」，标题时间窗未改到 18:11，但 18:11 正文已写入。同节亦已补记 17:37（`:294`）与 17:47（`:296`）。17:37 正文本身未写 retirements 口径；「不写 JSON retirements」是在 18:11 (c) 里以「维持 17:37」的形式入账。

- **18:14 未见记载。** 在 `.tasks/review` 下排除 evidence/sandbox/bak 后，字符串 `18:14` 只出现在本对账文件 §13.4，以及一份无关 QA 测试时间戳。§13.4 的「编号更正为 D-15 S6」「条件尚未满足」之**裁定归属**，以及「Manager 已给 GW 开卡」，**仅 SEC 转述**。其中「条件尚未满足」可独立由代码支撑（§5）；「已给 GW 开卡」在 review 目录未见对应卡片。

## 9. §13 结论是否超出证据

由以上事实支撑、无超出的部分：只追加链；`execute` 已在 `ambiguousAliases:199`、源码无动作名用法；代理三处 `emit` 的字段与四处未记日志的拒绝分支；S6/S4 行号与含义；复盘 L68 原文；`mkt.tool.execute` 无 src 引用及 `gateway.mcp` 挂靠 `run.tool.invoke`；一期条件尚未满足。

超出或需标明转述的部分仅 §13.4 对 **18:14** 的裁定出处与「已给 GW 开卡」。不因此否定 §13.1–13.3 或代码现状核对。

## 10. 合规

只读被验文件与备份；只新建本报告与证据目录下的分析摘录。未 commit / push；未跑 PG 测试；未改注册表、代理代码或 decision-log。
