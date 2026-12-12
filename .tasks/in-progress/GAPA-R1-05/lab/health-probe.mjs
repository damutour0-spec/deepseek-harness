// Minimal HTTPS health probe for the LAB bootstrap (avoids PowerShell 5.1 native-arg quoting).
import https from 'node:https';

const port = Number(process.argv[2] || 18085);
const req = https.get({
  host: '127.0.0.1', port, path: '/healthz', rejectUnauthorized: false, timeout: 2000,
}, (res) => {
  let body = '';
  res.on('data', (chunk) => (body += chunk));
  res.on('end', () => {
    process.stdout.write(body);
    process.exit(body.includes('"status":"ok"') ? 0 : 1);
  });
});
req.on('error', () => process.exit(1));
req.on('timeout', () => { req.destroy(); process.exit(1); });
