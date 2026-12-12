# R4-01 E-02 外层 session/lease 副本隔离

| 项 | 内容 |
|---|---|
| 文档 ID | `R4-01-E02-COPY-2026-12-12` |
| 任务 | R4-01 §11 P1 四项整改之一：E-02 外层 `session`/`lease` 副本 |
| 状态 | 实现完成，**独立 QA 未做**；不宣 M4 通过 |
| 日期 | 2026-12-12 |
| 分支 | `lab/r4-01-e02-copy-isolation` |
| 基线 | `feat/eaagp001-ontology-skill` @ `d165641`（实验室分支，未合并） |
| 依据 | `GAPA-R4-01` 字段清单 §0/§8/§10 Q7/§11；`docs/contracts/lease-vs-authz.md`；`docs/contracts/lease-renewal-api.md` §6；`docs/architecture/...` 不在本单 |
| 边界 | 不改签名格式；不碰生产/迁移；不写回 Release/Manifest；不宣 M4 或任何装载实验通过；改动可单 commit 回滚 |

## 0. 结论摘要

1. **授权/装载路径只消费已验签的 L2 `SessionManifest`。** E-02 响应里与签名重叠的字段（`sessionId`、`tenantId`、`sessionManifestDigest`、`revocationEpoch`、`lease.leaseId/nonce/audience`）在进入装载前逐项与签名 Manifest 比对；缺失时只用签名值，冲突时 `SES_OUTER_COPY_MISMATCH` fail-closed。外层副本不能改变要装载的 `entries`、audience、tenant、Manifest digest 或 lease 绑定。
2. **发现一处真实依赖并已加固：Lease 续租的 E-02 发现路径。** `createLeaseRenewalManager().resolveLeaseForSession()` 原先把外层 `session.lease` 直接登记为本地 Lease（注释写着“不在此复验 Manifest”）。现在必须先验签 `payload.manifest` 并把外层 lease 绑定到签名 lease（`leaseId` + `nonce`），否则不登记、不续租。生命周期发现允许跳过签名内 lease 窗口快照（续租后服务端会推进 `sequence`/`expiresAt`），但 schema/digest/签名/audience/tenant/entries 仍强制。
3. **授权判定没有放宽。** 外层 `status`/`manifestStatus`/`grant`/`resource` 仍只用于本地预检（存在时只能阻止，不能放行）；Ready 是否接受始终由 E-03 服务端权威判定。外层副本被篡改时，节点行为要么不变（缺失/一致），要么 fail-closed（冲突/篡改），不会把未签名副本升级为授权依据。
4. **测试证据。** 新增 `node-agent/test/e02-copy-isolation.test.mjs` 9 例、扩充 `lease-renew.test.mjs` 到 15 例；完整 `node-agent` 套件 **314 pass / 0 fail**（最终数字见 §4.2）。治理面 E-02 真实 HTTP / mTLS / 装载实验 **NOT RUN**（本 lab worktree 无 `governance/node_modules`）。

## 1. 问题与范围

R4-01 字段清单 §11 的 P1 整改要求：**外层副本不得被当作授权依据；节点不得依赖未签名副本；授权只以签名 `manifest` 为准。**

E-02 `GET /api/v1/market/sessions/{sessionId}/manifest` 的响应同时包含：

- `manifest`：已签名的 `eaagp.session-manifest/v1`；
- `session` / `lease` / `serverTime`：传输外层，不是签名 body 的一部分（字段清单 §4 说明、§8 第 10 条、§10 Q7）。

本单只回答“节点侧是否把它当授权依据”，并只在发现依赖时做最小加固。不改签名格式、不改治理面签发、不改 DB/迁移、不做真实装载实验。

## 2. 实际调用点与证据

> 行号以本分支工作树为准（`node-agent/`）。

