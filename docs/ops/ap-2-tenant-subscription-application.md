# AP-2 变更申请：tenant-a 订阅门 `market.subscription.required=true`

- 申请编号：**AP-2**（D3 / P1-C4a）
- 状态：**PREPARED / NOT RUN（仅准备申请，不授权执行；未写库、未改 env、未重启）**
- 日期：2026-12-03（Asia/Shanghai）
- 编写基线：仓库 HEAD `f5dc1b5`；生产 governance 镜像 `sha256:48684e18…`（AP-1，候选 `92f05d7`，`governance/` tree `6e359d28…`）
- 变更对象：`tenant_config` **一行** —— `tenant-a / market.subscription.required = true`
- 变更性质：生产配置数据写入（单行、单事务、可 `DELETE` 回滚；无 schema 变更、无部署、无重启）
- 授权：**需 Human 单独批准 AP-2**；本文件**不构成**授权、批准或执行记录
- 关联：[`d3-change-package.md`](./d3-change-package.md) §5–§7（AP-2 权威设计）、[`d3-production-apply-runbook.md`](./d3-production-apply-runbook.md)、[`d3-tenant-config-implementation.md`](./d3-tenant-config-implementation.md)、[`ap-1-deployment-evidence.md`](./ap-1-deployment-evidence.md)、[`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md)、[ADR-0022](../adr/0022-tenant-config-override.md)、[`post-p1-open-items.md`](./post-p1-open-items.md)

> **一句话：在 `tenant_config` 写一行 `tenant-a / market.subscription.required = true`，使 tenant-a 的新 Session 创建（以及既有 Session 的 runtime resolve P7）要求该 Grant 上有 ACTIVE 且在窗口内的 Subscription；全局 env、`default` 与其他租户、既有 Session 数据、四眼/Listing/Grant 审批、C1/RIT 均不变。当前 tenant-a `ACTIVE Grant = 0`，因此短期可观测影响为 0；该行是对「未来新建的 tenant-a ACTIVE Grant」生效的门。**
>
> **本申请只准备变更，不执行。** 未获 Human 对 AP-2 的明确批准前，不得运行任何 `--apply`、不得写 `tenant_config`、不得改 `.env.prod`/compose/容器 env、不得开/关任何 `MARKET_*` gate。

---

## 0. 申请状态

| 项 | 状态 |
|---|---|
| 申请文件 | **PREPARED**（本文件，2026-12-03） |
| 生产执行 | **NOT RUN**：`tenant_config` 仍 0 行；未调用 `--mode apply --apply` |
| 授权 | **未获 AP-2**；需 Human 在生产窗口前单独批准（§7.3） |
| 前置 AP-1 | **已完成**（2026-12-02；v64 已应用、D3 代码已部署；真人 SSO 补证 2026-12-03 PASS） |
| 前置 preflight | **PASS（2026-12-03）**：只读 preflight `READY_TO_APPLY`（failCount=0 / warnCount=0），未写库；见 [`ap-2-preflight-20261203.md`](./ap-2-preflight-20261203.md) |
| 影响面 | tenant-a 的 Session 订阅门（新 Session 创建 + runtime resolve P7）；其他租户与审批链不变 |
| 回滚 | `DELETE` 单行（首选，无需重启）；授权点 AP-4 |
| 业务验收 | AP-3（Manager/QA），在 AP-2 执行并验证后 |

---

## 1. 变更内容

### 1.1 对象与语义

| 项 | 值 |
|---|---|
| 表 | `tenant_config`（v64，expand-only；7 列，主键 `(tenant_id, config_key)`） |
| `tenant_id` | `tenant-a`（`tenants.id` 外键，`ON DELETE CASCADE`） |
| `config_key` | `market.subscription.required`（`TENANT_CONFIG_SPECS` 中唯一已登记键） |
| `value` | JSONB 布尔 `true`（**不是**字符串 `"true"`，也**不是**对象 `{"required":true}`） |
| `updated_by` | 操作人标识（窗口内指定；脚本参数 `--operator`） |
| `note` | `D3 acceptance window=<window-id> operator=<operator>` |
| `revision` | 首次写入 = **1**；同一行再次 `ON CONFLICT DO UPDATE` 时 +1 |
| `updated_at` | 写入时 `now()` |

生效语义（代码事实，[`subscription.ts`](../../governance/src/market/subscription.ts) `resolveSubscriptionRequired`）：

```
effective(tenant) = tenant_config 行（合法值）
                  : 全局 env `MARKET_SUBSCRIPTION_REQUIRED`（含租户收窄名单）
                  : 内置默认 false
```

- 本键的**唯一**生产效果：tenant-a 的订阅门从「不要求」变为「要求」；全局层保持 `false`。
- 覆盖层**本身不定义额外拒绝规则**：拒绝仍由「键=true + 该 Grant 无 ACTIVE Subscription」共同决定；覆盖值本身不授予任何能力。
- 不新增 HTTP 管理面：写入只走受控运维脚本/SQL（`putTenantConfigOverride` 仅服务层导出，无路由）。

### 1.2 唯一写操作（生产首选脚本，不手工执行 SQL）

脚本：[`deploy/d3-apply-tenant-config.sh`](../../deploy/d3-apply-tenant-config.sh)（治理主机端，默认 dry-run）/
[`deploy/d3-apply-tenant-config.mjs`](../../deploy/d3-apply-tenant-config.mjs)（操作端 SSH 包装器）。
2026-12-03 仓库版本 sha256：`.sh` **`89f1890f9b83178a88a0c36225f0b3a086a705a0489086f3976eb046436de4e3`**（v1.0.1，窗口前 preflight 修复运行时探针落盘路径，见 [`ap-2-preflight-20261203.md`](./ap-2-preflight-20261203.md) §4；旧 v1.0.0 为 `ffc3aea6…`，其 `--mode verify` 会因 `/tmp` 下 `ERR_MODULE_NOT_FOUND` 误判失败）；
`.mjs` `3893e439df2b8eb29ff84f3228589853ad4cd30370bdbd0edeb4fef765fd1d35`（未变）。执行前须在操作端重算并与实际执行版本一致（包装器每次运行都会上传本地 `.sh` 并做 sha256 比对）。

```powershell
$env:EAAGP_SUDO_PW = '<从密码库注入>'
node deploy/d3-apply-tenant-config.mjs `
  --host <治理主机> `
  --mode apply --apply `
  --window-id D3-<YYYYMMDD>-01 `
  --operator <操作人标识> `
  --confirm APPLY-TENANT-A `
  --out .tmp\d3-ap2-apply-<window>.log
Remove-Item Env:EAAGP_SUDO_PW
```

脚本内部实际执行的 SQL（**唯一写语句**，单事务）：

```sql
BEGIN;
INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
VALUES ('tenant-a', 'market.subscription.required', 'true'::jsonb,
        '<operator>', 'D3 acceptance window=<window-id> operator=<operator>')
ON CONFLICT (tenant_id, config_key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_by = EXCLUDED.updated_by,
  note = EXCLUDED.note,
  revision = tenant_config.revision + 1,
  updated_at = now()
RETURNING tenant_id, config_key, value, revision, updated_at;
COMMIT;
```

- `'true'::jsonb` 产生 JSON 布尔 `true`；应用层 `parseBooleanConfigValue` 严格接受 boolean 与既有 env 词表，**对象/数组/未知字符串一律非法并回落全局层**（`TENANT_CONFIG_INVALID`）。
- 生产**不手工执行**上述 SQL；仅当脚本不可用且 AP-4 + 双人批准时，才按 [`d3-production-apply-runbook.md`](./d3-production-apply-runbook.md) §5.2 手工等价执行，并保留输出。

### 1.3 字段与值

| 字段 | 类型/约束 | 本次值 | 说明 |
|---|---|---|---|
| `tenant_id` | `TEXT NOT NULL`，FK → `tenants(id)` | `tenant-a` | 租户必须存在且 active（preflight 检查） |
| `config_key` | `TEXT NOT NULL` | `market.subscription.required` | 唯一已登记键；其他键不得写 |
| `value` | `JSONB NOT NULL` | `true`（boolean） | 写侧无库级语义校验；读侧严格解析 |
| `revision` | `INTEGER NOT NULL DEFAULT 1 CHECK (>=1)` | 首次 `1` | 重复写入 +1；脚本已 true 时 `ALREADY_APPLIED` 不增 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | 窗口时间 | 运维证据 |
| `updated_by` | `TEXT NULL` | `--operator` | 操作人；与见证人记录一致 |
| `note` | `TEXT NULL` | 含窗口 ID | 可追溯到本次授权 |

### 1.4 唯一键与幂等

| 问题 | 结论 |
|---|---|
| 唯一约束 | 主键 `(tenant_id, config_key)`：每租户每键**至多一行**；`ON CONFLICT` 的冲突目标 |
| 重复执行会不会多一行？ | 不会。始终一行；后提交者覆盖值/元数据 |
| 重复执行会不会改 `revision`？ | 手工 SQL **会**（每次 +1）；脚本在「已是 true」时返回 `ALREADY_APPLIED`，只做 verify，**不增加 revision** |
| 重复执行会不会改 `updated_at/by/note`？ | 手工 SQL 会；脚本 `ALREADY_APPLIED` 不会 |
| 并发写入 | 主键保证一行；窗口内串行、双人；并发会以后提交者为准（AP-2 禁止并发操作） |
| 租户不存在 | 外键失败 → 事务回滚，零行 |
| 值写错 | 表不校验语义；应用读侧忽略坏值并回落全局层（fail-safe），但**仍视为 verify 失败并回滚** |
| 行被误删 | tenant-a 立即回落全局 `false`；无需重启（每次判定实时查表，无缓存） |

### 1.5 明确不改变

- **不改** `.env.prod` / compose / 容器 env / Secret；不设置 `MARKET_SUBSCRIPTION_REQUIRED`（保持 UNSET/空）。
- **不改** `RUNTIME_IDENTITY_MODE`（保持未设置）、`MARKET_GRANT_ENABLED` / `MARKET_LISTING_ENABLED` / `MARKET_APPLICATION_ENABLED`（保持 UNSET；G-F1/G-F2 继续 fail-closed）。
- **不改** schema：不跑迁移、不改 `schema_migrations`（保持 70）、不 `DROP`/`ALTER`。
- **不写**其他租户、其他键、Grant、Subscription、Session、审批、Listing、`authz_log`。
- **不部署、不重建、不重启**；不执行 C1 enforce；不执行 AP-1 范围动作。

---

## 2. 变更前值 / 变更后值

### 2.1 变更前（只读事实，2026-12-03 最近一次核对）

| 项 | 变更前 | 证据/来源 |
|---|---|---|
| `tenant_config` 行数 | **0** | AP-1 部署后 0 行；2026-12-03 复核仍 0（[`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §4.1） |
| v64 | **已应用**（`schema_migrations` = **70**，v64 恰 1 行） | AP-1 §5 |
| `tenant_config` 结构 | 7 列 / PK / FK / `tenant_config_key_idx` | AP-1 §5 |
| D3 代码 | `/app/dist/config/tenant-config.js` 存在；`resolveSubscriptionRequired` 已导出 | AP-1 §3/§5；镜像 `sha256:48684e18…` |
| tenant-a 生效值 | `required=false`，`source=global`，`globalRequired=false` | 无覆盖行 + 全局 env 未设置（代码语义） |
| `default` 生效值 | `required=false`，`source=global` | 同上 |
| 全局 gate | `MARKET_SUBSCRIPTION_REQUIRED` **未设置**；`.env.prod` 无 `MARKET_SUBSCRIPTION_REQUIRED*` 键 | AP-1 §5（容器 `MARKET_*`=0；`.env.prod` sha `044eb636…`/46 行） |
| `MARKET_*` 容器 env | **0** | AP-1 §5 |
| `RUNTIME_IDENTITY_MODE` | **未设置**（shadow） | AP-1 §5 |
| `AUTH_DISABLED` | `false` | AP-1 §5 |
| tenant-a `ACTIVE Grant` | **0**（2026-12-01 基线 18 条均 `REVOKED`；四眼夹具 Grant `agr.mx5jmjad76099a2bc060` 已于 2026-12-02T03:21:05Z `REVOKED`；2026-12-02/03 总数 19 不变，无 ACTIVE） | [`2026-12-01-d3-pg-readonly-baseline.md`](./2026-12-01-d3-pg-readonly-baseline.md) §3；[`four-eye-real-acceptance-evidence.md`](./four-eye-real-acceptance-evidence.md) §7；AP-1 §6.5；[`p1-retained-test-assets-registry.md`](./p1-retained-test-assets-registry.md) |
| `market_session` | 72（历史行；**不回溯**） | AP-1 §2/§5 |
| 业务计数 | `market_grant` 19 / `market_listing` 17 / `approvals` 33 / `approval_decisions` 34 / `authz_log` 1520 / `tenants` 2 | AP-1 §6.5；[`ap-1-real-sso-evidence.md`](./ap-1-real-sso-evidence.md) §4.1 |
| `.env.prod` | sha256 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行 | AP-1 §5 |
| healthz | 200（静态端点，不证明 DB） | AP-1 §5 |

> 表中数字是**最近一次文档化只读基线**，不是本次执行时的实时值。AP-2 开窗前必须重跑 preflight（§4.1/§6），以窗口前实测为准；**不得**直接引用本表作为执行证据。

### 2.2 变更后（期望终态）

| 项 | 变更后 | 说明 |
|---|---|---|
| `tenant_config` 行数 | **1** | 仅 tenant-a 该键一行 |
| 行内容 | `tenant-a / market.subscription.required / true`；`revision=1`；`updated_by=<operator>`；`note` 含窗口 ID | 首次写入 |
| tenant-a 生效值 | `required=true`，`source=tenant`，`globalRequired=false` | 租户层优先 |
| `default` 生效值 | `required=false`，`source=global` | 回落全局层，与变更前一致 |
| 其他租户/键 | **0 行** | 不外溢 |
| 全局 gate | **不变**（UNSET/空；`.env.prod` 无该键） | 改前后 sha 一致 |
| `schema_migrations` | **70**（不变） | 不跑迁移 |
| `.env.prod` / compose | sha256 **逐字节不变** | 脚本记录前后 sha |
| `ACTIVE Grant` / `market_session` / 业务表 | **不变**（除 `tenant_config` 0→1） | 无新授权、无新会话 |

### 2.3 基线时效性（必须重测）

以下任一情况出现即视为基线失效，须停止并重新评审：v64 不存在、`tenant_config` 非空或结构不符、D3 代码缺失、`tenant-a`/`default` 租户缺失、`.env.prod`/compose sha 变化、容器 `MARKET_*` 非 0、`RUNTIME_IDENTITY_MODE` 非空、healthz ≠ 200、`schema_migrations` ≠ 70、出现其他覆盖行。

---

## 3. 影响范围

### 3.1 直接影响：tenant-a Session 订阅门

调用点（代码事实，`assertSubscriptionForSession` 仅 2 处）：

| 调用点 | 时机 | AP-2 后行为 |
|---|---|---|
| `delivery/session-store.ts` `createSession`（S2 检查点，Grant 之后、Release/PDP 之前） | **新** Session 创建 | tenant-a：该 Grant 无 ACTIVE 且在窗口内的 Subscription → `403 SESSION_SUBSCRIPTION_REQUIRED`；有 → 放行，继续 Release/PDP |
| `delivery/runtime-resolve.ts` P7（Grant P6 之后、PDP P8 之前） | 既有 Session 的每次 resolve | tenant-a：同样要求 ACTIVE Subscription；当前无 ACTIVE Grant，既有 Session 已止于 P6 |

拒绝响应 `details` 附带（附加字段，不改既有字段）：

```json
{"error":{"code":"SESSION_SUBSCRIPTION_REQUIRED","message":"...","details":{
  "grantId":"...","tenantId":"tenant-a",
  "configSource":"tenant","configGlobalRequired":false}}}
```

- 若该 Grant 有 Subscription 但非 ACTIVE/不在窗口 → `403 SESSION_SUBSCRIPTION_INACTIVE`（同样带 `configSource`）。
- 若 Subscription 的 `grant_id` 不匹配 → `409 SUBSCRIPTION_GRANT_MISMATCH`（防御分支，正常不出现）。
- 拒绝发生在 **Grant 校验之后**：无 ACTIVE Grant 的请求先得到 Grant 错误，**不会**到达订阅门（因此 403 码不同）。

### 3.2 量化影响：当前 ACTIVE Grant = 0

| 事实 | 含义 |
|---|---|
| tenant-a `ACTIVE Grant` = **0** | AP-2 生效后，**当前没有**任何 Grant 会因订阅门被拒；短期可观测影响为 0 |
| Grant 写口仍冻结（`MARKET_GRANT_ENABLED` UNSET，G-F1/G-F2 fail-closed） | 不会因 AP-2 产生新 ACTIVE Grant；AP-2 不打开 Grant 写口 |
| `market_session` 72 行既有会话 | 创建检查点**只对新 Session 生效**；既有行不被改写、不终止；resolve P7 需 Grant 仍 ACTIVE，当前全部不满足（P6 先拒） |
| 首次可观测拒绝的条件 | 未来出现「tenant-a + ACTIVE Grant + 无 ACTIVE Subscription」时，该 Grant 的新 Session 创建返回 403。这是 AP-2 的**设计目的**，不是缺陷 |

### 3.3 不影响的范围（逐项）

| 对象 | 结论 | 依据 |
|---|---|---|
| 四眼审批（SEC approvals） | 不经过订阅门；AP-2 不创建/投票/改 TTL/改审批状态 | 订阅门调用点仅 session-store / runtime-resolve；审批代码不读 `tenant_config` |
| Listing（发布/下架/状态机） | 不变；`MARKET_LISTING_ENABLED` 未改 | 同上；AP-2 只写一行配置 |
| Grant 申请/审批/激活/撤销/到期 | 不变；G-F1/G-F2 gate 仍 fail-closed | `tenant_config` 读取仅经 `resolveTenantConfig`（当前唯一调用方 `subscription.ts`）；Grant 路由不读该表 |
| Application 提交/撤回 | 不变（仍受 `MARKET_GRANT_ENABLED` 冻结） | G-F2 行为不变 |
| C1（`RUNTIME_IDENTITY_MODE`） | 不切换、不改 env、不重启；enforce/shadow 判定与 AP-2 无交集 | AP-2 无 env 变更；C1 是身份/受众/scope 维度 |
| RIT（签发/验签/受众/scope/审计） | 不变；不轮换密钥、不改 token 逻辑 | 同上 |
| 既有 Session / TaskRun | 不回溯、不误伤；不删除、不改状态 | 检查点仅创建时+resolve 时求值 |
| 其他租户（`default` 等） | 行为与变更前一致（`false/global`） | 无该租户覆盖行 |

> **交集说明（必须如实记录）**：`runtime-resolve` 的 P7 复用同一订阅检查，因此严格说 AP-2 也影响「tenant-a 既有 Session 的 resolve 判定」。但该判定以 Grant 仍 ACTIVE 为前提；当前 `ACTIVE Grant=0`，所有既有 Session 都先在 P6 被拒，AP-2 不改变其可观测结果。不得把这一点省略成「只影响新 Session」。

### 3.4 影响面汇总

| 类别 | 变化 |
|---|---|
| `tenant-a` 新 Session（有 ACTIVE Grant、无 ACTIVE Subscription） | **403** `SESSION_SUBSCRIPTION_REQUIRED`（新增拒绝结果，仅该租户） |
| `tenant-a` 新 Session（有 ACTIVE Subscription） | 不变（继续 Release/PDP） |
| `tenant-a` 既有 Session | 行数据不变；resolve 当前仍止于 P6（无 ACTIVE Grant） |
| `default` / 其他租户 | 不变 |
| 审批 / Listing / Grant / Application | 不变 |
| env / schema / 镜像 / 服务进程 | 不变（无重启） |
| 数据写入 | `tenant_config` **+1 行**（唯一写入） |

---

## 4. 验证方法（写后只读）

> 原则：**先备份、再写入、立即验证**；所有验证只读；任何失败保留现场，不自动回滚（AP-4 决定）。

### 4.1 写后 DB 只读断言（T1）

```sql
-- 1) 唯一行、值、元数据
SELECT tenant_id, config_key, value, revision, updated_at, updated_by, note
  FROM tenant_config
 ORDER BY tenant_id, config_key;

-- 2) 值与类型（必须是 JSON boolean true）
SELECT jsonb_typeof(value) AS vtype, value
  FROM tenant_config
 WHERE tenant_id='tenant-a' AND config_key='market.subscription.required';

-- 3) 总量与隔离（期望 1 / 0）
SELECT count(*) AS total FROM tenant_config;
SELECT count(*) AS other FROM tenant_config
 WHERE NOT (tenant_id='tenant-a' AND config_key='market.subscription.required');
```

期望：`total=1`、`other=0`、`vtype=boolean`、`value=true`、`revision=1`、`updated_by`/`note` 与窗口记录一致。
脚本 `--mode verify` 会自动做行/隔离/`.env.prod` sha/迁移数/healthz/运行时解析检查（见 §4.2）。

### 4.2 运行时解析（领域层只读探针，T2）

`--mode verify` 的 `runtime_check` 在 governance 容器内**只读**调用已部署的 `resolveSubscriptionRequired`（不写库）：

```bash
# 由脚本自动执行；等价输出：
D3_RUNTIME tenant-a required=true source=tenant global=false ignored=null
D3_RUNTIME default required=false source=global global=false ignored=null
```

判定：tenant-a 必须 `required=true source=tenant global=false`；`default` 必须 `required=false source=global`。
这是「仅 tenant-a 生效」的**权威代码级证据**（同一函数即 Session 检查点使用的解析器）。

### 4.3 API Session 探针（T3，条件执行 / 当前 NOT RUN）

| 项 | 说明 |
|---|---|
| 目标 | 观测 `POST /api/v1/market/sessions` 在 tenant-a 返回 `403 SESSION_SUBSCRIPTION_REQUIRED`，`details.configSource='tenant'`、`configGlobalRequired=false` |
| 前置夹具 | tenant-a 存在**真实** ACTIVE Grant（且其 Grant 属于合法申请人/岗位/Release/资源），并且**没有** ACTIVE Subscription |
| 当前状态 | **NOT RUN — 夹具不足**：`ACTIVE Grant=0`；preflight 默认也会阻断「ACTIVE Grant 无订阅 > 0」的情形 |
| 禁止 | 不得用 SQL 造 ACTIVE Grant/Subscription、不得伪造 JWT/审批/审计来「补齐」验收；不得为观测 403 而激活 Grant |
| 执行条件 | 只有在存在**既有、合法、非为验收制造**的夹具，且 AP-2 明确接受该 Grant 的新 Session 将被拒时，才执行一次；否则记录 `NOT RUN` 与原因 |
| 风险 | 若意外返回 2xx，说明门未生效且可能已创建 Session：**立即停止、保留证据、按事件处置**，不重试 |

请求模板（仅在满足上述条件时；token 不落盘/不入日志）：

```bash
curl -sk -X POST "https://eaagp.lcetron.com:4433/api/v1/market/sessions" \
  -H "Authorization: Bearer <REAL_SSO_TOKEN>" \
  -H 'content-type: application/json' \
  -H "Idempotency-Key: d3-ap2-<window>-1" \
  -d '{"tenantId":"tenant-a","orgPositionId":"<pos>","grantId":"<grant>","purpose":"D3 AP-2 verify","resourceId":"<resource>","dataScopeRequests":[]}' \
  -w '\nstatus=%{http_code}\n'
```

> 生产 HTTP 层无法在无 ACTIVE Grant 的情况下到达订阅门；因此 **HTTP 拒绝路径不作为本次关窗的强制项**，其等价行为由真实 PostgreSQL 集成测试 `D3-AC2`（`tenant-a` 覆盖 true → `createSession` 403 `SESSION_SUBSCRIPTION_REQUIRED`、`configSource=tenant`）覆盖。`NOT RUN` 必须如实记录，不得写成 PASS。

### 4.4 审计（T4）

| 证据 | 查询/位置 | 期望 |
|---|---|---|
| 变更记录 | `tenant_config` 的 `revision/updated_by/note/updated_at` + 脚本 `evidence.json` + `manifest.txt` | 可追溯到窗口 ID/操作人/时间 |
| 拒绝决策（仅当 T3 执行） | `SELECT decision, reason, count(*) FROM authorization_decisions WHERE action='mkt.session.create' AND decided_at >= '<窗口开始>' GROUP BY 1,2;` | 出现 `DENY / SESSION_SUBSCRIPTION_REQUIRED`（仅 tenant-a 尝试）；无探针产生的 `ALLOW` |
| 配置来源 | 响应 `details.configSource` / `configGlobalRequired` | `tenant` / `false` |
| 边界 | 解析结果**不写入** `authorization_decisions`；`authz_log` 不因本次写配置新增（写配置不经过 HTTP/业务路由） | 不得声称审计表已记录 `configSource` |

无 T3 时，审计证据 = 变更本身的 `tenant_config` 元数据 + 脚本证据；拒绝路径的审计证据记为 `NOT RUN`。

### 4.5 计数与无副作用（T5）

在**同一窗口**内、apply 前与 verify 后各做一次只读计数，逐项比对：

```sql
SELECT 'market_grant' AS t, count(*) FROM market_grant
UNION ALL SELECT 'market_subscription', count(*) FROM market_subscription
UNION ALL SELECT 'market_session',    count(*) FROM market_session
UNION ALL SELECT 'market_listing',    count(*) FROM market_listing
UNION ALL SELECT 'approvals',         count(*) FROM approvals
UNION ALL SELECT 'approval_decisions',count(*) FROM approval_decisions
UNION ALL SELECT 'tenant_config',     count(*) FROM tenant_config
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations
ORDER BY 1;
```

| 断言 | 期望 |
|---|---|
| `tenant_config` | 0 → **1**（唯一预期变化） |
| 其他表 | 与窗口前快照**逐项一致**（`market_subscription` 以窗口前快照为准；本文件不预填未知数字） |
| `schema_migrations` | 70（不变） |
| `.env.prod` sha256 | 与 apply 前一致（脚本记录） |
| healthz | 200（仅参考，不证明 DB） |
| 新 ACTIVE Grant / Subscription / Session / 审批 / Listing | **0**（由 AP-2 产生）；如窗口内有其他合法业务写入，必须逐条解释并记录，不能笼统写「不变」 |

### 4.6 PASS 判定

| 层 | 条件 | 当前可执行性 |
|---|---|---|
| T1 DB 行/隔离 | 全部满足 §4.1 | 可执行 |
| T2 运行时解析 | tenant-a `true/tenant`、`default` `false/global` | 可执行（脚本 verify） |
| T5 计数/无副作用 | 除 `tenant_config` 0→1 外无变化 | 可执行 |
| 脚本 | `--mode verify` = **VERIFIED**、退出码 0 | 可执行 |
| T3 HTTP | 403 + details（或 `NOT RUN` + 原因） | **NOT RUN（夹具不足）** |
| T4 拒绝审计 | 仅当 T3 执行 | 随 T3 `NOT RUN` |

**关窗口径**：T1+T2+T5+脚本 VERIFIED 全部满足，且 `.env.prod`/迁移/业务计数无未解释变化 → AP-2 可提交 AP-3 验收；T3 明确 `NOT RUN` 并保留原因，**不得**因此宣称「HTTP 拒绝已验证」。

---

## 5. 回滚方案

### 5.1 触发条件（任一）

- `--mode verify` 非 `VERIFIED`，或 T1/T2/T5 任一断言失败；
- tenant-a 出现非预期的 `SESSION_SUBSCRIPTION_REQUIRED` 增长或业务报障；
- 发现全局 gate 被意外开启、其他租户被影响、或 `.env.prod`/compose 指纹变化；
- 覆盖行的租户/键/值/类型不符，或出现额外行；
- AP-2/AP-3 决定中止；窗口超时且状态不确定。

### 5.2 首选回滚：`DELETE` 单行（R1，无需重启）

```powershell
$env:EAAGP_SUDO_PW = '<从密码库注入>'
node deploy/d3-apply-tenant-config.mjs `
  --host <治理主机> `
  --mode rollback --apply `
  --window-id D3-<YYYYMMDD>-02 `
  --operator <操作人标识> `
  --confirm ROLLBACK-TENANT-A `
  --out .tmp\d3-ap2-rollback-<window>.log
Remove-Item Env:EAAGP_SUDO_PW
```

脚本行为：先做表级快照（B3，含当前行 `revision`）→ 事务内执行：

```sql
BEGIN;
DELETE FROM tenant_config
 WHERE tenant_id='tenant-a' AND config_key='market.subscription.required'
RETURNING tenant_id, config_key, value, revision;
COMMIT;
```

**revision 记录**：

- `DELETE ... RETURNING revision` 的返回值写入脚本 `evidence.json`（`rollbackSqlOutput`）与回滚日志；
- 回滚前的表级快照 `tenant_config.before.sql` 与 `manifest.txt` 的 `tenant_a_row_before`（含 `revision`）保留在
  `/opt/eaagp/backups/d3-tenant-config/<UTC>-<window>/`；
- 注意：行被物理删除后，**再次 apply 会从 `revision=1` 重新开始**；历史 revision 只存在于证据/备份，不在 DB。需在关窗记录中注明，避免把「revision 回到 1」误判为异常。

手工等价 SQL 仅限脚本不可用 + **AP-4** + 双人，并保留 `RETURNING` 输出（同 §1.2 边界）。

### 5.3 回滚后验证

| # | 检查 | 期望 |
|---|---|---|
| 1 | tenant-a 行 | 不存在 |
| 2 | `tenant_config` 总行数 / 其他行 | 0 / 0 |
| 3 | 运行时解析 | tenant-a `required=false source=global`；`default` 同 |
| 4 | `.env.prod` sha256 | 与变更前一致 |
| 5 | `schema_migrations` | 70（不变） |
| 6 | healthz | 200 |
| 7 | 既有 Session/TaskRun | 不回溯、不误伤（抽样不变） |
| 8 | 证据 | `status=ROLLED_BACK`、`D3_ROLLBACK_OK`；删除行的 `revision` 已记录 |

### 5.4 其他回滚层级（非首选）

| 层级 | 操作 | 效果 | 授权 |
|---|---|---|---|
| R2 代码回滚 | 回滚到不含 D3 的镜像（AP-1 前 `deploy-governance:pre-ap1` = `sha256:1e01f243…`） | 旧代码忽略覆盖行；行为回到全局层；表可保留 | AP-4（且属部署变更，需重新评估） |
| R3 整层数据 | `DROP TABLE tenant_config;` | 所有租户回落全局层；代码捕获表缺失（`TENANT_CONFIG_UNAVAILABLE`） | **AP-5**（Human + DBA + SEC，仅紧急） |
| R4 全库恢复 | 从 B0/B1 dump 恢复 | 灾难恢复；会丢失备份后写入 | AP-5/事故流程 |

**恢复边界**：单行问题**不要**用全库 dump 恢复（会丢备份后的审批/Session/Grant 写入）；`DROP TABLE` 不得当作常规回滚；迁移失败/未执行时**不要**手工改 `schema_migrations`。

---

## 6. 停止点（任一即停）

### 6.1 preflight / 前置

| # | 停止条件 | 处置 |
|---|---|---|
| S1 | preflight `BLOCKED`（v64/表/代码/租户/全局 gate/env 指纹/磁盘/迁移锁/healthz） | 按项修复后重跑；**不得**绕过或手工建表/写行 |
| S2 | `tenant_config` 非空，或 tenant-a 已有行（非预期） | 停止；调查是否重复应用；只有 AP-2 复核后才可考虑 `--replace`（本次默认禁止） |
| S3 | 其他租户/其他键存在覆盖行 | 停止；调查来源，不得删除他人配置 |
| S4 | 全局 gate 已开（`MARKET_SUBSCRIPTION_REQUIRED` 为 true）或 `.env.prod` 含该键 | 停止；D3 不得扩大全局语义 |
| S5 | tenant-a `ACTIVE Grant` 数 ≠ 0（与基线不一致） | 停止并重新评估：若均有 ACTIVE Subscription，由 AP-2 复评后决定；若无订阅，默认阻断 |
| S6 | `.env.prod`/compose sha 与基线不一致、容器 `MARKET_*` 非 0、`RUNTIME_IDENTITY_MODE` 非空 | 视为并发变更；停止并重新评审 |
| S7 | healthz ≠ 200、迁移锁被占用、磁盘 < 512 MiB、备份失败/dump 不可读、治理主机脚本缺失或 sha256 与仓库副本不一致 | 停止（脚本退出 3/4，零写入）；脚本缺失先按变更管理补传并比对 sha，不在窗口内临时改脚本 |
| S8 | 执行人/见证人/回滚责任人未齐，或未取得 AP-2 | **不开始**；`--confirm APPLY-TENANT-A` 不替代授权 |

### 6.2 apply / verify

| # | 停止条件 | 处置 |
|---|---|---|
| S9 | apply SQL 失败 | 事务回滚，表不变；保留输出，退出 4；重跑 preflight 后再决定 |
| S10 | apply 成功但 verify 失败（行/隔离/运行时/`.env.prod`/迁移/healthz） | **不自动回滚**；保留现场；AP-4 批准后按 §5.2 删行并升级 |
| S11 | 运行时检查不可用 | 视为 verify 失败（DB-only 不足以证明租户效果）；不得声称「仅 tenant-a 生效」 |
| S12 | 出现非预期 403 增长、5xx、认证异常 | 停止；先判断是否相关；相关则 AP-4 回滚，不相关单独处理、不掩盖 |
| S13 | 窗口超时/人员不齐/状态不确定 | 停止；未写库则无回滚动作；已写库则按 §5 处理并留证 |

### 6.3 关窗后

| # | 停止条件 | 处置 |
|---|---|---|
| S14 | 验证通过 | **STOP**：不进入 C1、不开 `MARKET_*`、不做四眼窗口、不执行 AP-5；提交 AP-3 |
| S15 | 验证未通过/已回滚 | **STOP**：不重试 apply；由 AP-2/AP-4 重新评审后另开窗口 |

---

## 7. 执行人 / 窗口 / 授权

### 7.1 角色（待 Human 指定，均为具名）

| 角色 | 职责 | 本次状态 |
|---|---|---|
| 申请人 | 本文件的准备与范围声明 | EAAGP 执行 Agent（2026-12-03） |
| 批准人 | 批准 AP-2（单行写入）、窗口与范围 | **Human（生产负责人）— 未批准** |
| 操作人 | 执行 preflight/apply/verify/rollback；保管 sudo 口令（仅环境变量） | 待指定（Ops） |
| 见证人 | 独立记录窗口 ID、命令、输出、sha256、时间；核对 0 写入/1 行 | 待指定（不得与操作人同一人） |
| 回滚责任人 | 失败时按 AP-4 执行并留证 | 待指定（Ops + Human） |
| 业务验收 | AP-3 验收证据并关窗 | 待指定（Manager/QA） |

### 7.2 窗口

| 项 | 要求 |
|---|---|
| 窗口 ID | 待 Human 批准时分配（建议 `D3-<YYYYMMDD>-01`；回滚用 `-02`） |
| 时长 | 建议 **30 分钟**（preflight + 备份 + apply + verify + 计数 + 关窗）；不含 T3 夹具准备 |
| 隔离 | **不得**与 AP-1（已执行）、C1 enforce、PG 口令轮换、四眼窗口合并；本窗口只做 AP-2 |
| 时区 | 文档时间用 Asia/Shanghai；DB/日志用 UTC；证据同时记录两者 |
| 变更前 | preflight `READY_TO_APPLY` + 备份 B2 可读 + 双人在线 |
| 变更后 | verify `VERIFIED` + 计数比对 + `.env.prod` sha 不变 → 关窗 STOP |

### 7.3 授权点（AP-2 独立）

| 授权点 | 谁批准 | 授权内容 | 前置 | 证据 |
|---|---|---|---|---|
| AP-0 | Human | 批准 D3 生产应用范围（仅 tenant-a）、窗口、角色 | 本申请 + 基线复核 | 变更单（含窗口 ID） |
| AP-1 | Human + Ops | 部署含 v64 的镜像（**已执行** 2026-12-02） | B0/R1/R2 | [`ap-1-deployment-evidence.md`](./ap-1-deployment-evidence.md) |
| **AP-2** | **Human** | 在 AP-1 PASS、preflight `READY_TO_APPLY` 后，批准**写入 tenant-a 覆盖行** | AP-1 证据 + preflight 日志 + B2 备份 + 双人 | 本申请 + apply/verify 证据 |
| AP-3 | Manager/QA | 接受验证证据并关窗 | AP-2 PASS + 证据包 | 关窗记录 |
| AP-4 | Human（可授权值班 Ops） | 批准回滚/中止 | verify 失败/业务异常/并发变更 | 回滚记录 |
| AP-5 | Human + DBA + SEC | 仅紧急整层操作（`DROP TABLE` 等） | 表损坏/单行删除不可用/灾难 | 事故记录 + 双人复核 |

**硬约束**：

1. **本申请 ≠ 授权**。没有 Human 明确的 AP-2 批准，不得运行任何 `--apply`；`--confirm APPLY-TENANT-A` 只是防误触。
2. **AP-1 与 AP-2 不得合并**：AP-1 已单独执行并关窗；本次只写配置行，不部署、不迁移、不重启。
3. 没有 **AP-4**，验证失败时不得「先删了再说」；必须保留现场并升级。
4. `DROP TABLE` 属 **AP-5**，不是常规回滚；常规回滚是删除单行。
5. PG 口令轮换、C1 enforce、四眼窗口均为**其他变更**，不得与本窗口合并。
6. 只允许写 **tenant-a / market.subscription.required / true** 一行；不得加其他租户/键，不得 `--replace`（当前无行）。

### 7.4 证据包（关窗条件）

| 证据 | 内容 | 位置 |
|---|---|---|
| E1 | preflight 输出（`READY_TO_APPLY`）、脚本 sha256、双人确认 | 操作端 `.tmp/d3-ap2-preflight-*.log` |
| E2 | AP-1 证据（v64/镜像/代码）与本申请 | 本文件 + AP-1 文档 |
| E3 | B2 备份 manifest、表级 dump sha、全库 dump sha/TOC | `/opt/eaagp/backups/d3-tenant-config/<UTC>-<window>/` |
| E4 | apply 输出、SQL `RETURNING` 行、`APPLIED_AND_VERIFIED` | `.tmp/d3-ap2-apply-*.log` + `evidence.json` |
| E5 | verify 输出（含 T2 运行时解析） | `.tmp` + `evidence.json` |
| E6 | `.env.prod` sha256 前后一致、`schema_migrations` 70 | `evidence.json` |
| E7 | T1/T5 SQL 输出（1 行/0 其他/计数） | 窗口日志 |
| E8 | T3 HTTP 响应与 T4 审计，或 `NOT RUN` + 原因 | 脱敏请求/响应、审计 SQL |
| E9 | 双人签名、窗口起止、回滚命令（未触发也要记录）、关窗 STOP | 工单/关窗记录 |

**关窗条件**：E1–E7、E9 齐全；T1/T2/T5 通过；脚本 `VERIFIED`；E8 明确 `NOT RUN` 或通过（不得伪造）；AP-3 签署。

---

## 8. 明确：本申请不授权执行

- 本文件是**变更申请/执行设计**，不是授权、不是批准、不是执行记录；AP-2 尚**未获 Human 批准**。
- 截至本文件编写时：`tenant_config` 仍 **0 行**；未运行 `--mode preflight/apply/verify/rollback`；未改 `.env.prod`/compose/Secret；未开/关 `MARKET_*`；未部署/迁移/重启；未执行 C1/四眼/PG 轮换。
- **AP-2 必须由 Human 单独批准**，且批准须覆盖：窗口 ID、执行人/见证人、仅 tenant-a 单行范围、备份与回滚责任人、T3 `NOT RUN` 的验收口径。
- 任何超出本文件范围的改动（其他租户/键、env、schema、C1、Grant 激活、订阅创建）都需要**新的授权**，不得借 AP-2 夹带。

---

## 9. 风险与残余

| # | 风险/残余 | 等级 | 处置 |
|---|---|---|---|
| R-1 | 未来 tenant-a 新建 ACTIVE Grant 若未先建 ACTIVE Subscription，其 Session 创建会被 403（设计目的，但可能造成业务中断） | Medium | 运维流程：Grant 激活后尽快创建 Subscription；窗口后监控 `SESSION_SUBSCRIPTION_REQUIRED`；不因告警而擅自删配置 |
| R-2 | 既有 tenant-a Session 的 resolve P7 复用同一门（当前因 `ACTIVE Grant=0` 不可观测） | Low | 关窗记录如实写明；若未来出现 ACTIVE Grant，需重新评估既有 Session |
| R-3 | `configSource` 只进入响应 details，不写入 `authorization_decisions` | Low | 审计证据以响应 + `authorization_decisions.reason` 组合；不声称审计表含配置来源 |
| R-4 | 回滚删除行后 `revision` 从 1 重新开始，DB 不保留历史 | Low | 回滚前表级快照 + `RETURNING revision` 入证据；关窗记录注明 |
| R-5 | 无 HTTP 管理面/审批流，写入依赖受控 SQL/脚本 | Medium | 双人、脚本 sha 比对、禁止并行；后续若开管理 API 需另立安全卡 |
| R-6 | 覆盖值被误写坏值会被 fail-safe 忽略（回落全局 false），不会误开但会静默失效 | Low | verify 强制 `jsonb_typeof=boolean` + 运行时解析；坏值即回滚 |
| R-7 | T3 HTTP 拒绝路径生产未验证（夹具不足） | Medium（已披露） | 明确 `NOT RUN`；由 D3-AC2 集成测试 + T2 解析器证据兜底；不得写成 PASS |
| R-8 | 窗口内他人同时改 `.env.prod`/compose/配置 | Low | preflight/verify 双次 sha 比对；不一致即停止 |

---

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：AP-2 申请（PREPARED / NOT RUN）。tenant-a 单行写入的字段/值/唯一键/幂等、变更前后值、影响（ACTIVE Grant=0、新 Session 403、resolve P7、不影响四眼/Listing/Grant/C1/RIT）、写后只读验证/领域层解析探针/API 探针条件/审计/计数、DELETE 回滚（revision 记录）、停止点、执行人/窗口/AP-2 独立授权、证据包与残余风险；**未执行、未改 env/tenant_config** |
| 2026-12-03 | 窗口前 preflight PASS（只读，`READY_TO_APPLY`，failCount=0/warnCount=0，未写库）；执行脚本升 **v1.0.1**（sha `89f1890f…`），修复运行时探针在容器 `/tmp` 下 `ERR_MODULE_NOT_FOUND` 导致 `--mode verify` 误判的缺陷（旧 v1.0.0 sha `ffc3aea6…`）；新增 [`ap-2-preflight-20261203.md`](./ap-2-preflight-20261203.md)（只读实测 + 15:00 执行包 + S1–S15）；§1.2 脚本 sha 同步更新 |
