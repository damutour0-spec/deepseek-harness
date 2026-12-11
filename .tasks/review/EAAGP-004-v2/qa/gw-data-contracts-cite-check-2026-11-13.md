# QA 只读引用核对：网关域契约 `data-contracts.md`

- 结论：**有条件通过（有条件 PASS）**
- 核对时间：2026-11-13 21:34（Asia/Shanghai）
- 对象：`.tasks/review/EAAGP-004-v2/gw/data-contracts.md`（未跟踪新建文件）
- 卡种：文档卡。不跑测试、不启 Docker、不改被验文件、不 commit、不 push。本报告为新建文件。

## 1. 范围与声明

本卡只核对架构师新建的网关域契约正文，是否与权威出处（`deploy/egress-proxy/README.md` §8）及核对来源（`GW-deploy-notes-2026-11-13.md` §5.7）一致，并确认未改 EAAGP-001～004 既有契约文件。

核验过程：`git rev-parse` / `git log -1` / `git status --short`；用 `[IO.File]::ReadAllBytes` 计算 SHA256 与字节数；严格 UTF-8 解码、BOM/CR/U+FFFD/结尾 LF 检查；三段字段定义逐行对照。全程 `git -c core.autocrlf=false`。工作区另有未提交改动（含 TC-GW-03），只记录、不 stash、不改。

## 2. HEAD 与对象文件哈希 / 编码

- 仓库：`E:\work\deepseek harness`
- 分支：`feat/eaagp001-ontology-skill`
- HEAD：`b8fabba8a0c8a78f9b0bfc2d98697d1bf291048b`（短哈希 `b8fabba`）
- `git log -1`：`docs(decision-log): 补记 19:26 裁定（TC-SEC-06 在 AUTH_DISABLED 下的口径）及 QA 核对报告`
- 提交时间：2026-11-13 21:06:44 +0800（Asia/Shanghai）

与 Manager 事先给出的 HEAD 一致。

### 2.1 `data-contracts.md`

| 项 | 现场值 | 与 Manager 声称 |
|---|---|---|
| 路径 | `.tasks/review/EAAGP-004-v2/gw/data-contracts.md` | — |
| git 状态 | `??`（未跟踪） | 符合「新建、未跟踪」 |
| 字节数 | 5569 | 一致 |
| SHA256 | `298FD38533FFF9ECFE5BC0E8957D7E03ED4179A6A29D7B1C847434FF68EC5727` | 一致 |
| 编码 | 严格 UTF-8 通过；无 BOM；全文 CR=0；以 LF 结尾；U+FFFD=0 | 合规 |
| 行数 | 64 行正文 + 文末 LF（按 `\n` 切分为 65 段，末段为空） | — |
| 文件时间 | 创建/修改 2026-11-13 21:19:12（Asia/Shanghai） | — |

哈希、字节数、编码均与声称一致，以现场为准。

## 3. 三段出处的哈希与确认行号

核对当时工作区中的 README、notes 相对 HEAD 均只在文末追加（前缀逐字节相同），§8 / §5.7 行号仍然有效。系统 gitconfig 为 `core.autocrlf=true`（`C:/Program Files/Git/etc/gitconfig`），下列 SHA256 均按磁盘原始字节计算。

### 3.1 `deploy/egress-proxy/README.md`

| 项 | 值 |
|---|---|
| 工作区 SHA256 | `3515AD3B767292F45892F925E6FA9FED5F60C6FF139921116902E422EF153CDE` |
| 工作区字节数 | 11483（156 行切分，文末 LF） |
| 编码 | UTF-8 无 BOM，CR=0，以 LF 结尾，U+FFFD=0 |
| HEAD SHA256 | `F698A91427315F3B4A2E31DD5A387109C2480B0CC97CD18D5332B34032852556`（11013 字节） |
| 相对 HEAD | 前缀逐字节相同，文末追加 470 字节（TC-GW-03 响应头白名单说明） |

确认行号（按现文，不以旧行号死套）：

