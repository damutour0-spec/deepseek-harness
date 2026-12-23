# P11-139 本地 lab 执行证据（2026-12-23）

> 修订 2026-12-23：本文件结果表里的 A-08 human **BLOCKED** 与 E2E-A **BLOCKED** 是当次原始结论，保持不动。item 160（PR #144）合入后的 lab 复跑见 `.tasks/in-progress/P11-144-HUMAN-E2E/evidence.md`。那次复跑不是生产验收，也不改写本文件的 PASS/BLOCKED/NOT RUN。

本证据只覆盖 **本机 disposable lab**。夹具是这次 lab seed 写进一次性 Postgres 的行，不是生产数据。UI-B 使用的是 **合成 human admin 会话**（本地 HMAC token，cookie 名 `mfg_token`），经治理面真实 token 校验、`users.status`、`user_tenants` 成员关系和 PDP 基线；**不是企业微信 SSO**，也没有调用企业微信。`AUTH_DISABLED` 没有打开。UI-A human 浏览器 E2E 仍然是 **BLOCKED**（P11-B-HUMAN-READ）。

这不是生产验收，不构成生产准入，不改变 P11 既有准入状态。

## 环境（E-01～E-11）

| # | 事实 |
|---|---|
| E-01 | 标签 `lab`。进程只监听 `127.0.0.1`。代码为 `origin/feat/eaagp001-ontology-skill` `747fd9e`。迁移按 `governance/db/migrations.mjs` 顺序执行，共 86 个文件，末尾 `migration-v80-task-definition.sql`。 |
| E-02 | Governance `https://127.0.0.1:34445`，`GET /healthz` = 200。浏览器经本机 HTTP 反代 `http://127.0.0.1:34446` 再由 Vite `GOVERNANCE_API_URL` 转发；反代校验 lab CA。不是生产域名。 |
| E-03 | `AUTH_DISABLED=false`。Lab 进程把 `DEPLOYMENT_ENV=production` 只用于走生产配置守卫（因此必须有 TLS、mTLS CA、JWT secret）。这仍是本机一次性进程。UI-B：合成 human admin cookie。UI-A：本地测试 CA 签发的节点客户端证书。UI-A human 浏览器 E2E：BLOCKED。 |
| E-04 | `u.lab.admin`，角色 `admin`（含基线 `mkt.session.read`），默认租户 `tenant-a`。`u.lab.outsider` 无租户成员。`u.lab.tenant-b` 只属于 `tenant-b`。节点 `node.win.1` 只存在于这个 lab 库，`enrollment_status=enrolled`，证书指纹与本次客户端证书一致。不记录口令、token、私钥。 |
| E-05 | `tenant-a` 与 `tenant-b` 都是 lab seed。Admin 不是 `tenant-b` 成员。 |
| E-06 | 主资源 `dshres.lab.main`，`REGISTERED`，attestation digest 非空且 7 天后到期，计算状态 `VALID`。 |
| E-07 | `grant.lab.active` = ACTIVE；`grant.lab.revoked` = REVOKED；`grant.lab.expired` = EXPIRED。Manifest 里的 `session.grant` 只有 `grantId/status/expiresAt`。 |
| E-08 | 见下方对象表。Ready 证据走现网顶层 `evidence.loaded`，并带 `evidence.loadReport`。 |
| E-09 | 容器名 `p11-139-lab-pg`，只发布 `127.0.0.1:55473`。停掉 lab 进程后执行 `docker rm -f p11-139-lab-pg` 即删除本次库。没有动端口 5432。 |
| E-10 | Node v24.19.0。Chrome headless CDP（默认安装路径）。截图在 `screenshots/`。 |
| E-11 | `console` 的 Vite dev：`http://127.0.0.1:5173`，`GOVERNANCE_API_URL=http://127.0.0.1:34446`。没有用 `vite preview`。 |
| E-12 | 节点与 human 请求由 `lab/api-smoke.mjs` 直接发出。既有 `preflight.mjs` 仍是 human cookie 骨架；本次节点 smoke 不经过它。 |

Windows 用户名不是合法 UTF-8，embedded-postgres initdb 在这台机器上不能建库。Lab 因此使用 Docker `postgres:16`，连接串只接受 `127.0.0.1` / `localhost` 且拒绝端口 5432。`GOVERNANCE_DATABASE_URL` 若事先指向同样的本机地址，启动脚本会改用它。

## 对象 ID（lab seed）

| 夹具 | ID | 状态 |
|---|---|---|
| F-01 主资源 | `dshres.lab.main` / `node.win.1` / `dsh.lab.main` / `asg.lab.main` | REGISTERED，attestation 有效 |
| F-02 负向 | `dshres.lab.suspended`；`dshres.lab.no-attest` | SUSPENDED；REGISTERED 但 attestation 缺失 |
| F-03 | `ses.lab.manifest-ready` | MANIFEST_READY。节点没有取它的 Manifest |
| F-04 | `ses.lab.ready` | READY，`skillLoad.loaded` 有 LOADED |
| F-05 | `ses.lab.degraded` | DEGRADED_READY，`SKILL_DEGRADED` / `lab degraded message` |
| F-06 | `ses.lab.load-failed` | LOAD_FAILED，`SKILL_LOAD_FAILED` / `lab failure message` |
| F-07 | `ses.lab.no-report` | 会话 READY，有 assignment 与 manifest，无 ready evidence |
| F-08 | `ses.lab.tenant-b` / `dshres.lab.tenant-b` | tenant-b |
| F-09 | `ses.lab.no-digest` 挂在 `dshres.lab.no-attest` | 详情 `node.attestationDigest` 为 null |
| F-10 | `ses.lab.grant-revoked`，`ses.lab.grant-expired` | 都不是 MANIFEST_READY |
| F-11 | `ses.lab.legacy` | 无 manifest / lease / grant / task 行 |
| F-12 | `dshres.lab.empty` | 无会话 |

