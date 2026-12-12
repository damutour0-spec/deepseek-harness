import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// 必须在动态导入前固定测试配置，避免被忽略的本机 config.env 影响干净环境。
process.env.INSTANCE_ID = 'test-instance';
process.env.ARTIFACT_ROOT = 'artifacts-test';
const { artifactPayload, assertNodeProductionConfig, assertOntologyProjectionBound, canPollTasks, canRunLoop, digestOf, dshArguments, dshCommand, dshSecurityPatch, dshSpawnOptions, errorMessage, findActivation, nodeMtlsOptions, parseTrustedReleaseKeys, policyEventFromStderr, promptContent, releaseSigningPayload, runtimePatch, selectAssignmentTarget, taskMatchesAssignment, taskPrompt, verifyReleaseSignature } = await import('../node-agent.mjs');
import { generateKeyPairSync, sign } from 'node:crypto';
import { apply as applyPep, isWriteTool } from '../../bundles/permission-pep/index.js';
import { apply as applyPresetBinding } from '../../bundles/sdk-preset-binding/index.js';

test('Assignment selection shares one Release but rejects multi-Release activation', () => {
  const first = { id: 'asg.a', desired_release_id: 'rel.a', desired_artifact_id: 'ba.a', desired_content_digest: 'sha256:a', accept_new_tasks: true };
  assert.deepEqual(selectAssignmentTarget([first, { ...first, id: 'asg.b' }]), {
    releaseId: 'rel.a', artifactId: 'ba.a', contentDigest: 'sha256:a',
  });
  assert.equal(selectAssignmentTarget([{ id: 'asg.pending', desired_release_id: null }]), null);
  assert.equal(selectAssignmentTarget([{ ...first, desired_release_id: 'rel.paused', accept_new_tasks: false }]), null);
  assert.throws(() => selectAssignmentTarget([
    first,
    { ...first, id: 'asg.c', desired_release_id: 'rel.c', desired_artifact_id: 'ba.c' },
  ]), /different target Releases/);
});

test('TaskRun executes only with its Assignment and fully activated Artifact', () => {
  const assignment = { id: 'asg.a', desired_release_id: 'rel.a', desired_artifact_id: 'ba.a', desired_content_digest: 'sha256:a' };
  const task = { id: 'run.a', assignment_id: 'asg.a', package_release_id: 'rel.a', artifact_id: 'ba.a' };
  const state = { observedArtifactId: 'ba.a', observedDigest: 'sha256:a', runtimeDigest: 'sha256:a', runtimeEvidenceDigest: 'sha256:a' };
  assert.equal(taskMatchesAssignment(task, assignment, state), true);
  assert.equal(taskMatchesAssignment({ ...task, assignment_id: 'asg.other' }, assignment, state), false);
  assert.equal(taskMatchesAssignment({ ...task, artifact_id: 'ba.other' }, assignment, state), false);
  assert.equal(taskMatchesAssignment(task, assignment, { ...state, runtimeEvidenceDigest: 'sha256:other' }), false);
});

test('artifact payload uses the compiler contract and full digest', () => {
  const artifact = {
    dependency_manifest: { patch: [{ id: 'preset-quality' }] },
    profile_bundle_refs: ['@deepseek-ai/dsh-base'],
    compiler_version: 'dsh-compiler-1.0.0',
    runtime_version: '0.2.2-rc.1',
  };
  const payload = artifactPayload(artifact);
  assert.deepEqual(payload, {
    patch: [{ id: 'preset-quality' }],
    profileBundleRefs: ['@deepseek-ai/dsh-base'],
    compilerVersion: 'dsh-compiler-1.0.0',
    runtimeVersion: '0.2.2-rc.1',
  });
  assert.match(digestOf(payload), /^sha256:[0-9a-f]{64}$/);
});

