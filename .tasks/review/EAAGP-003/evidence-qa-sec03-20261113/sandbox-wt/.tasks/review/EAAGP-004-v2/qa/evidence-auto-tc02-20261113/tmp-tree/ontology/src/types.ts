/**
 * 本体领域模型类型（DSL → TS）
 * 对应 ontology.yaml 的元模型，是校验器 / 引擎 / 网关共享的唯一事实源。
 * 骨架：类型已齐备，实现点以 TODO(impl) 标注。
 */

export type PropertyType = 'string' | 'number' | 'boolean' | 'date' | 'datetime' | 'object[]';

export interface Property {
  name: string;
  type: PropertyType;
  description?: string;
  enum?: string[];
  maxLength?: number;
  masking?: string; // 脱敏声明，如 'phone' | 'email'（规则 V-037）
}

export interface Link {
  name: string;
  to: string;
  cardinality: 'one-to-one' | 'one-to-many' | 'many-to-one';
  label?: string;
}

/** 字段映射：canonical 属性 ↔ 各源系统字段（跨系统语义归一化，术语层） */
export interface FieldSource {
  system: string;      // 源系统（ERP / MES / CRM …）
  field: string;       // 源系统字段名（如 orders.order_no）
  primary?: boolean;   // 主源标志：多源值冲突时以此为准（值归一化裁决）
}

export interface FieldMapping {
  property: string;    // canonical 属性名
  sources: FieldSource[];
}

export interface ObjectType {
  name: string;
  description?: string;
  source: string; // canonical 物化视图（由物化管线按 fieldMappings 归一化生成）
  identity: string; // 全局稳定键（来自实体解析/MDM，禁止单系统内部键）
  properties: Property[];
  links: Link[];
  fieldMappings?: FieldMapping[]; // 规则 V-060/V-061：孤儿属性、多源无主源检查
  permission: { read: string }; // 对象级读权限点
}

export interface Param {
  name: string;
  type: PropertyType;
  required: boolean;
  maxLength?: number;
}

export interface FunctionType {
  name: string; // domain_query
  description?: string;
  params: Param[];
  returns: Array<string | { name: string; type: string }>;
  permission: string;
  maxRows: number; // 规则 V-032：必须 >0
  impl: { kind: 'sql' | 'api' | 'graphql'; sql?: string; api?: ApiSpec };
}

export interface ApiSpec {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  url: string; // 支持 {{VAR}} 占位符，经数据网关转发
  body?: Record<string, unknown>;
}

/** 写操作执行模式：变更请求式（推荐） / 受管接口式 / 只读建议 */
export type ActionExecutionMode = 'change-request' | 'managed-api' | 'recommend-only';

export interface ActionRouting {
  targetSystem: string; // 由哪个系统执行（system of record）
  queue: string;        // 人工处理队列 / 审批流
  handler?: string;     // 源系统自身流程（业务规则/事务在系统内）
}

export interface ActionType {
  name: string; // verb_noun
  description?: string;
  target: string; // 对象类型名
  params: Param[];
  permission: string; // 权限语义：能"发起"该变更请求（执行权限由源系统保证）
  approval: { required: boolean; level: 'L1' | 'L2' | 'L3'; policyRef?: string };
  validations: string[]; // 发起前业务校验
  idempotency?: string; // 幂等键表达式（防重复发起）
  execution: {
    mode: ActionExecutionMode;
    routing?: ActionRouting; // mode=change-request 必填
    api?: ApiSpec;           // mode=managed-api 必填（源系统业务服务，非裸表）
  };
  compensation: { onRejected?: string; steps: Array<{ action?: string; api?: ApiSpec }> };
  audit: { recordBeforeAfter: boolean };
}

export interface Role {
  name: string;
  permissions: string[];
}

export interface OntologyModel {
  meta: { name: string; domain: string; version: string; compatibility: 'additive-only' };
  roles: Role[];
  objectTypes: ObjectType[];
  functions: FunctionType[];
  actions: ActionType[];
}

/** 派生工具名（与 dsh-mcp-client 命名空间规则对齐，规则 V-015/V-050） */
export function toolName(kind: 'query' | 'action', name: string): string {
  return `mcp__ontology__${kind}_${name}`;
}
