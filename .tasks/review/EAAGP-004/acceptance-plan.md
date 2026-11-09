# EAAGP-004 验收计划

| 层级 | 范围 | 证据 |
|---|---|---|
| E0 | Schema/示例/注册表/18 场景反例 (DESIGN-E0) | run_validation.py 结果 |
| E1 | 真实 PostgreSQL/Fastify/单元 + 集成 | 待实施 Task Order |
| E2 | 真实多节点 DSH/Fleet 收敛/竞态 | 待实施 Task Order |
| E3 | 企业微信/企业 CA/真实业务/SOC/WORM | 待实施 Task Order |

覆盖: 正常、异常、越权、并发、持久化、UNKNOWN、升级、撤权、回滚。

E1~E3 与生产源码测试、真实浏览器、独立 QA、Manager 集成、Human 验收均为 NOT RUN。
