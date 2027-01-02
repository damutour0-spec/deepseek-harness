# M5 预热（3a）：产线只读首试点 DAG 模板与 EVA L3 脱敏回流契约（E0 纯离线）

> **诚实口径声明**：本文档与配套代码仅完成 **E0 离线模板、契约与确定性单测**。所有新增开关默认 **OFF**（`DAG_RUNNER_ENABLED=false`、`EVA_L3_FEEDBACK_ENABLED=false`），保持 `MARKET_*` OFF、`AUTHZ_PEP_MODE` unset、**0 DB Migration**、**0 外部系统接触**。本文档**不构成** PR-A Phase 3 产线试点、M5 实机闭环或 EVA L3 E2/E3 验收通过结论。

---

## 1. 两套只读首试点 DAG 模板（`node-agent/dag-pilot-templates.mjs`）

两套模板均采用纯声明式 `eaagp.dag-plan/v1` 定义，导出对象经递归 `Object.freeze` 深度冻结，原始计划与规范化计划 SHA-256 摘要逐字节一致，**默认关闭**且**零写工具、零脚本/eval、零 LLM Token**。

| 模板 ID | `dagId` / 版本 | 输入白名单（`additionalProperties: false`） | 只读 MCP 工具白名单 | 确定性变换/分支 | 步骤数 / 预算 | 稳定 `dagSpecDigest` |
|---|---|---|---|---|---|---|
| `daily-production-report-ro` | `mfg.pilot.daily-production-report-ro` `1.0.0` | 必填：`lineCode`（`^[A-Z0-9][A-Z0-9_-]{1,31}$`）、`shiftDate`（`YYYY-MM-DD`）、`shiftCode`（`DAY\|SWING\|NIGHT`）、`workOrderNo`、`productNo`；可选：`defectLimit`（`1..50`） | `erp.query_work_order`、`erp.query_work_order_materials`、`qms.search_quality_records` | `table.aggregate`、`template.format_markdown`、`json.merge` | 7 步；`timeoutMs=20000`、`maxStepConcurrency=3`、`maxRemoteCalls=6`、`maxStepOutputBytes=131072`、`maxTotalMemoryBytes=524288` | `sha256:f0fef9f2a924c1d706c2e67380cfb7fcff931105669826c30e6faea206731f34` |
| `workstation-kitting-lookup-ro` | `mfg.pilot.workstation-kitting-lookup-ro` `1.0.0` | 必填：`stationId`（`^[A-Z0-9][A-Z0-9_-]{1,31}$`）、`workOrderNo`；可选：`materialCode`、`productNo`、`reportDate`（`YYYY-MM-DD`） | `erp.query_work_order_materials`、`eaagp.check_kitting`、`qms.search_quality_records` | `CONDITION_BRANCH`（`shortageCount > 0`）、`kitting.summarize`、`table.aggregate`、`json.merge` | 7 步；`timeoutMs=15000`、`maxStepConcurrency=2`、`maxRemoteCalls=6`、`maxStepOutputBytes=131072`、`maxTotalMemoryBytes=524288` | `sha256:a207597cee86b087c728b5359b328e67db1d5620342f326e8b407a172911d41d` |

### 1.1 零旁路治理链路

- **静态策略守卫**（`validateReadOnlyPilotTemplate`）：在进入 `dag-schema.mjs` 前先显式拦截写工具、非 `READ_ONLY` `accessMode`、触发器工具（`schedule`/`webhook`）、非白名单工具与非法节点类型；再通过 `validateDagPlan` 完成受控 Schema、ReDoS 安全正则、Kahn 无环、`$ref` 防原型污染与预算硬上限校验。
- **路由与执行无旁路**（`evaluatePilotTemplateRoute` → `dag-router.mjs#resolveDagRoute` → `dag-runner.mjs#executeDagTask`）：
  - `DAG_RUNNER_ENABLED` 默认 `false`（仅严格 `'true'` / `'1'` 启用）；
  - 空或通配符 `DAG_RUNNER_ALLOWLIST_TASK_DEFS` 拒绝全部显式 DAG；
  - 强制校验 `frozen_task_spec_verified === true` 与可信冻结信封摘要，并二次绑定比对已登记试点模板 `dagSpecDigest`；
  - 遇到 `task.input.__dagPlan` 一律 fail-closed 返回 `DAG_INPUT_DAGPLAN_FORBIDDEN`；
  - 联动独立运行时 Kill-Switch（哨兵文件 / 内存锁存 / FS 异常确定性 `FS_ERROR_FAIL_CLOSED`）；
  - 执行期每步受保护调用仍走实时 `/gateway/mcp/check` + ERP/QMS MCP 门（带 `sessionId`/`taskId` + 短期 RIT）、Lease/SP1 安全点与纯哈希 WAL（`tool-events.mjs#recordDirectToolEvent`）。

---

## 2. EVA L3 脱敏 `BusinessOutcome` 回流模块（`node-agent/eva-l3-feedback.mjs`）

### 2.1 默认 OFF 硬开关与治理门禁