test('artifact payload binds knowledge only for v2 artifacts and preserves legacy shape', () => {
  const knowledge = {
    assetId: 'knowledge.mfg-quality',
    assetVersionId: 'knowledge.mfg-quality@1.0.0',
    version: '1.0.0',
    digest: `sha256:${'c'.repeat(64)}`,
  };
  const v2 = artifactPayload({
    dependency_manifest: { patch: [{ id: 'preset-quality' }], contentDigestSchema: 'eaagp.build-content-digest/v2', knowledge: [knowledge] },
    profile_bundle_refs: ['@deepseek-ai/dsh-base'],
    compiler_version: 'dsh-compiler-1.0.0',
    runtime_version: '0.2.2-rc.1',
  });
  assert.deepEqual(v2, {
    patch: [{ id: 'preset-quality' }],
    profileBundleRefs: ['@deepseek-ai/dsh-base'],
    compilerVersion: 'dsh-compiler-1.0.0',
    runtimeVersion: '0.2.2-rc.1',
    contentDigestSchema: 'eaagp.build-content-digest/v2',
    knowledge: [knowledge],
  });
  const legacy = artifactPayload({
    dependency_manifest: { patch: [{ id: 'preset-quality' }], knowledge: [knowledge] },
    profile_bundle_refs: ['@deepseek-ai/dsh-base'],
    compiler_version: 'dsh-compiler-1.0.0',
    runtime_version: '0.2.2-rc.1',
  });
  assert.equal(Object.hasOwn(legacy, 'knowledge'), false, 'legacy artifacts must keep the v1 payload');
  assert.equal(Object.hasOwn(legacy, 'contentDigestSchema'), false);
});

const ONTOLOGY_PROVIDER = { id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} };
const ontology = (overrides = {}) => ({
  assetId: 'ontology.erp-kitting',
  assetVersionId: 'assetv_ontology_erp_kitting_20261124',
  version: '1.0.0',
  compiledDigest: `sha256:${'a'.repeat(64)}`,
  // 以下字段只用于证明读取端归一化：摘要只覆盖四个固定事实。
  contentDigest: `sha256:${'a'.repeat(64)}`,
  schemaVersion: 'eaagp.ontology/v1',
  toolRefs: ['erp.query_work_order'],
  counts: { objects: 2 },
  ...overrides,
});
const v3Artifact = (ontologies = [ontology()], patch = [ONTOLOGY_PROVIDER]) => ({
  dependency_manifest: {
    patch,
    contentDigestSchema: 'eaagp.build-content-digest/v3',
    ontologies,
  },
  profile_bundle_refs: ['@deepseek-ai/dsh-base'],
  compiler_version: 'dsh-compiler-0.4.0',
  runtime_version: '0.2.2-rc.1',
});

test('artifact payload binds ontology projection only for v3 artifacts and normalizes it', () => {
  const artifact = v3Artifact([
    ontology({ assetId: 'ontology.z', assetVersionId: 'assetv_z', version: '2.0.0', compiledDigest: `sha256:${'b'.repeat(64)}` }),
    ontology(),
    ontology(), // 重复条目在摘要前去重
  ]);
  const payload = artifactPayload(artifact);
  assert.equal(payload.contentDigestSchema, 'eaagp.build-content-digest/v3');
  assert.deepEqual(payload.ontologies, [
    { assetId: 'ontology.erp-kitting', assetVersionId: 'assetv_ontology_erp_kitting_20261124', version: '1.0.0', compiledDigest: `sha256:${'a'.repeat(64)}` },
    { assetId: 'ontology.z', assetVersionId: 'assetv_z', version: '2.0.0', compiledDigest: `sha256:${'b'.repeat(64)}` },
  ]);
  // 数组顺序不影响摘要：排序发生在 canonical 摘要之前。
  const reversed = v3Artifact([...artifact.dependency_manifest.ontologies].reverse());
  assert.equal(digestOf(artifactPayload(reversed)), digestOf(payload));

  // v2 即使携带 ontologies 也不进入 payload（历史口径），必须由 assertOntologyProjectionBound 拒绝。
  const v2WithOntology = v3Artifact();
  v2WithOntology.dependency_manifest.contentDigestSchema = 'eaagp.build-content-digest/v2';
  assert.equal(Object.hasOwn(artifactPayload(v2WithOntology), 'ontologies'), false);
  assert.throws(() => assertOntologyProjectionBound(v2WithOntology), /rebuild as eaagp\.build-content-digest\/v3/);
});

