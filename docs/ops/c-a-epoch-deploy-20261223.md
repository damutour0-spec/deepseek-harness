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

## 回归结果（2026-12-23 10:44–10:48 CST）：**PASS**
- Listing `lst_2b73e268a1cd4741` PUBLISHED；Grant `agr.mxzivtj0b828677722c8`（tool+knowledge+dataScope）ACTIVE；Subscription `sub.mxzj4l4h2b4262016db4` ACTIVE
- 双票：`apr.mxziq8lq.1e0094be318a40aa`（Listing）/ `apr.mxzivtjw.370ea2a5959c4c5a`（Grant）均 2/2
- Session `ses.1797993995290.e10c96df`：**sessionEpoch=2 / manifestEpoch=2 / lease epoch=2**
- TaskRun `run.1797994006406` COMPLETED；tool `tinv_f11e601dca94709b211efede1ec49022` **SUCCEEDED**；QMS 返回 **3 条**（recordId 29274/29273/29272）
- Decision `ad_tool_9775c3d754c0747db19d0078d6187679`：`qms.tool.invoke` **PERMIT / EXPLICIT_ALLOW**
- 首次任务因缺 `qms.tool.invoke` policy DENY NO_MATCHING_POLICY；补 policy id22 后 PERMIT
- 负向：撤销 Grant → Subscription REVOKED、Session TERMINATED；节点直连 QMS MCP → 401 `RUNTIME_SESSION_TERMINATED`
- 收尾：Listing UNLISTED；市场窗口关闭（`.env.prod` 恢复 `.env.prod.before`）；**新镜像 `eb1681d18404` 保持运行**；health 200；5xx 0；migrations 70
- 回滚准备保留：`deploy-governance:rollback-a038-20261223`；DB dump/`.env.prod.before` 在 `CA-EPOCH-20261223`

## 当前状态
- **C-A：PASS**（测试夹具；非生产业务）；市场窗口已关闭
- epoch hotfix 已部署并保持（`eb1681d18404`）；旧镜像 rollback tag 保留
