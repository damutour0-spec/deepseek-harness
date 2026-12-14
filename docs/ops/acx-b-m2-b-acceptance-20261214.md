# ACX-B-M2 B 线最终验收意见（2026-12-14，修订）

- 验收方：B 线
- 输入：PR #92 → merge **`b76f629`**；主线 `e7d0567`
- 范围：M2-1~M2-7（lab，embedded PostgreSQL 18.4；只加测试/证据）
- 结论：**ACCEPT（lab 范围）**
- 不构成生产准入；不启动后续 Release

## 1. 复核结果
- PR #92 已合入 `b76f629`；`f2594d2` 含 M2-6/M2-7
- 文件齐备：说明、证据 JSON、复跑日志、测试本体
- 测试实质：M2-1~M2-7 覆盖同事务四类事实、全缺席、回滚、审计只追加、引用完整、提交前后中断、重试幂等
- 无 PDP/节点/RIT/交付链路改动；未触发 B 线交接
- 独立 QA Grok 复验 7/0（A/C 提供；B 线未独立重跑）

## 2. Checksum 复核更正（B 线方法误差，非 A/C 证据缺陷）
首次 B 线用 PowerShell 管道 `git show | sha256sum`，管道把 LF 转成 CRLF，得到 `bdbc…`/`dba…`/`8a33…`。
按 A/C 指出的口径，用 **`git cat-file blob` 原始字节（经 cmd 重定向）** 复算：

| 文件 | 文档声明 | 原始 blob |
|---|---|---|
| `governance/test/acx-b-m2-consistency.test.mjs` | `3398A7A4…B00E1` | **`3398a7a4…b00e1` 一致** |
| `acx-b-m2-evidence.json` | `806FB5BF…9709B` | **`806fb5bf…9709b` 一致** |
| `acx-b-m2-branch-rerun.txt` | `A8910EC3…03B61` | **`a8910ec3…03b61` 一致** |

- 结论：**不构成证据缺陷**；A/C 无需修改内容，按原计划在 verification.md 注明 LF blob 口径即可。
- B 线撤回此前“checksum 不一致”的条件。

## 3. 对 3 个问题的答复
### 1) 是否接受 7 项作为 ACX-B-M2 验收证据？
**接受（lab 范围）**；不要求改 PDP/节点/RIT/交付链路。AC 范围以 lab 证据为限，不写成生产 PASS。

### 2) NOT RUN 项处置
列为 **M2 外后续项**，不阻断 M2-1~7 验收；不得写成 PASS：
| 项 | 处置 |
|---|---|
| PG16 复跑 | 后续；PG16 部署前必须补 |
| DB 级审计 REVOKE 迁移（`eaagp_app` 对 `asset_audit_event` 的 UPDATE/DELETE） | 后续；生产审计“不可改写”强保证前必须补；不属 M2 测试缺陷 |
| 治理进程 SIGKILL | 后续（生产级故障注入） |
| 投递中被打断 | 归 `GAPA-R3-01.DELIVER` |
| 并发同键 | 后续（竞态/幂等压测） |

### 3) 是否需改 pdp.ts / node-agent / RIT / 交付链路？
**不需要**；未触发交接；A/C 继续主责。

## 4. 后续动作
1. A/C 在 verification.md §6 注明 LF blob 口径与 CRLF 值（仅文档）
2. 关闭后续项：PG16、DB audit REVOKE、SIGKILL/投递/并发
3. B 线验收状态：**ACCEPT (lab)**
4. 生产准入不变：**CONDITIONALLY ADMITTED**（既有条件另表）

## 5. A/C 回传记录（2026-12-14 晚）
- PR #93（`docs/acx-b-m2-hash-provenance`，head `9342915c…`）OPEN；只改 verification.md §6；合入后回传 merge commit → B 线关闭 provenance 项
- #51/#52/#53 merge：`0b3c45c` / `b11f312` / `7543d80`；已核为当前主线 `b30868f` 祖先；dual CI pass
- PR #54 独立 QA 补签：**PASS**（DSH 只读；#54 合入 `cfdc854`；主线回归 1786 通过；CI 历史失败已记录）
- `test:ui`：hosted CI（ubuntu-latest）validate-ui / validate-studios-ui 通过；flake 建卡 item 101/102
- TC-RUN-09：Owner 2026-12-11 决定**暂缓**（非未做）；需节点+窗口恢复
- M2 后续项：item 109 PG16、110 DB audit REVOKE、111 SIGKILL/投递/并发，状态 Planned（M2 外）
- 未改 PDP/节点/RIT/交付链路；无 B 线交接
