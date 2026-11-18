export type StudioCheck = { key: string; passed: boolean; message: string; warning?: boolean };
export type StudioContent = { schema?: any; deps?: Array<{ versionId?: string } | string>; acl?: Record<string, unknown>; source?: Record<string, unknown> };

const check = (key: string, passed: boolean, message: string, warning = false): StudioCheck => ({ key, passed, message, ...(warning ? { warning: true } : {}) });
const object = (value: unknown) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const exact = (value: unknown) => typeof value === 'string' && value.includes('@') && !/@(latest|stable)$/i.test(value);

export function validateJsonSchema(schema: any, value: unknown, path = '$'): string[] {
  if (!object(schema)) return [`${path}: schema must be an object`];
  const errors: string[] = [];
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const matches = (type: string) => type === 'object' ? object(value)
    : type === 'array' ? Array.isArray(value)
      : type === 'string' ? typeof value === 'string'
        : type === 'integer' ? Number.isInteger(value)
          : type === 'number' ? typeof value === 'number' && Number.isFinite(value)
            : type === 'boolean' ? typeof value === 'boolean'
              : type === 'null' ? value === null : true;
  if (types.length && !types.some(matches)) errors.push(`${path}: expected ${types.join('|')}`);
  if (schema.enum && !schema.enum.some((item: unknown) => JSON.stringify(item) === JSON.stringify(value))) errors.push(`${path}: value is outside enum`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: shorter than minLength`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: longer than maxLength`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: below minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: above maximum`);
  }
  if (object(value)) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (record[key] === undefined) errors.push(`${path}.${key}: required`);
    for (const [key, child] of Object.entries(schema.properties ?? {})) if (record[key] !== undefined) errors.push(...validateJsonSchema(child, record[key], `${path}.${key}`));
    if (schema.additionalProperties === false) for (const key of Object.keys(record)) if (!object(schema.properties?.[key])) errors.push(`${path}.${key}: additional property is forbidden`);
  }
  if (Array.isArray(value) && schema.items) value.forEach((item, index) => errors.push(...validateJsonSchema(schema.items, item, `${path}[${index}]`)));
  return errors;
}

function common(content: StudioContent): StudioCheck[] {
  const dependencies = content.deps ?? [];
  return [
    check('exactDependencies', dependencies.every((item) => exact(typeof item === 'string' ? item : item.versionId)), '所有生产依赖必须固定 AssetVersion，禁止 latest/stable'),
    check('aclDeclared', object(content.acl), '草稿必须显式保存 ACL 对象，空对象表示未授予额外范围'),
    check('sourceDeclared', object(content.source) && Object.keys(content.source ?? {}).length > 0, '必须记录来源与工作室契约版本'),
  ];
}

export function validateStudioContent(kind: string, content: StudioContent, context: { reviews?: Record<string, string>; knowledgeDocumentCount?: number } = {}): StudioCheck[] {
  const schema = content.schema ?? {};
  const checks = common(content);
  if (kind === 'tool') {
    // Tool Studio 草稿把运行参数放在 runtimeConfig（riskLevel/timeoutMs）；
    // 历史夹具与外部调用方可能仍写入顶层 risk/timeoutMs。校验器同时接受两种既有契约，
    // 避免同一份草稿在通用校验与 Tool 专项校验之间得出相反结论。
    const runtimeConfig = object(schema.runtimeConfig) ? schema.runtimeConfig : {};
    const timeoutMs = schema.timeoutMs ?? runtimeConfig.timeoutMs;
    const risk = schema.risk ?? schema.riskLevel ?? runtimeConfig.riskLevel;
    checks.push(
      check('runtimeToolName', typeof schema.runtimeToolName === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(schema.runtimeToolName), 'Tool 必须声明合法且稳定的 DSH runtimeToolName'),
      check('toolDescription', typeof schema.description === 'string' && schema.description.trim().length >= 8, 'Tool 必须提供可读用途说明'),
      check('inputSchema', object(schema.inputSchema) && validateJsonSchema(schema.inputSchema, {}).every((item) => !item.endsWith('schema must be an object')), 'inputSchema 必须是 JSON Schema 对象'),
      check('outputSchema', object(schema.outputSchema), 'outputSchema 必须是 JSON Schema 对象'),
      check('timeout', Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 120000, 'timeoutMs 必须为 1–120000 的整数'),
      check('riskDeclared', ['read-only', 'managed-write', 'recommend-only'].includes(risk), '必须声明 read-only、managed-write 或 recommend-only 风险级别'),
    );
  } else if (kind === 'skill') {
    // SkillWorkspace 以 skillMarkdown 保存 SKILL.md 正文；历史契约使用 instructions。
    // 两者指向同一份不可变正文，校验器必须统一读取，否则保存成功的 Skill 恒为 FAIL。
    const instructions = typeof schema.instructions === 'string' ? schema.instructions : schema.skillMarkdown;
    checks.push(
      check('skillDescription', typeof schema.description === 'string' && schema.description.trim().length > 0, 'DSH Skill description 不能为空'),
      check('whenToUse', typeof schema.whenToUse === 'string' && schema.whenToUse.trim().length > 0, '必须声明 whenToUse 触发边界'),
      check('instructions', typeof instructions === 'string' && instructions.trim().length >= 40, 'SKILL.md 指令正文至少需要 40 个字符'),
      check('dependencyClosure', (content.deps ?? []).length > 0, 'Skill 必须显式固定至少一个 Tool、Knowledge 或 Schema 依赖；纯指令 Skill 也须固定输出契约'),
    );
  } else if (kind === 'ontology') {
    const objects = Array.isArray(schema.objectTypes) ? schema.objectTypes : [];
    const functions = Array.isArray(schema.functions) ? schema.functions : [];
    const actions = Array.isArray(schema.actions) ? schema.actions : [];
    const names = new Set(objects.map((item: any) => item.name));
    const permissions = new Set((schema.roles ?? []).flatMap((role: any) => role.permissions ?? []));
    const mappings = Array.isArray(schema.mappings) ? schema.mappings : [];
    checks.push(
      check('ontologyMeta', typeof schema.meta?.name === 'string' && typeof schema.meta?.domain === 'string' && schema.meta?.compatibility === 'additive-only', '本体 meta 必须声明 name/domain 与 additive-only'),
      check('objectTypes', objects.length > 0 && objects.every((item: any) => /^[A-Z][A-Za-z0-9]*$/.test(item.name) && item.source && item.identity && Array.isArray(item.properties)), '对象类型必须采用 PascalCase，并包含 source、identity 与 properties'),
      check('uniqueObjects', names.size === objects.length, '对象类型 URI 名称必须唯一'),
      check('linkReferences', objects.every((item: any) => (item.links ?? []).every((link: any) => names.has(link.to))), '对象链接不得引用未定义类型'),
      check('permissionReferences', [...objects.map((item: any) => item.permission?.read), ...functions.map((item: any) => item.permission), ...actions.map((item: any) => item.permission)].filter(Boolean).every((item: string) => permissions.has(item)), '所有权限点必须在 roles 中定义'),
      check('functionLimits', functions.every((item: any) => Number.isInteger(item.maxRows) && item.maxRows > 0 && item.impl), '只读函数必须设置 maxRows 与 impl'),
      check('actionCompensation', actions.every((item: any) => item.execution?.mode && item.compensation?.steps?.length > 0), '动作必须声明执行模式与补偿步骤'),
      check('mappingReview', mappings.every((item: any) => ['confirmed', 'rejected'].includes(context.reviews?.[mappingKey(item)] ?? 'pending')), '所有语义映射候选必须人工确认或拒绝'),
      check('confirmedMappingTargets', mappings.filter((item: any) => (context.reviews?.[mappingKey(item)] ?? 'pending') === 'confirmed').every((item: any) => typeof item.target === 'string' && item.target.includes(':')), '已确认映射必须引用稳定目标术语 URI'),
    );
  } else if (kind === 'knowledge') {
    checks.push(
      check('knowledgeDescription', typeof schema.description === 'string' && schema.description.trim().length > 0, '知识资产必须提供用途说明'),
      check('parserVersion', typeof schema.parserVersion === 'string' && schema.parserVersion.length > 0, '必须固定结构解析器版本'),
      check('chunkStrategy', object(schema.chunkStrategy) && Number.isInteger(schema.chunkStrategy.maxChars) && schema.chunkStrategy.maxChars >= 100, '必须声明确定性的证据切分策略'),
      check('knowledgeDocuments', (context.knowledgeDocumentCount ?? 0) > 0, '至少需要一份固定外部代次的真实导入文档'),
    );
  } else if (kind === 'mapping') {
    checks.push(check('mappingRules', Array.isArray(schema.mappings) && schema.mappings.every((item: any) => item.source && item.target && item.relation), '映射规格必须包含 source、target 与 relation'));
  } else if (kind === 'sourcemodel') {
    checks.push(check('structuralFacts', Array.isArray(schema.tables) && schema.tables.length > 0, 'SourceModel 必须包含可验证的表结构事实'));
  }
  return checks;
}

export function mappingKey(item: { id?: string; source: string; target: string }): string {
  return item.id ?? `${item.source}->${item.target}`;
}

export function runFixtureValidation(kind: string, content: StudioContent, input: any): { checks: StudioCheck[]; output: Record<string, unknown> } {
  const schema = content.schema ?? {};
  const checks: StudioCheck[] = [];
  if (kind === 'tool') {
    const inputErrors = validateJsonSchema(schema.inputSchema, input.fixtureInput);
    const outputErrors = validateJsonSchema(schema.outputSchema, input.fixtureOutput);
    checks.push(
      check('fixtureInputSchema', inputErrors.length === 0, inputErrors.join('；') || '固定输入符合 inputSchema'),
      check('fixtureOutputSchema', outputErrors.length === 0, outputErrors.join('；') || '固定输出符合 outputSchema'),
      check('productionIsolation', input.productionEndpoint === undefined, '固定夹具运行不得携带生产 endpoint，也未调用外部 Tool'),
    );
    return { checks, output: fixtureResult(kind, input, { inputErrors, outputErrors }) };
  }
  const contractErrors = validateStudioContent(kind, content).filter((item) => !item.passed && !item.warning);
  const fixtureText = typeof input.fixtureOutput === 'string' ? input.fixtureOutput : JSON.stringify(input.fixtureOutput ?? '');
  const forbidden = Array.isArray(input.forbiddenStrings) ? input.forbiddenStrings : [];
  const forbiddenHits = forbidden.filter((item: unknown) => typeof item === 'string' && item && fixtureText.includes(item));
  const outputErrors = schema.outputSchema ? validateJsonSchema(schema.outputSchema, input.fixtureOutput) : [];
  checks.push(
    check('draftContract', contractErrors.length === 0, contractErrors.map((item) => item.key).join('、') || '草稿契约与精确依赖校验通过'),
    check('fixtureOutputSchema', outputErrors.length === 0, outputErrors.join('；') || '固定输出符合声明的 outputSchema'),
    check('forbiddenContent', forbiddenHits.length === 0, forbiddenHits.length ? `固定输出包含禁止内容：${forbiddenHits.join('、')}` : '固定输出未命中禁止内容规则'),
    check('notModelEvaluation', true, '本结果只验证固定夹具与程序规则，不代表模型质量或业务效果'),
  );
  return { checks, output: fixtureResult(kind, input, { contractErrors, outputErrors, forbiddenHits }) };
}

function fixtureResult(kind: string, input: any, detail: unknown) {
  return {
    executionMode: 'deterministic-fixture',
    externalSystemCalled: false,
    modelInvoked: false,
    fixtureDigestInput: input.fixtureInput ?? null,
    fixtureDigestOutput: input.fixtureOutput ?? null,
    detail,
    note: kind === 'tool' ? '仅校验固定 Tool 请求与响应，不是生产连接测试' : '仅校验固定 Skill 回归夹具，不是模型质量评估',
  };
}

function camel(value: string) {
  const result = value.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
  return result.charAt(0).toLowerCase() + result.slice(1);
}
function pascal(value: string) {
  const part = value.split('.').at(-1) ?? value;
  const result = camel(part);
  return result.charAt(0).toUpperCase() + result.slice(1);
}
function jsonType(type: string) {
  if (/int|number|numeric|decimal|double|float/i.test(type)) return /int/i.test(type) ? 'integer' : 'number';
  if (/bool/i.test(type)) return 'boolean';
  if (/date|time/i.test(type)) return 'string';
  return 'string';
}

export function generateModelingArtifacts(facts: any) {
  const tables = Array.isArray(facts?.tables) ? facts.tables : [];
  if (!tables.length) throw { status: 422, code: 'STRUCTURAL_FACTS_REQUIRED', message: 'facts.tables is required' };
  const first = tables[0];
  const properties = Object.fromEntries((first.columns ?? []).map((column: any) => {
    const definition: any = { type: jsonType(String(column.type ?? 'string')) };
    if (column.maxLength) definition.maxLength = Number(column.maxLength);
    if (/date|time/i.test(String(column.type))) definition.format = 'date-time';
    return [camel(column.name), definition];
  }));
  const jsonSchema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', additionalProperties: false,
    required: (first.columns ?? []).filter((column: any) => column.nullable === false).map((column: any) => camel(column.name)), properties,
  };
  const objectTypes = tables.map((table: any) => ({
    name: pascal(table.name), description: table.description ?? `由 ${table.name} 结构事实生成的候选领域对象`, source: table.name,
    identity: camel(table.columns?.find((column: any) => column.primaryKey)?.name ?? table.columns?.[0]?.name ?? 'id'),
    properties: (table.columns ?? []).map((column: any) => ({ name: camel(column.name), type: jsonType(String(column.type ?? 'string')), description: column.description ?? undefined })),
    links: [], permission: { read: 'ontology.read' },
  }));
  const ontology = { meta: { name: 'modeling_candidate', domain: 'imported', version: '0.1.0', compatibility: 'additive-only' }, roles: [{ name: 'reader', permissions: ['ontology.read'] }], objectTypes, functions: [], actions: [] };
  const candidates = tables.flatMap((table: any) => (table.columns ?? []).map((column: any) => ({
    id: `${table.name}.${column.name}`, source: `${table.name}.${column.name}`, target: `imported:${pascal(table.name)}.${camel(column.name)}`,
    relation: 'datatype property', confidence: null, evidence: ['确定性名称转换', `数据库类型 ${column.type}`, column.description ?? '无列注释'], decision: 'pending', generator: 'deterministic-relational-candidate-v1',
  })));
  const shacl = { targetClasses: objectTypes.map((item: any) => item.name), constraints: objectTypes.flatMap((item: any) => item.properties.map((property: any) => ({ target: item.name, path: property.name, minCount: (first.columns ?? []).find((column: any) => camel(column.name) === property.name && column.nullable === false) ? 1 : 0 }))) };
  const r2rml = { mappings: candidates.map((item: any) => ({ source: item.source, target: item.target, reviewKey: item.id })) };
  return { jsonSchema, ontology, shacl, r2rml, candidates };
}
