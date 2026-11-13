# QA 整份核对：governance/README.md（提交前）

- 时间：2026-11-13 18:50（Asia/Shanghai）
- 结论：**PASS**，可以整份单独提交。
- HEAD：`6f77d45`（2026-11-13 18:49:10 +0800，TC-RUN-10 已入库）
- 前置：RUN-10 已 PASS（见 `run-tc10-decision-log-condition-clear-2026-11-13.md`）；AUTO-02b/02c 已 PASS（见 `auto-tc02b-02c-reverify-2026-11-13.md`，78BBB9A7…6900）。

## 证据

1. `governance/README.md` 为 8278 字节，SHA256 `FC3CEA1265951BD77C177891E37E893F42E557E4DE30D58EDD7264EF852DBA59`。与 RUN-10 和 AUTO-02b/02c 两次复验时记录的值一致，中间没有再改动过。
2. 编码：严格 UTF-8 解码通过，没有 BOM，没有 CR，以 LF 结尾。
3. `git -c core.autocrlf=false diff --numstat HEAD -- governance/README.md` 输出 `31	0`，即只新增 31 行、没有删除。共两个 hunk，三处新增：
   - AUTO（TC-AUTO-02b）：插在原第 41 行后，共 4 行，是错误码登记 `TOOL_STATE_AUDIT_FAILED`（500，fail-closed）、`TOOL_STATE_CONFLICT`（409）以及并发路径的其余判定。内容与 AUTO-02b/02c 的实现和 QA 复验结论一致。这一处是插在中间，不在文末，但只有新增，原有行没动。
   - GW：在文末新增「## 测试」一节，说明全量测试必须加 `--test-concurrency=1`，并给出命令。
   - RUN（TC-RUN-10）：在文末新增下线注，写明旧 `/tasks` 统一返回 410 `DEPRECATED_ENDPOINT`。
4. 新增内容里没有出现其他模块未经复验的改动。

## 建议（不阻断）

- RUN 下线注里写的是「原条目见本文件 README:69」，但 AUTO 在前面插了 4 行之后，那一条（`- [x] M2-4 任务生命周期`）现在在第 73 行。以后补注时可以改成用条目名称引用。

## 提交

- 只提交 `governance/README.md`，SHA256 以 `FC3CEA12…852DBA59` 为准。
- AUTO-02b/02c 另外提交 `governance/src/automation/dispatch.ts` 和 `governance/test/automation-dispatch.test.mjs`，不要带上 `migrations.mjs` 里的 skill-manifest 那一行。

本次只读核对，没有 commit。