| 调用点 | 位置 | 读取的外层字段 | 是否授权判定 | 证据/行为 |
|---|---|---|---|---|
| E-02 取 Manifest、验签 | `session-client.mjs` `fetchManifest()`（L239） | 无（`payload.manifest`） | 是 | `assertSessionManifest` 校验 schema/digest/签名/audience/tenant/lease/nonce/entries；失败即抛 |
| 外层副本一致性门 | `session-client.mjs` `assertOuterCopyConsistent()`（L151），在 L271 调用 | `sessionId`、`tenantId`、`sessionManifestDigest`、`revocationEpoch`、`lease.leaseId/nonce/audience` | 是（fail-closed） | 与签名 Manifest 冲突 → `SES_OUTER_COPY_MISMATCH`，发生在装载/Ready 之前 |
| 会话视图 | `session-client.mjs` `sessionFrom()`（L282） | `status`、`manifestStatus`、`grant`、`resource`、`lease.status` | 否（仅本地预检输入） | 签名覆盖字段全部改用 `manifest.*`；其余字段由 E-03 权威复核 |
| 装载 | `session-client.mjs` `loadSession()` → `session-loader.mjs` | `expectedNonce`（现取签名 `manifest.lease.nonce`） | 是（fail-closed） | 条目集合来自 `manifest.entries`；nonce 不符 → `SM_NONCE_MISMATCH` |
| Ready 构造 | `session-ready.mjs` `buildReadyEvidence()`（L67-121） | 无 | 是 | `sessionManifestDigest`/`lease`/`tenantId`/`resource` 全部取签名 `manifest.*`；传入 lease 必须与签名 lease 一致 |
| Ready 本地预检 | `session-ready.mjs` `validateReadyEvidenceLocal()`（L151） | `session.status`、`lease.status`、`grant`、`resource`、`manifestStatus`、`revocationEpoch` | 否（只能阻断） | 外层值被篡改时：可能 `READY_REPLAY`/`SESSION_TERMINATED`/`GRANT_NOT_ACTIVE`/`SM_SUPERSEDED` 等拒绝；最终接受仍由 E-03 判定 |
| Ready 回传 | `session-client.mjs` `submitReady()` | 无 | 否 | E-03 服务端以 mTLS + 会话/Lease/Grant/资源门禁复核 |
| Lease 续租发现（原依赖） | `node-agent.mjs` `resolveLeaseForSession()`（L717） | 原：`payload.session.lease ?? payload.lease` | **原为生命周期依赖** | 原注释“不在此复验 Manifest”；现已改为先 `verifySignedLeaseBinding()`（L615） |
| 从 Ready 结果登记 Lease | `node-agent.mjs` `trackFromSession()`（L706） | 原：`result.session.lease` | 生命周期 | 现只接受 E-03 `submission.lease` 或签名 `result.manifest.lease`，不再回退外层 `session.lease` |

### 2.1 逐字段判定（E-02 外层 → 节点）

| 外层字段 | 节点是否使用 | 是否有签名对照 | 结论 |
|---|---|---|---|
| `manifest` | 是（装载唯一来源） | 自身即签名对象 | **授权依据** |
| `session.sessionId` | 一致性检查 | 是 | 冲突 fail-closed |
| `session.tenantId` | 仅一致性检查；会话视图用 `manifest.tenantId` | 是 | 冲突 fail-closed |
| `session.sessionManifestDigest` | 仅一致性检查；会话视图用 `manifest.contentDigest` | 是 | 冲突 fail-closed |
| `session.revocationEpoch` | 仅一致性检查；预检用 `manifest.revocationEpoch` | 是 | 冲突 fail-closed |
| `session.status` | 本地预检第 1 步 | 否 | 只能阻止；E-03 权威 |
| `session.manifestStatus` | 本地预检第 10 步 | 否 | 只能阻止；E-03 权威 |
| `session.grant` | 本地预检第 10 步 | 否 | 只能阻止；E-03 权威；缺失时 delegated |
| `session.resource` | Ready 证据指纹 + 本地预检第 4 步 | 部分（`resourceId`/`attestationDigest` 与签名 `manifest.resource` 比对） | 冲突 fail-closed；E-03 权威 |
| `lease.leaseId/nonce/audience` | 绑定校验 | 是 | 冲突 fail-closed |
| `lease.status/issuedAt/expiresAt/renewAfter/leaseGeneration` | 仅 Lease 续租生命周期 | 否 | 服务端续租端点权威；不参与授权 |
| `serverTime` | 时钟偏差估算 | 否 | E-03/预检只用于拒绝；不参与授权 |

