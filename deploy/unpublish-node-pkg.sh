#!/bin/bash
# 删除已安装完成的节点安装包公开副本
set -u
PW="${EAAGP_SUDO_PW:?}"
TARGET=/opt/eaagp/console/dist/node-pkg-e3-7.zip
echo "$PW" | sudo -S rm -f "$TARGET"
if [ -f "$TARGET" ]; then echo STILL_EXISTS; else echo REMOVED; fi
echo -n 'verify_http='; curl -sk -o /dev/null -w '%{http_code}\n' https://eaagp.lcetron.com:4433/node-pkg-e3-7.zip
