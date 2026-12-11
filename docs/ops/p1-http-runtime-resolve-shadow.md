# P1 HTTP Runtime Resolve Shadow 验收（tenant-a）

- 日期：2026-11-30（CST 14:03–14:05 / UTC 06:03–06:05）
- 授权：EAAGP 执行 Agent，Human 授权技术项 3（HTTP `POST /api/v1/runtime/resolve` 入口 shadow 验收准备与测试）
- 治理面：`10.0.6.185`，容器 `deploy-governance-1`（Node 22.23.5）、`deploy-postgres-1`（`mfg_governance`）
- 入口：`https://eaagp.lcetron.com:4433/api/v1/runtime/resolve`（Caddy 终止节点 mTLS）
- 节点：`node.win.1`（enrolled；mTLS 证书在本机 `/opt/eaagp/deploy/mtls/`）
- 仓库基线：`dd304dc`（本轮新增脚本/测试/文档；未 push）
- 结果：**PASS（节点 mTLS + RIT 路径）**；纯 Bearer RIT 路径存在 **BLOCKER**（G1，见 §7）
- 约束遵守：`RUNTIME_IDENTITY_MODE` 未设置/未改（保持 shadow）；`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未开启；未改生产 gate；未 push

## 0. 结论摘要

| 验收项 | 结果 | 关键证据 |
|---|---|---|
| 合法 RIT（节点 mTLS 签发）→ HTTP 200 + resolve 响应 | **PASS** | `mtls-positive` 200；2 条真实 RAGFlow items；`dataComplete=true` |
| 无凭据（节点 mTLS、无 Bearer） | **PASS** | 401 `RUNTIME_IDENTITY_REQUIRED`（路由层） |
| 无任何凭据（无 mTLS、无 Bearer） | **PASS（行为记录）** | 401 `{"error":"unauthorized"}`（全局门，先于路由） |
| human admin JWT | **PASS** | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` + DENY 审计 |
| 错误 audience 的合法 RIT | **PASS（shadow 折叠）** | 401 `RUNTIME_IDENTITY_REQUIRED`；enforce 口径为 401 `AUDIENCE_MISMATCH` |
| 错误 scope 的合法 RIT | **PASS（shadow 折叠）** | 401 `RUNTIME_IDENTITY_REQUIRED`；enforce 口径为 403 `SCOPE_DENIED` |
| 跨租户 RIT（service/tenant-b） | **PASS（shadow 折叠）** | 401 `RUNTIME_IDENTITY_REQUIRED`；enforce 口径为 403 `TENANT_MISMATCH` |
| 纯 Bearer RIT（无 mTLS，aud=`eaagp-runtime-resolve`） | **BLOCKED** | 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`（全局门只接受 `eaagp-gateway`） |
| 决策/审计（正向） | **PASS** | `dec_c88da35c…` PERMIT / `ra_4e9ae4fb…` PERMIT；actor 六字段完整 |
| 窗口/回滚 | **PASS** | 开窗 sha `2c3eb2e1…`（47 行）；关窗 `044eb636…`（46 行，`BYTE_IDENTICAL=true`） |
| 自动化测试 | **PASS** | `p1-runtime-resolve.test.mjs` 31/31（含新增 6 个 HTTP 鉴权用例） |

> 关键方法边界：本入口的“合法 RIT”路径必须同时具备**节点 mTLS**与**resolve 受众 RIT**。纯 Bearer RIT
> 会被全局 Bearer 门以 `aud=eaagp-gateway` 拒绝（G1）；这是本轮发现的接线阻断项，不是 token 本身无效。

## 1. 验收方法

### 1.1 测试夹具（tenant-a，TEST FIXTURE）

复用既有 tenant-a 测试资产链：

| 项 | 值 |
|---|---|
| Release | `rel.1796015493206`（ACTIVE） |
| ReleaseManifest | `rmf.1796015493296.85ada0c5`（`digestBound=true`、`signatureValid=true`） |
| Knowledge | `knowledge.mfg-quality@1.0.0`，build `kib.24a4b086-8128-45da-ab2e-fc59588d75e5` |
| 新建 Listing | `lst_82d574eda5bd44d9`（`TEST_FIXTURE_P1_HTTP_RUNTIME_RESOLVE_*`） |
| 新建 Grant | `agr.mx2v4naq3e0e4bce9a32`（knowledge + tool + `qms.quality.read`） |
| 新建 Session | `ses.1796018644648.c448132e`（READY）；Manifest `sman.1796018644648.cf8fd8d3`，digest `sha256:76360969…` |
| KNOWLEDGE Entry | `ref=knowledge.mfg-quality`、`assetVersionId=knowledge.mfg-quality@1.0.0`、`indexBuildId=kib.24a4b086…`、`delivery=REFERENCE`、`accessScope=tenant:tenant-a` |
| 清理 | Listing `UNLISTED`、Grant `REVOKED`、Session `TERMINATED`；全局 `PUBLISHED=0 / ACTIVE grant=0 / open session=0` |

Listing/Grant/Session 通过治理面现有 HTTP API 创建（审批人 `00001509`/`00002018` 测试账号，TEST FIXTURE 标记），
不是 SQL 直写；Grant 激活后 Session 约 14s 达到 READY。

### 1.2 RIT 与 HTTP 调用

- **RIT 签发**：`POST https://eaagp.lcetron.com:4433/api/v1/runtime/identity/token`，携带 `node.win.1` 的
  enrolled 客户端证书（Caddy 终止 mTLS 并按指纹映射 `req.auth.nodeId`），请求
  `audience=eaagp-runtime-resolve`、`scope=knowledge.retrieve`、`resourceId=dshres.tenant-a.node.win.1.dsh.win.1`。
  签发走真实节点 mTLS 路径，未使用 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`。
- **Resolve 调用**：`POST https://eaagp.lcetron.com:4433/api/v1/runtime/resolve`，同时携带节点客户端证书
  与 `Authorization: Bearer <RIT>`。节点 mTLS 通过全局门，路由层再按 `eaagp-runtime-resolve` 受众验 RIT。
