#!/bin/bash
cd /opt/eaagp/deploy/mtls
awk 'BEGIN{n=0} /BEGIN CERTIFICATE/{n++} n>=3{print}' /opt/eaagp/deploy/certs/lcetron.com.pem > root-only.pem
echo "root certs=$(grep -c 'BEGIN CERTIFICATE' root-only.pem)"
openssl x509 -in root-only.pem -noout -subject -issuer 2>&1 | head -2
echo '=== verify with root-only ==='
echo | openssl s_client -connect 127.0.0.1:4433 -servername eaagp.lcetron.com -CAfile root-only.pem 2>&1 | grep -E 'Verify return code' | head -1
echo '=== verify with full chain ==='
echo | openssl s_client -connect 127.0.0.1:4433 -servername eaagp.lcetron.com -CAfile /opt/eaagp/deploy/certs/lcetron.com.pem 2>&1 | grep -E 'Verify return code' | head -1
