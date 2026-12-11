# QA 补验：FLT 文档更正注补充（2026-11-13 18:40 节）

- 时间：2026-11-13 18:38–18:45（Asia/Shanghai）
- 结论：**PASS**（2026-11-13 有条件 PASS 的两条条件都已解除；上一份报告是 `flt-doc-correction-note-reverify-2026-11-13.md`，SHA256 21DEE32B…1180）
- 被验文件：`.tasks/review/EAAGP-004-v2/pd-flt/tc-flt-2026-11-13.md`
- HEAD：`0e18fa5`（2026-11-13 18:37:18 +0800，GW P1-01/P1-02）。这个提交没有动被验文件。

## 证据

1. 文件现为 22956 字节，SHA256 `229BA96D7D699B8454F9E5F58B796C4BEB2205B6851023A99DD1AB7BF04C401E`，与 FLT 自报的一致。
2. 备份 `tc-flt-2026-11-13.md.bak-20261113-1840` 为 21087 字节，SHA256 `59A7EFB19A4026F54DA4116B020ECCAC40D6BF3E82D16188277C911CFAA9C2FC`。现文件前 21087 字节与备份逐字节相同，说明只做了追加。
3. 编码：严格 UTF-8 解码通过，没有 BOM，没有 CR，以 LF 结尾。
4. 追加的节是「更正注补充（2026-11-13 18:40）」，共 4 条：
   - 条件 1（计数口径）已满足：写明 146/146 只对应 `3c1ed6f`，当前口径为 `390e113`/`bec2b40` 已跟踪 22 个测试文件，`--test-concurrency=1` 跑出 147/147。工作区数字只作附注。
   - 条件 2（L196 的 13 个失败）已满足：注明是默认并发下的环境波动，串行跑为 254/254。
   - 快照目录位置的更正与实际一致：`%TEMP%\flt-gov-head-test` 存在，下面有 `governance` 和 `test-output.txt`。
   - 日志路径（上一份报告的建议）已满足，证据目录 `pd-flt/evidence-flt-tc-correction-20261113/` 里有两份日志：
     - `head-3c1ed6f-tracked-146.txt`：65120 字节，SHA256 `34EC293DE1F15EB8C61D8C4179D99BE36E523A7A7E5920EC824F8B1DBEADC30B`。文末汇总为 tests 146 / pass 146 / fail 0。
     - `dirty-worktree-default-concurrency-254.txt`：103724 字节，SHA256 `A294B0DC34AFE1ECE28A23DB7C275C75F1F0146EFA80DA560F42E43B000F8335`。汇总为 tests 254 / pass 241 / fail 13，日志里有 13 处 `test at` 失败位置。
5. 两份日志的字节数和 SHA256 都与追加节里写的一致。

## 备注

- 本次只读复验，没有改动被验文件，没有 commit。