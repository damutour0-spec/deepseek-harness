/**
 * EAAGP-001 S4 方向性兼容检查（backward／forward／full）。
 *
 * 语义（adr-contract-drafts.md D-AST-03 决策 2／Schema 验证结果）：
 *   - subjectVersionId 是基线 Schema，candidateVersionId 是候选 Schema；
 *   - backward：候选 Schema 能读取基线 Schema 产生的数据（新消费者读旧生产者）；
 *   - forward：基线 Schema 能读取候选 Schema 产生的数据（旧消费者读新生产者）；
 *   - full = backward AND forward；
 *   - 结论必须带结构化 pathDiff 与 machine-readable reasonCode，不可只返回布尔值。
 *
 * 同一变更在 backward／forward 下会有不同结论，例如“新增 required 字段”：
 *   - backward 不兼容（旧数据没有该字段，新消费者拒绝）；
 *   - forward 兼容（旧消费者可以忽略该字段）。
 */
import { collectFieldPaths, FieldEntry } from './validator.js';

export type CompatibilityMode = 'backward' | 'forward' | 'full';
export type UsageDirection = 'consumer_reads_producer' | 'producer_reads_consumer';
export type ChangeCompatibility = 'compatible' | 'incompatible';

export interface PathDiffEntry {
  path: string;
  changeType: string;
  compatibility: ChangeCompatibility;
  reasonCode: string;
  backwardCompatible: boolean;
  forwardCompatible: boolean;
  optional?: boolean;
  requiredAdded?: boolean;
  before?: unknown;
  after?: unknown;
  fields?: string[];
}

export interface CompatibilityResult {
  mode: CompatibilityMode;
  usageDirection: UsageDirection;
  result: 'compatible' | 'incompatible';
  compatible: boolean;
  pathDiff: PathDiffEntry[];
  reasonCodes: string[];
  directional: { backward: { compatible: boolean }; forward: { compatible: boolean } };
  fieldCount: number;
}

interface RawChange {
  path: string;
  changeType: string;
  subject?: FieldEntry;
  candidate?: FieldEntry;
  fields?: string[];
  optional?: boolean;
  requiredAdded?: boolean;
  before?: unknown;
  after?: unknown;
  subjectAllowsAdditional: boolean;
  candidateAllowsAdditional: boolean;
}

function allowsAdditional(entry: FieldEntry | undefined): boolean {
  const value = entry?.node?.additionalProperties;
  return value !== false;
}

function typeSet(entry: FieldEntry | undefined): string[] | null {
  const raw = entry?.node?.type;
  if (typeof raw === 'string') return [raw];
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) return raw as string[];
  if (!entry) return null;
  if (entry.node.properties) return ['object'];
  if (entry.node.items) return ['array'];
  return null;
}

function subset(part: string[] | null, whole: string[] | null): boolean {
  if (whole === null || part === null) return true;
  return part.every((item) => whole.includes(item) || (item === 'integer' && whole.includes('number')));
}

function enumValues(entry: FieldEntry | undefined): unknown[] | null {
  const value = entry?.node?.enum;
  return Array.isArray(value) ? value : null;
}

function enumSubset(part: unknown[] | null, whole: unknown[] | null): boolean {
  if (whole === null || part === null) return true;
  const wholeSet = new Set(whole.map((item) => JSON.stringify(item)));
  return part.every((item) => wholeSet.has(JSON.stringify(item)));
}

function constraintFields(subject: FieldEntry, candidate: FieldEntry): string[] {
  const fields: string[] = [];
  for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'format']) {
    if (JSON.stringify(subject.node?.[key]) !== JSON.stringify(candidate.node?.[key])) fields.push(key);
  }
  return fields;
}

function tighter(subjectEntry: FieldEntry, candidateEntry: FieldEntry, direction: 'backward' | 'forward'): boolean {
  const subject = subjectEntry.node ?? {};
  const candidate = candidateEntry.node ?? {};
  const tighterMin = (lowKey: 'minimum' | 'minLength', highKey: 'maximum' | 'maxLength'): boolean => {
    const sLow = subject[lowKey];
    const cLow = candidate[lowKey];
    if (cLow !== undefined && sLow === undefined) return true;
    if (cLow !== undefined && sLow !== undefined && typeof cLow === 'number' && typeof sLow === 'number' && cLow > sLow) return true;
    const sHigh = subject[highKey];
    const cHigh = candidate[highKey];
    if (cHigh !== undefined && sHigh === undefined) return true;
    if (cHigh !== undefined && sHigh !== undefined && typeof cHigh === 'number' && typeof sHigh === 'number' && cHigh < sHigh) return true;
    if (JSON.stringify(subject.pattern) !== JSON.stringify(candidate.pattern)) {
      if (candidate.pattern !== undefined) return true;
    }
    if (JSON.stringify(subject.format) !== JSON.stringify(candidate.format)) {
      if (candidate.format !== undefined && subject.format !== candidate.format) return true;
    }
    return false;
  };
  if (direction === 'backward') return tighterMin('minimum', 'maximum') || tighterMin('minLength', 'maxLength');
  // forward：基线（旧消费者）是否比候选更严格；与 backward 对称。
  return tighterMin('minLength', 'maxLength') || tighterMin('minimum', 'maximum');
}