- **独立开关**：`EVA_L3_FEEDBACK_ENABLED` 默认 **`false`（OFF）**，仅 `isEvaL3FeedbackEnabled(env)` 严格精确匹配 `'true'` 或 `'1'`（不 `.trim()`）时放行；其余值（含未设置、`'false'`、`'0'`、`' true '`、`' 1 '`、`'TRUE'`、`'yes'`、`'on'`）确定性返回 `{ emitted: false, reasonCode: 'EVA_L3_FEEDBACK_DISABLED' }`，零副作用、零发射。
- **Kill-Switch 联动**：调用 `dag-router.mjs#evaluateDagKillSwitch`；文件哨兵、内存锁存或 FS 异常一律确定性 fail-closed 返回 `EVA_L3_KILL_SWITCH_ACTIVE`。
- **治理与租户隔离**：拒绝 `frozen_task_spec_verified !== true`、缺失/非法 `sha256:` `frozen_spec_digest`、非法/跨租户 `tenant_id` 或未登记 `template_id`；未验签或跨租户拒绝时严格置空 `task_definition_id: null`，严禁跨租户信息泄漏。
- **回调异常隔离**：`onEmit` 回调包裹在 `try/catch` 内，抛错时不冒泡、不回显原始异常堆栈或下游连接串，写脱敏审计并返回确定性 `{ emitted: false, reasonCode: 'EVA_L3_EMIT_FAILED' }`。

### 2.2 白名单脱敏契约（`eaagp.eva-l3-business-outcome/v1`）

- **顶层白名单字段（17 项，拒绝任意未声明字段如 `raw_response`/`prompt`/`stdout`/`order_notes`/`operator_name`）**：
  `schema_version`、`outcome_id`、`tenant_id`、`template_id`、`task_definition_id`（仅同租户已验签）、`frozen_spec_digest`、`execution_mode`（锁定 `DAG_DETERMINISTIC`）、`outcome_status`（`SUCCEEDED|FAILED|REJECTED|CANCELLED|TIMED_OUT`）、`duration_ms`、`step_count`、`tool_call_count`、`error_code`（仅 `null` 或受控枚举码白名单）、`metrics_summary`、`desensitized_tags`（最多 8 个安全短标签）、`correlation_id`、`lease_id`、`recorded_at`。
- **`metrics_summary` 数值白名单（8 项，拒绝任意未声明指标键）**：
  `total_items`、`shortage_count`、`rework_count`、`kitting_rate_pct`、`material_line_count`、`defect_record_count`、`total_required_qty`、`total_bad_amount`。

### 2.3 敏感信息红扫门禁（fail-closed，零原文与零敏感键名回显）

- **字段名先红扫、后校验**：`scanObjectKeysForSensitiveData` 在未声明字段校验之前递归扫描全部对象键名（16 项敏感规则）。命中敏感规则的键名直接触发 `EVA_L3_SENSITIVE_DATA_BLOCKED`，且 `blockedField` 与 `auditEvent.blocked_field` 强制置为 `null`（仅保留 `blockedFieldHash: 'sha256:...'` 供脱敏定位）；非安全字符/超长动态键名同样置空并留哈希，**绝不将原始键名写入报错 `message`、返回值或审计对象**。
- **脱敏扫描路径**：`scanForSensitiveData` 对全部键名、字段值与规范化 JSON 序列化文本执行双遍红扫（合法 `sha256:<64hex>` 摘要占位豁免防误报）；`blockedPaths` 仅保留已知白名单键名，任何动态/未声明/敏感键统一替换为 `.[key#<sha256前12位>]`，彻底杜绝路径回显原始键名。

命中以下任一类别即返回 `EVA_L3_SENSITIVE_DATA_BLOCKED` 且**绝不在报错、返回值或审计事件中回显敏感原文或敏感键名**：

1. **明文凭据/密钥/Token**：`password`/`passwd`/`secret`/`api_key`/`private_key` 赋值或关键字、`Bearer `、`sk-`、`ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`、`AKIA...`、JWT 三段串、`enr.<hex>`、`-----BEGIN ... PRIVATE KEY-----`。
2. **连接串与敏感本地路径**：`postgres://`、`mysql://`、`oracle://` 等凭据 URI；Windows 密钥目录路径；`/run/secrets`、`/opt/eaagp/.runtime/security`、`/etc/shadow`、`~/.ssh`；`.pem`/`.key`/`.p12`/`.pfx`/`.jks`/`.jwt` 敏感文件名。
3. **个人隐私 PII**：中国大陆手机号、18 位身份证号、电子邮箱地址。
4. **纯哈希审计兼容**：可选接入 `node-agent/tool-events.mjs#recordDirectToolEvent`，仅落盘 `resultHash` 与安全观测元数据，零正文、零敏感串。

---

## 3. 精准验证矩阵（代码锚点与本地离线测试结果）

### 3.1 代码与配置锚点

