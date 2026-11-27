# P1 保留测试资产登记（Retained Test Assets Registry）

- 目的：登记 P1 测试期间**有意保留**的 Grant / Listing / Session / Assignment / 审批记录，明确处置证据、保留期限与清理责任人，避免测试状态被误认为生产授权。
- 状态：所有保留资产均**不参与生产准入**；`ACTIVE Grant=0`、`PUBLISHED Listing=0`、`policy=0`。
- 保留期限：**至 2026-12-31**（或 Human 另行指定）；到期由 Manager 复核处置。
- 清理责任人：Manager（lead）；生产数据变更需 Human 确认；审批/审计记录不硬删。

## 1. Listing（全部 UNLISTED，保留历史）
| Listing | 状态 | unlist_reason | 审批 | 处置证据 |
|---|---|---|---|---|
| `lst_3e73aa65652b469e` | UNLISTED | TEST_FIXTURE_APPROVAL | `apr.mwyex4t1…`（STALE） | 4 条 `market.listing.unlisted` 审计（backfilled） |
| `lst_8a21f8800cab432b` | UNLISTED | TEST_FIXTURE_APPROVAL | `apr.mwyf5jta…`（STALE） | 同上 |
| `lst_a10ebe2026544280` | UNLISTED | TEST_FIXTURE_APPROVAL | `apr.mwyival6…`（STALE） | 同上 |
| `lst_c6bd87bddb524396` | UNLISTED | TEST_FIXTURE_APPROVAL | `apr.mwyrevdp…`（00001509，API 代签） | 同上 |

## 2. Grant（全部非 ACTIVE，保留历史）
| Grant | 状态 | 原因 | 说明 |
|---|---|---|---|
| `grant.e3.001` / `grant.e3.7.001` / `grant.p07.e2e1` | REVOKED | ORPHANED_LISTING | 历史夹具，Listing 不存在 |
| `agr.mwyf5p77c73664ee1514` | REVOKED | TEST_FIXTURE_APPROVAL | 测试审批残留 |
| `agr.mwyiqq5k44dd012c8cc5` | REVOKED | TEST_FIXTURE_APPROVAL | 同上 |
| `agr.mwyivwzj1a629ea27e85` | REVOKED | TEST_FIXTURE_APPROVAL | 同上 |
| `agr.mwyrka9e79894f2ba37c` | REVOKED | （负向测试） | dataScope 收窄用例 |
| `agr.mwyrfxpv0d2614928b8b` | REVOKED | TEST_FIXTURE_APPROVAL | C 正向用例（API 代签） |
| `agr.mwyrffhm6b9364222e59` | REVOKED | TEST_FIXTURE_APPROVAL | PENDING 夹具（SQL 收口） |

## 3. Session / TaskRun / Lease（保留只读）
- Session：`ses.1795756794099` 关联的 `ses.1795756767956.f1c85e2e`（TERMINATED）；C 用例 `ses.1795750653325.*`、`ses.1795750792009.*`、`ses.1795770993085` 等。
- TaskRun：`run.1795756794099`（G2 TERMINATED）、`run.1795755122246`、`run.1795755830196`、`run.1795756008205`、`run.1795756244256`、`run.1795756421690`、`run.1795756602934`、`run.1795770679551`（C 正向）、`run.1795770818316`（dataScope 负向）、`run.1795770993085`（默认拒绝）。
- Lease：随 Session 过期；不手工改写；孤儿 lease 由 `lease-sweep`/运维处理。
- 证据：`docs/ops/p1-21-qms-e2e-evidence.md` + `runtime_audit_event` / `authz_log`。

## 4. 审批记录（不删除）
- 6 条 test-seed 审批：`STALE` + `invalid_reason=TEST_FIXTURE`；原始 `approval_decisions` 保留；6 条 `approval.invalidated` 审计。
- C 用例审批：`apr.mwyrevdp…`（Listing v4，00001509）、`apr.mwyrfxr3…`（Grant 正向，00002018）、`apr.mwyrkaas…`（Grant 收窄，00002018）、`apr.mwyrffjs…`（PENDING→REVOKED）。
- **声明**：C 用例审批为 Manager API 代签（Human 2026-11-27 确认，仅测试）；不得作为生产准入。

## 5. Assignment（只读）
- `asg.1795750681335`（QMS E2E，ready）；历史 `asg.e3.001`/`asg.e37.001`/`asg.p07.e2e1` 已 retired；不重复启用。
- 复核命令（只读）：`SELECT assignment_id,state,accept_new_tasks FROM runtime_assignment`。

## 6. 处置与复核
- 到期复核：确认无 ACTIVE/PUBLISHED；如有残留按 G1 流程撤销并留审计。
- 完整性巡检：`deploy/scripts/check-market-integrity.mjs` → 必须 `OK`。
- 禁止：删除审批/审计历史；复用测试 Listing（代码无 relist，需新建）。

## 7. 执行人与复核（D5）
- 复核组织：Manager(lead)；**具体执行人：lead**；独立复核：QA Agent。
- 到期日：2026-12-31；到期复核内容：无 ACTIVE Grant / 无 PUBLISHED Listing / 无放行 policy；过期 Session 与无效配置按治理流程清理；审批与安全审计记录保留。
