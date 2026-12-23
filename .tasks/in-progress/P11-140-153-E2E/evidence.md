# P11-145/153 attestation 状态本地 lab / 浏览器 E2E

| 项 | 内容 |
|---|---|
| 范围 | 本地 lab 证据与脚本。不改产品、后端、迁移、契约、错误码 |
| 基线 | `feat/eaagp001-ontology-skill` @ `f1ce15ca8daacd62a89a2d6da810b955c479af8e`（PR #150 已合入） |
| 契约 | `docs/contracts/p11-140-153-attestation-health.md` |
| 认证 | `AUTH_DISABLED=false`。Human admin 是 lab 合成 HMAC 会话（`u.lab.admin`），不是企业微信 SSO，不是生产 |
| 数据库 | 一次性 Docker `postgres:16`，`127.0.0.1:55473`，库 `p11_139_lab`。拒绝 5432 与非本机地址 |
| 服务 | governance `https://127.0.0.1:34445`，反代 `http://127.0.0.1:34446`，Vite `http://127.0.0.1:5175` |
| 运行时 | Node v24.19.0；Headless Chrome 159.0.8154.59（CDP 1.3） |
| 结论 | **本地 lab 浏览器证据，不是生产验收，也不是准入** |

## 1. 怎么跑

沿用 P11-139 lab（`.tasks/in-progress/P11-UI-SMOKE/lab/start-lab.mjs`），再叠本目录的夹具：

1. 等 `LAB_READY`
2. `node .tasks/in-progress/P11-140-153-E2E/lab/seed-attestation.mjs`
3. `node .tasks/in-progress/P11-140-153-E2E/lab/api-probe.mjs`
4. `node .tasks/in-progress/P11-140-153-E2E/lab/browser-e2e.mjs`

夹具是 `flt_dsh_resource` 当前行加上 `READY` 会话和 `loadReport`。过期与续期窗口按播种时刻计算。`FLT_ATTESTATION_RENEW_AHEAD_SECONDS` 未设置，服务端默认 7200 秒。`VALID` 用播种后 24 小时，`EXPIRING` 用 90 分钟，`EXPIRED` 用播种前 1 小时。

`ses.lab.attest.legacy` 的真实响应仍带 `attestation`。浏览器只在 URL 含该 session id 时删掉嵌套字段，用来看旧 DTO 回退。这是页面 stub，不是服务端漏字段。API 探针记录的是未删的真实响应。

## 2. 对象

| key | session | resource | 库中 registration / stored state | 服务端 item-153 |
|---|---|---|---|---|
| valid | `ses.lab.attest.valid` | `dshres.lab.attest.valid` | REGISTERED / VALID | VALID，valid true |
| expiring | `ses.lab.attest.expiring` | `dshres.lab.attest.expiring` | REGISTERED / VALID（由到期时间重算） | EXPIRING，valid true |
| expired | `ses.lab.attest.expired` | `dshres.lab.attest.expired` | REGISTERED / VALID（digest 非空，到期在过去） | EXPIRED，valid false |
| unknown | `ses.lab.attest.unknown` | `dshres.lab.attest.unknown` | REGISTERED / UNKNOWN | UNKNOWN，valid false |
| revoked-security | `ses.lab.attest.revoked-security` | `dshres.lab.attest.revoked-security` | REGISTERED / INVALID_SECURITY | REVOKED，valid false |
| revoked-registration | `ses.lab.attest.revoked-registration` | `dshres.lab.attest.revoked-registration` | REVOKED / VALID | REVOKED，valid false |
| missing | `ses.lab.attest.missing` | `dshres.lab.attest.missing` | REGISTERED / MISSING，无 digest、无 expiry | state null，expiresAt null，valid false |
| suspended | `ses.lab.attest.suspended` | `dshres.lab.attest.suspended` | SUSPENDED / VALID | VALID，不映射 REVOKED |
| legacy | `ses.lab.attest.legacy` | `dshres.lab.attest.legacy` | REGISTERED / VALID | 真实 DTO 为 VALID；浏览器详情被 stub 成缺字段 |

## 3. 结果

