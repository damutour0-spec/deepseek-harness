# TC-P1-CLOSE-QA-09：dsh／T4-CGATE 代码批独立复验（只读）

- 日期：2026-11-14（Asia/Shanghai，UTC+8），执行时段约 02:31–02:55
- 执行：QA模块（独立复验执行器），全程只读，不提交
- 基线：HEAD `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`，分支 `feat/eaagp001-ontology-skill`；开始、结束各核一次，均一致
- 环境：Windows（DESKTOP-FM5A8SQ），Python 3.15.1（系统自带），未使用 node，未涉及嵌入式 PG
- 证据目录（只新建）：`.tasks/review/EAAGP-004-v2/qa/evidence-qa09-20261114/`

## 0. 结论

**有条件 PASS。** 这 10 个文件**可以同批提交**，条件是满足 §7 的前置条件。

- 10 个文件的 SHA256 和字节数与申报全部一致。
- 「纯 HEAD」副本中 003 按预期崩溃（`ACTION_INVALID_CANONICAL`，退出码 1）。「HEAD＋10 个文件」副本中三域 run_validation、cross-domain 检查、003 manager-design-acceptance-check 全部通过，退出码均为 0。
- 改动都在 T4-CGATE（C-01～C-07）和 DSH-01 范围内，未发现无关改动。
- MKT 向量：8 个实算向量独立重算全部一致。
- dsh 口径：5 处正则和枚举与 `action-registry.schema.json:50-51` 完全一致。

有条件的原因（均不阻塞代码正确性）：
1. **CRLF 入库方式**（必须满足）：3 个候选文件在工作区是 CRLF，必须按系统级 `core.autocrlf=true` 规范化成 LF 再入库，不能用 `-c core.autocrlf=false` 提交。详见 §7。
2. **文档数字过期**（建议后续追加勘误，不阻塞）：
   - `EAAGP-003/verification-guide.md:11`、`:20` 写的是「171 个 Action」，但 HEAD 注册表现为 180 个（SEC-03 已在 611a0b8 入库）。
   - `EAAGP-003/adr-contract-drafts.md:100` 写「登记 9 个 requestHash 实算向量」，实际是 8 个实算加 1 个 legacy 隔离向量。
   - `data-structures.md` §5.1 写「`requestHash` 全部由 …digest 实算」，同样不准确。
   - 以上对应原文都在候选改动内。

## 1. 哈希、numstat、编码

### 1.1 哈希与字节（PC 实测，全部与申报一致）

| # | 文件（`.tasks/review/` 下） | SHA256 | 字节 | 申报 | BOM | CR | U+FFFD | 末尾 LF | 状态 |
|---|---|---|---|---|---|---|---|---|---|
| A1 | validation/sec_scenarios.py | 9966ba6b02ce587588a07d87dfdcca4af77904ccbf992965430d4188809ae5f1 | 49199 | 一致 | 无 | 0 | 无 | 是 | M |
| A2 | cross-domain-joint-review-check.py | d8fad7284e0711e21067c447184a3ea028cb0a0f0367eca32c2b22aaaef3338c | 17469 | 一致 | 无 | 0 | 无 | 是 | M |
| A3 | EAAGP-003/data-contracts.schema.json | 6af27983bb1259b108a412e045622d82f67c088f41dda5a0c5d587962d14686d | 24021 | 一致 | 无 | 0 | 无 | 是 | M |
| A4 | EAAGP-003/data-structures.md | acf2912352cec4184e25c83829e4b1ac3d2ad99062b40dd6be6e61d8ef6af0b6 | 26903 | 一致 | 无 | 0 | 无 | 是 | M |
| A5 | EAAGP-003/adr-contract-drafts.md | f888a11efbf7d23d20849759f139f4f73eecc10ecccaadf098f088e4d1ec58f4 | 15264 | 一致 | 无 | 0 | 无 | 是 | M |
| A6 | EAAGP-003/verification-guide.md | a2b5459f6a335274dc032018c4ecf9f402a798b782c2e52c8572d6a8ae668ce2 | 5089 | 一致 | 无 | **51（全 CRLF）** | 无 | 是 | M |
| B1 | EAAGP-003/idempotency-vector-mkt-draft.json | 55b6e2c885fc36cfeabb5688e9e7b80a0d5f5ae8fb39bc44e6f520821878440c | 14016 | 一致 | 无 | **406（全 CRLF）** | 无 | 是 | ?? |
| B2 | EAAGP-003/migration-sequence-extension-proposal.json | a69fb4cd66e97d328892796fa74c8fb77484f83ebb1e7a52e6274dd7500318ce | 6711 | 一致 | 无 | 0 | 无 | 是 | ?? |
| D1 | validation/ast_scenarios.py | ae6cadc5663a852b2ce65f50f40e9d731a62770768cfe0045bf82f28e56c1e3b | 31448 | 一致 | 无 | 0 | 无 | 是 | M |
| D2 | EAAGP-002/data-contracts.schema.json | 47f5749cd9e9cc3a28e5dfb598e2a1023e5fd2e2992306c8f6bb8090037ad45f | 77047 | 一致 | 无 | **3070（全 CRLF）** | 无 | 是 | M |

