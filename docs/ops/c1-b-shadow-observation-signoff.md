# C1 授权 B：24h Shadow 观测指标与 Enforce 签核清单

- 日期：2026-12-07
- 适用范围：`RUNTIME_IDENTITY_MODE=shadow` → 拟切 `enforce` 的 24h 观测与签核
- 前置：节点 `node.win.1` 在线（2026-12-07 02:01Z 心跳恢复；`NODE_ID=node.win.1`、`INSTANCE_ID=dsh.win.1`）
- 边界：观测期**不切 enforce**、不改 `.env.prod`/`MARKET_*`/业务数据；只读采集

## 1. 观测窗口
| 项 | 值 |
|---|---|
| 开始 | 授权 B 生效时刻（T0） |
| 结束 | T0 + 24h（连续，不可拼接） |
| 基线 | T0 前 24h 的 shadow 数据（用于对比） |
| 采样 | 每小时一次快照；关键事件实时 |
| 执行人 | Ops 采集；QA 复核；SEC 评审；Manager 汇总 |

## 1.1 具名角色与职责分离（2026-12-07 确认）
| 角色 | 具名人 | 职责 | 不得兼任 |
|---|---|---|---|
| **Ops** | 刘国良（00002018） | 采集、执行、回滚演练、证据完整 | 不得兼任 QA/SEC |
| **QA** | 黄国庆（00001509） | 独立复算、差异质疑、签署 | 不得参与执行/采集 |
| **SEC** | 现有 SEC 角色 | 受众/scope/差异安全结论 | 不得参与执行 |
| **Manager** | Lead | 汇总、变更单、停止点 | — |
| **Human** | Human（li） | 授权 C（enforce 窗口） | — |

> 采集可由 Agent 辅助，但 Ops/QA 必须具名且不同人；同一人不得同时签署 Ops 与 QA。


## 2. 指标与阈值

### A. 节点可用性（P0）
| 指标 | 定义/来源 | 通过阈值 |
|---|---|---|
| 心跳连续性 | `runtime_instance.last_heartbeat` / `node.last_seen` | 24h 内 **0 次 >5 分钟断档** |
| 节点状态 | `node.status=registered`、`runtime_instance.status=ready` | 全程保持 |
| RIT 获取 | 节点日志 `RIT ready` / 治理面 RIT 签发 | 成功率 **≥99.9%**；refresh 失败 **0** |
| RIT scope | `qms.tool.invoke,mkt.session.read` | 与预期一致 |

### B. Shadow 差异（P0）
| 指标 | 定义/来源 | 通过阈值 |
|---|---|---|
| enforce 将拒绝但 shadow 放行 | `authorization_decisions` 中 shadow diff（`not enforced`/`NO_MATCHING_POLICY`/audience mismatch 等） | **0 条未解释**；每条必须有分类与结论 |
| 受众不匹配 | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` / `details.audienceGate` | 0 条来自合法客户端；异常全部定位 |
| 租户/scope/session 绑定差异 | shadow DENY reason | 0 条会影响现有合法调用 |
| 差分类别 | 无凭据、错 audience、错 scope、错租户、session 绑定、撤销/过期 | 每类计数 + 结论“合法/非法/需修复” |

### C. 请求质量（P1）
| 指标 | 阈值 |
|---|---|
| `/api/v1/runtime/resolve` 401/403 率 | 不高于 T0 前 24h 基线 **2 倍**；异常需解释 |
| 会话创建/续租失败率 | 不高于基线 2 倍 |
| 工具调用成功率（QMS/ERP） | ≥99%（与基线比不下降 >1pp） |
| authz 决策延迟 p95 | 不高于基线 2 倍 |
| 审计写失败/503 | **0** |

### D. 数据完整性（P0）
- `runtime_audit_event` / `authorization_decisions` 无缺口（按小时计数连续）
- 无未分类 5xx；无 `LEASE_*`/`SESSION_*` 新增异常簇
- 节点工件 digest 与 Release 一致（`observed_digest`）

## 3. 采集方式（示例）
```sql
-- 每小时快照
SELECT date_trunc('hour', created_at) AS h, outcome, reason_code, count(*)
FROM authorization_decisions
WHERE created_at >= now() - interval '24 hours'
GROUP BY 1,2,3 ORDER BY 1;

-- shadow 差异（按实际列名调整）
SELECT reason_code, details->>'shadowFolded' AS folded, count(*)
FROM runtime_audit_event
WHERE created_at >= now() - interval '24 hours'
GROUP BY 1,2;

-- 节点心跳
SELECT last_heartbeat, status FROM runtime_instance WHERE node_id='node.win.1';
```
- 节点侧：`resident.log` 的 `心跳/ready`、`RIT ready`、`QMS MCP`、`复证` 行
- 建议将结果存 `/opt/eaagp/evidence/c1-b-shadow/<date>/hourly-*.json`，QA 复核

## 4. Enforce 放行门禁（全部满足才可签核）
1. 24h 连续观测完成，无中断
2. A/B/D 类 P0 指标全部通过；B 类差异全部有分类结论
3. C 类无未解释的 2 倍恶化
4. 回滚演练已完成（shadow 回切 <5 分钟，healthz 200）
5. SEC 书面结论：允许 enforce
6. Human 授权 C（enforce 窗口）
7. 变更单：窗口、执行人、复核人、停止点、回滚批准人

## 5. 签核清单
| # | 项 | 负责人 | 证据 | 状态 |
|---|---|---|---|---|
| 1 | 24h 观测数据完整 | Ops | hourly JSON/日志 | [ ] |
| 2 | P0 指标全通过 | QA | 指标表 | [ ] |
| 3 | Shadow 差异逐条分类 | Architect+SEC | 差异清单 | [ ] |
| 4 | 回滚演练记录 | Ops+QA | 演练日志 | [ ] |
| 5 | SEC 允许 enforce | SEC | 签署文档 | [ ] |
| 6 | Human 授权 C | Human | 授权记录 | [ ] |
| 7 | 变更单/停止点 | Manager | 变更单 | [ ] |

## 6. 停止/回滚
- 任一 P0 指标失败、出现未解释差异、节点断档 >5 分钟 → **停止推进**
- 回滚：`RUNTIME_IDENTITY_MODE=shadow` → 重建 governance → healthz=200 → 验证 401/403 恢复基线
- 回滚批准人：Human；执行人：Ops；复核：QA
- 不删除审计；保留窗口证据

## 7. 明确不在本清单
- 生产准入签认
- D1-3 / PG / D-H / 四眼
- 任何 `MARKET_*` 开关
- 节点 `INSTANCE_ID` 变更（必须保持 `dsh.win.1`）

## 8. 签核模板
```
C1 授权 B 观测结论：
窗口：T0 ~ T0+24h（连续）
P0：通过/失败（附指标）
Shadow 差异：N 条，已分类，结论 ...
回滚演练：通过/未做
SEC：允许/不允许 enforce
建议：进入授权 C / 停止
签署：Ops ___ QA ___ SEC ___ Manager ___
Human 授权 C：是/否
```
