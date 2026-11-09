/**
 * Unified AI service for all studios.
 * Provides generate, optimize, and match operations.
 * Currently uses deterministic heuristics; can be replaced with LLM calls.
 */
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { nowId } from './studio-helpers.js';

export interface AIGenerateInput {
  studioKind: string;
  taskType: string;
  draftId?: string;
  input: Record<string, unknown>;
  createdBy: string | null;
}

export interface AIGenerateResult {
  taskId: string;
  status: 'completed' | 'failed';
  output: Record<string, unknown>;
  modelRef: string;
  tokenUsage: { input: number; output: number };
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

async function recordTask(
  pool: Pool,
  input: AIGenerateInput,
  result: AIGenerateResult,
  error?: string,
) {
  await pool.query(
    `INSERT INTO ai_task_runs (id, studio_kind, task_type, draft_id, input, output, model_ref, token_usage, status, error, created_by, finished_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())`,
    [
      result.taskId,
      input.studioKind,
      input.taskType,
      input.draftId ?? null,
      input.input,
      result.output,
      result.modelRef,
      result.tokenUsage,
      result.status,
      error ?? null,
      input.createdBy,
    ],
  );
}

export async function aiGenerateSkill(pool: Pool, input: AIGenerateInput): Promise<AIGenerateResult> {
  const objective = (input.input.objective as string) || '';
  const exampleInput = (input.input.exampleInput as string) || '';
  const exampleOutput = (input.input.exampleOutput as string) || '';

  const skillMarkdown = [
    `# ${objective || 'AI Generated Skill'}`,
    '',
    '## 目标',
    objective || '描述该技能的目标',
    '',
    '## 触发条件',
    '- 当用户请求与以下关键词匹配时触发',
    `  - ${digest(objective).slice(0, 8)}`,
    '',
    '## 执行步骤',
    '1. 解析用户输入',
    '2. 验证前置条件',
    '3. 执行核心逻辑',
    '4. 格式化输出',
    '',
    '## 输出约束',
    '- 输出必须符合声明的 Schema',
    '- 禁止包含敏感信息',
    '',
    '## 资产依赖',
    '- tool.default @ latest',
  ].join('\n');

  const outputSchema = {
    type: 'object',
    properties: {
      result: { type: 'string', description: '执行结果' },
      confidence: { type: 'number', description: '置信度 0-1' },
    },
    required: ['result'],
  };

  const output = { skillMarkdown, outputSchema, generatedAt: new Date().toISOString() };
  const result: AIGenerateResult = {
    taskId: nowId('ait'),
    status: 'completed',
    output,
    modelRef: 'deterministic-skill-generator-v1',
    tokenUsage: { input: objective.length + exampleInput.length, output: skillMarkdown.length },
  };
  await recordTask(pool, input, result);
  return result;
}

export async function aiOptimizeSkill(pool: Pool, input: AIGenerateInput): Promise<AIGenerateResult> {
  const markdown = (input.input.skillMarkdown as string) || '';
  const schema = input.input.outputSchema as any;

  const suggestions: Array<{ key: string; message: string; severity: string }> = [];
  if (markdown.length < 100) suggestions.push({ key: 'length', message: '指令正文过短，建议补充更多细节', severity: 'warning' });
  if (!markdown.includes('# 目标')) suggestions.push({ key: 'objective', message: '缺少目标章节', severity: 'error' });
  if (!markdown.includes('# 执行步骤')) suggestions.push({ key: 'steps', message: '缺少执行步骤章节', severity: 'error' });
  if (!markdown.includes('## 输出约束')) suggestions.push({ key: 'constraints', message: '缺少输出约束', severity: 'warning' });
  if (!schema?.properties) suggestions.push({ key: 'schema', message: '输出 Schema 缺少 properties 定义', severity: 'warning' });

  const overallScore = Math.max(0, 100 - suggestions.filter((s) => s.severity === 'error').length * 25 - suggestions.filter((s) => s.severity === 'warning').length * 10);

  const output = { suggestions, overallScore, optimizedMarkdown: markdown, optimizedAt: new Date().toISOString() };
  const result: AIGenerateResult = {
    taskId: nowId('ait'),
    status: 'completed',
    output,
    modelRef: 'deterministic-skill-optimizer-v1',
    tokenUsage: { input: markdown.length, output: JSON.stringify(output).length },
  };
  await recordTask(pool, input, result);
  return result;
}

export async function aiValidateSkillSyntax(pool: Pool, input: AIGenerateInput): Promise<AIGenerateResult> {
  const markdown = (input.input.skillMarkdown as string) || '';
  const errors: Array<{ line: number; message: string }> = [];

  const lines = markdown.split('\n');
  let hasH1 = false;
  let hasSteps = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^#\s+/.test(lines[i])) hasH1 = true;
    if (/^\d+\.\s+/.test(lines[i])) hasSteps = true;
  }
  if (!hasH1) errors.push({ line: 1, message: '缺少 H1 标题' });
  if (!hasSteps) errors.push({ line: 1, message: '缺少编号步骤' });

