#!/bin/bash
set -u
G=/opt/eaagp/governance
echo '=== 顶层条目 ==='
ls -1 "$G"
echo '=== 构建所需文件 ==='
for f in Dockerfile package.json package-lock.json tsconfig.json; do
  if [ -f "$G/$f" ]; then echo "$f OK"; else echo "$f MISSING"; fi
done
for d in src config public db scripts; do
  if [ -d "$G/$d" ]; then echo "$d/ OK ($(find "$G/$d" -type f | wc -l) files)"; else echo "$d/ MISSING"; fi
done
echo '=== src 中 .ts 数量 ==='
find "$G/src" -name '*.ts' 2>/dev/null | wc -l
echo '=== 磁盘剩余 ==='
df -h /opt | tail -1
