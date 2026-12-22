#!/usr/bin/env bash
# Install or update vibenessd (Vibeness Headless Remote Host Daemon) on Linux (systemd)
#
# Usage:
#   VIBENESS_RELAY_URL=wss://relay.yourdomain.com ./install-vibenessd.sh
#   # Or for direct HTTPS (e.g. behind cloudflared / nginx):
#   VIBENESS_DIRECT_URL=https://vibeness.yourdomain.com ./install-vibenessd.sh

set -euo pipefail

BIN_SRC="${VIBENESS_BIN_SRC:-/usr/local/bin/vibenessd}"
SERVICE_NAME="vibenessd"
HOST_NAME="${VIBENESS_HOST_NAME:-$(hostname)}"
PORT="${VIBENESS_PORT:-1421}"
BIND_HOST="${VIBENESS_HOST:-127.0.0.1}"
RELAY_URL="${VIBENESS_RELAY_URL:-}"
DIRECT_URL="${VIBENESS_DIRECT_URL:-}"
RELAY_TOKEN="${VIBENESS_RELAY_TOKEN:-}"
WORKSPACE="${VIBENESS_WORKSPACE:-}"
RUN_USER="${VIBENESS_USER:-$(whoami)}"
RUN_HOME="$(eval echo "~${RUN_USER}")"

if [ ! -x "$BIN_SRC" ]; then
  echo "Error: vibenessd binary not found at $BIN_SRC"
  echo "Copy the compiled Linux binary there first, or set VIBENESS_BIN_SRC=/path/to/vibenessd"
  exit 1
fi

ENV_FILE="${RUN_HOME}/.vibeness/daemon/vibenessd.env"
mkdir -p "$(dirname "$ENV_FILE")"
chmod 700 "$(dirname "$ENV_FILE")"

cat > "$ENV_FILE" <<EOF
VIBENESS_DAEMON=1
VIBENESS_HOST=${BIND_HOST}
VIBENESS_PORT=${PORT}
VIBENESS_HOST_NAME=${HOST_NAME}
VIBENESS_WORKSPACE=${WORKSPACE:-${RUN_HOME}}
VIBENESS_RELAY_URL=${RELAY_URL}
VIBENESS_DIRECT_URL=${DIRECT_URL}
VIBENESS_RELAY_TOKEN=${RELAY_TOKEN}
EOF
chmod 600 "$ENV_FILE"

cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=Vibeness Remote Host Daemon (${HOST_NAME})
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Environment=HOME=${RUN_HOME}
Environment=PATH=${RUN_HOME}/.bun/bin:${RUN_HOME}/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
EnvironmentFile=${ENV_FILE}
ExecStart=${BIN_SRC}
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}"
systemctl restart "${SERVICE_NAME}"

echo ""
echo "✓ vibenessd is running!"
echo ""
"${BIN_SRC}" pair ${RELAY_URL:+--relay "$RELAY_URL"} ${DIRECT_URL:+--direct "$DIRECT_URL"}
