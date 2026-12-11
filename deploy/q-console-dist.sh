#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/console/dist
echo '=== dist 目录 ==='
ls -la "$D" 2>/dev/null | head -8
echo '=== 是否包含「运行最终产物技术评估」 ==='
grep -rl "运行最终产物技术评估" "$D" 2>/dev/null | head -3 || echo '  NOT FOUND'
echo '=== 是否包含「岗位包工作台」 ==='
grep -rl "岗位包工作台" "$D" 2>/dev/null | head -3 || echo '  NOT FOUND'
echo '=== 是否包含 evaluation-runs 调用 ==='
grep -rl "evaluation-runs" "$D" 2>/dev/null | head -5 || echo '  NOT FOUND'
echo '=== 是否包含 asset-evaluation-runs ==='
grep -rl "asset-evaluation-runs" "$D" 2>/dev/null | head -3 || echo '  NOT FOUND'
echo '=== 构建时间（assets 最新修改） ==='
ls -lt "$D/assets" 2>/dev/null | head -4
echo '=== index.html 引用 ==='
grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' "$D/index.html" 2>/dev/null | head -3
