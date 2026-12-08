# E-6 材料包：QA / SEC 具名签署页

- 材料编号：**E-6-PACKAGE-20261208**
- 用途：本窗口 QA/SEC 具名签署豁免（E-6）在**生产准入前**补签。本文件是空白签署页。
- 生成：文档准备，2026-12-08。只排版待签项，**不签名、不代签、不预填结论**。
- 豁免原文：`docs/ops/b-1-witness-signoff-sheet.md` §8，提交 `64c0b11`（不在本 PR 基线上，见证据索引）。Human（li）于 2026-12-08 接受代理 QA/SEC 复核（`CONDITIONAL`）加 Human 书面确认，窗口继续；**该豁免不适用于生产准入**。
- 本单状态：**PREPARED / UNSIGNED**。下面每一格「签署人结论」「签名」「日期」都是空栏。
- 生产准入：维持 **`NOT ADMITTED`**。本单签完也不等于准入；准入仍要 Human 另批。
- 代理复核保持原判：`docs/ops/sec-qa-c1-enforce-review.md` 与 `docs/ops/sec-qa-b-1-deploy-review.md`（均在 `64c0b11`）都是 **`CONDITIONAL`**。它们是核对输入，**不是**本单的 QA 签名或 SEC 签名。

## 0. 签署规则

1. QA 与 SEC 各用自己的一页。两人具名、工号、日期由本人填写。本单不指定谁来签，也不把见证人黄国庆（`00001509`）或执行人刘国良（`00002018`）写成已经签过 QA/SEC。
2. 执行人不得自任 QA，也不得代填见证人或 SEC。QA 与执行人不是同一人。
3. 「归档事实」列只供打开证据原文核对。与证据不符就不要签，在备注写保留意见。
4. 「签署人结论」留空。允许本人填写的词只有：`PASS`、`CONDITIONAL`、`FAIL`、`NOT RUN`、`NOT VERIFIED`、`书面接受`、`不接受`。禁止把代理复核的句子抄进该列当作本单已签。
5. 就绪包 §4.1 的 C1-AC7-12 写过「v64 应用后 `tenant_config` 仍为 0 行」。该句已过时。生产无副作用的核对线是 **迁移保持 70、`tenant_config` 保持 1 行**。LAB 空库的 0 行不能当成生产通过。
6. 市场授权 PEP（`authorization_decisions.pepMode=shadow`）与 runtime identity PEP（`RUNTIME_IDENTITY_MODE=enforce`）是两套门。前者仍是 shadow，不能拿来证明 C1 没生效，也不能拿来证明 C1 已验收。

## 1. 身份栏（留空）

| 栏 | QA | SEC |
|---|---|---|
| 姓名 | | |
| 工号 | | |
| 角色 | QA（独立复算） | SEC（书面口径） |
| 日期（CST） | | |
| 与执行人是否同一人 | 必须填「否」 | |
| 签名 | | |

---

## 2. QA 签署页

QA 核对的是原始记录能否复算，以及 `NOT RUN` 有没有被写成通过。总结论在 §2.7，现在留空。

### 2.1 AC7 十二项

判据来自就绪包 §4.1，并采用开窗方案对 AC7-12 的修正（`tenant_config=1`、迁移 70）。归档事实来自 2026-12-08 执行记录与独立复核，**复核当时 AC7 合计不是 PASS**（7 项代理 PASS、1 项 PARTIAL、2 项 NOT RUN、1 项 NOT VERIFIED、1 项未满足）。此后补制了变更单，状态仍是 `DRAFT / PENDING SIGNATURE`，签署栏为空。