- **负向 token**：错误 audience（`eaagp-gateway`）、错误 scope（`qms.tool.invoke`）同样由节点 mTLS 端点签发；
  跨租户用例使用部署包 `issueRuntimeIdentity` 受控签发的 **service/tenant-b** token（负向夹具，明确非节点身份）。
- **token 卫生**：token 只在 shell 变量/进程内存中使用，不写盘、不进日志；证据只记录 `jti/aud/scope/tenant/exp`。

### 1.3 窗口

只开一个功能开关 `MARKET_LISTING_ENABLED=true`（创建 Listing 所需）。`MARKET_GRANT_ENABLED` 未设置
（代码默认开启）。未设置/未修改 `RUNTIME_IDENTITY_MODE`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED`。

## 2. 代码阅读结论

| 位置 | 事实 |
|---|---|
| `governance/src/delivery/runtime-resolve.ts:47` | 路由 `POST /api/v1/runtime/resolve` |
| `runtime-resolve.ts:51` | 端点受众 `eaagp-runtime-resolve` |
| `runtime-resolve.ts:675-689` | 每次请求先过 `authorizeRuntimeOperation`（requireSession / sessionBinding=required / requireIdentity=true） |
| `runtime-resolve.ts:712-717` | RIT 认证失败后无 identity → 401 `RUNTIME_IDENTITY_REQUIRED`（shadow 下不再区分具体原因） |
| `governance/src/index.ts:103` | **全局 Bearer RIT 门只接受 `eaagp-gateway`** |
| `index.ts:148-153` | 全局门用 `authenticateRuntimeIdentity(..., audience: 'eaagp-gateway')` 校验三段 RIT，失败直接 401 |
| `governance/src/runtime-identity/pep.ts:253-255` | shadow 下 RIT 认证失败返回 `allowed=true, identity=null, shadowDeny=...`，不写 DENY 审计 |
| `pep.ts:268-279` | human JWT 在 `RUNTIME_IDENTITY_LEGACY_JWT=deny`（默认）下硬拒绝并写 DENY 审计 |

## 3. HTTP 矩阵（真实请求/响应）

窗口内 06:04:21–06:04:23Z，全部经 Caddy 4433：

| # | 用例 | mTLS | 凭据 | HTTP | 错误码 | 备注 |
|---|---|---|---|---|---|---|
| 1 | `gate-no-auth` | 否 | 无 | 401 | `unauthorized` | 全局门，先于路由 |
| 2 | `gate-rit-no-mtls` | 否 | 正向 RIT（aud=resolve） | 401 | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 全局门要求 `eaagp-gateway`；`tokenAudience=eaagp-runtime-resolve` |
| 3 | `mtls-no-credential` | 是 | 无 Bearer | 401 | `RUNTIME_IDENTITY_REQUIRED` | 路由层 RIT 必需 |
| 4 | `mtls-admin-jwt` | 是 | human admin JWT | 401 | `RUNTIME_LEGACY_JWT_FORBIDDEN` | 同时写 DENY 审计 |
| 5 | `mtls-wrong-audience` | 是 | RIT aud=`eaagp-gateway` | 401 | `RUNTIME_IDENTITY_REQUIRED` | shadow 折叠；enforce 应为 401 `AUDIENCE_MISMATCH` |
| 6 | `mtls-wrong-scope` | 是 | RIT scope=`qms.tool.invoke` | 401 | `RUNTIME_IDENTITY_REQUIRED` | shadow 折叠；enforce 应为 403 `SCOPE_DENIED` |
| 7 | `mtls-cross-tenant` | 是 | service RIT tenant-b | 401 | `RUNTIME_IDENTITY_REQUIRED` | shadow 折叠；enforce 应为 403 `TENANT_MISMATCH` |
| 8 | `mtls-positive` | 是 | RIT aud=resolve / scope=knowledge.retrieve | **200** | — | 2 条 items，`dataComplete=true` |

正向响应（节选）：

```json
{
  "schemaVersion": "eaagp.runtime-resolve-result/v1",
  "entryRef": "knowledge.mfg-quality",
  "assetVersionId": "knowledge.mfg-quality@1.0.0",
  "indexBuildId": "kib.24a4b086-8128-45da-ab2e-fc59588d75e5",
  "providerRef": "ragflow-provider@1.0.0",
  "delivery": "REFERENCE",
  "dataComplete": true,
  "limitations": [],
  "deniedCount": 0,
  "items": [
    {
      "chunkId": "425566d053c1d339",
      "sourceRef": "sip-3000031742-1604I-A2-barrel1.pdf",
      "sourceVersion": "ds-8201d59d73d7",
      "contentDigest": "sha256:48a98dc367a5cb6f2d4521f1ef58767c7d53128ea4edbd48ff96d97361dcad6b"
    },
    {
      "chunkId": "25d3ba940759f5f8",
      "sourceRef": "lc257a-0200-process-flow.xlsx",
      "sourceVersion": "ds-8201d59d73d7",
      "contentDigest": "sha256:dc8bdbf6d84e298abdfbf48c387bdf6bde164290ca52ccda747be433243e2a68"
    }
  ],
  "contextHash": "sha256:6873abe6eca614a679e63ffef7537da30dfea89a5466c34ed9e1ed8fd2a40cb9",
  "decisionId": "dec_c88da35c-75e8-4d6c-8974-7933119d9d6b",
  "auditId": "ra_4e9ae4fbb061ae0f3954692e5caa76e3",
  "observedAt": "2026-11-30T06:04:22.206Z"
}
```

## 4. 决策与审计

### 4.1 正向 PDP 决策（`authorization_decisions`）

| 字段 | 值 |
|---|---|
| id | `dec_c88da35c-75e8-4d6c-8974-7933119d9d6b` |
| subject | `node.win.1` |
| action / resource | `knowledge.retrieve` / `knowledge:knowledge.mfg-quality@1.0.0` |
| decision / reason | **PERMIT** / `EXPLICIT_ALLOW` |
| tenant | `tenant-a` |
| requestId | `90902fe6-e53e-498e-a2a2-569f7f1f5e2d` |
| runtimeActor | `runtimeIdentity=runtime:node:node.win.1`、`tenantId=tenant-a`、`sessionId=ses.1796018644648.c448132e`、`taskId=null`、`grantId=agr.mx2v4naq3e0e4bce9a32`、`delegatedBy=00002018` |

### 4.2 正向运行审计（`runtime_audit_event`）

| 字段 | 值 |
|---|---|
| event_id | `ra_4e9ae4fbb061ae0f3954692e5caa76e3` |
| outcome / action | **PERMIT** / `knowledge.retrieve` |
| resource | `knowledge:knowledge.mfg-quality@1.0.0` |
| actor | `runtime:node:node.win.1` / tenant-a / session / grant / delegatedBy `00002018` |
| 绑定 | `asset_version_id=knowledge.mfg-quality@1.0.0`、`index_build_id=kib.24a4b086…`、`provider_ref=ragflow-provider@1.0.0` |
| 结果 | `item_count=2`、`data_complete=true`、`decision_id=dec_c88da35c…` |

### 4.3 human JWT 拒绝审计

`ra_3daec91b2dffa649128993ed302ac0a6`：`outcome=DENY`、`reason_code=RUNTIME_LEGACY_JWT_FORBIDDEN`、
`action=knowledge.retrieve`、`runtime_identity=legacy-human-jwt:node:node.win.1`。

### 4.4 RIT 签发审计（节点 mTLS 端点）

| jti | audience | scope | tenant | exp |
|---|---|---|---|---|
| `rit_5ByVVaxag0IH-2iHX3V2URK5` | `eaagp-runtime-resolve` | `knowledge.retrieve` | tenant-a | 06:07:20Z |
| `rit_6rIFlwWjSfGBQJNTZaO_BQU2` | `eaagp-gateway` | `knowledge.retrieve` | tenant-a | 06:07:20Z |
| `rit_DS1-LGa4ZUjv906JJCuMGqpD` | `eaagp-runtime-resolve` | `qms.tool.invoke` | tenant-a | 06:07:20Z |

三条签发均写 `runtime.identity.issue` PERMIT 审计。跨租户 service RIT 由部署包受控签发（负向夹具），
走的是同一签名 authority，但不经 HTTP 签发端点。

### 4.5 shadow 下的负向审计缺口（G2）

窗口内 `runtime_audit_event` 的 DENY 只有 1 条（human JWT）。错误 audience / 错误 scope / 跨租户三个
RIT 失败用例**没有 DENY 审计**：`pep.ts` 在 shadow 分支直接返回 `allowed=true, identity=null, shadowDeny=...`，
既不放行内容（路由随后 401），也不落审计。enforce 口径下的 401/403 与审计由自动化测试（测试进程内
`RUNTIME_IDENTITY_MODE=enforce`）覆盖，见 §6。

## 5. 窗口与回滚记录

### 5.1 最终有效窗口（06:03:46–06:04:38Z）

| 阶段 | 值 |
|---|---|
| 基线 `.env.prod` | sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 备份 | `/opt/eaagp/evidence/p1-http-runtime-resolve/env.prod.baseline-20261130T060346Z` |
| 开窗 | 追加 `MARKET_LISTING_ENABLED=true` → sha `2c3eb2e1c4e10a004e03f7037f09a7484a0097223ec08d13b7a540d0a872efb6`，47 行 |
| 开窗后容器 | `MARKET_LISTING_ENABLED=true`；`RUNTIME_IDENTITY_MODE` 未设置；`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未设置；`AUTH_DISABLED=false`；health 200 |
| 业务执行 | prepare → direct-probe → matrix（12/12 断言）→ evidence → cleanup，全部 exit 0 |
| 关窗 | 恢复备份 → 重建 governance → sha `044eb636…`、46 行、`MARKET_*`=0、`BYTE_IDENTICAL=true`、health 200 |
| 最终复核（06:05:30Z） | sha `044eb636…`、46 行、`BYTE_IDENTICAL=true`；容器三开关均为空；`AUTH_DISABLED=false`；`PUBLISHED=0 / ACTIVE grant=0 / open session=0` |

