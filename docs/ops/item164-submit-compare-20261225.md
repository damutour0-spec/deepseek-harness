# item 164 ①：Grant 提交路径 release 列回读比较加固（2026-12-25）

- 背景：Owner 2026-12-25 判定 item 164 ①「提交路径比较加固」需 B 线明确；A/C 复核指出 `submitGrantInTx` 在 `loadPinnedRevision` 后未比较 Grant release 列与回读值（仅 `void pinned`）；item 164 在①明确前保持开放
- 分支：`fix/item164-submit-compare-20261225`；基线 `96f2df1`（PR #164 已合）

## 1. 修改
- `governance/src/market/grant.ts` `submitGrantInTx`：在 `loadPinnedRevision` 之后、创建审批/PENDING_APPROVAL 之前增加比较：
  - `row.release_id !== pinned.release_id` 或 `row.release_content_digest !== pinned.release_content_digest`
  - → `409 GRANT_AUTHORITY_DIGEST_MISMATCH`（`authorityRefusal`，`authorityReconciled:true`、`claimedDigestAccepted:false`、`storedReleaseId/storedDigest` + `authoritativeReleaseId/authoritativeDigest`）
  - 不进入 PENDING_APPROVAL、不创建审批、不改写 Grant release 列/历史 digest
- 行为与 **激活路径** 的同类比较一致（激活路径原已实现）；提交路径补齐同一不变量。
- 不改 `grant-api.ts` 路由/错误映射（复用既有 `respondFailure`）；不改迁移/开关/生产。

## 2. 测试
- `governance/test/gapc-p0-04-grant-authority.test.mjs` 新增：
  - 创建 DRAFT → 篡改 `market_grant.release_content_digest` 为 `sha256:bbbb…` → `POST .../submit`
  - 断言 `409 GRANT_AUTHORITY_DIGEST_MISMATCH`；details `authorityReconciled=true`、`claimedDigestAccepted=false`、`storedDigest=sha256:bbb…`、`authoritativeDigest=SERVER_DIGEST`
  - Grant 仍 `DRAFT`、`approval_id=null`
- 运行：`npx tsc --noEmit` PASS；`gapc-p0-04-grant-authority.test.mjs` **11/11 PASS**
- NOT RUN：生产写入/MARKET/真实审批；本 PR 不部署

## 3. item 164 三项状态
| 项 | 状态 |
|---|---|
| ① 提交路径回读比较加固 | **本 PR 完成**（提交+激活一致） |
| ② 历史 `required_approver_count=1` 口径 | PR #164（96f2df1）已合：Grant 激活仍需 2 名不同批准人；历史 1 票 APPROVED 不能激活；listing 历史发布沿用 P1 兼容（如需追溯强制 2 另立变更） |
| ③ 四眼/审计确认 | PR #164 已合；A/C 复核 PASS（item 164 ②③ 已达成） |

- item 164 可在本 PR 合并 + A/C 复核后关闭；**关闭前仍需满足 MARKET/准入硬门**
- 回滚：revert 本 PR；无迁移/无数据变更