去掉 CR 后的哈希（也就是规范化后入库的内容）：
- D2：工作区字节 `47f5749c…`/77047（**申报值对应的是工作区字节**）。去 CR 后为 `c45ade2c5f3841a53e5cb3f2b85228d8fb90f05a1d4a6817df0e9e1b6f2e1dc8`/73977。
- A6：去 CR 后为 `63ce5f058a594f1161a007e302342834f25da4ee459da51300cee2a26d7bec22`/5038。
- B1：去 CR 后为 `235eba6111ea9d3054f00dc734da336117329edac22fc4aff693f63bc73cc309`/13610。

`git ls-files --eol`：D2 和 A6 是 `i/lf w/crlf`，其余已跟踪文件是 `i/lf w/lf`。`core.autocrlf=true` 来自 `file:C:/Program Files/Git/etc/gitconfig`（系统级），不是仓库配置。

### 1.2 numstat（相对 HEAD，`-c core.autocrlf=false`）

```
3070 3070 EAAGP-002/data-contracts.schema.json   ← --ignore-cr-at-eol 后为 1 1
  23    0 EAAGP-003/adr-contract-drafts.md
  76   11 EAAGP-003/data-contracts.schema.json
  65    6 EAAGP-003/data-structures.md
  51   50 EAAGP-003/verification-guide.md         ← --ignore-cr-at-eol 后为 3 2
   1    1 cross-domain-joint-review-check.py
   1    1 validation/ast_scenarios.py
   2    2 validation/sec_scenarios.py
```

### 1.3 备份等于 HEAD

- `validation/ast_scenarios.py.bak-20261114-dsh01`：`a92192a2…`/31444，与 HEAD blob `02613df9` 的 SHA256 和字节逐字节相等（`hash-object --no-filters` = `02613df9…`）。
- `EAAGP-002/data-contracts.schema.json.bak-20261114-dsh01`：工作区字节 `b08c0b63…`/77043（CRLF）。去 CR 后为 `5775ebf1…`/73973，等于 HEAD blob `6dfad099` 的 SHA256；按 autocrlf=true 过滤后 hash-object 也等于 `6dfad099…`。因此**备份等于 HEAD 检出态**。

### 1.4 主要 diff 块（`--ignore-cr-at-eol`）

**sec_scenarios.py**
- `:22`：`ACTION_PATTERN` 加入 `|dsh`。
- `:749`：SEC-19 摘要里的硬编码「132」改为 `len(CANONICAL_ACTIONS)`，与 `t4-cgate-delivery-report.md:20`、`:71` 一致。

**cross-domain-joint-review-check.py**
- `:57`：`canonical_pattern` 加入 `dsh`。这个模式只用于 AST/RBR 动作清单和共享动作（`:78-81`、`:178`），所以本改动只是保持一致，不改变当前判定。
- 依据：`t4-cgate-delivery-report.md:21`（「Manager 确认、授权 A」，仅某模块转述，本卡未到 decision-log 核实）。

