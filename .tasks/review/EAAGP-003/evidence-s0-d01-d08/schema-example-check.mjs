// Usage (repo root): node .tasks/review/EAAGP-003/evidence-s0-d01-d08/schema-example-check.mjs
// Read-only replica of .tasks/review/validation/run_validation.py `validate()` for the parts the
// EAAGP-003 schema uses (required/properties/additionalProperties/type/enum/const/pattern/minLength/
// minItems/uniqueItems/items). Used to prove the new $defs.authorizationRequest example validates
// without executing the python job (which writes validation/results artifacts).
import { readFileSync } from 'node:fs';

const dir = '.tasks/review/EAAGP-003/';
const schema = JSON.parse(readFileSync(`${dir}data-contracts.schema.json`, 'utf8'));
const example = JSON.parse(readFileSync(`${dir}data-examples.json`, 'utf8'));

const canonical = (value) => JSON.stringify(value, Object.keys(value ?? {}).sort());
const typeOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

function validate(instance, node, root, path, errors) {
  if (node.$ref) {
    const target = node.$ref.replace('#/$defs/', '');
    return validate(instance, root.$defs[target], root, path, errors);
  }
  if (node.const !== undefined && JSON.stringify(instance) !== JSON.stringify(node.const)) errors.push(`${path}: expected const ${JSON.stringify(node.const)}`);
  if (node.enum && !node.enum.some((item) => JSON.stringify(item) === JSON.stringify(instance))) errors.push(`${path}: not in enum`);
  if (node.type) {
    const allowed = Array.isArray(node.type) ? node.type : [node.type];
    const matches = allowed.some((entry) => (entry === 'integer' ? Number.isInteger(instance) : entry === 'number' ? typeof instance === 'number' : entry === typeOf(instance)));
    if (!matches) errors.push(`${path}: type ${typeOf(instance)} not in ${allowed.join('|')}`);
  }
  if (typeof instance === 'string') {
    if (node.minLength !== undefined && instance.length < node.minLength) errors.push(`${path}: shorter than minLength`);
    if (node.pattern && !new RegExp(node.pattern).test(instance)) errors.push(`${path}: pattern mismatch`);
  }
  if (typeof instance === 'number' && node.minimum !== undefined && instance < node.minimum) errors.push(`${path}: below minimum`);
  if (Array.isArray(instance)) {
    if (node.minItems !== undefined && instance.length < node.minItems) errors.push(`${path}: fewer than minItems`);
    if (node.uniqueItems && new Set(instance.map((item) => canonical(item))).size !== instance.length) errors.push(`${path}: items not unique`);
    if (node.items) instance.forEach((item, index) => validate(item, node.items, root, `${path}[${index}]`, errors));
  }
  if (instance && typeof instance === 'object' && !Array.isArray(instance)) {
    for (const name of node.required ?? []) if (!(name in instance)) errors.push(`${path}: required property ${name} missing`);
    const props = node.properties ?? {};
    if (node.additionalProperties === false) for (const name of Object.keys(instance)) if (!(name in props)) errors.push(`${path}: unexpected property ${name}`);
    for (const [name, value] of Object.entries(instance)) if (name in props) validate(value, props[name], root, `${path}.${name}`, errors);
  }
  return errors;
}

const errors = validate(example, schema, schema, '$', []);
console.log('example keys:', Object.keys(example).length);
console.log('validation errors:', errors.length, errors.join('\n'));
const request = example.authorizationRequest;
const requestErrors = validate(request, schema.$defs.authorizationRequest, schema, '$.authorizationRequest', []);
console.log('authorizationRequest errors:', requestErrors.length, requestErrors.join('\n'));
// negative probes: identity field must be rejected by additionalProperties:false
const withIdentity = { ...request, principal: { subjectId: 'u' } };
console.log('identity-field rejected:', validate(withIdentity, schema.$defs.authorizationRequest, schema, '$', []).length > 0);
const missingTenant = { ...request };
delete missingTenant.tenant;
console.log('missing tenant rejected:', validate(missingTenant, schema.$defs.authorizationRequest, schema, '$', []).length > 0);
