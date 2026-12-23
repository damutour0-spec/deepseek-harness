# C-A epoch hotfix 受控部署记录（2026-12-23）

- 授权：Owner item 166；A/C 交付 backport 分支 `feat/session-epoch-hotfix-b1-0235596` @ `dd0dcc9`（父 `0235596`；仅 `session-store.ts` +12 行；blob `f5a61542…` 与 PR #141 一致）
- 构建：`git archive dd0dcc9 governance` → `/opt/eaagp/build/ca-epoch-20261223` → `docker build -t deploy-governance:ca-epoch-20261223`
- 新镜像：`sha256:eb1681d18404549bf646d4baf962947372e0acb31d45dd39af5d03d613f80de4`
- 部署方式：compose + override（`image: deploy-governance:ca-epoch-20261223`），仅重建 `governance`；未改 Caddy/节点/其他容器

## 备份
| 项 | 值 |
|---|---|
| 旧镜像 tag | `deploy-governance:rollback-a038-20261223` → `sha256:a038a1f5…` |
| 部署前 DB dump | `/opt/eaagp/evidence/CA-EPOCH-20261223/pre-governance.dump`，31,490,544 B，sha `c58944e7…6b99` |
| `.env.prod`（部署前） | `/opt/eaagp/evidence/CA-EPOCH-20261223/env.prod.before`，sha `b64e2353…b688` |
| 回滚 | override 换回 `deploy-governance:rollback-a038-20261223` + `up -d --no-build --no-deps governance`；**无 migration** |

## 部署后检查（2026-12-23 10:32 CST）
- health **200**；运行镜像 **eb1681d18404**；migrations **70**（无新增）；node epoch=2；5xx 0
- `AUTH_DISABLED=false`；`MARKET_*` 未设置（部署时）；`AUTHZ_PEP_MODE` unset

## 回归进行中
- 已重开 C-A 市场写窗口（`MARKET_LISTING_ENABLED=true` / `MARKET_GRANT_ENABLED=true`，新镜像保持）
- 新建回归 Listing：`lst_2b73e268a1cd4741`（`TEST_FIXTURE_FOUR_EYE_20261223`）；审批 `apr.mxziq8lq.1e0094be318a40aa` IN_REVIEW，**待黄/郑 2/2 APPROVE**
- 待完成：publish → Grant（含 knowledge）→ 双票/激活 → Subscription → Session（断言 manifest/lease/session epoch=2）→ TaskRun → QMS MCP initialize/tools.call（3 条）→ 负向/撤销 → 清理/关闭窗口
- 回归若失败：仅回退旧镜像；无 DB 回退

## 当前状态
- C-A：仍 **BLOCKED / NOT COMPLETE**，直到回归通过
- 市场写窗口为回归临时重开；完成后关闭
