# B-1 AC7-08/09（B-1 侧）签认与 AC8 生产回滚计划（2026-12-11）

- 变更单：**`B-1-DEPLOY-20261208-01`**（[部署包 v2](b-1-deploy-package.md)；窗口证据 [b-1-deployment-evidence-20261210b.md](b-1-deployment-evidence-20261210b.md)；24h 报告 [b-1-24h-acceptance-20261211.md](b-1-24h-acceptance-20261211.md)）
- 签认对象：**AC7-08 / AC7-09（B-1 侧）**；**AC8 生产回滚计划（R1–R4）**
- 报告日期：**2026-12-11（CST）**；复核时点：`2026-12-11 17:03–17:08 CST`
- 代码/发布基线：`R` = `023559646a5d08848d5ffab9f74d8485a2ffe953`（tag `b1-r-0235596`）；镜像 `eaagp-governance:b1-0235596` = `sha256:a038a1f577a72bc587f9f6fe5b2b85b5598d6d8f13fd895bd593628469e4a3c2`；policy 目标行 `id=18`
- 判定依据：部署包 §9（V1–V15）/§10（O1–O8）/§11（R1–R4）/§12（S0–S9）；[C-3 负向矩阵](c1-ac7-negative-matrix.md)（LAB 14/14、F1–F3）；[C1 验收包](c1-enforce-readiness-package.md) §4.1/§4.2/§5（AC7-08/09、AC8-01…08 判据）
- 报告性质：**QA+SEC 代理独立复核（只读 / 文档）**。**未部署、未改配置、未发生产负向请求、未触发或演练回滚**；不替代具名人类 QA/SEC 签署，不构成生产准入
- **E-6 例外**：本窗口 QA/SEC 具名自然人签署已由 Human override 豁免（[签署单](b-1-witness-signoff-sheet.md) §8）。本文件是**代理结论**，**不得写成“QA/SEC 已签署”**；准入前必须补具名 QA/SEC（见 §5）

> **一句话结论：AC7-08/09（B-1 侧）= `CONDITIONAL`。** B-1 新路由的生产负向边界（无 policy→403、human→403、跨节点→403、跨租户→403）**4/4 符合预期**，legacy human 双分支回归 2/2 符合；但 AC7-08 全项中的 **C1 运行时身份负向（mTLS 无 RIT / 错受众 / 错 scope / 纯 Bearer / 过期·撤销 RIT / 错 tenant）仍只有 LAB 14/14、生产 `NOT RUN`**；**AC7-09 在 B-1 路由上是 `N/A`（纯 mTLS 设计，B1-4 已知未达成），不是 PASS**；具名 QA/SEC 未签。**AC8 = 计划 `PREPARED`，生产演练 `NOT RUN`**（LAB R1 163.83 ms / R3 4.385 s 只是机械证据，不等于生产）。**C 类 N/A ≠ PASS；生产准入 `NOT ADMITTED`。**

---

## 0. 结论摘要

| # | 项 | 结论 | 边界 / 依据 |
|---|---|---|---|
| 1 | **AC7-08（B-1 路由侧，生产）** | **PASS（子集 4/4）** | V3 / V5(G6) / V6 / V7 全部按预期 403；**但这是 AC7-08 的 B-1 路由子集，不是 AC7-08 全项**（§3.2） |
| 2 | **AC7-08（C1 运行时身份负向，生产）** | **`NOT RUN`** | 仅 LAB 14/14（本会话复跑 15/15 tests、14/14 用例、0 `KNOWN_GAP`）；生产未发受控负向请求（§3.3） |
| 3 | **AC7-09（B-1 路由）** | **`N/A`** | B-1 路由按设计接受“已登记节点证书、无 RIT”（B1-4 已知未达成）；**N/A ≠ PASS**，不得据此关闭 AC7-09（§3.4） |
| 4 | **AC7-09（C1 端点）** | **LAB PASS / 生产 `NOT RUN`** | LAB N5/N6 401 `RUNTIME_IDENTITY_REQUIRED`；生产未复跑（§3.4） |
| 5 | **AC7-08/09（B-1 侧，合项）** | **`CONDITIONAL`** | 代理复核可接受“B-1 路由边界已证”的事实，**拒绝**写成 AC7-08/09 已通过（§3.7） |
| 6 | **AC8 生产回滚计划** | **`PREPARED`（R1–R4）** | 触发条件、耗时目标、验证、证据、责任人见 §4；**目标为拟定值，未获批准、未实测** |
| 7 | **AC8 生产演练** | **`NOT RUN`** | 本窗口未触发回滚；LAB 机械演练不构成生产演练（§4.11） |
| 8 | **C 类（请求质量）** | **`N/A`** | 24h 内无业务工具调用/业务会话，分子分母为空；**N/A ≠ PASS**（§3.5） |
| 9 | **生产准入** | **`NOT ADMITTED`** | `AUTHZ_PEP_MODE` 仍 unset；AC7 剩余负向、AC8 演练、具名 QA/SEC 均为独立门禁（§5） |

---

## 1. 复核范围、来源与独立性

### 1.1 本会话实际执行的只读动作（可复算）

| # | 动作 | 结果 |
|---|---|---|
| 1 | `git rev-parse HEAD` | `9e0f7e7164579f26af1b7a4e573abc079f7bc858`（docs 提交，无生产代码改动） |
| 2 | `git merge-base --is-ancestor 9cdcdf0 HEAD` / `c96a532 HEAD` | 均 exit 0（B-1 修复与 F1–F3 均在基线内） |
| 3 | `git diff 0235596 HEAD -- governance node-agent` | **空输出**（被测治理面/节点代码与 `R` 一致；差异仅在 `deploy/` 文档与脚本） |
| 4 | `Get-FileHash deploy/b-1-apply-policy.sql` | `BA4B2DD82F1D32539E4DA554ACAAC34BDBB2A3555AC459528366BB2DD497DD29`，与证据 `ba4b2dd8…dd29` **一致** |
| 5 | **AC7 负向矩阵 LAB 独立复跑**（`governance/test/c1-ac7-negative-matrix.test.mjs`，Node **v24.19.0**，embedded PG，未连生产） | **15 tests / 15 pass**；SUMMARY `total=14 pass=14 knownGaps=[]`；审计 12 行、`audienceShadowFoldedFalse=3/3`、`nonAudienceShadowFoldedFalse=9/9`、`shadowFoldedMissing=0`；`sessionReason=RUNTIME_SESSION_NOT_FOUND`；duration 31,962 ms |
| 6 | O2 逐小时算术复算 | `119 + 240×20 + 239×3 + 126 = 5,762`；与严格 24h 复算一致 |
| 7 | 文档交叉核对（24h 报告 ↔ 窗口证据 ↔ 部署包 ↔ C-3 矩阵 ↔ 实验室演练） | 数值/口径逐项一致；差异仅在已披露的 5,777/5,762 采集尾巴（§2.2） |

