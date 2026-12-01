# EAAGP 项目看板（2026-12-01）

## 阶段
- P0：CLOSED（2026-11-25）
- P1：技术/部署 CLOSED；生产准入 **NOT ADMITTED**
- 当前主线：真实四眼点击式验收（窗口 A：2026-12-02 09:50 CST 后）

## 已完成（本轮及近期）
- P1-21、0008/0009/0010/0011、D-G/B1/INV-01 关闭
- 场景 A 知识链、C1 Knowledge+Tool、v2 节点激活核心 PASS
- D1-3 实现+校准+评审包（READY FOR HUMAN REVIEW；gate off）
- G1-B 代码/QA/SEC；C2/C3/C5 整改签核；C1/C4 shadow
- 四眼代码部署、B-full Console（审批页+夹具 Listing 页）已上线、00001481 配置、T5 三人 SSO 就绪
- D3 租户配置实现（v64 只建表，未应用生产）
- 文档收口：Ops 索引、未完成项总表、决策记录

## 可立即执行（无需生产窗口/授权）
| 卡 | 内容 | 负责人 | 验收 |
|---|---|---|---|
| B-full-P2 | 审批列表分页(>100)、withdraw、REJECT 真实后端、全量 npm test | Developer+QA | 测试/构建/回滚 |
| G1-OL | O-1 requestId 关联、O-5 行数膨胀、O-6 query 截断策略、O-7 maxParamLength 414 审计 | Developer+SEC | 测试+审计证据 |
| L3 | 受众拒绝审计 sessionId/taskId/grantId/delegatedBy 关联 | Developer | 测试 |
| D1-3-OBS | invalidConfig 埋点/告警、配置校验告警、Agent/UI 终止性契约文档 | Developer+QA | 测试/契约 |
| D3-APP-PREP | v64 生产应用与 tenant-a 覆盖行的执行脚本/回滚/dry-run（不执行） | Manager | 脚本+演练 |
| PG-ROT | POSTGRES_PASSWORD 轮换 runbook（不执行） | Manager | runbook+备份 |
| DOC-PUSH | 补推 `b82a625` 等本地提交 | Manager | 远端一致 |

## 需窗口/授权（阻塞）
- 真实四眼窗口 A（12-02 09:50 后，三人 SSO）
- D1-3 生产启用（gate 开、策略评审+SEC+授权）
- C1 enforce / C4 AC7/AC8（D2 独立授权）
- D3 生产应用（v64+覆盖行，需授权）
- D-H ERP SSH 轮换（ERP 管理员）
- v2 市场链（Decision C 暂缓；可并入四眼窗口后再定）
- 残留夹具（等 12-02 09:45 审批过期）

## 说明
- 生产：`PUBLISHED=0 / ACTIVE=0 / MARKET_* 关闭 / enforce 未切 / gate off`
- 所有可立即执行卡默认**不部署、不改 .env.prod、不开 gate、不切 enforce**
