# AC-M2 item 126 — KNOWLEDGE_REFERENCE_INCOMPLETE HTTP 错误体补 missingField

状态：低风险产品小修（错误信封字段 + 测试 + 契约字段说明）。不改校验规则、错误码/状态码语义、迁移（v72–v80）、B 文件（pdp.ts / route-security.ts / pep.ts / session-api.ts）、node-agent 或生产；不写 `release.CONSUMABLE`；不称准入（**NOT ADMITTED**）。

- 分支：`damutour0-spec/item-126-knowledge-missing-field`
- 基线：`origin/feat/eaagp001-ontology-skill` @ `1aeb83f`
- 代码/文档/证据头：`08bd85a`（PR 链接回填之前）
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/133

## 1. 现有实现定位

- 内部错误：`governance/src/knowledge/knowledge-release-reference.ts` 的 `incomplete()` 抛 `assetError(422, KNOWLEDGE_REFERENCE_INCOMPLETE, message, { missingField: field, fields: [...KNOWLEDGE_RELEASE_REFERENCE_FIELDS], ...extra })`；五项字段为 `provider` / `exactVersion` / `identity` / `contentIntegrity` / `verificationResult`。
- HTTP 错误信封组装：`governance/src/asset-production.ts` 的 `registerAssetProduction` 内局部 `fail(reply, status, code, message, decisionId?)` 返回 `{ error: { code, message, decisionId? } }`；`wrap()` 的 `catch` 只取 `error.status` / `error.code` / `error.message` / `error.decisionId`，丢弃了 `error.details`。因此 `POST /api/v1/releases/:releaseId/release-manifests` 返回 422 时正文只有 `code` 与 `message`，没有 `missingField`。
- 其它错误信封约定：`context-studio.ts` / `task-definition.ts` 的 `fail()` 为 `{ error: { code, message, details? } }`；契约 `docs/contracts/phase2-p1-manifest-knowledge-context.md` §7 已把该错误码的缺字段写作 `details.missingField`。

## 2. 修改内容

- `governance/src/asset-production.ts`
  - `fail()` 增加可选 `details` 参数，仅传入时写入 `error.details`（原有 `code` / `message` / `decisionId` 不变）。
  - `wrap()` 仅在 `typeof error?.details?.missingField === 'string'` 时把 `error.details` 投影到 HTTP 错误信封，形如 `{ error: { code, message, details: { missingField, fields, ... } } }`。当前仅 `KNOWLEDGE_REFERENCE_INCOMPLETE` 携带 `missingField`，其它错误码仍为原 `{ error: { code, message, decisionId? } }`，行为不变。
  - 未改错误码、状态码、校验规则或 `issueReleaseManifest` 抛出行为。
- `governance/test/acx-a-type-knowledge-verify.test.mjs`
  - 缺任一引用字段的 5 个场景（真实 KNOWLEDGE Release 签发路径）新增 HTTP 断言：`issued.body.error.details.missingField === item.field`，并保留原有 422/错误码/0 行 `release_manifest` 与内部抛出对象 `missingField` 断言。
  - 新增范围守卫：`KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY` 与 `KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN` 的 HTTP 错误体仍无 `details` 字段，证明其它错误码行为未变。
- `docs/contracts/phase2-p1-manifest-knowledge-context.md` §7：`KNOWLEDGE_REFERENCE_INCOMPLETE` 行注明 HTTP 错误信封 `error.details.missingField`。
- `docs/contracts/phase2-p1-knowledge-implementation-notes.md` §3.1：补一句该错误码 HTTP 错误信封携带 `error.details.missingField`，且仅该错误码投影 details。

## 3. 验证

环境：WSL `SUSE-Linux-Enterprise-15-SP6`，Node `v24.19.0`，`embedded-postgres` PostgreSQL `18.4`（`x86_64-pc-linux-gnu`，`server_encoding=UTF8`）；按 ITEM120 同样方式把当前 `governance` 树同步到 `/tmp/item126/gov` 实跑。

### 3.1 相关测试（真跑）

命令（`/tmp/item126/gov` 目录）：

```text
node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-knowledge-verify.test.mjs
```

结果：退出码 0，**3 tests / 3 pass / 0 fail**（`duration_ms` 4343.44）。五项缺字段场景实测 HTTP 错误体：

```text
missing {"field":"provider","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":"provider","missingField":"provider","manifestRows":0}
missing {"field":"exactVersion","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":"exactVersion","missingField":"exactVersion","manifestRows":0}
missing {"field":"identity","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":"identity","missingField":"identity","manifestRows":0}
missing {"field":"contentIntegrity","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":"contentIntegrity","missingField":"contentIntegrity","manifestRows":0}
missing {"field":"verificationResult","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":"verificationResult","missingField":"verificationResult","manifestRows":0}
```

合并运行：`node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-knowledge-reference-closure.test.mjs test/p1-manifest-knowledge-context.test.mjs` → 退出码 0，**22 pass / 0 fail**（`duration_ms` 6347.39）。完整输出见 [related-tests.txt](./related-tests.txt)；完整 knowledge-verify 输出见 [knowledge-verify.txt](./knowledge-verify.txt)。

### 3.2 其它错误码回归（真跑）

`node --import tsx --test --test-reporter=spec --test-timeout=300000 test/m1-r1-manifest-lifecycle-pdp.test.mjs` → 退出码 0，**8 pass / 0 fail**（`duration_ms` 4497.14）。见 [m1-r1-regression.txt](./m1-r1-regression.txt)。

### 3.3 静态检查

- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（governance，同一树副本）：退出码 0。
- `git diff --check` 与 `git diff --check origin/feat/eaagp001-ontology-skill...HEAD`：无输出（退出码 0）。

### 3.4 未运行 / 未覆盖（NOT RUN）

- 全量 `npm test` / `npm run test:core`：**NOT RUN**（本卡只跑上述相关测试与 `tsc --noEmit`；CI 会跑全量回归）。
- 修改后测试的 Windows Docker `postgres:16` 分支：**NOT RUN**（本机 Docker daemon 未运行，`failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`）；已在 WSL Linux 用 embedded PostgreSQL 18.4 实跑同一测试文件并通过。
- 真实 RAGFlow / 生产环境 / 生产数据：未触碰，**NOT RUN**。
- CI 状态与独立 QA：PR 创建后由 CI 与 QA 继续；本 Worker 不合并 PR。

## 4. 范围与回滚

- 修改/新增文件仅：`governance/src/asset-production.ts`、`governance/test/acx-a-type-knowledge-verify.test.mjs`、`docs/contracts/phase2-p1-manifest-knowledge-context.md`、`docs/contracts/phase2-p1-knowledge-implementation-notes.md`、`.tasks/in-progress/ITEM126/`。
- 未改校验规则、错误码/状态码语义、其它错误码行为、迁移/v72–v80、B 文件、node-agent、生产；不写 `release.CONSUMABLE`。
- 回滚：回滚本 PR 对应提交即可；无数据库迁移/数据影响，无需数据回滚。
