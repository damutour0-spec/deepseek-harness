# M4 Joint Gate 7 项可自闭环工程/对账项纯离线闭环总览（Item 323，2026-12-30）

> **授权与性质声明**：本交付包依据 Owner 2026-12-30 23:28 CST 经任务总控书面启动的波次 4 纯离线并发任务（Item 323），对 `01-M4-JOINT-GATE-RECONCILIATION-READONLY.md`（A/C 终审 ref `AC-M4-PR1-READONLY-INVENTORY-CROSSREVIEW-PASS-WO-20261229-1618c96d`）第二类 `[2]` **全部 7 项**逐项完成纯离线工程/对账闭环。
>
> **总达成口径（严禁拔高）**：
> - 本次产出仅支撑 **“M4 Joint Gate 当前可自闭环工程/对账项 7 项已完成（E0/E1 纯离线/对账范围）”**；
> - **严禁宣称 M4 Joint Gate 全部 PASS（非 24/24）、严禁宣称正式生产准入、严禁宣称 D1 全完成、严禁宣称真实商业 LLM 验收、严禁宣称企业 CA 完成、严禁宣称 W3-C 满 24h**；
> - M4 维持 **NOT PASS（HOLD）**，生产准入维持 **CONDITIONALLY ADMITTED**，`MARKET_*` 保持关闭；
> - 零宿主机/零 SSH/零生产/零 Docker 构建推送/零清理既有文件/零修改已封存历史证据与 `operator-witness.json`（PENDING）/零自行合并 PR。

## 1. 基线与证据定位

