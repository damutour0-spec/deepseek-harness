// 有界 soak：报告真实成功率，不将短运行描述为长期在线验收。
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDshSdkAdapter } from '../src/dsh-sdk-adapter.ts';

const controlPlane = process.env.CONTROL_PLANE ?? 'http://localhost:3000';
const artifactId = process.env.SOAK_ARTIFACT_ID;
if (!artifactId) throw new Error('SOAK_ARTIFACT_ID is required');
const target = process.env.SOAK_TARGET ?? `soak.${process.pid}`;
const iterations = Number(process.env.SOAK_ITERATIONS ?? 60);
const intervalMs = Number(process.env.SOAK_INTERVAL_MS ?? 60000);
const response = await fetch(`${controlPlane}/api/v1/build-artifacts/${artifactId}`);
if (!response.ok) throw new Error(`artifact lookup failed: ${response.status}`);
const artifact = await response.json();
const adapter = createDshSdkAdapter({
  controlPlane, runtimeVersion: artifact.runtime_version,
  dshCli: process.env.DSH_CLI,
  provider: process.env.DSH_PROVIDER,
  model: process.env.DSH_MODEL,
  cwd: process.env.DSH_CWD,
  artifactRoot: process.env.SOAK_ARTIFACT_ROOT,
  bundleRoot: process.env.DSH_BUNDLE_ROOT,
});
const report = { startedAt: new Date().toISOString(), artifactId, target, requested: iterations, completed: 0, failures: [] };
try {
  await adapter.activate(artifact, target);
  for (let index = 0; index < iterations; index += 1) {
    const taskRunId = `${target}.run.${index}`;
    try {
      await adapter.startTask(taskRunId, { prompt: process.env.SOAK_PROMPT ?? 'Reply with OK only.' });
      const checkpoint = await adapter.getCheckpoint(taskRunId);
      await adapter.close();
      const observed = await adapter.reconcile(target);
      if (observed.status !== 'ready') throw new Error(observed.lastError ?? 'runtime not ready');
      await adapter.restoreCheckpoint(taskRunId, checkpoint);
      report.completed += 1;
    } catch (error) {
      report.failures.push({ taskRunId, error: error instanceof Error ? error.message : String(error) });
    }
    report.finishedAt = new Date().toISOString();
    const output = resolve(process.env.SOAK_OUTPUT ?? '.runtime/soak-latest.json');
    mkdirSync(resolve(output, '..'), { recursive: true });
    writeFileSync(output, JSON.stringify(report, null, 2));
    if (index + 1 < iterations) await new Promise((resolveWait) => setTimeout(resolveWait, intervalMs));
  }
} finally {
  await adapter.close();
}
console.log(JSON.stringify(report, null, 2));
if (report.completed !== iterations) process.exitCode = 1;
