# B-1 开窗见证人 / QA / SEC 签署单（W-0…W-9）

- 变更编号：**`B-1-DEPLOY-20261208-01`**
- 目标窗口：**2026-12-09（周三）14:00–15:30 CST**；24h 观测至 `T_switch`+24h（预计 12-10 14:50–15:00 CST），收窗签核 12-10 15:30 CST
- 执行人：刘国良（`00002018`）
- 见证人（第二人）：黄国庆（`00001509`）
- 具名 QA：**待指定**（本单不代填；本窗口 E-6 豁免，准入前必须补）
- 具名 SEC：**待指定**（本单不代填；本窗口 E-6 豁免，准入前必须补）
- 本单状态：**开窗前就绪确认：CLOSED（Human-attested relay，2026-12-08 14:40，§7）；签名栏仍留空，亲笔/企业微信原件待补** —— 本单**不是执行结果、不是生产准入、不构成开窗决定**
- 对应条件：[`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §7 **C-6**（具名见证人书面确认 + 具名 QA/SEC 指定）、**C-5**（LAB R1+R3 演练）、**C-9**（企业 CA 只读连通）
- 签署规则：本人逐项勾选 + 手写签名/工号/时间，或企业微信书面确认（截图/邮件附后）；**禁止代签、禁止未核对即签、禁止预填“PASS/已核对”**。§7 的 Human 转达记录**不等于**本人签字；本单签名栏仍全部留空。

> **编号说明**：本单 **W-0…W-9 是“开窗前就绪”编号**，供 C-6 签署使用；与 [`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §8 的**窗口内**见证项（同编号 W-0…W-9）以及部署包 §12.3 的 W-1…W-7 **不是同一组**。窗口内见证按部署包 §12.3 / SEC 复核 §8 在窗口当日另行逐项签署，不并入本单，也不因本单签署而视为已完成。
>
> **2026-12-09 v2 后置说明**：部署包已按 Human 裁定 A 与 2026-12-09 实测修订（F-13 `policy#13` 基线、V9 双分支、G1 时间门禁、F-8、节点侧 N1–N7）。本单 W-2/W-3 中“V9 human legacy = 403”单一分支与“`action='*'` 或其他 action 的 node allow = 0”**仅对应 2026-12-09 上一窗口**；**下一窗口必须按 v2 重新出具/勾选 W-2/W-3**，不得沿用旧口径，也不得把本单当作下一窗口签署。

## 1. 使用说明

1. 见证人**独立打开每项“证据路径”原文核对**（只读命令或原始输出），不得仅凭本表文字签署；
2. “实际”列是 **2026-12-08 归档时点的事实**（含 `NOT RUN`），发现与证据不符 → **不签**，写保留意见并交 Human；
3. QA / SEC 分别按 §4 / §5 签署；**本窗口已由 E-6 豁免具名 QA/SEC 签署（准入前必须补）**，不得写成“QA/SEC 已签”；
4. 签署完成后由 Ops 归档到 `docs/ops/evidence/`，并在 [`b-1-c6-c7-c9-status-20261208.md`](b-1-c6-c7-c9-status-20261208.md) 登记 C-6 闭合；
5. 本单**所有签名与时间栏留空**；本文件由 Agent 生成，**不代签**。

## 2. 开窗前就绪确认（W-0…W-9）

| ID | 确认项 | 期望（判据） | 实际（2026-12-08 归档时点，含 `NOT RUN`） | 证据路径 | 确认 |
|---|---|---|---|---|---|
| **W-0** | 范围与边界 | 仅 B-1 路由 / 单行 policy / 节点切换；不改 `MARKET_*`、`RIT*`、`AUTH_DISABLED`、`RUNTIME_IDENTITY_MODE`；`AUTHZ_PEP_MODE` 保持未设（shadow）；不改 schema、不删审计 | 部署包 §1.2 已固定 7 项“不做”；`AUTHZ_PEP_MODE` 生产未设；`RUNTIME_IDENTITY_MODE=enforce` 为 C1 既有、本窗口不动；未部署 / 未写库 / 未改 env·compose | [`b-1-deploy-package.md`](b-1-deploy-package.md) §0、§1.2；[`c1-enforce-change-record-20261208.md`](c1-enforce-change-record-20261208.md) | ☐ |
| **W-1** | `R` 冻结 | annotated tag `b1-r-0235596` → `0235596`；`git archive` sha256 `bfeea409…b62f04` / **10,280,960 B**；`R:governance` tree `6a875d6d…`；`R` 非工作分支 HEAD 祖先，构建必须用 tag/archive | tag 对象 `350cf99a…2bbf`、peel `0235596…e953` 均在 origin；archive 复算 sha/字节数与文档一致；tree 一致；policy SQL sha 未变 | [`evidence/b-1-c9-enterprise-probe-20261208/tag-freeze.txt`](evidence/b-1-c9-enterprise-probe-20261208/tag-freeze.txt)、[`c7-freeze-recompute.txt`](evidence/b-1-c9-enterprise-probe-20261208/c7-freeze-recompute.txt)；状态文档 §2 | ☐ |
| **W-2** | 部署包口径 | V9 human legacy = **403 `NODE_IDENTITY_REQUIRED`**（另有 V9b human 真实读路径期望 200）；V10 / §3.3 理由码 = **`NO_MATCHING_POLICY`**；`T_switch` = N7 首个节点轮询 `PERMIT`（唯一定义）；日志判据 = `会话清单拉取失败` / `list pending sessions failed`；O4 计 `"statusCode":503` | F-1…F-4 修正已按 SEC/QA `CONDITIONAL` 复核落地（2026-12-08 文档修订）；SQL 文件未改（`ba4b2dd8…dd29`） | [`b-1-deploy-package.md`](b-1-deploy-package.md) §9.2 / §10 / §16；[`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §2.4 | ☐ |
| **W-3** | policy SQL | sha256 `ba4b2dd8…dd29`；唯一目标行 `node.win.1 / market-session:* / mkt.session.read / data_scope NULL / allow`；二次 apply = no-op；禁 `market:*` / `*` / deny；`action='*'` 或其他 action 的 node allow 前置 = 0 行；selftest 13/13 | sha 与文档一致（未变）；本地 embedded PG selftest **13/13 PASS**；**生产未 apply（`NOT RUN`）** | [`evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md)；[`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql) | ☐ |
| **W-4** | 节点包 | `eaagp-node-pkg-1.0.0-p1-25-b1.zip` sha256 `da353ff1…67ccb` / **207,318 B**；`verify-node-pkg` 15/15；发布 URL HTTP 200；**未部署节点** | 已构建 / 校验 / 发布（下载体与已安装文件逐字节一致）；生产节点仍 `1.0.0-p1-24`；`RESIDENT_CONFIG` 实际路径 **`NOT RUN`** | [`evidence/b-1-node-pkg-20261208/README.md`](evidence/b-1-node-pkg-20261208/README.md) | ☐ |
| **W-5** | 企业 CA 只读连通（C-9） | `node.win.1` 探针 PASS：`GET https://eaagp.lcetron.com:4433/healthz` / HTTP **200** / TLSv1.3 / `CLIENT_CERT_SENT=true` / `CLIENT_CERT_AUTHORIZED=true` / ERROR none / RESULT PASS | 2026-12-08 实测符合（ELAPSED **90 ms**；Cipher `TLS_AES_128_GCM_SHA256`；对端 CN `*.lcetron.com`，Issuer `GeoTrust G2 TLS CN RSA4096 SHA256 2022 CA1`，`valid_to=2027-03-20`）；精确时分/`PROBE_BODY` 待补；本会话未复跑 | [`evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)（+ 同目录 `README.md`） | ☐ |
| **W-6** | LAB 回滚演练（C-5） | R1 `resident.env` nodes→legacy 完成（配置+进程+行为）；R3 镜像回切 healthz 200 / 节点路由 403→404；记录耗时；源码恢复或登记漂移 | R1 **163.83 ms**（配置逐字节恢复）；R3 **4.385 s**（healthz 200）；源码恢复 **303.10 ms**、清单一致；**生产 R1/R2/R3 `NOT RUN`** | [`b-1-lab-drill-20261209.md`](b-1-lab-drill-20261209.md)；[`evidence/b-1-lab-drill-20261209/`](evidence/b-1-lab-drill-20261209/README.md)（`SHA256SUMS` 29/29 OK） | ☐ |
| **W-7** | 备份 / 回滚 / 停止点 | B0 五类齐备（旧镜像、dump+sha、policy 快照、env/compose sha、节点备份 + `RESIDENT_CONFIG` 路径）；R1–R4 就绪；S0–S9 停止点明确 | 命令 / 停止点已在部署包固定；**B0 未执行**（开窗第一步）；生产回滚未演练；基线期望：镜像 `055be0b3…`、env `b64e2353…efb688`、compose `e9bb19f5…6e38` | [`b-1-deploy-package.md`](b-1-deploy-package.md) §4 / §11 / §12.4 | ☐ |
| **W-8** | 证据完整性 | 各证据目录可追溯、无 secret；带 `SHA256SUMS` 的目录 `sha256sum -c` 全 OK；README 写明“非生产验收”边界 | LAB 演练 `SHA256SUMS` **29/29 OK**；C-9 探针目录 `SHA256SUMS` **9/9 OK**（本次新增）；节点包 / SQL 目录以 README 记录 sha 为准（无 `SHA256SUMS`）；未见私钥 / 令牌入库 | [`evidence/b-1-lab-drill-20261209/SHA256SUMS`](evidence/b-1-lab-drill-20261209/SHA256SUMS)；[`evidence/b-1-c9-enterprise-probe-20261208/SHA256SUMS`](evidence/b-1-c9-enterprise-probe-20261208/SHA256SUMS) | ☐ |
| **W-9** | 窗口前未变更 | 未部署治理面/节点、未写库、未改 env/compose、未切 `SESSION_PENDING_ROUTE`；生产交互仅限已授权只读查询/静态发布 | 未部署、未跑 SQL、未改 env/compose、未重启、未切节点；2026-12-08 生产交互仅：工具静态文件发布（C-8/C-9）与 `node.win.1` 只读 `GET /healthz`（C-9） | [`b-1-c6-c7-c9-status-20261208.md`](b-1-c6-c7-c9-status-20261208.md) §1 / §5；[`evidence/b-1-node-pkg-20261208/README.md`](evidence/b-1-node-pkg-20261208/README.md) §6 | ☐ |

> “实际”列中的 `NOT RUN` 是**如实记录**，不是扣分项：C-5/C-9 的生产侧连通与生产回滚本来就只能在窗口内/窗口前单独执行。任何一项若与证据不符，见证人应拒绝签署。

## 3. 签署栏（全部留空，由本人填写）

### 3.1 执行人

```
执行人：刘国良（00002018）

签名：__________________________    时间：__________________（CST）
```

### 3.2 见证人（第二人）

```
见证人：黄国庆（00001509）

本人已独立核对上述 W-0…W-9（逐项打开证据原文/执行只读命令），确认：
  ☐ W-0   ☐ W-1   ☐ W-2   ☐ W-3   ☐ W-4
  ☐ W-5   ☐ W-6   ☐ W-7   ☐ W-8   ☐ W-9

结论：
  ☐ 同意上述就绪事实（不构成开窗决定；开窗仍以 C-1…C-9 全部闭合为准）
  ☐ 不同意 / 保留意见（请写明）：____________________________________________

签名：__________________________    工号：00001509    时间：__________________（CST）
企业微信书面确认附件：__________________________
```

### 3.3 QA（具名，待指定）

| ID | 期望（判据） | 实际（归档时点） | 证据路径 | 确认 |
|---|---|---|---|---|
| **QA-1** | 独立复算 **V1–V15 + O1–O8**；确认 V8 与生产 AC7-08/09 保持 `NOT RUN`，未写成 PASS | 生产矩阵 / 24h 数据在窗口内才产生，当前 **`NOT RUN`**；开窗前仅能核对矩阵口径与 LAB 基线 | [`b-1-deploy-package.md`](b-1-deploy-package.md) §9 / §10；[`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §8 | ☐ |
| **QA-2** | 确认 F-1…F-4 修正已生效（文档 diff），24h 起算点唯一可复现 | 文档层已修（部署包 2026-12-08 修订）；`T_switch` 起算点窗口内产生，当前不存在 | [`b-1-deploy-package.md`](b-1-deploy-package.md) §16 第 2 行；SEC/QA 复核 §2.4 | ☐ |

```
具名 QA：______________________（工号 ____________）

签名：__________________________    时间：__________________（CST）

备注：QA-1 的生产复算只能窗口内/收窗时完成；本栏签署不视为 V1–V15 / O1–O8 已完成。
```

### 3.4 SEC（具名，待指定）

| ID | 期望（判据） | 实际（归档时点） | 证据路径 | 确认 |
|---|---|---|---|---|
| **SEC-1** | 接受“直写 policy 无 API 审计”的补偿口径（§4.5 + W-2/W-9）；确认这是受控 DB 变更，**不是无审计静默授权** | 待 SEC 书面口径；代理复核报告已给出口径建议（非具名签署） | [`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §4.5 / §8 | ☐ |
| **SEC-2** | 接受 F1 行为收紧的残余风险 + `market-session:*` 精确语义（§5.4）；确认本窗口**不含** `AUTHZ_PEP_MODE=enforce` | 待 SEC 书面口径；`AUTHZ_PEP_MODE` 生产实际仍未设 | [`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §5.4 / §8；[`b-1-deploy-package.md`](b-1-deploy-package.md) §0 | ☐ |

```
具名 SEC：______________________（工号 ____________）

签名：__________________________    时间：__________________（CST）

书面口径附件：__________________________
```

> **E-6 备注（QA/SEC 两栏共用）**：本窗口 Human override 已豁免具名 QA/SEC 自然人签署；上述表格与签名栏保留给**生产准入前**补签，签署时必须逐项核对，不得直接引本单的“实际”列当作生产复算结果。

### 3.5 Human（窗口 / 回滚批准）

```
Human（批准 2026-12-09 窗口与回滚授权）：

签名：__________________________    时间：__________________（CST）
```

### 3.6 签署状态汇总

| 角色 | 具名人 | 状态 |
|---|---|---|
| 执行人 | 刘国良（`00002018`） | **待签**（窗口内/收窗） |
| 见证人 | 黄国庆（`00001509`） | **CLOSED（Human-attested relay，2026-12-08 14:40，§7）**；亲笔/企业微信原件**待补** |
| QA | 待指定 | **E-6 本窗口豁免具名签署**；准入前必须补（不得写成已签） |
| SEC | 待指定 | **E-6 本窗口豁免具名签署**；准入前必须补（不得写成已签） |
| Human | Human | **待批**（窗口批准以 Human 书面为准，本单不代批） |

## 4. 关联证据

- 部署包：[`b-1-deploy-package.md`](b-1-deploy-package.md)（§2.3 源码指纹、§4 B0、§6 policy、§9 矩阵、§11 回滚、§12 见证/停止点、§13 证据清单）
- SEC/QA 复核与条件：[`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) §7（C-1…C-9）、§8（W-0…W-9 / QA / SEC）
- C-6 / C-7 / C-9 状态：[`b-1-c6-c7-c9-status-20261208.md`](b-1-c6-c7-c9-status-20261208.md)
- LAB 演练：[`b-1-lab-drill-20261209.md`](b-1-lab-drill-20261209.md) + [`evidence/b-1-lab-drill-20261209/`](evidence/b-1-lab-drill-20261209/README.md)
- 节点包：[`evidence/b-1-node-pkg-20261208/`](evidence/b-1-node-pkg-20261208/README.md)
- policy SQL 自测：[`evidence/b-1-policy-sql-20261208/`](evidence/b-1-policy-sql-20261208/README.md)
- 企业 CA 探针：[`evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)
- 脚本：[`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)、[`deploy/b-1-enterprise-ca-probe.mjs`](../../deploy/b-1-enterprise-ca-probe.mjs)

## 5. 边界（必须保留）

- 本单**不替代** QA 独立复算与 SEC 书面结论；**不构成**生产准入（仍 `NOT ADMITTED`）、不等于 AC7/AC8 验收通过。
- 本单签署只确认“开窗前就绪事实”，**不改变**任何 `NOT RUN`：生产 V1–V15、O1–O8、生产 R1–R4、生产 AC7-08/09、CRL/OCSP/代理终止等仍未执行。
- 企业 CA 只读连通（C-9）是**单次只读 `GET /healthz`** 的结果；URL / Cipher / 对端 CN / Issuer 已随输出提供并归档；精确时分 / `PROBE_BODY` 待补，不得以推测值填入。
- 若窗口当天状态变化（源、policy、节点包、env、证据哈希任一变化），W-1/W-3/W-4/W-8/W-9 必须**重新核对并重新签署**。

## 6. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-08 | 初版草案（见证人开窗前清单，`4a25f23`） |
| 2026-12-08 | 本版：按 SEC/QA 复核 §7/§8 与任务要求补全——W-0…W-9 逐项“期望 / 实际 / 证据路径 / 确认”，新增 QA-1/QA-2、SEC-1/SEC-2 签署栏与 Human 批准栏，登记 C-9 企业 CA 实测 PASS 证据；**所有签名/时间留空，不代签**；明确本单编号与窗口内见证编号的区别 |
| 2026-12-08 | 补齐 C-9 实测值（URL / `TLS_AES_128_GCM_SHA256` / CN `*.lcetron.com` / Issuer / `valid_to`）；状态列同步 **C-6 CLOSED（Human-attested relay，§7）+ E-6 豁免（§8）**；签名栏仍留空，未写成亲笔/已签 |

## 7. Human 转达的见证确认（2026-12-08）

- Human（li）于 2026-12-08 14:40 CST 转达：**已与黄国庆（00001509）逐项确认 W-0…W-9 及 C-5 LAB R1/R3 证据，黄国庆同意 2026-12-09 14:00 窗口**。
- 记录方式：**Human-attested relay**；正式签名/企业微信截图作为附件补入。
- 状态：**C-6 CLOSED（Human-attested relay）**；**C-5 见证确认 CLOSED（Human-attested relay）**。
- 约束：窗口当天若 W-9 状态变化，需重新确认；本确认不替代 QA/SEC 复核或生产准入。

## 8. E-6：QA/SEC 具名签署缺省的 Human 例外（2026-12-08）

- Human（li）于 2026-12-08 决定：**接受当前代理 QA/SEC 复核报告（CONDITIONAL）+ Human 书面确认**，不等待具名 QA/SEC 自然人签署；窗口 2026-12-09 14:00 继续。
- 记录：**E-6 = Human override / QA-SEC named signoff waived for this window**。
- 约束：
  1. 代理报告不替代具名 QA/SEC；不得写成“QA/SEC 已签署”。
  2. **生产准入前必须补具名 QA/SEC 签署**（本例外不适用于准入）。
  3. 若窗口出现 SEC 相关异常，立即停止并按回滚处理。


