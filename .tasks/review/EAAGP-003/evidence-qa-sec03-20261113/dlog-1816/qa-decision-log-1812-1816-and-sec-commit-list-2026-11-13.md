# QA 独立复验报告：decision-log 18:12–18:16 补记、§13.4 条件解除与 SEC 提交清单

- 复验方：QA模块（只读独立复验，D-16）
- 请求方：Manager（decision-log 追加）；SEC 随后对 `sec-03-reconcile` 追加 L365，并入同一报告
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`，HEAD `611a0b896dde76f6102407070ee9e53b44e82e44`（2026-11-13 18:15:02 +0800，`docs: EAAGP-003 ARC-04/D-20/OQ-52, SEC-03/05 reconcile, decision-log appends`）
- 报告时间：2026-11-13 18:24（Asia/Shanghai，UTC+8）
- 证据目录：`.tasks/review/EAAGP-003/evidence-qa-sec03-20261113/dlog-1816/`
- 本报告为新建文件；未修改被验文件与备份；未 commit / push。

## 1. 结论

| 项 | 结论 | 说明 |
|---|---|---|
| decision-log 18:12–18:16 只追加 | **PASS** | 前缀、2178 字节、21/0、L301–321、LF、无 BOM、严格 UTF-8。备份 = `git show 611a0b8:<path>` 逐字节相同 |
| 上一节标题更正（应为 17:32–18:11） | **PASS** | 上一节正文最早裁定 17:32（L293）、最晚 18:11（L298） |
| 18:14 写入及与 §13.4 / L365 一致性 | **PASS** | S6（GW-D15 :182）、(b) 有条件接受且条件未满足、卡号 **TC-GW-02-LOG** 及范围覆盖 tenant/principal/requestId 与 `:110/:134/:145/:169`。L365 只追加且与新节一致 |
| GW 18:12 四项与 Manager 原话 | **PASS** | 已从 Manager 发往 GW 模块的原话核对，要点一致（见 §5） |
| TC-AUTO-02 18:16 与 QA 所收原话 | **PASS** | 要点一致；decision-log 写得更具体 |
| SEC-05 §13.4 原「有条件 PASS」 | **解除条件，升为 PASS** | 18:14 已入 decision-log，卡号已落盘；代码侧「条件尚未满足」仍成立，那是接受条件本身，不再构成文档出处条件 |

**总评：PASS。** 1–3 项通过，§13.4 条件解除。现在可提交的未提交 SEC 文件主要是 `sec-03-reconcile-2026-11-13.md`（最新哈希含 L365）以及本轮 decision-log 追加；其余 SEC-03/05 正文已在 `611a0b8` 且工作区哈希与当时 QA 复验一致（checklist 仅换行归一化差异，见 §7）。

## 2. decision-log 只追加与 `611a0b8` 核实

文件：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`  
备份：同名 `.bak-20261113-1820`  
命令：`git -c core.autocrlf=false show 611a0b8:.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`；`git -c core.autocrlf=false diff --no-index --numstat`。

| 版本 | SHA256（全长） | 字节 | 行数 | 编码 |
|---|---|---|---|---|
| bak-1820 | `E67DEEBCE81D43AD57740D203B8DAE5679215986B79E0D36D1AF3BAB4FD5F298` | 25722 | 300 | UTF-8 无 BOM，纯 LF |
| `git show 611a0b8:<path>` | 同上 | 25722 | 300 | 与 bak-1820 **逐字节相同**（声称成立） |
| 当前工作区 | `8575B8381DE8F70DD055D2BBD7A85B2B003D8E4CEE66A737B17145BAE1547A26` | 27900 | 321 | UTF-8 无 BOM，纯 LF |

- 当前文件前缀 = 备份（= 611a0b8 版本）
- 追加 **2178 字节**（声称成立），`numstat` **21/0**，新增 **L301–321**
- 追加段无 CR、无 BOM、严格 UTF-8 可解码、无 U+FFFD
- 备份以 LF 结尾，追加衔接干净

