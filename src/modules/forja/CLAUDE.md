<!-- cwc:ficha-modulo -->
# src/modules/forja — ficha del proyecto

> La fuente global de reglas es el `CLAUDE.md` raíz. Esta ficha describe el contrato local.

## Qué es

La Forja convierte PRs mergeados de Tolkien en XP, niveles, misiones, logros, ligas, duelos, Balrog y una arena mensual. Es determinística y no usa IA. Participar es opt-in mediante un `identity.github` válido. Los logins duplicados sin distinguir mayúsculas quedan excluidos; Cabina y perfiles patrocinados no participan.

## Archivos y flujo

- `compute.js`: orquestador puro; `computeForja` conecta los módulos siguientes.
- `time.js`: día/semana/mes e instantes de inicio/cierre por zona, días hábiles y caché temporal por corrida.
- `ledger.js`: ordena una vez cada historial y produce registros etiquetados, XP de PR y agregados diarios/semanales/mensuales.
- `catalog.js`: catálogo estático sin texto localizado: niveles, logros, misiones, ligas, tiers, recompensas y época.
- `xp.js`, `missions.js`, `boss.js`, `achievements.js`, `leagues.js`, `duels.js`, `feed.js`: reglas enfocadas que consumen el ledger.
- `snapshots.js`: formas privadas y públicas; `decorate.js`: personajes, rivales, hitters y feed decorados una sola vez por request.
- `personajes.js`: catálogo y asignación determinística por roster; `players.js`: opt-in, identidades y atribución de ramas del bot.
- `store.js`: snapshots y duelos cerrados atómicos, más cachés de elección de personaje/vitrina invalidados al escribir.
- `refresher.js`: cola única para ciclos iniciales, periódicos y manuales; conserva el último snapshot bueno ante fallos.
- `index.js`: ownership y endpoints HTTP.

No introducir dependencias circulares: datos estáticos → tiempo/ledger → reglas → snapshots → `compute.js`. Disco/red solo viven fuera de esa cadena pura.

## Cliente

La superficie vive en `public/js/modules/forja/`. `forja.js` monta el sidebar, abre el modal y construye las cuatro pestañas desde un registro declarativo; `ficha.js`, `salon.js`, `misiones.js`, `logros.js` y `arena.js` renderizan cada vista. `ui/dom.js`, `ui/widgets.js` y `ui/format.js` concentran nodos, barras/badges/tiers/XP y formatos; `api.js` es el único wrapper HTTP; `catalog.js` memoiza `GET /api/forja/catalog` por sesión de página y contiene la única tabla cliente de héroes. `personajes.js` adapta esa tabla y `sprites.js` dibuja los canvas, pausa el reloj con la pestaña oculta y conserva la preferencia de movimiento en memoria.

Los estilos `.fj-*` y las fuentes pixel viven exclusivamente en `public/css/forja.css`, cargado después de `style.css`. Todo texto de logros, hitos, misiones, niveles, ligas, temporada y feed se resuelve por id/tipo o claves numéricas; esos textos no viajan en los payloads.

Claves de `localStorage`: `cwc.forja.motion`; `cwc.forja.lastLevel.<user>`; `cwc.forja.seenTiers.<user>`; y `cwc.forja.bossSeen`, que guarda `{weekKey,hits}`. La clave semanal anterior `cwc.forja.bossSeen.<week>` se elimina al leerla.

## Contratos HTTP

| Método | Ruta | Contrato |
|---|---|---|
| GET | `/api/forja/me` | Snapshot privado sin `prs`; XP, liga, duelo, logros, vitrina, misiones, Balrog y personaje. `boss.hitters[]` ya trae `character`. |
| GET | `/api/forja/arena` | Temporada, roster público, feed tipado de 72 h, brechas, MVP y Balrog; nunca publica login, username, títulos ni URLs. |
| GET | `/api/forja/catalog` | Catálogo estático con ETag y `Cache-Control: private, no-cache`. |
| POST | `/api/forja/character` | Persiste `{id}` owner-scoped. |
| POST | `/api/forja/showcase` | Persiste hasta tres ids únicos y desbloqueados. |
| POST | `/api/forja/validate-login` | Valida formato/existencia con límite 8/min; datos stale de GitHub responden 503. |
| POST | `/api/forja/refresh` | Refresca solo al owner autenticado, con cooldown. |

