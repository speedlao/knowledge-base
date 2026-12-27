#!/usr/bin/env bash
# 局域网自签证书：为 iOS「添加到主屏幕」（PWA 安装要求 HTTPS）
# 用法: ./gen-certs.sh <host-or-ip>    （本机对外 IP 或域名，写入证书 SAN）
# CA 十年有效；服务器证书 820 天（iOS 上限），过期重跑本脚本即可
set -euo pipefail
HOST="${1:?用法: ./gen-certs.sh <host-or-ip>   （本机 IP 或域名，作为证书 SAN）}"
cd "$(dirname "$0")"
mkdir -p certs

if [ ! -f certs/ca.key ]; then
  openssl genrsa -out certs/ca.key 4096 2>/dev/null
  openssl req -x509 -new -nodes -key certs/ca.key -sha256 -days 3650 \
    -subj "/CN=Knowledge Base LAN CA" -out certs/ca.crt
  echo "已创建本地 CA（certs/ca.crt）"
fi

openssl genrsa -out certs/server.key 2048 2>/dev/null
cat > certs/server.cnf <<EOF
[req]
distinguished_name = dn
[dn]
[ext]
subjectAltName = IP:${HOST},IP:127.0.0.1,DNS:localhost
basicConstraints = CA:FALSE
keyUsage = digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
EOF
openssl req -new -key certs/server.key -subj "/CN=kb.lan" -out certs/server.csr
openssl x509 -req -in certs/server.csr -CA certs/ca.crt -CAkey certs/ca.key -CAcreateserial \
  -days 820 -sha256 -extfile certs/server.cnf -extensions ext -out certs/server.crt 2>/dev/null

echo "完成：certs/{ca.crt,server.crt,server.key}（SAN 含 ${HOST}）"
echo "后续：docker compose up -d ；iPhone 访问 http://${HOST}:8080/kb-root-ca.crt 安装并信任，"
echo "      再访问 https://${HOST}:8443 → Safari 分享 → 添加到主屏幕"
