# Runbook — watchdog del camino de red de ZeroTier

## Resumen

El watchdog de sistema corrige automáticamente el camino degradado de ZeroTier
descrito en `console:BUG-4078`. Corre cada 60 segundos, reinicia únicamente
`zerotier-one` cuando hay evidencia suficiente y deja un estado legible por la
consola en `/run/zerotier-watchdog/state.json`.

## Síntoma y causa

La consola por ZeroTier se vuelve lenta o intermitente aunque la LAN siga sana.
`ss` muestra el socket UDP 9993 ligado a una interfaz que ya no existe, por
ejemplo `192.168.100.224%if2:9993`, después de que el adaptador USB se
re-enumeró con otro ifindex. La IP puede conservarse, pero `zerotier-one` no se
vuelve a ligar solo y termina usando su relay TCP por el puerto 443.

No se rehabilita el WiFi para ZeroTier. `local.conf` lo excluye deliberadamente
por `console:BUG-4076`; este arreglo recupera el bind del adaptador permitido y
no cambia esa política.

## Cómo funciona

El timer ejecuta una copia root-owned instalada en
`/usr/local/sbin/zerotier-watchdog`, nunca el script editable del repo.

- Si `zerotier-one` está inactivo, registra `inactive` y no lo arranca.
- Si un socket UDP de `zerotier-one` tiene `%DEV` y `DEV` ya no existe en
  `/sys/class/net`, reinicia de inmediato por `stale-bind`.
- Si `zerotier-cli -j info` informa `tcpFallbackActive=true`, espera una gracia
  de 180 segundos y reinicia por `tcp-fallback` si el relay persiste.
- Después de un auto-reparo aplica un cooldown de 600 segundos para evitar un
  ciclo de reinicios.
- Escribe el estado de forma atómica en
  `/run/zerotier-watchdog/state.json`, con permisos 0644. El directorio queda
  en 0755 para que Salud pueda leerlo sin root.

## Instalar y desinstalar

La instalación es manual y requiere sudo:

```bash
sudo bin/install-zerotier-watchdog.sh
```

Para retirarlo:

```bash
sudo bin/uninstall-zerotier-watchdog.sh
```

El instalador valida dependencias y sintaxis, actualiza las copias instaladas,
recarga systemd, habilita el timer y ejecuta el chequeo una vez. Se puede volver
a correr para desplegar una versión nueva.

## Verificar

```bash
systemctl list-timers zerotier-watchdog.timer
cat /run/zerotier-watchdog/state.json
journalctl -u zerotier-watchdog
```

En la pestaña Salud, el chequeo `zerotier` muestra el bind UDP, si hay una
conexión TCP establecida al puerto 443, el estado del timer y el último
auto-reparo.

## Probar el detector sin reiniciar servicios

El modo de prueba solo se activa con `ZTW_TEST=1`. Reemplaza las entradas de
`ss`, `zerotier-cli`, `/sys/class/net`, el reloj y el estado del servicio por
archivos o valores simulados. En este modo nunca llama a `systemctl restart` y
en su lugar imprime `DRY-RUN restart <motivo>`.

Ejemplo mínimo para un bind muerto:

```bash
prueba=$(mktemp -d)
mkdir -p "$prueba/sysnet" "$prueba/state"
printf '%s\n' 'UNCONN 0 0 192.168.100.224%if2:9993 0.0.0.0:* users:(("zerotier-one",pid=1,fd=3))' > "$prueba/ss-udp"
printf '%s\n' '{"tcpFallbackActive":false}' > "$prueba/info.json"
ZTW_TEST=1 ZTW_STATE_DIR="$prueba/state" ZTW_SS_UDP_FILE="$prueba/ss-udp" ZTW_INFO_FILE="$prueba/info.json" ZTW_SYSNET="$prueba/sysnet" ZTW_NOW=1000 ZTW_ZT_ACTIVE=active systemd/zerotier-watchdog/zerotier-watchdog.sh
jq . "$prueba/state/state.json"
```

Para probar un socket sano, crear el dispositivo simulado con
`mkdir -p "$prueba/sysnet/enx0"` y usar `%enx0:9993`. Para probar la gracia del
relay, escribir `{"tcpFallbackActive":true}`, ejecutar una vez con un epoch
base y repetir con `ZTW_NOW` aumentado en más de 180 segundos. Repetir una
condición antes de 600 segundos debe dejar `status: "cooldown"` sin otra línea
`DRY-RUN`.
