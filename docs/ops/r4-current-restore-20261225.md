# R4 当前状态刷新：备份 + 隔离恢复（2026-12-25，window1 后）

- 授权：Owner 已同意 window1 后由 B 刷新当前备份 + 隔离恢复；A/C 只读复核
- 触发：window1（`407bc56`/`830ec81c`）部署完成并关窗后；生产 migrations 88/v82
- 证据目录：`/opt/eaagp/evidence/R4-CURRENT-20261225/`

## 1. 当前备份
| 项 | 值 |
|---|---|
| 文件 | `current-20261225.dump`（`pg_dump -Fc`） |
| 大小 | **34,223,860 B** |
| sha256 | **`ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10`** |
| TOC | **1247** |
| 创建 | 2026-12-25（window1 关窗后） |
| 生产 | migrations **88**；末项 v82；listing 19 / grant 22 / session 80 / lease 80 / task_run 50 / policy 5 |

## 2. 隔离恢复
| 项 | 值 |
|---|---|
| 环境 | `postgres:16 --network none`，容器 `r4-current-restore-20261225`；随机临时口令 |
| 操作 | `pg_restore --no-owner --no-privileges --exit-on-error` |
| 结果 | **exit 0**；**32.30s** |
| migrations | 88；末项 v82 ✓ |
| 表计数 | 与生产逐项一致（listing 19 / grant 22 / session 80 / lease 80 / task_run 50 / policy 5）✓ |
| 孤儿 | 4 项全 **0** ✓ |
| policy 20/21/22 | 3 行 ✓ |
| digest 差异 | **3 条**（生产基线既有；待 Owner/QA 判定） |
| 容器 | 已删除（`container_removed=0`）✓ |
| 生产影响 | 无（未接流量、未改生产） |

## 3. 结论
- R4 当前状态（window1 后）备份/隔离恢复 **PASS**；旧 12-21 备份证据保留，但当前状态以本备份为准
- 回滚点：`current-20261225.dump`（sha `ab3c16b9…`）；旧镜像 tag `rollback-eb1681d1-20261223`（B-1 pre-window）与 `rollback-a038-20261223`
- 生产已升级为 `eb1681d`→`830ec81c`（window1）；migrations 70→88
- **待办**：A/C 只读复核；Owner/QA 对 3 条 digest 差异判定（历史语义接受 vs 另开修复）；R4 验收结论由 Owner/QA 出具
- 本记录不自行宣称生产灾难恢复已验收；仅隔离恢复演练通过
- NOT RUN：生产切换/恢复演练、真实流量恢复；不覆盖现有生产

## 4. Owner 验收结论（item 184 已关闭，2026-12-25）
- Owner 判定：**3 条 `release_content_digest` 差异作为历史基线残余接受**（不另开修复；后续如需要另立）
- **R4 当前状态刷新（20261225，window1 后）验收通过**
- 保留回滚点：`current-20261225.dump`（sha `ab3c16b9…ed10`）、`rollback-eb1681d1-20261223`、`rollback-a038-20261223`
- A/C 只读复核已完成/记录于 item 184；本记录补充 Owner 验收结论，不改变原隔离恢复证据
