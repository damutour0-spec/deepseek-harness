
## 13. Manager 裁定（2026-11-13 18:11）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。属 TC-D3-SEC-05，实施口径。下列行号均为只读核对所得，核对版本：`./action-registry.json` SHA256 `077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194`；`deploy/egress-proxy/gw-egress-proxy.mjs` SHA256 `0E6DC27CF3C15AB252D417BC535C1AAB09D756053D9C65863DBBA87824C94FF7`（17:48 修改，198 行）；`../EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md` SHA256 `FB9E132476399AAAA554D66B5497F2A66E1EDE20DCE88EE625DC84C235F709E9`；`../eaagp-001-003-audit-retro-2026-11-13.md` SHA256 `233EE01A858FBB80A6AC31C31C02771EF899DED9D8EA1B690E6663CC0091C080`。

### 13.1 裸 `execute` 别名有歧义

- **裁定**：裸 `execute` 不自动解析，记入 `ambiguousAliases`；代码和审计里一律写全名。
- **核对结果**：
  - `execute` **不在任何条目的 `aliases` 里**。按 `"execute"` 精确检索，注册表中只有 `ambiguousAliases` 第 199 行一处：`"execute": ["rbr.role.execute", "run.tool.invoke"]`。两个候选条目的 aliases 都不含它：`rbr.role.execute`（`reg:57`，aliases 为空）；`run.tool.invoke`（`reg:185`，aliases 为 `tool.execute`、`tool.invoke`、`gateway.mcp`）。
  - **已登记**：`ambiguousAliases`（`reg:196-200`）里已经有 `execute`（:199），与裁定一致，不需要改 JSON。同一处还有 `role.execute`（:198，对应 `rbr.role.execute`、`rbr.release.execute`）。
  - `governance/src`（不含 `.bak-*`）里**没有把裸 `'execute'` 当作动作名使用的地方**。唯一的全词命中是注释 `governance/src/policy.ts:5`（`action=read|write|execute|*`），那是 casbin 策略的 action 取值说明，不是注册表 Action 名。

### 13.2 代理侧 `GW_EGRESS_*` 原因码只写代理日志

- **裁定**：一期**有条件接受**。条件：代理日志必须带 tenant、principal、requestId，能和 `authz_log` 关联，并纳入审计保留。二期把拒绝类原因码回写 `authz_log`。
- **编号出入，需要 Manager 确认**：Manager 指令写的是「D-15 S4」。但在 GW 方案 §8.2 里，`GW_EGRESS_*` 是否纳入原因码统一提案登记为 **S6**（`GW-D15-live-env-test-plan-2026-11-13.md:182`）；S4（同文件 :180）是方案 C 的实现口径。本节按内容登记，编号以 Manager 确认为准。
- **原因码来源**：GW 方案里没有完整的原因码列表，只在 :90（ENF-07，`GW_EGRESS_PORT_DENIED`，代理本地拒绝，不调网关）、:78 和 :136（代理本地端口／格式拒绝只记代理日志）提到。代码里实际出现的原因码（`gw-egress-proxy.mjs`）如下：

| 原因码 | 行 |
|---|---|
| `GW_EGRESS_GATEWAY_URL_INVALID` | :39 |
| `GW_EGRESS_GATEWAY_UNAVAILABLE` | :68、:71 |
| `GW_EGRESS_PINNED_IP_MISSING` | :97 |
| `GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED` | :110 |
| `GW_EGRESS_PORT_DENIED` | :115-116、:151-152 |
| `GW_EGRESS_UPSTREAM_FAILED` | :134、:169 |
| `GW_EGRESS_CONNECT_TARGET_INVALID` | :145 |

- **现状与条件的差距**（只读核对，未改代码）：
  - 代理日志 `emit(...)` 共有三处：:99 带 `requestId`，:115、:151 不带。三处都**不带 tenant 和 principal**。
  - :110、:145、:134、:169 这几个拒绝或失败分支没有调用 `emit`。
  - 所以一期接受的条件目前**尚未满足**，需 GW 补齐后由 QA 验证。审计保留按 H-SEC-05 的口径纳入。

### 13.3 对账待办：网关没有映射 `mkt.tool.execute`

- **依据**：复盘 `../eaagp-001-003-audit-retro-2026-11-13.md:68` 原文：「**ADR-0010／TC-GW-01/02**：网关 `server:tool`、egress 判定尚未与 `mkt.tool.execute`／`run.tool.invoke` 和审计 reasonCode 对账。D-4 无冲突（三包均未引入 Higress）。」
- **核对**：`mkt.tool.execute`（`reg:150`，R3，aliases 为空）在 `governance/src` 中没有引用。网关 MCP 判定的审计 action 是 `gateway.mcp`（`gateway.ts:553`、`:567`），已作为别名挂到 `run.tool.invoke`（`reg:185`）。`mkt.tool.execute` 与 `run.tool.invoke` 的分工尚未对账。
- **归属**：SEC 与 GW 在 TC-D3-SEC-05 内对账。本次不改代码和 JSON。
- **retirements**：维持 17:37 的口径（§11 第 4 条），不写。
