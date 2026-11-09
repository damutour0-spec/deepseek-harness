export interface SkillContent {
  description: string;
  whenToUse: string;
  skillMarkdown: string;
  outputSchema: Record<string, unknown>;
  displayName: string;
  owner: string;
  tags: string[];
}

export interface TriggerScenario {
  id: string;
  draftId: string;
  name: string;
  description?: string;
  keywords: string[];
  priority: 'low' | 'medium' | 'high';
  preconditions?: string[];
  createdBy: string | null;
  createdAt: string;
}

export interface SkillDependency {
  versionId: string;
  assetId?: string;
  kind?: string;
  status?: string;
  relationType?: string;
  required?: boolean;
}

export interface DependencyClosureResult {
  draftId: string;
  directDependencies: number;
  totalDependencies: number;
  resolved: Array<{ versionId: string; assetId: string; kind: string; status: string }>;
  missing: string[];
  transitiveClosure: string[];
  topologicalOrder: string[];
  hasCycle: boolean;
  cycleMembers: string[];
  closureDepth: number;
  isComplete: boolean;
  checkedAt: string;
}

export interface RegressionFixture {
  id: string;
  draftId: string;
  name: string;
  description?: string;
  fixedInput: Record<string, unknown>;
  expectedOutput: Record<string, unknown>;
  forbiddenStrings: string[];
  qualityThreshold: number;
  createdBy: string | null;
  createdAt: string;
}

export interface RegressionRunResult {
  testRun: { id: string; status: string; draftRevision: number };
  checks: Array<{ key: string; passed: boolean; message: string; warning?: boolean }>;
  output: Record<string, unknown>;
}

export interface MutexRule {
  id: string;
  draftId: string;
  targetSkillId: string;
  reason?: string;
  createdBy: string | null;
  createdAt: string;
}

export interface ValidationResult {
  id: string;
  draftId: string;
  draftRevision: number;
  studioKind: string;
  contentDigest: string;
  validatorVersion: string;
  status: 'passed' | 'failed';
  checks: Array<{ key: string; passed: boolean; message: string; warning?: boolean }>;
  statistics?: { scenarioCount: number; fixtureCount: number; mutexCount: number };
  createdBy: string | null;
  createdAt: string;
}

export interface AIGenerateResult {
  aiTask: { id: string; status: string; output?: { skillMarkdown?: string; outputSchema?: Record<string, unknown> } };
  draft?: { revision: number };
}

export interface AIOptimizeResult {
  aiTask: { id: string; status: string };
  suggestions: Array<{ area: string; suggestion: string; priority: string }>;
  overallScore: number;
}

export interface SyntaxValidationResult {
  valid: boolean;
  errors: Array<{ line: number; message: string }>;
  warnings: Array<{ line: number; message: string }>;
}