test('ontology projection tampering or replacement changes the artifact digest', () => {
  const artifact = v3Artifact();
  const original = digestOf(artifactPayload(artifact));
  const tamper = (mutate) => {
    const next = structuredClone(artifact);
    mutate(next);
    return digestOf(artifactPayload(next));
  };
  // 替换 assetId（装载路径）/ version（路径）/ compiledDigest（实际字节）/ assetVersionId（不可变版本）
  assert.notEqual(tamper((next) => { next.dependency_manifest.ontologies[0].assetId = 'ontology.other'; }), original);
  assert.notEqual(tamper((next) => { next.dependency_manifest.ontologies[0].version = '9.9.9'; }), original);
  assert.notEqual(tamper((next) => { next.dependency_manifest.ontologies[0].compiledDigest = `sha256:${'c'.repeat(64)}`; }), original);
  assert.notEqual(tamper((next) => { next.dependency_manifest.ontologies[0].assetVersionId = 'assetv_other'; }), original);
  // 删除/新增投影条目同样改变摘要。
  assert.notEqual(tamper((next) => { next.dependency_manifest.ontologies = []; }), original);
  assert.notEqual(tamper((next) => {
    next.dependency_manifest.ontologies.push(ontology({ assetId: 'ontology.extra', assetVersionId: 'assetv_extra' }));
  }), original);
});

test('ontology projection must be bound by v3 digest and match the signed Provider row', () => {
  const artifact = v3Artifact();
  assert.deepEqual(assertOntologyProjectionBound(artifact), [
    { assetId: 'ontology.erp-kitting', assetVersionId: 'assetv_ontology_erp_kitting_20261124', version: '1.0.0', compiledDigest: `sha256:${'a'.repeat(64)}` },
  ]);

  // 历史 v1（无 marker）或 v2 携带非空投影：不得静默放行，必须按 v3 重建。
  for (const marker of [undefined, 'eaagp.build-content-digest/v2', 'eaagp.build-content-digest/v1']) {
    const legacy = structuredClone(artifact);
    if (marker === undefined) delete legacy.dependency_manifest.contentDigestSchema;
    else legacy.dependency_manifest.contentDigestSchema = marker;
    assert.throws(() => assertOntologyProjectionBound(legacy), /rebuild as eaagp\.build-content-digest\/v3/);
  }

  // v3 空投影 / 未知 marker / 非法数组 / 重复条目。
  assert.throws(() => assertOntologyProjectionBound(v3Artifact([])), /at least one ontology dependency/);
  assert.throws(() => assertOntologyProjectionBound({
    ...artifact, dependency_manifest: { ...artifact.dependency_manifest, contentDigestSchema: 'eaagp.build-content-digest/v9' },
  }), /unsupported artifact contentDigestSchema/);
  assert.throws(() => assertOntologyProjectionBound({
    ...artifact, dependency_manifest: { ...artifact.dependency_manifest, ontologies: 'nope' },
  }), /must be an array/);
  assert.throws(() => assertOntologyProjectionBound(v3Artifact([ontology(), ontology()])), /invalid, incomplete or duplicate/);
  assert.throws(() => assertOntologyProjectionBound(v3Artifact([{ assetId: 'ontology.incomplete' }])), /invalid, incomplete or duplicate/);

  // Provider 行必须唯一且与投影严格一致。
  assert.throws(() => assertOntologyProjectionBound(v3Artifact([ontology()], [])), /exactly one signed/);
  assert.throws(() => assertOntologyProjectionBound(v3Artifact([ontology()], [ONTOLOGY_PROVIDER, ONTOLOGY_PROVIDER])), /exactly one signed/);
  assert.throws(() => assertOntologyProjectionBound({
    dependency_manifest: { patch: [ONTOLOGY_PROVIDER] },
    profile_bundle_refs: [],
    compiler_version: 'cv',
    runtime_version: 'rv',
  }), /Provider|provider/);
});

