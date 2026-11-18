// EAAGP-002 B 阶段：RoleDefinition 纯函数契约测试（无数据库）：
// canonical digest、If-Match/ETag、body 解析、definition 校验、409 field diff、API 投影。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalizeJson,
  definitionDigestOf,
  definitionEtag,
  definitionFieldDiff,
  extractRoleDefinitionBody,
  ifMatchMatches,
  parseIfMatchHeader,
  roleDefinitionActor,
  roleDefinitionView,
  sha256CanonicalDigest,
  validateRoleDefinition,
} from '../src/role-definitions.ts';

test('definitionDigestOf is canonical: key order does not change the digest', () => {
  const left = { name: '质量异常分析', roleKey: 'quality-anomaly', status: 'ACTIVE', description: 'x' };
  const right = { description: 'x', status: 'ACTIVE', roleKey: 'quality-anomaly', name: '质量异常分析' };
  assert.equal(definitionDigestOf(left), definitionDigestOf(right));
  assert.match(definitionDigestOf(left), /^sha256:[0-9a-f]{64}$/);
  assert.equal(definitionDigestOf(left), sha256CanonicalDigest(left));
  assert.notEqual(definitionDigestOf(left), definitionDigestOf({ ...left, roleKey: 'quality-anomaly-2' }));
  assert.equal(canonicalizeJson([1, undefined, 3]), '[1,null,3]');
  assert.equal(canonicalizeJson({ a: undefined, b: 1 }), '{"b":1}');
});

test('If-Match parses strong/weak/quoted/raw/wildcard and rejects malformed values', () => {
  assert.deepEqual(parseIfMatchHeader(undefined), { status: 'missing' });
  assert.deepEqual(parseIfMatchHeader('7'), { status: 'revisions', revisions: [7] });
  assert.deepEqual(parseIfMatchHeader('"7"'), { status: 'revisions', revisions: [7] });
  assert.deepEqual(parseIfMatchHeader('W/"7"'), { status: 'revisions', revisions: [7] });
  assert.deepEqual(parseIfMatchHeader('"7", "8"'), { status: 'revisions', revisions: [7, 8] });
  assert.deepEqual(parseIfMatchHeader('*'), { status: 'any' });
  assert.equal(parseIfMatchHeader('').status, 'invalid');
  assert.equal(parseIfMatchHeader('abc').status, 'invalid');
  assert.equal(parseIfMatchHeader('"rbr-role-7"').status, 'invalid');
  assert.equal(parseIfMatchHeader('"0"').status, 'invalid');
  assert.equal(ifMatchMatches(parseIfMatchHeader('"7"'), 7), true);
  assert.equal(ifMatchMatches(parseIfMatchHeader('"6"'), 7), false);
  assert.equal(ifMatchMatches(parseIfMatchHeader('*'), 999), true);
  assert.equal(definitionEtag(7), '"7"');
});

test('extractRoleDefinitionBody supports explicit definitionJson and direct RoleDefinition body', () => {
  const explicit = extractRoleDefinitionBody({
    definitionJson: { roleKey: 'k', name: 'n' }, expectedRevision: 4, definitionDigest: 'sha256:' + 'a'.repeat(64),
  });
  assert.equal(explicit.ok, true);
  assert.deepEqual(explicit.definition, { roleKey: 'k', name: 'n' });
  assert.equal(explicit.expectedRevision, 4);
  assert.equal(explicit.definitionDigest, 'sha256:' + 'a'.repeat(64));

  const direct = extractRoleDefinitionBody({ roleKey: 'k', name: 'n', revision: 3, expectedDefinitionRevision: 3 });
  assert.equal(direct.ok, true);
  assert.equal(direct.definition.expectedDefinitionRevision, undefined);
  assert.deepEqual(direct.definition, { roleKey: 'k', name: 'n', revision: 3 });
  assert.equal(direct.expectedRevision, 3);

  assert.equal(extractRoleDefinitionBody(undefined).ok, false);
  assert.equal(extractRoleDefinitionBody({ definitionJson: [] }).code, 'ROLE_DEFINITION_JSON_REQUIRED');
  assert.equal(extractRoleDefinitionBody({ definitionJson: { name: 'n' }, expectedRevision: 0 }).code, 'EXPECTED_REVISION_INVALID');
  assert.equal(extractRoleDefinitionBody({ definitionJson: { name: 'n' }, definitionDigest: 'nope' }).code, 'DEFINITION_DIGEST_INVALID');
});