**EAAGP-003/data-contracts.schema.json**
- principal：`schemaVersion` 由 const 改为 enum v1/v2；kind 增加 `org-position`／`dsh-resource`；authn.method 增加 `dsh-resource-attestation`；新增 3 个可选字段。
- decision：新增 v2 及 5 个可选字段，其中 `action` 模式含 dsh（:115）。
- approvalRequest：kind 由 4 个扩为 7 个；`action` 模式含 dsh（:129）。
- 新增 3 个 `approvalPayloadMarket*` 定义。
- idempotency `actorKind`（:276）和 audit `actorType`（:366）同步加入 2 个新主体。
- 以上全部属于 C-01／C-02／C-03／C-05。

**EAAGP-003/data-structures.md**
- 新增 §2／§2.2 Principal／Decision v2、§3.1.1 三类市场审批 payload、§3.3 RBR＋AST digest 双绑定（C-06）、§5.1 MKT/DSH 向量（C-05）。
- 新增 actor_kind／actorType 同步说明。

**EAAGP-003/adr-contract-drafts.md**
- 纯新增 23 行：SEC-ADR-10～14 索引、§10 两段（C-05／C-07）、§12 提案表。状态为 `PROPOSED_NOT_REGISTERED`。

**EAAGP-003/verification-guide.md**
- 有效改动 3+/2-：第 1 行「132」改为「171」并标注 dsh／退役；第 6 行加上 MKT 草案；新增第 10 行（T4-CGATE 增量）。
- 其余行只是 CRLF 差异。

**validation/ast_scenarios.py**
- `:13`：`CANONICAL_PATTERN` 加入 `|dsh`（DSH-01）。

**EAAGP-002/data-contracts.schema.json**
- `:1831`：action pattern 加入 `|dsh`（DSH-01）。忽略 CR 后只有这 1 行。

**结论：未发现与本批无关的改动。**

## 2. 归属是否合理

### 2.1 inputSha256 证据

仓库现有的 `cross-domain-joint-review-results.json`（`09fe8bfd…`/7962，CRLF，mtime 2026-11-12 11:06:46，`executedAt` 2026-11-12T11:06:46+08:00）中，`inputSha256` 记录：

| 输入 | 结果文件记录 | 当前文件 | 判断 |
|---|---|---|---|
| EAAGP-003/data-contracts.schema.json | `6af27983…` | 候选 A3 = `6af27983…`；HEAD = `b3f0c3a7…` | A3 在 11-12 T4-CGATE 时已定型，之后未变 |
| EAAGP-003/data-structures.md | `acf29123…` | 候选 A4 = `acf29123…`；HEAD 结果文件记录为 `b87b4d55…` | 同上 |
| EAAGP-002/data-contracts.schema.json | `b08c0b63…` | = DSH-01 备份（HEAD 检出态）；候选 D2 = `47f5749c…` | 11-12 时 002 schema 还没改。D2 是 11-14 的 DSH-01 改动 |

旁证：
- A 组文件 mtime 集中在 2026-11-12 09:35–10:01（sec_scenarios 09:49:59、cross-check 09:35:58、003 schema 09:47:00、data-structures 09:57:50、adr 10:00:38、verification-guide 10:00:57、mkt 草案 09:56:11、migration 提案 09:59:52）。
- DSH-01 两个文件 mtime 都是 2026-11-14 02:01:54。
- 已入库的 `t4-cgate-delivery-report.md:20-21`、`:71` 明确列出 sec_scenarios 和 cross-check 的改动。`:93` 把 `EAAGP-002/data-contracts.schema.json:1831` 和 `ast_scenarios.py:13` 登记为「残留，本任务无权修改」，正是 DSH-01 的范围。

**结论：A＋B 组属于 T4-CGATE，D1＋D2 属于 DSH-01，划分清楚、没有交叉。**

注册表历史：`df79eb7`、`611a0b8~1` 都是 132 个 Action。`611a0b8`（2026-11-13 18:15:02 +0800）一次入库到 180 个（T4-CGATE 132→171，加上 SEC-03 171→180，见 `sec-03-reconcile-2026-11-13.md:25`），dsh 共 4 个（含 `dsh.version.check`）。正是这次入库造成「HEAD 注册表含 dsh、HEAD sec_scenarios 不含 dsh」的断层。