## 3. 改动

### 3.1 `node-agent/session-client.mjs`

- 新增 `assertOuterCopyConsistent(manifest, payload)`：验签通过后、装载前比对签名重叠字段；冲突 `fail('SES_OUTER_COPY_MISMATCH', ...)`。
- `fetchManifest()`：增加 `manifest.sessionId === sessionId` 校验；调用上述一致性门。
- `sessionFrom()`：签名覆盖字段（sessionId/tenantId/digest/revocationEpoch/lease 绑定）一律从 `manifest` 取；外层只保留 `status`/`manifestStatus`/`grant`/`resource`/`lease.status` 这些签名里没有的运行态字段。
- `loadSession()` 的 `expectedNonce` 因此只来自签名 `manifest.lease.nonce`。

### 3.2 `node-agent/node-agent.mjs`

- `createLeaseRenewalManager()` 增加 `trustedKeys`/`resourceId`/`tenantId` 选项（缺省从 `process.env` 与 `DEFAULT_TRUSTED_SESSION_KEYS_FILE` 解析，与 `createNodeSessionProtocol` 同口径）。
- 新增 `verifySignedLeaseBinding(payload, sessionId)`：
  - 未配置 `resourceId` → `SM_RESOURCE_ID_UNCONFIGURED`（不跳过 audience）；
  - 无 `payload.manifest` → `LEASE_MANIFEST_UNVERIFIED`；
  - `assertSessionManifest(...)` 失败 → 原样抛出（`SM_SIGNATURE_INVALID`/`MF_DIGEST_MISMATCH`/...）；
  - `manifest.sessionId` 与发现路径不一致 → `LEASE_SESSION_MISMATCH`；
  - 外层 `leaseId` 与签名 lease 不一致 → `LEASE_MANIFEST_MISMATCH`；
  - 签名 lease 无 `nonce`，或外层 `nonce` 缺失/不一致 → `LEASE_MANIFEST_MISMATCH`（缺 nonce 时不得登记外层 sequence/expires）；
  - 通过后才 `track()` 外层活 Lease。
- `resolveLeaseForSession()` 改用上述绑定校验。
- `trackFromSession()` 去掉 `result.session.lease` 回退，改为 `submission.lease ?? manifest.lease`。
- `session-ready.mjs` 的 resource 门增加 `resource.resourceId` 与签名 `manifest.resource.resourceId` 一致性检查（外层 resource 不能指向另一资源）。

### 3.5 QA ④：续租循环与会话协议开关

- 核对结果：`leaseRenewal.pulse()` 由 `startAuxRuntimeLoops()` 无条件注册，**不受 `SESSION_PROTOCOL_ENABLED` 约束**；`main()` 启动时也会主动 pulse 一次。
- 结论：**保持独立，不按会话开关关闭**。Lease 续租服务的是已经 `RUNNING` 的任务；关闭会话装载不应让已运行任务的 Lease 过期（否则会把“停会话轮询”变成“停续租”）。改成受开关约束会引入生命周期回归。
- 前提与失败模式：Lease 发现必须配置 `SESSION_RESOURCE_ID` 与会话信任库；缺失时 `verifySignedLeaseBinding()` 对每条会话 fail-closed（不登记、不续租、warn），不会退化成信任外层副本。该结论同时写入 `docs/contracts/lease-renewal-api.md` §6 第 7 条与代码注释。未新增独立开关（避免扩大配置面）。

### 3.3 `node-agent/session-protocol.mjs`

- `verifySessionManifest()` 增加两个**默认 true** 的选项：`enforceLeaseWindow`、`enforceNonce`。只有生命周期发现调用方显式关闭；装载路径行为不变。签名格式、digest 规则、错误码语义均未改。

### 3.4 `docs/contracts/lease-renewal-api.md`

- §6 节点侧契约新增第 7 条：E-02 发现 Lease 必须先验签 Manifest 并绑定 `leaseId`/`nonce`；无签名、缺 nonce、无 `SESSION_RESOURCE_ID` 或不一致均 fail-closed；该循环独立于 `SESSION_PROTOCOL_ENABLED`。仅补充节点侧行为，不改签名格式/API。

