# B-1 24h 观测验收报告（2026-12-11）

- 报告日期：**2026-12-11（CST）**
- 观测窗口：**`2026-12-10T07:31:33Z` → `2026-12-11T07:31:33Z`（连续 24h，未拼接）**
- `T_switch`：**`2026-12-10T07:31:33Z`**（= 2026-12-10 15:31:33 CST；`dec_649fe6a0-ffe3-4487-8bd9-a70edd734121`）
- 变更单：**`B-1-DEPLOY-20261208-01`**（[部署包 v2](b-1-deploy-package.md)；窗口执行证据 [b-1-deployment-evidence-20261210b.md](b-1-deployment-evidence-20261210b.md)）
- 代码基线：`R` = `023559646a5d08848d5ffab9f74d8485a2ffe953`（tag `b1-r-0235596`）
- 部署镜像：`eaagp-governance:b1-0235596` = `sha256:a038a1f577a72bc587f9f6fe5b2b85b5598d6d8f13fd895bd593628469e4a3c2`（24h 内未重建、未替换）
- 观测主体：节点 `node.win.1`（`kind=node`、`tenant-a`）→ 路由 `mkt.session.node.list`（action `mkt.session.read`）
- 证据根：**`/opt/eaagp/evidence/b-1-20261210b/`**；24h 快照在 **`hourly/`**，封版摘要 `hourly/H24-final-summary-20261211T0735Z.txt`
- 数据来源：治理面**只读** SQL（`authorization_decisions`、`runtime_audit_event`、`node`、`policy`、`schema_migrations`）、`docker logs` 只读 grep、`healthz` 探活；**未部署、未改配置、未改数据库状态、未切 `AUTHZ_PEP_MODE`**
- 报告性质：**技术观测验收**（Ops 汇总 + 只读复算）；**不替代** QA/SEC 具名签核，**不构成生产准入**

> **结论：B-1 24h 观测（技术）PASS。** O1–O8 全部达标。`AUTHZ_PEP_MODE` 仍 unset、`MARKET_*` 未开、C 类业务流量 N/A、AC7-08/09（B-1 侧）经 QA+SEC 代理复核判 **CONDITIONAL**（[签认](b-1-ac7-ac8-signoff-20261211.md)）、AC8 生产回滚计划已出但**生产演练 `NOT RUN`**、**生产准入 `NOT ADMITTED`**。

---

## 0. 结论摘要

| 项 | 结论 | 边界 |
|---|---|---|
| **B-1 24h 稳定性（技术）** | **PASS** | O1–O8 全达标；窗口连续、未拼接 |
| C 类（请求质量） | **N/A** | 24h 内无业务工具调用/业务会话，分子分母为空；**N/A ≠ PASS** |
| AC7-08/09（B-1 侧） | **CONDITIONAL（代理复核）** | 见 [签认](b-1-ac7-ac8-signoff-20261211.md)：B-1 路由生产负向 4/4 符合；C1 运行时身份负向仅 LAB 14/14、生产 `NOT RUN`；AC7-09 在 B-1 路由 **N/A ≠ PASS**；具名 QA/SEC 待补 |
| AC8（生产回滚） | **计划 PREPARED / 演练 `NOT RUN`** | [签认与计划](b-1-ac7-ac8-signoff-20261211.md) 给出 R1–R4 触发/耗时/验证/证据/责任人；生产未演练，LAB 机械证据不等于生产 |
| 生产准入 | **`NOT ADMITTED`** | `AUTHZ_PEP_MODE=enforce`、具名 QA/SEC 签核、AC7/AC8 仍是独立门禁 |

---

## 1. 观测口径