| ID | 签署人要核对的期望 | 归档事实（供核对，不是本单结论） | 证据 | 签署人结论 | 备注 |
|---|---|---|---|---|---|
| C1-AC7-01 | 变更单含窗口 ID、范围仅 `RUNTIME_IDENTITY_MODE`、执行人、见证人、回滚责任人、Human 签署 | 变更已于 2026-12-08 09:31 CST 执行。变更单 `C1-ENFORCE-20261208-01` 已补制，执行人栏记事实、见证人黄国庆与 Human **待签**。复核时点曾因「无变更单」判未满足；补制不等于已签 | 变更单 §0、§10；执行记录 | | |
| C1-AC7-02 | 变更前基线：env sha、行数、镜像、healthz、RIT/心跳计数 | 变更前 `.env.prod` sha `35f68ed1…e91d6d`，46 行，2885 B，mode 600；镜像 `055be0b3…4ac46`；healthz 200×3 | `pre/00-baseline.txt`、`pre/01-backup-and-rit.txt` | | |
| C1-AC7-03 | 镜像含 G1-B/G1-OL：`audience-registry.js` 非空，无注册表断言错误，digest 与源可对上 | 复核见该文件存在（15799 B），无注册表断言错误；镜像未换 | 执行记录 §2；复核 §3.1 | | |
| C1-AC7-04 | `.env.prod` 只多一行精确的 `RUNTIME_IDENTITY_MODE=enforce`；无 `AUTH_DISABLED=true`，无 `ALLOW_ADMIN_ISSUE` | 46→47 行；sha 变为 `b64e2353…efb688`；删掉该行后与备份逐字节一致。`LEGACY_JWT` / `ALLOW_ADMIN_ISSUE` 未设，`AUTH_DISABLED=false` | `pre/03-env-append.txt` | | |
| C1-AC7-05 | 容器 running；`printenv` 精确 `enforce`；`LEGACY_JWT` 为空或 `deny`。`RestartCount=0` 只是弱信号（新容器恒为 0） | 容器 `2026-12-08T01:31:11Z` 启动，restart 0，`printenv=enforce`，容器内 `runtimeIdentityMode()=enforce` | `post/01-runtime-mode.txt` | | |
| C1-AC7-06 | `/healthz` 连续 3 次 200，间隔 5s；无启动断言或迁移错误 | healthz 200；迁移日志 `applied=0 skipped=70 total=70`；距 compose 开始约 14s | `runtime/00-rebuild.txt` | | |
| C1-AC7-07 | 节点带 RIT：两个心跳 200；QMS `tools/call` 200；gateway `/gateway/mcp/check` 200；审计 PERMIT。没有自然 QMS 时这一半保持 OPEN，不得写成 PASS | 心跳有 PERMIT（复核合计 298，max gap 约 15s）。**QMS 与 gateway 调用在该 24h 窗口为 0，没有 200 证据** | 执行记录 §3；复核 §3.1 | | |
| C1-AC7-08 | 负向：无凭据 401；无效 JWT 401；mTLS 无 RIT → 401 `RUNTIME_IDENTITY_REQUIRED`；错受众 401；scope 不足 403；human JWT 401。状态、错误码、审计行三者一致。现网节点 RIT 不摘，四路负向在 LAB | 生产只验证了无凭据 → 401。其余五类生产 **NOT RUN**。LAB 见 §2.3 | 执行记录 §3；负向矩阵 | | |
| C1-AC7-09 | 已登记节点证书、无 RIT 的心跳/工具调用 → 401，不再折叠。只记证书指纹 | 生产 **NOT RUN**。LAB 用受信代理头注入指纹，enforce 进程内没有用真实证书握手复跑 | 负向矩阵 §1.2、§8 | | |
| C1-AC7-10 | 窗口顺利时生产可以是零 DENY。闭环是两半：生产 DENY 计数，加上 LAB 的 DENY 形状（`reason_code`、`requestIdTag`、`shadowFolded=false`、无 token）。LAB 行不得加进生产计数 | 变更后生产 `runtime_audit_event` DENY 0、PERMIT 有记录。`requestIdTag` 复核时未单独核。零 DENY 只覆盖受众 mismatch，不能证明 scope 够用 | 执行记录 §3；开窗方案 §4.1 | | |
| C1-AC7-11 | human SSO 只读 `GET /api/v1/approvals` 与 Listing/Grant 读页 → 200，响应无 `RUNTIME_IDENTITY_REQUIRED`。无审批、投票、nonce 写入 | 业务表在变更前后未变（grant 19 / listing 17 / approvals 33 / approval_decisions 34）。**没有 SSO 身份做只读访达，复核记 NOT VERIFIED** | 复核 §2.9、§3.1 | | |
| C1-AC7-12 | `MARKET_*`、`KNOWLEDGE_RELEVANCE_*`、`AUTH_DISABLED` 未变；`tenant_config` 仍为 **1**；`schema_migrations` 仍为 **70**；镜像 digest 未变 | 复核：上述键未变，迁移 70，`tenant_config` 1 行，镜像 `055be0b3…` 未变。不要用就绪包里的「0 行」或 LAB 空库的 0 行 | 复核 §0 第 10 行、§3.1 | | |

