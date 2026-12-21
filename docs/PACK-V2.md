# Pack v2: contrato del manifiesto

Un pack v2 es el mismo zip de siempre, con `game.manifest.json` en la raíz, y **añade** campos al manifiesto v1 sin quitar ninguno. Rust y el JavaScript del lanzador ignoran los campos que no conocen, así que un manifiesto v2 sigue siendo válido como v1.

- Esquema: [`pack-v2.schema.json`](pack-v2.schema.json) (JSON Schema 2020-12).
- Casos de prueba: [`tests/fixtures/pack-v2/`](../tests/fixtures/pack-v2/), uno por cada pack actual. Los valida `npm run test:pack-v2` (incluido en `test:web`).
- Protocolos y offsets de la ROM: [PROTOCOL.md](PROTOCOL.md).

Este bloque solo define el contrato. **El lanzador todavía no lee los campos nuevos**: sigue usando las tablas por SHA hasta que llegue el lector v2.

## Para qué sirve

Hoy, cada pack nuevo obliga a tocar el lanzador: añadir su SHA-256 a las tablas escritas a mano (`BATTLE_RESULTS_BY_ROM`, `RIVAL_VARIANTS_BY_ROM`, los nombres en español, los sprites…). En v2 el pack trae todo lo suyo y el lanzador solo lo lee. Una room nueva debería necesitar únicamente una entrada en el catálogo.

## Campos

Los de v1 se mantienen tal cual. Los nuevos o cambiados:

| Campo | Obligatorio | Qué es |
|---|---|---|
| `manifestVersion` | sí | Siempre `2`. |
| `protocolId` | sí | `dailyred-conf-v2+status-v1` o `dailymax-conf-v1+status-v1` ([PROTOCOL.md](PROTOCOL.md)). Las firmas de `rom.configMagic` y `rom.statusMagic` tienen que ser las de ese protocolo. |
| `archive.symbols` | sí | Ruta de `archive/symbols.json`. En v2 **siempre** lleva `gBattleResults`, `gPlayerParty` y `gPlayerPartyCount` (y `gDailyMaxArchive` en `steven-expansion-v1`). |
| `archive.names` | sí | Ruta de `archive/names-es.json`: nombres en español de especies, movimientos y objetos de **esa** ROM. |
| `archive.spriteSet` | sí | Conjunto de sprites frontales: `<base>-<commit de 7 caracteres>`, por ejemplo `expansion-8fb02c6` o `pokefirered-037335f`. Los sprites siguen dentro del lanzador; el pack solo elige uno que el lanzador ya conozca. |
| `archive.speciesMax` | sí | Mayor id de especie que puede aparecer en un equipo guardado (el que valida el ranking: 411 en pokefirered, 1572 en la expansión fijada). |
| `archive.format` | solo expansión | `steven-expansion-v1`. Un pack de pokefirered no lo declara: el lector se elige por su ausencia. |
| `engine.family` | sí | `pokefirered` o `hol-expansion`. Sustituye a la lista `EXPANSION_GAMES` del lanzador. `hol-expansion` exige `archive.format`, `engine.gen`, `engine.base` y `battle.opponentParties`. |
| `engine.gen`, `engine.base` | expansión | Generación (3 o 4) y commit de la base. `engine.rooms` (opcional) es el commit de `hortelanos-rooms` con el que se compiló. |
| `battle.turnCountOffset` | sí | Desplazamiento del contador de turnos dentro de `gBattleResults`: 19 en pokefirered, 21 en la expansión. |
| `battle.opponentParties` | expansión | Huecos de `gParties` donde están los equipos del rival (hoy `[1, 3]`). |
| `rival.variants` | no | Variantes del equipo del rival (ver abajo). |
| `ui` | no | `bossImage`, `hofRoom` (rutas dentro del zip) y `accent` (`#rrggbb`). |
| `rules` | no | `minBst` (`daily`, `lloron`), `gen` y `legendaryOdds`. Son informativas: el lanzador no reproduce el generador de equipos; el archivo de días pasados usa la ROM. |
| `compat.minLauncherVersion` | sí | Versión del lanzador que trae el lector v2 (la `3.2.0` para los packs de prueba). |
| `compat.runnerAdapters` | sí | Adaptadores de protocolo que necesita el pack. |

### `rival.variants`

Cada variante describe un equipo posible del rival, para que el historial sepa cuál salió:

