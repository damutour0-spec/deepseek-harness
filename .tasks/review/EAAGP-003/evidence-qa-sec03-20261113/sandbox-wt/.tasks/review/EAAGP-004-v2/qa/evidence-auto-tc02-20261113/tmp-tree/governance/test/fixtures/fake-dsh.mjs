import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const log = (operation) => appendFileSync(process.env.FAKE_DSH_LOG, JSON.stringify(operation) + '\n');
const patchPath = process.argv[process.argv.indexOf('--patch') + 1];
const patch = JSON.parse(readFileSync(patchPath, 'utf8'));
const presetId = patch[0].insert.find((row) => row.name === '@deepseek-ai/dsh-agent-preset-registry')?.config?.default;
log({ method: 'launch', presetId, patchPath });
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  const { id, method, params } = message;
  log({ method, params });
  if (method === 'initialize') send({ jsonrpc: '2.0', id, result: { serverInfo: { name: 'fake-dsh' } } });
  else if (method === 'session/working-directory/get') {
    if (process.env.FAKE_DSH_FAIL_PRESET !== presetId) {
      process.stderr.write('MFG_POLICY_EVENT ' + JSON.stringify({
        sessionId: params.sessionId,
        type: 'plugin:mfg/permission-pep/activated', data: { presetId },
      }) + '\n');
    }
    send({ jsonrpc: '2.0', id, result: { cwd: process.cwd() } });
  } else if (method === 'session/prompt') send({ jsonrpc: '2.0', id, result: { messageId: 'msg.fake' } });
  else if (['session/wait', 'session/resume', 'shutdown'].includes(method)) {
    send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'shutdown') setTimeout(() => process.exit(0), 20);
  } else send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method: ${method}` } });
});
