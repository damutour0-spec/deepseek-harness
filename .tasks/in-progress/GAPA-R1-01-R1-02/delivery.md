# GAPA-R1-01 / GAPA-R1-02 交付记录

日期：2026-12-10。基线：`1a98fb4d183010480217f9f8aa88c54f8b9e39e1`。本记录不是 M1 验收，也不把历史 PASS 当作本切片证据。

## 结论

- **R1-01：部分完成，BLOCKED。** 已对有注册 Action、且能调用现有 `evaluateDecision` 的子资源接上租户与 AssetPermission 边界。草稿读取、Studio 子路径、变体列表、ReleaseManifest、版本生命周期迁移没有对应的已注册 Action 或不能在本切片接上 PDP，不能宣称 R1-01 全部完成。
- **R1-02：对已接入的写路径成立。** 只有 `ast.version.read` / `ast.content.read` 的 ShareGrant 可以读版本元数据，不能创建草稿、更新草稿、冻结、发布或追加评估，也不改变草稿、版本或 `eval_status`。跨租户写在 PDP 放行后仍然拒绝。
- **M1：未通过。** R1-03、R1-04、R1-05 与 ACX-B-M1 仍未完成。本 PR 不合并。

## 已完成路径

认证开启时，下列路径先取已验证 Principal 的租户，再调用现有 `evaluateDecision`，并把同一条 Decision 写入 `authorization_decisions`。同租户还要有相应 AssetPermission（人类默认只有 VIEW；Owner/admin 为 MAINTAIN）。跨租户写返回与对象不存在相同的 404，正文不含 `decisionId`。允许和拒绝都写 `asset_audit_event`。

| 路径 | Action | 结果 |
| --- | --- | --- |
| `POST /api/v1/assets/:id/drafts` | `ast.draft.create` | 同租户 EDIT 可创建。相同草稿 id 与相同内容回放原行。跨租户 404，不插入。 |
| `PUT /api/v1/assets/:id/drafts/:draftId` | `ast.draft.update` | 同租户 EDIT 可更新。跨租户 404，不改 revision。 |
| `POST /api/v1/assets/:id/drafts/:draftId/freeze` | `ast.version.freeze` | 同租户 MAINTAIN 可冻结。跨租户 404，不产生版本。 |
| `POST /api/v1/assets/:id/versions` | `ast.version.freeze` | 同上。正文里的其他租户依赖版本在写入前 404 `ASSET_VERSION_NOT_FOUND`。 |
| `POST /api/v1/assets/:id/versions/:version/publish` | `ast.version.publish` | 授权通过后才保留既有 409 `ASSET_VERSION_DEPRECATED` / `ASSET_EVALUATION_REQUIRED`。跨租户 404，不改状态。 |
| `POST /api/v1/assets/:id/deprecate` | `ast.version.deprecate` | 同租户 MAINTAIN 可废弃资产。跨租户 404。 |
| `POST /api/v1/asset-evaluation-runs` | `ast.evaluation.append` | 写评估并更新 `eval_status`。跨租户 404，不插入、不改状态。 |
| `GET /api/v1/asset-evaluation-runs` | `ast.evaluation.read` | 只返回 Principal 租户内的行。其他租户的 versionId 得到空页，不另给状态码。游标不能取出其他租户行。 |
| `GET /api/v1/asset-dependencies` | `ast.dependency.readgraph` | 非可共享读。其他租户根版本与缺失版本同一 404。图中其他租户节点和边被去掉。 |
| `GET /api/v1/assets/:id/impact` | `ast.impact.read` | 同租户 VIEW。结果按 Principal 租户过滤。 |
| `POST /api/v1/variants/:id/materialize` | `ast.variant.materialize` | 同租户 MAINTAIN。其他租户与不存在都是 404 `VARIANT_NOT_FOUND`。 |
| `GET /api/v1/asset-versions/:id` | 既有 `ast.version.read` / `ast.content.read` | **未新接 PDP。** 沿用已有 ShareGrant 读，作为 R1-02 的正向读证据。给这条 GET 加 `evaluateDecision` 会拒绝当前没有 `ast.*` 策略的合法共享读。 |

`POST /api/v1/assets` 在认证开启且正文没有 `owner` 时，把 owner 写成当前 actor。这只为了让创建者拥有 MAINTAIN，不是租户相等放行。`AUTH_DISABLED=true` 时 owner 仍为空，开发旁路保持原样。正文里显式给出的 owner 字符串仍被接受。这是本 PR 之前就有的行为，本修订不改产品代码，留给 R1-03。

## 因 R1-03 或既有门禁仍未闭合

这些路径在认证开启时失败关闭，或保持已冻结的租户门，**没有**被接上新的 Decision。未注册动作不写 `authorization_decisions`。审计使用 `decisionId=unregistered:<action>`，避免冒充 PDP Decision。

| 路径 | 原因 |
| --- | --- |
| `GET /api/v1/assets/:id/drafts` | 没有 `ast.draft.read`。认证开启时查询前 403 `ACTION_NOT_REGISTERED`。存在与不存在的正文相同。 |
| Studio 草稿加载（`loadDraft` / `loadDraftForUpdate`，含 `POST /api/v1/studio/drafts/:draftId/validate` 及各 studio 子路径） | 同上。本切片不做 Studio 重构。`AUTH_DISABLED=true` 的既有夹具仍走原路径。 |
| `GET /api/v1/variants` | 没有 `ast.variant.read`。认证开启时不返回任何行，403。变体详情和编辑仍用既有同租户 404，没有新接 PDP。 |
| ReleaseManifest 签发、读取、校验 | 没有已注册 manifest Action。保持 `requireReleaseManagementAccess` 的 401/403 租户门。P2-2 既有断言未改。 |
| `POST /api/v1/asset-versions/:versionId/lifecycle` | 已有同租户 AssetPermission MAINTAIN 与跨租户 404。没有对应可接的注册 Action 组合，本切片不加 PDP，避免在没有 `ast.*` 策略时把合法迁移全部拒绝。 |
| 旧 `/assets` 单表 | 留给 R2，本切片不删除、不改查询。 |

