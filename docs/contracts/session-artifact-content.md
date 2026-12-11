# 会话 ARTIFACT 内容下载契约（E3-7 #3 下载路由）

- 文档状态：`proposed`（契约文档；**工作区已有 task-1 在途实现且未提交**，本文件按当前工作区代码校准；行号可能随实现漂移，最终以提交代码为准）
- 日期：2026-11-23
- 任务：E3-7 #3（task-3）
- 主责：Architect Agent；流程负责人：Manager Agent；实现 Owner：DELIV/节点
- 依据：[ADR-0009 会话资源交付](../../adr/0009-session-resource-delivery.md)、[ADR E3-7 ARTIFACT 单一来源](../../adr/E3-7-artifact-single-source.md)、[E3-7 代码事实核对](../../E3-7-代码事实核对-2026-11-23.md) §2.5/§3、[E3-7 验收单与实施计划](../../E3-7-验收单与实施计划-2026-11-23.md) §5
- 校准基线：提交 `a117bb2e` + 工作区未提交改动（`governance/src/delivery/session-artifact-content.ts`、`governance/src/index.ts`、`governance/src/delivery/index.ts`、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs`）。**代码事实优先于本契约的任何目标态描述**。

## 1. 范围与不变量

**范围**：治理面为已注册 DSH 节点提供「会话内 ARTIFACT 条目原始字节」的受控入口，供节点装载 SKILL 并做内容寻址校验。

| ID | 不变量 |
|---|---|
| AC-INV-01 | 仅 `delivery=ARTIFACT` 的条目可下载；一期 E3-7 实际只有 `type=SKILL` 走 ARTIFACT |
| AC-INV-02 | 返回字节的 `sha256` **必须**等于 SessionManifest 中该 entry 的 `digest`；节点装载器会复算并 fail-closed |
| AC-INV-03 | 字节只由 **AssetVersion 的权威 schema** 复算（canonical payload JSON），不读取 `skill_bundle.object_uri`，不引入新 blob 存储 |
| AC-INV-04 | 仅**会话绑定的节点资源身份**（生产为已验证 mTLS 节点证书）可下载；人类/服务身份在生产拒绝 |
| AC-INV-05 | 下载不改变会话状态、不写业务数据；失败即 fail-closed，不回退其他来源 |
| AC-INV-06 | 响应不缓存跨会话（`Cache-Control: no-store`）；同一会话可重试下载 |
| AC-INV-07 | 响应不包含 secret；不暴露其他 entry/会话/租户内容 |

## 2. 端点与响应

```http
GET /api/v1/market/sessions/:sessionId/entries/:entryRef/content
```

**实现位置**（工作区）：

- 路由常量与 handler：[session-artifact-content.ts](../../../governance/src/delivery/session-artifact-content.ts) `ARTIFACT_CONTENT_PATH`（L30）、`resolveArtifactEntryContent`（L200–259）、`registerSessionArtifactContent`（L261–324）。
- 注册：[governance/src/index.ts](../../../governance/src/index.ts) L62/L189（`registerSessionArtifactContent(app, pool)`）。
- 节点客户端：[session-client.mjs](../../../node-agent/session-client.mjs) `createGovernanceArtifactFetcher`（L44–68）与路径模板（L23–29）；生产注入：[node-agent.mjs](../../../node-agent/node-agent.mjs) L228–249。

| 项 | 规则（当前实现） |
|---|---|
| `sessionId` | SessionManifest/会话记录的 `sessionId`（URL 编码） |
| `entryRef` | 优先为 Manifest entry 的 `ref`（SKILL 的 `ref` 是 `asset_id`）；**同时兼容** `assetVersionId`（`findManifestEntry` L115–130）。节点客户端传 `ref` |
| 方法 | 仅 `GET` |
| 认证 | 生产：必须为**节点身份**（`auth.nodeId`，来自已验证 mTLS peer certificate）；`AUTH_DISABLED=true`（仅隔离开发）下允许 dev 用户；人类/服务身份在生产 403 `NODE_IDENTITY_REQUIRED` |
| 授权绑定 | 客户端自报 resourceId（body/`X-DSH-Resource-Id`/query）只做一致性校验；权威值 = 会话记录的 `resourceId`（F1/N8） |
| 响应编码 | 原始字节，无 JSON 包装、无换行追加、无 BOM；不压缩 |

**成功响应（200）**

| 头 | 值 |
|---|---|
| `Content-Type` | `application/octet-stream` |
| `Content-Length` | 实际字节数（由 Fastify/Node 设置） |
| `X-EAAGP-Content-Digest` | 复算得到的 `sha256:<64hex>`（已通过 entry.digest 相等校验） |
| `X-EAAGP-Entry-Version` | Manifest entry 的 `version` |
| `Cache-Control` | `no-store` |
| `Content-Encoding` | 不设置（不得压缩） |

> 响应体错误格式：`{ "error": { "code": "...", "message": "...", "requestId": "..." } }`（`sendFailure`，L78–84）；`requestId` 取 `req.id`/`x-request-id`/随机 UUID。

## 3. 字节生成与 assetVersion 解析（核心）

### 3.1 字节（不可变规则）

```text
payload = skillContentPayloadFromSchema(asset_version.schema)
        = { description: schema?.description ?? '',
            whenToUse:   schema?.whenToUse ?? '',
            skillMarkdown: schema?.skillMarkdown ?? '',
            outputSchema: schema?.outputSchema ?? null }
