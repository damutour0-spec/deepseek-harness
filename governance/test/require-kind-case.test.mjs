// B2/B5：requireKind 比较必须大小写不敏感，且不改写已存储的 kind 契约。
import assert from 'node:assert/strict';
import test from 'node:test';
import { requireKind } from '../src/studio-helpers.ts';

test('requireKind 接受与期望值仅大小写不同的 kind', () => {
  requireKind({ kind: 'schema' }, 'schema');
  requireKind({ kind: 'Schema' }, 'schema');
  requireKind({ kind: 'SCHEMA' }, 'schema');
  requireKind({ kind: 'Skill' }, 'skill');
  requireKind({ kind: 'CONNECTOR' }, 'connector');
});

test('requireKind 仍拒绝真正不同的 kind，并返回 422 KIND_MISMATCH', () => {
  assert.throws(
    () => requireKind({ kind: 'skill' }, 'schema'),
    (err) => err.status === 422 && err.code === 'KIND_MISMATCH' && String(err.message).includes('skill'),
  );
  assert.throws(
    () => requireKind({ kind: 'Schema' }, 'skill'),
    (err) => err.status === 422 && err.code === 'KIND_MISMATCH',
  );
});
