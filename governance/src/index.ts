/**
 * 治理面控制 API（技术方案 §1.2）
 * 技术栈：Fastify + PostgreSQL + Casbin
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { basename } from 'node:path';
import { Pool } from 'pg';
import { registerAssets } from './assets.js';
import { registerSemantics } from './semantics.js';
import { registerPresets } from './presets.js';
import { registerInstances } from './instances.js';
import { registerLedger } from './ledger.js';
import { registerPolicy } from './policy.js';
import { registerAuth } from './auth.js';
import { registerSkills } from './skills.js';
import { registerEval } from './eval.js';
import { registerDashboard } from './dashboard.js';
import { registerAudit } from './audit.js';
import { registerFlywheel } from './flywheel.js';
import { registerSpaces } from './spaces.js';
import { registerTasks } from './tasks.js';
import { registerKnowledge } from './knowledge.js';
import { registerUsage } from './usage.js';
import { registerUsers } from './users.js';
import { registerConnectors } from './connectors.js';
import { registerApprovals } from './approvals.js';
import { registerGateway } from './gateway.js';
import { registerV1 } from './v1.js';
import { registerRoleDefinitions } from './role-definitions.js';
import { registerAssetProduction } from './asset-production.js';
import { registerAssetIdentityRoutes } from './assets/routes.js';
import { registerToolConnectorRoutes } from './tools/routes.js';
// EAAGP-PHASE2-P0 / task-68：ERP MCP server 传输（JSON-RPC POST；懒构造，不因 ERP 配置阻断治理面启动）。
import { registerErpMcpRoutes } from './integrations/erp-mcp-http.js';
// P1-16：QMS MCP server 传输（工具门 + tool_invocations + runtime_audit_event；懒构造）。
import { registerQmsMcpRoutes } from './integrations/qms-mcp-http.js';
import { registerOntologyGovernanceRoutes } from './ontologies/routes.js';
import { registerSchemaGovernanceRoutes } from './schemas/routes.js';
import { registerVariantGovernanceRoutes } from './variants/routes.js';
import { registerDependencyGovernanceRoutes } from './dependencies/routes.js';
import { registerCandidateGovernanceRoutes } from './candidates/routes.js';
// P1-12：节点任务卡协议（报告回传 + 报告索引查询；认证/存储/审计见 node-tasks/）。
import { registerNodeTaskRoutes } from './node-tasks/index.js';
import { registerDomainStudios } from './domain-studios.js';
import { registerContextStudio } from './context-studio.js';
import { registerConnectorStudio } from './connector-studio.js';
import { registerSchemaStudio } from './schema-studio.js';
import { registerOntologyStudio } from './ontology-studio.js';
import { registerToolStudio } from './tool-studio.js';
import { registerSkillStudio } from './skill-studio.js';
import { registerKnowledgeStudio } from './knowledge-studio.js';
import { registerFleetV1 } from './fleet-v1.js';
import { registerTaskRunArtifactRoutes } from './task-run-artifact.js';
import { registerEventsV1 } from './events-v1.js';
import { registerFltToolEvents } from './flt-tool-events.js';
import { registerFltDshResources } from './flt-dsh-resource.js';
import { registerLeaseV1 } from './lease-v1.js';
import { registerEvalLevels } from './eval-levels.js';
import { registerSamplesV1 } from './samples-v1.js';
import { registerSecResourceRevocation } from './sec-resource-revocation.js';
import { registerSecApprovals } from './sec-approvals.js';
import { approvalContextFromRequest } from './sec-approvals.js';
import { registerListingApi } from './market/listing-api.js';
import { SecListingReviewClient } from './market/listing-sec-client.js';
import { registerGrantApi } from './market/grant-api.js';
// task-94（P1-6 收口）：Application / Subscription 路由与 Grant 在同一装配函数内显式注册，
// 不再由 `registerGrantApi` 末尾链式挂载（生产装配 = 测试装配，见 P0-4b 防假阳性约定）。
import { registerApplicationApi } from './market/application-api.js';
import { registerSubscriptionApi } from './market/subscription-api.js';
import { registerDeliverySessions } from './delivery/session-api.js';
import { registerSessionArtifactContent } from './delivery/session-artifact-content.js';
import { registerSessionObservability } from './delivery/session-observability.js';
import { registerTaskRunReview } from './task-run-review.js';
import { registerTaskRunOfflineSweep } from './task-run-offline-sweep.js';
import { registerLeaseSweep } from './lease-sweep.js';
import { registerAutomationDispatch } from './automation/dispatch.js';
import { registerOntologyDelivery } from './ontology-delivery.js';
import { startOutboxRelay } from './outbox.js';
import { createAssetReleaseNotificationDelivery, startOutboxDelivery } from './outbox-delivery.js';
import { publish } from './nats.js';
import { tlsServerOptions } from './tls.js';
import { assertProductionConfig } from './production-config.js';
// D1-3-OBS：启动期校验相关性门配置，非法值输出 WARN（只告警、不阻断启动、不改变默认关闭）。
import { resolveKnowledgeRelevancePolicy, warnInvalidKnowledgeRelevanceConfig } from './knowledge/relevance-gate.js';
// G1-B：全局身份门（含端点受众注册表选择）已抽到独立模块，生产装配与生产级测试共用同一实现。
import { registerGlobalRuntimeIdentityGate } from './global-runtime-auth.js';
import { assertEndpointAudienceRegistry } from './runtime-identity/index.js';
import { assertRouteSecurityRegistry, registerRoutePep } from './pep.js';
import { registerLegacyWriteGuard } from './legacy-write-guard.js';
import { registerConsoleRoleGate } from './console-role-gate.js';
import {
  createImAdapterRegistry,
  createImOutboxDeliveries,
  isImOutboxNotifierEnabled,
  registerImRoutes,
  resolveAndAssertImConfig,
} from './im/index.js';
import { registerEmbedRoutes } from './embed/index.js';
import { registerPadRoutes } from './pad/index.js';
import { registerDagControlPlaneRoutes } from './dag-control-plane.js';

/**
 * 构建治理面 Fastify 应用（生产入口与测试共用）。
 *
 * P0-4b：把应用装配从模块顶层副作用中拆出来，生产 `main` 仍按原顺序启动；
 * 测试可传入真实/桩 pool 与已创建的 Fastify 实例，断言**生产装配**里的路由
 * （而不是测试自建的最小 app 注册），防止"只在测试里注册"的假阳性。
 *
 * G1-B：全局 onRequest 身份门由 `registerGlobalRuntimeIdentityGate` 装配（受众按端点注册表
 * 选择）；所有模块注册完成后执行 `assertEndpointAudienceRegistry(app)`，注册表与真实路由
 * 声明不一致（缺失/多余/受众不同）即启动失败。
 */
