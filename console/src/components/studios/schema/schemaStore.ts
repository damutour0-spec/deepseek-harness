import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  JsonSchema,
  SchemaContent,
  MappingPreviewResult,
  ImportRun,
  ValidationResult,
  AIDiagnoseResult,
} from './types';

interface SchemaState {
  content: SchemaContent | null;
  mappingPreview: MappingPreviewResult | null;
  importRuns: ImportRun[];
  validationResults: ValidationResult[];
  diagnosis: AIDiagnoseResult | null;
  busy: boolean;
  error: string | null;
  revision: number;

  setContent: (content: SchemaContent | null) => void;
  setMappingPreview: (preview: MappingPreviewResult | null) => void;
  setImportRuns: (runs: ImportRun[]) => void;
  setValidationResults: (results: ValidationResult[]) => void;
  setDiagnosis: (diagnosis: AIDiagnoseResult | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  setRevision: (revision: number) => void;

  updateSchema: (schema: JsonSchema) => void;
  addImportRun: (run: ImportRun) => void;
  addValidationResult: (result: ValidationResult) => void;

  reset: () => void;
}

const initialState = {
  content: null as SchemaContent | null,
  mappingPreview: null as MappingPreviewResult | null,
  importRuns: [] as ImportRun[],
  validationResults: [] as ValidationResult[],
  diagnosis: null as AIDiagnoseResult | null,
  busy: false,
  error: null as string | null,
  revision: 0,
};

export const useSchemaStore = create<SchemaState>()(
  immer((set) => ({
    ...initialState,

    setContent: (content) => set((state) => { state.content = content; }),
    setMappingPreview: (preview) => set((state) => { state.mappingPreview = preview; }),
    setImportRuns: (runs) => set((state) => { state.importRuns = runs; }),
    setValidationResults: (results) => set((state) => { state.validationResults = results; }),
    setDiagnosis: (diagnosis) => set((state) => { state.diagnosis = diagnosis; }),
    setBusy: (busy) => set((state) => { state.busy = busy; }),
    setError: (error) => set((state) => { state.error = error; }),
    setRevision: (revision) => set((state) => { state.revision = revision; }),

    updateSchema: (schema) => set((state) => {
      if (state.content) {
        state.content.schema = schema;
      }
    }),
    addImportRun: (run) => set((state) => { state.importRuns.unshift(run); }),
    addValidationResult: (result) => set((state) => { state.validationResults.unshift(result); }),

    reset: () => set((state) => {
      Object.assign(state, initialState);
    }),
  })),
);