| 项 | 值 |
|---|---|
| 起算点 | `T_switch=2026-12-10T07:31:33Z`（N6 启动后首个 nodes 路由 PERMIT；`07:31:29.5537371Z` + 3.813s） |
| 结束点 | `2026-12-11T07:31:33Z`（严格 24h） |
| 快照节奏 | 每小时 `:35` 左右一次（`hourly/H01…H23`），`H24-final-summary` 于 `07:35Z` 封版 |
| O1/O2/O5/O6 口径 | `authorization_decisions.environment->>'routeId'`；`decided_at >= T_switch`（严格复算加 `< T_switch+24h`） |
| O3 口径 | 相邻 PERMIT 决策时间差的最大值（`lag()` 窗口函数） |
| O4 口径 | `docker logs --since T_switch --until T_switch+24h deploy-governance-1 2>&1 \| grep -c '"statusCode":5'` 与 `"statusCode":503` |
| O7 口径 | `runtime_audit_event` 的 `runtime.node.heartbeat` / `runtime.instance.heartbeat` / `runtime.identity.issue`；最大相邻间隔；`TENANT_MISMATCH` 计数 |
| O8 口径 | `printenv`（容器内）、`.env.prod`/compose sha256、`healthz`、`docker inspect`、`schema_migrations`、`policy` |
| 探针排除 | N7 复核探针 `request_id=9b424d51-8618-4f3f-8bef-a1d0c5eb6cd8`（`T_switch` 之后）在 O1/O2/O3 中排除/标注 |

---

## 2. O1–O8 汇总

