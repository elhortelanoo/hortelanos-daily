# Pack v2: contrato del manifiesto

Un pack v2 es el mismo zip de siempre, con `game.manifest.json` en la raíz, y **añade** campos al manifiesto v1 sin quitar ninguno. Rust y el JavaScript del lanzador ignoran los campos que no conocen, así que un manifiesto v2 sigue siendo válido como v1.

- Esquema: [`pack-v2.schema.json`](pack-v2.schema.json) (JSON Schema 2020-12).
- Casos de prueba: [`tests/fixtures/pack-v2/`](../tests/fixtures/pack-v2/), uno por cada pack actual. Los valida `npm run test:pack-v2` (incluido en `test:web`).
- Protocolos y offsets de la ROM: [PROTOCOL.md](PROTOCOL.md).

El lanzador ya los lee (bloque 6.2, `runner/pack-v2.js`). Con un manifiesto sin `manifestVersion` (todos los packs actuales) no cambia nada: todo sale de las tablas legadas.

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
| `locales` | no | ROM del mismo daily en otro idioma. Hoy solo `en`: `{ "rom", "symbols" }`, rutas dentro del zip (ver abajo). |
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

### `locales`

```json
"locales": { "en": { "rom": "rom/dailymaximo-en.gba.gz", "symbols": "archive/symbols-en.json" } }
```

- `rom.path`, `archive.symbols` y `archive.names` son **siempre los españoles**. Un lanzador que no conoce `locales` juega en español.
- Con la página en ese idioma, el juego usa esa ROM y esos símbolos (`localizedManifest`, en `runner/pack-v2.js`). Lo demás es igual para todos: semilla, modos, claves del progreso, nombres del historial y ranking.
- `runner/pack-loader.js` registra el SHA-256 de todas las ROM como el mismo pack, para que un día jugado en un idioma se vea igual en el otro.
- `sw.js` guarda una sola ROM por daily: al cambiar de idioma se descarga la otra y se borra la anterior.

## Qué tabla del lanzador sustituye cada campo

Rutas de la rama `web`. El lector v2 mira primero la columna de la derecha; las tablas solo se usan si el pack no la trae.

| Hoy en el lanzador | En v2 sale de |
|---|---|
| `BATTLE_RESULTS_BY_ROM` y el desplazamiento de turnos (`runner/battle-end.js`) | `symbols.gBattleResults` + `battle.turnCountOffset` |
| `RIVAL_VARIANTS_BY_ROM`, sus alias y `OPPONENT_PARTIES` (`runner/rival-variant.js`) | `rival.variants` + `battle.opponentParties` |
| `SAME_TEXT_AS` y `EXPANSION_NAMES_ES` por SHA (`runner/names-es*.js`) | `archive/names-es.json` |
| `STEVEN_SPRITE_ROM_SHA256` y `FRONT_SPRITE_SETS` | `archive.spriteSet` |
| `EXPANSION_GAMES` (`runner/app.js`) | `engine.family === "hol-expansion"` |
| `ROOM_BY_GAME`/`HOF_ROOMS`, `TRAINER_PICS`/`STAMP_PICS` | `ui.*` y `rival.variants[].stamp` |
| `MIN_TEAM_BASE_STAT_TOTAL` (`runner/team-preview.js`) | nada: el archivo usa la ROM. `rules.minBst` solo informa |

Las tablas por SHA no se borran: el historial de días pasados las necesita. Están congeladas en `runner/legacy/` (ver «Tablas legadas»).

## Distribución

Los packs de **`dailysteven` y `dailycintia`** se publican como **releases del repo `elhortelanoo/hortelanos-rooms`** (público), con etiqueta `<id>-v<versión>` (por ejemplo `dailycintia-v0.1.7`) y el asset `<id>-content.zip`. El catálogo `schemaVersion: 2` lo declara así:

```json
"content": { "repo": "elhortelanoo/hortelanos-rooms", "tagPrefix": "dailycintia-v", "asset": "dailycintia-content.zip" }
```