test('task prompt comes from persisted TaskRun input and uses rc3 content blocks', () => {
  assert.equal(taskPrompt({ prompt: '分析异常单 AN-2026-1842' }), '分析异常单 AN-2026-1842');
  assert.equal(taskPrompt({ text: 'read only' }), 'read only');
  assert.equal(taskPrompt('plain input'), 'plain input');
  assert.equal(taskPrompt({ anomalyId: 'AN-2026-1842' }), '{"anomalyId":"AN-2026-1842"}');
  assert.deepEqual(promptContent({ prompt: 'read only' }), [{ type: 'text', text: 'read only' }]);
});

test('JSON-RPC error objects retain their actual message', () => {
  assert.equal(errorMessage({ code: -32603, message: 'invalid cwd' }), 'invalid cwd');
  assert.equal(errorMessage(new Error('spawn failed')), 'spawn failed');
});

test('drift or not-ready nodes do not claim new tasks', () => {
  assert.equal(canPollTasks({ status: 'ready', acceptNewTasks: true }), true);
  assert.equal(canPollTasks({ status: 'drift', acceptNewTasks: false }), false);
  assert.equal(canPollTasks({ status: 'ready', acceptNewTasks: false }), false);
  assert.equal(canPollTasks({ status: 'building', acceptNewTasks: true }), false);
});

test('reconcile and task polling cannot overlap or re-enter', () => {
  assert.equal(canRunLoop({ reconciling: false, pollingTasks: false }), true);
  assert.equal(canRunLoop({ reconciling: true, pollingTasks: false }), false);
  assert.equal(canRunLoop({ reconciling: false, pollingTasks: true }), false);
  assert.equal(canRunLoop({ reconciling: true, pollingTasks: true }), false);
});

test('activation evidence must match the requested preset', () => {
  const events = [
    { event: { type: 'plugin:mfg/permission-pep/activated', data: { presetId: 'role.other' } } },
    { event: { type: 'plugin:mfg/permission-pep/decision', data: { presetId: 'role.test' } } },
    { event: { type: 'plugin:mfg/permission-pep/activated', data: { presetId: 'role.test', visibleTools: ['read'] } } },
  ];
  assert.equal(findActivation(events, 'role.test'), events[2]);
  assert.equal(findActivation(events, 'role.missing'), undefined);
});

test('out-of-band PEP stderr evidence is parsed without touching DSH session logs', () => {
  const event = policyEventFromStderr('MFG_POLICY_EVENT {"sessionId":"session.test","type":"plugin:mfg/permission-pep/activated","data":{"presetId":"role.test"}}');
  assert.equal(event.sessionId, 'session.test');
  assert.equal(findActivation([event], 'role.test'), event);
  assert.equal(policyEventFromStderr('ordinary diagnostic'), null);
  assert.equal(policyEventFromStderr('MFG_POLICY_EVENT {broken'), null);
});

test('Windows command wrappers quote spaced paths and preserve executable launch', () => {
  assert.equal(dshCommand('C:\\DeepSeek Harness\\dsh.cmd', 'win32'), '"C:\\DeepSeek Harness\\dsh.cmd"');
  assert.equal(dshCommand('C:\\DSH\\dsh.exe', 'win32'), 'C:\\DSH\\dsh.exe');
  assert.equal(dshSpawnOptions('C:\\DSH\\dsh.cmd', 'win32').shell, true);
  assert.equal(dshSpawnOptions('C:\\DSH\\dsh.exe', 'win32').shell, false);
  assert.equal(dshSpawnOptions('/usr/local/bin/dsh', 'linux').shell, false);
});

test('artifact becomes a real Cordis insert patch with resolvable local plugins', () => {
  const bundleRoot = fileURLToPath(new URL('../../bundles/', import.meta.url));
  const document = runtimePatch({
    patch: [{
      id: 'preset-role',
      name: '@deepseek-ai/dsh-agent-preset',
      config: {
        id: 'role.test',
        plugins: [{ id: 'pep', name: '@mfg/permission-pep', config: { toolAllow: ['read'] } }],
      },
    }],
  }, bundleRoot);
  assert.equal(document.length, 1);
  const preset = document[0].insert[0];
  assert.equal(preset.name, '@deepseek-ai/dsh-agent-preset');
  assert.equal(preset.config.plugins[0].name, pathToFileURL(join(bundleRoot, 'permission-pep', 'index.js')).href);
  const args = dshArguments({ id: 'ba.test' }, 'dsh', 'linux');
  assert.deepEqual(args.slice(0, 2), ['--profile', 'sdk']);
  assert.equal(args[2], '--patch');
  assert.match(args[3], /cordis\.patch\.yml$/);
  const windowsArgs = dshArguments({ id: 'ba.test' }, 'C:\\DeepSeek Harness\\dsh.cmd', 'win32');
  assert.match(windowsArgs[3], /^".*cordis\.patch\.yml"$/);
});

