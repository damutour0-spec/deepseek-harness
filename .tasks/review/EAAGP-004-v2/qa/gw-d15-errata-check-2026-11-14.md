# TC-P1-CLOSE-QA-06：GW O1/O2 勘误复验报告（GW 勘误复验）

- 日期：2026-11-14（Asia/Shanghai）
- 执行：QA 模块（只读复验，不提交、不改被审文件）
- 卡号说明：Manager 原编 TC-P1-CLOSE-QA-05，与 RUN-01 复验卡重号，已改为 TC-P1-CLOSE-QA-06。
- 基线：HEAD `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`（开始、结束各核一次，均一致）
- 被审文件（相对 `.tasks/review/EAAGP-004-v2/`）：
  - A：`gw/GW-D15-live-env-test-plan-2026-11-13.md`，新增 §10.10（L296–331）
  - B：`gw/GW-deploy-notes-2026-11-13.md`，新增 L219
- 上游：`qa/gw-d15-plan-append-check-2026-11-14.md` §8 O1（L126）、O2（L127）

## 1. 结论

**有条件 PASS。**

- 核查项 1（只追加、编码格式）：PASS。
- 核查项 2（O1 错误码与代码对照）：PASS。三种场景的状态码、错误码、行号与 HEAD 代码一致；有一处非阻断的遗漏（token 过期后的结果），见 §3.4。
- 核查项 3（O2「CA 切片 CA-7」）：**不通过**。两份指定文件里都没有 CA-0～CA-8 的切片编号，全仓库唯一出现「CA-7」的地方就是这次 GW 勘误本身（A L327、L331，B L219）。这个编号没有出处，不能确认哪一片负责信任根的配置和分发。
- 核查项 4：A、B 可以并入文档批，**前提是先满足 §5 条件 C1**（更正「CA 切片 CA-7」）。

## 2. 核查项 1：哈希、字节数、只追加

独立计算（PowerShell `Get-FileHash` / `[IO.File]::ReadAllBytes`，严格 UTF-8 解码）：

| 文件 | SHA256 | 字节 | 行数 | BOM | CR | U+FFFD | 结尾 LF | 与申报 |
|---|---|---|---|---|---|---|---|---|
| A 现文 | 81711f57f328f9168a46a5e16cd791a8bcdb737bde1f2eff97e7419d10968ae7 | 35334 | 331 | 无 | 无 | 无 | 是 | 一致 |
| A `.bak-20261114-gw01c` | 589ae98f5a85fd015b1eb7244b6e26ffb1971d4512951265ae27d7abf2839e21 | 32366 | 295 | 无 | 无 | 无 | 是 | 一致 |
| B 现文 | b546b4175757917422789327e4babb253514ba59df929ddb3dfee97f0b6b9670 | 20546 | 219 | 无 | 无 | 无 | 是 | 一致 |
| B `.bak-20261114-gw01c` | 74b588826aae733782b8ab6dbc89d29f87401cce708830d26d87062fa03c46cf | 20311 | 218 | 无 | 无 | 无 | 是 | 一致 |
| B `.bak-20261114-gw01` | 4960a89d24f1a5de12995504f44f60089a4c6d683a6cc53ecdd51b389986aadd | 18381 | 205 | 无 | 无 | 无 | 是 | — |

前缀与删除行：
- A：`.bak-20261114-gw01c` 是现文的逐字节前缀（True）。`git diff --no-index --numstat` 备份→现文为 `36 0`，即 L296–331 共 36 行新增、0 删除。A 在 HEAD 中未跟踪（`git status` 为 `??`），所以没有 HEAD numstat；链路上 `.bak-20261114-gw01`（fb9e1324…/20775）、`.bak-20261114-gw01b`（76e453bb…/31397）也都是 gw01c 的逐字节前缀。
- B：`.bak-20261114-gw01c` 是现文的逐字节前缀（True）。`--no-index --numstat` 为 `1 0`（仅 L219）。HEAD blob（`git ls-tree`）为 `f03384b2cd04faab52ae810569844f7a6d52b5a3`；`git hash-object .bak-20261114-gw01` 也是 `f03384b2…`，二者相等。`.bak-20261114-gw01` 是 gw01c 的逐字节前缀；`git diff --numstat HEAD` 为 `14 0`（L206–219，0 删除）。

