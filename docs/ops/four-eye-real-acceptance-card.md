# 真实四眼验收任务卡（Listing + Grant，tenant-a）

- 卡状态：**PASSED（2026-12-02 受控窗口；两链服务端事实通过）— 关窗 OPEN FINDING G-F1 已于 2026-12-03 由 AP-1 部署 + A 真人 SSO 补证关闭**
- 日期：2026-12-01（Asia/Shanghai）
- 授权：Human（**2026-12-02 改派：第三审批人由 `00001481`（旧）改为 `10043051`（新）**；**不创建审批、不代替投票、不绕过 SoD**）
- 环境：`10.0.6.185`；`deploy-governance-1`（image `sha256:1e01f243…`）、`deploy-postgres-1`（`mfg_governance`）
- 身份前置：[`four-eye-account-10043051.md`](./four-eye-account-10043051.md)（当前账号）；旧账号历史证据 [`four-eye-identity-00001481-2026-12-01.md`](./four-eye-identity-00001481-2026-12-01.md)
- UI 前置：**B-full 已交付** SEC 双票审批页 + 固定夹具 Listing 页，见 [`b-full-console-four-eye.md`](./b-full-console-four-eye.md)（§3）
- 执行前置：Human 确认受控窗口与两名审批人同时在线；三名真人各自独立 SSO 会话
- 生产准入：**未改变，仍 `NOT ADMITTED`**

