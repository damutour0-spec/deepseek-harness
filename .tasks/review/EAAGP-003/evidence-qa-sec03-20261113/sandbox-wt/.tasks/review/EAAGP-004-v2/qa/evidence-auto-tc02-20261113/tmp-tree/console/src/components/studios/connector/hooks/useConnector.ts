import { useCallback } from 'react';
import { useConnectorStore } from '../connectorStore';
import { connectorApi } from '../connectorApi';
import type { Connector } from '../types';

export function useConnector(connectorId: string | null) {
  const store = useConnectorStore();

  const loadConnector = useCallback(async () => {
    if (!connectorId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await connectorApi.getById(connectorId);
      store.setConnector(result as Connector);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const saveConnector = useCallback(async (data: Partial<Connector>) => {
    if (!connectorId) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await connectorApi.update(connectorId, data);
      store.setConnector(result as Connector);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const testConnection = useCallback(async () => {
    if (!connectorId) return null;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await connectorApi.testConnection(connectorId);
      store.setTestResult(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const syncMetadata = useCallback(async () => {
    if (!connectorId) return null;
    store.setBusy(true);
    store.setError(null);
    try {
      const result = await connectorApi.metadataSync(connectorId);
      store.setSyncResult(result);
      if (result.snapshot) store.addSnapshot(result.snapshot);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const loadSnapshots = useCallback(async () => {
    if (!connectorId) return;
    try {
      const result = await connectorApi.getMetadataSnapshots(connectorId);
      store.setSnapshots(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [connectorId, store]);

  const loadDiff = useCallback(async (from: string, to: string) => {
    if (!connectorId) return null;
    store.setBusy(true);
    try {
      const result = await connectorApi.getMetadataDiff(connectorId, from, to);
      store.setDiffResult(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const runHealthCheck = useCallback(async () => {
    if (!connectorId) return null;
    store.setBusy(true);
    try {
      const result = await connectorApi.healthCheck(connectorId);
      store.addHealthSnapshot(result);
      return result;
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const loadHealthHistory = useCallback(async () => {
    if (!connectorId) return;
    try {
      const result = await connectorApi.getHealthHistory(connectorId);
      store.setHealthSummary(result);
      store.setHealthHistory(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [connectorId, store]);

  const loadProposals = useCallback(async () => {
    if (!connectorId) return;
    try {
      const result = await connectorApi.getProposals(connectorId);
      store.setProposals(result.items);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    }
  }, [connectorId, store]);

  const approveProposal = useCallback(async (proposalId: string, reason?: string) => {
    if (!connectorId) return;
    store.setBusy(true);
    try {
      const result = await connectorApi.approveProposal(connectorId, proposalId, reason);
      store.updateProposal(proposalId, result);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  const rejectProposal = useCallback(async (proposalId: string, reason?: string) => {
    if (!connectorId) return;
    store.setBusy(true);
    try {
      const result = await connectorApi.rejectProposal(connectorId, proposalId, reason);
      store.updateProposal(proposalId, result);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setBusy(false);
    }
  }, [connectorId, store]);

  return {
    ...store,
    loadConnector,
    saveConnector,
    testConnection,
    syncMetadata,
    loadSnapshots,
    loadDiff,
    runHealthCheck,
    loadHealthHistory,
    loadProposals,
    approveProposal,
    rejectProposal,
  };
}
