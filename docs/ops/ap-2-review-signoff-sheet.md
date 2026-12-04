# AP-2 复核签署单（R-3）

> **状态（2026-12-03，Human 授权）**：AP-2 改由独立 QA/SEC Agent 复核（替代本单的 R-3 技术复核）；本签署单转为**历史存档**，不再要求黄国庆签署。最终由 Human 确认。见 [`sec-qa-ap-2-review.md`](sec-qa-ap-2-review.md)、[`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md)。

- 变更：`tenant_config` 单行 `tenant-a / market.subscription.required = true`
- 执行：2026-12-03（AP-2 重写窗口 `D3-20261203-03`）
- 执行人：刘国良（00002018）
- 复核人：**黄国庆（00001509）**（须本人签署，不得代签）
- 复核方式：只读核对下列事实，无需系统写权限

## 一、请复核的事实（逐项打勾）

| # | 事实 | 期望值 | 复核 |
|---|---|---|---|
| 1 | `tenant_config` 行数 | 1（tenant-a），其他租户 0 | [ ] |
| 2 | `tenant_id / config_key` | `tenant-a / market.subscription.required` | [ ] |
| 3 | 值 | JSONB `true`（boolean） | [ ] |
| 4 | revision | `1` | [ ] |
| 5 | `updated_by` | `00002018`（非空） | [ ] |
| 6 | `note` | `D3 acceptance window=D3-20261203-03 operator=00002018` | [ ] |
| 7 | tenant-a 运行时解析 | `required=true source=tenant` | [ ] |
| 8 | default 租户 | `required=false source=global` | [ ] |
| 9 | 业务表计数 | grant 19 / listing 17 / approvals 33 / decisions 34 / authz_log 1520 未变 | [ ] |
| 10 | 环境 | `.env.prod` sha `044eb636…`、MARKET_* 未设、healthz 200 | [ ] |
| 11 | T3 HTTP Session | **NOT RUN**（ACTIVE Grant=0，未造夹具） | [ ] |
| 12 | T4 拒绝审计 | 随 T3 NOT RUN；仅行元数据/evidence 作为变更审计 | [ ] |

## 二、证据位置

- 文档：`docs/ops/ap-2-execution-evidence.md` §14
- 服务器：`/opt/eaagp/evidence/ap-2-apply/`（`00-MANIFEST.txt`，20/20 sha 校验）
- 备份：`/opt/eaagp/backups/d3-tenant-config/20261203T033914Z-D3-20261203-02/`（回滚前）
- 申请：`docs/ops/ap-2-tenant-subscription-application.md`

## 三、复核结论（黄国庆填写）

- [ ] 同意：以上事实与证据一致，AP-2 配置正确，T3/T4 按 NOT RUN 记录
- [ ] 不同意（请说明）：

复核人签名：____________________  
工号：00001509  
日期：____________________  
（企业微信/邮件确认可作为电子签署附件）

## 四、边界
- 本签署仅确认 AP-2 配置与证据；**不构成** C1 Enforce、四眼或生产准入批准
- 不修改任何生产配置；签署单归档到 `docs/ops/evidence/ap-2/`