命令（便于复算）：

```powershell
cd "E:\work\deepseek harness"
git rev-parse HEAD
git merge-base --is-ancestor 9cdcdf0 HEAD; $LASTEXITCODE
git merge-base --is-ancestor c96a532  HEAD; $LASTEXITCODE
git diff --stat 023559646a5d08848d5ffab9f74d8485a2ffe953 HEAD -- governance node-agent
(Get-FileHash deploy/b-1-apply-policy.sql -Algorithm SHA256).Hash

cd governance
$env:C1_AC7_EVIDENCE_DIR = "$env:TEMP\ac7-reverify-20261211"
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/c1-ac7-negative-matrix.test.mjs
```

> 复跑使用本机临时证据目录（未入库、未提交）；测试使用 **embedded-postgres** 本地临时库与**测试签名密钥**，**不是生产库、不是生产密钥、不是生产证书**。

### 1.2 独立性

- 本文件由**独立 QA+SEC 代理会话**完成：未参与 B-1 修复实现、未参与部署窗口执行、未使用执行人身份、**未连接生产**。
- 与执行侧只共享仓库读权限与本地 LAB 运行环境；结论只基于仓库文档 + 证据交叉核对 + LAB 复跑。
- **E-6**：具名 QA/SEC 未签（Human override）；本代理结论不构成具名签署，也不改变任何 `NOT RUN`。

### 1.3 “B-1 侧”的口径（防止把 C1 判据算成 B-1 成果）

| 口径 | 含义 | 本轮证据 |
|---|---|---|
| **B-1 路由边界** | 新路由 `mkt.session.node.list` 的**主体/身份/租户/资源**边界：无 policy、human、跨节点、跨租户、legacy 双分支 | 生产窗口探针 V3/V5/V6/V7/V9（§3.2） |
| **C1 运行时身份负向** | `RUNTIME_IDENTITY_MODE=enforce` 的 mTLS/RIT/受众/scope/tenant 拒绝面（心跳、gateway、resolve） | LAB 14/14（§3.3）；**生产 `NOT RUN`** |
| **C 类请求质量** | 生产业务工具调用/业务会话的比率指标 | **`N/A`**（无业务流量） |

> **AC7-08/09 是 C1 的验收条款**，不是 B-1 新增条款。B-1 侧只能对“新路由边界”提供生产负向证据；把 B-1 路由 4/4 说成“AC7-08 PASS”属于口径越界。

---

## 2. O1–O8 / H01–H23 / PERMIT 口径复核

> 本会话**未连生产**；以下是对既有证据的**交叉核对与算术复算**，不是重新采集。核对对象：[24h 报告](b-1-24h-acceptance-20261211.md) §1–§4、[窗口证据](b-1-deployment-evidence-20261210b.md) §11.2/§11.3、封版摘要 `hourly/H24-final-summary-20261211T0735Z.txt`。

### 2.1 O1–O8 逐项

| # | 指标 | 阈值 | 24h 实测 | 本会话复核 | 判定 |
|---|---|---|---|---|---|
| O1 | 新路由 `DENY`（排除已登记探针） | 0 | **0** | 24h 报告与窗口证据一致；探针 `9b424d51…` 已登记排除 | **PASS** |
| O2 | 新路由 `PERMIT` 数/频率 | ≈5,760/24h；逐小时 ≥200/h | 封版 **5,777**；严格 `[T,T+24h)` **5,762**（≈240.1/h） | 逐小时合计 `119+240×20+239×3+126=5,762`，算术自洽；无完整小时 <200 | **PASS** |
| O3 | `PERMIT` 轮询 max lag | ≤60s；>300s = 0 | **15.650s** | 与 15s 轮询一致；无断档记录 | **PASS** |
| O4 | 5xx / 503 | 0 / 0 | **0 / 0**（195,849 行日志） | 口径为 `"statusCode":5` / `"statusCode":503`，与 V13 一致 | **PASS** |
| O5 | legacy `mkt.session.list` 新行 | 0 | **0** | 与 H01–H23 逐小时 `legacy=0` 一致 | **PASS** |
| O6 | 主体/租户（新路由） | 仅 `node.win.1 / node / tenant-a` | **仅此一组**（5,762 行） | 与 O2 行数同源 | **PASS** |
| O7 | 心跳 / RIT | max gap ≤60s；RIT `PERMIT`；非 `PERMIT`=0 | 心跳 **8,637 / 8,637**；max gap **15.346s / 16.564s**；RIT **52** 全 `PERMIT`；`TENANT_MISMATCH` **0** | 8,637×10s ≈ 23.99h，数量级自洽 | **PASS** |
| O8 | 开关与运行态未变 | `AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；env/compose sha 不变；health 200；restart 0；migrations 70；policy target=1 | 全部符合 | 与窗口 §4/§11.2 基线逐项一致 | **PASS** |

**health / policy / AUTHZ 专项核对**（检查时点 `2026-12-11T09:00:22Z`）：

| 项 | 值 | 核对结论 |
|---|---|---|
| healthz | **200** | 与 23 个快照 + 封版摘要一致 |
| 容器 | running / **restart 0** / started `2026-12-10T06:54:42.908Z` | 24h 内未重建 |
| 镜像 | `sha256:a038a1f5…a3c2` | 未替换（与部署 §4 一致） |
| migrations | **70** | 无 schema 变更 |
| policy | 总数 **2**；目标行 **id=18** 恰 1 行（`node.win.1 / market-session:* / mkt.session.read / NULL / allow`）；无 `market:*`、无 deny | 与 policy apply 证据一致；`policy#13` 未动 |
| `AUTHZ_PEP_MODE` | **`<unset>`** | 未切 enforce；24h 内未变 |
| `RUNTIME_IDENTITY_MODE` | **`enforce`** | C1 既有；未变 |
| `MARKET_*` | `.env.prod` 计数 **0** | 未开 |
| env/compose | `b64e2353…efb688` / `e9bb19f5…9a6e38` | 与 `pre/` 逐字节一致 |

