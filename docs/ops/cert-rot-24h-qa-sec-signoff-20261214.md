# `CERT-ROT-20261212-01` 24h 观测 QA/SEC 独立复核与签认（2026-12-14）

- 变更单：**`CERT-ROT-20261212-01`**（收窗证据 [node-cert-rotation-evidence-20261212.md](node-cert-rotation-evidence-20261212.md)；窗口确认单 [node-cert-rotation-confirmation-20261212.md](node-cert-rotation-confirmation-20261212.md)；方案 [node-cert-rotation-plan.md](node-cert-rotation-plan.md) §6.8/P7）
- 签认对象：**24h 稳定性观测**（收窗证据 §8 未决 #4）、**QA 独立复核**（#1）、**SEC 对 D-6/D-7/D-9 的意见**（#2/#6）、**D-10 清理前置**
- 严格窗口：`T_SWITCH = 2026-12-12T07:03:38Z`；观测窗口 **`[T_SWITCH, T_SWITCH+24h) = [2026-12-12T07:03:38Z, 2026-12-13T07:03:38Z)`**（CST 15:03:38 → 2026-12-13 15:03:38）
- 复核时点：**2026-12-14 09:58–10:05 CST**（`01:58Z–02:05Z`；服务器时钟复核 `2026-12-14T02:04:53Z`），即窗口结束后 **≈19 h**
- 复核性质：**QA/SEC 代理独立复核（只读 / 文档）**。**未部署、未重启、未改 DB/env/compose/policy、未删除或销毁任何文件**；不替代具名人类 QA/SEC/Human 签署，不构成生产准入。
- 独立性：本会话未参与轮换执行、未使用执行人身份；与执行侧只共享**只读** SSH 通道、仓库读权限与源系统只读查询。**24h 全部数值是本会话对源系统（PostgreSQL 决策/审计、治理面应用日志、healthz、容器 inspect）的独立复算，不是复述执行侧结论**。
- 一句话结论：**24h 观测判定 `PASS_WITH_GAP`**。O1–O8 等价判据经独立复算**全部达标**：严格 24h `PERMIT=5763`、`DENY=0`、`legacy=0`、`5xx=0/503=0`、心跳 8,627×2 全 `PERMIT`（最大间隔 **15.091 s**、>120 s 断档 **0**）、RIT 续期 **52** 次全 `PERMIT`、`revocation_epoch=2`、新指纹 `E0:57:…:54:CA`（node 与 `flt` 一致）、healthz **200**、容器 **restart=0**。但**计划快照 R01–R06 无一份可用**：`hourly/` 下仅两个 **11 B 无效占位文件**（内容为口令字符串而非快照），且 R01 的录制脚本本身就是固定文本、不是实测探针 → **`SNAPSHOT_GAP` 成立**。以本会话对同一严格窗口的**连续源系统复算**作为补偿证据后：**对 24h 技术结论可接受，对证据档案合规不可接受**。另发现 **D-14（治理面 `/tmp` 旧私钥归档 664 世界可读、轮换临时脚本含明文 sudo 口令、`hourly/` 权限 755 + 失效证据文件）**，须由 Ops/SEC 处置（本会话不执行）。**D-9 SEC 确认为已知重签**；**D-10 清理清单 `PREPARED / NOT RUN`**。

> **边界（必须随本文引用）**：`PASS_WITH_GAP` **不是** `PASS`，不关闭 AC7/AC8，不改变 `AC7 CONDITIONAL / AC8 NOT RUN / 生产准入 NOT ADMITTED`；不构成业务可用性结论（窗口内**无业务会话**，24h 决策全部为 node 轮询 `mkt.session.node.list`，C 类仍 `N/A`，`N/A ≠ PASS`）；不替代具名人类 QA/SEC 签署。

---

## 0. 结论摘要

| # | 项 | 结论 | 边界 / 依据 |
|---|---|---|---|
| 1 | **24h 观测（技术）** | **`PASS_WITH_GAP`** | O1–O8 等价判据独立复算全达标（§2/§3）；证据链有 `SNAPSHOT_GAP`（§4） |
| 2 | **`SNAPSHOT_GAP` 是否可接受** | **有条件接受** | 对 24h 技术结论：可接受（连续源系统复算覆盖全部计数类判据且逐项复现，§3/§4.2）；**对证据档案合规：不可接受**，须按 D-14 修正并以本复算包补证（§4.3/§9） |
| 3 | **QA 独立复核（收窗证据 V4/V6/V7/401/心跳/epoch/5xx）** | **`CONDITIONAL PASS`** | 证据包服务器侧 `sha256sum -c` **8/8 OK**；本地 6/6 OK；V4/V6/V7/旧证书 401 的 reqId/时间戳与日志一致（§3.1） |
| 4 | **SEC：D-6（RIT bump 走 SQL）/ D-7（flt 指纹走 SQL）** | **`CONDITIONAL ACCEPT`** | 属"无管理员 API 会话下的计划外旁路写入"，**无 API 审计**；Owner 已追认（2026-12-12）；SEC 接受为**一次性偏差**并附补偿条件（§5.1/§5.2） |
| 5 | **SEC：D-9（CA 序列号 +2）** | **`CONFIRMED`（已知重签，非未知签发）** | `srl` 由 `…7064` → `…7066`，两次签发（`06:42:45Z` serial `…7065`、`06:44:06Z` serial `…7066`）**同一新私钥**，首次件未分发/未注册/未替换；在册指纹只认 `…7066`；无未知私钥（§5.4） |
| 6 | **D-10 清理（旧 cert/key 销毁）** | **`PREPARED / NOT RUN`** | 清单、顺序、双人、取证、销毁方法见 §6；**本会话未删除/未销毁任何文件**；执行前置见 §6.1 |
| 7 | **D-14（新）：证据文件无效 + 口令/旧 key 归档暴露** | **`OPEN`（P1）** | `/tmp` 旧 key 归档 664 世界可读；6 个轮换 `/tmp` 脚本 664 含明文 sudo 口令；`hourly/` 755 + 11 B 无效文件（§5.9） |
| 8 | **C 类（业务请求质量）** | **`N/A`** | 24h 窗口 5,763 条决策全部为 node 轮询；无业务会话/工具调用样本；**`N/A ≠ PASS`**（§2.3） |
| 9 | **AC7 / AC8 / 生产准入** | **不变** | `AC7 CONDITIONAL`、`AC8 演练 NOT RUN`、准入 `NOT ADMITTED`；本文不关闭任何门禁 |

---

## 1. 复核范围、独立性与不可复核项

