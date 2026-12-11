import { get, post, put, del } from '@/api';
import type {
  SkillContent,
  TriggerScenario,
  SkillDependency,
  DependencyClosureResult,
  RegressionFixture,
  RegressionRunResult,
  MutexRule,
  ValidationResult,
  AIGenerateResult,
  AIOptimizeResult,
  SyntaxValidationResult,
} from './types';

const base = (draftId: string) => `/api/v1/skill-studio/drafts/${encodeURIComponent(draftId)}`;

export const skillApi = {
  getContent: (draftId: string) =>
    get<SkillContent>(`${base(draftId)}/content`),

  updateContent: (draftId: string, revision: number, data: Partial<SkillContent>) =>
    put<{ content: SkillContent; draft: { revision: number } }>(`${base(draftId)}/content`, { revision, ...data }),

  validateSyntax: (draftId: string) =>
    post<SyntaxValidationResult>(`${base(draftId)}/validate-syntax`, {}),

  aiGenerate: (draftId: string, data: { objective?: string; exampleInput?: string; exampleOutput?: string }) =>
    post<AIGenerateResult>(`${base(draftId)}/ai-generate`, data),

  aiOptimize: (draftId: string, data: { skillMarkdown?: string; outputSchema?: Record<string, unknown> }) =>
    post<AIOptimizeResult>(`${base(draftId)}/ai-optimize`, data),

  getScenarios: (draftId: string) =>
    get<{ items: TriggerScenario[]; total: number }>(`${base(draftId)}/trigger-scenarios`),

  createScenario: (draftId: string, data: { name: string; description?: string; keywords?: string[]; priority?: string; preconditions?: string[] }) =>
    post<TriggerScenario>(`${base(draftId)}/trigger-scenarios`, data),

  updateScenario: (draftId: string, scenarioId: string, data: Partial<TriggerScenario>) =>
    put<TriggerScenario>(`${base(draftId)}/trigger-scenarios/${encodeURIComponent(scenarioId)}`, data),

  deleteScenario: (draftId: string, scenarioId: string) =>
    del(`${base(draftId)}/trigger-scenarios/${encodeURIComponent(scenarioId)}`),

  getDependencies: (draftId: string) =>
    get<{ items: SkillDependency[]; total: number }>(`${base(draftId)}/dependencies`),

  addDependency: (draftId: string, data: { versionId: string; relationType?: string; required?: boolean }) =>
    post<{ dependencies: SkillDependency[]; draft: { revision: number } }>(`${base(draftId)}/dependencies`, data),

  removeDependency: (draftId: string, versionId: string) =>
    del<{ dependencies: SkillDependency[]; draft: { revision: number } }>(`${base(draftId)}/dependencies/${encodeURIComponent(versionId)}`),

  getDependencyClosure: (draftId: string) =>
    get<DependencyClosureResult>(`${base(draftId)}/dependency-closure`),

  getFixtures: (draftId: string) =>
    get<{ items: RegressionFixture[]; nextCursor: string | null }>(`${base(draftId)}/regression-fixtures`),

  createFixture: (draftId: string, data: { name: string; description?: string; fixedInput?: Record<string, unknown>; expectedOutput?: Record<string, unknown>; forbiddenStrings?: string[]; qualityThreshold?: number }) =>
    post<RegressionFixture>(`${base(draftId)}/regression-fixtures`, data),

  deleteFixture: (draftId: string, fixtureId: string) =>
    del(`${base(draftId)}/regression-fixtures/${encodeURIComponent(fixtureId)}`),

  runRegression: (draftId: string, fixtureId: string) =>
    post<RegressionRunResult>(`${base(draftId)}/run-regression`, { fixtureId }),

  getMutexRules: (draftId: string) =>
    get<{ items: MutexRule[]; total: number }>(`${base(draftId)}/mutex-rules`),

  createMutexRule: (draftId: string, data: { targetSkillId: string; reason?: string }) =>
    post<MutexRule>(`${base(draftId)}/mutex-rules`, data),

  deleteMutexRule: (draftId: string, ruleId: string) =>
    del(`${base(draftId)}/mutex-rules/${encodeURIComponent(ruleId)}`),

  validate: (draftId: string) =>
    post<ValidationResult>(`${base(draftId)}/validate`, {}),
};
