/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）+ task-68：ERP MCP Adapter 模块出口。
 *
 * task-67 提供库面（`createErpAdapter` / `listTools` / `callTool`）与齐套 Skill；
 * task-68 增加 MCP 传输（HTTP / stdio）、工具级 PDP 授权与 `authorization_decisions` 落库：
 *   const runtime = createErpMcpRuntime({ db: pool });        // 生产 HTTP/stdio 共用
 *   const compiled = compileErpKittingOntology();             // Ontology 资产（READY）
 *   await runErpKittingSkill({ adapter: runtime.adapter, ontology: compiled.compiled }, { workOrderNo, actor });
 *
 * 生产注册：`governance/src/index.ts` 的 `buildGovernanceApp()` 调用 `registerErpMcpRoutes(app, pool)`。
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
// task-68：MCP 传输 + PDP Decision 落库。
export * from './erp-decisions.js';
export * from './erp-mcp-server.js';
export * from './erp-mcp-http.js';
export * from './erp-mcp-stdio.js';
// task-76：Oracle 直连后端（ERP_BACKEND=oracle-db）。
export * from './erp-db-config.js';
export * from './erp-db-sql.js';
export * from './erp-db-oracle.js';
export * from './erp-db-source.js';
export * from './erp-db-kitting.js';
// task-83：SSH 程序写（ERP_WRITE_BACKEND=ssh-program，默认）。
export * from './erp-ssh-config.js';
export * from './erp-ssh-program.js';
export * from './erp-ssh-write.js';