export function buildGovernanceApp(pool: Pool, providedApp?: FastifyInstance): FastifyInstance {
  assertProductionConfig();
  // D1-3-OBS：配置笔误（非法 MIN_SCORE/ENABLED）不得静默；启动即输出结构化 WARN。
  warnInvalidKnowledgeRelevanceConfig(
    resolveKnowledgeRelevancePolicy({ env: process.env, tenantId: '' }),
    { surface: 'startup' },
  );
  // TC-GW-03：requestId 改用 crypto.randomUUID()（替换 Fastify 默认的进程内自增 req-N，进程重启后不再重复）。
  // 不设 requestIdHeader（Fastify 5 默认 false）：不从请求头透传 requestId。
  const app: FastifyInstance = providedApp ?? Fastify({ logger: true, https: tlsServerOptions() as any, genReqId: () => randomUUID() });

  // 健康检查
  app.get('/healthz', async () => ({ status: 'ok', ts: Date.now() }));

  // G1-B：全局身份门（公开路径 / AUTH_DISABLED / mTLS / 纯 Bearer RIT 端点受众 / human token）。
  // Fastify hook 只对之后注册的路由生效，因此必须在模块挂载之前。
  registerGlobalRuntimeIdentityGate(app, pool);

  // 模块挂载
  // EAAGP-003 S2：路由级 PEP（registry → PDP Principal/Decision）。启动门禁先校验 registry，
  // 再注册全局 preHandler；Fastify 的 hook 只对之后注册的路由生效，因此必须在模块挂载之前。
  assertRouteSecurityRegistry();
  registerRoutePep(app, pool);
  // EAAGP-003 S7：旧写口登记与可切换停用（默认 warn：只登记，不改变响应；LEGACY_WRITE_GUARD_MODE=enforce
  // 才按域返回 410/404）。必须在模块挂载前注册，Fastify hook 只对之后的路由生效。
  registerLegacyWriteGuard(app);
  // PR-B Phase 1（OQ-02=A / B-07）：console 治理路由服务端角色门禁（默认 CONSOLE_ROLE_GATE_ENABLED=false
  // 保持存量 CI 兼容；目标环境/试点启用 true 为强制退出门禁；不误伤 mTLS/RIT/自动化/pad/embed/im）。
  registerConsoleRoleGate(app, pool);
  registerAssets(app, pool);       // M1-1 资产 CRUD
  registerSemantics(app, pool);    // M1-2 语义注册表
  registerPresets(app, pool);      // M1-3 岗位档案
  registerInstances(app, pool);    // M2-1 实例注册/心跳
  registerLedger(app, pool);       // M2-2 运行台账
  registerPolicy(app, pool);       // M3-2 RBAC/ABAC 授权
  registerAuth(app, pool);         // M3-1 企业微信 SSO
  registerSkills(app, pool);       // M1-5 中心技能库
  registerEval(app, pool);         // M4-1/2/3 评估 + 门禁
  registerDashboard(app, pool);    // M2-3 运行看板聚合
  registerAudit(app, pool);        // M3-4 审计导出
  registerFlywheel(app, pool);     // M5-1 Skill 沉淀流水线
  registerSpaces(app, pool);       // M2-5 团队空间
  registerTasks(app, pool);        // M2-4 任务生命周期
  registerKnowledge(app, pool);    // 知识库
  registerUsage(app, pool);        // 模型用量/成本
  registerUsers(app, pool);        // 用户/组织
  registerConnectors(app, pool);   // MCP 连接器
  registerApprovals(app, pool);    // 移动审批
  registerGateway(app, pool);      // 数据网关（脱敏/限流）
  registerV1(app, pool);           // v3.1 五层资产模型（/api/v1）
  registerRoleDefinitions(app, pool); // EAAGP-002 B：RoleDefinition definitionJson/revision/If-Match/409/审计（非闭包）
  registerAssetProduction(app, pool); // v3.1 草稿、依赖、评估与 Variant 生产契约
  // EAAGP-PHASE2-P0 / P0-4b：Ontology 冻结/评估/类型快照/ontology 绑定与构建/Manifest ONTOLOGY/loadReport
  // 的 additive 路由（P0-4 已实现，本卡补齐生产注册；必须与测试使用同一装配）。
  registerOntologyDelivery(app, pool);
  registerAssetIdentityRoutes(app, pool); // EAAGP-001 S1：/api/v1/assets* 扩展 + asset-shares + asset-audit-events
  registerToolConnectorRoutes(app, pool); // EAAGP-001 S3：Tool 绑定/评估 + Connector 秘密引用/发现/建议/健康
  // EAAGP-PHASE2-P0 / task-68：ERP MCP server（POST /api/v1/integrations/erp/mcp）。
  // 工具调用在 handler 内做工具级 PDP + `authorization_decisions` 落库；写工具再走 Adapter 写门（PDP+审批+幂等+审计）。
  // runtime 懒构造：生产默认 mock 被 `ERP_MOCK_FORBIDDEN_IN_PRODUCTION` 拦截时只影响 MCP 调用，不影响治理面启动。
  registerErpMcpRoutes(app, pool);
  registerQmsMcpRoutes(app, pool);
  registerOntologyGovernanceRoutes(app, pool); // EAAGP-001 S5：本体精确版本、import 闭包、映射评审与候选
  registerSchemaGovernanceRoutes(app, pool); // EAAGP-001 S4：Schema 精确版本、方向性验证、字段术语绑定
  registerVariantGovernanceRoutes(app, pool); // EAAGP-001 S6：Variant 详情/编辑/diff/rebase（创建与物化沿用既有入口）
  registerDependencyGovernanceRoutes(app, pool); // EAAGP-001 S7：依赖图／闭包／环检测／只读影响分析
  registerCandidateGovernanceRoutes(app, pool); // EAAGP-001 S8：Candidate 脱敏/通用化/评审/回归/Handoff
  registerDomainStudios(app, pool);  // v3.1 Tool/Skill/Ontology/Knowledge/Modeling 专项工作区
  registerContextStudio(app, pool);  // v3.1 ContextProvider 组合、权限与注入预览
  registerConnectorStudio(app, pool); // v3.1 Connector Studio: metadata sync, health, change proposals
  registerSchemaStudio(app, pool);    // v3.1 Schema Studio: import, mapping, validation
  registerOntologyStudio(app, pool);  // v3.1 Ontology Studio: object types, relations, term mappings
  registerToolStudio(app, pool);      // v3.1 Tool Studio: bindings, fixtures, runtime contract
  registerSkillStudio(app, pool);     // v3.1 Skill Studio: triggers, regression, mutex, AI
  registerKnowledgeStudio(app, pool); // v3.1 Knowledge Studio: documents, parser, ACL, search
  registerFleetV1(app, pool);      // v3.1 Node/实例/任务（/api/v1）
  registerTaskRunArtifactRoutes(app, pool); // U-11：run.task.read 产物元数据 + 来源撤权→Candidate Blocked
  registerEventsV1(app, pool);     // v3.1 统一运行证据（/api/v1）
  registerFltToolEvents(app, pool); // TC-FLT-01 工具事件实时上报（/api/v1）
  registerFltDshResources(app, pool); // FLT S1b DSHResource/attestation 存储与资源门禁（/api/v1）
  registerLeaseV1(app, pool);      // v3.1 离线授权租约（/api/v1）
  registerEvalLevels(app, pool);   // v3.1 L0/L2 评估聚合（/api/v1）
  registerSamplesV1(app, pool);    // v3.1 回归样本沉淀（/api/v1）
  registerSecResourceRevocation(app, pool); // TC-SEC-02 资源吊销双人复核/R-05 202
  registerSecApprovals(app, pool); // TC-P1-IMPL-SEC-01 SEC 审批接口（创建/查询/nonce/决策/撤回/过期 sweep）
  // TC-P1-IMPL-MKT-01：Listing/Revision API（S1，真实 SEC 接线）+ UsageGrant API（S2）。
  registerListingApi(app, pool, {
    reviewClientForRequest: (req) => new SecListingReviewClient(pool, approvalContextFromRequest(req, pool)),
  });
  registerGrantApi(app, pool);
  // P1-6 / task-94：Application（申请→审批→Grant 闭环）与 Subscription（持续使用关系）显式两行装配。
  // 权限动作沿用已登记的 mkt.grant.request/read/manage（决议见 impl-notes §4 D-2），
  // 路由 security 元数据登记在 route-security.ts，PEP 默认 shadow 记录。
  registerApplicationApi(app, pool);
  registerSubscriptionApi(app, pool);
  // T4-DELIV S3.2/S3.3：E-01 创建会话 / E-02 取 Manifest / E-03 Ready 回传（market_session* 持久化）。
  registerDeliverySessions(app, pool);
  // E3-7 P0 #3：ARTIFACT 条目内容下载（节点身份 + 会话绑定资源 + 会话未终止）。
  registerSessionArtifactContent(app, pool);
  // OBS-3（task-22）：租户级会话可观测性只读接口（人类只读 `mkt.session.read`，零写操作）。
  registerSessionObservability(app, pool);
  registerTaskRunReview(app, pool);    // TC-RUN-03 结果投递闸门 + ReviewHold（H-13 一期）
  registerTaskRunOfflineSweep(app, pool); // TC-P1-CLOSE-RUN-01 OQ-52 离线 Lease 到期收口 sweep（TERMINATED_UNCERTAIN）
  registerLeaseSweep(app, pool); // EAAGP-C2-LEASE C2-5(task-16) SessionLease 过期清扫（EXPIRED + generation+1，禁止误判成功）
  registerAutomationDispatch(app, pool); // TC-AUTO-01 派发表硬规则/TTL/重试分类/死信
  registerNodeTaskRoutes(app, pool); // P1-12：节点任务卡报告回传（x-node-task-token 自校验）+ 报告索引查询
  // PR-B Phase 1：默认 OFF（Kill-Switch），零公网回调，独立安全边界
  registerImRoutes(app, pool);
  registerEmbedRoutes(app, pool);
  registerPadRoutes(app, pool);
  // PR-A Phase 2：控制面 DAG 触发 / 确定性定时调度 / Kill-Switch / 只读可观测（默认 OFF，0 DB Migration）
  registerDagControlPlaneRoutes(app, pool);

  // G1-B 启动门禁：注册表 ↔ 实际路由声明必须逐条一致（缺失/多余/受众不一致 → 启动失败）。
  // 必须在全部模块注册之后执行：Fastify 的 hasRoute 与 declareEndpointAudience 的声明都在此时就绪。
  assertEndpointAudienceRegistry(app);
  return app;
}