### 2.2 `PERMIT=5,777` 与 `5,762` 的口径（必须成对引用）

| 值 | 出处 | 查询条件 | 含义 |
|---|---|---|---|
| **5,777** | `hourly/H24-final-summary-20261211T0735Z.txt` | `decided_at >= T_switch`（**无上界**），采集 `07:35Z` | 含 `07:31:33Z → 07:35Z` 约 3.5 分钟的 **15** 条轮询尾巴 |
| **5,762** | 24h 后严格复算（`>= T` 且 `< T+24h`） | 严格 `[T_switch, T_switch+24h)` | **精确 24h `PERMIT` 值**；逐小时合计同值 |

- 差额 **15** 与采集尾巴一致（5,777 − 5,762 = 15），**不是数据矛盾**。
- 两者均远超“≈5,760 ±20%”，且逐小时最低 **239/h** > 200/h 下限，**不改变 PASS**。
- **引用纪律**：正式写“24h 精确 `PERMIT` 数”必须用 **5,762**；引用 **5,777** 必须同时标注“封版摘要原值（含 ~3.5 分钟尾巴）”。禁止把 5,777 单独写成“24h 精确值”或与 5,762 混用比较。

### 2.3 H01–H23 快照复核

| 项 | 核对结果 |
|---|---|
| 快照数 | **23/23**（H01–H23），全部 `verdict=PASS`；另有 `H24-final-summary`（`07:35Z`） |
| 首/末 | H01 `2026-12-10T08:35:16Z`（`T_switch`+1h 附近）；H23 `2026-12-11T06:35:11Z`（`T_switch`+23h 附近） |
| 每快照 | `PERMIT` 39–40 次/10min（≈234–240/h）；`legacy=0`；`health=200`；`mode=enforce`、`authz_pep=unset`、`policy_target=1` |
| 异常 | **H21=39 次**（边界抖动，仍 ≈234/h）——已在 24h 报告 §3 注明，不构成阈值失败 |
| 小时桶 | 25 个 `date_trunc('hour')` 桶：首桶 119、末桶 126（均为不完整小时），中间 20 个 240 + 3 个 239 |

> H01 采集秒为 `:16`、其余多为 `:00–:14`，属采集抖动，不影响按 10 分钟窗口的计数口径。

### 2.4 复核发现

1. **0 项数值不一致**：O1–O8、H01–H23、5,762/5,777、health/policy/AUTHZ 与窗口证据逐项对得上。
2. **1 项口径提示（已披露，不重复扣分）**：5,777 只能作封版原值；正式精确值用 5,762（§2.2）。
3. **1 项记录性缺口（本次补）**：24h 报告与窗口证据此前未登记到 [Ops 索引](README.md)；本次已在索引补登。
4. **不改变的边界**：以上全部是**技术观测**；C 类 N/A、AC7 剩余负向、AC8 演练、具名签署、准入均不在 O1–O8 的证明范围内。

---

## 3. AC7-08 / AC7-09（B-1 侧）逐项证据与判定

### 3.1 判定口径

| 判定 | 含义（本文件用法） |
|---|---|
| **PASS（生产）** | 生产窗口内实际发出受控请求，HTTP 码 + 决策/审计行符合预期，且有 requestId/决策 ID |
| **PASS（LAB）** | 仅在隔离 LAB（测试进程 + embedded PG + 测试证书/密钥）复现，**不得**写成生产 PASS |
| **`N/A`** | 该判据在 B-1 路由的**设计上不适用**；**N/A ≠ PASS**，必须由对应端点另行取证 |
| **`NOT RUN`** | 明确未执行；不得用其他环境的 PASS 代替 |

### 3.2 表 A：B-1 路由的生产负向与边界回归（已执行）

| ID | 用例 | 预期 | 生产实测 | 判定 | 证据 |
|---|---|---|---|---|---|
| A1 | **无 policy** 访问新路由（V3） | 403 `ACTION_DENIED` / `NO_MATCHING_POLICY` + DENY 决策行 | **403**；DENY 行 `requestId=8081ea5f-32e7-4dd9-84bd-a4d1e9420976`，`decided_at=06:58:44.544804Z`，`pepMode=shadow`、`enforced=false`、`diff=PDP_STRICTER` | **PASS** | 窗口证据 §7、`post/phaseA-decision.tsv` |
| A2 | **human JWT** 访问新路由（V5/G6/V2） | 403 身份门（非 404） | **403 `NODE_IDENTITY_REQUIRED`**；requestId `5f71dc06-1af2-4267-b2ea-4809b836d2b1`；同请求的路由级 PDP 决策为 human `PERMIT`（shadow）——**PERMIT 行 ≠ 已授权访问** | **PASS**（拒绝成立；错误码按端点，见 F4） | 窗口证据 §6 |
| A3 | **跨节点** `:nodeId=node.lab.c1`（V6） | 403 身份不匹配 | **403 `NODE_IDENTITY_MISMATCH`**（节点侧 probe 原文为权威；requestId 与 3 条 PERMIT 行的逐一映射按执行顺序推定，D-3） | **PASS** | 窗口证据 §9（`post/decisions-node-route-postB.tsv`） |
| A4 | **跨租户** `resourceId=dshres.tenant-b…`（V7） | 403 `SHR_*`，不返回 session | **403 `SHR_RESOURCE_NOT_REGISTERED`**，未返回任何 session | **PASS** | 窗口证据 §9 |
| A5 | **service 身份**（V8） | 403 `NODE_IDENTITY_REQUIRED` | **`NOT RUN`（生产无可用 service 证书）**；LAB 9/9 覆盖 | **`NOT RUN`** | 部署包 §9.2/§14 |
| A6 | **legacy human 无 `resourceId`**（V9-a） | 400 `SES_RESOURCE_REQUIRED` | **400**；requestId `e56aab30-bf92-4a70-aec1-62725fc1f56f` | **PASS**（边界回归） | 窗口证据 §6 |
| A7 | **legacy human 带 `resourceId`**（V9-b） | 403 `NODE_IDENTITY_REQUIRED`（既有语义） | **403**；requestId `f0fcffde-5161-41af-ba8f-e9a2581c38fe` | **PASS**（边界回归） | 窗口证据 §6 |
| A8 | **有 policy 正向**（V4，对照） | 200 / `PERMIT` | **200 `items=[]`**；3×`PERMIT / EXPLICIT_ALLOW / diff=MATCH`（`e5db21dd…`、`1a577fda…`、`ae2782c0…`），`pepMode=shadow`、`enforced=false`；`runtimeActor=null`（B1-4 已知） | **PASS（对照，非负向）** | 窗口证据 §9 |

