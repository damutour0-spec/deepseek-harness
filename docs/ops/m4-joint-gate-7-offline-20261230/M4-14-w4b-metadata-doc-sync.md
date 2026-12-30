# M4-14：W4-B 离线 Harness 元数据漂移修正与文档状态同步（E0 纯离线闭环）

## 1. 原盘点条款
- **来源**：`01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` §1 `M4-14`、§2.4、§4 `C-03`/`C-04`。
- **原缺口**：
  1. `.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/scripts/w4b-dsh-harness.mjs` 静态向 `09-step6-dsh.json` 输出旧镜像 `43d4638d` 与 PR #197 `CONFIRMED_PRODUCT_CODE_GAP` 文案；
  2. 盘点报告指出 `09-step6-dsh.json` 中 `f4RuntimeDisclosure.mandatoryDisclosure` 存在中文编码乱码风险；
  3. `docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md` §7 停留在 PR #197 未合并、F6 NOT RUN 的历史状态。

## 2. 编码核查事实与本次修正产出
- **编码根因实证**：对仓内 `w4b-contracts.mjs`、`w4b-provenance-lock.json`、`09-step6-dsh-w4b.schema.json` 及只读封存原件 `evidence-w4b-formal-f6-attempt3-20261229/final-evidence/evidence/09-step6-dsh.json` 做 UTF-8 原始字节核验（`Buffer.from(..., 'utf8').toString('hex')`）：原文 `仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap` 均为合法无 BOM UTF-8（首字节 `e4bb8520...`），无文件损坏；盘点期在 Windows PowerShell 5.1 终端看到的乱码源自 CP936/GBK 默认解码 UTF-8。本次在保留精确中文 UTF-8 文本的基础上，新增无 BOM/零 `\uFFFD` 编码校验器 `validateMandatoryDisclosureEncoding()` 以及 `mandatoryDisclosureEncoding: "utf-8"` 与 `mandatoryDisclosureAscii` 辅助字段，彻底消除跨终端乱码歧义。
- **仓内改动清单（严禁改写任何已封存历史证据原件与 `operator-witness.json` PENDING）**：
  1. `.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/w4b-contracts.mjs`：新增 `W4B_POST_PR198_LAB_IMAGE_*`（`0e635180…`）、`ERP_FOUR_NULL_PRODUCT_GAP_RESOLVED`、`resolveW4bGovernanceImageMetadata()`、`resolveW4bProductGapDisclosure()`、`validateMandatoryDisclosureEncoding()`；保留历史 `43d4638d` 与 `830ec81c` 常量零破坏。
  2. `.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/scripts/w4b-dsh-harness.mjs`：支持 `--governance-image-tag`/`--governance-image-id`/`--governance-image-commit`（及对应 `W4B_GOVERNANCE_IMAGE_*` 环境变量），默认对齐 PR #198 后 `0e635180…`；根据 `evaluateDualQmsErpClosedLoop` 实测结果动态产出 `productGapDisclosure`（通过时标 `RESOLVED_BY_PR198`，仅真实阻塞时标 `CONFIRMED_PRODUCT_CODE_GAP`）；输出 `mandatoryDisclosureEncoding` 与 `mandatoryDisclosureAscii`。
  3. `.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/evidence-schema/09-step6-dsh-w4b.schema.json`：允许 `governanceImage.id` 匹配标准 `^sha256:[0-9a-f]{64}$`（不再写死旧 `43d4638d`），同时继续锁死 `productionRollbackId = 830ec81c…`；增加 UTF-8/ASCII 披露字段定义。
  4. `.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/w4b-provenance-lock.json`：追加 `postPr197AuditSync` 节点，按事实记录 PR #197 (`bb36cd09`) / #198 (`611b85aa`) / #199 (`7f4b7b0e`) 已合并与 W4-B F6 attempt3 Owner 验收（`e4399`）。
  5. `docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md`：保留 §1–§7 历史原件不篡改，顶部加同步指针并在文末追加 **§8 后续审计事实同步（2026-12-30，M4-14）**。
  6. `governance/test/item221-w4b-offline-scaffold.test.mjs`：新增 M4-14 专项单测，验证动态镜像元数据、动态 `productGapDisclosure`（PR #198 后 PASS vs 旧镜像 blocked）、UTF-8 编码守卫、schema/provenance/ops-doc §8 对齐。

## 3. 执行命令与验证结果
- `cd governance && node --import tsx --test test/item221-w4b-offline-scaffold.test.mjs` → **14/14 PASS**（含 `verify-w4b-offline.mjs` 全量 LF/无 BOM/语法/红扫/AC-2 守卫全绿，0 findings）。

## 4. 证据等级、未覆盖边界与残余事项
- **证据等级**：**E0**（纯离线脚本、Schema、单测与文档审计事实同步）。
- **不可触碰与未覆盖边界**：
  - 已封存 `item182-lab-draft/evidence-w4b-formal-f6-attempt3-20261229/` 原件与 `operator-witness.json`（PENDING）保持 **100% 只读零改写**；
  - 本次未重新开启 W4-B 隔离 LAB 窗口；真实商业 LLM（M4-13）、N6 两项（M4-11）与 D2（M4-08）仍为 NOT RUN。
- **验收标准**：`item221-w4b-offline-scaffold.test.mjs` 14/14 PASS、`verify-w4b-offline.mjs` exit 0 且无 CRLF/BOM，已封存证据零改动。
