// B4：Schema Studio 前端调用 GET /api/v1/schema-studio/drafts/:draftId/content，
// 后端必须注册该只读端点（此前仅有 PUT，导致版本/草稿存在时内容区 404）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/schema-studio.ts'), 'utf8');

test('schema-studio 注册 GET drafts/:draftId/content', () => {
  assert.match(src, /app\.get\(\s*'\/api\/v1\/schema-studio\/drafts\/:draftId\/content'/);
  assert.match(src, /requireKind\(draft, 'schema'\)/);
  const getOffset = src.indexOf("app.get('/api/v1/schema-studio/drafts/:draftId/content'");
  const putOffset = src.indexOf("app.put('/api/v1/schema-studio/drafts/:draftId/content'");
  assert.ok(getOffset !== -1 && putOffset !== -1 && getOffset < putOffset, 'GET content 应注册在 PUT 之前');
});