QA 对 AC7 十二项的合取结论（留空；禁止写成「12/12」把 LAB 与生产混计）：

```
PV：________________    LAB：________________    合取：________________
```

### 2.2 AC8 回滚

生产 AC8 **未演练**。PR #3 / `.tasks/completed/C1-AC8-DRILL/` 是 LAB。LAB 的 QA 结论只覆盖非生产演练。回滚目标是「≤15 分钟」加生产观察值，15 分钟不是完成承诺。

| ID | 签署人要核对的期望 | 归档事实（供核对，不是本单结论） | 证据 | 签署人结论 | 备注 |
|---|---|---|---|---|---|
| C1-AC8-01 | 触发条件已写明，并由 Human 或值班 Ops 确认 | 文档有触发条件。本窗口未触发。回滚批准人记录在变更单上仍待签 | 变更单 §5；就绪包 §6.5 | | |
| C1-AC8-02 | 回滚前留证：当前 sha、printenv、healthz、审计计数 | 未回滚，本项无生产回滚留证。变更前备份已做 | 备份文件名见变更单 §0 | | |
| C1-AC8-03 | 用变更前备份逐字节恢复 `.env.prod`，sha 回到基线 | 备份 sha = 变更前 `35f68ed1…e91d6d`。删行后与备份逐字节一致是**等价证明**，不是一次回滚演练 | 复核 §3.2 | | |
| C1-AC8-04 | `docker compose … up -d --no-deps` 后容器 running。`--no-build` 为开窗方案要求 | 变更当时的重建约 14s 到 healthz 200。那是切到 enforce 的重建，**不是**回滚重建。LAB 演练的重建是进程重启，不是这条 compose | 执行记录 §4；QA 复核三 | | |
| C1-AC8-05 | `printenv RUNTIME_IDENTITY_MODE` 为空，代码回到 shadow | 生产未演练。LAB：`PRINTENV "enforce"` 回到 `<unset>`，`BYTE_IDENTICAL=true` | PR #3 证据；QA `8530c39` | | |
| C1-AC8-06 | mTLS 无 RIT 心跳恢复 200（shadow 折叠）；带 RIT 仍 200；错误受众仍 401 | 生产 **NOT RUN**。LAB 有 B7 `shadowFolded` true→false→true | 同上 | | |
| C1-AC8-07 | C1 本身无迁移；不删表、不改 `schema_migrations`、不删审计 | 生产迁移 70→70。LAB 三次快照迁移 sha 不变，审计只增不删 | 执行记录 §4；LAB 证据 | | |
| C1-AC8-08 | 记录开始/结束、healthz 恢复时间、恢复后 5 分钟错误率 | 生产未计时。LAB 探针完成 `rollbackToProbesMs=10895`。这个数是下界，不是生产耗时 | QA `8530c39` | | |

QA 对 AC8 的结论（留空）：

```
LAB 演练：________________    生产回滚：________________
```

### 2.3 负向矩阵