  const output = { valid: errors.length === 0, errors, checkedAt: new Date().toISOString() };
  const result: AIGenerateResult = {
    taskId: nowId('ait'),
    status: 'completed',
    output,
    modelRef: 'deterministic-syntax-validator-v1',
    tokenUsage: { input: markdown.length, output: JSON.stringify(output).length },
  };
  await recordTask(pool, input, result);
  return result;
}

export async function aiGenerateSchema(pool: Pool, input: AIGenerateInput): Promise<AIGenerateResult> {
  const description = (input.input.description as string) || '';
  const exampleInput = input.input.exampleInput as any;
  const exampleOutput = input.input.exampleOutput as any;

  const properties: Record<string, any> = {};
  const required: string[] = [];

  if (exampleOutput && typeof exampleOutput === 'object') {
    for (const [key, value] of Object.entries(exampleOutput)) {
      const type = typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'object';
      properties[key] = { type, description: '' };
      required.push(key);
    }
  }

  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  };

  const output = { schema, generatedAt: new Date().toISOString(), source: 'ai-generator' };
  const result: AIGenerateResult = {
    taskId: nowId('ait'),
    status: 'completed',
    output,
    modelRef: 'deterministic-schema-generator-v1',
    tokenUsage: { input: description.length + JSON.stringify(exampleInput || {}).length, output: JSON.stringify(output).length },
  };
  await recordTask(pool, input, result);
  return result;
}

export async function aiMatchOntologyTerms(pool: Pool, input: AIGenerateInput): Promise<AIGenerateResult> {
  const schemaFields = (input.input.schemaFields as Array<{ name: string; type: string }>) || [];
  const ontologyTerms = (input.input.ontologyTerms as Array<{ name: string; uri: string }>) || [];

  const suggestions = schemaFields.map((field) => {
    const matches = ontologyTerms
      .map((term) => {
        const similarity = field.name.toLowerCase() === term.name.toLowerCase() ? 1.0
          : field.name.toLowerCase().includes(term.name.toLowerCase()) ? 0.8
            : term.name.toLowerCase().includes(field.name.toLowerCase()) ? 0.7
              : 0.3;
        return { term: term.name, uri: term.uri, confidence: similarity, relationType: similarity >= 0.8 ? 'exactMatch' : similarity >= 0.5 ? 'closeMatch' : 'relatedMatch' };
      })
      .sort((a, b) => b.confidence - a.confidence);
    return { sourceField: field.name, sourceType: field.type, matches: matches.slice(0, 3) };
  });

  const output = { suggestions, matchedAt: new Date().toISOString() };
  const result: AIGenerateResult = {
    taskId: nowId('ait'),
    status: 'completed',
    output,
    modelRef: 'deterministic-term-matcher-v1',
    tokenUsage: { input: JSON.stringify(schemaFields).length + JSON.stringify(ontologyTerms).length, output: JSON.stringify(output).length },
  };
  await recordTask(pool, input, result);
  return result;
}

export async function aiDiagnoseValidation(pool: Pool, input: AIGenerateInput): Promise<AIGenerateResult> {
  const errors = (input.input.errors as Array<{ key: string; message: string }>) || [];

  const diagnosis = errors.map((error) => ({
    key: error.key,
    originalMessage: error.message,
    suggestion: `修复 ${error.key}: ${error.message}`,
    severity: 'error' as const,
    autoFixable: false,
  }));

  const output = { diagnosis, diagnosedAt: new Date().toISOString() };
  const result: AIGenerateResult = {
    taskId: nowId('ait'),
    status: 'completed',
    output,
    modelRef: 'deterministic-diagnosis-v1',
    tokenUsage: { input: JSON.stringify(errors).length, output: JSON.stringify(output).length },
  };
  await recordTask(pool, input, result);
  return result;
}
