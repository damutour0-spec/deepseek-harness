# EAAGP 二期 P1 代码阶段收口报告（2026-11-26）

- 状态：**P1 代码阶段收口**（机制级验收 PASS；生产部署待 D-D 窗口；真机 P1-9 待环境）
- 依据：`EAAGP-PHASE2-P1-方向决策稿-v1.0.md`（FROZEN）、Task Order `EAAGP-PHASE2-P1`
- 仓库：`feat/eaagp001-ontology-skill`，HEAD `d26180b`（含全部 P1 代码/文档）

## 1. 卡片完成情况

| 卡 | 内容 | 提交 | 验证 |
|---|---|---|---|
| P1-1 | 契约包 + ADR（0014–0019）+ 场景规格 | `da12c13`/`88fe080` | 16 文件 |
| P1-2 | Tool 资产链路（v58 + Tool v2 + mock + tool_invocations） | `2013982`/`6a2a449` | 11/11；p07 136/136 |
| P1-7 | Runtime Identity（RIT/撤销/审计 6 字段） | `b1b1554` | 45/45 |
| P1-7b | 纯 Bearer RIT | `5a5a428`/`79d9112` | 13/13 |
| P1-3 | Knowledge 三层 + Index Build（v60）+ RAGFlow mock | `b370478` | 30/30 |
| P1-6 | MKT Application/Subscription（v61）+ 最小 UI | `a98b04a` | 25/25；console 155/155 |
| task-94 | 显式路由注册 + SEC action 决议 | `6414dd7` | 43/43 |
| P1-4 | Context Provider 资产化（v62）+ 治理 API | `1c0e437` | 18/18 |
| P1-5 | Manifest KNOWLEDGE/CONTEXT + Runtime Resolve（10 检查点） | `979ad22` | 35/35 |
| P1-8a | Legacy Approval 迁移（`/api/v1/approvals/legacy*` + SoD + enforce） | `8cc9c78` | 18/18 |
| P1-8b | Token/Config 卫生 + 节点包流水线 + erp-mcp.jwt 退役 | `1518470` | 包 sha256 可复现；verify 15/15 |
| P1-11 | 契约 errata（providerRef/freeze/Context PDP/validate） | `44fb5c8` 等 | 46/46 |
| P1-10 | Manifest 生产接线 + BuildArtifact 桶 + 409 + validate（v63） | `35700d0` | 16/16；全链 13/13 |
| task-90/91 | gw03 测试修复 / P1-7b 篡改用例修复 | `0ba3503`/`79d9112` | 8/8、13/13 |

## 2. QA 结论

- 横向验收（机制级）：`docs/PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md` → CONDITIONAL（2 BLOCKER）
- 复验：`docs/PHASE2-P1-QA复验记录-2026-11-26.md` → **PASS**（BLOCKER-1/2、MEDIUM-4 关闭；矩阵 24✅+3⚠+0❌）
- 代码阶段判定：**PASS（机制级）**；不等于 P1 生产验收（真机 NOT RUN）

## 3. 迁移

| 版本 | 内容 |
|---|---|
| v58 | Tool 类型注册 + Tool/Knowledge/Context/MCP Server schema + tool_invocations 列 |
| v59 | Runtime Identity（node epoch/撤销/审计六字段/erp_audit 扩列） |
| v60 | knowledge_index_build + 事件表 |
| v61 | market_application / market_subscription + grant 反向投影 |
| v62 | context_provider_definitions 资产化列 + ragflow-index |
| v63 | knowledge/context schema 收紧（skeleton:false） |

## 4. 部署准备（D-D，已 staged）

- `governance` 包：`/tmp/p1-governance.tar.gz`（SHASHA256 `d1aa7109dc56110e86c9b0f3ee2cd9ac6c1b45fab5c092b0ef4144449c45c6d0`，2,013,908 B）
- `console dist` 包：`/tmp/p1-console-dist.tar.gz`（SHA256 `e6f47269dbd44ca8cadef2c71f879916f83ba8b4e6399fc67d9ce6676b15ddf1`，299,473 B）
- 脚本：`deploy/deploy-p1.sh` / `deploy/rollback-p1.sh`（bash -n 通过）
- 目标：10.0.6.185；生产当前迁移至 v57
- 执行窗口：**2026-11-26 18:00 后**（Human 批准）

## 5. 遗留 / 后续

| 项 | 状态 |
|---|---|
| 真实 RAGFlow（场景 A） | Human 准备环境（D-A） |
| 真实 QMS（场景 B） | Human 准备环境（D-B） |
| 节点恢复（E 盘）+ 包升级 + RIT shadow | 待 Human 挂载 E |
| D-F enforce / D-G secrets / D-H ERP 口令 / D-I 订阅灰度 / D-J RIT enforce | 按 `docs/ops/p1-rollout-plan-d-d-to-d-j.md` |
| LOW：runtime_audit_event 无 sourceRefs；历史 dirty 未跟踪文件 | 记录在案 |
| P1-9 真机验收 | 依赖环境 + 部署 + 节点 |
