# Post-P1 决策记录（2026-12-01）

## Human 决策
1. **残留下夹具（v2 激活尝试）**：选 **A — 等审批自然过期**。
   - Listing `lst_0a10a613a61b4420` 保持 `IN_REVIEW`；审批 `apr.mx41brqz.6d4616746a5343db` PENDING 1/2，expires `2026-12-02T01:45:20Z`。
   - 不执行 SQL 清理、不伪造/补第三审批人；到期后由审批过期机制处理，Listing 状态保留待运维复核。
2. **v2 工件市场链（Listing→Grant→Session→TaskRun/QMS）**：选 **C — 暂不完成**。
   - 保留已完成的节点激活证据：v2 digest `704f7be9…abf538` observed、v1 对照 `2bbf8084…`。
   - 市场链待未来真实四眼/审批条件满足后另行安排；不将节点激活视为链路验收。

## 后续
- G1-B 整改（C2/C3/C5）继续（不部署）。
- 生产准入仍 **NOT ADMITTED**；不切 enforce、不开 gate、不改生产配置。

## 追加决策（2026-12-01）
- **C1（enforce）/ C4（AC7/AC8 部署窗口）继续维持 shadow**；属 **D2 独立授权**，不因 G1-B 完成自动推进。
- 后端整改（C2/C3/C5）可继续；任何 enforce/部署仍须 Human 单独授权。