- `:129` 起为 `## 8. `/gateway/egress/check` 响应新增字段登记（2026-11-13 第二轮补充，Manager 18:54）`
- `:125` 为 §7.3 中「网关侧配合」一条
- `:133-150` 为 §8 字段定义正文（适用接口、两字段、枚举表、带/不带）
- `:151-153` 为 `### 8.1 已知变更：返回码` 及其 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED` 正文
- `:155` 为文末追加的响应头白名单（TC-GW-03），不是 §8.1 返回码正文

### 3.2 `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md`

| 项 | 值 |
|---|---|
| 工作区 SHA256 | `4960A89D24F1A5DE12995504F44F60089A4C6D683A6CC53ECDD51B389986AADD` |
| 工作区字节数 | 18381（206 行切分，文末 LF） |
| 编码 | UTF-8 无 BOM，CR=0，以 LF 结尾，U+FFFD=0 |
| HEAD SHA256 | `982B0192673A6304F6735A67EF24739B2D833C5422A2D6EBE7FAAF488AEBCDD4`（17473 字节） |
| 相对 HEAD | 前缀逐字节相同，文末追加 908 字节（`### 5.8`，`:200-205`） |

确认行号：

- `:178` 起为 `### 5.7 `/gateway/egress/check` 响应新增字段：`tenantId`、`tenantSource`（2026-11-13 第二轮补充，Manager 18:54）`
- `:180` 引用块：`与 `deploy/egress-proxy/README.md` §8 内容一致。`
- `:182-199` 与 README `:133-150` **逐行全文相同**（18 行全部 `eq=True`）
- `:79`（§2.3）含「代理**不转发客户端自报的 tenantId**」配合说明
- `:200-205` 为追加的 §5.8，不影响 §5.7

### 3.3 决策日志（配合核对，非字段权威）

`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 现文 37152 字节，SHA256 `9195CD1D70A33F97CD0349579B9232F3DE216482221953DA85AF8701A4A2782C`，与 HEAD `b8fabba` 已提交版本一致（工作区未改）。

- `:333`（18:54）仍写：「先登记在 deploy/egress-proxy/README §7 和 GW-deploy-notes §5」
- `:342`（19:07）已出现「GW 在 README §8 注明」，但未改写 18:54 原句
- 以 README §8 现文为权威，与本文件 `:9`、`:23` 的声明一致

## 4. 五点逐条判定

### 4.1 正文引用与权威出处是否一致 — 成立（有非阻断性行号/节号偏差，见第 5 节）

权威出处 README §8（`:129-150`）与核对来源 notes §5.7（`:178-199`）的字段定义正文（README `:133-150` 与 notes `:182-199`）逐行相同，无定义冲突。本文件 `:14` 声称「类型、是否可空、取值枚举、含义、出现条件均一致，无需要和解的定义冲突」，现场证实。

本文件对出处的引用，与现文对照如下。

`:9` 写：

> 1. `deploy/egress-proxy/README.md:129-150`，小节「## 8. `/gateway/egress/check` 响应新增字段登记（2026-11-13 第二轮补充，Manager 18:54）」。决策日志曾写这两个字段先登记在 README §7；现文完整定义在 §8。`README.md:125`（§7.3）仅有配合说明：「网关侧配合：`POST /gateway/egress/check` 的放行、拒绝（403）和审计失败（503）响应新增 `tenantId`、`tenantSource` 字段，原有字段不变。」

- 标题原文与 README `:129` 一致。
- `:125` 原文为列表项（前有 `- `），引文正文一致。
- 「决策日志曾写……README §7」与 decision-log `:333` 一致；现文权威在 §8，判断正确。

`:10` 写：

> 2. `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md:178-199`，小节「### 5.7 `/gateway/egress/check` 响应新增字段：`tenantId`、`tenantSource`（2026-11-13 第二轮补充，Manager 18:54）」。该节引用块（`:180`）写明「与 `deploy/egress-proxy/README.md` §8 内容一致。」

与 notes `:178`、`:180` 原文一致。

`:19` 所记上下文差异（标题层级、引用块用语）属实，不影响字段定义。`:21` 所引 notes `:79` 原文为：「代理**不转发客户端自报的 tenantId**；租户完全由网关按代理自身的认证身份推导（P1-02：`tenantSource=identity`）。」与 §8 / §5.7「不取请求体自报值作权威」一致，不是定义冲突。

`:33` 声明第 4 节摘录自 README `:134-149`（与 notes `:183-198` 相同）。现场将 4.1 含义、4.2 枚举表、4.3 带/不带三条与上述行逐字对照，相同。本文件把源文档的「`tenantId`（string 或 `null`）」改写成「类型：string 或 `null`」加「含义：……」分条，属结构化摘录，口径未改。

### 4.2 字段口径 — 成立

三段对两个字段的口径一致，并满足本卡要求。

`tenantId`：

- 类型：三段均为 string 或 `null`（README `:134` / notes `:183` / 本文件 `:37`）。
- 权威来源：三段均写「网关按**调用方认证身份**判定的租户，不取请求体自报值作权威」（README `:134` / notes `:183` / 本文件 `:39`，该句全文相同）。

`tenantSource`：

- 类型：三段均为 string。README `:135`、notes `:184` 写作「`tenantSource`（string）」；本文件 `:43` 写作「类型：string」，并在 `:44` 注明「源文档未将此字段标为可空」。不是冲突。
- 枚举七值及含义表与 README `:137-145`、notes `:186-194` 全文相同：`identity` / `identity-verified` / `identity-multi` / `identity-none` / `platform-admin-selector` / `unauthenticated-unverified` / `auth-disabled-unverified`。

### 4.3 哪些响应带这两个字段 — 成立

本文件 `:59-60` 与 README `:148-149`、notes `:197-198` 全文相同：

- **带**：放行 `200`（`allowed:true`）；策略拒绝 `403`（域名拒绝、私网 DNS、DNS 解析失败等，`error.code` 为 `EGRESS_*`）；审计写入失败 `503 GATEWAY_AUDIT_UNAVAILABLE`。
- **不带**：缺目标 `400 EGRESS_TARGET_REQUIRED`；租户校验失败 `403 TENANT_ACCESS_DENIED` / `400 TENANT_ID_INVALID`（此时尚未确定租户，代理日志 `tenant` 记 `null`）；认证钩子返回的 `401`。

与 Manager 声称的带/不带清单一致。权威出处本身在这一点上清楚，三者无冲突。

### 4.4 未把 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED` 误收进「带这两个响应字段」的清单 — 成立