| 账 | 签署人要核对的期望 | 归档事实（供核对，不是本单结论） | 证据 | 签署人结论 | 备注 |
|---|---|---|---|---|---|
| LAB | AC7-08/09 的拒绝码与审计形状可复算；`KNOWN_GAP` 不再当作通过 | `c96a532` 之后 LAB **14/14 PASS，0 `KNOWN_GAP`**。mTLS 身份来自受信代理头 `x-client-cert-fingerprint`，不是测试进程里的真实 TLS 握手。真实握手脚本在 shadow，未在 enforce 进程内复跑 | `docs/ops/c1-ac7-negative-matrix.md`（`64c0b11`） | | |
| 生产 | 生产负向仍单独记账。现网 `node.win.1` 的 RIT 不摘 | 2026-12-08 生产只做了无凭据 401。AC7-08 其余路径与 AC7-09 **NOT RUN** | 执行记录 §3；复核 §3.1 | | |
| 分账 | LAB 通过数不得加进生产通过数 | 开窗方案与 Kimi QA `07f9d02` 要求 PV 与 LAB 各记各的 | PR #24 `6c5e6d2` §4 | | |

### 2.4 四眼隔离

| 项 | 签署人要核对的期望 | 归档事实（供核对，不是本单结论） | 证据 | 签署人结论 | 备注 |
|---|---|---|---|---|---|
| 代码路径 | 审批路由不调用 `authorizeRuntimeOperation`，不随 `RUNTIME_IDENTITY_MODE` 改变 | 就绪包 §3.4：`sec-approvals.ts` 审批路由走 human token 与既有 PDP | 就绪包 §3.4 | | |
| 窗口隔离 | 与 Listing/Grant 真实投票窗口不重叠；`approvals.status='PENDING'` 在签署当时为 0，或每一行都有当场解释 | 2026-12-07 只读复查曾见 PENDING=1、ACTIVATION_PENDING=24，后文归因是过期/终态测试行，不是新投票。**签署当天的行数本单不填** | 开窗方案 §1.5 第 6 条；空栏见 `open-items-for-signoff.md` | | |
| 变更当时零写入 | 变更窗口没有审批、投票、nonce、decide 写入 | grant/listing/approvals/approval_decisions 计数未变。这不是 SSO 只读 200 | 复核 §2.9 | | |
| 只读访达 | human SSO `GET /api/v1/approvals` 与 Listing/Grant 读页为 200，响应无 `RUNTIME_IDENTITY_REQUIRED` | **NOT VERIFIED**（无 SSO 身份） | 复核 §3.1 AC7-11 | | |

### 2.5 §9.1 残余接受项（QA）

QA 在这里确认：这些句子仍是残余，没有被写成「已修复 / 已实现 / 已计入 AC7 通过数」。接受或拒绝由签署人填。原文在 PR #24 提交 `6c5e6d2` 的 `enforce-window-package.md` §9.1，R-3…R-10 的句子来自 `docs/ops/sec-g1-ol-review.md` §6。R-1、R-2 已修复，不在残余集合里。

