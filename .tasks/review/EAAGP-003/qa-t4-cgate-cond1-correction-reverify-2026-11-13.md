# T4-CGATE 条件 1 更正注只读补验报告（2026-11-13）

- 角色：QA Agent（独立补验；只读，未修改任何被验文件，未删除备份）
- 范围：对 SEC 追加的两条更正注做只读补验，判断是否消除上一轮唯一条件（`human-decision-checklist.md:91` 把 `CANCELLED` 范围写大）
- 上一轮报告：`.tasks/review/EAAGP-003/qa-t4-cgate-cond1-sec01-sec02-reverify-2026-11-13.md`（未覆盖；SHA256 仍为 `4DBCC8BE646673682F3A9C8803B7240EA4BA11DBB0F195227BF4E18D49C3D7CF`）
- 目录：`.tasks/review/EAAGP-003/`
- 时间：2026-11-13 17:19–17:20（Asia/Shanghai，UTC+8）
- 运行环境：li 的 Windows 电脑（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`）；未跑嵌入式 Postgres 测试，未触碰 docker，未 commit / push
- 本报告为新建文件；UTF-8 无 BOM、LF

> 只记录实际执行的结果。

---

## 1. 总体结论

**PASS。**

两条更正注均已按「先备份、只追加、不改原文」落地：清单新增 `:266-282`，`task-order.md` 新增 `:149-164`。对照新备份只有新增、没有删除；`:91` 与 `task-order.md` §3 第 3 条（`:141-143`）原文均未改。更正注把 `CANCELLED` 收回到 decision-log §6 第 144–148 行的 SP3 强杀路径，并写明其余 `TERMINATED` 终止链以 `governance/src/task-run-state.ts` 现状为准、待 RUN 确认。上一轮的唯一条件已经消除。`architecture-design-package.md` 与 `sequence-diagrams.md` 仍未改，继续作备注，归架构师处理。

---

## 2. SHA256 与备份一致性

Python `hashlib.sha256`（大写 hex）。上一轮记录见 `qa-t4-cgate-cond1-sec01-sec02-reverify-2026-11-13.md` §3。

| 文件 | 字节 | mtime（Asia/Shanghai） | SHA256 | 与声称 / 上一轮是否一致 |
|---|---|---|---|---|
| `human-decision-checklist.md.bak-20261113-1711` | 20827 | 2026-11-13 17:03:38 | `AED788F5FB8C68D81017C87C3C1ED64D23C2CB30B16035E65637B5AEF238E9B0` | 是。SEC 所称「AED788F5…E9B0」成立；与上一轮 17:03 版本（当时的当前文件）哈希、长度、mtime **完全一致** |
| `human-decision-checklist.md` | 23025 | 2026-11-13 17:11:36 | `022FBB08E3D838688B7C55DD15D5CC1E35FE7E4CAEFE8889E242C3B9DF136C0B` | 是。SEC 所称「022FBB08…6C0B」成立 |
| `task-order.md.bak-20261113-1715` | 16547 | 2026-11-13 16:59:03 | `3916DEB304FD9B2D3409C1C73625286E6E5E176757F6E7DE88B6FC409DB7A81C` | 是。SEC 所称「3916DEB3…A81C」成立；与上一轮看到的 `task-order.md` 哈希、长度、mtime **完全一致** |
| `task-order.md` | 19016 | 2026-11-13 17:15:11 | `FC4A0C5DA14E605258A522CCF18B2B96E1F2FED82566873221F6A393B4830D3D` | 是。SEC 所称「FC4A0C5D…0D3D」成立 |
| `governance/src/task-run-state.ts` | 4517 | 2026-11-13 11:17:14 | `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC` | 是。SEC 所称「4CF4A3F0…1AFC」成立；mtime 与注中「2026-11-13 11:17（UTC+8）」相符 |

逻辑行前缀：清单当前文件前 265 行与 `bak-1711` 逐行相同；`task-order.md` 前 148 行与 `bak-1715` 逐行相同。

---

## 3. diff 统计与原文未改

命令：`git -c core.autocrlf=false --no-pager diff --no-index --stat --numstat`。

| 比较 | `--numstat`（插入/删除） | SEC 预期 | 新增行 | 判定 |
|---|---|---|---|---|
| `human-decision-checklist.md.bak-20261113-1711` → 当前文件 | **17/0** | 17 0 | 第 266–282 行 | 只有新增，没有删除 |
| `task-order.md.bak-20261113-1715` → 当前文件 | **16/0** | 16 0 | 第 149–164 行 | 只有新增，没有删除 |

原文未改：

- 清单第 91 行与 `bak-1711` 第 91 行逐字相同（仍是把第 80–83 行终止状态整体对应到 `CANCELLED` 的那句；按约定不改此行，由文末更正注覆盖）。
- `task-order.md` 第 141–143 行（§3 第 3 条）与 `bak-1715` 完全相同，包括第 141 行标题「一期终止状态仍为 `CANCELLED`」和第 143 行末句「一期 TaskRun 终止状态按 `CANCELLED` 对齐」。

旧备份 `bak-20261113-1703`、`bak-20261113-1659` 仍在，未被删除。上一轮报告未被覆盖。

---

## 4. 换行与 BOM

按原始字节统计。

| 文件 | BOM | CRLF | 单独 LF | 单独 CR | 风格 | 判定 |
|---|---|---|---|---|---|---|
| `human-decision-checklist.md.bak-20261113-1711` | 无 | 265 | 0 | 0 | CRLF | 与上一轮 17:03 文件一致 |
| `human-decision-checklist.md` | 无 | **282** | **0** | 0 | CRLF | 全文 282 行都是 CRLF，没有裸 LF，没有 BOM；新 17 行与原文风格一致 |
| `task-order.md.bak-20261113-1715` | 无 | 0 | 148 | 0 | LF | 与上一轮一致 |
| `task-order.md` | 无 | 0 | **164** | 0 | LF | 全文 LF，没有 BOM，无混用；新 16 行与原文风格一致 |

未发现 CRLF/LF 混用。

---

## 5. 引用核对

### 5.1 decision-log §6 第 144–148 行

`EAAGP-004-v2/decisions/decision-log-2026-11-13.md`（仍为 275 行）：

- `:144` 标题「SP3 强杀后的终止码：一期沿用 `CANCELLED`」
- `:146` 问题：SP3 强杀后节点上报 `cancelled`，与「超宽限自动升 SP3 → `TERMINATED_UNCERTAIN`」不一致
- `:147` 决定：一期沿用 `CANCELLED`（不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造）；二期再评估
- `:148` 影响：TC-RUN-09 的 SP3 路径保持 `CANCELLED`

两条更正注对该三行的转述准确，未超出原文。

### 5.2 `governance/src/task-run-state.ts`

SHA256 与 mtime 见 §2。逐条核对：

| 注中引用 | 实际内容 | 判定 |
|---|---|---|
| 第 4–7 行 | 保留历史状态（含 `CANCEL_REQUESTED`／`CANCELLED`），同时按 C3 接入 `TERMINATION_REQUESTED`／`TERMINATING`／`TERMINATED`／`TERMINATED_UNCERTAIN`（以及 `COMPLETED`／`FAILED` 等） | **准确** |
| 第 12–13 行 | 外部终止事件必须经 `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*` | **准确** |
| 第 14 行 | 没有 `TERMINATED_PARTIAL` 状态，partial 是 `termination.partial` 标记 | **准确** |
| 第 29 行 | `CANCELLED: ['CANCEL_REQUESTED']`，只能从 `CANCEL_REQUESTED` 转入 | **准确** |
| 第 31–34 行 | 终止链：`TERMINATION_REQUESTED` / `TERMINATING` / `TERMINATED` / `TERMINATED_UNCERTAIN: ['TERMINATING']` | **准确**。`TERMINATED_UNCERTAIN` 只能从 `TERMINATING` 转入 |
| 清单另引第 39–42 行 | `TASKRUN_C3_STATES` 为 C3 的 8 个权威运行态 | **准确**。`task-order.md` 更正注未引此四行，不影响口径一致 |

### 5.3 `OFFLINE_HALTED`

在 `governance/src` 下执行 `rg -n --glob "*.ts" OFFLINE_HALTED` 与不限扩展名的 `rg -n OFFLINE_HALTED`，两次均为 exit 1、无命中。另用 Python 递归检索 `governance/src` 全部文件，命中数为 0。SEC「检索不到 `OFFLINE_HALTED`」属实。

### 5.4 两条更正注是否口径一致

一致。都写明：`CANCELLED` 只适用于 SP3 强杀路径（§6 第 144–148 行）；其余终止状态以 `task-run-state.ts` 现状为准，待 RUN 确认；清单第 80、81、83 行的 `OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL` 都不按 `CANCELLED` 对齐；第 91 行里 SP1→SP2→SP3 映射部分维持原样。`task-order.md` 更正注还覆盖了第 141 行标题、第 143 行末句，以及 `:117` 的 `TERMINATED_PARTIAL`。

---

## 6. 对上一轮唯一条件的判断

上一轮条件（`qa-t4-cgate-cond1-sec01-sec02-reverify-2026-11-13.md` §1、§7）：清单第 91 行把第 80–83 行终止状态整体对齐到 `CANCELLED`，超出 §6 第 144–148 行范围；并备注 `task-order.md` §3 第 3 条末句存在同样的扩大解读。当时更正注未落地，结论为「待更正注后补验」。

本次核实：

1. 清单文末 `:266-282`「SEC-01 引用注更正（2026-11-13）」明确承认第 91 行范围写大了，把 `CANCELLED` 收回到 SP3 强杀路径，并声明第 80、81、83 行「都不按 `CANCELLED` 对齐」。第 91 行原文按约定未改，由后文覆盖，做法符合只追加。
2. `task-order.md:149-164`「SEC-01 对齐注更正（2026-11-13）」同样承认第 141 行标题和第 143 行末句把范围写大了，并声明第 143 行列出的清单第 80、81、83 行以及 `architecture-design-package.md:117` 的 `TERMINATED_PARTIAL` 都不按 `CANCELLED` 对齐。§3 第 3 条的扩大解读已被更正注覆盖；第 141 行关于「SP3 强杀后一期沿用 `CANCELLED`」的决定本身维持原样，与 §6 一致。
3. `TERMINATED` 终止链待 RUN 确认，已如实写出，属于后续跟踪，不构成本轮新条件。

因此，上一轮唯一条件已经消除。本轮结论为 **PASS**。

---

## 7. 仍作备注、归架构师的两处

以下两处本轮仍未改，与上一轮相同，继续作备注，不升格为条件。归架构师处理：

- `architecture-design-package.md:116`「可暂停运行另发命令」；`:117` 仍写 `SP0`～`SP3` 与 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`。该文件长度 21952 字节，mtime 2026-11-12 09:52:51，SHA256 `6259048527FA5B7D1D6E293FA1313C621C0D8083D5AD2642272269D44419A2DC`，与上一轮目录快照一致。
- `sequence-diagrams.md:166-167` 仍为 pause／PAUSED。该文件长度 12311 字节，mtime 2026-11-06 17:54:42，SHA256 `839526E3BDDCE3D0484D464625843E5C266DC780434DA54772236A837A37B221`，与上一轮目录快照一致。

---

## 8. 命令与证据摘要

- 哈希、mtime、前缀比对、换行/BOM：Python（原始字节 / `splitlines`）。
- diff：`git -c core.autocrlf=false --no-pager diff --no-index --stat --numstat`。
- `OFFLINE_HALTED`：`rg -n --glob "*.ts" OFFLINE_HALTED governance/src`（exit 1）；`rg -n OFFLINE_HALTED governance/src`（exit 1）；Python 递归检索命中 0。
- 引文：按行号抽取更正注、decision-log `:144-148`、`task-run-state.ts` `:1-42`。
- 未跑测试，未动 docker，未 commit / push，未覆盖上一份报告。

本报告路径：`.tasks/review/EAAGP-003/qa-t4-cgate-cond1-correction-reverify-2026-11-13.md`
