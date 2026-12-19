#!/usr/bin/env bash
set -uo pipefail

# Repara el camino de red de ZeroTier cuando conserva un socket UDP ligado a
# una interfaz que ya no existe o queda usando el relay TCP (console:BUG-4078).
# NUNCA se ejecuta desde el repo: el instalador copia este archivo, root-owned,
# a /usr/local/sbin para que systemd no ejecute código editable del proyecto.

PATH=/usr/sbin:/usr/bin:/sbin:/bin
STALE_RESTART=0
FALLBACK_GRACE=180
COOLDOWN=600
STATE_DIR=/run/zerotier-watchdog
STATE=$STATE_DIR/state.json

TEST_MODE=0
SYSNET=/sys/class/net
SS_UDP_FILE=
INFO_FILE=
NOW_OVERRIDE=
ZT_ACTIVE_OVERRIDE=
if [[ ${ZTW_TEST:-} == 1 ]]; then
  TEST_MODE=1
  STATE_DIR=${ZTW_STATE_DIR:-$STATE_DIR}
  STATE=$STATE_DIR/state.json
  SYSNET=${ZTW_SYSNET:-$SYSNET}
  SS_UDP_FILE=${ZTW_SS_UDP_FILE:-}
  INFO_FILE=${ZTW_INFO_FILE:-}
  NOW_OVERRIDE=${ZTW_NOW:-}
  ZT_ACTIVE_OVERRIDE=${ZTW_ZT_ACTIVE:-active}
fi

for dependency in jq ss; do
  if ! command -v "$dependency" >/dev/null 2>&1; then
    printf 'zerotier-watchdog: falta la dependencia %s\n' "$dependency" >&2
    exit 1
  fi
done

log_event() {
  local message=$1
  printf '%s\n' "$message"
  if (( TEST_MODE == 0 )) && command -v logger >/dev/null 2>&1; then
    logger -t zerotier-watchdog -- "$message" || true
  fi
}

previous='{}'
fallback_since=null
last_restart=null
last_restart_reason=
restarts=0

load_previous_state() {
  if [[ -r $STATE ]]; then
    previous=$(jq -c 'if type == "object" then . else {} end' "$STATE" 2>/dev/null) || previous='{}'
  fi
  fallback_since=$(jq -r 'if (.fallbackSince | type) == "number" then (.fallbackSince | floor) else "null" end' <<<"$previous")
  last_restart=$(jq -r 'if (.lastRestart | type) == "number" then (.lastRestart | floor) else "null" end' <<<"$previous")
  last_restart_reason=$(jq -r 'if (.lastRestartReason | type) == "string" then .lastRestartReason else "" end' <<<"$previous")
  restarts=$(jq -r 'if ((.restarts | type) == "number" and .restarts >= 0) then (.restarts | floor) else 0 end' <<<"$previous")
}

write_state() {
  local status=$1
  local detail=$2
  local reason_present=false
  local tmp

  [[ -n $last_restart_reason ]] && reason_present=true
  if ! mkdir -p -- "$STATE_DIR"; then
    return 0
  fi
  chmod 0755 "$STATE_DIR" 2>/dev/null || true
  tmp=$(mktemp "$STATE_DIR/.state.json.XXXXXX") || return 0
  if ! jq -n \
    --argjson ts "$now" \
    --arg status "$status" \
    --arg detail "$detail" \
    --argjson fallbackSince "$fallback_since" \
    --argjson lastRestart "$last_restart" \
    --arg lastRestartReason "$last_restart_reason" \
    --argjson reasonPresent "$reason_present" \
    --argjson restarts "$restarts" \
    '{
      ts: $ts,
      status: $status,
      detail: $detail,
      fallbackSince: $fallbackSince,
      lastRestart: $lastRestart,
      lastRestartReason: (if $reasonPresent then $lastRestartReason else null end),
      restarts: $restarts
    }' >"$tmp"; then
    command rm -f -- "$tmp"
    return 0
  fi
  chmod 0644 "$tmp" 2>/dev/null || true
  mv -f -- "$tmp" "$STATE" 2>/dev/null || true
  return 0
}