### 2.2 仓库现有结果文件 mtime（C 组，复验前后未变）

| 文件 | SHA256 前 16 | 字节 | mtime |
|---|---|---|---|
| validation/results/EAAGP-001.json | c8bca4db543a5f51 | 5046 | 2026-11-12 10:30:21 |
| validation/results/EAAGP-002.json | 38f6425db4bc8dfb | 5992 | 2026-11-12 10:30:21 |
| validation/results/EAAGP-003.json | f34492a6f9483c33 | 7278 | 2026-11-12 10:30:21 |
| cross-domain-joint-review-results.json | 09fe8bfd376a29fb | 7962 | 2026-11-12 11:06:46（registryActionCount=171，过期） |
| EAAGP-003/manager-design-acceptance-results.json | 71fa4b8de524b4ee | 5253 | 2026-11-12 10:30:53 |
| EAAGP-003/scenario-validation-report.md | a96936108d581485 | 5347 | 2026-11-12 10:30:21 |

## 3. 校验对照（只在副本中运行）

### 3.1 副本构建

- `git -c core.autocrlf=false archive --format=tar HEAD` 导出到 `%TEMP%\qa09-head.tar`（56,104,960 B），用 Python tarfile（UTF-8 文件名）解到 `%TEMP%\qa09-head` 和 `%TEMP%\qa09-cand`。
- 每个副本 1360 个文件，与 `git ls-tree -r HEAD` 的 1360 条一致，含 docs/、governance/ 等完整树。
- 最初用 bsdtar 解包时，13 个中文文件名解不出来，已删掉重来，改用 Python 全量解包。
- 候选副本按工作区字节逐个覆盖 10 个文件，覆盖后哈希前缀逐一核对与 §1.1 一致。
- 环境：`PYTHONUTF8=1`、`PYTHONDONTWRITEBYTECODE=1`。

### 3.2 对照表

| 检查 | 纯 HEAD | HEAD＋10 个文件（工作区字节） | HEAD＋10 个文件（CRLF→LF 规范化） |
|---|---|---|---|
| run_validation EAAGP-001 | schema 4/4，场景 14/14，PASS，exit 0 | 4/4，14/14，PASS，exit 0 | 4/4，14/14，exit 0 |
| run_validation EAAGP-002 | 4/4，13/13，PASS，exit 0 | 4/4，13/13，PASS，exit 0 | 4/4，13/13，exit 0 |
| run_validation EAAGP-003 | **崩溃**：`sec_scenarios.py:59` 在 `load_registry` 抛 `ValueError: ACTION_INVALID_CANONICAL`（由 `:76` 模块加载触发），exit 1，未写结果 | **4/4，22/22，PASS，exit 0**（SEC-19 摘要为「180 个 Action」） | 4/4，22/22，exit 0 |
| cross-domain-joint-review-check | DESIGN_ALIGNED，C-01～C-07 7/7，open 0，exit 0 | DESIGN_ALIGNED，7/7，open 0，exit 0 | 7/7，exit 0（见 §3.4 注 2） |
| EAAGP-003 manager-design-acceptance-check | **CHANGES_REQUIRED**，P1=0 P2=0，exit 1。唯一 FAIL：MGR-SEC-08 链接检查，223 条中 2 条断链（`t4-cgate-delivery-report.md -> ./idempotency-vector-mkt-draft.json`、`-> ./migration-sequence-extension-proposal.json`） | **PASS**，P1=0 P2=0，MGR-SEC-08 239 条 0 断链，exit 0 | PASS，exit 0 |
| （参考，范围外）EAAGP-004 manager-design-acceptance-check | CHANGES_REQUIRED，P1=1（MGR-MKT-16：2308 条链接 100 条断链），exit 1 | 同左，exit 1（B 组修掉其中 2 条） | 未跑 |

### 3.3 C 组重新生成（候选副本，未写回仓库）

