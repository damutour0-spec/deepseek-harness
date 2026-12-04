# U-12 证据：逐项判定、替换与测试

事实源仍是 `.tasks/review/EAAGP-003/action-registry.json`。运行时快照由 `node governance/scripts/gen-action-registry-snapshot.mjs` 生成。短名 `readMetadata`、`readEvaluation`、`readEndpoint`、`readSecretRef`、`highRiskApprove`、`readRuntimeReference`、`readSourceTaskRun`、`attachEvidence`、`readGraph` 都不是别名。未登记名称解析为 `unregistered`，`/authz/check` 默认 enforce 时 403 `ACTION_NOT_REGISTERED`。

## 逐项判定

| 切片短名 | 判定 | 调用点使用的 canonical | 资源 / 风险 |
|---|---|---|---|
| readMetadata | 已有动作的子操作 | `ast.asset.read`（别名 `asset.metadata.read`）。定义元数据仍是 `ast.definition.read`，版本元数据仍是 `ast.version.read` | Asset / R0 |
| readEvaluation | 独立权限，已增补 | `ast.evaluation.read`。写入仍是 `ast.tool.evaluate` / `ast.evaluation.append` | AssetEvaluation / R1 |
| readEndpoint | 独立权限，已增补 | `ast.connector.readendpoint`。无此动作时响应省略 `endpointRef` | ConnectorEndpoint / R1 |
| readSecretRef | 已有动作的子操作 | `sec.secretref.read`。解析原文是 `sec.secret.resolve`，本卡不调用。无 `sec.secretref.read` 时不返回掩码引用 | SecretRef / R1 |
| highRiskApprove | 独立权限，已增补 | `ast.highrisk.approve`。角色名 `admin` / `tenant-admin` 不再放行 | HighRiskApproval / R3 |
| readRuntimeReference | 独立权限，已增补 | `ast.impact.readruntimereference`。无此动作时 runtime item 从影响分析响应中滤除 | RuntimeReference / R1 |
| readSourceTaskRun | 已有动作的子操作 | `run.task.read`。U-11 已提供产物元数据；本动作仍不返回产物字节，S8 内容证据保持 E0 | TaskRun / R0 |
| attachEvidence | 独立权限，已增补 | `ast.candidate.attachevidence`。不由 `ast.candidate.review` 或 `ast.candidate.handoff` 蕴含 | CandidateRegressionEvidence / R2 |
| readGraph | 已有动作，统一改名 | `ast.dependency.readgraph`（既有别名 `asset.dependency.readGraph`、`asset.readGraph`） | AssetDependency / R1 |

新增 5 条都带 `semantics` 与 `authorization`。注册表 schema 为这两项增加了可选字段，旧条目不必回填。快照生成后共 188 条动作。

## 替换清单

- `governance/src/assets/identity.ts`：`ASSET_ACTIONS` 增加上表 canonical；`assertActionGrant` / `hasActionGrant` 先查注册表，未登记 403 `ACTION_NOT_REGISTERED`，未授予 403 `ACTION_DENIED`。`AUTH_DISABLED=true` 只跳过授予检查。
- `governance/src/tools/tool-service.ts`：删除 `HIGH_RISK_APPROVER_ROLES`。高风险审批只认 `ast.highrisk.approve`，审批人记主体 id。评估列表的授权动作改为 `ast.evaluation.read`。
- `governance/src/tools/reevaluation-service.ts`：重评只读入口要求 `ast.evaluation.read`。
- `governance/src/tools/connector-service.ts`：`endpointRef` 与掩码 `secretRef` 按两个已登记动作分别投影。秘密原文仍不返回。
- `governance/src/tools/secret-policy.ts`：注释改为 `sec.secretref.read`，不再把 `readSecretRef` 当作动作名。
- `governance/src/dependencies/impact-analysis-service.ts`：runtime 末端引用增加 `ast.impact.readruntimereference`。依赖图读取本来就是 `ast.dependency.readgraph`。
- `governance/src/candidates/candidate-service.ts`：创建与后续门禁在读 TaskRun 前要求 `run.task.read`。
- `governance/src/candidates/regression-evidence.ts`：附加证据的审计与授权改为 `ast.candidate.attachevidence`。
- `governance/src/candidates/transformation-service.ts`、`review-service.ts`、`handoff-service.ts`：来源门禁把请求传入，以便复查 `run.task.read`。
- 001 `implementation-slices.md` 权限句与架构包 §4.7 表改为 canonical。003 `permission-matrix.md` 同步列出 5 条新动作。002 设计包没有这 9 个短名，未改。

代码扫描范围是 `governance/src/{assets,tools,candidates,dependencies,slices}`。其中的 canonical 字面量必须能被注册表解析，短名不能作为引号调用值。

## 残留

9 个短名在注册表中仍然未登记，这是故意的，避免把它们做成宽泛别名。001 上述目录里没有残留的短名调用。`sec.secret.resolve` 仍未接到 Connector 读接口。U-11 已合并进本分支；`REVOKED_TASK_RUN_STATUSES` 在 `source-verification.ts` 与 `task-run-artifact.ts` 各有一处定义，本卡不去重。

## 测试

Windows 宿主用户名不是合法 UTF-8，embedded-postgres `initdb` 失败（`invalid byte sequence for encoding UTF8: 0xc1 0xf5`）。同一套用例在 SUSE WSL 用户 `c1test`、Node 24.19.0、ext4 目录 `/home/c1test/u12` 上执行。

- `governance/test/u12-action-registry-alignment.test.mjs`：4 通过。
- `governance/test/sec-action-registry.test.mjs`：12 通过。快照与注册表一致，默认 enforce 未放宽。
- `governance/test/route-security-registry.test.mjs`：8 通过（Windows 宿主）。
- `governance/test/asset-tool-connector-s3.test.mjs`：7 通过。无动作时不返回 secretRef/endpointRef；`admin` 角色没有 `ast.highrisk.approve` 时 403。
- `governance/test/asset-dependency-s7.test.mjs`：5 通过。无 `ast.impact.readruntimereference` 时 runtime item 被滤除，资产项仍在。
- `governance/test/asset-candidate-s8.test.mjs`：7 通过。无 `run.task.read` 为 403 `ACTION_DENIED`；无 `ast.candidate.attachevidence` 不能附加证据；持有 `run.task.read` 的跨租户来源仍是 `CANDIDATE_SOURCE_FORBIDDEN`。
- `npx tsc -p governance/tsconfig.json --noEmit`：退出码 0。

负向用例保留：短名 `readMetadata` 即使出现在 `permissions` 里也是 `ACTION_NOT_REGISTERED`。PEP 默认拒绝没有改成 shadow。

## 合入 U-11 之后

`origin/feat/eaagp001-ontology-skill` 已含 PR #22。冲突只在 `implementation-slices.md`：保留 §14.4 与 §15（含 §15.7），并追加 §15.8。代码自动合并。U-11 测试里的 Candidate 调用方补了 `permissions: ['run.task.read']`，撤权断言不变。

- 注册表、路由与 `tsc --noEmit`：Windows 上 24 通过，类型检查退出码 0。
- `asset-candidate-s8.test.mjs`：WSL 7 通过。
- `task-run-artifact-u11.test.mjs`：WSL 5 通过。产物字节仍 403，撤权后 Candidate 为 BLOCKED。
