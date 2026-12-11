# FLT 三张卡独立复验报告（2026-11-13）

- 复验方：QA 模块（独立复验，只读）
- 仓库：`E:\work\deepseek harness`
- 机器：DESKTOP-FM5A8SQ
- 分支：`feat/eaagp001-ontology-skill`
- HEAD：`d036658ece15ed2d89fda11900c4d40ba1b9a189`（短哈希 `d036658`）
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（PATH 已将该目录置于最前）
- 复验时间：2026-11-13 15:50–15:56（Asia/Shanghai，UTC+8）
- 规则：全程只读，未修改被验代码，未 commit / push / checkout / stash / reset，未改分支。本报告为新建文件。
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-flt-three-cards-20261113/`

## 0. 结论总表

| 卡 | 标识与任务单 | 结论 |
|---|---|---|
| 卡 1 | FLT→AUTO `tool_state` 自动接线（`.tasks/review/project-plan-2026-11-13.md` L44 M3 非阻断修复、L85 本周 FLT 任务） | **PASS** |
| 卡 2 | 企业 CA mTLS 接入说明（D-15 / M4 文档卡；交付物 `pd-flt/enterprise-ca-mtls-onboarding.md`） | **PASS** |
| 卡 3 | TC-D3-FLT-01 `dsh.resource.*` 与 FLT 实现对账（`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md` L162–166；交付物 `pd-flt/dsh-resource-actions-ledger.md`） | **PASS** |

三张卡均不因下列已知未完项直接判 FAIL（Manager 口径，本轮独立核对后维持）：

1. **待 AUTO 改断言**：`governance/test/automation-dispatch.test.mjs` L434–452「G2：乱序事件（新调用只有 FINISHED）不把 INVOKED 改回可重试」仍失败。根因是 FLT 在已有事件且推导为 `NOT_INVOKED` 时不再把该状态传给 AUTO（`flt-tool-events.ts` L43–47、L110），因此不会产生 `REJECTED_REGRESSION` 且 `to === 'NOT_INVOKED'` 的审计。AUTO **尚未**改断言。本轮单独复跑该文件 **23/24**，失败即此一项。不计入 FLT FAIL。
2. **D-15 实环境 mTLS 未跑**：接入说明已落盘并写明不得用测试 CA 代替；本轮 QA 也未在企业 CA 实环境取证。作为未完项记录，不因此判卡 2 或 FLT FAIL。
3. **卡 3 只是对账**：账目确认 `dsh.resource.register/attest/heartbeat` 与 `DSHResource` 实体均未实现，本卡无业务代码。按对账卡验收（对账表落盘、缺口转卡），不因「尚未实现」判失败。

---

## 1. 复验范围与对象

对照备份 `.bak-20261113-flt` 只评 FLT 增量：

| 对象 | 状态 |
|---|---|
| `governance/src/flt-tool-events.ts`（备份 `flt-tool-events.ts.bak-20261113-flt`） | 已对照 diff |
| 新迁移 `governance/db/migration-v31-flt-tool-state-sync-failed.sql` | 未跟踪新文件 |
| `governance/db/migrations.mjs` 末尾追加的一行 | 对照 `migrations.mjs.bak-20261113-flt`，仅追加 `'migration-v31-flt-tool-state-sync-failed.sql'`（现 L33） |
| 新测试 `governance/test/flt-auto-toolstate.test.mjs` | 独立复跑，不采信 FLT 自称 8/8 |
| `.tasks/review/EAAGP-004-v2/pd-flt/enterprise-ca-mtls-onboarding.md` | 文档核对 |
| `.tasks/review/EAAGP-004-v2/pd-flt/dsh-resource-actions-ledger.md` | 文档核对 |

未把 AUTO/MKT/SEC/RUN 等工作区改动算进这三张卡。未改 `flt-tool-events.ts` 以外模块的被验代码。

---

## 2. 独立复跑命令与结果

工作目录均为 `governance`。命令前 PATH 已前置 `C:\Program Files\nodejs`。

### 2.1 FLT 新测试（必须独立复跑）

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/flt-auto-toolstate.test.mjs
```

- 时间：2026-11-13 15:51:06–15:51:28（Asia/Shanghai）
- 退出码：**0**
- 结果：**8/8 通过**（fail 0），耗时 21.2s
- 日志：`evidence-flt-three-cards-20261113/flt-auto-toolstate-isolated.log`

覆盖点（测试定义 file:line）：