**表 A 小结**：新路由生产负向 **4/4**（A1–A4）符合预期，legacy 边界回归 **2/2**（A6–A7）符合；**但这是 B-1 路由边界，不是 AC7-08 全项**。A8 的 `enforced=false` 是 shadow 语义，**不得**误读为“授权未生效”——B-1 的拒绝由 handler 的 `requireNodeSessionRead` 执行（部署包 §9 语义前提）。

### 3.3 表 B：C1 运行时身份负向（LAB 14/14；生产 `NOT RUN`）

> 来源：[C-3 矩阵](c1-ac7-negative-matrix.md) §2/§5/§8；本会话在 `c96a532 ⊆ HEAD` 且 `governance` 树与 `R` 相同的条件下**独立复跑 15/15 tests、14/14 用例、0 `KNOWN_GAP`**。全部为 **LAB**（独立 Node 进程 + embedded PG + 测试签名密钥；mTLS 由受信代理头注入指纹，**非真实 TLS 握手**）。

| AC7 子项 | LAB 用例 | LAB 实测 | 判定（LAB） | 生产 |
|---|---|---|---|---|
| mTLS 无 RIT → 心跳 / gateway | N5 / N6 | **401 `RUNTIME_IDENTITY_REQUIRED`**（不再折叠） | PASS | `NOT RUN` |
| mTLS + 错受众 | N7 | **401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`**（route PEP） | PASS | `NOT RUN` |
| mTLS + scope 不足 | N8 | **403 `RUNTIME_IDENTITY_SCOPE_DENIED`** | PASS | `NOT RUN` |
| 纯 Bearer 跨受众 | N3 / N4 | **401 `AUDIENCE_MISMATCH`**（全局门） | PASS | `NOT RUN` |
| 纯 Bearer 无工具 scope | N9 | **403 `SCOPE_DENIED`**（shadow 绕过点关闭） | PASS | `NOT RUN` |
| human JWT 作运行身份 | N2 | **401 `RUNTIME_LEGACY_JWT_FORBIDDEN`**（gateway 端点） | PASS | `NOT RUN` |
| 无凭据 | N1 | **401 `unauthorized`**（全局门，无 runtime 审计，见 F5） | PASS | `NOT RUN` |
| RIT 过期 / 撤销 | N10 / N11 | **401 `EXPIRED` / `REVOKED`** | PASS | `NOT RUN` |
| 错 tenant（纯 Bearer / mTLS+RIT） | N13 / N14 | **403 `TENANT_MISMATCH`**；N14 为 F1 修复后的证书权威 tenant 拦截 | PASS | `NOT RUN` |
| session 绑定失败 | N12 | **409 `RT_SESSION_NOT_ACTIVE`**；审计 `details.reasonCode=RUNTIME_SESSION_NOT_FOUND`（F3） | PASS | `NOT RUN` |
| 审计 `shadowFolded=false` | 12 条 DENY 行 | 受众 **3/3** + 非受众 **9/9**，字段缺失 **0**（F2） | PASS | `NOT RUN` |

**表 B 小结**：LAB 14/14 证明**代码路径**的拒绝语义，**不证明生产**。生产 `RUNTIME_IDENTITY_MODE=enforce` 虽已生效，但本轮生产窗口只做了正向冒烟（G5b）与 24h 观测（心跳/RIT 全 `PERMIT`），**没有**向生产发上表任何受控负向请求。

### 3.4 AC7-09 专项：B-1 路由 `N/A`，C1 端点 LAB PASS / 生产 `NOT RUN`

| 范围 | 事实 | 判定 |
|---|---|---|
| **B-1 新路由** | 节点以**已登记 mTLS 证书**访问 `/api/v1/nodes/:nodeId/sessions`；**不携带 RIT** 是 B-1 的正常路径（V4 200/PERMIT；`environment.runtimeActor=null`，**B1-4 已知未达成**） | **`N/A`** —— AC7-09 要求“mTLS-only 被拒绝”，B-1 路由按设计**接受** pure mTLS；在此断言 PASS 属类别错误 |
| **C1 端点**（心跳 / gateway） | LAB N5/N6：已登记节点指纹、无 RIT → **401 `RUNTIME_IDENTITY_REQUIRED`** | **PASS（LAB）** |
| **C1 端点（生产）** | 未发“已登记证书 + 无 RIT”的受控请求 | **`NOT RUN`** |

> **明确写法**：AC7-09 在 B-1 侧记为 **`N/A`，不是 PASS**。B1-4（纯 mTLS 无 RIT binding）是已知未达成项，不能反过来当作“AC7-09 已满足”的证据。

### 3.5 C 类（请求质量）：`N/A`，不是 PASS

- 24h 内**无业务工具调用/业务会话**，C 类各比率的**分子与分母均为空**；观测到的 5,762 次是新路由的**节点轮询发现请求**，不是业务请求质量样本。
- 因此 C 类结论只能是 **`N/A`**。**不得**把“无失败”写成“质量达标”，也不得据此关闭 C 类门禁；需在生产业务流量出现后重新取样。

### 3.6 F1–F3 复核（C-3 矩阵的三项修复）

| 修复 | 内容 | 复核证据 | 判定 |
|---|---|---|---|
| **F1** | mTLS + 已签名 RIT 的 `tenantId` 与证书节点权威 tenant 交叉校验 → 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` | `c96a532 ⊆ R`（merge-base exit 0）；LAB N14 复跑 403 + DENY 审计（`expectedTenantId=tenant-a`、`tokenTenantId=tenant-b`）；生产侧 F1 随镜像生效，G5b 冒烟 30+30 心跳全 `PERMIT`、`TENANT_MISMATCH` 0，24h 心跳 8,637×2 全 `PERMIT`、`TENANT_MISMATCH` 0 | **PASS（LAB）/ 生产回归未出现** |
| **F2** | 全部 enforce DENY 审计显式 `shadowFolded=false` | 复跑 `audienceShadowFoldedFalse=3/3`、`nonAudienceShadowFoldedFalse=9/9`、`shadowFoldedMissing=0` | **PASS（LAB）** |
| **F3** | session 绑定失败审计携带具体 `reasonCode` | 复跑 409 响应不变；`details.reasonCode=RUNTIME_SESSION_NOT_FOUND`、`details.sessionId=…` | **PASS（LAB）** |

