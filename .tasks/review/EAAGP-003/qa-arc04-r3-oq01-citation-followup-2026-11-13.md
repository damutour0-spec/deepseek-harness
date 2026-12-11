# TC-D3-ARC-04 / DRAFT-ARC-OQ-01 引用补验报告（2026-11-13）

- 结论：**PASS**（无阻断条件；附注记与一条建议后续）
- 复核时间：2026-11-13 17:57（Asia/Shanghai，UTC+8）
- 复核方：QA模块（只读设计 QA，引用补验）
- 送审方：架构师（按 Manager 要求请 QA 确认引用）。下列自述均经独立核实，不把转述当事实。
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- **当前 HEAD**：`3c1ed6f13e196fb191a02134ed87810a2e46baff`（短哈希 `3c1ed6f`）。上一轮 QA 记录的 HEAD `d6004710fef50ad1264b4fa4ac6321e740b1d62d` 仍是其父提交。二者之间仅此 1 个提交：`feat(sec): SEC F1-F3 resource revocation (approve/breakglass/review) + D-18/D-19 wiring`，作者/提交时间 2026-11-13 17:45:17 +08:00。该提交**未**改 `governance/src/tasks.ts`。
- 约束遵守：未修改被审文件或备份；未 commit/push；未跑 PG；未碰 docker/compose；只新建本报告；未干扰并行 QA。`git show` 对 `tasks.ts` 的行号以写入文件后的 UTF-8 拆行为准（避免管道编码导致行数错位）。

---

## 0. 三个问题的明确答复

1. **U+FFFD 处理是否可接受？可以。** 草稿 17:48 段 L286「HEAD（已提交）」句中，「仓」损坏为 `d` + 两个 U+FFFD（`EF BF BD` × 2），「库」仍在；文件仍为严格合法 UTF-8（U+FFFD 本身合法）。17:51 勘误只追加、未改原文，指向该节该句，拟读「仓库 HEAD 为 `3c1ed6f`」正确。详见 §2.2。
2. **H-12 修订注是否需追加精确行号更正注？建议追加，不作为本轮阻断条件。** 两段 10s 常量实际在 `node-agent/node-agent.mjs:51`（`TERMINATION_GRACE_MS ?? 10000`，SP2→SP3）与 `:53`（`SP1_STOP_GRACE_MS ?? 10000`，SP1→SP2）；`:52` 确为注释。修订注按 Manager 句子写 `:52-53`，语义与代码一致，但未点到 `:51`。建议架构师再追加一行精确行号，不必改已写入的修订注正文。
3. **OQ-52 是否无冲突？无冲突。** 在 `.tasks` 与全库（排除 `.git` / `node_modules`）检索，正式分配只出现在本方案页 L116–120；上一轮 QA 报告 `:185`/`:189` 确为「下一号应为 OQ-52」的预告，不是占用。`adopted-decisions.md` 中最大正式号为 `:89` 的 OQ-51。未见 OQ-53，亦无第二个独立的 OQ-52 议题。证据目录 `evidence-qa-sec03-20261113\sandbox-wt` 中有同文副本，不构成重号。

---

## 1. 三个文件的 SHA256、备份链、编码

比较方法：较旧文件全部字节作前缀，与较新文件前缀逐字节比较；SHA256 为整文件十六进制大写。三份现文件 SHA256 **均与架构师自述完全一致**。均为严格 UTF-8、无 BOM；追加段全部为 LF。每步 PREFIX_IDENTICAL=True，只追加，0 删除。

### 1.1 `arc-draft-oq-offline-lease-expiry-2026-11-13.md`

| 版本 | 字节 | 行数 | mtime | SHA256 |
|---|---:|---:|---|---|
| `.bak-20261113-1748` | 7270 | 74 | 17:29:29 | `8EAE94F7FC3B122DA0EE1F2B1BC74EF7A8380D9009E04DFFA017B00461716606`（即上一轮审过的方案页原文） |
| `.bak-20261113-1749` | 11631 | 110 | 17:48:49 | `8A9636A5FAA2802D2A44A20558F025A5E0CF3F6F6F6CB94B0243E737CB9A98C3` |
| 现文件 | 13165 | 124 | 17:49:19 | **`A3F301C7825979F9C2E8CACD581AB24D42DD6484B9C774A60FCDFFB1D14ED536`**（与自述一致） |

