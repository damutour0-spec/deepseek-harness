# window1 镜像预构建（冻结 `407bc56`；2026-12-24 晚）

- 授权：Owner 2026-12-24 晚按 B 建议确认冻结 **`407bc56`** + 扩展只读矩阵
- 目的：T-4h 前完成净源构建；**不部署**、不替换生产；生产仍 `eb1681d`、migrations 70
- 源：`git archive 407bc56 governance`（本地 mainline；`407bc56` 含 PR-B #151、PR-C #156、item179 #155、LEASE-M3 #159；`c86e597` 后仅证据/docs）
- archive：`gov-window1-407bc56.tar.gz`；size **2,877,573 B**；sha256 **`48597e131f405358e4f4b36fe0fca40e1c09eec2e27720feb3db0b9ac944bd1b`**
- 构建：生产宿主机 `/opt/eaagp/build/window1-407bc56-20261225` → `docker build -t deploy-governance:window1-407bc56-20261225`
- **新 tag 镜像**：`deploy-governance:window1-407bc56-20261225` → `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917`
  - size **93,503,802 B**；created **2026-12-24T19:07:40.764782575+08:00**
- 当前运行镜像未变：`sha256:eb1681d18404…`；回滚 tag 保留：`rollback-eb1681d1-20261223` → `eb1681d`；`rollback-a038-20261223` → `a038a1f5…`
- 构建输出：`Successfully built 830ec81cf13f`；`Successfully tagged deploy-governance:window1-407bc56-20261225`

## T-4h / T-2h 核对
- 重新计算本地 `407bc56` archive sha，须等于 `48597e13…`；新 tag 镜像 ID 须为 `830ec81c…`
- 如 `407bc56` archive 或镜像 ID 不符 → No-Go/重新构建
- 不覆盖旧 tag；部署前保持 `eb1681d` 运行；窗口内仅 `--no-build` 使用新 tag
- 证据/构建产物保留；不删除旧 tag/dump

## NOT RUN
- 生产部署/迁移；窗口内健康门/只读验证；生产回滚；真实外部 LAB；均未执行