zerotier_active() {
  if (( TEST_MODE == 1 )); then
    [[ $ZT_ACTIVE_OVERRIDE == active ]]
  else
    systemctl is-active --quiet zerotier-one
  fi
}

read_udp_sockets() {
  if (( TEST_MODE == 1 )) && [[ -n $SS_UDP_FILE ]]; then
    command cat -- "$SS_UDP_FILE"
  else
    ss -H -lunp
  fi
}

read_zerotier_info() {
  if (( TEST_MODE == 1 )) && [[ -n $INFO_FILE ]]; then
    command cat -- "$INFO_FILE"
  else
    zerotier-cli -j info
  fi
}

extract_scoped_local_address() {
  local line=$1
  local field
  for field in $line; do
    [[ $field =~ :([0-9]+|\*)$ ]] || continue
    if [[ $field =~ %([^:%[:space:]]+):([0-9]+|\*)$ ]]; then
      printf '%s\t%s\n' "${BASH_REMATCH[1]}" "$field"
    fi
    return 0
  done
}

if [[ -n $NOW_OVERRIDE && $NOW_OVERRIDE =~ ^[0-9]+$ ]]; then
  now=$NOW_OVERRIDE
else
  now=$(date +%s)
fi

load_previous_state

if ! zerotier_active; then
  fallback_since=null
  write_state inactive 'zerotier-one no está activo; el watchdog no lo arranca'
  log_event 'zerotier-one no está activo; el watchdog no lo arranca'
  exit 0
fi

stale_sockets=()
while IFS= read -r line; do
  [[ $line == *'"zerotier-one"'* ]] || continue
  while IFS=$'\t' read -r device socket; do
    [[ -n $device ]] || continue
    if [[ ! -e $SYSNET/$device ]]; then
      stale_sockets+=("$socket")
    fi
  done < <(extract_scoped_local_address "$line")
done < <(read_udp_sockets 2>/dev/null)

fallback_active=0
info_json=$(read_zerotier_info 2>/dev/null)
info_status=$?
if (( info_status == 0 )) && jq -e '[.. | objects | .tcpFallbackActive? // empty] | any' >/dev/null 2>&1 <<<"$info_json"; then
  fallback_active=1
fi

condition=
condition_detail=
if (( ${#stale_sockets[@]} > 0 && STALE_RESTART == 0 )); then
  condition=stale-bind
  stale_list=$(IFS='; '; printf '%s' "${stale_sockets[*]}")
  condition_detail="sockets UDP atados a interfaces inexistentes: $stale_list"
fi

pending=0
if (( fallback_active == 1 )); then
  if [[ $fallback_since == null ]]; then
    fallback_since=$now
  fi
  fallback_age=$((now - fallback_since))
  if [[ -z $condition ]] && (( fallback_age >= FALLBACK_GRACE )); then
    condition=tcp-fallback
    condition_detail="relay TCP activo desde hace ${fallback_age} s"
  elif [[ -z $condition ]]; then
    pending=1
  fi
else
  fallback_since=null
fi

if [[ -n $condition ]]; then
  can_restart=0
  if [[ $last_restart == null ]] || (( now - last_restart >= COOLDOWN )); then
    can_restart=1
  fi

  if (( can_restart == 1 )); then
    if (( TEST_MODE == 1 )); then
      printf 'DRY-RUN restart %s\n' "$condition"
    else
      systemctl restart zerotier-one || true
    fi
    last_restart=$now
    last_restart_reason=$condition
    restarts=$((restarts + 1))
    fallback_since=null
    write_state restarted "$condition_detail"
    log_event "reinicio de zerotier-one por $condition: $condition_detail"
  else
    cooldown_left=$((COOLDOWN - (now - last_restart)))
    write_state cooldown "$condition_detail; cooldown por ${cooldown_left} s"
    log_event "condición $condition en cooldown por ${cooldown_left} s: $condition_detail"
  fi
  exit 0
fi

if (( pending == 1 )); then
  fallback_age=$((now - fallback_since))
  write_state fallback-pending "relay TCP activo; gracia ${fallback_age}/${FALLBACK_GRACE} s"
  log_event "relay TCP detectado; esperando gracia ${fallback_age}/${FALLBACK_GRACE} s"
  exit 0
fi

write_state ok 'sin condiciones de reparación'
exit 0
