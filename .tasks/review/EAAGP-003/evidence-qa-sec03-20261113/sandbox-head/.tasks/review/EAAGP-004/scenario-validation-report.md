# EAAGP-004 Enterprise Agent Marketplace 核心场景验证报告

- 实际执行时间: 2026-11-09T16:30:09+08:00
- 证据级别: DESIGN-E0 (目标契约 + 内存参考模型)
- 执行命令: python .tasks/review/EAAGP-004/validation/run_validation.py
- 总体结果: PASS
- 场景: 18/18

## 1. Schema 检查

| 检查 | 结果 | 输出 |
|---|---|---|
| SCHEMA-POSITIVE | PASS | six objects valid |
| SCHEMA-NEG-REQUIRED | PASS | x: missing id |
| SCHEMA-NEG-ADDITIONAL | PASS | x: extra unexpectedField |
| SCHEMA-SEMANTIC | PASS | digests and links consistent |

## 2. 场景结果

| 场景 | 结果 | 实际断言 |
|---|---|---|
| MKT-01 | PASS | source refs equal revision refs |
| MKT-02 | PASS | draft missing digest rejected |
| MKT-03 | PASS | metadata and screenshot refs present |
| MKT-04 | PASS | published revision matches listing |
| MKT-05 | PASS | hidden listing not enumerated |
| MKT-06 | PASS | stale evaluation flagged |
| MKT-07 | PASS | same key first response |
| MKT-08 | PASS | same key diff payload rejected |
| MKT-09 | PASS | policy change new hash |
| MKT-10 | PASS | snapshot without node write |
| MKT-11 | PASS | install denied without grant |
| MKT-12 | PASS | released separated from reconciliation |
| MKT-13 | PASS | upgrade used new nonce |
| MKT-14 | PASS | permission actions distinct |
| MKT-15 | PASS | revoked grant denied |
| MKT-16 | PASS | unlisted hidden history retained |
| MKT-17 | PASS | audit hash recomputed |
| MKT-18 | PASS | single execution side effect |

## 3. 证据边界

本报告由上述命令实际生成，验证 JSON 示例与内存参考模型；不连接数据库、API、浏览器、节点或外部系统。生产源码、PostgreSQL/Migration、Fastify/API、浏览器、真实 DSH/多节点/Assignment、企业外部系统、独立 QA、Manager 生产集成、Human 验收均为 NOT RUN。