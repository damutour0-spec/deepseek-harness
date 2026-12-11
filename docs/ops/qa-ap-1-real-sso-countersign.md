# QA 复核签署：AP-1 真人 SSO 证据修正（D-1 / D-2 / D-4）

- 签署对象：AP-1 真人 SSO 证据包（[`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)）及本轮 D-1/D-2/D-4 修正
- 基线：HEAD `cea41e7`（SEC+QA 复核，`sec-qa-ap-1-real-sso-review.md`）；本次修正提交即**本文件所在提交**（`git log -1 -- docs/ops/qa-ap-1-real-sso-countersign.md`）
- 签署类型：**QA 复核签署（文档/证据层）**
- 独立性：**单 Agent 自查签署，非独立第二人**；原因见 §1
- 时间：2026-12-03（Asia/Shanghai）
- 边界：仅核对/修正文档与证据文件；**未部署、未改生产、未重跑探针、未执行 AP-2/C1、未做 `npm test`**；本签署不构成生产准入

---

## 0. 结论

**SIGNED FOR CLOSURE（单 Agent 复核签署）。**

| 项 | 结论 |
|---|---|
| D-1 `authorization_decisions` 计数 | **CLOSED** — 已改为“归档轮次 7 + 同一 SSO 窗口 `01:41` 轮 7 = **14 条 human DENY**；另有节点 `mkt.session.read` 后台 DENY；B 夹具 **32 条**”；删除“唯一新增 7 条” |
| D-2 `env-healthz.txt` 归档说明 | **CLOSED** — 已如实标注归档文件仅含 `AUTH_DISABLED=false` / image digest / `healthz=200`，不含 `MARKET_*`、`RUNTIME_IDENTITY_MODE`；“5 项 UNSET”归因为 SEC/QA 实时只读 `printenv`；未伪造/补写服务器文件 |
| D-4 页面截图 | **CLOSED** — 用户附件（sha256 `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2`，219,381 B，1920×970）已入库，README 记录时间/身份/6 行 requestId；明确仅作 Browser 交互佐证 |
| G-F1 | **`CLOSED (real SSO verified)`** — A 真人 `00001509` 五写 5/5 `403`；业务表零写入 |
| G-F2 | **`CLOSED (A verified 403+code; B verified details)`** — A 只验证 403+code；details 由同镜像 B 夹具验证，**不是 A 的断言** |
| 生产准入 | **NOT ADMITTED（不变）** — 本轮只改证据/关闭记录 |
| 第二人独立签字 | **PENDING（NOT RUN）** — 见 §1、§4 |

> 一句话：D-1/D-2/D-4 已按 SEC/QA 复核建议修正，G-F1/G-F2 的关闭措辞严格限定在 A 实际验证范围；本文件是可复核的单 Agent 自查签署，**不冒充**独立第二人，也不改变生产准入。

---

## 1. 签署独立性与职责边界（必须披露）

1. AP-1 原始证据由执行 Agent 形成（`f5dc1b5`）；SEC+QA 只读复核由另一轮复核形成（`cea41e7`，一名 Agent 合并 SEC+QA）。
2. 本轮由执行 Agent 按复核建议修正 D-1/D-2/D-4 并作“关闭前自查”。**修正者与签署者是同一 Agent**，因此：
   - 本文件是**自查/复核签署（single-agent countersign）**，不是独立第二人签署；
   - 若治理要求 QA、SEC 两名**相互独立**的签字人，本文件**不能**替代，第二人签字仍 **PENDING**；
   - 独立事实基础仍以 [`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md) 的只读复核为准；本文件只核验“修正是否落地、措辞是否严格”。
3. 本次**未连接生产、未重新查询 DB、未重跑探针**；凡涉及生产事实的数字（14 / 32 / 节点背景行 / 5 项 UNSET）均引用复核报告的实测结果，不由本轮重新证明。本轮新增的独立验证只有：截图字节/hash/尺寸、6 行 requestId 与文档一致性、文档全文一致性。

---

## 2. 修正核验

### 2.1 D-1：`authorization_decisions` 计数

