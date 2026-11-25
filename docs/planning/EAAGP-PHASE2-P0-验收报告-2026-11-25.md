# EAAGP 二期 P0 验收报告（结项）

- 日期：2026-11-25
- 范围：Task Order `EAAGP-PHASE2-P0`（二期 P0：Ontology 端到端 + 新资产类型进入 Session 并被真实任务使用）
- 结论：**P0 通过**（QA 编码/部署 PASS；真机 E2E-1/E2E-2 PASS；**Human 业务验收 2026-11-25 确认**）

## 1. 交付清单（全部 ACCEPTED）

| 卡 | 内容 | 关键提交/证据 |
|---|---|---|
| P0-1 | 对象边界与契约冻结（ADR-P2-001..016、需求映射 64 条） | FROZEN |
| P0-2 | Asset Model V2（asset_type/asset_version/lifecycle/permission/audit、v53） | `07d9db8`；93/93 |
| P0-3 | Ontology YAML/Schema/Compiler/Validator（4 层、38 个 ONT_* 码） | `8b1b82c`；45/45 |
| P0-4 | Ontology 交付（Manifest ONTOLOGY Entry、artifact 字节=digest、gate） | `0edd918` |
| P0-4b | 生产接线 + RolePackage/Build 原生集成 | `47feae7`（+热修 `0a3cee3`） |
| P0-5 | node-agent 消费（下载/校验/落盘/loadReport，fail-closed） | `610259a`；179/179 |
| P0-5b | DSH ontology provider + node capability 上报/gate | `9ece64c`+`f7b02ca`；provider 7/7、capability 8/8 |
| task-64 | Agent 可读机制（prompt 注入索引 + patch 注入 provider） | `3f0d5d6`；node-agent 186/186 |
| P0-6 | Asset Workbench M1 UI | `fc8c476`+`b003fdb`；148/148 |
| task-67 | ERP MCP Adapter（mock 全链、写安全链） | `786cb73`；29/29 |
| task-68 | MCP HTTP/stdio + PDP 决策落库 + dist 资产 | `96acc39`；21/21 |
| task-69 | 工具门策略基线 + ERP 审计持久化（v56） | `572c34c`+`c824969`；14/14 |
| task-70 | Dockerfile COPY scripts 热修（部署阻塞） | `f9aee09` |
| task-71 | mock 守卫显式化 + adapter-status + runbook | `fd666cd`+`0aa9997` |
| task-72 | 错误带模式/读工具 decision_id/E2E 身份 | `3fbb988` |
| task-74 | apikey header 误判修复 | `e909a8c` |
| task-75 | 节点 DSH ERP MCP 注册（HTTP）+ 5 工具白名单 | `434b65e`；224 回归 |
| task-77 | DSH gateway token 注入（env/file） | `e9a8fb0` |
| task-78 | 工具名映射（逻辑名→`mcp__erp__*`）+ 最小权限 | `9993326` |
| task-80 | 写门 PDP 传 scope（租户隔离） | `323436a` |
| task-81 | 写审批强校验（join approval/SoD）+ 幂等 v57 + W4/W5 | `b4100c8` |
| task-76 | **Oracle 直连后端**（topprod/LCCS，查询+状态更新，thick） | `670ac5f`；部署 05:03Z |
| C1/C4/C5 | QA 放行修复（validate 假阳性、部署脚本、测试可复现） | `c03eb42`、`625afff`、`d906c01` |
| N-05 | runbook 部署事实修正 | `e0728b0` |

## 2. 验收结果

### 2.1 编码/部署（QA）
- **QA 首轮 CONDITIONAL → 修复后 PASS**（C1–C5 闭合；生产批次=HEAD 194/194 sha256；测试全绿）
- 生产：`healthz 200`、`RestartCount=0`、v53–v57 已应用

### 2.2 E2E-1（Ontology 端到端，真实 Oracle 只读）— **PASS**
- 节点包 d：`DSH gateway token ready (source=file)`；`tools=5`
- PEP `/gateway/mcp/check` **401→200 allow**（run#1 4/4、run#2 5/5，requestId 非空）
- Session/Manifest/ONTOLOGY Entry（digest `6b90ec…26d5`、7982B）→ 节点 LOADED → Agent `read` 成功 → 调用真实 ERP 4 工具 ×9
- **AEMF-21120001 kitted=true**（10 行，required 12140/available 81482/short 0）；**AEMF-21120022 kitted=false**（4 缺料 9800/120/8900/1）
- 审计 74→83 real、决策 9 行 PERMIT、链 `valid=true checked=83/84`；未调用写工具
- 记录：`docs/planning/P0-7-E2E-1-执行记录-2026-11-25.md` §10

### 2.3 E2E-2（真实 Oracle 读 + 写）— **PASS**
- 只读 6/6（工单/备料/库存/齐套/缺料/负向）
- 写 9/9：**AEMF-21120001 sfb04 1→4**（唯一 1 条 ATTEMPTED，保留 4）；W1 无策略 DENY、W2 PERMIT、W3 幂等、W4 ALREADY_AT_TARGET、W5 非法 target 拒绝
- 审计 seq58–62、写门+工具门 PERMIT 两行、v57 幂等表
- 记录：`docs/planning/P0-7-E2E-2-执行记录-2026-11-25.md`

### 2.4 证据包
`docs/PHASE2-P0-7-真机验收证据-2026-11-25.md`（manifest 原文/加载记录/审计行/决策行/实时 JSON/复核命令）

## 3. 已知风险与遗留（不阻塞 P0，进入 P1 前处置）

| 项 | 说明 | 处置 |
|---|---|---|
| Gateway token 过期 | 节点 `erp-mcp.jwt` 2026-11-25T15:40Z 到期；过期后 PEP 将 401（fail-closed） | 需决定：换新短令牌 / 服务身份 / 先停用 MCP 注册 |
| 审计身份 | 节点 gateway token=admin JWT → audit actor=human `00002018` | 建议 runtime 身份（P1 安全卡） |
| token/config 暴露 | Agent 曾读取 nodes `config.env`/jwt，明文进入 task events | Human 决定暂不轮换；token 已过期/将过期；task-82 做移出可读目录 |
| `tool_invocations` 表 | 全仓无写入方（0 行） | 需要该指标时另立接线卡 |
| B2 可见性 | toolAllow 映射生效，但基础工具全可见（MCP 之外未收窄） | 属预期最小权限范围，如需更严格另立 |
| mock 断言 | 后端已切 real，E2E-1 mock 断言 NOT RUN（以真实只读替代） | 记录在案 |
| Caddy bind-mount | 编辑 Caddyfile 后 `reload` 无效（inode 变化），需 **restart** | 已修复 `/approvals` 路由并写入仓库；runbook 记录 |

## 4. 生产当前状态（2026-11-25）

```
governance: running, RestartCount=0, healthz 200
ERP: real / oracle-db / topprod / LCCS / SecretRef
migrations: v53..v57
policy: id=1 (tenant-a, AEMF-21120001 write allow)；NULL 全租户行已删
Caddy: /approvals 已路由（401 未认证 → 正确）
节点: node-pkg-20261125d, capability ontology.artifact.v1, gateway token source=file
```

## 5. 下一阶段建议（P1）
1. **Token/身份**：短期令牌或服务身份（解决 gateway token 过期与 audit actor）
2. **RAGFlow / ContextForge PoC**（Human 已指定）
3. Tool/Knowledge/Context 治理扩展（MKT 归属已确认）
4. 节点包构建流水线（避免手工 PowerShell 打包）
5. 观测/指标接线（tool_invocations、runtime 身份审计）
