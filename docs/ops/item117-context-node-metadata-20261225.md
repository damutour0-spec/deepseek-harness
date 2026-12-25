# item 117：CONTEXT node metadata 回显（node-agent；M4 节点联调跟踪）

- Owner 判定：item 117 归入 **M4 节点联调跟踪项**（不阻断 M3；非 MARKET 硬前置）
- 背景：`ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE` 记录节点侧 `session-protocol.mjs` 的 CONTEXT metadata 白名单未含新增的 `verificationDigest` / `evaluationRunId`；治理面 Manifest 五项完整，节点 `materialized=false` 只登记引用；如需节点 `loaded[].reference.metadata` 回显验证结果，需节点任务
- B 线 12-25 提前启动；分支 `fix/followups-117-161-164-20261225`

## 1. 实现
- `node-agent/session-protocol.mjs`
  - `REFERENCE_ENTRY_METADATA_KEYS.CONTEXT` 白名单增加 **`verificationDigest`**、**`evaluationRunId`**（仅引用，不含正文/secret；未知键仍丢弃）
  - `verificationDigest` 必须 `sha256:<64hex>`（`assertDigest` → `MF_BAD_DIGEST`）；`evaluationRunId` 必须非空字符串
  - **2026-12-25 错误码统一（A/C 观察）**：空 `evaluationRunId` 改为 `code` → **`MF_INVALID_CONTEXT_ENTRY`**，与 governance 的 `MF_INVALID_CONTEXT_ENTRY` 同口径（不再用 `MF_INVALID_ENTRY`）
  - 不改变 `materialized=false`/`registered=true`/无 `path`/不落正文的 REFERENCE 登记语义；不改变 digest/签名/Metadata 8KiB 上限
- 不改治理面/Manifest 签名/迁移；不改 node-agent 其他路径

## 2. 测试
- `node-agent/test/knowledge-reference.test.mjs` 新增：
  - CONTEXT metadata 含 `verificationDigest`/`evaluationRunId` → 归一化后回显；`unknownKey` 丢弃
  - 非法 digest → `MF_BAD_DIGEST`；空 `evaluationRunId` → **`MF_INVALID_CONTEXT_ENTRY`**
- 运行：`node --test node-agent/test/knowledge-reference.test.mjs` **9/9 PASS**
- NOT RUN：真实节点部署/重启；window1 不含 node-agent 更新（生产节点仍旧版）；M4 联调窗口另行验证
- 2026-12-25 提前启动：错误码统一已补；仍需 M4 真机/隔离库/PG16/真实引擎复跑

## 3. 结论/边界
- item 117：**node-agent 代码/测试已完成；M4 节点联调跟踪**；需在 M4/节点升级窗口部署 node-agent 后做真机回显验证
- 不在 window1/生产 window 内；不改生产；回滚 revert 即可
