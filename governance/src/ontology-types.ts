/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology Compiler/Validator 共享类型（无运行时依赖，避免循环 import）。
 *
 * 契约：docs/contracts/phase2-ontology-contract.md §5（compiled JSON）/§6（digest）/§9（依赖）
 */

export interface OntologyToolDependency {
  toolRef: string;
  assetId: string;
  versionId: string;
  tenantId?: string;
  description?: string;
}

export interface OntologyOntologyDependency {
  assetId: string;
  versionId: string;
  tenantId?: string;
  /** 声明/快照：该被导入 Ontology 自身导入的 assetId 集合（用于环检测）。 */
  imports?: string[];
  description?: string;
}

export interface OntologyDependencySnapshot {
  tenantId?: string;
  tools?: OntologyToolDependency[];
  ontologies?: OntologyOntologyDependency[];
}

export interface OntologyDependencyClosure {
  toolVersionIds: string[];
  ontologyVersionIds: string[];
}

/**
 * 规范化 compiled JSON（交付物本体，不含 compilerVersion/digest，保证
 * `sha256(canonicalJson(compiled)) === compiledDigest` 且升级编译器不改内容摘要）。
 */
export interface OntologyCompiledDocument {
  apiVersion: string;
  kind: string;
  schemaVersion: string;
  metadata: Record<string, unknown>;
  domain: Record<string, unknown>;
  objects: Array<Record<string, unknown>>;
  relations: Array<Record<string, unknown>>;
  actions: Array<Record<string, unknown>>;
  rules: Array<Record<string, unknown>>;
  counts: {
    objects: number;
    properties: number;
    relations: number;
    actions: number;
    rules: number;
  };
  /** Action.toolRef 的逻辑名（排序去重）；仅为绑定声明，不是授权。 */
  toolRefs: string[];
}

export interface OntologyCompileOptions {
  /** 默认 ontology-compiler/0.1.0；不参与 compiledDigest。 */
  compilerVersion?: string;
  /** 调用方权威租户（用于跨租户依赖判定）；不参与 compiledDigest。 */
  tenantId?: string;
  /** 根 Ontology 资产 id（用于环检测）；默认 `ontology.<metadata.name>`。 */
  assetId?: string;
  /** L3 依赖快照（AssetVersion deps / API 输入）；不参与 compiledDigest。 */
  dependencySnapshot?: OntologyDependencySnapshot;
  /** M1 ToolRef 白名单；默认 ONTOLOGY_M1_TOOL_REF_ALLOWLIST。 */
  toolRefAllowlist?: readonly string[];
  sourceBytesLimit?: number;
  compiledBytesLimit?: number;
  maxObjects?: number;
  maxRules?: number;
  /** 直接提供 document（测试/内部）时的 sourceDigest；默认 null。 */
  sourceDigest?: string | null;
}

export interface OntologyCounts {
  objects: number;
  properties: number;
  relations: number;
  actions: number;
  rules: number;
}