- 1748→1749：+36 行 / +4361 B，L75-110（17:48 追加注），全 LF。
- 1749→现文件：+14 行 / +1534 B，L111-124（17:49 正式编号 + Q4），全 LF。
- 无 U+FFFD。

### 1.2 `arc-draft-003-h12-diff-2026-11-13.md`

| 版本 | 字节 | 行数 | mtime | SHA256 |
|---|---:|---:|---|---|
| `.bak-20261113-1748` | 38486 | 276 | 17:33:41 | `BE693185C927436171BCA3EEB4430C43CB6F4E03C0E7E424209DF83326E55DC8`（上一轮 D-20 追加后的现文件） |
| `.bak-20261113-1751` | 40635 | 288 | 17:48:49 | `9632494D5FB3501D87EC50CB71A533DA00A8DD48CF9960416C9242A2F46ED742`（含 17:48 注及 2 处 U+FFFD） |
| 现文件 | 40935 | 292 | 17:51:13 | **`C2F5FDE917A3748624DCADF9C6D0443B8C75CDFE1C9BA8CA8FB01C6712975E7D`**（与自述一致） |

- 1748→1751：+12 行 / +2149 B，L277-288（17:48 追加注），全 LF。
- 1751→现文件：+4 行 / +300 B，L289-292（17:51 勘误），全 LF。U+FFFD 仍在 L286 原位，勘误未改上文。
- 另：1733→1748 前缀一致（上一轮已记录的 D-20 段）。

### 1.3 `h12-h13-execution-and-review-gate.md`

| 版本 | 字节 | 行数 | mtime | SHA256 |
|---|---:|---:|---|---|
| `.bak-20261113-1749` | 6534 | 99 | 09:24:28 | `C10D3D7F45E2FAA7A8857987A2D68422CE0588E891954A162FF1B23ADEFEA26E` |
| 现文件 | 6786 | 103 | 17:49:19 | **`BC7392368CF095D0267E918C7FF12779DE910F4675B69B0CA637A76239B38E4B`**（与自述一致） |

- 1749→现文件：+4 行 / +252 B，L100-103（17:49 修订注），全 LF。H-12:38 原文未改。无 U+FFFD。

---

## 2. 草稿 17:48 / 17:51：`tasks.ts:66-70` 与 U+FFFD

### 2.1 HEAD、3c1ed6f、以及 `:66-70` 实际内容

**自述成立。** 当前仓库 HEAD 就是 `3c1ed6f`，对象类型为 commit，主题与时间与 17:48 注一致。它不是「不存在的哈希」。

`git show HEAD:governance/src/tasks.ts`（UTF-8 严格解码，77 行）在 **L66-70** 为：

```
66|  // 恢复
67|  app.post('/tasks/:id/resume', async (req, reply) => {
68|    const { id } = req.params as { id: string };
69|    return transition(id, 'running', undefined, reply);
70|  });
```

即 HEAD 上旧接口仍会 `transition(id, 'running')`，不返回 409。`:61-64` 的 `/pause` 已 409，与原稿 :129 对 pause 的说法一致。

工作区：`git status --porcelain -- governance/src/tasks.ts` 为 ` M`（已修改、未暂存）。工作区 **同样是 L66-70**，但内容已换成 TC-RUN-09b 的 409：

```
66|  // 项目计划 §6 RUN / TC-RUN-09b：legacy /resume 与 /pause 同口径。……不进入状态迁移、不查库，
67|  // 未认证与已认证请求一律 409 PAUSE_NOT_SUPPORTED，……
68|  app.post('/tasks/:id/resume', async (_req, reply) => {
69|    return reply.code(409).send({ error: { code: 'PAUSE_NOT_SUPPORTED', message: 'task pause/resume is not supported; stop and re-run instead' } });
70|  });
```

最后一次已提交触及 `tasks.ts` 的记录确为 `e6ddc93`（2026-11-13 13:21:32 +08:00，`feat(run): 实现 TC-RUN-04/09，暂停入口统一返回 409……`）。`3c1ed6f` 未改该文件。`fleet-v1.ts` 的 `/api/v1/task-runs/:id/resume` 已在 `3b63a42`（2026-11-13 16:49:29 +08:00）统一 409，与本稿 :125-128 一致。

