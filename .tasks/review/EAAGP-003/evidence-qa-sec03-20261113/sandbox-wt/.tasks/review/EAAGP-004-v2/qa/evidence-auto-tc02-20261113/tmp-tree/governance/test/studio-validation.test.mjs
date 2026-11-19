import test from 'node:test';
import assert from 'node:assert/strict';
import { generateModelingArtifacts, runFixtureValidation, validateJsonSchema, validateStudioContent } from '../src/studio-validation.ts';

const source = { studio: 'test', studioValidationRequired: true };

test('JSON Schema validates nested required fields and boundaries', () => {
  const schema = { type: 'object', required: ['id', 'items'], properties: { id: { type: 'string', maxLength: 3 }, items: { type: 'array', items: { type: 'integer', minimum: 1 } } }, additionalProperties: false };
  assert.deepEqual(validateJsonSchema(schema, { id: 'a', items: [1, 2] }), []);
  assert.ok(validateJsonSchema(schema, { id: 'long', items: [0], extra: true }).length >= 3);
});

test('Tool fixture is deterministic and never represents a production call', () => {
  const content = { schema: { runtimeToolName: 'read', description: 'Read governed quality records', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }, outputSchema: { type: 'object', required: ['items'], properties: { items: { type: 'array' } } }, timeoutMs: 10000, risk: 'read-only' }, deps: [], acl: {}, source };
  assert.ok(validateStudioContent('tool', content).every((item) => item.passed));
  const result = runFixtureValidation('tool', content, { fixtureInput: { id: 'A-1' }, fixtureOutput: { items: [] } });
  assert.ok(result.checks.every((item) => item.passed));
  assert.equal(result.output.externalSystemCalled, false);
  assert.equal(result.output.modelInvoked, false);
});

test('Ontology validation blocks unreviewed semantic mappings', () => {
  const content = { schema: { meta: { name: 'quality', domain: 'qms', compatibility: 'additive-only' }, roles: [{ name: 'reader', permissions: ['quality.read'] }], objectTypes: [{ name: 'Anomaly', source: 'qms.anomaly', identity: 'id', properties: [], links: [], permission: { read: 'quality.read' } }], functions: [], actions: [], mappings: [{ id: 'm1', source: 'qms.anomaly.id', target: 'quality:Anomaly.id', relation: 'exactMatch' }] }, deps: [], acl: {}, source };
  assert.equal(validateStudioContent('ontology', content).find((item) => item.key === 'mappingReview').passed, false);
  assert.ok(validateStudioContent('ontology', content, { reviews: { m1: 'confirmed' } }).every((item) => item.passed));
});

test('Modeling separates facts, contract, ontology, constraints and mappings', () => {
  const generated = generateModelingArtifacts({ tables: [{ name: 'qms.anomaly', columns: [{ name: 'anomaly_id', type: 'varchar', nullable: false, primaryKey: true, maxLength: 32 }, { name: 'occurred_at', type: 'timestamp', nullable: false }] }] });
  assert.equal(generated.jsonSchema.required[0], 'anomalyId');
  assert.equal(generated.ontology.objectTypes[0].name, 'Anomaly');
  assert.equal(generated.candidates.length, 2);
  assert.ok(generated.candidates.every((item) => item.decision === 'pending' && item.confidence === null));
  assert.equal(generated.shacl.targetClasses[0], 'Anomaly');
  assert.equal(generated.r2rml.mappings.length, 2);
});
