# ACX-B-M2 B 线最终验收意见（2026-12-14）

- 验收方：B 线
- 输入：PR #92 → merge **`b76f629`**；主线 `d7ce167`
- 范围：M2-1~M2-7（lab，embedded PostgreSQL 18.4；只加测试/证据）
- 结论：**CONDITIONAL ACCEPT（lab 范围）**；待修正证据文件 SHA256 后转 ACCEPT
- 不构成生产准入；不启动后续 Release

## 1. 已复核
- 合并：PR #92 已合入 `b76f629`；`f2594d2` 含 M2-6/M2-7
- 文件齐备：说明、证据 JSON、复跑日志、测试本体
- 测试实质：M2-1~M2-7 覆盖同事务四类事实、全缺席、回滚、审计只追加、引用完整、提交前后中断、重试幂等
- 无 PDP/节点/RIT/交付链路改动；未触发 B 线交接
- 独立 QA Grok 复验 7/0（A/C 提供；B 线未独立重跑）

## 2. 证据缺陷（需 A/C 修正）
`acx-b-m2-verification.md` §6 的 checksum 与主线实际 blob 不一致：

| 文件 | 文档声明 | 实际（HEAD blob） |
|---|---|---|
| `governance/test/acx-b-m2-consistency.test.mjs` | `3398A7A4…B00E1` | **`bdbc4c4c…ffa86d`** |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json` | `806FB5BF…9709B` | **`dba34c7e…d4804`** |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt` | `A8910EC3…03B61` | **`8a338a2d…d3938`** |

- 已按 `git show HEAD:<path> | sha256sum` 复核（非工作区 CRLF 差异）
- 需 A/C：更新文档 checksum 为实际值，或说明对应提交；并确认无需重跑
- 未修正前，M2 证据链不可作为最终封版

## 3. 对 3 个问题的答复
### 1) 是否接受 7 项作为 ACX-B-M2 验收证据？
**有条件接受**：技术范围接受（lab），以修正上述 checksum 为条件；不要求改 PDP/节点。

### 2) NOT RUN 项如何处置？
列为 **M2 外后续项**，不阻断 M2-1~7 验收：
| 项 | 处置 |
|---|---|
| PG16 复跑 | 后续；PG16 部署前必须补 |
| DB 级审计 REVOKE 迁移 | 后续；生产审计“不可改写”强保证前必须补；不属 M2 测试缺陷 |
| 治理进程 SIGKILL | 后续（生产级故障注入） |
| 投递中被打断 | 归 `GAPA-R3-01.DELIVER` |
| 并发同键 | 后续（竞态/幂等压测） |

- 以上不得写成 PASS；在报告中保留 NOT RUN。
- 建议开一条 DB 审计权限迁移任务（A/C 或 DB owner），不与 M2 混。

### 3) 是否需改 pdp.ts / node-agent / RIT / 交付链路？
**不需要**；未触发交接。A/C 继续主责；B 线仅验收。

## 4. 后续动作
1. A/C 修正 checksum（文档/证据），提交并回复 commit
2. B 线复核后转 **ACCEPT（lab）**
3. 开后续项：PG16、DB audit REVOKE、SIGKILL/投递/并发
4. 不改变生产准入状态（当前 CONDITIONALLY ADMITTED，条件另表）
