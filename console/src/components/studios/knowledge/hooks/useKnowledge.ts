import { useCallback } from 'react';
import { useKnowledgeStore } from '../knowledgeStore';
import { knowledgeApi } from '../knowledgeApi';
import type { SearchMode, ParserConfig } from '../types';

export function useKnowledge(draftId: string | null) {
  const store = useKnowledgeStore();

  const loadDocuments = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await knowledgeApi.getDocuments(draftId);
      store.setDocuments(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const uploadDocument = useCallback(async (data: {
    title: string;
    content: string;
    sourceUri?: string;
    sourceGeneration?: string;
    fileName?: string;
    metadata?: Record<string, unknown>;
    acl?: { roles?: string[] };
  }) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const doc = await knowledgeApi.uploadDocument(draftId, data);
      store.addDocument(doc);
      return doc;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const deleteDocument = useCallback(async (documentId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await knowledgeApi.deleteDocument(draftId, documentId);
      store.removeDocument(documentId);
      await loadDocuments();
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const reparseDocument = useCallback(async (documentId: string, configId?: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      return await knowledgeApi.reparseDocument(draftId, documentId, configId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const importFromUrl = useCallback(async (url: string, title?: string, depth?: number) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const result = await knowledgeApi.importFromUrl(draftId, { url, title, depth });
      if (result.document) store.addDocument(result.document);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadParserConfigs = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await knowledgeApi.getParserConfigs(draftId);
      store.setParserConfigs(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const saveParserConfig = useCallback(async (data: Partial<ParserConfig>) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      if (data.id) {
        await knowledgeApi.updateParserConfig(draftId, data.id, data);
      } else {
        const config = await knowledgeApi.createParserConfig(draftId, data);
        store.addParserConfig(config);
      }
      await loadParserConfigs();
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store, loadParserConfigs]);

  const testParser = useCallback(async (content: string, configId?: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      return await knowledgeApi.testParser(draftId, { content, configId });
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadSnapshots = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await knowledgeApi.getSnapshots(draftId);
      store.setSnapshots(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const createSnapshot = useCallback(async (revision: number, description?: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const snapshot = await knowledgeApi.createSnapshot(draftId, { revision, description });
      store.addSnapshot(snapshot);
      return snapshot;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const getSnapshotDiff = useCallback(async (snapshotId: string, compareWith: string) => {
    try {
      return await knowledgeApi.getSnapshotDiff(snapshotId, compareWith);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [store]);

  const loadACLRules = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await knowledgeApi.getACLRules(draftId);
      store.setACLRules(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const addACLRule = useCallback(async (data: { role: string; scope?: string; permissions?: string[]; description?: string }) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const rule = await knowledgeApi.addACLRule(draftId, data);
      store.addACLRule(rule);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const updateACLRule = useCallback(async (ruleId: string, data: Partial<{ permissions: string[]; description: string }>) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await knowledgeApi.updateACLRule(draftId, ruleId, data);
      await loadACLRules();
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store, loadACLRules]);

  const deleteACLRule = useCallback(async (ruleId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await knowledgeApi.deleteACLRule(draftId, ruleId);
      store.removeACLRule(ruleId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const testPermission = useCallback(async (principal: { roles: string[] }, action?: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      return await knowledgeApi.testPermission(draftId, { principal, action });
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const executeSearch = useCallback(async (data: {
    snapshotId: string;
    query: string;
    mode?: SearchMode;
    principal?: Record<string, unknown>;
    limit?: number;
  }) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const result = await knowledgeApi.search(draftId, data);
      const normalized = {
        ...result,
        searchRunId: result.searchRunId ?? (result as { id?: string }).id ?? '',
        results: (result.results ?? []).map((item) => ({
          ...item,
          chunkId: item.chunkId || (item as { id?: string }).id || '',
        })),
      };
      store.setCurrentSearchRun(normalized);
      store.setSearchResults(normalized.results);
      try {
        const stats = await knowledgeApi.getSearchStatistics(draftId);
        store.setSearchStatistics(stats);
      } catch {
        // 统计刷新失败不影响检索结果本身。
      }
      return normalized;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const submitFeedback = useCallback(async (searchRunId: string, chunkId: string, relevance: number, comment?: string) => {
    try {
      await knowledgeApi.submitFeedback(searchRunId, chunkId, relevance, comment);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [store]);

  const loadSearchStatistics = useCallback(async () => {
    if (!draftId) return;
    try {
      const stats = await knowledgeApi.getSearchStatistics(draftId);
      store.setSearchStatistics(stats);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  return {
    ...store,
    loadDocuments,
    uploadDocument,
    deleteDocument,
    reparseDocument,
    importFromUrl,
    loadParserConfigs,
    saveParserConfig,
    testParser,
    loadSnapshots,
    createSnapshot,
    getSnapshotDiff,
    loadACLRules,
    addACLRule,
    updateACLRule,
    deleteACLRule,
    testPermission,
    executeSearch,
    submitFeedback,
    loadSearchStatistics,
  };
}
