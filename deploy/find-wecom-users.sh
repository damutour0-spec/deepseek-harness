#!/bin/bash
# 查找特定用户（黄国庆 / 刘国良 / 刘国良）
set -u
ENVF=/opt/eaagp/deploy/.env.prod
CORPID=$(grep -E '^WECOM_CORP_ID=' "$ENVF" | cut -d= -f2-)
SECRET=$(grep -E '^WECOM_CORP_SECRET=' "$ENVF" | cut -d= -f2-)
TOKEN=$(curl -s "https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${CORPID}&corpsecret=${SECRET}" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
curl -s "https://qyapi.weixin.qq.com/cgi-bin/user/simplelist?access_token=${TOKEN}&department_id=1&fetch_child=1" -o /tmp/wxusers.json
echo "size=$(wc -c < /tmp/wxusers.json)"
echo "=== 匹配 ==="
grep -oE '\{"name":"[^"]*","department":\[[^]]*\],"userid":"[^"]*"\}' /tmp/wxusers.json | grep -E '黄国庆|刘国良|刘国良' || echo "未匹配到（可能名字不同）"
echo "=== 总人数 ==="
grep -o '"userid"' /tmp/wxusers.json | wc -l
