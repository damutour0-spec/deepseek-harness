import pg from 'pg';
const client = new pg.Client();
await client.connect();
const { rows } = await client.query(
  'SELECT id, artifact_id, content_digest, status, signature FROM package_release WHERE id=$1', ['rel.e3.001'],
);
console.log('ROW=' + JSON.stringify(rows[0] ?? null));
await client.end();
