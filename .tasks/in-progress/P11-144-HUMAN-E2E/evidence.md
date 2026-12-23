# P11-144 UI-A human E2E lab 复跑（2026-12-23）

本记录只覆盖本机 disposable lab。身份是合成 human HMAC 会话（cookie 名 `mfg_token`），由治理面校验 token、用户状态、租户成员和 PDP。这不是企业微信 SSO，没有调用企业微信，没有设置 `AUTH_DISABLED=true`。这不是生产验收，不构成生产准入，不改变 P11 既有准入状态。

历史阻塞：`docs/ops/p11-backend-smoke-plan-20261216.md` 的 A-08 / E2E-A，以及 `.tasks/in-progress/P11-UI-SMOKE/evidence.md` 当次原始结论，把 human admin `GET /api/v1/market/sessions` 的 403 `NODE_IDENTITY_REQUIRED` 记为 BLOCKED。那些原始单元格没有改写。item 160（PR #144，合入 `0b14ff5`）允许合法 human 按 PDP 和租户成员读取本租户列表与 Manifest。本次在包含该合入的主线 `555bcad1b420ba1669f288fafb4cc403fcfeed9c` 上复跑。

## 环境

| 项 | 事实 |
|---|---|
| 代码 | `feat/eaagp001-ontology-skill` `555bcad`（含 PR #144） |
| 标签 | `lab`。进程只听 `127.0.0.1` |
| Governance | `https://127.0.0.1:34445`，`GET /healthz` = 200。浏览器经 `http://127.0.0.1:34446` 反代，再由 Vite `GOVERNANCE_API_URL` 转发 |
| 认证 | `authDisabled=false`。`DEPLOYMENT_ENV=production` 只用于让本机进程走生产配置守卫（TLS、mTLS CA、JWT secret）。这仍是一次性本机进程 |
| 身份 | `u.lab.admin`（角色 `admin`，默认租户 `tenant-a`）；`u.lab.outsider`（无租户成员）；`u.lab.tenant-b`（只属于 `tenant-b` 的 admin）。节点 `node.win.1` 使用本次 lab CA 签发的客户端证书 |
| 数据库 | Docker `postgres:16` 容器 `p11-139-lab-pg`，只发布 `127.0.0.1:55473`。迁移 88 个文件，末尾 `migration-v82-runtime-assignment-grant-unique.sql`，本次重新回放。没有使用端口 5432 |
| 控制台 | Vite `http://127.0.0.1:5174`。Chrome headless。Node v24.19.0 |
| 夹具 | 复用 `.tasks/in-progress/P11-UI-SMOKE/lab/start-lab.mjs` 的 tenant-a / tenant-b、READY+loadReport、MANIFEST_READY。对象 ID 与 P11-139 证据中的 F-01..F-12 相同 |

证书、JWT 和 cookie 只在仓库外的 `.tmp/p11-139-lab/`。本目录的 API 样例已把 nonce 换成 `[REDACTED_NONCE]`，不保存 Authorization、cookie 或私钥。

## 结果

API 样例在 `api/`。浏览器 DOM 摘录在 `runs/e2e-a*.txt`，截图在 `screenshots/`。调用前后状态在 `runs/status-before-after.json`；浏览器再次打开 F-03 Manifest 之后，`runs/status-after-browser.json` 里 `ses.lab.manifest-ready` 仍是 `MANIFEST_READY`。