| # | 指标 | 阈值 | 24h 实测 | 判定 |
|---|---|---|---|---|
| **O1** | 新路由 `DENY`（排除已登记探针） | **0** | **0**（24h 内无任何 `DENY`） | **PASS** |
| **O2** | 新路由 `PERMIT` 数与频率 | ≈5,760/24h；逐小时 ≥200/h；连续 2 个整点小时 <200/h 即停 | **5,777**（封版摘要口径；≈240.7/h）；严格 `[T,T+24h)` 复算 **5,762**；整点小时最低 **239/h**（3 个 239，其余 240） | **PASS** |
| **O3** | `PERMIT` 轮询 max lag | ≤60s；>300s 的断档 = 0 | **15.650s**（严格 24h 复算）；无 >60s、无 >300s | **PASS** |
| **O4** | 5xx / 503 | **0 / 0**（since `T_switch`） | **0 / 0**（`docker logs` 24h 共 195,849 行，grep `"statusCode":5`=0、`"statusCode":503`=0） | **PASS** |
| **O5** | legacy `mkt.session.list` 新行 | **0** | **0** | **PASS** |
| **O6** | 主体 / 租户（新路由） | 仅 `node.win.1 / node / tenant-a` | **仅此一组**（5,762 行全部为该主体；无其他 subject/tenant） | **PASS** |
| **O7** | 心跳 / RIT | max gap ≤60s；RIT `PERMIT` 未过期；非 PERMIT=0 | 节点心跳 **8,637**、实例心跳 **8,637**，全 `PERMIT/HEARTBEAT_ACCEPTED`；max gap **15.346s（node）/ 16.564s（instance）**；RIT **52** 次全 `PERMIT/RUNTIME_IDENTITY_ISSUED`；非 PERMIT **0**；`TENANT_MISMATCH` **0**；节点 `registered`，检查时 age **8.97s** | **PASS** |
| **O8** | 开关与运行态未变 | `AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；env/compose sha 不变；health 200；restart 0；migrations 70；policy target=1 | `AUTHZ_PEP_MODE=<unset>`；`enforce`；`.env.prod` `b64e2353…efb688`、compose `e9bb19f5…9a6e38`（与部署前逐字节一致）；healthz **200**；running / **restart 0**；migrations **70**；policy 总数 **2**、**target=1**（`id=18`） | **PASS** |

检查时点：**`2026-12-11T09:00:22Z`**（= 17:00:22 CST）；容器 `started=2026-12-10T06:54:42.908160754Z`，镜像 `sha256:a038a1f5…a3c2` 未变。

### 2.1 关键数值说明（避免口径误读）

1. **O2 = 5,777 的出处**：`hourly/H24-final-summary-20261211T0735Z.txt` 记录 `PERMIT=5777, DENY=0 (24h)`，采集时点为 `07:35Z`，查询条件为 `decided_at >= T_switch`（**无上界**），因此包含 `07:31:33Z → 07:35Z` 约 **3.5 分钟**的 15 条轮询。本次按严格 `[T_switch, T_switch+24h)` 独立复算为 **5,762**，二者差 **15**，与采集尾巴一致；两种口径均远超阈值，**不改变 PASS**，但正式引用 24h 精确值时以 **5,762** 为准，5,777 保留为封版摘要原值。
2. **O2 逐小时**：25 个 `date_trunc('hour')` 桶中，首桶 `07` 为 **119**、末桶 `07`（次日）为 **126**（均为窗口边界不完整小时），中间整点小时为 **239/240**，**没有任何完整小时 <200**。逐小时合计 `119 + 240×20 + 239×3 + 126 = 5,762`，与严格复算一致。
3. **O3 = 15.650s**：24h 内相邻 PERMIT 间隔稳定在 15s 量级；相对起算基线 `15.032s` 仅有毫秒级抖动，无断档。
4. **O7 心跳次数**：节点/实例心跳各 8,637 次（≈10s 一次），全为 `PERMIT/HEARTBEAT_ACCEPTED`；最大间隔 `15.346s / 16.564s`，远小于 60s 阈值。RIT 52 次（TTL 1800s，24h 预期约 48 次），全部 `PERMIT`，无失败/过期记录。
5. **O4 5xx**：以容器 stdout 的 `"statusCode":5xx` 为判据（部署包 §10 / V13 口径）；`AUTHORIZATION_UNAVAILABLE` 不作为日志 grep 判据。24h 内 5xx/503 均为 **0**。
6. **O8 未变**：`AUTHZ_PEP_MODE` 在容器内 `printenv` 为空（unset）；`.env.prod`/compose 的 sha256 与 `pre/env-compose.sha256` 一致；`RUNTIME_IDENTITY_MODE=enforce` 保持不变；policy 目标行 `18` 恰 1 行、无 `market:*` 冲突、无 DENY 行。

---

## 3. H01–H23 小时快照

每个快照的 `PERMIT` 为 **最近 10 分钟**计数（40 次 ≈ 240/h）；`legacy` 为 `mkt.session.list` 最近 10 分钟新行；`health` 为 `healthz` HTTP 码。全部 23 个快照 `verdict=PASS`。

| 快照 | 采集（UTC） | 采集（CST） | PERMIT（10m） | legacy（10m） | health | verdict |
|---|---|---|---|---|---|---|
| H01 | 2026-12-10 08:35:16Z | 2026-12-10 16:35:16 | 40 | 0 | 200 | PASS |
| H02 | 2026-12-10 09:35:00Z | 2026-12-10 17:35:00 | 40 | 0 | 200 | PASS |
| H03 | 2026-12-10 10:35:00Z | 2026-12-10 18:35:00 | 40 | 0 | 200 | PASS |
| H04 | 2026-12-10 11:35:08Z | 2026-12-10 19:35:08 | 40 | 0 | 200 | PASS |
| H05 | 2026-12-10 12:35:08Z | 2026-12-10 20:35:08 | 40 | 0 | 200 | PASS |
| H06 | 2026-12-10 13:35:09Z | 2026-12-10 21:35:09 | 40 | 0 | 200 | PASS |
| H07 | 2026-12-10 14:35:08Z | 2026-12-10 22:35:08 | 40 | 0 | 200 | PASS |
| H08 | 2026-12-10 15:35:08Z | 2026-12-10 23:35:08 | 40 | 0 | 200 | PASS |
| H09 | 2026-12-10 16:35:14Z | 2026-12-11 00:35:14 | 40 | 0 | 200 | PASS |
| H10 | 2026-12-10 17:35:12Z | 2026-12-11 01:35:12 | 40 | 0 | 200 | PASS |
| H11 | 2026-12-10 18:35:13Z | 2026-12-11 02:35:13 | 40 | 0 | 200 | PASS |
| H12 | 2026-12-10 19:35:08Z | 2026-12-11 03:35:08 | 40 | 0 | 200 | PASS |
| H13 | 2026-12-10 20:35:13Z | 2026-12-11 04:35:13 | 40 | 0 | 200 | PASS |
| H14 | 2026-12-10 21:35:09Z | 2026-12-11 05:35:09 | 40 | 0 | 200 | PASS |
| H15 | 2026-12-10 22:35:09Z | 2026-12-11 06:35:09 | 40 | 0 | 200 | PASS |
| H16 | 2026-12-10 23:35:13Z | 2026-12-11 07:35:13 | 40 | 0 | 200 | PASS |
| H17 | 2026-12-11 00:35:11Z | 2026-12-11 08:35:11 | 40 | 0 | 200 | PASS |
| H18 | 2026-12-11 01:35:13Z | 2026-12-11 09:35:13 | 40 | 0 | 200 | PASS |
| H19 | 2026-12-11 02:35:10Z | 2026-12-11 10:35:10 | 40 | 0 | 200 | PASS |
| H20 | 2026-12-11 03:35:11Z | 2026-12-11 11:35:11 | 40 | 0 | 200 | PASS |
| H21 | 2026-12-11 04:35:13Z | 2026-12-11 12:35:13 | 39 | 0 | 200 | PASS |
| H22 | 2026-12-11 05:35:11Z | 2026-12-11 13:35:11 | 40 | 0 | 200 | PASS |
| H23 | 2026-12-11 06:35:11Z | 2026-12-11 14:35:11 | 40 | 0 | 200 | PASS |

> H21 为 39 次（边界抖动，仍 ≈234/h）；所有快照 `mode=enforce`、`authz_pep=unset`、`policy_target=1`、`node_age_s` 在 0.4–13.5s 之间。

### 3.1 H24 封版摘要（24h 汇总）

| 项 | 值 |
|---|---|
| 文件 | `hourly/H24-final-summary-20261211T0735Z.txt` |
| 采集 | `2026-12-11T07:35Z` |
| T_switch / end | `2026-12-10T07:31:33Z` / `2026-12-11T07:31:33Z` |
| node 路由 | **PERMIT=5,777，DENY=0（24h）** |
| legacy `mkt.session.list` | **0（24h）** |
| health / mode / authz_pep | **200** / `enforce` / `unset` |
| policy_target | **1** |
| verdict | **PASS (24h)** |
| notes | C-class business traffic N/A；AC7/AC8 formal judgement separate；production admission **NOT ADMITTED** |

---

## 4. 独立只读复算（QA 口径）

在 24h 结束后（`2026-12-11T09:00Z` 前后）执行只读复核，用于交叉验证封版摘要：

| 复核项 | 命令/口径 | 结果 |
|---|---|---|
| 严格 24h PERMIT/DENY | `routeId='mkt.session.node.list' AND decided_at >= T AND < T+24h` | **5,762 / 0** |
| 逐小时分布 | `date_trunc('hour')` 分桶 | 首/末桶 119/126，中间 239/240；合计 5,762 |
| max lag | `lag()` 相邻 PERMIT | **15.650s** |
| legacy 新行 | `routeId='mkt.session.list'` | **0** |
| 主体/租户 | `GROUP BY subject,subject_kind,tenant_id` | 仅 `node.win.1/node/tenant-a` |
| 心跳 | `runtime_audit_event` 24h | node/instance 各 **8,637**，全 PERMIT；gap **15.346/16.564s** |
| RIT | `runtime.identity.issue` | **52** 次全 PERMIT；非 PERMIT **0** |
| 5xx/503 | `docker logs` grep | **0 / 0**（195,849 行） |
| health / restart | `healthz` / `docker inspect` | **200** / **restart 0** |
| env/compose | sha256 | `b64e2353…` / `e9bb19f5…`（未变） |
| migrations / policy | `schema_migrations` / `policy` | **70**；总数 **2**，target **1** |
| AUTHZ / RUNTIME | `printenv` | `AUTHZ_PEP_MODE=<unset>`；`RUNTIME_IDENTITY_MODE=enforce` |

> 复算与封版摘要的**唯一差异**是 O2 的 15 条采集尾巴（见 §2.1）；其余指标逐项一致。

---

## 5. 结论与边界

### 5.1 已达成（技术）

1. **B-1 24h 稳定性 PASS**：`T_switch` 后连续 24h，O1–O8 全部达标；新路由按 ≈15s 稳定轮询，24h 约 **5,762–5,777 次 PERMIT、0 DENY**。
2. **legacy 归零**：`mkt.session.list` 在 24h 内 **0 新行**，节点切换后未回退 legacy。
3. **无 5xx、无心跳断档**：5xx/503 = **0/0**；心跳 max gap **15.346/16.564s**，RIT 52 次全 PERMIT。
4. **开关与基线未漂移**：`AUTHZ_PEP_MODE` 仍 unset、`RUNTIME_IDENTITY_MODE=enforce`、env/compose sha 未变、policy 目标行 `id=18` 仍为 1 行、migrations 70、容器 restart 0。

### 5.2 未达成 / 不在本报告范围

| 项 | 状态 | 说明 |
|---|---|---|
| **C 类（请求质量）** | **N/A** | 24h 内无业务工具调用/业务会话，各比率分子分母为空；**N/A ≠ PASS**，不得据此关闭 C 类门禁 |
| **AC7-08/09（B-1 侧）** | **CONDITIONAL（代理复核）** | 见 [签认](b-1-ac7-ac8-signoff-20261211.md)：B-1 路由生产负向 4/4 与边界回归 2/2 符合；C1 运行时身份负向仅 LAB 14/14、生产 `NOT RUN`；AC7-09 在 B-1 路由 `N/A`；具名 QA/SEC 未签 |
| **AC8（生产回滚）** | **计划 PREPARED / 演练 `NOT RUN`** | 本窗口未触发回滚；R1–R4 计划见 [签认](b-1-ac7-ac8-signoff-20261211.md) §4；生产演练仍是独立缺口 |
| **`AUTHZ_PEP_MODE=enforce`** | **未切** | 仍为 unset；PEP enforce/D1-3 不在本窗口范围 |
| **`MARKET_*`** | **未开** | `.env.prod` 计数 0 |
| **生产准入** | **`NOT ADMITTED`** | 24h 观测完成 ≠ 准入；需 enforce、AC7/AC8、QA/SEC 具名签核等独立门禁 |

> **明确边界：本报告证明“B-1 切换后 24h 技术稳定”，不证明“生产已准入”，也不把 C 类 N/A 写成 PASS。**

---

## 6. NOT RUN（明确未执行）

- `AUTHZ_PEP_MODE` 设置、PEP enforce、D1-3 生产启用
- C 类请求质量（生产业务流量、LAB 夹具之外的百分比指标）
- AC7-08/09 的 **C1 运行时身份剩余负向（生产）** 与 QA/SEC 具名签核（B-1 路由侧已由代理复核判 `CONDITIONAL`，见 [签认](b-1-ac7-ac8-signoff-20261211.md)）
- AC8 生产回滚演练（计划已出，`NOT RUN`；见 [签认](b-1-ac7-ac8-signoff-20261211.md) §4）
- 生产准入（`NOT ADMITTED`）
- 节点重注册 / 证书轮换 / policy 变更（24h 内均未发生）

---

## 7. 证据路径

### 7.1 服务器（`/opt/eaagp/evidence/b-1-20261210b/`）

| 路径 | 内容 |
|---|---|
| `hourly/H01-20261210T0835Z.txt` … `hourly/H23-20261211T0635Z.txt` | 23 个小时快照（`captured_utc`/`PERMIT`/`legacy`/`health`/`verdict`） |
| `hourly/H24-final-summary-20261211T0735Z.txt` | 24h 封版摘要（`T_switch`、`PERMIT=5777`、`DENY=0`、legacy=0、verdict） |
| `B-1-24h-acceptance-20261211.md` | **本报告副本** |
| `post/summary.txt`、`post/T-switch.txt`、`post/probe-requestids.txt` | `T_switch` 派生、起算基线、探针排除清单 |
| `README.md`、`FILES.txt`、`SHA256SUMS`、`SHA256SUMS.verify.txt` | 包清单与校验（含 24h 新增文件） |

只读复核命令（摘要）：

```bash
E=/opt/eaagp/evidence/b-1-20261210b
T=2026-12-10T07:31:33Z
END=2026-12-11T07:31:33Z
docker exec deploy-postgres-1 psql -X -A -F '|' -U mfg -d mfg_governance -c "
  SELECT count(*) FILTER (WHERE decision='PERMIT') permits,
         count(*) FILTER (WHERE decision='DENY') denies
  FROM authorization_decisions
  WHERE environment->>'routeId'='mkt.session.node.list'
    AND decided_at >= '$T' AND decided_at < '$END';"