### 1.1 本会话实际执行的只读动作（可复算）

| # | 动作 | 结果 |
|---|---|---|
| 1 | 复核仓库收窗证据 + 6 份原始取证 + `SHA256SUMS.txt`（本地 `Get-FileHash` 逐文件） | **6/6 一致**；与服务器 `SHA256SUMS` 的 8/8 交叉一致 |
| 2 | 服务器证据目录 `ls/stat/sha256sum -c`（`sudo` 仅用于读取 700 目录） | **8/8 OK**；目录 `700 root:root`、9 文件 `600 root:root`；**`hourly/` 为 755** |
| 3 | 读取 `hourly/R01*`、`hourly/R24*` | **均为 11 B 无效占位文件**（内容为口令字符串，非快照）→ §4.1 |
| 4 | 严格 24h 窗口 `authorization_decisions` 聚合（node 路由 / 全部决策 / legacy） | **`mkt.session.node.list` PERMIT=5763、DENY=0；legacy `mkt.session.list`=0 行**（无 DENY 行） |
| 5 | 严格 24h 窗口心跳连续性（`runtime_audit_event` lag 分析） | **node/instance 心跳各 8,627、全 PERMIT；max gap 15.091 s；>120 s 断档 0** |
| 6 | 严格 24h 窗口 RIT 签发 + scope 完整性 | **52 次全 PERMIT**；`mkt.session.read` 缺失 0、`qms.tool.invoke` 缺失 1（D-11 那一次）；最新在窗 RIT 双 scope |
| 7 | 严格 24h 窗口应用日志（`docker logs --since/--until`） | **195,612 行；5xx=0、503=0**；`200×97767 / 202×1 / 401×3 / 403×34 / 405×1`；全部 4xx 落在窗口首个 ≈10m51s，其后 0 |
| 8 | 复核时点 node/flt/health/容器 | `epoch=2`、指纹新（node=flt）、`attestation_state=VALID`（`2026-12-14T00:05:17Z` 刷新）、healthz **200**、restart **0** |
| 9 | D-10 只读盘点（`find` 按大小+SHA、`stat`、`ls`、挂载与引用检查） | 旧 key **3 份**、旧 key 归档 **2 份**（含 `/tmp` 世界可读）、旧公钥证书 **2 份**；**无服务挂载/引用**（§6.2/§6.3） |
| 10 | D-14 暴露面枚举（`/tmp` 脚本与归档的 `ls`、`grep -l` 仅列文件名） | 6 个轮换脚本 664 含口令标记；`/tmp/node-win.1-mtls.tar.gz` 664；`hourly/` 755（§5.9） |

命令与原始输出归档：[`evidence/cert-rot-24h-20261214/`](evidence/cert-rot-24h-20261214/README.md)（`01` DB 聚合、`02` 应用日志、`03` node/RIT、`04` 证据与暴露面）。

### 1.2 独立性

- 本文件由**独立 QA/SEC 代理会话**完成：未参与轮换签发/替换/注册执行，未使用执行人身份，**未在治理面写入任何文件**（`sudo` 仅用于读取 `700 root` 证据目录与 `secrets/mtls` 清单；未读取任何私钥内容，只记录哈希/权限/大小）。
- 与执行侧共享的只有：仓库读权限、`cocomao@10.0.6.185` 只读 SSH 通道、源系统只读查询能力。
- **不代签**：§7 的人类签署栏留空；本文件是**代理意见**，不得引用为"QA/SEC 已具名签署"。

### 1.3 不可独立复核项（如实登记）

| 项 | 原因 | 处置 |
|---|---|---|
| 节点本机证据 `C:\eaagp\evidence\CERT-ROT-20261212-01\`、`register.txt`、`apply-probe.txt`、旧证书基线 200（D-13）、节点 ACL | 节点**无远程入口**，本会话不可达 | 由节点 Ops 补交脱敏事实；D-13 可能永久缺失（旧证书已不在册，无法重测） |
| R02–R06 快照原文 | **从未采集落盘**（会话调度有触发但无产物） | 以连续源系统复算补偿（§4.2），不补造 |
| Caddy 层 502/504 | Caddy 访问日志无 `status=` 字段 | `5xx=0` 仅覆盖治理面应用层（沿用收窗证据 §4 口径） |
| CA 级吊销/CRL/OCSP | 平台 CA 无 `openssl ca` database | 旧证书只标 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`，**不写"已吊销"** |
| 历史备份/镜像层中的旧 key | 未授权扫描备份/镜像 | 列为 D-10 残余风险（§6.9），需另行窗口 |

---

## 2. 24h 窗口与判据

### 2.1 窗口与时间基准

| 项 | 值 |
|---|---|
| `T_SWITCH` | `2026-12-12T07:03:38Z`（= 15:03:38 CST；旧证书首次 401 的可观测时刻，保守下界） |
| 观测窗口 | `[2026-12-12T07:03:38Z, 2026-12-13T07:03:38Z)`（严格 24h，未拼接；窗口外数据不计分） |
| 复核时点 | `2026-12-14T02:04:53Z`（10:04:53 CST），窗口关闭后 ≈19 h |
| 时钟 | 服务器 `date -u` 复核；SQL 使用 `timestamptz` 严格边界；日志使用 epoch 秒边界（`1797059018`/`1797145418`） |

### 2.2 O1–O8 等价判据（沿用 B-1 24h 口径 + 本轮证书轮换未决 #4）

| # | 判据 | 阈值 | 实测（本会话复算） | 判定 |
|---|---|---|---|---|
| O1 | node 新路由 `DENY` | **0**（排除已登记探针） | **0**（窗口内无任何 DENY 行） | **PASS** |
| O2 | node 新路由 `PERMIT` 数/频率 | ≈5,760/24h（±20%）；逐小时 ≥200/h | **5,763**（≈240.1/h；平均 14.99 s/次）；逐小时未采样（`SNAPSHOT_GAP`），但 24h 总量 + 14.99 s 稳定节拍 + 窗口后段 0 个 4xx/断档，足以排除整点空档 | **PASS** |
| O3 | 心跳/决策连续性 | 无 >2 min 断档 | 心跳 8,627×2；**max gap 15.091 s**；>120 s 断档 **0** | **PASS** |
| O4 | 5xx / 503（应用层） | **0 / 0** | **0 / 0**（195,612 行） | **PASS** |
| O5 | legacy 路由 | **0** | `mkt.session.list` **0 行** | **PASS** |
| O6 | 主体/资源边界 | 仅 node、仅 `dshres.tenant-a…` | 5,763 行全部 `subject=node.win.1`、`routeId=mkt.session.node.list`；无跨租户行 | **PASS** |
| O7 | RIT 续期 | 正常、无失败 | **52 次全 PERMIT**（TTL 1800 s，≈48/日 + 额外续期） | **PASS** |
| O8 | 运行态未漂移 | `epoch=2`、新指纹、无重启、health 200 | `epoch=2`；node=flt=`E0:57:…:54:CA`；governance/`caddy`/postgres **restart=0**；healthz **200**；`attestation_state=VALID` | **PASS** |
| — | 无 `SHR_ATTESTATION_INVALID` 复现 | 0 | 日志窗口内 **0**（D-8 的 403 是 gate 级拒绝、无该错误串落日志） | **PASS** |
| — | 4xx 归因 | 无未解释 4xx | 3×401 + 34×403 + 1×405，**全部落在 `07:03:38.660Z–07:14:28.834Z`**（旧证书探针/V6/V7/D-8/probe 重复）；其后 ≈23h49m **0 个 4xx** | **PASS** |

