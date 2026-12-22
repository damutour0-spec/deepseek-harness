# C-A 市场写受控窗口记录（2026-12-21）

- 授权：Owner 2026-12-21 “市场写开关 批准”
- 目的：C-A 真实 Listing/Grant 创建、授权、撤销、访问验证（仅测试租户/资产/身份）
- 窗口：**OPEN 2026-12-21 14:16 CST（06:16Z）**；建议 18:00 CST 前复核/关闭（如未执行完需 Owner 续窗）

## 2026-12-22 09:35 CST 进展
- `lst_f2dccae28a12430c`（TEST_FIXTURE_FOUR_EYE_20261201）已 **PUBLISHED**（2026-12-21 15:12 CST）；approval `apr.mxww9l1y…` **APPROVED 2/2**
- **尚未创建 Grant/Application**（`market_grant` 最近行仍为 12-02 的 REVOKED）；`market_application` 查询列名待修（仅查询）
- 市场写窗口**跨夜仍 OPEN**；为下一步 Grant 创建/撤销保留；已建 **12:00 CST** 复核提醒；C-A 完成后立即关闭
- health 200、epoch=2、node age 5s；无异常

## 变更
| 项 | 值 |
|---|---|
| 原 `.env.prod` sha256 | `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688` |
| 备份 | `/opt/eaagp/deploy/.env.prod.bak-ca-market-20261221T061646Z`（600） |
| 新 `.env.prod` sha256 | `a9c8986215f6cc562a671c55bc282ffd74b6405fc5fcbc10d9e3c45880722c6d` |
| 新增变量 | `MARKET_LISTING_ENABLED=true`、`MARKET_GRANT_ENABLED=true` |
| 容器 | `deploy-governance-1` 重建；新容器 `6a69b619bbaf` |
| 时间 | 2026-12-21T06:17:02Z（14:17 CST） |
| health | 200 |
| `AUTH_DISABLED` | false |
| `RUNTIME_IDENTITY_MODE` | enforce |
| node | `node.win.1` epoch=2 |

## 关闭方式（C-A 完成/窗口结束）
```bash
# 恢复原 .env.prod（去掉两行 MARKET_*）后重建 governance
sudo cp /opt/eaagp/deploy/.env.prod.bak-ca-market-20261221T061646Z /opt/eaagp/deploy/.env.prod
cd /opt/eaagp/deploy
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-build --no-deps governance
```
- 关闭后核对：`MARKET_LISTING_ENABLED`/`MARKET_GRANT_ENABLED` 不在容器 env；health 200；AUTHZ unset；epoch 2；无 5xx。
- 不覆盖原备份；不恢复 DB；不改 POLICY/AUTHZ/epoch。

## 当前 C-A 前置
| 前置 | 状态 |
|---|---|
| 市场写开关 | ✅ **OPEN** |
| 人类会话（刘/黄/郑） | ⏳ 待企业微信登录控制台 |
| 测试租户/资产 | `tenant-a` + 固定夹具 `TEST_FIXTURE_FOUR_EYE_20261201`（建议） |
| 节点 | `node.win.1`（在线）；`node-ui-verify-01` 离线 |
| 跨租户负向 | ⏳ 无 tenant-b，需 Owner 豁免/第二租户 |
| QMS 真实工具 | ⏳ 待确认 |

## 当前状态
- 尚未创建 Listing/Grant（需刘/黄/郑人工操作）
- C-A 仍待人工步骤；窗口开着期间不做无关写操作
- 生产准入不变：CONDITIONALLY ADMITTED

## 关闭记录（2026-12-22 11:26 CST）
- 已恢复 `.env.prod`（sha 回原值），`MARKET_LISTING_ENABLED`/`MARKET_GRANT_ENABLED` 已移除；governance 重建；health 200；AUTHZ unset；5xx 0
- 测试 Grant/订阅已 REVOKED；Listing `lst_f2dccae28a12430c` UNLISTED
- C-A 记 **BLOCKED / NOT COMPLETE**（epoch 不匹配；hotfix PR #141 待受控发布）