| 残余 | 必须核对的句子 | 签署人结论 | 备注 |
|---|---|---|---|
| 零 DENY 范围 | 零 DENY 只覆盖受众 mismatch。scope 是否够用只看最近一条签发的 `details.scope`，不看「没有 SCOPE_DENIED」 | | |
| `runtime.resolve` | 仍然没有 `knowledge.retrieve` / `context.resolve`，节点受众是 gateway。判定写「书面接受」，不进 AC7 正负向通过数。本窗口不修 | | |
| 负向放在 LAB | AC7-09 与 AC7-08 的四路负向在 LAB 做，不摘现网节点 RIT。操作人不得自签这份 LAB | | |
| 生产 AC8 | 生产没有先演练一遍。PR #3 是 LAB 下界。目标 ≤15 分钟不是完成承诺 | | |
| 非法 MODE | 非法 `RUNTIME_IDENTITY_MODE` 静默回到 shadow。空 `printenv` 即停，禁止用第二次 `--build` 去补 | | |
| I5 | `ALLOW_ADMIN_ISSUE` 不在生产配置断言里。靠 preflight 人工计数，本窗口不改代码 | | |
| O-7 | 路由器层 414 在应用层钩子之前返回，应用层不能写这行审计。关闭口径是 **NOT POSSIBLE**。签核不得写成 O-7 已实现 | | |
| 全局 enforce | 没有按租户或按 Tool 的开关。`enforce` 对进程内全部路由级 PEP 生效。纯 mTLS 且无 RIT 从 shadow 放行变为 401 `RUNTIME_IDENTITY_REQUIRED` | | |
| I2 | 审计关联不证明会话属于该 token 的 node。同租户同资源下，A 的拒绝行可能记到 B 的 ACTIVE 会话。只影响审计归属，不授权、不放行 | | |
| I3 | `PUBLIC_PREFIXES` 仍是前缀匹配。当前没有借这条旁路暴露的受保护路由。本窗口不改匹配方式 | | |
| I4 | shadow 下受众拒绝审计吞掉写入异常。审计存储故障时可以没有 DENY 行。零 DENY 连同这条盲区一起看 | | |
| R-3 | 条件省略字段可被调用方 `details` 覆盖；现有调用点未传这些键 | | |
| R-4 | 聚合窗口起点最多错 60 秒 | | |
| R-5 | query 键解码失败时回退原文，畸形键名下的凭据不脱敏 | | |
| R-6 | enforce 下受众拒绝且审计写失败走到 503 的分支没有自动化用例 | | |
| R-7 | 同租户同资源的审计会话归属有上限，不证明同一 node | | |
| R-8 | 状态标签早于签核，容易被读成已验收。以 SEC 复评原文为准，不把标签当成验收 | | |
| R-9 | 测试用限速 API 仍经 `runtime-identity/index.ts` 进入生产 barrel | | |
| R-10 | 多副本各自限速 | | |

### 2.6 E-6 豁免的 B-1 QA 项

本窗口用 E-6 豁免了这两项的具名签署。准入前在这里补。生产 V/O 的实测填在 `open-items-for-signoff.md`，本表不预填。

| ID | 期望 | 材料包生成时的事实 | 证据 | 签署人结论 | 备注 |
|---|---|---|---|---|---|
| QA-1 | 独立复算 V1–V15 与 O1–O8。V8 与生产 AC7-08/09 保持 `NOT RUN` 的，仍写 `NOT RUN` | B-1 窗口预定 2026-12-09 14:00–15:30 CST。生成本材料时，部署后的生产矩阵与 24h 数据还不存在 | 部署包 §9/§10；B-1 复核 §8 | | |
| QA-2 | F-1…F-4 的文档修正已生效，`T_switch` 只有一个定义：N7 首个节点轮询 PERMIT | 复核要求改 V9 期望为 403 `NODE_IDENTITY_REQUIRED`、V10 理由码为 `NO_MATCHING_POLICY`、日志判据为「会话清单拉取失败」/ `list pending sessions failed`。签署时对照改后的部署包 diff | B-1 复核 §2.4、§6、§7 | | |

### 2.7 QA 签名

```
具名 QA：______________________    工号：____________
日期（CST）：__________________

我已独立打开证据原文，没有把代理复核抄进结论栏。
AC7 合取：________________
AC8：________________
负向矩阵（LAB / 生产分开）：________________
四眼：________________
§9.1 残余：________________
B-1 QA-1 / QA-2：________________

总结论（只选一项，由本人勾选）：
  ☐ CONDITIONAL（备注写明未闭合项）
  ☐ 不同意 / 保留意见
  ☐ 其他（写明）：________________

签名：__________________________
```

本页总结论即使由本人勾成通过，也只是 QA 意见。它不构成生产准入，也不代替 SEC 页。

---

## 3. SEC 签署页

SEC 核对的是误放、审计口径、残余是否按原文接受，以及本窗口没有把 `AUTHZ_PEP_MODE` 切到 enforce。总结论在 §3.7，现在留空。

### 3.1 AC7（安全口径）

十二项的期望与 §2.1 相同。SEC 额外卡住下面几条；结论仍由本人填写。

