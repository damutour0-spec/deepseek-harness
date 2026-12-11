import { useCallback } from 'react';
import { useSchemaStore } from '../schemaStore';
import { schemaApi } from '../schemaApi';
import type { JsonSchema } from '../types';

export function useSchema(draftId: string | null) {
  const store = useSchemaStore();

  const loadContent = useCallback(async () => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const content = await schemaApi.getContent(draftId);
      store.setContent(content);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const saveContent = useCallback(async (content: Partial<{ schema: JsonSchema; deps: string[]; acl: Record<string, unknown> }>) => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await schemaApi.updateContent(draftId, store.revision, content);
      store.setContent(result);
      store.setRevision(store.revision + 1);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const previewMapping = useCallback(async (connectorId: string, tables: { name: string; columns: { name: string; type: string }[] }[]) => {
    store.setBusy(true);
    try {
      const result = await schemaApi.mappingPreview({ connectorId, tables });
      store.setMappingPreview(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [store]);

  const importFromConnector = useCallback(async (connectorId: string, connectorVersionId: string, tables: string[]) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await schemaApi.importFromConnector(draftId, { connectorId, connectorVersionId, tables });
      store.setContent(result.draft.content);
      store.addImportRun(result.importRun);
      store.setRevision(result.draft.revision);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const importFromFile = useCallback(async (format: 'json-schema' | 'openapi' | 'graphql' | 'avro', fileContent: string | object, fileName?: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await schemaApi.importFromFile(draftId, { format, fileContent, fileName });
      store.setContent(result.draft.content);
      store.addImportRun(result.importRun);
      store.setRevision(result.draft.revision);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const applyConversion = useCallback(async (conversionType: 'normalize-names' | 'add-descriptions' | 'infer-required') => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await schemaApi.applyConversion(draftId, conversionType);
      store.setContent(result.draft.content);
      store.setRevision(result.draft.revision);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const aiGenerate = useCallback(async (data: { description?: string; exampleInput?: unknown; exampleOutput?: unknown }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await schemaApi.aiGenerate(draftId, data);
      if (result.draft) {
        store.setContent(result.draft.content);
        store.setRevision(result.draft.revision);
      }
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
      const result = await schemaApi.validate(draftId);
      store.addValidationResult(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const runDiagnosis = useCallback(async () => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await schemaApi.aiDiagnose(draftId);
      store.setDiagnosis(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadImportRuns = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await schemaApi.getImportRuns(draftId);
      store.setImportRuns(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  return {
    ...store,
    loadContent,
    saveContent,
    previewMapping,
    importFromConnector,
    importFromFile,
    applyConversion,
    aiGenerate,
    runValidation,
    runDiagnosis,
    loadImportRuns,
  };
}