/**
 * 生产入口判定。
 *
 * 生产有两条启动路径：
 *   1. `node dist/index.js`（npm start）：argv[1] 就是本模块，URL 相等成立；
 *   2. 容器 CMD `node scripts/migrate-and-start.mjs`： migrate 后由该脚本 `await import('../dist/index.js')`，
 *      此时 argv[1] 仍是 `.../scripts/migrate-and-start.mjs`，URL 相等恒不成立。
 *      P0-4b 只保留 URL 判定，导致主进程（Pool/listen/outbox）不启动、容器 exit 0、生产重启循环。
 *      该脚本是容器唯一入口，因此按 basename 识别为生产启动。
 *
 * 测试 `import('../src/index.ts')` 时 argv[1] 是测试文件/测试运行器，两条判定都不成立，
 * 因此不会创建连接池、不会监听端口（既有测试依赖该行为）。
 *
 * 方案选择：用 basename 而非 `EAAGP_START_AS_MAIN=1` 环境变量。硬约束只允许改本文件与测试，
 * 环境变量方案必须同步改 `scripts/migrate-and-start.mjs`；basename 判定不新增启动开关，
 * 也不会出现"环境变量漏设 → 生产静默不启动"的新失败模式。
 */
export function isEntryPoint(entry: string | undefined = process.argv[1]): boolean {
  if (!entry) return false;
  try {
    if (pathToFileURL(entry).href === import.meta.url) return true;
  } catch {
    // 非法路径不提前返回：仍按 basename 兜底，保持原有"不抛错"语义。
  }
  // 归一化分隔符，使 Windows 开发机（C:\...\scripts\migrate-and-start.mjs）与 Linux 容器（/app/scripts/...）判定一致。
  return basename(entry.replace(/\\/g, '/')) === 'migrate-and-start.mjs';
}