### 2.3 口径边界（防止过度解读）

- **窗口内无业务流量**：5,763 条决策全部是节点 15 s 轮询发现请求；无 `market_session`/`market_lease`/工具调用样本 → **C 类（请求质量）`N/A`**，不得写成"业务 24h 稳定"。
- **`PERMIT` 行 ≠ 已授权访问**（沿用 B-1 口径）：路由级 PDP `PERMIT` 只表示匹配到 policy；handler/gate 仍可拒绝（V6/V7/D-8 均如此）。
- **`epoch=2` 的值成立，但审计证据不合规**：窗口内 `runtime.identity.issue` 52 行，`runtime.identity.revoke` / `RUNTIME_IDENTITY_NODE_REVOKED` **0 行**（D-6），故本文只说"值成立 + 旧 RIT 自然到期"，**不说"撤销已审计通过"**。

---

## 3. 独立复算结果（本会话实测）

### 3.1 收窗证据包复核

| 项 | 结果 |
|---|---|
| 服务器证据目录 | `700 root:root`；9 文件 `600 root:root`；`sha256sum -c SHA256SUMS` **8/8 OK** |
| 仓库证据包 | `docs/ops/evidence/cert-rot-20261212/` 6/6 SHA-256 与 `SHA256SUMS.txt` 一致 |
| V4 | `200 items=[]`（07:05:35 同轮）；收窗后节点路由持续 200（日志 200×97,767 含全部健康流量） |
| V6/V7 | reqId `148d0088-6eaa-4f60-b06e-2b06c78b660a`（07:05:35.840Z 403）、`5b1338c9-d695-47dd-a9da-f25d9d5f2db2`（07:05:35.980Z 403）——与证据包 `05` 原文一致 |
| 旧证书 401 | reqId `f7d4ecdc-31bd-4419-95f3-707dd45094e2`，`07:14:28.834Z` 401——与证据包一致；窗口内共 3 次 401，均在切换/探针时点 |
| 心跳 | 窗口内 8,627×2 全 `PERMIT`；max gap 15.091 s（与收窗时点 age ≤3 s 不矛盾） |
| 容器 | restart 0、stated 未变（governance `2026-12-10T06:54:42Z`） |

> **结论**：收窗证据（V4/V6/V7/401/心跳/epoch/5xx）在**本会话复算下保持成立**；`COMPLETED / CONDITIONAL` 的技术事实未被推翻。

### 3.2 24h 聚合复算 vs 执行侧报告

| 指标 | 执行侧报告（D-10 讨论口径） | 本会话严格复算 | 一致性 |
|---|---|---|---|
| 严格 24h `PERMIT` | 5,763 | **5,763** | **完全一致** |
| `DENY` | 0 | **0** | 一致 |
| legacy | 0 | **0 行** | 一致 |
| 5xx | 0 | **0 / 503=0** | 一致 |
| health | 200 | **200**（复核时点；R01 时点无法独立验证，见 §4.1） | 时点不同，不矛盾 |
| `epoch` | 2 | **2** | 一致 |
| 新指纹 | `E0:57:…:54:CA` | node=flt=**同值** | 一致 |
| 容器 restart | 0 | **0**（三容器） | 一致 |

**算术交叉核对**：`86400/5763 = 14.9925 s`（15 s 轮询）、`86400/8627 = 10.0148 s`（10 s 心跳）；B-1 已验收 24h 为 `5,762 / 8,637`（14.994 s / 10.00 s）→ 量级一致、无频率漂移。

---

## 4. `SNAPSHOT_GAP` 评估（R01–R06）

### 4.1 事实：计划快照 0/6 可用

| 计划 | 实际 | 判定 |
|---|---|---|
| R01 `2026-12-12 16:20 CST` | 服务器 `hourly/R01-20261212T1620CST.txt` 存在，但 **11 B**；内容**不是**快照文本（为口令字符串）；录制脚本体为**固定文本**（`health=200 …` 硬编码），未执行实际探针 | **无效（不可作为快照证据）** |
| R02–R06 | **未采集、无产物**（会话调度有触发、无落盘报告） | **缺失** |
| R24 聚合 | `hourly/R24-final-aggregate-20261213.txt` 亦为 **11 B** 无效占位（同一根因：heredoc 内容被管道里的口令覆盖） | **无效** |
| `hourly/` 目录 | `755 root:root`（证据目录协议要求 700）；未被 `SHA256SUMS` 覆盖 | **不合规** |

> **根因**：录制一行命令把 `sudo` 口令通过管道喂给 `tee`，heredoc 正文从未进入文件；且 R01 的值是固定文本、非实测读数。**因此本轮"计划快照序列"实际可用数为 0**，比"R02–R06 缺失"更严重——R01 也不能作为证据。

### 4.2 补偿证据是否足够

本会话对**同一严格窗口**做了连续源系统复算，覆盖 O1–O8 的全部计数类判据，且与执行侧报告**逐项一致**（§3.2）：

- **足够**的部分：PERMIT/DENY/legacy 计数、5xx/4xx 全量日志、心跳连续性（最大间隔与超阈断档数）、RIT 续期次数与 scope、当前运行态（epoch/指纹/health/restart）。这些是"从源系统可完整重放"的判据，**不依赖快照**。
- **不足以完全替代**的部分：
  1. **healthz 的逐小时 200**：只能证明复核时点 200 + 窗口内无 5xx + R01 会话记录的期望值（非实测），**不能证明 24h 内每一刻 healthz 均为 200**；
  2. **状态单调性**：`epoch` 是否在窗口内被再次修改、指纹是否中途回退——DB 无变更历史表，只能由当前值 + 无 DENY/无 4xx 间接推断；
  3. 快照的**趋势曲线**（用于发现缓慢劣化）缺失，但本轮 24h 的计数/间隔指标未显示任何劣化。

