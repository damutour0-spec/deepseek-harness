// Wave-2 window gate. Builds real commands and can run them only after the
// confirm, window authorization, and local lab checks all pass.
// The default call is a dry-run plan. It does not spawn or open a socket.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { EVIDENCE_MANIFEST, PRODUCTION_IMAGE_ID, WAVE2_GATES, evaluateWave2WindowArchive } from './wave2-lab-contracts.mjs';
import { E00_ID, E00_STATUS, FROZEN_SOURCE_COMMIT } from './wave2-e00-draft.mjs';
import { assessDshTemplate } from './wave2-offline-contracts.mjs';
import {
  LAB182_DIR,
  NEW_WAVE2_SCRIPTS,
  REUSED_LAB182_SCRIPTS,
  SPAWNABLE_SCRIPTS,
  WAVE2_COMPOSE_PROJECT,
  WAVE2_CONFIRM_ENV,
  WAVE2_CONFIRM_VALUE,
  WAVE2_DIR,
  WAVE2_HEALTHZ_PATH,
  WAVE2_LAB_DB,
  WAVE2_LAB_HOST,
  WAVE2_LAB_MARKER,
  WAVE2_LAB_ORIGIN,
  WINDOW_AUTHORIZATION_SCHEMA,
} from './wave2-reuse-manifest.mjs';

const COMPOSE_FILE = `${LAB182_DIR}/compose.lab182.yml`;
const ENV_EXAMPLE = `${LAB182_DIR}/env.lab182.example`;
const NODE_TEMPLATE = `${WAVE2_DIR}/node-agent.config.env.example`;
const FORBIDDEN_ARG = /\b(ssh|scp)\b/i;

export function checkControlledLf(files) {
  const reasons = [];
  for (const file of files ?? []) {
    const text = String(file?.text ?? '');
    if (text.includes('\0')) reasons.push(`nul:${file.path}`);
    if (text.includes('\r')) reasons.push(`crlf:${file.path}`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function evaluateImageInspect({ imageId, productionImageId = PRODUCTION_IMAGE_ID } = {}) {
  if (imageId == null || imageId === '') {
    return { ok: true, reasons: [], imageBuild: 'NOT_RUN', imageId: null, replacesProductionImage830ec81c: false };
  }
  const reasons = [];
  if (imageId === productionImageId) reasons.push('replaces-production');
  if (typeof imageId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(imageId)) reasons.push('image-id');
  return {
    ok: reasons.length === 0,
    reasons,
    imageBuild: 'INSPECT_ONLY',
    imageId: reasons.length === 0 ? imageId : null,
    replacesProductionImage830ec81c: false,
  };
}

export function redactEvidence(value) {
  if (typeof value === 'string') {
    if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(value)) return '[REDACTED]';
    return value.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, 'Bearer [REDACTED]');
  }
  if (Array.isArray(value)) return value.map((item) => redactEvidence(item));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (/password|secret|private|token|authorization/i.test(key) && typeof item === 'string') out[key] = '[REDACTED]';
    else out[key] = redactEvidence(item);
  }
  return out;
}

export function assertLabHttpUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw Object.assign(new Error('origin'), { code: 'origin' });
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'localhost' || parsed.port !== '14433') {
    throw Object.assign(new Error('origin'), { code: 'origin' });
  }
  return parsed;
}