bytes  = Buffer.from(canonicalJson(payload), 'utf8')      // 无空白、键排序、无尾随换行
digest = 'sha256:' + sha256(bytes)
```

- 实现：`artifactContentBytes`（L133–135）+ `digestOfBytes`（L137–139）。
- 与 Manifest 生成的等价性：`buildSkillBundle(payload).contentDigest === digestContent(payload) === sha256(canonicalJson(payload))`；handler 额外用 `buildSkillBundle` 复算并断言（L231–241），防御性 fail-closed。
- `canonicalJson` 语义与 [compiler.ts](../../../governance/src/compiler.ts)、[session-protocol.mjs](../../../node-agent/session-protocol.mjs) 一致：键排序、数组保序、undefined 丢弃（数组内转 null）、null 保留、无空白、UTF-8。

**为什么不是 `skill_bundle.files`/`object_uri`**：Manifest 的 SKILL `digest` 是 `contentDigest`（payload 摘要），而 `filesDigest` 是文件元数据摘要；返回 files/object 内容会使节点 `LOAD_DIGEST_MISMATCH`。`skill_bundle` 仅作冻结元数据/审计/未来扩展，不作为字节源。

### 3.2 assetVersion 解析（当前实现，代码事实）

SessionManifest 的 `normalizeEntry` **只保留** `{type,ref,version,digest,delivery,mandatory,metadata}`，会丢弃 ReleaseManifest 条目的 `assetVersionId`。因此实现按以下顺序解析（L159–186）：

```text
1. entry.assetVersionId（若 SessionManifest 保留了） → 查 asset_version
2. 否则读会话 pinned 的 ReleaseManifest（session.releaseManifestId）→ 按
   (type, ref, version, digest) 匹配 ReleaseManifest entry → 取其 assetVersionId → 查 asset_version
3. 仍无 → 回退不可变唯一键 (asset_version.asset_id = entry.ref, version = entry.version)
4. 解析不到/schema 缺失 → 422 ENTRY_CONTENT_UNRESOLVED
```

- 该解析只使用服务端权威数据（pinned ReleaseManifest / 不可变 version 行），**不把客户端输入当权威**。
- 若 `session.releaseManifestId` 缺失，只能走路径 3；路径 3 依赖 ref=asset_id 的约定（SKILL 条目满足）。

## 4. 鉴权/绑定/内容校验顺序（当前实现，fail-closed）

```text
1. 会话加载：getSessionWithManifest(sessionId)；不存在或
   session.tenantId !== session.resourceTenantId → 404 SESSION_NOT_FOUND
2. 节点身份：生产（非 AUTH_DISABLED）要求 auth.nodeId；否则 403 NODE_IDENTITY_REQUIRED
   （服务/人类身份不接受；AUTH_DISABLED 下 dev 分支用于隔离测试）
3. 客户端自报资源：claimedResourceId 非空且 != session.resourceId → 403 SES_RESOURCE_MISMATCH
4. 资源门禁：evaluateSessionResourceAccess(mode=ACTION)（identity.resourceId 强制为 session.resourceId）：
   - NODE_BINDING 失败或 SHR_TENANT_MISMATCH → 403 SES_RESOURCE_MISMATCH
   - 其他拒绝 → decision.httpStatus/reasonCode（SHR_*）
5. 会话状态：session.status ∈ CLOSED_SESSION_STATUSES（当前：TERMINATION_REQUESTED /
   TERMINATING / TERMINATED / OFFLINE_HALTED）→ 409 SESSION_TERMINATED
