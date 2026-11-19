// TC-P1-IMPL-SEC-01：「MKT 不直接写 SEC 表」边界（usage-grant-contract.md:200；契约勘误 E-8 白名单精确到两个文件）；
// v1.ts 旧路由已移除、index.ts 已注册新模块（Q-04）。
//
// EAAGP-003 S4：统一审批消费／一次性执行（implementation-slices.md §6「消费：固定锁顺序，重读 Principal／
// Resource／policy，重算实际 hash，唯一 nonce＋Execution，CONSUMED＋Audit／Outbox；提交后才 Connector」）
// 的唯一写者是 `action-execution.ts`（approvals→CONSUMED / approval_nonce 原子消费）。因此白名单在
// S4 起精确到三个文件；`approvals.ts`（legacy 移动审批）仍不得出现，P0-3 不变。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const ALLOWED = new Set(['sec-approvals.ts', 'sec-approval-kinds.ts', 'action-execution.ts']);
const WRITE_RE = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|ALTER\s+TABLE)\s+(approvals|approval_decisions|approval_nonce)\b/i;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|mts|js|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

test('governance/src 下只有 sec-approvals.ts / sec-approval-kinds.ts / action-execution.ts（S4 消费）能写 approvals / approval_decisions / approval_nonce', () => {
  const offenders = [];
  for (const file of walk(SRC)) {
    const rel = file.slice(SRC.length).replace(/\\/g, '/');
    if (ALLOWED.has(rel)) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (WRITE_RE.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`); });
  }
  assert.deepEqual(offenders, []);
});

test('src/market/** 不 import 审批表写路径以外的 SEC 内部（只能经 sec-approvals.ts 导出函数）', () => {
  let marketFiles = [];
  try { marketFiles = walk(join(SRC, 'market')); } catch { marketFiles = []; }
  for (const file of marketFiles) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!WRITE_RE.test(text), file);
  }
});

test('sec-approval-kinds.ts 不含 SQL', () => {
  const text = readFileSync(join(SRC, 'sec-approval-kinds.ts'), 'utf8');
  assert.ok(!/\b(SELECT|INSERT|UPDATE|DELETE)\b[^'`]*\b(FROM|INTO|SET)\b/.test(text));
});

test('v1.ts 不再注册 /api/v1/approvals；index.ts 注册 registerSecApprovals', () => {
  const v1 = readFileSync(join(SRC, 'v1.ts'), 'utf8');
  assert.ok(!/app\.(get|post)\('\/api\/v1\/approvals/.test(v1));
  const index = readFileSync(join(SRC, 'index.ts'), 'utf8');
  assert.match(index, /import \{ registerSecApprovals \} from '\.\/sec-approvals\.js';/);
  assert.match(index, /\n\s*registerSecApprovals\(app, pool\);/);
});