**因此：RUN TC-RUN-09b 对 legacy `/tasks/:id/resume` 的 409 改动尚未提交。** 17:48 注「提交前仍以 HEAD 为准」正确。上一轮 QA 按当时工作区判断 :129「已过时」，对未提交副本成立；对 HEAD 不成立。本注更正是准确的。

（注记：17:48 注把小节标题「分歧 C」写成了「分岔 C」，不影响结论。）

### 2.2 U+FFFD 字节定位与勘误

- 仅出现在草稿现文件与 `.bak-20261113-1751` 的 **L286**，文件偏移 **39274** 与 **39277**（两处紧邻），1748 备份中为 0。
- 上下文十六进制（「：**」之后）：`64 EFBFBD EFBFBD E5BA93`，即 ASCII `d` + 两个 U+FFFD（`EF BF BD`）+ UTF-8「库」（`E5 BA 93`）。
- 可见片段为：「HEAD（已提交）」之后是 ASCII `d`、两个 U+FFFD、再接「库 HEAD 为 `3c1ed6f`」。拟写「仓库」时，「仓」（`E4 BB 93`）损坏，「库」仍在。
- 17:51 勘误（L290-292）称「「仓库」损坏为 `d` 加两个替换符（U+FFFD）」，应读作「仓库 HEAD 为 `3c1ed6f`」。指向的节、句、拟读均正确。对损坏形态的概括略粗（未写明「库」仍保留），不影响阅读。
- `bytes.decode('utf-8','strict')` 对全文件 **OK**。U+FFFD 是合法码位，不是非法 UTF-8。
- **处理可接受**：只追加勘误、不改坏行，符合本仓库追加规则；不列为条件。

---

## 3. OQ 方案页 17:48 / 17:49 引用

### 3.1 出处补全（decision-log :277-289）

对照工作区 `decision-log-2026-11-13.md`（289 行，SHA256 `A34B1A644E25FC0D62EDCA9B48E76B6F2955E8C0A76F055DA573547DDBB1E3C5`，与上一轮相同）。方案页 L82-88 对各行要点的转写与原文一致：

- `:277-279` 标题与 CANCELLED 适用于取消路径 + SP3 路径；
- `:280` TERMINATED 链范围；
- `:281` 不新增 OFFLINE_HALTED、PARTIAL 是标志、TERMINATED_UNCERTAIN 一期不写入；
- `:282` 离线 Lease 收口登记为本文件、待 li 拍板；
- `:283` 宽限期待 li 决定，并写明已被 `:286-289` 的 D-20 取代；
- `:284` Manager 澄清、验收时一并确认；
- `:286-289` D-20 记载为 li 2026-11-13 17:31 确认两段 10s，并取代 :283。

原稿 :31、:71 仍写「17:22 裁定」（只追加，未改上文），由本注改读为 :277-289，处理得当。

### 3.2 sweep|setInterval

原稿 :23 原句确如本注所引，只写了 `dispatch.ts:314` 与 `outbox.ts:66`，漏列 `governance/src/node-agent.ts:21`、`:56`。这两处现已复核：`:21` 声明心跳 timer 类型，`:56` 以 `setInterval` POST `/api/v1/nodes/:id/heartbeat`，不写 `task_run`、不扫 Lease。

在 `governance`、`node-agent`、`web-legacy`、`docs` 范围内检索 `sweep|setInterval`（排除 `node_modules` / `.git`）得到 **59** 处，与自述「全库 59 处」（排除 `.tasks`、`node_modules`、`.git`）数量一致。活文件清单中的行号均能逐条对上，包括 `dispatch.ts:314/:316/:714`、`outbox.ts:66`、`node-agent.mjs:869-871`、`resident.mjs:183`、测试与文档转述。以上均不是「节点离线且 Lease 到期时收口 TaskRun」的控制面 sweep，**不影响选项 3 的结论**。

### 3.3 开放项与 Q4、OQ-52

