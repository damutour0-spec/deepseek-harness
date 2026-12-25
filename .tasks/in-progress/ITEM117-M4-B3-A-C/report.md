# item 117 / M4-B3 A/C 隔离 lab（CONTEXT metadata）

- 主线：`4311dd9a2e06a1160b6101c082eb2fc61c4391f0`（PR #166）
- 分支：`damutour0-spec/item117-m4-b3-ac-lab`（只加证据，不改产品）
- 日期：2026-12-25
- 判定：隔离 lab 的 CONTEXT 回显与拒绝路径 **PASS**。这不是 M4 通过，也不是生产准入。

## 环境

| 项 | 值 |
| --- | --- |
| Node | v24.19.0（`C:\Program Files\nodejs\node.exe`） |
| `AUTH_DISABLED` | `false` |
| `RUNTIME_IDENTITY_MODE` | `enforce` |
| `AUTHZ_PEP_MODE` | unset |
| `MARKET_*` | absent |
| 迁移 | 88 个文件，末项 `migration-v82-runtime-assignment-grant-unique.sql` |
| 库 | 只监听 `127.0.0.1` 的临时库 `item117_ac`，端口 55433 / 55432；跑完即删。未使用 5432。 |

两个引擎都跑完，逐项结论相同：

1. **PASS** embedded-postgres `18.4.0-beta.17`：PostgreSQL 18.4，x86_64-windows，msvc-19.44.35226，`127.0.0.1:55433`。数据目录用 ASCII 路径 `C:\temp\item117-ac-embedded`。initdb 横幅里的 Windows 账户名不是合法 UTF-8，但初始化完成并接受连接。
2. **PASS** Docker `postgres:16`：PostgreSQL 16.15（Debian 16.15-1.pgdg13+2），`127.0.0.1:55432`。容器 `item117-ac-pg16` 已删除。

Docker `postgres:18` **NOT RUN**。embedded 18.4 与 Docker PG16 都已跑通，不再加第三遍。

## 进程

- governance 隔离进程：`node --import tsx .tasks/in-progress/ITEM117-M4-B3-A-C/governance-http.mjs`。它 import 产品 `governance/src/delivery/session-manifest.ts` 的 `normalizeManifestEntries` / `verifySessionManifest`，并用产品 `pg` 写入隔离库。
- 产品装配：同一库上再起 `buildGovernanceApp`（`governance-full.mjs`）。`GET /healthz` 为 200。无身份调用 `GET /api/v1/market/sessions/ses.item117.ac.positive/manifest` 为 **401** `{"error":"unauthorized"}`，响应里没有 `verificationDigest` / `evaluationRunId`。启动日志把 ERP adapter 解析成默认 mock；本 lab 没有调用 ERP。
- node-agent 进程：`node .tasks/in-progress/ITEM117-M4-B3-A-C/node-agent-proc.mjs`。它 import 产品 `session-protocol.mjs`、`session-loader.mjs`、`session-client.mjs`，用 `createSessionProtocol` 对 `GET /market/sessions/:id/manifest` 做 E-02，再 `loadSession`。白名单和错误码没有另写一份。

夹具：租户 `tenant-a`，节点 `node.item117.ac.lab`，一条预先种下的 policy。CONTEXT 引用 `context.mfg-order@1.2.0`，`providerRef=cp.mfg-order-context@1.2.0`，`indexBuildId=null`。正向 `evaluationRunId=aer.item117.ac.positive`，`verificationDigest=sha256:c66050be6f14f1548344e5672a8b3b3c5dab2b41926bac9c5dbf2bc5d86377f6`。签名由节点协议生成，治理面 `verifySessionManifest` 验过（`signatureValid=true`，`entriesValid=true`）。

## 逐项

两套库都是 PASS。关联 ID 在 `runs/*/node-agent-results.json`。embedded 正向归一化 `7cd19b31-8f4c-438f-aba6-c4da48e9042c`，落库 `09ba7e7d-3c17-46d2-8953-ba7bf03006c6`。Docker PG16 正向归一化 `38d07aa2-d13f-4320-a272-f5906dca032e`，落库 `fd849615-0fa1-4cb2-9cee-5c95d5c29e4a`。

