#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
SRC=/tmp/node-pkg-20261125.zip
NAME=node-pkg-20261125.zip
HOSTDIR=/opt/eaagp/console/dist
echo "$PW" | sudo -S cp "$SRC" "$HOSTDIR/$NAME" || { echo COPY_FAILED; exit 1; }
echo "$PW" | sudo -S chmod 644 "$HOSTDIR/$NAME"
echo -n 'sha256: '; echo "$PW" | sudo -S sha256sum "$HOSTDIR/$NAME" | awk '{print $1}'
curl -sk -o /dev/null -w 'url code=%{http_code} size=%{size_download}\n' "https://eaagp.lcetron.com:4433/$NAME"
echo 'PUBLISH_P07_DONE'
