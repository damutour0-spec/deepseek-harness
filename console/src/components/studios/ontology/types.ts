export interface OntologyProperty {
  id: string;
  name: string;
  dataType: string;
  description?: string;
  isRequired: boolean;
  constraints?: Record<string, unknown>;
}

export interface OntologyRelation {
  id: string;
  name: string;
  targetTypeId: string;
  relationType: string;
  cardinality: string;
  description?: string;
  isRequired: boolean;
}

export interface ObjectType {
  id: string;
  draftId: string;
  name: string;
  uri: string;
  description?: string;
  parentTypeId?: string;
  source?: string;
  identity?: string;
  properties: OntologyProperty[];
  relations: OntologyRelation[];
  links?: Array<{ targetTypeId: string; relationName: string }>;
  permission?: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
}

export interface TermMapping {
  id: string;
  draftId: string;
  sourceField: string;
  targetTerm: string;
  sourceSchemaId?: string;
  relationType?: string;
  confidence: number | null;
  evidence?: string;
  reviewStatus: 'pending' | 'confirmed' | 'rejected';
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface GraphNode {
  id: string;
  name: string;
  uri: string;
  propertyCount: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  name: string;
  relationType: string;
  cardinality: string;
}

export interface RelationGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface OntologyStatistics {
  draftId: string;
  objectTypes: number;
  properties: number;
  relations: number;
  links: number;
  termMappings: {
    total: number;
    byStatus: { pending: number; confirmed: number; rejected: number };
  };
  validations: {
    passed?: { id: string; status: string; createdAt: string };
    failed?: { id: string; status: string; createdAt: string };
  };
  maxInheritanceDepth: number;
  hasInheritanceCycles: boolean;
  computedAt: string;
}

export interface ValidationResult {
  id: string;
  draftId: string;
  draftRevision: number;
  studioKind: string;
  contentDigest: string;
  validatorVersion: string;
  status: 'passed' | 'failed';
  checks: Array<{ key: string; passed: boolean; message: string; warning?: boolean }>;
  createdBy: string | null;
  createdAt: string;
}

export interface AIMatchSuggestion {
  sourceField: string;
  suggestedTerm: string;
  confidence: number;
  reason: string;
}

export interface AIMatchResult {
  aiTaskId: string;
  suggestions: AIMatchSuggestion[];
  total: number;
}
