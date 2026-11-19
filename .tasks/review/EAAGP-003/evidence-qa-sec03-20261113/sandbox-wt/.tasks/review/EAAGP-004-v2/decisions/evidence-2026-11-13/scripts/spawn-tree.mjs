// Experimental harness only. Builds a small process tree (root -> child -> grandchild + TCP listener).
// Deliberately writes no files: process discovery is done by the outer harness through WMI CommandLine.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(import.meta.url);
const role = process.argv[2] || 'root';
const port = Number(process.env.TREE_PORT || 39876);

if (role === 'root') {
  const child = spawn(process.execPath, [file, 'child'], { stdio: 'ignore', windowsHide: true, env: process.env });
  setInterval(() => {}, 1000);
} else if (role === 'child') {
  const grand = spawn(process.execPath, [file, 'grand'], { stdio: 'ignore', windowsHide: true, env: process.env });
  setInterval(() => {}, 1000);
} else if (role === 'grand') {
  const server = createServer((s) => s.end('ok'));
  server.listen(port, '127.0.0.1');
  setInterval(() => {}, 1000);
}
