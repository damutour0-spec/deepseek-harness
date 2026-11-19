import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  SkillContent,
  TriggerScenario,
  SkillDependency,
  RegressionFixture,
  MutexRule,
  ValidationResult,
  DependencyClosureResult,
} from './types';

interface SkillState {
  content: SkillContent | null;
  scenarios: TriggerScenario[];
  dependencies: SkillDependency[];
  dependencyClosure: DependencyClosureResult | null;
  fixtures: RegressionFixture[];
  mutexRules: MutexRule[];
  validationResults: ValidationResult[];
  busy: boolean;
  error: string | null;
  revision: number;

  setContent: (content: SkillContent | null) => void;
  setScenarios: (scenarios: TriggerScenario[]) => void;
  setDependencies: (deps: SkillDependency[]) => void;
  setDependencyClosure: (closure: DependencyClosureResult | null) => void;
  setFixtures: (fixtures: RegressionFixture[]) => void;
  setMutexRules: (rules: MutexRule[]) => void;
  setValidationResults: (results: ValidationResult[]) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  setRevision: (revision: number) => void;

  addScenario: (scenario: TriggerScenario) => void;
  updateScenario: (id: string, updates: Partial<TriggerScenario>) => void;
  removeScenario: (id: string) => void;

  addFixture: (fixture: RegressionFixture) => void;
  removeFixture: (id: string) => void;

  addMutexRule: (rule: MutexRule) => void;
  removeMutexRule: (id: string) => void;

  addDependency: (dep: SkillDependency) => void;
  removeDependency: (versionId: string) => void;

  addValidationResult: (result: ValidationResult) => void;

  reset: () => void;
}

const initialState = {
  content: null as SkillContent | null,
  scenarios: [] as TriggerScenario[],
  dependencies: [] as SkillDependency[],
  dependencyClosure: null as DependencyClosureResult | null,
  fixtures: [] as RegressionFixture[],
  mutexRules: [] as MutexRule[],
  validationResults: [] as ValidationResult[],
  busy: false,
  error: null as string | null,
  revision: 0,
};

export const useSkillStore = create<SkillState>()(
  immer((set) => ({
    ...initialState,

    setContent: (content) => set((state) => { state.content = content; }),
    setScenarios: (scenarios) => set((state) => { state.scenarios = scenarios; }),
    setDependencies: (deps) => set((state) => { state.dependencies = deps; }),
    setDependencyClosure: (closure) => set((state) => { state.dependencyClosure = closure; }),
    setFixtures: (fixtures) => set((state) => { state.fixtures = fixtures; }),
    setMutexRules: (rules) => set((state) => { state.mutexRules = rules; }),
    setValidationResults: (results) => set((state) => { state.validationResults = results; }),
    setBusy: (busy) => set((state) => { state.busy = busy; }),
    setError: (error) => set((state) => { state.error = error; }),
    setRevision: (revision) => set((state) => { state.revision = revision; }),

    addScenario: (scenario) => set((state) => { state.scenarios.push(scenario); }),
    updateScenario: (id, updates) => set((state) => {
      const s = state.scenarios.find((x) => x.id === id);
      if (s) Object.assign(s, updates);
    }),
    removeScenario: (id) => set((state) => {
      state.scenarios = state.scenarios.filter((x) => x.id !== id);
    }),

    addFixture: (fixture) => set((state) => { state.fixtures.push(fixture); }),
    removeFixture: (id) => set((state) => {
      state.fixtures = state.fixtures.filter((x) => x.id !== id);
    }),

    addMutexRule: (rule) => set((state) => { state.mutexRules.push(rule); }),
    removeMutexRule: (id) => set((state) => {
      state.mutexRules = state.mutexRules.filter((x) => x.id !== id);
    }),

    addDependency: (dep) => set((state) => { state.dependencies.push(dep); }),
    removeDependency: (versionId) => set((state) => {
      state.dependencies = state.dependencies.filter((x) => x.versionId !== versionId);
    }),

    addValidationResult: (result) => set((state) => { state.validationResults.unshift(result); }),

    reset: () => set((state) => {
      Object.assign(state, initialState);
    }),
  })),
);
