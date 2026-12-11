import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  ToolContract,
  ToolDependency,
  ConnectorBinding,
  TestFixture,
  TestRun,
  ValidationResult,
  AvailableConnector,
  JsonSchema,
  SideEffects,
  ToolRuntimeConfig,
} from './types';

interface ToolState {
  contract: ToolContract | null;
  dependencies: ToolDependency[];
  bindings: ConnectorBinding[];
  fixtures: TestFixture[];
  testRuns: TestRun[];
  validationResults: ValidationResult[];
  availableConnectors: AvailableConnector[];
  busy: boolean;
  error: string | null;
  revision: number;

  setContract: (contract: ToolContract | null) => void;
  setRevision: (revision: number) => void;
  setDependencies: (deps: ToolDependency[]) => void;
  setBindings: (bindings: ConnectorBinding[]) => void;
  setFixtures: (fixtures: TestFixture[]) => void;
  setTestRuns: (runs: TestRun[]) => void;
  setValidationResults: (results: ValidationResult[]) => void;
  setAvailableConnectors: (connectors: AvailableConnector[]) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;

  updateContractField: <K extends keyof ToolContract>(key: K, value: ToolContract[K]) => void;
  updateRuntimeConfig: (config: Partial<ToolRuntimeConfig>) => void;
  updateSideEffects: (effects: Partial<SideEffects>) => void;
  updateInputSchema: (schema: JsonSchema) => void;
  updateOutputSchema: (schema: JsonSchema) => void;

  addDependency: (dep: ToolDependency) => void;
  removeDependency: (id: string) => void;
  addBinding: (binding: ConnectorBinding) => void;
  removeBinding: (id: string) => void;
  addFixture: (fixture: TestFixture) => void;
  removeFixture: (id: string) => void;
  addTestRun: (run: TestRun) => void;
  addValidationResult: (result: ValidationResult) => void;

  reset: () => void;
}

const initialState = {
  contract: null as ToolContract | null,
  dependencies: [] as ToolDependency[],
  bindings: [] as ConnectorBinding[],
  fixtures: [] as TestFixture[],
  testRuns: [] as TestRun[],
  validationResults: [] as ValidationResult[],
  availableConnectors: [] as AvailableConnector[],
  busy: false,
  error: null as string | null,
  revision: 0,
};

export const useToolStore = create<ToolState>()(
  immer((set) => ({
    ...initialState,

    setContract: (contract) => set((state) => { state.contract = contract; }),
    setRevision: (revision) => set((state) => { state.revision = revision; }),
    setDependencies: (deps) => set((state) => { state.dependencies = deps; }),
    setBindings: (bindings) => set((state) => { state.bindings = bindings; }),
    setFixtures: (fixtures) => set((state) => { state.fixtures = fixtures; }),
    setTestRuns: (runs) => set((state) => { state.testRuns = runs; }),
    setValidationResults: (results) => set((state) => { state.validationResults = results; }),
    setAvailableConnectors: (connectors) => set((state) => { state.availableConnectors = connectors; }),
    setBusy: (busy) => set((state) => { state.busy = busy; }),
    setError: (error) => set((state) => { state.error = error; }),

    updateContractField: (key, value) => set((state) => {
      if (state.contract) {
        (state.contract as Record<string, unknown>)[key] = value;
      }
    }),

    updateRuntimeConfig: (config) => set((state) => {
      if (state.contract) {
        state.contract.runtimeConfig = { ...state.contract.runtimeConfig, ...config };
      }
    }),

    updateSideEffects: (effects) => set((state) => {
      if (state.contract) {
        state.contract.sideEffects = { ...state.contract.sideEffects, ...effects };
      }
    }),

    updateInputSchema: (schema) => set((state) => {
      if (state.contract) {
        state.contract.inputSchema = schema;
      }
    }),

    updateOutputSchema: (schema) => set((state) => {
      if (state.contract) {
        state.contract.outputSchema = schema;
      }
    }),

    addDependency: (dep) => set((state) => { state.dependencies.push(dep); }),
    removeDependency: (id) => set((state) => {
      state.dependencies = state.dependencies.filter((d) => d.id !== id);
    }),
    addBinding: (binding) => set((state) => { state.bindings.push(binding); }),
    removeBinding: (id) => set((state) => {
      state.bindings = state.bindings.filter((b) => b.id !== id);
    }),
    addFixture: (fixture) => set((state) => { state.fixtures.push(fixture); }),
    removeFixture: (id) => set((state) => {
      state.fixtures = state.fixtures.filter((f) => f.id !== id);
    }),
    addTestRun: (run) => set((state) => { state.testRuns.unshift(run); }),
    addValidationResult: (result) => set((state) => { state.validationResults.unshift(result); }),

    reset: () => set((state) => {
      Object.assign(state, initialState);
    }),
  })),
);