| ID | SEC 要看住的点 | 归档事实（供核对，不是本单结论） | 签署人结论 | 备注 |
|---|---|---|---|---|
| C1-AC7-01 | 范围只有一行 `RUNTIME_IDENTITY_MODE=enforce`。Human 签署该范围之前，代理意见不是开窗授权，也不是准入 | 变更已经执行。变更单待签 | | |
| C1-AC7-04 | 没有 `LEGACY_JWT=allow`、`ALLOW_ADMIN_ISSUE=true`、`AUTH_DISABLED=true` | 这三项在变更后仍未按「放开」出现 | | |
| C1-AC7-05 | `printenv` 字节是精确的 `enforce`。空值、错拼会静默回到 shadow（误放） | 执行记录记了容器内函数返回 `enforce`。签署时若环境已变，要重取 printenv，不能沿用 09:31 的句子 | | |
| C1-AC7-07 | 心跳 PERMIT 不能代替 QMS / gateway 的 200 | QMS 与 gateway 在该窗口为 0 | | |
| C1-AC7-08 | 任一负向被放行即 FAIL。生产与 LAB 分账 | 生产仅无凭据 401 | | |
| C1-AC7-09 | 生产 mTLS-only 未做，就不能写成生产拒绝已证明 | NOT RUN | | |
| C1-AC7-10 | 零 DENY 不是 scope 证明。DENY 形状在 LAB。无 token 明文 | 生产 DENY 0；`requestIdTag` 未单独核 | | |
| C1-AC7-11 | 四眼只读若出现 `RUNTIME_IDENTITY_REQUIRED`，按回滚条件处理 | SSO 只读 NOT VERIFIED；表计数未变 | | |
| C1-AC7-12 | 无副作用包含 `tenant_config` 仍为 1、迁移仍为 70。市场 PEP 仍是 shadow | 复核当时成立。签署时重数 | | |
| C1-AC7-02 / 03 / 06 | 基线、镜像内注册表、healthz 与「无迁移错误」 | 见 §2.1 同行 | | |

### 3.2 AC8（安全口径）

| ID | SEC 要看住的点 | 归档事实（供核对，不是本单结论） | 签署人结论 | 备注 |
|---|---|---|---|---|
| C1-AC8-01…08 | 生产回滚未演练。备份与删行等价不能写成 AC8 PASS。回滚不得删除审计、审批或业务数据。`off` 与 shadow 的放行相同，不用 `off` 当回滚，也不把 `LEGACY_JWT=allow` 当常规回滚 | 复核结论是 AC8 未演练、**NOT PASS**。LAB 见 PR #3 | | |

### 3.3 负向矩阵（安全口径）

