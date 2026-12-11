# TC-P1-CLOSE-QA-08：GW C1 / O-a 勘误复验（只读）

- 复验人：QA 模块（执行器，独立只读）
- 时间：2026-11-14（Asia/Shanghai）
- 基线：HEAD `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`，分支 `feat/eaagp001-ontology-skill`（开始、结束各核一次，一致）
- 对应上轮：`qa/gw-d15-errata-check-2026-11-14.md`（6c3d5cef82c2eee0a770f91b192a2f8cf023e1ae36d774f8fab1abb72aaa2113，14035 B）的 C1（阻断）与 O-a（不阻断）
- 方式：全程只读；未跑测试、未建 tmp-tree、未启动内嵌 PG；git 一律 `-c core.autocrlf=false`；未执行 add/commit/push/fetch/stash/reset/checkout/worktree。本报告是唯一新建文件。

## 0. 结论

**有条件 PASS。** 文本内容无需再改；条件只有一条，且只关乎提交顺序：

- **K1（提交顺序，必须满足）**：A、B 引用的 `project-plan:131` 只在工作区成立（HEAD 版 project-plan 只有 121 行）。A、B 必须与 `.tasks/review/project-plan-2026-11-13.md`（9a819aef…，CA-01 §10 追加）**同一提交入库，或排在它之后提交**；不得先于它单独入库。

各核查项：

| # | 核查项 | 结果 |
|---|---|---|
| 1 | 哈希 / 只追加 / 编码 | PASS：A、B 现文与备份均与申报一致；备份为现文逐字节前缀；无 BOM / CR / U+FFFD，LF 结尾；删除 0 |
| 2 | C1 出处 | PASS：三处引用（adopted-decisions:47、trust-root-contract §4、project-plan:131）在工作区均成立；前两处在 HEAD 也成立；project-plan:131 在 HEAD 不存在 → K1。「CA-7」旧行全部被勘误覆盖 |
| 2' | project-plan §10（CA-01 追加）复核 | PASS：纯追加（HEAD blob = .bak-20261114-ca01 = 现文前 13722 B），与 22:08 裁定一致，未替 li 下结论；两处引用行号小瑕疵（不阻断，见 §3.4） |
| 3 | O-a 表述 | PASS：HEAD :116 → :118 → :119 → :121–122 → :124 顺序与 TTL 默认 3600（HEAD :97）均属实，工作区顺延 1 行也属实 |
| 4 | 测试缺口 | PASS（申报属实）：HEAD 与工作区的自动化测试中，`TOKEN_NODE_MISMATCH`、`TOKEN_EXPIRED`、`TOKEN_USED` 均无断言、也无字符串出现；`CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN` 只在实环境脚本中断言 |
| 5 | 分批建议 | 见 §6：project-plan 可独立先提；A、B 与它同批或在其后 |

## 1. 核查项 1：哈希与只追加

路径相对 `.tasks/review/EAAGP-004-v2/gw/`，`Get-FileHash -Algorithm SHA256` 实测：

| 文件 | SHA256 | 字节 | 行数 | 与申报 |
|---|---|---|---|---|
| A `GW-D15-live-env-test-plan-2026-11-13.md` | 96f593c60d06f6687ec236e450facbaf8a5e414b50afe5af01d6781be76425ad | 37194 | 352 | 一致 |
| A 备份 `.bak-20261114-gw01d` | 81711f57f328f9168a46a5e16cd791a8bcdb737bde1f2eff97e7419d10968ae7 | 35334 | 331 | 一致（= QA-06 复验的 A 现文） |
| B `GW-deploy-notes-2026-11-13.md` | b28edd89a7d48a848562a7a727d259e7833d4a5bec9b7e7a645d291f5305b6d9 | 20860 | 220 | 一致 |
| B 备份 `.bak-20261114-gw01d` | b546b4175757917422789327e4babb253514ba59df929ddb3dfee97f0b6b9670 | 20546 | 219 | 一致（= QA-06 复验的 B 现文） |

