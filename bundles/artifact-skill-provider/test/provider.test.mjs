// task-8：ARTIFACT → SkillProvider 桥接单测
// 覆盖：名称规范化、产物发现、list/get、异常兜底、registerProvider 挂载
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  apply,
  createArtifactSkillProvider,
  discoverArtifactSkills,
  sanitizeSkillName,
} from '../index.js';

const PAYLOAD = {
  description: 'E3-7 质检异常分析技能',
  skillMarkdown: '# E3-7 Skill\n\n1. 读取工单\n2. 判定异常',
  outputSchema: { type: 'object', properties: { ok: { type: 'string' } } },
};

function makeSessionsRoot({ extraFiles = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'artifact-skills-'));
  const artifacts = join(root, 'ses.1', 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, 'SKILL.skill.e37.01@1.0.0'), JSON.stringify(PAYLOAD));
  for (const [name, content] of extraFiles) writeFileSync(join(artifacts, name), content);
  return root;
}

test('名称规范化：entryRef → DSH 合法 skill 名', () => {
  assert.equal(sanitizeSkillName('skill.e37.01'), 'skill-e37-01');
  assert.equal(sanitizeSkillName('Skill.A_B'), 'skill-a-b');
  assert.equal(sanitizeSkillName(''), '');
  assert.equal(sanitizeSkillName('123'), '');
});

test('发现：只识别 artifacts/SKILL.<ref>@<version> 文件', () => {
  const root = makeSessionsRoot({ extraFiles: [['other.json', '{}'], ['SKILL', '{}']] });
  try {
    const found = discoverArtifactSkills(root);
    assert.equal(found.length, 1);
    assert.equal(found[0].name, 'skill-e37-01');
    assert.equal(found[0].entryRef, 'skill.e37.01');
    assert.equal(found[0].version, '1.0.0');
    assert.equal(found[0].sessionId, 'ses.1');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('list：候选含 description/provider/metadata，complete=true', async () => {
  const root = makeSessionsRoot();
  try {
    const provider = createArtifactSkillProvider({ sessionsRoot: root });
    const result = await provider.list();
    assert.equal(result.complete, true);
    assert.equal(result.candidates.length, 1);
    const [candidate] = result.candidates;
    assert.equal(candidate.name, 'skill-e37-01');
    assert.equal(candidate.description, PAYLOAD.description);
    assert.equal(candidate.provider, 'mfg-artifact-skills');
    assert.equal(candidate.source, 'custom');
    assert.equal(candidate.metadata.origin, 'ARTIFACT');
    assert.equal(candidate.metadata.artifactEntryRef, 'skill.e37.01');
    assert.equal(candidate.metadata.artifactVersion, '1.0.0');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('get：返回 skillMarkdown 作为 content，并透出 outputSchema', async () => {
  const root = makeSessionsRoot();
  try {
    const provider = createArtifactSkillProvider({ sessionsRoot: root });
    const { candidates } = await provider.list();
    const skill = await provider.get(candidates[0]);
    assert.equal(skill.name, 'skill-e37-01');
    assert.equal(skill.content, PAYLOAD.skillMarkdown);
    assert.deepEqual(skill.metadata.outputSchema, PAYLOAD.outputSchema);
    assert.equal(skill.invocation.modelInvocable, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('异常兜底：root 缺失 → 空候选且不抛错；未知 skill → undefined', async () => {
  const provider = createArtifactSkillProvider({ sessionsRoot: join(tmpdir(), 'no-such-dir-e37') });
  const result = await provider.list();
  assert.deepEqual(result, { candidates: [], complete: true });
  assert.equal(await provider.get({ name: 'skill-e37-01' }), undefined);
  assert.equal(await provider.get({ name: 'INVALID NAME' }), undefined);
});

test('异常兜底：产物内容非 JSON → 仍可发现（描述回退），但 get 拒绝返回内容（fail-closed）', async () => {
  const root = makeSessionsRoot();
  try {
    writeFileSync(join(root, 'ses.1', 'artifacts', 'SKILL.skill.bad@1.0.0'), 'not-json');
    const provider = createArtifactSkillProvider({ sessionsRoot: root });
    const { candidates } = await provider.list();
    const bad = candidates.find((item) => item.name === 'skill-bad');
    assert.ok(bad, 'should still list candidate');
    assert.match(bad.description, /artifact skill/);
    // 内容无法解析时必须 fail-closed：不把不可信内容交给 DSH
    assert.equal(await provider.get(bad), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('apply：通过 ctx.skills.registerProvider 注册，返回 disposer', async () => {
  const root = makeSessionsRoot();
  try {
    const calls = [];
    const disposer = () => {};
    const ctx = {
      skills: {
        registerProvider(factory) {
          calls.push(factory);
          return disposer;
        },
      },
    };
    const returned = apply(ctx, { sessionsRoot: root });
    assert.equal(returned, disposer);
    assert.equal(calls.length, 1);
    const provider = calls[0]();
    const result = await provider.list();
    assert.equal(result.candidates.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