**口径备注**（来自 C-3 矩阵 §4）：

- **F4**：human JWT 打**心跳**会先被 fleet preHandler 拒绝为 `NODE_IDENTITY_REQUIRED`，早于 `RUNTIME_LEGACY_JWT_FORBIDDEN`；因此 AC7-08 的 human JWT 用例按**端点**取证（gateway 端点才是 legacy 码）。B-1 路由的 human 403 `NODE_IDENTITY_REQUIRED` 与此一致，**不是缺口**。
- **F5**：全局门拒绝（无凭据、纯 Bearer 错 tenant）先于 runtime 审计入口，不写 `runtime_audit_event`——现有设计，AC7-10 的“DENY 行”不适用于这两类。
- **F6**：RIT 无 nonce（只有 `jti` 撤销）；“nonce 重放”对应审批 nonce，13/13 PASS，**不能用 RIT 重放替代**，也不得虚构 RIT nonce 机制。

### 3.7 AC7-08/09（B-1 侧）判定

| 范围 | 判定 |
|---|---|
| 仅限 **B-1 路由边界** | **PASS（代理）**：A1–A4 生产负向 4/4 + A6–A7 边界回归 2/2；A5 `NOT RUN`、A8 对照 PASS |
| 作为 **AC7-08/09 整项** | **`CONDITIONAL`**：C1 运行时身份负向仅 LAB、生产 `NOT RUN`；AC7-09 在 B-1 路由 `N/A`（非 PASS）；E-6 具名签署缺省 |

**为什么不是 SIGNED**

1. AC7-08 的六类负向中，**只有 human JWT 一类**在 B-1 路由有生产拒绝证据（403 `NODE_IDENTITY_REQUIRED`，错误码按端点不同，见 F4）；**跨节点 / 跨租户 / 无 policy 是 B-1 边界项，不在 AC7-08 六类之内**；mTLS 无 RIT、错受众、错 scope、纯 Bearer、过期/撤销的**生产**执行全部 `NOT RUN`。
2. AC7-09 在 B-1 路由是 `N/A`，在 C1 端点只有 LAB；生产 `NOT RUN`。
3. E-6 只豁免“具名自然人签署”，**不豁免判据本身**；代理结论不能写成 QA/SEC 已签。

**为什么不是 REFUSED**

- B-1 变更设计本体（顺序、policy 语义、handler PDP、跨租户 403、shadow 不变量）成立；生产负向 4/4 与 24h 技术观测均未发现回归；剩余缺口是**未执行项与签署**，不是**已证缺陷**。拒绝会把“未做”误判为“做错”。

**升级为 SIGNED 的条件（全部满足）**

1. 在受控生产窗口执行 AC7-08 剩余负向（mTLS 无 RIT / 错受众 / 错 scope / 纯 Bearer 跨受众 / RIT 过期·撤销 / 错 tenant），逐项留 requestId + 审计行；
2. 执行 AC7-09 生产取证（已登记节点证书 + 无 RIT → 401），并记录证书指纹（不写私钥）；
3. 具名 QA 独立复算、具名 SEC 出书面口径（E-6 补签）；
4. 明确不以 LAB 结果替代生产结论，且 C 类仍保持 `N/A`（直至有业务流量样本）。

---

## 4. AC8：生产回滚计划（R1–R4）

### 4.1 状态与边界（先读）

- **计划状态：`PREPARED`**；**生产演练：`NOT RUN`**；**生产实操：`NOT RUN`**（本窗口未触发回滚）。
- **LAB 机械证据（不等于生产演练）**：[B-1 LAB 演练](b-1-lab-drill-20261209.md) R1 `resident.env` nodes→legacy **163.83 ms**（配置+进程+行为）、R3 新 tag→旧 tag **4.385 s**（healthz 200、节点路由 403→404）、源码恢复 **303.10 ms**；旧 tag 为本机 `c1-56a231b`，**不是**生产 `055be0b3…`；LAB 无真实业务流量、无生产 `.env.prod`、无企业 CA。
- **纪律**：顺序 **R1 → R2 → R3 → R4**，禁止跳层；**R1 未完成不得先做 R3**（节点仍走 nodes 路由时回切镜像会 404）；**不得**把改 `AUTHZ_PEP_MODE` 当回滚手段；**不得**删审计/审批/业务数据。
- **时间目标为拟定值**（本文件首次给出，**待 Human/QA 批准**，且**未在生产实测**）；LAB 值只能作下界参考。

### 4.2 触发条件

