import fs from 'node:fs';
const p = 'deploy/seed-e3-authority.mjs';
let s = fs.readFileSync(p, 'utf8');
const old = `  const entries = [
    { type: 'ROLE', id: 'role.quality-analysis', version: '1.2', digest: D('role.quality-analysis') },
    { type: 'SKILL', id: 'skill.quality.anomaly-analysis', version: '1.4.0', digest: D('skill.quality.anomaly-analysis') },
  ];`;
const neu = `  const entries = [
    { type: 'ROLE', ref: 'role.quality-analysis', version: '1.2', digest: D('role.quality-analysis'), delivery: 'CONFIG', mandatory: true },
    { type: 'SKILL', ref: 'skill.quality.anomaly-analysis', version: '1.4.0', digest: D('skill.quality.anomaly-analysis'), delivery: 'ARTIFACT', mandatory: false },
  ];`;
if (!s.includes(old)) throw new Error('entries block not found');
s = s.replace(old, neu);
if (!s.includes("policyRef: { policyVersion: 'pol.v1' }")) throw new Error('policyRef missing');
fs.writeFileSync(p, s);
console.log('entries patched OK');