结论：PASS。

## 3. 核查项 2：O1 与 HEAD 版 `governance/src/fleet-v1.ts` 对照

依据 `git show HEAD:governance/src/fleet-v1.ts`。工作区该文件有 RUN-01 未提交改动（`numstat 16 1`），对应行确实顺延 1 行：工作区 :117/:119/:122–123/:125 与 HEAD :116/:118/:121–122/:124 内容逐字相同。所以勘误 A L305 所写「工作区顺延 1 行」属实。

### 3.1 相关代码（HEAD）

- :88–104 `POST /api/v1/enrollment-tokens`：:100 INSERT `node_id = b.nodeId ?? null`（签发时可以预绑定节点，也可以不绑），:93 作废同节点未用 token。
- :111 `!b.id` → 400 `NODE_ID_REQUIRED`（所以进入后续判断时 `b.id` 一定为真值）。
- :116 `token.node_id && token.node_id !== b.id` → 401 `TOKEN_NODE_MISMATCH`。
- :117 注释：「幂等重注册只允许同一节点 + 同一证书；换证书必须签发新的一次性 token。」
- :118 `token.used && token.node_id !== b.id` → 401 `TOKEN_USED`。
- :119 `expires_at < now` → 401 `TOKEN_EXPIRED`。
- :120 读 `node.certificate_fingerprint`。
- :121–122 `token.used && 已登记指纹 !== 本次指纹` → 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`。
- :124 `UPDATE enrollment_tokens SET used=true, node_id=$2`（同一条 UPDATE 同时写入 `used` 和 `node_id`，即 `b.id`）。
- :125–132 `INSERT … ON CONFLICT (id) DO UPDATE` 节点行，返回 200。
- 表结构 `governance/db/migration-v31-mtls.sql:3–10`：`node_id TEXT`（可空、无外键、无 CHECK），`used BOOLEAN NOT NULL DEFAULT false`。HEAD 中对 `enrollment_tokens` 的写入只有 `fleet-v1.ts:93/:100/:124` 三处（`git grep`）。

### 3.2 三种场景逐一核对

| 场景 | 勘误所写（A L316–318） | 代码推演（HEAD） | 结果 |
|---|---|---|---|
| (a) 另一节点重放已用 token | :116 先命中 → 401 `TOKEN_NODE_MISMATCH`，走不到 :118 | 首次使用时 :124 写入 `node_id=首节点`；另一节点 `b.id≠node_id`，并且 `node_id` 为真值，所以 :116 命中，返回 401 `TOKEN_NODE_MISMATCH`。:116 在 :119 之前，过期与否都是这个结果 | 一致 |
| (b1) 同一节点换证书重放 | :116、:118 不命中；:121–122 → 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN` | `node_id===b.id`，:116、:118 不命中；token 未过期时 :121 `used=true` 且指纹不同 → 403 | 一致（过期情形见 §3.4） |
| (b2) 同一节点同一证书重放 | :116/:118/:121 均不命中，幂等成功 | 三处都不命中；:124 重写同值，:125–132 ON CONFLICT 更新 `last_seen`，返回 200 | 一致（过期情形见 §3.4） |

状态码、错误码、行号（:116、:118、:121–122、:124、:117 注释）与代码全部一致。勘误 A L307–310 对四处代码的描述准确。