- **目标基线**：`origin/feat/eaagp001-ontology-skill` @ `c80f51e5ba8cebc20e3dc372b93b7cff1502889b`（PR #203 合并）
- **开发分支**：`damutour0-spec/m4-joint-gate-7-offline-20261230`（独立 worktree，未触碰 `ac-line` / `run-line` 活动 worktree）
- **只读盘点依据**：`item182-lab-draft/planning-m4-pr1-readonly-inventory-20261229/01-M4-JOINT-GATE-RECONCILIATION-READONLY.md`（SHA256 `ab911aaf061613083b3524d1b9f18091f980cc3883d5e1aa31c47c20`）
- **本机仓外完整证据包目录**：`F:\orca-workspaces\deepseek harness\deepseek harness\m4-joint-gate-7-evidence-20261230\`（含 7 项报告、命令日志、红扫报告 `findings=0`、`SHA256SUMS.txt`）

## 2. 7 项逐项对号入座闭环总表

| ID | 所属域 | 本次纯离线工程/对账产出 | 证据等级 | 状态（限定范围） | 专项报告 |
|---|---|---|---|---|---|
| **M4-03** | B1/B2 矩阵（B2 缓存两态） | 新增 `governance/test/m4-03-b2-cache-two-state.test.mjs`：覆盖 `AUTHZ_DECISION_CACHE_MODE=off` 与默认 `on` 两态下 QMS/ERP 工具门各 ≥2 次不同 `requestId` 新调用 + 1 次同 `requestId` 幂等重放抽样，及路由 PEP 缓存命中/重签/`policyDigest`/Grant 撤权 epoch/TTL/`invalidate*` 失效专项 | **E0** | **纯离线单测闭环（非 LAB 实测）** | [M4-03](./M4-03-b2-cache-two-state.md) |
| **M4-04** | B1/B2 矩阵（B2-10 + B1-5 + PR #174） | 新增 `governance/test/m4-04-b2-10-b1-5-pr174.test.mjs` + 加固 `governance/src/pep.ts`（obs 1/2）与 `governance/test/route-pep.test.mjs`（obs 3）；本地 63/63 PASS；`test:mtls` 本机 Windows `initdb` 权限阻断、由 GitHub CI `governance-node24`（Linux 隔离测试 CA）实跑验证；企业 CA/CRL/OCSP 明确仍属 [3] 外部阻塞 | **E0 / E1（CI 隔离测试 CA）** | **纯离线/隔离单测闭环（企业 CA NOT RUN）** | [M4-04](./M4-04-b2-10-b1-5-pr174.md) |
| **M4-14** | W4-B 工程卫生与文档同步 | 修正 `w4b-contracts.mjs` / `w4b-dsh-harness.mjs` / `w4b-provenance-lock.json` / `09-step6-dsh-w4b.schema.json` 静态镜像与 PR #197 gap 元数据漂移，核验 UTF-8 无损坏并增 `mandatoryDisclosureEncoding`/`mandatoryDisclosureAscii`；在 `docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md` 追加 §8 审计事实同步（不改历史封存）；补 M4-14 单测 | **E0** | **纯离线工程与文档闭环** | [M4-14](./M4-14-w4b-metadata-doc-sync.md) |
| **M4-16** | RUN (`GAPA-R4-01` / ADR-0025) | 产出 ADR-0025 定稿/冻结审批提案（维持 `proposed`，严禁 Worker 代 Owner 冻结）+ `manifest-field-list` v2 定稿提案 + `ACX-XREG-01/02` 对 M3 旧证据（`01a6461`）的 git 祖先与影响分析；本地复跑 `signedat-integrity` / `deliv-*` / `e02-*` 离线套件 | **E0 / E1（离线校验）** | **可审批定稿提案与影响分析闭环（待 Owner 批准冻结）** | [M4-16](./M4-16-gapa-r4-01-adr0025-finalization-proposal.md) |
| **M4-18** | RUN (`AC-M4-R4-02` QA 包 + 3 例 e2e) | 整理独立 QA/SEC 复核证据包供 A/C 独立签认（严格保持 `qaSignoff=false`，B 不自签 PASS）；离线实跑 `node-agent` 非 0.2.2-rc.1 套件与 `lab-load-experiment.mjs` 20/20；3 条 `erp-mcp.e2e.test.mjs` 因本机离线无 `@deepseek-ai/dsh@0.2.2-rc.1` 前缀（仅桌面版 `0.3.0-rc.5` 且严禁联网安装）如实标 **NOT RUN（OFFLINE_DEPENDENCY_MISSING）** 并给静态分析与最短复跑命令 | **E0 / NOT RUN（3 例锁定 DSH e2e）** | **QA 复核包与缺口分析闭环（待 A/C 签认与离线 0.2.2-rc.1 复跑）** | [M4-18](./M4-18-ac-m4-r4-02-qa-pack-and-e2e.md) |
| **M4-20** | B6 候选治理镜像基线收敛 | 纯离线完成 4 代基线（`830ec81c` 生产、`43d4638d` B-3、`0e635180` W4-B、`c80f51e5` head）逐段 `git diff` 对账（含 v82→v83 89 项迁移增量），产出统一冻结 commit→候选镜像 digest 离线构建收敛方案与验收清单；零 Docker 构建/推送/宿主机操作，不伪造新 digest | **E0（静态对账/方案）** | **纯离线基线收敛与方案闭环（真实构建待批准 NOT RUN）** | [M4-20](./M4-20-candidate-image-baseline-reconciliation.md) |
| **M4-21** | B6 Joint Gate 四列同链对账 | 完成 A（M2 重算）+ C（Grant/消费）+ RUN（Manifest + DSH 回执）+ B（TaskRun + QMS/ERP 6 字段 + 审计回放）逐字段离线只读对账，并新增 `governance/test/m4-21-joint-gate-reconciliation.test.mjs` 确定性四列校验器（证实现有 `021b1e2e…` vs `b75291af…` 仍未合一，单 Release 受控 E2 LAB 联跑仍须后续批准执行） | **E0（静态对账/校验器）** | **纯离线对账矩阵与校验器闭环（受控 E2 联合实测 NOT RUN）** | [M4-21](./M4-21-joint-gate-4col-reconciliation.md) |

## 3. 仍属 `[3]` 外部阻塞或 Owner 保留项（严禁混淆）

以下 7 项不在本纯离线交付包关闭范围内，继续保持 **外部阻塞 / Owner 保留 / NOT RUN**：
1. **M4-07**：`node.win.1` 72h 稳定运行观察与回滚保留期（Owner item 215 `e3040`）
2. **M4-08**：D2 真实引擎（RAGFlow / ContextForge）凭据与 `E-05..E-09`、`E-01`
3. **M4-11**：N6 两项 Owner-accepted NOT RUN（`N6-node-cached-old-allow-replay`、`N6-old-epoch-decision-409`）
4. **M4-13**：真实商业 LLM 端到端验收（`realLlmAccepted=false`）
5. **M4-22**：企业 CA 根链、真实 mTLS 双向证书与 CRL / OCSP 吊销负向联调（`enterpriseCaVerified=false`）
6. **M4-23**：生产观察窗门禁（含 W3-C 切后 24h 稳态观察期至 `2026-12-31 17:50:25 CST`）
7. **M4-24**：item 182 终局关闭判定、`MARKET_*` 开启授权、正式准入 Owner 裁决、D3 字面 `public.tool_grant`（已剥离）
