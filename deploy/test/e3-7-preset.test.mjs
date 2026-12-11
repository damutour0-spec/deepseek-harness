// E3-7 专用 preset 纯函数测试：只保留 permission-pep、四处 presetId 一致、拒绝远程 skill-registry。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  E3_7_ALLOWED_PLUGIN,
  E3_7_FORBIDDEN_PLUGIN,
  E3_7_PRESET_ID,
  assertE3_7ArtifactOnlyPatch,
  buildE3_7ArtifactOnlyPatch,
} from '../e3-7-preset.mjs';

const compiledPatch = () => ([
  {
    id: 'agent-preset-registry',
    name: '@deepseek-ai/dsh-agent-preset-registry',
    config: { default: 'role.quality-analysis' },
  },
  {
    id: 'preset-role-quality-analysis',
    name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: 'role.quality-analysis',
      name: 'role.quality-analysis',
      description: '岗位 role.quality-analysis（v3.1 编译产物）',
      order: 100,
      plugins: [
        {
          id: 'permission-pep',
          name: E3_7_ALLOWED_PLUGIN,
          config: { presetId: 'role.quality-analysis', toolAllow: ['mcp__mes__read_workorder'], toolDeny: [], guardWrites: true },
        },
        { id: 'skill-registry', name: E3_7_FORBIDDEN_PLUGIN, config: { skills: ['skill.quality.anomaly-analysis'] } },
        { id: 'replay-enable', name: '@mfg/replay-enable', config: {} },
      ],
    },
  },
  {
    id: 'sdk-preset-binding',
    name: '@mfg/sdk-preset-binding',
    config: { presetId: 'role.quality-analysis' },
  },
]);

test('E3-7 patch：只保留 permission-pep，四处 presetId 对齐，digest 需由调用方按新 patch 复算', () => {
  const patch = buildE3_7ArtifactOnlyPatch(compiledPatch());
  const summary = assertE3_7ArtifactOnlyPatch(patch);
  assert.equal(summary.presetId, E3_7_PRESET_ID);
  assert.deepEqual(summary.plugins, [E3_7_ALLOWED_PLUGIN]);

  const preset = patch.find((row) => row.name === '@deepseek-ai/dsh-agent-preset');
  assert.deepEqual(preset.config.plugins.map((plugin) => plugin.name), [E3_7_ALLOWED_PLUGIN]);
  assert.equal(preset.config.plugins[0].config.presetId, E3_7_PRESET_ID);
  assert.equal(preset.config.plugins[0].config.toolAllow[0], 'mcp__mes__read_workorder');
  assert.equal(patch.find((row) => row.name === '@deepseek-ai/dsh-agent-preset-registry').config.default, E3_7_PRESET_ID);
  assert.equal(patch.find((row) => row.name === '@mfg/sdk-preset-binding').config.presetId, E3_7_PRESET_ID);
  assert.equal(JSON.stringify(patch).includes(E3_7_FORBIDDEN_PLUGIN), false);
});

test('E3-7 patch：纯函数，不修改编译产物入参', () => {
  const input = compiledPatch();
  const snapshot = JSON.stringify(input);
  buildE3_7ArtifactOnlyPatch(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('E3-7 patch：自定义 presetId 时四处处同步', () => {
  const presetId = 'preset.e3-7.custom';
  const patch = buildE3_7ArtifactOnlyPatch(compiledPatch(), { presetId });
  assert.equal(assertE3_7ArtifactOnlyPatch(patch, { presetId }).presetId, presetId);
  assert.throws(() => assertE3_7ArtifactOnlyPatch(patch), /registry default/);
});

test('E3-7 patch：缺 permission-pep 时 fail-closed，不静默降级', () => {
  const input = compiledPatch();
  input.find((row) => row.name === '@deepseek-ai/dsh-agent-preset').config.plugins = [
    { id: 'replay-enable', name: '@mfg/replay-enable', config: {} },
  ];
  assert.throws(() => buildE3_7ArtifactOnlyPatch(input), /permission-pep/);
});

test('E3-7 patch：编译产物嵌套的远程 skill-registry 被移除，top-level 残留则拒绝', () => {
  const input = compiledPatch();
  const preset = input.find((row) => row.name === '@deepseek-ai/dsh-agent-preset');
  assert.equal(preset.config.plugins.some((plugin) => plugin.name === E3_7_FORBIDDEN_PLUGIN), true);
  // build 会移除它；但若它出现在其它 top-level 行则必须拒绝。
  const rogue = [...compiledPatch(), { id: 'skill-registry', name: E3_7_FORBIDDEN_PLUGIN, config: {} }];
  assert.throws(() => buildE3_7ArtifactOnlyPatch(rogue), /must not install/);
});

test('E3-7 patch 断言：残留远程 provider 或 plugin 数量不符时拒绝', () => {
  const patch = buildE3_7ArtifactOnlyPatch(compiledPatch());
  const withRemote = structuredClone(patch);
  withRemote.find((row) => row.name === '@deepseek-ai/dsh-agent-preset').config.plugins.push({ name: E3_7_FORBIDDEN_PLUGIN });
  assert.throws(() => assertE3_7ArtifactOnlyPatch(withRemote), /must not enable/);

  const withExtra = structuredClone(patch);
  withExtra.find((row) => row.name === '@deepseek-ai/dsh-agent-preset').config.plugins.push({ name: '@mfg/replay-enable' });
  assert.throws(() => assertE3_7ArtifactOnlyPatch(withExtra), /plugins must be exactly/);
});