`dailyred` y `dailygold` pasan igual desde la 3.2.1, y al activarse cambian también de protocolo (`dailymax-conf-v1+status-v1`). Mientras no se activan siguen en `elhortelanoo/dailyred` y `elhortelanoo/dailygold` con etiqueta `content-v<versión>`, también dentro de un catálogo `schemaVersion: 2`. La activación es por juego.

Como un mismo repo reúne las releases de varias rooms, el lanzador (`src-tauri/src/updates.rs`) y `publish-pack.mjs` listan las releases de `content.repo`, se quedan con las que empiezan por su `tagPrefix` **seguido de una versión x.y.z exacta** y eligen la más alta que no sea borrador. `dailycintia-v0.1.7-rc1`, `dailycintia-v2` o la etiqueta de otra room no cuentan. Cuando un juego se activa, su repo actual se congela: los lanzadores 3.1.x siguen leyendo su última release.

### Estado: activados los cuatro (`dailyred` y `dailygold`, desde la 3.2.1)

- `updates.rs` busca por `tagPrefix` en todos los juegos: en `dailyred` y `dailygold`, mientras no se activen (`content-v`, en sus repos de siempre), el resultado es el de antes.
- **`catalog/catalog.json` está en `schemaVersion: 2`**: `dailycintia` y `dailysteven` apuntan a `elhortelanoo/hortelanos-rooms` (primeras releases: `dailycintia-v0.1.7` y `dailysteven-v0.1.14`), y desde la 3.2.1 también `dailyred` y `dailygold` (`dailyred-v0.3.0` y `dailygold-v0.2.0`). `catalog/catalog-v2.preview.json` (lo genera `node scripts/gen-catalog-v2.mjs` y lo vigila `npm run test:catalog-v2`) coincide ahora con él; **ni el escritorio ni la web leen la vista previa**.
- **No hace falta un `catalog-v2.json` remoto.** El escritorio lee solo el catálogo que lleva empaquetado (`paths::catalog_path`, dentro de los recursos del propio lanzador), y la web el suyo (`catalog/catalog.json` junto a la página); ninguno baja un catálogo de la red. El `catalog.json` que sube `release-launcher.yml` a la release del lanzador es un adjunto informativo que nadie descarga. Un lanzador 3.1.x instalado lee, pues, su catálogo viejo y sus repos viejos hasta que se actualiza; si se actualiza, lee el nuevo.
- **Cómo se activa un juego** (cuando `hortelanos-rooms` tenga una release publicada suya): `node scripts/gen-catalog-v2.mjs --activate dailycintia`, subir la versión del lanzador y publicar. Cambia solo ese juego en `catalog.json`; el otro se puede activar más tarde. `dailyred` y `dailygold` piden además `--since AAAA-MM-DD`, el primer día con la ROM nueva en la web (`archiveSince`): antes de esa fecha, el archivo de días pasados no genera equipos, porque la ROM nueva daría otros Pokémon (`docs/ENTREGA-3.2.1.md`). Las pruebas valen con cualquier combinación de juegos activados, así que no hay que tocarlas.

### Orden con la 3.2.0 de escritorio

**`dailycintia` y `dailysteven` tienen que estar activados ANTES de compilar la 3.2.0** (ya lo están en `catalog.json`). El catálogo va dentro de la app compilada y el escritorio no baja ninguno de la red: una 3.2.0 compilada sin activarlos seguiría buscando esos packs en los repos antiguos hasta que se publicara otro lanzador.

1. Hecho: publicar en `hortelanos-rooms` una release de cada uno de los dos juegos (ni borrador ni pre-release).
2. Hecho: `node scripts/gen-catalog-v2.mjs --activate dailycintia,dailysteven` y subir el cambio.
3. Pendiente: compilar y publicar la 3.2.0.