// 生产入口：模块被测试 import 时不创建连接池、不监听端口。
if (isEntryPoint()) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const app = buildGovernanceApp(pool);

  // Outbox Relay：轮询待发布事件 → NATS（保证写操作与消息一致性）
  startOutboxRelay(pool);

  // GAPA-R3-01.DELIVER：通知投递进程只读 Outbox，按消费者回执幂等投递；失败不回执、下轮重试。
  // 默认关闭：现有 relay 已经向 NATS 发布同一批事件，避免同一通知被发两次。部署需要独立通知通道时
  // 显式设置 OUTBOX_DELIVERY_ENABLED=true。停止本进程不会丢失已提交事实，也不会丢弃 Outbox 行。
  if (process.env.OUTBOX_DELIVERY_ENABLED === 'true') {
    startOutboxDelivery(pool, [createAssetReleaseNotificationDelivery(async (event, deliveryKey) => {
      await publish('asset.release.notifications.v1', {
        eventId: event.id,
        deliveryKey,
        eventType: event.event_type,
        aggregateType: event.aggregate_type,
        aggregateId: event.aggregate_id,
        occurredAt: event.available_at,
        payload: event.payload,
      });
    })]);
  }

  // PR-B Phase 1（B-05）：IM Outbox 通知消费者与 OUTBOX_DELIVERY_ENABLED 完全解耦；
  // 仅当 IM_ADAPTER_ENABLED=true && IM_OUTBOX_NOTIFIER_ENABLED=true 时启动，默认 OFF。
  if (isImOutboxNotifierEnabled()) {
    const imConfig = resolveAndAssertImConfig();
    const imRegistry = createImAdapterRegistry({
      enabledProviders: imConfig.enabledProviders,
      internalBaseUrl: imConfig.internalBaseUrl,
      timeoutMs: imConfig.timeoutMs,
      maxRetries: imConfig.maxRetries,
    });
    const imDeliveries = createImOutboxDeliveries(pool, {
      config: imConfig,
      registry: imRegistry,
    });
    if (imDeliveries.length > 0) {
      startOutboxDelivery(pool, imDeliveries);
    }
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen({ port, host: '0.0.0.0' }).then(() => {
    app.log.info(`governance listening on :${port}`);
  });
}