## 后续依赖

- **R1-03：** 在 Action Registry 登记 `ast.draft.read`、`ast.variant.read` 以及 Studio 子路径所需 Action，再把这些路径接到现有 `evaluateDecision`。本切片新接的读路径没有传入 `shareAction`，评估、依赖图和影响面的跨租户共享读保持拒绝；这比既有 ShareGrant 读更严，本修订不放宽。`POST /api/v1/assets` 正文里的显式 owner 字符串仍被信任，同样留给 R1-03，不在本修订修改。在 B 线门禁放开之前，不修改 `governance/src/pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`delivery/session-api.ts`、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs`。
- **R1-04：** SEC 消费这些 Decision 与审计，不在本切片实现。
- **R1-05：** 联合证据。本文件只覆盖 R1-01 的已接入子集和 R1-02 的写拒绝。

## 测试

Windows 用户名不是合法 UTF-8，本机 `embedded-postgres` initdb 失败（`invalid byte sequence for encoding UTF8: 0xc1 0xf5`）。这是环境限制，不是产品失败。QA 修订的复测在 WSL `SUSE-Linux-Enterprise-15-SP6` 用户 `c1test`、Node `/tmp/node-v24.19.0-linux-x64/bin/node`（v24.19.0）、ext4 `/home/c1test/m1-qa-independent/governance` 上执行。该树带仓库根符号链接，标准套件能看见全部 176 个 `test/*.test.mjs`。命令：

```sh
export PATH=/tmp/node-v24.19.0-linux-x64/bin:/usr/bin:/bin
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --pretty false
node --import tsx --test \
  test/m1-r1-tenant-subresource.test.mjs \
  test/asset-v2-lifecycle.test.mjs \
  test/asset-v2-permission.test.mjs \
  test/asset-version-lifecycle.test.mjs \
  test/asset-routes-s1.test.mjs \
  test/asset-variant-s6.test.mjs \
  test/rs1-idempotency-route-lock.test.mjs \
  test/sec-pdp-idempotency.test.mjs \
  test/connector-studio-draft-binding.test.mjs \
  test/skill-manifest.test.mjs \
  test/skill-manifest-pg.test.mjs
node --import tsx --test test/*.test.mjs
```

结果：

- `tsc --noEmit` 退出码 0。
- 上面 11 个文件一次跑完：123 通过、0 失败，退出码 0，耗时 18654.650319ms。
- 其中 10 个文件的分项沿用 QA 独立实测：`m1-r1-tenant-subresource` 6/6，`asset-v2-lifecycle` 9/9，`asset-v2-permission` 9/9，`asset-version-lifecycle` 9/9，`asset-routes-s1` 6/6，`asset-variant-s6` 5/5，`rs1-idempotency-route-lock` 15/15，`sec-pdp-idempotency` 25/25（`:289` 的 `.test(sql)` 是正则调用，不是测试），`connector-studio-draft-binding` 5/5，`skill-manifest` 28/28。这 10 个文件是 117（新测试 6 + 旧测试 111）。
- `skill-manifest-pg.test.mjs`：6/6。RBR-03 的夹具只补 `admin` / `release-evaluation:*` / `rbr.evaluation.create` 的 allow 策略，断言和产品门禁未改。123 = 117 + 6。
- 全量 `node --import tsx --test test/*.test.mjs`：176 个文件，1723 测、1708 通过、15 失败，进程退出码 1，耗时 119547.853683ms。退出码 1 来自这 15 个既有失败，不是新增失败。

与同一环境基线对照：

| 树 | 测 | 通过 | 失败 |
| --- | ---: | ---: | ---: |
| 基线 `1a98fb4`（`qa_full2_baseline.log`） | 1717 | 1702 | 15 |
| 本 PR 修订前 `8f19c70`（`qa_full2.log`） | 1723 | 1707 | 16 |
| 本修订复测 | 1723 | 1708 | 15 |

相对基线多出的 6 个测试全部通过，来自 `m1-r1-tenant-subresource.test.mjs`（1702 + 6 = 1708）。失败名单与基线 15 项相同，本修订没有新增失败。修订前多出的那 1 个失败是 `skill-manifest-pg` 的 RBR-03，本修订后不再失败。这 15 项是环境或基线既有失败，本修订不修：3 个 egress CLI 监听检查，MCP Server / Tool 资产 freeze 与 `asset-types` 真校验，QMS/ERP mock 全链、权限负向、`tool_invocations`，以及 `task_run_artifact` 迁移和 4 个 `run.task.read` / 来源撤权用例。

**NOT RUN：** 仓库根 `npm test`（`node scripts/regression.mjs`）、node-agent、runtime、mTLS、console、UI。GitHub regression 因付款或额度未启动，不记为通过，也不记为代码失败。

## 回滚

不要通过恢复无租户查询或让读 ShareGrant 重新获得写权限来回滚。误拒合法同租户流量时向前修复策略或 AssetPermission。若必须撤回本切片，在未合并的分支上还原该提交，而不是在生产配置或已推送历史上 force-push / amend。
