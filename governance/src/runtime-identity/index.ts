/**
 * P1-7 Runtime Identity（RIT）模块入口。
 *
 *   claims.ts      claims 契约与纯函数校验（禁止字段、TTL、scope、受众）
 *   errors.ts      域内错误码（不进入 TARGET_ERROR_CODES）
 *   keys.ts        Ed25519 密钥装载 / 用途隔离 / kid 轮换 / JWKS
 *   token.ts       签发与验签（compact JWS + 用途域前缀）
 *   revocation.ts  jti 黑名单 + node.revocation_epoch 双撤销
 *   audit.ts       运行侧审计六字段 + runtime_audit_event
 *   authority.ts   签发 + 完整认证（验签 → claims → 节点/epoch → jti → 会话绑定 → scope）
 *   pep.ts         运行侧 PEP 接入（shadow/enforce + legacy JWT 策略）
 *   audience-registry.ts  G1-B 端点 → 受众注册表（全局门选唯一受众 + 启动期漂移断言）
 *   audit-input.ts SEC C3/L4 受众拒绝审计的输入边界（resource 只存模板 / requestUrl 截断 / query 脱敏 / requestId tag）
 *   audit-throttle.ts G1-OL O-5 未路由拒绝审计的行数窗口限速（不改变拒绝语义）
 *   routes.ts      POST token / GET keys / POST revoke
 *
 * 契约：docs/contracts/phase2-p1-runtime-identity-audit.md；ADR-0018 / ADR-0021（G1-B）。
 */
export * from './claims.js';
export * from './errors.js';
export * from './keys.js';
export * from './token.js';
export * from './revocation.js';
export * from './audit.js';
export * from './authority.js';
export * from './pep.js';
export * from './audience-registry.js';
export * from './audit-input.js';
export * from './audit-throttle.js';
export * from './routes.js';