docker logs --since "$T" --until "$END" deploy-governance-1 2>&1 | grep -c '"statusCode":5'
```

### 7.2 仓库

- 本报告：`docs/ops/b-1-24h-acceptance-20261211.md`
- 窗口执行证据（§11.3 引用本报告）：[b-1-deployment-evidence-20261210b.md](b-1-deployment-evidence-20261210b.md)
- AC7-08/09（B-1 侧）签认与 AC8 生产回滚计划：[b-1-ac7-ac8-signoff-20261211.md](b-1-ac7-ac8-signoff-20261211.md)
- 部署包：[b-1-deploy-package.md](b-1-deploy-package.md)
- 节点侧一页卡：[b-1-node-side-ops-card.md](b-1-node-side-ops-card.md)

---

## 8. 签署（留空，不代签）

```
B-1 24h 观测（T_switch=2026-12-10T07:31:33Z → 2026-12-11T07:31:33Z）
技术结论：PASS（O1–O8 全达标）
C 类：N/A（不得写成 PASS）
AC7-08/09（B-1 侧）：CONDITIONAL（QA+SEC 代理复核；见 b-1-ac7-ac8-signoff-20261211.md；剩余生产负向 NOT RUN）
AC8：计划 PREPARED；生产回滚演练 NOT RUN
生产准入：NOT ADMITTED

