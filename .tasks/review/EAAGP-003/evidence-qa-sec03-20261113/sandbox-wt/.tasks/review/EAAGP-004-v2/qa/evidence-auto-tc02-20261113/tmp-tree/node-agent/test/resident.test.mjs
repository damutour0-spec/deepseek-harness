import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnvText, restartDelay } from '../resident.mjs';

test('resident env parsing keeps paths and never requires a persisted token', () => {
  const parsed = parseEnvText('# comment\nNODE_ID=node-01\nDSH_CWD=E:\\work dir\\dsh\nENROLLMENT_TOKEN_TTL_SECONDS=3600\n');
  assert.equal(parsed.NODE_ID, 'node-01');
  assert.equal(parsed.DSH_CWD, 'E:\\work dir\\dsh');
  assert.equal(parsed.ENROLLMENT_TOKEN_TTL_SECONDS, '3600');
  assert.equal(parsed.ENROLLMENT_TOKEN, undefined);
});

test('resident restart backoff doubles and is capped', () => {
  assert.equal(restartDelay(1, 5000, 60000), 5000);
  assert.equal(restartDelay(2, 5000, 60000), 10000);
  assert.equal(restartDelay(3, 5000, 60000), 20000);
  assert.equal(restartDelay(8, 5000, 60000), 60000);
});
