# QA 复核：RUN 的 README 更正注和 TC-RUN-11 方案（只读）

- 时间：2026-11-13 18:57（Asia/Shanghai）
- HEAD：`c15c308`（2026-11-13 18:51:06 +0800）。这个提交已把 README `FC3CEA12…852DBA59` 入库，与 QA 整份核对的结果一致。

## 1. README 更正注：PASS

- `governance/README.md` 现为 8437 字节，102 行，SHA256 `2C137250A37D8986FE7909C4E81EC50719CBD2C5AB70D5523BB0F540CC1601FC`。
- 备份 `README.md.bak-20261113-run10-errata` 的 SHA256 为 `FC3CEA12…852DBA59`（8278 字节），就是新文件的前 8278 字节，逐字节相同。
- 编码：严格 UTF-8，没有 BOM，没有 CR，以 LF 结尾。
- `git diff --numstat HEAD` 输出 `2	0`：新增一个空行和一行更正，没有删除。
- 更正内容与实际一致：第 73 行就是 `- [x] M2-4 任务生命周期（`src/tasks.ts`）`。
- 可以单独提交 `governance/README.md`，以 `2C137250…01FC` 为准，备份不要提交。

## 2. TC-RUN-11 方案：PASS（文档可入库）

- 方案文件是 `.tasks/review/EAAGP-004-v2/run-tc11-web-legacy-tasks-plan-2026-11-13.md`，6384 字节，SHA256 `D5630B722630915F03B7B749271EF79BCD71D98B0EDBAB6C303567C2C4CC6A45`，与 RUN 自报一致。
- 选 X 还是 Y 由 Manager 裁定，QA 不替它做选择。
- 抽查的引用都成立：
  - `Tasks.tsx:8`、`:19`、`:21-23` 用的是旧 `/tasks`。
  - 路由在 `App.tsx:40`、`:122`。
  - `fleet-v1.ts:503-507` 里 pause、paused、resume 一律返回 409 `PAUSE_NOT_SUPPORTED`。
  - `fleet-v1.ts:566` 有 archive。
  - `task-run-state.ts:35`：ARCHIVED 只能从终态转入。
  - `api.ts:4-6` 会带上 Bearer。
  - `CrudPage.tsx:54` 在拿到的不是数组时显示空表，所以方案 X 必须加 `listPath`。
- 核实了「没有代码改动」：`Tasks.tsx` 和 `App.tsx` 都不在 git status 里。
- 注意：方案里写的 `vite.config.ts:9`、`:11` 对应的是工作区版本，也就是 GW 第二轮还没提交的改动。HEAD 里对应的是 `:7`、`:9`。GW 第二轮也在改 `vite.config.ts`。如果裁定走 Y，并且要删 `/tasks` 代理，要先等 GW 第二轮提交，再按当时的行号改，免得两张卡改冲突。

本次只读复核，没有 commit。