追加节标题：`## Manager 裁定补记 2026-11-13 18:12–18:16（含对上一节标题的更正）`。

## 3. 标题更正

上一节（bak L291–300，标题仍为「17:32–18:03」）正文中以「- HH:MM」起头的裁定时间为：

- 最早：L293 **17:32**（GW P1-01）
- 17:37、17:44、17:47、18:03
- 最晚：L298 **18:11**（SEC/GW）

L299–300 无新的裁定时刻。故实际覆盖 **17:32–18:11**。新节 L304 更正成立；上一节原文未改，符合只追加。

## 4. 18:14、TC-GW-02-LOG，以及 `sec-03-reconcile` L365

### 4.1 decision-log 18:14（L310–315）

- 编号：§13.2 对应 GW D-15 测试方案 **S6（:182，`GW_EGRESS_*` 纳入原因码统一）**，不是 S4。与此前 QA 对 `GW-D15-live-env-test-plan-2026-11-13.md:182` 的核对一致。
- (b) 写明目前是「**有条件接受、条件未满足**」。
- 卡号 **TC-GW-02-LOG**：要求 `gw-egress-proxy.mjs` 所有允许、拒绝和失败分支都写 JSON 日志行，**包括现在不写日志的 :110/:134/:145/:169**；每行带 ts、kind、host、port、allowed、code、**tenant、principal、requestId**；网关不可用时 requestId 由代理本地生成；每个分支都要有测试。范围覆盖此前要求的「补 tenant/principal/requestId」与「拒绝分支写日志」，并写得更具体。
- 执行顺序：等 P1-02 和 GW-02 的 QA 复验结束后，与方案 C、限流计数键清理、`gateway.ts` 第 73/91 行注释放在同一轮做；该项 QA 通过后 (b) 条件才算满足。

### 4.2 与 §13.4（L358–364）及 L365 的对照

`sec-03-reconcile-2026-11-13.md`：

| 版本 | SHA256（全长） | numstat |
|---|---|---|
| bak-sec05d（= 上一轮 QA 所核的含 §13.4 终稿） | `117962AFEA9E7727014720890DDACF9043819C1F5E657A5BF6B6358747DF1811` | — |
| 当前（+L365） | `7C544E307430B99083C10F47C9BB34CDFC84B188339B841E32D095AABC6E73DF` | **1/0，L365** |

前缀字节成立；追加 381 字节、1 行 LF、无 BOM、严格 UTF-8；L334 及 L358–364 未改。该文件不在 `611a0b8` 中（当时未跟踪）。

L364 原述：已给 GW 开卡，补齐 tenant、principal、requestId 以及 `:99/:115/:151` 缺字段与 `:110/:134/:145/:169` 未写日志；须等 GW 补完、QA 验证通过。  
L365 补注：卡号为 **TC-GW-02-LOG**，并指向 decision-log「18:12–18:16」节，「以 decision-log 为准」。

三者一致。decision-log 在字段清单、本地 requestId、分支测试上更细，属于范围细化，不与 §13.4 / L365 冲突。L365 写「补记进行中」时该节可能尚未落盘，现已落盘，以 decision-log 为准的指引成立。

## 5. 与 Manager 原话的核对

### 5.1 GW 18:12 四项

已在 GW 模块会话中读到 Manager（Grok Bot）发给 GW 的原话，大意如下（与 decision-log L305–309 对照）：

- 限流计数键从不清理：一期修，授权改 `gateway.ts`；给计数键设上限并按窗口过期清理，超过上限 fail-closed 拒绝并写审计。与方案 C、第 73/91 行注释、代理日志字段同一轮，等 P1-02 和 GW-02 QA 结束后开工。
- CrudPage/api.ts 不改；web-legacy 规则列表加载出错不显示 code，登记为已知限制。
- 平台管理员选任意租户，一期不做，不新增后端接口。
- 不新建前端测试框架，web-legacy 以 tsc 加 vite build 通过为准。

