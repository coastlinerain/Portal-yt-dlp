#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root (sudo ./deploy/setup-nas.sh)." >&2
  exit 1
fi

cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "Create .env from .env.example first." >&2
  exit 1
fi

echo "== identities =="
getent group media >/dev/null || groupadd -g 1500 media
getent group svc-uploader >/dev/null || groupadd -g 1514 svc-uploader
if ! getent passwd svc-uploader >/dev/null; then
  useradd -u 1514 -g svc-uploader -G media -M -d /nonexistent -s /usr/sbin/nologin svc-uploader
fi

echo "== directories =="
install -d -o 1514 -g 1514 -m 700 /DATA/AppData/crate-drop
install -d -o root -g media -m 2770 /DATA/Media/Music/Uploads
install -d -o root -g media -m 2770 /DATA/Media/.crate-drop

echo "== caddy =="
CADDY=/DATA/AppData/caddy/Caddyfile
if ! grep -qE '^crate\.lan[[:space:]]*\{' "$CADDY"; then
  cat >> "$CADDY" <<'EOF'

crate.lan {
  reverse_proxy 127.0.0.1:8090
}
EOF
  echo "Added crate.lan to $CADDY"
else
  echo "crate.lan already present in $CADDY"
fi
docker restart caddy >/dev/null

echo "== local dns =="
DNSMASQ=/DATA/AppData/big-bear-pihole/dnsmasq.d/10-caddy.conf
if [ -f "$DNSMASQ" ]; then
  if ! grep -q 'address=/crate.lan/' "$DNSMASQ"; then
    echo 'address=/crate.lan/192.168.1.67' >> "$DNSMASQ"
    docker restart pihole >/dev/null
    echo "Added crate.lan to Pi-hole local DNS"
  else
    echo "crate.lan already present in Pi-hole local DNS"
  fi
else
  echo "Pi-hole dnsmasq file not found; add crate.lan to local DNS manually"
fi

echo "== build and start =="
docker compose build
docker compose up -d

echo
echo "Crate Drop is on https://crate.lan"
echo "Add crate.lan to Pi-hole local DNS if it does not resolve."
echo "Check: docker compose logs -f crate-drop"
