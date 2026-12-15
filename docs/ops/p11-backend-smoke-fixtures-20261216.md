# P11 139 联调：B 线夹具字段说明与期望响应样例（2026-12-16）

- 配套：A/C `docs/ops/p11-backend-smoke-plan-20261216.md`
- 依据：`docs/ops/p11-dto-field-map-20261215.md`（140）
- 环境：lab/integration；**禁止用生产做 E2E**
- 说明：下列 JSON 为**字段级样例**（用于断言字段存在/缺失与 UI 行为），最终 wire shape 以现行 DTO 为准

## 1. 统一夹具标识
| 项 | 建议值 |
|---|---|
| tenant | `tenant-a` |
| node | `node.win.1` |
| instance | `dsh.win.1` |
| resourceId | `dshres.tenant-a.node.win.1.dsh.win.1` |
| grantId | 真实 ACTIVE Grant（不要伪造） |
| sessionId | 真实 Session（`ses.` 前缀以实际为准） |
| manifestRef | 真实 SessionManifest |

## 2. UI-A 交付会话
### 数据源
- `GET /api/v1/market/dsh/resources?limit=100`
- `GET /api/v1/market/sessions?resourceId=…&tenantId=…&status=…`
- `GET /api/v1/market/sessions/:id/manifest`

### 期望字段（样例）
资源列表（片段）：
```json
{ "items": [{ "resourceId": "dshres.tenant-a.node.win.1.dsh.win.1", "tenantId": "tenant-a", "registrationStatus": "REGISTERED" }] }
```
会话列表（片段）：
```json
{ "items": [{ "sessionId": "ses._fixture", "status": "READY", "tenantId": "tenant-a", "resourceId": "dshres.tenant-a.node.win.1.dsh.win.1", "manifestRef": "…", "expiresAt": "…" }] }
```
Manifest（片段）：
```json
{ "digest": "sha256:…", "status": "READY", "lease": { "grantId": "…", "expiresAt": "…", "nonce": "MUST_NOT_RENDER" }, "manifest": { "…": "…" } }
```
### UI-A 断言
- 只读：页面无创建/装载/终止按钮
- `lease.nonce` **不出现在 DOM/证据**（即使 wire 有）
- `assignmentId`/`buildArtifactId`/failure reason 在列表/manifest DTO **缺** → 页面显示「未记录」；不得编造
- `LOAD_FAILED` 若 DTO 无原因 → 「未记录（原因未知）」
- Assigned/待装载（MANIFEST_READY/LOADING/SESSION_CREATING）warning；READY 绿色仅按页面设计；DEGRADED_READY 明示降级

## 3. UI-B 会话可观测性
### 数据源
- `GET /api/v1/tenants/:tenantId/sessions`
- `GET /api/v1/tenants/:tenantId/sessions/:sessionId`

### 期望字段（样例）
```json
{
  "node": { "nodeId": "node.win.1", "resourceId": "dshres.tenant-a.node.win.1.dsh.win.1", "attestationDigest": "sha256:…",
    "assignment": { "assignmentId": "asg._fixture", "state": "READY", "acceptNewTasks": true } },
  "session": { "sessionId": "ses._fixture", "status": "READY" },
  "release": { "releaseId": "rel._fixture", "artifactId": "ba._fixture" },
  "skillLoad": { "loaded": [{ "…": "…" }], "failures": [], "degraded": [] }
}
```
### UI-B 断言
- Ready 绿色**仅**当 `skillLoad.loaded`/`loadReport.loaded` 存在且无 failures/degraded
- `session.status=READY` 但无 loaded → 「未记录」，**不得绿色 Ready**
- `skillLoad.failures/degraded` 显示 code+message；空显示「未记录」
- `node.assignment.assignmentId` 应被消费
- `release.artifactId` 可作 artifact 展示（统一命名，不新增字段）
- attestation：仅有 digest；state/expiry/valid **缺** → 「未记录」，不推断
- 不显示 lease nonce

## 4. 夹具需求清单（Owner/环境 owner 提供）
| # | 夹具 | 用途 |
|---|---|---|
| F1 | 真实 ACTIVE Grant + Assignment + READY Session + loaded | UI-A/UI-B 正向 |
| F2 | LOAD_FAILED（skillLoad.failures 有内容） | 失败原因展示 |
| F3 | DEGRADED_READY（degraded 有内容） | 降级文案 |
| F4 | Assignment 存在但无 loadReport | 「未记录」/不伪造 Ready |
| F5 | 无可选资源 / 403 / 404 | 空/权限/错误态 |
| F6 | 非本租户 resourceId/sessionId | 403/404 负向 |
| F7 | 过期/无效 attestation（若可构造） | 仅当 P1 字段上线后验证；否则 NOT RUN |

## 5. 浏览器 E2E 用例
1. admin 登录控制台 → 运行中心 → **交付会话**（delivery-sessions）→ 资源/会话/Manifest 只读渲染
2. 页面无创建/装载/终止按钮；无 nonce
3. 会话可观测性 → F1 Ready、F2 失败、F3 降级、F4 未记录
4. 403/404/空态显示错误/空块，不伪造数据
5. 控制台无 5xx；关键请求有 requestId/日志

## 6. 断言边界
- 非生产；不创建/装载/终止 Session（只读 smoke）
- 不打印/落盘 token、cookie、lease.nonce、私钥
- 缺失字段一律「未记录」；不把「未记录」改成 Ready
- 失败用例如实记 FAIL/NOT RUN，不伪造 PASS
- 环境凭据不在 B 线；由 Owner/环境 owner 提供访问方式

## 7. B 线配合
- 12-16 联调：B 线确认字段/夹具/期望响应；A/C 执行并记录
- 如 wire shape 与样例有差异，以现行 DTO 为准，B 线现场确认并更新本文件
- attestation health 字段为 P1 契约，不在本次 139 强制范围；若未上线，F7 标 NOT RUN