### 4.3 判定

| 问题 | 回答 |
|---|---|
| `SNAPSHOT_GAP` 是否可接受？ | **有条件接受**。**对 24h 技术结论可接受**：计数类判据已被本会话独立复算全覆盖并与报告一致，残差仅"healthz 连续性/状态单调性"两项间接推断。**对证据档案合规不可接受**：0/6 快照可用 + 两个无效占位文件 + 目录权限不合规，**不得声称"24h 快照证据完整"**。 |
| 接受的条件 | ① 本文 §3 的复算输出作为补证归档（仓库证据包 + Ops 在服务器补一份**真实**聚合输出并 `sha256sum`）；② D-14 处置（删除/替换无效文件、纠正根因、权限 700）；③ 若 Owner 要求"完整快照序列"，须由 Ops 用**真实探针**重放至少 1 个整点快照并落盘（无法回填历史，只能作为后续 48h 观测点）。 |

---

## 5. 偏差登记与 SEC 意见

> Owner 已于 2026-12-12 追认 D-6/D-7 并批准 D-10 清理（见收窗证据 §7）。本节为 **SEC 独立意见**，不改变 Owner 决定，只补充安全条件与残余风险。

### 5.1 D-6（RIT bump 走 SQL，无 API / 无 `runtime.identity.revoke` 审计）

- **事实**：`revocation_epoch` 由 `1→2`（SQL `UPDATE`）；窗口内 `runtime.identity.issue` 52 行、`runtime.identity.revoke` **0 行**；旧 RIT（最后一张 `exp=07:16:39Z`）**未复放**，自然到期。
- **SEC 意见**：**`CONDITIONAL ACCEPT`**。在"无管理员 API 会话"的窗口约束下，SQL bump 是可接受的一次性降级，**但条件 4 的审计口径未达成**（无法从审计证明"谁/何时/以何授权"执行了撤销）。
- **补偿条件**：① 收窗证据/变更台账中保留 SQL 语句原文、执行人、时间、Owner 追认（已具备）；② 后续任何 `revocation_epoch` 变更**必须**优先走 `POST /api/v1/runtime/identity/revoke`；③ 下一次证书/身份变更前，补一条**人工审计说明**（谁、为何、为何不能用 API）入证据；④ 建议后续增加"epoch 变更但无对应 revoke 审计行"的检测（当前无此告警）。
- **残余风险**：撤销动作在审计面不可追溯；旧 RIT 失效只能由 epoch + 到期推断，**未做旧 token 负向复放**（不得写成"已实测旧 RIT 401"）。

### 5.2 D-7（`flt_dsh_resource.certificate_fingerprint` 走 SQL 同步）

- **事实**：SQL 直写新指纹；无 attestation 流程审计；随后 attestation 刷新为 `VALID`（`2026-12-13`/`2026-12-14` 持续刷新为 `VALID`，最近 `2026-12-14T00:05:17Z`）。
- **SEC 意见**：**`CONDITIONAL ACCEPT`**。该写入是轮换的必要 bootstrap（不写则 `SHR_ATTESTATION_INVALID` 持续），且已被后续 attestation 周期"接管"（flt 指纹保持新值、状态 VALID），**不是长期旁路状态**。
- **补偿条件**：① 保留 SQL 原文/执行人/时间/追认；② 禁止把"SQL 同步"发展成日常运维手段；③ 中期需提供**受支持的指纹同步路径**（管理 API 或 attestation 重注册流程），否则每次轮换都会重复 D-7。

### 5.3 D-8（同步前约 2m28s 节点路由 403）

- **事实**：`07:11:59.8–07:14:27.9Z` 节点自身 `/nodes/node.win.1/sessions` 连续 27×403（`SHR_ATTESTATION_INVALID`，gate 级、无决策行）；心跳未断、无 5xx；同期无业务会话（C 类 N/A）。
- **SEC 意见**：**ACCEPT（影响可控）**。属轮换脚本顺序导致的可预见影响面，不构成安全事件。**但必须**：① 保留在 RCA/运行手册中（下次轮换把"flt 指纹同步"前移到停 resident 之前，或与 DB 指纹切换原子化）；② 不得在后续总结中写"无异常"。

### 5.4 D-9（CA 序列号 `…7064 → …7066`，+2）— SEC 确认

- **事实链**：
  - `eaagp-ca.srl` 复核为 `44D07972E67AB28A2ED020F287A63656F28B7066`；
  - 两次签发：`2026-12-12T06:42:45Z` serial `…7065`（CSR `O=EAAGP`）→ `2026-12-12T06:44:06Z` serial `…7066`（CSR `O=EAAGP-Node`），**同一新私钥**；
  - 首次（`…7065`）**未分发、未注册、未替换**；在册指纹（`node` 与 `flt`）只认 `…7066`；发布件 `node.win.1.new.pem` 为 `…7066`（`eb404d22…aba44b`）；
  - 治理面**未发现**新私钥文件（按 1704 B 全盘扫描）/未知证书文件；无未知签发证据。
- **SEC 结论**：**`CONFIRMED` —— 已知重签，不是未知/未登记签发，无需按未知证书事件处理**。`+2` 与"两次签发"完全自洽。
- **确认条件/残余风险**：① 将两次签发的**时间、serial、CSR subject** 记入证书台账（当前仅在证据报告叙述中）；② `…7065` 证书**在密码学上仍有效**（CA 未吊销、无 CRL/OCSP），若未来该证书文件出现并被使用，**DB 指纹钉扎**会拒绝其 mTLS（运行期控制仍有效），但应作为**升级条件**（发现即按事件处理）；③ 建议把"CA 每次签发后核对 serial 增量"加入轮换检查单，避免下次再出现"先解释、后确认"。

### 5.5 D-10（治理面旧证书/旧 key 副本）

- **现状**：旧 key **3 份** + 旧 key 归档 **2 份** + 旧公钥证书 **2 份**（明细 §6.2），均未销毁；其中 `/tmp/node-win.1-mtls.tar.gz` 为 **664 世界可读**（新发现，见 D-14）。
- **SEC 意见**：**同意 Owner 的"24h + QA/SEC 后双人清理"决策**。清理清单 **`PREPARED / NOT RUN`**（§6），**本会话不执行**。执行前置见 §6.1。
- **残余风险（清理后仍在）**：旧证书**未做 CA 级吊销**（能力不具备），仅运行期 401；若旧 key 曾泄露，理论上仍可在**未启用指纹钉扎**的其他环境冒用——因此销毁旧 key 是"降低风险"而非"消除历史暴露"。