| 项 | 归档事实（供核对，不是本单结论） | 签署人结论 | 备注 |
|---|---|---|---|
| LAB 14/14 与 0 `KNOWN_GAP` 只证明夹具进程里的拒绝形状 | 身份来自代理头，不是 enforce 下的真实证书握手 | | |
| 生产 AC7-08/09 | NOT RUN。不得写成生产负向 PASS | | |
| F1 | 证书节点 tenant 与 RIT tenant 不符时，LAB 为 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`。该收紧随含 F1 的镜像生效 | | |
| 跨租户生产负向 | 本材料不把 LAB N14 写成生产已阻断 | | |

### 3.4 四眼隔离（安全口径）

| 项 | 归档事实（供核对，不是本单结论） | 签署人结论 | 备注 |
|---|---|---|---|
| 审批路由不走 runtime identity PEP | 就绪包 §3.4 的代码事实。签署时若代码已变，以当时源为准 | | |
| 真实投票窗口不与本签署所覆盖的变更重叠 | 签署当时的 PENDING 行数是空栏，见待填项 | | |
| human SSO 只读 200 | 2026-12-08 复核为 NOT VERIFIED | | |
| 本窗口不做四眼投票、不写 decide | 执行记录声明未写。表计数未变是旁证 | | |

### 3.5 §9.1 残余（SEC 书面接受）

接受的是 §2.5 表里的句子，不是编号。SEC 在每一行填写 `书面接受` 或 `不接受`。不接受的行写明它是否挡住准入意见。

| 残余 | 签署人结论（书面接受 / 不接受） | 备注 |
|---|---|---|
| 零 DENY 只覆盖受众 mismatch | | |
| `runtime.resolve` 保持不可用，不进 AC7 通过数 | | |
| 四路负向与 AC7-09 在 LAB，不摘现网 RIT | | |
| 生产 AC8 未先演练；15 分钟是目标不是承诺 | | |
| 非法 MODE 静默回 shadow | | |
| I5：`ALLOW_ADMIN_ISSUE` 不在生产配置断言里 | | |
| O-7 = NOT POSSIBLE，不得写成已实现 | | |
| 全局 enforce，无按租户/按 Tool 开关 | | |
| I2 审计归属上限 | | |
| I3 前缀匹配 | | |
| I4 shadow 审计 best-effort | | |
| R-3 调用方 details 覆盖面 | | |
| R-4 聚合窗口最多错 60 秒 | | |
| R-5 畸形 query 键不脱敏 | | |
| R-6 503 分支无自动化用例 | | |
| R-7 同租户同资源会话归属 | | |
| R-8 状态标签早于签核 | | |
| R-9 测试限速 API 进入生产 barrel | | |
| R-10 多副本各自限速 | | |

另两项不属于 §9.1 原文、但 SEC 书面口径要单独写：

| ID | 期望 | 归档事实（供核对，不是本单结论） | 证据 | 签署人结论 | 备注 |
|---|---|---|---|---|---|
| SEC-1 | 接受「直写 policy 无 API 审计」的补偿：变更单、执行人/见证人、前后快照、SQL sha256、psql 输出。这是受控 DB 变更，不是无审计静默授权 | B-1 policy **生产未 apply**（材料生成时 `NOT RUN`）。补偿证据要等窗口 W-2/W-9 | B-1 复核 §4.5、§8 | | |
| SEC-2 | 接受 F1 行为收紧，以及 `market-session:*` 的精确语义：该行是 `mkt.session.read` 下任意会话资源的 PDP allow，发现路由之后还有资源门禁。本窗口不含 `AUTHZ_PEP_MODE=enforce` | `AUTHZ_PEP_MODE` 在 B-1 复核时生产未设。runtime identity 已是 `enforce`，两套门不要并成一句「已 enforce」 | B-1 复核 §5.4；变更单 §1.2 | | |

### 3.6 本页明确拒绝写成事实的句子

下列句子在本材料生成时不成立。SEC 只有在自己的证据栏填了新事实之后，才能改自己的结论；本文件不替 SEC 改写。

- 「C1 验收通过（AC7 PASS）」
- 「24h shadow 观测已完成」（实际是 22h 05m 08s，Human 对 E1 的接受只关闭「连续 24h」这一项门禁）
- 「生产回滚已演练」
- 「QA/SEC 已具名签署」
- 「生产准入」
- 「O-7 已实现」
- 「AC7-12 的通过线是 `tenant_config` 0 行」

### 3.7 SEC 签名

```
具名 SEC：______________________    工号：____________
日期（CST）：__________________

我已按 §9.1 的句子逐条填写接受或不接受，没有只签编号。
AC7：________________
AC8：________________
负向矩阵：________________
四眼：________________
SEC-1 / SEC-2：________________

总结论（只选一项，由本人勾选）：
  ☐ CONDITIONAL（备注写明未闭合项）
  ☐ 不同意 / 保留意见
  ☐ 其他（写明）：________________

书面口径附件：__________________________
签名：__________________________
```

本页总结论是 SEC 书面口径。它不构成生产准入，也不代替 Human 的准入签署。

## 4. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-08 | 初版。QA 页与 SEC 页分开。AC7 十二项、AC8、负向矩阵、四眼、§9.1 残余、E-6 所豁免的 QA-1/QA-2 与 SEC-1/SEC-2 均设空结论栏。未填任何签名、日期或「已签」。 |
