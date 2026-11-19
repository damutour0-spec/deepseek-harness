import { get, post, put, del } from '@/api';
import type {
  ObjectType,
  OntologyProperty,
  OntologyRelation,
  TermMapping,
  RelationGraph,
  OntologyStatistics,
  ValidationResult,
  AIMatchResult,
} from './types';

const base = (draftId: string) => `/api/v1/ontology-studio/drafts/${encodeURIComponent(draftId)}`;

export const ontologyApi = {
  getObjectTypes: (draftId: string) =>
    get<{ items: ObjectType[]; total: number }>(`${base(draftId)}/object-types`),

  createObjectType: (draftId: string, data: { name: string; uri: string; source: string; description?: string; parentTypeId?: string }) =>
    post<{ objectType: ObjectType; draft: { revision: number } }>(`${base(draftId)}/object-types`, data),

  updateObjectType: (draftId: string, objectTypeId: string, data: Partial<ObjectType>) =>
    put<{ objectType: ObjectType; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}`, data),

  deleteObjectType: (draftId: string, objectTypeId: string) =>
    del<{ deleted: boolean; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}`),

  addProperty: (draftId: string, objectTypeId: string, data: { name: string; dataType: string; description?: string; isRequired?: boolean }) =>
    post<{ property: OntologyProperty; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}/properties`, data),

  updateProperty: (draftId: string, objectTypeId: string, propertyId: string, data: Partial<OntologyProperty>) =>
    put<{ property: OntologyProperty; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}/properties/${encodeURIComponent(propertyId)}`, data),

  deleteProperty: (draftId: string, objectTypeId: string, propertyId: string) =>
    del<{ deleted: boolean; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}/properties/${encodeURIComponent(propertyId)}`),

  addRelation: (draftId: string, objectTypeId: string, data: { name: string; targetTypeId: string; relationType: string; cardinality?: string }) =>
    post<{ relation: OntologyRelation; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}/relations`, data),

  deleteRelation: (draftId: string, objectTypeId: string, relationId: string) =>
    del<{ deleted: boolean; draft: { revision: number } }>(`${base(draftId)}/object-types/${encodeURIComponent(objectTypeId)}/relations/${encodeURIComponent(relationId)}`),

  getTermMappings: (draftId: string, limit?: number) => {
    const qs = limit ? `?limit=${limit}` : '';
    return get<{ items: TermMapping[]; nextCursor: string | null }>(`${base(draftId)}/term-mappings${qs}`);
  },

  createTermMapping: (draftId: string, data: { sourceField: string; targetTerm: string; sourceSchemaId?: string; relationType?: string; confidence?: number }) =>
    post<TermMapping>(`${base(draftId)}/term-mappings`, data),

  reviewTermMapping: (draftId: string, mappingId: string, reviewStatus: 'pending' | 'confirmed' | 'rejected') =>
    post<TermMapping>(`${base(draftId)}/term-mappings/${encodeURIComponent(mappingId)}/reviews`, { reviewStatus }),

  deleteTermMapping: (draftId: string, mappingId: string) =>
    del<{ deleted: boolean }>(`${base(draftId)}/term-mappings/${encodeURIComponent(mappingId)}`),

  importSchemaFields: (draftId: string, schemaId: string, fields: { name: string; type?: string }[]) =>
    post<{ imported: number; draftId: string }>(`${base(draftId)}/import-schema-fields`, { schemaId, fields }),

  aiMatch: (draftId: string) =>
    post<AIMatchResult>(`${base(draftId)}/ai-match`, {}),

  validate: (draftId: string) =>
    post<ValidationResult>(`${base(draftId)}/validate`, {}),

  getRelationGraph: (draftId: string) =>
    get<RelationGraph>(`${base(draftId)}/relation-graph`),

  getStatistics: (draftId: string) =>
    get<OntologyStatistics>(`${base(draftId)}/statistics`),
};