### 5.6 D-11（RIT scope 收窄）

- **24h 事实**：52 次签发中 **1 次**（`2026-12-12T07:18:54.094Z`）scope 仅 `mkt.session.read`；其余 **51 次**含 `qms.tool.invoke`；最新在窗 RIT（`2026-12-13T06:46:38.035Z`）双 scope。
- **判定**：**观察项，降级**。属单次续期行为而非系统性缺陷；窗口内无工具调用流量，未观测到由此产生的 403。**建议**节点 Ops 补交一次 RIT 申请参数，确认为"按用途申请"或修正；不阻塞 24h 结论。

### 5.7 D-12（证据目录经一次性 busybox 容器以 root 创建）

- **SEC 意见**：**ACCEPT**。达成的权限目标（`700 root:root` / 文件 `600`）与完整性（`sha256sum -c` 8/8，本会话再次复算 OK）成立；helper 容器 `--rm` 一次性、未动服务容器。**但**：该方式在主机上短暂运行 root 容器，属"为落证据而扩大 root 面"，建议下次改用 `sudo install -d`（cocomao 已有 sudo 口令通道的实际可用性已由本会话验证，可用 sudo 直接归档，无需 helper 容器）。

### 5.8 D-13（旧证书基线 200 未留证）

- **QA 意见**：**证据缺口（永久）**。旧证书已不在册，无法重测；"切换后 401"结论不受影响，但"切换前旧证书确实可用"只能依赖窗口记录，**不得写成已复核**。节点侧若存在 `probe` 原文应补交；否则在台账中标记 `BASELINE_NOT_CAPTURED`。

### 5.9 D-14（新，QA/SEC 发现）：证据文件无效 + 凭据/旧 key 暴露

| # | 事实 | 风险 | 建议处置（Ops/SEC；本会话不执行） |
|---|---|---|---|
| D-14a | `/tmp/node-win.1-mtls.tar.gz`（3530 B，`664 cocomao`，2026-11-23）含**旧节点私钥**，**任何本地用户可读** | 旧私钥驻留且世界可读，D-5/轮换前风险未消除；2026-12-09 残留扫描**未覆盖归档类** | 取证（stat/sha）后安全删除；对 `/tmp`、`/opt` 做一次"按大小+哈希+`BEGIN PRIVATE KEY`"的归档级残留扫描 |
| D-14b | 6 个轮换相关 `/tmp` 脚本（`resupd.sh`、`r01rec.sh`、`r01rec2.sh`、`final24.sh`、`agg24.sh`、`r24.sh`，均 `664`）含**明文 sudo 口令** | 凭据以明文落盘且世界可读；同模式在历史 `/tmp/*.sh` 中**普遍存在（>100 个文件命中同一标记）** | 安全删除本次 6 个脚本；**轮换该共享 sudo 口令**（已在多处出现：脚本、证据文件、命令历史）；改用受限 `sudoers`（NOPASSWD 指定命令）或 600 凭据文件，禁止脚本文本内嵌口令 |
| D-14c | `hourly/R01-*.txt`、`hourly/R24-*.txt` 均为 **11 B**，内容为口令字符串（非快照） | 证据无效 + 凭据落盘；且 `hourly/` 为 **755**（应 700），未被 `SHA256SUMS` 覆盖 | 以 root 安全删除/替换两文件；`chmod 700 hourly/`；重录**真实**聚合输出并 `sha256sum` 入 `SHA256SUMS`；根因修正（heredoc 正文必须直接进 `tee`，口令走 `sudo -S` 的独立管道） |
| D-14d | `/opt/eaagp/evidence`（含上述文件）**rw 挂载**进 `deploy-governance-1`（`/data/node-task-evidence`） | 证据卷可被应用容器写；敏感文件在挂载卷内 | 评估改 `ro` 或独立卷；至少确认容器用户无法读取 `700 root` 子目录（已为 700，但卷本身 rw） |

- **SEC 严重度**：**P1（需在 D-10 清理前或同窗口处置）**。不是 24h 稳定性判据，但影响"证据可信度 + 凭据卫生"。
- **与 D-10 的关系**：`/tmp/node-win-1-mtls.tar.gz` 应并入 D-10 销毁清单（§6.2）；D-14b 的凭据轮换应先于/并行于双人 sudo 清理执行。

---

## 6. D-10 清理清单（`PREPARED / NOT RUN`）

> **本清单只准备，不执行。** 本会话未删除、未移动、未销毁任何文件；未重启服务。执行需另行放行。

### 6.1 执行前置（全部满足才可执行）

| # | 前置 | 当前状态 |
|---|---|---|
| 1 | 24h 观测通过 + QA/SEC 意见出具 | **本文件（`PASS_WITH_GAP`）**；Owner 需书面确认接受"带缺口 PASS"作为 D-10 放行依据（避免 `PASS_WITH_GAP` 与 Owner 原文"PASS"歧义） |
| 2 | R2 回滚能力放弃确认（销毁后不可回滚；旧证书未 CA 吊销，只能重新签发） | 待 Ops/变更负责人书面确认；24h 已过、新证书已稳定运行 ≈43.3 h（复核时点） |
| 3 | D-14 处置（凭据轮换 + `/tmp` 脚本/失效证据清理） | **OPEN**，建议先于/同窗口完成 |
| 4 | 双人 + 见证 + root/sudo；执行人 刘国良，见证 黄国庆（按窗口记录），SEC 观察 | 待排期 |
| 5 | 取证脚本先跑（只读），结果入 `DESTROY-20261214/`；销毁命令逐条复核 | 待执行 |
| 6 | 确认无服务/脚本依赖旧 key（本会话已核） | **已核**：无容器挂载 `secrets/mtls`/`deploy/mtls`；无运行配置引用；仅历史文档/备份 CSV 提及（§6.3） |

### 6.2 销毁/清理对象清单（治理面 = `10.0.6.185`；节点侧 = 待节点 Ops）

**A. 治理面（root、双人 sudo）**