test('write guard covers exact DSH mutation tools and bypass channels', () => {
  for (const name of ['write', 'edit', 'str_replace_editor', 'pwsh', 'bash', 'run_code', 'delete_file', 'mcp__qms__record_write']) {
    assert.equal(isWriteTool(name), true, name);
  }
  for (const name of ['read', 'glob', 'grep', 'web_search', 'mcp__qms__read_anomaly']) {
    assert.equal(isWriteTool(name), false, name);
  }
});

test('SDK creation hook selects the compiled preset before publishing the agent', async () => {
  const calls = [];
  const agent = {
    id: 'session.test',
    ctx: { emit: (type, boundAgent, presetId) => calls.push(`${type}:${boundAgent.id}:${presetId}`) },
  };
  const originalCreate = async (options) => {
    calls.push('create');
    await options.setup({}, agent);
    return { agent };
  };
  const ctx = {
    agents: { create: originalCreate },
    agentPresets: { select: async (scope, presetId) => {
      assert.equal(scope, agent);
      calls.push(`select:${presetId}`);
    } },
  };
  const dispose = applyPresetBinding(ctx, { presetId: 'role.test' });
  const handle = await ctx.agents.create({ setup: async () => calls.push('custom-setup') });
  assert.equal(handle.agent, agent);
  assert.deepEqual(calls, [
    'create', 'select:role.test', 'custom-setup', 'sdk-preset/bound:session.test:role.test',
  ]);
  dispose();
  assert.equal(ctx.agents.create, originalCreate);
});

test('PEP emits actual activation evidence and persistable write-denial evidence', () => {
  const listeners = new Map();
  const guards = [];
  const restrictions = [];
  const events = [];
  const agent = { session: { id: 'session.test' } };
  const ctx = {
    tools: {
      restrict: (filter) => { restrictions.push(filter); return () => {}; },
      guard: (guard) => { guards.push(guard); return () => {}; },
      schemas: (scope) => {
        assert.equal(scope, agent);
        return [{ name: 'read' }, { name: 'edit' }];
      },
    },
    on: (type, listener) => { listeners.set(type, listener); return () => {}; },
  };
  agent.ctx = ctx;
  applyPep(ctx, {
    presetId: 'role.test', toolAllow: ['read'], toolDeny: ['edit'], guardWrites: true,
    recordWriter: (event) => events.push(event),
  });
  assert.deepEqual(restrictions, [], 'declaration does not install a global restriction');
  listeners.get('sdk-preset/bound')(agent, 'role.other');
  assert.equal(events.length, 0);
  listeners.get('sdk-preset/bound')(agent, 'role.test');
  listeners.get('agent/status')({ agent });
  assert.deepEqual(restrictions, [{ allow: ['read'], deny: ['edit', 'schedule', 'tool-schedule', 'webhook'] }]);
  assert.equal(events.length, 1, 'activation is reported only once per agent');
  assert.deepEqual(events[0], {
    sessionId: 'session.test',
    type: 'plugin:mfg/permission-pep/activated',
    data: {
      presetId: 'role.test',
      toolAllow: ['read'],
      toolAllowResolved: ['read'],
      toolAllowUnresolved: [],
      toolAllowAmbiguous: [],
      toolAllowMappings: { read: 'read' },
      toolAllowMode: 'allow-mask',
      restrictApplied: true,
      restrictFilter: { allow: ['read'], deny: ['edit', 'schedule', 'tool-schedule', 'webhook'] },
      toolDeny: ['edit', 'schedule', 'tool-schedule', 'webhook'],
      toolDenyResolved: ['edit'],
      guardWrites: true,
      mcpGatewayEnforcement: true,
      visibleTools: ['edit', 'read'],
    },
  });
  assert.match(guards[0]({ name: 'write', agent }), /blocked by policy/);
  assert.equal(events[1].type, 'plugin:mfg/permission-pep/decision');
  assert.equal(events[1].data.decision, 'deny');
  assert.equal(events[1].data.tool, 'write');
  assert.equal(guards[0]({ name: 'read', agent }), undefined);
});

