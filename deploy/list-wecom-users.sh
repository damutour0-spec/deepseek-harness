#!/bin/bash
# 拉取企业微信用户列表（从 .env.prod 读 secret，不落明文）
set -u
ENVF=/opt/eaagp/deploy/.env.prod
CORPID=$(grep -E '^WECOM_CORP_ID=' "$ENVF" | cut -d= -f2-)
SECRET=$(grep -E '^WECOM_CORP_SECRET=' "$ENVF" | cut -d= -f2-)
TOKEN=$(curl -s "https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${CORPID}&corpsecret=${SECRET}" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
echo "token_len=${#TOKEN}"
for dept in 1 192 3578; do
  echo "=== dept ${dept} ==="
  curl -s "https://qyapi.weixin.qq.com/cgi-bin/user/simplelist?access_token=${TOKEN}&department_id=${dept}&fetch_child=1" | head -c 3000
  echo
done