| # | 路径 | 类型 | 现值 | 权限 | 动作 |
|---|---|---|---|---|---|
| A1 | `/opt/eaagp/secrets/mtls/node.win.1.key` | **旧节点私钥** | sha256 `e30ea407…6ac6bcd`（1704 B） | `600 root:root` | **销毁**（`shred -u -z -n 3`，或按批准方法） |
| A2 | `/opt/eaagp/secrets/mtls/quarantine-20261209/node.win.1.key.from-tmp.4AQmzVVdnx` | 旧私钥副本 | `e30ea407…` | `600 root:root` | **销毁** |
| A3 | `/opt/eaagp/secrets/mtls/quarantine-20261209/node.win.1.key.from-tmp.4lHvGpjBsz` | 旧私钥副本 | `e30ea407…` | `600 root:root` | **销毁** |
| A4 | `/opt/eaagp/secrets/mtls/node-win.1-mtls.tar.gz` | **含旧私钥归档** | `8426067…f52b9`（3530 B；成员 `node.win.1.pem/.key/server-ca.pem`） | `600 root:root` | **销毁** |
| A5 | `/tmp/node-win.1-mtls.tar.gz` | **同 A4 归档（D-14a 新发现）** | `8426067…f52b9`；2026-11-23 | `664 cocomao`（**世界可读**） | **先取证，再销毁** |
| A6 | `/opt/eaagp/deploy/mtls/node.win.1.pem` | 旧**公钥**证书 | `5f00218c…a5bf5`（serial `…7064`） | `644 root:root` | **用新证书替换**（源 `/opt/eaagp/console/dist/tools/b1/node.win.1.new.pem`，`eb404d22…aba44b`）；或删除该副本并保留发布件 |
| A7 | `/opt/eaagp/secrets/mtls/node.win.1.pem` | 旧**公钥**证书副本 | `5f00218c…a5bf5` | `644 root:root` | **删除**（公钥无机密性；治理面不应保留节点证书副本） |

**B. 节点侧（`node.win.1`，节点 Ops 本机执行；本会话不可达）**