| ID | 结论 | 看到的事实 |
| --- | --- | --- |
| positive-normalize-echo | PASS | 节点与治理面都回显 `verificationDigest`、`evaluationRunId`。`unknownKey` 不在输出里。归一化本身不写库。 |
| positive-persist-verified-manifest | PASS | 验签通过后 `market_session` / `market_session_manifest` / `market_lease` 各从 0 到 1。库存的 CONTEXT metadata 含上述两字段，不含 `unknownKey`。`authorization_decisions` 与 `market_grant` 保持 0。 |
| positive-node-load-reference-only | PASS | E-02 后装载 `READY`。CONTEXT `materialized=false`、`registered=true`、无 `path`。`fetchedTypes` 只有 `SKILL`。产物目录只有 SKILL 文件，没有 CONTEXT 文件。 |
| negative-empty-evaluation-run-id | PASS | 空串 → 节点与治理面都是 `MF_INVALID_CONTEXT_ENTRY`。`persist:true` 仍不写会话行，授权表不变。 |
| negative-blank-evaluation-run-id | PASS | 空白串，同上。 |
| negative-bad-verification-digest | PASS | `sha256:not-a-digest` → `MF_BAD_DIGEST`。不写库。 |
| negative-uppercase-verification-digest | PASS | `SHA256:` + 64 hex → `MF_BAD_DIGEST`。 |
| negative-short-verification-digest | PASS | 63 hex → `MF_BAD_DIGEST`。 |
| negative-missing-index-build-id | PASS | 缺键 → `MF_INVALID_CONTEXT_ENTRY`。 |
| negative-missing-provider-ref | PASS | 缺 `providerRef` → `MF_INVALID_CONTEXT_ENTRY`。 |
| negative-forbidden-content-key | PASS | `metadata.content` → `MF_INVALID_CONTEXT_ENTRY`。不落正文。 |
| unknown-key-discarded-not-sufficient | PASS | 只有未知键时，归一化后 metadata 为空。未知键不算验证结果。 |
| full-governance-app-auth-does-not-echo-manifest | PASS | 产品进程 healthz 200；无身份取 Manifest 401，且不回显 CONTEXT metadata。 |
| observation-absent-evaluation-run-id-accepted | PASS（观察） | **键不存在**时，4311dd9 仍接受（历史 Manifest）。只有空串/空白才是 `MF_INVALID_CONTEXT_ENTRY`。这与当前代码一致，不是本次拒绝路径的失败。 |

失败路径没有把 CONTEXT 登记成已装载引用，也没有新增 `authorization_decisions` 或 `market_grant`。

## 测试

在同一工作区、Node v24.19.0：

- `node-agent/test/knowledge-reference.test.mjs`：**9/9**
- `node-agent/test/session-manifest.test.mjs`：**13/13**
- `node-agent/test/session-ready.test.mjs`：**15/15**
- 合并 spec 记录：`runs/node-agent-tests.txt`，37 pass / 0 fail
- `node --check`：`session-protocol.mjs`、`session-loader.mjs`、`session-client.mjs` 与本目录四个脚本，退出码 0
- `git diff --check`：干净

## 复现

```text
node .tasks/in-progress/ITEM117-M4-B3-A-C/drive.mjs
```

脚本固定使用 `C:\Program Files\nodejs\node.exe`，除非设置了 `NODE24`。它会自己拉起 embedded 18.4 和 Docker `postgres:16`，跑完删除数据目录和容器。不要把 `DATABASE_URL` 指到 5432；脚本会拒绝默认端口。

## NOT RUN

- 生产节点 `node.win.1` 的部署或升级
- 真实 RAGFlow / ContextForge
- 真实外部 QMS / ERP / RIT、外部 LAB、UI
- E-03 Ready 回传（本 lab 停在验签后的装载；没有向产品 Ready 路由提交）
- Docker postgres:18 的第三遍
- MARKET 保持关闭。本记录不宣称 M4 PASS，也不宣称生产准入。

## 脱敏

证据里的 lease nonce、签名值已去掉。没有写入 token、cookie、私钥或连接串口令。库口令只存在于当次进程环境，不在本目录的结果文件里。进程原文在 `runs/**/*.txt`（仓库忽略 `*.log`，所以提交的是同内容的 txt）。