| 用例 | 结果 | 说明 |
|---|---|---|
| A-08 human 列表 | PASS | human admin 默认列表 200，3 条，含 `ses.lab.manifest-ready` 与 `ses.lab.load-failed`，不含 READY，不含 tenant-b。摘要六字段。响应没有 `NODE_IDENTITY_REQUIRED` |
| A-03 human READY | PASS | `status=READY` 返回 `ses.lab.ready` |
| A-05 human F-03 | PASS | Manifest 200，`{manifest,session,lease,serverTime}`。库状态保持 `MANIFEST_READY`，浏览器打开后仍保持 |
| A-05 human F-04 | PASS | READY 会话 Manifest 200，库状态保持 READY |
| A-08 跨租户列表 | PASS | admin 指定 `tenantId=tenant-b` → 403 `AUTHZ_DENIED`。不指定租户去列 tenant-b 资源 → 403 `SHR_TENANT_MISMATCH` |
| A-08 跨租户 Manifest | PASS | admin 读 `ses.lab.tenant-b` → 404 `SESSION_NOT_FOUND`，响应没有 `manifest` |
| A-08 无成员 | PASS | `u.lab.outsider` 列表 403 `AUTHZ_DENIED`；Manifest 404 `SESSION_NOT_FOUND` |
| A-08 tenant-b 读 tenant-a | PASS | 403 `AUTHZ_DENIED`。同一主体读自己的 tenant-b 资源列表 200 |
| A-08 未认证 | PASS | 无 token 列表 401 |
| A-08 human 暂停资源 | PASS | 403 `SHR_RESOURCE_SUSPENDED`。human 已进入资源门禁，不再停在 `NODE_IDENTITY_REQUIRED` |
| A-02 节点列表 | PASS | 节点 mTLS 默认列表 200，3 条，六字段，没有 `NODE_IDENTITY_REQUIRED` |
| A-05 节点非 MANIFEST_READY | PASS | 节点证书读 F-04 Manifest 200，状态保持 READY。没有用节点证书请求 F-03 |
| A-08 节点负向 | PASS | 暂停资源 403 `SHR_RESOURCE_SUSPENDED`；缺 attestation 403 `SHR_ATTESTATION_INVALID` |
| A-09 节点跨租户 | PASS | 403 `SHR_TENANT_MISMATCH` |
| 状态不变 | PASS | API 阶段全部 lab 会话状态不变。浏览器阶段之后 F-03 仍是 `MANIFEST_READY` |
| E2E-A1 | PASS | 运行中心 → 交付会话。页面没有 `NODE_IDENTITY_REQUIRED` |
| E2E-A2 | PASS | 选择 `dshres.lab.main` 后默认列表含 F-03，徽标为待装载 · Manifest 就绪，不含 tenant-b 会话 |
| E2E-A3 | PASS | `READY` / `DEGRADED_READY` / `LOAD_FAILED` 分别列出 F-04 / F-05 / F-06 |
| E2E-A4 | PASS | 详情标题为 `ses.lab.manifest-ready`，投影为待装载，租约 nonce 显示「已下发（控制台不回显）」，页面文本不含 nonce 哨兵 |
| E2E-A5 | PASS | F-06 详情保持 `LOAD_FAILED`，失败 code/message 为「未记录」，不显示已装载 Ready |
| E2E-A6 空 | PASS | `dshres.lab.empty` 显示「该资源暂无匹配会话」 |
| E2E-A6 403 | PASS | 租户改为 `tenant-b` 后页面为 HTTP 403 `AUTHZ_DENIED`，不列出 tenant-b 会话 |
| E2E-A6 无成员 | PASS | 独立浏览器配置文件使用 `u.lab.outsider`。资源目录 HTTP 403 `AUTHZ_DENIED`（`mkt.resource.read`），页面不出现本租户会话 ID |
| E2E-A6 404 | NOT RUN | 交付页没有任意会话 URL。跨租户 Manifest 404 只在 API 样例里 |
| E2E-A7 | PASS | 抓到的 `/api` 与 `/auth` 请求都是 GET，其中有会话列表和 Manifest。没有 POST/PUT/DELETE |

## 启动

```powershell
node .tasks/in-progress/P11-UI-SMOKE/lab/start-lab.mjs
node .tasks/in-progress/P11-144-HUMAN-E2E/lab/human-api.mjs
node .tasks/in-progress/P11-144-HUMAN-E2E/lab/human-browser.mjs
node .tasks/in-progress/P11-144-HUMAN-E2E/lab/outsider-browser.mjs
```

停掉 lab 进程后执行 `docker rm -f p11-139-lab-pg`。不要设置 `AUTH_DISABLED`。不要把本次结果写成生产验收。