> **2026-12-02 执行结果**：受控窗口已执行并关闭；Listing（`apr.mx5ixx4b…`）与 Grant（`apr.mx5jmjan…`）
> 均为 `APPROVED/2`、两票主体 `distinct=2`、`payloadHash MATCH`，业务对象 `PUBLISHED`/`ACTIVE`。
> 完整证据见 [`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md)。
> 关窗基线 `044eb636…` 已逐字节恢复；**OPEN FINDING G-F1**：Grant 写口在 `MARKET_GRANT_ENABLED` UNSET 时
> 默认开启（2026-12-02 已代码修复 fail-closed，**未部署**；见
> [`g-f1-grant-gate-default-failclosed.md`](./g-f1-grant-gate-default-failclosed.md)）。该 finding 已于 **2026-12-03** 由 AP-1 部署 + A 真人 SSO（`00001509`）补证关闭：G-F1 → `CLOSED (real SSO verified)`、G-F2 → `CLOSED (A verified 403+code; B verified details)`，见 [`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §10。生产准入仍 `NOT ADMITTED`。本卡 §1–§10 保留为执行前基线与判据。

> **2026-12-02 账号改派**：Human 授权第三审批人由 `00001481`（曾宇，**旧账号**）改为
> `10043051`（郑茂，新账号）。DB 与上游只读核对见 [`four-eye-account-10043051.md`](./four-eye-account-10043051.md)：
> `10043051` = `tenant-a` default + `mkt-listing-reviewer`/`mkt-grant-approver`（无 admin）；
> `00001481` 已置 `left` 并撤销两个审批角色（users 行与审计保留）。本卡以下内容已按新账号更新；
> 文中 `00001481` 仅作为**旧账号历史**出现。

> **2026-12-01 更新（B-full）**：Console 已具备 `sec-approvals`（SEC 双票审批）与 `fixture-listing`
> （Listing 固定夹具）两个页面并部署到线上；本卡默认执行方式由「模式 A 的 DevTools 脚本」改为
> **模式 B 的页面点击**。§3 保留 B-full 交付前的「无 SEC 审批 UI」事实作为历史注记，原因是当时
> 线上 bundle 确为旧版本；该结论已不适用于当前发布物。

## 0. 一句话结论

人员、租户、角色与 Console 页面均已就绪；Listing 与 Grant 的四眼顺序、窗口、证据与回滚已定义。
**当前未创建任何真实验收审批、未投任何真实票、未开任何 gate、未执行真实 Listing/Grant 写。**
页面层已由 B-full 交付并部署（e2e 26/26，stub 后端）；**真实后端双人投票仍 `NOT RUN`**（§3、§10）。

> 上段为 **2026-12-01 执行前基线**。2026-12-02 受控窗口已实际执行两链并关窗；结果与证据见
> [`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md)。

## 1. 人员与角色矩阵

| 用户 | 姓名 | 租户 | 角色（tenant-a） | Listing 流程 | Grant 流程 |
|---|---|---|---|---|---|
| `00002018` | 刘国良 | tenant-a（default） | `admin`、`mkt-grant-approver` | **申请人**（创建/提交/发布） | **审批人 1** |
| `00001509` | 黄国庆 | tenant-a（default） | `admin`、`mkt-listing-reviewer` | **审批人 1** | **申请人**（创建/提交/激活） |
| `10043051` | 郑茂 | tenant-a（default） | `mkt-listing-reviewer`、`mkt-grant-approver` | **审批人 2** | **审批人 2** |

`10043051` **没有** `admin`：只能审批，不能创建 Listing/Grant。这是有意的最小权限。

### 1.1 SoD 校核

| 流程 | 申请人 | 审批人 A | 审批人 B | 申请人是否在审批人内 | 两票是否不同主体 |
|---|---|---|---|---|---|
| Listing | `00002018` | `00001509` | `10043051` | 否 | 是 |
| Grant | `00001509` | `00002018` | `10043051` | 否 | 是 |

- 四眼计数：`market-listing-review` / `market-agent-grant` 均为 `requiredApproverCount=2`（已部署 image 只读核对）。
- 同一人第二票：服务端 `409 APPROVAL_SECOND_APPROVER_REQUIRED`；申请人自批：`403 APPROVAL_SOD_VIOLATION`。
- `10043051` 在两条流程中只做审批，从不当申请人；`00002018`/`00001509` 互为对方流程的申请人/审批人。

## 2. 登录与身份前提

1. 生产登录是**企业微信 OAuth2 SSO**：`/auth/wecom/login` → 企业微信授权 → `/auth/wecom/callback` →
   HttpOnly `mfg_token` cookie。没有本地密码或 CAS。
2. `10043051` 上游账号**已存在且 active**（`郑茂`、`status=1`、部门 `778`），部门链
   `778 → 777 → 766 → 7 → 192 → 1`，应用可见部门含 `192`；`redirect_domain=eaagp.lcetron.com:4433`。
   详见 [`four-eye-account-10043051.md`](./four-eye-account-10043051.md) §6。
3. DB 映射已建：`users(10043051, active)` + `user_tenants(tenant-a, default)` +
   `role_assignment(mkt-listing-reviewer, mkt-grant-approver, tenant-a)`。
4. **实际登录仍需郑茂本人完成**：本卡不代登、不签发其 JWT、不共享会话。首次登录后先验证
   `GET /auth/me` 返回 `userId=10043051`、`tenantIds=["tenant-a"]`、`roles` 含两个审批角色。
5. 两名审批人必须在**不同设备或不同浏览器 profile** 中各自登录；不得共用账号/会话/Cookie。
6. 每个操作人先截屏 `/auth/me`（含 userId 与时间），再执行本卡的对应动作。

> 若 `/auth/me` 的 `roles` 为空或 `tenantIds` 不含 `tenant-a`：停止，不要用 SQL 临时放宽；
> 先检查 `user_tenants.is_default` 与上游可见性。

## 3. 执行模式（B-full 已交付；Human 确认窗口与人员）

### 3.1 现状（2026-12-01 更新）

**Console 已具备 SEC 双票审批页与固定夹具 Listing 页**，由 B-full 于 2026-12-01 交付并部署：

| 项 | 事实 |
|---|---|
| 交付文档 | [`b-full-console-four-eye.md`](./b-full-console-four-eye.md) |
| 视图 | `sec-approvals`（SEC 双票审批）、`fixture-listing`（Listing 固定夹具） |
| 入口 | 无 URL 深链（App 用视图状态切换）；导航「任务、岗位与发布」下新增两项 |
| 审批页范围 | PENDING/类型/租户/subjectRef 过滤、四眼进度与决策记录、`decision-nonce → decide`、二次确认、错误码指引 |
| 夹具页范围 | 固定 payload 创建 → 提交（`expectedRevisionDigest`）→ 审批状态（只读）→ 发布；无通用作者编辑 |
| 构建/部署 | `index-DVqt9GDl.js`（sha256 `69553c19…`）已部署；served bundle 与本地构建逐字节一致 |
| 自动化 | vitest 21 文件 / 208 测试通过；浏览器 e2e **26/26 PASS**（真实 Chrome + 真实 `dist` + stub 后端，E0） |
| 未覆盖 | 真实后端双人投票、真实 Listing/Grant 写、受控窗口仍 **NOT RUN**；e2e 第二票由 stub 置位，不是真人投票（交付文档 §9） |

因此本卡默认按 **模式 B（页面点击）** 执行：三名真人各自 SSO 登录 → `00002018` 在「Listing 固定夹具」
创建并提交 → `00001509` 与 `10043051` 在「SEC 双票审批」各投一票 → `00002018` 回夹具页发布 → Grant 仍在
既有 UsageGrant/申请页创建并提交，审批在 SEC 页完成，激活回 UsageGrant 页。

### 3.2 历史注记（2026-12-01T03:30:07Z 之前，保留原事实）

> 以下为 B-full 部署前的核对结论，保留用于解释当时为何只能选模式 A；**不代表当前状态**。
>
> - 导航里的「发布审批」只处理 **PackageRelease**（`/api/v1/package-releases/*/approve`），不是 SEC 的四眼审批；
> - 全仓库 Console 源码/构建产物中没有 `/api/v1/approvals`、`decision-nonce`、`distinctApprovers`；
> - 线上 `https://eaagp.lcetron.com:4433/` 引用 `assets/index-ny_quuOf.js`（`Content-Length: 1181082`，
>   sha256 `aa58c668ab044615371c4ef2b0e75227dca41a805c948e5e62ff1623bb9dc99e`）；对该线上文件直接检索，
>   无 `/api/v1/approvals`、`decision-nonce`、`distinctApprovers`、`sec.approval` 字符串；
> - 也没有 MKT Listing 作者页面（只有能力申请/UsageGrant/订阅等页面）。
>
> 该旧 bundle 的 sha256 与 B-full 交付文档 §7.1 的部署前基线一致；部署后线上已引用
> `index-DVqt9GDl.js`，并能在 served bundle 中检索到上述标记（交付文档 §7.3）。因此该缺口**已关闭**，
> 不再是本卡阻断项。

### 3.3 模式 A（历史兜底；仅在 B-full 页面不可用时由 Human 明确授权）

- 每个真人用**自己的 SSO 会话**登录 `https://eaagp.lcetron.com:4433`，在浏览器 DevTools Console
  执行本卡附录 A 的**同源 `fetch` 脚本**（Cookie 自动携带，不接触/不打印 token）。
- 这是真人在自己的会话中执行的真实动作；脚本只调用与 Console 相同的治理 API，逐步 `console.log`
  与 `confirm` 展示审批对象、申请人、进度、payloadHash。
- 局限：不是“鼠标点击页面”，需要操作人能打开 DevTools 并复制脚本；每一步必须截屏 + 保存 JSON。
- **不得**用脚本冒充页面点击作为默认路径，不得让 Agent 代签，不得为凑演示临时改审批人数。

### 3.4 模式 B（已交付，本卡默认）

- 使用 [`b-full-console-four-eye.md`](./b-full-console-four-eye.md) §3 的「SEC 双票审批」页完成 L2/L3、
  G2/G3；使用 §4 的「Listing 固定夹具」页完成 L1/L4。
- 仍需 Human 确认：受控窗口（§4）、两名审批人同时在线、三名真人各自独立设备/会话。
- 执行时注意 B-full 的保留边界：审批列表固定 `limit=100`（无“加载更多”）、无 withdraw 入口、
  REJECT 未在真实后端演练、Grant 创建/激活仍走既有页面；这些不影响 L1–L4/G1–G4 主链，但不得据此
  宣称超出交付文档 §9 的覆盖。

> 本卡后续默认按**模式 B**描述“谁操作”；若 B-full 页面在窗口内不可用，Human 可明确改走模式 A，
> API 与证据不变。

## 4. 受控窗口（只由 Human/ops 操作）

窗口负责人：**Human 或其授权的 ops**（有 SSH 的人）。两名审批人不接触服务器、不改 `.env.prod`。

### 4.1 开窗前置检查（任一不符即停）

| 检查 | 期望值（2026-12-01 基线） |
|---|---|
| `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| `.env.prod` 行数 | 46 |
| `MARKET_*` 行数 | 0 |
| governance image | `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490` |
| healthz | 200 |
| 四眼注册表 | listing=2、grant=2、subscribe=1 |
| 活跃人类身份 | 3（`10043051/00001509/00002018`） |

若 sha 与基线不同：停止，先由 Human 确认当前 `.env.prod` 是否被其它窗口修改，再重新记录基线；不要覆盖别人的窗口。

### 4.2 开窗（T0）

```bash
TS=$(date -u +%Y%m%dT%H%M%SZ)
DIR=/opt/eaagp/evidence/four-eye-real-acceptance/$TS
mkdir -p "$DIR"
cd /opt/eaagp/deploy
sha256sum .env.prod | tee "$DIR/env.baseline.sha"
wc -l < .env.prod | tee "$DIR/env.baseline.lines"
cp -p .env.prod "$DIR/env.prod.baseline"
cmp -s .env.prod "$DIR/env.prod.baseline" && echo BACKUP_OK
printf 'MARKET_LISTING_ENABLED=true\nMARKET_GRANT_ENABLED=true\n' >> .env.prod
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance
```

开窗后验证（全部满足才进入 §5）：

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz   # 200
docker exec deploy-governance-1 printenv MARKET_LISTING_ENABLED          # true
docker exec deploy-governance-1 printenv MARKET_GRANT_ENABLED            # true
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE            # 空
docker exec deploy-governance-1 printenv AUTH_DISABLED                    # false
```

记录：新 `.env.prod` sha、容器两开关、healthz、开窗时间。

### 4.3 关窗（T4，无论成功/失败都执行）

```bash
cd /opt/eaagp/deploy
cp -p "$DIR/env.prod.baseline" .env.prod
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz   # 200
sha256sum .env.prod
cmp -s .env.prod "$DIR/env.prod.baseline" && echo BYTE_IDENTICAL=true
grep -c '^MARKET_' .env.prod || true                                      # 0
docker exec deploy-governance-1 printenv MARKET_LISTING_ENABLED || echo UNSET
docker exec deploy-governance-1 printenv MARKET_GRANT_ENABLED || echo UNSET
```

关窗写口探针（由 `10043051` 在其自己的会话执行，**不产生数据**）：

```js
// 期望 HTTP 403 {"error":{"code":"FEATURE_DISABLED",...}}
const r = await fetch('/api/v1/market/listings', {
  method: 'POST', credentials: 'same-origin',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'WINDOW_CLOSED_PROBE' }),
});
console.log(r.status, await r.text());
```

### 4.4 异常/中止

- 任一步失败：**先关窗**（§4.3），再排查；不要让 gate 保持开启。
- 已产生的 Listing/Grant/审批**不删除、不改写**；保留为证据，按 §9 处置。
- 若窗口超过预定时间（建议 ≤ 60 分钟）仍未完成：关窗，记录未完成步骤，重新约时间。

## 5. Listing 链（申请人 `00002018`；审批人 `00001509` + `10043051`）

> 模式 B（默认）：L1/L4 在「Listing 固定夹具」页点击，L2/L3 在「SEC 双票审批」页点击；下表 API 是
> 同一动作的服务端契约，用于核对响应，不要求操作人手写请求。模式 A 的脚本见附录 A。

### 5.1 顺序与期望

| # | 操作人 | 动作 | 接口 | 期望结果 |
|---|---|---|---|---|
| L0 | `00002018` | 确认本人会话 | `GET /auth/me` | `userId=00002018`；roles 含 admin / grant-approver |
| L1 | `00002018` | 创建 Listing + 提交审核 | `POST /api/v1/market/listings` → `POST …/revisions/{no}/submit` | `201` 创建；`202` 提交；返回 `approvalId`，`requiredApproverCount=2`，requester=`00002018` |
| L2 | `00001509` | 第 1 票 APPROVE | `decision-nonce` → `decide` | `200`；`PENDING`；`1/2`；`distinctApprovers=1`；`pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED` |
| L2N | `00001509`（可选） | 同一人再投一票 | `decision-nonce` | `409 APPROVAL_SECOND_APPROVER_REQUIRED`（不消费 nonce） |
| L2S | `00002018`（可选） | 申请人自批 | `decide` | `403 APPROVAL_SOD_VIOLATION`（拒绝审计） |
| L3 | `10043051` | 第 2 票 APPROVE | `decision-nonce` → `decide` | `200`；`APPROVED`；`2/2`；`distinctApprovers=2`；`activationState=ACTIVATION_PENDING` |
| L4 | `00002018` | 发布 Listing | `POST /api/v1/market/listings/{id}/publish` | `200`；Listing `PUBLISHED` |
| L5 | `00002018` | 交付 Grant 锚点 | — | 把 `listingId`、`revisionNo`、`revisionDigest`、`listingTitle` 交给 `00001509` |

要点：

- L2N/L2S 是**可选的负例**；做了会留下 DENY 审计，属预期证据。不做也不影响 L3。
- L3 必须由**不同的人**（`10043051`）且不是申请人；服务端按 `lower(btrim(approver_id))` 去重。
- L4 只能由申请人/管理角色执行；必须在 Listing 审批 `APPROVED` 后。
- 当前没有 `PUBLISHED` Listing（历史测试 Listing 均 `IN_REVIEW`/`UNLISTED`），所以 Grant 必须等本条 Listing 发布。

### 5.2 证据（逐项保存）

```sql
-- 审批行
SELECT id, approval_type, status, requester_principal_id, required_approver_count,
       approvals_received, activation_state, payload_hash, expires_at
  FROM approvals WHERE id = '<listing_approval_id>';

-- 两票不同主体
SELECT approval_id, approver_id, decision, decision_source, decided_at
  FROM approval_decisions WHERE approval_id = '<listing_approval_id>'
 ORDER BY decided_at, id;

SELECT count(DISTINCT lower(btrim(approver_id))) FILTER (WHERE decision='APPROVE') AS distinct_approvers
  FROM approval_decisions WHERE approval_id = '<listing_approval_id>';

-- 审计（request + nonce issued + 两票；负例另有 DENY）
SELECT id, user_id, resource, action, allowed, data_scope, when_ts
  FROM authz_log
 WHERE resource = 'approval:<listing_approval_id>'
    OR data_scope LIKE '%<listing_approval_id>%'
 ORDER BY id;

-- 发布审计
SELECT id, user_id, resource, action, allowed, when_ts
  FROM authz_log WHERE resource = 'market:listing:<listing_id>' ORDER BY id;
```

期望：`status=APPROVED`；两条 `APPROVE`，`approver_id` 恰为 `00001509`、`10043051`；`distinct_approvers=2`；
`requester_principal_id=00002018`；Listing 状态 `PUBLISHED`。

## 6. Grant 链（申请人 `00001509`；审批人 `00002018` + `10043051`）

> 模式 B（默认）：G1/G4 在既有 UsageGrant/申请页完成，G2/G3 在「SEC 双票审批」页点击；Grant 的创建与激活
> 尚未并入 B-full 新页（交付文档 §2、§9），不要据此认为 Grant 全链都已页面化。

### 6.1 顺序与期望

| # | 操作人 | 动作 | 接口 | 期望结果 |
|---|---|---|---|---|
| G0 | `00001509` | 确认本人会话 | `GET /auth/me` | `userId=00001509`；roles 含 admin / listing-reviewer |
| G1 | `00001509` | 从 PUBLISHED Listing 创建 Grant + 提交 | `POST /api/v1/market/agent-grants` → `POST …/{grantId}/submit` | `201` 创建；`202` 提交；返回 `approvalId`，requester=`00001509`，`requiredApproverCount=2` |
| G2 | `00002018` | 第 1 票 APPROVE | `decision-nonce` → `decide` | `200`；`PENDING`；`1/2`；`pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED` |
| G3 | `10043051` | 第 2 票 APPROVE | `decision-nonce` → `decide` | `200`；`APPROVED`；`2/2`；`distinctApprovers=2` |
| G4 | `00001509` | 激活 Grant | `POST /api/v1/market/agent-grants/{grantId}/activate` | `200`；Grant `ACTIVE`；审批保持 `APPROVED`（activationState 以 DB 为准） |
| G5 | `00001509` | 交付证据 | — | 保存 Grant 详情、审批详情、两票 JSON |

要点：

- Grant 必须钉住 L4 发布后的 Listing revision（`listingId`/`revisionNo`/`revisionDigest`）。
- G1 的 `Idempotency-Key` 每次提交用新值；失败重试不要复用旧的提交 key。
- G4 激活由申请人 `00001509` 执行（有 `admin`，满足 `mkt.grant.manage`）；不是审批票。
- 若 Grant 激活返回 `409 GRANT_APPROVAL_PAYLOAD_MISMATCH`/`GRANT_CONCURRENT_STATE`：停止，保留现场，按 §8 判失败；不要改 DB。

### 6.2 证据

```sql
SELECT id, approval_type, status, requester_principal_id, required_approver_count,
       approvals_received, activation_state, payload_hash, expires_at
  FROM approvals WHERE id = '<grant_approval_id>';

SELECT approval_id, approver_id, decision, decision_source, decided_at
  FROM approval_decisions WHERE approval_id = '<grant_approval_id>'
 ORDER BY decided_at, id;

SELECT count(DISTINCT lower(btrim(approver_id))) FILTER (WHERE decision='APPROVE') AS distinct_approvers
  FROM approval_decisions WHERE approval_id = '<grant_approval_id>';

SELECT grant_id, status, listing_id, revision_no, approval_id, effective_at, updated_at
  FROM market_grant WHERE grant_id = '<grant_id>';

SELECT id, user_id, resource, action, allowed, when_ts
  FROM authz_log
 WHERE resource IN ('approval:<grant_approval_id>', 'market:grant:<grant_id>')
    OR data_scope LIKE '%<grant_approval_id>%'
 ORDER BY id;
```

期望：Grant 审批 `APPROVED`，两票 `00002018` + `10043051`，`distinct_approvers=2`，申请人 `00001509`；
Grant `ACTIVE`；审计含 `sec.approval.request`、两次 `sec.approval.decide`（含 `APPROVAL_PARTIALLY_APPROVED` /
`APPROVAL_DECIDED`）、`mkt.grant.manage`（`GRANT_ACTIVATED`）。

## 7. 证据包（验收必须提交）

| # | 证据 | 形式 | 通过标准 |
|---|---|---|---|
| E1 | 三人的 `/auth/me` | 截屏 + JSON | 分别显示 `00002018`/`00001509`/`10043051`，不同设备/会话 |
| E2 | Listing 创建/提交响应 | 截屏/日志 | `201`/`202`；`approvalId`；`requiredApproverCount=2`；requester=`00002018` |
| E3 | Listing 两票响应 | 截屏/日志 | 第 1 票 `1/2` + `pendingCode`；第 2 票 `2/2` + `APPROVED` |
| E4 | Listing 审批 DB 事实 | SQL 输出 | `status=APPROVED`；`distinct_approvers=2`；两 `approver_id` 不同 |
| E5 | Listing 发布 | 截屏 + DB | Listing `PUBLISHED`；`mkt.listing.publish` 审计 actor=`00002018` |
| E6 | Grant 创建/提交响应 | 截屏/日志 | `202`；`approvalId`；requester=`00001509`；required=2 |
| E7 | Grant 两票响应 | 截屏/日志 | `1/2` → `2/2`；`distinctApprovers=2`；`APPROVED` |
| E8 | Grant 激活 | 截屏 + DB | Grant `ACTIVE`；审批 `APPROVED` |
| E9 | 审计链 | SQL 输出 | request + nonce + 两票 + activate；无第三人投票 |
| E10 | 窗口关闭 | 命令输出 | `.env.prod` sha 与基线一致、`BYTE_IDENTICAL=true`、`MARKET_*`=0、容器开关 `UNSET`、写口 `403 FEATURE_DISABLED` |
| E11 | 原始日志目录 | 服务器路径 | `/opt/eaagp/evidence/four-eye-real-acceptance/<TS>/` 下完整 |

建议的文件命名：`listing-create.json`、`listing-vote-00001509.json`、`listing-vote-10043051.json`、
`listing-approval.sql.txt`、`grant-create.json`、`grant-vote-00002018.json`、`grant-vote-10043051.json`、
`grant-approval.sql.txt`、`window-open.log`、`window-close.log`。

## 8. 通过 / 失败判据

**PASS 必须同时满足：**

1. Listing：审批 `APPROVED`、`distinct_approvers=2`、两票主体恰为 `00001509` + `10043051`、申请人 `00002018` 未投票；Listing `PUBLISHED`。
2. Grant：审批 `APPROVED`、`distinct_approvers=2`、两票主体恰为 `00002018` + `10043051`、申请人 `00001509` 未投票；Grant `ACTIVE`。
3. 没有第三人投票、没有同一人两票、没有申请人自批通过（负例只会得到 403/409）。
4. 没有 Agent 创建的审批、没有 Agent 代签的票（证据里每个 `approver_id` 都对应一个真人会话）。
5. 窗口关闭后 `.env.prod` 与基线逐字节一致、两 gate 为 `UNSET`、写口 `403 FEATURE_DISABLED`、healthz 200。
6. E1–E11 完整。

**失败/阻断处置：**

- 任一票不是预期主体、或出现 `APPROVED` 但 distinct<2：立即停止，关窗，保留现场，报 **FAIL**。
- 审批过期（TTL）导致无法继续：关窗，保留 EXPIRED 事实；重新约窗口，不要 SQL 续期。
- 网络/SSO 失败：停止；不要用本地造 token 代替真人。
- 窗口/证据缺失：按 **BLOCKED**，不按 PASS。

## 9. 回滚 / 收尾

### 9.1 窗口回滚（最高优先级）

见 §4.3。恢复 `.env.prod` + 重建 governance + healthz 200 + `BYTE_IDENTICAL=true` + 写口 403。

### 9.2 业务数据收尾（验收后；由 Human 决定）

- 下架测试 Listing：`POST /api/v1/market/listings/{id}/unlist`，`reason=TEST_FIXTURE_FOUR_EYE`（需窗口开启）。
- 撤销测试 Grant：`POST /api/v1/market/agent-grants/{grantId}/revoke`，`reason=TEST_FIXTURE_FOUR_EYE`（需窗口开启）。
- **不删除**审批、决策、审计、Listing/Grant 行；保留为验收证据。
- 若无法在窗口内收尾：先关窗，留下 `PUBLISHED`/`ACTIVE` 测试数据并登记，另约窗口清理。

### 9.3 身份回滚（仅取消验收时）

见 [`four-eye-account-10043051.md`](./four-eye-account-10043051.md) §11：回退角色与状态；是否彻底停用由 Human 决定；保留 `authz_log`。

### 9.4 代码/镜像回滚

本卡**不改代码、不新增迁移、不重建镜像**，无代码回滚项。

## 10. NOT RUN / 开放项

1. 真实登录（`10043051`）、四眼投票、窗口开启：**均未执行**（B-full 页面已就绪，不等于已投票）。
2. B-full 页面已交付（§3）；真实后端双人投票/Listing 发布/Grant 激活仍 `NOT RUN`，需 Human 开窗并安排两名审批人同时在线。
   页面层未覆盖：审批列表分页、withdraw、REJECT 真实后端演练（见交付文档 §9）。
3. 原 `apr.mx41brqz.6d4616746a5343db`（`expires_at=2026-12-02T01:45:20Z`，09:45:20 CST）不是本卡证据；
   按 TTL **已于 2026-12-02 过期**（09:50 CST 复核：超期 4m58s；DB `status` 仍 PENDING，读投影按 EXPIRED 处理）。
   不复用、不补票、不跑 sweep；窗口内禁止对它投票。
4. 两名审批人同时在线的时间窗未定；建议 ≤60 分钟。
5. 生产准入未改变（`NOT ADMITTED`）。

## 附录 A：同源会话脚本（模式 A）

> 使用前提：已用**本人**企业微信 SSO 登录 `https://eaagp.lcetron.com:4433`；打开 DevTools → Console；
> 每条脚本先看输出再确认。脚本不读取/不打印 Cookie 或 token。**以下脚本尚未在真实会话执行（NOT RUN）**，
> 首次执行即验收本身；任何一步非预期就停止并关窗。

### A0. 身份自检（三人各自执行）

```js
(async () => {
  const me = await (await fetch('/auth/me', { credentials: 'same-origin' })).json();
  console.log('ME', JSON.stringify(me, null, 2));
  alert(JSON.stringify(me, null, 2));
})();
```

期望：`userId` 是自己的工号；`tenantIds` 含 `tenant-a`；`10043051` 的 `roles` 含两个审批角色。

### A1. Listing 创建 + 提交（仅 `00002018`）

```js
(async () => {
  const ME = '00002018';
  const me = await (await fetch('/auth/me', { credentials: 'same-origin' })).json();
  if (me.userId !== ME) throw new Error(`wrong session: ${me.userId} != ${ME}`);
  const payload = {
    title: 'TEST_FIXTURE_FOUR_EYE_20261201',
    edition: '1.0',
    summary: 'FOUR_EYE_REAL_ACCEPTANCE tenant-a Listing; not production admission',
    domain: 'quality',
    source: {
      rolePackageId: 'role.qms-e2e@2.0.0',
      packageDigest: 'sha256:7a8e8a79739c3485e9d0dafba34993a8bc0cfeded6561a30675d6bfe79f61abc',
      releaseId: 'rel.1796089372559',
      releaseContentDigest: 'sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538',
      evaluationRunId: 'evr.1796089372536',
      evaluationDigest: 'sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538',
      screenshotRefs: [],
      frozen: true,
      dependenciesClosed: true,
      evaluationStatus: 'PASSED',
    },
    executionModes: 'SESSION',
    capabilityManifest: {
      skills: [],
      tools: [{ toolId: 'tool.qms.search_quality_records', version: '1.0.1',
                schemaDigest: 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4',
                executionMode: 'GATEWAY' }],
      knowledge: [{ knowledgeId: 'knowledge.mfg-quality', version: '1.0.0',
                    contentDigest: 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61' }],
      contexts: [],
      dataScopes: ['qms.quality.read'],
    },
    dataScopes: ['qms.quality.read'],
  };
  const cr = await fetch('/api/v1/market/listings', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const c = await cr.json();
  console.log('CREATE', cr.status, c);
  if (cr.status !== 201) throw new Error('create failed: ' + cr.status);
  const listingId = c.listingId;
  const revisionNo = c.currentRevisionNo ?? c.currentRevision?.revisionNo;
  const revisionDigest = c.currentRevision?.revisionDigest;
  if (!listingId || !revisionNo || !revisionDigest) throw new Error('missing revision facts');
  const sr = await fetch(`/api/v1/market/listings/${listingId}/revisions/${revisionNo}/submit`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevisionDigest: revisionDigest }),
  });
  const s = await sr.json();
  console.log('SUBMIT', sr.status, s);
  const handoff = { listingId, revisionNo, revisionDigest,
                    approvalId: s.currentRevision?.approvalId ?? s.approvalId ?? null };
  alert('HANDOFF\n' + JSON.stringify(handoff, null, 2));
  console.log('HANDOFF', JSON.stringify(handoff, null, 2));
})();
```

### A2. 投一票（`00001509` 和 `10043051` 各自执行；一票一次）

```js
(async () => {
  const approvalId = prompt('Approval ID (apr.…)');
  if (!approvalId) return;
  const me = await (await fetch('/auth/me', { credentials: 'same-origin' })).json();
  const d = await (await fetch('/api/v1/approvals/' + encodeURIComponent(approvalId),
    { credentials: 'same-origin' })).json();
  console.log('ME', me); console.log('APPROVAL', d);
  if (d.requester?.principalId === me.userId) throw new Error('SoD: requester cannot decide');
  if (d.status !== 'PENDING' || !d.capabilities?.canDecide) {
    throw new Error('not decidable: ' + JSON.stringify({
      status: d.status, canDecide: d.capabilities?.canDecide,
      received: d.approvalsReceived, required: d.requiredApproverCount,
    }));
  }
  const ok = confirm(
    `作为 ${me.userId} 投 APPROVE？\n\n` +
    `approval: ${approvalId}\nkind: ${d.kind}\nrequester: ${d.requester?.principalId}\n` +
    `进度: ${d.approvalsReceived}/${d.requiredApproverCount}\npayloadHash: ${d.payloadHashExpected}`
  );
  if (!ok) return;
  const nr = await fetch(`/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: '{}',
  });
  const n = await nr.json();
  console.log('NONCE', nr.status, n);
  if (!n.nonce) throw new Error('nonce failed: ' + JSON.stringify(n));
  const dr = await fetch(`/api/v1/approvals/${encodeURIComponent(approvalId)}/decide`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      decision: 'APPROVE',
      expectedPayloadHash: d.payloadHashExpected,
      nonce: n.nonce,
      reason: 'FOUR_EYE_REAL_ACCEPTANCE',
    }),
  });
  const dj = await dr.json();
  console.log('DECIDE', dr.status, dj);
  alert(`HTTP ${dr.status}\n` + JSON.stringify(dj, null, 2));
})();
```

期望：第一票 `200` + `PENDING` + `1/2` + `pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED`；
第二票 `200` + `APPROVED` + `2/2` + `distinctApprovers=2`。

### A3. 发布 Listing（仅 `00002018`，在 Listing 审批 `APPROVED` 后）

```js
(async () => {
  const id = prompt('Listing ID (lst_…)');
  if (!id) return;
  const r = await fetch(`/api/v1/market/listings/${encodeURIComponent(id)}/publish`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: '{}',
  });
  console.log(r.status, await r.text());
  alert(`HTTP ${r.status}`);
})();
```

### A4. 创建 + 提交 Grant（仅 `00001509`，使用 A3 后的 Listing）

```js
(async () => {
  const ME = '00001509';
  const me = await (await fetch('/auth/me', { credentials: 'same-origin' })).json();
  if (me.userId !== ME) throw new Error(`wrong session: ${me.userId} != ${ME}`);
  const listingId = prompt('Listing ID (lst_…)');
  const revisionNo = prompt('Revision no (lrev_…)');
  const revisionDigest = prompt('Revision digest (sha256:…)');
  if (!listingId || !revisionNo || !revisionDigest) return;
  const idem = 'four-eye-grant-' + Date.now();
  const body = {
    tenantId: 'tenant-a',
    listingId, revisionNo, revisionDigest,
    subject: { type: 'ORG_POSITION', orgPositionIds: ['pos.e37.quality'] },
    allowedCapabilities: {
      skills: [],
      tools: ['tool.qms.search_quality_records@1.0.1'],
      contexts: [],
      dataScopes: ['qms.quality.read'],
      knowledge: ['knowledge.mfg-quality@1.0.0'],
    },
    purpose: 'FOUR_EYE_REAL_ACCEPTANCE',
    expiresAt: null,
  };
  const cr = await fetch('/api/v1/market/agent-grants', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'idempotency-key': idem },
    body: JSON.stringify(body),
  });
  const c = await cr.json();
  console.log('CREATE', cr.status, c);
  if (cr.status !== 201) throw new Error('grant create failed: ' + cr.status);
  const grantId = c.grantId ?? c.grant?.grantId;
  if (!grantId) throw new Error('missing grantId');
  const sr = await fetch(`/api/v1/market/agent-grants/${grantId}/submit`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'idempotency-key': idem + '-submit' },
    body: JSON.stringify({ tenantId: 'tenant-a' }),
  });
  const s = await sr.json();
  console.log('SUBMIT', sr.status, s);
  alert('HANDOFF\n' + JSON.stringify({ grantId, approvalId: s.approvalId, payloadHash: s.payloadHash }, null, 2));
  console.log('HANDOFF', JSON.stringify({ grantId, approvalId: s.approvalId, payloadHash: s.payloadHash }, null, 2));
})();
```

### A5. 激活 Grant（仅 `00001509`，在 Grant 审批 `APPROVED` 后）

```js
(async () => {
  const id = prompt('Grant ID (agr…)');
  if (!id) return;
  const r = await fetch(`/api/v1/market/agent-grants/${encodeURIComponent(id)}/activate`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenantId: 'tenant-a' }),
  });
  console.log(r.status, await r.text());
  alert(`HTTP ${r.status}`);
})();
```

### A6. 关窗写口探针（仅 `10043051`，窗口关闭后）

```js
(async () => {
  const me = await (await fetch('/auth/me', { credentials: 'same-origin' })).json();
  if (me.userId !== '10043051') throw new Error('wrong session');
  const r = await fetch('/api/v1/market/listings', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'WINDOW_CLOSED_PROBE' }),
  });
  console.log(r.status, await r.text());
  alert(`HTTP ${r.status}（期望 403 FEATURE_DISABLED）`);
})();
```

## 附录 B：窗口/证据命令速查

```bash
# 服务器证据目录
DIR=/opt/eaagp/evidence/four-eye-real-acceptance/<TS>

# 审批 + 决策 + 不同主体数
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT id,approval_type,status,requester_principal_id,required_approver_count,approvals_received,activation_state,expires_at FROM approvals WHERE id IN ('<L_APR>','<G_APR>');" \
  -c "SELECT approval_id,approver_id,decision,decision_source,decided_at FROM approval_decisions WHERE approval_id IN ('<L_APR>','<G_APR>') ORDER BY approval_id,decided_at;" \
  -c "SELECT approval_id,count(DISTINCT lower(btrim(approver_id))) FILTER (WHERE decision='APPROVE') AS distinct_approvers FROM approval_decisions WHERE approval_id IN ('<L_APR>','<G_APR>') GROUP BY approval_id;"

# Listing / Grant 状态
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT id,status,current_revision_no,publisher_id FROM market_listing WHERE id='<LST>';" \
  -c "SELECT grant_id,status,listing_id,revision_no,approval_id,effective_at FROM market_grant WHERE grant_id='<AGR>';"

# 窗口关闭核验
sha256sum /opt/eaagp/deploy/.env.prod
cmp -s /opt/eaagp/deploy/.env.prod "$DIR/env.prod.baseline" && echo BYTE_IDENTICAL=true
grep -c '^MARKET_' /opt/eaagp/deploy/.env.prod || true
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
```
