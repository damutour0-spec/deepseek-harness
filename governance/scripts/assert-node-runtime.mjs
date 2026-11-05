import diagnostics from 'node:diagnostics_channel';

const major = Number(process.versions.node.split('.')[0]);
if (major < 20 || typeof diagnostics.tracingChannel !== 'function') {
  console.error(`Node.js runtime incompatible: ${process.version} (${process.execPath})`);
  console.error('Fastify 5 requires Node.js 20+ with diagnostics_channel.tracingChannel.');
  console.error('Switch this terminal to Node.js 22 LTS, then rerun the command. Check with: node -p "process.version + \' \' + process.execPath"');
  process.exit(1);
}
