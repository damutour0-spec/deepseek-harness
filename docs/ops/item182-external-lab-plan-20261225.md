# item 182 真实外部 QMS/ERP/RIT 联合 LAB 计划（2026-12-25 启动）

- 状态：**NOT RUN**；A/C 无外部环境/证书访问权限；需 **Owner/环境 owner** 提供独立受控环境入口/凭据/外部 RIT 节点与证书
- 2026-12-25 后续更新：Owner 最终环境方案改为 **10.0.6.185 容器级隔离 LAB（复用只读后端 + 方式 A 恢复隔离 PG16 + SecretRef + node-agent mTLS→RIT）**；本文 §2 原列的静态 `QMS_MCP_URL/QMS_MCP_TOKEN/ERP_MCP_URL/ERP_MCP_TOKEN/RIT_NODE_URL/RIT_NODE_CERT/RIT_NODE_KEY/RIT_CA` **已废弃/不得使用**。当前草案契约以 [`item182-external-lab-acceptance-matrix-20261225.md`](item182-external-lab-acceptance-matrix-20261225.md) 与配套目录 `.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md` 为准；本计划仍为 **DRAFT / NOT RUN**。
- 2026-12-27 状态同步：D4 只完成隔离合成 fixture 的 `pg_restore` 实测（见 [`item182-d4-isolated-pg-restore-probe-plan-20261227.md`](item182-d4-isolated-pg-restore-probe-plan-20261227.md) 与未入库 `evidence-d1d5-fixes-20261227/`）。那不是本计划的 `current-20261225.dump` 恢复，不是 item 182 验证。封存 REPORT 里的 CI pending 是查询当时的历史快照，不改该文件；终局 CI 以 PR #173 最新 head 的 3 checks 为准，其中 `governance-node24` 不含 item182 单测。
- Owner 判定：item 182 为 **M3 残余后置**（不阻断 M3 PASS）；但为 **开启生产 `MARKET_*` / M4 退出前硬前置**；不关闭、不降级为已验证
- 字面 ToolGrant（`public.tool_grant` / ADR-0010）已从 item 182 剥离，本计划不包含；当前消费链统一走 `market_grant`
- 角色：B 线出脚本/隔离库；A/C 独立复核；Owner/环境 owner 提供环境与窗口；不接生产、不改生产开关

## 1. 目标与范围
**目标**：在真实外部环境（非 mock）下证明：
1. 真实 **QMS MCP HTTP**（外部服务/端到端网络）经治理面 QMS 工具门；Grant 有效/岗位匹配 → PERMIT；撤权/过期 → 新 DENY → 会话/租约/任务终止链；不执行受保护工具；
2. 真实 **ERP MCP HTTP** 经治理面 ERP 工具门；同样覆盖权限、撤权、拒绝与审计；
3. **外部 RIT 节点/证书** 参与：节点注册/身份（node.win.1 或独立 LAB 节点）、真实 mTLS/证书链、RIT 签发/校验；节点缓存旧 ALLOW 重放（如适用）不得绕过；
4. 审计/证据：`authz_log`、`audit_log`、`outbox_event`、Decision/Grant/Session/Lease/TaskRun 行可按 ID 回放；无成功 tool invocation 的负向可核对；
5. 所有证据标注 **LAB/非生产**；不写生产数据库/不部署生产；不把 mock/夹具结果冒充外部系统验收。

**不在范围**：字面 `public.tool_grant`；生产 `MARKET_*` 开启；生产 C 类写入；把外部 LAB 结果升级为生产准入。

## 2. 环境前置（Owner/环境 owner 提供）
| 项 | 要求 |
|---|---|
| 独立环境 | 与生产隔离的受控环境（独立 DB/网络/凭据）；不得指向生产 DB/生产服务 |
| 真实 QMS/ERP HTTP | 可访问的外部 QMS/ERP MCP 端点/凭据/租户；非 mock adapter；QMS/ERP 真实响应仅用于 LAB |
| 外部 RIT 节点 | 真实节点与证书（CA、client cert/key、node identity）；可控制签发/撤权/过期；与 LAB 治理面可互通 |
| 隔离数据库 | 从生产备份/PG16 恢复的隔离库（或空库+迁移全量到 v82），不复用生产 DB |
| 窗口/见证 | Owner 排期；操作人 B/ops、回滚 B、独立见证 A/C；窗口前准备回滚/清理 |