function detectChanges(subjectSchema: unknown, candidateSchema: unknown): RawChange[] {
  const subject = collectFieldPaths(subjectSchema);
  const candidate = collectFieldPaths(candidateSchema);
  const changes: RawChange[] = [];
  const paths = new Set([...subject.keys(), ...candidate.keys()]);
  for (const path of paths) {
    const s = subject.get(path);
    const c = candidate.get(path);
    const parentPath = s?.parentPath ?? c?.parentPath ?? null;
    const subjectParent = parentPath ? subject.get(parentPath) : undefined;
    const candidateParent = parentPath ? candidate.get(parentPath) : undefined;
    if (!s && c) {
      changes.push({
        path, changeType: 'property_added', candidate: c,
        optional: !c.required, requiredAdded: c.required,
        after: c.node, subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
      continue;
    }
    if (s && !c) {
      changes.push({
        path, changeType: 'property_removed', subject: s,
        optional: !s.required, before: s.node,
        subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
      continue;
    }
    if (!s || !c) continue;
    if (s.required !== c.required) {
      changes.push({
        path, changeType: s.required ? 'required_removed' : 'required_added', subject: s, candidate: c,
        before: { required: s.required }, after: { required: c.required },
        subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
    }
    if (JSON.stringify(typeSet(s)) !== JSON.stringify(typeSet(c))) {
      changes.push({
        path, changeType: 'type_changed', subject: s, candidate: c,
        before: typeSet(s), after: typeSet(c),
        subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
    }
    if (JSON.stringify(enumValues(s)) !== JSON.stringify(enumValues(c))) {
      changes.push({
        path, changeType: 'enum_changed', subject: s, candidate: c,
        before: enumValues(s), after: enumValues(c),
        subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
    }
    if (JSON.stringify(s.node?.const) !== JSON.stringify(c.node?.const) && (s.node?.const !== undefined || c.node?.const !== undefined)) {
      changes.push({
        path, changeType: 'const_changed', subject: s, candidate: c,
        before: s.node?.const, after: c.node?.const,
        subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
    }
    const fields = constraintFields(s, c);
    if (fields.length) {
      changes.push({
        path, changeType: 'constraints_changed', subject: s, candidate: c, fields,
        before: Object.fromEntries(fields.map((field) => [field, s.node?.[field]])),
        after: Object.fromEntries(fields.map((field) => [field, c.node?.[field]])),
        subjectAllowsAdditional: allowsAdditional(subjectParent), candidateAllowsAdditional: allowsAdditional(candidateParent),
      });
    }
    if (allowsAdditional(s) !== allowsAdditional(c)) {
      const subjectParentAllows = allowsAdditional(s);
      const candidateParentAllows = allowsAdditional(c);
      changes.push({
        path, changeType: 'additional_properties_changed', subject: s, candidate: c,
        before: { additionalProperties: s.node?.additionalProperties }, after: { additionalProperties: c.node?.additionalProperties },
        subjectAllowsAdditional: subjectParentAllows, candidateAllowsAdditional: candidateParentAllows,
      });
    }
  }
  return changes;
}

function evaluateChange(change: RawChange): { backward: boolean; forward: boolean; reasonCode: string } {
  const s = change.subject;
  const c = change.candidate;
  switch (change.changeType) {
    case 'property_added': {
      const backward = !change.requiredAdded;
      const forward = change.subjectAllowsAdditional;
      return { backward, forward, reasonCode: backward ? (forward ? 'OPTIONAL_FIELD_ADDED' : 'FIELD_ADDED_CONSUMER_REJECTS_UNKNOWN') : 'CONSUMER_INPUT_REQUIRED_ADDED' };
    }
    case 'property_removed': {
      const backward = change.candidateAllowsAdditional;
      const forward = !s?.required;
      return { backward, forward, reasonCode: backward ? (forward ? 'OPTIONAL_FIELD_REMOVED' : 'PRODUCER_MAY_OMIT_REQUIRED_FIELD') : 'CANDIDATE_REJECTS_EXISTING_FIELD' };
    }
    case 'required_added':
      return { backward: false, forward: true, reasonCode: 'CONSUMER_INPUT_REQUIRED_ADDED' };
    case 'required_removed':
      return { backward: true, forward: false, reasonCode: 'PRODUCER_REQUIRED_FIELD_REMOVED' };
    case 'type_changed': {
      const backward = subset(typeSet(s), typeSet(c));
      const forward = subset(typeSet(c), typeSet(s));
      return { backward, forward, reasonCode: backward ? 'TYPE_WIDENED' : 'TYPE_NARROWED' };
    }
    case 'enum_changed': {
      const backward = enumSubset(enumValues(s), enumValues(c));
      const forward = enumSubset(enumValues(c), enumValues(s));
      return { backward, forward, reasonCode: backward ? 'ENUM_WIDENED' : 'ENUM_NARROWED' };
    }
    case 'const_changed': {
      const same = JSON.stringify(s?.node?.const) === JSON.stringify(c?.node?.const);
      return { backward: same, forward: same, reasonCode: same ? 'CONST_UNCHANGED' : 'CONST_CHANGED' };
    }
    case 'constraints_changed': {
      const backward = !tighter(s!, c!, 'backward');
      const forward = !tighter(c!, s!, 'forward');
      return { backward, forward, reasonCode: backward ? (forward ? 'CONSTRAINTS_LOOSENED' : 'CONSTRAINTS_TIGHTENED_FOR_CONSUMER') : 'CONSTRAINTS_TIGHTENED' };
    }
    case 'additional_properties_changed': {
      const backward = !(change.candidateAllowsAdditional === false && change.subjectAllowsAdditional !== false);
      const forward = !(change.subjectAllowsAdditional === false && change.candidateAllowsAdditional !== false);
      return { backward, forward, reasonCode: backward ? (forward ? 'ADDITIONAL_PROPERTIES_CHANGED' : 'ADDITIONAL_PROPERTIES_WIDENED') : 'ADDITIONAL_PROPERTIES_TIGHTENED' };
    }
    default:
      return { backward: true, forward: true, reasonCode: 'UNCLASSIFIED_CHANGE' };
  }
}

export function evaluateCompatibility(input: {
  subjectSchema: unknown;
  candidateSchema: unknown;
  mode: CompatibilityMode;
  usageDirection?: UsageDirection;
}): CompatibilityResult {
  const changes = detectChanges(input.subjectSchema, input.candidateSchema);
  const pathDiff: PathDiffEntry[] = changes.map((change) => {
    const evaluated = evaluateChange(change);
    const compatible = input.mode === 'backward' ? evaluated.backward
      : input.mode === 'forward' ? evaluated.forward
        : evaluated.backward && evaluated.forward;
    return {
      path: change.path,
      changeType: change.changeType,
      compatibility: compatible ? 'compatible' : 'incompatible',
      reasonCode: evaluated.reasonCode,
      backwardCompatible: evaluated.backward,
      forwardCompatible: evaluated.forward,
      ...(change.optional !== undefined ? { optional: change.optional } : {}),
      ...(change.requiredAdded !== undefined ? { requiredAdded: change.requiredAdded } : {}),
      ...(change.before !== undefined ? { before: change.before } : {}),
      ...(change.after !== undefined ? { after: change.after } : {}),
      ...(change.fields ? { fields: change.fields } : {}),
    } satisfies PathDiffEntry;
  });
  const backwardCompatible = pathDiff.every((item) => item.backwardCompatible);
  const forwardCompatible = pathDiff.every((item) => item.forwardCompatible);
  const compatible = input.mode === 'backward' ? backwardCompatible : input.mode === 'forward' ? forwardCompatible : backwardCompatible && forwardCompatible;
  return {
    mode: input.mode,
    usageDirection: input.usageDirection ?? 'consumer_reads_producer',
    result: compatible ? 'compatible' : 'incompatible',
    compatible,
    pathDiff,
    reasonCodes: [...new Set(pathDiff.filter((item) => item.compatibility === 'incompatible').map((item) => item.reasonCode))],
    directional: { backward: { compatible: backwardCompatible }, forward: { compatible: forwardCompatible } },
    fieldCount: Math.max(0, collectFieldPaths(input.candidateSchema).size - 1),
  };
}