- 逐字节前缀（.NET `ReadAllBytes` 绝对路径比对）：A、B 备份均为现文前缀（prefix=True）。
- 编码（严格 UTF-8 解码）：A、B 现文均无 BOM、无 CR（`IndexOf(13)=-1`）、无 U+FFFD，末字节为 LF；备份也以 LF 结尾，追加从新行开始。
- `git diff --no-index --numstat 备份 现文`：A `21 0`（L332–352），B `1 0`（L220）。
- B 相对 HEAD（blob f03384b2…）：`git diff --numstat HEAD` = `15 0`（L206–220，历轮 gw01～gw01d 追加之和）。A 为未跟踪文件（`??`），整文件新增，无 HEAD 可比。

结论：PASS。

## 2. 核查项 2：C1 的出处

### 2.1 GW 的更正文本

- A §10.11 C1（L337–343）：把 L327、L331 中「待 CA 切片 CA-7 定」统一更正为「待 SEC/CA 文档确定（N4 adopted-decisions:47；trust-root-contract §4；实现切片编号待 Manager 与 li 定范围后另定，project-plan:131）」，并声明「CA-7」作废（L343）。
- B L220：对 B L219 作同样更正，并指向测试方案 §10.11。
- 与 QA-06 §5 C1 的建议措辞（`qa/gw-d15-errata-check-2026-11-14.md:133`）实质一致，只是省略了相对路径。

### 2.2 三处引用逐一核对

| 引用 | 工作区 | HEAD `1fa4a3f` | 判定 |
|---|---|---|---|
| `decisions/adopted-decisions.md:47` | L47「N4 \| 节点信任根归 SEC（OQ-42 扩展）；批量吊销参照 OQ-SEC-05/08 二次审批」 | 同文同行（工作区只在 L99 起追加，numstat `17 0`） | 成立 |
| `architect/contract-rework/b4-b7-b8/trust-root-contract.md` §4 | L237「## 4. mTLS 客户端信任锚：签发 / 轮换 / 吊销 / 分发」（4.1 签发 L239、4.2 轮换 L252、4.4 吊销 L277） | 文件未改动，同行 | 成立 |
| `project-plan-2026-11-13.md:131` | L131「任务卡：TC-P1-CLOSE-CA-01 第一步（盘点与文档追加）已做；实现切片待 Manager 与 li 确认范围后另行开工。D-15 实环境测试仍暂停，等 li 说环境就绪。」 | **不存在**：HEAD 版共 121 行，末行 L121 为「第 5 行所写 HEAD `6a7b208` 已过期；本节写入时 HEAD 为 `65d2f6f`（TC-SEC-07，已 push）。第 5 行原文不改。」 | 工作区成立，HEAD 不成立 → K1 |

- 「实现切片编号待 Manager 与 li 定范围后另定」是对 L131「实现切片待 Manager 与 li 确认范围后另行开工」的如实转述，没有虚构编号，也没有替 li 定范围。
- GW 自己指出 :131 只在工作区，这一点属实。

### 2.3 「CA-7」残留全量清单

`rg -n --hidden 'CA-7|CA‑7|CA－7'`（排除 node_modules、tmp-tree、sandbox-*）共命中：

| 位置 | 性质 | 是否被勘误覆盖 |
|---|---|---|
| A L327、L331 | §10.10 O2 旧行（按只追加保留） | 是，§10.11 L339「第 327 行、第 331 行……统一更正」 |
| A L337、L339、L343 | §10.11 勘误本身（引用旧编号并宣布作废） | 不适用 |
| B L219 | §5.9 旧勘误行（保留） | 是，B L220 |
| B L220 | 勘误本身 | 不适用 |
| A、B 的 `.bak-20261114-gw01d` | 备份 | 不适用（不提交） |
| `qa/gw-d15-errata-check-2026-11-14.md`（12 处）、`qa/p1-close-doc-appends-2026-11-14.md:165` | QA 报告引用 | 不适用 |

