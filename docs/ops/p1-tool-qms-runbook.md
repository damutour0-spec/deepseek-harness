# Runbook：P1 QMS Tool（mock → 真实 QMS）切换

- 状态：**P1-2（2026-11-25）**；当前只有 mock，真实 QMS **NOT RUN**（D6 未决）
- 适用范围：`qms.search_quality_records`（只读）MCP Tool 的部署/验证/切换/回滚
- 关联：
  [`phase2-p1-tool-model.md`](../contracts/phase2-p1-tool-model.md)、
  [`phase2-p1-tool-implementation-notes.md`](../contracts/phase2-p1-tool-implementation-notes.md)、
  [`phase2-p1-scenario-b-qms-quality-records.md`](../contracts/phase2-p1-scenario-b-qms-quality-records.md)

> 切换的真实边界：mock Adapter 通过 ≠ 真实 QMS 验收。D6（QMS 可用性/授权/数据）未确认前，
> 场景 B 只能标记 **NOT RUN**，不得用 mock 证据替代。

## 1. 组件与配置

| 组件 | 位置 | 说明 |
|---|---|---|
| Tool 内容/Adapter | `governance/src/integrations/qms-tool-adapter.ts` | `eaagp.tool/v2` 内容、只读 mock、真实 Adapter 接口 |
| MCP 运行时 | `governance/src/integrations/qms-mcp-server.ts` | JSON-RPC 子集 + Session/Grant/PDP/tool_invocations |
| Tool 校验/freeze | `governance/src/tools/tool-contract.ts`、`tool-lifecycle.ts` | 复用 `/api/v1/assets/:id/versions` |
| 构建 | `governance/src/tools/tool-delivery.ts` | `POST /api/v1/tool-build-artifacts` |
| 迁移 | `governance/db/migration-v58-p1-asset-types.sql` | 类型/版本/tool_invocations 列 |

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `QMS_ADAPTER_MODE` | `mock` | `mock` = 固定夹具；`qms` = 真实（**P1-2 未实现，直接失败**） |
| `QMS_MCP_ENABLED` | 未使用 | 预留给 HTTP 传输装配；本卡只交付运行时模块 |
| `DATABASE_URL` / 治理 DB | 部署值 | `authorization_decisions` / `tool_invocations` 写入所需 |

## 2. 切换前检查（mock 基线）

```powershell
cd governance
node --import tsx --test test/p1-tool-asset-v2.test.mjs
```

必须全绿，并保留四段 `[evidence]` 输出：

1. `dependency_manifest.tools`（精确版本/digest/runtimeToolName/permissionRef）
2. `ReleaseManifest TOOL entry`（GATEWAY / schemaDigest / riskClass）
3. `SessionManifest TOOL entry`（签名覆盖 / 精确版本）
4. `tool_invocations row`（tenant/session/task/tool/decision/result/digest）

## 3. mock 链路的资产/会话准备（与测试同口径）

1. 创建 `mcp-server-qms` 资产，freeze `eaagp.mcp-server/v1`（`serverName=qms`，`toolAllowlist` 含
   `qms.search_quality_records`，`endpointRef/secretRef` 只存引用）。
2. 创建 `tool.qms.search_quality_records`，freeze `eaagp.tool/v2`：
   `provider.assetVersionId=mcp-server-qms@<ver>`、`security.permissionRef=qms.tool.invoke`、
   `security.riskClass=READ`、input/output digest 由 schema 复算。
3. 发布（同 `content_digest` 的 passed 评估）；RolePackage `assets.tools` 引用精确版本；
   `POST /api/v1/tool-build-artifacts` 生成 `dependency_manifest.tools`。
4. ReleaseManifest / SessionManifest 使用既有 P0 签发链；Grant `allowedCapabilities.tools`
   仅授予 `<toolId>@<version>`。
5. PDP 策略种子（部署环境）：

