# Casos de prueba del pack v2

Un manifiesto v2 (`game.manifest.json`) y unos símbolos (`archive/symbols.json`) por cada uno de los cuatro packs actuales: Daily Gold 0.1.18, Daily Red 0.2.3, Daily Steven 0.1.13 y Daily Cintia 0.1.6. No llevan ROM ni imágenes: las rutas de `ui.*` y `archive.names` son ilustrativas.

Se generan con `node scripts/gen-pack-v2-fixtures.mjs` a partir de las tablas por SHA del lanzador (`BATTLE_RESULTS_BY_ROM`, el desplazamiento de turnos, `RIVAL_VARIANTS_BY_ROM`, `FRONT_SPRITE_SETS`) y de los manifiestos y símbolos de `games/`. `scripts/test-pack-v2-schema.mjs` (en `npm run test:web`) los valida contra `docs/pack-v2.schema.json` y comprueba que dicen lo mismo que las tablas.

De dónde sale cada valor:

| Valor | Fuente |
|---|---|
| `gBattleResults`, `turnCountOffset`, `rival.variants`, `battle.opponentParties`, `archive.spriteSet`, `archive.speciesMax` | tablas del lanzador y `services/ranking-api/src/seed.js` |
| `engine.*`, `rules.*` de Steven y Cintia | `DISENO-MOTOR-COMUN.md` (secciones 2 y 3); no hay una tabla del lanzador que los confirme |
| `rules.minBst.daily` de Red y Gold | `MIN_TEAM_BASE_STAT_TOTAL` de `runner/team-preview.js` |
| `compat.minLauncherVersion` | `3.2.0`, la versión que traerá el lector v2 |

Solo llevan las variantes del rival públicas (sin `hideOnCard`). El esquema admite las ocultas, y el test lo comprueba con una variante sintética.

Si un pack real cambia de versión, el test lo avisa y se regeneran los casos con el script.