- 本文件 `:59-60` 的带/不带清单中无此返回码。
- `:20` 明确把 README §8.1 的该返回码排除在字段条款之外：「不属于这两个响应字段的定义，本文不收录为字段条款。」
- `:64` 再次声明：「不把 README §8.1 的规则写入返回码变更、也不把代理日志字段（README §7.3 的 `tenant` / `principal` 等）写进本接口响应契约。」
- README `:153` 原文是规则写入（`gateway.rules.write`）路径的返回码变更，不是 `POST /gateway/egress/check` 的带字段清单。notes §5.7 亦不包含该返回码（该码出现在 notes `:157` §5.3，同为规则写入口径）。

未误收。

### 4.5 未改 EAAGP-001～004 既有契约文件；本文件为网关域新建契约 — 成立（工作区另有与本文件无关的既有脏文件，见下）

搜索范围：

- `.tasks/review/EAAGP-001`、`EAAGP-002`、`EAAGP-003`、`EAAGP-004` 下的 `data-contracts.schema.json` / `data-structures.md` / `data-examples.json`（12 个活文件，均在 HEAD 中）
- `.tasks/review/EAAGP-004-v2`、`docs/`（`docs` 存在，89 个文件）：**没有**这三个既有文件名；004-v2 仅有本卡对象 `gw/data-contracts.md`（新文件名，网关域新建契约）
- 未把 `.tasks/review/EAAGP-003/evidence-qa-sec03-20261113/sandbox-*`、`.tmp/split-commits/tree-c*` 等核验/拆分副本当作活文件

对 12 个活文件用工作区原始字节 SHA256、`git hash-object`、`git rev-parse HEAD:<path>` 比较，结论：

| 文件 | 相对 HEAD | `git status` | 说明 |
|---|---|---|---|
| EAAGP-001 `data-contracts.schema.json` | 磁盘多 CR，去掉 CR 后与 HEAD 逐字节相同 | 未列出（系统 `core.autocrlf=true`） | mtime 2026-11-09 17:24:28 |
| EAAGP-001 `data-structures.md` | 同上（仅 CRLF） | 未列出 | mtime 2026-11-09 17:33:32 |
| EAAGP-001 `data-examples.json` | 与 HEAD 逐字节相同 | 未列出 | — |
| EAAGP-002 `data-contracts.schema.json` | 仅 CRLF | 未列出 | mtime 2026-11-06 17:02:33 |
| EAAGP-002 `data-structures.md` | 与 HEAD 逐字节相同 | 未列出 | — |
| EAAGP-002 `data-examples.json` | 仅 CRLF | 未列出 | mtime 2026-11-06 17:09:24 |
| EAAGP-003 `data-contracts.schema.json` | 有内容差异（` M`；+76/−11 行；index 仍等于 HEAD blob `444be69d…`） | 未提交 | mtime 2026-11-12 09:47:00 |
| EAAGP-003 `data-structures.md` | 有内容差异（` M`；+65/−6 行；index 仍等于 HEAD blob `57b0c4f6…`） | 未提交 | mtime 2026-11-12 09:57:50 |
| EAAGP-003 `data-examples.json` | 与 HEAD 逐字节相同 | 未列出 | — |
| EAAGP-004 `data-contracts.schema.json` | 仅 CRLF | 未列出 | mtime 2026-11-09 14:43:17 |
| EAAGP-004 `data-structures.md` | 仅 CRLF | 未列出 | mtime 2026-11-09 11:32:32 |
| EAAGP-004 `data-examples.json` | 仅 CRLF | 未列出 | mtime 2026-11-09 14:44:26 |