| 范围 | 修正后表述 | 来源 |
|---|---:|---|
| 归档轮次（`01:43:09` `/auth/me` + `01:43:10` 六探针） | 7 | 复核 §3.3/§3.5 |
| 同一 SSO 窗口 `01:41` 轮（`/auth/me` + 六探针） | 7 | 复核 §3.5、§8.3 |
| **同一 SSO 窗口 human DENY 合计** | **14** | 复核 §3.5（明确“7 条对归档轮次成立，但‘唯一新增’不成立”） |
| 节点 `mkt.session.read` 周期背景 DENY | 持续背景行（约 15 s 1 条） | 复核 §3.5 |
| 2026-12-02 B 夹具（`00002018`） | **32**（多轮含读路径；单轮 6 条） | 复核 §3.5、§8.2 |

落地位置：`ap-1-real-sso-evidence.md` §1“审计写入”、§4.3、§8.3、§10.2；`ap-1-deployment-evidence.md` §6.6；`post-p1-open-items.md` §4.3“证据”行。

核验结果：

- 已删除“唯一新增 7 条 / +7 条为唯一新增”式表述；保留的“归档轮次 +7”明确限定为归档轮次（同窗口合计另列 14 条）。`6+1` 表述在 AP-1 证据/未完成项中已不存在（仅复核报告历史引用保留）。
- “业务表零写入”与“shadow 决策审计多行”已分开表述，未再把审计行写成业务写入，也未把 14 条写成 7 条。

### 2.2 D-2：`env-healthz.txt` 归档说明

事实（复核 §2 注、§4 D-2）：

- `env-healthz.txt` = **155 B**，sha256 `1d87d633fb66e3c0ca2894d3851f269aaa6d3bce1bf93b6bd7def2b755431668`；
- 内容仅三节：`AUTH_DISABLED=false`、镜像 digest `sha256:48684e185c05…`、`healthz=200`；
- **不含** `MARKET_*`，**不含** `RUNTIME_IDENTITY_MODE`；
- “`MARKET_*` / `RUNTIME_IDENTITY_MODE` 等 5 项 gate/env 均 UNSET”是复核时对容器**实时只读 `printenv`** 的结论。

落地位置：`ap-1-real-sso-evidence.md` §8.1 已拆分为“归档文件内容”与“实时核对结论”两段，并明确“未伪造、未补写、未改动服务器归档文件”。

核验结果：文档不再声称归档文件自证 `MARKET_*`/RIT；事实结论（UNSET）保留但归因正确。**未在服务器证据目录新增/修改任何文件**。

### 2.3 D-4：探针页面截图归档

| 项 | 实测 |
|---|---|
| 原附件路径 | `C:\Users\刘国良\.dsh\attachments\v1\objects\fa\fa6c…ed2`（DSH attachment store 对象） |
| 原附件 sha256 | `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2`（`Get-FileHash` 复算一致） |
| 入库文件 | `docs/ops/evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png` |
| 入库后 sha256 | 同上（逐字节一致） |
| 大小 / 尺寸 | 219,381 B / 1920×970 |
| 页面时间 | `2026-12-03T01:43:12.673Z`（本地 09:43:12） |
| 页面身份 | `sub=00001509`；`roles=admin,mkt-listing-reviewer`；`tenants=tenant-a` |
| 6 行 requestId | 与 `ap-1-real-sso-evidence.md` §3/§5.1 **逐字一致**（见同目录 README） |
| 页面判定 | 6/6 `403` + `FEATURE_DISABLED`，均 `PASS`；`note=no token/cookie recorded; body={} ; no Idempotency-Key` |

落地位置：截图文件、`docs/ops/evidence/ap1-real-sso/README.md`、`ap-1-real-sso-evidence.md` §2/§8.2/§10.2。

核验结果：

- 截图 sha256 与用户给定值一致；复制前后均为 219,381 B；
- README 的 6 个 requestId 与证据文档表格逐字一致；
- 文档明确“**仅作 Browser 交互/页面报告佐证**”；服务端日志、`authorization_decisions`、只读 DB 为权威证据；未把截图写成服务端独立断言。

