#!/usr/bin/env bash
set -euo pipefail

# Instala una COPIA root-owned deliberada del watchdog. El timer jamás ejecuta
# código editable del repo: hacerlo permitiría que una edición local escalara
# a root en la siguiente activación de systemd.

if [[ $EUID -ne 0 ]]; then
  printf 'Corré: sudo bin/install-zerotier-watchdog.sh\n' >&2
  exit 1
fi

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/.." && pwd)
SOURCE_DIR=$REPO_ROOT/systemd/zerotier-watchdog

for dependency in ss jq zerotier-cli systemctl; do
  if ! command -v "$dependency" >/dev/null 2>&1; then
    printf 'Falta la dependencia requerida: %s\n' "$dependency" >&2
    exit 1
  fi
done

bash -n "$SOURCE_DIR/zerotier-watchdog.sh"
install -o root -g root -m 0755 "$SOURCE_DIR/zerotier-watchdog.sh" /usr/local/sbin/zerotier-watchdog
install -o root -g root -m 0644 "$SOURCE_DIR/zerotier-watchdog.service" /etc/systemd/system/zerotier-watchdog.service
install -o root -g root -m 0644 "$SOURCE_DIR/zerotier-watchdog.timer" /etc/systemd/system/zerotier-watchdog.timer

systemctl daemon-reload
systemctl enable --now zerotier-watchdog.timer
systemctl start zerotier-watchdog.service

systemctl list-timers zerotier-watchdog.timer --no-pager
if [[ -r /run/zerotier-watchdog/state.json ]]; then
  command cat /run/zerotier-watchdog/state.json
else
  printf 'El watchdog todavía no escribió /run/zerotier-watchdog/state.json\n'
fi