- `cross-domain-joint-review-results.json`（证据 `cand-cross-domain-joint-review-results.json`，`1fb7f678…`/7962）：overall `DESIGN_ALIGNED`，openCount 0，designAligned 7。C-01 中 registryActionCount **180**（仓库过期版为 171），astActionCount 38，rbrActionCount 29，无 invalid 或 unregistered。inputSha256 中 003 schema 为 `6af27983…`，002 schema 为 `47f5749c…`。
- 注册表域分布：ast 44、mkt 44、rbr 35、sec 29、run 9、fleet 8、kcx 7、**dsh 4**（register、attest、heartbeat、version.check），合计 180；retirements 4 条。
- `validation/results/EAAGP-001/002/003.json`（证据 `cand-results-*.json`）：001 4/4＋14/14，002 4/4＋13/13，003 4/4＋22/22，均为 PASS。
- `EAAGP-003/manager-design-acceptance-results.json`（证据 `cand-EAAGP-003-…`，`f87fc69e…`）：PASS，链接 239 条 0 断。
- 对照证据：`head-cross-domain-joint-review-results.json`（`25c80fc2…`）、`head-EAAGP-003-manager-design-acceptance-results.json`（`f081edcc…`）。
- 完整日志：`head-run.log`（`891b9016…`）、`cand-run.log`（`ed216a71…`）、`candlf-run.log`（`69390078…`）。

### 3.4 注意事项

1. 纯 HEAD 的 cross-domain 检查能通过，是因为它的 `canonical_pattern` 只校验 AST/RBR 动作清单，不逐条校验注册表。所以 A2 不是让 HEAD 通过的必要修复，作用是保持口径一致。
2. **执行顺序依赖（范围外，供 Manager 参考）**：cross-domain C-04 读 `EAAGP-004/manager-design-acceptance-results.json` 的 overallStatus。HEAD 入库版是 PASS（2026-11-09 16:30:09），但现在重跑 EAAGP-004 检查会得到 CHANGES_REQUIRED（100 条断链，大多指向不在 HEAD 中的 `approved/T4-*/task-order.md` 等），之后再跑 cross-domain，C-04 和 C-07 就会 FAIL。我在 LF 变体中第一次复跑时遇到了这种情况；从 HEAD 恢复两个 manager 结果文件后再跑，7/7 PASS。这个问题与本批 10 个文件无关，CRLF/LF 也不影响结果。但它说明「cross-domain 7/7」依赖一份过期的 EAAGP-004 结果文件，建议另开卡处理。
3. **是否依赖排除文件**：候选副本中 D 组（T4-CGATE task-order 工作区版、`qa-t4-cgate.md`）、C 组、E 组都保持 HEAD 原样或不存在，所有检查仍然通过，链接检查 0 断链。**候选文件不依赖任何被排除的文件。** 反过来，HEAD 中已入库的 `t4-cgate-delivery-report.md:53`、`:65` 依赖 B 组两个文件，B 组不提交的话 MGR-SEC-08 会继续 FAIL。
4. 上次 MGR-SEC-08 的副本失败，是因为副本只导出了部分树。这次导出了完整 HEAD 树，HEAD 副本里 MGR-SEC-08 的 2 条断链是真实断链（B 组未入库），不是假阴性。

## 4. MKT 向量

- 文件中 `vectors` 共 **9** 个。5 条 routeTemplates 对应的 Action（`mkt.grant.request`、`mkt.automation.subscribe`、`mkt.session.create`、`mkt.session.terminate`、`dsh.resource.register`）均已在注册表登记。
- 算法依据：文件中的 `hashAlgorithm` 是 `validation/common.py::digest`，即 `json.dumps(ensure_ascii=False, sort_keys=True, separators=(",",":"))` 经 UTF-8 编码后取 sha256，与 `sec_scenarios.py:789-790` 对 SEC 向量的算法相同（对整个 `request` 取 digest）。
- 独立重算：脚本见证据 `mkt-vector-recompute.py`（`546fa6ab…`）。

