# Nombres en español de España (especies, objetos y movimientos)

El historial guarda solo ids (esquema v2). Para mostrar un equipo, el nombre de cada especie, objeto y movimiento se calcula desde el id con una tabla estática del repo, [names-es-data.js](../runner/legacy/names-es-data.js) (congelada: una tabla legada, solo para los packs v1 y los días ya guardados). Un pack v2 trae la suya en `archive/names-es.json` ([PACK-V2.md](PACK-V2.md)) y el lanzador la lee primero. La función es `monNamesEs(mon, namesTableFor({ reader, game, content, romSha256 }))` de [names-es.js](../runner/names-es.js); `teamView(day, manifest)` de [history-view.js](../runner/history-view.js) la usa con el `rom` y el `content` del día, y añade el sprite. El lector es el de `teamReaderFor(manifest)`, así que un daily nuevo de una de estas dos familias entra sin código.

| Tabla | Fuente | Packs | Ids |
|---|---|---|---|
| `GEN3_NAMES_ES` | Decompilación abierta [Acimut/pokefirered](https://github.com/Acimut/pokefirered), rama `pret_europe`, commit `6651454608dcc61356b60c20154214d773689730`: tablas oficiales de Rojo Fuego ES-ES (rama `GAME_LANGUAGE == LANGUAGE_SPANISH` de `species_names.h` y `move_names.h`, campo `spanish` de `items.json`) | Daily Red y Daily Gold (cualquier versión con ids de Rojo Fuego) | Ids de Rojo Fuego, cruzados por constante con las tablas del launcher (`archive-data.js`) |
| `EXPANSION_NAMES_ES` | El texto de la propia ROM de cada pack | Daily Steven 0.1.11 y Daily Cintia 0.1.3, una tabla por ROM (SHA-256) | Ids de la expansión |

Los nombres son el texto del juego, tal cual: en mayúsculas y con las abreviaturas de la ROM (`REV.METÁLICO`, `CAMP. CONCHA`, `HIER. BLANCA`). Nunca queda un hueco. Si un id no está en la tabla en español, se usa por este orden: el nombre que guardó v1 (`legacy`, solo en días migrados), el texto en inglés de la ROM o de la fuente (p. ej. `Prism Scale`) y, si tampoco hay, el número (`#234`). Decisión de Javier: los nombres en mayúsculas y abreviados, como en el juego, valen.

## Red y Gold: la ROM ya está en español

Daily Red 0.2.2 y Daily Gold 0.1.17 se compilan con estas mismas tablas de Rojo Fuego ES-ES. Lo que salía en inglés eran las tablas del launcher, no la ROM. [verify-names-es.py](../scripts/verify-names-es.py) localiza en cada ROM `gSpeciesNames`, `gMoveNames` y `gItems` y compara todas las entradas. Resultado del 12/12/2026, sin una sola diferencia:

| ROM | Especies | Movimientos | Objetos |
|---|---|---|---|
| Daily Red 0.2.2 (pack instalado) | 386/386 | 354/354 | 306/306 |
| Daily Gold 0.1.17 (pack instalado) | 386/386 | 354/354 | 306/306 |
| `games/dailyred/rom` y `games/dailygold/rom` del repo | 386/386 | 354/354 | 306/306 |

Fuera de la tabla quedan los huecos de Rojo Fuego: las especies 252–276 (`(?)`), los 67 objetos sin uso (`ITEM_034`…, sin nombre) y el `TUBO {POKEBLOCK}S`, que lleva un código de control.

## Steven y Cintia: tablas sacadas de su ROM

Los packs no traen las direcciones de las tablas de nombres, así que [extract-expansion-names.py](../scripts/extract-expansion-names.py) las localiza a partir de nombres que ya se conocen: los de un equipo real leído del bloque de archivo, guardados en `scripts/names-es-known/`.

- **Especies:** el nombre va dentro de `gSpeciesInfo`.
- **Movimientos y objetos:** `gMovesInfo[id].name` y `gItemsInfo[id].name` son punteros.

El script busca la base y el tamaño de estructura con los que todos los nombres conocidos caen en su id. Luego lee la tabla entera, hasta `MOVES_COUNT` e `ITEMS_COUNT` de las cabeceras de la expansión `8fb02c6`. Al final comprueba que los conocidos salen igual.

| ROM | Base y tamaño (especies / movimientos / objetos) | Especies | Movimientos | Objetos traducidos |
|---|---|---|---|---|
| Cintia 0.1.3 (`131961127d0a…`) | `0x877d664`/264, `0x8760344`/64, `0x8731fd8`/48 | 493 | 847 | 370 de 873 |
| Steven 0.1.11 (`e17e37919fbd…`) | `0x8772d94`/264, `0x8755a9c`/64, `0x8727764`/48 | 386 (no tiene 4.ª gen) | 847 | 353 de 873 |

Los objetos que la ROM no tiene traducidos siguen con el texto en inglés de la expansión, con minúsculas (`Prism Scale`, `N-Solarizer`…). Se quedan fuera de la tabla en español, pero se guardan como respaldo (`fallback`), así que se muestran en inglés, como en el juego. Ninguno lo puede dar el generador de Cintia: los 43 objetos de su `team.c` están traducidos. En Steven están traducidos los 33 que puede dar su generador (`overlay/src/dailymaximo_team.c` de unaisdev/dailysteven, `content-v0.1.11`: `sBattleItems` y `sTypeBoostItems`).

## Cruce con Steven y Cintia

Red/Gold frente a cada ROM de la expansión, por constante (`SPECIES_*`, `MOVE_*`, `ITEM_*`) y, donde los ids coinciden, también por id:

| | Cintia 0.1.3 | Steven 0.1.11 |
|---|---|---|
| Especies en común | 383: 382 iguales | 383: 382 iguales |
| Movimientos en común | 350 por constante y 354 por id: todos iguales | igual |
| Objetos en común | 295: 237 iguales | 295: 238 iguales |

Diferencias:

1. **FARFETCH'D:** el apóstrofo es `'` en Rojo Fuego y `’` en la expansión. Cada juego muestra el suyo.
2. **Cinta Elegida:** `CIN. ELEGIDA` en Red, Gold y Steven, y `CINTA ELECCIÓN` en Cintia. Es el nombre de 3.ª generación frente al de 4.ª en adelante. **Sin resolver a propósito:** cada daily muestra el nombre que muestra su juego.
3. **MT/MO:** `MT01`–`MT50` y `MO01`–`MO08` en Rojo Fuego, y `TM`/`HM` en las dos ROM de la expansión, sin traducir. Ningún equipo las lleva.
4. **No cruzan por constante, pero son iguales:** los movimientos `VICE_GRIP`, `HI_JUMP_KICK`, `FAINT_ATTACK` y `SMELLING_SALT`, que la expansión renombra pero que coinciden por id. Lo mismo GENGAR, CASTFORM y DEOXYS, comprobados a mano.

Los nombres que en España son iguales que en inglés (`SURF`, `AMNESIA`, `TRANSFORM`, `MASTER BALL`, `SAFARI BALL`, `ELIXIR`, `ZINC`) son los oficiales.

## Límites

- **Packs de Steven o Cintia sin tabla** (versiones anteriores o nuevas): los días migrados de v1 muestran el nombre que guardaron, que en estos dos juegos ya era el de la ROM. Los días nuevos solo tienen ids y el SHA-256 de la ROM, así que **hasta extraer la tabla de ese pack se muestran con su número** (`#213`). No se pierde nada: con la tabla, salen los nombres. Con un pack nuevo hay que extraerla (abajo).
- **Formato:** mayúsculas y abreviaturas del juego. Si la tarjeta necesitara los nombres completos y en minúsculas («Revestimiento Metálico»), habría que usar otra fuente.

## Repetir con un pack nuevo

1. Leer un equipo real del pack (como en el paso 4 del plan) y guardarlo en `scripts/names-es-known/<juego>-<versión>.json`.
2. `python -I scripts/extract-expansion-names.py <rom.gba.gz> <archive/symbols.json> scripts/names-es-known/<juego>-<versión>.json <include/constants de la expansión del pack> <tabla.json>`
3. `node scripts/gen-names-es.mjs --acimut <árbol de Acimut/pokefirered en el commit de arriba> --expansion <juego>=<versión>=<tabla.json> … --report <informe.json>`, con todas las ROM a la vez.
4. `python -I scripts/verify-names-es.py runner/legacy/names-es-data.js <charmap.txt de pokefirered ES> gen3=<rom de Red> gen3=<rom de Gold> expansion=<rom de Steven> expansion=<rom de Cintia>`
5. `npm test`; `test-names-es.mjs` lleva fijados los SHA-256 de los packs.
