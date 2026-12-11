# P1-C2：BuildArtifact `dependency_manifest.tools` 工具闭包修复

- 状态：**代码修复 + 回归已完成；待部署/生产构建验证**
- 背景：P1-20 偏差记录（`docs/ops/p1-20-scenario-b-e2e-execution.md` §10.1）——无 ontology 岗位包调用 `POST /api/v1/build-artifacts` 时 `dependency_manifest` 只有 `{patch}`，不含 `tools[]`，只能靠 `role_package_assets` + ReleaseManifest TOOL Entry 兜底。
- 冻结口径（Architect）：
  1. `dependency_manifest.tools` **不依赖**岗位包是否声明 `assets.ontologies`；只要声明 `assets.tools` 就必须写入精确闭包。
  2. 工具项形状与 ontology 场景一致（`RolePackageToolDependency`）：`assetId/assetVersionId/version/digest/executionMode/runtimeToolName`；`ontologies` 为空数组；`closureDigest = digest({ontologies: [], tools})`。
  3. 未声明 `assets.tools` 的岗位包维持 `{patch}` 行为，不引入无意义摘要漂移。
  4. 既有 BuildArtifact 不可变；本修复只影响**新构建**的 `dependency_manifest`/`content_digest`。

## 代码
- `governance/src/ontology-delivery.ts`：新增 `buildToolOnlyDependencyManifest(pool, rolePackageId)`（无 ontology 时的 tools-only 闭包；无 tools 返回 null）
- `governance/src/v1.ts`：`POST /api/v1/build-artifacts` 在无 ontology 时调用上述函数并合并进 `dependency_manifest`
- 回归：`governance/test/p1-c2-tool-only-manifest.test.mjs`（2/2 PASS：有 tools → 生成；无 tools → null）

## 验收命令
```powershell
cd governance
node .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
node --import tsx --test test/p1-c2-tool-only-manifest.test.mjs
```
期望：`tsc=0`、tests 2 / pass 2 / fail 0。

## 部署后生产验证（待执行）
```bash
# 治理面容器内（admin JWT）
POST /api/v1/build-artifacts {"rolePackageId":"role.qms-e2e@1.0.0"}
# 期望：dependency_manifest.tools 含 tool.qms.search_quality_records@1.0.1 的 assetId/version/digest/executionMode/runtimeToolName
```

## 回滚
- 代码：revert 本提交（`ontology-delivery.ts` + `v1.ts` + 测试）
- 数据：新构建的 BuildArtifact 为追加行，不影响既有 artifact；必要时按 id 归档/停用（不硬删）

## 未覆盖
- 既有 P1-20 `ba.1795746714004` 不回填（不可变）；QMS 场景继续以 ReleaseManifest TOOL Entry 作为版本固定证据
- 全量 governance 测试未跑（仅 tsc + 本卡回归）；部署后需 CI/QA 复跑

### 部署后生产验证（2026-11-27 19:32 CST）
- 部署：治理面重建（备份 `/opt/eaagp/backups/p1-20261127-193202`），healthz 200
- 真实构建：`POST /api/v1/build-artifacts {"rolePackageId":"role.qms-e2e@1.0.0","id":"ba.p1c2.1795779200912"}` → 200
- DB 校验：`ba.p1c2.1795779200912 | tools=1`：
  ```json
  [{"digest":"sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4","assetId":"tool.qms.search_quality_records","version":"1.0.1","executionMode":"gateway","assetVersionId":"tool.qms.search_quality_records@1.0.1","runtimeToolName":"qms.search_quality_records"}]
  ```
- 结论：无 ontology 岗位包已能产出 `dependency_manifest.tools` 精确闭包；与 ReleaseManifest TOOL Entry 的 version/digest/executionMode 一致。
- 未覆盖：既有 `ba.1795746714004` 不回填（不可变）；全量 governance 测试未跑（本卡仅 tsc + 2/2 回归）。