EAAGP-003 两处内容差异的 diff 标题为 T4-CGATE 提案（Principal／Decision v2、审批 kind、RBR／AST digest、MKT／DSH 向量等），关键字检索（`egress/check`、`tenantSource`、`EGRESS_`、`GATEWAY_AUDIT_UNAVAILABLE`、七个 `tenantSource` 枚举值、`TENANT_ADMIN_SINGLE_TENANT_REQUIRED`、`TENANT_ACCESS_DENIED`、`TENANT_ID_INVALID`）在 12 个活文件及其对 HEAD 的 diff 中均为 **无命中**。mtime 早于本文件创建时间（2026-11-13 21:19:12），不能归因为本卡新建。

因此：本文件是网关域新建契约；没有改 001–004 既有 `data-contracts.schema.json` / `data-structures.md` / `data-examples.json`。本文件 `:5` 关于「001 为数字资产、002 为岗位与发布、003 为权限与审计域对象、004 为市场对象……经检索均未登记 `POST /gateway/egress/check`」的说明，与现场检索一致。

## 5. 引用偏差清单

以下均为非阻断性偏差，字段口径无冲突，不构成不通过。

1. **行号微偏（本文件 `:20`）。** 原文把 README §8.1 写成 `:151-155`，并概括为「内容是规则写入时的 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`」。现文 `:151-153` 确为 §8.1 返回码；`:155` 已是文末追加的响应头白名单（TC-GW-03），不属于该返回码条款。本文件未把白名单或该返回码收入字段定义，口径仍正确。
2. **决策日志仍写 §7。** decision-log `:333`（18:54）作「先登记在 deploy/egress-proxy/README §7 和 GW-deploy-notes §5」（notes 只写到 §5，未写 §5.7）。本文件 `:9` 已自行注明「决策日志曾写……§7；现文完整定义在 §8」，并以 README §8 为准。19:07（`:342`）已使用「README §8」用语，但未改写 18:54 原句。
3. **原有字段出处偏松（本文件 `:29`）。** 原文以 `README.md:39-45`（§3 DNS rebinding）作为 `allowed`、`pinnedIp`、`resolvedIps`、`error.code` 的出处。`:39-45` 现文写了 `resolvedIps`、`pinnedIp` 以及 `EGRESS_DNS_PRIVATE_IP_DENIED` / `EGRESS_DNS_RESOLUTION_FAILED`，**未出现** `allowed`、`error.code` 字段名。同条声明「本文不重定义、不变更」，不构成字段冲突。

除此之外，三段字段定义无漏字段、无枚举差异、无含义冲突。§8 / §5.7 节号引用正确。

## 6. 既有契约文件是否未改

见第 4.5 节。结论：本卡新建文件未改 EAAGP-001～004 既有三份契约；工作区里 001/002/004 部分文件仅是磁盘 CRLF（去掉 CR 后等于 HEAD），003 的 schema/structures 有 11-12 日已存在的 T4-CGATE 未提交改动，均与本文件无关。

## 7. 建议（非本卡通过条件）

1. 将 `:20` 的 README §8.1 行号改为 `:151-153`，或写明 `:155` 起为文末追加的响应头白名单，避免把白名单算进 §8.1。
2. 若要让 `:29` 的出处更精确，可改为「原有字段以既有调用约定及 README §3 / §8 为准，本文不重定义」，不必把 `allowed` / `error.code` 单独挂到 `:39-45`。
3. 决策日志 18:54「README §7 / notes §5」是历史补记原文，不强制本文件修改；若 Manager 要统一节号，可另开决策日志补记，不是本文件的阻断条件。

以上建议不要求重跑测试，也不影响本次有条件通过。
