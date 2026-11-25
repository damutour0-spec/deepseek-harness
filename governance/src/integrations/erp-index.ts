/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP MCP Adapter 模块出口。
 *
 * 本模块不注册 Fastify 路由 / 不修改 `index.ts`/`v1.ts`（P0-7 授权边界）；
 * 由接入方（Tool Gateway / MCP 网关 / Agent 运行时 / 测试）显式调用：
 *   const adapter = createErpAdapter();                  // 默认 mock
 *   const compiled = compileErpKittingOntology();        // Ontology 资产（READY）
 *   await runErpKittingSkill({ adapter, ontology: compiled.compiled }, { workOrderNo, actor });
 */
export * from './erp-types.js';
export * from './erp-errors.js';
export * from './erp-config.js';
export * from './erp-secret.js';
export * from './erp-mapping.js';
export * from './erp-fixtures.js';
export * from './erp-transport.js';
export * from './erp-client.js';
export * from './erp-kitting.js';
export * from './erp-audit.js';
export * from './erp-write.js';
export * from './erp-adapter.js';
export * from './erp-asset.js';
export * from './erp-skill.js';
