import { useCallback } from 'react';
import { useSkillStore } from '../skillStore';
import { skillApi } from '../skillApi';
import type { SkillContent } from '../types';

export function useSkill(draftId: string | null) {
  const store = useSkillStore();

  const loadContent = useCallback(async () => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const content = await skillApi.getContent(draftId);
      store.setContent(content);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const saveContent = useCallback(async (data: Partial<SkillContent>) => {
    if (!draftId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await skillApi.updateContent(draftId, store.revision, data);
      store.setContent(result.content);
      store.setRevision(result.draft.revision);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const validateSyntax = useCallback(async () => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      return await skillApi.validateSyntax(draftId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const aiGenerate = useCallback(async (data: { objective?: string; exampleInput?: string; exampleOutput?: string }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.aiGenerate(draftId, data);
      if (result.draft && result.aiTask.output) {
        store.setContent({
          ...store.content!,
          skillMarkdown: result.aiTask.output.skillMarkdown ?? store.content!.skillMarkdown,
          outputSchema: result.aiTask.output.outputSchema ?? store.content!.outputSchema,
        });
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

  const aiOptimize = useCallback(async () => {
    if (!draftId || !store.content) return null;
    store.setBusy(true);
    try {
      return await skillApi.aiOptimize(draftId, { skillMarkdown: store.content.skillMarkdown, outputSchema: store.content.outputSchema });
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadScenarios = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await skillApi.getScenarios(draftId);
      store.setScenarios(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const createScenario = useCallback(async (data: { name: string; description?: string; keywords?: string[]; priority?: string }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.createScenario(draftId, data);
      store.addScenario(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const updateScenario = useCallback(async (scenarioId: string, data: Record<string, unknown>) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.updateScenario(draftId, scenarioId, data);
      store.updateScenario(scenarioId, result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const deleteScenario = useCallback(async (scenarioId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await skillApi.deleteScenario(draftId, scenarioId);
      store.removeScenario(scenarioId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadDependencies = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await skillApi.getDependencies(draftId);
      store.setDependencies(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const addDependency = useCallback(async (versionId: string, relationType?: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.addDependency(draftId, { versionId, relationType });
      store.setDependencies(result.dependencies);
      store.setRevision(result.draft.revision);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const removeDependency = useCallback(async (versionId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      const result = await skillApi.removeDependency(draftId, versionId);
      store.setDependencies(result.dependencies);
      store.setRevision(result.draft.revision);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadDependencyClosure = useCallback(async () => {
    if (!draftId) return null;
    try {
      const result = await skillApi.getDependencyClosure(draftId);
      store.setDependencyClosure(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [draftId, store]);

  const loadFixtures = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await skillApi.getFixtures(draftId);
      store.setFixtures(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const createFixture = useCallback(async (data: { name: string; description?: string; fixedInput?: Record<string, unknown>; expectedOutput?: Record<string, unknown>; forbiddenStrings?: string[] }) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.createFixture(draftId, data);
      store.addFixture(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const deleteFixture = useCallback(async (fixtureId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await skillApi.deleteFixture(draftId, fixtureId);
      store.removeFixture(fixtureId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const runRegression = useCallback(async (fixtureId: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      return await skillApi.runRegression(draftId, fixtureId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const loadMutexRules = useCallback(async () => {
    if (!draftId) return;
    try {
      const result = await skillApi.getMutexRules(draftId);
      store.setMutexRules(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [draftId, store]);

  const createMutexRule = useCallback(async (targetSkillId: string, reason?: string) => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.createMutexRule(draftId, { targetSkillId, reason });
      store.addMutexRule(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const deleteMutexRule = useCallback(async (ruleId: string) => {
    if (!draftId) return;
    store.setBusy(true);
    try {
      await skillApi.deleteMutexRule(draftId, ruleId);
      store.removeMutexRule(ruleId);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [draftId, store]);

  const runValidation = useCallback(async () => {
    if (!draftId) return null;
    store.setBusy(true);
    try {
      const result = await skillApi.validate(draftId);
      store.addValidationResult(result);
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
    loadContent,
    saveContent,
    validateSyntax,
    aiGenerate,
    aiOptimize,
    loadScenarios,
    createScenario,
    updateScenario,
    deleteScenario,
    loadDependencies,
    addDependency,
    removeDependency,
    loadDependencyClosure,
    loadFixtures,
    createFixture,
    deleteFixture,
    runRegression,
    loadMutexRules,
    createMutexRule,
    deleteMutexRule,
    runValidation,
  };
}
