# QA 核对：TC-RUN-10 决策日志补记（解除条件）

- 时间：2026-11-13 18:48（Asia/Shanghai）
- 结论：**PASS**。TC-RUN-10 唯一的条件（方案 B 没有记入 decision-log）已经解除，TC-RUN-10 由有条件 PASS 改为 **PASS**。原报告是 `run-tc10-legacy-tasks-410-reverify-2026-11-13.md`（33B7D50D…CF10），更正注是 `…-errata.md`（B2354077…F2DB）。
- HEAD：`64ed781`（2026-11-13 18:39:49 +0800）

## 证据

1. `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`：
   - 现为 29196 字节，SHA256 `3FB189A109D80C691C5E39EA8343560A1D33A2F2A08148EB52A1CEF2A1F5EAEE`。
   - 严格 UTF-8 解码通过，没有 BOM，没有 CR，以 LF 结尾。
2. 备份 `decision-log-2026-11-13.md.bak-20261113-1845`：
   - 27900 字节，SHA256 `8575B8381DE8F70DD055D2BBD7A85B2B003D8E4CEE66A737B17145BAE1547A26`。
   - git blob `4853c17464d1dfb685480240b39f13c551e167e6`，与 HEAD 中这个文件的 blob 相同。
3. 现文件前 27900 字节与备份逐字节相同。只在文末追加了 1296 字节，原有内容（包括第 297 行）都没改。
4. 追加的节是「Manager 裁定补记 2026-11-13 TC-RUN-10」，由 Manager 自己记入，不是转述：
   - 18:11 方案 B 的裁定：一期下线 5 条旧路由，一律返回 410 DEPRECATED_ENDPOINT，错误体为 `{error:{code,message,requestId}}`。鉴权先执行（匿名 401，已认证 410）。不查库，不读 body，不改状态。09b 的 409 测试改为断言 410。原文写明第 297 行的「待裁定」以这一条为准。这些内容与 QA 复验时看到的实现一致。
   - 本卡范围：不改 `Tasks.tsx`，也不改 `index.ts`。现在这是 Manager 的裁定，不再是 RUN 的转述。
   - 新开 TC-RUN-11，处理 web-legacy 的 `Tasks.tsx`，与 QA 的建议一致。
   - 记账口径：测试计数写成「HEAD 已跟踪测试 + 提交号 + 命令」；证据日志用 UTF-8 无 BOM，不用 `>` 重定向。

## 可提交

- RUN-10 的代码和技术方案清单见原报告。
- 决策日志以 `3FB189A1…EAEE` 为准，备份不要提交。
- `governance/README.md` 仍等 AUTO-02b/02c 复验通过后，由 QA 整份核对一次。

本次只读核对，没有 commit。