| 触发级 | 条件（任一） | 首要动作 |
|---|---|---|
| **T-R1**（节点侧止血） | 节点切换后 5 分钟新路由 `PERMIT` < 10 次；节点出现未预期 403；`resident.log` 出现 `会话清单拉取失败` / `list pending sessions failed`；节点心跳断档 > 60s；resident 反复重启（S7） | **R1** |
| **T-R1b**（24h 观测异常） | `O1 > 0`（不可归因）；`O4 > 0`；`O5 > 0`；healthz 非 200 连续 > 1min；发现未登记 env/compose 变更；节点被重注册/证书变更（S8 / 部署包 §10 停止规则） | **R1**（节点侧）+ 评估 **R3** |
| **T-R2**（移除授权） | R1 已完成且决定中止 B-1；或 SEC 要求撤销该行；或 policy 行出现非预期命中 | **R2** |
| **T-R3**（治理面回切） | 部署后 healthz ≠ 200 / migrations ≠ 70 / restart > 0（S3）；5 分钟 C1 冒烟失败（S3b）；5xx 激增；路由级回归；完整中止 B-1 | **R3**（若 S3b/S3 时节点未切换，R1/R2 不适用） |
| **T-R4**（灾难） | R1–R3 均失败且影响扩大；数据库损坏/不可用；必须回到 B0 时点 | **R4**（需 Human + DBA 书面批准） |

### 4.3 R1：节点回 legacy（最快止血）

| 项 | 内容 |
|---|---|
| **前置** | 记录当前时间、任务名（N2 记录；无记录时按 `MfgDshNodeAgent*` 唯一 Running/Ready 判定）、`RESIDENT_CONFIG` 实际路径、`resident.env`/`config.env` sha |
| **动作** | ① `Stop-ScheduledTask` 停实际任务；② 强杀残留 `resident.mjs` / `node-agent.mjs` 进程；③ 从**实际加载**的配置文件删除 `SESSION_PENDING_ROUTE` 行（`RESIDENT_CONFIG` 优先，且所有含该行的候选文件都删；写回 UTF-8 **no BOM**）；④ 备份被改文件；⑤ `Start-ScheduledTask`；⑥ 看 `resident.log` |
| **耗时目标（拟定）** | 机械 ≤ **3 min**；决策到执行 ≤ **5 min**（生产含 stop/start、mTLS 握手、RIT 续期；LAB 163.83 ms 仅配置+短进程） |
| **验证（全部满足）** | 任务 `Running`、无残留 node 进程；`SESSION_PENDING_ROUTE` 在所有候选文件中 **absent**；`resident.log` 出现 legacy `/market/sessions` 200；DB 出现新的 `mkt.session.list` 行（shadow 200），且 **`mkt.session.node.list` 不再新增**；心跳恢复、无 403 循环 |
| **证据** | `rollback-<stamp>/pre/`（时间/任务名/配置 sha/决策计数）+ `r1/`（前后配置 sha、行数、日志尾、任务状态、DB 计数、时间线） |
| **责任人** | 节点侧执行：刘国良（`00002018`）；见证：黄国庆（`00001509`）；批准：Human |

> **常见失败**：只改 `config.env` 而 `resident.env` 仍含该行 → 节点仍走 nodes 路由并 403（LAB 已复现该优先级陷阱）。必须按实际 `RESIDENT_CONFIG` 改。

### 4.4 R2：删除 policy 行

| 项 | 内容 |
|---|---|
| **前置** | R1 已完成（节点已回 legacy）；快照当前 policy 全表与目标行 id |
| **动作** | 执行部署包 §6.5 的 `DELETE`（谓词精确：`subject='node.win.1' AND resource='market-session:*' AND action='mkt.session.read' AND data_scope IS NULL AND effect='allow'`）；`DELETE 1` 或幂等 `DELETE 0` |
| **耗时目标（拟定）** | ≤ **2 min** |
| **验证** | 目标行 **0**；policy 总数回到 **1**（仅 `policy#13`，逐字段未变）；legacy 节点请求仍 200；新路由无新 `PERMIT` |
| **证据** | `r2/`（DELETE 输出、前后 `policy` tsv、目标行计数、legacy 探针） |
| **责任人** | 治理面执行：刘国良；见证：黄国庆；批准：Human |

> **禁止**：在 R1 之前删 policy（仍在 nodes 路由的节点会立刻 403）；用 `TRUNCATE policy`；删除 `policy#13`。

### 4.5 R3：治理面镜像回切

| 项 | 内容 |
|---|---|
| **前置** | R1（及按需 R2）已完成；**执行前重新确认** `deploy-governance:rollback-b1` 仍指向 `sha256:055be0b3…4ac46`（tag 可能被 repoint，不得只信历史记录） |
| **动作** | `docker tag deploy-governance:rollback-b1 deploy-governance:latest` → `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-build --no-deps --force-recreate governance`（**禁止 `--build`**） |
| **耗时目标（拟定）** | 机械 **10–30 s**（LAB 4.385 s；生产含跨机 I/O）；含验证 ≤ **10 min** |
| **验证** | 容器 running / restart 0；镜像 digest = `055be0b3…`；healthz **200**；migrations **70**（`applied=0`）；**节点路由 404**（路由不存在）；legacy 路由语义不变；`.env.prod`/compose sha 仍 `b64e2353…`/`e9bb19f5…` |
| **源码漂移（F-5a，必做二选一）** | (a) 从 `pre/governance-src` 逐字节恢复 `/opt/eaagp/governance`，`diff -r` 空差异；或 (b) 在证据与变更单登记「**源码=新 / 镜像=旧**」漂移事实、开修复单，并明确漂移解除前**禁止**任何 `up -d --build`。本窗口 D-1 未构建，源码目录应仍为旧源（`route-security.ts` 不含 `mkt.session.node.list`），但**必须现场复核**，不得假定 |
| **证据** | `r3/`（`docker inspect`、`image inspect`、healthz、migrations、路由响应、env/compose sha、源码 `diff -r`/漂移登记） |
| **责任人** | 治理面执行：刘国良；见证：黄国庆；批准：Human |

> **风险**：R3 只回切镜像，不回滚源码。若留下“源码=新/镜像=旧”且未登记，未来任何 `up --build`（含无关排障）会**静默重建 B-1 镜像**。