## 4. 测试与证据

### 4.1 新增/扩充用例

| 文件 | 用例 | 断言 |
|---|---|---|
| `node-agent/test/e02-copy-isolation.test.mjs` | 外层副本缺失 | 照常验签、装载、Ready；`loaded[]` = 签名 `entries` |
| 同上 | 外层副本一致 | 行为不变 |
| 同上 | 外层 `leaseId`/`nonce` 篡改 | `SES_OUTER_COPY_MISMATCH`，只发 1 个 GET，不发 Ready |
| 同上 | 外层 `tenantId`/`sessionManifestDigest`/`revocationEpoch`/`sessionId` 篡改 | 同上，装载前拒绝 |
| 同上 | 外层 `status=TERMINATED` / `manifestStatus=SUPERSEDED` / `grant=REVOKED` | 本地预检拒绝（`SESSION_TERMINATED`/`SM_SUPERSEDED`/`GRANT_NOT_ACTIVE`），不回传 Ready |
| 同上 | 外层 `resource` 篡改（status/resourceId/tenantId/attestationDigest/attestationExpiresAt） | `READY_RESOURCE_NOT_ELIGIBLE`；只阻止不放行 |
| 同上 | top-level `lease` 篡改 | 同样受绑定校验 |
| 同上 | 签名 Manifest 被篡改、外层字段齐全 | 仍 `MF_DIGEST_MISMATCH`/`SM_SIGNATURE_INVALID` |
| 同上 | 静态边界：装载路径不得关闭 lease 窗口/nonce 校验 | `session-client.mjs` 不出现 `enforceLeaseWindow`/`enforceNonce` |
| `node-agent/test/lease-renew.test.mjs` | 外层 lease 绑定签名 Manifest 后发现 + 续租 | `checked=1, renewed=1` |
| 同上 | 签名 lease 窗口是过期快照、活 Lease 已续租 | 绑定仍通过并续租（证明不会因快照过期误杀） |
| 同上 | 外层 leaseId 与签名不符 | 不登记、不续租、warn |
| 同上 | 外层 lease 缺 `nonce` | 不登记、不续租（不得取外层 sequence/expires） |
| 同上 | 未配置 `SESSION_RESOURCE_ID` | 不登记、不续租（audience 不跳过） |
| 同上 | 响应无签名 Manifest | 不登记、不续租、warn |
| 同上 | 签名 Manifest 被篡改 | 不登记、不续租、warn |
| 同上 | `trackFromSession` 只接受 E-03/签名 lease | 外层 `session.lease` 不进入本地状态 |

### 4.2 实跑命令与结果

```powershell
# 相关子集（无外部依赖，逐文件直接运行）
cd node-agent
node --test --test-concurrency=1 test/*.test.mjs
```

结果（本分支工作树）：

- `node --test --test-concurrency=1 test/*.test.mjs`：**tests 314 / pass 314 / fail 0**（见 §4.2 的最终复跑；`enrollment-resume` 等依赖子进程/外部环境的用例在完整 runner 下通过）。
- 语法检查：`node --check` 对 `node-agent.mjs`、`session-client.mjs`、`session-protocol.mjs`、`session-ready.mjs` 与两个测试文件全部 exit 0。
- 相关子集逐文件：`session-client` 12、`session-client.artifact` 6、`session-manifest` 11、`session-loader` 9、`session-ready` 15、`knowledge-reference` 8、`ontology-consume` 3、`ontology-compat` 6、`ontology-failclosed` 12、`lease-authz` 4、`e02-copy-isolation` 9、`lease-renew` 15，全部 pass。QA 指出的原 21 项（8+13）已重跑并通过，新增 3 项（nonce 缺失、无 resourceId、resource 方向）后共 24 项。
- `tsc`：本 PR 只改 `.mjs`，没有 TypeScript 文件变更；该 lab worktree 无 `node_modules`/`tsc`，因此未执行 `tsc --noEmit`。不把 `tsc` 记成已跑。