| 向量 | expected.requestHash | 重算一致 | setFields 排序后一致 | outcome |
|---|---|---|---|---|
| MKT-IDEM-01 SAME-KEY-SAME-PAYLOAD | sha256:271d096b72cd4592… | ✔ | ✔（数组已是字典序） | REPLAY_FIRST_RESPONSE |
| MKT-IDEM-02 SAME-KEY-DIFFERENT-PAYLOAD | sha256:563545ffa4a85d42… | ✔ | ✔ | CONFLICT |
| MKT-IDEM-03 CROSS-TENANT-ISOLATION | sha256:271d096b72cd4592…（与 01 同请求，scope 只换 tenant_b） | ✔ | ✔ | INDEPENDENT_RECORD |
| MKT-IDEM-04 V2-ACTOR-KIND-ISOLATION | sha256:9f62a02d0f6e4296…；3 个 scope 互不相同（human、org-position、dsh-resource） | ✔ | — | THREE_INDEPENDENT_RECORDS |
| MKT-IDEM-05 SESSION-CREATE-PRINCIPAL-ISOLATION | sha256:9f62a02d0f6e4296… | ✔ | — | INDEPENDENT_RECORD |
| MKT-IDEM-06 ROUTE-TEMPLATE-NORMALIZATION | sha256:b9432a48a006cfe8…；actualPaths 两条（带不带尾部 `/`）归一为 `/api/v1/market/sessions/:sessionId/terminate`，`pathParameters={"sessionId":"ses_001"}` | ✔ | — | SAME_CANONICAL_REQUEST |
| MKT-IDEM-07 DSH-REGISTER-RETRY-SAME-FINGERPRINT | sha256:0900e6f1120c83ca… | ✔ | — | REPLAY_FIRST_RESPONSE |
| MKT-IDEM-08 AUTOMATION-PARAMETER-CHANGE | sha256:e57c984fe4a609a1… | ✔ | — | CONFLICT |
| MKT-IDEM-09 LEGACY-INSTALL-KEY-QUARANTINE | 无 | 不适用 | — | LEGACY_QUARANTINED |

**8/8 实算一致。** 第 9 个不是实算，原因是：它描述的是 `market-install` 退役前的历史全局 key（`legacy.scope=GLOBAL_LEGACY`，tenantId、actorId、actorKind 都是 null，路由 `/api/v1/market/installs`）。这类记录没有六段键，也没有 canonical `request`，只断言「只读隔离、不猜主体、不回放、不并入新作用域」（`guessPrincipal/replayLegacyResponse/mergeIntoNewScope=false`）。这与 SEC 草案 IDEM-08 的设计相同（`sec_scenarios.py` 中 SEC-22 对 IDEM-08 也只断言 `legacy.tenantId is None`、`mergeIntoNewScope is False`）。

另外两点：
- 文档措辞：`adr-contract-drafts.md:100`「登记 9 个 requestHash 实算向量」和 `data-structures.md` §5.1「requestHash 全部由 … 实算」与实际（8 个实算＋1 个 legacy）不符，建议追加勘误。
- 现有校验脚本都不读 MKT 草案（rg 只在文档和 qa 报告中命中），所以它的正确性目前只有本次独立重算作证据。草案状态为 `PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY`，未冒充共享权威。

## 5. dsh 口径

基准：`EAAGP-003/action-registry.schema.json:50` 的 action pattern 是 `^(ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.[a-z0-9]+\.[a-z0-9]+$`，`:51` 的 domain enum 是 `["ast","rbr","sec","mkt","fleet","run","kcx","dsh"]`（`:28` 别名 items 的写法相同）。

| 位置 | 写法 | 一致 |
|---|---|---|
| EAAGP-003/data-contracts.schema.json:115（decision.action） | `^(ast\|rbr\|sec\|mkt\|fleet\|run\|kcx\|dsh)\.[a-z0-9]+\.[a-z0-9]+$` | ✔ |
| EAAGP-003/data-contracts.schema.json:129（approvalRequest.action） | 同上 | ✔ |
| EAAGP-002/data-contracts.schema.json:1831 | 同上 | ✔ |
| validation/sec_scenarios.py:22 | `^(ast\|rbr\|sec\|mkt\|fleet\|run\|kcx\|dsh)\.…`（捕获组） | ✔ |
| validation/ast_scenarios.py:13 | `^(?:ast\|…\|kcx\|dsh)\.…`（非捕获组，语义等价） | ✔ |
| cross-domain-joint-review-check.py:57 | `^(?:…\|dsh)\.…` | ✔ |