- `id`: corto y estable (`^[a-z0-9][a-z0-9-]{0,23}$`). Es lo que se guarda en el día.
- `label`: texto para mostrar.
- `species`: de 2 a 12 ids de especie (los del reader del pack). Dos variantes de un mismo pack no pueden repetir ni el id ni el equipo.
- `stamp`: qué dibuja el sello. Una sola de estas formas: `{ "species": n }` (sprite frontal), `{ "trainers": ["a", "b"] }` (imágenes de entrenador del lanzador) o `{ "image": "assets/x.png" }` (imagen del pack).
- `hideOnCard` (opcional): si es `true`, el sello solo sale en el Hall of Fame, nunca en la tarjeta del día. Las variantes ocultas **no** se publican en la configuración pública del ranking.
- `achievement` (opcional): `id`, `title` y `desc` del logro que desbloquea esa variante.

## Qué tabla del lanzador sustituye cada campo

Rutas de la rama `web`. Mientras no llegue el lector v2, las tablas siguen mandando.

| Hoy en el lanzador | En v2 sale de |
|---|---|
| `BATTLE_RESULTS_BY_ROM` y el desplazamiento de turnos (`runner/battle-end.js`) | `symbols.gBattleResults` + `battle.turnCountOffset` |
| `RIVAL_VARIANTS_BY_ROM`, sus alias y `OPPONENT_PARTIES` (`runner/rival-variant.js`) | `rival.variants` + `battle.opponentParties` |
| `SAME_TEXT_AS` y `EXPANSION_NAMES_ES` por SHA (`runner/names-es*.js`) | `archive/names-es.json` |
| `STEVEN_SPRITE_ROM_SHA256` y `FRONT_SPRITE_SETS` | `archive.spriteSet` |
| `EXPANSION_GAMES` (`runner/app.js`) | `engine.family === "hol-expansion"` |
| `ROOM_BY_GAME`/`HOF_ROOMS`, `TRAINER_PICS`/`STAMP_PICS` | `ui.*` y `rival.variants[].stamp` |
| `MIN_TEAM_BASE_STAT_TOTAL` (`runner/team-preview.js`) | nada: el archivo usa la ROM. `rules.minBst` solo informa |

Las tablas por SHA no se borran: el historial de días pasados las necesita. Se congelan.

## Distribución

Los packs v2 se publican como **releases del repo `elhortelanoo/hortelanos-rooms`** (público), con etiqueta `<id>-v<versión>` (por ejemplo `dailyred-v0.3.0`) y el asset `<id>-content.zip`. El catálogo `schemaVersion: 2` lo declara así:

```json
"content": { "repo": "elhortelanoo/hortelanos-rooms", "tagPrefix": "dailyred-v", "asset": "dailyred-content.zip" }
```

Como un mismo repo reúne las releases de varias rooms, el lanzador lista las releases de `content.repo`, se queda con las que empiezan por su `tagPrefix` y elige la versión más alta que no sea borrador. Los repos de los packs actuales se congelan: los lanzadores 3.1.x siguen leyendo su última release.

## Validación de un pack v2

`publish-pack.mjs` y `verify-pack.sh` (en `hortelanos-rooms`) comprueban lo mismo:

- `manifestVersion === 2` y que el manifiesto cumple `pack-v2.schema.json`;
- que `symbols.romSha256` coincide con la ROM, y que `gBattleResults`, `gPlayerParty` y `gPlayerPartyCount` existen (más `gDailyMaxArchive` en la expansión);
- que `archive.names`, `ui.*` y `stamp.image` existen dentro del zip;
- que `archive.spriteSet` es uno de los que conoce el lanzador (si no, hay que actualizar antes el lanzador);
- que `protocolId` está en `launcher.minProtocolAdapters` y que `contentVersion` sube y coincide con la etiqueta.

Este bloque aporta solo el esquema y los casos de prueba. Las comprobaciones de arriba que no son de esquema (SHA, existencia de archivos, etiquetas) llegan con la distribución v2.

## Esquema y validador

`pack-v2.schema.json` usa un subconjunto pequeño de JSON Schema, el que entiende `scripts/json-schema-lite.mjs`, para que los tests no necesiten dependencias. El validador falla si encuentra una palabra clave que no conoce, así que el esquema no puede decir más de lo que se comprueba. Si el esquema se copia a otro repo, que el test de ese repo use el mismo validador o uno completo (Ajv) y pase los mismos casos.

## Regenerar los casos de prueba

```sh
node scripts/gen-pack-v2-fixtures.mjs
npm run test:pack-v2
```

Hay que hacerlo cuando cambia la versión de un pack en `games/`, o una fila de las tablas por SHA. El test avisa de qué caso ya no coincide con su pack real.