export function assertCommandAllowed(command) {
  const file = String(command?.file ?? '');
  const args = Array.isArray(command?.args) ? command.args.map((item) => String(item)) : [];
  const blob = `${file}\n${args.join('\n')}`;
  if (FORBIDDEN_ARG.test(blob) || blob.includes(WAVE2_LAB_HOST) || blob.includes('node.win.1')) {
    throw Object.assign(new Error('forbidden-target'), { code: 'forbidden-target' });
  }
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(blob)) throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
  const base = file.replace(/\\/g, '/').split('/').pop();
  if (base === 'node' || base === 'node.exe' || file === process.execPath) {
    const script = String(args[0] ?? '').replace(/\\/g, '/');
    const allowed = SPAWNABLE_SCRIPTS.some((item) => script === item || script.endsWith(`/${item}`));
    if (!allowed) throw Object.assign(new Error('script'), { code: 'script' });
    return { ok: true, kind: 'node' };
  }
  if (base === 'docker' || base === 'docker.exe') {
    if (args.includes('build') || args.includes('push') || args.includes('pull')) {
      throw Object.assign(new Error('docker-mutation'), { code: 'docker-mutation' });
    }
    if (args[0] === 'image' && args[1] === 'inspect') return { ok: true, kind: 'docker-inspect' };
    const projectAt = args.indexOf('-p');
    if (args[0] !== 'compose' || args[projectAt + 1] !== WAVE2_COMPOSE_PROJECT) {
      throw Object.assign(new Error('docker-project'), { code: 'docker-project' });
    }
    return { ok: true, kind: 'docker-compose' };
  }
  if (base === 'psql' || base === 'psql.exe') {
    const host = args[args.indexOf('-h') + 1];
    const port = args[args.indexOf('-p') + 1];
    const database = args[args.indexOf('-d') + 1];
    if (host !== WAVE2_LAB_DB.host || port !== String(WAVE2_LAB_DB.port) || database !== WAVE2_LAB_DB.database) {
      throw Object.assign(new Error('psql-target'), { code: 'psql-target' });
    }
    return { ok: true, kind: 'psql' };
  }
  throw Object.assign(new Error('command'), { code: 'command' });
}

export function assertCleanupPath(target) {
  if (target == null || target === '') return { ok: true, reasons: [] };
  const text = String(target).replace(/\\/g, '/');
  if (text.includes('*') || text.includes('eaagp-lab182')) return { ok: false, reasons: ['cleanup-glob'] };
  if (!/^\/tmp\/eaagp-wave2-\d{8}-[A-Za-z0-9._-]+$/.test(text)) return { ok: false, reasons: ['cleanup-path'] };
  return { ok: true, reasons: [] };
}

export function localInterfacesIncludeLab(listInterfaces = networkInterfaces) {
  const nets = listInterfaces() ?? {};
  for (const entries of Object.values(nets)) {
    for (const entry of entries ?? []) {
      if (entry?.address === WAVE2_LAB_HOST) return true;
    }
  }
  return false;
}

export function evaluateWindowAuthorization(record) {
  const reasons = [];
  if (!record || record.schema !== WINDOW_AUTHORIZATION_SCHEMA) reasons.push('schema');
  if (record?.e00Id !== E00_ID) reasons.push('e00-id');
  if (record?.status !== 'AUTHORIZED_WINDOW') reasons.push('status');
  if (record?.labHost !== WAVE2_LAB_HOST) reasons.push('lab-host');
  if (record?.zeroProductionWrite !== true) reasons.push('zero-production-write');
  if (record?.executionAuthorized !== true) reasons.push('execution-authorized');
  if (record?.replacesProductionImage830ec81c === true) reasons.push('replaces-production');
  if (record?.imageId === PRODUCTION_IMAGE_ID) reasons.push('production-image');
  return { ok: reasons.length === 0, reasons };
}

function nodeStep(id, script, args, env, evidence, extra = {}) {
  return {
    id,
    kind: 'spawn',
    cleanup: extra.cleanup === true,
    evidence,
    command: { file: process.execPath, args: [script, ...args], env, cwd: '.' },
    inputs: extra.inputs ?? [],
    outputs: [evidence],
  };
}

