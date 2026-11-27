# P1-20 场景 B 端到端执行安排（QMS 真实工具链）

- 责任：**Manager（Lead）执行**；节点操作需 Human/节点 Agent 窗口配合
- 关联需求：P1-9 场景 B（`docs/requirements/` P1 场景 B）；P1-2 工具治理链；P1-14 QMS 真实后端；P1-16 QMS MCP 生产装配；P1-19 节点 RIT
- 当前状态（2026-11-27）：
  - ✅ QMS MySQL 只读后端（`eaagp_ro`，真实数据 3 条样例已验）
  - ✅ `mcp-server-qms@1.0.0`（FROZEN，digest `sha256:ab131ec1…`）
  - ✅ `tool.qms.search_quality_records@1.0.1`（**PUBLISHED**，digest `sha256:80039f36…`，评估 `aer.1795745618920`）
  - ✅ 节点 RIT（runtime.identity.issue PERMIT，scope `qms.tool.invoke`）
  - 🔲 场景 B 会话链（本卡）

## 1. 角色与包（Manager）
1. `POST /api/v1/roles` 创建 `role.qms-e2e`（name/tenant=tenant-a）
2. `POST /api/v1/roles/role.qms-e2e/packages`：
   ```json
   {"versionLabel":"1.0.0",
    "assets":{"tools":[{"versionId":"tool.qms.search_quality_records@1.0.1"}]},
    "policies":{},"evaluation":{}}
   ```
   期望：`role.qms-e2e@1.0.0`，content_digest 记录
3. `POST /api/v1/build-artifacts` `{"rolePackageId":"role.qms-e2e@1.0.0"}`
   - 期望 `dependency_manifest.tools[0].version=1.0.1`、digest=`80039f36…`
   - 记录 `artifactId`、`content_digest`

## 2. 工件评估 + 发布（Manager）
4. `POST /api/v1/evaluation-runs` `{"artifactId":"<id>","datasetVersion":"p1-20-e2e"}`
   - 期望 `status=passed`（闭包/签名/策略/工具绑定检查）
5. `POST /api/v1/package-releases` `{"artifactId":"<id>","targetSelector":{}}`
6. `POST /api/v1/package-releases/<releaseId>/approve`（admin JWT 作为批准人；要求同 digest 的 passed 工件评估）
7. 状态推进：`/canary` → `/online-evaluate` → `/rollout` → `/activate`（按状态机顺序；每步记录）

## 3. ReleaseManifest（Manager）
8. `POST /api/v1/releases/<releaseId>/release-manifests` `{}`
   - 验收：ReleaseManifest TOOL Entry `version=1.0.1`、`digest=80039f36…`
   - `GET /api/v1/releases/<releaseId>` 记录 manifest digest/状态

## 4. MKT：Listing/Grant/Session（Manager）
9. 创建/复用 Listing（`listingId`）关联 `role.qms-e2e@1.0.0`（按 MKT 现有 API；如缺种子，创建最小测试 Listing 并标注夹具）
10. 创建 Grant：`allowedCapabilities.tools=["tool.qms.search_quality_records@1.0.1"]`、租户 tenant-a、resourceId=`dshres.tenant-a.node.win.1.dsh.win.1`
11. E-01 创建会话：`POST /api/v1/market/sessions`
    ```json
    {"tenantId":"tenant-a","orgPositionId":"<pos>","grantId":"<grant>",
     "purpose":"P1-9 场景 B：QMS 质量记录检索","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1",
     "listingId":"<listing>","dataScopeRequests":[]}
    ```
    期望：SessionManifest 含 TOOL Entry（v1.0.1/digest），sessionId 记录

## 5. 节点启用 QMS MCP（节点窗口）
12. `C:\eaagp\secrets\resident.env` 增加：
    ```
    QMS_MCP_ENABLED=true
    QMS_MCP_URL=https://eaagp.lcetron.com:4433/api/v1/integrations/qms/mcp
    QMS_TOOL_VERSION_ID=tool.qms.search_quality_records@1.0.1
    ```
13. 重启 resident（约 30s）→ 日志期望：
    - `qms-mcp` 注册探测成功（或 tool 版本不可用时告警）
    - 注册工具公共名 `mcp__qms__qms_search_quality_records_1fd2ccbc2400`
14. 节点任务卡 0006（待发布）：一键开关 + 重启 + 回传报告

## 6. 真机 E2E（节点 Agent 执行一次任务）
15. 下发任务（MKT/会话）：调用 QMS 工具 `qms.search_quality_records`
    - 输入：`{"productNo":"3000042352","batch":"26092204","limit":3}`
16. 验收断言（Manager 从治理面核对）：
    - `tool_invocations.tool_version_id=tool.qms.search_quality_records@1.0.1`
    - `tool_content_digest=sha256:80039f36…`
    - `authorization_decisions`：action=`qms.tool.invoke`、decision=PERMIT
    - `runtime_audit_event`：QMS tools/call PERMIT/DENY（六字段 actor）
    - 返回 3 条真实质量记录（29274/29273/29272）
17. 负向：
    - 无 session/task → `SESSION_REQUIRED`/`TASK_REQUIRED`
    - scope 不含 qms.tool.invoke → 403
    - Tool 版本不匹配 → 403/`TOOL_VERSION_MISMATCH`

## 7. 回滚
- 节点：`QMS_MCP_ENABLED=false` + 重启（不影响 RIT/心跳）
- 治理：release → PAUSED/SUPERSEDED；会话终止；不删除历史 Manifest
- 若 Tool v1.0.1 异常：使用既有 `1.0.0`（保留只读）回滚 Grant/Manifest

## 8. 证据清单
- `asset_version`：tool@1.0.1 digest/lifecycle/eval_status
- `build_artifact`/`package_release`/`release_manifest`：id/digest/status
- SessionManifest：TOOL Entry version/digest
- `tool_invocations`、`authorization_decisions`、`runtime_audit_event` 行
- 节点日志（无 token）与报告 JSON
- 本文件 + Task Order 条目

## 9. NOT RUN（截至编写时）
- 第 1–6 步全部（本卡为执行计划）
- MKT listing/grant 种子是否存在需现场确认
