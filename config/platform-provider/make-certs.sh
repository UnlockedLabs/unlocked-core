#!/bin/sh
# Local development only. Makes a certificate authority and a certificate for
# canvas-https, Canvas's HTTPS front end, in /tls (a Docker volume), once.
# The platform provider service reaches every learning platform over HTTPS
# and trusts this authority (SSL_CERT_DIR=/tls/ca); nothing else does.
set -eu
if [ -f /tls/canvas-https/tls.crt ]; then
	echo "local certificates already made"
	exit 0
fi
mkdir -p /tls/ca /tls/private /tls/canvas-https
openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=UnlockEd local development CA" \
	-keyout /tls/private/ca.key -out /tls/ca/ca.crt
openssl req -newkey rsa:2048 -nodes -subj "/CN=canvas-https" \
	-keyout /tls/canvas-https/tls.key -out /tls/private/canvas-https.csr
printf 'subjectAltName=DNS:canvas-https\nextendedKeyUsage=serverAuth\n' >/tls/private/canvas-https.ext
openssl x509 -req -in /tls/private/canvas-https.csr -CA /tls/ca/ca.crt -CAkey /tls/private/ca.key \
	-CAcreateserial -days 825 -extfile /tls/private/canvas-https.ext -out /tls/canvas-https/tls.crt
chmod 644 /tls/ca/ca.crt /tls/canvas-https/tls.crt
chmod 600 /tls/private/ca.key
# nginx reads the key as its own user.
chmod 644 /tls/canvas-https/tls.key
echo "local certificates made"
