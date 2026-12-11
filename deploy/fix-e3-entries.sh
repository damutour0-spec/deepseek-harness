#!/bin/bash
# 修正 seed 的 entries 字段（ref/delivery），然后重跑 seed + 信任 + 会话
set -eu
cd /tmp
python3 - <<'PY'
import re
p = '/tmp/seed-e3-authority.mjs'
s = open(p, encoding='utf-8').read()
old = """  const entries = [
    { type: 'ROLE', id: 'role.quality-analysis', version: '1.2', digest: D('role.quality-analysis') },
    { type: 'SKILL', id: 'skill.quality.anomaly-analysis', version: '1.4.0', digest: D('skill.quality.anomaly-analysis') },
  ];"""
new = """  const entries = [
    { type: 'ROLE', ref: 'role.quality-analysis', version: '1.2', digest: D('role.quality-analysis'), delivery: 'CONFIG', mandatory: true },
    { type: 'SKILL', ref: 'skill.quality.anomaly-analysis', version: '1.4.0', digest: D('skill.quality.anomaly-analysis'), delivery: 'ARTIFACT', mandatory: false },
  ];"""
assert old in s, 'entries block not found'
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print('entries patched')
PY
bash /tmp/run-seed-e3.sh > /tmp/out.txt 2>&1 || true
tail -2 /tmp/out.txt
tail -1 /tmp/out.txt > /tmp/rel-trust.env
bash /tmp/apply-rel-trust.sh 2>&1 | tail -2
bash /tmp/create-e3-session.sh 2>&1 | tail -3
