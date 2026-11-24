#!/bin/bash
# 发布节点更新包到 Caddy 静态目录（供节点下载），并校验
set -u
PW="${EAAGP_SUDO_PW:?}"
SRC=/tmp/node-pkg-20261124.zip
HOSTDIR=/opt/eaagp/console/dist
NAME=node-pkg-20261124.zip
echo '=== 1) 复制到静态目录（保留目录 inode）==='
echo "$PW" | sudo -S cp "$SRC" "$HOSTDIR/$NAME" || { echo COPY_FAILED; exit 1; }
echo "$PW" | sudo -S chmod 644 "$HOSTDIR/$NAME"
echo -n 'sha256: '; echo "$PW" | sudo -S sha256sum "$HOSTDIR/$NAME" | awk '{print $1}'
echo -n 'size: '; echo "$PW" | sudo -S stat -c %s "$HOSTDIR/$NAME"
echo '=== 2) 容器内可见 ==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c "ls -la /srv/console/$NAME" 2>&1
echo '=== 3) 公网校验 ==='
curl -sk -o /dev/null -w 'code=%{http_code} size=%{size_download} type=%{content_type}\n' "https://eaagp.lcetron.com:4433/$NAME"
curl -sk "https://eaagp.lcetron.com:4433/$NAME" | sha256sum | awk '{print "downloaded_sha256: "$1}'
echo 'PUBLISH_DONE'
