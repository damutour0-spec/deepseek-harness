// Dry-run checklist for the later B-2 host window. This file does not connect or build.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { B2_CANDIDATE_BASE, OWNER_DECISION_CASES } from './wave2-b2-freeze.mjs';
import { PRODUCTION_IMAGE_ID } from './wave2-offline-contracts.mjs';

export function buildB2HostPlan() {
  return {
    schema: 'wave2-b2-host-plan-20261227',
    execution: 'NOT_RUN',
    hostStarted: false,
    candidateBase: B2_CANDIDATE_BASE,
    frozenHead: null,
    replacesProductionImage830ec81c: false,
    productionImageId: PRODUCTION_IMAGE_ID,
    forbiddenTargets: ['10.0.6.185 ssh from this offline script', 'node.win.1', 'production compose', 'sealed evidence directories'],
    ownerDecisionCases: OWNER_DECISION_CASES.map((caseId) => ({
      caseId,
      verdict: 'NOT RUN',
      ownerAccepted: false,
    })),
    steps: [
      { id: 'materials', status: 'NOT_RUN', action: 'generate CA, node and governance certs, trusted public keys, RIT file, and the lab password into RUN_DIR with mode 0600' },
      { id: 'run-tree', status: 'NOT_RUN', action: 'copy node-agent/node-agent.mjs, write config.env and lab.env with no placeholders, then clear the agent log on teardown' },
      { id: 'window-auth', status: 'NOT_RUN', action: 'place the window authorization, lab marker, and isolated .env.lab182 on the host after a later written authorization' },
      { id: 'base-image', status: 'NOT_RUN', action: 'require a local node:22-slim image already present; do not pull from this script' },
      { id: 'npm-registry', status: 'NOT_RUN', action: 'governance image build runs npm ci; if the registry is unavailable, stop' },
      { id: 'image-build', status: 'NOT_RUN', action: 'build from the frozen governance context with pull disabled; image id stays null until that build' },
      { id: 'e00-bind', status: 'NOT_RUN', action: 'fill frozen HEAD, archive sha256, config digest, and image id only after the build; do not invent them' },
      { id: 'remote-freeze', status: 'NOT_RUN', action: 'full remote freeze of the isolated lab only, after A/C PASS of this offline PR and a separate host authorization' },
      { id: 'cleanup', status: 'NOT_RUN', action: 'archive the new evidence directory and delete only that RUN_DIR realpath; do not touch node.win.1 or production image 830ec81c' },
    ],
  };
}

export function evaluateB2HostPlan(plan) {
  const reasons = [];
  if (plan?.execution !== 'NOT_RUN' || plan?.hostStarted !== false) reasons.push('started');
  if (plan?.candidateBase !== B2_CANDIDATE_BASE) reasons.push('candidate-base');
  if (plan?.frozenHead != null) reasons.push('frozen-head');
  if (plan?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (plan?.productionImageId !== PRODUCTION_IMAGE_ID) reasons.push('production-image');
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  if (steps.length < 9) reasons.push('steps');
  if (steps.some((step) => step.status !== 'NOT_RUN')) reasons.push('step-status');
  const decisions = plan?.ownerDecisionCases ?? [];
  for (const id of OWNER_DECISION_CASES) {
    const row = decisions.find((item) => item.caseId === id);
    if (!row || row.verdict !== 'NOT RUN' || row.ownerAccepted !== false) reasons.push(`owner:${id}`);
  }
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}

function main() {
  const refused = process.argv.slice(2).find((token) => ['--build', '--push', '--up', '--ssh', '--docker'].includes(token));
  if (refused) {
    console.error(`WAVE2_B2_HOST_REFUSED ${refused}`);
    process.exit(2);
  }
  const plan = buildB2HostPlan();
  const judged = evaluateB2HostPlan(plan);
  if (!judged.ok) {
    console.error('WAVE2_B2_HOST_FAIL');
    process.exit(1);
  }
  console.log(JSON.stringify(plan, null, 2));
  console.log('WAVE2_B2_HOST_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
