import pg from 'pg';
import { readFileSync } from 'node:fs';
import { digestContent } from '/app/dist/compiler.js';

const client = new pg.Client();
await client.connect();
const { rows } = await client.query("SELECT manifest, content_digest FROM release_manifest WHERE id='rm.e3.001'");
await client.end();
const m = rows[0].manifest;
const { contentDigest, signature, ...rest } = m;
const computed = digestContent(rest);
console.log('stored  contentDigest:', m.contentDigest);
console.log('db      content_digest:', rows[0].content_digest);
console.log('computed bodyDigest   :', computed);
console.log('keys:', Object.keys(m).join(','));