8 个域，顺序一致。在全仓（排除 `.git`、evidence、`.bak`、sandbox/tmp-tree）中 rg 不含 dsh 的旧 7 域写法 `fleet|run|kcx)`，0 命中，只有 `.git/wip-pre-commits-20261113.diff` 里的历史 diff 行。

文档残留（不阻塞，提交后建议追加更正）：`EAAGP-002/task-order.md:133`、`EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md:5`、`EAAGP-002/qa-review-report.md:25` 和 `EAAGP-003/qa-review-report.md:55` 记录的是「:1831 和 :13 仍不含 dsh」，D1/D2 入库后这些表述就过期了。前三处关联 DRAFT-ARC-203 / R-4 是否关闭，需由 ARC 或 Manager 追加关闭记录。

## 6. 不符之处汇总

| # | 级别 | 内容 |
|---|---|---|
| X1 | 前置条件 | D2、A6、B1 工作区是全 CRLF。必须按 autocrlf=true 规范化入库（见 §7），否则会把 3070＋51＋406 行 CRLF 写进仓库 |
| X2 | 文档（非阻塞） | `verification-guide.md:11`、`:20` 写「171 个 Action」，HEAD 注册表实为 180 个（含 SEC-03 增量）；`t4-cgate-delivery-report.md:17` 写「3 个 dsh.*」，HEAD 为 4 个。这是 T4-CGATE 时点的数字，建议追加更正 |
| X3 | 文档（非阻塞） | `adr-contract-drafts.md:100`「9 个 requestHash 实算向量」和 `data-structures.md` §5.1「全部实算」，实际是 8 个实算＋1 个 legacy |
| X4 | 范围外 | cross-domain C-04 依赖一份过期的 `EAAGP-004/manager-design-acceptance-results.json`，重跑 EAAGP-004 检查后 cross-domain 会翻成 FAIL（§3.4 注 2） |
| X5 | 范围外 | EAAGP-002 相关的 3 份文档和 EAAGP-003 qa 报告中「dsh 未同步」的表述将过期（§5） |
| X6 | 待核 | 「Manager 授权 A 修改 cross-domain-joint-review-check.py」只见于 `t4-cgate-delivery-report.md:21`，本卡未到 decision-log 核实，属于「仅某模块转述」 |

## 7. 提交建议与前置条件

**10 个文件可以同批提交**（A 组 6 个、B 组 2 个、DSH-01 2 个）。理由：
- 两组单独提交都不能让 HEAD 自洽：A 组（sec_scenarios）是修复 003 崩溃的必要条件；B 组是 MGR-SEC-08 断链的必要条件。
- DSH-01 让 002 schema 和 AST 模型的口径与注册表一致。
- 三组之间没有冲突，合在一起后全部检查通过。
- 拆成两批（T4-CGATE 8 个、DSH-01 2 个）也可行：只提交 8 个时，001、002 仍然通过，因为 AST/RBR 示例不使用 `dsh.*`。

前置条件：
1. **授权**：需要 li 和 Manager 双方授权。验收包 L174 写明「该修复是否提交须 li 授权」，本 QA 不提交。
2. **换行规范化（关键）**：必须用系统默认的 `core.autocrlf=true` 执行 add，**不能**加 `-c core.autocrlf=false`。用 `hash-object`（未写入对象库）预测的入库 blob：
   - D2 → `8a061c66666835655838cd443e5b3897b9c7a566`（LF，SHA256 `c45ade2c…`/73977）。CRLF 原样入库则是 `01186c52…`，属于错误形态。
   - A6 → `592bffbc6ee526caa13ad2306112964cc9eaa77b`（LF，`63ce5f05…`/5038）。错误形态 `e11ce2f6…`。
   - B1 → `89bd9189dff5ba696c8095e027b71c94d85bdaf0`（LF，`235eba61…`/13610）。错误形态 `7437eb8a…`。
   - 提交后用 `git -c core.autocrlf=false diff --numstat HEAD~1 HEAD` 核对：D2 应为 **1/1**，A6 为 **3/2**（不应为 3070/3070、51/50），用 `git ls-files --eol` 核对应为 `i/lf`。
   - 另外 7 个文件已经是 LF，不受影响。