窗口时长约 52 秒；未触碰 `RUNTIME_IDENTITY_MODE` / `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`。

### 5.2 第一次尝试的回滚事件（必须保留）

05:59:39Z 第一次开窗时，orchestrator 把备份写到 **root-owned** 的 `/opt/eaagp/backups/`，`cp` 失败但脚本
未检查，继续开窗（sha `2c3eb2e1…`）。关窗时备份不存在，恢复失败，窗口遗留为开启态。随后：

1. 06:01Z 手工恢复：删除唯一追加行 `MARKET_LISTING_ENABLED=true`，sha 回到 `044eb636…`（46 行、`MARKET_*`=0）；
2. 重建 governance，health 200，容器开关恢复为空；
3. 修正 orchestrator：备份改到 evidence 目录（cocomao 可写）、开窗前 `cmp` 校验备份、关窗强制校验 sha/字节一致；
4. 06:03:46Z 重新开窗并完成本轮 PASS（§5.1）。

第一次尝试的运行日志保留在 `acceptance-20261130T055939Z.log` / `cleanup-…` / `window-…`，作为回滚演练证据。

## 6. 自动化测试（测试进程 enforce，非生产切换）

文件：`governance/test/p1-runtime-resolve.test.mjs`（新增 HTTP 鉴权矩阵，自 L757 起）。