export function buildWindowPlan(input = {}) {
  const evidenceDir = input.evidenceDir ?? 'evidence-YYYYMMDD-wave2-item220-d1-window';
  const envFile = input.envFile ?? ENV_EXAMPLE;
  const baselineEnv = { [ 'LAB182_BASELINE_CONFIRM' ]: 'LAB182-READONLY-BASELINE' };
  const steps = [
    nodeStep('G1-baseline-pre', `${LAB182_DIR}/baseline-prod-readonly.mjs`, ['--capture', '--phase', 'pre', '--env-file', envFile, '--evidence-dir', evidenceDir], baselineEnv, '01-g1-baseline-pre.json'),
    {
      id: 'Step1-run-base',
      kind: 'checks',
      cleanup: false,
      evidence: '02-step1-run-base.json',
      outputs: ['02-step1-run-base.json'],
      actions: [
        { kind: 'lf-check', files: [...REUSED_LAB182_SCRIPTS, ...NEW_WAVE2_SCRIPTS, NODE_TEMPLATE] },
        { kind: 'template-check', file: NODE_TEMPLATE },
        {
          kind: 'spawn',
          command: { file: 'docker', args: ['image', 'inspect', '--format', '{{.Id}}', input.imageRef ?? 'deploy-governance:wave2-lab-NOTRUN'], cwd: '.' },
        },
      ],
    },
    {
      id: 'Step2-pg16-restore',
      kind: 'spawn',
      cleanup: false,
      evidence: '03-step2-pg16.json',
      outputs: ['03-step2-pg16.json'],
      command: {
        file: 'docker',
        args: ['compose', '-p', WAVE2_COMPOSE_PROJECT, '--profile', 'restore', '-f', COMPOSE_FILE, '--env-file', envFile, 'run', '--rm', 'lab-pg-restore'],
        cwd: '.',
      },
    },
    {
      id: 'Step3a-d6-localhost',
      kind: 'http',
      cleanup: false,
      evidence: '04-step3a-d6-localhost.json',
      outputs: ['04-step3a-d6-localhost.json'],
      request: { method: 'GET', url: `${WAVE2_LAB_ORIGIN}${WAVE2_HEALTHZ_PATH}`, servername: 'localhost', rejectUnauthorized: true },
      expectStatus: 200,
    },
    nodeStep('G2-baseline-mid', `${LAB182_DIR}/baseline-prod-readonly.mjs`, ['--capture', '--phase', 'mid', '--baseline', `${evidenceDir}/01-g1-baseline-pre.json`, '--env-file', envFile, '--evidence-dir', evidenceDir], baselineEnv, '05-g2-baseline-mid.json'),
    nodeStep('Step4a-preregister', `${LAB182_DIR}/preregister-lab182-node.mjs`, ['--env-file', envFile, '--evidence-dir', evidenceDir], { LAB182_PREREG_CONFIRM: 'LAB182-ISOLATED-PREREG' }, '06-step4a-preregister.json'),
    nodeStep('Step4b-node-agent', 'node-agent/node-agent.mjs', ['--config', NODE_TEMPLATE], {
      CONTROL_PLANE: WAVE2_LAB_ORIGIN,
      DEPLOYMENT_ENV: 'lab',
      SESSION_RESOURCE_ID: input.sessionResourceId ?? '__LAB_SESSION_RESOURCE_ID__',
      RIT_RESOURCE_ID: input.sessionResourceId ?? '__LAB_SESSION_RESOURCE_ID__',
    }, '07-step4b-node-agent.json', { inputs: ['CONTROL_PLANE is localhost', 'release signature stays required', 'audience stays enforced'] }),
    nodeStep('G2-preflight', `${LAB182_DIR}/preflight-item182.mjs`, ['--env-file', envFile, '--evidence-dir', evidenceDir], {}, '05-g2-preflight.json'),
    nodeStep('Step5-matrix', `${WAVE2_DIR}/item220-matrix-hook.mjs`, ['--env-file', envFile, '--evidence-dir', evidenceDir], {}, '08-step5-matrix.json'),
    nodeStep('Step6-dsh', `${WAVE2_DIR}/d1-injection.mjs`, ['--env-file', envFile, '--evidence-dir', evidenceDir], {}, '09-step6-dsh.json'),
    {
      id: 'teardown',
      kind: 'checks',
      cleanup: true,
      evidence: '10-teardown.json',
      outputs: ['10-teardown.json', 'SHA256SUMS.txt', 'redaction-scan.txt'],
      actions: [
        {
          kind: 'spawn',
          command: {
            file: 'docker',
            args: ['compose', '-p', WAVE2_COMPOSE_PROJECT, '-f', COMPOSE_FILE, 'down', '-v', '--remove-orphans'],
            cwd: '.',
          },
        },
        { kind: 'cleanup-path', path: input.runDir ?? null },
        { kind: 'redaction', texts: input.redactionTexts ?? [] },
      ],
    },
    nodeStep('G3-baseline-post', `${LAB182_DIR}/baseline-prod-readonly.mjs`, ['--capture', '--phase', 'post', '--baseline', `${evidenceDir}/01-g1-baseline-pre.json`, '--env-file', envFile, '--evidence-dir', evidenceDir], baselineEnv, '11-g3-baseline-post.json', { cleanup: true }),
  ];
  return {
    schema: 'wave2-window-plan-20261227',
    sourceCommit: FROZEN_SOURCE_COMMIT,
    e00: E00_STATUS,
    imageBuild: 'NOT_RUN',
    imageId: null,
    productionImageId: PRODUCTION_IMAGE_ID,
    replacesProductionImage830ec81c: false,
    evidenceDir,
    evidenceManifest: EVIDENCE_MANIFEST,
    steps,
  };
}