- L110 将 `:281`「TERMINATED_UNCERTAIN 一期不写入」与本页选项 3（:52、:54-58）「一期首次写入」列为开放项，引用正确，未擅自关闭。
- L116 **DRAFT-ARC-OQ-01 = OQ-52**。依据 `:89`「**H-4** | **OQ-50=10s / OQ-51=30s**」为 `adopted-decisions.md` 中最大正式号（该文件其它 OQ 为 28/30/42 等，均小于 51），成立。QA 报告 `:185`/`:189` 原文确是预告而非占用。
- 全局 `OQ-52` 命中：本方案页 L116-120；上一轮 QA 报告预告；以及 `evidence-qa-sec03-20261113\sandbox-wt` 下的同文副本。无第二议题争用该号，无 OQ-53。
- Q4 出处：`:281` 原文见上；`architecture-design-package.md:117` 原文确为「超宽限记 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`」，并非「一期不写入」。引用准确。L3「正式 OQ 号待 Manager 发」原文未改，由 17:49 注落地。

---

## 4. H-12 修订注与 `node-agent.mjs` 行号

H-12:38 原文仍为：「超过宽限（OQ-50=10 秒，H-4）自动升级 SP3，并记 `TERMINATED_UNCERTAIN`；证据截止仍为 OQ-51=30 秒。」未被改写。

修订注（L103）称该单段宽限已由 D-20（decision-log `:286-289`，记载为 li 2026-11-13 17:31 确认）改为两段 10s（SP1→10s→SP2 shutdown→10s→SP3，与 `node-agent.mjs:52-53` 一致）。D-20 出处正确，语义与代码一致。

代码实际行号与值（工作区 `node-agent/node-agent.mjs`，与上一轮相同）：

```
50|// H-12 / TC-RUN-08：SP2 shutdown 后等待进程退出的宽限；超时自动升级 SP3。
51|const TERMINATION_GRACE_MS = Number(process.env.DSH_TERMINATION_GRACE_MS ?? 10000);
52|// TC-RUN-09：SP1 停止标志后等待多久自动进入 SP2；……
53|const SP1_STOP_GRACE_MS = Number(process.env.DSH_SP1_STOP_GRACE_MS ?? 10000);
```

`:52-53` 只覆盖 SP1 停止宽限的注释+常量；SP2 终止宽限在 `:51`。自述承认修订注仍按 Manager 所给句子引 `:52-53`，属实。

**判断：需要追加一行精确行号更正注（建议，非阻断）。** 推荐写明「常量在 `:51` 与 `:53`，`:52` 是注释」。不必改 L103 已写正文。

---

## 5. 条件 / 注记 / 建议后续

**阻断条件：无。**

建议后续（非阻断）：

1. 架构师在 `h12-h13-execution-and-review-gate.md` 末尾追加一行：两段 10s 常量位于 `node-agent.mjs:51` 与 `:53`，`:52` 为注释。

注记：

1. 草稿 17:48 将「分歧 C」误写为「分岔 C」。
2. U+FFFD 勘误可接受；精确损坏形态是「仓」→ `d` + 两个 `EF BF BD`，「库」仍在。
3. 上一轮按工作区判断 :129 过时，对 HEAD 不成立；本注已纠正。TC-RUN-09b 的 409 仍仅在工作区，尚未提交。
4. `OQ-52` 在 SEC 证据沙箱 `sandbox-wt` 中有副本，不是另一次编号占用。
5. decision-log 仍为工作区未提交版本（哈希与上一轮相同）。

---

## 6. 命令与环境摘要

- 主机 `DESKTOP-FM5A8SQ`（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`）；`chcp 65001`；未用 `>` 写文件。
- `git rev-parse HEAD` → `3c1ed6f13e196fb191a02134ed87810a2e46baff`；`git log d600471..HEAD` 仅 `3c1ed6f`。
- `git show HEAD:governance/src/tasks.ts` 写入临时文件后按 UTF-8 拆行（77 行）；工作区同文件亦 77 行。
- SHA256 / 前缀 / BOM / 换行 / U+FFFD 定位由 Python 对原始字节计算。
- `rg` 检索 `OQ-52`、`OQ-\d+`、`sweep|setInterval`（排除 `.git` / `node_modules`；计数在 `governance`/`node-agent`/`web-legacy`/`docs` 得 59 处）。

本报告一次写成，UTF-8 无 BOM，LF 换行。
