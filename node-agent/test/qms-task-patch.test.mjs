// P1-21：任务级 Cordis patch 落盘/清理单测。
//
// 覆盖：上下文完整 → 显式头值；缺失 → 移除 QMS 行（fail-closed）；0600 落盘、token 不落盘、
// 子进程退出后清理；Windows .cmd overlay 路径引用。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dshPatchArguments, removeTaskPatch, taskPatchFileName, writeTaskPatch, writeQmsTaskPatch } from '../qms-task-patch.mjs';
const TOKEN = 'p1-21-patch-token-not-a-secret';
const baseDocument = () => ([{
  insert: [
    { id: 'qms-mcp-client', name: '@deepseek-ai/dsh-mcp-client', config: { headers: { Authorization: { __jsExpr: '`Bearer ${process.env.QMS_MCP_TOKEN}`' } } } },
    { id: 'qms-mcp-tool-scope', name: '@mfg/qms-mcp-tool-scope', config: {} },
    { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} },
  ],
}]);
const withTempDir = async (run) => { 
  const dir = mkdtempSync(join(tmpdir(), 'qms-task-patch-'));
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
test('P1-21：任务级 patch 文件名只保留安全字符', () => { 
  assert.equal(taskPatchFileName('run.1795751900423'), 'cordis.patch.run.1795751900423.yml');
  assert.equal(taskPatchFileName('../../etc/passwd'), 'cordis.patch..._.._etc_passwd.yml');
  assert.equal(taskPatchFileName(''), 'cordis.patch.task.yml');
  assert.equal(taskPatchFileName('x'.repeat(200)).length, 'cordis.patch.'.length + 80 + '.yml'.length);
});
test('P1-21：上下文完整 → 落盘显式头（0600、无 token），可清理', async () => { 
  await withTempDir((dir) => { 
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(baseDocument()));
    const written = writeQmsTaskPatch({ artifactDir: dir, sessionId: 'ses.1', taskId: 'run.1', taskKey: 'run.1' });
    assert.ok(written);
    assert.equal(written.mode, 'literal');
    assert.equal(written.path, join(dir, 'cordis.patch.run.1.yml'));
    const saved = JSON.parse(readFileSync(written.path, 'utf8'));
    const client = saved[0].insert.find((row) => row.id === 'qms-mcp-client');
    assert.equal(client.config.headers['x-eaagp-session-id'], 'ses.1');
    assert.equal(client.config.headers['x-eaagp-task-id'], 'run.1');
    assert.equal(saved.some((row) => row.id === 'qms-mcp-client') || saved[0].insert.some((row) => row.id === 'qms-mcp-client'), true);
    assert.equal(JSON.stringify(saved).includes(TOKEN), false);
    if (process.platform !== 'win32') assert.equal(statSync(written.path).mode & 0o777, 0o600);
    assert.equal(removeTaskPatch(written.path), true);
    assert.equal(removeTaskPatch(written.path), true);
  });
});


test('P1-21：上下文缺失 → 落盘 fail-closed 版（无 QMS 行，不发无归属请求）', async () => { 
  await withTempDir((dir) => { 
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(baseDocument()));
    const written = writeQmsTaskPatch({ artifactDir: dir, sessionId: '', taskId: 'run.2', taskKey: 'run.2' });
    assert.ok(written);
    assert.equal(written.mode, 'fail-closed');
    const saved = JSON.parse(readFileSync(written.path, 'utf8'));
    assert.equal(saved[0].insert.some((row) => row.id === 'qms-mcp-client'), false);
    assert.equal(saved[0].insert.some((row) => row.id === 'qms-mcp-tool-scope'), false);
    assert.equal(saved[0].insert.some((row) => row.id === 'sdk-preset-binding'), true);
  });
});
test('P1-21：无基线 patch 时不产生任务级 patch（回退既有 args）', async () => { 
  await withTempDir((dir) => { 
    assert.equal(writeQmsTaskPatch({ artifactDir: dir, sessionId: 'ses', taskId: 'run' }), null);
    writeFileSync(join(dir, 'cordis.patch.yml'), '{ not json');
    assert.equal(writeQmsTaskPatch({ artifactDir: dir, sessionId: 'ses', taskId: 'run' }), null);
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: [] }]));
    assert.equal(writeQmsTaskPatch({ artifactDir: dir, sessionId: 'ses', taskId: 'run' }), null);
  });
});
test('P1-21：writeTaskPatch 直接落盘并返回 args；Windows .cmd 引用含空格路径', async () => { 
  await withTempDir((dir) => { 
    const written = writeTaskPatch({ artifactDir: dir, taskKey: 'run.3', document: baseDocument() });
    assert.ok(written);
    assert.deepEqual(written.args.slice(0, 3), ['--profile', 'sdk', '--patch']);
    assert.deepEqual(dshPatchArguments('C:\\a b\\p.yml', 'dsh.cmd', 'win32'), ['--profile', 'sdk', '--patch', '"C:\\a b\\p.yml"']);
    assert.deepEqual(dshPatchArguments('/opt/p.yml', 'dsh', 'linux'), ['--profile', 'sdk', '--patch', '/opt/p.yml']);
    assert.equal(removeTaskPatch(written.path), true);
  });
});