- 仓库中没有其他文档使用「CA-7」或任何 `CA-0～CA-8` 切片编号；需要更正的旧行只有 A L327、L331 和 B L219 三处，都已被覆盖。
- 小提示（不阻断）：L343 只给出了 L327 的更正后读法；L331 按 L339 的「统一更正」读作「两行中『待 SEC/CA 文档确定』的部分，按『待 SEC/CA 文档确定（……）』理解」，语义自洽，没有歧义。
- 附带说明：QA-07 报告 `qa/p1-close-doc-appends-2026-11-14.md:165` 写「C1 未解除，不能提交」，那是 §10.11 追加之前的状态，现由本报告取代。

结论：PASS（受 K1 约束）。

## 3. 核查项 2'：project-plan 当前版本与 CA-01 追加的 §10

### 3.1 哈希与备份链

| 对象 | SHA256 | 字节 |
|---|---|---|
| 现文 `.tasks/review/project-plan-2026-11-13.md` | **9a819aef9e5782d19661310430f9d6a29410a033fa1066bac4e44981cb89ff8c** | 16104（132 行） |
| `.bak-20261114-ca01` | be27dd3b0f66a98bfcae36755834cb70180c255e099371a8bfecd4dede0d1b2b | 13722 |
| HEAD blob（index 636acea5…，最近提交 b7d5de4） | be27dd3b0f66a98bfcae36755834cb70180c255e099371a8bfecd4dede0d1b2b | 13722（121 行） |

- HEAD blob 与 `.bak-20261114-ca01` 字节完全相同；两者都是现文的逐字节前缀。
- `git diff --numstat HEAD` = `11 0`，即 L122–132（空行 + §10 标题 L123 + L125–132）。
- 现文无 BOM、无 CR、无 U+FFFD，LF 结尾。（控制台显示 L116–119 为乱码，经码位检查是终端显示问题，文件本身是合法 UTF-8，且属于 HEAD 已有部分。）
- 另有 `.bak-20261113-d13`（ab51f9f6…/11655）、`.bak-20261113-baseline`（c5b8543d…/12395），是早于 HEAD 的历史备份，与本次追加无关。

### 3.2 与 22:08 裁定的一致性

逐条对照 `decisions/decision-log-2026-11-13.md:391–401`（HEAD 内文，入库提交 9122ed6，已确认是 HEAD 的祖先）：

- L126 裁定位置「第 391～401 行……入库提交 `9122ed6`」：成立（`git show --stat 9122ed6` 只改了 decision-log，+12 行）。
- L127 口径（平台 CA 当产品做完、本机 CSR 与私钥、凭 token 向 SEC 申请、平台 CA 自动签发并登记指纹、第 60 天轮换与 7 天双证、SEC 广播吊销、企业 CA import 放二期）：与 :392–:397 逐条对应。
- L128 S1 / S7：与 :399 一致。
- L129 试点准入（M5）：与 :398、:401 一致。M5 定义见 project-plan L46；L45（M4）、L56（§4 第 3 项）、L109（D-15）在 HEAD 中均为原文，§10 声明不改，属实。

### 3.3 是否替 li 下结论

没有。
- L131 写明实现切片「待 Manager 与 li 确认范围后另行开工」，D-15「等 li 说环境就绪」。
- L132 把 D-15 取证方式、证书有效期、私钥降级、CA 根私钥托管、吊销时限与离线处理、`NODE_IDENTITY` 是否一期落地等列为「待 li 拍板」，没有替 li 给出答案。
- L128、L129 只是转述 li 22:05 提出、Manager 记录的裁定，不是新结论。

### 3.4 引用核对（HEAD `1fa4a3f`）

- `fleet-v1.ts:88-104`：L88 `app.post('/api/v1/enrollment-tokens'` 至 L104 `});`，成立。
- `fleet-v1.ts:107-133`：L107 `app.post('/api/v1/nodes'` 起，L133 `return rows[0];`，L134 才是 `});`。基本成立，差 1 行，不阻断。
- `index.ts:85`：该行是「按证书指纹查已登记节点」；从 TLS 连接取指纹的那一行在 `index.ts:73`（`peerCertificateFingerprint(req.raw.socket)`），注册路径在 :84。引用偏 1 处，含义不误，不阻断。
- `ENROLLMENT_CA` purpose 仍为 PLANNED：`trust-root-contract.md:61` 表中为 **PLANNED**，`governance/src` 中没有实现，成立。

