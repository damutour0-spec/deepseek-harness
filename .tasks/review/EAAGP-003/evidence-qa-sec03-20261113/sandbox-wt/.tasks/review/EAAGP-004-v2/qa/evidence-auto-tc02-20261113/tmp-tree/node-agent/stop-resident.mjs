import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from './resident.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const configFile = process.env.RESIDENT_CONFIG ?? join(__dirname, 'resident.env');
const fileConfig = existsSync(configFile) ? parseEnvText(readFileSync(configFile, 'utf8')) : {};
const config = { ...fileConfig, ...process.env };
const logDir = resolve(__dirname, config.RESIDENT_LOG_DIR ?? '.runtime');
const stateFile = join(logDir, 'node-agent-resident-state.json');
const lockFile = join(logDir, 'node-agent-resident.lock');
const stopFile = join(logDir, 'node-agent-resident.stop');

let supervisorPid = null;
try { supervisorPid = JSON.parse(readFileSync(stateFile, 'utf8')).supervisorPid; } catch {}
if (!supervisorPid) {
  try { supervisorPid = JSON.parse(readFileSync(lockFile, 'utf8')).pid; } catch {}
}
if (!supervisorPid) {
  console.log('resident supervisor is not running');
  process.exit(0);
}

writeFileSync(stopFile, String(Date.now()));
console.log(`stop requested for supervisor pid=${supervisorPid}`);
const deadline = Date.now() + 20000;
while (Date.now() < deadline) {
  if (!existsSync(stateFile) && !existsSync(lockFile)) {
    console.log('resident supervisor stopped');
    process.exit(0);
  }
  await new Promise((resolveWait) => setTimeout(resolveWait, 250));
}
throw new Error('resident supervisor did not stop within 20s');