**环境变量口径（以 Owner 2026-12-25 最终契约为准；值脱敏，不落盘/不打印 secret）**：
- Governance：`DEPLOYMENT_ENV=lab`、`AUTH_DISABLED=false`、`LEASE_ENFORCEMENT=enforce`、`RUNTIME_IDENTITY_MODE=enforce`、`AUTHZ_PEP_MODE` **ABSENT/UNSET**、`QMS_DB_MODE=mysql` + `QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json`、`ERP_ADAPTER_MODE=real` + `ERP_BACKEND=oracle-db` + `ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json`、`ERP_WRITE_BACKEND=ssh-program`（无 `erp-ssh.json`/`ERP_SSH_*`）；`MARKET_*` 默认全部 absent，确需最小开关须登记在 `LAB_ALLOWED_MARKET_FLAGS`。
- Node（mTLS→RIT）：独立目录 `config.env` 的 `DEPLOYMENT_ENV=lab`、`CONTROL_PLANE=https://localhost:<LAB_CADDY_PORT>`、`NODE_ID=node.lab.182`、`MTLS_CLIENT_CERT_FILE`/`MTLS_CLIENT_KEY_FILE`/`MTLS_CA_FILE`（LAB 临时 CA/证书）、`RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`、`RIT_SCOPES=erp.tool.invoke,qms.tool.invoke,mkt.session.read`。
- 显式 FORBIDDEN/ABSENT：`QMS_MCP_URL`/`QMS_MCP_TOKEN`/`ERP_MCP_URL`/`ERP_MCP_TOKEN`/`RIT_NODE_URL`/`RIT_NODE_CERT`/`RIT_NODE_KEY`/`RIT_CA`、`QMS_MYSQL_PASSWORD`、`ERP_DB_PASSWORD`、全部 `ERP_SSH_*`、`ENROLLMENT_TOKEN`；出现即 preflight fail-closed。preflight/runbook 模板直出脱敏 `envPresence`（explicit present/absent(unset)）。
- 任一必需变量缺失或出现禁止项 → 脚本 fail-closed 退出（不跑 mock 替代）；不打印 token/key。

## 3. 建议执行步骤（环境就绪后）
1. **环境预检**：确认独立 DB/URL/证书/节点/外部端点与窗口；核验 QMS/ERP endpoint 非 mock；记录环境指纹（不打印 secret）；A/C 复核。
2. **隔离库**：从 `R4-CURRENT` 或生产最新备份恢复到独立 PG16；迁移/计数/策略核对；不连生产。
3. **节点/证书**：在 node-agent 之前，对隔离库运行 `preregister-lab182-node.mjs`（仅 `127.0.0.1:15432` / `mfg_governance_lab` 的 `node`、`runtime_instance`、`flt_dsh_resource`；`LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG`；无 `ENROLLMENT_TOKEN`）。退出码 0 之后才 `cd "$LAB182_RUN_DIR/node-agent" && node node-agent.mjs`。失败 fail-closed，不启动 node-agent。mTLS 握手、RIT 签发/校验、节点身份与 epoch；记录证书链（脱敏指纹）。
4. **真实外部 QMS/ERP**：
   - 正向：有效 Grant + 岗位匹配 → 真实 QMS/ERP 工具调用 PERMIT（外部响应仅 LAB）；
   - 负向：跨租户/无 policy/非 Grant 岗位 `GRANT_SUBJECT_MISMATCH`；撤权/过期 → 新 DENY → Session/Lease/TaskRun 终止；工具 0 次执行（外部 side-effect 计数/日志可证）；
   - 审计/outbox/幂等/历史 digest 不变；节点缓存旧 ALLOW 重放（如覆盖）→ 不执行。
5. **证据**：脱敏 `results.json`、命令/响应/DB 快照/外部调用计数/证书指纹/RTO/时间线；A/C 独立复核并归档。
6. **清理/回滚**：停止 LAB、删除隔离容器/临时凭据；不触碰生产；任何失败按 LAB 回滚；记录 NOT RUN/NOT PROVEN。

## 4. 当前可先做（不等环境）
- 本计划 + 环境需求清单/验收矩阵（本文档）
- 脚本/隔离库准备：基于 `P0-07-B-LAB/run-lab.mjs` 起草外部版（真实 QMS/ERP HTTP + RIT 节点/证书输入、fail-closed 环境预检）；**在环境到位前不执行、不称通过**——需 Owner 确认环境变量/端点形状后定稿
- A/C 先审阅本计划与验收矩阵；Owner/环境 owner 提供环境后冻结脚本与窗口

## 4.1 归档命名（2026-12-27，D1）

历史 `evidence-20261226/` 的 04 §9.3、05 A4、05b 约 L46 对 `06-g1-baseline-pre-*` / `10-*` 的命名互相冲突。那些文件不改。后续窗口以 [`item182-05c-archive-naming-freeze-template-20261227.md`](item182-05c-archive-naming-freeze-template-20261227.md) 为准：每次窗口一个 `evidence-YYYYMMDD/`，永不覆盖旧失败原件，新 PASS 不用 `06-g1-baseline-pre-*`。

## 5. 验收/关闭条件（item 182）
- 执行记录 + 脱敏证据 + A/C 独立复核 PASS（真实外部 QMS/ERP/RIT，非 mock/非夹具）
- 关键负向（撤权/过期/主体不匹配/旧 ALLOW 重放/无成功调用）有可核对证据
- 无生产写入/无生产开关变更；LAB 隔离/清理
- 由 Owner/A/C 记录 item 182 关闭；**关闭前 MARKET 保持关闭、M4 退出不得记通过**
- 若环境始终不可得：item 182 保持残余；MARKET/M4 退出保持 HOLD（不降级）
