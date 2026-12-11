# M1 阻断小切片：移除跨租户资产详情 404 的 decisionId 交付记录

日期：2026-12-11。基线：`090f6468e907941c873610d2304b490d5f77e879`
（`origin/feat/eaagp001-ontology-skill`）。分支：`damutour0-spec/m1-404-decisionid-fix`。
PR：[#53](https://github.com/damutour0-spec/deepseek-harness/pull/53)，base `feat/eaagp001-ontology-skill`。
实现提交：`60d70ab`（交付记录最终提交见 PR HEAD）。
本记录不是 M1 验收，不把本修复等同 M1 通过；本 PR 不合并。

## 结论

- **存在性侧信道已关闭。** 跨租户资产详情 404 与不存在资产 404 的响应正文除 `requestId` 外逐字段一致，
  均不再包含 `decisionId` 或任何 `dec_` 字段，客户端不能再按 `dec_local_*` 的有无判断资产是否存在。
- **服务端审计保留。** 跨租户拒绝仍写入 `asset_audit_event`（`outcome=DENY`、属主租户链、
  `decision_id=dec_local_*`），本地 scope 守卫 Decision 继续用于对账；不存在的对象不产生拒绝审计。
- **非隐藏拒绝不回退。** 同租户允许路径不变；同租户显式 403（如 `TENANT_ACCESS_DENIED`、
  `ASSET_AUDIT_FORBIDDEN`、`ASSET_PERMISSION_DENIED`）仍投影本地守卫 `decisionId`。
- **范围克制。** 未修改 PDP 判断、租户过滤、`pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、
  `delivery/session-api`、node-agent、生产 env/Secret/Gate；不处理 legacy connector/modeling、
  Manifest/lifecycle、package_release；不启动 M2/生产。

## 行为前后

| 场景 | 修改前 | 修改后 |
| --- | --- | --- |
| 跨租户 `GET /api/v1/assets/:id`（对象存在但不可见） | `404 {code,message,requestId,decisionId:"dec_local_…"}` | `404 {code,message,requestId}`，无 `decisionId`/`dec_` |
| `GET /api/v1/assets/:id`（对象不存在） | `404 {code,message,requestId}` | 同左，与跨租户响应除 `requestId` 外完全一致 |
| 跨租户 `GET /api/v1/asset-versions/:versionId` | 同上带 `decisionId` | 同上不带，且与不存在版本 404 同形 |
| 跨租户 `PATCH /api/v1/assets/:id` 等 `assetRouteHandler` 404 | 同上带 `decisionId` | 同上不带 |
| 同租户显式 403（非隐藏拒绝） | `decisionId=dec_local_*` | 不变 |
| 同租户允许 | 200 正常响应 | 不变 |
| `asset_audit_event`（跨租户拒绝） | `DENY` + `dec_local_*` 落库 | 不变（服务端仍保留守卫 Decision） |
| `asset_audit_event`（对象不存在） | 无拒绝审计行 | 不变（不因探测产生审计噪音） |

实现点：`governance/src/assets/audit-service.ts` 的 `assetRouteHandler` 在写拒绝审计后，仅对
`status === 404` 的响应抑制 `decisionId` 投影；`catalog-service.ts` / `identity.ts` 只更新注释口径。
不改变错误 `code`、`message`、HTTP 状态、`details` 或其他字段。

## 测试与证据

环境：Node `v24.19.0`，`governance` 依赖由 `npm ci` 安装，embedded PostgreSQL 18.4。
Windows 中文用户名目录会让 `initdb` 以 GBK 写配置、以 UTF-8 读取而失败
（`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`），因此真库测试通过 ASCII junction
（`C:\dsh-m1` → 本工作树）运行：同一份文件、同一 Node/依赖，仅绕过路径 locale 限制；不是 ext4/WSL。
测试夹具为 embedded PostgreSQL + 固定种子，不代表生产环境验收。

已执行：

- `node node_modules/typescript/bin/tsc -p tsconfig.json`：退出码 0。
- 聚焦 `test/asset-routes-s1.test.mjs`：7/7 通过，0 失败（含新增“隐藏 404 同形 + 审计保留”用例）。
- 受影响资产回归（`asset-v2-permission`、`asset-version-lifecycle`、`asset-v2-lifecycle`、
  `asset-v2-type-registry`、`asset-tool-connector-s3`、`asset-ontology-s5`、`asset-schema-s4`、
  `asset-dependency-s7`、`asset-candidate-s8`、`asset-variant-s6`、`m1-r1-tenant-subresource`、
  `rs1-idempotency-route-lock`，`--test-concurrency=1`）：104/104 通过，0 失败。
- `governance` 全量 `node --import tsx --test --test-concurrency=1 test/*.test.mjs`：
  **1787 测 / 1779 通过 / 8 失败 / 0 skip / 0 cancelled**，进程退出码 1（来自 8 个环境既有失败）。
  同一台机器、同一 Node/依赖、ASCII junction 路径下对基线 `090f646` 复跑全量：
  **1786 测 / 1778 通过 / 8 失败**。本 PR 相对基线为 **+1 测且通过**，失败名单逐项相同，无新增失败：

  | 树 | 测 | 通过 | 失败 |
  | --- | ---: | ---: | ---: |
  | 基线 `090f646` | 1786 | 1778 | 8 |
  | 本 PR | 1787 | 1779 | 8 |

  8 项既有环境失败：3 个 egress CLI 监听检查（`gw02-egress-proxy-log`）、
  `task_run_artifact` 迁移与 2 个 `run.task.read`、2 个来源撤权（`task-run-artifact-u11`）；
  均与资产 404 投影无关，本卡不修。

新增/收紧的断言（未删除、未 skip、未放宽既有断言）：

- 新增用例比较跨租户 404 与不存在 404 的字段集合与（去掉 `requestId` 后的）完整正文，
  并覆盖重复请求、不同不存在 ID、版本详情 404，断言无 `decisionId` 且 JSON 中无 `dec_`。
- 同一用例断言跨租户拒绝审计 `decision_id` 仍匹配 `^dec_local_`，不存在对象无 DENY 审计。
- 既有 404 断言由“必须有 `decisionId`”改为“必须没有 `decisionId`”；403 断言保持“必须有”。
- `sec-approval-asset-consumption` 的假 approval 404 用例改为断言响应无 `decisionId`，并从
  `asset_audit_event` 与 `authorization_decisions` 两端验证同一守卫 Decision 仍可对账。

## 未覆盖 / NOT RUN

- 未运行仓库根 `npm test`、node-agent、runtime、mTLS、console、UI；未跑 GitHub regression。
- 未在 WSL/ext4 重复本卡全量；Windows 下通过 ASCII junction 运行，命中同一代码与依赖，但环境元数据不同。
- 本卡只处理经 `assetRouteHandler` 的资产族拒绝投影。其他自定义错误投影（如 `knowledge/routes.ts`
  的 preHandler、`asset-production.ts`、`domain-studios.ts`）不在本卡范围，可能仍有 404 投影
  `decisionId`，需另卡评估。
- 未用生产环境、真实 IdP/策略库、真实对象存储或 M2 验证；不宣称 M1/ACX 通过。

## 回滚

普通 revert 本 PR 的提交即可（分支未合并，不 force-push、不改生产配置）。
不要以“恢复 404 的 decisionId”或前端按字段存在性判断资产是否存在来“修复”；
若误伤合法调用，向前修复投影条件，而不是重新暴露守卫 Decision。