El paso 1 va antes que el 2 porque, con un juego activado y sin release publicada, `publish-pack` y `rom-coverage` fallan para ese juego.
- **Las pre-releases y los borradores no se instalan**, ni en el lanzador ni en `publish-pack.mjs` (igual que con `releases/latest`). Publicar un pack como pre-release sirve para probarlo sin que llegue a los jugadores; cuando está listo, se desmarca como pre-release y entonces cuenta.


## Qué hace el escritorio con un pack que no puede usar

Antes de sustituir la carpeta instalada, `install_content_pack` (`src-tauri/src/updates.rs`) lee del pack descargado `protocolId` y `compat.minLauncherVersion`. Si el protocolo no está en `launcher.minProtocolAdapters` del catálogo, o el pack pide un lanzador más nuevo (o una versión que no es `x.y.z`), borra la descarga, deja el pack instalado como estaba y avisa: «Actualiza Hortelano's Daily para recibir esta versión». Sin `minLauncherVersion` el pack se instala. Un pack rechazado no detiene la descarga de los demás juegos.

## Validación de un pack v2

`publish-pack.mjs` y `verify-pack.sh` (en `hortelanos-rooms`) comprueban lo mismo:

- `manifestVersion === 2` y que el manifiesto cumple `pack-v2.schema.json`;
- que `symbols.romSha256` coincide con la ROM, y que `gBattleResults`, `gPlayerParty` y `gPlayerPartyCount` existen (más `gDailyMaxArchive` en la expansión);
- que `archive.names`, `ui.*` y `stamp.image` existen dentro del zip;
- si hay `locales`, que existen los dos archivos de cada idioma, que el SHA-256 de esa ROM es el de sus símbolos, que estos llevan las mismas direcciones obligatorias y que la ROM lleva `rom.configMagic`;
- que `archive.spriteSet` es uno de los que conoce el lanzador (si no, hay que actualizar antes el lanzador);
- que `protocolId` está en `launcher.minProtocolAdapters` y que `contentVersion` sube y coincide con la etiqueta.

`publish-pack.mjs` las hace todas (`checkPack`, rama v2). Además comprueba que `compat.minLauncherVersion` no sea anterior al primer lanzador con lector v2 (`FIRST_V2_LAUNCHER`, la 3.2.0), que `ui.*`, `archive.*` y `stamp.image` sean rutas relativas dentro del pack, que `archive/names-es.json` sea una tabla de nombres y que las especies de `rival.variants` no pasen de `archive.speciesMax`. Un pack v2 **no** consulta las tablas por SHA (congeladas). El zip se lee con `scripts/zip-lite.mjs` (sin `unzip` del sistema): rechaza rutas que salen de la carpeta, enlaces simbólicos, entradas cifradas o repetidas, zip64 y zips que se descomprimen por encima de 256 MiB.

## Esquema y validador

`pack-v2.schema.json` usa un subconjunto pequeño de JSON Schema, el que entiende `scripts/json-schema-lite.mjs`, para que los tests no necesiten dependencias. El validador falla si encuentra una palabra clave que no conoce, así que el esquema no puede decir más de lo que se comprueba. Si el esquema se copia a otro repo, que el test de ese repo use el mismo validador o uno completo (Ajv) y pase los mismos casos.

## Regenerar los casos de prueba

```sh
node scripts/gen-pack-v2-fixtures.mjs
npm run test:pack-v2
```

Hay que hacerlo cuando cambia la versión de un pack en `games/`, o una fila de las tablas por SHA. El test avisa de qué caso ya no coincide con su pack real.

## Cómo lo lee el lanzador (bloque 6.2)