```sql
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('qms-operator', 'qms-tool:*', 'qms.tool.invoke', NULL, 'allow');
```

> 策略写入属 SEC 治理动作；生产必须走审批/审计，不得在 runbook 中直接执行未审批 SQL。

## 4. 切换到真实 QMS（D6 确认后）

前置：真实系统地址、只读账号、网络策略、数据字典、QMS API 契约与限流；Secret Store 中
`secret.qms-mcp-credential` 已配置；`endpoint.qms-mcp` 已由运维登记。

步骤：

1. 实现 `QmsQualityRecordAdapter`（`governance/src/integrations/qms-tool-adapter.ts`）：
   - 只读 `searchRecords(query)`；禁止写；超时/限流/错误映射到 `QmsAdapterError`；
   - 只从 `endpointRef/secretRef` 解析连接，secret 原文不进日志/审计/响应；
   - 输出必须满足 `eaagp.qms-quality-records/v1`（`items/total`）。
2. 在 `createQmsAdapterFromEnv` 的 `qms` 分支返回真实 Adapter（不得改变 MCP 运行时/PDP/tool_invocations 语义）。
3. 提升 Provider/Tool 版本：`mcp-server-qms@<new>` + `tool.qms.search_quality_records@<new>`；
   重新校验 input/output digest 与 provider 引用；旧版本保留只读。
4. 更新 RolePackage 精确版本 → 重建 BuildArtifact → 重新签发 ReleaseManifest/SessionManifest。
5. 设置 `QMS_ADAPTER_MODE=qms` 并重启承载 MCP 的进程（节点/网关按部署拓扑）。
6. 验证（逐项留证）：
   - `tools/list` 只暴露 `qms.search_quality_records`，`_meta.contentDigest` 与新版本一致；
   - 一次只读调用：`adapterMode=qms`；`authorization_decisions` PERMIT；
     `tool_invocations` SUCCEEDED 且 `result_digest` 可复算；
   - 无 Grant / 跨租户 / PDP DENY：三次调用均为 DENY 且不触达真实 QMS；
   - 真实 QMS 错误（超时/认证失败）→ 工具返回错误，`tool_invocations` FAILED；
   - 审计中不出现 endpoint/账号/secret 原文。
7. 切回：`QMS_ADAPTER_MODE=mock` + 重启即可；已产生的决策/调用台账保留。

## 5. 回滚

- 运行时：切回 `QMS_ADAPTER_MODE=mock`（或停用 MCP 注册）。
- 资产：RolePackage 引用回旧精确版本 → 重建/重签；不删除旧版本、不改历史 Manifest。
- 迁移：按 `migration-v58-p1-asset-types.sql` 末尾注释回滚（仅停用 P1 路由后）；保留审计/调用行。
- 事故排查顺序：
  1. `authorization_decisions` 是否有该 `request_id` 行（无 → 请求未进入工具门/PDP 故障）；
  2. `tool_invocations` 是否存在 SUCCEEDED/FAILED/DENIED 行（无 → task/session 上下文缺失或台账写失败）；
  3. `SessionManifest` TOOL Entry 的 `ref/version/digest` 与 AssetVersion 是否一致；
  4. PDP 策略 `qms-tool:*` / `qms.tool.invoke` 是否命中（`reason=NO_MATCHING_POLICY` → 策略缺失）；
  5. 真实 QMS：仅看 Adapter 错误码与超时，不打印 secret。

## 6. 已知限制

- 真实 QMS 接入、认证、数据映射、限流与写操作：**NOT RUN**；
- 节点侧 `mcp__qms__*` 映射与 `permission-pep` QMS 白名单未在本卡实现（T-04/T-05）；
- `runtime_audit_event` 未建（P1-7）；当前审计证据为 `authorization_decisions` + `tool_invocations`；
- 本 runbook 不覆盖生产 DB 迁移执行/回滚演练（需运维审批与变更窗口）。