```bash
cd governance
node --import tsx --test test/p1-runtime-resolve.test.mjs
```

结果：**31 tests / 31 pass / 0 fail**（本机 embedded Postgres；本次约 23s，首次初始化约 90s）。新增 6 个用例：

| 用例 | 状态 | 错误码 |
|---|---|---|
| HTTP 无凭据 | 401 | `RUNTIME_IDENTITY_REQUIRED` |
| HTTP human admin JWT | 401 | `RUNTIME_LEGACY_JWT_FORBIDDEN` + DENY 审计 |
| HTTP 错误 audience（enforce） | 401 | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` |
| HTTP 错误 scope（enforce） | 403 | `RUNTIME_IDENTITY_SCOPE_DENIED` |
| HTTP 跨租户（enforce，node-b/tenant-b） | 403 | `RUNTIME_IDENTITY_TENANT_MISMATCH` |
| HTTP shadow 折叠 | 401 | `RUNTIME_IDENTITY_REQUIRED`，且不写 DENY 审计 |

> 测试文件在 `before()` 中设置 `RUNTIME_IDENTITY_MODE=enforce`（测试进程），**不是**对
> `deploy-governance-1` 的切换；生产容器始终为 shadow。

## 7. 发现与阻断项

### G1（BLOCKER，纯 Bearer 路径）`RUNTIME_RESOLVE_BEARER_GATE_AUDIENCE`

- 现象：无 mTLS、仅携带 `aud=eaagp-runtime-resolve` 的合法 RIT → 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`，
  错误详情 `expectedAudience=eaagp-gateway`。