Ops（汇总/复算）：刘国良（00002018）  签名：__________________  时间：____________（CST）
QA（独立复算/签核）：________________  签名：__________________  时间：____________（CST）
SEC（书面结论）：____________________  签名：__________________  时间：____________（CST）
Human（最终业务验收）：______________  签名：__________________  时间：____________（CST）
```

---

## 9. 后续状态（2026-12-11）：AC7 签认与 AC8 计划

本报告归档后，QA+SEC 代理复核（只读/文档）出具了 [AC7-08/09（B-1 侧）签认与 AC8 生产回滚计划](b-1-ac7-ac8-signoff-20261211.md)。状态更新如下，**不改变本报告任何技术数值与边界**：

| 项 | 本报告归档时 | 2026-12-11 更新 |
|---|---|---|
| AC7-08/09（B-1 侧） | 待 QA/SEC 正式签 | **`CONDITIONAL`（代理）**：B-1 路由生产负向 4/4 + 边界回归 2/2 符合；C1 运行时身份负向仅 LAB 14/14、生产 `NOT RUN`；AC7-09 在 B-1 路由 `N/A`（≠ PASS） |
| AC8 | 未演练（NOT RUN） | **计划 `PREPARED`**（R1–R4：触发/耗时目标/验证/证据/责任人）；**生产演练仍 `NOT RUN`** |
| QA/SEC 具名签署 | 待签（E-6） | **仍待签**（E-6 不适用准入）；代理结论不替代 |
| C 类（请求质量） | N/A | **仍 `N/A`（≠ PASS）** |
| 生产准入 | `NOT ADMITTED` | **仍 `NOT ADMITTED`** |

> 24h 的 O1–O8 / H01–H23 / `PERMIT=5,762`（封版 5,777）数值不变；AC7/AC8 的判定边界以 [签认文档](b-1-ac7-ac8-signoff-20261211.md) 为准。