> 路径说明：任务书写 `docs/evidence/ap-1-real-sso/`，仓库既有规范与全部引用为 `docs/ops/evidence/ap1-real-sso/`。本轮落在**既有规范目录**，并在 `ap-1-real-sso-evidence.md` §8.2 与 `docs/ops/README.md` 建立引用，避免出现两套证据目录；如治理方坚持另一路径，可整体移动并同步引用，不影响本签署的事实结论。

### 2.4 附带的 D-3 / D-5 / D-6 处置

| ID | 处置 | 状态 |
|---|---|---|
| D-3 | G-F2 关闭措辞明确“A 验证 403+code；B 验证 details”，不写“A 已断言 details” | **按建议①关闭** |
| D-5 | `/auth/me` 的 decision id 补为 `dec_1ec3ff4d-c58a-42d5-b4af-a2fdcc1b6290`；B 计数改为 32 条 | **CLOSED** |
| D-6 | 491 B/sha 的删除后实测未落服务器文件，保留为 P3 证据自证性说明；未伪造补录 | **保留（P3）** |

### 2.5 关闭措辞落地位置

| 文档 | G-F1 | G-F2 |
|---|---|---|
| `ap-1-real-sso-evidence.md` | 状态行 + §10.3 | 状态行 + §10.3（严格限定） |
| `post-p1-open-items.md` | 总览 + §4.3 | 总览 + §4.4 |
| `g-f1-grant-gate-default-failclosed.md` | 状态行 + §8 | — |
| `g-f2-application-submit-grant-gate.md` | — | 状态行 + §7 |
| `docs/ops/README.md` | 索引行 | 索引行 |
| `four-eye-real-acceptance-evidence.md` | §9/§10 历史 finding 标注关闭 | §10 同步 |
| `four-eye-real-acceptance-card.md` | 卡状态/关窗注记标注 2026-12-03 关闭 | 同左 |

---

## 3. 关闭条件对照（SEC 原文）

### 3.1 G-F1（`sec-g-f1-review.md` §10，7 条）

| # | 条件 | 证据 | 判定 |
|---|---|---|---|
| 1 | 授权与基线；部署不改 env | AP-1 证据：`.env.prod` `044eb636…`/46 行未变、compose 未变 | PASS |
| 2 | 构建可追溯、镜像内 `isMarketGrantEnabled` fail-closed | 镜像 `sha256:48684e18…`；`dist` 门序复核（复核 §3.2） | PASS |
| 3 | 探针主体为已认证真人 | `00001509` `/auth/me` 200；7 个 requestId 决策均 human/tenant-a | PASS |
| 4 | 关窗态五写 403 + 读路径不被写门拦截 | 五写 5/5 `403`；读路径由 B 夹具覆盖（GET grants 200 / 不存在 404 `GRANT_NOT_FOUND`，`ap-1-deployment-evidence.md` §6.4）；A 只断言五写 403 | PASS（读路径非 A 断言） |
| 5 | 受控开窗回归 | **NOT RUN**（需另授权；本轮不执行） | NOT RUN（不阻塞关闭，按 SEC 原文属另授权） |
| 6 | G-F2 处置 | G-F2 已复评/部署/关闭（附 details 归因） | PASS |
| 7 | 证据归档 + 同步状态 | `ap-1-real-sso-evidence.md`、`sec-qa…`、本文件、`post-p1-open-items.md`、四眼 §10 | PASS |

### 3.2 G-F2（`sec-g-f2-review.md` §9，9 条）

