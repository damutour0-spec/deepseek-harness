# Session Epoch Hotfix 受控 backport / 发布计划（2026-12-22）

- 目标：修复 C-A 暴露的 `RUNTIME_IDENTITY_EPOCH_STALE`（RIT token epoch=2，SessionManifest/session epoch=1）
- 代码：PR #141 / 分支 `feat/session-epoch-hotfix-20261222` @ `33708bd`
  - 仅 `governance/src/delivery/session-store.ts`：创建会话时读 `flt_dsh_resource → node.revocation_epoch` 传入 `buildSessionManifest`
  - 无 migration；无新表；无 env/开关变更
- 前提：**不能用 main 整包部署**（main 含 v78–v80/TD-02/RS-4 等，生产镜像为 B-1 `a038a1f5…`，migrations 70）

## 1. 发布前
1. 取得与生产镜像 `a038a1f5…` 一致的源码/构建基线（不可直接拿当前 main）
2. 在该基线上仅 backport `session-store` epoch 改动；diff 审查（应仅此一处 + 测试）
3. 补 epoch 2 集成测试/回归：新建 Session → manifest/lease/session `revocationEpoch=2`；QMS MCP 不再 401 EPOCH_STALE
4. 备份：当前镜像 tag、DB dump（同 R4 方法）、`.env.prod`、`.env` 配置
5. 受控窗口/回滚包：旧镜像可立即 `up -d` 回退；无 migration，回滚仅镜像
6. 预置：policy id20/21 已存在；节点 QMS_MCP/RIT 已正常；节点 debug 已关闭

## 2. 发布
1. 构建 backport 镜像（新 tag，不覆盖旧）
2. 仅重启 governance 容器；health 200 / AUTHZ unset / epoch=2 / 5xx=0 核对
3. 新建测试 Session/TaskRun，验证 manifest `revocationEpoch=2`、lease=2；QMS MCP `initialize` 200、`tools/call` 返回 3 条
4. 若不通过：立即回退旧镜像（无 DB 变更）

## 3. 回滚
- `docker compose ... up -d --no-build --no-deps governance` 指回旧镜像 tag；无 migration 回退
- 不做 DB 恢复（本次无 schema 变更）；保留新 Session 证据

## 4. 风险
| 风险 | 等级 | 缓解 |
|---|---|---|
| 基线不一致/误带其他改动 | 中 | 严格 diff，只 backport 一处 |
| epoch 语义回归（旧 session） | 低 | 旧 session 5min 过期；新 session epoch=2 与 RIT 一致 |
| QMS/Tool gate 仍失败 | 中 | 发布后先只读 QMS initialize/tools/call；失败即回滚 |
| 发布窗口/生产流量 | 中 | 低峰窗口 + 备份 + 回退旧镜像 |
| 无 migration | — | 风险较低 |

## 5. 当前状态
- C-A：**BLOCKED / NOT COMPLETE**；测试 Grant/订阅已撤销、Listing UNLISTED、市场写窗口已关、节点 debug 已移除
- 待办：受控发布窗口；发布并重试 C-A 成功后再关闭该 BLOCKED
