# R4 当前时点备份与隔离恢复演练报告（2026-12-21）

- 授权：Owner 2026-12-21 批准当前时点备份 + 隔离恢复演练（不授权生产恢复）
- 环境：生产治理面 `10.0.6.185`（只读备份）+ 独立 `postgres:16` 容器（`--network none`）
- 结论：**隔离恢复成功；R4 证据已产出，待 Owner/QA 验收**（不自行判定生产恢复能力通过）

## 1. 当前时点备份
| 项 | 值 |
|---|---|
| 文件 | `/opt/eaagp/evidence/R4-20261221/current-20261221.dump` |
| 大小 | 28,721,562 B |
| sha256 | `1c97134d2b406828be883995f8dd65bfc15bb116039d1641804df6fcf4bd2911` |
| 生成方式 | `pg_dump -Fc`（`deploy-postgres-1`，只读） |
| 耗时 | **6s** |
| TOC | **972** 条（`pg_restore -l`） |
| 原备份 | 未覆盖/未修改；新文件独立目录 |

## 2. 隔离恢复
| 项 | 值 |
|---|---|
| 恢复容器 | `r4-restore-20261221`，`postgres:16`，`--network none` |
| 操作 | `pg_restore --no-owner --no-privileges --exit-on-error` |
| 恢复耗时 | **26s** |
| 退出码 | **0** |
| 总演练时间 | 约 31s（03:10:26Z → 03:10:57Z） |
| 生产恢复 | **未执行**；未向生产 DB 恢复、未修改生产业务数据 |
| 隔离环境流量 | `--network none`，未接生产业务流量 |
| 容器清理 | 演练后已删除 |

## 3. 数据一致性（恢复库 vs 生产）
| 表 | 恢复库 | 生产 |
|---|---:|---:|
| schema_migrations | 70 | 70 |
| market_listing | 17 | 17 |
| market_grant | 19 | 19 |
| market_session | 72 | 72 |
| market_lease | 72 | 72 |
| market_session_manifest | 72 | 72 |
| release_manifest | 14 | 14 |
| package_release | 15 | 15 |
| build_artifact | 24 | 24 |
| task_run | 42 | 42 |
| node | 2 | 2 |

> 全部一致。

## 4. 引用完整性
| 检查 | 结果 |
|---|---|
| `release_manifest` → `build_artifact` 孤儿 | **0** |
| `package_release` → `build_artifact` 孤儿 | **0** |
| `market_session_manifest` → `market_session` 孤儿 | **0** |
| `release_manifest` → `package_release` 孤儿 | **0**（生产同） |

### 遗留风险/观察
- 生产与恢复库均存在 **3 条 `release_manifest.release_content_digest` 与 `package_release.content_digest` 不一致**：
  - `rm.e3.001` / `rel.e3.001`（ACTIVE，2026-11-19）
  - `rmf.1795404674029.861a75cd` / `rmf.1795404815750.aa790a36`（SUPERSEDED，2026-11-23）
- 该差异是生产基线既有，不是本次恢复引入；是否属于历史语义差异/需修复，另行评估。
- 本次为隔离恢复演练，不代表生产灾难恢复能力已验收；生产切换/恢复仍需 Owner 批准。

## 5. 证据
- 备份：`/opt/eaagp/evidence/R4-20261221/current-20261221.dump`（sha 如上）
- 恢复日志/校验：`/opt/eaagp/evidence/R4-20261221/isolated-restore.txt`（sha256 `b1ea1615b4eee7edeb9007972ec27b6d58168069ab6f640118e6ccea475549f8`）
- 本报告：`docs/ops/r4-isolated-restore-20261221.md`