6. 条目解析：findManifestEntry(manifest, entryRef)（ref 或 assetVersionId）；缺失 → 404 ENTRY_NOT_FOUND
7. delivery：entry.delivery !== 'ARTIFACT' → 409 ENTRY_NOT_DELIVERABLE
8. assetVersion 解析（§3.2）；缺失/schema 空 → 422 ENTRY_CONTENT_UNRESOLVED
9. 字节/摘要：buildSkillBundle 复算 + canonical 字节复算；不一致 → 422 ENTRY_CONTENT_UNRESOLVED
10. entry.digest 缺失或与复算不一致 → 422 ENTRY_CONTENT_UNRESOLVED
11. 200 + 头 + body
```

> 当前实现**不检查** Manifest `SUPERSEDED`、Lease `REVOKED`、entry `type`；也未在 handler 内写独立审计。这些属于差异/待办（§7）。`ENTRY_CONTENT_UNRESOLVED` 为 422（不是 500/409），刻意把「内容不可验证」与「条目不可交付」分开。

## 5. 错误码（当前实现）

| HTTP | code | 触发 |
|---|---|---|
| 403 | `NODE_IDENTITY_REQUIRED` | 生产非节点身份（人类/服务）；或未通过节点身份构造 |
| 403 | `SES_RESOURCE_MISMATCH` | 自报 resourceId ≠ 会话绑定资源；或资源-节点/租户绑定失败 |
| 403/409/422 | `SHR_*`（`SHR_RESOURCE_NOT_REGISTERED`/`SHR_ATTESTATION_EXPIRED`/`SHR_TENANT_MISMATCH` 等） | 资源门禁拒绝；具体状态码/ reasonCode 由 `evaluateSessionResourceAccess` 决定，details 含 checks/attestation |
| 404 | `SESSION_NOT_FOUND` | 会话不存在，或 session tenant 与 resource tenant 不一致 |
| 409 | `SESSION_TERMINATED` | 会话处于 closed 状态（见 §4 第 5 步） |
| 404 | `ENTRY_NOT_FOUND` | manifest 无匹配 entryRef |
| 409 | `ENTRY_NOT_DELIVERABLE` | entry.delivery ≠ ARTIFACT |
| 422 | `ENTRY_CONTENT_UNRESOLVED` | assetVersion/schema 无法解析；bundle 复算不一致；entry.digest 缺失或不一致 |
| 500 | 通用 `INTERNAL`（`respondFailure` 兜底） | 未预期异常；不返回半可信字节 |

**未实现/不使用**（目标态可选增强）：`ENTRY_CONTENT_TOO_LARGE`、`SESSION_MANIFEST_SUPERSEDED`、`SESSION_LEASE_REVOKED`、歧义条目检测。**禁止**回退 `/skills`。

## 6. 安全与审计

- **不泄露存在性**：不存在/租户不一致统一 404；跨资源 403；错误 details 不含其他会话内容。
- **路径安全**：entryRef 只用于 manifest 精确匹配（ref/assetVersionId），不参与文件路径拼接；节点落盘由 loader `safeSegment` 处理。
- **响应不压缩**；不缓存。
- **日志**：允许记录 digest/size/entryRef；不记录 payload 原文。
- **审计现状**：handler 未单独写审计事件，依赖全局请求审计 + 资源门禁；契约要求的字段（principal、resourceId、sessionId、entryRef、entryDigest、decision、reason、traceId）若全局审计未覆盖，后续补（待办）。

## 7. 差异登记（契约/验收期望 vs 当前实现）

| # | 项 | 当前实现 | 目标/建议 |
|---|---|---|---|
| D-1 | route-security 注册与 Action 校验 | **未注册**；handler 未调用 `requireAction` | 补 route-security 条目（principal `node`，action `mkt.session.read`），并按评审决定是否调用 `requireAction` |
| D-2 | 身份范围 | 仅节点（生产）；AUTH_DISABLED 下 dev 用户 | 与目标一致；服务身份不再允许（较早期实现收紧） |
| D-3 | entryRef 歧义 | `findManifestEntry` 取首个匹配，无歧义 409 | manifest 生成侧保证唯一；可选加歧义检测 |
| D-4 | entryRef 语义 | 接受 `ref` 与 `assetVersionId` | 契约推荐 `ref`，兼容保留 |
| D-5 | entry.digest 缺失 | 422（不再放行） | 与 fail-closed 一致；旧 Manifest 需补 digest |
| D-6 | SUPERSEDED/Lease revoked | 未单独检查，依赖 closed 状态 + 资源门禁 | 终止传播需保证会话状态及时更新 |
| D-7 | 错误码 | `ENTRY_NOT_DELIVERABLE`/`ENTRY_CONTENT_UNRESOLVED` 等（见 §5） | 早期契约草案的 `SESSION_ENTRY_*`/`ARTIFACT_CONTENT_*` 未采用；以本表为准 |
| D-8 | 无独立审计事件 | 见 §6 | 建议后续补 |

## 8. 与其他契约/实现的关系

- **与 ADR-0009/ADR E3-7**：本路由是 E3-7 会话内 SKILL 的唯一权威内容入口；`/skills` 不参与 E3-7（专用 preset 不启用 `bundles/skill-registry`）。
- **与 ReleaseManifest**：assetVersionId 通常需从 pinned ReleaseManifest 还原（§3.2）；ReleaseManifest 的条目匹配键为 `(type,ref,version,digest)`。
- **与 Ready 证据**：节点装载成功/失败写入 `loaded[]`；`LOADED` 仅代表字节与摘要一致，不等于 L3 可执行（E3-7 验收保留 L3）。
- **与 `skill_bundle`**：仅元数据/审计/未来扩展，不作为字节源。

## 9. 节点侧（消费方）行为

- 生产注入已存在（工作区）：`createGovernanceArtifactFetcher` → `createSessionProtocol.fetchArtifact`；调用本路由（mTLS），失败抛 `LOAD_ARTIFACT_UNAVAILABLE`。
- 装载器复算 `digestOfBytes(bytes)` 与 entry.digest 比较（不等 → `LOAD_DIGEST_MISMATCH`）、32 MiB 上限、落盘会话目录（session-loader.mjs L103–129）。
- **不得**回退 `/skills` 或旧缓存版本；ARTIFACT 失败即条目失败（强制项 → 不 Ready）。
- 可选增强：校验响应头 digest/version 与 entry 一致（当前 fetcher 未校验头）。

## 10. 版本、兼容与弃用

- 随 `eaagp.session-manifest/v1` 交付链；若未来多文件 bundle 交付改变 digest 语义（contentDigest → filesDigest），必须升级 schema，不得在 v1 内改字节格式。
- 旧会话不追溯；新会话按本契约。
- 路由版本变更用新路径/新 schema 版本；旧版本至少保留一个发布周期。

## 11. 开发交接要点（给 dev-deliv）

1. **已完成（工作区）**：handler + 字节复算 + assetVersion 解析（ReleaseManifest 还原 + version 回退）+ node fetcher 注入 + 注册调用；见 §2 文件/行号。
2. **待完成**：
   - route-security 注册与 Action 决策（D-1）；
   - 测试：200 正常（字节 digest/头）、403 非节点/跨资源/门禁拒绝、404 会话/条目、409 closed/非 ARTIFACT、422 内容不可解析/digest 不一致；字节级可复现（同一 asset_version 两次一致、JSONB 往返一致）；
   - 审计字段补齐（若全局审计不足）；
   - 可选：歧义条目检测、响应头校验增强。
3. 不得引入新 blob 存储；不得读取 `skill_bundle.object_uri` 作为字节源。

## 12. 与代码事实核对的一致性自查

| 检查项 | 结论 |
|---|---|
| 路由是否实现 | **是（工作区未提交）**：session-artifact-content.ts L261–324；提交基线 `a117bb2e` 仅节点侧客户端，无该路由 |
| 是否注册 Fastify | **是（工作区）**：governance/src/index.ts L62/L189 |
| route-security 是否注册 | **否**（截至校准时）；见 D-1 |
| Action 是否校验 | **否**；见 D-1 |
| 节点 fetcher 是否注入 | **是（工作区）**：node-agent.mjs L228–249 |
| 字节是否与 Manifest digest 对齐 | **是**：canonical payload bytes + buildSkillBundle 复算断言 |
| assetVersion 是否可解析 | **是**：entry.assetVersionId → pinned ReleaseManifest → (asset_id,version) 回退 |
| entry.digest 是否强校验 | **是**：缺失/不一致均 422 |
| `skill_bundle` 是否作为字节源 | **否** |
| 双来源是否仍存在 | **是**：`/skills` 另一来源；E3-7 专用 preset 不启用（ADR） |
| 头是否被节点校验 | **否**；fetcher 不读头（建议增强） |

## 13. NOT RUN

- 未运行路由/装载/Ready 测试；未在真实会话验证下载；未跑治理面测试套件。
- 工作区在途改动可能在 task-1 完成前继续变化；行号/细节以最终提交为准。
- 本契约是 `proposed` 文档，不构成实施授权；实现按 Task Order 与开发计划执行。