| 用例 | 位置 |
|---|---|
| STARTED+FINISHED → 派发 `tool_state` 置为 `INVOKED` | `flt-auto-toolstate.test.mjs` L166–187 |
| `INVOKED` 之后重试 409 `DISPATCH_TOOL_INVOKED` | L189–205 |
| 重复 `eventId` 幂等，不标失败 | L207–226 |
| 乱序后再到 UNKNOWN：AUTO 返回 `TOOL_STATE_REGRESSION`，FLT 不标失败，派发保持 `INVOKED` | L228–251 |
| 乱序推导为 `NOT_INVOKED` 时不把该状态传给 AUTO，派发保持 `INVOKED` | L253–275 |
| 同步抛异常时写 `tool_state_sync_failed_at` / `tool_state_sync_error`，上报仍 200 | L277–303 |
| 找不到派发记录时事件仍接受，不标失败 | L305–315 |
| 派发已是终态时事件仍接受，已 `INVOKED` 不再变化、不标失败 | L317–339 |

验收口径「新增测试覆盖 INVOKED 后不可重试」已由 L189–205 覆盖，且复跑通过。

### 2.2 tsc --noEmit

```powershell
& 'C:\Program Files\nodejs\node.exe' .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```

- 时间：2026-11-13 15:51:35–15:51:36（Asia/Shanghai）
- 退出码：**0**
- 结果：**0 error**
- 日志：`evidence-flt-three-cards-20261113/tsc-noemit.log`

### 2.3 相关回归（tool_state / flt-tool-events）

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/flt-tool-cancel.test.mjs
```

- 时间：2026-11-13 15:52:11–15:52:54（Asia/Shanghai）
- 退出码：**0**
- 结果：**5/5 通过**
- 日志：`evidence-flt-three-cards-20261113/flt-tool-cancel.log`

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/automation-dispatch.test.mjs
```

- 时间：2026-11-13 15:54:07–15:56:36（Asia/Shanghai）
- 退出码：**1**
- 结果：**24 项中 23 通过、1 失败**
- 失败项：`G2：乱序事件（新调用只有 FINISHED）不把 INVOKED 改回可重试`（`automation-dispatch.test.mjs` L434），断言信息「回退被拒须写审计」（L452）
- 同组其余 G2（L400 返回值契约 + 审计、L425 并发不回退）通过
- 日志：`evidence-flt-three-cards-20261113/automation-dispatch-g2check.log`
- 口径：标 **「待 AUTO 改断言」**，不判 FLT FAIL。AUTO 尚未提交对该断言的修改。

### 2.4 全量 `test/*.test.mjs`

本轮 **未跑** 全量。复验过程中曾检测到其他进程正在执行 `test/run-tenant-termination.test.mjs`；按要求避免并行打挂嵌入式 Postgres。相关回归已覆盖 FLT 新测试、`flt-tool-cancel` 与 `automation-dispatch`。其他模块未提交改动（SEC / MKT / RUN 等）即使将来出现在全量结果中，也不计入这三张卡。

---

## 3. 卡 1：FLT→AUTO tool_state 自动接线 — **PASS**

### 3.1 任务单与完成标准

来源：`project-plan-2026-11-13.md` L85「FLT→AUTO tool_state 自动接线（工具事件把派发记录置为 INVOKED）」；完成标准「新增测试覆盖 INVOKED 后不可重试」。同文件 L44 将其列入 M3 非阻断修复。此前 QA 终验残留见 `acceptance-2026-11-13.md`（派发表需 INVOKED，无自动调用）。

### 3.2 对照备份的关键行为（file:line 均为当前工作树）

相对 `flt-tool-events.ts.bak-20261113-flt` 的实质变化：

1. **已有事件时不再把回退中的 `NOT_INVOKED` 传给 AUTO**  
   - `shouldSyncDerivedState`：`governance/src/flt-tool-events.ts` L43–47  
   - 当 `state === 'NOT_INVOKED' && state.lastEvent` 时返回 `false`  
   - `deriveToolState` 在最新 call 无 STARTED 时仍推导为 `NOT_INVOKED` 且带 `lastEvent`（L38）  
   - 上报路径仅在 `shouldSyncDerivedState(state)` 为真时调用同步（L110）  
   - 与测试 L253–275 一致，且该用例复跑通过。

2. **`TOOL_STATE_REGRESSION` 视为预期结果，不把事件标为同步失败**  
   - L112–118：若 `result.applied === false && result.reason === 'TOOL_STATE_REGRESSION'`，只打 info 日志，不调用 `markToolStateSyncFailed`  
   - 测试 L228–251 复跑通过。

3. **同步抛异常时落库失败标记，不影响事件上报成功**  
   - 新迁移给 `flt_resource_tool_event` 增加 `tool_state_sync_failed_at`、`tool_state_sync_error`（`migration-v31-flt-tool-state-sync-failed.sql`）  
   - `markToolStateSyncFailed`：`flt-tool-events.ts` L50–61，在 catch 中调用（L120）  
   - 测试 L277–303 复跑通过。

