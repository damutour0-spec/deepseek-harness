// Reuse and extension list for the wave-2 executable window driver.
// Data only: this module does not spawn, connect, or read secrets.
export const WAVE2_CONFIRM_ENV = 'WAVE2_WINDOW_CONFIRM';
export const WAVE2_CONFIRM_VALUE = 'WAVE2-ISOLATED-LAB-WINDOW';
export const WAVE2_LAB_HOST = '10.0.6.185';
export const WAVE2_LAB_MARKER = 'isolated-lab-10.0.6.185';
export const WAVE2_LAB_ORIGIN = 'https://localhost:14433';
export const WAVE2_HEALTHZ_PATH = '/healthz';
export const WAVE2_LAB_DB = Object.freeze({
  host: '127.0.0.1',
  port: 15432,
  database: 'mfg_governance_lab',
  role: 'mfg',
});
// mfg is the isolated LAB owner and the runtime login from LAB_PG_USER.
// eaagp_app is a NOLOGIN grantee and is not a LAB connection role.
// mfg is refused on every non-LAB target. REVOKE and GRANT still require ownerInjection.
export const WAVE2_LAB_OWNER_ROLE = 'mfg';
export const WAVE2_LAB_RUNTIME_ROLE = 'mfg';
export const WAVE2_LAB_APP_ROLE = 'eaagp_app';
export const WAVE2_COMPOSE_PROJECT = 'eaagp-lab182';
export const LAB182_DIR = '.tasks/in-progress/ITEM-182-EXTERNAL-LAB';
export const WAVE2_DIR = '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE';

export const REUSED_LAB182_SCRIPTS = Object.freeze([
  `${LAB182_DIR}/baseline-prod-readonly.mjs`,
  `${LAB182_DIR}/preflight-item182.mjs`,
  `${LAB182_DIR}/preregister-lab182-node.mjs`,
  `${LAB182_DIR}/lab182-node-prereg.mjs`,
  `${LAB182_DIR}/run-item182-external-lab.mjs`,
  `${LAB182_DIR}/item182-matrix-assertions.mjs`,
  `${LAB182_DIR}/compose.lab182.yml`,
]);

export const NEW_WAVE2_SCRIPTS = Object.freeze([
  `${WAVE2_DIR}/run-wave2-window.mjs`,
  `${WAVE2_DIR}/wave2-executable-gate.mjs`,
  `${WAVE2_DIR}/d1-injection.mjs`,
  `${WAVE2_DIR}/item220-matrix-hook.mjs`,
  `${WAVE2_DIR}/wave2-reuse-manifest.mjs`,
  `${WAVE2_DIR}/wave2-fault-proxy.mjs`,
  `${WAVE2_DIR}/wave2-decision-replay.mjs`,
  `${WAVE2_DIR}/wave2-n9-timestamp.mjs`,
  `${WAVE2_DIR}/wave2-lab-https.mjs`,
  `${WAVE2_DIR}/wave2-b2-materials.mjs`,
  `${WAVE2_DIR}/wave2-b2-run-tree.mjs`,
  `${WAVE2_DIR}/wave2-b2-freeze.mjs`,
  `${WAVE2_DIR}/wave2-b2-host-plan.mjs`,
  `${WAVE2_DIR}/wave2-b3-fixtures.mjs`,
]);

// Scripts invoked by the driver. The assertion module and the prereg SQL module
// are imported by those scripts; they are reused and not spawned directly.
export const SPAWNABLE_SCRIPTS = Object.freeze([
  `${LAB182_DIR}/baseline-prod-readonly.mjs`,
  `${LAB182_DIR}/preflight-item182.mjs`,
  `${LAB182_DIR}/preregister-lab182-node.mjs`,
  `${LAB182_DIR}/run-item182-external-lab.mjs`,
  `${WAVE2_DIR}/d1-injection.mjs`,
  `${WAVE2_DIR}/item220-matrix-hook.mjs`,
  `${WAVE2_DIR}/wave2-b3-fixtures.mjs`,
  'node-agent/node-agent.mjs',
]);

export const WINDOW_AUTHORIZATION_SCHEMA = 'wave2-window-authorization-20261227';

export const REUSE_DIFFERENCES = Object.freeze([
  {
    id: 'baseline',
    reused: `${LAB182_DIR}/baseline-prod-readonly.mjs`,
    change: 'called for pre, mid, and post; the 05e file is not modified',
  },
  {
    id: 'restore',
    reused: `${LAB182_DIR}/compose.lab182.yml`,
    change: 'Step2 runs the existing lab-pg-restore service. The D4 synthetic probe is a different project and is not the wave-2 restore',
  },
  {
    id: 'preregister',
    reused: `${LAB182_DIR}/preregister-lab182-node.mjs`,
    change: 'Step4a reuses the D9 upsert. Wave-2 node id and SESSION_RESOURCE_ID come from the lab env template placeholders',
  },
  {
    id: 'preflight',
    reused: `${LAB182_DIR}/preflight-item182.mjs`,
    change: 'ran after the node-agent step, matching the wave-2 order. The 05e preflight source is not modified',
  },
  {
    id: 'matrix',
    reused: `${LAB182_DIR}/run-item182-external-lab.mjs`,
    change: 'the 13-case runner stays intact. item220-matrix-hook.mjs invokes it, reads its results.json and report.md, then collects the two new runtimeActor cases',
  },
  {
    id: 'd1',
    reused: `${WAVE2_DIR}/wave2-offline-contracts.mjs`,
    change: 'evaluators stay the source of PASS/FAIL. d1-injection.mjs adds SQL, the loopback fault proxy, the decision-replay component, and cleanup',
  },
]);
