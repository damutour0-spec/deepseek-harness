mTLS private-key custody action 鈥?2026-12-09
operator: cocomao via sudo (root) on EAAGP
scope: move private keys only; no certificate rotation; no service restart

before:
  /opt/eaagp/deploy/mtls  775 cocomao:cocomao
  eaagp-ca.key            600 cocomao:cocomao  sha256 ec4a288d05185772321f9db9febe50813a3f0097f9cd84d7e5d5b9b590c83d87
  node.win.1.key          600 cocomao:cocomao  sha256 e30ea40705291c5477b150cab0985b2439ee16213d632ae1bad7c2d346ac6bcd
  node-win.1-mtls.tar.gz  664 cocomao:cocomao  sha256 8426067981d9efda6c8369591c5dafa2f110ac29116841d0471ead50695f52b9 (contains node.win.1.key)

after:
  /opt/eaagp/secrets           700 root:root
  /opt/eaagp/secrets/mtls      700 root:root
  *.key / *mtls*.tar.gz        600 root:root (same sha256)
  public certs copied          644 root:root
  /opt/eaagp/deploy/mtls       755 root:root, no private key material

verification: healthz 200 x3; governance/caddy running restart=0; node heartbeat fresh;
mTLS GET /healthz via new path = HTTP 200 (see mtls-probe.txt).

reference update: only the archived probe tool default path was changed;
see reference-update.txt. Certificate rotation: NOT REQUIRED (keys unchanged).