- `runner/pack-v2.js`: funciones sobre el manifiesto (`isPackV2`, `isExpansionPack`, `packTurnOffset`, `packOpponentParties`, `packRivalVariants`, `packSpriteSet`) y un registro de los packs v2 cargados, por juego y por SHA de la ROM.
- `runner/pack-loader.js`: al abrir un juego v2 (y el Hall of Fame para los v2 del catálogo) lee `archive/symbols.json`, `archive/names-es.json` y las imágenes de `ui`, y los registra. Cada pieza falla por separado y sin lanzar. Con un pack v1 no hace nada.
- **Orden para resolver un día pasado:** 1) la referencia `pack` que guarda el día; 2) las tablas legadas por `rom`; 3) los datos del pack actual del juego.
- **Familia:** `engine.family === "hol-expansion"` sustituye a `EXPANSION_GAMES`. Un v1 usa la lista legada.
- **Rival y turnos:** `battle.opponentParties` y `rival.variants` mandan sobre `symbols.rivalVariants` y sobre la tabla; `symbols.gBattleResults` y `battle.turnCountOffset`, sobre la tabla y el offset de la familia.
- **Sprites:** `archive.spriteSet` elige el conjunto. Un conjunto que el lanzador no conoce no da sprites (nunca se usa otro).
- **Imágenes:** `ui.bossImage`, `ui.hofRoom` (el lanzador lee sus dimensiones del PNG) y `stamp.image` se resuelven dentro de la carpeta del pack; una ruta que salga de ella se ignora (nunca medio sello).

### `archive/names-es.json`

Un objeto `{ species, moves, items, fallback? }`, cada uno un mapa `id → nombre` (la forma de una entrada de `EXPANSION_NAMES_ES`, sin `game`, `content` ni `romSha256`). `fallback` lleva el texto en inglés de lo que la ROM no traduce.

### Referencia `pack` en el historial

Cada día y pendiente de un pack v2 guarda `pack: { game, contentVersion, spriteSet, namesHash }`. `namesHash` es el **SHA-256 completo (64 hex, minúsculas) de los bytes de `names-es.json`**. Con un pack v1 no se guarda la clave y el historial queda byte a byte como antes.

### Caché de nombres

Cada tabla instalada se guarda por su hash (`runner/names-cache.js`): en memoria y en localStorage (`hortelano:names:<hash>`, máximo 12). Si un día referencia un hash que falta, `prefetchNames` lo busca en `names/<hash>.json` junto al pack y solo lo acepta si los bytes dan ese hash. `publish-pack.mjs` deja ahí las versiones anteriores: al sustituir `games/<id>/`, conserva la tabla del pack que se va y las que ya había en `games/<id>/names/` (cada una con el nombre `<hash>.json`, sin tocar un byte, porque el hash es el de los bytes). La tabla del propio pack nuevo no se repite en `names/`: está en `archive/`.

**Escritorio.** Cada tabla se copia además en `app_data/names/<hash>.json` (comandos de Rust `save_names_table` y `load_names_table`, en `src-tauri/src/names.rs`). Rust comprueba que los bytes den el hash antes de guardar y antes de servir, así que un archivo dañado nunca se sirve como la tabla de ese día. Se guarda al abrir el juego (`loadPackV2`), al instalar un pack descargado (la del pack que se sustituye y la del nuevo, antes de borrar nada) y al traerla de la red. `prefetchNames` mira el disco antes que la red. No hay tope ni limpieza: una tabla pesa decenas de KB y solo se añade una cuando su contenido cambia.

## Tablas legadas

`runner/legacy/` reúne las tablas por SHA y las listas de juegos: `battle-results.js`, `rival-variants.js`, `names-es-data.js`, `names-same-text.js`, `sprite-roms.js` y `games.js`. Están **congeladas**: `npm run test:legacy-frozen` fija el contenido de cada exportación y falla si cambia una fila, aparece un archivo nuevo o hay un SHA de ROM escrito a mano fuera de esa carpeta. Un pack nuevo no se añade ahí.

## Pruebas del lector

- `npm run test:pack-v2-reader`: los casos de `tests/fixtures/pack-v2/` y un pack inventado con una ROM que ninguna tabla conoce.
- `npm run test:history-legacy`: historiales reales anonimizados (`tests/fixtures/history-real/`) y lo que el lanzador muestra de ellos (`expected-view.json`, generado con el código de la 3.1.3). Lo que se ve de un historial antiguo no puede cambiar.
- `SIN_CASOS_V2=1 npm run test:web`: la suite sin los casos de prueba v2.
