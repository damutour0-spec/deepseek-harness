import { useCallback } from 'react';
import { useOntologyStore } from '../ontologyStore';
import { ontologyApi } from '../ontologyApi';

export function useOntology(draftId: string | null) {
  const store = useOntologyStore();

  const loadObjectTypes = useCallback(async () => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await ontologyApi.getObjectTypes(draftId);
      store.setObjectTypes(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const createObjectType = useCallback(async (data: { name: string; uri: string; source: string; description?: string }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.createObjectType(draftId, data);
      store.addObjectType(result.objectType);
      store.setRevision(result.draft.revision);
      return result.objectType;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const updateObjectType = useCallback(async (id: string, data: Record<string, unknown>) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.updateObjectType(draftId, id, data);
      store.updateObjectType(id, result.objectType);
      store.setRevision(result.draft.revision);
      return result.objectType;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const deleteObjectType = useCallback(async (id: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await ontologyApi.deleteObjectType(draftId, id);
      store.removeObjectType(id);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const addProperty = useCallback(async (objectTypeId: string, data: { name: string; dataType: string; description?: string; isRequired?: boolean }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.addProperty(draftId, objectTypeId, data);
      store.setRevision(result.draft.revision);
      await loadObjectTypes();
      return result.property;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store, loadObjectTypes]);

  const deleteProperty = useCallback(async (objectTypeId: string, propertyId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await ontologyApi.deleteProperty(draftId, objectTypeId, propertyId);
      await loadObjectTypes();
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store, loadObjectTypes]);

  const addRelation = useCallback(async (objectTypeId: string, data: { name: string; targetTypeId: string; relationType: string; cardinality?: string }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.addRelation(draftId, objectTypeId, data);
      store.setRevision(result.draft.revision);
      await loadObjectTypes();
      return result.relation;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store, loadObjectTypes]);

  const deleteRelation = useCallback(async (objectTypeId: string, relationId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await ontologyApi.deleteRelation(draftId, objectTypeId, relationId);
      await loadObjectTypes();
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store, loadObjectTypes]);

  const loadTermMappings = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await ontologyApi.getTermMappings(draftId);
      store.setTermMappings(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const createTermMapping = useCallback(async (data: { sourceField: string; targetTerm: string; sourceSchemaId?: string }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.createTermMapping(draftId, data);
      store.addTermMapping(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const reviewTermMapping = useCallback(async (mappingId: string, status: 'pending' | 'confirmed' | 'rejected') => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const result = await ontologyApi.reviewTermMapping(draftId, mappingId, status);
      store.updateTermMapping(mappingId, result);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const deleteTermMapping = useCallback(async (mappingId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await ontologyApi.deleteTermMapping(draftId, mappingId);
      store.removeTermMapping(mappingId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const runAIMatch = useCallback(async () => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.aiMatch(draftId);
      store.setAIMatchResult(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const runValidation = useCallback(async () => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await ontologyApi.validate(draftId);
      store.addValidationResult(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadGraph = useCallback(async () => {
    if (!draftId) return null;
    try {
      const result = await ontologyApi.getRelationGraph(draftId);
      store.setGraph(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [draftId, store]);

  const loadStatistics = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await ontologyApi.getStatistics(draftId);
      store.setStatistics(result);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  return {
    ...store,
    loadObjectTypes,
    createObjectType,
    updateObjectType,
    deleteObjectType,
    addProperty,
    deleteProperty,
    addRelation,
    deleteRelation,
    loadTermMappings,
    createTermMapping,
    reviewTermMapping,
    deleteTermMapping,
    runAIMatch,
    runValidation,
    loadGraph,
    loadStatistics,
  };
}
