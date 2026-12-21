## 摘要

AC-M2 item 126（PR #102 披露后续，低风险产品小修：HTTP 错误体补 `missingField` + 测试 + 契约字段说明）。不改校验规则、错误码/状态码语义、迁移（v72–v80）、B 文件（pdp.ts / route-security.ts / pep.ts / session-api.ts）、node-agent 或生产；不写 `release.CONSUMABLE`；不称准入（**NOT ADMITTED**）。

- 基线：`origin/feat/eaagp001-ontology-skill` @ `1aeb83f`
- 分支：`damutour0-spec/item-126-knowledge-missing-field`
- 关联：PR #102 披露的 KNOWLEDGE_REFERENCE_INCOMPLETE HTTP 错误信封缺 `missingField`；属 M2 外后续，不阻断 KNOWLEDGE.VERIFY 结论

## 改动

1. `governance/src/asset-production.ts`：`registerAssetProduction` 的 `fail()` 增加可选 `details`（保留原有 `code` / `message` / `decisionId`）；`wrap()` 仅在 `typeof error?.details?.missingField === 'string'` 时把 `error.details` 投影到 HTTP 错误信封（`{ error: { code, message, details: { missingField, fields, ... } } }`）。当前仅 `KNOWLEDGE_REFERENCE_INCOMPLETE` 携带 `missingField`，其它错误码信封与行为不变。
2. `governance/test/acx-a-type-knowledge-verify.test.mjs`：缺任一 KNOWLEDGE 引用字段（`provider` / `exactVersion` / `identity` / `contentIntegrity` / `verificationResult`）的真实 Release 签发请求，新增断言 `issued.body.error.details.missingField === item.field`；原有 422/错误码/0 行 `release_manifest`/内部抛出对象断言保留；另加范围守卫断言 `KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY` 与 `KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN` 的 HTTP 错误体仍无 `details`。
3. `docs/contracts/phase2-p1-manifest-knowledge-context.md` §7 与 `docs/contracts/phase2-p1-knowledge-implementation-notes.md` §3.1：只补该错误码 `error.details.missingField` 说明。

## 负责目录 / 接口影响

- 负责目录：`governance/src/asset-production.ts`、`governance/test/`、`docs/contracts/`、`.tasks/in-progress/ITEM126/`
- 接口影响：`POST /api/v1/releases/:releaseId/release-manifests` 在 422 `KNOWLEDGE_REFERENCE_INCOMPLETE` 时，HTTP 错误信封新增 `error.details.missingField`（附带原有内部 details 字段）；状态码、错误码与其它错误码响应不变。

## 测试结果

- WSL Linux embedded PostgreSQL 18.4（Node v24.19.0）：`node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-knowledge-verify.test.mjs` → 退出码 0，**3 pass / 0 fail**；五项缺字段 HTTP 实测 `httpMissingField` 与缺失字段一致、`manifestRows=0`。日志：`.tasks/in-progress/ITEM126/knowledge-verify.txt`。
- 相关测试：`acx-a-type-knowledge-reference-closure.test.mjs` + `p1-manifest-knowledge-context.test.mjs` → **22 pass / 0 fail**。日志：`.tasks/in-progress/ITEM126/related-tests.txt`。
- 其它错误码回归：`m1-r1-manifest-lifecycle-pdp.test.mjs` → **8 pass / 0 fail**。日志：`.tasks/in-progress/ITEM126/m1-r1-regression.txt`。
- `tsc -p tsconfig.json --noEmit`：退出码 0。
- `git diff --check`：无输出（干净）。

## 未覆盖 / NOT RUN

- 全量 `npm test`：**NOT RUN**；本卡只跑上述相关测试 + `tsc --noEmit`（CI 会跑全量回归）。
- 本测试的 Windows Docker `postgres:16` 分支：**NOT RUN**（本机 Docker daemon 未运行）；已在 WSL Linux embedded PG 18.4 实跑同一测试文件并通过。
- 真实 RAGFlow / 生产环境 / 生产数据：未触碰，**NOT RUN**；不称准入（**NOT ADMITTED**）。

## 证据

- `.tasks/in-progress/ITEM126/evidence.md`
- `.tasks/in-progress/ITEM126/knowledge-verify.txt`
- `.tasks/in-progress/ITEM126/related-tests.txt`
- `.tasks/in-progress/ITEM126/m1-r1-regression.txt`

## 回滚方式

- 回滚本 PR 对应提交即可；无数据库迁移/数据影响，不需要数据回滚。