API 探针 9/9 PASS。Observability 详情与 Manifest `session.resource.attestation` 的 state / expiresAt / valid / registrationStatus 一致。脱敏正文在 `api/*.sanitized.json`（nonce 已替换，不含 cookie）。

UI-B（会话可观测性，真实详情）9/9 PASS。列表徽标与详情 `data-attestation-state` / tone 一致。详情交付投影为 `loaded|yes`（Ready 且有 loadReport）。

| 用例 | UI-B 文案 | tone | 备注 |
|---|---|---|---|
| VALID | 有效 | success | |
| EXPIRING | 即将过期（仍有效） | warning | valid true |
| EXPIRED | 已过期 | danger | digest 非空，无 success；`expiresAt=2026-12-23T08:21:52.502Z`，valid false |
| UNKNOWN | 未知（不显示有效） | warning | 未来 expiry 与非空 digest 不显示有效 |
| REVOKED / INVALID_SECURITY | 已吊销/安全失效 | danger | 已合入 UI 文案用斜杠，不用间隔号 |
| REVOKED / registration | 已吊销/安全失效 | danger | `registrationStatus=REVOKED` 单独展示 |
| null | 未记录 | neutral | digest 为 `—`；`missing` 含 `ATTESTATION_NOT_RECORDED` 时 valid 也显示未记录 |
| SUSPENDED | 有效 | success | `registrationStatus=SUSPENDED`，不是 REVOKED |
| legacy 详情 | 未记录 | neutral | 列表仍是真实 VALID；详情 stub 去掉字段后不从 digest 推断有效 |

UI-A（交付会话）能打开 Manifest 的三例 PASS，并与 UI-B / API 一致：

| 用例 | 结果 |
|---|---|
| valid | `session.resource.attestation` 有效 / VALID / success，expiresAt 与 API 相同，valid true |
| expiring | 即将过期（仍有效）/ warning / valid true |
| legacy | 嵌套字段未记录、tone neutral、无 success；扁平 `attestationState` 仍是 VALID，没有被拿去推断嵌套徽标 |

其余 UI-A 资源在 `GET /api/v1/market/sessions` 被资源门禁拒绝，控制台打不开 Manifest，因此不渲染 `session.resource.attestation`。页面展示真实 403，不编造「有效」徽标。直接 `GET /manifest` 在 API 探针里仍是 200，DTO 与 UI-B 一致。

| 资源 | 列表 |
|---|---|
| expired | 403 `SHR_ATTESTATION_EXPIRED`。资源目录仍显示 canonical `EXPIRED_TIMELINESS`，那不是 item-153 徽标 |
| unknown | 403 `SHR_ATTESTATION_INVALID` |
| revoked-security | 403 `SHR_ATTESTATION_INVALID` |
| revoked-registration | 403 `SHR_RESOURCE_REVOKED` |
| missing | 403 `SHR_ATTESTATION_INVALID` |
| suspended | 403 `SHR_RESOURCE_SUSPENDED` |

浏览器网络只记录了方法与路径（保留 resourceId / status / limit / tenantId）。51 条均为 GET。见 `runs/network.txt`。截图在 `screenshots/`。DOM 摘录在 `runs/ui-a-*.json` 与 `runs/ui-b-*.json`。

## 4. 未覆盖

| 项 | 状态 |
|---|---|
| 非法 canonical 落到防御性 UNKNOWN | **NOT RUN**。`attestation_state` 有检查约束，夹具写不进去 |
| `expiresAt == now` 的等号归一 | **NOT RUN**。本 lab 的 EXPIRED 是播种前 1 小时。等号边界仍以 B 线投影测试为准 |
| UI-A 在门禁拒绝的资源上渲染 `session.resource.attestation` | **NOT RUN**。列表 403，控制台没有单独的会话 URL。Manifest DTO 已由 API 探针核对 |
| `validate-ui.mjs` 的 `sessions` 视图 | 本任务改用真实浏览器打开了该视图。`validate-ui` 本身未重跑 |
| 全量 `npm test` / `test:ui` | **NOT RUN**。本任务不改产品代码 |
| 生产、企业微信 SSO、准入 | **未做** |

## 5. 回滚

只增加本目录的脚本和证据。回退该提交即可。一次性数据库容器不进入仓库。