El principal por token equivale al host; cualquier otro request sin principal queda fail-closed. Query/body nunca eligen owner.

## Cálculo

Cada PR vale 20 XP más bono por líneas: 10 (<50), 15 (<300), 25 (<1000), 35 (resto). Por día local, los primeros tres conservan el total, del cuarto al sexto reciben la mitad y los demás un cuarto; se redondea con `Math.round`.

Desde `2026-W51`, cada semana selecciona tres misiones por FNV-1a. El Balrog recibe un golpe por PR y usa `max(20, round(1,1 × promedio de las cuatro semanas previas))`; al caer paga 100 XP a quien golpeó. Los tiers de logro pagan 50/100/200/400 XP desde el inicio zonal de esa época. Liga mensual: Bronce 0–299, Plata 300–799, Oro 800–1499 y Mithril desde 1500.

Los duelos se calculan cronológicamente. Para semana W, el ranking queda congelado con todo evento XP cuyo instante sea anterior al inicio de W y el plantel incluye solo jugadores cuyo `configuredAt` sea anterior al cierre. La puntuación usa únicamente PRs de W; el ganador recibe 75 XP al cierre. Al cerrar, pares, puntajes y ganador se persisten en el host y las corridas siguientes los toman como entrada fija. Con plantel impar, el último reutiliza al rival anterior.

`trono` cuenta solo meses cerrados y admite empates. Las medallas legacy fueron eliminadas: no existe un segundo sistema contradictorio con ids de logros.

## i18n y transición del payload

El contrato nuevo usa ids + parámetros numéricos. `feed` publica `{type, at, playerId, params, icon}`. El catálogo contiene ids, umbrales y recompensas sin nombres/descripciones localizados.

El cliente lee `/catalog` y traduce por ids/params. `/me` publica solo el estado dinámico de cada logro; misión, nivel, liga, temporada, hitos y feed tampoco repiten textos o metadatos estáticos. `/arena` no publica el emparejamiento de duelos.

`medals` ya no se emite y el cliente ya no contiene UI ni textos de trofeos legacy.

## Persistencia y privacidad

- `userDataDir(owner)/forja/me.json`: snapshot privado; puede contener PRs/títulos, nunca se sirve completo.
- `github-profile.json`, `character.json`, `showcase.json`: perfil validado y elecciones owner-scoped.
- `userDataDir(hostUser())/forja/arena.json`: snapshot público agregado.
- `userDataDir(hostUser())/forja/bot-prs.json`: historial incremental del bot.
- `userDataDir(hostUser())/forja/duels.json`: pares, puntajes y ganador inmutables de semanas cerradas.

Las rutas se resuelven dentro de cada operación, nunca al importar. `dataAsOf` solo avanza si lectura directa y bot fueron frescas; `lastAttemptAt` avanza en todo intento. Arena usa como watermark el `dataAsOf` más antiguo de todos los jugadores.

Toda lectura GitHub pasa por `comms/pr-read-shared.js`. Un fallo nunca reemplaza el snapshot bueno por vacío: se conserva, marca stale y omite credenciales en errores.

## Rendimiento y verificación

El ledger parsea cada `mergedAt` una vez y reutiliza agregados. Bogotá usa su offset estable; otras zonas usan `Intl`. La caché temporal vive solo por corrida y crece con los datos; `playerId` se memoiza por username. El feed mantiene un top 20 acotado.

`node scripts/forja-bench.mjs` usa fecha post-época y mediana de 7 corridas. Deben quedar en OK:

- 3×85 < 20 ms
- 10×300 < 50 ms
- 20×1000 < 150 ms
- 50×2000 < 600 ms
- misiones, Balrog, logros, ligas, feed, época y regresión de duelos congelados

Después de tocar `.js`, ejecutar `node --check` en cada archivo modificado.
