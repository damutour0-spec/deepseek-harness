# P11-139 联调证据（模板，执行后另存为 evidence.md）

> 复制本文件为 `.tasks/in-progress/P11-UI-SMOKE/evidence.md` 后填写。  
> **边界**：仅 lab/integration 联调证据；不构成生产验收、不写生产准入、不改变 P11 既有状态；未执行项必须标 `NOT RUN`；不伪造/不 mock 真实后端结果；不保存 cookie/token/生产数据/`lease.nonce` 真值。

## 0. 执行状态

| 项 | 内容 |
|---|---|
| 总体结论 | `NOT RUN` / `PARTIAL` / `PASS` / `FAIL`（有缺陷） |
| 环境标签 | `lab` / `integration`（二选一；禁止生产） |
| 执行日期/时区 | `<YYYY-MM-DD HH:mm ±TZ>` |
| 执行人/角色 | A/C（执行）；Owner/环境 owner（环境）；B 线（夹具/字段口径） |
| 计划依据 | `docs/ops/p11-backend-smoke-plan-20261216.md` |
| 声明 | 本证据不构成生产验收，不改变 P11 准入状态 |

## 1. 环境与版本

| 项 | 值 |
|---|---|
| 后端基址（非生产） | `https://<lab-host>:<port>` |
| 后端版本/commit/迁移号 | `<填写>` |
| console 基线 commit / 分支 | `2425c29`（计划基线）/ `docs/p11-139-backend-smoke-plan`（执行时记录实际 commit） |
| Node / Chrome 版本 | `<填写>` |
| 认证模式 | `真实 SSO` / `AUTH_DISABLED=true（仅 lab）` |
| 测试账号角色类别（不含密码/cookie） | `<admin/普通成员/无成员；tenantIds>` |
| 租户 | `tenant-a` = `<成员情况>`；`tenant-b` = `<非成员/成员>` |
| console 启动命令（脱敏） | `GOVERNANCE_API_URL=<lab-url> npm run dev -- --host 127.0.0.1 --port 5173` |
| 备注（网络限制/TLS CA 等） | `<填写>` |

## 2. 夹具对象 ID（按计划 §3 F-01..F-12；B 线确认版本）

| 夹具 ID | 场景 | 关键 ID（sessionId/resourceId/grantId/assignmentId/leaseId/manifestRef） | 状态/关键字段 | 确认状态 |
|---|---|---|---|---|
| F-01 | 主 DSHResource | resourceId=`<...>` tenant=`<...>` assignmentId=`<...>` | registrationStatus=REGISTERED；attestation.state=`<VALID/EXPIRING>` | 待 B 确认/已确认 |
| F-02 | 负向/缺口资源 | `<...>` | `<SUSPENDED / attestation 缺失或过期 / 无 assignment>` | |
| F-03 | S_MANIFEST_READY | sessionId=`<...>` | status=MANIFEST_READY；lease nonce 哨兵值不记录真值 | |
| F-04 | S_READY（loadReport） | sessionId=`<...>` | skillLoad.loaded=`<n>`；degraded=0；failures=0 | |
| F-05 | S_DEGRADED | sessionId=`<...>` | degraded=`<code · message>` | |
| F-06 | S_LOAD_FAILED | sessionId=`<...>` | failures=`<code · message>` | |
| F-07 | S_NO_REPORT（有 Assignment） | sessionId=`<...>` | 无 ready evidence；missing 含 READY_EVIDENCE_NOT_RECORDED | |
| F-08 | 跨租户/403 | tenant-b sessionId=`<...>`；tenant-a 账号 | tenant-b 列表 403 / 详情 404 | |
| F-09 | 有/无 attestationDigest | sessionId=`<...>` | digest/为 null | |
| F-10 | Grant 过期/撤销 | grantId=`<...>` | status/effectiveStatus=`ACTIVE/REVOKED/EXPIRED` | 可构造/不可构造 |
| F-11 | legacy 缺失会话（可选） | sessionId=`<...>` | missing 项=`<...>` | |
| F-12 | 空状态租户/资源 | `<...>` | 无会话/无资源 | |

## 3. 用例结果总表（A=UI-A；B=UI-B；E2E-A/B=浏览器）