4. **租户只取已认证实例的 `tenant_id`，不再用请求体中的 tenant**  
   - L78、L85、L112：`instanceTenantId = instance.tenant_id`，传入 `syncToolState`  
   - 备份中曾传 `b.tenantId`。

5. **同步实现可在测试中注入**（`registerFltToolEvents` 的 `options.syncToolStateForTaskRun`，L64–69），用于失败路径测试。主进程 `index.ts` L137 仍按默认实现注册。

### 3.3 结论

行为与测试、迁移一致；tsc 0；FLT 新测试 8/8；相关 `flt-tool-cancel` 5/5 无回归。AUTO G2 审计断言失败按已知未完项 1 另计。卡 1 **PASS**。

---

## 4. 卡 2：企业 CA mTLS 接入说明（D-15 / M4）— **PASS**

### 4.1 任务单与完成标准

- 决策：`decision-log-2026-11-13.md` L186 **D-15**（CONFIRMED）：90 天只读试点启动前，企业 CA mTLS 必须完成实环境测试，不能只凭代码级验收。主责 GW、FLT + SEC。
- 本周任务：`project-plan-2026-11-13.md` L85「写企业 CA 接入说明……说明文档落盘」；L45 / L109 将实环境测试归入 M4，启动门槛另计。
- 本卡交付的是**接入说明与实测方案**，不是宣称 D-15 已在实环境通过。

### 4.2 文档与实现对照（抽查，与代码一致）

交付物：`.tasks/review/EAAGP-004-v2/pd-flt/enterprise-ca-mtls-onboarding.md`（未跟踪新文件）。文档把自己定位为工作区草稿，并明确：

- 现网信任锚是单文件 `MTLS_CA_FILE`，不是 `sec_trust_anchor` 表。`governance/src/tls.ts` L8、L13：存在该文件时 `requestCert: true`，且 **`rejectUnauthorized: false`**。文档 §2.2 对此有专门说明，与代码一致，未把 TLS 层直接拒绝写成现状。
- 身份映射：`index.ts` 中 `SERVICE_PRINCIPALS`（约 L72–75）与 `node.certificate_fingerprint` + `enrollment_status='enrolled'`（约 L82）。文档写 L65–86，区间仍覆盖这些行。
- `mtls-live-check.mjs` L2 声明「This is not an enterprise CA…」，报告字段 L33 `enterpriseCaVerified: false`。文档引用准确，并写明不能代替 D-15。
- 明确不把 `dsh.resource.*`、CRL/OCSP、证书 SAN tenant、Ed25519 节点挑战、`ENROLLMENT_CA`/`NODE_IDENTITY`（契约 PLANNED）写成已实现。仓库内 Ed25519 用于 PackageRelease 验签（`governance/src/release-signing.ts` 等），不是节点身份挑战，与文档一致。
- `node-agent/README.md` L152「生产 mTLS 的真实 CA、握手和证书轮换仍未验收」，文档有引用。
- §8 给出 TC-CA-01～07 实测方案，并通过标准写明：必测项须在**企业 CA 实环境**取得 E2 证据；未实现的吊销/CA 不可达等必须标 NOT RUN，由 Human 决定是否豁免。

### 4.3 未完项（不因此 FAIL）

**D-15 实环境 mTLS 未跑。** 本轮 QA 未执行企业 CA 实测，也未把 `npm run test:mtls` / `mtls-live-check.mjs` 当作 D-15 通过。文档自身已将此列为缺口与风险登记对象。卡 2 按「说明文档落盘、口径与代码一致、未把未跑写成已通过」验收，结论 **PASS**。D-15 试点启动门槛仍为 NOT RUN。

---

## 5. 卡 3：TC-D3-FLT-01 对账 — **PASS**

### 5.1 任务单与完成标准

`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md` L162–166：

- 内容：核对 `dsh.resource.register/attest/heartbeat` 与 DSHResource、心跳 v2、mTLS 证明；企业 CA 前置（D-15）引用 M4 不重复。
- 完成标准：**对账表落盘，缺口转卡**。估算 0.3 人日。依据 ADR-0008、T4-FLT、TC-FLT-02。
- T4-FLT 任务单（`.tasks/approved/T4-FLT/task-order.md`）清单均未勾选；AC-1/AC-2/AC-3 要求 E2 证据。本卡是对账，不是去实现这些 AC。

### 5.2 交付物与抽查

交付物：`.tasks/review/EAAGP-004-v2/pd-flt/dsh-resource-actions-ledger.md`。范围写明「对账，不改代码」。本轮在治理面源码与 `governance/db` 中抽查，与账目一致：

