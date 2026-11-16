// DELIV 交付域（SessionManifest / SessionLease / ReadyEvidence）。
// 当前切片只导出版本化纯函数层；E-01～E-06 路由与持久化留给后续切片，
// 依赖 S2 UsageGrant 与 S1b DSHResource 存储（见 .tasks/review/EAAGP-004-v2/deliv/impl-review-2026-11-16.md）。
export * from './schema.js';
export * from './session-manifest.js';
export * from './session-lease.js';
export * from './ready-evidence.js';