decision-log (i)–(iv) 与上述要点一致。(i) 多写了「可导致内存无界增长」（来自 GW 此前报告，不改变裁定）。「同一轮、等 QA 结束」写在 18:14（L314），未重复写在 18:12 条下，内容仍在同一节。会话摘录本身未带时钟，**18:12 这一时刻以 decision-log 记载为准**。

同会话中 Manager 关于 TC-GW-02-LOG 的原话（扩大范围到 `:110/:134/:145/:169`、统一 JSON 字段、本地 requestId、每分支测试、执行顺序）与 L313–315 一致。

### 5.2 TC-AUTO-02 18:16

QA 收到的原话：「TC-AUTO-02 收到，先不 commit。已让 AUTO 修建议 1 和 2：保留 500 fail-closed，登记错误码，统一错误体；update 命中 0 行时重新读取再判定，补单测。改完会再送你复验，复验时请确认提交范围不含 migrations.mjs 的 skill-manifest 行。」

decision-log L316–320 与之要点一致，并补充了错误码名 `TOOL_STATE_AUDIT_FAILED`、错误体 `{error:{code,message,requestId}}`、以及「方式同 sync」。原话「先不 commit」未逐字写入，但「改完重新送 QA」「提交时不带 migrations.mjs 里 skill-manifest 那一行」已覆盖提交约束。

## 6. §13.4 条件解除

上一份 QA 报告 `qa-sec05-s13-reverify-2026-11-13.md` 将 §13.4 判为有条件 PASS，条件是：18:14 仅 SEC 转述、decision-log 未见，「已给 GW 开卡」无独立卡号。本轮上述条件已消除。§13.1–13.4 文档与出处升为 **PASS**。代理日志「条件尚未满足」仍是卡 TC-GW-02-LOG 的验收条件，不是本轮文档复验的遗留条件。

## 7. 现在可提交的 SEC 文件清单

以 `git status --porcelain` 为准；并核对本轮及此前 SEC-03 / 更正注二 / SEC-05 所涉文件在 HEAD=`611a0b8` 与工作区的 SHA256。

### 7.1 本轮尚未提交、可以提交

| 文件 | porcelain | 当前 SHA256（全长） | QA 复验 | 哈希是否等于复验时 |
|---|---|---|---|---|
| `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md` | `??`（从未进库） | `7C544E307430B99083C10F47C9BB34CDFC84B188339B841E32D095AABC6E73DF` | 是（本报告；含 L365） | 是（以本报告最新哈希为准；上一份 `qa-sec05-s13-reverify` 所核为 bak-sec05d / `117962AF…1811`，缺 L365，勿用旧哈希） |
| `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` | `M` | `8575B8381DE8F70DD055D2BBD7A85B2B003D8E4CEE66A737B17145BAE1547A26` | 是（本报告） | 是。HEAD 仍为 `E67DEEBC…F298`（611a0b8 版本），本轮只追加 18:12–18:16 节，**可与上款一并提交** |

可选（QA 产物，非 SEC 正文，勿与无关脏文件混提）：

- `.tasks/review/EAAGP-003/qa-sec05-s13-reverify-2026-11-13.md`（`??`，`152F9CE90C5871F877C312E327917E781D9AB19BE0F5AAA7D5E24C0FDAFB8773`，与写成时一致）。该报告仍写有 §13.4 有条件 PASS，**以本报告解除条件为准**。
- 本报告写成后亦为未跟踪文件，可作为 QA 复验记录一并或稍后提交。

### 7.2 已随 `611a0b8` 提交、工作区无需再提

下列 `git status` 为干净，工作区 SHA256 与 QA 复验时相同，且等于 HEAD：