### 4.6 R4：全量恢复（灾难）

| 项 | 内容 |
|---|---|
| **前置** | R1–R3 均失败且影响扩大；**Human + DBA 书面批准**；先导出/封存窗口后审计与决策（不得只删审计） |
| **动作** | 恢复 B0 dump（`pre/mfg_governance-b1b-before.dump`，15,568,507 B，TOC 976）；恢复源码与节点备份；按需重建容器 |
| **耗时目标（拟定）** | ≤ **60 min**（不含审批/取证；dump 15.5 MB，主要耗时在批准与验证） |
| **验证** | migrations 70；表计数回到 B0 基线（`policy 1 / tenant_config 1 / market_grant 19 / market_listing 17 / market_session 72 / approvals 33 / node 2`）；healthz 200；节点心跳/legacy 200；审计未被人为删除 |
| **代价（必须写明）** | **会丢失窗口后写入**（含 24h 的 5,762 条决策与审计）；因此 R4 不是“清理手段”，只能是灾难恢复 |
| **禁止** | 用 R4 代替 R1–R3；删审计；改 `AUTHZ_PEP_MODE` 当回滚 |
| **责任人** | Human 批准；DBA 执行 DB 恢复；刘国良执行应用/节点；黄国庆见证 |

### 4.7 顺序约束与依赖

| 关系 | 约束 |
|---|---|
| R1 → R3 | **必须先 R1**：节点仍在 nodes 路由时回切镜像 → 路由 404，节点发现失败 |
| R1 → R2 | **必须先 R1**：先删 policy 会让仍在 nodes 路由的节点立刻 403 |
| R2 → R3 | 部署包顺序为 R1→R2→R3；若只是镜像层回切（节点未切换），R1/R2 不适用（S3/S3b） |
| R4 | 只在 R1–R3 失败且影响扩大时；不得跳层直接 R4 |

### 4.8 耗时目标汇总（拟定，待批准）

| 层 | 机械目标 | 端到端目标（含决策/验证） | LAB 参考 | 生产实测 |
|---|---|---|---|---|
| R1 | ≤3 min | ≤5 min | 163.83 ms | **`NOT RUN`** |
| R2 | ≤1 min | ≤2 min | —（SQL 自测 13/13） | **`NOT RUN`** |
| R3 | 10–30 s | ≤10 min | 4.385 s | **`NOT RUN`** |
| R1+R2+R3 | — | **≤15 min** | — | **`NOT RUN`** |
| R4 | ≤60 min | ≤60 min（不含审批） | — | **`NOT RUN`** |

> 上表是**本轮拟定的验收目标**，未获 Human/QA/SEC 批准，也**未在生产测量**。任何引用必须标注“拟定/未实测”。

### 4.9 回滚演练判定与证据封存（未来执行时）

**判定（建议）**：

1. 每一层按 §4.3–§4.6 的“验证”全部满足，且时间线完整；
2. 回滚后**不残留** `SESSION_PENDING_ROUTE=nodes`、不残留目标 policy 行（若执行 R2）、容器镜像回到 `055be0b3…`（若执行 R3）；
3. 不因回滚删除审计/审批/业务数据（R4 除外，且须批准）；
4. 证据目录 `SHA256SUMS` 全 OK，README 写明“演练/实操”与边界；
5. 具名 QA 复算 + 见证人签署 + Human 确认。

**证据目录（建议约定）**：`/opt/eaagp/evidence/rollback-<UTCstamp>/`（`pre/ r1/ r2/ r3/ r4/ timeline.txt README.md SHA256SUMS`）。

### 4.10 对照 C1 AC8-01…08 的覆盖（B-1 口径）

| C1-AC8 | B-1 对应 | 当前状态 |
|---|---|---|
| AC8-01 触发条件 + 批准人 | §4.2 + §4.3–§4.6 责任人 | **计划已定义**；生产演练 `NOT RUN` |
| AC8-02 回滚前留证 | §4.3 前置 / `pre/` 捕获清单 | **计划已定义**；生产 `NOT RUN` |
| AC8-03 恢复 env 逐字节 | B-1 **不改 env** → 改为 R1 节点配置恢复；env 维度 **`N/A`** | **`N/A`（≠ PASS）** |
| AC8-04 重建容器 | R3 `up -d --no-build` | LAB 机械 PASS（4.385 s）；生产 `NOT RUN` |
| AC8-05 模式回退 | B-1 **不改** `AUTHZ_PEP_MODE`/`RUNTIME_IDENTITY_MODE` → **`N/A`** | **`N/A`（≠ PASS）** |
| AC8-06 行为回退 | R1 后节点回 legacy 200、nodes 路由不再新增；R3 后 nodes 路由 404 | LAB 机械 PASS（旧镜像 404）；生产 `NOT RUN` |
| AC8-07 无 DB 回退 | R2 仅删一行 policy；无 schema 变更；R4 才恢复 dump | **计划已定义**；生产 `NOT RUN` |
| AC8-08 耗时与影响 | §4.8 目标 + 恢复后观测（建议 ≥30 min：403/5xx、心跳、legacy 发现） | **目标已定义（拟定）、未实测** |

### 4.11 生产演练 `NOT RUN`（明确声明）

- **本窗口没有触发回滚，也没有执行回滚演练**；R1–R4 全部为**文档化计划**。
- **LAB 机械演练不能替代生产演练**，原因：LAB 旧 tag `c1-56a231b` ≠ 生产 `rollback-b1` `055be0b3…`；LAB 无生产 `.env.prod`、无企业 CA/Caddy、无真实业务流量、无节点 RIT/心跳链路；LAB 未测 R1 的生产 stop/start 与首次 mTLS/RIT 时间。
- **生产演练前置条件**（全部满足才可开演练窗口）：
  1. Human 书面批准独立演练窗口（演练本身是生产变更，含 R2 删行/R3 重建容器）；
  2. 具名 QA/SEC 或 E-6 书面覆盖（演练结论要有人签）；
  3. 演练前重新确认 `rollback-b1` tag、`pre/` 备份、源码漂移状态、`RESIDENT_CONFIG` 路径；
  4. 演练后恢复目标态（若 B-1 要继续运行，需重新 apply policy 与切节点，并复跑 V11/24h 观测）；
  5. 证据目录与 `SHA256SUMS` 就绪；双人（执行 + 见证）。
