#!/usr/bin/env bash
set -euo pipefail

# Retira únicamente la copia root-owned, las units y el estado runtime del
# watchdog. Es seguro repetirlo aunque la instalación ya no exista.

if [[ $EUID -ne 0 ]]; then
  printf 'Corré: sudo bin/uninstall-zerotier-watchdog.sh\n' >&2
  exit 1
fi

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/.." && pwd)
: "$REPO_ROOT"

systemctl disable --now zerotier-watchdog.timer >/dev/null 2>&1 || true
systemctl stop zerotier-watchdog.service >/dev/null 2>&1 || true

command rm -f -- /usr/local/sbin/zerotier-watchdog
command rm -f -- /etc/systemd/system/zerotier-watchdog.service
command rm -f -- /etc/systemd/system/zerotier-watchdog.timer
systemctl daemon-reload
command rm -rf -- /run/zerotier-watchdog

printf 'Watchdog de ZeroTier desinstalado.\n'
