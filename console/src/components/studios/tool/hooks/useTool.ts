import { useCallback } from 'react';
import { useToolStore } from '../toolStore';
import { toolApi } from '../toolApi';
import type { JsonSchema, ToolRuntimeConfig, SideEffects } from '../types';

export function useTool(draftId: string | null) {
  const store = useToolStore();

  const loadContract = useCallback(async () => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const contract = await toolApi.getContract(draftId);
      store.setContract(contract);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const saveContract = useCallback(async (updates: Partial<ToolRuntimeConfig & SideEffects & { runtimeToolName?: string; description?: string; displayName?: string; owner?: string; tags?: string[] }>) => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await toolApi.updateContract(draftId, store.revision, updates);
      store.setContract(result as any);
      store.setRevision(store.revision + 1);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const saveIOSchema = useCallback(async (inputSchema: JsonSchema, outputSchema: JsonSchema) => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await toolApi.updateIOSchema(draftId, store.revision, inputSchema, outputSchema);
      store.updateInputSchema(result.inputSchema);
      store.updateOutputSchema(result.outputSchema);
      store.setRevision(store.revision + 1);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadDependencies = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await toolApi.getDependencies(draftId);
      store.setDependencies(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const addDependency = useCallback(async (assetId: string, versionId: string, relationType?: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const dep = await toolApi.addDependency(draftId, { assetId, versionId, relationType });
      store.addDependency(dep);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const removeDependency = useCallback(async (dependencyId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await toolApi.removeDependency(draftId, dependencyId);
      store.removeDependency(dependencyId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadBindings = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await toolApi.getBindings(draftId);
      store.setBindings(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const loadAvailableConnectors = useCallback(async () => {
    try {
      const result = await toolApi.getAvailableConnectors();
      store.setAvailableConnectors(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [store]);

  const addBinding = useCallback(async (connectorId: string, purpose?: string, callConfig?: Record<string, unknown>) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const binding = await toolApi.addBinding(draftId, { connectorId, purpose, callConfig });
      store.addBinding(binding);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const removeBinding = useCallback(async (bindingId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await toolApi.removeBinding(draftId, bindingId);
      store.removeBinding(bindingId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const testConnection = useCallback(async (bindingId: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      return await toolApi.testConnection(draftId, bindingId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadFixtures = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await toolApi.getFixtures(draftId);
      store.setFixtures(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const createFixture = useCallback(async (data: { name: string; fixedInput: Record<string, unknown>; expectedOutput: Record<string, unknown>; expectedBehaviors?: string[] }) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const fixture = await toolApi.createFixture(draftId, data);
      store.addFixture(fixture);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const runFixture = useCallback(async (fixtureId: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await toolApi.runFixture(draftId, fixtureId);
      store.addTestRun(result);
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
      const result = await toolApi.validate(draftId);
      store.addValidationResult(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const generateSchema = useCallback(async (data: { description?: string; exampleInput?: unknown; exampleOutput?: unknown }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await toolApi.generateSchema(draftId, data);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  return {
    ...store,
    loadContract,
    saveContract,
    saveIOSchema,
    loadDependencies,
    addDependency,
    removeDependency,
    loadBindings,
    loadAvailableConnectors,
    addBinding,
    removeBinding,
    testConnection,
    loadFixtures,
    createFixture,
    runFixture,
    runValidation,
    generateSchema,
  };
}