> 运行边界：Node `v24.19.0`、Windows；`node-agent` 测试不连治理面、不启 DSH、不冒充企业 CA。`node --test` 的完整 runner 需要子进程/管道，本机 workspace-write 沙箱会 EPERM，故该次运行使用了放宽权限的同一命令；用例本身未使用真实网络/数据库。

### 4.3 与 R4-01 反向要求对应

| R4-01 §8/§11 要求 | 本单对应 |
|---|---|
| 不得改写签名 body / 不得重签 | 未改签名格式；节点只读签名 Manifest |
| 外层副本不得当授权依据 | `assertOuterCopyConsistent` + `verifySignedLeaseBinding` |
| 节点不得依赖未签名副本 | Lease 续租发现必须先验签并绑定；`trackFromSession` 去掉外层回退 |
| 失败关闭 | 冲突 `SES_OUTER_COPY_MISMATCH` / `LEASE_MANIFEST_*` / `SM_RESOURCE_ID_UNCONFIGURED`；不装载、不 Ready、不续租 |
| 外层 resource 不替代签名绑定 | `session-ready.mjs` 要求 `resource.resourceId` 与 `manifest.resource.resourceId` 一致；只增阻断 |
| 不得把本地证据当签名证据 | Ready 证据仍由资源身份密钥签，`manifestDigest` 取签名 Manifest |

## 5. 未覆盖 / NOT RUN

1. **治理面 E-02 真实 HTTP + mTLS 未跑**：本 lab worktree 无 `governance/node_modules`，未启动治理面；`governance/test/deliv-node-agent-protocol.test.mjs` 的跨端字节一致性 **NOT RUN**。本单未改签名格式，风险有限，但不把该测试记成已通过。
2. **真实装载实验（R4-02）不在本单**：未启动 DSH、未做 `cordis.patch.yml` 与 Release Digest 对账。
3. **E-03 响应 lease 未签名**：本单只处理 E-02 外层；E-03 响应的 `lease` 仍依赖服务端权威 + mTLS，属另一张卡（如需要）。
4. **`status`/`manifestStatus`/`grant`/`resource` 仍来自外层副本**：节点用它们做本地预检，但只能阻止不能放行；E-03 是权威判定。`resource` 方向已额外要求 `resource.resourceId` 与签名 Manifest 一致。未把它们整体移除，以避免改变现有失败语义与本地 fail-closed 行为。
5. **`enforceLeaseWindow/enforceNonce=false`**：只允许生命周期发现调用方使用；装载路径默认 true。`e02-copy-isolation.test.mjs` 增加了静态回归，要求 `session-client.mjs` 不出现这两个选项；但未做全仓 AST/调用图扫描。
6. **生产未触碰**：未改生产 env、未迁移、未发布；分支不合并。

## 6. 回滚

- 回滚本 commit 即可恢复原行为；无 DB/迁移/生产状态变更。
- 若只回滚租约绑定：删除 `verifySignedLeaseBinding` 调用并恢复 `resolveLeaseForSession` 原逻辑即可；但会重新引入“外层 lease 未验签即可登记”的依赖。
- 若只回滚装载隔离：删除 `assertOuterCopyConsistent` 调用与 `sessionFrom` 的签名优先赋值；签名格式与数据不变。

## 7. 变更记录

| 日期 | 变更 | 影响面 |
|---|---|---|
| 2026-12-12 | 初版：调用点清单、外层副本一致性门、租约发现验签绑定、测试与未覆盖项 | `node-agent/session-client.mjs`、`node-agent/session-protocol.mjs`、`node-agent/node-agent.mjs`、`docs/contracts/lease-renewal-api.md` §6、2 个测试文件；不合并 |
| 2026-12-12 | QA 整改：① 续租 nonce 强制一致（缺 nonce 拒绝）；② 无 `SESSION_RESOURCE_ID` 时 Lease 发现 fail-closed；③ 补 resource 方向与无 resourceId 用例；④ 记录续租循环不受会话协议开关约束 | `node-agent/node-agent.mjs`、`node-agent/session-ready.mjs`、`node-agent/test/*`、`docs/contracts/lease-renewal-api.md` §6；仍不合并 |
