import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  KnowledgeDocument,
  KnowledgeSnapshot,
  ACLRule,
  ParserConfig,
  SearchRun,
  SearchStatistics,
  SearchResult,
} from './types';

interface KnowledgeState {
  documents: KnowledgeDocument[];
  snapshots: KnowledgeSnapshot[];
  aclRules: ACLRule[];
  parserConfigs: ParserConfig[];
  searchResults: SearchResult[];
  currentSearchRun: SearchRun | null;
  searchStatistics: SearchStatistics | null;
  busy: boolean;
  error: string | null;

  setDocuments: (docs: KnowledgeDocument[]) => void;
  setSnapshots: (snapshots: KnowledgeSnapshot[]) => void;
  setACLRules: (rules: ACLRule[]) => void;
  setParserConfigs: (configs: ParserConfig[]) => void;
  setSearchResults: (results: SearchResult[]) => void;
  setCurrentSearchRun: (run: SearchRun | null) => void;
  setSearchStatistics: (stats: SearchStatistics | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;

  addDocument: (doc: KnowledgeDocument) => void;
  removeDocument: (id: string) => void;
  addSnapshot: (snapshot: KnowledgeSnapshot) => void;
  addACLRule: (rule: ACLRule) => void;
  removeACLRule: (id: string) => void;
  updateACLRule: (id: string, updates: Partial<ACLRule>) => void;
  addParserConfig: (config: ParserConfig) => void;

  reset: () => void;
}

const initialState = {
  documents: [] as KnowledgeDocument[],
  snapshots: [] as KnowledgeSnapshot[],
  aclRules: [] as ACLRule[],
  parserConfigs: [] as ParserConfig[],
  searchResults: [] as SearchResult[],
  currentSearchRun: null as SearchRun | null,
  searchStatistics: null as SearchStatistics | null,
  busy: false,
  error: null as string | null,
};

export const useKnowledgeStore = create<KnowledgeState>()(
  immer((set) => ({
    ...initialState,

    setDocuments: (docs) => set((state) => { state.documents = docs; }),
    setSnapshots: (snapshots) => set((state) => { state.snapshots = snapshots; }),
    setACLRules: (rules) => set((state) => { state.aclRules = rules; }),
    setParserConfigs: (configs) => set((state) => { state.parserConfigs = configs; }),
    setSearchResults: (results) => set((state) => { state.searchResults = results; }),
    setCurrentSearchRun: (run) => set((state) => { state.currentSearchRun = run; }),
    setSearchStatistics: (stats) => set((state) => { state.searchStatistics = stats; }),
    setBusy: (busy) => set((state) => { state.busy = busy; }),
    setError: (error) => set((state) => { state.error = error; }),

    addDocument: (doc) => set((state) => { state.documents.push(doc); }),
    removeDocument: (id) => set((state) => {
      state.documents = state.documents.filter((d) => d.id !== id);
    }),
    addSnapshot: (snapshot) => set((state) => { state.snapshots.unshift(snapshot); }),
    addACLRule: (rule) => set((state) => { state.aclRules.push(rule); }),
    removeACLRule: (id) => set((state) => {
      state.aclRules = state.aclRules.filter((r) => r.id !== id);
    }),
    updateACLRule: (id, updates) => set((state) => {
      const rule = state.aclRules.find((r) => r.id === id);
      if (rule) Object.assign(rule, updates);
    }),
    addParserConfig: (config) => set((state) => { state.parserConfigs.push(config); }),

    reset: () => set((state) => {
      Object.assign(state, initialState);
    }),
  })),
);
