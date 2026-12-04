# ONTOLOGY-PAYLOAD-FIX：seed / walkthrough 补 object-type source

## 1. 基本信息

- Task ID：**ONTOLOGY-PAYLOAD-FIX**
- Title：给 seed 与 walkthrough 的 Ontology object-type 创建载荷补上必填 `source`
- Status：**FIX COMPLETE**（两脚本复跑退出码 0，FAIL=0；PR 已开，待 Kimi 复核）
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/19（目标分支 `feat/eaagp001-ontology-skill`，提交 `c71fed819c970bc43fc5356861ae94cb9758570b`）
- 上游：`.tasks/in-progress/EAAGP-101-REVERIFY/reverify-report.md` §4.1（PR #17）。本工作区没有该目录；对照用的是 `eaagp-101-reverify` 工作区里的同一份报告
- 证据：[fix-evidence.md](./fix-evidence.md)
- 日期：2026-12-04
- 本地基线：`1824527d3c2dd8077c0dbaef2a2ea0df9790d598`
- 开 PR 时的远端 `feat/eaagp001-ontology-skill`：`4a9dba19b587aa5174dbd4423181143d040b47b4`（`1824527` 的后继，compare status `ahead`）。该尖上的两份脚本载荷和 `OBJECT_TYPE_FIELDS_REQUIRED` 校验与本基线修之前一致

## 2. 授权与边界

1. 只改 `scripts/seed-demo-data.mjs` 与 `governance/scripts/demo-walkthrough-test.mjs` 里创建 object-type 的载荷，加上符合 `governance/src/ontology-studio.ts` 的 `source`。
2. 不放宽服务端校验，不删除、不放宽用例。
3. 数据库用一次性 Docker Postgres，不用端口 5432 上的生产库，也不向生产 NATS（4222）发布。
4. 授权提交、推送本分支，并向 `feat/eaagp001-ontology-skill` 开 PR。Kimi 复核。

## 3. 修改点

服务端创建对象类型时要求 `name`、`uri`、`source` 去空白后都非空，否则 HTTP 400 `OBJECT_TYPE_FIELDS_REQUIRED`。`source` 写入对象类型时只做 `String(body.source).trim()`，没有额外格式正则。取值沿用工作室校验夹具里的点分来源（如 `qms.anomaly`）。

| 脚本 | 对象类型 | 补上的 source |
|---|---|---|
| `scripts/seed-demo-data.mjs` | WorkOrder | `mes.work_order` |
| `governance/scripts/demo-walkthrough-test.mjs` | WorkOrder | `mes.work_order` |
| `governance/scripts/demo-walkthrough-test.mjs` | Machine | `mes.machine` |