| # | 条件 | 证据 | 判定 |
|---|---|---|---|
| 1 | 部署可追溯 | `92f05d7` / `sha256:48684e18…`；`application.js` gate 文案与 `grant.js` fail-closed（复核 §3.2） | PASS |
| 2 | 配置未变 | `.env.prod` sha/46 行、compose、容器 `MARKET_*` UNSET（复核 §2/§3.6） | PASS |
| 3 | 探针主体 | A 真人 `00001509`；B 为受控 TEST FIXTURE | PASS |
| 4 | G-F2 关窗探针 403 + details | A：`403` + `code=FEATURE_DISABLED`（requestId `e3c10e21…`）；details（gate/operation）由 B 夹具同镜像验证 | **PASS（附限定）**：A 未断言 details；按复核建议①关闭 |
| 5 | G-F1 五写 403 | A 5/5 `403` | PASS |
| 6 | 无写入证据 | 4 张业务表计数不变、探针 ID 0、outbox/audit 探针 ID 0（复核 §3.4） | PASS |
| 7 | 读路径不被写 gate 拦截 | B 夹具 GET grants 200 / 不存在 404（`ap-1-deployment-evidence.md` §6.4）；A 未单独跑读路径 | PASS（非 A 断言） |
| 8 | 证据归档 + SEC/QA 复核 | 文档、服务器证据、复核报告、本签署 | PASS（第二人签字见 §4） |
| 9 | 范围声明 | 文档明确“Grant 写口冻结”只覆盖创建/提交/激活；withdraw/订阅回填边界记录 | PASS |

> 结论：G-F1 满足关闭条件；G-F2 在“details 归因 B 夹具”的严格限定下满足关闭条件。若组织把“real SSO verified”定义为“A 单次运行满足 runbook §7.1 全部判据”，则 G-F2 应退回 OPEN 并补一次 details 断言；本轮采用复核报告 §5.2 的“附限定关闭”方案。

---

## 4. 残余 / NOT RUN

1. **第二人独立签字 PENDING**：本文件是单 Agent 自查签署；SEC+QA 双签若为治理要求，仍缺独立第二人。
2. **未重跑探针/未查询生产**：本轮未发送任何写请求、未连 DB；14/32/节点背景行/5 项 UNSET 均引用复核报告实测。
3. **D-6 保留**：491 B/sha 的删除后实测仍未落服务器证据文件（P3 证据自证性），不影响删除结论。
4. **未做全量回归**：未跑 `npm test`；G-F1/G-F2 的代码测试证据沿用既有修复卡/复评。
5. **生产准入 NOT ADMITTED**：G-F1/G-F2 关闭只表示关窗态写口被真实主体验证为 403 且零业务写入，不代表 AP-2、C1 enforce、四眼或 Go-Live 获批。

---

## 5. 签署

| 项 | 内容 |
|---|---|
| 签署角色 | 执行 Agent（QA 复核签署） |
| 签署性质 | **单 Agent 自查复核签署（single-agent countersign）**；非独立第二人 |
| 结论 | D-1/D-2/D-4 **CLOSED**；G-F1/G-F2 关闭措辞**严格通过**；双签 **PENDING** |
| 日期 | 2026-12-03（Asia/Shanghai） |
| 复核依据 | `sec-qa-ap-1-real-sso-review.md`（`cea41e7`）+ 本轮文档/证据核验 |

---

## 6. 证据指纹与复现

```powershell
# 截图 hash / 大小
Get-FileHash -Algorithm SHA256 `
  'docs/ops/evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png'
# FA6C2178...A85ED2；219381 B；1920x970

# 计数与关闭措辞
Select-String -Path docs/ops/ap-1-real-sso-evidence.md `
  -Pattern '14 条 human DENY','32','CLOSED \(real SSO verified\)','A verified 403\+code'
```

| 文件 | 说明 |
|---|---|
| `docs/ops/ap-1-real-sso-evidence.md` | AP-1 证据（D-1/D-2/D-4 修正 + §10 关闭记录） |
| `docs/ops/evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png` | 页面截图（sha256 `fa6c2178…`） |
| `docs/ops/evidence/ap1-real-sso/README.md` | 截图归档说明（时间/身份/6 行 requestId/证据边界） |
| `docs/ops/sec-qa-ap-1-real-sso-review.md` | 独立只读复核（CONDITIONAL PASS） |
| `docs/ops/post-p1-open-items.md` | G-F1/G-F2 状态与未完成项 |
| `docs/ops/g-f1-grant-gate-default-failclosed.md` / `g-f2-application-submit-grant-gate.md` | 修复卡关闭记录 |
| `docs/ops/README.md` | Ops 索引登记 |

---

## 7. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：按 SEC/QA 复核修正 D-1/D-2/D-4 后作 QA 复核签署；G-F1/G-F2 → CLOSED（严格措辞）；声明单 Agent 非独立第二人；生产准入不变 |
