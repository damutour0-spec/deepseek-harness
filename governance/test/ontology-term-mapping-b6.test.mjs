import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/ontology-studio.ts'),
  'utf8',
);

test('B6: ontology_term_mappings write SQL does not reference updated_at', () => {
  const statements = [...src.matchAll(/INSERT INTO ontology_term_mappings[\s\S]*?`/g)].map((m) => m[0]);
  assert.ok(statements.length >= 1, 'expected at least one ontology_term_mappings INSERT');
  for (const sql of statements) {
    assert.equal(/\bupdated_at\b/.test(sql), false, `INSERT must not write updated_at:\n${sql}`);
  }
  const upsert = statements.find((sql) => /ON CONFLICT/.test(sql) && /DO UPDATE SET/.test(sql));
  assert.ok(upsert, 'expected an ON CONFLICT DO UPDATE upsert for term mappings');
  assert.match(upsert, /relation_type\s*=\s*EXCLUDED\.relation_type/);
  assert.match(upsert, /confidence\s*=\s*EXCLUDED\.confidence/);
  assert.match(upsert, /evidence\s*=\s*EXCLUDED\.evidence/);
});