辅证（HEAD `governance/scripts/mtls-live-check.mjs`，未运行，只读）：
- :131–133 同一 token、同一证书连续两次注册都返回 200（`sameCertificateRestartIdempotent`），支持 (b2)。
- :151 同一 token 换 `node-a-v2` 证书返回 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`，支持 (b1)。
- :158–159 换证书需要新 token，新 token 返回 200。
- HEAD 中没有任何测试或脚本断言 `TOKEN_NODE_MISMATCH` 或 `TOKEN_USED`（`git grep` 只在 `fleet-v1.ts` 命中）。(a) 只有代码推演支持，没有测试覆盖。

### 3.3 :118 `TOKEN_USED` 是否可达

推理：要到达 :118 并命中，必须先通过 :116，也就是 `!(node_id 为真值 && node_id !== b.id)`，即 `node_id` 为假值（NULL 或空串）或 `node_id === b.id`。:118 还要求 `node_id !== b.id`，`b.id` 又已经由 :111 保证为真值，所以 `node_id === b.id` 不可能成立。命中 :118 的唯一条件是：**`used = true` 且 `node_id` 为 NULL 或空串**。

正常数据下不可达：HEAD 中唯一把 `used` 置为 true 的写入是 :124，它在同一条 UPDATE 里把 `node_id` 写成 `b.id`（真值）。所以凡是 `used=true` 的行，`node_id` 一定是非空真值。:93 只改 `expires_at`，:100 插入时 `used` 取默认值 false。

可能让它可达的异常数据：表上没有 `CHECK (NOT used OR node_id IS NOT NULL)` 之类的约束，所以人工 SQL、外部脚本或迁移把某行写成 `used=true, node_id=NULL`（或 `''`）时，:118 会命中，返回 401 `TOKEN_USED`。HEAD 代码路径本身不会产生这种数据。

所以勘误 A L322「正常数据下 `TOKEN_USED`（:118）走不到」成立。

### 3.4 非阻断遗漏：token 过期后的结果

:119 `TOKEN_EXPIRED` 位于 :121 之前，并且 token 用过以后 `expires_at` 不会被延长（默认 TTL 为 3600 秒，:97）。所以：
- (b1)、(b2) 只在 token 有效期内分别得到 403、200；**过期后两者都返回 401 `TOKEN_EXPIRED`**。
- (a) 不受影响（:116 在 :119 之前）。

勘误 A L318 写 (b2)「按幂等重注册成功」、L321「同一节点重放同一 token 不会返回 `TOKEN_USED`」，都没有写有效期这个前提。L321 本身仍然正确，L318 不够完整。PCA-03 的错误码本来就「以 SEC/CA 文档为准」（L303、L323），所以不阻断。建议 GW 日后在勘误里补一句「(b1)/(b2) 仅在 token 有效期内；过期后为 401 `TOKEN_EXPIRED`（:119）」。

结论：PASS（附观察项 O-a）。

## 4. 核查项 3：O2「CA 切片 CA-7」

### 4.1 指定文件核对

- `pd-flt/enterprise-ca-mtls-onboarding.md`：用 `rg --hidden` 定位到唯一的现行路径 `.tasks/review/EAAGP-004-v2/pd-flt/enterprise-ca-mtls-onboarding.md`（其余命中都是 qa 临时树或 sandbox 副本）。SHA256 `616f8b1c104b6c265953112e414ae608d251ceaac2a0b7f0ddadb6b6f760fb5e` / 26032 B，与申报前缀 616f8b1c 一致。工作区相对 HEAD `numstat 15 0`。
  - 文中带 CA 编号的只有 FLT 测试用例 TC-CA-01～07（:209 正常握手、:216 非企业 CA 证书拒绝、:223 过期证书、:230 已吊销证书、:237 tenant 不匹配、:244 轮换不中断、:252 CA 不可达时 fail-closed）。这些是测试用例，不是实现切片，而且没有 TC-CA-00 或 TC-CA-08。
  - §11（:294–305）是平台 CA 一期口径，没有切片编号。
- `project-plan-2026-11-13.md` §10（:123–132）：SHA256 `9a819aef9e5782d19661310430f9d6a29410a033fa1066bac4e44981cb89ff8c` / 16104 B，工作区相对 HEAD `numstat 11 0`。
  - **没有 CA-0～CA-8 编号。** :131 原文：「TC-P1-CLOSE-CA-01 第一步（盘点与文档追加）已做；**实现切片待 Manager 与 li 确认范围后另行开工**。」也就是说切片还没有划分和编号。
  - :130 列出的未实现项是「节点 CSR 生成、平台 CA 签发、证书记录、自动轮换与双证并行、节点证书吊销与 SEC 广播」，没有单列「信任根配置与分发」。
  - :132「待 li 拍板」里有「平台 CA 根私钥托管方式」，但没有编号。

两份文件在这一点上口径一致：都没有切片编号。不存在两份文件互相矛盾的问题。

### 4.2 全仓库检索

`rg --hidden --pcre2 '(?<![A-Z-])CA-0?[0-9]\b'`（排除 node_modules、tmp-tree、sandbox-*）在全仓库只命中 3 处，全部来自本次 GW 勘误：
- A L327：「信任根怎么配置，待 CA 切片 CA-7 定。」
- A L331：「两行中“待 SEC/CA 文档确定”的部分，按“待 CA 切片 CA-7 定”理解。」
- B L219：「……信任根怎么配置，待 CA 切片 CA-7 定。」

decision-log、adopted-decisions 和 Manager 记忆里也都没有 CA-0～CA-8 的定义。

### 4.3 判定

- **「CA-7」没有出处**，无法按编号列出 CA-0～CA-8 的职责，也就无法给出「正确编号」：仓库里根本还没有这套编号。
- 信任根的归属和分发，仓库里现有的依据是：
  - `decisions/adopted-decisions.md:47` N4「节点信任根归 SEC（OQ-42 扩展）」
  - `decisions/consolidated-summary.md:165` N4
  - `architect/contract-rework/b4-b7-b8/trust-root-contract.md:237` §4「mTLS 客户端信任锚：签发 / 轮换 / 吊销 / 分发」
  - 原文 A L222、B L212「待 SEC/CA 文档确定」
- 上游 QA 建议（`qa/gw-d15-plan-append-check-2026-11-14.md:127`）的措辞是「……是否作为部署方式**待 SEC/CA 文档定**」，并没有提出切片编号。GW 把它换成「CA 切片 CA-7」，并且在 A L331 明确把原文的「待 SEC/CA 文档确定」**改指**这个不存在的编号。这样做把有出处的指向换成了无出处的指向，属于实质性错误。
- O2 的其余内容符合 decision-log :398 与上游 O2 建议：A L327 前半句「人工配置 PEM / `MTLS_CA_FILE` 本身不构成试点准入」、L329「候选配置方式之一，不代表已定」、L330「并不禁止试点部署使用该配置键指向平台 CA 根」。

结论：不通过（仅限「CA 切片 CA-7」这个编号；O2 的其余措辞通过）。

## 5. 核查项 4：能否并入文档批

**有条件可以并入。** 条件：

- **C1（阻断）**：先由 GW 再追加一条勘误（先建新备份，只追加），在 A 和 B 两处把「待 CA 切片 CA-7 定」更正为有出处的表述。建议写成：「待 SEC/CA 文档确定（信任根归 SEC，见 `decisions/adopted-decisions.md:47` N4；信任锚分发见 `architect/contract-rework/b4-b7-b8/trust-root-contract.md` §4；平台 CA 实现切片编号待 Manager 与 li 确认范围后另定，见 `project-plan-2026-11-13.md:131`）」。
  - 如果 Manager 确实另有 CA-0～CA-8 切片表，就要先把它写进 decision-log 或 project-plan §10 入库，并确认 CA-7 就是负责信任根配置与分发的那一片，然后由 QA 复核。
  - 无论走哪条路，都要 QA 复核新哈希后才能提交。不要把 A L327/L331、B L219 原样入库，否则文档里会留下指向不存在对象的引用。
- O-a（非阻断，可以和 C1 一起补）：在 O1 里补上「(b1)/(b2) 仅在 token 有效期内；过期后为 401 `TOKEN_EXPIRED`（`fleet-v1.ts:119`）」。

A 的 O1 部分（L297–323）和 O2 的非编号部分本身没有问题。A、B 都没有删改前文。

## 6. 不符之处汇总

1. 「CA 切片 CA-7」没有出处（A L327、L331，B L219）。两份指定文件和全仓库都没有 CA-0～CA-8 编号；project-plan :131 写明实现切片尚未划分。**阻断，见 C1。**
2. O1 (b1)/(b2) 没有写 token 有效期这个前提；过期后实际返回 401 `TOKEN_EXPIRED`（`fleet-v1.ts:119` 早于 :121）。非阻断。
3. 哈希、字节数、备份链、只追加、编码格式全部与申报一致，无不符。

## 7. 执行说明

- 全程只读。只新建本报告；没有改动被审文件或代码；没有执行 add、commit、push、fetch、stash、reset、checkout、worktree；git 都加了 `-c core.autocrlf=false`。
- 没有运行测试，`mtls-live-check.mjs` 只作代码辅证。
- 结束时复核 HEAD 仍为 `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`。