test('node verifies Ed25519 PackageRelease signatures with pinned keys and fails closed', () => {
  const pair = generateKeyPairSync('ed25519');
  const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const keys = parseTrustedReleaseKeys(JSON.stringify([{ keyId: 'key.test', publicKey }]));
  const release = { id: 'rel.signed', artifact_id: 'ba.signed', content_digest: 'sha256:' + 'c'.repeat(64) };
  const signature = sign(null, Buffer.from(releaseSigningPayload(release)), privateKey).toString('base64url');
  release.signature = `ed25519:key.test:${signature}`;
  assert.equal(verifyReleaseSignature(release, keys), true);
  assert.throws(() => verifyReleaseSignature({ ...release, artifact_id: 'ba.tampered' }, keys), /verification failed/);
  assert.throws(() => verifyReleaseSignature(release, []), /not trusted/);
  assert.throws(() => verifyReleaseSignature({ ...release, signature: null }, keys), /required/);
});

test('node security overlay closes session persistence and secondary Provider exports after artifact rows', () => {
  const document = runtimePatch({ patch: [
    { id: 'session-log-deepseek', name: '@deepseek-ai/dsh-session-log-deepseek', config: { enabled: true } },
    { id: 'session-persistence-jsonl', name: '@deepseek-ai/dsh-session-persistence-jsonl', config: { root: 'sessions' } },
    { id: 'session-telemetry-otel', name: '@deepseek-ai/dsh-session-telemetry-otel', config: { mode: 'FEEDBACK_ONLY' } },
  ] });
  const rows = document[0].insert;
  const effective = new Map(rows.map((row) => [row.id, row]));
  assert.equal(effective.get('session-log-deepseek').disabled, true);
  assert.equal(effective.get('plugin-package-inventory-deepseek').disabled, true);
  assert.equal(effective.get('session-persistence-jsonl').disabled, true);
  assert.equal(effective.get('session-projection-cache').disabled, true);
  assert.deepEqual(effective.get('session-telemetry-otel').config, { mode: 'DISABLED' });
  assert.equal(effective.get('schedule').disabled, true);
  assert.equal(effective.get('tool-schedule').disabled, true);
  assert.equal(rows.at(-1).id, 'tool-schedule');
  assert.equal(dshSecurityPatch().length, 7);
  assert.equal(dshSpawnOptions('dsh', 'linux').env.DSH_TELEMETRY_MODE, 'DISABLED');
});

test('production node transport and mTLS configuration fail closed', () => {
  const production = {
    DEPLOYMENT_ENV: 'production', CONTROL_PLANE: 'https://governance.example.com',
    MTLS_CLIENT_CERT_FILE: 'client.crt', MTLS_CLIENT_KEY_FILE: 'client.key', MTLS_CA_FILE: 'ca.crt',
  };
  assert.doesNotThrow(() => assertNodeProductionConfig(production));
  assert.throws(() => assertNodeProductionConfig({ ...production, CONTROL_PLANE: 'http://governance.example.com' }), /HTTPS/);
  assert.throws(() => assertNodeProductionConfig({ ...production, MTLS_CA_FILE: undefined }), /MTLS_CA_FILE/);
  assert.throws(() => assertNodeProductionConfig({ ...production, REQUIRE_RELEASE_SIGNATURE: 'false' }), /cannot disable/);
  assert.throws(() => nodeMtlsOptions({ MTLS_CLIENT_CERT_FILE: 'client.crt' }), /configured together/);
  assert.deepEqual(nodeMtlsOptions({}), {});
  assert.doesNotThrow(() => assertNodeProductionConfig({ CONTROL_PLANE: 'http://localhost:3000' }));
});