export function assessWindowGate(input = {}, deps = {}) {
  const refused = ['--build', '--push', '--up', '--ssh', '--docker'].find((flag) => (input.argv ?? []).includes(flag));
  if (refused) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: [refused] };
  if (input.evidenceDir) {
    const archive = evaluateWave2WindowArchive(input.evidenceDir, { exists: input.evidenceExists === true });
    if (!archive.ok) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: archive.reasons };
  }
  const wants = input.understand === true && input.confirm === WAVE2_CONFIRM_VALUE;
  if (!wants) return { execute: false, exitCode: 0, code: 'WAVE2_WINDOW_NOT_RUN', reasons: [] };
  const authorization = evaluateWindowAuthorization(input.authorization);
  if (!authorization.ok) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: authorization.reasons };
  const marker = String(input.labMarker ?? '');
  if (marker !== WAVE2_LAB_MARKER) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: ['lab-marker'] };
  const onLab = (deps.listInterfaces ? localInterfacesIncludeLab(deps.listInterfaces) : input.onIsolatedLab) === true;
  if (!onLab) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: ['not-on-isolated-lab'] };
  if (input.targetHost && input.targetHost !== 'localhost' && input.targetHost !== '127.0.0.1') {
    return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: ['target-host'] };
  }
  return { execute: true, exitCode: 0, code: 'WAVE2_WINDOW_AUTHORIZED', reasons: [] };
}

async function runAction(action, deps) {
  if (action.kind === 'lf-check') {
    const files = await deps.readTextFiles(action.files);
    const checked = checkControlledLf(files);
    return { ok: checked.ok, reasons: checked.reasons, kind: action.kind };
  }
  if (action.kind === 'template-check') {
    const text = await deps.readText(action.file);
    const checked = assessDshTemplate(text);
    return { ok: checked.ok, reasons: checked.reasons, kind: action.kind };
  }
  if (action.kind === 'cleanup-path') {
    const checked = assertCleanupPath(action.path);
    return { ok: checked.ok, reasons: checked.reasons, kind: action.kind };
  }
  if (action.kind === 'redaction') {
    const findings = (action.texts ?? []).flatMap((text) => (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(String(text)) ? ['secret'] : []));
    return { ok: findings.length === 0, reasons: findings, kind: 'redaction' };
  }
  if (action.kind === 'spawn' || action.command) {
    if (Object.values(action.command?.env ?? {}).some((item) => String(item).includes('__'))) {
      return { ok: false, reasons: ['placeholder'], kind: 'spawn' };
    }
    assertCommandAllowed(action.command);
    const result = await deps.execute(action.command);
    const image = action.command.args?.[1] === 'inspect' ? evaluateImageInspect({ imageId: String(result.stdout ?? '').trim() || null }) : null;
    const ok = result.status === 0 && (image == null || image.ok);
    return { ok, reasons: image?.reasons ?? (ok ? [] : ['exit']), kind: 'spawn', status: result.status, image };
  }
  if (action.kind === 'http' || action.request) {
    assertLabHttpUrl(action.request.url);
    const response = await deps.http(action.request);
    const ok = response.status === (action.expectStatus ?? 200);
    return { ok, reasons: ok ? [] : ['status'], kind: 'http', status: response.status };
  }
  return { ok: false, reasons: ['action'], kind: action.kind ?? 'unknown' };
}

