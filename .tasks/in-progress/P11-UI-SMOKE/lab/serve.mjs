// Lab entry. The product process only listens when argv is src/index.ts or the
// container migrate script. This file calls the same buildGovernanceApp without
// changing that product rule. AUTH_DISABLED stays false.
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const require = createRequire(resolve(repoRoot, 'governance/package.json'));
const { Pool } = require('pg');
const { buildGovernanceApp } = await import(pathToFileURL(resolve(repoRoot, 'governance/src/index.ts')).href);

if (process.env.AUTH_DISABLED === 'true') {
  throw new Error('P11-139 lab refuses AUTH_DISABLED=true');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const app = buildGovernanceApp(pool);
const port = Number(process.env.PORT ?? 34445);
await app.listen({ port, host: '127.0.0.1' });
console.log(`p11-139 lab governance listening on 127.0.0.1:${port}`);
