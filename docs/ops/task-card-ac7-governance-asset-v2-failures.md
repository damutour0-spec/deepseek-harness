# 任务卡：修复 Governance `p1-tool-asset-v2` 7 项既有失败

- 发起：2026-12-10（CST）
- 负责人：**A/C 线 Owner**（开发主责）+ 独立 QA 复核
- 来源：`integration-acceptance-20261210.md` §5.2/§5.3
- 性质：**既有缺陷修复**，不是本次 integration 合并引入
- 不得通过删除/跳过测试关闭

## 1. 现象
- 文件：`governance/test/p1-tool-asset-v2.test.mjs`
- 合并后主线：1747 tests / 1740 pass / **7 fail**
- 合并前主线 `c367105`：1723 / 1716 / **同 7 fail** → **0 新增失败**
- 7 项失败：
  1. MCP Server / Tool 资产 freeze 前契约校验 + freeze 后类型投影 + digest 复算
  2. `asset-types/:code/validate`：Tool v2 / MCP Server v1 真校验（skeleton=false）
  3. mock 全链：RolePackage 精确版本 → BuildArtifact → ReleaseManifest/SessionManifest TOOL Entry
  4. QMS mock 运行时：tools/list + tools/call 经 PDP 放行 + 审计/调用落行
  5. 权限负向：无 Grant / 无 permissionRef / 跨租户 / PDP 显式 DENY / Manifest 无 Entry 全部 DENY
  6. ERP 兼容：permissionRef→PDP 映射逐字不变；qms 资源不与 erp 串台
  7. tool_invocations 缺口：P0 0 行 → P1 全链后至少 1 行 SUCCEEDED

## 2. 已定位根因（待 Owner 确认）
- 用例以 `canonicalKind: "mcp-server"` 创建 MCP Server 资产
- 当前 `CANONICAL_ASSET_KINDS` **不含 `mcp-server`**（仅 skill/tool/ontology/knowledge/preset/agent/dataProduct/schema/context）
- 结果：422/404 级联失败，后续断言全部不成立

## 3. 修复选项（Owner 裁定，二选一）
### A. 产品确需 `mcp-server` 作为独立资产类型
- 在 `CANONICAL_ASSET_KINDS` 及相关契约/投影/digest/校验器加入 `mcp-server`
- 更新 asset-types、BuildArtifact、ReleaseManifest/SessionManifest TOOL Entry、PDP 映射
- 同步契约/ADR 与测试夹具

### B. `mcp-server` 不是独立 canonical kind（仅 Tool 的展示/子类型）
- 修正测试夹具，改用合法 `canonicalKind`（如 `tool`）并保留 MCP Server 语义断言
- **不得删除失败用例或改断言绕过**

> 无论 A/B，必须以产品契约/需求为准，不得为“测试变绿”而放宽实现。

## 4. 验收标准
1. `p1-tool-asset-v2.test.mjs` 全部通过（或按契约拆分后的等价套件全绿）
2. `governance npm test`：无新增失败；目标 7 项清零
3. `governance build`/tsc 0 error
4. 相关回归：asset-types、BuildArtifact、ReleaseManifest、PDP、QMS/ERP mock 全绿
5. 不删除/不 skip/不 `.only`/不放宽断言
6. 证据：测试命令与结果、根因说明、改动 diff、回滚点

## 5. 约束
- 只改 A/C 线负责范围；不碰 B-1 节点/session 路由
- 不改生产 env/DB/准入
- 不 force-push/rebase 已推主线
- 修复分支独立 worktree；PR 列 Requirement ID/测试/证据/未覆盖项

## 6. 交付
- 修复 commit + PR
- 回归报告（7 项清零）
- 更新 `integration-acceptance-20261210.md` §6.4 状态为 CLOSED
- 交独立 QA 复核