| # | 路径 | 类型 | 动作 |
|---|---|---|---|
| B1 | `C:\eaagp\cert-rotation-20261212\backup-20261212-150513\node.win.1.key` | 旧私钥备份 | 取证（sha 应 = `e30ea407…`）后**安全删除** |
| B2 | `C:\eaagp\cert-rotation-20261212\backup-20261212-150513\node.win.1.pem` | 旧证书备份 | 删除（或按保留策略归档；公钥可保留，但避免混淆） |
| B3 | `C:\eaagp\cert-rotation-20261212\**`（扫描 `.key`/`.pem`/`*.sha256`/旧 key 副本） | 轮换工作目录残留 | 逐项定性；**旧 key 副本销毁**，`register.txt`/`apply-probe.txt`（不含私钥）可保留为证据 |
| B4 | `C:\eaagp\secrets\.migration-backup\20261126-130855\`（含 `node.win.1.pem/.key`，2026-11-26 迁移备份） | 历史旧 key 副本 | 取证后**销毁其中旧 key**；保留 `resident.env` 需按凭据策略另行处理 |
| B5 | `C:\eaagp\evidence\CERT-ROT-20261212-01\` | 节点侧证据 | **只验不含旧 key**（公钥可留）；补 ACL=`Administrators`+`SYSTEM` 与 `SHA256SUMS` 交叉核对 |
| B6 | `C:\eaagp\secrets\node.win.1.pem` / `node.win.1.key` | **当前在用新证书/新私钥** | **绝不删除**；确认新 key 哈希 ≠ `e30ea407…`、新证书指纹 = `E0:57:…:54:CA` |
| B7 | Windows 卷影/历史备份/回收站 | 潜在旧 key 副本 | 扫描按旧 key 哈希命中项；无法穷尽时**书面登记局限**（见 §6.6） |

**C. 保留（不在 D-10 范围）**：`eaagp-ca.key`/`eaagp-ca.pem`/`eaagp-ca.srl`（CA 私钥保留属独立决策）、`node.win.1.csr`/`node.win.1.ext`（公钥材料）、`server-ca.pem`/`root-only.pem`（企业 CA 链）、`console/dist/tools/b1/node.win.1.new.pem`（新证书发布件）、`CERT-ROT-20261212-01/` 证据本体。

### 6.3 顺序（不得跳步）

1. **冻结与确认**：确认无回滚需求（R2 放弃书面确认）、无在途任务、D-14 已处置（或同窗口先行）、Owner 放行。
2. **只读取证（before）**：对 §6.2 每个路径记录 `stat`（模式/属主/大小/mtime）、`sha256sum`、`sha256sum -c` 对照旧 key 基线；输出入 `/opt/eaagp/evidence/CERT-ROT-20261212-01/DESTROY-20261214/before.txt`（新建 700 目录，root 600 文件）。
3. **依赖复核（只读）**：`docker inspect` 挂载、`grep -rIl 'node.win.1.key'`、`find` 残留扫描；确认**无服务/脚本依赖**（本会话已预核，执行时再核一次）。
4. **销毁 A 组（治理面）**，建议顺序：
   - A5 `/tmp` 归档（世界可读、风险最高）→
   - A4 归档 → A2/A3 quarantine 副本（冗余副本优先清）→
   - **A1 主旧私钥最后**（在冗余副本清完后销毁，保留最后一次"哈希对照"参照）；
   - 每步：销毁前再 `sha256sum` 一次、双人确认一致；销毁后立即 `test ! -e` + `ls` 验证。
5. **A6/A7 公钥处理**：A6 用新证书替换；A7 删除；验证 `openssl x509` 指纹为新值、`openssl verify` OK。
6. **销毁 B 组（节点侧）**：B1→B2→B4，B3 扫描后逐项；B6 重新计算哈希确认仍为**新** key；B5 交叉核对。
7. **销毁后验证（after）**：
   - 治理面：`find /opt /tmp /root -xdev -type f -size 1704c -exec sha256sum {} + | grep -c e30ea407` = **0**；`-size 3530c` 归档哈希命中 = **0**；`grep -rIl 'BEGIN PRIVATE KEY' /opt/eaagp/secrets/mtls /opt/eaagp/deploy/mtls` 仅剩 `eaagp-ca.key`（预期）；
   - 节点侧：旧 key 哈希命中 0；在用新 key 正常；
   - 服务：healthz **200**、node 心跳 age ≤30 s、`/nodes/node.win.1/sessions` 200（节点侧周期轮询天然验证）、无新增 5xx；
   - 证据：`after.txt` + `DESTROY-20261214/README`（时间/路径/哈希/操作人/见证人/方法/局限）。
8. **回填**：收窗证据 §7/§8、本文 §6、`docs/ops/README.md` 索引；证书台账标记旧 serial `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`；D-10 状态改 `CLOSED`。

### 6.4 双人 / 见证 / 角色

| 角色 | 人 | 职责 |
|---|---|---|
| 执行（root sudo） | 刘国良（节点/治理面 Ops） | 执行销毁命令；不得单独操作 |
| 见证 | 黄国庆 | 逐条核对路径/哈希/输出；在记录上签署 |
| SEC 观察 | SEC（具名待定；本代理意见仅到 §5） | 确认凭据轮换/暴露面处置；复核 before/after 证据 |
| 复核 | QA（具名待定） | 核对销毁后验证结果与本文一致性 |

> 双人规则：**同一时刻两人在场，命令由一人执行、另一人复述校验路径与哈希**；任何一步哈希不符 → 立即停止并上报，不继续销毁。

### 6.5 取证要求（销毁前/后）

- 只记录**路径、模式、属主、大小、mtime、SHA-256**；**不得**把私钥内容、`xxd` 片段、口令写入证据/聊天/命令历史。
- `before.txt`/`after.txt` 与 `README` 一并入 `DESTROY-20261214/`（700 root，文件 600），并生成 `SHA256SUMS`；顶层证据目录 `SHA256SUMS` 需追加新条目（或单列）。
- 节点侧同样生成脱敏文本（哈希/状态码/路径），回传治理面归档。

### 6.6 销毁方法与局限（必须写入记录）

| 平台 | 建议方法 | 局限（不得声称"不可恢复"） |
|---|---|---|
| Linux（治理面） | `shred -u -z -n 3 <file>`；目录用 `find ... -exec shred -u {} +` 后 `rmdir` | 文件系统日志/journal、**overlayfs/容器层**、SSD 磨损均衡/TRIM、快照/备份、云盘底层副本均可能保留旧块；`shred` 对 CoW/网络文件系统不保证 |
| Windows（节点） | 删除后 `cipher /w:<dir>`（空闲空间覆写）或 SDelete；SSD 开启 TRIM 时以 TRIM 为主 | NTFS `$LogFile`/`$UsnJrnl`、卷影副本（VSS）、Windows 备份/文件历史、SSD 控制器层可能保留；**必须**同时检查卷影副本 |
| 通用 | 记录"已删除 + 已尽力覆写 + 已知残留面" | 正确表述：**"旧 key 已从受控路径移除并尽力覆写；受备份/镜像/SSD 层限制，不能保证物理不可恢复"** |

### 6.7 禁止事项

- 禁止删除/改动 `eaagp-ca.key`、`eaagp-ca.pem`、`eaagp-ca.srl`（CA 材料）；
- 禁止触碰节点在用新证书/新私钥（B6）；
- 禁止删除 `CERT-ROT-20261212-01/` 证据本体与 `DESTROY-20261214/` 记录；
- 禁止在证据、聊天、命令历史中出现私钥/口令内容；
- 禁止把"删除"写成"CA 已吊销/CRL 已发布/不可恢复"。

### 6.8 验收判据（执行后）

- 治理面与节点侧**旧 key 哈希（`e30ea407…`）命中 0**；旧归档哈希（`8426067…`）命中 0；
- A6 为**新**证书（`eb404d22…` / `E0:57:…`）；A7 不存在；`secrets/mtls` 仅剩 CA/企业链与新公钥证书（如保留）；
- healthz 200、心跳正常、无新增 5xx、无节点路由 403（≥30 min 观察）；
- `before/after` 证据 + 双人签署 + D-10 状态回填。

### 6.9 残余风险（清理后仍存在）

1. **旧证书未做 CA 级吊销**（能力不具备）——运行期 401 是唯一控制；
2. 历史**备份/镜像层/卷影副本**中的旧 key 未穷尽扫描（需独立窗口 + 备份策略审批）；
3. D-14b 的共享 sudo 口令如未轮换，清理本身反而扩大暴露窗口；
4. D-6/D-7 类 SQL 旁路若复发，未来轮换仍会产生无审计写入。

---

## 7. QA/SEC FINAL 签认意见（代理，不代签 Human）

> 本表由**独立 QA/SEC 代理会话**出具。**Human/具名 QA/SEC 签名栏留空**；不得把本表引用为"具名签署已完成"。

| 项 | 结论 | 意见 |
|---|---|---|
| **24h 稳定性观测** | **`PASS_WITH_GAP`** | O1–O8 等价判据独立复算全达标；`SNAPSHOT_GAP` 有条件接受（§4.3） |
| **QA 独立复核（收窗证据）** | **`CONDITIONAL PASS`** | 证据包 8/8 校验；V4/V6/V7/401/心跳/epoch/5xx 复核成立；D-13 基线缺口保留 |
| **SEC：D-6 / D-7** | **`CONDITIONAL ACCEPT`** | 一次性旁路，无 API 审计；Owner 已追认；补审计说明 + 后续必须走 API（§5.1/§5.2） |
| **SEC：D-8** | **`ACCEPT`（影响可控）** | 2m28s gate 403、无 5xx/无心跳断档/无业务流量；须计入 RCA（§5.3） |
| **SEC：D-9** | **`CONFIRMED`** | 已知重签、同一新 key、首次件未分发；无未知签发/未知私钥（§5.4） |
| **SEC：D-11** | **观察项（降级）** | 1/52 收窄，非系统性；节点侧确认申请参数（§5.6） |
| **SEC：D-12** | **`ACCEPT`** | 权限/完整性达标；建议改用 sudo 直接归档（§5.7） |
| **SEC：D-14（新）** | **`OPEN / P1`** | 旧 key 归档世界可读 + 口令明文落盘 + 失效证据文件；须轮换凭据、清理（§5.9） |
| **D-10 清理** | **`PREPARED / NOT RUN`** | 清单/顺序/双人/取证/销毁/局限见 §6；**未执行** |
| **AC7 / AC8 / 生产准入** | **不变** | `CONDITIONAL` / `NOT RUN` / `NOT ADMITTED` |

**结论边界（原文引用时不得删减）**：本签认只覆盖"证书轮换后 24h 技术稳定性"与列明的安全偏差意见；**不证明**业务可用性、**不替代**具名人类 QA/SEC、**不关闭** AC7/AC8、**不构成**生产准入；`PASS_WITH_GAP` 的 `GAP` 指 §4/§5.9 所述证据与暴露面缺口，须按 §9 闭合。

---

## 8. 证据路径与复现

### 8.1 仓库（本分支 `docs/d-h-erp-ssh-rotation-runbook`）

| 内容 | 路径 |
|---|---|
| 本文 | [`docs/ops/cert-rot-24h-qa-sec-signoff-20261214.md`](cert-rot-24h-qa-sec-signoff-20261214.md) |
| 24h 复算证据包（本会话） | [`docs/ops/evidence/cert-rot-24h-20261214/`](evidence/cert-rot-24h-20261214/README.md) |
| 收窗证据 + 原始取证（既有） | [`node-cert-rotation-evidence-20261212.md`](node-cert-rotation-evidence-20261212.md)、[`evidence/cert-rot-20261212/`](evidence/cert-rot-20261212/README.md) |
| 窗口确认单 / 方案 / 卡片 | [`node-cert-rotation-confirmation-20261212.md`](node-cert-rotation-confirmation-20261212.md)、[`node-cert-rotation-plan.md`](node-cert-rotation-plan.md)、[`node-cert-rotation-card.md`](node-cert-rotation-card.md) |

### 8.2 服务器（治理面 `cocomao@10.0.6.185`）

| 内容 | 路径 |
|---|---|
| 收窗证据（9 文件 `600`，目录 `700 root:root`，`SHA256SUMS` 8/8） | `/opt/eaagp/evidence/CERT-ROT-20261212-01/` |
| **快照目录（当前 2 个 11 B 无效文件，D-14c）** | `/opt/eaagp/evidence/CERT-ROT-20261212-01/hourly/`（`755`） |
| 新证书发布件（`…7066`） | `/opt/eaagp/console/dist/tools/b1/node.win.1.new.pem` |
| 旧公钥证书（待替换，A6） | `/opt/eaagp/deploy/mtls/node.win.1.pem` |
| 旧私钥/归档（待销毁，A1–A4） | `/opt/eaagp/secrets/mtls/`（含 `quarantine-20261209/`） |
| 旧 key 归档 `/tmp` 副本（D-14a/A5） | `/tmp/node-win.1-mtls.tar.gz`（`664 cocomao`，sha256 `8426067…f52b9`） |
| CA 证书/序列号（保留） | `/opt/eaagp/deploy/mtls/eaagp-ca.pem`、`eaagp-ca.srl`（=`…7066`）、`/opt/eaagp/secrets/mtls/eaagp-ca.*` |

### 8.3 复现命令

见 [`evidence/cert-rot-24h-20261214/README.md`](evidence/cert-rot-24h-20261214/README.md)（只读命令 + 原始输出）。所有命令均**只读**；本会话未在治理面创建/修改/删除任何文件（`sudo` 仅用于读取 700 目录与 `secrets/mtls` 清单）。

---

## 9. 未决项（闭合条件）

| # | 未决 | 责任 | 闭合判据 | 状态 |
|---|---|---|---|---|
| 1 | **D-14 处置**：删除 6 个 `/tmp` 轮换脚本 + `/tmp` 旧 key 归档 + 2 个无效证据文件；`hourly/` 改 700；**轮换共享 sudo 口令**；补真实聚合输出并 `sha256sum` | Ops + SEC | `/tmp` 与证据目录无口令/旧 key；`grep` 命中 0；口令轮换记录；真实聚合文件校验 | **OPEN** |
| 2 | **24h 聚合真实输出归档** | Ops | `/opt/eaagp/evidence/CERT-ROT-20261212-01/24h/`（或 `hourly/`）含真实 SQL/日志聚合输出 + 时间 + `SHA256SUMS`，数值与 §3.2 一致 | **OPEN** |
| 3 | **D-10 执行** | 刘国良 + 黄国庆（+ SEC） | 按 §6 执行并回填 `CLOSED`；旧 key/归档哈希命中 0；服务健康 | **PREPARED / NOT RUN** |
| 4 | **D-6/D-7 补偿审计说明** | 治理面 Ops / SEC | 证据目录内一条人工审计说明（SQL 原文/执行人/时间/授权/为何无 API） | 部分（Owner 追认已有） |
| 5 | **D-9 台账登记** | 治理面 Ops | 证书台账含两次签发（`…7065` `06:42:45Z` / `…7066` `06:44:06Z`）、CSR subject、未分发声明 | **OPEN（低风险）** |
| 6 | **D-11 节点侧确认** | 节点 Ops | RIT 申请参数说明（按用途申请/缺陷） | **OPEN（观察）** |
| 7 | **D-13 基线原文补交** | 节点 Ops | 提供 `probe` 原文；否则台账标 `BASELINE_NOT_CAPTURED` | **OPEN（证据缺口）** |
| 8 | **节点侧证据完整性** | 刘国良 / 黄国庆 | `C:\eaagp\evidence\CERT-ROT-20261212-01\` ACL + `SHA256SUMS` 交叉核对 | **OPEN** |
| 9 | **具名 QA/SEC/Human 签署** | Human | §7 签名栏由具名人填写；本代理意见不代签 | **OPEN** |

---

## 10. 签署（留空，不代签）

| 角色 | 姓名 | 日期 | 结论 |
|---|---|---|---|
| QA（具名） |  |  | 待签（本文 §7 为代理意见） |
| SEC（具名） |  |  | 待签（D-6/D-7/D-9/D-14 意见见 §5） |
| Owner / Human |  |  | 待签（D-10 放行 + `PASS_WITH_GAP` 接受口径） |
| 执行 / 见证（D-10） | 刘国良 / 黄国庆 |  | 待执行后签（§6.4） |

> 本文件由独立 QA/SEC 代理会话整理，**Agent 不代签**。`PASS_WITH_GAP` 仅表示"24h 技术稳定性经独立复算达标、证据链存在已登记缺口"，**不等于具名 QA/SEC 已签、不等于业务可用、不等于生产准入**。

**本文结束。状态：`PASS_WITH_GAP`；24h 严格窗口 `2026-12-12T07:03:38Z → 2026-12-13T07:03:38Z`，独立复算 `PERMIT=5763 / DENY=0 / legacy=0 / 5xx=0`、心跳 8,627×2（max gap 15.091 s）、RIT 52 全 PERMIT、`epoch=2`、新指纹/health 200/restart 0；`SNAPSHOT_GAP` 成立（R01/R24 为 11 B 无效占位、R02–R06 缺失），以连续源系统复算有条件补偿；D-6/D-7 `CONDITIONAL ACCEPT`、D-8 `ACCEPT`、D-9 `CONFIRMED`、D-11 降级观察、D-14 **OPEN/P1**（旧 key 归档 664 世界可读、口令明文落盘、无效证据文件）；D-10 清理清单 `PREPARED / NOT RUN`；AC7 `CONDITIONAL` / AC8 `NOT RUN` / 准入 `NOT ADMITTED` 不变。**