- 原因：全局 `onRequest` Bearer RIT 门固定 `RUNTIME_IDENTITY_AUDIENCE='eaagp-gateway'`（`index.ts:103`），
  在路由前执行；而 resolve 路由要求 `eaagp-runtime-resolve`（`runtime-resolve.ts:51`）。
  两步受众校验互斥，纯 Bearer 无法同时满足。
- 现状可行路径：**节点 mTLS + RIT**（mTLS 让全局门提前 return，路由再校验 resolve 受众）——本轮已 200。
- 影响：任何不能提供 mTLS、只能 Bearer 的调用方无法使用该入口。
- 建议（不在本轮实施）：将 `/api/v1/runtime/resolve` 从全局 RIT 受众门豁免，或让全局门按路由选择受众；
  需走契约/安全评审后再改。本轮只记录，不改生产代码/gate。

### G2 `RIT_SHADOW_DENIAL_COLLAPSED`

- shadow 下 RIT 认证失败（audience/scope/tenant/session）统一变成 401 `RUNTIME_IDENTITY_REQUIRED`，
  且**不写 DENY 审计**（`pep.ts:253-255`）。内容侧仍 fail-closed，但可观测性不足。
- enforce 口径的细粒度 401/403 已由自动化测试覆盖；生产切 enforce 属 D2 范围，本轮禁止。

### G3 `GLOBAL_GATE_UNAUTHORIZED_SHAPE`

- 无任何凭据时，全局门返回 `{"error":"unauthorized"}`，不是路由的 `{error:{code,...}}`；路由层 RIT 检查
  只在 mTLS 通过后才能观察到。验收矩阵已分别记录两种形态。

### G4（行为说明）入口要求“双凭据”

该入口实际要求 **节点 mTLS + RIT** 同时存在；这与“纯 Bearer RIT”设计注释（`index.ts` P1-7b）存在口径差异。
本轮按 mTLS 路径验收通过，G1 保留为阻断项。

## 8. 未执行项（NOT RUN）