## 结果

API 原始响应（nonce 已替换）在 `api/`。调用前后状态在 `runs/status-before-after.json`。浏览器 DOM 摘录在 `runs/e2e-b0*.txt`，截图在 `screenshots/`。

| 用例 | 结果 | 说明 |
|---|---|---|
| A-01 | PASS | human admin `GET /api/v1/market/dsh/resources` 200。这不是 UI-A 浏览器 E2E。 |
| A-02 | PASS | 节点 mTLS 默认列表 200，3 条，只有 MANIFEST_READY / LOAD_FAILED；摘要六字段；无 assignmentId / skillLoad。 |
| A-03 | PASS | `status=READY` 与 `status=DEGRADED_READY` 各自返回对应摘要。 |
| A-04 | PASS | `status=LOAD_FAILED` 摘要没有 failure/error 字段。 |
| A-05 | PASS | 对 F-04/F-05/F-06/F-07 取 Manifest：`{manifest,session,lease,serverTime}`，`session.sessionManifestDigest`，`X-EAAGP-Manifest-Digest`，`Cache-Control: no-store`，`session.grant` 仅三字段，`session.resource` 带 attestation。调用后状态不是 LOADING。 |
| A-05 F-03 | NOT RUN | 没有 humanRead 路径。节点证书没有请求这条 Manifest。 |
| A-06 | PASS | F-10 的 Manifest 分别给出 `REVOKED` 与 `EXPIRED`，没有 `effectiveStatus`，会话状态未变。 |
| A-07 | PASS | 空资源 `{items:[], nextCursor:null}`。 |
| A-08 human | BLOCKED | human admin 列表 403 `NODE_IDENTITY_REQUIRED`。这是 P11-B-HUMAN-READ，不是环境故障，也不是新缺陷。 |
| A-08 node | PASS | suspended → 403 `SHR_RESOURCE_SUSPENDED`；缺 attestation → 403 `SHR_ATTESTATION_INVALID`。 |
| A-09 | PASS | 节点列 tenant-b 资源 → 403 `SHR_TENANT_MISMATCH`。 |
| A-10 | NOT RUN | 没有构造 TERMINATED 会话。 |
| B-01 | PASS | `/auth/me` 是 `u.lab.admin` / `admin` / `tenant-a`。列表 200，无 `skillLoad`。 |
| B-02 | PASS | F-04 loaded 非空且无 failures/degraded，assignment 为 `asg.lab.main`。F-07 `missingReason=READY_EVIDENCE_NOT_RECORDED`。 |
| B-03 | PASS | degraded 与 failures 的 code、message 与 seed 一致。 |
| B-04 | NOT RUN | CHECK 不允许 UNKNOWN/DRIFT。console 单测覆盖该投影。 |
| B-05 | PASS | F-04 详情有 attestationDigest。F-09 为 null。 |
| B-06 | PASS | legacy 详情 200，`missing` 9 项，没有 500。 |
| B-07 | PASS | 无 token 401；admin 读 tenant-b 403 `AUTHZ_DENIED`；tenant-a 路径读 tenant-b 会话 404 `RESOURCE_NOT_FOUND`；空筛选 200。节点打可观测性 403 `HUMAN_ONLY`。 |
| B-08 | PASS | 全部 lab 会话状态前后一致。F-03 仍是 MANIFEST_READY。浏览器网络只有 GET。 |
| B-09 | PASS | `status=NOT_A_STATUS` 返回 200，`ignoredFilters: ["status"]`。 |
| E2E-A | BLOCKED | 同 A-08 human。没有把资源目录 200 写成 UI-A 通过。 |
| E2E-B1 | PASS | 列表「Loaded/Ready」为未记录。READY 行 `data-projection=unrecorded`，不是绿色。页面文本没有 lease nonce。 |
| E2E-B2 | PASS | F-04 `data-projection=loaded`，`data-load-report=yes`。 |
| E2E-B3 | PASS | F-07 `unrecorded` / `data-load-report=no`，不出现 Loaded / Ready。 |
| E2E-B4 | PASS | F-05 `degraded`，页面有 `SKILL_DEGRADED · lab degraded message`。F-06 `load_failed`，页面有 `SKILL_LOAD_FAILED · lab failure message`。 |
| E2E-B5 | PASS | F-09 详情有 `ATTESTATION_NOT_RECORDED` 和「attestation 未记录：attestationDigest 缺失，不能证明节点证明仍有效。」 |
| E2E-B6 空 | PASS | 按空资源筛选后出现「该租户暂无匹配会话」。 |
| E2E-B6 403/404 | NOT RUN | 租户下拉只有成员租户，页面没有任意 session URL。API 已记录 403/404。 |
| E2E-B7 | PASS | 会话视图内没有创建/装载/终止/重试按钮。抓到的 `/api` 与 `/auth` 请求都是 GET。壳层另有与本次无关的「创建任务」入口，本次没有点击，也没有发出非 GET。 |
| E2E nonce | PASS | 已打开的列表和详情文本都不含 lease nonce 哨兵。本次没有展开 Manifest 原文；R-05 的展开观察未做。 |

## 启动

```powershell
node .tasks/in-progress/P11-UI-SMOKE/lab/start-lab.mjs
node .tasks/in-progress/P11-UI-SMOKE/lab/api-smoke.mjs
node .tasks/in-progress/P11-UI-SMOKE/lab/browser-e2e.mjs
```

证书、JWT 和 cookie 只写在仓库外的 `.tmp/p11-139-lab/`（已 gitignore）。证据目录没有这些值。
