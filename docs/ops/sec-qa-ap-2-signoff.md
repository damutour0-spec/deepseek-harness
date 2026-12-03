# AP-2 独立 QA/SEC 复核签署单

- 签署对象：AP-2 `tenant-a / market.subscription.required = true` 单行写入（重写窗口 **`D3-20261203-03`**）及其证据包
- 执行人：刘国良（企业微信 userid `00002018`）——**非本签署人**
- 签署角色：**独立 QA/SEC Agent（Human 授权，替代原工单指定的黄国庆 `00001509` 技术复核）**
- 复核性质：**只读独立复核**；未参与 AP-2/AP-4 执行、脚本编写与证据采集，未使用执行人身份或会话
- 复核依据：[`sec-qa-ap-2-review.md`](sec-qa-ap-2-review.md)；[`ap-2-execution-evidence.md`](ap-2-execution-evidence.md) §14；服务器 `/opt/eaagp/evidence/ap-2-apply/`
- 基线：HEAD `9fb4630`；复核时间 2026-12-03 12:28–12:50 +08（`04:28Z`–`04:50Z`）
- 原 R-3 签署单：[`ap-2-review-signoff-sheet.md`](ap-2-review-signoff-sheet.md)（黄国庆 `00001509`）——**按 Human 授权转为历史存档，由本签署单替代**

---

## 一、复核事实（逐项）

| # | 事实 | 期望 | 独立实测 | 判定 |
|---|---|---|---|---|
| 1 | `tenant_config` 行数 | 1 | **1** | PASS |
| 2 | 其他租户 / 其他键 | 0 / 0 | **0 / 0** | PASS |
| 3 | 租户 / 键 | `tenant-a / market.subscription.required` | 一致 | PASS |
| 4 | 值 / 类型 | JSONB `true` / boolean | `true` / `jsonb_typeof=boolean` | PASS |
| 5 | `revision` | 1 | **1** | PASS |
| 6 | `updated_by` | `00002018`，非空/非 NULL | **`00002018`**（len=8） | PASS |
| 7 | `note` | 含窗口 + 操作人 | **`D3 acceptance window=D3-20261203-03 operator=00002018`**（len=53） | PASS |
| 8 | tenant-a 运行时解析 | `required=true source=tenant` | **`true / tenant / global=false / ignored=null`** | PASS |
| 9 | default 租户 | `required=false source=global` | **`false / global / global=false / ignored=null`** | PASS |
| 10 | 业务计数 | grant 19 / listing 17 / approvals 33 / decisions 34 / authz_log 1520 / tenant_config 1 | **19 / 17 / 33 / 34 / 1520 / 1** | PASS |
| 11 | 迁移 | 70 | **70** | PASS |
| 12 | `.env.prod` | sha `044eb636…`、46 行、`MARKET_*` 0 键 | **`044eb636…` / 46 / 0** | PASS |
| 13 | 容器 env | `MARKET_*`、`RUNTIME_IDENTITY_MODE` = UNSET；`AUTH_DISABLED=false` | **全部 UNSET；false** | PASS |
| 14 | 镜像 / 容器 | `48684e18…`、`RestartCount=0`、`StartedAt` 未变 | **`48684e18…bf51` / 0 / `2026-12-02T05:59:46.118Z`** | PASS |
| 15 | healthz | 200 | **200** | PASS |
| 16 | 证据 sha/manifest | 与 §14.9 一致 | **34 文件；manifest 33 条 0 不匹配；§14.9 19/19 一致；文档 `cf831bad…`** | PASS |
| 17 | T3 HTTP 403 | `NOT RUN`（ACTIVE Grant=0） | **`NOT RUN`，无 T3 产物，`mkt.session.create`=0** | 记录准确 |
| 18 | T4 拒绝审计 | 随 T3 `NOT RUN` | **`NOT RUN`**；变更审计=行元数据 + `evidence.json` + manifest | 记录准确 |

---

## 二、复核结论

- [x] **SIGNED**：以上事实与证据一致；AP-2 配置正确；T3/T4 按 `NOT RUN` 如实记录，未伪造 PASS。
- [ ] CONDITIONAL：需附加条件（见下）。
- [ ] REFUSED：存在阻断性事实不符（未发现）。

**本签署含义**：AP-2 的 `tenant_config` 单行、元数据、运行时解析、无副作用与证据链通过独立复核。**不表示** T3 HTTP 拒绝已验证、C1 Enforce 已放行、四眼已完成或生产准入已批准。

---

## 三、残余（必须在确认记录中保留）

| ID | 内容 | 级别 | 处置 |
|---|---|---|---|
| R-2 | T3 HTTP 403 与 T4 拒绝审计 `NOT RUN` | 已知/非阻断 | 保持 `NOT RUN`；不得写成 PASS；待合法夹具另窗口补测 |
| R-1 | AP-4 回滚备份 manifest `compose_sha256` 为空 | 证据字段/非阻断 | 后续脚本版本补齐；不回写已执行证据 |
| R-4 | 包装器 `.mjs` 版本 1.0.0（逻辑未改） | 版本标注/非阻断 | 与脚本 v1.0.2 配对；后续统一版本号 |
| R-3 | 原复核人黄国庆未签署 | 已被本复核替代 | 本签署单替代 R-3 技术复核；**最终由 Human 确认** |
| O-1 | `/opt/eaagp/evidence/ap-2-apply/` 为 `777 root:root`（文件 640） | P2 证据加固 | 建议改为 `700`/`750` root:root 并复核哈希；本次未改 |

---

## 四、Human 最终确认

- 确认范围：AP-2 `D3-20261203-03` 单行写入 + 本独立复核结论 + 上述残余记录。
- [ ] 同意确认 AP-2（配置正确；T3/T4 保持 `NOT RUN`；R-1/R-4 保留；O-1 另行加固）
- [ ] 不同意（请说明）：

确认人（Human）：____________________  
日期：____________________  
（企业微信/邮件确认可作为电子签署附件）

---

## 五、边界

- 本签署单仅确认 AP-2 配置与证据，**不构成** C1 Enforce、四眼、AP-5 或生产准入批准；生产准入仍 **`NOT ADMITTED`**。
- 本复核未部署、未重启、未改 `.env.prod`/compose/容器 env/Secret、未改 `tenant_config`、未执行任何写请求。
- 服务器证据：`/opt/eaagp/evidence/ap-2-apply/`（`00-MANIFEST.txt`）；备份：`/opt/eaagp/backups/d3-tenant-config/20261203T033914Z-D3-20261203-02/`（回滚前）、`…/20261203T034000Z-D3-20261203-03/`（重写前）。