- **建议演练范围（最小可行）**：R1→R2→R3 全链（覆盖节点配置、policy 删除、镜像回切、源码漂移登记），R4 只做**桌面推演 + dump 可读性校验**，不清库恢复。若 Human 只批 R1+R3，则 R2 需单独批。

---

## 5. 未决项与门禁

| # | 未决项 | 现状 | 关闭条件 | 建议责任 | 阻塞准入 |
|---|---|---|---|---|---|
| 1 | **AC7-08 剩余负向（生产）** | **`NOT RUN`**（仅 LAB 14/14） | 受控窗口执行 mTLS 无 RIT / 错受众 / 错 scope / 纯 Bearer / 过期·撤销 / 错 tenant，留 requestId + 审计 | QA + SEC + Ops | **是** |
| 2 | **AC7-09 生产** | **`NOT RUN`**（B-1 路由 `N/A`；C1 端点 LAB PASS） | 已登记节点证书 + 无 RIT → 401，记录证书指纹 | QA + SEC + 节点侧 Ops | **是** |
| 3 | **AC8 生产演练** | **`NOT RUN`**（计划 PREPARED） | 独立演练窗口执行 R1→R2→R3，计时、验证、封证 | Human 批准；Ops 执行；见证人 | **是** |
| 4 | **QA/SEC 具名签署** | **E-6 豁免**（代理结论） | 具名自然人逐项核对并签署本文件 §6 / 签署单 | Human 指定 | **是** |
| 5 | **生产准入** | **`NOT ADMITTED`** | `AUTHZ_PEP_MODE=enforce`、AC7/AC8、具名签署、C 类样本等独立门禁全部满足 | Human | **是** |
| 6 | **C 类请求质量** | **`N/A`** | 生产出现业务工具调用/业务会话后重算 | QA | **是** |
| 7 | `5,777` / `5,762` 引用口径 | 已澄清（§2.2） | 文档统一：精确值用 5,762，封版值标注口径 | Ops | 否 |
| 8 | 双角色（治理面 + 节点同一执行人） | 本窗口同一人（刘国良） | 回滚演练/实操建议双人，或在变更单登记接受 | Human | 否（建议） |
| 9 | 见证原件 | Human-attested relay | 补亲笔/企业微信截图 | 黄国庆 | 否 |
| 10 | 节点原始日志 | 转达转写（原始留在节点） | 补原始 txt / `resident.log` 原文 | 节点侧 Ops | 否 |

> **E-6 备注**：第 4 项不能由本文件“自签”关闭；本文件只提供代理复核输入。E-6 不适用于生产准入（[签署单](b-1-witness-signoff-sheet.md) §8）。

---

## 6. 签署（留空，不代签）

```
B-1 AC7-08/09（B-1 侧）签认 · 变更单 B-1-DEPLOY-20261208-01

QA+SEC Agent（代理独立复核，只读）：
  结论：AC7-08/09（B-1 侧）CONDITIONAL；AC8 计划 PREPARED / 生产演练 NOT RUN
  代理签署：QA+SEC Agent（代理复核，非具名）      时间：2026-12-11（CST）
  边界：不替代具名 QA/SEC；不构成生产准入；不改变任何 NOT RUN

具名 QA（准入前必补）：______________________（工号 ______）  签名：____________  时间：______（CST）
具名 SEC（准入前必补）：____________________（工号 ______）  签名：____________  时间：______（CST）
见证人：黄国庆（00001509）                签名：____________  时间：______（CST）
回滚批准人 / Human：                      签名：____________  时间：______（CST）
```

---

## 7. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-11 | 初版：复核 O1–O8 / 5,762-5,777 口径 / H01–H23 / health-policy-AUTHZ；AC7-08/09（B-1 侧）逐项证据与 `CONDITIONAL` 判定；AC7-09 `N/A` 说明；C 类 `N/A ≠ PASS`；F1–F3 复核（含 LAB 复跑 15/15）；AC8 R1–R4 计划（触发/耗时目标/验证/证据/责任人）与生产演练 `NOT RUN`；未决项清单；**仅文档与只读复核，未部署、未发生产负向、未触发回滚** |

---

## 8. 证据索引

| 主题 | 文档/证据 |
|---|---|
| 24h 观测（O1–O8、H01–H23、5,762/5,777） | [b-1-24h-acceptance-20261211.md](b-1-24h-acceptance-20261211.md)；服务器 `hourly/H24-final-summary-20261211T0735Z.txt`、`hourly/H01…H23` |
| 窗口执行（V3/V4/V5/V6/V7/V9、T_switch、policy） | [b-1-deployment-evidence-20261210b.md](b-1-deployment-evidence-20261210b.md) §6–§11；`post/`、`policy/`、`runtime/` |
| 部署包（V1–V15、O1–O8、R1–R4、S0–S9） | [b-1-deploy-package.md](b-1-deploy-package.md) §9–§12 |
| C-3 负向矩阵与 F1–F3 | [c1-ac7-negative-matrix.md](c1-ac7-negative-matrix.md) §2/§4/§5/§8；`evidence/c1-ac7-negative-fix-20261208/` |
| AC7/AC8 判据 | [c1-enforce-readiness-package.md](c1-enforce-readiness-package.md) §4.1/§4.2/§5 |
| 回滚 LAB 机械证据 | [b-1-lab-drill-20261209.md](b-1-lab-drill-20261209.md) §3/§4；`evidence/b-1-lab-drill-20261209/` |
| 签署与 E-6 | [b-1-witness-signoff-sheet.md](b-1-witness-signoff-sheet.md) §8 |
| 本会话复跑 | 仓库 `governance/test/c1-ac7-negative-matrix.test.mjs`（Node v24.19.0，embedded PG）；SUMMARY `14/14`、`shadowFoldedMissing=0`、`sessionReason=RUNTIME_SESSION_NOT_FOUND`（原始输出为本地临时文件，未入库） |