| 账目主张 | 复验证据 |
|---|---|
| 三条 `dsh.resource.*` 已在注册表、权限矩阵标「无路由」 | `action-registry.json` L156–158；`permission-matrix.md` L178–180 |
| 治理面无对应路由、无 `DSHResource` / `flt_dsh_resource` 表 | `governance/src` 无 `register/attest/heartbeat` 资源路由；`governance/db` 无 `dsh_resource` / `flt_dsh_resource` 建表 |
| 邻近能力：`POST /api/v1/nodes`、节点心跳只更新 `last_seen`、实例心跳更新 observed/status/`accept_new_tasks`/`last_heartbeat` | `fleet-v1.ts` L107、L146–148、L154、L193–198 |
| `/api/v1/market/dsh/tool-events` 已挂载，鉴权不是 DSHResource attestation | `index.ts` L41、L137；`flt-tool-events.ts` 使用 `authorizeInstance` |
| `listing-api` 未接入主进程 | `index.ts` 未见 `listing-api` / `registerMarketListing` 一类引入 |
| 未提交的 SEC 吊销：`POST /api/v1/market/dsh/resources/:resourceId/revoke` | 工作区存在 `sec-resource-revocation.ts`（约 L356）且 `index.ts` L45 已引用，但仍为未跟踪改动；并不更新不存在的 DSHResource |
| TC-FLT-02 服务身份已实现，不等于 `dsh.resource.attest` | `index.ts` `SERVICE_PRINCIPALS`；`flt-tool-cancel` 本轮 5/5 |
| D-15 只引用接入说明，不在本表展开 | 文档 L8、L52，符合审计「引用 M4 不重复」 |

缺口转卡见该文档 §4（DSHResource + R-01～R-03、市场门禁接到 `/api/v1/market/dsh/*`、与 SEC 对齐 `NODE_IDENTITY` / R-05，D-15 另走接入说明）。T4-FLT AC-1/AC-2/AC-3 在账上均为缺口，与任务单未勾选一致。

账中提及「`sec-resource-revocation.test.mjs` 7 条失败」属 SEC 工作区快照，本卡未改、本轮也未把该文件计入 FLT。不作为本卡缺陷。

### 5.3 结论

对账表已落盘，缺口已转出建议卡，抽查与实现一致，本卡无业务代码。「尚未实现 `dsh.resource.*`」是对账结论而非本卡失败原因。卡 3 **PASS**。

---

## 6. v31 迁移并存与编号（备注，不因此判 FAIL）

仓库里「`migration-v31-*.sql`」是历史文件名前缀惯例，由 `governance/db/migrations.mjs` 的数组**按顺序逐个应用**，不是互斥的单一版本号。数组中早已有多份 `migration-v31-*.sql`（如 `resource-tool-events`、`automation-dispatch`、`sec-resource-revocation` 等）。

今日与本复验相关的三份新文件：

| 文件 | 归属 | 是否写入 `migrations.mjs` |
|---|---|---|
| `migration-v31-automation-dispatch-tenant-key.sql` | AUTO | 是，L32。FLT 备份 `migrations.mjs.bak-20261113-flt` 中已存在，**不算 FLT 增量** |
| `migration-v31-flt-tool-state-sync-failed.sql` | FLT | 是，L33。对照 FLT 备份，**仅追加这一行** |
| `migration-v31-market-listing.sql` | MKT | **否**。按 T4-MKT S1「故意未接线」，不计入 FLT |

三者文件名后缀不同，不互相覆盖。FLT 隔离测试按 `migrations` 全量已注册列表应用（含 AUTO tenant-key + FLT sync-failed，不含未注册的 MKT listing），**8/8 通过**，说明在当前已注册集合下 FLT 新列可以加上。

提交拆分时需保持 FLT 该行的顺序与依赖（需先有 `flt_resource_tool_event` 表，来自既有 `migration-v31-resource-tool-events.sql`），且不要把 MKT 未接线文件误纳入本批。编号「都叫 v31」是前缀习惯，不是冲突失败项。

---

## 7. 已知未完项（再次汇总）

1. **待 AUTO 改断言**：`automation-dispatch.test.mjs` L434–452 G2 审计断言，本轮 23/24，失败一项。等 AUTO 声称改完后再将该条计入结论。
2. **D-15 实环境 mTLS 未跑**：文档已说明；试点启动前仍须企业 CA E2 证据。
3. **卡 3 对账结论**：`dsh.resource.*` 与 `DSHResource` 尚未实现，已转建议卡，本卡无业务代码。

---

## 8. 合规声明

- 只新建本报告与 `evidence-flt-three-cards-20261113/` 下的日志，未覆盖已有结论文件。
- 未对被验代码做任何修改，未执行 git commit / push / checkout / stash / reset，分支仍为 `feat/eaagp001-ontology-skill`，HEAD 仍为 `d036658ece15ed2d89fda11900c4d40ba1b9a189`。