3. **不要一起提交**：C 组（结果文件和 scenario-validation-report，仓库版过期）、D 组、E 组、各 `.bak-*` 备份。如果之后要刷新 C 组，应在提交后另开卡，在副本或获授权的原地环境重新生成。
4. 建议（非前置）：提交后由 SEC 或 ARC 只追加 X2、X3 的更正。

**与验收包 L174 的关系**：`acceptance-pack-001-003-2026-11-14.md`（当前 `0be23074…`）第 174 行指出「003 的 22/22 只在工作区成立，依赖未提交的 `sec_scenarios.py` 修复」。本次复验确认了这一点：纯 HEAD 下 003 崩溃，exit 1。A1 就是那处修复（`:22`＋`:749`）。**这批（至少 A1，按本建议是整批 10 个文件）入库后，「22/22」在 HEAD 上就会成立，L174 这一条可以关闭。** 关闭时应追加关闭记录，写明提交号，并由 li 确认。在提交之前，L174 仍然成立。

## 8. 只读与清理证据

- HEAD 开始和结束都是 `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`。
- `git status --porcelain=v1` 条目：开始 342，结束 343。唯一新增是 `?? .tasks/review/EAAGP-004-v2/qa/evidence-qa09-20261114/`（本卡新建的证据目录），之后还会新增本报告。
- 10 个候选文件和 2 个备份的哈希在复验后未变（候选文件只被读取）。
- C 组 6 个结果文件的哈希和 mtime 前后一致（§2.2，mtime 仍为 2026-11-12）；`validation/__pycache__` 的 mtime 仍为 2026-11-12 09:51:01，说明没有在仓库原地运行任何脚本。
- `%TEMP%\qa09-head`、`%TEMP%\qa09-cand`、`qa09-head.tar` 和临时日志、脚本都已删除，结束时 `%TEMP%` 下 `qa09*` 为 0 项。
- 没有执行任何 add、commit、stash、reset、checkout、worktree、fetch。`hash-object` 未加 `-w`，不写对象库。
- 他人遗留的 `evidence-sec05-authdisabled-20261113/tmp-tree` 未动。

证据目录清单（SHA256）：

```
cand-cross-domain-joint-review-results.json            7962  1fb7f6780daf3e280b5a1ebba164c83700ab04f841abad7e92c14ee91f91b477
cand-EAAGP-003-manager-design-acceptance-results.json  5253  f87fc69e312315841afcb071a7bd2a585b7ad94b068038ec4da1ff1c41fce685
cand-results-EAAGP-001.json                            5073  4a67d9f7294a69fbbc12728345d4f8c84ef927e34caaa2f5c42770bac21aec8a
cand-results-EAAGP-002.json                            6020  8667f5292ff69aa73ecbecc81bebea9569da70d3abe46f1a269539d6c05b912c
cand-results-EAAGP-003.json                            7308  60814e53f0bfc49ee834990cee09c9350e9b940b036e6b2152e0c04753d1e7b4
cand-run.log                                          13400  ed216a7122d8b24450249e65ae812b0b5b8430c035ea4f40a1766b88dac266f7
candlf-run.log                                         1098  69390078925419381f5493e37e3ee57fb579ef9f6d0b6a5e8788d861718468cb
head-cross-domain-joint-review-results.json            7908  25c80fc22814cd99416430c87c43baa8be3c0b64bb217b0807be5fac075b779d
head-EAAGP-003-manager-design-acceptance-results.json  5445  f081edcc9f854b4817e27f85e44c6e711d000c40230007a2af457ac010543db8
head-run.log                                          10454  891b9016e9bfa68c87ad2e253dd65a5b761a3e038f9aa8e7513b453c8d6d5865
mkt-vector-recompute.py                                1505  546fa6ab193aa4cc0c6c35cad45605b3a646d9af0148d99ef61eb692e2c7ef1d
```

（注：`cand-*.json` 和 `head-*.json` 是生成脚本在 Windows 上写出的原样副本，按 Python 文本模式写入，含 CRLF，作为证据原样保存。`*.log` 为 UTF-8、LF。）