| 用例 | 优先级 | 期望摘要 | API 结果 | UI 断言结果 | 证据文件 | 结论（PASS/FAIL/BLOCKED/NOT RUN） | 备注 |
|---|---|---|---|---|---|---|---|
| A-01 | P0 | 资源目录/选择 | | | `api/...`、`screenshots/...` | | |
| A-02 | P0 | 默认待装载列表徽标 | | | | | |
| A-03 | P0 | READY/DEGRADED_READY 状态筛选 | | | | | |
| A-04 | P0 | LOAD_FAILED 未记录/原因 | | | | | |
| A-05 | P0 | Manifest/Lease/Grant/nonce 脱敏 | | | | | |
| A-06 | P1 | Grant 过期/撤销 | | | | | |
| A-07 | P0 | 空状态 | | | | | |
| A-08 | P0 | 403/404/错误态 | | | | | |
| A-09 | P1 | 租户/资源范围 | | | | | |
| A-10 | P2 | 终态 Manifest 409（可选） | | | | | |
| B-01 | P0 | 列表/指标/投影 | | | | | |
| B-02 | P0 | Ready 仅由 loadReport 支撑 | | | | | |
| B-03 | P0 | DEGRADED/LOAD_FAILED code·message | | | | | |
| B-04 | P1 | UNKNOWN/DRIFT 边界 | | | | | |
| B-05 | P0 | 资源/节点/attestation 缺失原因 | | | | | |
| B-06 | P0 | 缺失语义 200+reason | | | | | |
| B-07 | P0 | 空/加载/401/403/404 | | | | | |
| B-08 | P0 | 只读与状态不变 | | | | | |
| B-09 | P1 | 筛选/分页/ignoredFilters | | | | | |
| E2E-A1..A7 | P0 | 交付会话页面流程 | — | | | | |
| E2E-B1..B7 | P0 | 会话可观测性页面流程 | — | | | | |

## 4. API 脱敏样例索引

| 文件 | 端点/用例 | 脱敏处理 | 备注 |
|---|---|---|---|
| `api/<...>.sanitized.json` | `GET /api/v1/...` | nonce→`[REDACTED_NONCE]`；无 Cookie/Authorization | |

脱敏检查确认：☐ 不含 cookie/token；☐ 不含 `lease.nonce` 真值；☐ 不含生产数据；☐ requestId 等可保留。

## 5. 截图/录屏索引

| 文件 | 用例/步骤 | 断言 | 时间 |
|---|---|---|---|
| `screenshots/<...>.png` | E2E-A2 | 待装载徽标 | |

## 6. 失败/阻塞/观察项与缺陷

| # | 用例 | 现象（脱敏） | 期望 | 归因（环境/夹具/产品/契约） | 结论/下一步 |
|---|---|---|---|---|---|
| 1 | | | | | |

已知观察项（执行时核对并记录）：
- UI-A 列表在真实 SSO 人类身份下是否返回 403 `NODE_IDENTITY_REQUIRED`（依赖环境认证模式）。
- UI-A 不传 `status` 时仅返回 `MANIFEST_READY`/`LOADING`/`LOAD_FAILED`。
- UI-A 失败原因/`assignmentId`/`buildArtifactId` 缺失时显示「未记录」是否符合 B 线字段映射。
- UI-B 展开 Manifest 原文是否出现真实 `lease.nonce`（若出现，记安全/缺陷观察项，证据脱敏）。
- UI-B UNKNOWN/DRIFT 是否因 schema 约束记 `NOT RUN`。
- attestation 健康字段缺失时是否保持「未记录/不推断」。

## 7. 只读/安全自检

- ☐ 页面操作过程网络仅 GET；无 POST/PUT/DELETE。
- ☐ 无创建/装载/终止/重试会话操作；未把夹具页当验收入口。
- ☐ 会话/租约/任务状态前后一致（附 `runs/<...>-status-before-after.json` 或 API 对比）。
- ☐ 证据/截图中无 cookie/token/nonce 真值/私钥/生产数据。
- ☐ 未改产品代码/后端/契约/schema；未碰生产。

## 8. 退出条件核对（对应计划 §6.2）

- ☐ 环境/认证/租户/夹具已记录且非生产
- ☐ F-01..F-12 可执行项完成或有 `NOT RUN/BLOCKED（原因）`
- ☐ UI-A 用例 PASS/FAIL 记录齐全
- ☐ UI-B 用例 PASS/FAIL 记录齐全
- ☐ 浏览器 E2E 用例与截图/网络/状态证据齐全
- ☐ 失败/缺陷/观察项已记录并给出下一步
- ☐ B 线字段映射/夹具确认记录已归档（或列出未确认项）
- ☐ 证据文件已写边界声明：仅 lab/integration 联调，不构成生产验收、不改变 P11 准入状态

## 9. 清理与回滚记录

- 已停止 Vite/Chrome：☐；临时 Chrome profile 已删除：☐
- 临时环境变量/cookie 已清除：☐
- 夹具按 E-09 约定处理：`<记录>`
- 未执行生产清理/回滚：☐ 确认
