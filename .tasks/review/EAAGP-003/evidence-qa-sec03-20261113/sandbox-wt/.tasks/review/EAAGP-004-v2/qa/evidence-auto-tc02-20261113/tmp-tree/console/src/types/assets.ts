export type AssetType =
  | 'MCP'
  | 'Skill'
  | 'Schema'
  | 'Ontology'
  | 'SourceModel'
  | 'Mapping'
  | 'Knowledge'
  | 'Context'
  | 'Prompt'
  | 'Role'
  | 'Artifact'
  | 'Release'

export type AssetStatus = 'healthy' | 'warning' | 'draft' | 'deprecated'

export interface AssetItem {
  id: string
  name: string
  key: string
  type: AssetType
  version: string
  owner: string
  status: AssetStatus
  dependencies: number
  downstream: number
  updatedAt: string
  description: string
  classification: string
}

export interface SchemaField {
  path: string
  name: string
  type: string
  required: boolean
  term?: string
  description: string
  change?: 'added' | 'changed' | 'removed' | 'none'
}

export interface SchemaItem {
  id: string
  name: string
  key: string
  version: string
  previousVersion: string
  format: string
  dialect: string
  owner: string
  status: 'valid' | 'warning' | 'unchecked'
  fields: SchemaField[]
  source: string
}

export interface OntologyTerm {
  id: string
  uri: string
  label: string
  kind: 'Class' | 'Property' | 'Unit' | 'Individual'
  definition: string
  synonyms: string[]
  status: 'active' | 'deprecated'
  mappings: number
}

export interface MappingItem {
  id: string
  source: string
  target: string
  relation: string
  confidence: number
  status: 'pending' | 'confirmed' | 'candidate'
  evidence: string
}

export interface GraphNode {
  id: string
  label: string
  type: AssetType
  version: string
  owner: string
  status: AssetStatus
  x: number
  y: number
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  relation: string
  required: boolean
  sourcePath: string
  reviewStatus: 'confirmed' | 'pending'
}

export type WorkspaceView = 'catalog' | 'schema' | 'ontology' | 'dependencies' | 'impact'