| 文件 | SHA256 | 对应 QA 报告 |
|---|---|---|
| `EAAGP-003/action-registry.json` | `077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194` | `qa-sec03-cancelscope2-reverify-2026-11-13.md`、`qa-sec05-s13-reverify-2026-11-13.md` |
| `EAAGP-003/action-registry.schema.json` | `CB50D1DC7C9F90248BB9513700BCC12F04415148ED7902A0879B4F1BFAA3994A` | 同上（SEC-03） |
| `EAAGP-003/permission-matrix.md` | `766F1BDD7BBF577AF90806434723B9EB0ED043DB23788680E74BA9E37CB47032` | 同上（含 §5/§6 及 L363） |
| `EAAGP-003/task-order.md` | `F566CB314EE25ADE2C0659FA6CA164462B6B63BD0282071456BFFCE1602D6F8A` | 更正注二（SEC 只追加 L165–176） |
| `EAAGP-003/t4-cgate-delivery-report.md` | `63C11C441BC1E11C48B4090BF202167C1336CBB2F3BD1037AF5BBE67C7EEA2CA` | SEC-03（§7 措辞更正） |
| `EAAGP-004-v2/architect/contract-rework/final-round/p1-review-gate.md` | `2F35F002F37BE923DC5620B69FF0B5A023561399A440DAB41A3DD150478C0AED` | SEC-03 |
| `EAAGP-003/qa-sec03-cancelscope2-reverify-2026-11-13.md` | `8796E057E8D39F7C8714A90667142B3296F8E7005670C5DE60A81F1FF1AB2CA3` | 该报告自身 |
| `EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md` | `94BA33D9496419AD74B0355D76F1DA8EAC6F9EED5DAE7D7FA2CE1D6FDADEF779` | 含 QA L3 更正注 |

**checklist（多模块追加，已提交，不要重提工作区文件）：**

- `.tasks/review/EAAGP-003/human-decision-checklist.md`：`git status` 干净。工作区 SHA256 `DAE57EADF0742F870B20F649E5FBB49C2215ADD507763225843116AFFDF49ECC`（混合换行：294 行 CRLF + 37 行 LF），与更正注二复验时相同。HEAD 库内 blob 为 `353584EC1164AC611E4D10A8614BA181564497D04E2EA7582272B4494EA1C09F`（全部 LF）。将两端归一化为 LF 后**正文逐字相同**，`git diff` 为空。差异只是换行。文件中既有 SEC 更正注二（L306–317），也有 Architect D-20（L318–331），**已在 611a0b8 一并入库**，不要为了「只交 SEC 段」去改写或重提该工作区副本。

### 7.3 不该夹带

- **所有备份**：`*.bak-20261113-*`（含 registry/schema/checklist/reconcile/decision-log 备份，以及 `sec-f1-f3-…md.bak-20261113-qa-l3`）。
- **QA 证据目录**：`.tasks/review/EAAGP-003/evidence-qa-sec03-20261113/`（及其中 sandbox、临时脚本）。
- **`governance/db/migrations.mjs`**（`M`，当前 SHA256 `B733A26F894F68BE76E64EB7228B2C91D80640CB84C5E0466D15AFB82287F463`）：按 18:16 裁定，提交范围**不得**含其中的 skill-manifest 行；本清单也不得把该文件并入 SEC 提交。
- **机读脚本改写的 003 结果文件**（`M`，非本轮 SEC 送验正文）：`adr-contract-drafts.md`、`data-contracts.schema.json`、`data-structures.md`、`manager-design-acceptance-results.json`、`scenario-validation-report.md`、`verification-guide.md`。不要夹带。
- **其他模块未提交文件**：如 `governance/src/gateway.ts`、`skill-studio.ts`、`web-legacy/…`、`deploy/egress-proxy/README.md`、`EAAGP-004-v2/gw/*`、`pd-auto/*`、`pd-flt/*`、AUTO/FLT/RUN 测试与文档等。
- **其他未跟踪、非本轮 SEC-05 交付**：如 `idempotency-vector-mkt-draft.json`、`migration-sequence-extension-proposal.json`、`qa-t4-cgate.md`，不要顺手塞进这次提交。

## 8. 合规

只读被验文件与备份；只新建本报告与证据摘录。未 commit / push。未跑 PG 测试。