export async function runWave2Window(input = {}, deps = {}) {
  const plan = buildWindowPlan(input);
  const gate = assessWindowGate(input, deps);
  if (!gate.execute) {
    return {
      ok: gate.exitCode === 0,
      exitCode: gate.exitCode,
      code: gate.code,
      runStatus: 'NOT RUN',
      executionAuthorized: false,
      reasons: gate.reasons,
      plan: redactEvidence(plan),
      results: plan.steps.map((step) => ({ id: step.id, execution: 'NOT_RUN', verdict: 'NOT RUN' })),
    };
  }
  const results = [];
  let failed = false;
  if (deps.writeEvidence) {
    await deps.writeEvidence('00-e00.json', {
      e00: E00_STATUS,
      sourceCommit: FROZEN_SOURCE_COMMIT,
      imageBuild: 'NOT_RUN',
      imageId: null,
      replacesProductionImage830ec81c: false,
    });
  }
  for (const step of plan.steps) {
    if (failed && step.cleanup !== true) {
      results.push({ id: step.id, execution: 'SKIPPED', verdict: 'NOT RUN', ok: true });
      continue;
    }
    const actions = step.actions ?? [step];
    const actionResults = [];
    let stepOk = true;
    for (const action of actions) {
      try {
        const outcome = await runAction(action, deps);
        actionResults.push(outcome);
        if (!outcome.ok) stepOk = false;
      } catch (error) {
        actionResults.push({ ok: false, reasons: [error.code || error.message || 'error'] });
        stepOk = false;
      }
      if (!stepOk) break;
    }
    if (deps.writeEvidence) await deps.writeEvidence(step.evidence, redactEvidence({ id: step.id, ok: stepOk, actions: actionResults }));
    results.push({ id: step.id, execution: 'EXECUTED', verdict: stepOk ? 'PASS' : 'FAIL', ok: stepOk, actions: actionResults });
    if (!stepOk && step.cleanup !== true) failed = true;
    if (!stepOk && step.cleanup === true) failed = true;
  }
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'WAVE2_WINDOW_FAIL' : 'WAVE2_WINDOW_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    executionAuthorized: true,
    reasons: [],
    plan: redactEvidence(plan),
    results,
  };
}

export function defaultExecute(command) {
  assertCommandAllowed(command);
  return spawnSync(command.file, command.args, {
    cwd: command.cwd,
    env: { ...process.env, ...(command.env ?? {}) },
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
}

export function validateExecutableSurface(rootDir) {
  const reasons = [];
  const plan = buildWindowPlan();
  let previous = -1;
  for (const gate of WAVE2_GATES) {
    const at = plan.steps.findIndex((step) => step.id === gate);
    if (at < 0 || at < previous) reasons.push(`gate-order:${gate}`);
    else previous = at;
  }
  const commandBlob = JSON.stringify(plan.steps);
  if (commandBlob.includes(WAVE2_LAB_HOST) || /\bssh\b/.test(commandBlob)) reasons.push('plan-targets-remote');
  if (!commandBlob.includes(`${WAVE2_LAB_ORIGIN}${WAVE2_HEALTHZ_PATH}`)) reasons.push('healthz');
  for (const relative of [...NEW_WAVE2_SCRIPTS, `${WAVE2_DIR}/d1-injection.mjs`, `${WAVE2_DIR}/item220-matrix-hook.mjs`]) {
    let text = '';
    try {
      text = readFileSync(resolve(rootDir, relative), 'utf8');
    } catch {
      reasons.push(`missing:${relative}`);
      continue;
    }
    if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(text)) reasons.push(`secret:${relative}`);
  }
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN', plan };
}