1. 生产 `RUNTIME_IDENTITY_MODE=enforce`：**未切换**（任务禁止）；只在测试进程验证。
2. `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=true` 窗口：**未开启**；RIT 全部走节点 mTLS 端点。
3. `CONTEXT_RESOLVE` 的 HTTP 200：本轮 Session 只含 KNOWLEDGE Entry，未构造 CONTEXT Entry；进程内测试已覆盖。
4. 真实 node-agent 进程发起请求：使用 `node.win.1` enrolled 证书在治理面主机发起；节点主机不在本 Agent 可访问范围。
5. 并发/长时间/压力测试、浏览器 UI：未执行。
6. `git push` / PR / 合并：未执行（按授权仅本地 commit）。

## 9. 证据路径

治理面 `/opt/eaagp/evidence/p1-http-runtime-resolve/`：

| 路径 | 内容 |
|---|---|
| `window-20261130T060346Z.log` | 最终窗口全过程（基线/开窗/执行/关窗事实） |
| `prepare-20261130T060346Z.log` | Listing→Grant→Session READY、Manifest Entry |
| `direct-probe-20261130T060346Z.log` | 无 mTLS 全局门行为（G1/G3） |
| `matrix-20261130T060346Z.log` | 8 个 HTTP 用例 + 12 条断言 |
| `bodies-20261130T060346Z/*.json` | 每个用例的原始响应体（无 token） |
| `matrix-facts-20261130T060346Z.json` | 正向 decisionId/auditId/itemCount |
| `evidence-20261130T060346Z.log` | 决策/审计/签发审计的 DB 回读与断言 |
| `cleanup-20261130T060346Z.log` | UNLISTED / REVOKED / TERMINATED |
| `final-verify-20261130T060530Z.log` | 关窗后最终 sha/字节一致/容器开关/全局计数 |
| `env.prod.baseline-20261130T060346Z` | 开窗前 `.env.prod` 基线（46 行） |
| `acceptance-20261130T055939Z.log`、`cleanup-…`、`window-…` | 第一次尝试与手工回滚证据 |

仓库：

| 路径 | 内容 |
|---|---|
| `deploy/p1-http-runtime-resolve-acceptance.mjs` | 夹具创建 / 负向 token / direct-probe / DB evidence / cleanup |
| `deploy/p1-http-runtime-resolve-window.sh` | 开窗、执行、关窗、sha 校验、备份保护 |
| `deploy/p1-http-runtime-resolve-matrix.sh` | 主机侧 8 用例 HTTP 矩阵（Caddy mTLS） |
| `governance/test/p1-runtime-resolve.test.mjs` | 新增 HTTP 鉴权矩阵（enforce 测试进程） |
| `docs/ops/p1-http-runtime-resolve-shadow.md` | 本文 |

## 10. 复现命令

```bash
# 治理面主机（cocomao，docker 组；node 证书在 /opt/eaagp/deploy/mtls/）
cd /opt/eaagp/evidence/p1-http-runtime-resolve
bash p1-http-runtime-resolve-window.sh
```

前置：

- 当前 `.env.prod` sha 必须为 `044eb636…`（脚本硬校验；若基线变化需同步更新脚本）；
- 无其他 `MARKET_*` 窗口（脚本拒绝在已开窗时启动）；
- `node.win.1` enrolled、资源 attestation VALID、`policy#13` 存在；
- 备份写入 evidence 目录（cocomao 可写），不要写 `/opt/eaagp/backups`（root 所有）。

## 11. 回滚

```bash
# 窗口回滚（脚本已自动执行；手工兜底）
cp -p /opt/eaagp/evidence/p1-http-runtime-resolve/env.prod.baseline-20261130T060346Z /opt/eaagp/deploy/.env.prod
cd /opt/eaagp/deploy
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance
sha256sum .env.prod    # 期望 044eb636…
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz  # 200
```

业务夹具已清理：Listing `UNLISTED`、Grant `REVOKED`、Session `TERMINATED`；审批/审计保留为审计事实。

## 12. 结论

- **节点 mTLS + RIT** 的 HTTP `POST /api/v1/runtime/resolve` 入口在 shadow 下返回 200，resolve 响应、
  PDP 决策、运行审计、RIT 签发审计均完整 → **PASS**。
- **纯 Bearer RIT** 路径被全局 `eaagp-gateway` 受众门阻断 → **BLOCKED（G1）**，需后续安全/契约评审，
  本轮未改生产代码、未切 enforce、未开绕过开关。
- 窗口已关闭并恢复 env sha；未 push。
