#!/bin/sh
set -eu
openssl req -x509 -newkey rsa:2048 -keyout /certs/ca.key -out /certs/ca.crt -days 2 -nodes -subj "/CN=C1-STARTUP-LAB-TEST-CA-NOT-PRODUCTION"
openssl req -newkey rsa:2048 -keyout /certs/server.key -out /certs/server.csr -nodes -subj "/CN=localhost/OU=C1-STARTUP-LAB-TEST-ONLY" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
openssl x509 -req -in /certs/server.csr -CA /certs/ca.crt -CAkey /certs/ca.key -CAcreateserial -out /certs/server.crt -days 2 -copy_extensions copy
openssl x509 -in /certs/server.crt -noout -subject -ext subjectAltName
rm -f /certs/server.csr
echo CERTS_OK
