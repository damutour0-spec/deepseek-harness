# B-1 新窗口（2026-12-10 14:00）执行确认

- 决策：Human 2026-12-10 确认
- G1 节点侧 Ops：**刘国良（本人现场）**
- G3：**12-10 14:00 放行；黄国庆在线；E-6 继续**
- G4：13:45 前置检查联网复核远端 tip
- 窗口：2026-12-10 14:00–15:30 CST
- 执行依据：`docs/ops/b-1-deploy-package.md` v2（F-13 A、V9 双分支、G1 时间门禁、N1–N7）
- 固定源：R=`0235596`（tag `b1-r-0235596`）
- 节点包：`eaagp-node-pkg-1.0.0-p1-25-b1.zip` sha `da353ff1…67ccb`
- policy SQL：`ba4b2dd8…dd29`
- 边界：不切 `AUTHZ_PEP_MODE`、不开 MARKET_*、不做 PEP enforce/准入
- 失败即 R1/R2/R3 回滚；完成后 STOP
- E-6：本窗口 QA/SEC 具名签署豁免；生产准入前必须补
