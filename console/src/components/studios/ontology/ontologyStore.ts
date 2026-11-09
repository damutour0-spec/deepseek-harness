import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  ObjectType,
  TermMapping,
  RelationGraph,
  OntologyStatistics,
  ValidationResult,
  AIMatchResult,
} from './types';

interface OntologyState {
  objectTypes: ObjectType[];
  termMappings: TermMapping[];
  graph: RelationGraph | null;
  statistics: OntologyStatistics | null;
  validationResults: ValidationResult[];
  aiMatchResult: AIMatchResult | null;
  busy: boolean;
  error: string | null;
  revision: number;

  setObjectTypes: (types: ObjectType[]) => void;
  setTermMappings: (mappings: TermMapping[]) => void;
  setGraph: (graph: RelationGraph | null) => void;
  setStatistics: (stats: OntologyStatistics | null) => void;
  setValidationResults: (results: ValidationResult[]) => void;
  setAIMatchResult: (result: AIMatchResult | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  setRevision: (revision: number) => void;

  addObjectType: (type: ObjectType) => void;
  updateObjectType: (id: string, updates: Partial<ObjectType>) => void;
  removeObjectType: (id: string) => void;

  addTermMapping: (mapping: TermMapping) => void;
  updateTermMapping: (id: string, updates: Partial<TermMapping>) => void;
  removeTermMapping: (id: string) => void;

  addValidationResult: (result: ValidationResult) => void;

  reset: () => void;
}

const initialState = {
  objectTypes: [] as ObjectType[],
  termMappings: [] as TermMapping[],
  graph: null as RelationGraph | null,
  statistics: null as OntologyStatistics | null,
  validationResults: [] as ValidationResult[],
  aiMatchResult: null as AIMatchResult | null,
  busy: false,
  error: null as string | null,
  revision: 0,
};

export const useOntologyStore = create<OntologyState>()(
  immer((set) => ({
    ...initialState,

    setObjectTypes: (types) => set((state) => { state.objectTypes = types; }),
    setTermMappings: (mappings) => set((state) => { state.termMappings = mappings; }),
    setGraph: (graph) => set((state) => { state.graph = graph; }),
    setStatistics: (stats) => set((state) => { state.statistics = stats; }),
    setValidationResults: (results) => set((state) => { state.validationResults = results; }),
    setAIMatchResult: (result) => set((state) => { state.aiMatchResult = result; }),
    setBusy: (busy) => set((state) => { state.busy = busy; }),
    setError: (error) => set((state) => { state.error = error; }),
    setRevision: (revision) => set((state) => { state.revision = revision; }),

    addObjectType: (type) => set((state) => { state.objectTypes.push(type); }),
    updateObjectType: (id, updates) => set((state) => {
      const t = state.objectTypes.find((x) => x.id === id);
      if (t) Object.assign(t, updates);
    }),
    removeObjectType: (id) => set((state) => {
      state.objectTypes = state.objectTypes.filter((x) => x.id !== id);
    }),

    addTermMapping: (mapping) => set((state) => { state.termMappings.push(mapping); }),
    updateTermMapping: (id, updates) => set((state) => {
      const m = state.termMappings.find((x) => x.id === id);
      if (m) Object.assign(m, updates);
    }),
    removeTermMapping: (id) => set((state) => {
      state.termMappings = state.termMappings.filter((x) => x.id !== id);
    }),

    addValidationResult: (result) => set((state) => { state.validationResults.unshift(result); }),

    reset: () => set((state) => {
      Object.assign(state, initialState);
    }),
  })),
);
