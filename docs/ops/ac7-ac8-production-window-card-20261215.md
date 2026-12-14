# 任务卡：AC7-08/09 + AC8 生产窗口

- 建议窗口：**2026-12-15 14:00–17:00 CST**（独立窗口，不与 B-1/轮换观测叠加）
- 执行：刘国良（Ops）；QA：黄国庆；SEC：观察；Owner：放行
- 前提：B-1 稳定、轮换后 24h PASS_WITH_GAP、旧 key 已清理、新口令就绪
- 红线：不切 `AUTHZ_PEP_MODE`、不开 `MARKET_*`、不改变更范围、不伪造证据

## 0. 开窗前置（S0）
1. `healthz=200`、`restart=0`、migrations 70
2. `node.win.1` 在线、新证书 `E0:57:…:54:CA`、epoch=2、心跳≤30s
3. policy：`#13` 基线 + `#18` target=1；`AUTHZ_PEP_MODE` unset
4. `rollback-b1=055be0b3…` 可用；B0 dump 可读；`.env.prod`/compose sha 未漂移
5. 证据目录 700；双人/见证在线
6. 未满足 → NO-GO，顺延

## 1. AC7-08 剩余生产负向（C1 运行时身份）
目标：生产验证 mTLS + RIT 边界，**不得到 200**。
| 用例 | 期望 |
|---|---|
| 无 RIT 调 C1 端点 | 401/403（`RUNTIME_IDENTITY_*`） |
| 错 audience | 401/403 |
| 错 scope | 401/403 |
| 纯 Bearer（无 mTLS） | 401/403 |
| 过期 RIT | 401/403 |
| 已撤销 RIT | 401/403 |
| 错 tenant | 401/403 |
- 方法：用 LAB 已验证 harness 的**只读/负向**版本；测试令牌由治理面签发短 TTL；**不得使用生产用户凭据**
- 逐条记录：HTTP、error code、requestId、时间；**不得跳过**
- 注意：B-1 路由对“已登记 mTLS、无 RIT”按设计 200 → AC7-09 在该路由 **N/A**，不算负向通过

## 2. AC7-09 生产取证
- C1 端点：正常 mTLS+RIT 200；无 RIT 401/403
- B-1 路由：记录 **N/A**（设计接受 mTLS 无 RIT），**不写 PASS**
- 证据：请求/响应、DB 决策、审计行

## 3. AC8 R1–R3 生产回滚演练
> 演练后必须**恢复目标态**；顺序 R1→R2→R3，禁止跳层。
### R1 节点回 legacy
1. 停 `MfgDshNodeAgentSystem`
2. 从 `RESIDENT_CONFIG` 删除 `SESSION_PENDING_ROUTE`
3. 启动；验证 legacy `mkt.session.list` 恢复、nodes 路由不再新增
4. 目标 ≤5min
### R2 删 policy
1. 确认 R1 完成
2. `DELETE FROM policy WHERE id=18`（精确）
3. 验证 target=0、policy 回 1 行、`#13` 未动
4. 目标 ≤2min
### R3 镜像回切
1. 确认 `rollback-b1=055be0b3…`
2. retag + `docker compose up -d --no-build --no-deps --force-recreate governance`
3. 验证 health 200、migrations 70、nodes 路由 404
4. 目标 ≤10min
### 恢复目标态（同窗口内）
1. 重新 apply policy `#18`
2. 节点写回 `SESSION_PENDING_ROUTE=nodes`、启动
3. 切回镜像 `a038a1f5…`
4. 验证：V4 200、V6/V7 403、心跳、epoch=2、target=1

## 4. R4（桌面推演）
- 不执行生产恢复；验证 dump 可读、TOC 976、恢复步骤
- 目标 ≤60min（纸面）

## 5. 停止条件
- 任一负向返回 200（非预期）
- R1/R2/R3 超时或状态不一致
- 心跳断档 >5min、5xx 激增、非目标节点受影响
- 恢复目标态失败
→ 立即停止、保留现场、Owner 决策

## 6. 回滚/恢复
- 窗口内失败：按 R1→R2→R3 继续回退，或直接恢复 B0
- 窗口后异常：按 `b-1-deploy-package.md` R1–R4
- 不 force push、不改历史

## 7. 证据
- 每步命令/输出/时间/requestId
- AC7 负向矩阵逐项结果
- AC8 R1/R2/R3 耗时与验证
- 恢复目标态证据
- 双人+QA/SEC 签署；明确 **不等于准入**

## 8. 边界
- 本卡不产生生产准入
- 不改 `AUTHZ_PEP_MODE`、不启 `MARKET_*`
- C 类业务流量仍 N/A
- 未执行项标 **NOT RUN**