结论：project-plan 现文 9a819aef… 的 §10 为纯追加，内容 PASS，可独立提交。两处行号小瑕疵（:107-133 应为 :107-134；取指纹在 index.ts:73）建议以后勘误，不阻断。

## 4. 核查项 3：O-a 表述

用 `git cat-file blob HEAD:governance/src/fleet-v1.ts` 取 HEAD 字节（b6e96b3f…/42227 B），按 UTF-8 解码后编号（避免控制台转码吞行），`POST /api/v1/nodes` 的顺序为：

| HEAD 行 | 内容 | 工作区行 |
|---|---|---|
| :116 | `token.node_id && token.node_id !== b.id` → 401 `TOKEN_NODE_MISMATCH` | :117 |
| :117 | 注释「幂等重注册只允许同一节点 + 同一证书……」 | :118 |
| :118 | `token.used && token.node_id !== b.id` → 401 `TOKEN_USED` | :119 |
| :119 | `new Date(token.expires_at).getTime() < Date.now()` → 401 `TOKEN_EXPIRED` | :120 |
| :120 | 查询 `node.certificate_fingerprint` | :121 |
| :121–122 | `token.used && 已登记指纹 !== 本次指纹` → 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN` | :122–123 |
| :124 | `UPDATE enrollment_tokens SET used=true, node_id=$2` | :125 |

- TTL 默认值：HEAD :97 `const ttlSeconds = b.ttlSeconds ?? 3600;`（工作区 :98），出处成立。
- 「仓库脚本多用 300–900 秒」：`mtls-live-check.mjs:68`、`ui-fixture.mjs:92` 为 300；`formal-connectivity-check.mjs:93`、`formal-policy-check.mjs:115` 为 600；`assignment-live-check.mjs:32`、`asset-production-formal.mjs:158` 为 900。属实。
- 工作区顺延 1 行：来自 RUN-01 在 :12 新增的 import（`git diff -U0 HEAD`：`@@ -11,0 +12 @@`），属实。
- 推论核对：
  - 同一节点（node_id 相同）在 :116、:118 都不命中；token 过期就在 :119 返回 401 `TOKEN_EXPIRED`，先于 :121–122。所以 (b1)、(b2) 都以 token 在有效期内为前提，A L347 的表述准确。
  - 另一节点在 :116 先返回，与是否过期无关，A L347「场景 (a) 不受影响」准确。
  - 补充一个边界（不需要写进勘误）：:93 为同一 nodeId 签发新 token 时，只作废未使用的旧 token，不影响已用 token 的过期判断。

结论：PASS。

## 5. 核查项 4：测试缺口

搜索模式：`TOKEN_NODE_MISMATCH|TOKEN_EXPIRED|TOKEN_USED|CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN|bound to another node|already used by another node|enrollment token expired`

- 工作区：`rg -n --hidden`（排除 node_modules、tmp-tree、sandbox-*、*.bak-*、.tasks、.git）。
- HEAD：`git grep -n -E … HEAD -- ':!.tasks'`。

两边命中相同，只有：
- `governance/src/fleet-v1.ts`：实现本身（HEAD :116/:118/:119/:122；工作区 :117/:119/:120/:123）。
- `governance/scripts/mtls-live-check.mjs:151`：`expectStatus(…, 403, 'CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN')`，属于断言，但这是实环境脚本。
- `docs/项目归档-2026-11-04.md:191`：文档中提到字符串，不是断言。

自动化测试（governance `npm test` = `node --import tsx --test test/*.test.mjs`；node-agent `npm test` = `node --test test/*.test.mjs`）：
- `governance/test/*.test.mjs`、`node-agent/test/*.test.mjs`：三个码都没有断言，也没有字符串出现。
- 涉及 enrollment 的测试只有三处，都不覆盖登记错误码：
  - `governance/test/fleet-auth.test.mjs:132–150`：签发 token 的跨租户 403 防护。
  - `run-legacy-tasks-410.test.mjs:59`：复制了鉴权钩子。
  - `run-offline-lease-sweep.test.mjs`：心跳。
- 场景 (b2) 幂等成功同样只在 `mtls-live-check.mjs:131–133`（`sameCertificateRestartIdempotent`）中覆盖。

判定：GW 申报属实。
- A L350–351：`TOKEN_NODE_MISMATCH`、`TOKEN_EXPIRED`、`TOKEN_USED` 均无用例，准确。
- A L352：(b1) 只在 `mtls-live-check.mjs` 中出现、不属于 `governance/test`，也准确。
- 精确性提示（不阻断）：该脚本以 `npm run test:mtls` 暴露（`governance/package.json:19`），需要实环境，不在 `npm test` 的范围内。
- 建议（不在本卡范围）：用 mock pool 为 :116 / :118 / :119 / :121 各补一条单测；:118 在正常数据下走不到，需要构造 `used=true, node_id=NULL` 的异常行才能覆盖。

## 6. 核查项 5：分批建议

依赖关系：
- A、B 引用 adopted-decisions:47 和 trust-root-contract §4，HEAD 中已有。
- A、B 引用 project-plan:131，只在工作区（project-plan 9a819aef…）。
- project-plan §10 自身引用的 decision-log :391–401、fleet-v1.ts、index.ts、project-plan L45/L56/L109，在 HEAD 中都已有，不依赖其他未提交文件。

建议：
1. **project-plan-2026-11-13.md（9a819aef…/16104）可以先单独提交**，也可以和 A、B 同批。
2. **A（96f593c6…/37194，整文件新增）和 B（b28edd89…/20860，+15/−0）必须与 project-plan 同一提交，或在它之后提交**（K1）。最简单的做法是三文件同批一个文档提交；如果分开，顺序必须是 project-plan → A、B。
3. 提交前按申报哈希再核一次；如有变化，回 QA。
4. 不提交任何 `.bak-*` 备份、tmp-tree 或 sandbox 目录。
5. CA-01 同时追加的 `pd-flt/enterprise-ca-mtls-onboarding.md`（有 `.bak-20261114-ca01`）不在本卡范围；如果和 project-plan 同批，要以它自己的 QA 结论为准。

## 7. 不符之处与提示（均不阻断）

1. K1：project-plan:131 在 HEAD 中不存在（HEAD 只有 121 行），只按提交顺序处理即可。
2. §10.11 和 B L220 的三处引用省略了相对路径（`../decisions/adopted-decisions.md:47`、`../architect/contract-rework/b4-b7-b8/trust-root-contract.md` §4、`../../project-plan-2026-11-13.md:131`），能唯一定位，不阻断。
3. project-plan L130：`fleet-v1.ts:107-133` 应为 :107-134；「从 TLS 连接取指纹」应引用 `index.ts:73`（:85 是按指纹查节点）。
4. A L352 可以补一句：`mtls-live-check.mjs` 通过 `npm run test:mtls` 运行，需要实环境。
5. `qa/p1-close-doc-appends-2026-11-14.md:165` 关于 GW 不能提交的说法，已由本报告更新。

## 8. 复现命令（摘要）

```
chcp 65001; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
git -c core.autocrlf=false rev-parse HEAD
Get-FileHash <绝对路径> -Algorithm SHA256
[IO.File]::ReadAllBytes(<绝对路径>)   # 前缀比对 / BOM / CR / LF / 严格 UTF-8
git -c core.autocrlf=false diff --no-index --numstat -- <备份> <现文>
git -c core.autocrlf=false diff --numstat HEAD -- <文件>
git -c core.autocrlf=false cat-file blob HEAD:<路径>   # 取 HEAD 字节后按 UTF-8 编号
rg -n --hidden -g '!node_modules' -g '!**/tmp-tree/**' -g '!**/sandbox-*/**' 'CA-7' .
rg -n --hidden ... '<错误码模式>' .  ;  git -c core.autocrlf=false grep -n -E '<错误码模式>' HEAD -- ':!.tasks'
```

NOT RUN：未跑任何测试或校验脚本（本卡为文档 / 代码只读核对，不需要）。
