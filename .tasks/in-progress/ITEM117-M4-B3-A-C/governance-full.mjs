// Boots the production buildGovernanceApp against the isolated database.
// AUTH_DISABLED=false. No MARKET_* and no AUTHZ_PEP_MODE.

process.env.AUTH_DISABLED = 'false';
process.env.RUNTIME_IDENTITY_MODE = 'enforce';
delete process.env.AUTHZ_PEP_MODE;
delete process.env.DEPLOYMENT_ENV;
for (const key of Object.keys(process.env)) {
  if (key.startsWith('MARKET_')) delete process.env[key];
}
process.title = 'governance-full-item117-ac';

import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const gov = fileURLToPath(new URL('../../../governance/', import.meta.url));
const require = createRequire(join(gov, 'package.json'));
const { Pool } = require('pg');
const { buildGovernanceApp } = await import(pathToFileURL(join(gov, 'src/index.ts')).href);

const url = new URL(process.env.DATABASE_URL);
if (Number(url.port || 5432) === 5432) throw new Error('refusing the default Postgres port');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const app = buildGovernanceApp(pool);
const port = Number(process.env.FULL_PORT || 18118);
await app.listen({ port, host: '127.0.0.1' });
console.log(`FULL_READY port=${port} pid=${process.pid}`);