| 文件 | 关键行号范围 | 内容说明 |
|---|---|---|
| `node-agent/dag-pilot-templates.mjs` | `L28-L41` | Schema 版本常量、`PILOT_TEMPLATE_IDS` 与 `PILOT_TEMPLATE_ERROR_CODES` |
| `node-agent/dag-pilot-templates.mjs` | `L51-L274` | `daily-production-report-ro` 只读 7 步声明式模板定义 |
| `node-agent/dag-pilot-templates.mjs` | `L282-L474` | `workstation-kitting-lookup-ro` 只读 7 步声明式模板定义 |
| `node-agent/dag-pilot-templates.mjs` | `L482-L577` | `validateReadOnlyPilotTemplate` 静态只读策略守卫 |
| `node-agent/dag-pilot-templates.mjs` | `L601-L669` | 深度冻结模板导出、`listPilotDagTemplates` 与 `buildPilotTemplateDigestSummary` |
| `node-agent/dag-pilot-templates.mjs` | `L672-L862` | `validatePilotTemplateInput`、`buildPilotFrozenTaskForFixture` 与无旁路 `evaluatePilotTemplateRoute` |
| `node-agent/eva-l3-feedback.mjs` | `L21-L101` | `EVA_L3_FEEDBACK_ENABLED_ENV`、理由码（含 `EVA_L3_EMIT_FAILED`）、白名单字段/指标/安全错误码常量 |
| `node-agent/eva-l3-feedback.mjs` | `L136-L273` | `EVA_L3_SENSITIVE_PATTERNS`、严格精确匹配 `isEvaL3FeedbackEnabled`、键名先红扫 `scanObjectKeysForSensitiveData` 与脱敏路径 `scanForSensitiveData` |
| `node-agent/eva-l3-feedback.mjs` | `L376-L739` | `validateAndProjectBusinessOutcome` 键名先红扫、治理前置、字段白名单与前后红扫投影 |
| `node-agent/eva-l3-feedback.mjs` | `L745-L1008` | `buildBusinessOutcomePayloadFromDagResult` 与 `emitEvaL3BusinessOutcome`（含 `onEmit` 异常安全捕获） |
| `node-agent/config.env.example` | `L79-L82` | 仅追加默认 OFF 注释（`EVA_L3_FEEDBACK_ENABLED=false` 及只读试点模板约束说明） |
| `node-agent/test/m5-pilot-dag-templates.test.mjs` | `L50-L467` | 5 组试点模板离线端到端与门禁拦截单测（`M5-TPL-01..05`） |
| `node-agent/test/eva-l3-feedback.test.mjs` | `L73-L648` | 8 组 EVA L3 脱敏契约、密钥形态字段名防回显、`onEmit` 异常与拒绝分支全覆盖单测（`EVA-L3-01..08`） |

### 3.2 本地离线测试结果

| 套件 | 命令 | 精确结果 | 状态 |
|---|---|---|---|
| M5 试点模板 + EVA L3 新增单测 | `node --test node-agent/test/m5-pilot-dag-templates.test.mjs node-agent/test/eva-l3-feedback.test.mjs` | 13 tests: 13 pass, 0 fail（`M5-TPL-01..05` 5/5 + `EVA-L3-01..08` 8/8） | **PASS (E0)** |
| PR-A 既有 DAG 单测回归 | `node --test node-agent/test/dag-schema.test.mjs node-agent/test/dag-router.test.mjs node-agent/test/dag-runner.test.mjs node-agent/test/dag-phase2.test.mjs` | 48 tests: 48 pass, 0 fail | **PASS (E0)** |
| `node-agent` 全套离线单测（排除需桌面 DSH 的 `erp-mcp.e2e.test.mjs`） | `node --test`（52 个 `node-agent/test/*.test.mjs` 文件） | 408 tests: 407 pass, 0 fail, 1 skipped | **PASS (E0)** |
| 节点包构建与脚本零回归 | `node --test deploy/test/node-pkg-builder.test.mjs deploy/test/node-scripts.test.mjs` | 12 tests: 12 pass, 0 fail（`fileCount=72`、LF 规范化与 15/15 校验不变） | **PASS (E0)** |

---

## 4. 诚实边界与 `NOT RUN` 清单

- **本次已完成**：仅 **E0 离线模板定义、静态策略守卫、EVA L3 脱敏契约/红扫门禁及本地离线确定性单测**。
- **明确 `NOT RUN`（未执行，严禁升级为通过结论）**：
  - PR-A Phase 3 产线真实试点运行；
  - M5 实机端到端业务闭环与 Human `BusinessOutcome` 业务复核；
  - EVA L3 E2 / E3 集成与生产验收；
  - 真实 ERP / QMS / MES / 商业 LLM 调用；
  - 实机节点与主机接触（`node.win.1`、`10.0.6.185`、`10.0.3.82`）；
  - `node-agent/test/erp-mcp.e2e.test.mjs`（依赖本地桌面 DSH）。
- **保持不变的安全基线**：`DAG_RUNNER_ENABLED=false`、`EVA_L3_FEEDBACK_ENABLED=false`、`MARKET_*` OFF、`AUTHZ_PEP_MODE` unset、**0 DB Migration**、**0 `governance/` 改动**、**0 `package.json`/lockfile/`.github/workflows/` 改动**。
