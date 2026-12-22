#!/bin/sh
set -e

CERT_DIR="/etc/nginx/certs"
WEB_ROOT="/usr/share/nginx/html"
mkdir -p "$CERT_DIR" "$WEB_ROOT"

if [ ! -f "$CERT_DIR/ca.crt" ] || [ ! -f "$CERT_DIR/local.crt" ]; then
  # 1. Generate Local Root CA
  openssl genrsa -out "$CERT_DIR/ca.key" 2048 2>/dev/null
  cat > "$CERT_DIR/ca.cnf" <<'EOF'
[req]
distinguished_name = req_dn
x509_extensions = v3_ca
prompt = no

[req_dn]
CN = FormCheck AI Local Root CA
O = FormCheck AI

[v3_ca]
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always,issuer
basicConstraints = critical, CA:true
keyUsage = critical, digitalSignature, cRLSign, keyCertSign
EOF

  openssl req -x509 -new -nodes -key "$CERT_DIR/ca.key" -sha256 -days 3650 \
    -out "$CERT_DIR/ca.crt" -config "$CERT_DIR/ca.cnf" 2>/dev/null

  # 2. Build SAN list including localhost, user LAN IPs, and optional LAN_IP env var
  SAN_LIST="DNS:localhost,DNS:formcheck.local,IP:127.0.0.1,IP:192.168.31.13,IP:192.168.2.36"
  if [ -n "$LAN_IP" ]; then
    SAN_LIST="${SAN_LIST},IP:${LAN_IP}"
  fi

  openssl genrsa -out "$CERT_DIR/local.key" 2048 2>/dev/null
  openssl req -new -key "$CERT_DIR/local.key" -out "$CERT_DIR/local.csr" \
    -subj "/CN=FormCheck AI Local Server/O=FormCheck AI" 2>/dev/null

  cat > "$CERT_DIR/server_ext.cnf" <<EOF
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, nonRepudiation, keyEncipherment, dataEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${SAN_LIST}
EOF

  openssl x509 -req -in "$CERT_DIR/local.csr" \
    -CA "$CERT_DIR/ca.crt" -CAkey "$CERT_DIR/ca.key" -CAcreateserial \
    -out "$CERT_DIR/local.crt" -days 825 -sha256 \
    -extfile "$CERT_DIR/server_ext.cnf" 2>/dev/null
fi

cp "$CERT_DIR/ca.crt" "$WEB_ROOT/formcheck-ca.crt"
