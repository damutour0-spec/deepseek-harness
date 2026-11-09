import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  Connector,
  MetadataSnapshot,
  HealthSnapshot,
  ChangeProposal,
  TestConnectionResult,
  MetadataSyncResult,
  HealthCheckSummary,
  MetadataDiffResult,
} from './types';

interface ConnectorState {
  connector: Connector | null;
  snapshots: MetadataSnapshot[];
  healthHistory: HealthSnapshot[];
  proposals: ChangeProposal[];
  testResult: TestConnectionResult | null;
  syncResult: MetadataSyncResult | null;
  healthSummary: HealthCheckSummary | null;
  diffResult: MetadataDiffResult | null;
  busy: boolean;
  error: string | null;

  setConnector: (connector: Connector | null) => void;
  setSnapshots: (snapshots: MetadataSnapshot[]) => void;
  setHealthHistory: (items: HealthSnapshot[]) => void;
  setProposals: (proposals: ChangeProposal[]) => void;
  setTestResult: (result: TestConnectionResult | null) => void;
  setSyncResult: (result: MetadataSyncResult | null) => void;
  setHealthSummary: (summary: HealthCheckSummary | null) => void;
  setDiffResult: (diff: MetadataDiffResult | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;

  addProposal: (proposal: ChangeProposal) => void;
  updateProposal: (id: string, updates: Partial<ChangeProposal>) => void;
  addSnapshot: (snapshot: MetadataSnapshot) => void;
  addHealthSnapshot: (snapshot: HealthSnapshot) => void;

  reset: () => void;
}

const initialState = {
  connector: null as Connector | null,
  snapshots: [] as MetadataSnapshot[],
  healthHistory: [] as HealthSnapshot[],
  proposals: [] as ChangeProposal[],
  testResult: null as TestConnectionResult | null,
  syncResult: null as MetadataSyncResult | null,
  healthSummary: null as HealthCheckSummary | null,
  diffResult: null as MetadataDiffResult | null,
  busy: false,
  error: null as string | null,
};

export const useConnectorStore = create<ConnectorState>()(
  immer((set) => ({
    ...initialState,

    setConnector: (connector) => set((state) => { state.connector = connector; }),
    setSnapshots: (snapshots) => set((state) => { state.snapshots = snapshots; }),
    setHealthHistory: (items) => set((state) => { state.healthHistory = items; }),
    setProposals: (proposals) => set((state) => { state.proposals = proposals; }),
    setTestResult: (result) => set((state) => { state.testResult = result; }),
    setSyncResult: (result) => set((state) => { state.syncResult = result; }),
    setHealthSummary: (summary) => set((state) => { state.healthSummary = summary; }),
    setDiffResult: (diff) => set((state) => { state.diffResult = diff; }),
    setBusy: (busy) => set((state) => { state.busy = busy; }),
    setError: (error) => set((state) => { state.error = error; }),

    addProposal: (proposal) => set((state) => { state.proposals.unshift(proposal); }),
    updateProposal: (id, updates) => set((state) => {
      const p = state.proposals.find((x) => x.id === id);
      if (p) Object.assign(p, updates);
    }),
    addSnapshot: (snapshot) => set((state) => { state.snapshots.unshift(snapshot); }),
    addHealthSnapshot: (snapshot) => set((state) => { state.healthHistory.unshift(snapshot); }),

    reset: () => set((state) => {
      Object.assign(state, initialState);
    }),
  })),
);