test('validateRoleDefinition enforces editable fields, server-managed fields and status enum', () => {
  const previous = { id: 'role.a', tenantId: 'tenant-a', revision: 3, description: 'old', owner: 'u.owner', status: 'draft' };
  const ok = validateRoleDefinition({ roleKey: 'quality-anomaly', name: ' 质量异常分析 ', status: 'active' }, previous);
  assert.equal(ok.ok, true);
  assert.equal(ok.name, '质量异常分析');
  assert.equal(ok.roleKey, 'quality-anomaly');
  assert.equal(ok.status, 'ACTIVE');
  assert.equal(ok.description, 'old');
  assert.equal(ok.ownerPrincipalId, 'u.owner');
  assert.deepEqual(ok.definition, {
    roleKey: 'quality-anomaly', name: '质量异常分析', description: 'old', status: 'ACTIVE', ownerPrincipalId: 'u.owner',
  });

  assert.equal(validateRoleDefinition([], previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ name: 'n' }, previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ roleKey: 'k' }, previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ roleKey: 'k k', name: 'n' }, previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ roleKey: 'k', name: 'n', unknown: true }, previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ roleKey: 'k', name: 'n', status: 'PAUSED' }, previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ roleKey: 'k', name: 'n', orchestration: 'x' }, previous).code, 'ROLE_DEFINITION_INVALID');
  assert.equal(validateRoleDefinition({ roleKey: 'k', name: 'n', assetRequirements: {} }, previous).code, 'ROLE_DEFINITION_INVALID');

  const immutable = validateRoleDefinition({ roleKey: 'k', name: 'n', tenantId: 'tenant-b' }, previous);
  assert.equal(immutable.code, 'ROLE_DEFINITION_IMMUTABLE_FIELD');
  assert.equal(immutable.details.field, 'tenantId');

  const stale = validateRoleDefinition({ roleKey: 'k', name: 'n', revision: 2 }, previous);
  assert.equal(stale.code, 'REVISION_CONFLICT');
  assert.deepEqual(stale.details, { currentRevision: 3, submittedRevision: 2 });

  const create = validateRoleDefinition({ roleKey: 'k', name: 'n' });
  assert.equal(create.ok, true);
  assert.equal(create.status, 'DRAFT');
  assert.equal(create.description, '');
  assert.equal(create.ownerPrincipalId, null);
});

test('definitionFieldDiff returns stable top-level before/after changes', () => {
  const diff = definitionFieldDiff(
    { name: 'old', description: 'same', status: 'DRAFT' },
    { name: 'new', description: 'same', status: 'ACTIVE', roleKey: 'k' },
  );
  assert.deepEqual(diff, [
    { path: 'name', before: 'old', after: 'new' },
    { path: 'roleKey', before: null, after: 'k' },
    { path: 'status', before: 'DRAFT', after: 'ACTIVE' },
  ]);
  assert.deepEqual(definitionFieldDiff({ a: [1, 2] }, { a: [1, 2] }), []);
  assert.deepEqual(definitionFieldDiff({ a: { x: 1 } }, { a: { x: 2 } }), [{ path: 'a', before: { x: 1 }, after: { x: 2 } }]);
});

test('roleDefinitionView projects legacy lowercase status and revision, with null server principals when unknown', () => {
  const view = roleDefinitionView({
    id: 'role.legacy', name: 'legacy', description: null, owner: 'u.owner', tenant_id: 'tenant-a',
    status: 'active', definition_json: {}, revision: '1', definition_digest: null, role_key: null,
    created_by: null, updated_by: 'dev', created_at: new Date('2026-11-18T00:00:00Z'), updated_at: '2026-11-18T01:00:00Z',
  });
  assert.equal(view.status, 'ACTIVE');
  assert.equal(view.revision, 1);
  assert.deepEqual(view.definitionJson, {});
  assert.equal(view.definitionDigest, definitionDigestOf({}));
  assert.equal(view.createdBy, null);
  assert.deepEqual(view.updatedBy, { kind: 'human', subjectId: 'dev' });
  assert.equal(view.createdAt, '2026-11-18T00:00:00.000Z');
  assert.equal(view.updatedAt, '2026-11-18T01:00:00Z');

  const service = roleDefinitionView({
    id: 'role.s', name: 's', description: '', owner: null, tenant_id: 'tenant-a', status: 'DRAFT',
    definition_json: { roleKey: 's', name: 's', description: '', status: 'DRAFT' }, revision: 2,
    definition_digest: 'sha256:' + 'b'.repeat(64), role_key: 's', created_by: 'service:sec',
    updated_by: 'node:node-1', created_at: null, updated_at: null,
  });
  assert.deepEqual(service.createdBy, { kind: 'service', subjectId: 'sec' });
  assert.deepEqual(service.updatedBy, { kind: 'node', subjectId: 'node-1' });
});

test('roleDefinitionActor uses authenticated identity, never request body', () => {
  assert.equal(roleDefinitionActor({ userId: 'u.1' }), 'u.1');
  assert.equal(roleDefinitionActor({ serviceId: 'sec' }), 'service:sec');
  assert.equal(roleDefinitionActor({ nodeId: 'node-1' }), 'node:node-1');
  const previous = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'true';
  assert.equal(roleDefinitionActor(undefined), 'dev');
  if (previous === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previous;
});
